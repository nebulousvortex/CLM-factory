const {openProjectMenu}=require('./browser-runtime.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, expect} = require('./browser-runtime.cjs');

(async () => {
  const base = process.env.CLM_TEST_BASE || 'http://127.0.0.1:8000';
  const out = path.join(__dirname, 'output/theme'); fs.mkdirSync(out, {recursive:true});
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'dark'});
  const page = await context.newPage(), errors = []; let project;
  page.on('pageerror', error => errors.push(error.message));
  const picker = () => page.getByRole('combobox',{name:'Тема оформления',includeHidden:true});
  const theme = value => expect(page.locator('html')).toHaveAttribute('data-theme',value);
  const contrast = async locator => locator.evaluate(element => {
    const luminance = value => {const channels=value.match(/[\d.]+/g).slice(0,3).map(Number).map(c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;});return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;};
    let node=element,background;
    while(node){background=getComputedStyle(node).backgroundColor;if(!background.startsWith('rgba')||!background.endsWith(', 0)'))break;node=node.parentElement;}
    const text=luminance(getComputedStyle(element).color),surface=luminance(background);
    return (Math.max(text,surface)+.05)/(Math.min(text,surface)+.05);
  });
  try {
    // Theme is applied while the application module is still held by the network.
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    await page.route('**/assets/*.js',async route=>{await gate;await route.continue();});
    await page.goto(base,{waitUntil:'commit'});
    await theme('dark');
    assert.equal(await picker().count(),0);
    release(); await picker().waitFor(); await page.unroute('**/assets/*.js'); await theme('dark');
    assert.ok(await contrast(page.locator('.page-heading p'))>=4.5);
    assert.ok(await contrast(page.locator('.subtle').first())>=4.5);
    await openProjectMenu(page);await picker().selectOption('light'); await theme('light');
    await page.reload(); await theme('light');
    await page.emulateMedia({colorScheme:'light'});
    await openProjectMenu(page);await picker().selectOption('dark'); await theme('dark');
    await openProjectMenu(page);await picker().selectOption('system'); await theme('light');
    await page.emulateMedia({colorScheme:'dark'}); await theme('dark');

    project=await(await context.request.post(base+'/api/projects',{data:{name:'Theme test '+Date.now()}})).json();
    await context.request.put(`${base}/api/projects/${project.id}/pptx`,{data:fs.readFileSync(path.join(__dirname,'output/sample.pptx'))});
    await context.request.post(`${base}/api/projects/${project.id}/process`,{data:{}});
    await expect.poll(async()=>{const p=await(await context.request.get(`${base}/api/projects/${project.id}`)).json();assert.notEqual(p.status,'error');return p.status;},{timeout:20000}).toBe('ready');
    await page.reload(); await page.getByRole('button',{name:project.name,exact:true}).click();
    await page.locator('#path-tree[data-ready=true]').waitFor();
    assert.equal(await picker().count(),1);
    const before=await(await context.request.get(`${base}/api/projects/${project.id}`)).json();
    const preview=page.locator('[data-tree-slide=s001] iframe');
    await preview.waitFor(); await preview.contentFrame().locator('.clm-scene').waitFor();
    await preview.contentFrame().locator('body').evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(image=>image.decode().catch(()=>{})));});
    // Compare the rendered content, independent of graph zoom and pointer focus.
    const slideAppearance=()=>preview.contentFrame().locator('html').evaluate(root=>[root,...root.querySelectorAll('*')].map(node=>{
      const style=getComputedStyle(node);
      return ['color','backgroundColor','backgroundImage','fill','stroke','fontFamily','fontSize','textShadow','filter','mixBlendMode','colorScheme'].map(key=>style[key]);
    }));
    const darkAppearance=await slideAppearance();
    assert.ok(await preview.evaluate(node=>{
      for(let element=node;element;element=element.parentElement)if(getComputedStyle(element).filter!=='none')return false;
      return true;
    }),'dark theme does not filter slide colors');
    await openProjectMenu(page);await picker().selectOption('light'); await theme('light');
    assert.deepEqual(await slideAppearance(),darkAppearance,'theme preserves slide colors and typography');
    const filters=await preview.evaluate(node=>{
      const result=[];
      for(let element=node;element;element=element.parentElement)result.push(getComputedStyle(element).filter);
      return result;
    });
    assert.ok(filters.every(value=>value==='none'),'the slide is not recolored through an ancestor filter');
    await expect(preview).toHaveCSS('color-scheme','light');
    await openProjectMenu(page);await picker().selectOption('dark'); await theme('dark');
    const after=await(await context.request.get(`${base}/api/projects/${project.id}`)).json();
    assert.equal(after.revision,before.revision,'theme is independent of presentation settings');
    await page.screenshot({path:path.join(out,'editor-dark.png')});
    await openProjectMenu(page);await page.locator('#tree-options').click();
    await expect(page.locator('#editor-options')).toHaveCSS('background-color','rgb(27, 37, 50)');
    assert.ok(await contrast(page.locator('#editor-options-title'))>=4.5);
    await page.screenshot({path:path.join(out,'options-dark.png')});
    await page.keyboard.press('Escape');
    await openProjectMenu(page);await page.locator('#tree-slides').click();
    await expect(page.locator('#editor-slides')).toHaveCSS('background-color','rgb(27, 37, 50)');
    await page.keyboard.press('Escape');
    await openProjectMenu(page);await page.locator('#tree-fullscreen').click();
    await openProjectMenu(page);await picker().selectOption('light'); await theme('light');
    await openProjectMenu(page);await picker().selectOption('dark'); await theme('dark');
    await openProjectMenu(page);await page.locator('#tree-fullscreen').click();
    await page.locator('[data-tree-slide=s001] strong').click();
    await expect(page.locator('#graph-slide-dialog')).toHaveCSS('background-color','rgb(27, 37, 50)');
    await page.screenshot({path:path.join(out,'slide-dialog-dark.png')});
    await page.keyboard.press('Escape');
    await page.locator('#tree-projects').click();
    await page.screenshot({path:path.join(out,'library-dark.png')});
    for (const width of [320,390,768]) {
      await page.setViewportSize({width,height:844});
      await expect(picker()).toBeVisible();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal page overflow');
    }
    await page.screenshot({path:path.join(out,'library-tablet-dark.png'),fullPage:true});
    const other=await context.newPage();
    await other.goto(base); await expect(other.locator('html')).toHaveAttribute('data-theme','dark');
    await openProjectMenu(page);await picker().selectOption('light');
    await expect(other.locator('html')).toHaveAttribute('data-theme','light');
    await openProjectMenu(page);await picker().selectOption('dark');
    // The Windows launcher can use another port on its next start.
    const nextOrigin=new URL(base);nextOrigin.port=String(Number(nextOrigin.port)+17);
    const next=await context.newPage();
    await next.route(nextOrigin.origin+'/**',async route=>{
      const request=new URL(route.request().url());
      const response=await route.fetch({url:base+request.pathname+request.search});
      await route.fulfill({response});
    });
    await next.goto(nextOrigin.origin);
    await expect(next.getByRole('combobox',{name:'Тема оформления'})).toHaveValue('dark');
    await expect(next.locator('html')).toHaveAttribute('data-theme','dark');

    const restricted=await browser.newContext({colorScheme:'dark'});
    await restricted.addInitScript(()=>{
      Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError');}});
      Object.defineProperty(document,'cookie',{get(){throw new DOMException('Denied','SecurityError');},set(){throw new DOMException('Denied','SecurityError');}});
    });
    const blocked=await restricted.newPage();blocked.on('pageerror',e=>errors.push(e.message));
    await blocked.goto(base);
    await blocked.getByRole('combobox',{name:'Тема оформления'}).selectOption('light');
    await expect(blocked.locator('html')).toHaveAttribute('data-theme','light');
    await blocked.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect(blocked.locator('html')).toHaveAttribute('data-theme','light');
    await restricted.close();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({passed:true,systemTheme:true,savedChoice:true,startupTheme:true,fullscreen:true,mobile:true,unchangedSlides:true,desktopPortChange:true,blockedStorage:true,out},null,2));
  } finally {
    if(project)await context.request.delete(`${base}/api/projects/${project.id}`);
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exit(1);});
