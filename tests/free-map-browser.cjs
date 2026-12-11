const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{execFileSync}=require('child_process'),{pathToFileURL}=require('url');
const {chromium}=require('./browser-runtime.cjs');
(async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true}),c=await b.newContext({viewport:{width:1500,height:1100}}),p=await c.newPage(),errors=[],base=(process.env.CLM_TEST_BASE||'http://127.0.0.1:8000'),out=path.join(__dirname,'output/free-map-'+Date.now());fs.mkdirSync(out,{recursive:true});let pid;
 const id=n=>'s'+String(n).padStart(3,'0'),zone=(target,name)=>({id:name,target:id(target),label:name,visible:false,x:.6,y:.6,w:.2,h:.2});p.on('pageerror',e=>errors.push(e.message));
 const card=(page,n)=>page.locator(`[data-drag-slide=${id(n)}]`),position=(page,n)=>card(page,n).evaluate(n=>({x:new DOMMatrix(n.closest('.react-flow__node').style.transform).m41,y:new DOMMatrix(n.closest('.react-flow__node').style.transform).m42}));
 async function move(page,n,dx,dy,tc=null){
   const r=await card(page,n).boundingBox(),a={x:r.x+r.width*.4,y:r.y+r.height*.15},z={x:a.x+dx,y:a.y+dy};
   if(tc){const cd=await tc.newCDPSession(page);await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[a]});for(let i=1;i<=10;i++)await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:a.x+dx*i/10,y:a.y+dy*i/10}]});await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cd.detach();}
   else{await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(z.x,z.y,{steps:10});await page.mouse.up();}await page.waitForTimeout(70);
 }
 try{
  const project=await(await c.request.post(base+'/api/projects',{data:{name:'Free map QA '+Date.now()}})).json();pid=project.id;
  await c.request.put(`${base}/api/projects/${pid}/pptx`,{data:fs.readFileSync(path.join(__dirname,'output/nested-input.pptx'))});await c.request.post(`${base}/api/projects/${pid}/process`,{data:{}});
  for(let n=0;n<100;n++){const q=await(await c.request.get(`${base}/api/projects/${pid}`)).json();if(q.status==='ready')break;assert.notEqual(q.status,'error');await new Promise(r=>setTimeout(r,100));}
  const settings={title:'Free map regression',transition:'none',order:Array.from({length:9},(_,i)=>id(i+1)),analytics:true,navigation:{enabled:true,main:[1,2,8,9].map(id),branches:[{id:'p',name:'Old parent',slides:[3,4,5].map(id),parent:null,entryFrom:id(2)},{id:'c',name:'Old child',slides:[6,7].map(id),parent:'p',entryFrom:id(4)}],slides:{s002:{hotspots:[zone(3,'enter')]},s004:{hotspots:[zone(6,'existing-area')]}}}};
  assert.equal((await c.request.post(`${base}/api/projects/${pid}/settings`,{data:settings})).status(),200);
  await p.goto(base);await p.getByRole('button',{name:project.name,exact:true}).click();await p.locator('#editor-view').waitFor({state:'visible'});await p.locator('#path-tree[data-ready=true]').waitFor();
  assert.equal(await p.locator('.mind-path,#tree-new,[data-create-parent]').count(),0);
  const before=await position(p,4),root=await position(p,1),edges=await p.locator('.tree-next').evaluateAll(nodes=>nodes.map(n=>[n.closest('[data-tree-slide]').dataset.treeSlide,n.dataset.next]));
  await move(p,4,80,190);const after=await position(p,4);assert.ok(after.x>before.x+50&&after.y>before.y+50);assert.deepEqual(await p.locator('.tree-next').evaluateAll(nodes=>nodes.map(n=>[n.closest('[data-tree-slide]').dataset.treeSlide,n.dataset.next])),edges);
  await move(p,1,100,50);assert.deepEqual(await position(p,1),root);assert.equal(await p.locator('#graph-slide-dialog').isVisible(),false);
  await p.locator('#tree-undo').click();assert.deepEqual(await position(p,4),before);await p.locator('#tree-redo').click();assert.deepEqual(await position(p,4),after);
  await p.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();let stored=await(await c.request.get(`${base}/api/projects/${pid}`)).json();assert.equal(stored.settings.navigation.mode,'graph');assert.deepEqual(stored.settings.navigation.branches,[]);assert.ok(Math.abs(stored.settings.navigation.canvas.positions.s004.x-after.x)<.01);
  await p.reload();await p.getByRole('button',{name:project.name,exact:true}).click();await p.locator('#editor-view').waitFor({state:'visible'});await p.locator('#path-tree[data-ready=true]').waitFor();assert.ok(Math.abs((await position(p,4)).x-after.x)<.01);assert.deepEqual(await position(p,1),{x:80,y:240});
  assert.equal(await p.locator('.mind-wire').evaluateAll(nodes=>nodes.some(n=>n.getAttribute('d').includes(' C'))),false);
  const tc=await b.newContext({viewport:{width:1024,height:900},hasTouch:true}),tp=await tc.newPage();tp.on('pageerror',e=>errors.push(e.message));await tp.goto(base);await tp.getByRole('button',{name:project.name,exact:true}).click();await tp.locator('#editor-view').waitFor({state:'visible'});await tp.locator('#path-tree[data-ready=true]').waitFor();const tBefore=await position(tp,3);await move(tp,3,65,35,tc);assert.ok((await position(tp,3)).x>tBefore.x+40);await tp.locator('#tree-undo').click();assert.ok(Math.abs((await position(tp,3)).x-tBefore.x)<.01);await tc.close();
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,geometryIndependent:true,firstPinned:true,undoRedo:true,persistence:true,touch:true,out},null,2));
 }catch(error){await p.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});console.error('Artifacts:',out);throw error;}
 finally{if(pid)await c.request.delete(`${base}/api/projects/${pid}`);await b.close();}
})().catch(e=>{console.error(e);process.exit(1)});
