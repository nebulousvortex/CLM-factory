const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{pathToFileURL}=require('url');
const {chromium}=require('./browser-runtime.cjs');
(async()=>{
 const root=path.resolve(process.argv[2]),config=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'))),main=[1,3,4,5,6,8,9,14,15,21,22],id=n=>'s'+String(n).padStart(3,'0');assert.deepEqual(config.navigation.main,main.map(id));
 const b=await chromium.launch({channel:'msedge',headless:true}),c=await b.newContext({viewport:{width:1280,height:800}}),p=await c.newPage(),errors=[],network=[];p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url());});
 await p.addInitScript(()=>{window.received=[];window.CLMEvents={postMessage:s=>received.push(JSON.parse(s))}});
 await p.goto(pathToFileURL(path.join(root,'index.html')).href);const at=n=>p.waitForFunction(id=>document.querySelector('section.present').dataset.slideId===id,id(n));await p.waitForFunction(()=>document.querySelector('#counter').textContent==='1 / 22');
 const choose=async n=>{await p.locator('#contents').click();await p.locator('#toc-list button').nth(n-1).click();await at(n);};
 for(const n of main.slice(1)){await p.keyboard.press('ArrowRight');await at(n);}assert.equal(await p.locator('#next').isDisabled(),true);
 for(const n of main.slice(0,-1).reverse()){await p.keyboard.press('ArrowLeft');await at(n);}assert.equal(await p.locator('#prev').isDisabled(),true);
 for(const [n,next,back] of [[2,3,1],[7,8,6],[9,14,8],[10,14,8],[11,14,8],[12,14,8],[13,14,8],[16,21,15],[17,21,15],[18,21,15],[19,21,15],[20,21,15]]){await choose(n);await p.keyboard.press('ArrowRight');await at(next);await choose(n);await p.keyboard.press('ArrowLeft');await at(back);}
 let zones=0;for(const [source,rule] of Object.entries(config.navigation.slides))for(const z of rule.hotspots){await choose(+source.slice(1));await p.locator(`section.present [data-hotspot-id="${z.id}"]`).click();await at(+z.target.slice(1));zones++;}
 const clicks=await p.evaluate(()=>[...new Map(received.filter(e=>e.type==='ui.click'&&e.data.targetSlideId).map(e=>[e.eventId,e])).values()]);assert.equal(clicks.length,zones);assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
 for(const viewport of [{width:1024,height:768},{width:768,height:1024}]){
  const touch=await b.newContext({viewport,hasTouch:true,isMobile:true}),page=await touch.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(pathToFileURL(path.join(root,'index.html')).href);await page.waitForFunction(()=>document.querySelector('#counter').textContent==='1 / 22');
  const cd=await touch.newCDPSession(page),r=await page.locator('section.present .clm-scene').boundingBox(),y=r.y+r.height*.6;
  await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:r.x+r.width*.8,y}]});for(let i=1;i<=6;i++)await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:r.x+r.width*(.8-.1*i),y}]});await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForFunction(()=>document.querySelector('#counter').textContent==='3 / 22');await page.waitForTimeout(600);assert.equal(await page.locator('#counter').textContent(),'3 / 22');await touch.close();
 }
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,mainForwardAndBack:true,additionalRules:12,hotspots:zones,analyticsClicks:clicks.length,touchOrientations:2,httpRequests:network.length,errors},null,2));await b.close();
})().catch(e=>{console.error(e);process.exit(1)});
