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
// For an uninstalled build, pass the Studio Rust test binary as argv[2] and
// --test-bridge <absolute Canvas exe>. Only test binaries accept this override.
const bridge = process.argv.indexOf("--test-bridge");
if (bridge>=0) env.VEENARA_CANVAS_TEST_EXE = fs.realpathSync(process.argv[bridge+1]);
function request(method, params = {}) {
  const args = bridge>=0 ? ["--ignored","--nocapture","canvas_stdio_bridge"] : ["--mcp"];
  const result = spawnSync(process.argv[2], args, {
    env, encoding: "utf8", timeout: 60000, maxBuffer: 4*1024*1024,
    input: JSON.stringify({jsonrpc:"2.0",id:1,method,params})+"\n",
  });
  assert.equal(result.status, 0, result.stderr);
  const reply = JSON.parse(bridge>=0 ? result.stdout.split(/\r?\n/).find(line=>line.startsWith("{")) : result.stdout);
  assert.ok(reply.result,JSON.stringify(reply.error));
  return reply.result;
}
function call(name,args={}) {
  const reply = request("tools/call",{name:`canvas.${name}`,arguments:args});
  assert.ok(!reply.isError,`${name}: ${reply.content[0].text}`);
  const item = reply.content[0];
  if (item.type==="image") {
    assert.equal(item.mimeType,"image/png");
    assert.ok(item.data.startsWith("iVBOR"));
    return item;
  }
  return JSON.parse(item.text);
}
function workflows() {
  const project="Bridge";
  call("select_project",{project});
  const data=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64");
  const file={filename:"sample.png",project};
  const cursor=call("upload_image",{...file,offset:0,data:data.subarray(0,24).toString("base64"),final:false});
  const {id}=call("upload_image",{...file,...cursor,data:data.subarray(24).toString("base64"),final:true});
  call("select_job",{id});
  assert.equal(call("get_workspace").view.id,id);
  call("save_reference",{id,name:"Sample"});
  assert.equal(call("get_library").references.Sample,id);
  call("board_append",{shots:[{action:"Open",selected:id}]});
  assert.equal(call("board_undo").shots.length,0);
  assert.equal(call("board_redo").ready,1);
  assert.ok(fs.existsSync(call("board_export").manifest));
  call("mask_rectangle",{id,x:10,y:10,width:20,height:20});
  assert.equal(call("get_mask",{id}).selected,400);
  assert.equal(call("preview_mask",{id}).type,"image");
  call("separate_layers",{id});
  call("text_add",{id,text:"Hello"});
  assert.equal(call("text_list",{id}).layers[0].text,"Hello");
  const copy=call("text_composite",{id});
  assert.equal(call("compare_images",{id:copy.id,beforeId:id}).type,"image");
  const up=call("upscale_image",{id,scale:2,method:"lanczos"});
  let job=up;
  for(let n=0;n<30 && ["running","queued"].includes(job.state);n++)
    job=call("get_job_status",{id:up.id});
  assert.equal(job.state,"completed",JSON.stringify(job));
  console.log("Cross-process uploads, library, boards, masks, layers, text, images and upscale passed.");
}
try {
  fs.mkdirSync(home, {recursive:true});
  for (const [mode, count] of [["off",0],["read",20],["edit",79],["off",0]]) {
    fs.writeFileSync(path.join(home, "mcp-access.json"), JSON.stringify(mode));
    const tools = request("tools/list").tools.filter(t=>t.name.startsWith("canvas."));
    if (mode==="off") assert.equal(tools.length,0);
    else assert.ok(tools.length >= count);
    console.log(mode, tools.length);
    if (mode==="edit") assert.ok(tools.some(t=>t.name==="canvas.generate_image"));
    if (mode!=="off") {
      assert.equal(tools.some(t=>t.name==="canvas.search_adapters"),mode==="edit");
      const stack=call("get_adapters",{model:"qwen"});
      assert.deepEqual(stack.adapters,[]);
      if(mode==="edit") assert.equal(call("set_adapters",stack).rev,stack.rev+1);
    }
    if (mode==="edit" && process.argv.includes("--workflows")) workflows();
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
