import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {change,getProject,normalizePackaging,normalizeRoughcut,write} from './studio-store.mjs'
import {detectFfmpeg,listDiskRoughcutVersions,probeVideo,safeProjectPath,checkCut,cutKey,resourceDir,mediaInput,withSubtitleFilter,subtitleFont} from './studio-roughcut.mjs'
import {musicOf} from './studio-music.mjs'

const OUTPUT_DIR='项目生成'
const PKG_DOC_DIR='文稿素材/包装'
const REPO_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')

function runFfmpeg(ffmpegBin,args){
 return new Promise((resolve,reject)=>{
  const child=spawn(ffmpegBin,['-nostdin',...args],{cwd:REPO_ROOT,windowsHide:true,shell:false,timeout:900000})
  let stderr=''
  child.stderr.on('data',chunk=>{
   stderr+=chunk.toString('utf8')
   if(stderr.length>14000)stderr=stderr.slice(-14000)
  })
  child.on('error',err=>reject(new Error('启动 ffmpeg 失败：'+err.message)))
  child.on('close',code=>{
   if(code===0)resolve({stderr})
   else reject(new Error('ffmpeg 包装渲染失败（退出码 '+code+'）：'+stderr.slice(-700)))
  })
 })
}

export function listDiskPackagedVersions(project){
 const dir=safeProjectPath(project.dirPath,OUTPUT_DIR).full
 if(!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory())return []
 const items=[]
 for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
  if(!ent.isFile())continue
  const m=/^成片-v(\d+)\.mp4$/i.exec(ent.name)
  if(!m)continue
  const ver=Number(m[1])
  const rel=OUTPUT_DIR+'/'+ent.name
  const full=path.join(dir,ent.name)
  const st=fs.statSync(full,{throwIfNoEntry:false})
  items.push({version:ver,file:rel,sizeBytes:st?.size||0,createdAt:st?.mtime?.toISOString()||''})
 }
 return items.sort((a,b)=>b.version-a.version)
}

function mergePackagedWithDisk(project,pk){
 const byVer=new Map()
 for(const v of (pk.versions||[])){
  try{
   const {full,rel}=safeProjectPath(project.dirPath,v.file)
   if(fs.existsSync(full))byVer.set(Number(v.version),{...v,file:rel})
  }catch{}
 }
 for(const d of listDiskPackagedVersions(project)){
  if(!byVer.has(d.version)){
   byVer.set(d.version,{
    version:d.version,
    file:d.file,
    createdAt:d.createdAt,
    durationSec:0,
    width:0,
    height:0,
    hasAudio:false,
    sizeBytes:d.sizeBytes,
    roughcutVersion:0,
    musicFile:'',
    musicSource:'',
    assFile:'',
    logoApplied:false
   })
  }
 }
 const versions=[...byVer.values()].sort((a,b)=>b.version-a.version)
 return {...pk,versions,latestVersion:versions[0]?.version||0}
}

export function packageView(projectId){
 const p=getProject(projectId)
 const ff=detectFfmpeg()
 const pk=mergePackagedWithDisk(p,normalizePackaging(p.packaging))
 return {packaging:pk,ffmpeg:ff,dirPath:p.dirPath}
}

function formatAssTime(sec){
 const clamped=Math.max(0,Number(sec)||0)
 const h=Math.floor(clamped/3600)
 const m=Math.floor((clamped%3600)/60)
 const s=Math.floor(clamped%60)
 const cs=Math.min(99,Math.round((clamped-Math.floor(clamped))*100))
 return `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(cs).padStart(2,'0')}`
}

function escAssText(text){
 return String(text||'')
  .replace(/\\/g,'\\\\')
  .replace(/\{/g,'(')
  .replace(/\}/g,')')
  .replace(/\r?\n/g,'\\N')
  .trim()
}

