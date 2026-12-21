import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { change, getProject } from './studio-store.mjs'
import { detectFfmpeg, probeVideo, safeProjectPath, resourceDir, mediaInput, dataRoot } from './studio-roughcut.mjs'

const VIDEO_EXT = /\.(mp4|mov|mkv|webm|avi|m4v)$/i
const indexFile = () => safeProjectPath(dataRoot, 'studio/bsegments.json').full
const DEFAULT_LIBRARY = 'data/resources/bsegments'
const DEFAULT_CATEGORIES = ['展示', '解说', '过渡', '其他']
const TRANSITIONS = ['fadewhite', 'fade', 'wipeleft', 'smoothup', 'circleopen', 'cut']
let cache = null

function loadLib() {
  if (cache) return cache
  try { cache = JSON.parse(fs.readFileSync(indexFile(), 'utf8')) } catch { cache = null }
  if (!cache || typeof cache !== 'object') cache = {}
  cache.libraryPath = DEFAULT_LIBRARY
  if (!Array.isArray(cache.categories) || !cache.categories.length) cache.categories = [...DEFAULT_CATEGORIES]
  if (!Array.isArray(cache.items)) cache.items = []
  return cache
}
function saveLib(lib) {
  fs.mkdirSync(path.dirname(indexFile()), { recursive: true })
  fs.writeFileSync(indexFile(), JSON.stringify(lib, null, 2) + '\n')
  cache = lib
}
function cleanCat(s) {
  return String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '').trim().slice(0, 40) || '其他'
}
function walkVideoFiles(root, depth = 0, maxDepth = 3, out = []) {
  if (depth > maxDepth) return out
  let ents = []
  try { ents = fs.readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const ent of ents) {
    if (ent.name.startsWith('.')) continue
    const full = path.join(root, ent.name)
    if (ent.isDirectory()) walkVideoFiles(full, depth + 1, maxDepth, out)
    else if (ent.isFile() && VIDEO_EXT.test(ent.name)) out.push(full)
  }
  return out
}

export function libraryView() {
  const lib = loadLib()
  const byCategory = Object.create(null)
  for (const it of lib.items) byCategory[it.category || '未分类'] = (byCategory[it.category || '未分类'] || 0) + 1
  return {
    libraryPath: lib.libraryPath,
    categories: lib.categories,
    items: lib.items,
    counts: byCategory,
    ffmpeg: detectFfmpeg()
  }
}

export function scanBsegments(b = {}) {
  const lib = loadLib()
  if (b.libraryPath && ![DEFAULT_LIBRARY, resourceDir('bsegments')].includes(b.libraryPath)) throw Error('请使用 ' + DEFAULT_LIBRARY)
  if (Array.isArray(b.categories) && b.categories.length) {
    lib.categories = [...new Set(b.categories.map(x => String(x || '').trim()).filter(Boolean))]
  }
  const root = resourceDir('bsegments')
  try { fs.mkdirSync(root, { recursive: true }) } catch (e) { throw Error('无法创建/访问 B段库目录：' + root + '（' + e.message + '）') }
  const ff = detectFfmpeg(true)
  const files = walkVideoFiles(root, 0, 3)
  const prevByRel = new Map(lib.items.map(it => [String(it.file || '').replaceAll('\\', '/'), it]))
  const next = []
  const seen = new Set()
  for (const abs of files) {
    const rel = path.relative(root, abs).replaceAll('\\', '/')
    seen.add(rel)
    const prev = prevByRel.get(rel)
    const st = fs.statSync(abs, { throwIfNoEntry: false })
    const info = probeVideo(abs, ff.ffprobe) || {}
    const top = rel.includes('/') ? rel.split('/')[0] : ''
    const catFromDir = lib.categories.includes(top) ? top : ''
    next.push({
      id: prev?.id || 'bg-' + randomUUID().slice(0, 8),
      name: prev?.name || path.basename(abs, path.extname(abs)),
      file: rel,
      category: prev?.category || catFromDir || '未分类',
      note: prev?.note || '',
      tags: Array.isArray(prev?.tags) ? prev.tags.slice(0, 12) : [],
      durationSec: info.durationSec || prev?.durationSec || 0,
      width: info.width || prev?.width || 0,
      height: info.height || prev?.height || 0,
      hasAudio: info.hasAudio ?? prev?.hasAudio ?? true,
      sizeBytes: st?.size || info.sizeBytes || 0,
      mtime: st?.mtime?.toISOString?.() || prev?.mtime || '',
      createdAt: prev?.createdAt || new Date().toISOString(),
      missing: false
    })
  }
  for (const it of lib.items) {
    const rel = String(it.file || '').replaceAll('\\', '/')
    if (!seen.has(rel)) next.push({ ...it, missing: true })
  }
  lib.items = next
  saveLib(lib)
  return libraryView()
}

