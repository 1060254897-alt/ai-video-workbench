#!/usr/bin/env node
// 结尾拼接、转场、动态字幕、混音与响度检查。
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { change, getProject, normalizePackaging } from './studio-store.mjs'
import { detectFfmpeg, safeProjectPath, resourceDir, mediaInput, withSubtitleFilter, subtitleFont } from './studio-roughcut.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// ASS BGR 颜色定义（&HAABBGGRR）：主色 #FFF8EF、暖金 #FFD98A、冰蓝 #A9E9FF、描边 #121A24
const COLOR_PLAIN = '&H00EFF8FF'
const COLOR_GOLD = '&H008AD9FF'
const COLOR_BLUE = '&H00FFE9A9'
const COLOR_OUTLINE = '&H00241A12'
const COLOR_BACK = '&H80000000'

function runFfmpeg(ffmpegBin, args, cwd = REPO_ROOT) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin, ['-nostdin', ...args], { cwd, windowsHide: true, shell: false, timeout: 900000 })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => {
      stdout += chunk.toString('utf8')
      if (stdout.length > 20000) stdout = stdout.slice(-20000)
    })
    child.stderr.on('data', chunk => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 40000) stderr = stderr.slice(-40000)
    })
    child.on('error', err => reject(new Error('启动 ffmpeg 失败：' + err.message)))
    child.on('close', code => {
      if (code === 0) resolve({ stdout, stderr })
      else reject(new Error('ffmpeg 执行失败（退出码 ' + code + '）：' + stderr.slice(-1200)))
    })
  })
}

function parseFrac(raw) {
  const s = String(raw || '').trim()
  if (!s) return 0
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(Number)
    return b ? a / b : 0
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : 0
}

export function probeMedia(absPath, ffprobeBin = '') {
  const ff = detectFfmpeg()
  if (!ff.ffprobe) throw Error('未找到 ffprobe')
  const input = mediaInput(absPath)
  const r = spawnSync(ff.ffprobe, [
    '-v', 'error',
    '-count_frames',
    '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,nb_frames,nb_read_frames,sample_rate,channels',
    '-of', 'json',
    ...input
  ], { encoding: 'utf8', windowsHide: true, timeout: 30000 })
  if (r.status !== 0 || !r.stdout) {
    throw Error('ffprobe 探测失败：' + absPath + ' ' + String(r.stderr || '').slice(-300))
  }
  const parsed = JSON.parse(r.stdout)
  const streams = Array.isArray(parsed.streams) ? parsed.streams : []
  const vStream = streams.find(s => s.codec_type === 'video') || null
  const aStream = streams.find(s => s.codec_type === 'audio') || null
  const dur = Number(parsed.format?.duration)
  const size = Number(parsed.format?.size)
  const frames = Number(vStream?.nb_read_frames) || Number(vStream?.nb_frames) || 0
  const fps = parseFrac(vStream?.avg_frame_rate) || parseFrac(vStream?.r_frame_rate) || 0
  return {
    file: absPath,
    durationSec: Number.isFinite(dur) ? Number(dur.toFixed(3)) : 0,
    frames,
    fps: Number(fps.toFixed(3)),
    width: Number(vStream?.width) || 0,
    height: Number(vStream?.height) || 0,
    videoCodec: vStream?.codec_name || '',
    hasAudio: Boolean(aStream),
    audioCodec: aStream?.codec_name || '',
    sampleRate: Number(aStream?.sample_rate) || 0,
    channels: Number(aStream?.channels) || 0,
    sizeBytes: Number.isFinite(size) ? size : (fs.statSync(absPath, { throwIfNoEntry: false })?.size || 0)
  }
}

export async function measureLoudness(absPath, ffmpegBin = '') {
  const ff = detectFfmpeg()
  if (!ff.ffmpeg) throw Error('未找到 ffmpeg')
  const { stderr } = await runFfmpeg(ff.ffmpeg, [
    '-hide_banner', '-nostats', ...mediaInput(absPath),
    '-af', 'ebur128=peak=true',
    '-f', 'null', '-'
  ])
  const summaryIdx = stderr.lastIndexOf('Summary:')
  const tail = summaryIdx >= 0 ? stderr.slice(summaryIdx) : stderr.slice(-1500)
  const iMatch = /I[:]\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(tail)
  const lraMatch = /LRA[:]\s*(-?\d+(?:\.\d+)?)\s*LU/.exec(tail)
  const tpMatch = /Peak[:]\s*(-?\d+(?:\.\d+)?)\s*dBFS/.exec(tail)
  return {
    integratedLufs: iMatch ? Number(iMatch[1]) : null,
    lra: lraMatch ? Number(lraMatch[1]) : null,
    truePeakDbfs: tpMatch ? Number(tpMatch[1]) : null
  }
}

