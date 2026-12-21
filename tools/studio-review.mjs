import path from 'node:path'
import {getAiConfig,extractJson} from './ai-controller.mjs'
import {change,write,getProject} from './studio-store.mjs'
import {csvData,table} from './studio-csv.mjs'
import {request} from './studio-ai.mjs'
import {catalog,saveSkills,skillContext,detectTypeAndSkills} from './studio-skills.mjs'

export async function classify(p,controller){
 const list=catalog()
 let data=detectTypeAndSkills(p,list),fallback=''
 if(controller){
  try{
   const res=await request('skills',{SCRIPT:p.scriptMd||p.brief,CSV_DATA:csvData(p),CATALOG:list.map(x=>x.id)},controller)
   const {typeId:id,reason,confidence,skills}=extractJson(res.text)
   if(!['mv','dance','oral','ad','visual'].includes(id)||!reason||!(confidence>=0&&confidence<=1)||!skills?.length||
    !skills.every(x=>list.some(s=>s.id===x.skillId))||new Set(skills.map(x=>x.skillId)).size!==skills.length)throw Error('无效分类')
   data={detectedType:{id,reason,confidence},enabled:skills.map(x=>({...x,addedBy:'auto'}))}
  }catch{fallback='AI 分类失败，已按关键词判定'}
 }
 return {...saveSkills(p,data,list),saved:true,fallback}
}
const verdicts=['pass','revise','reject']
const dimensions={hook:'开场',logic:'逻辑',pacing:'节奏',visualFeasibility:'画面可行性',memeFit:'梗适配',compliance:'合规'}
export function reviewerFor(p,mode,controller){
 const ai=getAiConfig(),src=p.scriptSource||{}
 function identify(value){
  return ai.options.find(x=>x.id===value)?.id
 }
 const author=identify(src.controller)||identify(src.model)||identify(src.modelLabel)
 const base=author||ai.controller
 const id=mode==='blind'?(base==='reviewer'?'writer':'reviewer'):author||controller||ai.controller
 const info=(id,model=id)=>({controller:id,label:ai.options.find(x=>x.id===id)?.label,model})
 return {reviewer:info(id),generatedBy:author?info(author,src.model||author):null}
}
function scenesData(p){
 if(!p.scenes?.length)return '（尚未拆分片场）'
 return p.scenes.map(s=>[
  `### 片场 ${s.index}（id: ${s.id}｜${s.timeStart}–${s.timeEnd}s｜${s.durationSec}s）：${s.title}`,
  `- 画面/动作：${s.summary||s.action||'—'}`,
  s.dialogue?`- 台词/字幕：${s.dialogue}`:'',
  s.sfx?`- 音效：${s.sfx}`:'',
  s.camera?`- 镜头：${s.camera}`:'',
  s.constraints?`- 约束：${s.constraints}`:''
 ].filter(Boolean).join('\n')).join('\n\n')
}
function normalizeIssues(issues,scenes){
 const list=Array.isArray(scenes)?scenes:[]
 return (Array.isArray(issues)?issues:[]).map(it=>{
  const item={severity:it?.severity||'mid',where:String(it?.where||''),problem:String(it?.problem||''),suggestion:String(it?.suggestion||'')}
  let matched=null
  if(it?.sceneId)matched=list.find(s=>s.id===String(it.sceneId))
  if(!matched&&Number.isInteger(Number(it?.sceneIndex))&&Number(it.sceneIndex)>=1){
   matched=list.find(s=>Number(s.index)===Number(it.sceneIndex))||list[Number(it.sceneIndex)-1]
  }
  if(!matched){
   const probe=`${item.where} ${item.problem}`
   const m=/(?:片场|第\s*)(\d+)(?:\s*场|\s*镜)?|sc-(\d+)/i.exec(probe)
   if(m){
    const num=Number(m[1]||m[2])
    if(num>=1)matched=list.find(s=>Number(s.index)===num)||list[num-1]
   }
  }
  if(matched){
   item.sceneId=matched.id
   item.sceneIndex=matched.index
   if(!item.where)item.where=`片场 ${matched.index} · ${matched.title}`
  }else{
   item.sceneId=''
   item.sceneIndex=null
  }
  return item
 })
}
function record(p,r){
 const lines=['# 审核意见','模式 '+r.mode,'时间 '+r.createdAt]
 if(r.mode==='off')lines.push('结论 已关闭审核（跳过）')
 else if(r.manual)lines.push('决定 '+r.manual.decision,r.manual.decidedAt,r.manual.comment)
 else lines.push('审稿 '+r.reviewer.label+' / '+r.reviewer.model,'生成 '+(r.generatedBy?.label||'未知'),
  table(['维度','分数 / 10','理由'],Object.entries(r.labels||dimensions).map(([k,name])=>[name,r.scores[k].score,r.scores[k].reason])),
  '总分 '+r.total+' / 100（六项等权）','## 问题',...r.issues.map(i=>[i.severity,i.sceneId?`${i.where}(${i.sceneId})`:i.where,i.problem,i.suggestion].join(' ｜ ')),
  '## 建议',...r.suggestions,'## 结论',r.verdict,r.summary)
 write(path.join(p.dirPath,'文稿素材/审核意见.md'),lines.join('\n\n')+'\n')
 p.review=r
 p.reviewMode=r.mode
}
export function disableReview({id}){
 const {review}=change(id,p=>{
  record(p,{mode:'off',status:'done',verdict:'pass',issues:[],suggestions:[],summary:'已关闭审核，拆片场后直接推进提示词。',createdAt:p.updatedAt})
 })
 return {ok:true,review}
}
export function manual({id}){
 const {review}=change(id,p=>{p.reviewMode='manual';p.review={mode:'manual',status:'pending',createdAt:p.updatedAt}})
 return {ok:true,review}
}
export function decide({id,decision,comment=''}){
 if(!verdicts.includes(decision))throw Error('审核决定无效')
 const {review}=change(id,p=>{
  if(p.review?.mode!=='manual'||p.review.status!=='pending')throw Error('没有待人工审核的脚本')
  record(p,{...p.review,status:'done',verdict:decision,manual:{decision,comment,decidedAt:p.updatedAt}})
 })
 return {ok:true,review}
}
export async function review({id,mode,controller},phase){
 const p=getProject(id)
 if(!p.scriptMd.trim()&&!(p.useCsv&&p.csv?.rows.length)&&!p.scenes.length)throw Error('缺少脚本、分镜或启用的 CSV')
 const {reviewer,generatedBy}=reviewerFor(p,mode,controller)
 phase(mode==='blind'?'跨模型盲审分镜':'生成模型自审分镜')
 const src=p.scriptSource, locked=Boolean(src?.analysisId)
 const fidelity=locked?{mode:src.mode,seconds:src.sourceDuration,memes:src.memes,
  ...(src.mode==='replace'||src.mode==='remix'?{visual:p.replicateSource?.visual,dialogue:p.replicateSource?.dialogue}:{})}:null
 const res=await request(locked?'review-fidelity':'review',{FIDELITY:fidelity,
  SCRIPT:p.scriptMd||'（无脚本正文）',SCENES_DATA:scenesData(p),CSV_DATA:locked?'无':csvData(p),SKILL_NOTES:locked?'无':skillContext(p).notes,
  MODE:mode==='blind'?'你是独立盲审，不知道生成模型身份。请结合脚本与分镜逐场审查。':'你是原生成模型，按规则自检脚本与分镜。'},reviewer.controller)
 const parsed=extractJson(res.text)
 const scoresRaw=parsed?.scores||{}
 const verdict=parsed?.verdict
 const rawIssues=Array.isArray(parsed?.issues)?parsed.issues:[]
 const suggestions=Array.isArray(parsed?.suggestions)?parsed.suggestions.map(x=>String(x??'').trim()).filter(Boolean):[]
 const summary=String(parsed?.summary??'').trim()
 if(!verdicts.includes(verdict))throw Error('审核结果 verdict 无效：'+verdict)
 const labels=locked?{...dimensions,hook:'开头还原',logic:'动作因果',pacing:'原片节奏',memeFit:'改动范围'}:undefined
 const scores={}
 let sum=0
 for(const [k,cn] of Object.entries(labels||dimensions)){
  const raw=scoresRaw[k]??scoresRaw[cn]
  const scoreVal=typeof raw==='object'&&raw!==null?Number(raw.score??raw.value):Number(raw)
  if(!Number.isFinite(scoreVal)||scoreVal<0||scoreVal>10)throw Error('审核评分无效 '+k)
  const reason=typeof raw==='object'&&raw!==null?String(raw.reason??raw.note??''):''
  scores[k]={score:scoreVal,reason}
  sum+=scoreVal
 }
 const total=Math.round(sum*100/60)
 const issues=normalizeIssues(rawIssues,p.scenes)
 return change(id,q=>{
  const reviewInput=x=>JSON.stringify([x.scriptMd,x.brief,x.style,x.scenes,x.scriptSource,x.replicateSource,x.skills,csvData(x),x.reviewMode,x.review])
  if(reviewInput(q)!==reviewInput(p))throw Error('审核期间脚本、分镜或审核状态已变化，请重新审核')
  record(q,{mode,labels,status:'done',reviewer:{...reviewer,model:res.model},generatedBy,scores,total,verdict,issues,suggestions,summary,createdAt:q.updatedAt})
 }).review
}
