import path from 'node:path'
import fs from 'node:fs'
import {setupStatus} from './provider.mjs'
import {getAiConfig} from './ai-controller.mjs'
import {STUDIO_MODELS,normalizePackaging,normalizePipeline,normalizeRoughcut} from './studio-store.mjs'
import {skillsView,skillContext} from './studio-skills.mjs'
import {reviewerFor} from './studio-review.mjs'
import {musicOf} from './studio-music.mjs'
import {detectFfmpeg,listCandidateVideos,listDiskRoughcutVersions,usableTake,cutKey} from './studio-roughcut.mjs'
import {listDiskPackagedVersions} from './studio-package.mjs'

const MUSIC_MODE_LABEL={original:'本地配乐',external:'本地曲库',theme:'主题配乐'}

function outputs(p){
 const dir=path.join(p.dirPath,'项目生成')
 return fs.existsSync(dir)?fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(x=>x.isFile()).map(x=>path.relative(p.dirPath,path.join(x.parentPath,x.name)).replaceAll('\\','/')):[]
}
function roughcutVersionsOf(p){
 const rc=normalizeRoughcut(p.roughcut)
 const byVer=new Map()
 for(const v of rc.versions){
  const abs=path.resolve(p.dirPath,v.file||'')
  if(v.file&&fs.existsSync(abs))byVer.set(Number(v.version),v)
 }
 for(const d of listDiskRoughcutVersions(p)){
  if(!byVer.has(d.version))byVer.set(d.version,d)
 }
 return [...byVer.values()].sort((a,b)=>Number(b.version)-Number(a.version))
}
function packagedVersionsOf(p){
 const pk=normalizePackaging(p.packaging)
 const byVer=new Map()
 for(const v of pk.versions){
  const abs=path.resolve(p.dirPath,v.file||'')
  if(v.file&&fs.existsSync(abs))byVer.set(Number(v.version),v)
 }
 for(const d of listDiskPackagedVersions(p)){
  if(!byVer.has(d.version))byVer.set(d.version,d)
 }
 return [...byVer.values()].sort((a,b)=>Number(b.version)-Number(a.version))
}
const ready=p=>p.scenes.filter(s=>s.promptStatus==='ready'&&s.promptText?.trim()).length
const input=p=>!!(p.scriptMd.trim()||p.useCsv&&p.csv?.rows.length)

