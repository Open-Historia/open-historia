// Optional real-browser gate. Run with node scripts/test-designer-configuration-fit.mjs
// CHROME_PATH may point to any installed Chromium-compatible executable.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {build} from "esbuild";
import {transformSync} from "@babel/core";
const root=fileURLToPath(new URL("..",import.meta.url));
const chrome=process.env.CHROME_PATH||[
 "C:/Program Files/Google/Chrome/Application/chrome.exe",
 "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
 "/usr/bin/google-chrome","/usr/bin/chromium","/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
].find(p=>fs.existsSync(p));
assert.ok(chrome,"Set CHROME_PATH to an installed Chromium browser.");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"oh-designer-fit-"));
const keep=process.env.DESIGNER_FIT_REPORT;
const screenshots=process.env.DESIGNER_FIT_SCREENSHOTS;
const results=[];
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let browser,ws;
try{
 await build({absWorkingDir:root,entryPoints:["scripts/designer-configuration-fit-fixture.jsx"],plugins:[{name:"production-react-compiler",setup(b){b.onLoad({filter:/Designer(?:(?:Simulation|RulesAI)Workspace|DocumentEditor)\.jsx$/},args=>({contents:transformSync(fs.readFileSync(args.path,"utf8"),{filename:args.path,babelrc:false,configFile:false,parserOpts:{plugins:["jsx"]},plugins:[["babel-plugin-react-compiler"]]}).code,loader:"jsx"}));}},{name:"mock-writing-only",setup(b){b.onResolve({filter:/main\.jsx$/},args=>args.importer.endsWith("scenarioPromptWriting.js")?{path:"writing",namespace:"mock"}:null);b.onLoad({filter:/.*/,namespace:"mock"},()=>({contents:"export const callAI=(...args)=>window.mockPromptWriting(...args);",loader:"js"}));}}],bundle:true,platform:"browser",format:"iife",outfile:path.join(tmp,"fixture.js"),jsx:"automatic",define:{"import.meta.env":JSON.stringify({BASE_URL:"/",MODE:"test"})},logLevel:"error"});
 const html=path.join(tmp,"fixture.html");
 fs.writeFileSync(html,'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><style>:root{--oh-grey-bg:#12201a;--oh-grey-surface:#263a31;--oh-grey-border:#50655c;--oh-grey-muted:#bdd0c9;--oh-grey-text:#fff;--oh-ui-accent:#34d399;--oh-grey-border-strong:#708980;--oh-grey-raised:#283d33}*{box-sizing:border-box}body{font:16px Arial;color:white;background:#12201a}button{font:inherit;color:inherit}.fixture-inner{padding:12px}</style><div id="root"></div><pre id="result" hidden></pre><script src="fixture.js"></script>');
 const widths=process.env.DESIGNER_FIT_WIDTHS?.split(",").map(Number)||[1920,1653,1400,1251,1101,900,761,600,390];
 const modes=["configuration"];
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
  await cdp("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
  await cdp("Page.navigate",{url});
  let result;
  for(let i=0;i<1200;i++){
   await sleep(100);
   const value=await cdp("Runtime.evaluate",{expression:"location.href === "+JSON.stringify(url)+" ? document.getElementById('result')?.textContent : null",returnByValue:true}).catch(()=>null);
   const body=value?.result?.value;
   if(body){result=JSON.parse(body);break;}
  }
  assert.ok(result,"Browser did not complete matrix "+width+"/"+mode);
  if(screenshots){fs.mkdirSync(screenshots,{recursive:true});const shot=await cdp("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(screenshots,"outline-"+width+".png"),Buffer.from(shot.data,"base64"));}
  results.push(result);
  console.log(JSON.stringify({width,tested:result.tested,failures:result.failures?.length,error:result.error,examples:result.failures?.slice(0,5)}));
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
assert.ok(results.every(r=>!r.error&&r.failures.length===0),"Designer layout regression; inspect DESIGNER_FIT_REPORT or failure examples.");
console.log("PASS: "+results.reduce((n,r)=>n+r.tested,0)+" configuration view/geometry cases");
