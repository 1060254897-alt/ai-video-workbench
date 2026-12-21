// 制作台 · 视频迭代（同款）。以项目原稿为母版，改编结果只写入新项目。
import { safeProjectPath, resourceDir, dataRoot } from './studio-roughcut.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { createProject, addRef, change, getConfig, getProject, updateProject, listProjects, write } from './studio-store.mjs'
import { runController, getAiController, extractJson } from './ai-controller.mjs'
import { readDirection, iteratePrompt, validateAdaptation, sceneChanges } from './iterate-direction.mjs'

const VIDEO_EXT = /\.(mp4|mov|mkv|webm|avi|m4v)$/i
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i
const indexFile = () => safeProjectPath(dataRoot, 'studio/iterate-library.json').full
const DEFAULT_ROOT = 'data/resources/iterate'
const localName = file => file ? safeProjectPath(dataRoot, file).rel : ''
function controllerId(id = getAiController()) {
  if (!['writer', 'reviewer', 'vision'].includes(id)) throw Error('请选择可用的 AI 角色')
  return id
}
const HINT = /(项目生成|成片|成品|往期|AB组合|交付|成片库)/i
let cache = null

// 旧编号截取了目录名开头，同日前缀相同的项目可能撞号。只在旧编号唯一时接受旧请求。
function legacyId(dir) {
  return 'legacy:' + createHash('sha256').update(localName(dir)).digest('hex').slice(0, 24)
}

function oldLegacyId(item) {
  return 'legacy:' + Buffer.from(item.legacyKey || '').toString('base64url').slice(0, 24)
}

function loadStore() {
  if (cache) return cache
  try { cache = JSON.parse(fs.readFileSync(indexFile(), 'utf8')) } catch { cache = null }
  if (!cache || typeof cache !== 'object') cache = {}
  cache.root = DEFAULT_ROOT
  if (!Array.isArray(cache.items)) cache.items = []
  for (const item of cache.items) {
    if (item.kind === 'legacy' && item.dirPath) item.id = legacyId(safeProjectPath(dataRoot, item.dirPath).full)
  }
  return cache
}
function saveStore(s) {
  fs.mkdirSync(path.dirname(indexFile()), { recursive: true })
  fs.writeFileSync(indexFile(), JSON.stringify(s, null, 2) + '\n')
  cache = s
}
function todayStr() {
  const d = new Date()
  return [d.getFullYear() % 100, d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('.')
}
function cleanName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '').trim().slice(0, 30).replace(/^[. ]+|[. ]+$/g, '')
}
function walkFiles(dir, pred, depth = 0, out = [], maxDepth = 5, limit = 400) {
  if (depth > maxDepth || out.length >= limit) return out
  let ents = []
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const ent of ents) {
    if (out.length >= limit) break
    if (ent.name.startsWith('.') || ent.name === 'node_modules') continue
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) walkFiles(full, pred, depth + 1, out, maxDepth, limit)
    else if (ent.isFile() && pred(full, ent.name)) out.push(full)
  }
  return out
}
function newestVideoIn(dirPath) {
  const vids = walkFiles(dirPath, (f, n) => VIDEO_EXT.test(n), 0, [], 4, 80)
  if (!vids.length) return ''
  // 优先 成片/项目生成 目录
  const pref = vids.filter(v => HINT.test(path.relative(dirPath, v).replaceAll('\\', '/')))
  const pool = pref.length ? pref : vids
  pool.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  return pool[0]
}

// ---------- 源清单：A. 制作台既往项目（有片场+提示词）；B. 老项目目录（文稿素材/提示词/视频提示词/*.txt） ----------
function studioSources() {
  const out = []
  for (const p of listProjects()) {
    try {
      if (!(p.sceneCount > 0 && p.promptReadyCount > 0)) continue
      const full = getProject(p.id)
      if (!(full.scenes || []).some(s => String(s.promptText || '').trim())) continue
      const dur = Math.max(0, ...full.scenes.map(s => Number(s.timeEnd) || 0))
      out.push({
        id: 'sp:' + p.id,
        kind: 'studio',
        title: p.title,
        projectId: p.id,
        projectName: p.dirName,
        dirPath: localName(p.dirPath),
        date: p.date,
        mtime: p.updatedAt || '',
        sceneCount: full.scenes.length,
        promptCount: p.promptReadyCount,
        durationSec: Number(dur.toFixed(2)) || 0,
        scriptChars: String(full.scriptMd || '').length,
        refCount: (full.refs || []).length,
        videoPath: localName(newestVideoIn(p.dirPath)),
        spec: full.spec || null
      })
    } catch {}
  }
  return out
}

