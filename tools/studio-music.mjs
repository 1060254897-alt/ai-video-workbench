import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {getProject,change,write} from './studio-store.mjs'
import {runController,extractJson,getAiController} from './ai-controller.mjs'
import {resourceDir,safeProjectPath,probeVideo,detectFfmpeg} from './studio-roughcut.mjs'

const AUDIO_RE = /\.(mp3|wav|m4a|ogg|flac|aac)$/i

export const MUSIC_MODES = [
  {id:'original', label:'本地配乐', desc:'上传音频或从本地曲库导入，记录曲名、来源和截取时段'},
  {id:'external', label:'本地曲库检索', desc:'按文件名和子目录搜索 data/resources/music'},
  {id:'theme', label:'主题配乐', desc:'请 AI 根据音乐主题分析节奏和分镜'}
]

export function musicOf(p){
  const m = (p && p.music) || {}
  return {
    mode:'', status:'', config:{}, result:null, error:'', updatedAt:'',
    searchResults:[], searchMeta:null, themeAnalysis:'', themeAnalysisData:null,
    ...m,
    config:{...(m.config || {})}
  }
}

export function musicView(id){
  const p = getProject(id)
  const m = musicOf(p)
  return {
    music: m,
    options: {
      modes: MUSIC_MODES,
      external: {provider:'本地曲库', note:'只读取 data/resources/music 内的音频，请自行核对授权'}
    }
  }
}

export function saveMusicConfig(b){
  const p = getProject(b.id)
  change(p.id, q => {
    const m = musicOf(q)
    const mode = b.mode !== undefined ? b.mode : m.mode
    if (mode && !MUSIC_MODES.some(x => x.id === mode)) throw Error('配乐模式无效')
    if (mode !== m.mode) {
      m.result = null; m.searchResults = []; m.searchMeta = null
      m.themeAnalysis = ''; m.themeAnalysisData = null
      m.error = ''; m.status = ''
    }
    m.mode = mode
    if (b.config && typeof b.config === 'object') {
      const allow = ['source','sourceKind','clipRange','query','title','artist','theme','notes','style','lyrics','instrumental','prompt']
      for (const k of allow) if (Object.hasOwn(b.config, k)) m.config[k] = b.config[k]
    }
    m.updatedAt = new Date().toISOString()
    q.music = m
  })
  return musicView(p.id)
}

function safeName(s, len = 26){
  return String(s || '配乐').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, len) || '配乐'
}
export async function musicSearch(b, phase = () => {}){
  const p = getProject(b.id)
  const query = String(b.query ?? musicOf(p).config.query ?? '').trim()
  const keywords = query.toLowerCase().split(/\s+/).filter(Boolean)
  const root = resourceDir('music')
  fs.mkdirSync(root, {recursive:true})
  phase('检索本地配乐')
  const candidates = []
  function scan(dir, depth){
    for(const e of fs.readdirSync(dir, {withFileTypes:true})){
      if(candidates.length >= 18) break
      if(e.name.startsWith('.') || e.isSymbolicLink()) continue
      const file = path.join(dir, e.name)
      if(e.isDirectory() && depth < 4) scan(file, depth+1)
      if(!e.isFile() || !AUDIO_RE.test(e.name)) continue
      const {rel:identifier} = safeProjectPath(root, file)
      if(keywords.every(k => identifier.toLowerCase().includes(k))){
        candidates.push({identifier,title:path.parse(e.name).name,creator:'',year:'',source:'本地曲库',keyword:query})
      }
    }
  }
  scan(root, 0)
  const meta = {keywords,query}
  change(p.id, q => {
    q.music = {...musicOf(q), mode:'external', searchResults:candidates, searchMeta:meta,
      status:q.music?.result?'done':'', error:candidates.length?'':'未找到音频，请在 data/resources/music 中添加文件或调整关键词',
      updatedAt:new Date().toISOString()}
  })
  return {candidates,meta}
}