async function analyzeLoudnormPass1(absPath, ffmpegBin, targetI = -14.6, targetTp = -1.5, targetLra = 11) {
  const { stderr } = await runFfmpeg(ffmpegBin, [
    '-hide_banner', '-nostats', ...mediaInput(absPath),
    '-af', `loudnorm=I=${targetI}:TP=${targetTp}:LRA=${targetLra}:print_format=json`,
    '-f', 'null', '-'
  ])
  const matches = [...stderr.matchAll(/\{[\s\S]*?"input_i"[\s\S]*?\}/g)]
  if (!matches.length) throw Error('无法解析 loudnorm 第一遍测量结果')
  return JSON.parse(matches[matches.length - 1][0])
}

function formatAssTime(sec) {
  const clamped = Math.max(0, Number(sec) || 0)
  const totalCs = Math.round(clamped * 100)
  const h = Math.floor(totalCs / 360000)
  const m = Math.floor((totalCs % 360000) / 6000)
  const s = Math.floor((totalCs % 6000) / 100)
  const cs = totalCs % 100
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function escAssText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N')
    .trim()
}

export function buildEndingAss({ subtitles = [], width = 720, height = 1280, fontName, title = '结尾字幕' } = {}) {
  const sx = width / 720
  const sy = height / 1280
  const cx = Math.round(width / 2)
  const popSize = Math.round(68 * sx)
  const bigSize = Math.round(104 * sx)
  const shoutSize = Math.round(132 * sx)

  const header = [
    '[Script Info]',
    `Title: ${String(title).replace(/[\r\n]/g, ' ')}`,
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Pop,${subtitleFont(fontName)},${popSize},${COLOR_PLAIN},&H000000FF,${COLOR_OUTLINE},${COLOR_BACK},-1,0,0,0,100,100,0,0,1,2.5,2,5,0,0,0,1`,
    `Style: Big,${subtitleFont(fontName)},${bigSize},${COLOR_GOLD},&H000000FF,${COLOR_OUTLINE},${COLOR_BACK},-1,0,0,0,100,100,0,0,1,2.5,2,5,0,0,0,1`,
    `Style: Shout,${subtitleFont(fontName)},${shoutSize},${COLOR_GOLD},&H000000FF,${COLOR_OUTLINE},${COLOR_BACK},-1,0,0,0,100,100,0,0,1,2.5,2,5,0,0,0,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ]

  const rows = Array.isArray(subtitles) ? subtitles : []
  let plainIdx = 0
  const events = rows.map((sub, idx) => {
    const start = Number(sub.start)
    const end = Number(sub.end)
    const text = escAssText(sub.text)
    if (!Number.isFinite(start) || !Number.isFinite(end) || !text) return null
    const tag = String(sub.tag || 'plain').toLowerCase()
    const isLast = idx === rows.length - 1
    let styleName = 'Pop'
    let color = COLOR_PLAIN
    let posY = Math.round(1010 * sy)
    let anim = ''

    if (tag === 'gold') {
      color = COLOR_GOLD
      const wantShout = sub.style === 'Shout' || sub.shout === true || /[!！]{2,}$/.test(String(sub.text || '')) || (isLast && rows.length > 1)
      if (wantShout) {
        styleName = 'Shout'
        posY = Math.round(1000 * sy)
        anim = `\\an5\\pos(${cx},${posY})\\fscx18\\fscy18\\frz-15\\1c${color}&\\3c${COLOR_OUTLINE}&\\bord2.5\\shad2\\4c${COLOR_BACK}\\t(0,70,\\fscx170\\fscy170\\frz7)\\t(70,130,\\fscx118\\fscy118\\frz-6)\\t(130,190,\\fscx132\\fscy132\\frz6)\\t(190,250,\\fscx112\\fscy112\\frz-4)\\t(250,320,\\fscx128\\fscy128\\frz2)\\t(320,420,\\fscx108\\fscy108\\frz0)`
      } else {
        styleName = 'Big'
        posY = Math.round(992 * sy)
        anim = `\\an5\\pos(${cx},${posY})\\fscx45\\fscy45\\frz9\\1c${color}&\\3c${COLOR_OUTLINE}&\\bord2.5\\shad2\\4c${COLOR_BACK}\\t(0,90,\\fscx142\\fscy142\\frz-5)\\t(90,150,\\fscx118\\fscy118)\\t(150,230,\\fscx100\\fscy100\\frz0)`
      }
    } else if (tag === 'blue') {
      styleName = 'Pop'
      color = COLOR_BLUE
      posY = Math.round(1000 * sy)
      anim = `\\an5\\pos(${cx},${posY})\\fscx28\\fscy28\\frz-10\\1c${color}&\\3c${COLOR_OUTLINE}&\\bord2.5\\shad2\\4c${COLOR_BACK}\\t(0,100,\\fscx145\\fscy145\\frz3)\\t(100,160,\\fscx120\\fscy120)\\t(160,250,\\fscx100\\fscy100\\frz0)`
    } else {
      styleName = 'Pop'
      color = COLOR_PLAIN
      posY = Math.round(1010 * sy)
      if (plainIdx % 2 === 0) {
        anim = `\\an5\\pos(${cx},${posY})\\fscx55\\fscy55\\frz-7\\1c${color}&\\3c${COLOR_OUTLINE}&\\bord2.5\\shad2\\4c${COLOR_BACK}\\t(0,110,\\fscx136\\fscy136\\frz1)\\t(110,190,\\fscx100\\fscy100\\frz0)`
      } else {
        anim = `\\an5\\pos(${cx},${posY})\\fscx35\\fscy35\\frz4\\1c${color}&\\3c${COLOR_OUTLINE}&\\bord2.5\\shad2\\4c${COLOR_BACK}\\t(0,100,\\fscx128\\fscy128\\frz-2)\\t(100,170,\\fscx100\\fscy100\\frz0)`
      }
      plainIdx++
    }
    return `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},${styleName},,0,0,0,,{${anim}}${text}`
  }).filter(Boolean)

  return [...header, ...events, ''].join('\n')
}