function findLegacyPromptDir(projectDir) {
  const paper = safeProjectPath(projectDir, '文稿素材').full
  if (!fs.existsSync(paper)) return null
  const dirs = []
  ;(function walk(d, depth) {
    if (depth > 4) return
    let ents = []
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const ent of ents) {
      if (!ent.isDirectory()) continue
      if (/视频提示词/.test(ent.name)) dirs.push(path.join(d, ent.name))
      else if (!/参考|素材|脚本|tmp|_/.test(ent.name)) walk(path.join(d, ent.name), depth + 1)
    }
  })(paper, 0)
  let best = null
  for (const d of dirs) {
    let files = []
    try { files = fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name).filter(n => /\.txt$/i.test(n) && !n.startsWith('_')) } catch {}
    if (files.length && (!best || files.length > best.files.length)) best = { dir: d, files }
  }
  if (best) return best
  // 兜底：文稿素材/提示词 下任何 *.txt 文件名带「片场」的
  const fallback = walkFiles(paper, (f, n) => /\.txt$/i.test(n) && !n.startsWith('_') && /片场/.test(n) && f.replaceAll('\\', '/').includes('提示词'), 0, [], 4, 60)
  if (fallback.length) {
    const dir = path.dirname(fallback[0])
    return { dir, files: fallback.filter(f => path.dirname(f) === dir).map(f => path.basename(f)) }
  }
  return null
}

function legacyText(projectDir, pattern) {
  const paper = safeProjectPath(projectDir, '文稿素材').full
  const pick = walkFiles(paper, (f, n) => pattern.test(n), 0, [], 3, 20)
  pick.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  if (!pick.length) return ''
  return fs.readFileSync(safeProjectPath(projectDir, pick[0]).full, 'utf8')
}
const scriptName = /^脚本.*\.(md|txt)$/i
const storyboardName = /分镜.*\.(md|txt)$/i

function legacySources(root) {
  const out = []
  let ents = []
  try { ents = fs.readdirSync(root, { withFileTypes: true }) } catch { return out }
  let count = 0
  for (const ent of ents) {
    if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name.startsWith('_')) continue
    if (++count > 160) break
    const dir = path.join(root, ent.name)
    const pd = findLegacyPromptDir(dir)
    if (!pd) continue
    const files = pd.files.slice().sort((a, b) => a.localeCompare(b, 'zh', { numeric: true }))
    let t = 0
    const scenes = files.map((f, i) => {
      const m = f.match(/[-_](\d+(?:\.\d+)?)s(?:[-_.]|$)/i)
      const dur = m ? parseFloat(m[1]) : 4
      const s = { index: i + 1, title: path.basename(f, '.txt'), timeStart: t, timeEnd: t + dur, durationSec: dur }
      t += dur
      return s
    })
    const raw = localName(pd.dir)
    // 扫描只展示摘要。个别文件被占用时不影响其他母版，选中改编时再明确报告读取失败。
    let scriptChars = 0
    try { scriptChars = (legacyText(dir, scriptName) || legacyText(dir, storyboardName)).length } catch {}
    out.push({
      id: legacyId(dir),
      kind: 'legacy',
      title: ent.name,
      projectName: ent.name,
      dirPath: localName(dir),
      legacyKey: raw,
      date: /^\d{2}\.\d{2}\.\d{2}/.test(ent.name) ? ent.name.slice(0, 8) : '',
      mtime: '',
      sceneCount: scenes.length,
      promptCount: scenes.length,
      durationSec: Number(t.toFixed(2)),
      scriptChars,
      refCount: 0,
      videoPath: localName(newestVideoIn(dir))
    })
  }
  return out
}

export function iterateLibrary() {
  const st = loadStore()
  return { root: st.root, items: st.items, scannedAt: st.scannedAt || '', controller: controllerId() }
}

