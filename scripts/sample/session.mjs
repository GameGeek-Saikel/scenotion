import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdir, appendFile } from "node:fs/promises";
import path from "node:path";
import { startTestServer } from "../testServer.mjs";

export async function session(run, directory = "master", context = "full") {
  const root = process.env.SCENOTION_DATA_DIR = path.resolve(".cache/seed-" + directory);
  process.env.SCENOTION_OUTPUT_DIR = path.join(root, "output");
  process.env.SCENOTION_AI_INBOX = directory === "master" ? path.resolve(".cache/seed-inbox") : path.join(root, "inbox");
  await mkdir(root, { recursive: true });
  const { server, port, origin } = await startTestServer(root, directory === "master" ? 5577 : 16677);
  const client = new Client({ name: "Seed Geometry", version: "1.0.0" });
  try {
    // Configure only the disposable production library.
    const url = origin + "/__scenotion/narration/plugins";
    const c = await (await fetch(url)).json();
    const res = await fetch(url, { method: "POST", headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
      body: JSON.stringify({ action: "save", scope: "global", selection: c.global, profiles: c.profiles,
        revision: c.revision, settings: { "scenotion.ai": { mode: "auto" } } }) });
    if (!res.ok) throw Error(await res.text());
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ["scripts/mcp.mjs"],
      env: { SCENOTION_PORT: String(port), SCENOTION_CONTEXT: context } }));
    const call = async (name, args = {}, inspect) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 180000 });
      const text = result.content[0].text;
      if (result.isError) throw Error(name + " " + text.slice(0, 1500));
      inspect?.(result.content);
      let data;
      try { data = JSON.parse(text); } catch { data = text; }
      const input = name === "execute" ? args.args : args;
      await appendFile(path.join(root, "mcp.jsonl"), JSON.stringify({ time: new Date(), name,
        tool: name === "execute" ? args.name : undefined, project: input.project, section: input.section,
        revision: data?.revision, preview: input.preview, status: data?.status }) + "\n");
      return data;
    };
    await run(call, client, root, origin);
  } finally {
    await client.close();
    await server.close();
  }
}
