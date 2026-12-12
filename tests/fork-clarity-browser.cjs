const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, expect} = require('./browser-runtime.cjs');

(async () => {
  const base = process.env.CLM_TEST_BASE || 'http://127.0.0.1:8000';
  const out = path.join(__dirname, 'output/fork-clarity-' + Date.now());
  fs.mkdirSync(out, {recursive:true});
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1600,height:1000}});
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const id = n => 's' + String(n).padStart(3, '0');
  let project;
  try {
    project = await (await context.request.post(base + '/api/projects', {data:{name:'Fork clarity ' + Date.now()}})).json();
    const url = `${base}/api/projects/${project.id}`;
    await context.request.put(url + '/pptx', {data:fs.readFileSync(path.join(__dirname,'output/fanout-input.pptx'))});
    await context.request.post(url + '/process', {data:{}});
    await expect.poll(async () => {
      const state = await (await context.request.get(url)).json();
      assert.notEqual(state.status, 'error');
      return state.status;
    }, {timeout:20000}).toBe('ready');
    const slides = {};
    function rule(n, targets) {
      const links = targets.map((target, i) => ({id:`route-${n}-${i}`, target:id(target), label:''}));
      slides[id(n)] = {links, defaultLink:links[0]?.id || null, next:links[0]?.target || null, hotspots:[]};
    }
    rule(1,[2]); rule(2,[10,3,5,7,9]); rule(3,[4,2]); rule(4,[10,2]);
    rule(5,[6,2]); rule(6,[10,2]); rule(7,[8,2]); rule(8,[10,2,11]);
    rule(9,[10,2]); rule(10,[]); rule(11,[10,8]);
    assert.equal((await context.request.post(url + '/settings', {data:{
      title:project.name, transition:'none', analytics:true,
      order:Array.from({length:11}, (_,i) => id(i+1)),
      navigation:{enabled:true,schemaVersion:2,mode:'graph',slides,canvas:{mode:'auto',positions:{}}},
    }})).status(), 200);
    const original = await (await context.request.get(url)).json();
    await page.goto(base);
    await page.getByRole('button', {name:project.name,exact:true}).click();
    await page.locator('#path-tree[data-ready=true]').waitFor();
    await page.locator('[data-route-filter=return]').click();
    await page.getByRole('button',{name:'Вписать дерево',exact:true}).click();
    assert.ok(await page.locator('.mind-wire[data-source-side=top],.mind-wire[data-source-side=bottom]').count());
    assert.ok(await page.locator('.mind-wire[data-target-side=top],.mind-wire[data-target-side=bottom]').count());
    const points = await page.locator('[data-tree-slide]').evaluateAll(nodes => Object.fromEntries(nodes.map(node => {
      const m = new DOMMatrix(node.closest('.react-flow__node').style.transform);
      return [node.dataset.treeSlide, {x:m.m41,y:m.m42}];
    })));
    for (const n of [4,6,8,9,11]) assert.ok(points.s010.x > points[id(n)].x, 'join follows each branch');
    await page.screenshot({path:path.join(out,'forks.png')});
    await page.locator('[data-tree-slide=s002]').hover();
    await expect(page.locator('.route-unrelated').first()).toBeVisible();
    await expect(page.locator('.route-destination text').filter({hasText:'2 → 3'})).toHaveCount(1);
    await page.getByRole('button',{name:'Связи слайда',exact:true}).click();
    await page.locator('[data-tree-slide=s002]').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    assert.ok(await page.locator('.mind-edge-hit').evaluateAll(nodes => nodes.every(node => node.dataset.edgeSource === 's002' || node.dataset.edgeTarget === 's002')));
    await page.locator('[data-tree-slide=s010]').click();
    assert.ok(await page.locator('.mind-edge-hit').evaluateAll(nodes => nodes.every(node => node.dataset.edgeTarget === 's010')));
    await page.getByRole('button',{name:'Вписать дерево',exact:true}).click();
    await page.screenshot({path:path.join(out,'join-focus.png')});
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button',{name:'Связи слайда',exact:true})).toHaveAttribute('aria-pressed','false');
    const afterFocus = await (await context.request.get(url)).json();
    assert.equal(afterFocus.revision, original.revision);
    assert.deepEqual(afterFocus.settings, original.settings);
    await page.getByRole('button',{name:'Вписать дерево',exact:true}).click();

    // Reconnection must start from the actual vertical port, not the old left port.
    const edge = page.locator('[data-edge-source=s009][data-edge-link=route-9-0]');
    await edge.focus(); await page.keyboard.press('Enter');
    const side = points.s009.y < points.s010.y ? 'top' : 'bottom';
    await expect(page.locator('.mind-wire[data-edge-key="s009|route-9-0"]')).toHaveAttribute('data-target-side',side);
    const updater = page.locator('.react-flow__edge[data-id="s009|route-9-0"] .react-flow__edgeupdater-target');
    const handle = await updater.boundingBox();
    const port = await page.locator('[data-tree-slide=s010] .route-inlet[data-handleid="in-s009|route-9-0"]').boundingBox();
    assert.ok(Math.abs(handle.x + handle.width/2 - port.x - port.width/2) < 2);
    const expectedY = side === 'top' ? port.y - handle.height/2 : port.y + port.height + handle.height/2;
    assert.ok(Math.abs(handle.y + handle.height/2 - expectedY) < 2);
    const destination = await page.locator('[data-tree-slide=s001]').boundingBox();
    await page.mouse.move(handle.x + handle.width/2, handle.y + handle.height/2);
    await page.mouse.down();
    await page.mouse.move(destination.x + destination.width/2, destination.y + destination.height/2, {steps:10});
    await page.mouse.up();
    await page.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();
    await expect.poll(async () => (await (await context.request.get(url)).json()).settings.navigation.slides.s009.links[0].target).toBe('s001');
    await page.locator('#tree-undo').click();
    await page.locator('#tree-save-state').filter({hasText:'Настройки сохранены'}).waitFor();
    assert.deepEqual((await (await context.request.get(url)).json()).settings.navigation.slides, slides);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed:true,fourBranches:true,nestedJoin:true,spatialPorts:true,hoverLabels:true,focusMode:true,focusDoesNotSave:true,reconnect:true,out},null,2));
  } finally {
    if (project) await context.request.delete(`${base}/api/projects/${project.id}`);
    await browser.close();
  }
})().catch(error => {console.error(error);process.exit(1);});
