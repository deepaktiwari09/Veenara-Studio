// Exercise the real registered Canvas through the Studio bridge with isolated settings.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-canvas-"));
const home = path.join(root, "OpenSchooler", "Veenara", "Canvas");
const env = { ...process.env, LOCALAPPDATA: root, APPDATA: root, VEENARA_CANVAS_HOME: home };
const shared = path.join(process.env.LOCALAPPDATA, "OpenSchooler", "Veenara");
env.VEENARA_CANVAS_PYTHON = ["Canvas", "Forge"]
  .map((editor) => path.join(shared, editor, "runtime", "Scripts", "python.exe"))
  .find((exe) => fs.existsSync(exe));
function request(method, params = {}) {
  const result = spawnSync(process.argv[2], ["--mcp"], {
    env, encoding: "utf8", timeout: 60000,
    input: JSON.stringify({jsonrpc:"2.0",id:1,method,params})+"\n",
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).result;
}
try {
  fs.mkdirSync(home, {recursive:true});
  for (const [mode, count] of [["off",0],["read",4],["edit",7],["off",0]]) {
    fs.writeFileSync(path.join(home, "mcp-access.json"), JSON.stringify(mode));
    const tools = request("tools/list").tools.filter(t=>t.name.startsWith("canvas."));
    assert.equal(tools.length, count);
    if (mode==="read") {
      const info = request("tools/call",{name:"canvas.get_capabilities",arguments:{}});
      assert.ok(JSON.parse(info.content[0].text).models);
      assert.ok(!tools.some(t=>t.name==="canvas.generate_image"));
    }
  }
  console.log("Canvas bridge: off, read, capabilities, edit, revocation passed.");
} finally {
  fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
}
