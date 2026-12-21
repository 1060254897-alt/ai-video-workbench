import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {request} from './studio-ai.mjs'
import {extractJson} from './ai-controller.mjs'
import {change,write} from './studio-store.mjs'
import {MODES} from './studio-original.mjs'
import {analyzeRhythm} from './studio-rhythm.mjs'

const round=n=>Number(n.toFixed(3))
const str=v=>typeof v==='string'?v.trim():''
const between=(arr,a,b)=>(arr||[]).filter(t=>t>=a&&t<b)
const fmt=(a,b)=>`${round(a)}–${round(b)}s`
const refScript=fileURLToPath(new URL('./studio-reference-cuts.py',import.meta.url))

// A shot need not be a platform task. Keep short cuts inside the same scene;
// favor real cuts and gaps in speech, not one 4s generation per flash frame.
function speechInRange(lines,a,b){
 const result=[]
 for(const {start,end,text,words} of lines){
  if(end<=a||start>=b)continue
  if(!words?.length||(start>=a&&end<=b)){
   result.push({start:Math.max(a,start),end:Math.min(b,end),text:start>=a?text:''})
   continue
  }
  // Assign each word once, using its midpoint. Never duplicate a line on both sides of a cut.
  const part=words.filter(w=>{const t=Math.min(end-.0001,(w.start+w.end)/2);return t>=a&&t<b})
  if(part.length)result.push({start:Math.max(a,part[0].start),end:Math.min(b,part.at(-1).end),text:part.map(w=>w.text).join('').trim()})
 }
 return result
}
export function divideTimeline(r){
 const total=round(r.durationSec),windows=[]
 if(!(total>0)||!r.shots.length)throw Error('没有可用的视频时间轴')
 let a=0
 const cuts=r.shots.map(s=>round(s.timeStart))
 const speaking=t=>r.transcript.some(l=>l.start<t&&l.end>t)
 while(total-a>14.5){
  const target=a+Math.min(12,(total-a)/Math.ceil((total-a)/14.5))
  const valid=t=>t>=a+4&&t<=a+14.5&&t<=total-4
  const score=t=>Math.abs(target-t)+(speaking(t)?3:0)
  const best=arr=>arr.filter(valid).sort((x,y)=>score(x)-score(y))[0]
  const end=best(cuts)??best([...r.transcript.map(x=>round(x.end)),round(target)])
  if(!end)throw Error('无法按视频模型限制划分片场')
  windows.push([a,end]);a=end
 }
 windows.push([a,total])
 const rows=[]
 windows.forEach(([start,end],scene)=>{
  r.shots.forEach((shot,i)=>{
   const a=Math.max(start,round(shot.timeStart)),b=Math.min(end,round(shot.timeEnd))
   if(b<=a)return
   const lines=speechInRange(r.transcript,a,b)
   rows.push({index:rows.length+1,scene:scene+1,shot:i+1,continuation:a>round(shot.timeStart),timeStart:a,timeEnd:b,durationSec:round(b-a),motionTimes:between(shot.motionTimes,a,b),onsets:between(r.onsetTimes,a,b),lines,originalLine:lines.map(l=>l.text).join(' ')})
  })
 })
 if(!rows.length||rows[0].timeStart!==0||rows.at(-1).timeEnd!==total||rows.some((x,i)=>i&&rows[i-1].timeEnd!==x.timeStart))throw Error('视频时间轴有空档或重叠，已停止复刻')
 return {windows,rows}
}
import {visualDirection} from './studio-confirmation.mjs'
function policy(plan){
 const {mode,visual,dialogue,requested}=plan
 if(mode==='exact')return '1:1 原样复刻。不增删角色、镜头、台词、梗、产品或剧情。visual 与 originalVisual 相同。'
 const rule=mode==='replace'?'只做指定微调。没点名的元素和台词原样保留。不融新梗。':`自由融梗。${requested?'使用指定梗':'从给出的真实梗库中挑 1–2 个适合原片的梗'}，把梗变成原动作的因果或原台词的反转，不能额外加镜头。`
 return {rule,画面改动:visual||(mode==='replace'?'原样保留':'按梗设计'),台词改动:dialogue||(mode==='replace'?'原样保留':plan.muteTranscript?'不添加台词':'按原节奏融梗')}
}
export function lockShots(data,rows,plan){
 if(!Array.isArray(data.shots)||data.shots.length!==rows.length)throw Error(`AI 分镜行数不匹配：需要 ${rows.length} 行，实际 ${data.shots?.length||0} 行。未采用错位结果。`)
 const keepLines=plan.mode==='exact'||((plan.mode==='replace'||plan.muteTranscript)&&!plan.dialogue)
 const keepVisual=plan.mode==='exact'||(plan.mode==='replace'&&!plan.visual)
 return rows.map((row,i)=>{
  const sh=data.shots[i]
  if(sh?.index!==i+1||!str(sh.originalVisual)||!str(sh.action)||(!keepVisual&&!str(sh.visual)))throw Error(`第 ${row.index} 行缺少原画面、目标画面、动作或顺序不符，未采用`)
  const originalVisual=str(sh.originalVisual)
  return {...row,originalVisual,visual:keepVisual?originalVisual:str(sh.visual),action:str(sh.action),camera:str(sh.camera),dialogueSlot:keepLines?(plan.muteTranscript?'':row.originalLine):str(sh.dialogueSlot),emotion:str(sh.emotion),laughPoint:sh.laughPoint===true,onScreenText:str(sh.onScreenText),sfx:str(sh.sfx)}
 })
}
export function buildScenes(tpl){
 return tpl.windows.map(([start,end],i)=>{
  const shots=tpl.shots.filter(x=>x.scene===i+1)
  const timing=s=>fmt(s.timeStart-start,s.timeEnd-start)
  const voice=s=>tpl.muteTranscript?'已忽略':s.lines.map(l=>fmt(l.start-start,Math.min(l.end,end)-start)).join(',')||'—'
  const field=key=>shots.filter(s=>s[key]).map(s=>`${timing(s)} ${s[key]}`).join('\n')
  const id='sc-'+(i+1)
  return {id,index:i+1,title:`${MODES[tpl.mode]} · ${fmt(start,end)}`,timeStart:start,timeEnd:end,durationSec:round(end-start),summary:field('visual'),action:field('action'),dialogue:field('dialogueSlot'),camera:field('camera'),onScreenText:field('onScreenText'),sfx:field('sfx'),
   constraints:[`原片时间轴锁定：${fmt(start,end)}。下列切点为本场相对秒，动作说明中的原片绝对秒需减 ${start}。${tpl.bindVideo?'按本场视频参考还原动作、速度和切点；人物造型与台词以本场目标稿为准。':''}`,
    ...shots.map(s=>`${timing(s)} 原镜${s.shot}${s.continuation?'续接，不切镜':''}｜动作峰 ${s.motionTimes.map(t=>round(t-start)).join(',')||'—'}｜声音起音 ${s.onsets.map(t=>round(t-start)).join(',')||'—'}｜原发声窗 ${voice(s)}`),
    '保持以上镜次、停顿与动作方向，不延长剧情。平台整秒余量只延续尾态，粗剪按原时长截取。'].join('\n'),
   refIds:[],refs:[],promptText:'',promptStatus:'draft',promptFile:'',promptSavedAt:null}
 })
}
async function prepareRefs(file,tmp,windows){
 const {stdout}=await promisify(execFile)(process.env.STUDIO_PYTHON || (process.platform==='win32'?'python':'python3'),['-I','-B','-X','utf8',refScript,file,tmp,JSON.stringify(windows)],{windowsHide:true,timeout:180000})
 const names=JSON.parse(stdout)
 if(names.length!==windows.length||names.some(n=>!/^ref-\d{3}\.mp4$/.test(n)))throw Error('参考分段生成不完整')
 return names
}
export async function analyzeFidelity({file,tmp,plan,source,controller,project,phase,markdown},invoke=request){
 const r=await analyzeRhythm(file,tmp,phase)
 if(r.shots.some(s=>!s.frameIndices.length))throw Error('镜头过密，360 格仍无法覆盖每镜，请分段提供原片；未让模型猜测缺失画面')
 const {windows,rows}=divideTimeline(r)
 if(r.transcript.length)r.warnings.push(plan.muteTranscript?'原声转录仅供参考，未按对白回填。':'机器转录可能含歌词或同音错字，采用前请对照原声核实。')
 const analysisId=randomUUID(),begin=Date.now(),shots=[],parts=[],used=new Set()
 let meta
 // Limit response length on fast-cut compilations. Each call sees only its own contact sheets.
 for(let offset=0;offset<rows.length;offset+=48){
  const batch=rows.slice(offset,offset+48),lo=batch[0].timeStart,hi=batch.at(-1).timeEnd
  const selected=r.frameTimes.map((ts,i)=>({i,ts})).filter(({ts})=>ts.some(t=>t>=lo&&t<hi))
  if(!selected.length)throw Error('该段没有对应画面，未交给模型猜测')
  const timeline={durationSec:r.durationSec,audioStatus:r.audioStatus,sheets:selected.map(x=>x.ts),rows:batch.map((s,i)=>({...s,index:i+1,...(plan.muteTranscript?{lines:[],originalLine:''}:{})})),previous:shots.at(-1)?.visual||'',previousMemeIds:[...used]}
  phase(`逐镜看图与核对台词 · ${offset+1}–${offset+batch.length}/${rows.length} 行，${selected.length} 张时序图`)
  const pool=!plan.requested&&used.size?plan.memes.filter(m=>used.has(m.id)):plan.memes
  const res=await invoke('fidelity',{POLICY:project?.recipe&&plan.mode!=='exact'?{...policy(plan),制作单:visualDirection(project)}:policy(plan),ORIGIN:plan.origin||path.basename(file),TIMELINE:timeline,MEMES:pool},controller,selected.map(x=>r.images[x.i]))
  const data=extractJson(res.text)
  if(plan.mode==='remix'){
   if(!Array.isArray(data.usedMemeIds)||data.usedMemeIds.some(id=>!pool.some(m=>m.id===id)))throw Error('AI 返回了梗库外的条目，未采用')
   data.usedMemeIds.forEach(id=>used.add(id))
   if(!plan.requested&&used.size>2)throw Error('AI 自选超过两个梗，未采用')
  }
  shots.push(...lockShots(data,batch,plan));parts.push(data);meta=res
 }
 if(plan.mode==='remix'&&(!used.size||(plan.requested&&plan.memes.some(m=>!used.has(m.id)))))throw Error('没有用齐目标梗，未将结果标为融梗成功')
 const usedMemes=plan.memes.filter(m=>used.has(m.id)).map(({id,name})=>({id,name}))
 const join=k=>parts.map(p=>str(p[k])).filter(Boolean).join('；')
 const template={analysisId,mode:plan.mode,bindVideo:plan.bindVideo,muteTranscript:plan.muteTranscript,title:str(parts[0].title)||'原片复刻',sourceSummary:join('sourceSummary'),coreRhythm:{structure:join('structure'),beatSlots:windows.map(([a,b],i)=>({beat:fmt(a,b),what:`片场 ${i+1}`}))},windows,shots,usedMemes,replicatePrompt:join('notes'),
  evidence:{durationSec:r.durationSec,fps:r.fps,shotCount:r.shots.length,frameCount:r.frameTimes.flat().length,sheetCount:r.images.length,audioStatus:r.audioStatus,onsetCount:r.onsetTimes.length,warnings:r.warnings,transcript:r.transcript}}
 const result={template,model:meta.model,controller:meta.controller,elapsedMs:Date.now()-begin,source}
 if(!project)return result
 phase('保存时间轴、转录和时序图'+(plan.bindVideo?'，准备分场动作参考':''))
 const names=plan.bindVideo?await prepareRefs(file,tmp,windows):[]
 const rel=`文稿素材/原片复刻/${analysisId}`,dir=path.join(project.dirPath,rel)
 const fileRel=rel+'/逐镜稿.md'
 const references=names.map((_,i)=>`视频素材/参考动作/原片节奏-${analysisId}-${i+1}.mp4`)
 const reviewFile=project.recipe?rel+'/原片'+path.extname(file).toLowerCase():undefined
 const saved={...result,...(reviewFile?{reviewFile}:{}),createdAt:new Date().toISOString(),file:fileRel,references,saved:true}
 change(project.id,p=>{
  if(p.replicate?.createdAt!==project.replicate?.createdAt)throw Error('已有另一份分析完成，请刷新核对，不覆盖较新结果')
  fs.mkdirSync(dir,{recursive:true})
  if(reviewFile)fs.copyFileSync(file,path.join(p.dirPath,reviewFile),fs.constants.COPYFILE_EXCL)
  r.images.forEach((image,i)=>fs.copyFileSync(image,path.join(dir,`时序-${i+1}.jpg`),fs.constants.COPYFILE_EXCL))
  write(path.join(dir,'时间轴.json'),JSON.stringify({...r,images:r.images.map((_,i)=>`时序-${i+1}.jpg`),windows},null,2))
  write(path.join(p.dirPath,fileRel),markdown(template,false))
  names.forEach((name,i)=>fs.copyFileSync(path.join(tmp,name),path.join(p.dirPath,references[i]),fs.constants.COPYFILE_EXCL))
  p.replicate=saved
 })
 return saved
}

