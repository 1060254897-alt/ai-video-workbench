import {fileURLToPath} from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {matchesScene,sceneKey} from './studio-confirmation.mjs'
import {spawn,spawnSync} from 'node:child_process'
import {change,getProject,normalizeRoughcut} from './studio-store.mjs'

const VIDEO_EXT=/\.(mp4|mov|mkv|webm|avi|m4v)$/i
const ROUGHCUT_DIR='文稿素材/粗剪'
let cachedFfmpeg=null

const repo = fileURLToPath(new URL('../', import.meta.url))
export const dataRoot = path.join(repo, 'data')

// Require a trusted, absolute PATH entry. Never search the working directory,
// a project upload, shell wrappers or a request-supplied executable path.
export function localTool(name){
 if(!['ffmpeg','ffprobe','python','python3'].includes(name))throw Error('不支持的工具')
 const exe=process.platform==='win32'?name+'.exe':name
 for(const entry of (process.env.PATH||'').split(path.delimiter)){
  if(!path.isAbsolute(entry)||/^[\\/]{2}/.test(entry))continue
  try{
   const file=path.join(entry,exe),real=fs.realpathSync(file)
   if(/^[\\/]{2}/.test(real)||path.dirname(real)===process.cwd()||inside(dataRoot,real))continue
   if(!fs.statSync(real).isFile())continue
   fs.accessSync(real,fs.constants.X_OK)
   return file
  }catch{}
 }
 return ''
}

function inside(base,file){
 const rel=path.relative(base,file)
 return rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel)
}

export function detectFfmpeg(fresh=false){
 if(cachedFfmpeg&&!fresh)return cachedFfmpeg
 const ffmpeg=localTool('ffmpeg')
 const ffprobe=localTool('ffprobe')
 const ok=Boolean(ffmpeg&&ffprobe)
 const missing=[]
 if(!ffmpeg)missing.push('ffmpeg')
 if(!ffprobe)missing.push('ffprobe')
 cachedFfmpeg={
  ok,
  ffmpeg,
  ffprobe,
  error:ok?'':`未在本机找到 ${missing.join(' / ')}（请安装并加入 PATH）`
 }
 return Object.freeze(cachedFfmpeg)
}

export function safeProjectPath(projectDir,relFile){
 if(!projectDir||typeof relFile!=='string'||!relFile.trim())throw Error('文件路径为空')
 for(const value of [projectDir,relFile]){
  if(/^[\\/]{2}|[\x00-\x1f]/.test(value)||value.replace(/^[a-z]:[\\/]/i,'').includes(':'))throw Error('只允许本地文件路径')
 }
 const base=path.resolve(projectDir)
 const full=path.resolve(base,relFile.replaceAll('\\','/'))
 if(full===base||!inside(base,full))throw Error('路径超出目录范围')
 // Check even when creating an output whose last components don't exist yet.
 const root=path.parse(full).root
 let current=root
 for(const part of full.slice(root.length).split(path.sep)){
  if(/[. ]$/.test(part)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(part))throw Error('不支持的文件名')
  current=path.join(current,part)
  const stat=fs.lstatSync(current,{throwIfNoEntry:false})
  if(!stat)break
  if(stat.isSymbolicLink()||(!stat.isDirectory()&&(!stat.isFile()||stat.nlink>1)))throw Error('不允许链接或设备文件')
 }
 return {full,rel:path.relative(base,full).replaceAll('\\','/')}
}

export function resourceDir(name){
 if(!/^[a-z][a-z0-9-]*$/.test(name))throw Error('资源类型无效')
 return safeProjectPath(dataRoot,'resources/'+name).full
}

