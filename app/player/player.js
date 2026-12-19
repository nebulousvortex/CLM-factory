/* SPDX-License-Identifier: MIT
 * Copyright (c) 2026 nebulousvortex
 */
/* CLM event queue is in memory. A native host owns persistence and ACK. */
(() => {
  'use strict';
  const config = window.CLM_CONFIG;
  const initialHash=location.hash;
  const sceneAt=i=>document.querySelectorAll('.reveal .slides>section')[i]?.querySelector('.clm-scene');
  config.slides.forEach((s,i)=>{if(sceneAt(i))CLMScene.prepare(sceneAt(i),s.timeline||{animations:[]});});
  let activeScene=null,context={},ended=false,visitActive=0;const visited=[];
  const pending = new Map();
  let sequence = 0, current = null, entryId = null, entered = performance.now(), active = 0;
  const pauses = new Set();
  const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const sessionId = uid(), visitId = uid(), started = performance.now();
  function flush() {
    const sink = window.CLMEvents || window.webkit?.messageHandlers?.CLMEvents;
    if (!sink?.postMessage) return;
    for (const event of [...pending.values()]) {
      try { sink.postMessage(JSON.stringify(event)); } catch (_) { break; }
    }
  }
  function emit(type, data = {}, final = false) {
    if (!config.analytics || ended&&!final) return;
    const event = {schemaVersion: 1, eventId: uid(), sequence: ++sequence, type, slideId: current,
      timestamp: new Date().toISOString(), elapsedMs: Math.round(Math.max(0,performance.now()-started)),
      presentationId: config.id, sessionId, visitId, context:JSON.parse(JSON.stringify(context)), data};
    pending.set(event.eventId, event);
    window.dispatchEvent(new CustomEvent('clm:event', {detail: event}));
    // Only the new event is sent immediately. Unacknowledged events retry every 5s.
    const sink = window.CLMEvents || window.webkit?.messageHandlers?.CLMEvents;
    try { sink?.postMessage(JSON.stringify(event)); } catch (_) {}
  }
  function duration() { return Math.round(active + (pauses.size||ended ? 0 : performance.now() - entered)); }
  function progress(reason) {
    if(current&&!ended){const durationMs=duration();emit('slide.progress',{entryId,durationMs,totalActiveMs:Math.round(visitActive+durationMs),active:!pauses.size,reason});}
  }
  window.CLM = {
    getPendingEvents: () => [...pending.values()].map(e => JSON.parse(JSON.stringify(e))),
    acknowledgeEvents: ids => { if (Array.isArray(ids)) ids.forEach(id => pending.delete(id)); },
    flushEvents: flush,
    setContext(value) {if(value&&typeof value==='object'&&!Array.isArray(value))context={...context,...JSON.parse(JSON.stringify(value))};},
    pause(reason='native') {if(ended||pauses.has(reason))return;if(!pauses.size){active+=performance.now()-entered;if(activeScene)CLMScene.pause(activeScene);}pauses.add(reason);progress('pause');emit('visit.pause',{reason});},
    resume(reason='native') {if(ended||!pauses.delete(reason))return;if(!pauses.size){entered=performance.now();if(activeScene)CLMScene.resume(activeScene);}emit('visit.resume',{reason});},
    endVisit(reason='host_close') {if(ended)return;const finalDuration=current?duration():0;active=finalDuration;visitActive+=finalDuration;ended=true;if(activeScene)CLMScene.pause(activeScene);if(current)emit('slide.leave',{entryId,durationMs:finalDuration,totalActiveMs:Math.round(visitActive),reason,nextSlideId:null},true);emit('visit.end',{reason,durationMs:Math.round(visitActive),totalActiveMs:Math.round(visitActive),route:[...visited]},true);flush();}

  };
  emit('visit.start',{reason:'load'});
  const deck = new Reveal(document.querySelector('.reveal'), {
    width: config.width, height: config.height, margin: 0, controls: false,
    progress: false, hash: !config.studioPreview, history: false, center: false, transition: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : config.transition,
    touch: !config.navigation?.enabled, keyboard: true, overview: false, scrollActivationWidth: 0, viewDistance: 500, mobileViewDistance: 500
  });
  const prev = document.querySelector('#prev'), next = document.querySelector('#next');
  const go = index => !ended&&deck.slide(Math.max(0, Math.min(config.slides.length - 1, index)));
  const goId=id=>{const i=config.slides.findIndex(s=>s.id===id);if(i>=0)go(i);};
  const trail=[];let reversing=false;const historyBack=config.navigation?.enabled&&config.navigation.schemaVersion===2;
  const route=direction=>{
    const index=deck.getIndices().h;
    const rule=config.navigation?.slides?.[config.slides[index]?.id];
    if(historyBack&&direction==='back'&&!(rule&&Object.hasOwn(rule,'back')))return trail.at(-1)??null;
    return CLMRoutes.target(config,index,direction);
  };
  deck.next = () => goId(route('next'));
  deck.prev = () => {
    const target=route('back');
    if(ended||!target)return;
    if(historyBack){
      const previous=trail.lastIndexOf(target);
      if(previous>=0)trail.length=previous;
      reversing=true;
    }
    goId(target);
  };
  if(config.navigation?.enabled){
    deck.right=deck.next;deck.left=deck.prev;
    document.addEventListener('keydown',e=>{
      if(e.altKey||e.ctrlKey||e.metaKey||document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable=true]'))return;
      if(['ArrowRight','PageDown','ArrowLeft','PageUp'].includes(e.key)){
        e.preventDefault();e.stopImmediatePropagation();['ArrowRight','PageDown'].includes(e.key)?deck.next():deck.prev();
      }
    },true);
    config.slides.forEach((slide,index)=>{
      const stage=sceneAt(index)||document.querySelectorAll('.slides>section')[index];
      const overlay=document.createElement('div');overlay.className='clm-branch-zones';
      for(const zone of config.navigation.slides[slide.id]?.hotspots||[]){
        const b=document.createElement('button');b.className='clm-branch-zone'+(zone.visible?' visible':'');b.dataset.hotspotId=zone.id;
        b.setAttribute('aria-label',zone.label||'Открыть слайд');b.title=zone.label;b.setAttribute('data-prevent-swipe','');
        b.style.cssText=`left:${zone.x*100}%;top:${zone.y*100}%;width:${zone.w*100}%;height:${zone.h*100}%;`;
        if(zone.visible)b.textContent=zone.label;
        const activate=()=>{emit('ui.click',{elementId:zone.id,targetSlideId:zone.target});goId(zone.target);};
        // WebViews may suppress the compatibility click after a touch gesture.
        // Activate a stationary primary touch directly, then deduplicate click.
        let tap=null,lastTouch=-Infinity;
        b.onpointerdown=e=>{tap=e.pointerType==='touch'&&e.isPrimary?{id:e.pointerId,x:e.clientX,y:e.clientY,moved:false}:null;};
        b.onpointermove=e=>{if(tap?.id===e.pointerId&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>12)tap.moved=true;};
        b.onpointercancel=()=>{tap=null;};
        b.onpointerup=e=>{if(tap?.id!==e.pointerId)return;const valid=!tap.moved&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<=12;tap=null;if(valid){lastTouch=performance.now();suppressClicksUntil=lastTouch+500;activate();}};
        b.onclick=e=>{e.preventDefault();e.stopPropagation();if(e.detail>0&&performance.now()-lastTouch<800)return;activate();};overlay.append(b);
      }
      stage.append(overlay);
    });
  }
  // Use the actual letterboxed slide bounds, so the same targets work in
  // landscape/portrait tablets. Authored links/triggers retain priority.
  const surface=document.querySelector('.reveal');
  let pointer=null,suppressClicksUntil=0;
  if(config.navigation?.enabled)surface.style.touchAction='pinch-zoom';
  surface.addEventListener('pointerdown',e=>{
    if(e.isPrimary===false){if(pointer)pointer.multiple=true;return;}
    pointer={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false,touch:e.pointerType==='touch',blocked:!!e.target.closest('[data-prevent-swipe],input,select,textarea,video[controls],audio[controls]')};
  },{passive:true});
  surface.addEventListener('pointermove',e=>{if(pointer?.id===e.pointerId){pointer.lastX=e.clientX;pointer.lastY=e.clientY;if(Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y)>12)pointer.moved=true;}},{passive:true});
  function endPointer(e){if(pointer?.id===e.pointerId){
    const gesture=pointer;pointer=null;
    if(gesture.moved)suppressClicksUntil=performance.now()+500;
    const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
    if(e.type==='pointerup'&&config.navigation?.enabled&&gesture.touch&&!gesture.multiple&&!gesture.blocked&&Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy))dx<0?deck.next():deck.prev();
  }}
  surface.addEventListener('pointerup',endPointer,{passive:true});surface.addEventListener('pointercancel',endPointer,{passive:true});
  surface.addEventListener('click',e=>{
    if(performance.now()<suppressClicksUntil){e.preventDefault();e.stopImmediatePropagation();return;}
    if(!activeScene||e.button!==0)return;
    const interactive=e.target.closest('button,a,input,select,textarea,[data-slide-source],[data-external-link]');
    const authoredTrigger=e.composedPath().some(n=>n.dataset?.shapeId&&(config.slides[deck.getIndices().h].timeline?.animations||[]).some(a=>a.trigger===n.dataset.shapeId));
    if(interactive||authoredTrigger)return;
    const bounds=activeScene.getBoundingClientRect();
    if(e.clientX<bounds.left||e.clientX>bounds.right||e.clientY<bounds.top||e.clientY>bounds.bottom)return;
    const fraction=(e.clientX-bounds.left)/bounds.width;
    if(fraction<.18||fraction>.82){
      e.preventDefault();e.stopImmediatePropagation();
      emit('ui.click',{elementId:fraction<.18?'stage-prev':'stage-next'});
      fraction<.18?deck.prev():deck.next();
    }
  },true);
  surface.setAttribute('aria-label','Презентация. Свайп или касание левого и правого края для переключения слайдов; центр — анимации.');
  function enter(index) {
    if(ended)return;
    const destination=config.slides[index].id;
    if(historyBack&&current&&current!==destination&&!reversing)trail.push(current);
    reversing=false;
    const oldScene=activeScene;
    if(oldScene)CLMScene.pause(oldScene);
    // Keep outgoing DOM throughout reveal's transition, then release media.
    setTimeout(()=>{if(oldScene&&oldScene!==activeScene)CLMScene.stop(oldScene);},1000);
    activeScene=sceneAt(index);
    if(activeScene){CLMScene.activate(activeScene,config.slides[index].timeline||{animations:[]});if(pauses.size)CLMScene.pause(activeScene);}
    document.querySelector('#effect').hidden=!(config.slides[index].timeline?.clickSteps);
    if(current){const durationMs=duration();visitActive+=durationMs;emit('slide.leave',{entryId,durationMs,totalActiveMs:Math.round(visitActive),reason:'navigation',nextSlideId:destination});}
    const previous = current;
    current = config.slides[index].id;visited.push(current); active = 0; entered = performance.now();
    entryId = uid();
    emit('slide.enter', {fromSlideId: previous, entryId, number: index + 1,title:config.slides[index].title});
    document.querySelector('#counter').textContent = `${index + 1} / ${config.slides.length}`;
    prev.disabled = route('back')===null; next.disabled = route('next')===null;
  }
  prev.onclick = () => { emit('ui.click', {elementId: 'prev'}); deck.prev(); };
  next.onclick = () => { emit('ui.click', {elementId: 'next'}); deck.next(); };
  document.querySelector('#effect').onclick=()=>{if(activeScene)CLMScene.next(activeScene);};
  document.addEventListener('keydown',event=>{if(event.code==='Space'&&activeScene&&CLMScene.next(activeScene)){event.preventDefault();event.stopImmediatePropagation();}},true);
  document.querySelector('.slides').addEventListener('click',event=>{
    const link=event.target.closest('[data-slide-source]');if(link){const index=config.slides.findIndex(s=>s.source===link.dataset.slideSource);if(index>=0)go(index);}
  });
  const toc = document.querySelector('#toc');
  document.querySelector('#contents').onclick = () => { emit('ui.click', {elementId: 'contents'}); toc.showModal(); };
  document.querySelector('#close-toc').onclick = () => toc.close();
  config.slides.forEach((s, i) => {
    const b = document.createElement('button'); b.textContent = `${i + 1}. ${s.title}`;
    b.onclick = () => { emit('ui.click', {elementId: `toc-${s.id}`}); go(i); toc.close(); };
    document.querySelector('#toc-list').append(b);
  });
  document.addEventListener('visibilitychange', () => document.hidden ? CLM.pause('hidden') : CLM.resume('hidden'));
  deck.on('slidechanged', e => enter(e.indexh));
  deck.initialize().then(async() => { await document.fonts.ready;emit('clm.ready', {slideCount: config.slides.length});if(config.navigation?.enabled&&!initialHash)goId(config.navigation.main[0]); if(!current)enter(deck.getIndices().h); if (document.hidden) CLM.pause('hidden'); });
  setInterval(()=>{flush();if(!pauses.size)progress('heartbeat');}, 5000);
})();
