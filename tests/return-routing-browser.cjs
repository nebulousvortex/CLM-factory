/* Shared ancestor returns must remain legible and preserve authored playback. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
const {chromium}=require('./browser-runtime.cjs');
(async()=>{
  const base=process.env.CLM_TEST_BASE||'http://127.0.0.1:8000',out=path.join(__dirname,'output/return-routing-'+Date.now());fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1600,height:1000}}),page=await context.newPage(),errors=[];let pid;
page.on('pageerror',e=>errors.push(e.message));const id=n=>'s'+String(n).padStart(3,'0');
  try {
    const project=await(await context.request.post(base+'/api/projects',{data:{name:'Return routes QA '+Date.now()}})).json();pid=project.id;
    await context.request.put(`${base}/api/projects/${pid}/pptx`,{data:fs.readFileSync(path.join(__dirname,'output/nested-input.pptx'))});
    await context.request.post(`${base}/api/projects/${pid}/process`,{data:{}});
    for(let i=0;i<100;i++){const p=await(await context.request.get(`${base}/api/projects/${pid}`)).json();if(p.status==='ready')break;assert.notEqual(p.status,'error');await page.waitForTimeout(100);}
    const slides={};
    function rule(n,targets,area){const links=targets.map((target,i)=>({id:`route-${n}-${i}`,target:id(target),label:''}));slides[id(n)]={links,defaultLink:links[0]?.id||null,next:links[0]?.target||null,hotspots:area?[{id:'area-'+n,linkId:links[1].id,target:links[1].target,label:n===2?'Открыть ветку':'К выбору',visible:false,x:.7,y:.7,w:.2,h:.2}]:[]};}
    rule(1,[2]);rule(2,[8,3],true);for(let n=3;n<=7;n++)rule(n,[n+1,2],true);rule(8,[]);
    const settings={title:'Shared return regression',transition:'none',analytics:true,order:Array.from({length:8},(_,i)=>id(i+1)),navigation:{enabled:true,mode:'graph',schemaVersion:2,slides}};
    assert.equal((await context.request.post(`${base}/api/projects/${pid}/settings`,{data:settings})).status(),200);
    await page.goto(base);await page.getByRole('button',{name:project.name,exact:true}).click();await page.locator('#path-tree[data-ready=true]').waitFor();
    assert.equal(await page.locator('[data-tree-slide]').count(),8);
    const positions=await page.locator('[data-tree-slide]').evaluateAll(nodes=>Object.fromEntries(nodes.map(n=>{const matrix=new DOMMatrix(n.closest('.react-flow__node').style.transform);return[n.dataset.treeSlide,{x:matrix.m41,y:matrix.m42}];})));
    assert.equal(positions.s001.y,positions.s002.y);assert.equal(positions.s002.y,positions.s008.y);
    assert.equal(new Set([3,4,5,6,7].map(n=>positions[id(n)].y)).size,1);
    const tracks=await page.locator('.mind-wire').evaluateAll(nodes=>nodes.filter(n=>/^s00[3-7]\|route-[3-7]-1$/.test(n.dataset.edgeKey)).map(n=>({id:n.dataset.edgeKey,points:JSON.parse(n.dataset.routePoints)})));
    assert.equal(tracks.length,5);const targetEnds=tracks.map(t=>t.points.at(-1));assert.equal(new Set(targetEnds.map(p=>p.y)).size,5);
    const viewport=await page.locator('.mind-viewport').boundingBox();
    for(const box of await page.locator('.mind-wire').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom};})))assert.ok(box.x>=viewport.x-2&&box.y>=viewport.y-2&&box.right<=viewport.x+viewport.width+2&&box.bottom<=viewport.y+viewport.height+2,'fit includes complete return paths');
    await page.getByRole('button',{name:'Авторасстановка по переходам'}).click();await page.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();
    const stored=await(await context.request.get(`${base}/api/projects/${pid}`)).json();assert.deepEqual(stored.settings.navigation.slides,slides);
    await page.screenshot({path:path.join(out,'return-map.png')});
    const edge=page.locator('[data-edge-source=s005][data-edge-link=route-5-1]');await edge.focus();await page.keyboard.press('Enter');
    assert.equal(await page.locator('.mind-wire[opacity="0.18"]').count(),12);
    // React Flow's reconnect control follows the separately routed input port.
    const reconnect=page.locator('.react-flow__edge[data-id="s005|route-5-1"] .react-flow__edgeupdater-target');
    const handle=await reconnect.boundingBox(),destination=await page.locator('[data-tree-slide=s001]').boundingBox();
    await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();
    await page.mouse.move(destination.x+destination.width/2,destination.y+destination.height/2,{steps:10});await page.mouse.up();
    await page.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();
    await page.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();
    let edited=await(await context.request.get(`${base}/api/projects/${pid}`)).json();assert.equal(edited.settings.navigation.slides.s005.links[1].target,'s001');assert.equal(edited.settings.navigation.slides.s005.hotspots[0].target,'s001');
    await page.locator('#tree-undo').click();await page.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();
    edited=await(await context.request.get(`${base}/api/projects/${pid}`)).json();assert.deepEqual(edited.settings.navigation.slides,slides);await page.keyboard.press('Escape');
    await page.locator('#tree-build').click();await page.locator('#tree-result').waitFor({state:'visible'});
    const zip=path.join(out,'presentation.zip'),download=await page.locator('#tree-download').getAttribute('href');fs.writeFileSync(zip,await(await context.request.get(base+download)).body());
    const unpack=path.join(out,'unpacked');execFileSync('python',['-m','zipfile','-e',zip,unpack]);
    const player=await context.newPage(),network=[];player.on('pageerror',e=>errors.push(e.message));player.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url());});
    await player.goto(pathToFileURL(path.join(unpack,'presentation/index.html')).href);
    const counter=n=>player.locator('#counter').filter({hasText:`${n} / 8`}).waitFor();await counter(1);
    await player.locator('#next').click();await counter(2);await player.locator('[data-hotspot-id=area-2]').click();await counter(3);
    await player.locator('#next').click();await counter(4);await player.locator('#next').click();await counter(5);
    await player.locator('[data-hotspot-id=area-5]').click();await counter(2);await player.locator('#next').click();await counter(8);
    const visited=await player.evaluate(()=>CLM.getPendingEvents().filter(e=>e.type==='slide.enter').map(e=>e.slideId));assert.deepEqual(visited,[1,2,3,4,5,2,8].map(id));
    await player.locator('#prev').click();await counter(2);await player.locator('#prev').click();await counter(5);
    assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
    console.log(JSON.stringify({passed:true,separateReturnTracks:true,fullPathFit:true,selectionFocus:true,playback:visited,historyPreserved:true,offlineRequests:0,out},null,2));
  }finally{if(pid)await context.request.delete(`${base}/api/projects/${pid}`);await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
