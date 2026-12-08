// Optional real-browser gate. Run with node scripts/test-stats-widget-fit.mjs
// CHROME_PATH may point to any installed Chromium-compatible executable.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {buildSync} from "esbuild";
const root=fileURLToPath(new URL("..",import.meta.url));
const chrome=process.env.CHROME_PATH||[
 "C:/Program Files/Google/Chrome/Application/chrome.exe",
 "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
 "/usr/bin/google-chrome","/usr/bin/chromium","/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
].find(p=>fs.existsSync(p));
assert.ok(chrome,"Set CHROME_PATH to an installed Chromium browser.");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"oh-stat-fit-"));
const keep=process.env.STATS_FIT_REPORT;
const results=[];
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let browser,ws;
try{
 buildSync({absWorkingDir:root,entryPoints:["scripts/stats-widget-fit-fixture.jsx"],bundle:true,platform:"browser",format:"iife",outfile:path.join(tmp,"fixture.js"),jsx:"automatic",define:{"import.meta.env":JSON.stringify({BASE_URL:"/",MODE:"test"})},logLevel:"error"});
 const html=path.join(tmp,"fixture.html");
 fs.writeFileSync(html,'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><style>:root{--oh-grey-bg:#12201a;--oh-grey-surface:#263a31;--oh-grey-border:#50655c;--oh-grey-muted:#bdd0c9;--oh-grey-text:#fff;--oh-ui-accent:#34d399;--oh-grey-border-strong:#708980;--oh-grey-raised:#283d33}*{box-sizing:border-box}body{font:16px Arial;color:white;background:#12201a}button{font:inherit;color:inherit}.fixture-inner{padding:12px}</style><div id="root"></div><pre id="result"></pre><script src="fixture.js"></script>');
 const widths=process.env.STATS_FIT_WIDTHS?.split(",").map(Number)||[230,360,540,700,900];
 const modes=process.env.STATS_FIT_MODES?.split(",")||["player","preview","edit"];
 const profile=path.join(tmp,"profile");
 browser=spawn(chrome,["--headless=new","--disable-gpu","--no-first-run","--disable-background-networking","--disable-background-timer-throttling","--window-size=1400,900","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 const portFile=path.join(profile,"DevToolsActivePort");
 for(let i=0;i<200&&!fs.existsSync(portFile);i++)await sleep(50);
 const port=Number(fs.readFileSync(portFile,"utf8").split("\n")[0]);
 const targets=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
 const target=targets.find(t=>t.type==="page");
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true});});
 let seq=0;
 const pending=new Map();
 ws.addEventListener("message",event=>{
  const message=JSON.parse(event.data),cb=pending.get(message.id);
  if(cb){pending.delete(message.id);if(message.error)cb.reject(new Error(message.error.message));else cb.resolve(message.result);}
 });
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 for(const width of widths)for(const mode of modes){
  // New document, not just a hash change; each case starts from fresh state.
  const url=pathToFileURL(html).href+"?case="+width+"-"+mode+"#width="+width+"&mode="+mode;
  await cdp("Page.navigate",{url});
  let result;
  for(let i=0;i<1200;i++){
   await sleep(100);
   const value=await cdp("Runtime.evaluate",{expression:"location.href === "+JSON.stringify(url)+" ? document.getElementById('result')?.textContent : null",returnByValue:true}).catch(()=>null);
   const body=value?.result?.value;
   if(body){result=JSON.parse(body);break;}
  }
  assert.ok(result,"Browser did not complete matrix "+width+"/"+mode);
  results.push(result);
  console.log(JSON.stringify({width,mode,tested:result.tested,fallbacks:result.fallbacks,failures:result.failures?.length,error:result.error,examples:result.failures?.slice(0,3)}));
 }
}finally{
 if(keep)fs.writeFileSync(keep,JSON.stringify(results,null,2));
 ws?.close();
 if(browser&&browser.exitCode===null){
  browser.kill();
  await Promise.race([new Promise(resolve=>browser.once("exit",resolve)),sleep(3000)]);
 }
 try{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(error){console.warn("Temporary browser directory retained:",tmp,error.message);}
}
assert.ok(results.every(r=>!r.error&&r.failures.length===0),"Widget fit regression; inspect STATS_FIT_REPORT or failure examples.");
console.log("PASS: "+results.reduce((n,r)=>n+r.tested,0)+" widget size/surface cases");
