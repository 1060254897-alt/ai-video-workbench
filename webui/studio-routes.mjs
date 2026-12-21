// Studio 制作台 API 路由：/api/studio/*
// 由 server.mjs 调用：handleStudio({method,p,q,b,req,res,json}) -> boolean(是否已处理)
import {existsSync,statSync,createReadStream} from 'node:fs'
import {resolve,sep,extname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {getAiConfig} from '../tools/ai-controller.mjs'

import {handlePlay} from './studio-play-routes.mjs'
import {guardProduction,productionState,requireCurrent,dispatchKey,sceneKey} from '../tools/studio-confirmation.mjs'
import {initial,normalize} from './public/studio-recipe.mjs'
const STORE_URL = '../tools/studio-store.mjs'
import {handleV2,startJob,viewJob} from '../tools/studio-v2.mjs'
import {memesByIds} from '../tools/studio-replicate.mjs'
import {replicationPlan,replicationLibrary} from '../tools/studio-original.mjs'
import {detail} from '../tools/studio-workflow.mjs'
import {usableTake} from '../tools/studio-roughcut.mjs'
import {advancePipeline,buildSubmitPreview,approvePipeline,returnPipeline,startPipeline,updatePipelineConfig} from '../tools/studio-pipeline.mjs'
import {getFigure,listFigures,resolveFigureImage} from '../tools/figures.mjs'
import {extractTextFromFile,extractFromBase64} from '../tools/script-extract.mjs'
import {readNasConfig,saveNasConfig,searchNasScripts,assertInsideNas} from '../tools/studio-nas.mjs'
import {resolveIterateFile} from '../tools/studio-iterate.mjs'
import {resolveBsegFile} from '../tools/studio-bsegments.mjs'

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8'
}

async function store() { return import(STORE_URL) }

function safeChild(baseDir, rel) {
  const dir = resolve(baseDir)
  const full = resolve(dir, String(rel || ''))
  if (full !== dir && !full.startsWith(dir + sep)) throw Error('非法文件路径')
  return full
}

