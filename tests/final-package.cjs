const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),{execFileSync}=require('node:child_process');
const{chromium}=require('./browser-runtime.cjs');
async function main(){
 const pid=process.argv[2];assert.match(pid,/^[a-f0-9]{32}$/);
 const browser=await chromium.launch({channel:'msedge',headless:true}),context=await browser.newContext({viewport:{width:1280,height:780}});
 const project=await(await context.request.get(`http://127.0.0.1:8000/api/projects/${pid}`)).json();assert.equal(project.engineVersion,2);
 const response=await context.request.get((process.env.CLM_TEST_BASE||'http://127.0.0.1:8000')+project.lastBuild.download);assert.equal(response.status(),200);
 const folder=path.join(__dirname,'output/final-'+Date.now());fs.mkdirSync(folder,{recursive:true});const zip=path.join(folder,'presentation.zip');fs.writeFileSync(zip,await response.body());assert.equal(fs.statSync(zip).size,project.lastBuild.zipBytes);
 execFileSync('python',['-m','zipfile','-e',zip,folder]);assert.ok(fs.existsSync(path.join(folder,'presentation/assets/fonts/clm-default.woff2')));
 const page=await context.newPage(),errors=[],network=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text());});page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url());});
 await page.goto(pathToFileURL(path.join(folder,'presentation/index.html')).href);await page.waitForFunction(()=>document.querySelector('#counter').textContent==='1 / 22');await page.waitForTimeout(4400);
 await page.screenshot({path:path.join(folder,'first-slide.png')});
 const branching=await page.evaluate(()=>!!CLM_CONFIG.navigation?.enabled);
 for(let i=1;i<22;i++){if(branching){await page.locator('#contents').click();await page.locator('#toc-list button').nth(i).click();}else await page.keyboard.press('ArrowRight');await page.waitForFunction(n=>document.querySelector('#counter').textContent===`${n} / 22`,i+1);}
 await page.waitForTimeout(1100);assert.deepEqual(errors,[]);assert.deepEqual(network,[]);assert.equal(await page.locator('section .clm-scene').count(),22);
 await page.setViewportSize({width:390,height:700});const nav=await page.locator('nav').boundingBox();assert.ok(nav.y+nav.height<=700);
 const result={passed:true,zipBytes:fs.statSync(zip).size,slides:22,httpRequests:network.length,errors,folder};fs.writeFileSync(path.join(folder,'verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));await browser.close();
}main().catch(e=>{console.error(e);process.exit(1);});
