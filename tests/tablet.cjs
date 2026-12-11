const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const{chromium}=require('./browser-runtime.cjs');
(async()=>{
 const root=path.resolve(process.argv[2]),b=await chromium.launch({channel:'msedge',headless:true});
 const results=[];
 for(const viewport of [{width:1024,height:768},{width:768,height:1024}]){
  const context=await b.newContext({viewport,hasTouch:true,isMobile:true}),p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);await p.waitForFunction(()=>document.querySelector('#counter').textContent==='1 / 22');
  const counter=n=>p.waitForFunction(n=>document.querySelector('#counter').textContent===`${n} / 22`,n);
  const tap=async side=>{const r=await p.locator('section.present .clm-scene').boundingBox();await p.touchscreen.tap(side==='right'?r.x+r.width-24:r.x+24,r.y+r.height*.55);};
  // Authored links within an edge zone retain priority over navigation.
  await p.evaluate(()=>{const scene=document.querySelector('section.present .clm-scene');const a=document.createElement('a');a.href='#';a.id='authored';a.style.cssText='position:absolute;right:0;top:40%;width:80px;height:80px;background:white';a.textContent='Link';a.onclick=e=>{e.preventDefault();window.linkClicked=true};scene.append(a)});
  await p.locator('#authored').tap();await p.waitForFunction(()=>window.linkClicked===true);await counter(1);await p.locator('#authored').evaluate(n=>n.remove());
  await tap('right');await counter(2);await p.waitForTimeout(700);await tap('left');await counter(1);await p.waitForTimeout(700);
  // Dispatch real touch events: reveal handles swipe, our edge handler must
  // not consume the synthetic post-swipe click and advance a second slide.
  const cdp=await context.newCDPSession(p),r=await p.locator('section.present .clm-scene').boundingBox(),y=r.y+r.height*.6;
  async function swipe(from,to){await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:from,y}]});for(let i=1;i<=6;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from+(to-from)*i/6,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(750);}
  await swipe(r.x+r.width*.8,r.x+r.width*.2);await counter(2);
  assert.equal(await p.locator('#counter').textContent(),'2 / 22');
  await swipe(r.x+r.width*.2,r.x+r.width*.8);await counter(1);
  assert.deepEqual(errors,[]);results.push({viewport,edgeTaps:true,swipesBothDirections:true,noDoubleAdvance:true,authoredLink:true});await context.close();
 }
 await b.close();console.log(JSON.stringify({passed:true,results},null,2));
})().catch(e=>{console.error(e);process.exit(1)});
