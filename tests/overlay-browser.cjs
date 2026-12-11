/* Exercise pointer drawing and the slide-local picker without touching user projects. */
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('./browser-runtime.cjs');
(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true}),base=(process.env.CLM_TEST_BASE||'http://127.0.0.1:8000'),errors=[],out=path.join(__dirname,'output/overlay-'+Date.now());fs.mkdirSync(out,{recursive:true});
 for(const [name,viewport,touch] of [['desktop',{width:1440,height:1000},false],['tablet',{width:768,height:1024},true]]){
  const c=await b.newContext({viewport,hasTouch:touch}),p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));let pid;
  p.on('response',async r=>{if(r.url().endsWith('/settings')&&!r.ok())console.log('Save failed:',await r.text());});
  try{
   const response=await c.request.post(base+'/api/projects',{data:{name:'Overlay QA '+name+' '+Date.now()}});pid=(await response.json()).id;assert.ok(pid);
   await c.request.put(`${base}/api/projects/${pid}/pptx`,{data:fs.readFileSync(path.join(__dirname,'output/sample.pptx')),headers:{'Content-Type':'application/octet-stream'}});await c.request.post(`${base}/api/projects/${pid}/process`,{data:{}});
   for(let i=0;i<80;i++){const pr=await(await c.request.get(`${base}/api/projects/${pid}`)).json();if(pr.status==='ready')break;assert.notEqual(pr.status,'error');await new Promise(r=>setTimeout(r,100));}
   const settings={title:'Overlay regression',order:['s001','s002','s003'],transition:'none',analytics:true,navigation:{enabled:true,main:['s001','s003'],slides:{s001:{hotspots:[{id:'seed',target:'s002',x:.1,y:.1,w:.1,h:.1}]},s003:{next:null,back:'s001',hotspots:[]}}}};
   assert.equal((await c.request.post(`${base}/api/projects/${pid}/settings`,{data:settings})).status(),200);
   await p.goto(base);const projectName=(await(await c.request.get(`${base}/api/projects/${pid}`)).json()).name;await p.getByRole('button',{name:projectName,exact:true}).or(p.getByRole('link',{name:projectName,exact:true})).filter({visible:true}).first().click();await p.locator('#editor-view').waitFor({state:'visible'});
   assert.equal(await p.locator('.route-advanced').count(),0);await p.locator('#path-tree[data-ready=true]').waitFor();
   await p.locator('[data-tree-slide=s001]').click();
   async function draw(reverse=false){
    await p.locator('#draw-zone').click();await p.locator('#slide-stage').scrollIntoViewIfNeeded();const r=await p.locator('#zone-layer').boundingBox();
    const start={x:r.x+r.width*(reverse?.65:.2),y:r.y+r.height*(reverse?.65:.2)},end={x:r.x+r.width*(reverse?.2:.65),y:r.y+r.height*(reverse?.2:.65)};
    if(touch){const cd=await c.newCDPSession(p);await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});for(let i=1;i<=5;i++)await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*i/5,y:start.y+(end.y-start.y)*i/5}]});await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cd.detach();}
    else{await p.mouse.move(start.x,start.y);await p.mouse.down();await p.mouse.move(end.x,end.y,{steps:5});await p.mouse.up();}
    await p.locator('#zone-popover').waitFor({state:'visible'});
   }
   await p.locator('.edit-zone').click();await p.getByRole('button',{name:'Удалить область',exact:true}).click();
   await p.locator('#draw-zone').click();await p.keyboard.press('Escape');assert.equal(await p.locator('.edit-zone').count(),0);
   await draw(true);await p.locator('#zone-target-search').fill('does not exist');assert.equal(await p.locator('.zone-target').count(),0);
   await p.locator('#zone-target-search').fill('2.');assert.equal(await p.locator('.zone-target').count(),1);
   const popup=await p.locator('#zone-popover').boundingBox();assert.ok(popup.x>=0&&popup.y>=0&&popup.x+popup.width<=viewport.width&&popup.y+popup.height<=viewport.height);
   await p.screenshot({path:path.join(out,name+'-picker.png')});
   await p.locator('[data-target-id=s002]').click();await p.getByRole('button',{name:'Готово',exact:true}).click();
   await p.getByText('Настройки сохранены',{exact:true}).first().waitFor();
   let stored=await(await c.request.get(`${base}/api/projects/${pid}`)).json(),nav=stored.settings.navigation;
   assert.equal(nav.mode,'graph');assert.equal(nav.slides.s001.next,'s003');assert.equal(nav.slides.s003.next,null);assert.equal('back' in nav.slides.s003,false);assert.equal(nav.schemaVersion,2);
   const z=nav.slides.s001.hotspots[0];assert.equal(z.target,'s002');for(const key of ['x','y'])assert.ok(Math.abs(z[key]-.2)<.01);for(const key of ['w','h'])assert.ok(Math.abs(z[key]-.45)<.01);
   await p.locator('#toggle-zones').click();assert.equal(await p.locator('#zone-layer').isHidden(),true);await p.locator('#toggle-zones').click();
   await p.locator('.edit-zone').click();assert.equal(await p.locator('#route-save-state').textContent(),'Настройки сохранены');await p.getByRole('button',{name:'Удалить область',exact:true}).click();await p.getByText('Настройки сохранены',{exact:true}).first().waitFor();stored=await(await c.request.get(`${base}/api/projects/${pid}`)).json();assert.deepEqual(stored.settings.navigation.slides.s001.hotspots,[]);
   await draw();await p.locator('#graph-dialog-close').click();await p.locator('#tree-projects').click();assert.equal(await p.locator('#zone-popover').isHidden(),true);
  }finally{if(pid)await c.request.delete(`${base}/api/projects/${pid}`);await c.close();}
 }
 assert.deepEqual(errors,[]);await b.close();console.log(JSON.stringify({passed:true,desktopAndTablet:true,reverseDrawing:true,drawingCancellation:true,pickerSearch:true,popupInViewport:true,existingRulesPreserved:true,zoneDeletion:true,errors,out},null,2));
})().catch(e=>{console.error(e);process.exit(1)});
