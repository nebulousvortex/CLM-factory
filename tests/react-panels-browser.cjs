const {openProjectMenu}=require('./browser-runtime.cjs');
/* React dialog lifetime, revision conflicts and saves spanning project switches. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('./browser-runtime.cjs');

(async () => {
  const base = process.env.CLM_TEST_BASE || 'http://127.0.0.1:8000';
  const browser = await chromium.launch({headless: true, ...(process.platform === 'win32' ? {channel: 'msedge'} : {})});
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}});
  const page = await context.newPage(), owned = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const read = async id => (await context.request.get(`${base}/api/projects/${id}`)).json();
  let release;
  try {
    for (const suffix of ['A', 'B']) {
      const project = await (await context.request.post(base + '/api/projects', {data: {name: `React panels QA ${suffix} ${Date.now()}`}})).json();
      owned.push(project);
      assert.equal((await context.request.put(`${base}/api/projects/${project.id}/pptx`, {data: fs.readFileSync(path.join(__dirname, 'output/sample.pptx'))})).status(), 200);
      await context.request.post(`${base}/api/projects/${project.id}/process`, {data: {}});
      for (let n = 0; n < 100; n++) {const p = await read(project.id); if (p.status === 'ready') break; assert.notEqual(p.status, 'error'); await page.waitForTimeout(100);}
    }
    const [a, b] = owned;
    await page.goto(base);
    const open = async project => {await page.getByRole('button', {name: project.name, exact: true}).click(); await page.locator('#project-title').filter({hasText: project.name}).waitFor(); await page.locator('#path-tree[data-ready=true]').waitFor();};
    await open(a);
    assert.equal(await page.evaluate(() => typeof window.createRouteEditor), 'undefined');
    assert.equal(await page.evaluate(() => typeof window.createTreeCanvas), 'undefined');
    assert.equal(await page.locator('#slide-editor-pane,#preview-home,.route-advanced').count(), 0);
    const gate = new Promise(resolve => {release = resolve;});
    let requestStarted;
    const started = new Promise(resolve => {requestStarted = resolve;});
    await page.route(`**/api/projects/${a.id}/settings`, async route => {const response = await route.fetch(); requestStarted(); await gate; await route.fulfill({response});});
    await openProjectMenu(page);await page.locator('#tree-options').click();
    await page.locator('#title').fill('A pending save');
    await started;
    await page.locator('#editor-options .graph-dialog-heading button').click();
    assert.equal(await page.locator('#editor-options').count(), 0, 'React unmounts closed panels');
    await open(b);
    await openProjectMenu(page);await page.locator('#tree-options').click();
    await page.locator('#analytics').uncheck();
    await page.locator('#tree-save-state').filter({hasText: 'Настройки сохранены'}).waitFor();
    assert.equal((await read(b.id)).settings.analytics, false);
    release();
    await page.locator('#editor-options .graph-dialog-heading button').click();
    await open(a);
    await page.unroute(`**/api/projects/${a.id}/settings`);
    await openProjectMenu(page);await page.locator('#tree-options').click();
    assert.equal(await page.locator('#title').inputValue(), 'A pending save');
    const before = await read(a.id), external = {...before.settings, title: 'External change'};
    assert.equal((await context.request.post(`${base}/api/projects/${a.id}/settings`, {data: external, headers: {'If-Match': String(before.revision)}})).status(), 200);
    await page.locator('#title').fill('Local unsaved draft');
    await page.locator('#tree-save-state').filter({hasText: 'Не сохранено'}).waitFor();
    assert.equal(await page.locator('#title').inputValue(), 'Local unsaved draft');
    assert.equal((await read(a.id)).settings.title, 'External change', 'a stale client never overwrites newer settings');
    assert.equal(await page.locator('#editor-options').getByRole('alert').isVisible(), true);
    await page.locator('#editor-options .graph-dialog-heading button').click();
    assert.equal(await page.locator('#editor-view').getByRole('alert').isVisible(), true, 'error remains available after closing its dialog');
    await page.getByRole('button', {name:'Закрыть сообщение'}).filter({visible:true}).click();
    await page.locator('#tree-projects').click();
    await page.getByRole('button', {name: `Удалить проект «${a.name}»`, exact: true}).click();
    await page.locator('#cancel-delete').click();
    assert.equal((await context.request.get(`${base}/api/projects/${a.id}`)).status(), 200);
    await page.getByRole('button', {name: `Удалить проект «${a.name}»`, exact: true}).click();
    const removed = page.waitForResponse(response => response.url().endsWith(`/api/projects/${a.id}`) && response.request().method() === 'DELETE');
    await page.locator('#confirm-delete').click();
    assert.equal((await removed).status(), 200);
    await page.locator('#delete-dialog').waitFor({state: 'detached'});
    assert.ok(!(await (await context.request.get(base + '/api/projects')).json()).some(project => project.id === a.id));
    owned.shift();
    await open(b);
    await openProjectMenu(page);await page.locator('#tree-options').click();
    assert.equal(await page.locator('#analytics').isChecked(), false);
    const processRequest = page.waitForResponse(response => response.url().endsWith(`/api/projects/${b.id}/process`) && response.request().method() === 'POST');
    await page.locator('#reimport').click();
    assert.equal((await processRequest).status(), 202);
    await page.locator('#editor-view').waitFor({state: 'visible'});
    await page.locator('#path-tree[data-ready=true]').waitFor();
    await openProjectMenu(page);await page.locator('#tree-options').click();
    assert.equal(await page.locator('#analytics').isChecked(), false, 'reimport preserves saved settings');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({passed: true, reactOnly: true, projectSwitchSave: true, revisionConflict: true, localDraftPreserved: true, deletionCancelConfirm: true, reimport: true}));
  } finally {
    release?.();
    for (const project of owned) await context.request.delete(`${base}/api/projects/${project.id}`);
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
