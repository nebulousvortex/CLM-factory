/* Contract of the actual exported runtime, with a deterministic clock and host bridges. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const copy = value => JSON.parse(JSON.stringify(value));
let serial = 0;

async function player({analytics = true, bridge = 'none'} = {}) {
  let time = 0, index = 0;
  const timers = [], nodes = new Map(), callbacks = {}, received = [], ios = [];
  const element = () => ({style:{}, dataset:{}, hidden:false, addEventListener(){}, setAttribute(){}, append(){}, showModal(){}, close(){}});
  const document = {hidden:false, fonts:{ready:Promise.resolve()},
    querySelector(selector) {if(!nodes.has(selector)) nodes.set(selector,element());return nodes.get(selector);},
    querySelectorAll:()=>[], createElement:element, addEventListener(){}};
  const root = {document, performance:{now:()=>time}, crypto:{randomUUID:()=>`runtime-id-${++serial}`},
    CLM_CONFIG:{id:'arbitrary-presentation',width:960,height:540,analytics,transition:'none',slides:[{id:'intro',title:'Начало'},{id:'detail',title:'Подробности'}]},
    location:{hash:''}, matchMedia:()=>({matches:false}),
    CustomEvent:class {constructor(type,options){this.type=type;this.detail=options.detail;}}, dispatchEvent(){},
    setTimeout(){}, setInterval(fn){timers.push(fn);},
    Reveal:class {on(type,callback){callbacks[type]=callback;}getIndices(){return {h:index};}initialize(){return Promise.resolve();}slide(target){if(index!==target){index=target;callbacks.slidechanged?.({indexh:index});}}}};
  root.window = root;
  if(bridge==='android'||bridge==='both') root.CLMEvents={postMessage:raw=>received.push(JSON.parse(raw))};
  if(bridge==='ios'||bridge==='both') root.webkit={messageHandlers:{CLMEvents:{postMessage:raw=>ios.push(JSON.parse(raw))}}};
  vm.createContext(root);
  for(const name of ['navigation.js','player.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/player',name),'utf8'),root,{filename:name});
  await new Promise(setImmediate);
  return {root, received, ios, pending:()=>copy(root.CLM.getPendingEvents()), advance(ms){time+=ms;},tick(){timers.forEach(fn=>fn());},next(){nodes.get('#next').onclick();}};
}

(async()=>{
  const p=await player({bridge:'both'}), initial=p.pending(), enter=initial.find(e=>e.type==='slide.enter');
  assert.deepEqual(initial.map(e=>e.type),['visit.start','clm.ready','slide.enter']);
  assert.equal(enter.data.title,'Начало');
  assert.equal(enter.slideId,'intro');
  assert.ok(initial.every(e=>typeof e.visitId==='string'&&e.visitId&&typeof e.sessionId==='string'&&e.schemaVersion===1&&Number.isInteger(e.elapsedMs)));
  assert.equal(new Set(initial.map(e=>e.visitId)).size,1);
  assert.equal(p.ios.length,0,'only one bridge is used when both exist');
  const snapshot=p.root.CLM.getPendingEvents();snapshot[0].visitId='changed';
  assert.equal(p.pending()[0].visitId,initial[0].visitId,'pending events are defensive copies');
  p.advance(5000);p.tick();
  const progress=p.pending().at(-1);
  assert.equal(progress.type,'slide.progress');assert.equal(progress.data.entryId,enter.data.entryId);
  assert.equal(progress.data.durationMs,5000);assert.equal(progress.data.totalActiveMs,5000);
  p.advance(1000);p.root.CLM.pause();const paused=p.pending();
  assert.equal(paused.at(-2).data.durationMs,6000);
  p.root.CLM.pause();assert.equal(p.pending().length,paused.length,'pause is idempotent');
  p.advance(19000);p.tick();assert.equal(p.pending().length,paused.length,'paused time creates no new progress');
  p.root.CLM.resume();p.advance(1000);p.next();
  const second=p.pending().filter(e=>e.type==='slide.enter').at(-1), leave=p.pending().find(e=>e.type==='slide.leave');
  assert.equal(leave.data.durationMs,7000,'paused wall time is excluded');
  assert.equal(leave.data.entryId,enter.data.entryId);assert.equal(leave.data.nextSlideId,'detail');
  assert.equal(second.visitId,enter.visitId);assert.notEqual(second.data.entryId,enter.data.entryId);
  p.advance(1000);p.root.CLM.endVisit('portal_close');
  const final=p.pending(), end=final.at(-1);
  assert.equal(end.type,'visit.end');assert.equal(end.data.totalActiveMs,8000);assert.deepEqual(end.data.route,['intro','detail']);
  p.root.CLM.endVisit('portal_close');p.tick();assert.deepEqual(p.pending(),final,'end and retry do not invent new events');
  p.root.CLM.acknowledgeEvents(final.map(e=>e.eventId));assert.deepEqual(p.pending(),[]);
  const native=await player({bridge:'ios'});assert.equal(native.ios.length,3);
  const late=await player();late.root.CLM.setContext({host:'portal-web'});
  late.root.CLMEvents={postMessage:raw=>late.received.push(JSON.parse(raw))};late.root.CLM.flushEvents();
  assert.equal(late.received.length,3);assert.deepEqual(late.received[0].context,{},'retries preserve original context');
  late.next();assert.equal(late.pending().at(-1).context.host,'portal-web');
  assert.notEqual(late.pending()[0].visitId,enter.visitId,'fresh playback has a fresh visit');
  const disabled=await player({analytics:false,bridge:'android'});disabled.advance(5000);disabled.tick();disabled.next();disabled.root.CLM.endVisit();
  assert.deepEqual(disabled.pending(),[]);assert.deepEqual(disabled.received,[]);
  console.log('Exported event runtime: visit identity, progress, pause timing, ACK/retry, iOS, late host and disabled analytics passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
