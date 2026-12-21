import {recipeDoc,recipeKey,visualDirection} from './studio-confirmation.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomBytes,randomUUID} from 'node:crypto'
import {PLATFORM_MODELS} from './studio-platform.mjs'

export const STUDIO_MODELS=PLATFORM_MODELS
const data=fileURLToPath(new URL('../data/',import.meta.url))
const db=path.join(data,'studio')
export const jobDir=path.join(db,'ai-jobs')
const indexFile=path.join(db,'projects.json'),configFile=path.join(db,'config.json')
const defaults={rootDir:path.join(data,'projects'),defaultSpec:{modelId:STUDIO_MODELS[0].id,aspect:'9:16',resolution:'720p'}}
const ratios=['9:16','16:9','1:1','4:3','3:4','21:9'],resolutions=['480p','720p','1080p']
const refDirs={image:'图片素材/参考图',audio:'音频素材',video:'视频素材/参考动作'}
const dirs=[...Object.values(refDirs),'视频素材/生成','文稿素材/提示词','文稿素材/粗剪','文稿素材/包装','项目生成','项目序列']
export const CHECKPOINT_KEYS=['script','design','prompt','result','roughcut','package']
export const DEFAULT_CHECKPOINTS={script:true,design:true,prompt:true,result:true,roughcut:true,package:true}
export function normalizeCheckpoints(raw){
 const src=raw&&typeof raw==='object'?raw:{}
 const out={}
 for(const k of CHECKPOINT_KEYS)out[k]=k in src?Boolean(src[k]):true
 return out
}
export function normalizePipeline(raw){
 const base={
  mode:'step',
  checkpoints:{...DEFAULT_CHECKPOINTS},
  stage:'idle',
  status:'idle',
  waitingAt:'',
  stepDetail:'',
  returnNotes:'',
  returnIssues:[],
  returnedFrom:'',
  autoConfirmed:false,
  jobId:'',
  action:'',
  error:'',
  updatedAt:null
 }
 if(!raw||typeof raw!=='object')return base
 const mode=raw.mode==='auto'?'auto':'step'
 const rawStatus=String(raw.status||'idle')
 const status=rawStatus==='waiting_review'?'waiting-review':rawStatus
 return {
  ...base,
  ...raw,
  mode,
  checkpoints:normalizeCheckpoints(raw.checkpoints),
  stage:String(raw.stage||'idle'),
  status,
  waitingAt:String(raw.waitingAt||''),
  stepDetail:String(raw.stepDetail||''),
  returnNotes:String(raw.returnNotes||''),
  returnIssues:Array.isArray(raw.returnIssues)?raw.returnIssues:[],
  returnedFrom:String(raw.returnedFrom||''),
  autoConfirmed:Boolean(raw.autoConfirmed),
  jobId:String(raw.jobId||''),
  action:String(raw.action||''),
  error:String(raw.error||''),
  updatedAt:raw.updatedAt||null
 }
}
export function defaultRoughcut(){
 return {clips:[],versions:[],latestVersion:0,updatedAt:null}
}
export function normalizeRoughcut(raw){
 if(!raw||typeof raw!=='object')return defaultRoughcut()
 return {
  clips:Array.isArray(raw.clips)?raw.clips:[],
  versions:Array.isArray(raw.versions)?raw.versions:[],
  latestVersion:Number.isFinite(Number(raw.latestVersion))?Number(raw.latestVersion):0,
  updatedAt:raw.updatedAt||null
 }
}
export function defaultPackaging(){
 return {versions:[],latestVersion:0,updatedAt:null}
}
export function defaultChecklist(){
 return {
  mute05sRecognize:{checked:false,note:''},
  cutToBloomCausal:{checked:false,note:''},
  motionRefBound:{checked:false,note:''},
  originalAudioFirst:{checked:false,note:''},
  logoCleanNoDup:{checked:false,note:''},
  updatedAt:null
 }
}
export function normalizeChecklist(raw){
 const base=defaultChecklist()
 if(!raw||typeof raw!=='object')return base
 const out={...base}
 for(const k of ['mute05sRecognize','cutToBloomCausal','motionRefBound','originalAudioFirst','logoCleanNoDup']){
  const v=raw[k]
  if(v&&typeof v==='object')out[k]={checked:Boolean(v.checked),note:String(v.note||'')}
  else if(typeof v==='boolean')out[k]={checked:v,note:''}
 }
 out.updatedAt=raw.updatedAt||null
 return out
}
export function normalizePackaging(raw){
 if(!raw||typeof raw!=='object')return defaultPackaging()
 return {
  versions:Array.isArray(raw.versions)?raw.versions:[],
  latestVersion:Number.isFinite(Number(raw.latestVersion))?Number(raw.latestVersion):0,
  updatedAt:raw.updatedAt||null
 }
}
const now=()=>new Date().toISOString()
const str=v=>String(v??'')
const read=(file,fallback)=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')):fallback
const json=v=>JSON.stringify(v,null,2)+'\n'
export function write(file,body){
 const tmp=file+'.'+randomUUID()+'.tmp'
 fs.writeFileSync(tmp,body,{flag:'wx'})
 fs.renameSync(tmp,file)
}
function locked(fn){
 fs.mkdirSync(db,{recursive:true})
 const lock=path.join(db,'.lock'),start=Date.now(),wait=new Int32Array(new SharedArrayBuffer(4))
 let fd
 while(fd===undefined){
  try{fd=fs.openSync(lock,'wx')}
  catch(e){
   if(e.code!=='EEXIST')throw e
   const stat=fs.statSync(lock,{throwIfNoEntry:false})
   if(stat&&Date.now()-stat.mtimeMs>120000){
    const pid=Number(fs.readFileSync(lock,'utf8'))
    let alive=false
    if(pid>0)try{process.kill(pid,0);alive=true}catch(e){alive=e.code!=='ESRCH'}
    if(!alive){try{fs.unlinkSync(lock)}catch(e){if(e.code!=='ENOENT')throw e};continue}
   }
   if(Date.now()-start>8000)throw Error('制作台写锁超时')
   Atomics.wait(wait,0,0,35)
  }
 }
 try{
  fs.writeFileSync(fd,String(process.pid))
  if(!fs.existsSync(configFile))write(configFile,json(defaults))
  return fn()
 }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
function specOf(base,patch={}){
 const {modelId,aspect,resolution,duration}={...base,...patch}
 if(!STUDIO_MODELS.some(m=>m.id===modelId)||!ratios.includes(aspect)||!resolutions.includes(resolution))throw Error('模型、画幅或分辨率无效')
 return {modelId,aspect,resolution,...(+duration>0?{duration:+duration}:{})}
}
const imageChannels=[{id:'platform',label:'自配图像服务',desc:'在模型设置里配置图像生成接口'}]
const imageModels={platform:[{id:'image',label:'图像生成'}]}
const defaultImage={channel:'platform',modelId:'image'}
export function imageOptions(base=defaultImage,patch={}){
 const channel=patch.channel||base.channel
 const models=Object.hasOwn(imageModels,channel)&&imageModels[channel]
 const modelId=patch.modelId||(base.channel===channel?base.modelId:models?.[0]?.id)
 if(!models||!models.some(m=>m.id===modelId))throw Error('图片渠道或模型无效')
 return {channel,modelId}
}
function v2(){
 return {style:'story',imageSettings:{...defaultImage},useCsv:false,csv:null,skills:null,review:null,reviewMode:'self',checklist:defaultChecklist(),pipeline:normalizePipeline(null),roughcut:defaultRoughcut(),packaging:defaultPackaging(),stickman:{},images:[],replicate:null,music:null}
}
export function getConfig(){
 const cfg=read(configFile,defaults)
 return {imageChannels,imageModels,defaultImage,rootDir:path.resolve(defaults.rootDir),defaultSpec:specOf(defaults.defaultSpec,cfg.defaultSpec),models:STUDIO_MODELS,ratios,resolutions}
}
function find(rows,id,name){
 const row=rows.find(r=>r.id===id)
 if(!row)throw Error(name+'不存在：'+id)
 return row
}
const projects=()=>read(indexFile,[])
const ready=p=>p.scenes.filter(s=>s.promptStatus==='ready').length
export function getProject(id){
 const raw={...v2(),...find(projects(),id,'项目')}
 raw.style=raw.style==='showcase'?'showcase':'story'
 raw.checklist=normalizeChecklist(raw.checklist)
 raw.pipeline=normalizePipeline(raw.pipeline)
 raw.roughcut=normalizeRoughcut(raw.roughcut)
 raw.packaging=normalizePackaging(raw.packaging)
 return raw
}
export function listProjects(){
 return projects().map(p=>{
  const {id,title,dirName,dirPath,date,updatedAt,spec,scriptSource}=p
  const rc=normalizeRoughcut(p.roughcut)
  const pk=normalizePackaging(p.packaging)
  return {id,title,style:p.style==='showcase'?'showcase':'story',dirName,dirPath,date,updatedAt,spec,scriptSource,imageSettings:p.imageSettings||defaultImage,review:p.review,reviewMode:p.reviewMode||p.review?.mode||'self',checklist:normalizeChecklist(p.checklist),pipeline:normalizePipeline(p.pipeline),roughcutCount:rc.versions.length,packagedCount:pk.versions.length,sceneCount:p.scenes.length,promptReadyCount:ready(p),
   taskCount:p.tasks.length,runningTasks:p.tasks.filter(t=>['processing','queued','submitting'].includes(t.status)).length}
 }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
}
function docs(p,scriptChanged=false){
 if(p.recipe)write(path.join(p.dirPath,'文稿素材','制作单.json'),recipeDoc(p))
 const file=name=>path.join(p.dirPath,'文稿素材',name+'.md')
 const {aspect,resolution,modelId}=p.spec
 const lines=['# '+p.title+'｜分镜','', [modelId,aspect,resolution].join(' ｜ '),'']
 if(!p.scenes.length)lines.push('待拆分片场。')
 for(const s of p.scenes){
  lines.push('## 片场 '+s.index+'｜'+s.title+'（'+s.timeStart+'–'+s.timeEnd+' s）','')
  for(const [label,value] of [['画面/动作',s.summary],['动作',s.action],['台词/字幕',s.dialogue],['音效',s.sfx],['镜头',s.camera],['画面文字',s.onScreenText],
    ['硬约束',s.constraints],['参考素材',s.refIds.join('、')],['提示词状态',s.promptStatus],['提示词文件',s.promptFile]]){
   lines.push('- '+label+'：'+(value||'—'))
  }
  lines.push('','---','')
 }
 const counts=new Map()
 for(const t of p.tasks)counts.set(t.status,(counts.get(t.status)||0)+1)
 const rcVersions=p.roughcut?.versions?.length||0
 const stage=rcVersions?'⑤粗剪':p.tasks.length?'④生成':p.scenes.some(s=>s.promptText)?'④提示词':p.scenes.length?'③画面设计':'②脚本'
 if(scriptChanged||!fs.existsSync(file('脚本')))write(file('脚本'),p.scriptMd||'# 脚本\n\n待填写脚本。\n')
 const log=path.join(p.dirPath,'_工作日志.md')
 if(!fs.existsSync(log))write(log,'# '+p.title+'\n\n创建日期：'+p.date+'\n\n## 待办\n- [ ] 核对脚本与分镜\n')
 write(file('分镜'),lines.join('\n')+'\n')
 write(file('进度'),['# '+p.title+'｜进度','','- 当前阶段：'+stage,'- 片场数：'+p.scenes.length,'- 已就绪提示词：'+ready(p),
  '- 粗剪版本数：'+rcVersions,'- 任务状态：'+([...counts].map(([k,v])=>k+' '+v).join('，')||'无'),'- 最近更新：'+p.updatedAt,''].join('\n'))
}
export function writeProjectDocs(project){return locked(()=>docs(getProject(project.id)))}
export function change(id,fn){
 return locked(()=>{
  const rows=projects(),p=find(rows,id,'项目'),before=p.scriptMd
  Object.assign(p,{...v2(),...p})
  const previousRevision=p.updatedAt
  const beforeKey=p.recipe&&recipeKey(p)
  const visual=p.recipe&&JSON.stringify([p.brief,p.scriptMd,p.style,p.spec,visualDirection(p)])
  p.updatedAt=new Date(Math.max(Date.now(),(Date.parse(previousRevision)||0)+1)).toISOString()
  fn(p,previousRevision)
  if(p.recipe&&recipeKey(p)!==beforeKey){
   if(p.recipeApproval?.key!==recipeKey(p))p.recipeApproval=null
   p.pipeline.autoConfirmed=false
   if(visual!==JSON.stringify([p.brief,p.scriptMd,p.style,p.spec,visualDirection(p)]))for(const sc of p.scenes)if(sc.promptText)sc.promptStatus='draft'
  }
  docs(p,p.scriptMd!==before)
  write(indexFile,json(rows))
  return p
 })
}
const illegal=/[\\/:*?"<>|\x00-\x1f]/g
function today(){
 const d=new Date()
 return [d.getFullYear()%100,d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,'0')).join('.')
}
export function mediaKind(file){
 if(/\.(mp4|mov|avi|webm|mkv|m4v|mpeg|mpg|flv)$/i.test(file))return 'video'
 if(/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file))return 'image'
 throw Error('请使用本地视频或图片文件')
}
export function createProject({dirName,date,title,style,brief,scriptMd,scriptSource,spec,replicateSource,rootDir,recipe}){
 dirName=str(dirName).trim()
 date=date||today()
 if(!dirName||dirName.match(illegal)||dirName.endsWith('.')||/^\d{2}\.\d{2}\.\d{2}-/.test(dirName))throw Error('项目目录名无效，请单独填写日期')
 if(!/^\d{2}\.\d{2}\.\d{2}$/.test(date))throw Error('日期格式应为 yy.MM.dd')
 return locked(()=>{
  const rows=projects(),cfg=getConfig(),createdAt=now()
  let baseRoot=cfg.rootDir
  if(rootDir&&String(rootDir).trim()){
   const repoRoot=cfg.rootDir
   const cand=path.resolve(String(rootDir).trim())
   const relRepo=path.relative(repoRoot,cand)
   const inRepo=relRepo===''||(!relRepo.startsWith('..')&&!path.isAbsolute(relRepo))
   if(!inRepo&&cand!==path.resolve(cfg.rootDir))throw Error('自定义项目根目录必须位于项目根目录内')
   baseRoot=cand
  }
  const name=date+'-'+dirName,dirPath=path.join(baseRoot,name)
  const projStyle=style==='showcase'?'showcase':'story'
  const p={...v2(),style:projStyle,replicateSource,recipe,id:'prj-'+randomBytes(4).toString('hex'),title:str(title).trim()||dirName,dirName:name,dirPath,date,createdAt,updatedAt:createdAt,
   brief:str(brief),scriptMd:str(scriptMd),scriptSource:scriptSource??{type:'paste',...(['showcase','story'].includes(style)?{style}:{}),jobId:null,modelLabel:'',memes:[],createdAt},
   spec:specOf(cfg.defaultSpec,spec),scenes:[],refs:[],tasks:[]}
  fs.mkdirSync(baseRoot,{recursive:true})
  try{fs.mkdirSync(dirPath)}catch(e){if(e.code==='EEXIST')throw Error('目录已存在：'+dirPath);throw e}
  for(const d of dirs)fs.mkdirSync(path.join(dirPath,d),{recursive:true})
  if(replicateSource?.kind==='path'&&fs.statSync(replicateSource.path,{throwIfNoEntry:false})?.isFile()){
   const file=replicateSource.path,kind=mediaKind(file)
   fs.copyFileSync(file,path.join(dirPath,refDirs[kind],'复刻源-'+path.basename(file)),fs.constants.COPYFILE_EXCL)
  }
  docs(p,true)
  write(indexFile,json([...rows,p]))
  return p
 })
}
export function deleteProject(id){
 return locked(()=>{
  const rows=projects()
  find(rows,id,'项目')
  write(indexFile,json(rows.filter(p=>p.id!==id)))
  return {ok:true}
 })
}
function safePromptRel(rawFile,index){
 const raw=str(rawFile).trim()
 if(!raw)return promptPath(index)
 const norm=raw.replace(/\//g,'\\').replace(/^\\+/,'')
 if(path.isAbsolute(norm)||norm.split('\\').includes('..')||/[*?<>|"\x00-\x1f]/.test(norm))return promptPath(index)
 if(!norm.includes('\\'))return '文稿素材\\提示词\\'+norm
 return norm
}
function normalize(s,i){
 const index=i+1,scene={id:str(s.id).trim()||'sc-'+index,index}
 for(const k of ['title','summary','action','dialogue','sfx','camera','onScreenText','constraints','promptText'])scene[k]=str(s[k])
 for(const k of ['timeStart','timeEnd','durationSec'])scene[k]=Number.isFinite(parseFloat(s[k]))?parseFloat(s[k]):0
 scene.refIds=Array.isArray(s.refIds)?[...new Set(s.refIds.map(str))]:[]
 if(!s.refIds&&Array.isArray(s.refs))scene.refIds=[...new Set(s.refs.map(str))]
 scene.refs=scene.refIds
 if(Array.isArray(s.skillsUsed))scene.skillsUsed=s.skillsUsed
 scene.promptStatus=['draft','ready'].includes(s.promptStatus)?s.promptStatus:scene.promptText.trim()?'ready':'draft'
 scene.promptFile=s.promptFile&&scene.promptText?safePromptRel(s.promptFile,index):''
 scene.promptSavedAt=scene.promptFile?s.promptSavedAt||null:null
 return scene
}
function unique(rows){
 if(!Array.isArray(rows)||new Set(rows.map(x=>x.id)).size!==rows.length)throw Error('列表无效或 ID 重复')
}
function promptPath(index,title=''){
 const suffix=str(title).replace(illegal,'').replace(/\s+/g,'-').replace(/[. ]+$/,'').slice(0,32)
 if(suffix&&suffix!=='片场'+index&&suffix!=='片场-'+index)return '文稿素材\\提示词\\片场'+index+'-'+suffix+'.txt'
 return '文稿素材\\提示词\\片场'+index+'.txt'
}
function saveText(p,s){
 const full=path.join(p.dirPath,s.promptFile)
 fs.mkdirSync(path.dirname(full),{recursive:true})
 write(full,s.promptText.trimEnd()+'\n')
}
export function updateProject(id,patch){
 return change(id,p=>{
  for(const k of ['title','brief','scriptMd'])if(Object.hasOwn(patch,k))p[k]=str(patch[k])
  if('style' in patch&&['story','showcase'].includes(patch.style))p.style=patch.style
  if('checklist' in patch&&patch.checklist&&typeof patch.checklist==='object'){
   p.checklist=normalizeChecklist({...normalizeChecklist(p.checklist),...patch.checklist,updatedAt:p.updatedAt})
  }
  if('useCsv' in patch)p.useCsv=Boolean(patch.useCsv)
  if('reviewMode' in patch&&['off','manual','blind','self'].includes(patch.reviewMode))p.reviewMode=patch.reviewMode
  if('pipeline' in patch){
   if(patch.pipeline===null){
    p.pipeline=normalizePipeline({updatedAt:p.updatedAt})
   }else if(patch.pipeline&&typeof patch.pipeline==='object'){
    const prev=normalizePipeline(p.pipeline)
    const nextCp=patch.pipeline.checkpoints?normalizeCheckpoints({...prev.checkpoints,...patch.pipeline.checkpoints}):prev.checkpoints
    p.pipeline=normalizePipeline({...prev,...patch.pipeline,checkpoints:nextCp,updatedAt:p.updatedAt})
   }
  }
  if('roughcut' in patch&&patch.roughcut&&typeof patch.roughcut==='object'){
   p.roughcut=normalizeRoughcut({...normalizeRoughcut(p.roughcut),...patch.roughcut,updatedAt:p.updatedAt})
  }
  if('packaging' in patch&&patch.packaging&&typeof patch.packaging==='object'){
   p.packaging=normalizePackaging({...normalizePackaging(p.packaging),...patch.packaging,updatedAt:p.updatedAt})
  }
  if(patch.imageSettings)p.imageSettings=imageOptions(p.imageSettings,patch.imageSettings)
  if(patch.replaceScenes)p.stickman={}
  if(patch.lastSkills)p.lastSkills=patch.lastSkills
  if('spec' in patch)p.spec=specOf(p.spec,patch.spec)
  if('refs' in patch){
   unique(patch.refs)
   if(patch.refs.length>60)throw Error('最多 60 个参考素材')
   p.refs=patch.refs.map(r=>{
    if(!/^ref-\d+$/.test(r.id)||!Object.hasOwn(refDirs,r.kind))throw Error('参考素材 ID 或类型无效')
    const old=p.refs.find(x=>x.id===r.id)
    if(('file' in r&&r.file!==old?.file)||('relFile' in r&&r.relFile!==old?.relFile)||('relPath' in r&&r.relPath!==(old?.relPath??old?.relFile)))throw Error('请通过 addRef 导入文件')
    return {...old,...r}
   })
  }
  if('scenes' in patch){
   const scenes=patch.scenes.map((row,i)=>{
    const old=p.scenes.find(x=>x.id===row.id)
    const s={...row}
    if(s.prompt!==undefined&&(s.promptText===undefined||s.promptText===old?.promptText&&s.prompt!==old?.promptText))s.promptText=s.prompt
    if(Array.isArray(s.refs)&&JSON.stringify(s.refIds)===JSON.stringify(old?.refIds))s.refIds=s.refs
    return normalize(s,i)
   })
   unique(scenes)
   if(p.scriptSource?.analysisId){
    // Keep the approved prefix intact. A user may still append a separate ending.
    const locked=p.scenes.filter(s=>s.timeStart<p.scriptSource.sourceDuration-0.0005)
    if(scenes.slice(locked.length).some(s=>s.timeStart<p.scriptSource.sourceDuration-0.0005))throw Error('追加片场不能与原片时间轴重叠')
    if(patch.replaceScenes||locked.some((s,i)=>['id','timeStart','timeEnd','durationSec'].some(k=>s[k]!==scenes[i]?.[k])))throw Error('已采用原片时间轴，不能重排、删除或改写原片段的时间。请编辑分镜内容或重新分析原片。')
   }
   for(const s of scenes){
    const old=p.scenes.find(x=>x.id===s.id)
    if((p.recipe||patch.replaceScenes)&&old&&s.promptText===old.promptText&&s.promptText&&['title','summary','action','dialogue','sfx','camera','onScreenText','constraints','timeStart','timeEnd','durationSec','refIds'].some(k=>JSON.stringify(old[k])!==JSON.stringify(s[k])))s.promptStatus='draft'
    if(s.promptFile&&(old?.promptFile!==s.promptFile||old?.promptText!==s.promptText))saveText(p,s)
   }
   p.scenes=scenes
  }
 })
}
export function saveScenePrompt(id,sceneId,promptText,skillsUsed){
 if(!str(promptText).trim())throw Error('提示词不能为空')
 let scene
 const project=change(id,p=>{
  scene=find(p.scenes,sceneId,'片场')
  const file=scene.promptFile?safePromptRel(scene.promptFile,scene.index):promptPath(scene.index)
  Object.assign(scene,{promptText:str(promptText).trim(),promptFile:file,promptSavedAt:p.updatedAt,promptStatus:'ready'})
  if(skillsUsed)scene.skillsUsed=p.lastSkills=skillsUsed
  saveText(p,scene)
 })
 return {project,scene}
}
export function appendScene(id,input={}){
 let scene
 const project=change(id,p=>{
  const index=p.scenes.length+1
  let scId='sc-'+index
  if(p.scenes.some(x=>x.id===scId))scId='sc-'+index+'-'+randomBytes(2).toString('hex')
  const title=str(input.title).trim()||('片场 '+index)
  const prevEnd=p.scenes.reduce((m,s)=>Math.max(m,Number(s.timeEnd)||0),0)
  const rawStart=input.startSec??input.timeStart
  const timeStart=Number.isFinite(parseFloat(rawStart))?parseFloat(rawStart):prevEnd
  if(p.scriptSource?.analysisId&&timeStart<p.scriptSource.sourceDuration-0.0005)throw Error('追加片场不能与原片时间轴重叠')
  const rawEnd=input.endSec??input.timeEnd
  const rawDur=input.durationSec
  const hasEnd=Number.isFinite(parseFloat(rawEnd))
  const hasDur=Number.isFinite(parseFloat(rawDur))
  let timeEnd,durationSec
  if(hasEnd&&hasDur){
   timeEnd=parseFloat(rawEnd)
   durationSec=Math.max(0,parseFloat(rawDur))
  }else if(hasEnd){
   timeEnd=parseFloat(rawEnd)
   durationSec=Math.max(0,Number((timeEnd-timeStart).toFixed(3)))
  }else if(hasDur){
   durationSec=Math.max(0,parseFloat(rawDur))
   timeEnd=Number((timeStart+durationSec).toFixed(3))
  }else{
   durationSec=5
   timeEnd=Number((timeStart+5).toFixed(3))
  }
  const refInput=Array.isArray(input.refIds)?input.refIds:(Array.isArray(input.refs)?input.refs:[])
  const refIds=[...new Set(refInput.map(str).filter(Boolean))]
  const promptText=str(input.prompt??input.promptText).trim()
  const rawPromptFile=str(input.promptFile).trim()
  let promptFile=''
  if(promptText||rawPromptFile){
   promptFile=rawPromptFile?safePromptRel(rawPromptFile,index):promptPath(index,title)
  }
  scene={
   id:scId,
   index,
   title,
   summary:str(input.summary),
   action:str(input.action),
   dialogue:str(input.dialogue),
   sfx:str(input.sfx),
   camera:str(input.camera),
   onScreenText:str(input.onScreenText),
   constraints:str(input.constraints),
   timeStart,
   timeEnd,
   durationSec,
   refIds,
   refs:refIds,
   promptText,
   promptStatus:promptText?'ready':'draft',
   promptFile:promptText?promptFile:'',
   promptSavedAt:promptText?p.updatedAt:null
  }
  if(promptText){
   saveText(p,scene)
  }
  p.scenes.push(scene)
 })
 return {project,scene}
}

function cleanName(name){
 const clean=str(name).replace(illegal,'_').trim().replace(/[. ]+$/,'')
 if(!clean||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean))throw Error('素材名称无效')
 return clean
}
export function addRef(id,{kind,name,dataBase64,filePath,note,motionType,sourcePath}){
 return change(id,p=>{
  if(!Object.hasOwn(refDirs,kind)||p.refs.length>=60)throw Error('参考类型无效或已达 60 个')
  if(!dataBase64&&(!filePath||!fs.statSync(filePath,{throwIfNoEntry:false})?.isFile()))throw Error('素材文件不存在')
  name=cleanName(name||path.basename(filePath||''))
  if(filePath&&!path.extname(name))name+=path.extname(filePath)
  const {name:stem,ext}=path.parse(name)
  let n=1,relFile,file
  do{
   relFile=refDirs[kind]+'/'+stem+(n===1?'':'-'+n)+ext
   file=path.join(p.dirPath,relFile)
   n++
  }while(fs.existsSync(file))
  const body=dataBase64?Buffer.from(dataBase64.replace(/^data:[^,]*;base64,/,''),'base64'):fs.readFileSync(filePath)
  if(!body.length)throw Error('素材为空')
  write(file,body)
  const next=1+Math.max(0,...p.refs.map(r=>Number(r.id.slice(4))))
  const item={id:'ref-'+next,kind,name:path.basename(file),file,relFile,relPath:relFile,note:str(note),url:'',uploadedAt:null,createdAt:p.updatedAt}
  if(motionType&&['skeleton','depth','video'].includes(motionType))item.motionType=motionType
  if(sourcePath)item.sourcePath=str(sourcePath)
  p.refs.push(item)
 })
}
export function updateRef(id,refId,patch){
 return change(id,p=>{
  const r=find(p.refs,refId,'素材')
  if('name' in patch)r.name=cleanName(patch.name)
  if('note' in patch)r.note=str(patch.note)
  if(/^https?:\/\//i.test(patch.url)){r.url=patch.url;r.uploadedAt=patch.uploadedAt||p.updatedAt}
 })
}
export function removeRef(id,refId){
 return change(id,p=>{
  find(p.refs,refId,'素材')
  p.refs=p.refs.filter(r=>r.id!==refId)
  for(const s of p.scenes)s.refs=s.refIds=s.refIds.filter(x=>x!==refId)
 })
}
export function listFiles(id){
 const {dirPath}=getProject(id),all=[]
 const groups=['图片素材','音频素材','视频素材','文稿素材','项目生成'].map(dir=>({dir,files:[]}))
 function scan(group,rel,depth){
  const base=path.join(dirPath,rel)
  if(!fs.lstatSync(base,{throwIfNoEntry:false})?.isDirectory())return
  for(const ent of fs.readdirSync(base,{withFileTypes:true})){
   const child=rel+'/'+ent.name
   if(ent.isDirectory()&&depth<2)scan(group,child,depth+1)
   if(!ent.isFile()||!/\.(csv|svg|png|jpe?g|gif|webp|bmp|avif|tiff?|heic|mp3|wav|m4a|aac|flac|ogg|opus|mp4|mov|mkv|webm|avi|m4v|txt|md|pdf|docx?|srt|ass|xlsx?|pptx?)$/i.test(ent.name))continue
   const stat=fs.statSync(path.join(dirPath,child),{throwIfNoEntry:false})
   if(stat)all.push({group,rel:child,name:ent.name,size:stat.size,mtime:stat.mtime.toISOString()})
  }
 }
 for(const g of groups)scan(g,g.dir,0)
 all.sort((a,b)=>b.mtime.localeCompare(a.mtime))
 for(const {group,...item} of all.slice(0,200))group.files.push(item)
 return {dirPath,groups}
}
const taskFields='status error resultFile remoteUrl finishedAt updatedAt log aiMessageId sessionId promptFile refs duration ratio resolution modelId submittedAt sceneTitle'.split(' ')
function mutateTask(id,taskId,patch,create){
 let task
 const project=change(id,p=>{
  task=p.tasks.find(t=>t.id===taskId)
  if(task&&create)throw Error('任务已存在')
  if(!task){
   if(!taskId||!patch.sceneId)throw Error('新任务需要 taskId 和 sceneId')
   const s=find(p.scenes,patch.sceneId,'片场')
   task={id:taskId,sceneId:s.id,sceneTitle:s.title,status:'queued',error:'',resultFile:'',remoteUrl:'',finishedAt:null,log:[],
    aiMessageId:null,sessionId:null,promptFile:s.promptFile,refs:[],duration:s.durationSec||-1,ratio:p.spec.aspect,
    resolution:p.spec.resolution,modelId:p.spec.modelId,submittedAt:p.updatedAt}
   if(p.recipe&&create)task.sceneKey=patch.sceneKey||''
   p.tasks.push(task)
  }
  task.updatedAt=p.updatedAt
  for(const k of taskFields)if(Object.hasOwn(patch,k))task[k]=patch[k]
  if(!['queued','submitting','processing','completed','failed'].includes(task.status)||!Array.isArray(task.log)||!Array.isArray(task.refs))throw Error('任务格式无效')
 })
 return {project,task}
}
export function addTask(id,task){return mutateTask(id,task.id,task,true)}
export function updateTask(id,taskId,patch){return mutateTask(id,taskId,patch,false)}
export function getTask(id,taskId){return find(getProject(id).tasks,taskId,'任务')}
