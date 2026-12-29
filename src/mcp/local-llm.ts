// ask_local MCP server (step 18.1): one tool that asks Vikash's local Ollama model. stdio, like task-board.
// Why: summarising a long log or file with a small local model costs no Claude usage.
// Safety: it only talks to Ollama on localhost (never another host), and its answers are labelled as
// "may be wrong", so the brain treats them as hints, not facts. It can't read or write files itself.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";

export const ollamaUrl = () => process.env.QUEST_OLLAMA_URL || "http://127.0.0.1:11434";
export const ollamaModel = () => process.env.QUEST_OLLAMA_MODEL || "qwen3:4b";
export const ASK_LOCAL_TOOL = "mcp__local-llm__ask_local";
const TIMEOUT_MS = 120_000;
const MAX_ANSWER = 8000;

/** Only localhost: a typo or a tampered env var must never send quest text to another machine. */
export function assertLocal(url: string): URL {
  const u = new URL(url);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) || u.protocol !== "http:") {
    throw new Error(`Refusing ${url}: ask_local only talks to Ollama on this PC (http://127.0.0.1:…).`);
  }
  return u;
}

/** Is Ollama running here, with the model? (The runner checks this before offering the tool to a run.) */
export async function ollamaReady(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const base = assertLocal(ollamaUrl());
    const r = await fetchImpl(new URL("/api/tags", base), { signal: AbortSignal.timeout(2000) });
    if (!r.ok) return false;
    const { models } = (await r.json()) as { models?: { name: string }[] };
    return !!models?.some((m) => m.name === ollamaModel());
  } catch {
    return false;
  }
}

export async function askLocal(prompt: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const base = assertLocal(ollamaUrl());
  const r = await fetchImpl(new URL("/api/generate", base), {
    method: "POST",
    headers: { "content-type": "application/json" },
    // think: false = skip the model's long reasoning; we want a short, cheap answer.
    body: JSON.stringify({ model: ollamaModel(), prompt, stream: false, think: false }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`Ollama answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const { response } = (await r.json()) as { response?: string };
  return (response ?? "").trim().slice(0, MAX_ANSWER);
}

export function createLocalLlmServer(fetchImpl: typeof fetch = fetch): McpServer {
  const server = new McpServer({ name: "local-llm", version: "1.0.0" });
  server.registerTool("ask_local", {
    description:
      "Ask a small local model (Ollama, on this PC, no Claude usage) a simple question: summarise a long log or file you paste in, " +
      "explain an error message, list what a function does. Not for writing or reviewing code, and not for decisions: " +
      "its answers can be wrong, so treat them as hints and check anything important yourself.",
    inputSchema: { prompt: z.string().min(1).max(60_000) },
  }, async ({ prompt }) => {
    try {
      const answer = await askLocal(prompt, fetchImpl);
      return { content: [{ type: "text" as const, text: `[local model ${ollamaModel()}, may be wrong]\n${answer}` }] };
    } catch (e) {
      return { content: [{ type: "text" as const, text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
    }
  });
  return server;
}

async function main() {
  await createLocalLlmServer().connect(new StdioServerTransport());
  console.error(`local-llm MCP ready (${ollamaUrl()}, model ${ollamaModel()})`); // stderr: stdout is the protocol
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
