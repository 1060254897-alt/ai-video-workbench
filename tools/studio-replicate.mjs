import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {Readable,Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {getAiConfig,extractJson} from './ai-controller.mjs'
import {request} from './studio-ai.mjs'
import {MODES,replicationPlan} from './studio-original.mjs'
import {analyzeFidelity,applyFidelity} from './studio-fidelity.mjs'
import {table} from './studio-csv.mjs'
import {change,getProject,mediaKind,write,updateProject} from './studio-store.mjs'

const repo=fileURLToPath(new URL('../',import.meta.url))
export function memesByIds(ids){
 const rows=JSON.parse(fs.readFileSync(path.join(repo,'data/memes.json'),'utf8').replace(/^\uFEFF/,''))
 if(!Array.isArray(ids)||!ids.length)throw Error('请提供梗 ID')
 return ids.map(id=>{
  const m=rows.find(x=>x.id===id)
  if(!m)throw Object.assign(Error('梗不存在'),{statusCode:404})
  return m
 })
}
async function download(url,tmp){
 try{
  if(!/^https?:\/\//i.test(url))throw Error('只支持 HTTP(S)')
  if(process.env.WORKBENCH_REMOTE_MEDIA!=='1')throw Error('默认关闭远程下载，请使用本地文件')
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(90000)})
  if(!res.ok)throw Error('HTTP '+res.status)
  const mime=res.headers.get('content-type')?.split(';')[0]||''
  if(/text|html|json/.test(mime))throw Error('返回网页或文本')
  const suffix=path.extname(new URL(res.url).pathname).slice(1)
  const ext=({jpeg:'jpg',quicktime:'mov','x-matroska':'mkv','x-msvideo':'avi'})[mime.split('/')[1]]||mime.match(/^(?:video|image)\/(\w+)$/)?.[1]||suffix
  if(!/^[a-z0-9]+$/i.test(ext))throw Error('媒体扩展名无效')
  const file=path.join(tmp,'input.'+ext)
  mediaKind(file)
  let bytes=0
  await pipeline(Readable.fromWeb(res.body),new Transform({transform(chunk,_,cb){
   bytes+=chunk.length
   cb(bytes>256*1024**2?Error('超出 256 MB'):null,chunk)
  }}),fs.createWriteStream(file,{flags:'wx'}))
  return file
 }catch(e){throw Error('下载失败，请使用 HTTP(S) 媒体直链、本地文件或梗库素材。'+e.message)}
}
async function resolveSource(source,tmp){
 if(source.kind==='path')return path.resolve(source.path)
 if(source.kind==='url')return download(source.url,tmp)
 if(source.kind!=='meme')throw Error('来源类型无效')
 const [m]=memesByIds([source.memeId])
 const media=(Array.isArray(m.media)?m.media:[]).filter(x=>['video','image'].includes(x.type)).sort((a,b)=>Number(b.type==='video')-Number(a.type==='video'))
 for(const file of [...media.map(x=>x.local||x.path||x.file),m.mediaFile].filter(Boolean)){
  const local=path.resolve(repo,file.replace(/^\/media\//,'media/'))
  if(fs.existsSync(local))return local
 }
 const url=media.find(x=>x.url)?.url
 if(url)return download(url,tmp)
 throw Error('该梗没有可用的本地封面或视频、图片直链')
}
export const ffmpeg='ffmpeg'
async function frames(file,tmp){
 if(!fs.statSync(file,{throwIfNoEntry:false})?.isFile())throw Error('复刻源文件不存在')
 if(mediaKind(file)==='image'&&/\.(jpe?g|webp|png)$/i.test(file))return {images:[file],SOURCE:'单张参考图'}
 const run=(cmd,args)=>promisify(execFile)(cmd,args,{windowsHide:true,timeout:90000})
 try{
  const video=mediaKind(file)==='video'
  const duration=video?Number((await run('ffprobe',
   ['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration','-of','csv=p=0',file])).stdout):1
  if(!(duration>0))throw Error('无法读取媒体时长')
  const n=video?9:1
  await run(ffmpeg,['-v','error','-protocol_whitelist','file,pipe','-i',file,'-vf',
   (video?'fps='+n+'/'+duration+':start_time=0:round=up,':'')+'scale=320:-2','-frames:v',String(n),path.join(tmp,'frame%d.jpg')])
  const images=fs.readdirSync(tmp).filter(f=>/^frame\d.jpg$/.test(f)).map(f=>path.join(tmp,f))
  if(images.length<(video?8:1))throw Error('有效帧不足')
  return {images,SOURCE:video?'视频共 '+duration+' 秒，等间隔抽取 '+images.length+' 帧，无音轨信息':'单张参考图'}
 }catch(e){throw Error('ffmpeg 解码失败，请检查媒体文件或直链。'+(e.stderr||e.message).slice(-180))}
}
function markdown(t,script){
 if(!Array.isArray(t?.shots)||!t.shots.length)throw Error('复刻模板缺少 shots')
 if(t.analysisId){
  const e=t.evidence
  return ['# '+MODES[t.mode]+'｜'+t.title,t.sourceSummary,
    `原片 ${e.durationSec}s · 检测 ${e.shotCount} 镜 · ${e.frameCount} 个画面样本 · ${e.onsetCount} 处起音 · ${e.audioStatus}`,
    ...e.warnings,...(t.usedMemes.length?['融入的梗：'+t.usedMemes.map(x=>x.name).join('、')]:[]),
    '## 原片时间轴（以视频起点为 0）',t.coreRhythm.structure,
    table(['片场','镜号','秒','目标画面','动作','运镜','台词','画面字','音效'],t.shots.map(s=>[s.scene,s.shot,s.timeStart+'–'+s.timeEnd,s.visual,s.action,s.camera,s.dialogueSlot,s.onScreenText,s.sfx])),
    ...(!script?['## 原声机转（需核对）',...e.transcript.map(l=>`${l.start}–${l.end}s ${l.text}`)]:[]),t.replicatePrompt,''].join('\n\n')
 }
 const rhythm=t.coreRhythm||{}
 return ['# '+(script?'复刻脚本':'复刻模板')+'｜'+(t.title||''),t.sourceSummary,'## 核心节奏',rhythm.structure,
  rhythm.bpm?'BPM '+rhythm.bpm:'',table(['节拍','内容'],(rhythm.beatSlots||[]).map(x=>[x.beat,x.what])),
  '## 分镜表',table(['时间（秒）','画面','动作','镜头','台词槽位','情绪','笑点'],t.shots.map(s=>[
   s.timeStart+'–'+(+s.timeStart + +s.durationSec),s.visual,s.action,s.camera,s.dialogueSlot,s.emotion,s.laughPoint?'是':'否'])),
  '## 台词槽位',table(['片场','槽位','示例'],(t.lineSlots||[]).map(x=>[x.sceneIndex,x.slot,x.example])),
  '## 情绪转折',...(t.emotionTurns||[]),'## 关键笑点',...(t.laughPoints||[]),'## 模板说明',t.replicatePrompt,''].join('\n\n')
}
export function applyTemplate(body){
 const {id,template}=body
 if(template?.analysisId)return applyFidelity(body,markdown)
 if(getProject(id).scriptSource?.analysisId)throw Error('已有原片分镜，请另建项目提取普通模板，避免脚本与分镜错位')
 return {ok:true,project:updateProject(id,{scriptMd:markdown(template,true)})}
}
export async function analyze({projectId,source,controller},phase){
 const p=projectId&&getProject(projectId)
 source=source||p?.replicateSource
 const ai=getAiConfig()
 controller=controller||ai.controller
 const text=source?.kind==='text'
 if(!source||text&&!source.text?.trim())throw Error('缺少复刻源')
 if(!text&&source.kind!=='candidate')controller='vision'
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-replicate-'))
 try{
  phase('读取素材')
  // Prefer the copy saved at creation when the original file has since been moved.
  let original=source
  if(p&&source.kind==='path'&&source.path===p.replicateSource?.path){
   const copy=path.join(p.dirPath,'视频素材/参考动作','复刻源-'+path.basename(source.path))
   if(fs.existsSync(copy))original={...source,path:copy}
  }
  const plan=replicationPlan(original)
  if(plan){
   const file=plan.chosen.file||await download(plan.chosen.url,tmp)
   if(mediaKind(file)!=='video')throw Error('高还原复刻需要原视频，不能把封面当作视频')
   return await analyzeFidelity({file,tmp,plan,source,controller,project:p,phase,markdown})
  }
  let input
  if(text)input={SOURCE:'纯文本\n'+source.text,images:[]}
  else{
   let file
   if(p&&source.kind==='path'&&p.replicateSource?.path===source.path){
    const dir=mediaKind(source.path)==='video'?'视频素材/参考动作':'图片素材/参考图'
    file=path.join(p.dirPath,dir,'复刻源-'+path.basename(source.path))
   }
   input=await frames(file&&fs.existsSync(file)?file:await resolveSource(source,tmp),tmp)
  }
  phase('分析节奏和分镜')
  const res=await request('replicate',{SOURCE:input.SOURCE},controller,input.images)
  const template=extractJson(res.text)
  if(text&&!template.sourceSummary?.includes('纯文本'))template.sourceSummary='纯文本｜'+(template.sourceSummary||'')
  const md=markdown(template,false)
  const result={template,model:res.model,controller:res.controller,elapsedMs:res.elapsedMs}
  if(p){
   const file='文稿素材/复刻模板.md'
   change(projectId,q=>{
    q.replicate={...result,source,createdAt:q.updatedAt}
    write(path.join(q.dirPath,file),md)
   })
   return {...result,saved:true,file}
  }
  return result
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