function wrapSubtitle(text,maxChars=14){
 const clean=String(text||'').replace(/\s+/g,' ').trim()
 if(clean.length<=maxChars)return clean
 // 优先在标点处断行
 const mid=Math.ceil(clean.length/2)
 let splitAt=-1
 for(let d=0;d<=6;d++){
  for(const pos of [mid+d,mid-d]){
   if(pos>3&&pos<clean.length-2&&/[，。！？、：；｜|]/.test(clean[pos])){
    splitAt=pos+1
    break
   }
  }
  if(splitAt>0)break
 }
 if(splitAt<0)splitAt=Math.min(maxChars,mid)
 return clean.slice(0,splitAt).trim()+'\n'+clean.slice(splitAt).trim()
}

function cleanDialogueLine(raw){
 let s=String(raw||'').trim()
 if(!s)return ''
 if(/^[(（【]?\s*(无|无台词|纯动作|无说话人|—|-)\s*[)）】]?$/.test(s))return ''
 // 过滤片尾落版/纯排版说明行（标志 已由独立视觉叠加处理）
 if(/片尾落版|同步突出|标识说明|无对白|纯动作卡点|干净落版|LOGO/i.test(s))return ''
 // 去掉纯说明括号
 s=s.replace(/（(?:无台词|实拍人声[^）]*|纯靠[^）]*|极简[^）]*|语速[^）]*|低声[^）]*|画外[^）]*|平淡[^）]*|不遮挡[^）]*|无说话人[^）]*|压低[^）]*)）/g,'').trim()
 // 若同时有实拍台词「“...”」和屏幕弹字，优先只取实拍台词避免双句叠压；否则取第一个引号内文字
 const spoken=[...s.matchAll(/[“『]([^”』]{1,36})[”』]/g)].map(m=>m[1].trim()).filter(Boolean)
 if(spoken.length)return spoken[0]
 const quotes=[...s.matchAll(/[「]([^」]{1,36})[」]/g)].map(m=>m[1].trim()).filter(Boolean)
 if(quotes.length)return quotes.join(' ')
 // 去掉字幕或说话人前缀
 s=s.replace(/^(?:(?:画面)?(?:角标|底部居中|门头|大字|小字)?字幕|旁白|画外音|台词|[一-龥A-Za-z0-9]{1,6}(?:（[^）]*）)?)\s*[：:]\s*/,'').trim()
 if(!s||/^(无台词|无字幕|无|—|-)$/.test(s))return ''
 return s.slice(0,36)
}

function parseScriptSubtitles(scriptMd){
 const text=String(scriptMd||'')
 const m=/##\s*台词与字幕[\s\S]*?(?=\n##\s|$)/.exec(text)
 if(!m)return []
 const lines=m[0].split(/\r?\n/).slice(1)
 const cues=[]
 for(const raw of lines){
  const line=raw.trim().replace(/^[-*•]\s*/,'')
  if(!line)continue
  const sepIdx=line.search(/[｜|]/)
  const timePart=sepIdx>0?line.slice(0,sepIdx):line
  const restPart=sepIdx>0?line.slice(sepIdx+1).trim():''
  // 检测多时间点单拍行，例如：`2.9s`、`3.9s`｜...：「切！」「切！」
  const singleTimes=[...timePart.matchAll(/(\d+(?:\.\d+)?)\s*(?:s|秒)/g)]
  const hasRange=/[–—~-]/.test(timePart)
  if(!hasRange&&singleTimes.length>=2&&restPart){
   if(/片尾落版|同步突出|标识说明/.test(restPart))continue
   const multiQuotes=[...restPart.matchAll(/[「“『]([^」”』]{1,24})[」”』]/g)].map(x=>x[1].trim()).filter(Boolean)
   for(let i=0;i<singleTimes.length;i++){
    const st=Number(singleTimes[i][1])
    const txt=multiQuotes[i]||multiQuotes[0]||cleanDialogueLine(restPart)
    if(!Number.isFinite(st)||!txt)continue
    cues.push({start:st,end:Number((st+0.6).toFixed(2)),text:txt,style:'Main'})
   }
   continue
  }
  // 匹配 `0.0–1.5s` 或 0.0-1.5s 或 3.9s
  const tm=/`?(\d+(?:\.\d+)?)\s*(?:s|秒)?\s*(?:[–—~-]\s*(\d+(?:\.\d+)?)\s*(?:s|秒)?)?`?/.exec(line)
  if(!tm)continue
  const start=Number(tm[1])
  let end=tm[2]?Number(tm[2]):start+1.6
  if(!Number.isFinite(start))continue
  if(!Number.isFinite(end)||end<=start)end=start+1.4
  const rest=line.slice(tm.index+tm[0].length).replace(/^[｜|:：\s]+/,'').trim()
  const isCorner=/角标|左上角|右上角|门头/.test(rest)&&!/底部|居中|台词/.test(rest)
  const content=cleanDialogueLine(rest)
  if(!content)continue
  cues.push({start,end,text:content,style:isCorner?'Corner':'Main'})
 }
 return cues
}

