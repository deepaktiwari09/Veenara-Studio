// --verify also hashes the existing image weights and records them in Studio.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const profile = mkdtempSync(join(tmpdir(), "studio-models-"));
const exe = process.argv[2] ? resolve(process.argv[2]) : join(process.env.LOCALAPPDATA,"Veenara Studio","veenara-studio.exe");
const child = spawn(exe, [], {env:{...process.env,WEBVIEW2_USER_DATA_FOLDER:profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port=0"}});
async function until(check, attempts=150) {
  for(let i=0;i<attempts;i++) {
    const value=await check();
    if(value) return value;
    await delay(100);
  }
  throw Error(`Timeout: ${check}`);
}
let ws;
try {
  const port=await until(()=>{
    for(const sub of ["EBWebView",""]) {
      try { return parseInt(readFileSync(join(profile,sub,"DevToolsActivePort"),"utf8")); } catch {}
    }
  });
  const page=await until(async()=> (await (await fetch(`http://127.0.0.1:${port}/json`)).json())
    .find(p=>p.type==="page" && p.url.includes("tauri.localhost")));
  ws=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{ws.onopen=ok;ws.onerror=fail;});
  let id=0;
  function evaluate(expression) {
    return new Promise((ok,fail)=>{
      ws.onmessage=event=>{
        const msg=JSON.parse(event.data);
        if(msg.id!==id)return;
        if(msg.error||msg.result.exceptionDetails) fail(Error(JSON.stringify(msg)));
        else ok(msg.result.result.value);
      };
      ws.send(JSON.stringify({id:++id,method:"Runtime.evaluate",params:{expression,returnByValue:true}}));
    });
  }
  await until(()=>evaluate(`!!document.querySelector('[aria-label="AI models"]')`));
  if (process.argv.includes("--setup")) {
    await evaluate(`document.querySelector('[aria-label="Applications"]').click()`);
    await until(()=>evaluate(`!!Array.from(document.querySelectorAll("button")).find(b=>b.innerText.includes("Canvas model setup"))`));
    await evaluate(`Array.from(document.querySelectorAll("button")).find(b=>b.innerText.includes("Canvas model setup")).click()`);
  } else await evaluate(`document.querySelector('[aria-label="AI models"]').click()`);
  await until(()=>evaluate(`!!document.querySelector('.models .package input')`));
  const ids=await evaluate(`Array.from(document.querySelectorAll('.package input'),p=>p.id)`);
  console.log(ids,await evaluate(`document.querySelector('[role="alert"]')?.innerText`));
  const profiles=JSON.parse(readFileSync(new URL("../src-tauri/image-profiles.json",import.meta.url),"utf8"));
  for(const {id} of profiles) assert.ok(ids.includes(id),`Missing ${id}`);
  for(const model of ["minimax-h3-image-q6_k","ming-image-0.2-design-q4_k_m"]) {
    assert.ok(ids.includes(model),`Missing ${model}`);
    const row=await evaluate(`document.getElementById('${model}').closest('.package').innerText`);
    console.log(row);
    if(process.argv.includes("--installed")) assert.match(row,/Found locally|Verified/);
    await evaluate(`document.getElementById('${model}').click()`);
  }
  console.log(await evaluate(`document.querySelector('.modelbar').innerText`));
  assert.equal(await evaluate(`document.querySelectorAll('.package input:checked').length`),2);
  if(process.argv.includes("--installed")) assert.ok(await evaluate(`document.querySelector('.modelbar').innerText.includes("Verify offline")`));
  if(process.argv.includes("--verify")) {
    await evaluate(`Array.from(document.querySelectorAll('.modelbar button')).find(b=>b.innerText.includes('Verify offline')).click()`);
    const result=await until(()=>evaluate(`document.querySelector('.models [role="alert"]')?.innerText ||
      (document.querySelectorAll('.package input:checked ~ .verified').length===2 && 'Verified both image models')`),3600);
    assert.equal(result,'Verified both image models');
    console.log(result);
  }
} finally {
  ws?.close();
  if(child.exitCode===null) execFileSync("powershell.exe",["-NoProfile","-Command",`(Get-Process -Id ${child.pid}).CloseMainWindow()`]);
  await until(()=>child.exitCode!==null);
  rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
}