function resolveMaybeRelative(file, baseDir) {
  if (!file) return ''
  return safeProjectPath(baseDir, String(file)).full
}

export function nextEndingVersion(outDirAbs, project = null) {
  let maxVer = 0
  if (project?.packaging?.versions?.length) {
    for (const v of project.packaging.versions) {
      maxVer = Math.max(maxVer, Number(v.version) || 0)
    }
  }
  if (outDirAbs && fs.existsSync(outDirAbs)) {
    for (const ent of fs.readdirSync(outDirAbs, { withFileTypes: true })) {
      if (!ent.isFile()) continue
      const m = /^成片-v(\d+)(?:[-._].*)?\.mp4$/i.exec(ent.name)
      if (m) maxVer = Math.max(maxVer, Number(m[1]) || 0)
    }
  }
  return maxVer + 1
}

function findDefaultHookFile(project, projectDir) {
  const raw = project?.music?.result?.file || project?.music?.result?.relPath || ''
  if (raw) {
    const abs = resolveMaybeRelative(raw, project?.dirPath || projectDir)
    if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs
  }
  if (projectDir) {
    const musicDir = safeProjectPath(projectDir, '音频素材/配乐').full
    if (fs.existsSync(musicDir) && fs.statSync(musicDir).isDirectory()) {
      const mp3s = fs.readdirSync(musicDir, { withFileTypes: true })
        .filter(e => e.isFile() && /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(e.name))
        .map(e => {
          const full = path.join(musicDir, e.name)
          return { full, mtime: fs.statSync(full).mtimeMs }
        })
        .sort((a, b) => b.mtime - a.mtime)
      if (mp3s.length) return mp3s[0].full
    }
  }
  return ''
}

function buildTransitionVf(cutFrame, frames = 3, blur = 47) {
  const n = frames
  if (!n) return ''
  const b = blur
  const f0 = Math.max(0, cutFrame - 1)
  const fEnd = f0 + n - 1
  const parts = [`avgblur=sizeX=${b}:sizeY=1:enable='between(n,${f0},${fEnd})'`]
  // 切点前后叠加暖色和冷色漏光
  parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0xFFE8B8@0.30:t=fill:enable='eq(n,${f0})'`)
  if (n >= 2) {
    parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0xFFEFD8@0.55:t=fill:enable='eq(n,${f0 + 1})'`)
    parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0xBFE6FF@0.18:t=fill:enable='eq(n,${f0 + 1})'`)
  }
  if (n >= 3) {
    parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0xFFEFD8@0.26:t=fill:enable='eq(n,${f0 + 2})'`)
    parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0xBFE6FF@0.08:t=fill:enable='eq(n,${f0 + 2})'`)
  }
  for (let k = 3; k < n; k++) {
    const goldA = Math.max(0.06, 0.26 * Math.pow(0.55, k - 2)).toFixed(2)
    const blueA = Math.max(0.03, 0.08 * Math.pow(0.55, k - 2)).toFixed(2)
    parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0xFFEFD8@${goldA}:t=fill:enable='eq(n,${f0 + k})'`)
    parts.push(`drawbox=x=0:y=0:w=iw:h=ih:color=0xBFE6FF@${blueA}:t=fill:enable='eq(n,${f0 + k})'`)
  }
  return parts.join(',')
}