function buildSceneSubtitles(project,totalDur){
 const scenes=[...(project.scenes||[])].sort((a,b)=>(Number(a.index)||0)-(Number(b.index)||0))
 if(!scenes.length)return []
 const scriptEnd=Math.max(1,...scenes.map(s=>Number(s.timeEnd)||0))
 const scale=totalDur>0&&scriptEnd>0?totalDur/scriptEnd:1
 const cues=[]
 for(const sc of scenes){
  const rawStart=Number(sc.timeStart)||0
  const rawEnd=Number(sc.timeEnd)||(rawStart+(Number(sc.durationSec)||3))
  const start=Number((rawStart*scale).toFixed(2))
  const end=Number(Math.min(totalDur,rawEnd*scale).toFixed(2))
  const line=cleanDialogueLine(sc.dialogue||sc.onScreenText||'')
  if(!line)continue
  cues.push({start,end:Math.max(start+0.8,end-0.1),text:line,style:'Main'})
 }
 return cues
}

function buildTimelineMapper(project,latestRc,totalDur){
 const scenes=[...(project.scenes||[])].sort((a,b)=>(Number(a.index)||0)-(Number(b.index)||0))
 const snaps=Array.isArray(latestRc?.clipsSnapshot)?latestRc.clipsSnapshot:[]
 const segments=[]
 let curActual=0
 if(scenes.length&&snaps.length){
  for(const clip of snaps){
   const effDur=Number(clip.effDuration)||Number(clip.durationSec)||0
   if(effDur<=0)continue
   const sc=scenes.find(s=>s.id===clip.sceneId||Number(s.index)===Number(clip.sceneIndex))
   if(sc&&Number(sc.timeEnd)>Number(sc.timeStart)){
    segments.push({
     sStart:Number(sc.timeStart),
     sEnd:Number(sc.timeEnd),
     aStart:curActual,
     aEnd:curActual+effDur
    })
   }
   curActual+=effDur
  }
 }
 const scriptTotal=Math.max(15,...scenes.map(s=>Number(s.timeEnd)||0))
 return function mapTime(t){
  const x=Number(t)||0
  if(segments.length){
   for(const seg of segments){
    if(x>=seg.sStart-0.01&&x<=seg.sEnd+0.01){
     const ratio=Math.max(0,Math.min(1,(x-seg.sStart)/Math.max(0.01,seg.sEnd-seg.sStart)))
     return Number((seg.aStart+ratio*(seg.aEnd-seg.aStart)).toFixed(2))
    }
   }
   if(x<segments[0].sStart)return Number(Math.max(0,x).toFixed(2))
   const last=segments[segments.length-1]
   if(x>last.sEnd)return Number(Math.min(totalDur,last.aEnd).toFixed(2))
  }
  const scale=totalDur>0&&scriptTotal>0?totalDur/scriptTotal:1
  return Number((x*scale).toFixed(2))
 }
}

