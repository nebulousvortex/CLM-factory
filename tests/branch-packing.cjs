const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const context={window:{}};vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/player/navigation.js'),'utf8'),context);context.CLMRoutes=context.window.CLMRoutes;
vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/map-layout.js'),'utf8'),context);
const map=context.window.CLMMap;
function model(names){return{slides:names.map((id,i)=>({id,number:i+1})),navigation:{enabled:true,schemaVersion:2,slides:{}}};}
function links(config,source,targets){config.navigation.slides[source]={links:targets.map((target,i)=>({id:source+'-'+i,target})),defaultLink:targets.length?source+'-0':null};}
function clear(model,points,paths){
  const boxes=model.slides.map(s=>({id:s.id,...points[s.id],w:190,h:118}));
  for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y);}
  for(const [id,path] of Object.entries(paths))for(let i=1;i<path.points.length;i++)for(const b of boxes){const p=path.points[i-1],q=path.points[i];const cuts=p.x===q.x?p.x>b.x+.01&&p.x<b.x+b.w-.01&&Math.max(p.y,q.y)>b.y+.01&&Math.min(p.y,q.y)<b.y+b.h-.01:p.y>b.y+.01&&p.y<b.y+b.h-.01&&Math.max(p.x,q.x)>b.x+.01&&Math.min(p.x,q.x)<b.x+b.w-.01;assert.ok(!cuts,id+' cuts '+b.id);}
}
const main=Array.from({length:12},(_,i)=>'main-'+i),branches=main.slice(0,-1).map((_,i)=>'extra-'+i),sequential=model([...main,...branches]);
for(let i=0;i<main.length;i++){links(sequential,main[i],i===main.length-1?[]:[main[i+1],branches[i]]);if(branches[i])links(sequential,branches[i],[main[i+1]]);}
const before=JSON.stringify(sequential),positions=map.arrange(sequential);
assert.equal(new Set(branches.map(id=>positions[id].y)).size,1,'nonparallel branches reuse one level');
assert.equal(new Set(main.map(id=>positions[id].y)).size,1);
assert.ok(Math.max(...Object.values(positions).map(p=>p.y))-Math.min(...Object.values(positions).map(p=>p.y))<500,'no descending staircase');
assert.equal(JSON.stringify(map.mainPath(sequential)),JSON.stringify(main));clear(sequential,positions,map.routes(sequential,positions));assert.equal(JSON.stringify(sequential),before);

const spine=['start','m1','m2','m3','m4','m5','m6','finish'],others=['a','a-end','b','c','d','deep','late'];
const parallel=model([...spine,...others]);
spine.forEach((source,i)=>links(parallel,source,spine[i+1]?[spine[i+1]]:[]));
links(parallel,'m1',['m2','a','b','c','d']);links(parallel,'a',['a-end','deep']);links(parallel,'a-end',['m2']);
for(const id of ['b','c','d'])links(parallel,id,['m2']);links(parallel,'deep',['a-end','m1']);links(parallel,'m5',['m6','late']);links(parallel,'late',['m6']);
const packed=map.arrange(parallel),center=packed.start.y;
assert.ok(packed.a.y>center&&packed.b.y<center&&packed.c.y>center&&packed.d.y<center,'overlapping branches alternate sides');
assert.equal(new Set(['a','b','c','d'].map(id=>packed[id].y)).size,4);
assert.equal(packed.late.y,packed.a.y,'a later nonparallel branch reuses the nearest level');
assert.equal(packed.deep.y,packed.b.y,'a nested branch reuses a completed parallel level');
assert.equal(packed.start.x,80);assert.equal(packed.start.y,240);clear(parallel,packed,map.routes(parallel,packed));
parallel.navigation.canvas={positions:{...packed,late:{x:-300,y:100}},mode:'manual'};
assert.equal(map.automatic(parallel),false);assert.equal(map.layout(parallel).late.x,-300);
parallel.navigation.canvas.mode='auto';assert.equal(map.automatic(parallel),true);assert.equal(map.layout(parallel).late.x,packed.late.x);
parallel.navigation.canvas={mode:'manual',positions:{}};assert.equal(map.automatic(parallel),false);
assert.equal(JSON.stringify(map.arrange(parallel)),JSON.stringify(map.arrange(parallel)));
console.log(JSON.stringify({passed:true,sequentialBranches:11,levelsReused:true,parallelAboveBelow:true,nestedReuse:true,mainPath:true,manualPreserved:true,noCardIntersections:true}));
