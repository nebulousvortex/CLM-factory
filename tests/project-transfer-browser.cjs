const {openProjectMenu}=require('./browser-runtime.cjs');
const assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {chromium,expect}=require('./browser-runtime.cjs');
(async()=>{
  const base=process.env.CLM_TEST_BASE||'http://127.0.0.1:8000',out=path.join(__dirname,'output/project-transfer-'+Date.now());fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1600,height:1000}}),page=await context.newPage(),errors=[];const created=[];
  page.on('pageerror',error=>errors.push(error.message));
  try{
    const project=await(await context.request.post(base+'/api/projects',{data:{name:'Project transfer '+Date.now()}})).json();created.push(project.id);
    const url=`${base}/api/projects/${project.id}`;
    await context.request.put(url+'/pptx',{data:fs.readFileSync(path.join(__dirname,'output/sample.pptx'))});await context.request.post(url+'/process',{data:{}});
    await expect.poll(async()=>{const p=await(await context.request.get(url)).json();assert.notEqual(p.status,'error');return p.status;},{timeout:20000}).toBe('ready');
    const settings={title:'Portable scenario',transition:'none',analytics:true,order:['s001','s002','s003'],navigation:{enabled:true,schemaVersion:2,mode:'graph',slides:{
      s001:{links:[{id:'main',target:'s003',label:''},{id:'branch',target:'s002',label:''}],defaultLink:'main',next:'s003',hotspots:[]},
      s002:{links:[{id:'next',target:'s003',label:''}],defaultLink:'next',next:'s003',hotspots:[]},s003:{links:[],defaultLink:null,next:null,hotspots:[]},
    },canvas:{mode:'manual',positions:{s001:{x:80,y:240},s002:{x:-250,y:700},s003:{x:600,y:240}}}}};
    await context.request.post(url+'/settings',{data:settings});
    const before=await(await context.request.get(url)).json();
    await page.goto(base);await page.getByRole('button',{name:project.name,exact:true}).click();await page.locator('#path-tree[data-ready=true]').waitFor();
    const menu=page.locator('#project-menu-button');
    await expect(menu).toHaveAttribute('aria-expanded','false');
    await expect(page.locator('#tree-project-file')).not.toBeVisible();
    assert.equal(await page.locator('.mind-toolbar button:visible').count(),5,'only primary actions remain in the toolbar');
    await menu.focus();await page.keyboard.press('ArrowDown');
    await expect(page.locator('#tree-slides')).toBeFocused();
    await page.keyboard.press('Escape');await expect(menu).toBeFocused();await expect(menu).toHaveAttribute('aria-expanded','false');
    await menu.click();await page.locator('#project-title').click();await expect(menu).toHaveAttribute('aria-expanded','false');
    await openProjectMenu(page);await page.locator('#tree-check-scenario').click();
    await expect(page.locator('.scenario-issue')).toHaveCount(1);
    await expect(page.locator('.scenario-issue')).toContainText('не задана область');
    await page.locator('.scenario-issue').click();await expect(page.locator('#scenario-checks')).toHaveCount(0);
    await expect(page.locator('[data-tree-slide=s001]')).toHaveClass(/group-selected/);
    assert.equal((await(await context.request.get(url)).json()).revision,before.revision);
    await page.route('**/archive',route=>route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({detail:'Not Found'})}));
    await openProjectMenu(page);await page.locator('#tree-project-file').click();
    await expect(page.getByRole('alert')).toContainText('Перезапустите студию');
    await page.getByRole('button',{name:'Закрыть сообщение'}).click();await page.unroute('**/archive');
    const downloading=page.waitForEvent('download');await openProjectMenu(page);await page.locator('#tree-project-file').click();const download=await downloading;
    assert.ok(download.suggestedFilename().endsWith('.clmproj'));
    const file=path.join(out,'project.clmproj');await download.saveAs(file);
    await page.locator('#tree-projects').click();const chooser=page.waitForEvent('filechooser');await page.locator('#open-project-file').click();await(await chooser).setFiles(file);
    await page.locator('#path-tree[data-ready=true]').waitFor();
    const all=await(await context.request.get(base+'/api/projects')).json();const restored=all.find(p=>p.name===project.name&&p.id!==project.id);assert.ok(restored);created.push(restored.id);
    const p=await(await context.request.get(`${base}/api/projects/${restored.id}`)).json();assert.equal(p.status,'ready');assert.deepEqual(p.settings,before.settings);
    const originalFont=await(await context.request.get(`${base}/files/${project.id}/assets/fonts/clm-default.woff2`)).body(),restoredFont=await(await context.request.get(`${base}/files/${restored.id}/assets/fonts/clm-default.woff2`)).body();assert.deepEqual(restoredFont,originalFont);
    await page.screenshot({path:path.join(out,'restored.png')});
    await page.locator('#tree-demonstrate').click();await expect(page.frameLocator('#demonstration-player').locator('#counter')).toHaveText('1 / 3');
    assert.equal((await(await context.request.get(`${base}/api/projects/${restored.id}`)).json()).lastBuild,undefined);
    await page.getByRole('button',{name:'Закрыть показ'}).click();assert.deepEqual(errors,[]);
    console.log(JSON.stringify({passed:true,scenarioLocate:true,projectFile:true,newProject:true,settingsAndLayout:true,fontPreserved:true,previewWithoutExport:true,out},null,2));
  }finally{for(const id of created)await context.request.delete(`${base}/api/projects/${id}`);await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