// Pin the demuxer so an uploaded playlist cannot open additional inputs.
const formats={
 mp4:'mov',mov:'mov',m4v:'mov',m4a:'mov',mkv:'matroska',webm:'matroska',avi:'avi',
 mpg:'mpeg',mpeg:'mpeg',flv:'flv',mp3:'mp3',wav:'wav',ogg:'ogg',aac:'aac',flac:'flac',
 png:'png_pipe',jpg:'jpeg_pipe',jpeg:'jpeg_pipe',webp:'webp_pipe'
}
export function mediaInput(file){
 const format=formats[path.extname(file).slice(1).toLowerCase()]
 if(typeof format!=='string'||!path.isAbsolute(file))throw Error('媒体文件格式或路径无效')
 const {full}=safeProjectPath(path.dirname(file),file)
 if(!fs.statSync(full,{throwIfNoEntry:false})?.isFile())throw Error('本地媒体文件不存在')
 return ['-protocol_whitelist','file','-f',format,...(format==='mov'?['-enable_drefs','0']:[]),'-i',full]
}

export function probeVideo(absPath,ffprobeBin=''){
 const ff=detectFfmpeg()
 if(!ff.ffprobe)return null
 let input
 try{input=mediaInput(absPath)}catch{return null}
 const r=spawnSync(ff.ffprobe,[
  '-v','error',
  '-show_entries','format=duration,size:stream=codec_type,width,height,r_frame_rate',
  '-of','json',
  ...input
 ],{encoding:'utf8',windowsHide:true,timeout:15000})
 if(r.status!==0||!r.stdout)return null
 try{
  const parsed=JSON.parse(r.stdout)
  const streams=Array.isArray(parsed.streams)?parsed.streams:[]
  const vStream=streams.find(s=>s.codec_type==='video')||null
  const aStream=streams.find(s=>s.codec_type==='audio')||null
  const dur=Number(parsed.format?.duration)
  const size=Number(parsed.format?.size)
  return {
   durationSec:Number.isFinite(dur)&&dur>0?Number(dur.toFixed(3)):0,
   width:Number(vStream?.width)||0,
   height:Number(vStream?.height)||0,
   hasAudio:Boolean(aStream),
   sizeBytes:Number.isFinite(size)?size:(fs.statSync(absPath,{throwIfNoEntry:false})?.size||0)
  }
 }catch{
  return null
 }
}

function scanVideoDir(projectDir,relDir,out,depth=0){
 const abs=safeProjectPath(projectDir,relDir).full
 if(!fs.lstatSync(abs,{throwIfNoEntry:false})?.isDirectory())return
 for(const ent of fs.readdirSync(abs,{withFileTypes:true})){
  const childRel=(relDir+'/'+ent.name).replaceAll('\\','/')
  if(ent.isDirectory()&&depth<2){
   if(childRel===ROUGHCUT_DIR)continue
   scanVideoDir(projectDir,childRel,out,depth+1)
   continue
  }
  if(!ent.isFile()||!VIDEO_EXT.test(ent.name))continue
  const full=path.join(projectDir,childRel)
  const st=fs.statSync(full,{throwIfNoEntry:false})
  if(st)out.push({relFile:childRel,full,name:ent.name,sizeBytes:st.size,mtime:st.mtime.toISOString()})
 }
}

