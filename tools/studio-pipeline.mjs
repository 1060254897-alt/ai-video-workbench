import fs from 'node:fs'
import path from 'node:path'
import {
 CHECKPOINT_KEYS,
 DEFAULT_CHECKPOINTS,
 getProject,
 normalizeCheckpoints,
 normalizePipeline,
 updateProject,
 write,
 STUDIO_MODELS
} from './studio-store.mjs'
import {startJob,viewJob} from './studio-v2.mjs'
import {applyCsv} from './studio-csv.mjs'
import {disableReview,manual as manualReview,review as runReview} from './studio-review.mjs'
import {detectFfmpeg,listCandidateVideos,renderRoughcut,syncRoughcutClips,usableTake,checkCut} from './studio-roughcut.mjs'
import {renderPackage} from './studio-package.mjs'
import {detail} from './studio-workflow.mjs'
import {guardProduction,dispatchKey} from './studio-confirmation.mjs'

export const CHECKPOINT_META={
 script:{step:1,key:'script',label:'① 脚本',stage:'script',nextStage:'design',desc:'脚本生成/导入完成，脚本确认前'},
 design:{step:2,key:'design',label:'② 画面设计（分镜）',stage:'design',nextStage:'prompt',desc:'分镜/CSV 拆完，进入提示词前'},
 prompt:{step:3,key:'prompt',label:'③ 提示词',stage:'prompt',nextStage:'generate',desc:'全部片场提示词生成完，提交平台前'},
 result:{step:4,key:'result',label:'④ 生成结果',stage:'generate',nextStage:'roughcut',desc:'平台视频全部取回后，粗剪前'},
 roughcut:{step:5,key:'roughcut',label:'⑤ 粗剪',stage:'roughcut',nextStage:'package',desc:'粗剪版本生成后，包装前'},
 package:{step:6,key:'package',label:'⑥ 包装前',stage:'package',nextStage:'finish',desc:'进配乐/字幕/包装前停下等确认'}
}

const ACTIVE_TASK_STATUSES=new Set(['queued','submitting','processing'])
function sleep(ms){
 return new Promise(r=>setTimeout(r,ms))
}

function shouldPause(pipe,cpKey){
 const p=normalizePipeline(pipe)
 if(p.mode==='auto')return false
 return Boolean(p.checkpoints?.[cpKey])
}

function assertNotRunning(proj){
 const pipe=normalizePipeline(proj.pipeline)
 if(pipe.status==='running'&&pipe.jobId){
  const activeJob=viewJob(pipe.jobId)
  if(activeJob&&activeJob.status==='running'){
   throw Error('当前项目已有推进任务正在运行中，请稍候')
  }
 }
}

function setPipe(id,patch){
 try{
  const cur=getProject(id)
  const prev=normalizePipeline(cur.pipeline)
  return updateProject(id,{pipeline:{...prev,...patch}})
 }catch{
  return null
 }
}

export function buildSubmitPreview(proj,opts={}){
 const models=STUDIO_MODELS||[]
 const modelId=String(opts.modelId||proj.spec?.modelId||models[0]?.id||'')
 const model=models.find(m=>m.id===modelId)||models[0]||{id:modelId,label:modelId,minDuration:4,maxDuration:15}
 const ratio=String(opts.ratio||proj.spec?.aspect||'9:16')
 const resolution=String(opts.resolution||proj.spec?.resolution||'720p')
 const minD=Number(model.minDuration)||4
 const maxD=Number(model.maxDuration)||30
 const pickIds=Array.isArray(opts.sceneIds)&&opts.sceneIds.length?new Set(opts.sceneIds.map(String)):null
 const readyScenes=[]
 const skippedScenes=[]
 for(const sc of (proj.scenes||[])){
  if(pickIds&&!pickIds.has(sc.id))continue
  const hasPrompt=sc.promptStatus==='ready'&&String(sc.promptText||'').trim()
  const tasks=(proj.tasks||[]).filter(t=>t.sceneId===sc.id)
  const activeTask=tasks.find(t=>ACTIVE_TASK_STATUSES.has(t.status))
  const doneTask=tasks.find(t=>proj.recipe?usableTake(proj,t):t.status==='completed'&&t.resultFile)
  const oldTake=proj.recipe&&tasks.some(t=>t.status==='completed')
  if(!hasPrompt&&!(proj.recipe&&opts.estimate)){skippedScenes.push({id:sc.id,index:sc.index,title:sc.title,reason:'提示词未就绪'});continue}
  if(activeTask){skippedScenes.push({id:sc.id,index:sc.index,title:sc.title,reason:'已有进行中任务'});continue}
  if(doneTask&&!opts.includeCompleted){skippedScenes.push({id:sc.id,index:sc.index,title:sc.title,reason:proj.recipe?'复用已完成画面':'已完成成片'});continue}
  const base=Number(sc.durationSec||0)>0?Math.ceil(Number(sc.durationSec)):-1
  const effDur=base===-1?-1:Math.min(maxD,Math.max(minD,base))
  readyScenes.push({
   id:sc.id,index:sc.index,title:sc.title,
   durationSec:sc.durationSec||0,effectiveDuration:effDur,
   ...(oldTake?{notice:doneTask?'已有匹配画面，仍将再次计费':'旧版不匹配或文件缺失，先核回执再决定是否重做'}:{}),
   refCount:(sc.refIds||[]).length
  })
 }
 const pipe=normalizePipeline(proj.pipeline)
 const mode=opts.mode==='auto'?'auto':(opts.mode==='step'?'step':pipe.mode)
 const checkpoints=opts.checkpoints?normalizeCheckpoints({...pipe.checkpoints,...opts.checkpoints}):pipe.checkpoints
 const sceneEstimate=(proj.scenes||[]).length||(proj.useCsv&&proj.csv?.rows?.length)||3
 const estimateUnknown=!proj.recipe||!proj.scenes?.length
 const estClipCount=readyScenes.length||(estimateUnknown?sceneEstimate:0)
 const totalDurationSec=readyScenes.length
  ?readyScenes.reduce((acc,x)=>acc+(x.effectiveDuration>0?x.effectiveDuration:(Number(x.durationSec)||5)),0)
  :estimateUnknown?sceneEstimate*5:0
 const estimatedMinutes=estClipCount?Math.max(1,Math.ceil(1.5+estClipCount*1.8)):0
 return {
    ...(proj.recipe?{revision:proj.updatedAt,projectId:proj.id}:{}),
  mode,
  checkpoints,
  modelId:model.id||modelId,
  modelLabel:model.label||modelId,
  ratio,
  resolution,
  readyCount:readyScenes.length,
  sceneEstimate,
  totalDurationSec,
  estimatedMinutes,
  readyScenes,
  skippedScenes,
  willAutoSubmit:mode==='auto'||!checkpoints.prompt
 }
}

