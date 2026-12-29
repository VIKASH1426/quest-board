// Quest templates (step 16.3): ready-made quest text for common jobs. They only fill the wizard;
// Vikash edits the <placeholders>, and the quest goes through the normal plan → seal → Trial flow.
import type { Difficulty } from "./types";

export interface QuestTemplate {
  id: string;
  name: string;
  title: string;
  description: string;
  difficulty: Difficulty | null; // a guess; the brain sets the real one when planning
}

export const QUEST_TEMPLATES: QuestTemplate[] = [
  {
    id: "add-tests",
    name: "Add tests",
    title: "Add tests for <file or function>",
    difficulty: "silver",
    description: [
      "Add tests for <file or function>.",
      "",
      "- Cover the normal cases, the edge cases (empty input, zero, very large values) and the error paths.",
      "- Use the project's existing test framework and file naming. Don't add a new test library.",
      "- Don't change the code under test. If a test shows a real bug, mark that test as skipped with a note, and list the bug in the report.",
      "",
      "Done when: the new tests pass and the report lists what's covered and any bugs found.",
    ].join("\n"),
  },
  {
    id: "explain-folder",
    name: "Explain a folder",
    title: "Explain how <folder> works",
    difficulty: "bronze",
    description: [
      "Explain how the code in <folder> works, for someone new to this project.",
      "",
      "- Read only; don't change any code.",
      "- Write the explanation into docs/<folder-name>.md: what the folder is for, the main files and how they connect, the flow of one typical call, and anything surprising.",
      "- Plain language; define jargon the first time.",
      "",
      "Done when: the doc exists and the report says where it is.",
    ].join("\n"),
  },
  {
    id: "upgrade-dependency",
    name: "Upgrade a dependency",
    title: "Upgrade <package> to <version>",
    difficulty: "silver",
    description: [
      "Upgrade <package> from its current version to <version>.",
      "",
      "- Read the package's changelog for breaking changes between the two versions, and list them in the plan.",
      "- The install itself needs Vikash's seal: ask for the exact command with request_approval (e.g. Bash(npm install <package>@<version>)).",
      "- Fix whatever the upgrade breaks. Don't upgrade other packages.",
      "",
      "Done when: package.json and the lockfile show the new version, tests and typecheck pass, and the report lists what changed.",
    ].join("\n"),
  },
  {
    id: "security-check",
    name: "Security check",
    title: "Security check of <folder or whole project>",
    difficulty: "silver",
    description: [
      "Do a security review of <folder or whole project>, with the security-reviewer.",
      "",
      "- Look for: secrets in code, injection (SQL, shell, paths), unsafe input handling, missing auth checks, risky dependencies.",
      "- Report findings by severity with file and line. Fix only clear, small, low-risk issues; list the rest.",
      "- No new tools or installs.",
      "",
      "Done when: the report lists each finding with severity and whether it was fixed.",
    ].join("\n"),
  },
];