export function scanIterate(b = {}) {
  const st = loadStore()
  const root = resourceDir('iterate')
  if (b.root && ![DEFAULT_ROOT, root].includes(b.root)) throw Error('请使用 ' + DEFAULT_ROOT)
  fs.mkdirSync(root, { recursive: true })
  const studios = studioSources()
  const norm = (x) => String(x || '').replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase()
  const studioDirs = new Set(studios.map(x => norm(x.dirPath)))
  const legacy = legacySources(root).filter(x => !studioDirs.has(norm(x.dirPath)))
  const items = [...studios, ...legacy]
  items.sort((a, b2) => String(b2.date || b2.mtime || '').localeCompare(String(a.date || a.mtime || '')))
  st.items = items
  st.scannedAt = new Date().toISOString()
  saveStore(st)
  return { root: st.root, items, scannedAt: st.scannedAt, controller: controllerId() }
}

export function resolveIterateFile(p) {
  const st = loadStore()
  if (typeof p !== 'string' || !VIDEO_EXT.test(p)) throw Error('请选择已登记的预览视频')
  const { full, rel } = safeProjectPath(dataRoot, p)
  const item = st.items.find(it => it.videoPath === rel)
  if (!item) throw Error('预览视频不在清单内')
  const dir = item.kind === 'studio' ? getProject(item.projectId).dirPath : legacyDir(item)
  safeProjectPath(dir, full)
  if (!fs.statSync(full, { throwIfNoEntry: false })?.isFile()) throw Error('视频不存在')
  return full
}

function legacyDir(item) {
  return safeProjectPath(resourceDir('iterate'), safeProjectPath(dataRoot, item.dirPath).full).full
}

// 把源项目原稿展开成统一母版：{ script, scenes[], refs[], title, kind, spec }
function loadSourceBundle(src) {
  if (src.kind === 'studio') {
    const p = getProject(src.projectId)
    if (!(p.scenes || []).some(s => String(s.promptText || '').trim())) throw Error('源项目没有已就绪的提示词，无法做同款母版')
    return {
      title: p.title,
      kind: 'studio',
      dirPath: safeProjectPath(dataRoot, p.dirPath).full,
      spec: p.spec || null,
      style: p.style || 'story',
      script: String(p.scriptMd || ''),
      videoPath: src.videoPath || '',
      music: p.music || null,
      scenes: p.scenes.map((s, i) => ({
        index: i + 1,
        timeStart: Number(s.timeStart) || 0,
        timeEnd: Number(s.timeEnd) || 0,
        durationSec: Number(s.durationSec) || 0,
        title: s.title || '',
        summary: s.summary || '',
        action: s.action || '',
        dialogue: s.dialogue || '',
        sfx: s.sfx || '',
        camera: s.camera || '',
        onScreenText: s.onScreenText || '',
        constraints: s.constraints || '',
        promptText: s.promptText || '',
        refIds: Array.isArray(s.refIds) ? s.refIds : []
      })),
      refs: (p.refs || []).map(r => ({ _srcId: r.id, kind: r.kind, filePath: r.relFile || r.relPath || r.file, name: r.name, note: r.note || '', motionType: r.motionType || '' }))
    }
  }
  // legacy 老项目目录
  const dir = legacyDir(src)
  const pd = findLegacyPromptDir(dir)
  if (!pd) throw Error('找不到原稿里的视频提示词目录')
  const files = pd.files.slice().sort((a, b) => a.localeCompare(b, 'zh', { numeric: true }))
  let t = 0
  const scenes = files.map((f, i) => {
    const promptText = fs.readFileSync(safeProjectPath(pd.dir, f).full, 'utf8')
    const m = f.match(/[-_](\d+(?:\.\d+)?)s(?:[-_.]|$)/i)
    const dur = m ? parseFloat(m[1]) : 4
    const s = {
      index: i + 1, timeStart: t, timeEnd: t + dur, durationSec: dur,
      title: path.basename(f, '.txt'), summary: '', action: '', dialogue: '', sfx: '', camera: '', onScreenText: '', constraints: '',
      promptText, refIds: []
    }
    t += dur
    return s
  })
  const imgs = walkFiles(safeProjectPath(dir, '图片素材').full, (f, n) => IMAGE_EXT.test(n), 0, [], 4, 40)
  const refs = imgs.slice(0, 24).map(f => ({ kind: 'image', filePath: f, name: path.basename(f), note: '原稿参考图（沿用）' }))
  return {
    title: src.title,
    kind: 'legacy',
    dirPath: dir,
    spec: null,
    style: 'story',
    script: legacyText(dir, scriptName),
    storyboard: legacyText(dir, storyboardName),
    promptDir: pd.dir,
    videoPath: src.videoPath || '',
    music: null,
    scenes,
    refs
  }
}

