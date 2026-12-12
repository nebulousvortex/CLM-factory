const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),{pathToFileURL}=require('url'),path=require('path');
(async()=>{
  global.window=global;
  for(const name of ['app/player/navigation.js','web/map-layout.js'])vm.runInThisContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'));
  const {checkScenario}=await import(pathToFileURL(path.join(__dirname,'../web/studio/scenario.ts')));
  const config={slides:['root','branch','end'].map((id,i)=>({id,number:i+1})),navigation:{enabled:true,schemaVersion:2,slides:{
    root:{links:[{id:'next',target:'end'},{id:'extra',target:'branch'}],defaultLink:'next',hotspots:[]},
    branch:{links:[{id:'continue',target:'end'},{id:'return',target:'root'}],defaultLink:'continue',hotspots:[{linkId:'return',target:'root'}]},end:{links:[]},
  }}};
  assert.deepEqual(checkScenario(config).map(i=>[i.code,i.slideId]),[['area','root']]);
  config.navigation.slides.root.hotspots=[{linkId:'extra',target:'branch'}];
  assert.equal(checkScenario(config).length,0,'authored returns are not cycle warnings');
  config.navigation.slides.root.links.pop();
  assert.deepEqual(checkScenario(config).map(i=>i.code),['unreachable']);
  config.navigation.slides.root.links.push({id:'extra',target:'branch'});
  config.navigation.slides.branch.links=[];
  assert.ok(checkScenario(config).some(i=>i.code==='dead-end'));
  config.navigation.slides.root.defaultLink=null;
  assert.ok(checkScenario(config).some(i=>i.code==='default'));
  const cycle={slides:['root','a','b','end'].map(id=>({id})),navigation:{enabled:true,schemaVersion:2,slides:{
    root:{links:[{id:'ra',target:'a'},{id:'rb',target:'b'}],defaultLink:'ra',hotspots:[{linkId:'rb'}]},
    a:{links:[{id:'ab',target:'b'}],defaultLink:'ab'},b:{links:[{id:'ba',target:'a'},{id:'be',target:'end'}],defaultLink:'ba',hotspots:[{linkId:'be'}]},end:{links:[]},
  }}};
  assert.ok(checkScenario(cycle).some(i=>i.code==='cycle'));
  console.log('Scenario checks: reachability, early endings, missing areas/defaults, cycles and intentional returns passed.');
})().catch(error=>{console.error(error);process.exit(1)});
