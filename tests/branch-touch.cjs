const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{pathToFileURL}=require('url');
const{chromium}=require('./browser-runtime.cjs');
(async()=>{const root=path.resolve(process.argv[2]),config=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'))),[first,second]=config.navigation.main,zone=config.navigation.slides[first].hotspots[0],b=await chromium.launch({channel:'msedge',headless:true});
for(const viewport of [{width:1024,height:768},{width:768,height:1024}]){
 const c=await b.newContext({viewport,hasTouch:true,isMobile:true}),p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(pathToFileURL(path.join(root,'index.html')).href);
 const at=id=>p.waitForFunction(id=>document.querySelector('section.present').dataset.slideId===id,id);await p.waitForFunction(()=>document.querySelector('#counter').textContent==='1 / 22');
 async function tapEdge(right){const r=await p.locator('section.present .clm-scene').boundingBox();await p.touchscreen.tap(r.x+r.width*(right?.97:.03),r.y+r.height*.8);await p.waitForTimeout(700);}
 await tapEdge(true);await at(second);await tapEdge(false);await at(first);await p.locator(`section.present [data-hotspot-id="${zone.id}"]`).tap();await at(zone.target);await p.locator('#prev').tap();await at(first);await p.waitForTimeout(700);
 const cd=await c.newCDPSession(p);
 async function swipe(left){const r=await p.locator('section.present .clm-scene').boundingBox(),start=r.x+r.width*(left?.8:.2),end=r.x+r.width*(left?.2:.8),y=r.y+r.height*.7;await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start,y}]});for(let i=1;i<=6;i++)await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start+(end-start)*i/6,y}]});await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await p.waitForTimeout(750);}
 await swipe(true);await at(second);await swipe(false);await at(first);
 await p.locator(`section.present [data-hotspot-id="${zone.id}"]`).tap();await at(zone.target);assert.deepEqual(errors,[]);await c.close();
}
await b.close();console.log(JSON.stringify({passed:true,orientations:2,edgeTaps:true,swipesBothDirections:true,hotspotBeforeAndAfterSwipe:true,noDoubleAdvance:true}));})().catch(e=>{console.error(e);process.exit(1)});