export function saveBsegmentItem(b = {}) {
  const lib = loadLib()
  const it = lib.items.find(x => x.id === b.id)
  if (!it) throw Error('B段条目不存在')
  if ('name' in b) it.name = String(b.name || '').trim().slice(0, 60) || it.name
  if ('category' in b) it.category = cleanCat(b.category)
  if ('note' in b) it.note = String(b.note || '').trim().slice(0, 300)
  if (Array.isArray(b.tags)) it.tags = b.tags.map(t => String(t || '').trim()).filter(Boolean).slice(0, 12)
  saveLib(lib)
  return libraryView()
}

export function deleteBsegmentItem(b = {}) {
  const lib = loadLib()
  const idx = lib.items.findIndex(x => x.id === b.id)
  if (idx >= 0) lib.items.splice(idx, 1)
  saveLib(lib)
  return libraryView()
}

export function uploadBsegment(b = {}) {
  const lib = loadLib()
  const raw = String(b.dataBase64 || '')
  if (!raw) throw Error('没有收到文件内容')
  const m = raw.match(/^data:([^;]+);base64,(.*)$/s)
  const body = Buffer.from(m ? m[2] : raw, 'base64')
  if (!body.length) throw Error('文件为空')
  if (body.length > 200 * 1024 * 1024) throw Error('单个 B 段视频不能超过 200MB')
  const rawName = String(b.fileName || 'B段.mp4').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_')
  const ext = (path.extname(rawName) || '.mp4').toLowerCase()
  if (!VIDEO_EXT.test('x' + ext)) throw Error('只支持视频文件（mp4/mov/mkv/webm…）')
  const cat = cleanCat(b.category || '未分类')
  const dir = safeProjectPath(resourceDir('bsegments'), cat).full
  fs.mkdirSync(dir, { recursive: true })
  let name = path.extname(rawName) ? rawName : rawName + ext
  let n = 2
  while (fs.existsSync(path.join(dir, name))) {
    const p = path.parse(path.extname(rawName) ? rawName : rawName + ext)
    name = p.name + '-' + n + p.ext
    n++
  }
  fs.writeFileSync(safeProjectPath(dir, name).full, body, { flag: 'wx' })
  const view = scanBsegments({})
  return { view, uploaded: cat + '/' + name }
}

function normBsegs(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const items = Array.isArray(src.items) ? src.items.map(it => ({
    itemId: String(it.itemId || ''),
    inSec: it.inSec === null || it.inSec === undefined || it.inSec === '' ? null : Math.max(0, Number(it.inSec) || 0),
    outSec: it.outSec === null || it.outSec === undefined || it.outSec === '' ? null : Math.max(0, Number(it.outSec) || 0)
  })).filter(it => it.itemId) : []
  const transitionType = TRANSITIONS.includes(src.transitionType) ? src.transitionType : 'fadewhite'
  let transitionSec = Number(src.transitionSec)
  if (!Number.isFinite(transitionSec)) transitionSec = 0.35
  transitionSec = Math.min(1.5, Math.max(0.12, transitionSec))
  return {
    items,
    transitionType,
    transitionSec,
    baseFile: String(src.baseFile || ''),
    outputs: Array.isArray(src.outputs) ? src.outputs : [],
    updatedAt: src.updatedAt || ''
  }
}

