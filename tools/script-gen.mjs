// 每个创作任务独立保存，后台工作进程只调用统一主控。
import {readFileSync,writeFileSync,existsSync,mkdirSync,readdirSync,statSync,renameSync} from 'node:fs'
import {resolve,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {load} from './validate.mjs'
import {checkSelection,scriptSeconds,scriptStyle,readRules} from './script-rules.mjs'
import {formatFiguresForPrompt,listFigures} from './figures.mjs'
import {localMediaFile} from './lib.mjs'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const jobsDir=resolve(root,'scripts/jobs')
const RUNNING_LIMIT=25*60*1000
const WORKER_TIMEOUT_MS=20*60*1000
const feedbackJson=resolve(root,'data/script-feedback.json')
export const MODELS={
 writer:{id:'writer',label:'编剧',vendor:'',desc:'按简报写作与改稿'},
 reviewer:{id:'reviewer',label:'审稿',vendor:'',desc:'检查结构与可拍性'},
 vision:{id:'vision',label:'视觉',vendor:'',desc:'处理画面与镜头描述'}
}

function motionForJob(m){
 if(!m)return null
 const {refType,note}=m
 const refPath=localMediaFile(m.refPath)?.rel||null
 return {refType,refPath,note}
}
function audioForJob(a){
 if(!a)return null
 const {title,hook,verified}=a
 return {title,hook,verified}
}

function isStale(job){
 return job.state==='running'&&Date.now()-new Date(job.createdAt).getTime()>RUNNING_LIMIT
}

function formatMotionLine(m){
 if(!m||typeof m!=='object')return '无（缺动作参考）'
 m=motionForJob(m)
 const typeMap={skeleton:'动作骨架',depth:'深度图',video:'原舞视频',plan:'待补参考'}
 const parts=[
  `类型：${typeMap[m.refType]||m.refType||'未知'}`,
  m.refPath?`参考文件：${m.refPath}`:'参考文件：未配置',
  m.note?`说明：${m.note}`:''
 ].filter(Boolean)
 return parts.join('｜')
}

function formatAudioLine(a){
 if(!a||typeof a!=='object')return '未配置，需确认可用配乐'
 const parts=[
  a.title?`歌名：《${a.title}》`:'歌名：未标注',
  a.hook?`核心 Hook：${a.hook}`:'',
  `状态：${a.verified?'已核验原版配乐':'待核验'}`
 ].filter(Boolean)
 return parts.join('｜')
}

function memeLine(x,isMain){
 const risks=(Array.isArray(x.risks)?x.risks:[]).join('；')||'无'
 const st=x.status==='active'?'可初筛':x.status==='caution'?'待核实（热度/风险尚未核实）':x.status
 const heat=x.heat?`${x.heat.platform||'平台'} · ${x.heat.metric||'指标'} ${x.heat.value??'—'}（${x.heat.date||'日期未知'}）`:'无播放量证据（待核实）'
 const motionLine=`\n  - 动作参考素材（motion）：${formatMotionLine(x.motion)}`
 const audioLine=`\n  - 原版配乐（audio）：${formatAudioLine(x.audio)}`
 const anchorLine=x.anchor?`\n  - 0.5s 识别锚点（anchor）：${x.anchor}`:''
 const u=x.understanding&&typeof x.understanding==='object'?x.understanding:null
 const uVal=k=>{const s=String(u?.[k]??'').trim();return s||'未收录'}
 const card=u
  ?`\n  - 【理解卡｜动作逐拍拆解】：${uVal('beats')}\n  - 【理解卡｜节奏与 BGM 特征】：${uVal('rhythm')}\n  - 【理解卡｜笑点/抽象机制】：${uVal('mechanism')}\n  - 【理解卡｜常见二创/搭配】：${uVal('combos')}\n  - 【理解卡｜适用长度/情绪/语境】：${uVal('fit')}\n  - 【理解卡｜边界/雷点】：${uVal('boundaries')}\n  - 【理解卡｜原片台词/字幕】：${uVal('sourceLines')}`
  :`\n  - 【理解卡】：未收录（动作逐拍/节奏/机制/搭配/边界/原台词均未收录；仅基于上方签名与分类拆解，严禁编造原台词）`
 return `- ${isMain?'【主梗】':'【辅梗】'} ${x.name}（id: ${x.id}）｜分类：${x.category}${x.subcategory?' / '+x.subcategory:''}\n  - 动作/玩法签名：${x.signature}\n  - 场景用法：${x.howToUse}\n  - 风险与边界：${risks}\n  - 状态：${st}｜备注：${x.statusNote||'—'}\n  - 热度：${heat}${motionLine}${audioLine}${anchorLine}${card}`
}

function buildMotionAudioInject(mainMeme,style){
 const lines=[]
 const isDance=mainMeme?.category==='舞蹈动作类'||style==='showcase'
 if(localMediaFile(mainMeme?.motion?.refPath)){
  lines.push(`- 动作参考素材：${formatMotionLine(mainMeme.motion)}（硬约束：动作以参考视频为准，严禁脱离参考仅靠文字描述动作）`)
 }else if(isDance){
  lines.push(`- 动作参考素材：[缺动作参考] 当前主梗缺少 motion.refPath`)
 }else{
  lines.push(`- 动作参考素材：无（非动作类主梗）`)
 }
 lines.push(`- 原版配乐：${formatAudioLine(mainMeme?.audio)}（优先使用已获许可、节奏匹配的曲目，未核实项明确标注）`)
 if(mainMeme?.anchor)lines.push(`- 0.5s 识别锚点：${mainMeme.anchor}`)
 return lines.join('\n')
}

export function buildPrompt({style='story',duration,brief,elements,extra,tendency,lineDrafts=[],memeLines,memory,figuresText,mainMeme,chosen=[]}){
 const t=readFileSync(resolve(root,'prompts/script-model.md'),'utf8')
 let mem=String(memory||'').trim()
 if(mem.length>4000)mem='…（更早记录已省略）\n'+mem.slice(-4000)
 const styleLabel=style==='showcase'
  ?`showcase（动作卡点展示型：${duration}s、无复杂剧情、无对白、按参考动作展示节奏和可见反馈）`
  :'story（剧情型：以角色目标、阻力和结果推进故事）'
 const rules=readRules(style)
 const hints=chosen.filter(row=>rules.has(row.id)).map(row=>`- ${row.id}｜${rules.get(row.id)}`).join('\n')
 const map={
  '{{片型}}':styleLabel,
  '{{动作与配乐硬注入}}':buildMotionAudioInject(mainMeme,style),
  '{{模型记忆}}':mem||'（本次未附反馈）',
  '{{目标时长}}':String(duration),
  '{{产品简报}}':brief,
  '{{必现元素}}':elements,
  '{{补充要求}}':extra||'（无）',
  '{{风格倾向}}':tendency||'（用户未指定，由你根据梗与产品决定，但必须统一）',
  '{{备选台词}}':lineDrafts.length?lineDrafts.map((x,i)=>`${i+1}. ${x}`).join('\n'):'（无）',
  '{{已选梗}}':(memeLines||'无')+(hints?'\n\n### 可借用的结构（仅供改编参考）\n'+hints:''),
  '{{可用常用形象}}':figuresText||'（暂无常用形象）'
 }
 // 一次替换，避免简报或真实反馈中的 {{...}} 再次展开为其他资料。
 return t.replace(/\{\{[^{}\n]+\}\}/g,k=>Object.hasOwn(map,k)?String(map[k]??''):k)
}

export function createScriptJob(body={}){
 const ids=Array.isArray(body.ids)?body.ids.map(String):[]
 if(ids.length<1)throw Error('至少选择 1 条梗（主梗）；辅梗条数不限')
 if(new Set(ids).size!==ids.length)throw Error('已选梗存在重复 id')
 const mainId=String(body.mainId||ids[0])
 if(!ids.includes(mainId))throw Error('主梗必须在已选梗列表中')
 const modelId=String(body.model||'writer')
 if(!Object.hasOwn(MODELS,modelId))throw Error('不支持的模型：'+modelId)
 const model=MODELS[modelId]
 const style=scriptStyle(body.style)
 const duration=scriptSeconds(body.duration)
 const brief=String(body.brief??'').trim()
 if(!brief)throw Error('请填写产品简报')
 if(brief.length>6000)throw Error('产品简报过长（≤6000 字）')
 const elements=String(body.elements??'').trim()
 if(!elements)throw Error('请填写必现元素')
 if(elements.length>1000)throw Error('必现元素过长（≤1000 字）')
 const extra=String(body.extra??'').trim()
 if(extra.length>3000)throw Error('补充要求过长（≤3000 字）')
 const tendencyTags=(Array.isArray(body.tendency)?body.tendency:[]).map(x=>String(x).trim()).filter(Boolean).slice(0,12)
 const tendencyExtra=String(body.tendencyExtra??'').trim()
 if(tendencyExtra.length>800)throw Error('倾向补充描述过长（≤800 字）')
 const tendency=[tendencyTags.join('、'),tendencyExtra].filter(Boolean).join('；')
 const lineDrafts=(Array.isArray(body.lineDrafts)?body.lineDrafts:[]).map(x=>String(x).trim()).filter(Boolean).slice(0,12)
 const rawFigIds=Array.isArray(body.figureIds)?[...new Set(body.figureIds.map(x=>String(x).trim()).filter(Boolean))].slice(0,24):[]
 const enabledFigures=listFigures({enabledOnly:true}).items
 const figureMap=new Map(enabledFigures.map(f=>[f.id,f]))
 const figureIds=rawFigIds.filter(id=>figureMap.has(id))
 const figureNames=figureIds.map(id=>figureMap.get(id).name)
 const rows=load()
 const chosen=ids.map(id=>rows.find(x=>x.id===id))
 if(chosen.some(x=>!x))throw Error('有梗 id 未在库中找到，请刷新梗库后重试')
 const mainMeme=chosen.find(x=>x.id===mainId)
 checkSelection(chosen,mainMeme,style)
 if(existsSync(jobsDir)){
  for(const id of readdirSync(jobsDir)){
   try{
    const j=JSON.parse(readFileSync(join(jobsDir,id,'job.json'),'utf8'))
    if(j.state==='running'&&!isStale(j))throw Error(`已有脚本任务在生成中（${j.modelLabel||j.model}），等它完成后再提交`)
   }catch(e){
    if(String(e.message).startsWith('已有脚本任务'))throw e
   }
  }
 }
 const feedback=loadFeedback()
 const createdAt=new Date().toISOString()
 const id='job-'+Date.now().toString(36)+'-'+randomBytes(3).toString('hex')
 const dir=join(jobsDir,id)
 const memoryText=body.useFeedback===true?feedbackForTicket(feedback,{modelId,style,mainId,ids,duration}):''
 mkdirSync(dir,{recursive:true})
 const figuresText=formatFiguresForPrompt(figureIds)
 const prompt=buildPrompt({style,duration,brief,elements,extra,tendency,lineDrafts,chosen,memeLines:chosen.map(x=>memeLine(x,x.id===mainId)).join('\n'),memory:memoryText,figuresText,mainMeme})
 writeFileSync(join(dir,'ticket.md'),prompt,'utf8')
 const job={
  id,state:'running',controller:modelId,model:modelId,modelLabel:model.label,style,
  duration,mainId,ids,names:chosen.map(x=>x.name),mainName:mainMeme.name,
  motion:motionForJob(mainMeme.motion),audio:audioForJob(mainMeme.audio),anchor:mainMeme.anchor||null,
  brief,elements,extra,tendency,figureIds,figureNames,createdAt,memoryCount:memoryText?memoryText.split('\n').filter(x=>x.startsWith('- ')).length:0
 }
 saveJob(job)
 const child=spawn(process.execPath,[resolve(root,'tools/script-worker.mjs'),id],{detached:true,stdio:'ignore',cwd:root,windowsHide:true})
 child.once('error',()=>{
  saveJob({...job,state:'failed',error:'无法启动脚本任务',finishedAt:new Date().toISOString()})
 })
 child.unref()
 return readScriptJob(id)
}

export function saveJob(job){
 if(!/^job-[a-z0-9]+-[a-f0-9]+$/.test(job.id))throw Error('任务 ID 无效')
 const file=join(jobsDir,job.id,'job.json')
 const temp=file+'.'+randomBytes(6).toString('hex')+'.tmp'
 writeFileSync(temp,JSON.stringify(job,null,2),{flag:'wx'})
 renameSync(temp,file)
}

export function readScriptJob(id){
 const sid=String(id||'')
 if(!/^job-[a-z0-9]+-[a-f0-9]+$/.test(sid))throw Error('任务 ID 无效')
 const dir=join(jobsDir,sid)
 const jf=join(dir,'job.json')
 if(!existsSync(jf))throw Error('任务不存在')
 const job=JSON.parse(readFileSync(jf,'utf8'))
 if(isStale(job)){job.state='failed';job.error=job.error||'超过 25 分钟仍无结果，任务可能已中断';job.stale=true}
 const rf=join(dir,'result.md')
 if(existsSync(rf))job.result=readFileSync(rf,'utf8')
 const end=job.finishedAt?new Date(job.finishedAt).getTime():Date.now()
 job.elapsedSec=Math.max(0,Math.round((end-new Date(job.createdAt).getTime())/1000))
 job.feedback=loadFeedback().filter(x=>x.jobId===job.id)
 return job
}

export function listScriptJobs(limit=10){
 if(!existsSync(jobsDir))return []
 const items=[]
 for(const id of readdirSync(jobsDir)){
  if(!id.startsWith('job-'))continue
  const jf=join(jobsDir,id,'job.json')
  if(!existsSync(jf))continue
  try{
   const j=JSON.parse(readFileSync(jf,'utf8'))
   if(isStale(j)){j.state='failed';j.error=j.error||'超过 25 分钟仍无结果'}
   items.push({
    id:j.id,state:j.state,model:j.model,modelLabel:j.modelLabel,style:j.style||'story',duration:j.duration,
    names:j.names,mainName:j.mainName,createdAt:j.createdAt,finishedAt:j.finishedAt||null,
    error:j.error||null,mtime:statSync(jf).mtimeMs
   })
  }catch{}
 }
 items.sort((a,b)=>b.mtime-a.mtime)
 return items.slice(0,limit)
}

// 结构化回忆，不把整本 Markdown 或已被纠正的旧意见喂给下一条。
// 旧记录没有片型/ID 时仍保留在历史里，不能猜它属于哪一类。
export function feedbackForTicket(rows,{modelId,style,mainId,ids,duration}){
 const seen=new Set(), candidates=[]
 for(let i=rows.length-1;i>=0;i--){
  const row=rows[i]
  if(!row||row.model!==modelId||!/^job-[a-z0-9]+-[a-f0-9]+$/.test(row.jobId)||seen.has(row.jobId))continue
  seen.add(row.jobId)
  if(row.style!==style||!Array.isArray(row.ids)||!row.ids.some(id=>ids.includes(id)))continue
  const comment=typeof row.comment==='string'?row.comment.trim():''
  if(!comment)continue // 仅有评分不脑补原因；新评分也会让同稿旧评语失效
  const same=row.mainId===mainId
  const seconds=Number.isSafeInteger(row.duration)?row.duration:null
  const close=seconds!==null&&Math.abs(seconds-duration)<=Math.max(3,duration*.2)
  const quote=JSON.stringify({来源:row.jobId,关联:same?'同主梗':'仅部分重叠',旧稿秒数:seconds,
   评价:({good:'满意',ok:'一般',bad:'不满意'})[row.rating]||'未评分',意见:comment})
  candidates.push({index:i,rank:(same?4:0)+(close?1:0),quote})
 }
 candidates.sort((a,b)=>b.rank-a.rank||b.index-a.index)
 const selected=[]
 let left=3900
 for(const {quote} of candidates){
  const line='- '+quote
  if(line.length+1>left)continue // 保持完整意见，避免断在否定或转折前
  selected.push(line);left-=line.length+1
  if(selected.length===5)break
 }
 return selected.join('\n')
}

function loadFeedback(){
 if(!existsSync(feedbackJson))return []
 try{
  const j=JSON.parse(readFileSync(feedbackJson,'utf8').replace(/^\uFEFF/,''))
  if(Array.isArray(j)&&j.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))return j
 }catch{}
 throw Error('脚本反馈库无法读取，请先核对或恢复备份；未覆盖原反馈')
}

