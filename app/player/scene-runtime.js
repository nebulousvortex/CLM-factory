/* SPDX-License-Identifier: MIT
 * Copyright (c) 2026 nebulousvortex
 */
/* A declarative PPTX timeline. No eval, network APIs or deck-specific rules. */
(() => {
  'use strict';
  const states=new WeakMap();
  const textMetrics=new WeakMap();
  function fitText(root){
    for(const text of root.querySelectorAll('[data-fit-text]')){
      if(!text.clientHeight||!text.clientWidth)continue;
      if(!textMetrics.has(text)){
        const css=getComputedStyle(text);
        for(const edge of ['Top','Bottom','Left','Right'])if(text.dataset['safe'+edge])text.style['padding'+edge]=Math.max(parseFloat(css['padding'+edge]),+text.dataset['safe'+edge]+1)+'px';
        textMetrics.set(text,[...text.querySelectorAll('p,span')].map(node=>{
          const style=getComputedStyle(node),values={fontSize:parseFloat(style.fontSize)};
          for(const key of ['lineHeight','letterSpacing','marginTop','marginBottom'])if(style[key].endsWith('px'))values[key]=parseFloat(style[key]);
          return {node,values};
        }));
      }
      const metrics=textMetrics.get(text),apply=ratio=>{for(const {node,values} of metrics)for(const [key,value] of Object.entries(values))node.style[key]=(value*ratio)+'px';};
      const fits=()=>{
        const css=getComputedStyle(text),available=text.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
        const height=[...text.children].reduce((sum,p)=>{const style=getComputedStyle(p);return sum+p.offsetHeight+parseFloat(style.marginTop||0)+parseFloat(style.marginBottom||0);},0);
        return height<=available+.5&&text.scrollWidth<=text.clientWidth+1;
      };
      apply(1);if(fits()){text.dataset.fitScale='1';continue;}
      let lo=.05,hi=1;
      for(let i=0;i<14;i++){const mid=(lo+hi)/2;apply(mid);if(fits())lo=mid;else hi=mid;}
      apply(lo);text.dataset.fitScale=String(lo);
    }
  }
  function units(object,mode){
    const container=object.querySelector('.clm-text')||object;
    if(!container.dataset.unitMode){
      const walker=document.createTreeWalker(container,NodeFilter.SHOW_TEXT);const texts=[];let node;
      while((node=walker.nextNode()))if(node.nodeValue)texts.push(node);
      let charIndex=0,wordIndex=0;
      for(const text of texts){const fragment=document.createDocumentFragment();for(const word of text.nodeValue.split(/(\s+)/)){
        if(!word)continue;
        const holder=document.createElement('span');holder.className='clm-word';holder.dataset.word=wordIndex++;
        if(/\S/.test(word))holder.style.whiteSpace='nowrap';
        for(const char of word){const unit=document.createElement('span');unit.className='clm-char';unit.dataset.char=charIndex++;unit.textContent=char;holder.append(unit);}
        fragment.append(holder);
      }text.replaceWith(fragment);}container.dataset.unitMode='1';
    }
    return [...container.querySelectorAll(mode==='wd'?'.clm-word':'.clm-char')];
  }
  function targets(root,event) {
    const object=[...root.querySelectorAll('[data-shape-id]')].find(e=>e.dataset.shapeId===event.target);
    if(!object)return [];
    if(event.paragraphs)return [...object.querySelectorAll('[data-paragraph]')].filter(p=>+p.dataset.paragraph>=event.paragraphs[0]&&+p.dataset.paragraph<=event.paragraphs[1]);
    if(event.chars)return units(object,'lt').filter(n=>+n.dataset.char>=event.chars[0]&&+n.dataset.char<=event.chars[1]);
    if(event.iterate?.type==='lt'||event.iterate?.type==='wd')return units(object,event.iterate.type);
    return [object];
  }
  function prepare(root,timeline){
    for(const event of timeline.animations||[])if(event.class==='entr'||event.kind==='animEffect'&&event.transition==='in')for(const target of targets(root,event))target.style.visibility='hidden';
  }
  function fitCells(root){
    for(const text of root.querySelectorAll('[data-fit-cell]')){
      for(let attempt=0;attempt<4;attempt++){
        const css=getComputedStyle(text),available=text.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
        const paragraphs=[...text.children],needed=paragraphs.reduce((n,p)=>n+p.offsetHeight+parseFloat(getComputedStyle(p).marginTop||0)+parseFloat(getComputedStyle(p).marginBottom||0),0);
        if(needed<=available+1||available<=0)break;
        const ratio=Math.max(.35,Math.min(.99,available/needed));
        for(const n of text.querySelectorAll('p,span')){const computed=getComputedStyle(n);n.style.fontSize=(parseFloat(computed.fontSize)*ratio)+'px';}
        text.dataset.fitApplied='true';
      }
    }
  }
  function stop(root){
    const state=states.get(root);if(!state)return;
    state.stopped=true;state.timers.forEach(clearTimeout);state.animations.forEach(a=>a.cancel());state.frames?.forEach(cancelAnimationFrame);state.originalText?.forEach((value,node)=>node.nodeValue=value);
    state.videos.forEach(({video,frame})=>{video.pause();video.removeAttribute('src');video.load();video.remove();if(frame)cancelAnimationFrame(frame);});
    root.removeEventListener('click',state.click);
    for(const n of root.querySelectorAll('[data-shape-id],[data-paragraph],.clm-char,.clm-word')){n.style.visibility='';n.style.opacity='';n.style.transform='';n.style.clipPath='';}
    states.delete(root);
  }
  // Small arithmetic parser for authored #ppt_x/y/w/h expressions.
  function expression(input,vars){
    const tokens=String(input??'0').match(/#[a-z_]+|(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?|[()+\-*/]/gi)||[];let pos=0;
    function atom(){const t=tokens[pos++];if(t==='-')return -atom();if(t==='+')return atom();if(t==='('){const v=sum();if(tokens[pos++]!==')')throw Error('Formula');return v;}if(t?.startsWith('#')){if(!(t.slice(1) in vars))throw Error('Unknown variable');return vars[t.slice(1)];}const v=Number(t);if(!Number.isFinite(v))throw Error('Formula');return v;}
    function product(){let v=atom();while(tokens[pos]==='*'||tokens[pos]==='/'){const op=tokens[pos++],other=atom();v=op==='*'?v*other:v/(other||1e-9);}return v;}
    function sum(){let v=product();while(tokens[pos]==='+'||tokens[pos]==='-'){const op=tokens[pos++],other=product();v=op==='+'?v+other:v-other;}return v;}
    const result=sum();if(pos!==tokens.length)throw Error('Formula');return result;
  }
  function clips(filter){
    const name=filter.split('(')[0],direction=filter.match(/\(([^)]+)\)/)?.[1]||'';
    let from={opacity:0},to={opacity:1};
    if(name==='wipe'){
      const closed=direction==='up'?'inset(100% 0 0 0)':direction==='down'?'inset(0 0 100% 0)':direction==='left'?'inset(0 0 0 100%)':'inset(0 100% 0 0)';from={clipPath:closed};to={clipPath:'inset(0 0 0 0)'};
    }else if(name==='barn'){
      from={clipPath:direction.toLowerCase().includes('vertical')?'inset(0 50% 0 50%)':'inset(50% 0 50% 0)'};to={clipPath:'inset(0 0 0 0)'};
    }else if(name==='circle'){from={clipPath:'circle(0% at 50% 50%)'};to={clipPath:'circle(150% at 50% 50%)'};
    }else if(name==='box'){from={clipPath:'inset(50% 50% 50% 50%)'};to={clipPath:'inset(0% 0% 0% 0%)'};
    }else if(name==='diamond'){from={clipPath:'polygon(50% 50%,50% 50%,50% 50%,50% 50%)'};to={clipPath:'polygon(50% -100%,200% 50%,50% 200%,-100% 50%)'};}
    if(direction.startsWith('in')&&name!=='wipe')[from,to]=[to,from];
    return [from,to];
  }
  function frames(root,node,e){
    const object=node.closest('[data-shape-id]')||node;const W=parseFloat(root.style.width),H=parseFloat(root.style.height);
    const w=+object.dataset.w||1,h=+object.dataset.h||1,sx=+object.dataset.scaleX||1,sy=+object.dataset.scaleY||1;
    const vars={ppt_x:(+object.dataset.x+w/2)/W,ppt_y:(+object.dataset.y+h/2)/H,ppt_w:w/W,ppt_h:h/H};
    if(e.kind==='animEffect'){const result=clips(e.filter);return e.transition==='out'?result.reverse():result;}
    if(e.kind==='animRot'){const a=e.attributes;return [{transform:`rotate(${(+a.from||0)/60000}deg)`},{transform:`rotate(${(+a.to||(+a.from||0)+(+a.by||0))/60000}deg)`}];}
    if(e.kind==='animScale'){const a=e.from||{x:1,y:1},b=e.to||(e.by?{x:a.x*e.by.x,y:a.y*e.by.y}:{x:1,y:1});return [{transform:`scale(${a.x},${a.y})`},{transform:`scale(${b.x},${b.y})`}];}
    if(e.kind==='animClr')return [{color:e.from||getComputedStyle(node).color},{color:e.to||e.by||getComputedStyle(node).color}];
    if(e.kind==='animMotion'){
      if(e.path){
        let axis=0;const path=e.path.replace(/\bE\b/gi,'').replace(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi,v=>String(+v*(axis++%2?H/sy:W/sx)));
        const svgpath=document.createElementNS('http://www.w3.org/2000/svg','path');svgpath.setAttribute('d',path);const length=svgpath.getTotalLength(),start=svgpath.getPointAtLength(0);
        return Array.from({length:61},(_,i)=>{const p=svgpath.getPointAtLength(length*i/60);return {transform:`translate(${p.x-start.x}px,${p.y-start.y}px)`,offset:i/60};});
      }
      const a=e.from||{x:0,y:0},b=e.to||e.by||{x:0,y:0};return [a,b].map(p=>({transform:`translate(${p.x*W/sx}px,${p.y*H/sy}px)`}));
    }
    if(e.kind==='anim'){
      const property=e.properties[0];const values=e.values?.length?e.values:[{offset:0,value:e.from??(property in vars?'#'+property:0)},{offset:1,value:e.to??e.by??0}];
      return values.map(v=>{const n=expression(v.value,vars),r={offset:v.offset};
        if(property==='ppt_x')r.transform=`translateX(${(n-vars.ppt_x)*W/sx}px)`;
        else if(property==='ppt_y')r.transform=`translateY(${(n-vars.ppt_y)*H/sy}px)`;
        else if(property==='ppt_w')r.transform=`scaleX(${n/(vars.ppt_w||1)})`;
        else if(property==='ppt_h')r.transform=`scaleY(${n/(vars.ppt_h||1)})`;
        else if(property==='style.opacity')r.opacity=n;
        else if(property==='r')r.transform=`rotate(${n}deg)`;
        else throw Error('Unsupported animated property: '+property);
        return r;
      });
    }
    return [];
  }
  function activate(root,timeline,staticMode=false){
    stop(root);fitText(root);fitCells(root);const state={timers:[],animations:[],videos:[],frames:new Set(),originalText:new Map(),step:0,stopped:false,paused:false,pausedTotal:0,jobs:new Set()};states.set(root,state);
    document.fonts?.ready.then(()=>{if(states.get(root)===state)fitText(root);});
    const actions=timeline.animations||[];if(!staticMode)prepare(root,timeline);
    for(const canvas of root.querySelectorAll('canvas[data-video]')){
      const ctx=canvas.getContext('2d');
      const w=parseFloat(canvas.style.width),h=parseFloat(canvas.style.height);
      const resolution=canvas.dataset.fit?Math.min(1,1920/Math.max(w,h)):1;
      canvas.width=Math.min(1920,Math.max(2,w*resolution));
      canvas.height=Math.min(1920,Math.max(2,h*resolution));
      function paint(source){
        const {width,height}=canvas,fit=canvas.dataset.fit;
        if(!fit){ctx.drawImage(source,0,0,width,height);return;}
        const w=source.videoWidth||source.naturalWidth,h=source.videoHeight||source.naturalHeight;
        if(!w||!h)return;
        const scale=(fit==='cover'?Math.max:Math.min)(width/w,height/h);
        const dw=w*scale,dh=h*scale;
        ctx.clearRect(0,0,width,height);ctx.drawImage(source,(width-dw)/2,(height-dh)/2,dw,dh);
      }
      if(canvas.dataset.poster){const image=new Image();image.onload=()=>{if(!state.stopped&&(!video||video.paused))paint(image);};image.src=canvas.dataset.poster;}
      let video=null;if(staticMode)continue;
      video=document.createElement('video');video.className='clm-offscreen-video';video.muted=true;video.playsInline=true;video.loop=canvas.dataset.loop==='1';video.preload='auto';video.src=canvas.dataset.video;video.setAttribute('playsinline','');document.body.append(video);
      const item={video,frame:0};state.videos.push(item);
      function draw(){if(state.stopped)return;if(video.readyState>=2)paint(video);item.frame=requestAnimationFrame(draw);}
      video.addEventListener('loadeddata',()=>{draw();item.resume=true;if(!state.paused)video.play().catch(()=>{});},{once:true});
    }
    function schedule(fn,delay){const job={fn,remaining:delay,due:0,timer:0};state.jobs.add(job);arm(job);}
    function arm(job){if(state.paused||state.stopped)return;job.due=performance.now()+job.remaining;job.timer=setTimeout(()=>{state.jobs.delete(job);if(!state.stopped)job.fn();},job.remaining);state.timers.push(job.timer);}
    state.arm=arm;
    function run(event){
      for(const [unitIndex,node] of targets(root,event).entries()){
        schedule(()=>{
          if(state.stopped)return;
          if(event.kind==='set'){
            if(event.properties.includes('style.visibility'))node.style.visibility=event.value==='hidden'?'hidden':'visible';
            return;
          }
          if(event.class==='entr'||event.kind==='animEffect'&&event.transition==='in')node.style.visibility='visible';
          try{
            if(event.properties.includes('num.show')){
              const walker=document.createTreeWalker(node.querySelector('.clm-text')||node,NodeFilter.SHOW_TEXT);let text;
              while((text=walker.nextNode())&&!/-?\d+(?:[.,]\d+)?/.test(text.nodeValue)){}
              if(!text)throw Error('Number animation target has no number');
              const original=text.nodeValue,match=original.match(/-?\d+(?:[.,]\d+)?/),number=+match[0].replace(',','.');state.originalText.set(text,original);
              const vars={ppt_v:number},from=expression(event.values?.[0]?.value??'0',vars),to=expression(event.values?.at(-1)?.value??'#ppt_v',vars),decimals=(match[0].split(/[.,]/)[1]||'').length;
              const start=performance.now()-state.pausedTotal;
              function tick(now){if(state.stopped)return;if(state.paused){const id=requestAnimationFrame(tick);state.frames.add(id);return;}const t=Math.min(1,(now-state.pausedTotal-start)/Math.max(1,event.duration));const value=(from+(to-from)*t).toFixed(decimals);text.nodeValue=original.replace(match[0],match[0].includes(',')?value.replace('.',','):value);if(t<1){const id=requestAnimationFrame(tick);state.frames.add(id);}}
              tick(performance.now());return;
            }
            const keyframes=frames(root,node,event);if(!keyframes.length)return;
            const speed=+(event.spd||100000)/100000;let duration=event.duration/Math.max(speed,.001);
            if(matchMedia('(prefers-reduced-motion: reduce)').matches)duration=1;
            const repeat=event.repeatCount==='indefinite'?Infinity:Math.max(1,+(event.repeatCount||1000)/1000),reverse=event.autoRev==='1'||event.autoRev==='true';
            const transform=keyframes.some(k=>k.transform);
            const animation=node.animate(keyframes,{duration:Math.max(1,duration),iterations:repeat*(reverse?2:1),direction:reverse?'alternate':'normal',fill:'both',easing:event.accel||event.decel?'ease-in-out':'linear',composite:transform?'add':'replace'});
            state.animations.push(animation);
            if(event.class==='exit'||event.kind==='animEffect'&&event.transition==='out')animation.onfinish=()=>{if(!state.stopped)node.style.visibility='hidden';};
          }catch(error){node.style.visibility='visible';node.dataset.animationError=error.message;console.error('CLM animation:',error.message);}
        },Math.max(0,event.start+(event.iterate?.interval||0)*unitIndex));
      }
    }
    const fired=new Set();
    function startStep(step,trigger=null){for(const event of actions)if(!fired.has(event)&&event.step===step&&event.trigger===trigger){fired.add(event);run(event);}}
    state.next=()=>{if(state.paused)return false;if(state.step>=timeline.clickSteps)return false;state.step++;startStep(state.step);return true;};
    state.click=e=>{if(staticMode||state.paused)return;let trigger=false;for(const object of e.composedPath())if(object.dataset?.shapeId&&actions.some(a=>a.trigger===object.dataset.shapeId)){startStep(0,object.dataset.shapeId);trigger=true;break;}if(!trigger)state.next();};root.addEventListener('click',state.click);
    if(!staticMode)startStep(0);
    return state;
  }
  function pause(root){const state=states.get(root);if(!state||state.paused)return;state.paused=true;state.pausedAt=performance.now();
    for(const job of state.jobs){clearTimeout(job.timer);job.remaining=Math.max(0,job.due-state.pausedAt);}
    state.resumeAnimations=state.animations.filter(a=>a.playState==='running');state.resumeAnimations.forEach(a=>a.pause());state.videos.forEach(v=>{v.resume=!v.video.paused||v.video.readyState<2;v.video.pause();});
  }
  function resume(root){const state=states.get(root);if(!state||!state.paused||state.stopped)return;state.pausedTotal+=performance.now()-state.pausedAt;state.paused=false;
    for(const job of state.jobs)state.arm(job);state.resumeAnimations?.forEach(a=>a.play());state.videos.forEach(v=>{if(v.resume)v.video.play().catch(()=>{});});
  }

  window.CLMScene={prepare,activate,stop,pause,resume,next:root=>states.get(root)?.next?.()||false,finish:root=>{const s=states.get(root);if(s)s.animations.forEach(a=>{if(a.effect.getTiming().iterations!==Infinity)a.finish();});},expression};
})();