function currentVideos(p){
 const candidates=listCandidateVideos(p)
 return p.recipe?candidates.filter(c=>c.sourceKind==='task'&&!c.stale):candidates
}
function currentCuts(p){
 const history=roughcutVersionsOf(p)
 if(!p.recipe||!history.length)return history
 try{
  const k=cutKey(p)
  return history.filter(v=>v.cutKey===k)
 }catch{return []}
}
export function workflow(p){
 const nodes=[],edges=[],skills=skillsView(p),rows=p.csv?.rows.length||0,n=p.scenes.length
 const pipe=normalizePipeline(p.pipeline)
 const done=p.tasks.filter(t=>p.recipe?usableTake(p,t):t.status==='completed'),busy=p.tasks.filter(t=>['queued','processing','submitting','running'].includes(t.status))
 const candidates=currentVideos(p)
 const haveAll=!p.recipe||(n>0&&new Set(done.map(t=>t.sceneId)).size===n)
 const rcVersions=haveAll?currentCuts(p):[]
 const files=outputs(p).length+done.filter(t=>t.resultFile).length+rcVersions.length
 const decision=p.review?.manual?.decision||p.review?.verdict
 const reviewMode=p.reviewMode||p.review?.mode||'self'
 const splitSource=p.useCsv&&rows?`CSV 建模 ${rows} 行`:'AI 直拆'
 const reviewSummary=reviewMode==='off'?'审核已关':(({pass:'审核通过',revise:'需修改',reject:'已拒绝'})[decision]||(p.review?'待人工':'未审'))
 const mu=musicOf(p)
 const muMode=MUSIC_MODE_LABEL[(mu.result?.mode||mu.mode)]||''
 const musicDone=['original','external'].includes(mu.mode)?!!mu.result&&mu.status==='done':mu.mode==='theme'?!!(mu.themeAnalysis||mu.result?.file):false

 function cpMeta(cpKey){
  if(!cpKey)return null
  const enabled=pipe.mode==='step'&&Boolean(pipe.checkpoints?.[cpKey])
  const waiting=pipe.status==='waiting-review'&&pipe.waitingAt===cpKey
  const returned=pipe.status==='returned'&&pipe.returnedFrom===cpKey
  return {key:cpKey,mode:pipe.mode,enabled,waiting,returned}
 }

 function node(id,title,kind,status,summary,config={},tab=id,cpKey=''){
  const prev=nodes.at(-1),deps=prev?[prev.id]:[]
  const extra={
   source:[{label:'项目',value:p.title}],
   script:[{label:'技能',value:skills.detectedType.label+' · '+skills.enabled.length+' 项'},{label:'模式',value:pipe.mode==='auto'?'自动模式':'分步审核'}],
   design:[{label:'输入源',value:splitSource},{label:'参考/生图',value:p.refs.length+' 参考 · '+p.images.length+' 图'},{label:'审核',value:reviewSummary}],
   prompt:[{label:'片场数',value:n+' 场'},{label:'素材',value:p.refs.length+' 个'}],
   generate:[{label:'提示词',value:ready(p)+'/'+n+' 就绪'}],
   roughcut:[{label:'可用视频',value:candidates.length+' 段'},{label:'版本数',value:rcVersions.length+' 版'}],
   package:[{label:'配乐',value:mu.mode?(muMode||'已配'):'未配置'},{label:'产物文件',value:files+' 个'}]
  }
  if(prev)edges.push({from:prev.id,to:id})
  nodes.push({
   id,title,kind,order:nodes.length,status,summary,config,
   checkpoint:cpMeta(cpKey),
   inputs:[...(prev?.outputs||[]),...(extra[id]||[])],
   outputs:[{label:title,value:summary}],deps,tab
  })
 }

 // 6 步对齐拓扑：source → script → design(split) → prompt → generate(video) → roughcut → package(music/deliver)
 node('source','1. 来源 · 新建/导入','source','done',(p.replicateSource?'复刻':p.scriptSource?.type||'paste'),{jobId:p.scriptSource?.jobId},'new','')
 node('script','2. 脚本确认','script',p.scriptMd.trim()?'done':'pending',
  `${p.scriptMd.length} 字 · ${skills.enabled.length} 项 Skill`,
  {mode:pipe.mode,reviewMode,skills:skills.enabled.map(s=>s.skillId)},'script','script')
 node('design','3. 画面设计（分镜）','split',n?'done':input(p)?'pending':'blocked',
  `${n} 场 · ${splitSource} · ${reviewSummary}`,
  {...p.spec,useCsv:p.useCsv,csvRows:rows,reviewMode,refs:p.refs.length,images:p.images.length},'scenes','design')
 node('prompt','4a. 提示词','prompt',!n?'blocked':ready(p)===n?'done':'pending',
  `${ready(p)}/${n} 场提示词就绪`,p.spec,'prompts','prompt')
 node('generate','4b. 平台生成','video',haveAll&&(done.length||candidates.length)?'done':busy.length||ready(p)?'pending':'blocked',
  `${p.tasks.length} 个任务 · ${done.length} 完成 / ${busy.length} 进行中`,p.spec,'prompts','result')
 const latestRc=rcVersions[0]
 node('roughcut','5. 粗剪（无配乐/字幕/包装）','roughcut',
  rcVersions.length?'done':(candidates.length||done.length)?'pending':'blocked',
  latestRc?`v${latestRc.version} · ${latestRc.durationSec||0}s · ${latestRc.width||720}×${latestRc.height||1280}`:`待生成（${candidates.length} 段素材可用）`,
  {latestVersion:latestRc?.version||0,clipCount:(p.roughcut?.clips||[]).length,aspect:'9:16'},'roughcut','roughcut')
 node('package','6. 配乐与交付（包装）','deliverable',
  (pipe.status==='done'&&(!p.recipe||rcVersions.length))||(musicDone&&rcVersions.length)?'done':(rcVersions.length||files)?'pending':'blocked',
  `${rcVersions.length} 版粗剪 · ${mu.mode?(muMode+(mu.result?.title?' · '+mu.result.title:'')):'未配乐'} · ${files} 产物`,
  {musicMode:mu.mode||'',roughcutVersions:rcVersions.length,files},'deliver','package')

 return {
  nodes,edges,
  pipeline:{mode:pipe.mode,checkpoints:pipe.checkpoints,stage:pipe.stage,status:pipe.status,waitingAt:pipe.waitingAt},
  stats:{done:nodes.filter(n=>n.status==='done').length,total:nodes.length}
 }
}