function extractTitle(md,fallback){
 const m=String(md||'').match(/^#\s+(.+)$/m)
 if(!m)return fallback||'未命名脚本'
 return m[1].replace(/^[《【]|[》】]$/g,'').trim().slice(0,80)||fallback||'未命名脚本'
}

// 兼容原查询接口，按需从本工作台的反馈生成视图，不生成提示词目录下的副本。
export function readModelMemory(modelId='writer'){
 if(!modelId)modelId='writer'
 if(!Object.hasOwn(MODELS,modelId))throw Error('不支持的模型：'+modelId)
 const rows=loadFeedback().filter(row=>row.model===modelId)
 const text=rows.map(row=>`- ${row.createdAt}｜${row.title}｜${row.ratingLabel||'未评分'}｜${row.comment||''}`).join('\n')
 return {model:modelId,label:MODELS[modelId].label,file:'',text,entries:rows.length}
}

export function addScriptFeedback(body={}){
 const jobId=String(body.jobId||'')
 if(!/^job-[a-z0-9]+-[a-f0-9]+$/.test(jobId))throw Error('任务 ID 无效')
 const dir=join(jobsDir,jobId)
 const jf=join(dir,'job.json')
 if(!existsSync(jf))throw Error('任务不存在')
 const job=JSON.parse(readFileSync(jf,'utf8'))
 if(job.state!=='done'||!existsSync(join(dir,'result.md')))throw Error('这个任务还没有生成完的脚本，暂不能提意见')
 const rating=['good','ok','bad'].includes(body.rating)?body.rating:''
 const comment=String(body.comment??'').trim()
 if(!rating&&!comment)throw Error('请写点意见，或者至少选一个评价')
 if(comment.length>2000)throw Error('意见过长（≤2000 字）')
 const modelId=job.model
 if(!Object.hasOwn(MODELS,modelId))throw Error('该任务的模型已不在支持列表：'+modelId)
 const labels={good:'满意',ok:'一般',bad:'不满意'}
 const now=new Date()
 const title=extractTitle(readFileSync(join(dir,'result.md'),'utf8'),job.mainName)
 const rec={
  id:'fb-'+Date.now().toString(36)+'-'+randomBytes(3).toString('hex'),
  jobId,model:modelId,modelLabel:job.modelLabel||MODELS[modelId].label,
  rating,ratingLabel:labels[rating]||'',comment,createdAt:now.toISOString(),
  style:job.style||null,mainId:job.mainId||null,ids:job.ids||[],
  duration:job.duration,names:job.names||[],mainName:job.mainName||'',title
 }
 const list=loadFeedback()
 list.push(rec)
 // 历史完整留存，工单只取相关记录。写完临时文件再切换，防写盘中断清空历史。
 mkdirSync(resolve(root,'data'),{recursive:true})
 const draft=feedbackJson+'.'+rec.id+'.tmp'
 writeFileSync(draft,JSON.stringify(list,null,2),{encoding:'utf8',flag:'wx'})
 renameSync(draft,feedbackJson)
 return {...rec,memoryCount:list.filter(x=>x.model===modelId).length}
}

export const SCRIPT_PATHS={root,jobsDir,WORKER_TIMEOUT_MS,feedbackJson}
