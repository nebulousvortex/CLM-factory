const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const{chromium}=require('./browser-runtime.cjs');
async function main(){
 const browser=await chromium.launch({headless:true,channel:'msedge'}),page=await browser.newPage({viewport:{width:960,height:780}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const root=path.join(__dirname,'output/general/builds');const latest=fs.readdirSync(root).map(n=>path.join(root,n)).sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs)[0];
 await page.goto(pathToFileURL(path.join(latest,'presentation/index.html')).href);await page.waitForFunction(()=>document.querySelector('#counter').textContent==='1 / 3');
 const text=page.locator('section.present [data-shape-id="71"] [data-paragraph="1"]');const heading=page.locator('section.present [data-shape-id="71"] [data-paragraph="0"]');
 assert.equal(await heading.evaluate(n=>getComputedStyle(n).visibility),'visible');assert.equal(await text.evaluate(n=>getComputedStyle(n).visibility),'hidden');
 await page.waitForTimeout(620);const opacity=await text.evaluate(n=>+getComputedStyle(n).opacity);assert.ok(opacity>0&&opacity<1);
 const motion=page.locator('section.present [data-shape-id="72"]');const before=await motion.boundingBox();await page.waitForTimeout(1000);const after=await motion.boundingBox();
 assert.ok(after.x-before.x>150);assert.equal(await text.evaluate(n=>getComputedStyle(n).visibility),'visible');
 await page.locator('#effect').click();await page.waitForTimeout(470);assert.notEqual(await motion.evaluate(n=>getComputedStyle(n).transform),'none');
 await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowLeft');await page.waitForTimeout(80);assert.equal(await text.evaluate(n=>getComputedStyle(n).visibility),'hidden');
 const fit=await page.evaluate(()=>{const stage=document.querySelector('section.present .clm-scene'),cell=document.createElement('div');cell.className='clm-text';cell.dataset.fitCell='true';cell.style.cssText='left:0;top:0;width:200px;height:20px;padding:0';cell.innerHTML='<p style="font-size:40px"><span style="font-size:40px">Overflow</span></p>';stage.append(cell);CLMScene.activate(stage,{animations:[]},true);return {size:parseFloat(cell.querySelector('span').style.fontSize),height:cell.querySelector('p').offsetHeight};});assert.ok(fit.size<40&&fit.height<=21);
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,paragraphFadeMidpoint:opacity,motionDelta:after.x-before.x,clickRotation:true,reentryReset:true,cellAutofit:true}));await browser.close();
}
main().catch(e=>{console.error(e);process.exit(1);});
