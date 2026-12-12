const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict');
const context={window:{}};vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/player/navigation.js'),'utf8'),context);context.CLMRoutes=context.window.CLMRoutes;vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/map-layout.js'),'utf8'),context);
const cfg={slides:['begin','choice','detail','subdetail','join','end'].map(id=>({id})),navigation:{enabled:true,mode:'graph',main:['begin','choice','detail','subdetail','join','end'],slides:{begin:{next:'choice'},choice:{next:'join',hotspots:[{target:'detail'}]},detail:{next:'subdetail'},subdetail:{next:'join'},join:{next:'end'},end:{next:null}}}};
const initial=context.window.CLMMap.layout(cfg);assert.deepEqual(JSON.parse(JSON.stringify(initial.begin)),{x:80,y:240});assert.equal(context.window.CLMRoutes.target(cfg,5,'next'),null);assert.equal(context.window.CLMRoutes.target(cfg,2,'back'),null);
cfg.navigation.canvas={positions:{begin:{x:999,y:999},detail:{x:-220,y:420}}};const moved=context.window.CLMMap.layout(cfg);assert.equal(moved.begin.x,80);assert.equal(moved.detail.x,-220);cfg.navigation.slides.choice.next='detail';assert.equal(context.window.CLMMap.layout(cfg).detail.x,-220);
const a={x:0,y:0,w:190,h:118},b={x:270,y:0,w:190,h:118},obstacle={x:300,y:-100,w:190,h:118};const straight=context.window.CLMMap.path(a,b,[a,b]);assert.ok(!straight.includes('C'));assert.ok(straight.endsWith('L270,49.559999999999995')||straight.endsWith('L270,49.56'));
const back=context.window.CLMMap.path(b,a,[a,b]);assert.ok(!back.includes('C'));assert.ok(back.includes('Q'));console.log('Free map: fixed origin, persisted geometry, explicit topology and rounded orthogonal connectors passed.');
const dense={slides:['root','a','b','c','island','end'].map(id=>({id})),navigation:{enabled:true,schemaVersion:2,slides:{root:{links:[{id:'ra',target:'a'},{id:'rb',target:'b'}]},a:{links:[{id:'ac',target:'c'}]},b:{links:[{id:'bc',target:'c'}]},c:{links:[{id:'ca',target:'a'},{id:'ce',target:'end'}]}}}};
const arranged=context.window.CLMMap.arrange(dense);assert.equal(arranged.root.x,80);assert.equal(arranged.root.y,240);assert.equal(JSON.stringify(arranged),JSON.stringify(context.window.CLMMap.arrange(dense)));
const points=Object.values(arranged);assert.equal(points.length,6);for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){const a=points[i],b=points[j];assert.ok(a.x+190<=b.x||b.x+190<=a.x||a.y+118<=b.y||b.y+118<=a.y);}
assert.ok(arranged.end.x>arranged.c.x);assert.equal(JSON.stringify(context.window.CLMMap.arrange({slides:[]})),'{}');console.log('Automatic layout: cycles, branches, joins, disconnected nodes, no overlaps and deterministic positions passed.');
// A main path, an alternate path and its nested alternate stay on three lanes.
const names=['intro','fork','detail','subfork','branchEnd','nestedA','nestedB','join','finish'];
const laneConfig={slides:names.map(id=>({id})),navigation:{enabled:true,schemaVersion:2,slides:{}}};
function links(source,targets){laneConfig.navigation.slides[source]={links:targets.map((target,i)=>({id:source+i,target})),defaultLink:targets.length?source+'0':null};}
links('intro',['fork']);links('fork',['join','detail']);links('detail',['subfork']);links('subfork',['branchEnd','nestedA']);links('branchEnd',['join']);links('nestedA',['nestedB']);links('nestedB',['branchEnd']);links('join',['finish']);links('finish',[]);
const beforeLanes=JSON.stringify(laneConfig),lanes=context.window.CLMMap.arrange(laneConfig);
for(const sequence of [['intro','fork','join','finish'],['detail','subfork','branchEnd'],['nestedA','nestedB']]){assert.equal(new Set(sequence.map(id=>lanes[id].y)).size,1);for(let i=1;i<sequence.length;i++)assert.ok(lanes[sequence[i]].x>lanes[sequence[i-1]].x);}
assert.equal(new Set(['intro','detail','nestedA'].map(id=>lanes[id].y)).size,3);
assert.ok(lanes.branchEnd.x>lanes.nestedB.x,'a nested path rejoins after its last slide');
assert.ok(lanes.join.x>lanes.branchEnd.x,'the shared continuation follows all branches');
for(const seq of [['intro','fork','join','finish'],['detail','subfork','branchEnd'],['nestedA','nestedB']])for(let i=1;i<seq.length;i++)assert.ok(lanes[seq[i]].x-lanes[seq[i-1]].x>=274);
assert.equal(JSON.stringify(laneConfig),beforeLanes);
links('nestedB',['subfork']);const cycleLanes=context.window.CLMMap.arrange(laneConfig);assert.equal(cycleLanes.nestedA.y,cycleLanes.nestedB.y);assert.equal(cycleLanes.detail.y,cycleLanes.branchEnd.y);assert.notEqual(cycleLanes.detail.y,cycleLanes.nestedA.y);console.log('Main, branch and nested branch each retain their own horizontal lane; shared joins and cycles preserved.');

assert.ok(Math.max(...Object.values(lanes).map(p=>p.x))+190<80+names.length*274);console.log('Forks reserve only the columns needed by their longest path; continuations do not loop backwards.');