export function listAEndCandidates(project) {
  const dir = safeProjectPath(project.dirPath, '项目生成').full
  const ff = detectFfmpeg()
  let names = []
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && VIDEO_EXT.test(e.name)).map(e => e.name) } catch {}
  const out = names.map(n => {
    const abs = path.join(dir, n)
    const st = fs.statSync(abs, { throwIfNoEntry: false })
    const info = probeVideo(abs, ff.ffprobe) || {}
    return {
      file: '项目生成/' + n,
      name: n,
      durationSec: info.durationSec || 0,
      width: info.width || 0,
      height: info.height || 0,
      sizeBytes: st?.size || 0,
      mtime: st?.mtime?.toISOString?.() || ''
    }
  }).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)))
  // 推荐：优先文件名带「A端」的最新成片，其次最新成片
  const pick = out.find(x => /A端|A版|A-/.test(x.name)) || out[0] || null
  for (const c of out) c.recommended = pick ? c.file === pick.file : false
  return out
}

export function bsegmentsView(projectId) {
  const p = getProject(projectId)
  const lib = loadLib()
  const b = normBsegs(p.bsegs)
  return {
    library: { libraryPath: lib.libraryPath, categories: lib.categories, items: lib.items },
    bsegs: b,
    transitionOptions: TRANSITIONS.map(t => ({ id: t, label: { fadewhite: '闪白（fadewhite）', fade: '淡入淡出（fade）', wipeleft: '左擦除（wipeleft）', smoothup: '上滑（smoothup）', circleopen: '圆形展开（circleopen）', cut: '硬切（无转场）' }[t] })),
    aEndCandidates: listAEndCandidates(p),
    ffmpeg: detectFfmpeg()
  }
}

export function saveBsegs(b = {}) {
  const p = getProject(b.id)
  const lib = loadLib()
  const byId = new Map(lib.items.map(it => [it.id, it]))
  const items = []
  for (const raw of (Array.isArray(b.items) ? b.items : [])) {
    const it = byId.get(String(raw.itemId || ''))
    if (!it || it.missing) continue
    items.push({
      itemId: it.id,
      inSec: raw.inSec === null || raw.inSec === undefined || raw.inSec === '' ? null : Math.max(0, Number(raw.inSec) || 0),
      outSec: raw.outSec === null || raw.outSec === undefined || raw.outSec === '' ? null : Math.max(0, Number(raw.outSec) || 0)
    })
  }
  let transitionType = TRANSITIONS.includes(b.transitionType) ? b.transitionType : 'fadewhite'
  let transitionSec = Number(b.transitionSec)
  if (!Number.isFinite(transitionSec)) transitionSec = 0.35
  transitionSec = Math.min(1.5, Math.max(0.12, transitionSec))
  let baseFile = String(b.baseFile || '')
  if (baseFile && !VIDEO_EXT.test(safeProjectPath(p.dirPath, baseFile).rel)) throw Error('请选择视频文件')
  change(b.id, proj => {
    proj.bsegs = normBsegs({ items, transitionType, transitionSec, baseFile, outputs: normBsegs(proj.bsegs).outputs, updatedAt: new Date().toISOString() })
  })
  return bsegmentsView(b.id)
}

function targetDimensions(spec = {}) {
  const aspect = spec.aspect || '9:16'
  const res = spec.resolution || '720p'
  const h = res === '1080p' ? 1920 : res === '480p' ? 854 : 1280
  if (aspect === '16:9') {
    const w = res === '1080p' ? 1920 : res === '480p' ? 854 : 1280
    return { width: w, height: Math.round(w * 9 / 16 / 2) * 2 }
  }
  if (aspect === '4:3') {
    const w = res === '1080p' ? 1440 : res === '480p' ? 640 : 960
    return { width: w, height: Math.round(w * 3 / 4 / 2) * 2 }
  }
  if (aspect === '3:4') return { width: Math.round(h * 3 / 4 / 2) * 2, height: h }
  if (aspect === '1:1') return { width: h, height: h }
  return { width: Math.round(h * 9 / 16 / 2) * 2, height: h }
}

function runFfmpegAsync(ffmpegBin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin, args, { windowsHide: true, shell: false, timeout: 900000 })
    let stderr = ''
    child.stderr.on('data', chunk => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 12000) stderr = stderr.slice(-12000)
    })
    child.on('error', err => reject(new Error('启动 ffmpeg 失败：' + err.message)))
    child.on('close', code => {
      if (code === 0) resolve({ stderr })
      else reject(new Error('ffmpeg B段合成失败（退出码 ' + code + '）：' + stderr.slice(-600)))
    })
  })
}