function serveStudioMedia(req, res, project, file) {
  const full = safeChild(project.dirPath, file)
  if (!existsSync(full) || !statSync(full).isFile()) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: '文件不存在' }))
    return
  }
  const st = statSync(full)
  const type = MIME[extname(full).toLowerCase()] || 'application/octet-stream'
  if(type==='image/svg+xml')res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
  if (req.method === 'HEAD') {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' })
    return res.end()
  }
  const range = req.headers.range
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    if (m) {
      let start = m[1] ? Number(m[1]) : 0
      let end = m[2] ? Number(m[2]) : st.size - 1
      if (!m[1] && m[2]) { start = Math.max(0, st.size - Number(m[2])); end = st.size - 1 }
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` })
        return res.end()
      }
      end = Math.min(end, st.size - 1)
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes'
      })
      return createReadStream(full, { start, end }).pipe(res)
    }
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' })
  createReadStream(full).pipe(res)
}

function serveAbsoluteMedia(req,res,full){
 const st=existsSync(full)?statSync(full):null
 if(!st||!st.isFile()){res.writeHead(404,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'文件不存在'}));return}
 const type=MIME[extname(full).toLowerCase()]||'application/octet-stream'
 if(req.method==='HEAD'){res.writeHead(200,{'Content-Type':type,'Content-Length':st.size,'Accept-Ranges':'bytes'});res.end();return}
 const range=req.headers.range
 if(range){const m=/bytes=(\d*)-(\d*)/.exec(range);if(m){let start=m[1]?Number(m[1]):0;let end=m[2]?Number(m[2]):st.size-1;if(!m[1]&&m[2]){start=Math.max(0,st.size-Number(m[2]));end=st.size-1}if(Number.isNaN(start)||Number.isNaN(end)||start>end||start>=st.size){res.writeHead(416,{'Content-Range':'bytes */'+st.size});res.end();return}end=Math.min(end,st.size-1);res.writeHead(206,{'Content-Type':type,'Content-Range':'bytes '+start+'-'+end+'/'+st.size,'Content-Length':end-start+1,'Accept-Ranges':'bytes'});createReadStream(full,{start,end}).pipe(res);return}}
 res.writeHead(200,{'Content-Type':type,'Content-Length':st.size,'Accept-Ranges':'bytes'});createReadStream(full).pipe(res)
}

async function modelsOf(s) {
  let models = s.STUDIO_MODELS || []
  if (!models.length) {
    try { models = (await import('../tools/studio-platform.mjs')).PLATFORM_MODELS || [] } catch {}
  }
  return models
}

async function configPayload() {
  const s = await store()
  const cfg = s.getConfig()
  const models = await modelsOf(s)
  const ai = getAiConfig()
  return {
    ...cfg,
    models,
    ratios: ['9:16', '16:9', '1:1', '4:3', '3:4'],
    resolutions: ['480p', '720p', '1080p'],
    controller: ai.controller,
    controllers: ai.options, ai, aiControllers: ai.options
  }
}

async function createProject(b) {
  const s = await store()
  const cfg = s.getConfig()
  const now = new Date()
  let scriptMd = String(b.scriptMd || '')
  let brief = String(b.brief || '')
  let style = b.style === 'showcase' ? 'showcase' : (b.style === 'story' ? 'story' : '')
  let jobMotion = null
  let jobAudio = null
  let scriptSource = { type: 'paste', jobId: null, modelLabel: '', memes: [], createdAt: now.toISOString() }
  if (b.fromJob || b.scriptJobId) {
    const { readScriptJob } = await import('../tools/script-gen.mjs')
    let job
    try { job = readScriptJob(String(b.fromJob || b.scriptJobId)) }
    catch(e){if(/不存在|ID 无效/.test(e.message))e.statusCode=404;throw e}
    if (job.state !== 'done') throw Error('所选脚本任务还没生成完（状态：' + job.state + '）')
    if (job.literalIce?.length) throw Error('原工单硬规则校验未通过，请先人工核对')
    if (!job.result || !job.result.trim()) throw Error('所选脚本任务没有结果')
    if (!scriptMd.trim()) scriptMd = job.result
    if (b.brief == null) brief = String(job.brief || '')
    if (!style && job.style) style = job.style === 'showcase' ? 'showcase' : 'story'
    if (job.motion) jobMotion = job.motion
    if (job.audio) jobAudio = job.audio
    const ids = job.ids || []
    const names = job.names || []
    const mainId = job.mainId || ids[0]
    const memes = ids.map((id, i) => ({ id, name: names[i] || id, role: mainId === id ? '主梗' : '辅梗' }))
    scriptSource = {
      type: b.fromJob?'meme':'meme-script',
      style: style || 'story',
      model: job.model, tendency: job.tendency, controller:job.controller,
      jobId: job.id,
      modelLabel: job.modelLabel || job.model || '',
      memes: job.memes ?? (ids.length || !b.fromJob ? memes : undefined),
      figureIds: Array.isArray(job.figureIds) ? job.figureIds : [],
      motion: job.motion || null,
      audio: job.audio || null,
      anchor: job.anchor || null,
      createdAt: job.finishedAt || job.createdAt || now.toISOString(),
      duration: job.duration || null,
      mainName: job.mainName || ''
    }
  }
  if(b.fromMemes){
    const rows=memesByIds(b.fromMemes.ids)
    if(!scriptMd.trim())brief=[brief,...rows.map(m=>[m.name,m.signature,m.howToUse].filter(Boolean).join(' ｜ '))].filter(Boolean).join('\n')
    scriptSource={type:'meme',memes:rows.map(({id,name})=>({id,name})),tendency:b.fromMemes.tendency,createdAt:now.toISOString()}
  }
  const replicateSource=b.sourceType==='replicate'?b.replicateSource:undefined
  if(b.sourceType==='replicate'){
    if(!['path','url','meme','candidate','text'].includes(replicateSource?.kind))throw Error('复刻源无效')
    replicationPlan(replicateSource) // validate before allocating a project directory
    if(replicateSource.kind==='path')s.mediaKind(replicateSource.path)
    scriptSource={type:'replicate',createdAt:now.toISOString()}
  }else if(b.sourceType==='upload')scriptSource.type='upload'
  if (scriptSource.type === 'paste' && style) scriptSource.style = style
  const title=String(b.title||b.dirName||scriptSource.memes?.[0]?.name||(replicateSource?'复刻':'新项目')).trim()
  const dirName=b.dirName||title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,44)+'-'+randomUUID().slice(0,8)
  const spec={...cfg.defaultSpec,...b.spec}
  let project = s.createProject({
    dirName,date:b.date,title,style:style||'story',brief,replicateSource,
    recipe:replicateSource ? normalize(b.recipe ?? initial()) : undefined,
    scriptMd,
    scriptSource,
    spec,
    rootDir:b.rootDir
  })
  // 自动导入主梗动作参考视频（若存在本地 refPath）
  try {
    const refPath = String(b.motionRefPath || jobMotion?.refPath || '').trim()
    const motionType = ['skeleton', 'depth', 'video'].includes(b.motionType || jobMotion?.refType) ? (b.motionType || jobMotion?.refType) : 'skeleton'
    if (refPath && existsSync(refPath) && statSync(refPath).isFile()) {
      const mLabel = motionType === 'depth' ? '深度图' : motionType === 'video' ? '原舞视频' : '动作骨架'
      const note = `[动作参考:${mLabel}] 人物动作姿态与卡点节奏严格以此视频为准`
      project = s.addRef(project.id, { kind: 'video', filePath: refPath, motionType, sourcePath: refPath, note })
    }
  } catch {}
  // 自动导入关联常用形象参考图（job.figureIds + 显式传入 figureIds + 脚本原文提到的启用常用形象，统一取 r1 投喂合规图）
  try {
    const enabledFigs = listFigures({ enabledOnly: true }).items || []
    const wantIds = new Set([
      ...(Array.isArray(b.figureIds) ? b.figureIds : []),
      ...(Array.isArray(scriptSource.figureIds) ? scriptSource.figureIds : [])
    ])
    const scriptText = String(scriptMd || '')
    for (const f of enabledFigs) {
      if (f.name && scriptText.includes(f.name)) wantIds.add(f.id)
    }
    for (const fid of wantIds) {
      const fig = enabledFigs.find(x => x.id === fid)
      const r = fig?.refs?.[0]
      if (!fig || !r?.file) continue
      const info = resolveFigureImage(r.file)
      if (!info.exists) continue
      const ext = extname(info.full) || '.png'
      const safeLabel = String(r.label || '参考图').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 24)
      const note = `[常用形象:${fig.name}|id:${fig.id}] ${r.label || ''}｜${String(fig.visual || fig.summary || '').slice(0, 160)}`
      project = s.addRef(project.id, { kind: 'image', name: `${fig.name}-${safeLabel}${ext}`, filePath: info.full, note })
    }
  } catch {}
  return { project }
}

async function updateProjectRoute(b) {
  const s = await store()
  const patch = b.patch || b
  const allowed = ['title', 'style', 'brief', 'scriptMd', 'useCsv', 'reviewMode', 'checklist', 'pipeline', 'imageSettings', 'spec', 'scenes', 'refs']
  const clean = {}
  for (const k of allowed) if (patch[k] !== undefined) clean[k] = patch[k]
  const project = s.updateProject(String(b.id || ''), clean)
  return { project }
}

async function startSplit(b) {
  const s = await store()
  const project = s.getProject(String(b.id || ''))
  if (!String(project.scriptMd || '').trim() && !(project.useCsv&&project.csv?.rows.length)) throw Error('项目还没有脚本内容，先填写或从梗库导入脚本')
  return startJob('split',async phase=>{
      phase('拆分镜')
      const ai = await import('../tools/studio-ai.mjs')
      const res = await ai.splitScenes(project, { instruction: String(b.instruction || ''), controller: b.controller || undefined })
      const latest=s.getProject(project.id)
      if(project.recipe)guardProduction(latest,{dispatch:dispatchKey(project)})
      if(latest.scriptMd!==project.scriptMd||latest.csv?.updatedAt!==project.csv?.updatedAt)throw Error('脚本或 CSV 已变化，请重新拆分')
      const oldByIndex = new Map((latest.scenes || []).map(sc => [Number(sc.index), sc]))
      const scenes = (res.scenes || []).map(sc => {
        const old = oldByIndex.get(Number(sc.index))
        if(old){sc.id=old.id;sc.refIds=old.refIds}
        if (old && old.promptText && !String(sc.promptText || '').trim()) {
          return {
            ...sc,
            promptText: old.promptText,
            promptFile: old.promptFile || sc.promptFile || '',
            promptSavedAt: old.promptSavedAt || null,
            promptStatus: old.promptStatus || 'ready'
          }
        }
        return sc
      })
      const updated= s.updateProject(project.id, { scenes,lastSkills:res.skillsUsed,replaceScenes:true })
      return { scenes: updated.scenes, model: res.model, modelLabel: res.modelLabel || '', elapsedMs: res.elapsedMs, controller: res.controller || '' }
  })
}

async function startPromptGenerate(b) {
  const s = await store()
  const project = s.getProject(String(b.id || ''))
  const scene = (project.scenes || []).find(x => x.id === String(b.sceneId || ''))
  if (!scene) throw Error('片场不存在')
  return startJob('prompt',async phase=>{
      phase('生成提示词')
      const ai = await import('../tools/studio-ai.mjs')
      const res = await ai.generateScenePrompt(project, scene, { instruction: String(b.instruction || ''), controller: b.controller || undefined })
      const snap=s.getProject(project.id)
      if(project.recipe)guardProduction(snap,{dispatch:dispatchKey(project)})
      const latest=snap.scenes.find(x=>x.id===scene.id)
      if(JSON.stringify(latest)!==JSON.stringify(scene))throw Error('片场已修改，请重新生成提示词')
      s.saveScenePrompt(project.id, scene.id, res.promptText,res.skillsUsed)
      return { sceneId: scene.id, promptText: res.promptText, model: res.model, modelLabel: res.modelLabel || '', elapsedMs: res.elapsedMs, controller: res.controller || '' }
  })
}

function guessExtFromData(dataBase64) {
  const m = /^data:([^;,]+)[;,]/.exec(String(dataBase64 || ''))
  const mt = m ? m[1].toLowerCase() : ''
  const map = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' }
  return map[mt] || ''
}

async function refsRoute(b) {
  const s = await store()
  const id = String(b.id || '')
  let project
  if (b.action === 'add') {
    let name = String(b.name || '')
    const ext = guessExtFromData(b.dataBase64)
    if (ext && name && !/\.[a-z0-9]{2,5}$/i.test(name)) name += ext
    project = s.addRef(id, { kind: b.kind, name, dataBase64: b.dataBase64, filePath: b.filePath, note: b.note || '', motionType: b.motionType, sourcePath: b.filePath || '' })
  } else if (b.action === 'mount-motion') {
    const motionType = ['skeleton', 'depth', 'video'].includes(b.motionType) ? b.motionType : 'skeleton'
    const mLabel = motionType === 'depth' ? '深度图' : motionType === 'video' ? '原舞视频' : '动作骨架'
    let name = String(b.name || '')
    const ext = guessExtFromData(b.dataBase64)
    if (ext && name && !/\.[a-z0-9]{2,5}$/i.test(name)) name += ext
    const baseNote = String(b.note || '').trim() || `人物动作姿态与节奏严格以此${mLabel}参考视频为准`
    const note = baseNote.includes('[动作参考:') ? baseNote : `[动作参考:${mLabel}] ${baseNote}`
    const beforeIds = new Set((s.getProject(id).refs || []).map(r => r.id))
    project = s.addRef(id, { kind: 'video', name, dataBase64: b.dataBase64, filePath: b.filePath, note, motionType, sourcePath: b.filePath || '' })
    const addedRef = (project.refs || []).find(r => !beforeIds.has(r.id))
    if (addedRef && b.bindSceneIds && (project.scenes || []).length) {
      const bindAll = b.bindSceneIds === 'all'
      const targetSet = bindAll ? null : new Set((Array.isArray(b.bindSceneIds) ? b.bindSceneIds : [b.bindSceneIds]).map(String))
      const scenes = project.scenes.map(sc => {
        if (!bindAll && !targetSet.has(sc.id)) return sc
        const ids = [...new Set([...(sc.refIds || []), addedRef.id])]
        return { ...sc, refIds: ids, refs: ids }
      })
      project = s.updateProject(id, { scenes })
    }
  } else if (b.action === 'from-figure') {
    const fig = getFigure(String(b.figureId || ''))
    const refsToAdd = b.refId
      ? (fig.refs || []).filter(r => r.id === String(b.refId))
      : (fig.refs || []).slice(0, 1)
    if (!refsToAdd.length) throw Error('该常用形象暂无参考图可添加')
    for (const r of refsToAdd) {
      const info = resolveFigureImage(r.file)
      if (!info.exists) throw Error('形象参考图文件缺失：' + r.file)
      const ext = extname(info.full) || '.png'
      const safeLabel = String(r.label || '参考图').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 24)
      const note = `[常用形象:${fig.name}] ${r.label || ''}｜${String(fig.visual || fig.summary || '').slice(0, 160)}`
      project = s.addRef(id, { kind: 'image', name: `${fig.name}-${safeLabel}${ext}`, filePath: info.full, note })
    }
  } else if (b.action === 'update') {
    project = s.updateRef(id, b.refId, b.patch || {})
  } else if (b.action === 'remove') {
    project = s.removeRef(id, b.refId)
  } else {
    throw Error('未知 action')
  }
  return { project }
}

function appendTask(s, id, task) {
  if (typeof s.addTask === 'function') {
    const r = s.addTask(id, task)
    return r?.project || s.getProject(id)
  }
  const p = s.getProject(id)
  const updated = s.updateProject(id, { tasks: [...(p.tasks || []), task] })
  if (!(updated.tasks || []).some(t => t.id === task.id)) throw Error('studio-store.updateProject 不接受 tasks')
  return updated
}

function setRefUrl(s, id, refId, url) {
  const patch = { url, uploadedAt: new Date().toISOString() }
  let p = null
  try { p = s.updateRef(id, refId, patch) } catch {}
  let ref = p ? (p.refs || []).find(x => x.id === refId) : null
  if (ref && ref.url===url) return p
  const p0 = s.getProject(id)
  const refs = (p0.refs || []).map(r => r.id === refId ? { ...r, ...patch } : r)
  p = s.updateProject(id, { refs })
  ref = (p.refs || []).find(x => x.id === refId)
  if (ref && ref.url) return p
  throw Error('保存参考素材直链失败（studio-store 未保留 ref.url）')
}

function slotList(n) {
  if (!n) return ''
  return Array.from({ length: n }, (_, i) => i + 1).join(',')
}

const pendingSubmits=new Set()
async function submitTask(b,viaPipeline=false){
  const key=JSON.stringify([b.id,b.sceneId])
  if(pendingSubmits.has(key))throw Error('片场正在提交，先核对任务回执，请勿重复提交')
  pendingSubmits.add(key)
  try{return await submitOne(b,viaPipeline)}finally{pendingSubmits.delete(key)}
}
async function submitOne(b,viaPipeline) {
  const s = await store()
  let project = s.getProject(String(b.id || ''))
  guardProduction(project,b)
  if(project.recipe&&!viaPipeline){
    requireCurrent(project,b)
    if(b.confirmed!==true||b.duration!=null)throw Error('请按已保存的时长核对单场额度')
  }
  const scene = (project.scenes || []).find(x => x.id === String(b.sceneId || ''))
  if (!scene) throw Error('片场不存在')
  if (!String(scene.promptText || '').trim()) throw Error('该片场还没有提示词，请先在提示词工坊生成或填写')

  if(project.recipe&&scene.promptStatus!=='ready')throw Error('该场已变化，请重新核对并保存提示词')
  const ensureIdle=p=>{if(p.recipe&&p.tasks.some(t=>t.sceneId===scene.id&&['processing','queued','submitting'].includes(t.status)))throw Error('该场已有任务进行中，请先核对回执')}
  ensureIdle(project)
  // 先保存提示词（写盘 + 状态 ready）
  const saved = s.saveScenePrompt(project.id, scene.id, scene.promptText)
  project = saved.project
  const sc = (project.scenes || []).find(x => x.id === scene.id)

  const dispatch=dispatchKey(project)
  const verify=()=>{
    if(!dispatch)return
    const current=s.getProject(project.id)
    guardProduction(current,{...b,dispatch});ensureIdle(current)
  }
  const models = await modelsOf(s)
  const modelId = String(b.modelId || project.spec?.modelId || '')
  const model = models.find(m => m.id === modelId)
  if (!model) throw Error('未知模型：' + modelId)
  const ratio = String(b.ratio || project.spec?.aspect || '9:16')
  const resolution = String(b.resolution || project.spec?.resolution || '720p')

  const minD = Number(model.minDuration) || 4
  const maxD = Number(model.maxDuration) || 30
  let dur
  if (b.duration !== undefined && b.duration !== null && b.duration !== '') dur = Number(b.duration)
  else {
    const base = Number(sc.durationSec || 0) > 0 ? Number(sc.durationSec) : -1
    dur = base > 0 ? Math.ceil(base) : -1
  }
  if (!Number.isFinite(dur)) throw Error('时长无效')
  if(dur!==-1)dur = Math.min(maxD, Math.max(minD, dur))

  const refIds = sc.refIds || []
  const refs = refIds.map(rid => (project.refs || []).find(r => r.id === rid)).filter(Boolean)
  const lim = model.maxRefs || { image: 30, video: 10, audio: 10 }
  for (const kind of ['image', 'audio', 'video']) {
    const n = refs.filter(r => r.kind === kind).length
    const max = Number(lim[kind] ?? 99)
    if (n > max) throw Error(`参考${kind === 'image' ? '图' : kind === 'audio' ? '音频' : '视频'}数量超出模型限制（${n}/${max}）`)
  }

  const plat = await import('../tools/studio-platform.mjs')
  verify()
  await plat.platformLogin(modelId)
  const sess = await plat.ensureVideoSession(project.title || 'studio')

  const uploadedRefs = []
  for (const r of refs) {
    let ref = r
    if(r.file){
      verify()
      const up=await plat.uploadAsset({kind:r.kind,file:r.file})
      ref={...r,url:up.url}
    }
    uploadedRefs.push(ref)
  }

  const imgs = uploadedRefs.filter(r => r.kind === 'image').map(r => r.url)
  const auds = uploadedRefs.filter(r => r.kind === 'audio').map(r => r.url)
  const vids = uploadedRefs.filter(r => r.kind === 'video').map(r => r.url)

  // 参考编号校验：提示词里 @图片N / @音频N / @视频N 不能超过已挂数量
  const mentions = (plat.extractMentionSlots && plat.extractMentionSlots(sc.promptText)) || {}
  const label = { image: '图片', audio: '音频', video: '视频' }
  const count = { image: imgs.length, audio: auds.length, video: vids.length }
  for (const kind of ['image', 'audio', 'video']) {
    const bad = (mentions[kind] || []).filter(x => Number(x) > count[kind])
    if (bad.length) throw Error(`提示词引用了 @${label[kind]}${bad.join('/@' + label[kind])}，但本片场只挂了 ${count[kind]} 个${label[kind]}参考`)
  }

  let promptAbs = sc.promptFile ? resolve(project.dirPath, sc.promptFile) : ''
  if (!promptAbs || !existsSync(promptAbs)) promptAbs = resolve(project.dirPath, `文稿素材/提示词/片场${sc.index || 1}.txt`)
  if (!existsSync(promptAbs)) throw Error('提示词文件没有写入成功：' + promptAbs)

  verify()
  const takeKey=sceneKey(project,sc)
  const res = await plat.submitVideo({
    sessionId: sess.sessionId,
    promptFile: promptAbs,
    imgs, auds, vids,
    imgSlots: slotList(imgs.length),
    audSlots: slotList(auds.length),
    vidSlots: slotList(vids.length),
    dur, resolution, ratio, modelId
  })

  const now = new Date().toISOString()
  const slotsByKind = {}
  const taskRefs = uploadedRefs.map(r => {
    const k = r.kind
    slotsByKind[k] = (slotsByKind[k] || 0) + 1
    return { kind: k, slot: slotsByKind[k], refId: r.id, name: r.name, url: r.url?.startsWith('data:')?'':r.url }
  })
  const task = {
    id: 'task-' + randomUUID().slice(0, 8),
    sceneId: sc.id,
    sceneTitle: sc.title || '',
    ...(takeKey?{sceneKey:takeKey}:{}),
    modelId,
    sessionId: res.sessionId ?? sess.sessionId,
    aiMessageId: res.aiMessageId,
    status: 'processing',
    promptFile: sc.promptFile || `文稿素材\\提示词\\片场${sc.index || 1}.txt`,
    refs: taskRefs,
    duration: dur,
    ratio,
    resolution,
    submittedAt: now,
    updatedAt: now,
    finishedAt: null,
    error: '',
    resultFile: '',
    remoteUrl: '',
    log: ['submitted aiMessageId=' + res.aiMessageId]
  }
  const project2 = appendTask(s, project.id, task)

  const workerPath = fileURLToPath(new URL('../tools/studio-task-worker.mjs', import.meta.url))
  if (!existsSync(workerPath)) throw Error('缺少 tools/studio-task-worker.mjs')
  const root = fileURLToPath(new URL('..', import.meta.url))
  const env = { ...process.env }
  const child = spawn(process.execPath, [workerPath, project.id, task.id], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true, env })
  child.unref()

  return { task, project: project2 }
}

async function advanceProject(b) {
  return advancePipeline(b, submitTask)
}

// One-time, process-local confirmations are scoped to a single operation and revision.
// A stale page, a second click or a server restart must ask again, never replay a write.
const quotes=new Map()
const quoteScope=(key,b)=>JSON.stringify([key,b.id,b.revision,b.action,b.checkpoint,b.sceneId,b.sceneIds,b.includeCompleted,b.forceRegenerate,b.forceSplit,b.startStage,b.mode,b.checkpoints,b.reviewMode,b.controller,b.instruction,b.modelId,b.ratio,b.resolution,b.skipScriptGate,b.duration])
function quote(key,b,preview,kind){
  for(const [k,v] of quotes)if(v.until<=Date.now())quotes.delete(k)
  if(quotes.size>=128)quotes.delete(quotes.keys().next().value)
  const token=randomUUID();quotes.set(token,{scope:quoteScope(key,b),kind,list:JSON.stringify(preview.readyScenes),until:Date.now()+600000})
  return token
}
function authorize(key,b,project){
  const q=quotes.get(b.quote)
  if(!q||q.until<=Date.now()||q.scope!==quoteScope(key,b))throw Error('费用清单已变化或失效，请重新获取并确认')
  quotes.delete(b.quote)
  // A finished result can disappear from disk without changing the JSON revision.
  const opts=key==='task/submit'?{sceneIds:[b.sceneId],includeCompleted:true}:
    {estimate:q.kind==='pipeline-start',includeCompleted:b.action==='confirm-scenes'?false:Boolean(b.includeCompleted),sceneIds:b.action==='submit-all'?b.sceneIds:undefined}
  if(JSON.stringify(buildSubmitPreview(project,opts).readyScenes)!==q.list)throw Error('可复用素材已变化，请重新核对提交清单')
}
export async function handleStudio({ method, p, q, b, req, res, json }) {
  const key=p.slice('/api/studio/'.length)
  const respond=json
  json=(out,...args)=>{
    if(out?.needsConfirm&&out.preview?.revision)out.preview.quote=quote(key,b,out.preview,out.confirmKind)
    if(out?.project?.recipe){
      const project=out.project
      const tasks=project.tasks.map(t=>t.status==='completed'?{...t,stale:!usableTake(project,t)}:t)
      out={...out,project:{...project,tasks,production:productionState(project)}}
    }
    return respond(out,...args)
  }
  if(key.startsWith('play/')||key==='project/recipe')return handlePlay({method,p,q,b,req,res,json},await store(),serveAbsoluteMedia)
  const guarded=['project/image/generate','project/package/render','project/roughcut/render','project/bsegments/render','project/stickman/generate','project/stickman/redraw','prompt/generate','split','project/advance','project/pipeline/start','project/pipeline/approve','task/submit']
  if(['POST','PATCH'].includes(method)&&b?.id&&(guarded.includes(key)||['project','project/replicate/apply','prompt/save','project/pipeline/config','project/roughcut/sync','project/roughcut/clips'].includes(key))){
    const project=(await store()).getProject(String(b.id))
    if(project.recipe){
      requireCurrent(project,b)
      if(guarded.includes(key)&&!(key==='project/advance'&&b.action==='return')){
        if(project.pipeline?.status==='running'&&viewJob(project.pipeline.jobId)?.status==='running')throw Error('流程进行中，不能重复提交')
        guardProduction(project,key==='project/image/generate'?{}:b)
      }
      if(key==='project' && (b.patch||b).pipeline)throw Error('请使用审核关设置，不可直接更改流程状态')
      if(b.confirmed!=null&&typeof b.confirmed!=='boolean')throw Error('请明确确认本次提交')
      if(b.confirmed===true&&['task/submit','project/advance','project/pipeline/start','project/pipeline/approve'].includes(key))authorize(key,b,project)
      if(key==='task/submit' && b.confirmed!==true){
        const preview=buildSubmitPreview(project,{sceneIds:[b.sceneId],includeCompleted:true})
        if(!preview.readyCount)throw Error('该场未就绪或已有任务进行中，请检查已保存的提示词和任务')
        json({needsConfirm:true,confirmKind:'single',preview});return true
      }
    }
  }
  if(method==='PATCH'&&p==='/api/studio/project'){json(await updateProjectRoute(b));return true}
  if(await handleV2(method,p.slice('/api/studio/'.length),q,b,json))return true
  if (method === 'GET' || method === 'HEAD') {
    if (p === '/api/studio/replicate/library') { json(replicationLibrary()); return true }
    if (p === '/api/studio/config') { json(await configPayload()); return true }
    if (p === '/api/studio/projects') {
      const s = await store()
      const items = s.listProjects()
      json({ items, total: items.length })
      return true
    }
    if (p === '/api/studio/project') {
      const s = await store()
      const project=detail(s.getProject(String(q.get('id') || '')))
      json({project})
      return true
    }
    if (p === '/api/studio/files') {
      const s = await store()
      json(s.listFiles(String(q.get('id') || '')))
      return true
    }
    if (p === '/api/studio/ai-status') {
      const job = viewJob(q.get('id')||q.get('jobId'))
      if (!job) { json({ error: '任务不存在或已过期' }, 404); return true }
      json(job)
      return true
    }
    if (p === '/api/studio/nas/config') { json(readNasConfig()); return true }
    if (p === '/api/studio/iterate/stream') {
      try { serveAbsoluteMedia(req, res, resolveIterateFile(q.get('path') || '')) }
      catch (e) { res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: String(e.message || e) })) }
      return true
    }
    if (p === '/api/studio/bsegments/stream') {
      try { serveAbsoluteMedia(req, res, resolveBsegFile(q.get('file') || '')) }
      catch (e) { res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: String(e.message || e) })) }
      return true
    }
    if (p === '/api/studio/media') {
      const s = await store()
      const project = s.getProject(String(q.get('project')||q.get('id') || ''))
      serveStudioMedia(req, res, project, q.get('file') || '')
      return true
    }
    return false
  }
  if (method === 'POST') {
    if (p === '/api/studio/projects') { json(await createProject(b)); return true }
    if (p === '/api/studio/project') { json(await updateProjectRoute(b)); return true }
    if (p === '/api/studio/project/scenes/append') {
      const s = await store()
      const r = s.appendScene(String(b.id || ''), b)
      json({ ok: true, scene: r.scene, project: detail(r.project) })
      return true
    }
    if (p === '/api/studio/project/advance') {
      const r = await advanceProject(b)
      json(r.body, r.status)
      return true
    }
    if (p === '/api/studio/project/pipeline/start') {
      const r = await startPipeline(b, submitTask)
      json(r.body, r.status)
      return true
    }
    if (p === '/api/studio/project/pipeline/approve') {
      const r = await approvePipeline(b, submitTask)
      json(r.body, r.status)
      return true
    }
    if (p === '/api/studio/project/pipeline/return') {
      json(returnPipeline(b))
      return true
    }
    if (p === '/api/studio/project/pipeline/config') {
      json(updatePipelineConfig(String(b.id || ''), b))
      return true
    }
    if (p === '/api/studio/project/delete') {
      const s = await store()
      s.deleteProject(String(b.id || ''))
      json({ ok: true })
      return true
    }
    if (p === '/api/studio/split') { json(await startSplit(b), 202); return true }
    if (p === '/api/studio/prompt/generate') { json(await startPromptGenerate(b), 202); return true }
    if (p === '/api/studio/prompt/save') {
      const s = await store()
      const r = s.saveScenePrompt(String(b.id || ''), String(b.sceneId || ''), String(b.promptText ?? ''))
      json(r)
      return true
    }
    if (p === '/api/studio/refs') { json(await refsRoute(b)); return true }
    if (p === '/api/studio/task/submit') { json(await submitTask(b)); return true }
    if (p === '/api/studio/nas/config') { json(saveNasConfig(b.roots)); return true }
    if (p === '/api/studio/nas/search') { json(searchNasScripts(String(b.query || ''))); return true }
    if (p === '/api/studio/script/extract') {
      if (b.filePath) {
        const full = assertInsideNas(b.filePath)
        const name = String(b.name || full.split(/[\\/]/).pop())
        const text = extractTextFromFile(full, name)
        json({ name, chars: text.length, text }); return true
      }
      const text = extractFromBase64({ name: String(b.name || ''), dataBase64: b.dataBase64 })
      json({ name: String(b.name || ''), chars: text.length, text }); return true
    }
    return false
  }
  return false
}