export function buildSubtitlesAss(project,totalDur,width=720,height=1280,latestRc=null,opts={}){
 const isShowcase=project.style==='showcase'
 const noDialogueShowcase=isShowcase&&(/无对白|纯动作卡点/.test(String(project.scriptMd||''))||opts.subtitles===false)
 const scriptCues=(opts.subtitles===false||noDialogueShowcase)?[]:parseScriptSubtitles(project.scriptMd)
 const mapTime=buildTimelineMapper(project,latestRc,totalDur)

 let cues=scriptCues.map(c=>{
  const st=Math.max(0.05,mapTime(c.start))
  const ed=Math.min(Math.max(0.5,totalDur-0.05),Math.max(st+0.6,mapTime(c.end)))
  return {start:st,end:ed,text:c.text,style:c.style}
 }).filter(c=>c.end-c.start>=0.35)

 if(!cues.length&&!isShowcase&&opts.subtitles!==false){
  cues=buildSceneSubtitles(project,totalDur)
 }
 // 避免主字幕时间重叠
 const mainCues=cues.filter(c=>c.style==='Main').sort((a,b)=>a.start-b.start)
 for(let i=0;i<mainCues.length-1;i++){
  if(mainCues[i].end>mainCues[i+1].start-0.05){
   mainCues[i].end=Math.max(mainCues[i].start+0.35,Number((mainCues[i+1].start-0.05).toFixed(2)))
  }
 }
 const finalCues=[...cues.filter(c=>c.style!=='Main'),...mainCues].sort((a,b)=>a.start-b.start)

 const mainSize=Math.round(width*0.064) // 720 -> 46px
 const cornerSize=Math.round(width*0.036) // 720 -> 26px
 const marginV=Math.round(height*0.13) // 避开竖屏底部安全区

 const header=[
  '[Script Info]',
  `Title: ${String(project.title||'字幕').replace(/[\r\n]/g,' ')}`,
  'ScriptType: v4.00+',
  `PlayResX: ${width}`,
  `PlayResY: ${height}`,
  'WrapStyle: 2',
  'ScaledBorderAndShadow: yes',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  `Style: Main,${subtitleFont(opts.fontName)},${mainSize},&H00FFFFFF,&H0000FFFF,&H00181412,&H80000000,-1,0,0,0,100,100,1,0,1,3.5,1.5,2,40,40,${marginV},1`,
  `Style: Corner,${subtitleFont(opts.fontName)},${cornerSize},&H00FFF6E5,&H0000FFFF,&H00261A14,&H90000000,-1,0,0,0,100,100,1.5,0,1,2.2,1,7,28,28,34,1`,
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
 ]
 const events=finalCues.map(c=>{
  const txt=c.style==='Main'?escAssText(wrapSubtitle(c.text,13)):escAssText(c.text)
  const fx=c.style==='Main'?'{\\fad(100,100)}':'{\\fad(180,180)}'
  return `Dialogue: 0,${formatAssTime(c.start)},${formatAssTime(c.end)},${c.style},,0,0,0,,${fx}${txt}`
 })
 return {assText:[...header,...events,''].join('\n'),cueCount:finalCues.length,cues:finalCues}
}

async function createFallbackBeatMp3(project,durationSec,ffmpegBin){
 const dir=safeProjectPath(project.dirPath,'音频素材/配乐').full
 fs.mkdirSync(dir,{recursive:true})
 const rel='音频素材/配乐/自动节拍-'+randomUUID().slice(0,8)+'.mp3'
 const abs=safeProjectPath(project.dirPath,rel).full
 const dur=Math.max(5,Math.ceil(Number(durationSec)||15)+2)
 // 用 ffmpeg aevalsrc 合成 124 BPM 轻快电子卡点鼓点+低音脉冲（纯本地零外部依赖）
 const expr='0.45*sin(2*PI*(62+90*exp(-22*mod(t,0.4839)))*mod(t,0.4839))*exp(-9*mod(t,0.4839))'
  +'+0.16*sin(2*PI*248*t)*exp(-14*mod(t+0.2419,0.4839))'
  +'+0.10*sin(2*PI*372*t)*(0.5+0.5*sin(2*PI*2.066*t))*exp(-4*mod(t,0.9677))'
 await runFfmpeg(ffmpegBin,[
  '-hide_banner','-n',
  '-f','lavfi','-i',`aevalsrc='${expr}':s=48000:d=${dur}`,
  '-ac','2','-c:a','libmp3lame','-b:a','192k',
  abs
 ])
 return {relPath:rel,absPath:abs,source:'本地节奏合成（兜底）',title:'自动卡点节拍 BGM'}
}

