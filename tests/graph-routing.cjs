const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const context={window:{}};vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/player/navigation.js'),'utf8'),context);context.CLMRoutes=context.window.CLMRoutes;
vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/map-layout.js'),'utf8'),context);
const map=context.window.CLMMap;
const ids=['start','menu','branch-a','branch-b','branch-c','branch-d','branch-e','finish'];
const config={slides:ids.map((id,i)=>({id,number:i+1})),navigation:{enabled:true,schemaVersion:2,slides:{}}};
function links(source,targets){config.navigation.slides[source]={links:targets.map((target,i)=>({id:source+'-'+i,target})),defaultLink:targets.length?source+'-0':null};}
links('start',['menu']);links('menu',['finish','branch-a']);
for(let i=2;i<7;i++)links(ids[i],[ids[i+1],'menu']);
links('finish',[]);
const before=JSON.stringify(config), positions=map.arrange(config), routes=map.routes(config,positions);
assert.equal(positions.start.y,positions.menu.y);assert.equal(positions.menu.y,positions.finish.y);
assert.equal(new Set(ids.slice(2,7).map(id=>positions[id].y)).size,1);
assert.ok(positions['branch-a'].y-positions.menu.y>=118+94);
const boxes=ids.map(id=>({id,...positions[id],w:190,h:118}));
function cuts(p,q,b){return p.x===q.x?p.x>b.x+.01&&p.x<b.x+b.w-.01&&Math.max(p.y,q.y)>b.y+.01&&Math.min(p.y,q.y)<b.y+b.h-.01:p.y>b.y+.01&&p.y<b.y+b.h-.01&&Math.max(p.x,q.x)>b.x+.01&&Math.min(p.x,q.x)<b.x+b.w-.01;}
for(const [id,route] of Object.entries(routes))for(let i=1;i<route.points.length;i++){
  const p=route.points[i-1],q=route.points[i];assert.ok(p.x===q.x||p.y===q.y,id+' must be orthogonal');
  for(const box of boxes)assert.ok(!cuts(p,q,box),id+' crosses '+box.id);
}
const returns=ids.slice(2,7).map(id=>routes[id+'|'+id+'-1']);
assert.equal(new Set(returns.map(r=>r.end.y)).size,5,'incoming return arrows use separate entry points');
const tracks=returns.map(r=>r.label.y);assert.equal(new Set(tracks).size,5,'return corridors remain separate');assert.ok(tracks.every(y=>y>positions['branch-a'].y+118),'returns use the dedicated corridor below the branch');
for(let i=0;i<returns.length;i++)for(let j=i+1;j<returns.length;j++)for(let a=1;a<returns[i].points.length;a++)for(let b=1;b<returns[j].points.length;b++){
  const p=returns[i].points[a-1],q=returns[i].points[a],u=returns[j].points[b-1],v=returns[j].points[b];
  if(p.y===q.y&&u.y===v.y&&p.y===u.y)assert.ok(Math.min(Math.max(p.x,q.x),Math.max(u.x,v.x))-Math.max(Math.min(p.x,q.x),Math.min(u.x,v.x))<=1,'long horizontal returns must not overlap');
}
assert.equal(JSON.stringify(config),before,'geometry must not change transitions');
assert.equal(JSON.stringify(routes),JSON.stringify(map.routes(config,positions)),'routing is deterministic');
assert.equal(context.window.CLMRoutes.target(config,1,'next'),'finish');
const routeIds=['start','menu','branch-a','branch-b','branch-c','menu','finish'];
for(let i=0;i<routeIds.length-1;i++){const source=routeIds[i],target=routeIds[i+1];assert.ok(context.window.CLMRoutes.connections(config,ids.indexOf(source)).some(link=>link.target===target));}
// Persisted arbitrary positions remain authoritative; route around an unrelated card.
config.navigation.canvas={positions:{...positions,'branch-b':{x:430,y:390}}};
const moved=map.layout(config);assert.equal(moved['branch-b'].x,430);
const changed=map.routes(config,moved,.65);assert.ok(Object.values(changed).every(r=>!r.d.includes('NaN')));
function assertAvoidsCards(model,points,paths){
  const cards=model.slides.map(s=>({id:s.id,...points[s.id],w:190,h:118}));
  for(const [id,path] of Object.entries(paths))for(let i=1;i<path.points.length;i++)for(const card of cards)assert.ok(!cuts(path.points[i-1],path.points[i],card),id+' crosses '+card.id);
}
assertAvoidsCards(config,moved,changed);
const nested=JSON.parse(before);
nested.slides.push(...['nested-start','nested-end','nested-deep'].map((id,i)=>({id,number:i+9})));
function nestedLinks(source,targets){nested.navigation.slides[source]={links:targets.map((target,i)=>({id:source+'-'+i,target})),defaultLink:source+'-0'};}
nested.navigation.slides['branch-b'].links.push({id:'nested-entry',target:'nested-start'});
nestedLinks('nested-start',['nested-end','branch-b','nested-deep']);nestedLinks('nested-end',['branch-c','branch-b']);nestedLinks('nested-deep',['nested-end','menu']);
const nestedBefore=JSON.stringify(nested),nestedPoints=map.arrange(nested),nestedRoutes=map.routes(nested,nestedPoints,.75);
assertAvoidsCards(nested,nestedPoints,nestedRoutes);assert.equal(JSON.stringify(nested),nestedBefore);
assert.equal(nestedPoints['nested-start'].y,nestedPoints['nested-end'].y);assert.notEqual(nestedPoints['nested-start'].y,nestedPoints['nested-deep'].y);
const large={slides:Array.from({length:60},(_,i)=>({id:'node-'+i})),navigation:{enabled:true,schemaVersion:2,slides:{}}};
for(let i=0;i<60;i++){const links=[];if(i<59)links.push({id:'next-'+i,target:'node-'+(i+1)});if(i>2&&i%3===0)links.push({id:'return-'+i,target:'node-1'});large.navigation.slides['node-'+i]={links,defaultLink:links[0]?.id||null};}
const began=performance.now(),largePoints=map.arrange(large),largeRoutes=map.routes(large,largePoints,.4),elapsed=performance.now()-began;
assertAvoidsCards(large,largePoints,largeRoutes);assert.equal(Object.keys(largeRoutes).length,78);
console.log(JSON.stringify({passed:true,mainAndBranchLanes:true,returnTracks:tracks,distinctEntries:true,noCardIntersections:true,topologyPreserved:true}));
console.log(JSON.stringify({nestedReturns:true,manualPositions:true,slides:60,edges:78,routingMs:Math.round(elapsed)}));