function inheritMusicFromMaster(project, bundle, src) {
  const srcMusic = bundle.music
  const srcRes = srcMusic && typeof srcMusic === 'object' ? srcMusic.result : null
  const rawFile = srcRes && (srcRes.file || srcRes.relPath) ? String(srcRes.file || srcRes.relPath).trim() : ''
  if (!rawFile) return null
  const baseDir = bundle.dirPath || src.dirPath || ''
  if (!/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(rawFile)) return null
  const srcAbs = safeProjectPath(baseDir, rawFile).full
  if (!srcAbs || !fs.existsSync(srcAbs) || !fs.statSync(srcAbs).isFile()) return null

  const fileName = path.basename(srcAbs)
  const destDir = safeProjectPath(project.dirPath, '音频素材/配乐').full
  fs.mkdirSync(destDir, { recursive: true })
  const destAbs = path.join(destDir, fileName)
  fs.copyFileSync(srcAbs, destAbs, fs.constants.COPYFILE_EXCL)

  const newRel = '音频素材/配乐/' + fileName
  const nowIso = new Date().toISOString()
  const inheritedResult = {
    durationSec: Number(srcRes.durationSec) || 0,
    source: '母版配乐', license: srcRes.license || '',
    id: 'mus-' + randomUUID(),
    file: newRel,
    relPath: newRel,
    url: '/api/studio/media?project=' + project.id + '&file=' + encodeURIComponent(newRel),
    title: srcRes.title || fileName,
    artist: srcRes.artist || '',
    createdAt: nowIso
  }
  if (srcRes.clipRange) inheritedResult.clipRange = srcRes.clipRange
  const inheritedMusic = {
    mode: 'original', status: 'done',
    config: { title: inheritedResult.title, artist: inheritedResult.artist },
    result: inheritedResult,
    error: '',
    updatedAt: nowIso,
    searchResults: [],
    searchMeta: null,
    themeAnalysis: '',
    themeAnalysisData: null
  }
  return { music: inheritedMusic, relPath: newRel, fileName, from: localName(srcAbs) }
}

function inheritPackagingFromMaster(project, bundle, src) {
  const baseDir = bundle.dirPath || src.dirPath || ''
  if (!baseDir) return { from: '', files: [] }
  const srcPkgDir = safeProjectPath(baseDir, '文稿素材/包装').full
  if (!fs.existsSync(srcPkgDir) || !fs.statSync(srcPkgDir).isDirectory()) return { from: '', files: [] }

  const destPkgDir = safeProjectPath(project.dirPath, '文稿素材/包装').full
  const copied = []
  function copyWalk(curSrc, curRel) {
    let ents = []
    try { ents = fs.readdirSync(curSrc, { withFileTypes: true }) } catch { return }
    for (const ent of ents) {
      if (ent.name.startsWith('.')) continue
      const nextSrc = path.join(curSrc, ent.name)
      const nextRel = curRel ? `${curRel}/${ent.name}` : ent.name
      if (ent.isDirectory()) {
        if (/^验收抽帧/.test(ent.name)) continue
        copyWalk(nextSrc, nextRel)
      } else if (ent.isFile() && /\.(ass|srt|md|txt|json|png|jpe?g|webp)$/i.test(ent.name)) {
        const destAbs = safeProjectPath(destPkgDir, nextRel).full
        fs.mkdirSync(path.dirname(destAbs), { recursive: true })
        fs.copyFileSync(safeProjectPath(srcPkgDir, nextSrc).full, destAbs, fs.constants.COPYFILE_EXCL)
        copied.push('文稿素材/包装/' + nextRel)
      }
    }
  }
  copyWalk(srcPkgDir, '')
  copied.sort((a, b) => a.localeCompare(b, 'zh'))
  return { from: localName(srcPkgDir), files: copied }
}