async function ensurePackagingMusic(project,durationSec,opts,ffmpegBin,phase){
 const mu=musicOf(project)
 if(mu.result?.relPath||mu.result?.file){
  try{
   const {full,rel}=safeProjectPath(project.dirPath,mu.result.relPath||mu.result.file)
   if(/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(rel)&&fs.existsSync(full)){
    return {relPath:rel,absPath:full,source:mu.result.source||mu.mode||'已有配乐',title:mu.result.title||path.basename(rel)}
   }
  }catch{}
 }
 if(opts.autoMusic===false)return null

 phase('包装阶段：生成本地电子卡点配乐…')
 const fb=await createFallbackBeatMp3(project,durationSec,ffmpegBin)
 change(project.id,q=>{
  const mm=musicOf(q)
  mm.mode='original'
  mm.status='done'
  mm.result={
   id:'mus-fb-'+randomUUID().slice(0,8),
   file:fb.relPath,
   relPath:fb.relPath,
   url:'/api/studio/media?project='+project.id+'&file='+encodeURIComponent(fb.relPath),
   title:fb.title,
   artist:'本地合成',
   source:fb.source,
   license:'原创合成',
   durationSec:Math.round(durationSec),
   createdAt:new Date().toISOString()
  }
  mm.updatedAt=new Date().toISOString()
  q.music=mm
 })
 return fb
}

function resolveLogo(project){
 const ref=(project.refs||[]).find(r=>r.kind==='image'&&/logo/i.test(r.name||''))
 if(ref){
  const {full}=safeProjectPath(project.dirPath,ref.relFile||ref.relPath||ref.file)
  if(/\.(png|jpe?g|webp)$/i.test(full)&&fs.existsSync(full))return full
 }
 const file=safeProjectPath(resourceDir('logos'),'logo.png').full
 return fs.existsSync(file)?file:''
}