export function updatePipelineConfig(id,b={}){
 const cur=getProject(id)
 const prev=normalizePipeline(cur.pipeline)
 const patch={}
 if(b.mode==='auto'||b.mode==='step')patch.mode=b.mode
 if(b.checkpoints&&typeof b.checkpoints==='object'){
  patch.checkpoints=normalizeCheckpoints({...prev.checkpoints,...b.checkpoints})
 }
 if(b.reviewMode&&['off','manual','blind','self'].includes(b.reviewMode)){
  updateProject(id,{reviewMode:b.reviewMode})
 }
 const updated=updateProject(id,{pipeline:{...prev,...patch}})
 return {project:detail(updated),pipeline:updated.pipeline}
}

function writeDeliverableManifest(proj){
 const rc=proj.roughcut||{}
 const latestVer=(rc.versions||[])[0]||null
 const pk=proj.packaging||{}
 const latestPkg=(pk.versions||[])[0]||null
 const doneVideos=(proj.tasks||[]).filter(t=>proj.recipe?usableTake(proj,t):t.status==='completed'&&t.resultFile)
 const mu=proj.music||{}
 const lines=[
  `# ${proj.title}｜交付与包装清单`,
  '',
  `- 更新时间：${new Date().toISOString()}`,
  `- 规格：${proj.spec?.modelId||''} ｜ ${proj.spec?.aspect||'9:16'} ｜ ${proj.spec?.resolution||'720p'}`,
  ...(proj.recipe?['- 共用画面阶段；各版配音、字幕、配乐和音效请按制作单另行核对交接。未发布。']:[]),
  `- 分镜数：${(proj.scenes||[]).length}`,
  `- 已取回平台视频：${doneVideos.length} 段`,
  `- 最新粗剪版本：${latestVer?`v${latestVer.version}（${latestVer.file}，${latestVer.durationSec}s，${latestVer.width}×${latestVer.height}）`:'暂未生成'}`,
  `- 最新包装成片：${latestPkg?`v${latestPkg.version}（${latestPkg.file}，${latestPkg.durationSec}s，${latestPkg.width}×${latestPkg.height}，${latestPkg.note||''}）`:'暂未生成'}`,
  `- 配乐状态：${mu.result?.relPath||mu.result?.title||(mu.mode?`已选模式 ${mu.mode}（待生成/选曲）`:'未配置（可在配乐工坊继续）')}`,
  ''
 ]
 try{
  const out=path.join(proj.dirPath,'文稿素材','交付清单.md')
  fs.mkdirSync(path.dirname(out),{recursive:true})
  write(out,lines.join('\n'))
 }catch{}
}