function createAdaptedProject(input, requestedDir) {
  if (requestedDir) return createProject({ ...input, dirName: requestedDir })
  // 标题与目录都可省略。同一天从同一母版多次改编时，使用未占用的目录名。
  const base = cleanName(input.title).replace(/^\d{2}\.\d{2}\.\d{2}-/, '').replace(/[. ]+$/, '') || '同款'
  for (let n = 1; n <= 1000; n++) {
    const dirName = n === 1 ? base : base + '-' + n
    try { return createProject({ ...input, dirName }) }
    catch (e) { if (!e.message.startsWith('目录已存在')) throw e }
  }
  throw Error('请更换另存目录名')
}

function copyReferences(project, bundle, scenes, warnings) {
  const refMap = new Map()
  for (const r of bundle.refs) {
    try {
      const filePath = safeProjectPath(bundle.dirPath, r.filePath).full
      const ext = { image: IMAGE_EXT, video: VIDEO_EXT, audio: /\.(mp3|wav|m4a|ogg|flac|aac)$/i }[r.kind]
      if (!ext?.test(filePath)) throw Error('不支持的参考格式')
      const p = addRef(project.id, { kind: r.kind, filePath, name: path.basename(filePath), note: r.note, motionType: r.motionType })
      if (r._srcId) refMap.set(r._srcId, p.refs.at(-1))
    } catch { warnings.push(`参考素材「${r.name}」未复制，请核对原文件。`) }
  }

  return scenes.map(({ sourceIndex, ...s }) => {
    const assigned = s.refIds.map(id => refMap.get(id)).filter(Boolean)
    const refIds = assigned.map(r => r.id)
    const types = { 图片: 'image', 音频: 'audio', 视频: 'video' }
    const missing = new Set()
    for (const [slot, kind, n] of s.promptText.matchAll(/@(图片|音频|视频)(\d+)/g)) {
      if (!assigned.filter(r => r.kind === types[kind])[Number(n) - 1]) missing.add(slot)
    }
    if (refIds.length !== s.refIds.length || missing.size) {
      warnings.push(`片场 ${s.index} 的参考素材未完整绑定，请在画面设计中核对 ${[...missing].join('、') || '@ 引用'} 和顺序。`)
    }
    return {
      ...s, id: 'sc-' + s.index, title: s.title || '片场 ' + s.index, refIds,
      promptFile: '文稿素材\\提示词\\片场' + s.index + '.txt', promptStatus: 'ready'
    }
  })
}

function writeHandoff(project, bundle, request, adaptation, music, pkg) {
  const src = project.scriptSource
  const { title, kind, dirPath, script, storyboard, scenes, refs, promptDir } = bundle
  const snapshot = { sourceId: src.sourceId, title, kind, dirPath: localName(dirPath), script, storyboard, scenes,
    refs: refs.map(({ filePath, ...ref }) => ({ ...ref, filePath: path.basename(filePath || '') })),
    promptDir: localName(promptDir), spec: bundle.spec, videoPath: bundle.videoPath }
  write(safeProjectPath(project.dirPath, src.sourceSnapshot).full, JSON.stringify(snapshot, null, 2) + '\n')
  const comparison = adaptation.scenes.map(s => {
    const origin = scenes[s.sourceIndex - 1]
    const from = origin ? `原场 ${s.sourceIndex}（${origin.timeStart}–${origin.timeEnd}s）` : '新增'
    const changes = sceneChanges(origin, s).join('、') || '沿用'
    return `- ${from} → 片场 ${s.index}「${s.title}」${s.timeStart}–${s.timeEnd}s · ${changes}`
  })
  const omitted = scenes.filter(before => !adaptation.scenes.some(s => s.sourceIndex === before.index))
  for (const s of omitted) comparison.push(`- 原场 ${s.index}「${s.title}」未单独保留`)
  const md = [
    '# 同款改编说明', '',
    '- 母版项目：' + title + '（' + kind + ' · ' + src.sourceId + '）',
    '- 母版路径：' + localName(dirPath),
    '- 母版视频：' + (bundle.videoPath || '未找到预览'),
    '- 原文存档：' + src.sourceSnapshot,
    '- 新项目：' + localName(project.dirPath),
    '- 主控模型：' + src.modelLabel,
    '- 配乐继承：' + (music ? music.relPath : '未复制配乐'),
    '', '## 改编要求', '', request.instructions,
    '', '## 生成前核对', '', src.timeline,
    ...(src.timelineQuote ? ['', '调整片场依据', src.timelineQuote] : []),
    '', ...src.warnings.map(w => '- ' + w),
    '- 对照原话复核脚本、动作、切点和每场提示词。参考素材按来源场继承，换人或换景需另查参考图。此步未生成视频。',
    '', '## 片场对照', '', ...comparison,
    '', '## 包装资产继承', '',
    ...(pkg.files.length
      ? ['- 继承来源：' + pkg.from, '- 跳过验收抽帧，不复制成片版本。', ...pkg.files.map(f => '- ' + f)]
      : ['- 未复制包装方案。']),
    ''
  ].join('\n')
  write(safeProjectPath(project.dirPath, '文稿素材/同款改编说明.md').full, md)
}