export async function renderEnding(opts = {}, phase = () => {}) {
  const ff = detectFfmpeg(true)
  if (!ff.ok) throw Error(ff.error)

  const project = opts.projectId ? getProject(String(opts.projectId)) : null
  const root = resourceDir('ending')
  const projectDir = project?.dirPath || (opts.projectDir ? resolveMaybeRelative(opts.projectDir, root) : root)

  const baseAbs = resolveMaybeRelative(opts.baseFile, projectDir)
  const endingAbs = resolveMaybeRelative(opts.endingRaw, projectDir)
  if (![baseAbs, endingAbs].every(file => /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(file))) throw Error('请指定本地视频')
  if (!baseAbs || !fs.existsSync(baseAbs)) throw Error('母片 baseFile 不存在：' + (opts.baseFile || ''))
  if (!endingAbs || !fs.existsSync(endingAbs)) throw Error('结尾视频 endingRaw 不存在：' + (opts.endingRaw || ''))

  const baseCutSec = Number(opts.baseCutSec)
  const totalSec = Number(opts.totalSec)
  const fps = Math.max(1, Math.round(Number(opts.fps) || 30))
  if (!Number.isFinite(baseCutSec) || baseCutSec <= 0) throw Error('baseCutSec 必须是正数')
  if (!Number.isFinite(totalSec) || totalSec <= baseCutSec) throw Error('totalSec 必须大于 baseCutSec')

  if (fps > 120 || totalSec > 3600) throw Error('请检查帧率或成片时长')
  const endingVoiceGainDb = Number.isFinite(Number(opts.endingVoiceGainDb)) ? Number(opts.endingVoiceGainDb) : 0
  const transOpt = opts.transition && typeof opts.transition === 'object' ? opts.transition : {}
  const transFrames = Math.min(60, Math.max(0, Math.round(Number(transOpt.frames ?? 3) || 0)))
  const transBlur = Math.min(1024, Math.max(1, Math.round(Number(transOpt.blur) || 47)))

  let hookAbs = ''
  if (opts.hookFile === null || opts.hookFile === false) {
    hookAbs = ''
  } else if (opts.hookFile) {
    hookAbs = resolveMaybeRelative(opts.hookFile, projectDir)
    if (!/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(hookAbs)) throw Error('请指定音频文件')
    if (!fs.existsSync(hookAbs)) throw Error('指定的 hookFile 不存在：' + hookAbs)
  } else {
    hookAbs = findDefaultHookFile(project, projectDir)
  }

  // 1. ffprobe 两段（及 hook）
  phase('1/7 探测母片与结尾素材规格…')
  const baseProbe = probeMedia(baseAbs, ff.ffprobe)
  const endingProbe = probeMedia(endingAbs, ff.ffprobe)
  const hookProbe = hookAbs ? probeMedia(hookAbs, ff.ffprobe) : null

  const W = baseProbe.width || endingProbe.width || 720
  const H = baseProbe.height || endingProbe.height || 1280

  const totalFrames = Math.round(totalSec * fps)
  const baseFrames = Math.round(baseCutSec * fps)
  const endingFrames = totalFrames - baseFrames
  if (baseFrames <= 0 || endingFrames <= 0) throw Error('切点帧数或结尾帧数无效')
  const baseCutExact = baseFrames / fps
  const endingDurExact = endingFrames / fps
  const totalExact = totalFrames / fps

  // 确定输出目录与递增版本号（不覆盖旧版）
  const outDirAbs = opts.outDir
    ? resolveMaybeRelative(opts.outDir, projectDir)
    : safeProjectPath(projectDir, '项目生成').full
  fs.mkdirSync(outDirAbs, { recursive: true })
  const version = nextEndingVersion(outDirAbs, project)
  const totalTag = String(Number(totalSec.toFixed(2)))
  let outName = opts.outFileName ? path.basename(String(opts.outFileName)) : `成片-v${version}-加结尾-无LOGO-${totalTag}s-字幕版.mp4`
  if (!/^[^\\/:*?"<>|\x00-\x1f%]+\.mp4$/i.test(outName) || (opts.outFileName && opts.outFileName !== outName)) throw Error('输出名必须为 MP4 文件名')
  let finalAbs = safeProjectPath(outDirAbs, outName).full
  if (opts.outFileName && fs.existsSync(finalAbs)) throw Error('输出文件已存在')
  let finalVer = version
  if (!opts.outFileName) {
    while (fs.existsSync(finalAbs)) {
      finalVer++
      outName = `成片-v${finalVer}-加结尾-无LOGO-${totalTag}s-字幕版.mp4`
      finalAbs = path.join(outDirAbs, outName)
    }
  }

  const hasSubs = Array.isArray(opts.subtitles) && opts.subtitles.length > 0
  const assDest = hasSubs ? safeProjectPath(outDirAbs, path.parse(finalAbs).name + '.ass').full : ''
  if (assDest && fs.existsSync(assDest)) throw Error('同名字幕文件已存在')
  const tmpDir = fs.mkdtempSync(path.join(outDirAbs, '.studio-ending-'))
  try {
    const p1 = path.join(tmpDir, 'part1.mp4')
    const p2 = path.join(tmpDir, 'part2.mp4')
    const concatTxt = path.join(tmpDir, 'concat.txt')
    const va = path.join(tmpDir, 'video_only.mp4')
    const vu = path.join(tmpDir, 'video_fx.mp4')
    const aw = path.join(tmpDir, 'audio_mix.wav')
    const awNorm = path.join(tmpDir, 'audio_norm.wav')
    const assAbs = path.join(tmpDir, 'ending.ass')
    const tmpOut = path.join(outDirAbs, `.ending-v${finalVer}-${randomUUID().slice(0, 8)}.tmp.mp4`)

    // 2. 拼版：base [0, baseCutSec)@30fps + ending [0, totalSec-baseCutSec)@30fps，恰好 totalSec*30 帧
    phase(`2/7 拼版：母片 ${baseFrames} 帧 + 结尾 ${endingFrames} 帧 = ${totalFrames} 帧@${fps}fps…`)
    const normScale = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`
    await runFfmpeg(ff.ffmpeg, [
      '-hide_banner', '-y', ...mediaInput(baseAbs), '-an',
      '-vf', `fps=${fps},${normScale},trim=end_frame=${baseFrames},setpts=PTS-STARTPTS`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', '-pix_fmt', 'yuv420p',
      p1
    ])
    await runFfmpeg(ff.ffmpeg, [
      '-hide_banner', '-y', ...mediaInput(endingAbs), '-an',
      '-vf', `fps=${fps},${normScale},trim=end_frame=${endingFrames},setpts=PTS-STARTPTS`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', '-pix_fmt', 'yuv420p',
      p2
    ])
    fs.writeFileSync(concatTxt, "file 'part1.mp4'\nfile 'part2.mp4'\n", 'utf8')
    await runFfmpeg(ff.ffmpeg, [
      '-hide_banner', '-y', '-f', 'concat', '-safe', '1', '-protocol_whitelist', 'file', '-i', concatTxt,
      '-c', 'copy', va
    ])

    // 3. 过渡：切点前后 avgblur + 暖金/冰蓝漏光 drawbox
    const transVf = buildTransitionVf(baseFrames, transFrames, transBlur)
    let videoStage = va
    if (transVf) {
      phase(`3/7 渲染切点过渡（f${baseFrames - 1}–f${baseFrames - 1 + transFrames - 1}，blur=${transBlur}）…`)
      await runFfmpeg(ff.ffmpeg, [
        '-hide_banner', '-y', ...mediaInput(va),
        '-vf', transVf,
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', '-pix_fmt', 'yuv420p',
        vu
      ])
      videoStage = vu
    } else {
      phase('3/7 跳过切点过渡（frames=0）…')
    }

    // 4. 生成ASS 字幕
    const subtitles = Array.isArray(opts.subtitles) ? opts.subtitles : []
    if (hasSubs) {
      phase(`4/7 生成ASS 字幕（${subtitles.length} 条）…`)
      const assText = buildEndingAss({ subtitles, fontName: opts.fontName, width: W, height: H, title: opts.title || project?.title || '结尾字幕' })
      fs.writeFileSync(assAbs, assText, 'utf8')
    } else {
      phase('4/7 未提供字幕条目，跳过 ASS 生成…')
    }

    // 5. 音频混音：base + ending(gain + delay) + hook(tail -7.2dB + loop + apad 0.3 + pre-hook aecho)
    phase('5/7 混音（前段原音 + 结尾人声 + hook 回环与回轰）…')
    const delayMs = Math.round(baseCutExact * 1000)
    const audioInputs = [...mediaInput(baseAbs), ...mediaInput(endingAbs)]
    const fg = []
    if (baseProbe.hasAudio) {
      fg.push(`[0:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${baseCutExact.toFixed(6)},asetpts=PTS-STARTPTS[a1]`)
    } else {
      fg.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${baseCutExact.toFixed(6)},asetpts=PTS-STARTPTS[a1]`)
    }
    const gainPart = endingVoiceGainDb !== 0 ? `volume=${endingVoiceGainDb}dB,` : ''
    if (endingProbe.hasAudio) {
      fg.push(`[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${endingDurExact.toFixed(6)},asetpts=PTS-STARTPTS,${gainPart}adelay=${delayMs}:all=1[v]`)
    } else {
      fg.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${endingDurExact.toFixed(6)},asetpts=PTS-STARTPTS,adelay=${delayMs}:all=1[v]`)
    }

    if (hookAbs && hookProbe?.hasAudio) {
      audioInputs.push(...mediaInput(hookAbs))
      const hookDur = hookProbe.durationSec || 15
      const tailEnd = Math.min(hookDur, baseCutExact + 2.366667)
      const tailLen = tailEnd - baseCutExact
      if (tailLen > 0.25) {
        const loopStart = Math.max(baseCutExact, Math.min(tailEnd - 0.1, baseCutExact + 1.633667))
        const loopLen = Math.max(0.1, tailEnd - loopStart)
        const preStart = Math.max(0, baseCutExact - 0.933333)
        const preLen = Math.max(0.1, baseCutExact - preStart)
        // 较长的结尾按需要增加回环次数
        const baseHookCoverage = tailLen + loopLen + 0.3 + preLen
        const extraLoops = endingDurExact > baseHookCoverage + 0.6
          ? Math.ceil((endingDurExact - baseHookCoverage) / loopLen)
          : 0
        const aloopPart = extraLoops > 0 ? `,aloop=loop=${extraLoops}:size=${Math.round(loopLen * 48000)}` : ''
        fg.push(`[2:a]aresample=48000,aformat=channel_layouts=stereo,asplit=3[h1][h2][h3]`)
        fg.push(`[h1]atrim=${baseCutExact.toFixed(6)}:${tailEnd.toFixed(6)},asetpts=PTS-STARTPTS,volume=-7.2dB[b1]`)
        fg.push(`[h2]atrim=${loopStart.toFixed(6)}:${tailEnd.toFixed(6)},asetpts=PTS-STARTPTS,volume=-7.2dB${aloopPart}[b2]`)
        fg.push(`[b1][b2]concat=n=2:v=0:a=1,apad=pad_dur=0.3[bgmpad]`)
        fg.push(`[h3]atrim=${preStart.toFixed(6)}:${baseCutExact.toFixed(6)},asetpts=PTS-STARTPTS,aecho=0.8:0.88:80:0.35[hit]`)
        fg.push(`[bgmpad][hit]concat=n=2:v=0:a=1,adelay=${delayMs}:all=1[bgmdel]`)
      } else {
        fg.push(`[2:a]aresample=48000,aformat=channel_layouts=stereo,aloop=loop=-1:size=2000000,atrim=0:${endingDurExact.toFixed(6)},asetpts=PTS-STARTPTS,volume=-7.2dB,adelay=${delayMs}:all=1[bgmdel]`)
      }
      fg.push(`[a1][v][bgmdel]amix=inputs=3:duration=longest:normalize=0,atrim=0:${totalExact.toFixed(6)},asetpts=PTS-STARTPTS[aout]`)
    } else {
      fg.push(`[a1][v]amix=inputs=2:duration=longest:normalize=0,atrim=0:${totalExact.toFixed(6)},asetpts=PTS-STARTPTS[aout]`)
    }

    await runFfmpeg(ff.ffmpeg, [
      '-hide_banner', '-y', ...audioInputs,
      '-filter_complex', fg.join(';'),
      '-map', '[aout]',
      '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2',
      aw
    ])

    // 6. 响度核验与按需两遍 loudnorm（目标 I≈-14.5~-14.8 LUFS, TP≤-1.5 dBFS）
    phase('6/7 测量响度并按需执行两遍 loudnorm…')
    const rawLoud = await measureLoudness(aw, ff.ffmpeg)
    let audioForMux = aw
    let loudnormApplied = false
    const loudMode = opts.loudnorm === undefined ? 'auto' : opts.loudnorm
    const inTargetBand = rawLoud.integratedLufs !== null
      && rawLoud.integratedLufs >= -14.85
      && rawLoud.integratedLufs <= -14.45
      && (rawLoud.truePeakDbfs === null || rawLoud.truePeakDbfs <= -1.5)
    if (rawLoud.truePeakDbfs !== null && (loudMode === true || (loudMode !== false && !inTargetBand))) {
      const m = await analyzeLoudnormPass1(aw, ff.ffmpeg, -14.6, -1.5, 11)
      const measured = [m.input_i, m.input_tp, m.input_lra, m.input_thresh, m.target_offset].every(x => Number.isFinite(Number(x)))
      await runFfmpeg(ff.ffmpeg, [
        '-hide_banner', '-y', ...mediaInput(aw),
        '-af', !measured ? 'loudnorm=I=-14.6:TP=-1.5:LRA=11' : `loudnorm=I=-14.6:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true:print_format=summary`,
        '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2',
        awNorm
      ])
      audioForMux = awNorm
      loudnormApplied = true
    }

    // 7. 烧录字幕并封装导出
    phase(`7/7 烧录字幕并导出 ${outName}…`)
    const muxArgs = ['-hide_banner', '-y', ...mediaInput(videoStage), ...mediaInput(audioForMux)]
    muxArgs.push(
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '15', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-t', totalExact.toFixed(6),
      '-movflags', '+faststart',
      tmpOut
    )
    try {
      await withSubtitleFilter(hasSubs ? assAbs : null, filter => {
        if (filter) muxArgs.splice(-1, 0, '-vf', filter)
        return runFfmpeg(ff.ffmpeg, muxArgs)
      })
      if (!fs.existsSync(tmpOut) || !fs.statSync(tmpOut).size) {
        throw Error('导出成片为空')
      }
      fs.renameSync(tmpOut, finalAbs)
    } catch (err) {
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut) } catch {}
      throw err
    }

    // 保存一份 ASS 到输出目录同级（便于复用排查）
    let savedAssAbs = ''
    if (hasSubs) {
      savedAssAbs = assDest
      fs.copyFileSync(assAbs, savedAssAbs, fs.constants.COPYFILE_EXCL)
    }

    const outProbe = probeMedia(finalAbs, ff.ffprobe)
    const finalLoud = await measureLoudness(finalAbs, ff.ffmpeg)

    // 可选：顺带写入项目 packaging.versions（仅当传了 projectId 且输出位于项目目录内，且 writeVersion!==false）
    let packagingUpdated = false
    const relToProj = project ? path.relative(project.dirPath, finalAbs).replaceAll('\\', '/') : ''
    const insideProject = Boolean(project && relToProj && !relToProj.startsWith('..') && !path.isAbsolute(relToProj))
    if (insideProject && opts.writeVersion !== false) {
      const versionObj = {
        version: finalVer,
        file: relToProj,
        createdAt: new Date().toISOString(),
        durationSec: outProbe.durationSec,
        frames: outProbe.frames,
        width: outProbe.width,
        height: outProbe.height,
        hasAudio: outProbe.hasAudio,
        sizeBytes: outProbe.sizeBytes,
        musicFile: hookAbs ? path.relative(project.dirPath, hookAbs).replaceAll('\\', '/') : '',
        assFile: savedAssAbs ? path.relative(project.dirPath, savedAssAbs).replaceAll('\\', '/') : '',
        subtitleCueCount: subtitles.length,
        logoApplied: false,
        loudness: finalLoud,
        note: `加结尾无LOGO字幕版（${totalTag}s · ${outProbe.frames}帧 · I=${finalLoud.integratedLufs ?? '?'} LUFS / TP=${finalLoud.truePeakDbfs ?? '?'} dBFS）`
      }
      change(project.id, proj => {
        const cur = normalizePackaging(proj.packaging)
        const versions = [versionObj, ...cur.versions.filter(v => Number(v.version) !== finalVer)]
          .sort((a, b) => Number(b.version) - Number(a.version))
        proj.packaging = normalizePackaging({
          ...cur,
          versions,
          latestVersion: versions[0]?.version || finalVer,
          updatedAt: proj.updatedAt
        })
      })
      packagingUpdated = true
    }

    // 可选抽帧（便于验收）
    const extractedFrames = []
    if (Array.isArray(opts.extractFrames) && opts.extractFrames.length) {
      const framesDir = safeProjectPath(outDirAbs, path.parse(finalAbs).name + '-frames').full
      fs.mkdirSync(framesDir, { recursive: true })
      for (const fnum of new Set(opts.extractFrames.slice(0, 100).map(Number).filter(Number.isFinite))) {
        const n = Math.max(0, Math.round(Number(fnum)))
        const frameFile = path.join(framesDir, `f${String(n).padStart(3, '0')}.png`)
        await runFfmpeg(ff.ffmpeg, [
          '-hide_banner', '-n', ...mediaInput(finalAbs),
          '-vf', `select=eq(n\\,${n})`, '-vframes', '1', '-update', '1',
          frameFile
        ])
        if (fs.existsSync(frameFile)) extractedFrames.push({ frame: n, file: frameFile })
      }
    }

    phase(`完成：${outName}（${outProbe.frames} 帧 · ${outProbe.durationSec}s · I=${finalLoud.integratedLufs} LUFS）`)
    return {
      ok: true,
      version: finalVer,
      outputFile: finalAbs,
      relFile: insideProject ? relToProj : path.relative(REPO_ROOT, finalAbs).replaceAll('\\', '/'),
      assFile: savedAssAbs,
      packagingUpdated,
      probe: {
        frames: outProbe.frames,
        durationSec: outProbe.durationSec,
        fps: outProbe.fps,
        width: outProbe.width,
        height: outProbe.height,
        hasAudio: outProbe.hasAudio,
        sizeBytes: outProbe.sizeBytes
      },
      loudness: {
        ...finalLoud,
        beforeLoudnorm: rawLoud,
        loudnormApplied
      },
      inputs: {
        baseFile: baseAbs,
        baseProbe: { frames: baseProbe.frames, fps: baseProbe.fps, width: baseProbe.width, height: baseProbe.height, hasAudio: baseProbe.hasAudio },
        endingRaw: endingAbs,
        endingProbe: { frames: endingProbe.frames, fps: endingProbe.fps, width: endingProbe.width, height: endingProbe.height, hasAudio: endingProbe.hasAudio },
        hookFile: hookAbs || null,
        baseCutSec: Number(baseCutExact.toFixed(6)),
        totalSec: Number(totalExact.toFixed(6)),
        endingVoiceGainDb,
        transition: { frames: transFrames, blur: transBlur },
        subtitleCount: subtitles.length
      },
      extractedFrames
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

function readCliJson(arg) {
  if (/^\s*[\[{]/.test(arg)) return arg
  if (!/\.json$/i.test(arg)) throw Error('请提供 JSON 文本或文件')
  return fs.readFileSync(safeProjectPath(resourceDir('ending'), arg).full, 'utf8')
}

function parseCli() {
  const { values } = parseArgs({
    options: {
      json: { type: 'string' },
      config: { type: 'string' },
      params: { type: 'string' },
      project: { type: 'string' },
      'project-dir': { type: 'string' },
      base: { type: 'string' },
      ending: { type: 'string' },
      'base-cut': { type: 'string' },
      total: { type: 'string' },
      title: { type: 'string' },
      'out-dir': { type: 'string' },
      'out-name': { type: 'string' },
      hook: { type: 'string' },
      'voice-gain': { type: 'string' },
      subtitles: { type: 'string' },
      'trans-frames': { type: 'string' },
      'trans-blur': { type: 'string' },
      'extract-frames': { type: 'string' },
      loudnorm: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    },
    allowPositionals: true
  })

  if (values.help) {
    console.log([
      'Studio 结尾一键收尾 CLI（tools/studio-ending.mjs）',
      '',
      '独立运行时，输入和 JSON 文件以 data/resources/ending 为根。使用 --project 时视频路径以项目目录为根。',
      '  node tools/studio-ending.mjs --json <params.json>',
      '  node tools/studio-ending.mjs --params \'{"baseFile":"...","endingRaw":"...","baseCutSec":3,"totalSec":5,"subtitles":[...]}\'',
      '  node tools/studio-ending.mjs --base <path> --ending <path> --base-cut 3 --total 5 [--hook <path>] [--voice-gain -2.2] [--out-dir <dir>] [--subtitles <json|file>] [--extract-frames 30,60,90]',
      '',
      'JSON 字段：',
      '  projectId?, projectDir?, baseFile, endingRaw, baseCutSec, totalSec,',
      '  subtitles: [{start, end, text, tag: "plain"|"gold"|"blue"}],',
      '  title?, outDir?, outFileName?, endingVoiceGainDb?, hookFile?, transition?: {frames, blur}, loudnorm?, extractFrames?'
    ].join('\n'))
    process.exit(0)
  }

  let cfg = {}
  const jsonArg = values.json || values.config
  if (jsonArg) {
    const raw = readCliJson(jsonArg)
    cfg = JSON.parse(raw.replace(/^\uFEFF/, ''))
  }
  if (values.params) {
    cfg = { ...cfg, ...JSON.parse(values.params) }
  }
  if (values.project) cfg.projectId = values.project
  if (values['project-dir']) cfg.projectDir = values['project-dir']
  if (values.base) cfg.baseFile = values.base
  if (values.ending) cfg.endingRaw = values.ending
  if (values['base-cut'] !== undefined) cfg.baseCutSec = Number(values['base-cut'])
  if (values.total !== undefined) cfg.totalSec = Number(values.total)
  if (values.title) cfg.title = values.title
  if (values['out-dir']) cfg.outDir = values['out-dir']
  if (values['out-name']) cfg.outFileName = values['out-name']
  if (values.hook !== undefined) cfg.hookFile = values.hook === 'none' ? false : values.hook
  if (values['voice-gain'] !== undefined) cfg.endingVoiceGainDb = Number(values['voice-gain'])
  if (values.subtitles) {
    const raw = readCliJson(values.subtitles)
    cfg.subtitles = JSON.parse(raw.replace(/^\uFEFF/, ''))
  }
  if (values['trans-frames'] !== undefined || values['trans-blur'] !== undefined) {
    cfg.transition = {
      ...(cfg.transition || {}),
      ...(values['trans-frames'] !== undefined ? { frames: Number(values['trans-frames']) } : {}),
      ...(values['trans-blur'] !== undefined ? { blur: Number(values['trans-blur']) } : {})
    }
  }
  if (values['extract-frames']) {
    cfg.extractFrames = values['extract-frames'].split(',').map(x => Number(x.trim())).filter(Number.isFinite)
  }
  if (values.loudnorm !== undefined) {
    cfg.loudnorm = values.loudnorm === 'true' ? true : (values.loudnorm === 'false' ? false : values.loudnorm)
  }
  return cfg
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const cfg = parseCli()
  renderEnding(cfg, msg => console.error('[ending]', msg))
    .then(res => {
      console.log(JSON.stringify(res, null, 2))
    })
    .catch(err => {
      console.error('ERROR:', err.message || err)
      process.exitCode = 1
    })
}