export function applyFidelity({id,template,replaceExisting,revision},markdown){
 const project=change(id,(p,previousRevision)=>{
  const result=p.replicate,t=result?.template
  if(!t?.analysisId||template.analysisId!==t.analysisId)throw Error('复刻稿已更新，请刷新后再采用')
  if(revision&&revision!==previousRevision)throw Error('项目已在别处更新，请刷新后再采用')
  if(p.pipeline?.status==='running'||p.tasks.length||p.roughcut?.clips?.length)throw Error('此项目已有任务或剪辑，请新建复刻项目以免错绑旧素材')
  if((p.scriptMd?.trim()||p.scenes.length||p.useCsv)&&!replaceExisting)throw Error('已有脚本或分镜，请确认备份后替换')
  const scenes=buildScenes(t)
  if(t.bindVideo&&result.references.length!==scenes.length)throw Error('缺少参考视频分段')
  if(p.scriptMd?.trim()||p.scenes.length||p.useCsv)write(path.join(p.dirPath,'文稿素材',`采用复刻前-${randomUUID()}.json`),JSON.stringify(p,null,2))
  const retained=p.refs.filter(r=>!r.fidelityId)
  if(retained.length+result.references.length>60)throw Error('参考素材将超过 60 条，请另建项目')
  let next=Math.max(0,...p.refs.map(x=>Number(x.id.slice(4))))
  result.references.forEach((relFile,i)=>{
   const file=path.join(p.dirPath,relFile)
   if(!fs.statSync(file,{throwIfNoEntry:false})?.isFile())throw Error('原片参考分段已移走，请重新分析')
   const rid='ref-'+(++next)
   retained.push({id:rid,fidelityId:t.analysisId,kind:'video',name:path.basename(file),file,relFile,relPath:relFile,note:`原片节奏参考 · ${fmt(...t.windows[i])}，按逐镜稿控制外观、台词，仅参考动作与切点`,url:'',uploadedAt:null,createdAt:p.updatedAt})
   scenes[i].refs=scenes[i].refIds=[rid]
  })
  p.refs=retained;p.scenes=scenes;p.scriptMd=markdown(t,true);p.useCsv=false;p.stickman={};p.review=null
  p.replicateSource=result.source
  p.scriptSource={type:'replicate',mode:t.mode,analysisId:t.analysisId,controller:result.controller,modelLabel:result.model,createdAt:p.updatedAt,memes:t.usedMemes,sourceDuration:t.evidence.durationSec}
 })
 return {ok:true,project}
}
