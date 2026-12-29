import { describe, expect, it } from "vitest";
import { loadAgents, parseAgentFile } from "../src/runner/agents";
import { AGENTS } from "../src/store/types";
import { allowedTools, buildArgs, disallowedTools, runEffort } from "../src/runner/claude-args";

describe("allowedTools (least privilege)", () => {
  it("planning can't edit", () => {
    const t = allowedTools("plan");
    expect(t).not.toContain("Edit(./**)");
    expect(t).not.toContain("Write(./**)");
    expect(t).toContain("mcp__task-board__request_approval");
  });

  it("the brain may read and flag the project map, but has no tool that changes it (step 21.6)", () => {
    for (const mode of ["plan", "execute"] as const) {
      const map = allowedTools(mode).filter((x) => x.startsWith("mcp__task-board__map_"));
      expect(map.sort()).toEqual(["mcp__task-board__map_flag", "mcp__task-board__map_get"]);
    }
  });

  it("executing can edit only inside the worktree and run tests, but not install or push", () => {
    const t = allowedTools("execute");
    expect(t).toEqual(expect.arrayContaining(["Edit(./**)", "Write(./**)", "Bash(npm test)"]));
    expect(t.some((r) => /npm install|git push|git commit/.test(r))).toBe(false);
  });

  it("adds approved action rules verbatim", () => {
    expect(allowedTools("execute", ["Bash(npm install zod)"])).toContain("Bash(npm install zod)");
  });
});

describe("disallowedTools", () => {
  it("blocks installs and pushes by default", () => {
    expect(disallowedTools([])).toEqual(expect.arrayContaining(["Bash(npm install:*)", "Bash(git push:*)"]));
  });

  it("drops only the deny rule that covers an approved command (deny beats allow otherwise)", () => {
    const d = disallowedTools(["Bash(npm install slugify)"]);
    expect(d).not.toContain("Bash(npm install:*)");
    expect(d).toContain("Bash(git push:*)");
    expect(d).toContain("WebFetch");
  });
});

describe("buildArgs", () => {
  const base = { questId: 7, mcpConfig: "m.json", agentsFile: "a.json" };

  it("never puts a prompt argument after a variadic flag (prompt goes via stdin)", () => {
    const args = buildArgs({ ...base, mode: "plan" });
    expect(args[0]).toBe("-p");
    // the last flag is --allowedTools, followed only by tool rules
    const last = args.lastIndexOf("--allowedTools");
    expect(args.slice(last + 1).every((a) => !a.startsWith("--"))).toBe(true);
  });

  it("isolates personal settings and uses strict MCP", () => {
    const args = buildArgs({ ...base, mode: "plan" });
    expect(args).toEqual(expect.arrayContaining(["--setting-sources", "project,local", "--strict-mcp-config", "--agents", "a.json"]));
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("resumes a session when given one", () => {
    const args = buildArgs({ ...base, mode: "execute", resumeSessionId: "abc" });
    expect(args[args.indexOf("--resume") + 1]).toBe("abc");
    expect(args[args.indexOf("--max-turns") + 1]).toBe("60");
  });
});

describe("junk reads (step 13.7)", () => {
  it("denies reading dependencies, build output, coverage and lock files, at any depth", () => {
    const d = disallowedTools([]);
    for (const rule of ["Read(**/node_modules/**)", "Read(**/dist/**)", "Read(**/build/**)", "Read(**/.next/**)", "Read(**/coverage/**)",
      "Read(**/package-lock.json)", "Read(**/pnpm-lock.yaml)", "Read(**/yarn.lock)"]) expect(d).toContain(rule);
  });

  it("an approved Read of one junk path drops only the deny that covers it", () => {
    const d = disallowedTools(["Read(./build/report.txt)"]);
    expect(d).not.toContain("Read(**/build/**)");
    expect(d).toContain("Read(**/node_modules/**)");
    expect(disallowedTools(["Read(packages\\web\\yarn.lock)"])).not.toContain("Read(**/yarn.lock)");
    // Not fooled by look-alikes, and other tools don't unlock reads.
    expect(disallowedTools(["Read(./src/builder.ts)"])).toContain("Read(**/build/**)");
    expect(disallowedTools(["Bash(cat build/x)"])).toContain("Read(**/build/**)");
  });

  it("buildArgs passes them in --disallowedTools", () => {
    const args = buildArgs({ mode: "plan", questId: 1, mcpConfig: "m", agentsFile: "a" });
    const from = args.indexOf("--disallowedTools"), to = args.indexOf("--allowedTools");
    expect(args.slice(from, to)).toContain("Read(**/node_modules/**)");
  });
});

describe("effort (step 13.2)", () => {
  const base = { questId: 7, mcpConfig: "m.json", agentsFile: "a.json" };
  it("the brain runs at medium, high for Gold", () => {
    expect(runEffort(null)).toBe("medium");
    expect(runEffort("silver")).toBe("medium");
    expect(runEffort("gold")).toBe("high");
    const args = buildArgs({ ...base, mode: "execute", effort: "high" });
    expect(args[args.indexOf("--effort") + 1]).toBe("high");
  });

  it("simple-work subagents run at low; the rest inherit the run's effort", () => {
    const party = loadAgents();
    expect(party["quick-fixer"].effort).toBe("low");
    expect(party["test-runner"].effort).toBe("low");
    expect(party.scribe.effort).toBe("low");
    expect(party.reviewer.effort).toBeUndefined();
    expect(party.implementer.effort).toBeUndefined();
  });

  it("an effort line in an agent file is read, and junk is ignored", () => {
    const f = (e: string) => parseAgentFile(`---\nname: x\ndescription: d\neffort: ${e}\n---\nhi\n`).def.effort;
    expect(f("high")).toBe("high");
    expect(f("turbo")).toBeUndefined();
  });
});

describe("parseAgentFile", () => {
  it("reads frontmatter and prompt", () => {
    const { name, def } = parseAgentFile("---\nname: test-runner\ndescription: Use when testing\ntools: Bash, Read\nmodel: haiku\n---\n\nYou run tests.\n");
    expect(name).toBe("test-runner");
    expect(def).toEqual({ description: "Use when testing", prompt: "You run tests.", tools: ["Bash", "Read"], model: "haiku" });
  });

  it("every file in agents/ parses and matches the AGENTS list", () => {
    const party = loadAgents();
    expect(Object.keys(party).sort()).toEqual(AGENTS.filter((a) => a !== "brain").sort());
    // Only the planner may use Opus (it's expensive), and no description tells Claude to call it unprompted.
    for (const [name, def] of Object.entries(party)) {
      if (name !== "planner") expect(def.model).not.toBe("opus");
      expect(def.description).not.toMatch(/PROACTIVELY/);
    }
  });
});

describe("e2e allowlist", () => {
  it("allows Playwright only in the no-download form, and only when executing", () => {
    expect(allowedTools("execute")).toContain("Bash(npx --no playwright test:*)");
    expect(allowedTools("execute")).not.toContain("Bash(npx playwright test:*)");
    expect(allowedTools("plan")).not.toContain("Bash(npx --no playwright test:*)");
  });
});