export async function renderPackage(projectId,opts={},phase=()=>{}){
 const ff=detectFfmpeg(true)
 if(!ff.ok)throw Error(ff.error)

 const p0=getProject(projectId)
 const rc=normalizeRoughcut(p0.roughcut)
 const diskRc=listDiskRoughcutVersions(p0)
 const latestRc=(rc.versions||[]).find(v=>{
  try{return fs.existsSync(safeProjectPath(p0.dirPath,v.file).full)}catch{return false}
 })||diskRc[0]
 if(!latestRc)throw Error('尚未生成粗剪底片，请先完成 Step 5 粗剪')

 if(p0.recipe){
  checkCut(p0,rc.clips,opts.automatic===true)
  if(latestRc.cutKey!==cutKey(p0))throw Error('分镜或时间线已变更，请先核对素材并生成新的粗剪版本')
 }
 const {full:rcAbs,rel:rcRel}=safeProjectPath(p0.dirPath,latestRc.file)
 const rcInfo=probeVideo(rcAbs,ff.ffprobe)
 if(!rcInfo||!rcInfo.durationSec)throw Error('无法探测粗剪底片规格：'+rcRel)

 const width=rcInfo.width||720
 const height=rcInfo.height||1280
 const dur=rcInfo.durationSec

 // 1. 准备配乐
 const music=await ensurePackagingMusic(p0,dur,opts,ff.ffmpeg,phase)

 // 2. 生成 ASS 竖屏字幕
 const p1=getProject(projectId)
 const pkCur=mergePackagedWithDisk(p1,normalizePackaging(p1.packaging))
 const nextVer=(Number(pkCur.latestVersion)||0)+1

 phase('包装阶段：生成 9:16 竖屏字幕（ASS）…')
 const pkgDocAbsDir=safeProjectPath(p1.dirPath,PKG_DOC_DIR).full
 fs.mkdirSync(pkgDocAbsDir,{recursive:true})
 const assRel=`${PKG_DOC_DIR}/字幕-v${nextVer}.ass`
 const assAbs=safeProjectPath(p1.dirPath,assRel).full
 const {assText,cueCount}=buildSubtitlesAss(p1,dur,width,height,latestRc,opts)
 write(assAbs,assText)

 // 3. 解析标志 包装
 const logoAbs=opts.logo===false?'':resolveLogo(p1)

 // 4. 组装 ffmpeg 滤镜：底片 + 可选 ASS 字幕 + 右上角标志 + 原声与配乐混音（响度标准化约 -14 LUFS）
 phase(`包装阶段：压制最终成片 v${nextVer}（配乐 + ${cueCount?`字幕 ${cueCount} 条 + `:''}${logoAbs?'标志 + ':''}混音）…`)
 const outAbsDir=safeProjectPath(p1.dirPath,OUTPUT_DIR).full
 fs.mkdirSync(outAbsDir,{recursive:true})
 const finalName=`成片-v${nextVer}.mp4`
 const finalRel=`${OUTPUT_DIR}/${finalName}`
 const finalAbs=path.join(outAbsDir,finalName)
 const tmpAbs=path.join(outAbsDir,`.package-v${nextVer}-${randomUUID().slice(0,8)}.tmp.mp4`)

 const args=['-hide_banner','-n',...mediaInput(rcAbs)]
 let nextIdx=1
 let musicIdx=-1
 let logoIdx=-1
 if(music?.absPath&&fs.existsSync(music.absPath)){
  args.push('-stream_loop','-1',...mediaInput(music.absPath))
  musicIdx=nextIdx++
 }
 if(logoAbs){
  args.push(...mediaInput(logoAbs))
  logoIdx=nextIdx++
 }

 const isShowcase=p1.style==='showcase'
 const logoMode=opts.logoMode||(isShowcase?'endcard':'corner')
 const filters=[]
 const baseScale=`[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30`
 filters.push(baseScale+(cueCount?',@ASS@':'')+'[vsub]')
 let vOut='[vsub]'
 if(logoIdx>=0){
  if(logoMode==='endcard'){
   const ecStart=Math.max(0,Number((dur-2.2).toFixed(3)))
   const logoW=Math.round(width*0.42)
   const logoY=Math.round(height*0.035)
   filters.push(`[vsub]eq=brightness=-0.08:enable='gte(t,${ecStart})'[vdim]`)
   filters.push(`[${logoIdx}:v]loop=loop=-1:size=1:start=0,setpts=PTS-STARTPTS,fps=30,scale=${logoW}:-1,format=rgba,fade=t=in:st=${ecStart}:d=0.35:alpha=1[logo]`)
   filters.push(`[vdim][logo]overlay=(W-w)/2:${logoY}:enable='gte(t,${ecStart})':shortest=1[vlogo]`)
   vOut='[vlogo]'
  }else{
   const logoW=Math.round(width*0.18) // 720 -> 130px，右上角精致角标不遮挡主体
   filters.push(`[${logoIdx}:v]scale=${logoW}:-1,format=rgba,colorchannelmixer=aa=0.92[logo]`)
   filters.push(`[vsub][logo]overlay=W-w-24:28:eof_action=repeat[vlogo]`)
   vOut='[vlogo]'
  }
 }
 filters.push(`${vOut}format=yuv420p[vout]`)

 const fadeOutStart=Math.max(0,Number((dur-0.8).toFixed(3)))
 const useLoudnorm=opts.loudnorm!==false
 const normTail=useLoudnorm?',loudnorm=I=-14:TP=-1.5:LRA=11':',alimiter=limit=0.95'
 if(musicIdx>=0){
  const bgmVol=opts.bgmVolume!=null?Number(opts.bgmVolume):(isShowcase?0.92:(rcInfo.hasAudio?0.28:0.55))
  const origVol=opts.origVolume!=null?Number(opts.origVolume):(isShowcase?0.32:1.0)
  if(![bgmVol,origVol].every(v=>Number.isFinite(v)&&v>=0&&v<=10))throw Error('无效的音量')
  filters.push(`[${musicIdx}:a]atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,afade=t=in:st=0:d=0.15,afade=t=out:st=${fadeOutStart}:d=0.6,volume=${bgmVol}[bgm]`)
  if(rcInfo.hasAudio&&origVol>0.01){
   filters.push(`[0:a]atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${origVol}[orig]`)
   filters.push(`[orig][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0${normTail}[aout]`)
  }else{
   filters.push(`[bgm]${useLoudnorm?'loudnorm=I=-14:TP=-1.5:LRA=11':'alimiter=limit=0.95'}[aout]`)
  }
 }else if(rcInfo.hasAudio){
  filters.push(`[0:a]atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo${normTail}[aout]`)
 }else{
  filters.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${dur.toFixed(3)},asetpts=PTS-STARTPTS[aout]`)
 }

 args.push(
  '-filter_complex',filters.join(';'),
  '-map','[vout]',
  '-map','[aout]',
  '-c:v','libx264',
  '-preset','fast',
  '-crf','19',
  '-pix_fmt','yuv420p',
  '-c:a','aac',
  '-b:a','192k',
  '-ar','48000',
  '-ac','2',
  '-movflags','+faststart',
  tmpAbs
 )

 try{
  await withSubtitleFilter(cueCount?assAbs:null,filter=>{
   const i=args.indexOf('-filter_complex')+1
   args[i]=args[i].replace('@ASS@',filter)
   return runFfmpeg(ff.ffmpeg,args)
  })
  if(!fs.existsSync(tmpAbs)||!fs.statSync(tmpAbs).size){
   throw Error('ffmpeg 执行结束但未产出有效成片文件')
  }
  fs.renameSync(tmpAbs,finalAbs)
 }catch(err){
  try{if(fs.existsSync(tmpAbs))fs.unlinkSync(tmpAbs)}catch{}
  throw err
 }

 const outInfo=probeVideo(finalAbs,ff.ffprobe)
 if(!outInfo||!outInfo.durationSec)throw Error('成片已生成但 ffprobe 无法读取媒体信息')

 const versionObj={
  version:nextVer,
  file:finalRel,
  createdAt:new Date().toISOString(),
  durationSec:outInfo.durationSec,
  width:outInfo.width,
  height:outInfo.height,
  hasAudio:outInfo.hasAudio,
  sizeBytes:outInfo.sizeBytes,
  roughcutVersion:latestRc.version||0,
  roughcutFile:rcRel,
  musicFile:music?.relPath||'',
  musicTitle:music?.title||'',
  musicSource:music?.source||'',
  assFile:assRel,
  subtitleCueCount:cueCount,
  logoApplied:Boolean(logoAbs),
  note:`9:16 包装成片（配乐：${music?.source||'无'} · 字幕 ${cueCount} 条${logoAbs?' · 标志':''}）`
 }

 const updated=change(projectId,proj=>{
  const cur=mergePackagedWithDisk(proj,normalizePackaging(proj.packaging))
  const versions=[versionObj,...cur.versions.filter(v=>Number(v.version)!==nextVer)].sort((a,b)=>Number(b.version)-Number(a.version))
  proj.packaging=normalizePackaging({...cur,versions,latestVersion:versions[0]?.version||nextVer,updatedAt:proj.updatedAt})
 })

 phase(`最终成片 v${nextVer} 已交付（${outInfo.durationSec}s · ${outInfo.width}×${outInfo.height}）`)
 return {
  version:versionObj,
  packaging:normalizePackaging(updated.packaging),
  project:updated
 }
}
