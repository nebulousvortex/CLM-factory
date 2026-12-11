/* Product scenarios added by the interface review; all data belongs to this test. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('./browser-runtime.cjs');

(async () => {
  const base = process.env.CLM_TEST_BASE || 'http://127.0.0.1:8000';
  const out = path.join(__dirname, 'output/usability-review'); fs.mkdirSync(out, {recursive:true});
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:1000}}), page = await context.newPage();
  const errors = [], owned = []; page.on('pageerror', e => errors.push(e.message));
  try {
    const project = await (await context.request.post(base + '/api/projects', {data:{name:'Обучение сотрудников — тест интерфейса ' + Date.now()}})).json(); owned.push(project.id);
    await context.request.put(`${base}/api/projects/${project.id}/pptx`, {data:fs.readFileSync(path.join(__dirname,'output/sample.pptx'))});
    await context.request.post(`${base}/api/projects/${project.id}/process`, {data:{}});
    for (let i=0;i<100;i++) {const p = await (await context.request.get(`${base}/api/projects/${project.id}`)).json(); if(p.status==='ready') break; assert.notEqual(p.status,'error'); await page.waitForTimeout(100);}
    await page.goto(base);
    await page.getByRole('button', {name:project.name,exact:true}).waitFor();
    assert.equal(await page.locator('.steps,.package-art,.outcome,.eyebrow,.bottom-note').count(),0);
    assert.equal(await page.getByRole('button', {name:project.name,exact:true}).count(),1, 'one project entry in the library');
    assert.equal(await page.locator('.project-list').count(),0, 'the home page has no duplicate project list');
    await page.getByRole('searchbox',{name:'Найти презентацию'}).fill('нет такого проекта');
    await page.getByText('По запросу «нет такого проекта» ничего не найдено.').waitFor();
    await page.getByRole('button',{name:'Сбросить поиск'}).click();
    await page.getByRole('button', {name:project.name,exact:true}).waitFor();
    const contrast = await page.locator('.page-heading p').evaluate(element => {
      const rgb = value => value.match(/[\d.]+/g).slice(0,3).map(Number).map(n => {n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});
      const l = value => {const a=rgb(value);return a[0]*.2126+a[1]*.7152+a[2]*.0722;};
      return (l(getComputedStyle(document.documentElement).backgroundColor)+.05)/(l(getComputedStyle(element).color)+.05);
    });
    assert.ok(contrast>=4.5, 'supporting text has measurable contrast');
    await page.screenshot({path:path.join(out,'projects-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    const library=await page.locator('.project-library').boundingBox(), form=await page.locator('.upload-panel').boundingBox();
    assert.ok(library.y<form.y, 'returning users reach projects before the upload form on mobile');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(out,'projects-mobile.png'),fullPage:true});
    await page.getByRole('button',{name:project.name,exact:true}).click();
    await page.locator('#path-tree[data-ready=true]').waitFor();
    await page.locator('#tree-projects').click();
    await page.locator('#pptx').setInputFiles(path.join(__dirname,'output/sample.pptx'));
    await page.locator('#pdf').setInputFiles({name:'reference.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7')});
    await page.getByRole('button',{name:'Убрать выбранный PDF'}).click();
    assert.equal(await page.locator('#pdf-label').textContent(),'＋ Добавить PDF');
    assert.equal(await page.locator('#import').isEnabled(),true);
    await page.getByRole('button',{name:'Убрать выбранный PPTX'}).click();
    assert.equal(await page.locator('#import').isEnabled(),false);
    await page.clock.install();
    await page.locator('#pptx').setInputFiles({name:'wrong.pdf',mimeType:'application/pdf',buffer:Buffer.from('test')});
    await page.getByRole('alert').filter({hasText:'Выберите файл PPTX.'}).waitFor();
    await page.clock.fastForward(12000);
    assert.equal(await page.getByRole('alert').filter({hasText:'Выберите файл PPTX.'}).isVisible(),true);
    await page.getByRole('button',{name:'Закрыть сообщение'}).click();
    assert.equal(await page.getByRole('alert').count(),0);
    const retry=await context.newPage(); retry.on('pageerror',e=>errors.push(e.message));
    await retry.route('**/api/projects', route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Test unavailable'})}));
    await retry.goto(base);
    await retry.getByText('Не удалось загрузить список проектов.',{exact:true}).waitFor();
    await retry.unroute('**/api/projects');
    await retry.getByRole('button',{name:'Повторить',exact:true}).click();
    await retry.getByRole('button',{name:project.name,exact:true}).waitFor();
    const noPdf = await context.newPage();
    await noPdf.route('**/api/health', route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({pdf:false})}));
    await noPdf.goto(base);
    await noPdf.getByText('PPTX · сервер доступен',{exact:true}).waitFor();
    assert.equal(await noPdf.locator('.pdf-row').count(),0, 'unavailable PDF controls are not offered');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({passed:true,projectSearch:true,mobileLibrary:true,fileRemoval:true,persistentErrors:true,libraryRetry:true,supportingTextContrast:contrast,out},null,2));
  } finally {for(const id of owned) await context.request.delete(`${base}/api/projects/${id}`);await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