export async function applyIterate(b = {}, phase = () => {}) {
  const request = readDirection(b)
  const sourceId = String(b.sourceId || '').trim()
  if (!sourceId) throw Error('请先选择一份原稿当母版')
  const st = loadStore()
  if (!st.items.length) scanIterate({})
  const matches = st.items.filter(x => x.id === sourceId || (x.kind === 'legacy' && x.legacyKey && oldLegacyId(x) === sourceId))
  if (matches.length > 1) throw Error('旧编号对应多个母版，请刷新后重新选择')
  const src = matches[0]
  if (!src) throw Error('母版已不在清单中，请重新扫描并选择')

  phase('读取母版脚本、分镜、逐场提示词和参考素材…')
  const bundle = loadSourceBundle(src)
  if (!bundle.scenes.some(s => s.promptText.trim())) throw Error('母版没有可用的提示词')
  const controller = controllerId(b.controller || undefined)
  const cfg = getConfig()
  const spec = bundle.spec || cfg.defaultSpec
  const model = cfg.models.find(m => m.id === spec.modelId)
  if (!model) throw Error('母版视频模型不可用，请核对模型设置')
  const limits = { minDuration: model.minDuration || 4, maxDuration: model.maxDuration || 30 }

  phase('AI 正按改编要求改写脚本、分镜和逐场提示词…')
  let response
  try {
    response = await runController({
      ...iteratePrompt(bundle, request, limits), images: [], textOnly: true,
      maxTokens: 32000, timeoutMs: 480000, controller
    })
  } catch (e) { throw Error('AI 改编失败：' + (e.message || e)) }
  let parsed
  try { parsed = extractJson(response.text) }
  catch { throw Error('AI 没有返回有效的改编 JSON，请核对要求或更换模型') }
  const adaptation = validateAdaptation(parsed, bundle, request, limits)
  const { scriptMd, timeline, timelineQuote, warnings } = adaptation
  const title = cleanName(b.title) || cleanName(parsed.title) || cleanName('同款-' + bundle.title)
  const brief = `同款改编 · 母版《${bundle.title}》\n${request.instructions}`
  const now = new Date().toISOString()
  const scriptSource = {
    type: 'iterate', iterateV2: true, sourceId: src.id, sourceKind: bundle.kind, sourceTitle: bundle.title,
    sourceProjectId: src.projectId || '', sourceDirPath: localName(bundle.dirPath), sourceSnapshot: '文稿素材/同款原稿.json',
    direction: request.direction, replacements: request.replacements, timeline, timelineQuote, warnings,
    modelLabel: controller, adaptedAt: now, createdAt: now
  }

  phase('另存同款项目，写入原稿、改编稿和核对说明…')
  const project = createAdaptedProject({
    date: todayStr(), title, style: bundle.style, brief, scriptMd, scriptSource, spec
  }, cleanName(b.dirName))
  try {
    const scenes = copyReferences(project, bundle, adaptation.scenes, warnings)
    updateProject(project.id, { scenes })
    const music = inheritMusicFromMaster(project, bundle, src)
    const pkg = inheritPackagingFromMaster(project, bundle, src)
    const updated = change(project.id, p => {
      if (music) p.music = music.music
      if (pkg.files.length) p.scriptSource.packagingInherited = pkg
      p.scriptSource.warnings = warnings
    })
    writeHandoff(updated, bundle, request, adaptation, music, pkg)
    return { projectId: updated.id, title: updated.title, scriptMd, dirPath: updated.dirPath, project: updated, warnings }
  } catch (e) {
    throw Error(`新项目 ${project.id} 已创建，改编交接未完成，请先检查 ${project.dirPath}。${e.message}`)
  }
}