function listDiskAbVersions(project) {
  const dir = safeProjectPath(project.dirPath, '项目生成').full
  const out = []
  try {
    for (const n of fs.readdirSync(dir)) {
      const m = /^成片AB-v(\d+)\.mp4$/i.exec(n)
      if (m) out.push(Number(m[1]))
    }
  } catch {}
  return out
}

export async function renderBsegs(projectId, phase = () => {}) {
  const ff = detectFfmpeg(true)
  if (!ff.ok) throw Error(ff.error)
  const p = getProject(projectId)
  const lib = loadLib()
  const b = normBsegs(p.bsegs)
  if (!b.items.length) throw Error('还没挑选 B 段：请先从 B段库勾选至少 1 段')
  const byId = new Map(lib.items.map(it => [it.id, it]))
  const cands = listAEndCandidates(p)
  const baseFile = b.baseFile || cands.find(c => c.recommended)?.file || cands[0]?.file || ''
  if (!baseFile) throw Error('项目里没有可用的 A端成片：请先在「配乐与交付」里出包装成片（项目生成/*.mp4）')
  const { full: baseAbs, rel: baseRel } = safeProjectPath(p.dirPath, baseFile)
  if (!VIDEO_EXT.test(baseRel) || !fs.existsSync(baseAbs)) throw Error('A端成片文件不存在：' + baseRel)

  phase('探测 A端 与 B段素材规格…')
  const prepared = []
  const baseInfo = probeVideo(baseAbs, ff.ffprobe)
  if (!baseInfo || !baseInfo.durationSec) throw Error('无法读取 A端成片信息：' + baseRel)
  prepared.push({ label: 'A端', file: baseRel, abs: baseAbs, ...baseInfo, start: 0, end: baseInfo.durationSec, dur: baseInfo.durationSec })

  for (const sel of b.items) {
    const it = byId.get(sel.itemId)
    if (!it || it.missing) throw Error('B段库条目已不存在或文件缺失：' + sel.itemId)
    const abs = resolveBsegFile(it.file)
    const info = probeVideo(abs, ff.ffprobe)
    if (!info || !info.durationSec) throw Error('无法读取 B段视频：' + it.file)
    const st = Math.max(0, Math.min(Number(sel.inSec) || 0, Math.max(0, info.durationSec - 0.05)))
    const rawEnd = (sel.outSec !== null && sel.outSec !== undefined && sel.outSec !== '') ? Number(sel.outSec) : info.durationSec
    const en = Math.min(info.durationSec, Number.isFinite(rawEnd) ? rawEnd : info.durationSec)
    const dur = Number((en - st).toFixed(3))
    if (dur < 0.3) throw Error('B段「' + it.name + '」裁切后时长过短（' + dur + 's），请调整入点/出点')
    prepared.push({ label: it.name, file: it.file, abs, ...info, start: st, end: en, dur })
  }

  const n = prepared.length
  const isCut = b.transitionType === 'cut'
  const T = isCut ? 0 : Math.min(b.transitionSec, ...prepared.map(x => x.dur * 0.5))
  if (!isCut && T < 0.08) throw Error('转场时长过小或片段太短，请调整')
  const joinCount = n - 1
  const estTotal = Number((prepared.reduce((s, x) => s + x.dur, 0) - (isCut ? 0 : joinCount * T)).toFixed(3))

  const { width: W, height: H } = targetDimensions(p.spec)
  const outDir = safeProjectPath(p.dirPath, '项目生成').full
  fs.mkdirSync(outDir, { recursive: true })
  const maxVer = Math.max(0, ...b.outputs.map(o => Number(o.version) || 0), ...listDiskAbVersions(p))
  const nextVer = maxVer + 1
  const relOut = `项目生成/成片AB-v${nextVer}.mp4`
  const absOut = path.join(p.dirPath, relOut)
  const tmpOut = path.join(outDir, `.ab-v${nextVer}-${randomUUID().slice(0, 8)}.tmp.mp4`)

  const args = ['-nostdin', '-hide_banner', '-n']
  for (const seg of prepared) args.push(...mediaInput(seg.abs))
  const filterParts = []
  for (let i = 0; i < n; i++) {
    const seg = prepared[i]
    filterParts.push(
      `[${i}:v]trim=start=${seg.start}:end=${seg.end},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[v${i}]`
    )
    if (seg.hasAudio) {
      filterParts.push(`[${i}:a]atrim=start=${seg.start}:end=${seg.end},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`)
    } else {
      filterParts.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${seg.dur},asetpts=PTS-STARTPTS[a${i}]`)
    }
  }
  if (isCut) {
    const ins = prepared.map((_, i) => `[v${i}][a${i}]`).join('')
    filterParts.push(`${ins}concat=n=${n}:v=1:a=1[vc][ac]`)
    filterParts.push(`[vc]null[vout]`)
    filterParts.push(`[ac]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`)
  } else {
    const trans = b.transitionType
    let prevV = 'v0', prevA = 'a0'
    let total = prepared[0].dur
    for (let j = 1; j < n; j++) {
      const off = Math.max(0, total - T)
      const vTag = j === n - 1 ? 'vout' : `xv${j}`
      const aTag = j === n - 1 ? 'apre' : `xa${j}`
      filterParts.push(`[${prevV}][v${j}]xfade=transition=${trans}:duration=${T}:offset=${Number(off.toFixed(3))}[${vTag}]`)
      filterParts.push(`[${prevA}][a${j}]acrossfade=d=${T}:c1=tri:c2=tri[${aTag}]`)
      prevV = vTag; prevA = aTag
      total = total + prepared[j].dur - T
    }
    filterParts.push(`[apre]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]`)
  }
  args.push(
    '-filter_complex', filterParts.join(';'),
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
    tmpOut
  )

  phase(`正在合成 成片AB-v${nextVer}（A端 ${baseInfo.durationSec}s + ${n - 1} 段 B段 · 转场 ${isCut ? '硬切' : b.transitionType + ' ' + T + 's'}）…`)
  try {
    await runFfmpegAsync(ff.ffmpeg, args)
    fs.renameSync(tmpOut, absOut)
  } catch (err) {
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut) } catch {}
    throw err
  }
  const outInfo = probeVideo(absOut, ff.ffprobe)
  const st = fs.statSync(absOut, { throwIfNoEntry: false })
  const rec = {
    version: nextVer,
    file: relOut,
    createdAt: new Date().toISOString(),
    durationSec: outInfo?.durationSec || estTotal,
    width: outInfo?.width || W,
    height: outInfo?.height || H,
    sizeBytes: st?.size || 0,
    baseFile: baseRel,
    baseDurationSec: baseInfo.durationSec,
    bSegments: prepared.slice(1).map((x, i) => ({ order: i + 1, name: x.label, file: x.file, inSec: x.start, outSec: x.end, durationSec: x.dur })),
    transition: { type: b.transitionType, durationSec: T },
    note: `A端（${baseRel}）+ ${n - 1} 段 B段，转场 ${b.transitionType} ${T}s`
  }
  try {
    const md = [
      '# 成片AB-v' + nextVer + '｜B段装配说明', '',
      '- 生成时间：' + rec.createdAt,
      '- 成片：' + relOut + '（' + rec.durationSec + 's · ' + rec.width + '×' + rec.height + '）',
      '- A端：' + baseRel + '（' + baseInfo.durationSec + 's）',
      '- 转场：' + b.transitionType + ' ' + T + 's', '',
      '## B段顺序', '',
      ...rec.bSegments.map(x => `${x.order}. ${x.name}（${x.file}） ${x.inSec}–${x.outSec}s / ${x.durationSec}s`), ''
    ].join('\n')
    fs.writeFileSync(safeProjectPath(p.dirPath, '文稿素材/B段装配-v' + nextVer + '.md').full, md)
  } catch {}
  change(projectId, proj => {
    const cur = normBsegs(proj.bsegs)
    proj.bsegs = normBsegs({ ...cur, baseFile: baseRel, outputs: [rec, ...cur.outputs.filter(o => Number(o.version) !== nextVer)].sort((a, c) => c.version - a.version) })
  })
  phase(`成片AB-v${nextVer} 已生成（${rec.durationSec}s · ${rec.width}×${rec.height}）`)
  return { version: rec, view: bsegmentsView(projectId) }
}

export function resolveBsegFile(rel) {
  if (!VIDEO_EXT.test(rel) || !loadLib().items.some(it => it.file === rel && !it.missing)) throw Error('未登记的 B 段视频')
  const { full } = safeProjectPath(resourceDir('bsegments'), rel)
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw Error('B段文件不存在')
  return full
}
