// Local-only video timeline. Caller supplies an existing private temp directory
// and owns its cleanup. All times are seconds relative to the first video frame.
import {localTool, safeProjectPath, resourceDir} from './studio-roughcut.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import fs from 'node:fs/promises'
import path from 'node:path'

const run = promisify(execFile)
const helper = fileURLToPath(new URL('./studio-rhythm.py', import.meta.url))
const video = /\.(mp4|mov|avi|webm|mkv|m4v|mpeg|mpg|flv)$/i

function checkLocal(value) {
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f]|^[\\/]{2}/.test(value) ||
      value.replace(/^[a-z]:[\\/]/i, '').includes(':')) throw Error('仅支持本地文件系统路径')
}

async function local(value, folder) {
  checkLocal(value)
  const resolved = path.resolve(value)
  checkLocal(resolved)
  safeProjectPath(path.dirname(resolved), resolved)
  const real = await fs.realpath(resolved)
  checkLocal(real)
  const stat = await fs.stat(real)
  if (folder) {
    if (!stat.isDirectory()) throw Error('请提供已创建的临时目录')
  } else {
    if (!stat.isFile() || !video.test(real)) throw Error('请选择本地视频文件')
    if (!stat.size || stat.size > 256 * 1024 ** 2) throw Error('视频不能为空或超过 256 MB')
  }
  return real
}

async function analyzePart(args, timeout) {
  const python = localTool(process.platform === 'win32' ? 'python' : 'python3')
  if (!python) throw Error('未找到本机 Python，请检查 PATH')
  let stdout
  try {
    ;({stdout} = await run(python,
      ['-I', '-B', '-X', 'utf8', helper, ...args], {
        windowsHide: true, shell: false, timeout, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 ** 2,
        env: {...process.env, HF_HUB_OFFLINE:'1', TRANSFORMERS_OFFLINE:'1',
          HF_HUB_DISABLE_TELEMETRY:'1', OMP_NUM_THREADS:'4', OPENBLAS_NUM_THREADS:'1'}
      }))
  } catch (e) {
    if (e.killed || e.signal) throw Error(`分析超时或中止（限时 ${timeout / 1000} 秒）`)
    if (e.code === 'ENOENT') throw Error('未找到 Python，请检查 PATH')
    throw Error('本地分析进程失败，请检查 Python、PyAV、NumPy、Pillow 和视频编码')
  }
  const result = JSON.parse(stdout)
  if (result.error) throw Error(result.error)
  return result
}

/** shots[i].frameIndices: zero-based indices into both images and frameTimes.
 * Intervals are [timeStart, timeEnd); an uncovered shot has frameIndices: []. */
export async function analyzeRhythm(file, tmp, phase = () => {}) {
  phase('逐帧检测原片切点、镜内动作变化并制作时间序列拼图')
  const source = await local(file, false)
  const dir = await fs.mkdtemp(path.join(await local(tmp, true), 'rhythm-'))
  const {origin, hasAudio, durationSec, fps, shots, frameTimes, warnings} =
    await analyzePart(['video', source, dir], 90000)
  const images = frameTimes.map((_, i) => path.join(dir, `${i}.jpg`))
  let transcript = [], onsetTimes = [], audioStatus = '原片无音轨，仅分析画面'
  if (hasAudio) {
    phase('提取原片音频能量起音点')
    const pcm = path.join(dir, 'audio.npy')
    let audio
    try {
      audio = await analyzePart(['audio', source, String(origin), String(durationSec), pcm], 25000)
      onsetTimes = audio.onsetTimes
      if (audio.silent) audioStatus = '音轨静音或峰值低于 −60 dBFS，仅分析画面'
    } catch (e) {
      audioStatus = `未能分析原片音轨：${e.message}，仅分析画面`
    }
    if (audio && !audio.silent) {
      phase('检查可选的本地语音识别资源')
      try {
        const model = resourceDir('asr')
        for (const entry of await fs.readdir(model, {withFileTypes:true}).catch(() => [])) {
          if (!entry.isFile()) throw Error('语音识别目录只接受本地文件')
          safeProjectPath(model, entry.name)
        }
        const asr = await analyzePart(['asr', pcm, String(durationSec)], 150000)
        transcript = asr.transcript
        audioStatus = asr.audioStatus
        warnings.push(...asr.warnings)
      } catch (e) {
        audioStatus = `未能转录原片音轨：${e.message}，不提供台词`
      } finally {
        await fs.unlink(pcm).catch(() => warnings.push('临时音轨待随临时目录清理'))
      }
    }
  }
  if (!transcript.length) warnings.push(audioStatus)
  return {durationSec, fps, shots, transcript, audioStatus, images, frameTimes, onsetTimes, warnings}
}
