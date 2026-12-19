/* SPDX-License-Identifier: MIT
 * Copyright (c) 2026 nebulousvortex
 */
/* Stable slide IDs keep authored routes independent of export ordering. */
(() => {
  function paths(config){
    const ids=config.slides.map(s=>s.id),nav=config.navigation;
    if(!nav?.enabled)return {main:ids,branches:[],membership:new Map()};
    const main=nav.main||[],branches=(nav.branches||[]).map(b=>({...b,slides:[...b.slides]})),membership=new Map();
    for(const b of branches)for(const id of b.slides)membership.set(id,b);
    let run=null;
    for(const id of ids){
      if(main.includes(id)||membership.has(id)){run=null;continue;}
      if(!run){run={id:'auto-'+id,name:'Дополнительная ветка',slides:[],parent:null,automatic:true};branches.push(run);}
      run.slides.push(id);membership.set(id,run);
    }
    return {main,branches,membership};
  }
  function boundary(config,model,branch,direction,seen=new Set()){
    if(seen.has(branch.id))return null;seen.add(branch.id);
    const endpoint=direction==='next'?branch.slides.at(-1):branch.slides[0],rule=config.navigation.slides[endpoint]||{};
    if(Object.hasOwn(rule,direction))return rule[direction];
    if(direction==='next'&&Object.hasOwn(branch,'returnTo'))return branch.returnTo;
    const parent=model.branches.find(b=>b.id===branch.parent),sequence=parent?.slides||model.main;
    if(branch.entryFrom&&sequence.includes(branch.entryFrom)){
      if(direction==='back')return branch.entryFrom;
      return sequence[sequence.indexOf(branch.entryFrom)+1]??(parent?boundary(config,model,parent,direction,seen):null);
    }
    const ids=config.slides.map(s=>s.id),edge=direction==='next'?Math.max(...branch.slides.map(id=>ids.indexOf(id))):Math.min(...branch.slides.map(id=>ids.indexOf(id)));
    const candidates=sequence.filter(id=>direction==='next'?ids.indexOf(id)>edge:ids.indexOf(id)<edge);
    candidates.sort((a,b)=>ids.indexOf(a)-ids.indexOf(b));
    return (direction==='next'?candidates[0]:candidates.at(-1))??(parent?boundary(config,model,parent,direction,seen):null);
  }
  function target(config,index,direction,prepared=null) {
    const slides=config.slides,nav=config.navigation,id=slides[index]?.id;
    if(!nav?.enabled)return slides[index+(direction==='next'?1:-1)]?.id??null;
    const rule=nav.slides[id]||{};
    if(nav.schemaVersion===2){if(direction==='back')return rule.back??null;return rule.links?.find(l=>l.id===rule.defaultLink)?.target??null;}
    if(Object.hasOwn(rule,direction))return rule[direction];
    if(nav.mode==='graph')return null;
    const model=prepared||paths(config),main=model.main,position=main.indexOf(id);
    if(position>=0)return main[position+(direction==='next'?1:-1)]??null;
    const branch=model.membership.get(id);if(!branch)return null;
    const step=branch.slides.indexOf(id)+(direction==='next'?1:-1);
    return branch.slides[step]??boundary(config,model,branch,direction);
  }
  function connections(config,index){
    const nav=config.navigation,source=config.slides[index]?.id,rule=nav?.slides?.[source]||{};
    if(nav?.schemaVersion===2&&nav.enabled)return rule.links||[];
    const links=[],next=target(config,index,'next');if(next)links.push({id:'default-'+index,target:next,label:''});
    if(nav?.enabled)for(const z of rule.hotspots||[]){if(!links.some(l=>l.target===z.target&&l.id!=='default-'+index))links.push({id:'area-'+index+'-'+links.length,target:z.target,label:z.label||''});}
    return links;
  }
  function upgrade(config){
    const old=config.navigation||{enabled:false};if(old.schemaVersion===2)return structuredClone(old);
    const value={enabled:!!old.enabled,mode:'graph',schemaVersion:2,main:config.slides.map(s=>s.id),slides:{},branches:[]};if(old.canvas)value.canvas=structuredClone(old.canvas);
    config.slides.forEach((s,i)=>{const links=connections(config,i).map(l=>({...l})),defaultLink=links[0]?.id||null,hotspots=[];
      for(const z of old.enabled?old.slides?.[s.id]?.hotspots||[]:[]){const link=links.find(l=>l.target===z.target&&l.id!==defaultLink);if(link)hotspots.push({...z,linkId:link.id});}
      value.slides[s.id]={links,defaultLink,next:links.find(l=>l.id===defaultLink)?.target??null,hotspots};
      const rule=old.slides?.[s.id];
      if(old.enabled&&rule&&Object.hasOwn(rule,'back'))value.slides[s.id].back=rule.back;
    });return value;
  }
  window.CLMRoutes={target,paths,connections,upgrade};
})();
