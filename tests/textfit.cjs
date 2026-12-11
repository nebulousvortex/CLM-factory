const path=require('path'),assert=require('node:assert/strict'),{pathToFileURL}=require('url');
const{chromium}=require('./browser-runtime.cjs');
(async()=>{const b=await chromium.launch({channel:'msedge',headless:true}),p=await b.newPage();await p.goto(pathToFileURL(path.join(__dirname,'output/textfit/assets/index.html')).href);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(100);
const read=()=>p.evaluate(()=>Object.fromEntries([...document.querySelectorAll('.clm-text')].map(text=>{const range=document.createRange();range.selectNodeContents(text);const r=range.getBoundingClientRect(),box=text.getBoundingClientRect();return[text.closest('[data-shape-id]').dataset.shapeId,{scale:text.dataset.fitScale,ink:{left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height},box:{left:box.left,right:box.right,top:box.top,bottom:box.bottom}}]})));
const first=await read();for(const id of ['title','label']){const n=first[id];assert.ok(+n.scale<1&&+n.scale>.1);assert.ok(n.ink.left>=n.box.left&&n.ink.right<=n.box.right+1);assert.ok(n.ink.bottom<=n.box.bottom-(id==='label'?35:0)+1);}
assert.equal(first.explicit.scale,undefined);assert.equal(first.stable.scale,'1');
assert.ok(first.title.ink.right<=(await p.locator('[data-shape-id="logo"]').boundingBox()).x);
await p.evaluate(()=>{const root=document.querySelector('.clm-scene');CLMScene.stop(root);CLMScene.activate(root,{animations:[]},true)});await p.waitForTimeout(100);assert.deepEqual(await read(),first);
await p.screenshot({path:path.join(__dirname,'output/textfit/verified.png')});console.log(JSON.stringify({passed:true,independentCases:4,reentryStable:true}));await b.close();})().catch(e=>{console.error(e);process.exit(1)});