const VALID_TARGETS=new Set(['all','design','split','review','prompt','generate','video','roughcut','package','music'])
function matchTarget(target,nodeId){
 if(target==='all')return true
 if(target===nodeId)return true
 if((target==='split'||target==='review')&&nodeId==='design')return true
 if(target==='video'&&nodeId==='generate')return true
 if(target==='music'&&nodeId==='package')return true
 return false
}

export function dryRun(p,target='all'){
 if(!VALID_TARGETS.has(target))throw Error('目标无效')
 const ai=getAiConfig(),blockers=[],warnings=[],model=STUDIO_MODELS.find(m=>m.id===p.spec.modelId)
 const pipe=normalizePipeline(p.pipeline)
 const rMode=p.reviewMode||p.review?.mode||'self'
 const manual=rMode==='manual'
 const reviewOff=rMode==='off'
 const ff=detectFfmpeg()
 const candidates=currentVideos(p)
 const rcVersions=currentCuts(p)

 const wf=workflow(p)
 const steps=wf.nodes.map(n=>{
  const requires=[]
  const active=matchTarget(target,n.id)&&['design','prompt','generate','roughcut','package'].includes(n.id)
  if(active){
   if(n.id==='design'){
    if(!input(p))requires.push('缺少脚本或已启用的 CSV')
    if(!ai.options.find(x=>x.id===ai.controller)?.available)requires.push('主控 AI 不可用：'+ai.controller)
    if(!reviewOff&&!manual){
     const revId=reviewerFor(p,rMode).reviewer.controller
     if(!ai.options.find(x=>x.id===revId)?.available)requires.push('审核控制器不可用：'+revId)
    }
    if(manual)warnings.push('当前审核模式为人工审核，不调用 AI 审核')
   }else if(n.id==='prompt'){
    if(!input(p))requires.push('缺少脚本或已启用的 CSV')
    if(!ai.options.find(x=>x.id===ai.controller)?.available)requires.push('主控 AI 不可用：'+ai.controller)
    if(!p.scenes.length&&target!=='all')requires.push('无片场，请先完成画面设计拆片场')
    if(!model)requires.push('未知视频模型')
    for(const s of p.scenes)if(s.durationSec>model?.maxDuration)requires.push('片场 '+s.index+' 超过模型上限 '+model.maxDuration+' 秒')
   }else if(n.id==='generate'){
    if(!model)requires.push('未知视频模型')
    const role=setupStatus().find(r=>r.id===model?.id)
     if(role&&!role.ready)requires.push(role.label+'：'+role.reason)
     if(target!=='all'&&!ready(p)&&!candidates.length)requires.push('还没有就绪提示词或成片，无法提交平台')
   }else if(n.id==='roughcut'){
    if(!ff.ok)requires.push(ff.error)
    if(target!=='all'&&!candidates.length)requires.push('还没有可用视频素材，请先取回平台成片')
   }else if(n.id==='package'){
    const mu=musicOf(p)
    if(target==='music'){
     if(!mu.mode)requires.push('未选择配乐模式')
     else if(mu.mode==='theme'&&!String(mu.config?.theme||'').trim()&&!mu.themeAnalysis)requires.push('专项配乐缺少主题曲/主题')
    }else if(!mu.mode){
     warnings.push('尚未配置配乐模式（包装交付将保留纯粗剪，可随时在「配乐工坊」补配乐）')
    }
    if(mu.mode==='external'&&!mu.result&&!mu.searchResults.length)warnings.push('本地曲库尚未选曲，可在配乐工坊检索或上传')
   }
   blockers.push(...requires)
  }
  const cpLabel=n.checkpoint?(n.checkpoint.enabled?'[停关审核]':'[自动跳过]'):''
  const notes=[n.summary,cpLabel].filter(Boolean).join(' ')
  return {node:n.id,title:n.title,willRun:active&&!requires.length,requires,notes}
 })

 if(matchTarget(target,'design')&&p.useCsv&&model&&p.csv?.rows.some(r=>Number(r.durationSec)>model.maxDuration))warnings.push('CSV 单行超出模型上限，拆分时需分场')
 if(p.useCsv&&!p.csv?.rows.length)warnings.push('CSV 已启用但没有数据')
 if(!p.review&&!reviewOff)warnings.push('尚未审核，将按 '+(rMode==='blind'?'盲审':rMode==='manual'?'人工审核':'自审')+' 运行（结果仅作停关参考）')
 if(!reviewOff&&['reject','revise'].includes(p.review?.verdict||p.review?.manual?.decision))warnings.push('最近审核结论未通过，建议核对问题后再放行')
 if(ready(p)<p.scenes.length)warnings.push('有 '+(p.scenes.length-ready(p))+' 场提示词未就绪')
 if(!rcVersions.length&&candidates.length)warnings.push('已有 '+candidates.length+' 段视频素材，可直接生成 9:16 粗剪')

 const config={
  controller:ai.controller,
  skills:skillContext(p).ids,
  modelId:p.spec.modelId,
  imageSettings:p.imageSettings,
  aspect:p.spec.aspect,
  resolution:p.spec.resolution,
  musicMode:musicOf(p).mode,
  pipelineMode:pipe.mode,
  checkpoints:pipe.checkpoints,
  ffmpegOk:ff.ok
 }
 const estimatedAiCalls=steps.reduce((sum,s)=>{
  if(!s.willRun)return sum
  if(s.node==='prompt')return sum+Math.max(1,p.scenes.length||3)
  if(s.node==='design')return sum+(reviewOff||manual?1:2)
  return sum
 },0)
 return {ok:!blockers.length,blockers:[...new Set(blockers)],warnings,steps,config,estimatedAiCalls}
}

