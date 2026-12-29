// Call one task-board MCP tool over real stdio, the same way Claude does. Handy for debugging.
// Usage: npx tsx scripts/mcp-call.ts <tool> '<json args>'
//   e.g. npx tsx scripts/mcp-call.ts list_quests '{}'
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";

const [tool, json = "{}"] = process.argv.slice(2);
if (!tool) { console.error("Usage: tsx scripts/mcp-call.ts <tool> '<json args>'"); process.exit(2); }

const root = path.resolve(import.meta.dirname, "..");
const transport = new StdioClientTransport({
  command: process.execPath, // node.exe: no shell or .cmd shim needed on Windows
  args: ["--import", "tsx", path.join(root, "src", "mcp", "server.ts")],
  cwd: root,
  stderr: "inherit",
});
const client = new Client({ name: "mcp-call", version: "1.0.0" });
await client.connect(transport);
const r = (await client.callTool({ name: tool, arguments: JSON.parse(json) })) as { content: { text: string }[]; isError?: boolean };
console.log(r.content.map((c) => c.text).join("\n"));
await client.close();
process.exit(r.isError ? 1 : 0);