function saveTrack(b, name, source, mode){
  const p = getProject(b.id)
  const title = String(b.title || '').trim() || path.parse(name).name
  const artist = String(b.artist || '').trim()
  const clipRange = String(b.clipRange || '').trim()
  const ext = path.extname(name).toLowerCase()
  if(!AUDIO_RE.test(ext)) throw Error('只支持音频文件（mp3/wav/m4a/ogg/flac/aac）')
  const id = 'mus-' + randomUUID()
  const rel = '音频素材/配乐/' + safeName(title) + '-' + id.slice(4,12) + ext
  const {full} = safeProjectPath(p.dirPath, rel)
  fs.mkdirSync(path.dirname(full), {recursive:true})
  if(Buffer.isBuffer(source)) fs.writeFileSync(full, source, {flag:'wx'})
  else fs.copyFileSync(source, full, fs.constants.COPYFILE_EXCL)
  const info = probeVideo(full)
  if(detectFfmpeg().ffprobe && !info?.hasAudio){
    fs.unlinkSync(full)
    throw Error('文件中没有音轨')
  }
  const result = {
    id, file:rel, relPath:rel, url:'/api/studio/media?project='+encodeURIComponent(p.id)+'&file='+encodeURIComponent(rel),
    title, artist, clipRange, source:Buffer.isBuffer(source)?'本地上传':'本地曲库',
    license:String(b.license || '请核对授权'), note:String(b.note || '').trim(),
    durationSec:info?.durationSec || null, createdAt:new Date().toISOString()
  }
  change(p.id, q => {
    const m = musicOf(q)
    q.music = {...m, mode, result, status:'done', error:'', updatedAt:result.createdAt,
      config:{...m.config,title,artist,clipRange,sourceKind:b.sourceKind || mode}}
  })
  return {result,music:musicView(p.id).music}
}

export function uploadMusic(b){
  const name = path.basename(String(b.filename || b.fileName || 'audio.mp3').replaceAll('\\','/'))
  const raw = String(b.dataBase64 || '').replace(/^data:audio\/[\w.+-]+;base64,/, '')
  if(raw.length > 60 * 1024 ** 2 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(raw)) throw Error('音频编码无效或超过 45 MB')
  const body = Buffer.from(raw,'base64')
  if(body.length < 1000) throw Error('音频内容为空或过短')
  return saveTrack(b,name,body,b.mode === 'original'||b.sourceKind === 'original'?'original':'external')
}

export function attachLocalMusic(b){
  if(b.url) throw Error('仅支持本地曲库')
  const root = resourceDir('music')
  const input = String(b.filePath || '').replace(/^data[\\/]resources[\\/]music[\\/]/,'')
  const {full} = safeProjectPath(root,input)
  const st = fs.statSync(full, {throwIfNoEntry:false})
  if(!st?.isFile() || !st.size) throw Error('曲库音频不存在或为空')
  return saveTrack(b,path.basename(full),full,b.mode === 'external'?'external':'original')
}

export async function pickExternal(b){
  if(!b.identifier || b.url) throw Error('请从本地曲库选择配乐')
  return attachLocalMusic({...b,filePath:b.identifier,mode:'external'})
}