export function detail(p){
 for(const s of p.scenes){
  s.refs=s.refIds||[]
  s.prompt=s.promptText
  s.artifacts={promptFile:s.promptFile,refs:s.refs,stickman:p.stickman[s.id]||[],videoTasks:p.tasks.filter(t=>t.sceneId===s.id).map(t=>t.id)}
 }
 for(const r of p.refs)r.relPath??=r.relFile
 const rcVersions=roughcutVersionsOf(p)
 const pkVersions=packagedVersionsOf(p)
 p.pipeline=normalizePipeline(p.pipeline)
 p.roughcut=normalizeRoughcut({...normalizeRoughcut(p.roughcut),versions:rcVersions,latestVersion:rcVersions[0]?.version||0})
 p.packaging=normalizePackaging({...normalizePackaging(p.packaging),versions:pkVersions,latestVersion:pkVersions[0]?.version||0})
 p.artifacts={scenes:p.scenes.length,prompts:ready(p),refs:p.refs.length,images:p.images.length,tasks:p.tasks.length,roughcut:rcVersions.length,packaged:pkVersions.length}
 return p
}

export function artifacts(p){
 const groups=[]
 function group(id,title,items){groups.push({id,title,count:items.length,items})}
 function link(file){
  if(!file)return {}
  if(/^https?:\/\//i.test(file)||file.startsWith('/api/studio/media?'))return {url:file}
  const relPath=path.relative(p.dirPath,path.resolve(p.dirPath,file)).replaceAll('\\','/')
  if(relPath.startsWith('..')||path.isAbsolute(relPath))return {}
  return {file,relPath,url:'/api/studio/media?project='+p.id+'&file='+encodeURIComponent(relPath)}
 }
 const doc=(label,snippet,ext='md')=>({kind:'file',label,snippet:snippet?.slice(0,240),...link('文稿素材/'+label+'.'+ext)})
 group('script','脚本',p.scriptMd?[doc('脚本',p.scriptMd)]:[])
 group('replicate','复刻模板',p.replicate?[doc('复刻模板',p.replicate.template.sourceSummary)]:[])
 group('csv','脚本模型',p.csv?[doc('脚本模型',p.csv.rows.length+' 行','csv')]:[])
 group('scenes','分镜',p.scenes.map(s=>({kind:'scene',label:s.title,sceneId:s.id,meta:{durationSec:s.durationSec},snippet:s.summary})))
 group('prompts','提示词',p.scenes.map(s=>({kind:'prompt',label:s.title+(s.promptText?'':' · 未生成'),sceneId:s.id,snippet:s.promptText?.slice(0,240),...link(s.promptFile)})))
 group('refs','参考素材',p.refs.map(r=>{
  const sceneIds=p.scenes.filter(s=>s.refIds.includes(r.id)).map(s=>s.id)
  return {kind:'ref',id:r.id,label:r.name,sceneId:sceneIds[0],meta:{kind:r.kind,sceneIds},...link(r.relPath||r.relFile||r.url)}
 }))
 group('images','生成图片',p.images.map(i=>({...i,kind:'image',label:i.file,...link(i.relPath)})))
 group('stickman','火柴人',Object.entries(p.stickman).flatMap(([sceneId,rows])=>rows.map(r=>({...r,kind:'svg',sceneId,url:r.viewUrl}))))
 group('review','审核',p.review?[{kind:'text',label:'审核意见',meta:p.review,snippet:p.review.summary||p.review.manual?.comment,...(p.review.status==='done'?link('文稿素材/审核意见.md'):{})}]:[])
 group('videos','平台视频',p.tasks.map(t=>{
  const media=link(t.resultFile||t.resultUrl||t.remoteUrl)
  return {...t,kind:'video',label:(t.sceneTitle||t.sceneId)+' · '+(p.recipe&&t.status==='completed'&&!usableTake(p,t)?'历史结果，不复用':t.status),createdAt:t.createdAt||t.submittedAt,...media,resultUrl:media.url}
 }))
 const rcVersions=roughcutVersionsOf(p)
 group('roughcut','粗剪版本',rcVersions.map(v=>{
  const media=link(v.file)
  return {
   ...v,
   kind:'video',
   status:'ready',
   label:`粗剪 v${v.version}（${v.durationSec||0}s · ${v.width||720}×${v.height||1280}）`,
   meta:v.note||'9:16 纯粗剪（无配乐、无字幕、无包装）',
   ...media,
   resultUrl:media.url
  }
 }))
 const pkVersions=packagedVersionsOf(p)
 group('final','成片交付',pkVersions.map(v=>{
  const media=link(v.file)
  return {
   ...v,
   kind:'video',
   status:'ready',
   label:`成片 v${v.version}（${v.durationSec||0}s · ${v.width||720}×${v.height||1280}）`,
   meta:v.note||'9:16 包装成片（含配乐、字幕与品牌包装）',
   ...media,
   resultUrl:media.url
  }
 }))
 const mu=musicOf(p),musicItems=[]
 if(mu.result?.relPath)musicItems.push({...mu.result,kind:'audio',label:'配乐 · '+(mu.result.title||'成品')})
 if(mu.themeAnalysis)musicItems.push({kind:'file',label:'配乐主题分析',snippet:mu.themeAnalysis.slice(0,240),...link('文稿素材/配乐主题.md')})
 group('music','配乐',musicItems)
 group('files','项目生成',outputs(p).map(file=>({kind:'file',label:path.basename(file),...link(file)})))
 return {groups}
}
