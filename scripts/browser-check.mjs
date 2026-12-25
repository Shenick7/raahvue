import {chromium as pw} from "playwright";
import {preview} from "vite";
import assert from "node:assert/strict";
const server=await preview();
const browser=await pw.launch({args:["--enable-unsafe-swiftshader"]});
try {
for(const [width,height] of [[390,844],[390,664],[844,390],[1280,800],[375,812]]){
const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<900});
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
  for(const mode of ["night","dense","auto","focus","light","rain","beam"]){
    api.setPreset(mode);
    for(let i=0;i<8;i++) await frame();
    g.drawImage(canvas,0,0,320,180);
    levels[mode]=[160,189,219,276].map(x=>g.getImageData(x,90,1,1).data[1]);
  }
  // Low-amplitude sensor grain beside a broad bright patch. At full
  // strength neither a white plateau nor high-amplitude speckle is useful.
  const grain=paint.createImageData(320,180);
  let seed=41;
  for(let i=0;i<320*180;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const v=(i%320<180?90:214)+(seed%7)-3;
    grain.data.set([v,v,v,255],4*i);
  }
  paint.putImageData(grain,0,0);
  const noisy=new DataTransfer();
  noisy.items.add(new File([await new Promise(r=>lamp.toBlob(r))],"grain.png",{type:"image/png"}));
  input.files=noisy.files;
  input.dispatchEvent(new Event("change"));
  for(let i=0;i<20;i++)await frame();
  api.setCompare(false);api.setStrength(1);api.setPreset("dense");
  for(let i=0;i<8;i++)await frame();
  g.drawImage(canvas,0,0,320,180);
  const patch=(x)=>Array.from(g.getImageData(x,50,64,64).data).filter((_,i)=>i%4===1);
  const dark=patch(48),bright=patch(220);
  const average=a=>a.reduce((n,v)=>n+v,0)/a.length;
  const mean=average(dark);
  const noise=Math.sqrt(average(dark.map(v=>(v-mean)**2)));
  // Night high-beam + rain glare: white LED halo, dark shoulder, red brake
  // lamp, wet-road specular streak, and a faint lane dash.
  const night=document.createElement("canvas");
  night.width=320; night.height=180;
  const ng=night.getContext("2d");
  ng.fillStyle="#0c0e12"; ng.fillRect(0,0,320,180);
  ng.fillStyle="#16181c"; ng.fillRect(0,108,320,72);
  const halo=ng.createRadialGradient(168,78,4,168,78,78);
  halo.addColorStop(0,"rgba(255,250,230,0.98)");
  halo.addColorStop(0.18,"rgba(255,236,180,0.55)");
  halo.addColorStop(1,"rgba(255,220,140,0)");
  ng.fillStyle=halo; ng.beginPath(); ng.arc(168,78,78,0,2*Math.PI); ng.fill();
  ng.fillStyle="#f4f1e4"; ng.fillRect(70,142,46,6);
  ng.fillStyle="rgba(210,220,235,0.72)"; ng.fillRect(40,128,240,10);
  ng.fillStyle="#e02822"; ng.beginPath(); ng.arc(248,96,9,0,2*Math.PI); ng.fill();
  const nightBlob=await new Promise(r=>night.toBlob(r));
  const nightTransfer=new DataTransfer();
  nightTransfer.items.add(new File([nightBlob],"night-beam.png",{type:"image/png"}));
  input.files=nightTransfer.files;
  input.dispatchEvent(new Event("change"));
  for(let i=0;i<24;i++) await frame();
  api.setCompare(false); api.setStrength(1);
  const sample=(x,y)=>{g.drawImage(canvas,0,0,320,180);return Array.from(g.getImageData(x,y,1,1).data)};
  api.setPreset("off");
  for(let i=0;i<4;i++) await frame();
  const rawCore=sample(168,78), rawHalo=sample(188,78), rawShoulder=sample(48,150), rawBrake=sample(248,96), rawSpec=sample(120,132), rawLane=sample(92,145);
  api.setPreset("beam");
  for(let i=0;i<10;i++) await frame();
  const beamCore=sample(168,78), beamHalo=sample(188,78), beamShoulder=sample(48,150), beamBrake=sample(248,96), beamSpec=sample(120,132), beamLane=sample(92,145);
  return {noise,peak:average(bright),zero,samples,raw,auto,levels,focus,stable,repeated,wipe,version:api.getState().gl.version,beam:{rawCore,rawHalo,rawShoulder,rawBrake,rawSpec,rawLane,beamCore,beamHalo,beamShoulder,beamBrake,beamSpec,beamLane}};
});
console.log("SYNTHETIC",width,JSON.stringify(result));
assert.ok(result.noise < (width===844 ? 8 : 6) && result.peak < 248 && result.peak > 100,"grain or highlight regression");
if(width===844)assert.equal(result.version,0);
for (const values of Object.values(result.levels)) assert.ok(values.every((v,i)=>i===0||values[i-1]>v),"Lamp brightness inverted: "+values);
{
  const b=result.beam;
  const luma=(p)=>0.299*p[0]+0.587*p[1]+0.114*p[2];
  assert.ok(luma(b.beamHalo) < luma(b.rawHalo)-6, "high-beam halo was not suppressed");
  assert.ok(luma(b.beamCore) > luma(b.beamHalo)+8, "headlight core collapsed into the halo");
  assert.ok(luma(b.beamCore) > 140, "headlight core turned into a grey hole");
  assert.ok(luma(b.beamShoulder) > luma(b.rawShoulder)+4, "dark road shoulder was not lifted");
  assert.ok(b.beamBrake[0] > b.beamBrake[1]+18 && b.beamBrake[0] > b.beamBrake[2]+18, "brake-light chroma was lost");
  assert.ok(luma(b.beamSpec) < luma(b.rawSpec)-4, "wet-road specular streak was not tamed");
  assert.ok(luma(b.beamLane) > luma(b.beamShoulder)+6, "lane marking contrast collapsed");
}
assert.deepEqual(result.zero,result.raw);
assert.deepEqual(result.raw,[180,198,180,198]);
assert.deepEqual(result.samples.slice(0,2),[180,198]);
// Local-region dehaze pulls the veil instead of the old global stretch,
// so the 180/198 step stays ordered with a smaller recovered gap.
assert.ok(result.samples[3]>result.samples[2] && result.samples[3]-result.samples[2]>6);
assert.ok(result.auto[3]>result.auto[2] && result.auto[3]-result.auto[2]>6);
assert.ok(result.focus[3]>result.focus[2] && result.focus[3]-result.focus[2]>6,"Focus failed to expand a low contrast step");
assert.ok(Math.abs(result.samples[2]-180)>8 || Math.abs(result.samples[3]-198)>8,"Dense Fog left the synthetic bands unchanged");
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
const beamButton=page.locator(mobile?"#presets [data-preset=beam]":"#railPresets [data-preset=beam]");
if(mobile) await page.evaluate(()=>document.querySelector("#btnMode").click());
await beamButton.click();
assert.equal(await page.evaluate(()=>window.__clearlane.getState().preset),"beam");
assert.match(await beamButton.textContent(),/High-Beam/);
assert.match(await beamButton.textContent(),/Rain Glare/);
assert.equal(await page.locator('#btnMode').textContent(),"High-Beam Glare");
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await page.setInputFiles("#file",{name:"broken.png",mimeType:"image/png",buffer:Buffer.from("invalid")});
await page.waitForFunction(()=>document.querySelector("#toast").textContent.includes("Could not read"));
assert.equal(await page.evaluate(()=>window.__clearlane.getState().source),"image");
await page.evaluate(()=>document.querySelector("#btnHome").click());
assert.ok(await page.evaluate(async()=>!!(await caches.match("/foggy-highway.jpg"))));
await page.locator("[data-testid=fog-photo]").click();
await page.waitForFunction(()=>window.__clearlane.getState().source==="image");
if(width===1280){
  await page.keyboard.down(" ");
  await page.waitForFunction(()=>window.__clearlane.getState().holdOriginal===true);
  await page.keyboard.up(" ");
  await page.waitForFunction(()=>window.__clearlane.getState().holdOriginal===false);
}
await page.evaluate(()=>document.querySelector('button[data-view="planner"]').click());
await page.waitForFunction(()=>document.querySelector("#plannerCards").textContent.includes("Choose a route first"));
assert.equal(await page.locator(".plan-card.best").count(),0);
await page.evaluate(()=>document.querySelector("#btnInfoChrome").click());
await page.waitForSelector("#about.open");
await page.evaluate(()=>document.querySelector('button[data-view="cockpit"]').click());
await page.waitForFunction(()=>document.body.dataset.view==="cockpit"&&!document.querySelector("#about").classList.contains("open")&&document.querySelector("#sheetBackdrop").classList.contains("hidden"));
if(width===1280){
  await ctx.setOffline(false);
  await page.evaluate(()=>window.__clearlane.setHazards(true));
  await page.waitForFunction(()=>["ml","offline"].includes(window.__clearlane.getState().aiStatus),null,{timeout:20000});
  console.log("MODEL availability",await page.evaluate(()=>window.__clearlane.getState().aiStatus));
  await page.evaluate(()=>window.__clearlane.setHazards(false));
}
if(width===390 || width===844){
  await page.evaluate(()=>{
    document.querySelector("#btnHome").click();
    const scene=document.createElement("canvas");
    scene.width=320;scene.height=180;
    const g=scene.getContext("2d");
    let tick=0;
    const paint=()=>{
      g.fillStyle="#222";g.fillRect(0,0,320,180);
      for(let i=0;i<10;i++){
        g.fillStyle=i%2?"red":"white";
        g.fillRect((tick+i*31)%320,60,16,28);
      }
      tick++;
    };
    paint();
    const stream=scene.captureStream(15);
    const timer=setInterval(paint,67);
    window.stopPainting=()=>clearInterval(timer);
    Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value:async()=>stream});
    document.querySelector("#btnCamera").click();
  });
  await page.waitForFunction(()=>window.__clearlane.getState().source==="camera");
  await page.locator("#btnHazard").click();
  await page.waitForFunction(()=>window.__clearlane.getState().aiStatus==="offline");
  await page.waitForTimeout(600);
  const state=await page.evaluate(()=>window.__clearlane.getState());
  assert.equal(state.tracks.length,0);
  assert.equal(state.alerts.length,0);
  const controls=await page.locator("#camTools").boundingBox();
  const bar=await page.locator(".strength-bar").boundingBox();
  assert.ok(controls.y+controls.height<=bar.y,"Camera controls overlap Strength");
  await page.locator("#btnHazard").click();
  if(width===390){
    await ctx.setOffline(false);
    await page.evaluate(()=>{
      // Simulate a model download which never returns.
      window.Worker=class {terminate(){window.workerStopped=true}};
    });
    await page.locator("#btnHazard").click();
    await page.waitForFunction(()=>window.__clearlane.getState().aiStatus==="loading");
    await page.locator("#btnCompare").click();
    await page.locator("#btnHazard").click();
    assert.ok(await page.evaluate(()=>window.workerStopped));
    await page.evaluate(()=>{
      window.stopPainting();
      Object.defineProperty(document.querySelector("#vid"),"currentTime",{get:()=>3});
    });
    await page.waitForFunction(()=>document.querySelector("#landErr").textContent.includes("stopped updating"));
    assert.equal(await page.evaluate(()=>window.__clearlane.getState().source),null);
  }
  console.log("PASS camera, overlay and controls",width);
}
assert.deepEqual(errors,[]);
console.log("PASS filters, failed upload, offline photo, planner and Info dismissal",width,height);
await ctx.close();
}
}finally{await browser.close();server.httpServer.close();process.exitCode=process.exitCode||0}
