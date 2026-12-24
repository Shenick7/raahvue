import {chromium as pw} from "playwright";
import {preview} from "vite";
import assert from "node:assert/strict";
const server=await preview();
const browser=await pw.launch({args:["--enable-unsafe-swiftshader"]});
try {
for(const [width,height] of [[390,844],[844,390],[1280,800],[375,812]]){
const ctx=await browser.newContext({viewport:{width,height}});
const page=await ctx.newPage();
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
page.setDefaultTimeout(8000);
await page.route("https://**/*",r=>r.abort());
if(width===844)await page.addInitScript(()=>{Object.defineProperty(window,"localStorage",{get(){throw new Error("blocked")}});const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return type.includes("webgl")?null:get.call(this,type,...args)}});
if(width===375)await page.addInitScript(()=>{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return type==="webgl2"?null:get.call(this,type,...args)}});
await page.goto("http://127.0.0.1:4173/");
await page.click("#btnSafetyAck");
await page.waitForSelector("#safetyGate",{state:"hidden"});
await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
await ctx.setOffline(true);
await page.reload();
await page.waitForSelector("[data-testid=fog-photo]",{state:"attached"});
if(await page.isVisible("#btnSafetyAck")) await page.click("#btnSafetyAck");
assert.equal(await page.locator("[data-testid=fog-photo]").count(),1);
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
const result=await page.evaluate(async()=>{
  const c=document.createElement("canvas"); c.width=320;c.height=180;
  const g=c.getContext("2d");
  for(let i=0;i<4;i++){
    const v=i%2?198:180;
    g.fillStyle="rgb("+v+","+v+","+v+")";
    g.fillRect(i*80,0,80,180);
  }
  const blob=await new Promise(r=>c.toBlob(r));
  const dt=new DataTransfer();dt.items.add(new File([blob],"bands.png",{type:"image/png"}));
  const input=document.querySelector("#file");input.files=dt.files;input.dispatchEvent(new Event("change"));
  const frame=()=>new Promise(r=>requestAnimationFrame(r));
  for(let i=0;i<60&&window.__clearlane.getState().source!=="image";i++)await frame();
  const api=window.__clearlane;
  api.setPreset("dense");api.setCompare(true);api.setSplit(0.5);
  for(let i=0;i<6;i++)await frame();
  const canvas=document.querySelector("#gl");
  function read(){g.drawImage(canvas,0,0,320,180);return [40,120,200,280].map(x=>g.getImageData(x,90,1,1).data[1])}
  const samples=read();api.setPreset("off");api.setCompare(false);
  await frame();await frame();
  const raw=read();api.setPreset("auto");
  for(let i=0;i<30;i++)await frame();
  const auto=read();
  api.setPreset("focus");
  for(let i=0;i<10;i++)await frame();
  const focus=read();
  api.setStrength(0);
  await frame();await frame();
  const zero=read();
  api.setStrength(0.9);
  await frame();await frame();
  const stable=read();
  for(let i=0;i<8;i++)await frame();
  const repeated=read();
  api.setCompare(true);api.setSplit(0.5);
  await frame();await frame();
  const wipe=read();
  api.setCompare(false);
  // A lamp must remain brighter than its halo, even at maximum glare
  // suppression. Use a fresh source to reset the temporal accumulator.
  const lamp = document.createElement("canvas");
  lamp.width=320; lamp.height=180;
  const paint=lamp.getContext("2d");
  for (const [radius,level] of [[250,46],[76,145],[42,192],[15,252]]) {
    paint.fillStyle="rgb("+level+","+level+","+level+")";
    paint.beginPath();paint.arc(160,90,radius,0,2*Math.PI);paint.fill();
  }
  const item = await new Promise(r=>lamp.toBlob(r));
  const transfer=new DataTransfer();
  transfer.items.add(new File([item],"lamp.png",{type:"image/png"}));
  input.files=transfer.files;
  input.dispatchEvent(new Event("change"));
  // Source is already "image" from the previous upload, so wait for the
  // lamp frame itself. Loading a photo also turns Compare back on, and
  // the wipe sits on the lamp core at x=160.
  for(let i=0;i<30;i++) await frame();
  api.setCompare(false);
  for(let i=0;i<4;i++) await frame();
  const levels={};
  for(const mode of ["night","dense","auto","focus","light","rain"]){
    api.setPreset(mode);
    for(let i=0;i<8;i++) await frame();
    g.drawImage(canvas,0,0,320,180);
    levels[mode]=[160,189,219,276].map(x=>g.getImageData(x,90,1,1).data[1]);
  }
  return {zero,samples,raw,auto,levels,focus,stable,repeated,wipe,version:api.getState().gl.version};
});
console.log("SYNTHETIC",width,JSON.stringify(result));
if(width===844)assert.equal(result.version,0);
for (const values of Object.values(result.levels)) assert.ok(values.every((v,i)=>i===0||values[i-1]>v),"Lamp brightness inverted: "+values);
assert.deepEqual(result.zero,result.raw);
assert.deepEqual(result.raw,[180,198,180,198]);
assert.deepEqual(result.samples.slice(0,2),[180,198]);
assert.ok(result.samples[3]-result.samples[2]>18);
assert.ok(result.auto[3]-result.auto[2]>18);
assert.ok(result.focus[3]-result.focus[2]>18,"Focus failed to expand a low contrast step");
assert.deepEqual(result.wipe.slice(0,2),result.raw.slice(0,2));
assert.ok(result.wipe.slice(2).every((n,i)=>Math.abs(n-result.repeated[i+2])<=1));
assert.ok(result.repeated.every((n,i)=>Math.abs(n-result.stable[i])<=1));
if(width===390)assert.equal(result.version,2);
if(width===375)assert.equal(result.version,1);
const mobile=width<900;
if(mobile) await page.evaluate(()=>document.querySelector("#btnMode").click());
const focusButton=page.locator(mobile?"#presets [data-preset=focus]":"#railPresets [data-preset=focus]");
await focusButton.click();
assert.equal(await focusButton.getAttribute("aria-pressed"),"true");
assert.equal(await page.evaluate(()=>window.__clearlane.getState().preset),"focus");
assert.equal(await page.locator('#btnMode').textContent(),"Raah Focus");
await page.setInputFiles("#file",{name:"broken.png",mimeType:"image/png",buffer:Buffer.from("invalid")});
await page.waitForFunction(()=>document.querySelector("#toast").textContent.includes("Could not read"));
assert.equal(await page.evaluate(()=>window.__clearlane.getState().source),"image");
await page.evaluate(()=>document.querySelector("#btnHome").click());
assert.ok(await page.evaluate(async()=>!!(await caches.match("/foggy-highway.jpg"))));
await page.locator("[data-testid=fog-photo]").click();
await page.waitForFunction(()=>window.__clearlane.getState().source==="image");
await page.evaluate(()=>document.querySelector('button[data-view="planner"]').click());
await page.waitForFunction(()=>document.querySelector("#plannerCards").textContent.includes("Choose a route first"));
assert.equal(await page.locator(".plan-card.best").count(),0);
await page.evaluate(()=>document.querySelector("#btnInfoChrome").click());
await page.waitForSelector("#about.open");
await page.evaluate(()=>document.querySelector('button[data-view="cockpit"]').click());
await page.waitForFunction(()=>document.body.dataset.view==="cockpit"&&!document.querySelector("#about").classList.contains("open")&&document.querySelector("#sheetBackdrop").classList.contains("hidden"));
assert.deepEqual(errors,[]);
console.log("PASS filters, failed upload, offline photo, planner and Info dismissal",width,height);
await ctx.close();
}
}finally{await browser.close();server.httpServer.close();process.exitCode=process.exitCode||0}