function autoBindSceneRefs(id){
 const proj=getProject(id)
 const imgRefs=(proj.refs||[]).filter(r=>r.kind==='image')
 const motionRefs=(proj.refs||[]).filter(r=>r.kind==='video'&&(r.motionType||/\[动作参考:/.test(String(r.note||''))))
 if((!imgRefs.length&&!motionRefs.length)||!(proj.scenes||[]).length)return proj
 const model=STUDIO_MODELS.find(m=>m.id===proj.spec?.modelId)||STUDIO_MODELS[0]
 const maxImg=Number(model?.maxRefs?.image||9)
 const maxVid=Number(model?.maxRefs?.video||3)
 let changed=false
 const scenes=(proj.scenes||[]).map(sc=>{
  const curIds=[...(sc.refIds||[])]
  const curImgs=curIds.filter(rid=>(proj.refs||[]).find(r=>r.id===rid)?.kind==='image')
  const curVids=curIds.filter(rid=>(proj.refs||[]).find(r=>r.id===rid)?.kind==='video')
  const hay=[sc.title,sc.summary,sc.action,sc.dialogue,sc.onScreenText,sc.constraints].filter(Boolean).join('\n')
  const nextIds=[...curIds]
  if(!curImgs.length&&imgRefs.length){
   const picked=[]
   for(const r of imgRefs){
    const m=/\[常用形象:([^\]|]+)/.exec(String(r.note||''))
    const figName=m?m[1].trim():String(r.name||'').split('-')[0].trim()
    if(!figName)continue
     const aliases=[figName]
    if(aliases.some(kw=>hay.includes(kw))){
     picked.push(r.id)
    }
   }
   for(const pid of picked.slice(0,maxImg)){
    if(!nextIds.includes(pid))nextIds.push(pid)
   }
  }
  // 动作参考视频：showcase 片型或包含动作/舞/后仰/点胯/勾指/参考视频的片场自动挂载
  if(!curVids.length&&motionRefs.length){
   const wantMotion=proj.style==='showcase'||/参考视频|骨架|深度|后仰|点胯|前探|勾指|起舞|舞步|手切|切拍/.test(hay)
   if(wantMotion){
    for(const mr of motionRefs.slice(0,maxVid)){
     if(!nextIds.includes(mr.id))nextIds.push(mr.id)
    }
   }
  }
  if(nextIds.length!==curIds.length){
   changed=true
   return {...sc,refIds:nextIds,refs:nextIds}
  }
  return sc
 })
 if(!changed)return proj
 return updateProject(id,{scenes})
}

function sanitizePromptMentions(promptText,scene,project){
 const refs=(scene.refIds||[]).map(rid=>(project.refs||[]).find(r=>r.id===rid)).filter(Boolean)
 const maxByKind={
  image:refs.filter(r=>r.kind==='image').length,
  audio:refs.filter(r=>r.kind==='audio').length,
  video:refs.filter(r=>r.kind==='video').length
 }
 let text=String(promptText||'')
 text=text.replace(/@(图片|图)(\d+)/g,(all,lbl,num)=>{
  const n=Number(num)
  if(n>=1&&n<=maxByKind.image)return all
  return maxByKind.image>0?`@${lbl}${Math.min(n,maxByKind.image)}`:'参考画面'
 })
 text=text.replace(/@音频(\d+)/g,(all,num)=>{
  const n=Number(num)
  if(n>=1&&n<=maxByKind.audio)return all
  return maxByKind.audio>0?`@音频${Math.min(n,maxByKind.audio)}`:'音频'
 })
 text=text.replace(/@视频(\d+)/g,(all,num)=>{
  const n=Number(num)
  if(n>=1&&n<=maxByKind.video)return all
  return maxByKind.video>0?`@视频${Math.min(n,maxByKind.video)}`:'参考视频'
 })
 return text
}

function hasAnyCompletedVideo(proj){
 if(proj.recipe)return proj.tasks.some(t=>usableTake(proj,t))
 const done=(proj.tasks||[]).some(t=>t.status==='completed'&&t.resultFile&&fs.existsSync(path.resolve(proj.dirPath,t.resultFile)))
 if(done)return true
 return listCandidateVideos(proj).length>0
}

function launchFromStage(id,startStage,opts,submitTaskFn){
 const {action='start',controller,instruction,forceSplit=false,forceRegenerate=false,includeCompleted=false,modelId,ratio,resolution}=opts
 const starting=getProject(id)
 let dispatch=dispatchKey(starting)
 const approvedList=dispatch&&opts.allowSpend&&['start','confirm-scenes'].includes(action)
  ?buildSubmitPreview(starting,{estimate:true,includeCompleted}).readyScenes:null
 const fresh=()=>{
  const snapshot=getProject(id)
  if(dispatch)guardProduction(snapshot,{dispatch})
  return snapshot
 }
 const rememberChanges=()=>{if(dispatch)dispatch=dispatchKey(getProject(id))}
 const jobRes=startJob('pipeline',async(phase,jobId)=>{
  let curStage=startStage
  try{
   fresh()
    // Stage 1: script checkpoint (only when starting from script and not bypassing it)
   if(curStage==='script'){
    const p=getProject(id)
    if(!String(p.scriptMd||'').trim()&&!(p.useCsv&&p.csv?.rows?.length)){
     throw Error('项目还没有脚本内容或已启用的 CSV 数据')
    }
    if(shouldPause(p.pipeline,'script')&&!opts.skipScriptGate){
     const msg='① 脚本审核关：脚本已就绪，请核对脚本文稿、Skill 与生成模式后点击「通过并继续」'
     phase(msg)
     setPipe(id,{stage:'script',status:'waiting-review',waitingAt:'script',action,jobId,stepDetail:msg,error:''})
     return {stage:'script',status:'waiting-review',waitingAt:'script'}
    }
    curStage='design'
   }

   // Stage 2 -> 3: design (split scenes + optional review)
   if(curStage==='design'){
    const p1=getProject(id)
    if(!String(p1.scriptMd||'').trim()&&!(p1.useCsv&&p1.csv?.rows?.length)){
     throw Error('项目还没有脚本内容或已启用的 CSV 数据')
    }
    // confirm-script normally forces a fresh split. A reviewed original already has its cut list.
    if(p1.scriptSource?.analysisId&&!p1.scenes?.length)throw Error('复刻分镜已被清空，请先恢复或重新分析原片')
    const needSplit=!p1.scriptSource?.analysisId&&(forceSplit||!p1.scenes?.length)
    if(needSplit){
     const useCsvNow=Boolean(p1.useCsv&&p1.csv?.rows?.length)
     const splitMsg=useCsvNow?`按 CSV 建模（${p1.csv.rows.length} 行）生成分镜…`:'AI 正在拆片场…'
     phase(splitMsg)
     setPipe(id,{stage:'design',status:'running',waitingAt:'',action,jobId,stepDetail:splitMsg,error:''})
     if(useCsvNow){
      applyCsv(p1)
     }else{
      const ai=await import('./studio-ai.mjs')
      const res=await ai.splitScenes(p1,{instruction:String(instruction||''),controller:controller||undefined})
      const latest=fresh()
      const oldByIndex=new Map((latest.scenes||[]).map(sc=>[Number(sc.index),sc]))
      const scenes=(res.scenes||[]).map(sc=>{
       const old=oldByIndex.get(Number(sc.index))
       if(old){sc.id=old.id;sc.refIds=old.refIds}
       if(old&&old.promptText&&!String(sc.promptText||'').trim()){
        return {...sc,promptText:old.promptText,promptFile:old.promptFile||sc.promptFile||'',promptSavedAt:old.promptSavedAt||null,promptStatus:old.promptStatus||'ready'}
       }
       return sc
      })
      updateProject(id,{scenes,lastSkills:res.skillsUsed,replaceScenes:true})
     }
    }
    // 自动按片场文本绑定已导入项目的常用形象参考图
    if(!p1.scriptSource?.analysisId)autoBindSceneRefs(id)
    rememberChanges()

    // 运行项目原有审核（供停关参考，审核结果不替代人工通过）
    const p2=getProject(id)
    const rMode=opts.reviewMode||p2.reviewMode||'self'
    let revSummary=''
    if(rMode==='off'){
     disableReview({id})
     revSummary='（已关闭自动审核）'
    }else if(rMode==='manual'){
     manualReview({id})
     revSummary='（人工审核模式）'
    }else{
     const revMsg=rMode==='blind'?'分镜已完成，正在跨模型盲审（结果将供审核关参考）…':'分镜已完成，正在模型自审（结果将供审核关参考）…'
     phase(revMsg)
     setPipe(id,{stage:'design',status:'running',waitingAt:'',action,jobId,stepDetail:revMsg,error:''})
     const rev=await runReview({id,mode:rMode,controller:controller||undefined},phase)
     const vLabel=rev.verdict==='pass'?'通过':rev.verdict==='reject'?'拒绝':'需修改'
     revSummary=`（AI 审核参考：${vLabel} · ${rev.total??'—'} 分 · ${(rev.issues||[]).length} 个问题）`
    }

    const pAfterDesign=fresh()
    if(shouldPause(pAfterDesign.pipeline,'design')){
     const msg=`② 画面设计审核关：已完成 ${(pAfterDesign.scenes||[]).length} 场分镜${revSummary}，请审阅后选择「通过并继续」或「退回」`
     phase(msg)
     setPipe(id,{stage:'design',status:'waiting-review',waitingAt:'design',action,jobId,stepDetail:msg,error:''})
     return {stage:'design',status:'waiting-review',waitingAt:'design',sceneCount:(pAfterDesign.scenes||[]).length}
    }
    curStage='prompt'
   }

   // Stage 3 -> 4a: prompt generation
   if(curStage==='prompt'){
    const ai=await import('./studio-ai.mjs')
    let cur=getProject(id)
    const scenes=cur.scenes||[]
    if(!scenes.length)throw Error('还没有分镜片场，无法生成提示词')
    const targets=scenes.filter(sc=>forceRegenerate||!(sc.promptStatus==='ready'&&String(sc.promptText||'').trim()))
    let doneCount=scenes.length-targets.length
    for(let i=0;i<targets.length;i++){
     const sc=targets[i]
     const msg=`正在生成提示词（${doneCount+1}/${scenes.length}：片场 ${sc.index}）…`
     phase(msg)
     setPipe(id,{stage:'prompt',status:'running',waitingAt:'',action,jobId,stepDetail:msg,error:''})
     cur=fresh()
     const latestScene=(cur.scenes||[]).find(x=>x.id===sc.id)
     if(!latestScene)continue
     const res=await ai.generateScenePrompt(cur,latestScene,{instruction:String(instruction||''),controller:controller||undefined})
     const cleanPrompt=sanitizePromptMentions(res.promptText,latestScene,cur)
     const {saveScenePrompt}=await import('./studio-store.mjs')
     fresh()
     saveScenePrompt(id,latestScene.id,cleanPrompt,res.skillsUsed)
     rememberChanges()
     doneCount++
    }
    const pAfterPrompt=fresh()
    const readyCount=(pAfterPrompt.scenes||[]).filter(sc=>sc.promptStatus==='ready'&&String(sc.promptText||'').trim()).length
    const listChanged=approvedList&&JSON.stringify(approvedList)!==JSON.stringify(buildSubmitPreview(pAfterPrompt,{includeCompleted}).readyScenes)
    if(shouldPause(pAfterPrompt.pipeline,'prompt')||(dispatch&&!opts.allowSpend)||listChanged){
     const msg=`③ 提示词审核关：提示词已就绪（${readyCount}/${pAfterPrompt.scenes.length} 场），请核对提示词与额度后点击「通过并继续」提交平台`
     phase(msg)
     setPipe(id,{stage:'prompt',status:'waiting-review',waitingAt:'prompt',action,jobId,stepDetail:msg,error:''})
     return {stage:'prompt',status:'waiting-review',waitingAt:'prompt',readyCount,totalScenes:pAfterPrompt.scenes.length}
    }
    curStage='generate'
   }

   // Stage 4b: platform submit & wait for retrieved videos (each scene is submitted at most once per run)
   if(curStage==='generate'){
    const pGen0=fresh()

    // A lost response is not evidence that a paid submission failed.
    const initialPreview=buildSubmitPreview(pGen0,{modelId,ratio,resolution,includeCompleted,sceneIds:opts.sceneIds})
    if(approvedList&&JSON.stringify(initialPreview.readyScenes)!==JSON.stringify(approvedList))throw Error('提交范围已变化，停止生成，请重新核对')
    if(dispatch&&!opts.allowSpend&&initialPreview.readyCount)throw Error('请核对提交清单及平台费用后继续')
    const targetSceneIds=new Set(initialPreview.readyScenes.map(x=>x.id))
    const submitted=[]
    const waitDeadline=Date.now()+28*60*1000
    const {readyScenes:toSubmit}=initialPreview
    if(toSubmit.length && typeof submitTaskFn!=='function')throw Error('未接入提交服务')
    for(const [i,sc] of toSubmit.entries()){
     const msg=`正在提交片场 ${sc.index} 到平台（${i+1}/${toSubmit.length}）…`
     phase(msg)
     setPipe(id,{stage:'generate',status:'running',waitingAt:'',action,jobId,stepDetail:msg,error:''})
     try{
      fresh()
      const res=await submitTaskFn({id,sceneId:sc.id,modelId:initialPreview.modelId,ratio:initialPreview.ratio,resolution:initialPreview.resolution,...(dispatch?{dispatch}:{})},true)
      submitted.push({sceneId:sc.id,taskId:res.task.id,attempt:1})
     }catch(err){
      throw Error('已停止，请先查平台回执，不自动重送。片场 '+sc.index+'：'+err.message)
     }
    }
     // 轮询等待本轮进行中的平台视频任务完成并取回
     while(Date.now()<waitDeadline){
      const snap=getProject(id)
      const running=(snap.tasks||[]).filter(t=>ACTIVE_TASK_STATUSES.has(t.status))
      const completed=(snap.tasks||[]).filter(t=>snap.recipe?usableTake(snap,t):t.status==='completed'&&t.resultFile)
      if(!running.length)break
      const msg=`平台生成与取回中：已完成 ${completed.length} 场，进行中 ${running.length} 场…`
      phase(msg)
      setPipe(id,{stage:'generate',status:'running',waitingAt:'',action,jobId,stepDetail:msg,error:''})
      await sleep(4000)
     }

    const pAfterGen=fresh()
    const stillRunning=(pAfterGen.tasks||[]).filter(t=>ACTIVE_TASK_STATUSES.has(t.status))
    if(stillRunning.length){
     throw Error(`仍有 ${stillRunning.length} 个平台视频任务超时未完成，请稍后在「提示词与生成」查看状态后继续`)
    }
    const missingFinal=[...targetSceneIds].filter(sid=>{
     return !pAfterGen.tasks.some(t=>t.sceneId===sid&&submitted.some(r=>r.taskId===t.id)&&
      (dispatch?usableTake(pAfterGen,t):t.status==='completed'&&t.resultFile&&fs.existsSync(path.resolve(pAfterGen.dirPath,t.resultFile))))
    })
    if(missingFinal.length){
     const reasons=missingFinal.map(sid=>{
      const sc=(pAfterGen.scenes||[]).find(x=>x.id===sid)
      const lastTask=[...(pAfterGen.tasks||[])].reverse().find(t=>t.sceneId===sid&&t.error)
      return `片场${sc?.index||sid}:${lastTask?.error||'生成失败'}`
     }).join('；')
     if(dispatch)throw Error('本次生成尚未全部取回，不使用旧版顶替。请先查平台回执：'+reasons)
     if(!hasAnyCompletedVideo(pAfterGen)){
      throw Error('平台视频未能取回：'+reasons)
     }
     throw Error(`部分片场尚未取回，请先核对平台回执，已停止避免缺场成片：${reasons}`)
    }
    if(!hasAnyCompletedVideo(pAfterGen)){
     const failReason='当前项目没有已取回的视频素材'
     throw Error('平台视频未能取回：'+failReason)
    }

    // 自动按片场顺序同步粗剪片段清单
    const synced=syncRoughcutClips(id,{forceReset:false})
    checkCut(synced.project,synced.roughcut.clips,true)
    const clipCount=synced.roughcut.clips.length

    if(shouldPause(getProject(id).pipeline,'result')){
     const msg=`④ 生成结果审核关：已取回视频素材（粗剪队列 ${clipCount} 段），请预览成片后点击「通过并继续」进入粗剪`
     phase(msg)
     setPipe(id,{stage:'generate',status:'waiting-review',waitingAt:'result',action,jobId,stepDetail:msg,error:''})
     return {stage:'generate',status:'waiting-review',waitingAt:'result',clipCount,submitted,failed:[]}
    }
    curStage='roughcut'
   }

   // Stage 5: roughcut (ffmpeg 9:16 pure cut, no music/subtitles/packaging)
   if(curStage==='roughcut'){
    fresh()
    const ff=detectFfmpeg(true)
    if(!ff.ok)throw Error(ff.error)
    const msg='正在自动生成 9:16 粗剪（无配乐、无字幕、无包装）…'
    phase(msg)
    setPipe(id,{stage:'roughcut',status:'running',waitingAt:'',action,jobId,stepDetail:msg,error:''})
    const rcRes=await renderRoughcut(id,{automatic:true},phase)
    const ver=rcRes.version
    const pAfterRc=getProject(id)
    if(shouldPause(pAfterRc.pipeline,'roughcut')){
     const msg2=`⑤ 粗剪审核关：粗剪 v${ver.version}（${ver.durationSec}s · ${ver.width}×${ver.height}）已生成，请审片或微调入出点后决定通过或退回`
     phase(msg2)
     setPipe(id,{stage:'roughcut',status:'waiting-review',waitingAt:'roughcut',action,jobId,stepDetail:msg2,error:''})
     return {stage:'roughcut',status:'waiting-review',waitingAt:'roughcut',version:ver}
    }
    curStage='package'
   }

   // Stage 6 gate: package checkpoint (⑥ 包装前)
   if(curStage==='package'){
    const pPkg=getProject(id)
    if(shouldPause(pPkg.pipeline,'package')){
     const latestVer=(pPkg.roughcut?.versions||[])[0]
     const verTag=latestVer?`（当前粗剪 v${latestVer.version} · ${latestVer.durationSec}s）`:''
     const msg=pPkg.recipe?'⑥ 共用画面交接前：请先核对粗剪，声音与字幕需分版制作。':`⑥ 包装前审核关：粗剪已就绪${verTag}，即将进入配乐/字幕/包装交付，请确认后继续`
     phase(msg)
     setPipe(id,{stage:'package',status:'waiting-review',waitingAt:'package',action,jobId,stepDetail:msg,error:''})
     return {stage:'package',status:'waiting-review',waitingAt:'package'}
    }
    curStage='finish'
   }

   // Stage 6 finalization: package (配乐 + 字幕 + LOGO 包装 → 成片 mp4) & deliver manifest
   if(curStage==='finish'){
    const pPreFin=fresh()
    let pkgVer=null
    const hasRoughcut=(pPreFin.roughcut?.versions||[]).length>0
    if(pPreFin.recipe&&!hasRoughcut)throw Error('未找到可交接的画面，请先完成粗剪')
    if(hasRoughcut&&opts.skipPackageRender!==true){
     const fidelity=Boolean(pPreFin.recipe||pPreFin.scriptSource?.analysisId)
     const pkgMsg=fidelity?'保留原片节奏，不自动追加角标、文案或新配乐…':'正在执行 Step 6 包装（配乐 + 竖屏字幕 + LOGO 包装 → 成片 mp4）…'
     phase(pkgMsg)
     setPipe(id,{stage:'package',status:'running',waitingAt:'',action,jobId,stepDetail:pkgMsg,error:''})
     const pkgRes=await renderPackage(id,fidelity?{automatic:true,autoMusic:false,subtitles:false,logo:false}:{autoMusic:true},p=>{
      phase(p)
      setPipe(id,{stage:'package',status:'running',waitingAt:'',action,jobId,stepDetail:p,error:''})
     })
     pkgVer=pkgRes.version
    }
    const pFin=fresh()
    phase('正在整理包装与交付清单…')
    writeDeliverableManifest(pFin)
    const latestVer=(pFin.roughcut?.versions||[])[0]
    const latestPkg=pkgVer||(pFin.packaging?.versions||[])[0]
    const msg=pFin.recipe?'共用画面已就绪。请按制作单完成分轨、字幕与各版本混音；尚未发布。':`全流程 6 步已完成${latestPkg?`（成片 v${latestPkg.version} · ${latestPkg.durationSec}s · ${latestPkg.file}）`:(latestVer?`（粗剪 v${latestVer.version} · ${latestVer.durationSec}s）`:'')}，已在「配乐与交付 → 产出物中心」就绪`
    phase(msg)
    setPipe(id,{stage:'done',status:'done',waitingAt:'',action,jobId,stepDetail:msg,error:''})
    return {stage:'done',status:'done',roughcutVersion:latestVer?.version||0,packagedVersion:latestPkg?.version||0,finalFile:latestPkg?.file||''}
   }
  }catch(err){
   setPipe(id,{stage:curStage,status:'failed',waitingAt:'',action,jobId,stepDetail:'流程中断：'+err.message,error:err.message})
   throw err
  }
 })
 setPipe(id,{
  stage:startStage==='finish'?'package':startStage,
  status:'running',
  waitingAt:'',
  action,
  jobId:jobRes.jobId,
  stepDetail:'已启动流程推进…',
  returnNotes:'',
  returnIssues:[],
  returnedFrom:'',
  error:''
 })
 return {status:202,body:{...jobRes,project:detail(getProject(id))}}
}

export async function startPipeline(b,submitTaskFn){
 const id=String(b.id||'')
 const proj0=getProject(id)
 assertNotRunning(proj0)
 guardProduction(proj0,b)
 const patch={}
 if(b.mode==='auto'||b.mode==='step')patch.mode=b.mode
 if(b.checkpoints&&typeof b.checkpoints==='object'){
  patch.checkpoints=normalizeCheckpoints({...normalizePipeline(proj0.pipeline).checkpoints,...b.checkpoints})
 }
 if(proj0.recipe && b.confirmed!==true){
  const plan=normalizePipeline({...proj0.pipeline,...patch})
  if(plan.mode==='auto'||!plan.checkpoints.prompt){
   const preview=buildSubmitPreview(proj0,{...plan,estimate:true,includeCompleted:Boolean(b.includeCompleted)})
   return {status:200,body:{needsConfirm:true,confirmKind:'pipeline-start',preview}}
  }
 }
 if(b.reviewMode&&['off','manual','blind','self'].includes(b.reviewMode)){
  updateProject(id,{reviewMode:b.reviewMode})
 }
 if(Object.keys(patch).length){
  updateProject(id,{pipeline:{...normalizePipeline(proj0.pipeline),...patch}})
 }
 const proj=getProject(id)
 const pipe=normalizePipeline(proj.pipeline)
 const preview=buildSubmitPreview(proj,{mode:pipe.mode,checkpoints:pipe.checkpoints,modelId:b.modelId,ratio:b.ratio,resolution:b.resolution})

 // 自动模式或跳过③提示词关时，启动前给一次额度/耗时预估确认，之后一路不停
 const needsUpfrontConfirm=(pipe.mode==='auto'||!pipe.checkpoints.prompt)&&!b.confirmed
 if(needsUpfrontConfirm){
  return {status:200,body:{needsConfirm:true,confirmKind:'pipeline-start',preview}}
 }
 if(b.confirmed){
  setPipe(id,{autoConfirmed:true})
 }

 const startStage=String(b.startStage||'').trim()||(b.skipScriptGate?'design':'script')
 return launchFromStage(id,startStage,{
  action:'start',allowSpend:b.confirmed===true,
  skipScriptGate:Boolean(b.skipScriptGate),
  forceSplit:Boolean(b.forceSplit),
  forceRegenerate:Boolean(b.forceRegenerate),
  includeCompleted:Boolean(b.includeCompleted),
  reviewMode:b.reviewMode,
  controller:b.controller,
  instruction:b.instruction,
  modelId:b.modelId,
  ratio:b.ratio,
  resolution:b.resolution
 },submitTaskFn)
}

export async function approvePipeline(b,submitTaskFn){
 const id=String(b.id||'')
 const proj=getProject(id)
 assertNotRunning(proj)
 const pipe=normalizePipeline(proj.pipeline)
 guardProduction(proj,b)
 const cpKey=String(b.checkpoint||pipe.waitingAt||pipe.returnedFrom||'').trim()
 const meta=CHECKPOINT_META[cpKey]
 if(!meta)throw Error('当前没有待通过的审核关（请先启动流程或指定 checkpoint）')

 // 如果通过的是 ③提示词关，且还有未提交的就绪片场、尚未确认额度，则先返回一次额度/耗时确认
 if(cpKey==='prompt'&&!b.confirmed&&(proj.recipe||!pipe.autoConfirmed)){
  const preview=buildSubmitPreview(proj,{modelId:b.modelId,ratio:b.ratio,resolution:b.resolution,includeCompleted:Boolean(b.includeCompleted)})
  if(preview.readyScenes.length>0){
   return {status:200,body:{needsConfirm:true,confirmKind:'submit-all',checkpoint:'prompt',preview}}
  }
 }
 if(b.confirmed){
  setPipe(id,{autoConfirmed:true})
 }

 return launchFromStage(id,meta.nextStage,{
  action:'approve',allowSpend:b.confirmed===true,
  forceSplit:cpKey==='script'&&!(proj.scenes||[]).length,
  forceRegenerate:Boolean(b.forceRegenerate),
  includeCompleted:Boolean(b.includeCompleted),
  reviewMode:b.reviewMode||proj.reviewMode,
  controller:b.controller,
  instruction:b.instruction,
  modelId:b.modelId,
  ratio:b.ratio,
  resolution:b.resolution
 },submitTaskFn)
}

export function returnPipeline(b){
 const id=String(b.id||'')
 const proj=getProject(id)
 const pipe=normalizePipeline(proj.pipeline)
 const cpKey=String(b.checkpoint||pipe.waitingAt||pipe.stage||'design').trim()
 const meta=CHECKPOINT_META[cpKey]||{key:cpKey,label:cpKey,stage:pipe.stage||'design'}
 const reason=String(b.reason||'').trim()
 const issues=[]
 if(reason){
  const sc=b.sceneId?(proj.scenes||[]).find(s=>s.id===String(b.sceneId)):(b.sceneIndex?(proj.scenes||[]).find(s=>Number(s.index)===Number(b.sceneIndex)):null)
  issues.push({
   severity:'high',
   title:`${meta.label} 退回意见`,
   detail:reason,
   sceneId:sc?.id||String(b.sceneId||''),
   sceneIndex:sc?.index||(Number(b.sceneIndex)||null),
   sceneTitle:sc?.title||'',
   checkpoint:meta.key
  })
 }
 if(Array.isArray(b.issues)){
  for(const it of b.issues){
   if(!it)continue
   issues.push({
    severity:String(it.severity||'mid'),
    title:String(it.title||'问题'),
    detail:String(it.detail||it.suggestion||''),
    sceneId:String(it.sceneId||''),
    sceneIndex:it.sceneIndex||null,
    checkpoint:meta.key
   })
  }
 }
 // 若退回设计/分镜关且项目已有审核问题，一并带出便于定位到片场
 if((meta.key==='design'||meta.key==='script')&&Array.isArray(proj.review?.issues)&&proj.review.issues.length){
  for(const ri of proj.review.issues){
   issues.push({
    severity:ri.severity||'mid',
    title:ri.location||ri.dim||'审核问题',
    detail:[ri.problem,ri.fix].filter(Boolean).join(' → '),
    sceneId:ri.sceneId||'',
    sceneIndex:ri.sceneIndex||null,
    checkpoint:meta.key,
    fromReview:true
   })
  }
 }
 if(!issues.length){
  issues.push({
   severity:'mid',
   title:`${meta.label} 已退回`,
   detail:'请核对本阶段内容（或切换到对应片场修改）后再重新推进',
   sceneId:'',
   sceneIndex:null,
   checkpoint:meta.key
  })
 }
 const stepDetail=`已在「${meta.label}」退回${reason?'：'+reason:'，请查看下方问题清单并处理后继续'}`
 const updated=updateProject(id,{
  pipeline:{
   ...pipe,
   stage:meta.stage,
   status:'returned',
   waitingAt:'',
   returnedFrom:meta.key,
   returnNotes:reason,
   returnIssues:issues,
   stepDetail,
   error:''
  }
 })
 return {ok:true,pipeline:updated.pipeline,project:detail(updated)}
}

export async function advancePipeline(b,submitTaskFn){
 const id=String(b.id||'')
 const action=String(b.action||'').trim()
 if(action==='start')return startPipeline(b,submitTaskFn)
 if(action==='approve')return approvePipeline(b,submitTaskFn)
 if(action==='return')return {status:200,body:returnPipeline(b)}
 if(['roughcut','confirm-scenes','submit-all'].includes(action))guardProduction(getProject(id),b)
 if(action==='roughcut'){
  const proj=getProject(id)
  assertNotRunning(proj)
  return launchFromStage(id,'roughcut',{action:'roughcut'},submitTaskFn)
 }
 if(action==='confirm-script'){
  return startPipeline({...b,skipScriptGate:true,forceSplit:true,startStage:'design'},submitTaskFn)
 }
 if(action==='confirm-scenes'){
  const proj=getProject(id)
  assertNotRunning(proj)
  if(!(proj.scenes||[]).length)throw Error('当前项目还没有分镜片场，请先拆分片场')
  const pipe=normalizePipeline(proj.pipeline)
  if((pipe.mode==='auto'||!pipe.checkpoints.prompt)&&!b.confirmed&&(proj.recipe||!pipe.autoConfirmed)){
   const preview=buildSubmitPreview(proj,{mode:pipe.mode,checkpoints:pipe.checkpoints,estimate:true,modelId:b.modelId,ratio:b.ratio,resolution:b.resolution})
   return {status:200,body:{needsConfirm:true,confirmKind:'pipeline-start',preview}}
  }
  if(b.confirmed)setPipe(id,{autoConfirmed:true})
  return launchFromStage(id,'prompt',{
   action:'confirm-scenes',allowSpend:b.confirmed===true,
   forceRegenerate:Boolean(b.forceRegenerate),
   controller:b.controller,
   instruction:b.instruction
  },submitTaskFn)
 }
 if(action==='submit-all'){
  const proj=getProject(id)
  assertNotRunning(proj)
  const preview=buildSubmitPreview(proj,{
   modelId:b.modelId,ratio:b.ratio,resolution:b.resolution,
   sceneIds:b.sceneIds,includeCompleted:Boolean(b.includeCompleted)
  })
  if(b.confirmed!==true){
   return {status:200,body:{needsConfirm:true,confirmKind:'submit-all',preview}}
  }
  if(!preview.readyScenes.length&&!hasAnyCompletedVideo(proj)){
   throw Error('没有可提交的就绪片场')
  }
  setPipe(id,{autoConfirmed:true})
  return launchFromStage(id,'generate',{
   action:'submit-all',allowSpend:b.confirmed===true,
   modelId:preview.modelId,ratio:preview.ratio,resolution:preview.resolution,
   sceneIds:b.sceneIds,includeCompleted:Boolean(b.includeCompleted)
  },submitTaskFn)
 }
 throw Error('不支持的推进动作：'+action)
}