// Keep every historical file available for inspection, but never pick an old take
// merely because the scene number or the filename is the same.
export function usableTake(p,t){
 if(t.status!=='completed'||!t.resultFile||!matchesScene(p,t))return false
 try{
  const st=fs.statSync(safeProjectPath(p.dirPath,t.resultFile).full,{throwIfNoEntry:false})
  return Boolean(st?.isFile()&&st.size)
 }catch{return false}
}
export function cutKey(p,clips=p.roughcut.clips){
 const rows=clips.filter(c=>c.enabled!==false).map(c=>{
  const {full,rel}=safeProjectPath(p.dirPath,c.sourceFile)
  const st=fs.statSync(full,{throwIfNoEntry:false})
  return [c.sceneId,rel,c.inSec,c.outSec,st?.size,st?.mtimeMs]
 })
 return createHash('sha256').update(JSON.stringify([p.scenes.map(s=>sceneKey(p,s)),rows])).digest('hex')
}
export function checkCut(p,clips,requireAll=false){
 if(!p.recipe)return
 const byFile=new Map()
 for(const t of p.tasks)if(t.resultFile)byFile.set(safeProjectPath(p.dirPath,t.resultFile).rel.toLowerCase(),t)
 const covered=new Set()
 for(const c of clips){
  if(c.enabled===false)continue
  const t=byFile.get(safeProjectPath(p.dirPath,c.sourceFile).rel.toLowerCase())
  if(t&&!usableTake(p,t))throw Error('时间线仍在使用旧素材：'+c.sourceFile+'。请在粗剪中单独替换视频源，或按片场重置。')
  if(t)covered.add(t.sceneId)
 }
 if(requireAll){
  const missing=p.scenes.filter(s=>!covered.has(s.id)).map(s=>s.index)
  if(missing.length)throw Error('片场 '+missing.join('、')+' 尚无匹配当前内容的成片。已停止自动剪辑，请核对提示词、回执及时间线。')
 }
}
export function listCandidateVideos(project){
 const byRel=new Map()
 const sceneById=new Map((project.scenes||[]).map(s=>[s.id,s]))

 // 1. 已完成的任务成片
 const doneTasks=(project.tasks||[])
  .filter(t=>t.status==='completed'&&t.resultFile)
  .sort((a,b)=>String(b.finishedAt||b.submittedAt||'').localeCompare(String(a.finishedAt||a.submittedAt||'')))
 for(const t of doneTasks){
  try{
   const {full,rel}=safeProjectPath(project.dirPath,t.resultFile)
   if(!VIDEO_EXT.test(rel)||!fs.existsSync(full))continue
   const sc=sceneById.get(t.sceneId)
   const st=fs.statSync(full,{throwIfNoEntry:false})
   const stale=Boolean(project.recipe&&!usableTake(project,t))
   if(!byRel.has(rel)){
    byRel.set(rel,{
     relFile:rel,
     name:path.basename(rel),
     stale,label:(stale?'旧版 · 仅供回看 · ':'')+(sc?`片场 ${sc.index} · ${sc.title||sc.id} (${path.basename(rel)})`:`${t.sceneTitle||t.sceneId||'任务成片'} (${path.basename(rel)})`),
     sceneId:sc?.id||t.sceneId||'',
     sceneIndex:sc?.index||0,
     sceneTitle:sc?.title||t.sceneTitle||'',
     taskId:t.id,
     sourceKind:'task',
     sizeBytes:st?.size||0,
     mtime:st?.mtime?.toISOString()||t.finishedAt||''
    })
   }
  }catch{}
 }

 // 2. 项目视频目录扫描（视频素材/生成、视频素材/参考动作、项目生成）
 const scanned=[]
 for(const dir of ['视频素材/生成','视频素材/参考动作','项目生成']){
  scanVideoDir(project.dirPath,dir,scanned,0)
 }
 for(const f of scanned){
  if(byRel.has(f.relFile))continue
  const m=/片场(\d+)/.exec(f.name)
  const idx=m?Number(m[1]):0
  const sc=idx?(project.scenes||[]).find(s=>Number(s.index)===idx):null
  byRel.set(f.relFile,{
   relFile:f.relFile,
   name:f.name,
   label:sc?`片场 ${sc.index} · ${f.name}`:`本地视频 · ${f.name}`,
   sceneId:sc?.id||'',
   sceneIndex:sc?.index||idx||0,
   sceneTitle:sc?.title||'',
   taskId:'',
   sourceKind:f.relFile.startsWith('视频素材/生成/')?'generated':'local',
   sizeBytes:f.sizeBytes,
   mtime:f.mtime
  })
 }

 // 3. 项目参考素材里的视频
 for(const r of (project.refs||[])){
  if(r.kind!=='video')continue
  const relRaw=r.relPath||r.relFile||''
  if(!relRaw)continue
  try{
   const {full,rel}=safeProjectPath(project.dirPath,relRaw)
   if(!VIDEO_EXT.test(rel)||!fs.existsSync(full)||byRel.has(rel))continue
   const st=fs.statSync(full,{throwIfNoEntry:false})
   byRel.set(rel,{
    relFile:rel,
    name:r.name||path.basename(rel),
    label:`参考视频 · ${r.name||path.basename(rel)}`,
    sceneId:'',
    sceneIndex:0,
    sceneTitle:'',
    taskId:'',
    sourceKind:'ref',
    sizeBytes:st?.size||0,
    mtime:st?.mtime?.toISOString()||''
   })
  }catch{}
 }

 return [...byRel.values()].sort((a,b)=>{
  if(a.sceneIndex&&b.sceneIndex&&a.sceneIndex!==b.sceneIndex)return a.sceneIndex-b.sceneIndex
  if(a.sceneIndex&&!b.sceneIndex)return -1
  if(!a.sceneIndex&&b.sceneIndex)return 1
  return String(b.mtime||'').localeCompare(String(a.mtime||''))
 })
}

