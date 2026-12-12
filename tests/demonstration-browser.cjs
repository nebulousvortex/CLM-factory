const {openProjectMenu}=require('./browser-runtime.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, expect} = require('./browser-runtime.cjs');

(async () => {
  const base = process.env.CLM_TEST_BASE || 'http://127.0.0.1:8000';
  const out = path.join(__dirname, 'output/demonstration-' + Date.now());
  fs.mkdirSync(out, {recursive:true});
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'dark'});
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let project, previews = 0, builds = 0;
  page.on('request', request => {if(request.method()==='POST'){if(request.url().endsWith('/preview'))previews++;if(request.url().endsWith('/builds'))builds++;}});
  try {
    project = await (await context.request.post(base + '/api/projects', {data:{name:'Demonstration ' + Date.now()}})).json();
    const url = `${base}/api/projects/${project.id}`;
    await context.request.put(url + '/pptx', {data:fs.readFileSync(path.join(__dirname,'output/sample.pptx'))});
    await context.request.post(url + '/process', {data:{}});
    await expect.poll(async () => {
      const state = await (await context.request.get(url)).json();
      assert.notEqual(state.status, 'error'); return state.status;
    }, {timeout:20000}).toBe('ready');
    const slides = {
      s001:{links:[{id:'main',target:'s003',label:''},{id:'branch',target:'s002',label:''}],defaultLink:'main',next:'s003',hotspots:[{id:'open-branch',linkId:'branch',target:'s002',label:'Открыть ветку',visible:true,x:.7,y:.7,w:.2,h:.2}]},
      s002:{links:[{id:'continue',target:'s003',label:''},{id:'return',target:'s001',label:''}],defaultLink:'continue',next:'s003',hotspots:[{id:'back-to-choice',linkId:'return',target:'s001',label:'К выбору',visible:true,x:.7,y:.7,w:.2,h:.2}]},
      s003:{links:[],defaultLink:null,next:null,hotspots:[]},
    };
    assert.equal((await context.request.post(url + '/settings',{data:{title:project.name,transition:'none',analytics:true,order:['s001','s002','s003'],navigation:{enabled:true,schemaVersion:2,mode:'graph',slides}}})).status(),200);
    await page.goto(base);
    await page.getByRole('button',{name:project.name,exact:true}).click();
    await page.locator('#path-tree[data-ready=true]').waitFor();
    const launch = page.locator('#tree-demonstrate'), dialog = page.locator('#demonstration');
    const player = page.frameLocator('#demonstration-player');
    const counter = value => expect(player.locator('#counter')).toHaveText(value + ' / 3');
    let release;
    const gate = new Promise(resolve => {release=resolve;});
    await page.route('**/preview', async route => {await gate;await route.continue();});
    await launch.click();
    await expect(dialog.getByRole('status')).toHaveText('Подготавливаем показ…');
    await dialog.getByRole('button',{name:'Закрыть показ'}).click();
    await expect(dialog).toHaveCount(0);
    await launch.click(); release();
    await counter(1); await page.unroute('**/preview');
    assert.equal(previews,1,'closing and reopening shares a pending preview');assert.equal(builds,0,'demonstration never builds a ZIP');
    await expect(player.locator('#next')).toHaveCSS('color','rgb(241, 244, 250)');
    await expect(player.locator('#counter')).toHaveCSS('color','rgb(241, 244, 250)');
    await player.locator('[data-hotspot-id=open-branch]').click();await counter(2);
    await player.locator('[data-hotspot-id=back-to-choice]').click();await counter(1);
    await player.locator('#next').click();await counter(3);
    await player.locator('#prev').click();await counter(1);
    await dialog.getByRole('button',{name:'Начать заново'}).click();await counter(1);
    await player.locator('body').click({position:{x:10,y:10}});
    await page.keyboard.press('ArrowRight');await counter(3);
    await player.locator('#contents').click();
    await expect(player.locator('#toc')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(player.locator('#toc')).not.toBeVisible();await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
    await expect(launch).toBeFocused();
    await launch.click();await counter(1);assert.equal(previews,1,'unchanged presentation reuses the preview');
    await dialog.getByRole('button',{name:'На весь экран'}).click();
    await expect.poll(()=>page.evaluate(()=>document.fullscreenElement?.className)).toBe('demonstration-shell');
    await page.screenshot({path:path.join(out,'fullscreen.png')});
    await dialog.getByRole('button',{name:'В окне',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
    await page.setViewportSize({width:768,height:1000});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok((await page.locator('#demonstration-player').boundingBox()).height>600);
    await page.screenshot({path:path.join(out,'tablet.png')});
    await dialog.getByRole('button',{name:'Закрыть показ'}).click();
    await page.setViewportSize({width:1440,height:1000});
    // New edits must invalidate the previous demonstration and its build.
    await page.locator('[data-tree-slide=s001] strong').click();
    await page.getByRole('radio',{name:'По умолчанию: Слайд 2',exact:true}).check();
    await page.locator('#graph-dialog-close').click();
    await launch.click();await counter(1);assert.equal(previews,2);
    await player.locator('#next').click();await counter(2);
    await dialog.getByRole('button',{name:'Закрыть показ'}).click();
    // A failed preview request can be retried without an export job.
    await page.locator('[data-tree-slide=s001] strong').click();
    await page.getByRole('radio',{name:'По умолчанию: Слайд 3',exact:true}).check();
    await page.locator('#graph-dialog-close').click();
    let fail = true;
    await page.route('**/preview',async route=>{
      if(fail){fail=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Preview temporarily unavailable'})});}
      else await route.continue();
    });
    await launch.click();await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByRole('button',{name:'Повторить',exact:true}).click();await counter(1);
    assert.equal(previews,4);assert.equal(builds,0);await page.unroute('**/preview');
    await dialog.getByRole('button',{name:'Закрыть показ'}).click();
    // Starting from a fullscreen editor keeps both the player and exit controls usable.
    await openProjectMenu(page);await page.locator('#tree-fullscreen').click();
    await launch.click();await counter(1);
    await dialog.getByRole('button',{name:'На весь экран'}).click();
    await expect.poll(()=>page.evaluate(()=>document.fullscreenElement?.className)).toBe('demonstration-shell');
    await dialog.getByRole('button',{name:'Закрыть показ'}).click();
    await expect.poll(()=>page.evaluate(()=>document.fullscreenElement?.id)).toBe('editor-view');
    await openProjectMenu(page);await page.locator('#tree-fullscreen').click();
    assert.equal(builds,0);await page.locator('#tree-build').click();await page.locator('#tree-result').waitFor({state:'visible'});await expect(page.locator('#tree-download')).toHaveAttribute('href',/presentation\.zip$/);assert.equal(builds,1);
    const current = await (await context.request.get(url)).json();
    assert.equal(current.settings.navigation.slides.s001.defaultLink,'main');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({passed:true,realPlayer:true,branchAndReturn:true,history:true,keyboard:true,restart:true,escape:true,fullscreen:true,tablet:true,cachedPreview:true,noZipForPreview:true,latestEdits:true,retry:true,pendingClose:true,out},null,2));
  } catch (error) { console.error(errors); throw error; } finally {
    if(project)await context.request.delete(`${base}/api/projects/${project.id}`);
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exit(1);});