// ---------- 专项配乐：主题曲 / 主题反推画面主题 ----------
export async function analyzeTheme(b, phase = () => {}){
  const p = getProject(b.id)
  const m = musicOf(p)
  const theme = String(b.theme ?? m.config.theme ?? '').trim()
  const notes = String(b.notes ?? m.config.notes ?? '').trim()
  if (!theme) throw Error('专项配乐需要先填写主题曲 / 主题')
  phase('AI 分析专项配乐主题与画面映射')
  const scenes = p.scenes.map(s => `第${s.index}场「${s.title}」${s.timeStart}–${s.timeEnd}s：${(s.summary || s.dialogue || '').slice(0, 180)}`).join('\n')
  const prompt = `你是短视频「专项配乐」导演。用户要用一首主题曲 / 一个音乐主题来驱动整条视频的画面主题（配乐与脚本强相关，不是随便垫一首 BGM）。\n\n项目：${p.title}\n主题曲 / 主题：${theme}\n补充要求：${notes || '无'}\n\n脚本摘要：\n${(p.scriptMd || '').slice(0, 2500)}\n\n当前分镜：\n${scenes || '（尚未拆分镜，请按脚本给建议拍点）'}\n\n请只输出 JSON：\n{\n "summary":"80–150 字：这首主题曲/主题的情绪内核，以及它怎样改造本片画面主题",\n "mood":["情绪关键词3–6个"],\n "tempoFeel":"节奏/速度感描述（不必给精确 BPM，写清卡点感觉即可）",\n "structure":[{"section":"前奏/主歌/副歌/尾奏等","feel":"情绪与节拍特征","seconds":10}],\n "motif":"贯穿全片的一个音乐意象/动作母题",\n "visualTheme":"被音乐主题改造后的画面主题（一句话，可直接给分镜/提示词用）",\n "sceneMap":[{"sceneIndex":1,"sceneTitle":"...","useMusicPart":"该场对应哪段音乐","visualAdjust":"画面/镜头/节奏应如何改来贴合这段音乐"}],\n "keywords":["可用于找同名/同气质本地曲目的关键词3–5个"]\n}`
  const controller = b.controller || getAiController()
  if(!['writer','reviewer','vision'].includes(controller)) throw Error('请选择可用的 AI 角色')
  const r = await runController({controller, textOnly:true, images:[], system:'你是短视频音乐导演，只输出 JSON。', user:prompt, maxTokens:2200, timeoutMs:180000})
  let data
  try { data = extractJson(r.text) } catch (e) { throw Error('AI 返回的专项配乐分析不是合法 JSON：' + String(r.text || '').slice(0, 200)) }
  const md = [
    '# 专项配乐主题分析｜' + p.title, '',
    '- 主题曲 / 主题：' + theme,
    notes ? '- 补充要求：' + notes : '',
    '- 生成模型：' + controller, '- 生成时间：' + new Date().toLocaleString('sv-SE', {hour12:false}),
    '', '## 一句话主题', '', data.summary || '', '',
    '## 情绪关键词', '', (Array.isArray(data.mood) ? data.mood : []).join(' / ') || '—', '',
    '## 节奏感', '', data.tempoFeel || '—', '',
    '## 结构(情绪节拍)', '',
    ...(Array.isArray(data.structure) ? data.structure.map((x, i) => `${i + 1}. **${x.section || ''}**（约 ${x.seconds ?? '—'}s）：${x.feel || ''}`) : ['—']), '',
    '## 音乐母题', '', data.motif || '—', '',
    '## 画面主题', '', data.visualTheme || '—', '',
    '## 逐场映射', '',
    ...(Array.isArray(data.sceneMap) && data.sceneMap.length ? data.sceneMap.map(x => `- 第 ${x.sceneIndex ?? '?'} 场「${x.sceneTitle || ''}」｜音乐段：${x.useMusicPart || '—'}｜画面调整：${x.visualAdjust || '—'}`) : ['- （暂无分镜，可先拆分镜后再看逐场映射）']), '',
    '## 找曲关键词', '', (Array.isArray(data.keywords) ? data.keywords : []).join(' / ') || '—', ''
  ].filter(x => x !== null).join('\n')
  write(safeProjectPath(p.dirPath, '文稿素材/配乐主题.md').full, md + '\n')
  change(p.id, q => {
    const mm = musicOf(q)
    mm.mode = 'theme'
    mm.config = {...mm.config, theme, notes}
    mm.themeAnalysis = md
    mm.themeAnalysisData = {...data, controller, controllerLabel: controller, generatedAt: new Date().toISOString()}
    mm.status = 'done'
    mm.error = ''
    mm.updatedAt = new Date().toISOString()
    q.music = mm
  })
  return {themeAnalysis: md, data}
}
