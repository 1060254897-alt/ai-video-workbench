import {initial,defaultBrief,describe,concerns,roles,locks,methods,tracks,preset} from './studio-recipe.mjs'
export {initial,defaultBrief}
const ck=v=>v?' checked':''
const opts=(pool,val)=>Object.entries(pool).map(([k,label])=>`<option value="${k}"${val===k?' selected':''}>${label}</option>`).join('')
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
export function makeDesk({state,api,esc,toast,loadProject,render,loadProjects}){
  const drafts=new Map(),positions=new Map()
  let reader,busy=false
  const creating=()=>state.view==='new'
  const draft=()=>{
    if(creating())return state.newForm
    const p=state.project
    let d=drafts.get(p.id)
    if(!d||(!d.dirty&&d.revision!==p.updatedAt)){
      d={revision:p.updatedAt,recipe:structuredClone(p.recipe),dirty:false}
      drafts.set(p.id,d)
    }
    return d
  }
  const isDirty=()=>Boolean(state.project?.recipe&&drafts.get(state.project.id)?.dirty)
  const flags=(r,key,dict)=>Object.entries(dict).map(([id,label])=>`<label><input type="checkbox" data-list="${key}" value="${id}"${ck(r[key].includes(id))}> ${label}</label>`).join('')
  const rows=(r)=>['A','B','C'].map(id=>{
    const v=r.versions.find(x=>x.id===id)
    return `<div class="rd-version${v?'':' rd-dim'}"><label><input type="checkbox" data-version="${id}"${ck(v)}> ${id}</label>${Object.entries(tracks).map(([k,name])=>`<label><input aria-label="${id} ${name}" type="checkbox" data-track="${k}" data-row="${id}"${ck(v?.[k])}${v?'':' disabled'}></label>`).join('')}</div>`
  }).join('')
  const auto=()=>creating()&&state.newForm.replicateAutoAnalyze
  const context=()=>{
    const f=state.newForm,p=state.project
    return creating()?{brief:defaultBrief(f),src:f.replicateKind==='text'?{}:f.remake,spec:f}:{brief:p.brief,src:p.replicate?.source||p.replicateSource||{},spec:p.spec}
  }
  function summary(){
    const d=draft(),r=d.recipe,{brief,src,spec}=context(),local=r.method==='local'
    const p=creating()?null:state.project,issues=concerns(r,brief,src)
    if(!local&&p?.replicate?.template?.analysisId&&p.scriptSource?.analysisId!==p.replicate.template.analysisId)issues.push('先核对并采用最近一次逐镜稿')
    const stateText=creating()?(auto()?'建项后联网分析，费用待核':'仅创建项目，不发起分析'):d.dirty?'改动未保存':p.production?.confirmed?'已确认制作单':'待确认制作单'
    const model=state.config.models?.find(m=>m.id===spec.modelId)?.label||spec.modelId||'按项目设置'
    return `<div class="rd-line"><strong>${stateText}</strong><span>${r.versions.length} 个版本 · ${new Set(r.versions.map(v=>v.captions)).size} 种字幕画面</span></div>
      <div>${esc(spec.aspect)} · ${esc(spec.resolution)} · ${local?'不调用视频模型':esc(model)}</div>
      <div>${esc(brief||'未填简介')} · ${src.mode&&src.mode!=='template'?src.muteTranscript?'忽略原转录':'参考原转录':'提取结构'}</div>
      <div>${describe(r).slice(1).map(esc).join('　/　')}</div>
      <div class="rd-sub">${local?'原片分析需另行联网。交接单不生成视频；需自行准备工程。':'先核对逐镜稿，再确认共用画面。生成费用另计；配音、字幕和多版混音按清单交接，不自动发布。'}</div>
      ${issues.map(v=>`<div class="rd-warn">待处理 · ${esc(v)}</div>`).join('')}
      ${!p?'':`<div class="rd-line"><div class="rd-actions"><button type="button" class="btn-outline btn-sm" data-rsave="draft" ${busy||!r.versions.length?'disabled':''}>存草稿</button>${d.dirty?'<button type="button" data-rsave="reset" class="btn-outline btn-sm">放弃改动</button>':''}<button type="button" data-rsave="confirm" class="btn-primary btn-sm" ${busy||issues.length||(!d.dirty&&p.production?.confirmed)?'disabled':''}>${busy?'保存中…':'确认制作单'}</button></div>${d.dirty?'':'<a class="rd-link" download href="/api/studio/project/recipe?id='+encodeURIComponent(p.id)+'">下载制作单</a>'}</div>`}`
  }
  function form(){
    const r=draft().recipe,local=r.method==='local'
    return `<section class="rd-form${creating()?'':' panel studio-panel-pad'}" data-recipe>
      <div class="rd-line"><h3>制作要求</h3></div>
      <div class="rd-columns"><div class="rd-set"><label>制作方式<select class="select" data-rfield="method">${opts(methods,r.method)}</select></label>
        <div class="rd-sub">${local?'只交接本地工程要求，不启动平台流水线。':'平台制作共用画面，声音和字幕独立安排。'}</div>
        <div><b>必须保留</b><div class="rd-flags">${flags(r,'locks',locks)}</div></div>
        <textarea class="textarea" rows="2" data-rfield="rules" aria-label="玩法和画面规则" maxlength="500" placeholder="描述要保留的画面规则和动作顺序">${esc(r.rules)}</textarea>
        <label>关键道具<input class="input" data-rfield="prop" maxlength="120" placeholder="输入道具名称与数量" value="${esc(r.prop)}"></label>
        <div class="rd-flags">${flags(r,'roles',roles)}</div></div>
      <div class="rd-set"><div class="rd-line"><b>成片版本</b><button type="button" class="rd-link" data-rpreset>套用解说 / 配乐 / 纯音效</button></div>
        <div class="rd-versions"><div class="rd-version"><span>版本</span><span>解说</span><span>字幕</span><span>配乐</span><span>音效</span></div>${rows(r)}</div>
        <label><input type="checkbox" data-rfield="stems"${ck(r.stems)}> 保留可编辑分轨工程</label>
        <div class="rd-sub">字幕仅指解说字幕，不移除玩法文字。忽略原片转录不影响新解说。</div>
        <div class="rd-summary" data-rsummary aria-live="polite">${summary()}</div></div></div></section>`
  }
  function update(){
    const node=document.querySelector('[data-rsummary]');if(!node)return
    node.innerHTML=summary()
    const button=document.querySelector('#btn-advance-script')
    if(button&&isDirty())button.disabled=true
  }
  function bind(root){
    root.addEventListener('input',e=>{
      const t=e.target
      if(!t.closest('[data-recipe]')){
        if(creating()&&state.newForm.sourceType==='replicate')queueMicrotask(update)
        return
      }
      const d=draft(),r=d.recipe,k=t.dataset.rfield
      if(k==='prop'||k==='rules'){r[k]=t.value;d.dirty=true;update()}
    })
    root.addEventListener('change',e=>{
      const t=e.target
      if(!t.closest('[data-recipe]')){
        if(creating()&&state.newForm.sourceType==='replicate')queueMicrotask(()=>{
          const f=state.newForm,brief=root.querySelector('#new-brief')
          if(brief&&!f.manualBrief)brief.value=f.brief=defaultBrief(f)
          const button=root.querySelector('#new-project-form [type=submit]')
          if(button&&!f.submitting)button.textContent=auto()?'创建并启动复刻分析 →':'只创建项目 →'
          update()
        })
        return
      }
      const d=draft(),r=d.recipe,{rfield:k,list,track,version,row}=t.dataset
      if(k==='rules'||k==='prop')return
      if(k==='method'){
        const def=initial(r.method==='local'),next=initial(t.value==='local')
        if(!d.customLocks&&eq(def.locks,r.locks))r.locks=next.locks
        if(!d.customTracks&&eq(def.versions,r.versions))r.versions=next.versions
        r.method=t.value
      }else if(k==='stems')r.stems=t.checked
      else if(list){
        if(list==='locks')d.customLocks=true
        r[list]=t.checked?[...r[list],t.value]:r[list].filter(q=>q!==t.value)
      }else if(track){d.customTracks=true;r.versions.find(v=>v.id===row)[track]=t.checked}
      else if(version){
        d.customTracks=true;d.hidden??={}
        if(!t.checked)d.hidden[version]=r.versions.find(v=>v.id===version)
        r.versions=t.checked?[...r.versions,d.hidden[version]||preset(version)].sort((a,b)=>a.id.localeCompare(b.id)):r.versions.filter(v=>v.id!==version)
      }else return
      d.dirty=true
      if(k==='method')render()
      else if(version){t.closest('[data-recipe]').outerHTML=form();update()}
      else update()
      const selector=version?`[data-version="${version}"]`:k==='method'?'[data-rfield="method"]':''
      if(selector)root.querySelector(selector)?.focus({preventScroll:true})
    })
    root.addEventListener('click',async e=>{
      const t=e.target.closest('[data-rsave],[data-rpreset],[data-rseek]');if(!t)return
      if(t.hasAttribute('data-rseek')){reader?.seek(+t.dataset.rseek);root.querySelector('[data-original]')?.scrollIntoView({block:'center'});return}
      const d=draft()
      if(t.hasAttribute('data-rpreset')){d.recipe.versions=initial(true).versions;d.customTracks=d.dirty=true;t.closest('[data-recipe]').outerHTML=form();update();return}
      const p=state.project,action=t.dataset.rsave
      if(busy||!p)return
      if(action==='reset'){drafts.delete(p.id);render();return}
      busy=true;update()
      const box=t.closest('[data-recipe]')||root.querySelector('[data-recipe]')
      box?.setAttribute('inert','')
      try{
        await api('/api/studio/project/recipe',{id:p.id,revision:d.revision,recipe:d.recipe,confirm:action==='confirm'})
        drafts.delete(p.id)
        await loadProjects()
        if(state.projectId===p.id)await loadProject(p.id)
        toast(action==='confirm'?'制作单已确认，未启动生成':'草稿已保存，生产仍需确认')
      }catch(e){toast(e.message,'error')}finally{busy=false;box?.removeAttribute('inert');if(state.projectId===p.id)render()}
    })
  }
  function unmount(){if(reader){const s=reader.getState();positions.set(s.key,s.at);reader.destroy();reader=null}}
  function mount(root){
    const el=root.querySelector('[data-original]'),p=state.project,r=state.replicateResult||p?.replicate
    if(!el||!r?.reviewFile||!r.template?.analysisId)return
    const t=r.template,key=t.analysisId
    const events=t.shots.flatMap(s=>[s.timeStart,...(s.motionTimes||[])].map((at,i)=>({at:+at,label:`镜 ${s.shot} · ${i?'动作变化':'起点'}`,note:s.originalVisual})))
    reader=window.StudioScreen.mount(el,{key,sources:[{id:'raw',type:'video',label:'原片 · 非成片',url:`/api/studio/media?project=${encodeURIComponent(p.id)}&file=${encodeURIComponent(r.reviewFile)}`}],events:events.slice(0,120),duration:t.evidence.durationSec,startAt:positions.get(key)||0,fps:t.evidence.fps||30})
  }
  return {form,bind,unmount,mount,isDirty,hasUnsaved:()=>[...drafts.values()].some(d=>d.dirty)}
}