function makeClipFromCandidate(cand,scene,projectDir,ffprobeBin){
 const {full,rel}=safeProjectPath(projectDir,cand.relFile)
 const info=probeVideo(full,ffprobeBin)
 return {
  id:'clip-'+randomUUID().slice(0,8),
  sceneId:scene?.id||cand.sceneId||'',
  sceneIndex:scene?.index||cand.sceneIndex||0,
  sceneTitle:scene?.title||cand.sceneTitle||path.parse(rel).name,
  taskId:cand.taskId||'',
  sourceFile:rel,
  sourceKind:cand.sourceKind||'task',
  inSec:0,
  outSec:info?.durationSec||null,
  durationSec:info?.durationSec||0,
  width:info?.width||0,
  height:info?.height||0,
  hasAudio:Boolean(info?.hasAudio),
  enabled:true
 }
}

function csvVideoForScene(project,scene){
 const rows=project.csv?.rows||[]
 if(!rows.length)return null
 const row=rows.find((r,i)=>String(r.no||i+1)===String(scene.index)||String(r.scene||'').trim()===String(scene.title||'').trim())
 if(!row)return null
 const fields=[row.videoFile,row.video,row.refs,row.note].filter(Boolean).join(' ')
 const m=/([^\s,;，；"']+\.(?:mp4|mov|mkv|webm|avi|m4v))/i.exec(fields)
 if(!m)return null
 try{
  const {full,rel}=safeProjectPath(project.dirPath,m[1])
  if(fs.existsSync(full))return {relFile:rel,taskId:'',sourceKind:'csv',sceneId:scene.id,sceneIndex:scene.index,sceneTitle:scene.title}
 }catch{}
 return null
}

export function buildDefaultClips(project){
 const ff=detectFfmpeg()
 const candidates=listCandidateVideos(project)
 const scenes=[...(project.scenes||[])].sort((a,b)=>(Number(a.index)||0)-(Number(b.index)||0))
 const clips=[]

 if(scenes.length){
  for(const sc of scenes){
   // 优先找该片场最新已完成任务
   let picked=candidates.find(c=>c.sceneId===sc.id&&c.sourceKind==='task'&&!c.stale)
   // 其次找 CSV 里指定的视频
   if(!picked&&!project.recipe&&!project.scriptSource?.analysisId)picked=csvVideoForScene(project,sc)
   // 其次找按片场序号命名的生成视频
   if(!picked&&!project.recipe)picked=candidates.find(c=>c.sceneIndex===sc.index&&c.sourceKind==='generated')
   // 其次找挂载在该片场上的视频参考
   if(!picked&&!project.recipe&&!project.scriptSource?.analysisId){
    const refIds=new Set(sc.refIds||sc.refs||[])
    const ref=(project.refs||[]).find(r=>r.kind==='video'&&refIds.has(r.id))
    if(ref&&(ref.relPath||ref.relFile)){
     const rel=String(ref.relPath||ref.relFile).replaceAll('\\','/')
     picked=candidates.find(c=>c.relFile===rel)
    }
   }
   if(picked){
    const clip=makeClipFromCandidate(picked,sc,project.dirPath,ff.ffprobe)
    // Trim only newly matched clips.
    if(project.scriptSource?.analysisId&&sc.durationSec>0&&clip.outSec>sc.durationSec)clip.outSec=sc.durationSec
    clips.push(clip)
   }
  }
 }

 // 若按片场没匹配到，兜底取所有已完成任务或生成目录视频
 if(!clips.length&&!project.recipe&&!project.scriptSource?.analysisId){
  const fallback=candidates.filter(c=>c.sourceKind==='task'||c.sourceKind==='generated')
  for(const c of fallback){
   clips.push(makeClipFromCandidate(c,null,project.dirPath,ff.ffprobe))
  }
 }
 return clips
}

export function listDiskRoughcutVersions(project){
 const dir=safeProjectPath(project.dirPath,ROUGHCUT_DIR).full
 if(!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())return []
 const items=[]
 for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
  if(!ent.isFile())continue
  const m=/^粗剪-v(\d+)\.mp4$/i.exec(ent.name)
  if(!m)continue
  const ver=Number(m[1])
  const rel=ROUGHCUT_DIR+'/'+ent.name
  const full=path.join(dir,ent.name)
  const st=fs.statSync(full,{throwIfNoEntry:false})
  items.push({version:ver,file:rel,sizeBytes:st?.size||0,createdAt:st?.mtime?.toISOString()||''})
 }
 return items.sort((a,b)=>b.version-a.version)
}

function mergeVersionsWithDisk(project,rc){
 const byVer=new Map()
 for(const v of (rc.versions||[])){
  try{
   const {full,rel}=safeProjectPath(project.dirPath,v.file)
   if(fs.existsSync(full))byVer.set(Number(v.version),{...v,file:rel})
  }catch{}
 }
 for(const d of listDiskRoughcutVersions(project)){
  if(!byVer.has(d.version)){
   byVer.set(d.version,{
    version:d.version,
    file:d.file,
    createdAt:d.createdAt,
    durationSec:0,
    width:0,
    height:0,
    sizeBytes:d.sizeBytes,
    clipCount:0,
    clipsSnapshot:[],
    ffmpegCmd:''
   })
  }
 }
 const versions=[...byVer.values()].sort((a,b)=>b.version-a.version)
 const latestVersion=versions[0]?.version||0
 return {...rc,versions,latestVersion}
}

export function roughcutView(projectId){
 const p=getProject(projectId)
 const ff=detectFfmpeg()
 const candidates=listCandidateVideos(p)
 let rc=mergeVersionsWithDisk(p,normalizeRoughcut(p.roughcut))
 if(!rc.clips.length&&candidates.length){
  const autoClips=buildDefaultClips(p)
  if(autoClips.length){
   const updated=change(projectId,proj=>{
    proj.roughcut=normalizeRoughcut({...mergeVersionsWithDisk(proj,normalizeRoughcut(proj.roughcut)),clips:autoClips,updatedAt:proj.updatedAt})
   })
   rc=normalizeRoughcut(updated.roughcut)
  }
 }
 return {roughcut:rc,candidates,ffmpeg:ff,dirPath:p.dirPath}
}

export function syncRoughcutClips(projectId,{forceReset=false}={}){
 const p=getProject(projectId)
 const ff=detectFfmpeg()
 const freshClips=buildDefaultClips(p)
 let nextClips
 if(forceReset||!(p.roughcut?.clips?.length)){
  nextClips=freshClips
 }else{
  // 保留用户已有顺序、裁切与替换，过滤不存在文件，并追加新完成片场的视频
  const kept=[]
  const seenScene=new Set()
  const seenFile=new Set()
  for(const c of p.roughcut.clips){
   try{
    const {full,rel}=safeProjectPath(p.dirPath,c.sourceFile)
    if(!VIDEO_EXT.test(rel)||!fs.existsSync(full))continue
    kept.push({...c,sourceFile:rel})
    if(c.sceneId)seenScene.add(c.sceneId)
    seenFile.add(rel)
   }catch{}
  }
  for(const c of freshClips){
   if((c.sceneId&&seenScene.has(c.sceneId))||seenFile.has(c.sourceFile))continue
   kept.push(c)
  }
  nextClips=kept
 }
 const updated=change(projectId,proj=>{
  const cur=mergeVersionsWithDisk(proj,normalizeRoughcut(proj.roughcut))
  proj.roughcut=normalizeRoughcut({...cur,clips:nextClips,updatedAt:proj.updatedAt})
 })
 return {roughcut:normalizeRoughcut(updated.roughcut),candidates:listCandidateVideos(updated),ffmpeg:ff,project:updated}
}

export function saveRoughcutClips(projectId,rawClips){
 if(!Array.isArray(rawClips))throw Error('clips 必须是数组')
 const p=getProject(projectId)
 const ff=detectFfmpeg()
 const clean=[]
 for(let i=0;i<rawClips.length;i++){
  const c=rawClips[i]||{}
  const {full,rel}=safeProjectPath(p.dirPath,c.sourceFile)
  if(!VIDEO_EXT.test(rel)||!fs.statSync(full,{throwIfNoEntry:false})?.isFile())throw Error(`第 ${i+1} 个片段的视频文件不存在：${rel}`)
  let dur=Number(c.durationSec)||0
  let width=Number(c.width)||0
  let height=Number(c.height)||0
  let hasAudio=Boolean(c.hasAudio)
  if(!dur||!width||!height){
   const info=probeVideo(full,ff.ffprobe)
   if(info){
    dur=info.durationSec||dur
    width=info.width||width
    height=info.height||height
    hasAudio=info.hasAudio
   }
  }
  const inRaw=Number(c.inSec)
  const inSec=Number.isFinite(inRaw)&&inRaw>=0?Number(inRaw.toFixed(3)):0
  let outSec=null
  if(c.outSec!==null&&c.outSec!==undefined&&c.outSec!==''){
   const outRaw=Number(c.outSec)
   if(!Number.isFinite(outRaw))throw Error(`第 ${i+1} 个片段的出点无效`)
   if(outRaw<=inSec||(dur>0&&inSec>=dur))throw Error(`第 ${i+1} 个片段的出点（${outRaw}s）必须大于入点（${inSec}s）`)
   outSec=dur>0?Number(Math.min(outRaw,dur).toFixed(3)):Number(outRaw.toFixed(3))
  }
  clean.push({
   id:String(c.id||'').trim()||'clip-'+randomUUID().slice(0,8),
   sceneId:String(c.sceneId||''),
   sceneIndex:Number(c.sceneIndex)||0,
   sceneTitle:String(c.sceneTitle||path.parse(rel).name),
   taskId:String(c.taskId||''),
   sourceFile:rel,
   sourceKind:String(c.sourceKind||'task'),
   inSec,
   outSec,
   durationSec:dur,
   width,
   height,
   hasAudio,
   enabled:c.enabled!==false
  })
 }
 const updated=change(projectId,proj=>{
  const cur=mergeVersionsWithDisk(proj,normalizeRoughcut(proj.roughcut))
  proj.roughcut=normalizeRoughcut({...cur,clips:clean,updatedAt:proj.updatedAt})
 })
 return {roughcut:normalizeRoughcut(updated.roughcut),candidates:listCandidateVideos(updated),ffmpeg:ff,project:updated}
}

function targetDimensions(spec){
 const res=String(spec?.resolution||'720p').toLowerCase()
 // 粗剪统一输出 9:16 竖屏
 if(res==='1080p')return {width:1080,height:1920}
 if(res==='480p')return {width:480,height:854}
 return {width:720,height:1280}
}

function runFfmpegAsync(ffmpegBin,args){
 return new Promise((resolve,reject)=>{
  const child=spawn(ffmpegBin,args,{windowsHide:true,shell:false,timeout:900000})
  let stderr=''
  child.stderr.on('data',chunk=>{
   stderr+=chunk.toString('utf8')
   if(stderr.length>12000)stderr=stderr.slice(-12000)
  })
  child.on('error',err=>reject(new Error('启动 ffmpeg 失败：'+err.message)))
  child.on('close',code=>{
   if(code===0)resolve({stderr})
   else reject(new Error('ffmpeg 粗剪合成失败（退出码 '+code+'）：'+stderr.slice(-600)))
  })
 })
}

export async function renderRoughcut(projectId,opts={},phase=()=>{}){
 const ff=detectFfmpeg(true)
 if(!ff.ok)throw Error(ff.error)

 if(Array.isArray(opts.clips)){
  saveRoughcutClips(projectId,opts.clips)
 }
 let p=getProject(projectId)
 let rc=mergeVersionsWithDisk(p,normalizeRoughcut(p.roughcut))
 if(!rc.clips.length){
  const synced=syncRoughcutClips(projectId,{forceReset:true})
  p=synced.project
  rc=synced.roughcut
 }
 checkCut(p,rc.clips,opts.automatic===true)
 const startedWith=p.recipe?cutKey(p,rc.clips):''
 const active=rc.clips.filter(c=>c.enabled!==false)
 if(!active.length){
  throw Error('没有可用于粗剪的视频片段：请先导入本地成片或在粗剪时间线添加视频片段')
 }

 phase(`检查 ${active.length} 段素材并探测规格…`)
 const prepared=[]
 for(let i=0;i<active.length;i++){
  const c=active[i]
  const {full,rel}=safeProjectPath(p.dirPath,c.sourceFile)
  if(!VIDEO_EXT.test(rel)||!fs.statSync(full,{throwIfNoEntry:false})?.isFile())throw Error(`第 ${i+1} 段视频文件缺失：${rel}`)
  const info=probeVideo(full,ff.ffprobe)
  if(!info||!info.durationSec)throw Error(`ffprobe 无法读取第 ${i+1} 段视频信息：${rel}`)
  const start=Math.max(0,Math.min(Number(c.inSec)||0,Math.max(0,info.durationSec-0.05)))
  const rawEnd=(c.outSec!==null&&c.outSec!==undefined&&c.outSec!=='')?Number(c.outSec):info.durationSec
  const end=Math.min(info.durationSec,Number.isFinite(rawEnd)?rawEnd:info.durationSec)
  const segDur=Number((end-start).toFixed(3))
  if(segDur<0.05)throw Error(`第 ${i+1} 段裁切后时长过短（${segDur}s），请调整入点/出点`)
  prepared.push({
   ...c,
   sourceFile:rel,
   absPath:full,
   durationSec:info.durationSec,
   width:info.width,
   height:info.height,
   hasAudio:info.hasAudio,
   effStart:Number(start.toFixed(3)),
   effEnd:Number(end.toFixed(3)),
   effDuration:segDur
  })
 }

 const {width:W,height:H}=targetDimensions(p.spec)
 const outDir=safeProjectPath(p.dirPath,ROUGHCUT_DIR).full
 fs.mkdirSync(outDir,{recursive:true})
 const maxVer=Math.max(0,rc.latestVersion||0,...rc.versions.map(v=>Number(v.version)||0),...listDiskRoughcutVersions(p).map(v=>v.version))
 const nextVer=maxVer+1
 const relOut=`${ROUGHCUT_DIR}/粗剪-v${nextVer}.mp4`
 const absOut=path.join(p.dirPath,relOut)
 const tmpOut=path.join(outDir,`.roughcut-v${nextVer}-${randomUUID().slice(0,8)}.tmp.mp4`)

 const args=['-nostdin','-hide_banner','-n']
 for(const seg of prepared){
  args.push(...mediaInput(seg.absPath))
 }
 const filterParts=[]
 const concatIns=[]
 for(let i=0;i<prepared.length;i++){
  const seg=prepared[i]
  filterParts.push(
   `[${i}:v]trim=start=${seg.effStart}:end=${seg.effEnd},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[v${i}]`
  )
  if(seg.hasAudio){
   filterParts.push(
    `[${i}:a]atrim=start=${seg.effStart}:end=${seg.effEnd},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
   )
  }else{
   filterParts.push(
    `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${seg.effDuration},asetpts=PTS-STARTPTS[a${i}]`
   )
  }
  concatIns.push(`[v${i}][a${i}]`)
 }
 filterParts.push(`${concatIns.join('')}concat=n=${prepared.length}:v=1:a=1[vout][aout]`)

 args.push(
  '-filter_complex',filterParts.join(';'),
  '-map','[vout]',
  '-map','[aout]',
  '-c:v','libx264',
  '-preset','fast',
  '-crf','20',
  '-pix_fmt','yuv420p',
  '-c:a','aac',
  '-b:a','128k',
  '-movflags','+faststart',
  tmpOut
 )


 phase(`正在用 ffmpeg 合成 9:16 粗剪 v${nextVer}（${prepared.length} 段，无配乐/无字幕/无包装）…`)
 try{
  await runFfmpegAsync(ff.ffmpeg,args)
  fs.renameSync(tmpOut,absOut)
 }catch(err){
  try{if(fs.existsSync(tmpOut))fs.unlinkSync(tmpOut)}catch{}
  throw err
 }

 const outInfo=probeVideo(absOut,ff.ffprobe)
 const st=fs.statSync(absOut,{throwIfNoEntry:false})
 const versionRec={
  ...(p.recipe?{cutKey:startedWith}:{}),
  version:nextVer,
  file:relOut,
  createdAt:new Date().toISOString(),
  durationSec:outInfo?.durationSec||Number(prepared.reduce((s,x)=>s+x.effDuration,0).toFixed(3)),
  width:outInfo?.width||W,
  height:outInfo?.height||H,
  sizeBytes:outInfo?.sizeBytes||st?.size||0,
  clipCount:prepared.length,
  note:'9:16 纯粗剪（无配乐、无字幕、无包装）',
  clipsSnapshot:prepared.map((seg,idx)=>({
   order:idx+1,
   sceneId:seg.sceneId,
   sceneIndex:seg.sceneIndex,
   sceneTitle:seg.sceneTitle,
   sourceFile:seg.sourceFile,
   inSec:seg.effStart,
   outSec:seg.effEnd,
   durationSec:seg.effDuration
  })),
  ffmpegCmd:''
 }

 const updated=change(projectId,proj=>{
  const cur=mergeVersionsWithDisk(proj,normalizeRoughcut(proj.roughcut))
  const versions=[versionRec,...cur.versions.filter(v=>Number(v.version)!==nextVer)].sort((a,b)=>b.version-a.version)
  // 回写已探测的片段时长/宽高
  const probedById=new Map(prepared.map(x=>[x.id,x]))
  const updatedClips=cur.clips.map(c=>{
   const pr=probedById.get(c.id)
   return pr?{...c,durationSec:pr.durationSec,width:pr.width,height:pr.height,hasAudio:pr.hasAudio}:c
  })
  proj.roughcut=normalizeRoughcut({
   clips:updatedClips,
   versions,
   latestVersion:nextVer,
   updatedAt:proj.updatedAt
  })
 })

 phase(`粗剪 v${nextVer} 已生成（${versionRec.durationSec}s · ${versionRec.width}×${versionRec.height}）`)
 return {
  version:versionRec,
  roughcut:normalizeRoughcut(updated.roughcut),
  project:updated
 }
}

// Use a generated, relative filename for libass. No project path or title enters
// the filter language. The caller starts FFmpeg in the repository directory.
export async function withSubtitleFilter(file, render){
 if(!file)return render('')
 const fonts=resourceDir('fonts')
 const hasFonts=fs.existsSync(fonts)&&fs.readdirSync(fonts,{withFileTypes:true}).every(e=>e.isFile()&&/\.(otf|ttf|ttc)$/i.test(e.name))
 const name='data/studio/subtitles/'+randomUUID()+'.ass'
 const target=safeProjectPath(repo,name).full
 fs.mkdirSync(path.dirname(target),{recursive:true})
 fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL)
 try{
  return await render('ass='+name+(hasFonts?':fontsdir=data/resources/fonts':''))
 }finally{fs.unlinkSync(target)}
}
export function subtitleFont(font){
 return typeof font==='string'&&/^[\p{L}\p{N} _.-]{1,80}$/u.test(font)&&font.trim() ? font.trim() : 'sans-serif'
}
