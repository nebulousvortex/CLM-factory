/* Interval reuse and the automatic-main-path backdrop, through the real studio. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('./browser-runtime.cjs');
(async()=>{
  const base=process.env.CLM_TEST_BASE||'http://127.0.0.1:8000',out=path.join(__dirname,'output/branch-packing-'+Date.now());fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1600,height:1000}}),page=await context.newPage(),errors=[];let pid;
  page.on('pageerror',error=>errors.push(error.message));
  const id=n=>'s'+String(n).padStart(3,'0'),card=n=>page.locator(`[data-tree-slide=${id(n)}]`),saved=()=>page.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();
  const read=async()=> (await(await context.request.get(`${base}/api/projects/${pid}`)).json()).settings.navigation;
  const points=()=>page.locator('[data-tree-slide]').evaluateAll(nodes=>Object.fromEntries(nodes.map(node=>{const matrix=new DOMMatrix(node.closest('.react-flow__node').style.transform);return[node.dataset.treeSlide,{x:matrix.m41,y:matrix.m42}];})));
  try{
    const project=await(await context.request.post(base+'/api/projects',{data:{name:'Packed branches QA '+Date.now()}})).json();pid=project.id;
    await context.request.put(`${base}/api/projects/${pid}/pptx`,{data:fs.readFileSync(path.join(__dirname,'output/fanout-input.pptx'))});await context.request.post(`${base}/api/projects/${pid}/process`,{data:{}});
    for(let i=0;i<100;i++){const value=await(await context.request.get(`${base}/api/projects/${pid}`)).json();if(value.status==='ready')break;assert.notEqual(value.status,'error');await page.waitForTimeout(100);}
    const slides={};function links(n,targets){slides[id(n)]={links:targets.map((n2,i)=>({id:`l${n}-${i}`,target:id(n2)})),defaultLink:targets.length?`l${n}-0`:null};}
    links(1,[2]);links(2,[3,6,8,9]);links(3,[4]);links(4,[5,11]);links(5,[]);links(6,[7,10]);links(7,[3]);links(8,[3]);links(9,[3]);links(10,[7]);links(11,[5]);
    assert.equal((await context.request.post(`${base}/api/projects/${pid}/settings`,{data:{title:'Packed branches',transition:'none',analytics:true,order:Array.from({length:11},(_,i)=>id(i+1)),navigation:{enabled:true,schemaVersion:2,mode:'graph',slides}}})).status(),200);
    async function open(){await page.goto(base);await page.getByRole('button',{name:project.name,exact:true}).click();await page.locator('#path-tree[data-ready=true]').waitFor();}
    await open();const road=page.locator('.main-path-road'),main=[1,2,3,4,5].map(id).join('|');await road.waitFor();assert.equal(await road.getAttribute('data-main-path'),main);
    const initial=await points(),center=initial.s001.y;
    assert.ok(initial.s006.y>center&&initial.s008.y<center&&initial.s009.y>initial.s006.y);
    assert.equal(initial.s007.y,initial.s006.y);assert.equal(initial.s010.y,initial.s008.y);assert.equal(initial.s011.y,initial.s006.y);
    const roadStyle=await road.evaluate(node=>({background:getComputedStyle(node).backgroundColor,z:getComputedStyle(node).zIndex,pointer:getComputedStyle(node).pointerEvents}));assert.equal(roadStyle.z,'-1');assert.equal(roadStyle.pointer,'none');assert.ok(roadStyle.background.includes('0.055'));
    await page.screenshot({path:path.join(out,'packed-tree.png')});
    // Panning/zooming is not manual layout; moving a card is.
    await page.getByRole('button',{name:'Увеличить дерево',exact:true}).click();assert.equal(await road.isVisible(),true);await page.getByRole('button',{name:'Вписать дерево',exact:true}).click();await page.waitForTimeout(100);
    const box=await card(11).boundingBox();await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);await page.mouse.down();await page.mouse.move(box.x+box.width*.5+35,box.y+box.height*.5+25,{steps:8});await page.mouse.up();await saved();
    assert.equal(await road.count(),0);assert.equal((await read()).canvas.mode,'manual');
    await page.locator('#tree-undo').click();await saved();assert.equal(await road.isVisible(),true);assert.equal((await read()).canvas?.mode||'auto','auto');
    await page.locator('#tree-redo').click();await saved();assert.equal(await road.count(),0);
    const manual=await points();await open();assert.equal(await road.count(),0);assert.deepEqual((await points()).s011,manual.s011);
    await page.getByRole('button',{name:'Авторасстановка по переходам',exact:true}).click();await saved();assert.equal(await road.isVisible(),true);assert.equal((await read()).canvas.mode,'auto');assert.deepEqual((await points()).s011,initial.s011);
    await open();assert.equal(await road.isVisible(),true);
    // While auto layout is active, changing the default changes the central path.
    await card(2).locator('strong').click();await page.getByRole('radio',{name:'По умолчанию: Слайд 6',exact:true}).check();await saved();await page.locator('#graph-dialog-close').click();
    assert.equal(await road.getAttribute('data-main-path'),[1,2,6,7,3,4,5].map(id).join('|'));
    await page.locator('#tree-undo').click();await saved();assert.equal(await road.getAttribute('data-main-path'),main);
    // The screenshot's staircase case: five separate short branches along the main path.
    for(let n=1;n<=6;n++)links(n,n<6?[n+1,n+6]:[]);for(let n=7;n<=11;n++)links(n,[n-5]);
    const current=(await(await context.request.get(`${base}/api/projects/${pid}`)).json()).settings;
    await context.request.post(`${base}/api/projects/${pid}/settings`,{data:{...current,navigation:{enabled:true,schemaVersion:2,mode:'graph',slides}}});
    await open();const sequential=await points();assert.equal(new Set([7,8,9,10,11].map(n=>sequential[id(n)].y)).size,1);assert.equal(new Set([1,2,3,4,5,6].map(n=>sequential[id(n)].y)).size,1);
    await page.screenshot({path:path.join(out,'sequential-branches.png')});
    assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,nonparallelReuse:true,parallelSides:true,nestedReuse:true,subtleMainRoad:true,manualDisablesRoad:true,undoRedo:true,reload:true,defaultPathUpdates:true,out},null,2));
  }finally{if(pid)await context.request.delete(`${base}/api/projects/${pid}`);await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
