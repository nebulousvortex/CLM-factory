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

// Return semantics follow the graph, independently of numbering and geometry.
for (const name of ids.slice(2,7)) {
  assert.equal(routes[name+'|'+name+'-1'].kind,'return');
  assert.equal(changed[name+'|'+name+'-1'].kind,'return');
}
assert.equal(routes['menu|menu-1'].kind,'additional');
assert.equal(routes['branch-e|branch-e-0'].kind,'default','joining the main continuation is not a return');
const fork={slides:['root','choice','finish','a','aa','b','bb','c','cc','d','dd','sub','deep'].map(id=>({id})),navigation:{enabled:true,schemaVersion:2,slides:{}}};
function setFork(source,targets){fork.navigation.slides[source]={links:targets.map((target,i)=>({id:source+'-'+i,target})),defaultLink:targets.length?source+'-0':null};}
setFork('root',['choice']);setFork('choice',['finish','a','b','c','d']);setFork('finish',[]);
for(const name of ['a','b','c','d']){setFork(name,[name+name,'choice']);setFork(name+name,['finish','choice']);}
fork.navigation.slides.aa.links.push({id:'nested',target:'sub'});
setFork('sub',['deep','aa','choice']);setFork('deep',['aa','choice']);
const originalFork=JSON.stringify(fork),kinds=map.connectionKinds(fork);
for(const name of ['a','aa','b','bb','c','cc','d','dd'])assert.equal(kinds[name+'|'+name+'-1'],'return');
assert.equal(kinds['sub|sub-1'],'return','nested return to the local fork');
assert.equal(kinds['sub|sub-2'],'return','nested return to the outer fork');
assert.equal(kinds['deep|deep-0'],'return','a default link can also return');
assert.equal(kinds['deep|deep-1'],'return');
assert.equal(kinds['aa|nested'],'additional');
assert.equal(JSON.stringify(fork),originalFork);
fork.slides=[fork.slides[0],...fork.slides.slice(1).reverse()];
assert.deepEqual(map.connectionKinds(fork),kinds,'slide order does not determine a return');
setFork('deep',['finish','choice']);
assert.equal(map.connectionKinds(fork)['deep|deep-0'],'default','reassigning a return updates its classification');
// Cross-branch destinations and joins may have smaller numbers or lie to the
// left; neither makes them ancestors of the source.
setFork('root',['choice','b']);setFork('bb',['a','choice']);
assert.equal(map.connectionKinds(fork)['bb|bb-0'],'default');
assert.equal(map.connectionKinds(fork)['bb|bb-1'],'additional','choice is bypassed by a second entry');
assert.equal(Object.keys(map.connectionKinds({slides:[]})).length,0);
console.log(JSON.stringify({logicalReturns:true,fourBranches:true,nestedForks:true,defaultReturns:true,reassignment:true,slideOrderIndependent:true}));

const forkQuality=JSON.parse(originalFork),forkPoints=map.arrange(forkQuality),forkRoutes=map.routes(forkQuality,forkPoints,.65);
assertAvoidsCards(forkQuality,forkPoints,forkRoutes);
for(const [key,route] of Object.entries(forkRoutes)){
  const [source]=key.split('|'),target=forkQuality.navigation.slides[source].links.find(l=>source+'|'+l.id===key).target;
  if(route.kind!=='return')assert.ok(forkPoints[target].x>forkPoints[source].x,'forward joins follow the whole fork');
  const a=forkPoints[source],b=forkPoints[target];
  assert.ok(route.sourceSide==='top'||route.sourceSide==='bottom'?route.start.y===a.y+(route.sourceSide==='bottom'?118:0):route.start.x===a.x+(route.sourceSide==='right'?190:0));
  assert.ok(route.targetSide==='top'||route.targetSide==='bottom'?route.end.y===b.y+(route.targetSide==='bottom'?118:0):route.end.x===b.x+(route.targetSide==='right'?190:0));
}
assert.ok(Object.values(forkRoutes).some(r=>r.targetSide==='top'));
assert.ok(Object.values(forkRoutes).some(r=>r.targetSide==='bottom'));
const vertical={slides:['root','step','end'].map(id=>({id})),navigation:{enabled:true,schemaVersion:2,slides:{root:{links:[{id:'one',target:'step'}],defaultLink:'one'},step:{links:[{id:'two',target:'end'}],defaultLink:'two'},end:{links:[]}},canvas:{mode:'manual',positions:{root:{x:80,y:240},step:{x:80,y:500},end:{x:80,y:760}}}}};
const verticalPoints=map.layout(vertical),verticalRoutes=map.routes(vertical,verticalPoints);
for(const route of Object.values(verticalRoutes)){assert.equal(route.sourceSide,'bottom');assert.equal(route.targetSide,'top');assert.equal(route.points.length,2,'stacked slides connect directly instead of circling around cards');}
assertAvoidsCards(vertical,verticalPoints,verticalRoutes);
console.log(JSON.stringify({forwardJoins:true,cardBoundaryPorts:true,verticalManualLayout:true}));

// An incoming continuation and outgoing branches share the same card side.
// Their ports must be ordered together, including reflected manual layouts.
const corridor={slides:['root','hub','approach','near','far','end'].map(id=>({id})),navigation:{enabled:true,schemaVersion:2,slides:{}}};
for(const [source,targets] of Object.entries({root:['hub','approach'],hub:['end','near','far'],approach:['hub'],near:['end','hub'],far:['end','hub'],end:[]})){
  corridor.navigation.slides[source]={links:targets.map((target,i)=>({id:source+'-'+i,target})),defaultLink:targets.length?source+'-0':null};
}
const coordinates={root:{x:80,y:240},hub:{x:628,y:240},approach:{x:354,y:572},near:{x:902,y:572},far:{x:902,y:884},end:{x:1176,y:240}};
function crossings(a,b){
  let count=0;
  for(let i=1;i<a.length;i++)for(let j=1;j<b.length;j++){
    const p=a[i-1],q=a[i],r=b[j-1],s=b[j];
    if((p.x===q.x)===(r.x===s.x))continue;
    const [v,w,h,k]=p.x===q.x?[p,q,r,s]:[r,s,p,q];
    if(v.x>Math.min(h.x,k.x)&&v.x<Math.max(h.x,k.x)&&h.y>Math.min(v.y,w.y)&&h.y<Math.max(v.y,w.y))count++;
  }
  return count;
}
for(const mirrorX of [false,true])for(const mirrorY of [false,true])for(const zoom of [.25,.55,1.3]){
  const points=Object.fromEntries(Object.entries(coordinates).map(([id,p])=>[id,{x:mirrorX?1256-p.x:p.x,y:mirrorY?480-p.y:p.y}]));
  const before=JSON.stringify({corridor,points}),paths=map.routes(corridor,points,zoom),blue=paths['approach|approach-0'];
  for(const name of ['hub-1','hub-2']){
    const green=paths['hub|'+name];
    assert.equal(blue.targetSide,green.sourceSide);
    assert.ok(mirrorX?blue.end.x>green.start.x:blue.end.x<green.start.x,'incoming and outgoing ports occupy separate banks');
    assert.equal(crossings(blue.points,green.points),0,'an incoming continuation must not cross an outgoing branch');
  }
  assertAvoidsCards(corridor,points,paths);
  assert.equal(JSON.stringify({corridor,points}),before,'corridor ordering never moves cards or changes topology');
}
console.log(JSON.stringify({jointPortOrdering:true,reflectedCorridors:true,zooms:3,positionsPreserved:true}));
