// Step 18.1: ask_local. Ollama is faked here (no dependency on it running); the real one is checked by hand.
import { afterEach, describe, expect, it } from "vitest";
import { buildArgs } from "../src/runner/claude-args";
import { ASK_LOCAL_TOOL, askLocal, assertLocal, ollamaReady } from "../src/mcp/local-llm";

const fakeFetch = (handler: (url: string, body: unknown) => unknown, status = 200) =>
  (async (url: URL | string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    return new Response(JSON.stringify(handler(String(url), body)), { status });
  }) as typeof fetch;

afterEach(() => { delete process.env.QUEST_OLLAMA_URL; delete process.env.QUEST_OLLAMA_MODEL; });

describe("ask_local (18.1)", () => {
  it("only talks to Ollama on this PC", () => {
    expect(() => assertLocal("http://127.0.0.1:11434")).not.toThrow();
    expect(() => assertLocal("http://localhost:11434")).not.toThrow();
    expect(() => assertLocal("http://192.168.1.5:11434")).toThrow(/only talks to Ollama on this PC/);
    expect(() => assertLocal("https://api.example.com")).toThrow();
  });

  it("ready only when Ollama answers and has the model", async () => {
    expect(await ollamaReady(fakeFetch(() => ({ models: [{ name: "qwen3:4b" }] })))).toBe(true);
    process.env.QUEST_OLLAMA_MODEL = "llama9:70b";
    expect(await ollamaReady(fakeFetch(() => ({ models: [{ name: "qwen3:4b" }] })))).toBe(false);
    expect(await ollamaReady((async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch)).toBe(false);
    process.env.QUEST_OLLAMA_URL = "http://10.0.0.1:11434";
    expect(await ollamaReady(fakeFetch(() => ({ models: [{ name: "llama9:70b" }] })))).toBe(false); // never asked
  });

  it("asks /api/generate without streaming or thinking, and returns the answer", async () => {
    let sent: { url: string; body: unknown } | null = null;
    const answer = await askLocal("Summarise: tests passed", fakeFetch((url, body) => { sent = { url, body }; return { response: "  All good.  " }; }));
    expect(answer).toBe("All good.");
    expect(sent).toEqual({ url: "http://127.0.0.1:11434/api/generate", body: { model: "qwen3:4b", prompt: "Summarise: tests passed", stream: false, think: false } });
  });

  it("the run allows the tool only when it's offered", () => {
    const base = { mode: "execute" as const, questId: 1, mcpConfig: "m", agentsFile: "a" };
    expect(buildArgs({ ...base, localLlm: true })).toContain(ASK_LOCAL_TOOL);
    expect(buildArgs(base)).not.toContain(ASK_LOCAL_TOOL);
  });
});
