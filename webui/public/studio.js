import {makeDesk,initial,defaultBrief} from './studio-desk.mjs'

;(() => {
  'use strict'

  const $ = s => document.querySelector(s)
  const all = s => [...document.querySelectorAll(s)]
  const esc = s => String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

  const VALID_VIEWS = [
    'overview', 'new', 'script', 'scenes', 'prompts', 'roughcut', 'deliver', 'iterate'
  ]

  const PIPELINE_CHECKPOINTS = [
    { key: 'script', num: '①', title: '脚本', desc: '脚本生成/导入完成，确认前停', view: 'script' },
    { key: 'design', num: '②', title: '画面设计', desc: '分镜/CSV 拆完，进提示词前停', view: 'scenes' },
    { key: 'prompt', num: '③', title: '提示词', desc: '全部片场提示词写完，提交平台前停', view: 'prompts' },
    { key: 'result', num: '④', title: '生成结果', desc: '平台视频全部取回后，粗剪前停', view: 'prompts' },
    { key: 'roughcut', num: '⑤', title: '粗剪', desc: '粗剪版本生成后，进包装前停', view: 'roughcut' },
    { key: 'package', num: '⑥', title: '包装前', desc: '进配乐/字幕/包装交付前停等确认', view: 'deliver' }
  ]

  function normalizePipelineUi(raw) {
    const defCp = { script: true, design: true, prompt: true, result: true, roughcut: true, package: true }
    if (!raw || typeof raw !== 'object') {
      return { mode: 'step', checkpoints: { ...defCp }, stage: 'idle', status: 'idle', waitingAt: '', stepDetail: '', returnNotes: '', returnIssues: [], returnedFrom: '', error: '' }
    }
    const cp = { ...defCp }
    if (raw.checkpoints && typeof raw.checkpoints === 'object') {
      for (const k of Object.keys(defCp)) {
        if (k in raw.checkpoints) cp[k] = Boolean(raw.checkpoints[k])
      }
    }
    const st = raw.status === 'waiting_review' ? 'waiting-review' : String(raw.status || 'idle')
    return { ...raw, mode: raw.mode === 'auto' ? 'auto' : 'step', checkpoints: cp, status: st, waitingAt: String(raw.waitingAt || ''), returnIssues: Array.isArray(raw.returnIssues) ? raw.returnIssues : [] }
  }

  const LEGACY_VIEW_MAP = {
    skills: { view: 'script', sub: 'skills' },
    csv: { view: 'scenes', sub: 'csv' },
    refs: { view: 'scenes', sub: 'refs' },
    stickman: { view: 'scenes', sub: 'stickman' },
    image: { view: 'scenes', sub: 'image' },
    review: { view: 'scenes', sub: 'review' },
    platform: { view: 'prompts', sub: 'platform' },
    video: { view: 'prompts', sub: 'platform' },
    music: { view: 'deliver', sub: 'music' },
    artifacts: { view: 'deliver', sub: 'artifacts' },
    deliverable: { view: 'deliver', sub: 'artifacts' },
    files: { view: 'deliver', sub: 'files' }
  }

  function resolveStudioRoute(raw) {
    const key = String(raw || '').replace(/^#/, '').trim().toLowerCase()
    if (!key) return { view: '', sub: '' }
    if (VALID_VIEWS.includes(key)) return { view: key, sub: '' }
    if (LEGACY_VIEW_MAP[key]) return { ...LEGACY_VIEW_MAP[key] }
    if (SECTION_ROUTES[key]) {
      const mapped = SECTION_ROUTES[key]
      if (VALID_VIEWS.includes(mapped)) return { view: mapped, sub: '' }
      if (LEGACY_VIEW_MAP[mapped]) return { ...LEGACY_VIEW_MAP[mapped] }
    }
    return { view: 'overview', sub: '' }
  }

  const SECTION_ROUTES = {
    source: 'new',
    script: 'script',
    replicate: 'script',
    csv: 'csv',
    skills: 'skills',
    review: 'review',
    design: 'scenes',
    split: 'scenes',
    scenes: 'scenes',
    prompt: 'prompts',
    prompts: 'prompts',
    stickman: 'stickman',
    image: 'image',
    platform: 'prompts',
    generate: 'prompts',
    video: 'prompts',
    roughcut: 'roughcut',
    music: 'music',
    package: 'deliver',
    deliver: 'deliver',
    deliverable: 'artifacts',
    artifacts: 'artifacts',
    files: 'files',
  }

  const ACTIVE_TASK_STATUSES = new Set(['queued', 'submitting', 'processing'])
  const LS_PROJECT_KEY = 'workbench_current_project_id'
  const MAX_UPLOAD_BYTES = 30 * 1024 * 1024

  const CSV_COLUMNS = [
    { key: 'no', label: '镜号', cls: 'csv-col-narrow', multiline: false },
    { key: 'scene', label: '片场', cls: 'csv-col-med', multiline: false },
    { key: 'timeStart', label: '起始秒', cls: 'csv-col-narrow', multiline: false },
    { key: 'durationSec', label: '时长秒', cls: 'csv-col-narrow', multiline: false },
    { key: 'visual', label: '画面', cls: 'csv-col-wide', multiline: true },
    { key: 'action', label: '动作', cls: 'csv-col-wide', multiline: true },
    { key: 'dialogue', label: '台词', cls: 'csv-col-wide', multiline: true },
    { key: 'sfx', label: '音效', cls: 'csv-col-med', multiline: false },
    { key: 'camera', label: '景别/运镜', cls: 'csv-col-med', multiline: false },
    { key: 'onScreenText', label: '屏幕字', cls: 'csv-col-med', multiline: false },
    { key: 'refs', label: '参考', cls: 'csv-col-med', multiline: false },
    { key: 'note', label: '备注', cls: 'csv-col-med', multiline: false }
  ]

  const SKILL_TYPES = [
    { id: 'ad', label: '前贴 / 买量 / 剧情反转' },
    { id: 'mv', label: '唱演 / 歌词 / MV' },
    { id: 'dance', label: '舞蹈 / 卡点' },
    { id: 'oral', label: '口播 / 带货 / 推荐' },
    { id: 'visual', label: '纯画面 / 视觉展示' }
  ]

  const REVIEW_DIMS = [
    { key: 'hook', label: '钩子吸睛' },
    { key: 'logic', label: '剧情逻辑' },
    { key: 'pacing', label: '节奏卡点' },
    { key: 'visualFeasibility', label: '画面可拍性' },
    { key: 'memeFit', label: '梗契合度' },
    { key: 'compliance', label: '合规安全' }
  ]

  const IMAGE_CHANNELS = [{ id: 'platform', label: '自配图像服务', desc: '请先在 AI 设置中连接图像服务' }]
  const IMAGE_MODELS = { platform: [] }

  const VIEW_META = {
    overview: { code: 'OVERVIEW', title: '制作台总览', sub: '全项目进度看板与下一步推荐 · 主线 6 步（自动模式 / 分步审核）' },
    new: { code: 'STEP 01', title: '新建 / 导入', sub: '从梗库选脚本、粘贴/上传脚本或发起视频复刻，一键初始化标准工程目录' },
    script: { code: 'STEP 02', title: '脚本确认', sub: '核对脚本、Skill 规则、生成模式（自动 / 分步审核）与 6 步审核关' },
    scenes: { code: 'STEP 03', title: '画面设计（分镜工作台）', sub: '分镜编辑为主区 · 内嵌 CSV 建模、参考素材/常用形象、火柴人、生图与画面审核' },
    prompts: { code: 'STEP 04', title: '提示词与生成', sub: '逐场精调提示词 + 平台视频生成任务 · 批量提交前确认额度' },
    roughcut: { code: 'STEP 05', title: '粗剪', sub: '按分镜排列、裁入出点、调序/替换片段，合成 9:16 纯粗剪（无配乐、无字幕、无包装）' },
    deliver: { code: 'STEP 06', title: '配乐与交付（包装）', sub: '粗剪定版后进入配乐工坊、产出物中心与本地工程文件交付' },
    iterate: { code: 'ITERATE', title: '视频迭代（同款）', sub: '选择旧项目原稿，写下想怎么改。AI 会另存一份带脚本、分镜和逐场提示词的新项目。' },
  }

  function todayYYMMDD() {
    const d = new Date()
    const yy = String(d.getFullYear()).slice(-2)
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return `${yy}.${mm}.${dd}`
  }

  function fmtLocal(iso) {
    if (!iso) return '—'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return String(iso).slice(5, 16).replace('T', ' ')
    const p = n => String(n).padStart(2, '0')
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  }

  function fmtMMSS(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0))
    const mm = String(Math.floor(s / 60)).padStart(2, '0')
    const ss = String(s % 60).padStart(2, '0')
    return `${mm}:${ss}`
  }

  function fmtBytes(n) {
    const b = Number(n) || 0
    if (b < 1024) return b + ' B'
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB'
    if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB'
    return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v))
  }

  function loadStoredProjectId() {
    try { return localStorage.getItem(LS_PROJECT_KEY) || '' } catch { return '' }
  }

  function saveStoredProjectId(id) {
    try {
      if (id) localStorage.setItem(LS_PROJECT_KEY, id)
      else localStorage.removeItem(LS_PROJECT_KEY)
    } catch {}
  }

  function mediaUrl(projectId, relFile) {
    const clean = String(relFile || '').replaceAll('\\', '/')
    if (!clean) return ''
    if (/^https?:\/\//i.test(clean) || clean.startsWith('/api/') || clean.startsWith('/media/')) return clean
    return `/api/studio/media?project=${encodeURIComponent(projectId)}&id=${encodeURIComponent(projectId)}&file=${encodeURIComponent(clean)}`
  }

  function joinProjectPath(dirPath, rel) {
    const dir = String(dirPath || '')
    const sep = dir.includes('\\') ? '\\' : '/'
    const sub = String(rel || '').replace(/^[\\/]+/, '').replace(/[\\/]/g, sep)
    if (!dir || !sub) return dir || sub
    return dir.replace(/[\\/]+$/, '') + sep + sub
  }

  function directoryPreview() {
    const { date, dirName } = state.newForm
    return joinProjectPath(state.config.rootDir, `${date.trim() || todayYYMMDD()}-${dirName.trim() || '<目录简称>'}`)
  }

  function getSceneRefIds(scene) {
    if (!scene) return []
    if (Array.isArray(scene.refIds)) return scene.refIds
    if (Array.isArray(scene.refs)) return scene.refs
    return []
  }

  function getScenePromptText(scene) {
    if (!scene) return ''
    if (typeof scene.promptText === 'string') return scene.promptText
    if (typeof scene.prompt === 'string') return scene.prompt
    return ''
  }

  function getRefRelPath(ref) {
    return ref?.relPath || ref?.relFile || ''
  }

  async function copyText(text, label = '内容') {
    const str = String(text ?? '')
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str)
      } else {
        throw Error('no clipboard')
      }
      toast(`已复制${label}`)
    } catch {
      try {
        const ta = document.createElement('textarea')
        ta.value = str
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
        toast(`已复制${label}`)
      } catch {
        toast('剪贴板不可用，请手动选择复制', 'error')
      }
    }
  }

  function triggerDownload(url, filename) {
    const a = document.createElement('a')
    a.href = url
    if (filename) a.download = filename
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  function toast(msg, type = 'ok', action = null) {
    const stack = $('#toast-stack')
    if (!stack) return
    const el = document.createElement('div')
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'info' ? ' toast-info' : '')
    const span = document.createElement('span')
    span.textContent = msg
    el.appendChild(span)
    if (action) {
      const btn = document.createElement('button')
      btn.className = 'btn-outline btn-sm'
      btn.type = 'button'
      btn.textContent = action.label
      btn.addEventListener('click', () => { action.onClick(); el.remove() })
      el.appendChild(btn)
    }
    stack.appendChild(el)
    setTimeout(() => { if (el.isConnected) el.remove() }, action ? 7500 : 4200)
  }

  const thinking = window.reasoningUI(getControllers, () => state.config.controller, esc)
  function requestEffort(url, data) {
    const route = url.replace('/api/studio/', '')
    let scope = ({ 'replicate/analyze':'replicate', 'iterate/apply':'iterate', 'project/skills/classify':'skills', split:'split', 'prompt/generate':'prompt', 'project/review/run':'global', 'project/music/theme':'global', 'project/package/render':'global' })[route]
    if (['project/advance','project/pipeline/start','project/pipeline/approve'].includes(route)) scope = data.checkpoint === 'design' || data.action === 'confirm-scenes' ? 'prompt' : 'split'
    return scope ? thinking.value(scope, data.controller || state.config.controller) : undefined
  }

  function settingsDirty(p=state.project) {
    const d=state.settingsDraft
    if(!p?.recipe||!d)return false
    const img=projectImageSettings(p)
    return d.title!==p.title||d.brief!==(p.brief||'')||d.modelId!==p.spec.modelId||d.aspect!==p.spec.aspect||d.resolution!==p.spec.resolution||d.imageChannel!==img.channel||d.imageModelId!==img.modelId
  }
  const productionOps=new Set(['task/submit','project/advance','project/pipeline/start','project/pipeline/approve','project/image/generate','project/package/render','project/roughcut/render','project/bsegments/render','project/stickman/generate','project/stickman/redraw','prompt/generate','split'])
  function checkDraft(url,data){
    const p=state.project,key=url.slice('/api/studio/'.length)
    if(!p?.recipe||!data||(data.id||data.projectId)!==p.id)return data
    const production=productionOps.has(key)&&!(key==='project/advance'&&data.action==='return')
    if(production||['replicate/analyze','project/replicate/apply'].includes(key)){
      if(desk.isDirty())throw Error('制作要求有改动，请到脚本确认页存草稿或放弃改动')
    }
    if(production||key==='project/recipe'&&data.confirm||key==='project/replicate/apply'){
      if(settingsDirty()||state.scriptEditDirty)throw Error('请先保存项目设置和脚本，再核对制作单')
      if(state.scenesDirty||p.scenes?.some(isPromptDirty))throw Error('请先保存画面设计或提示词的改动')
    }
    if(production&&!p.production?.confirmed)throw Error('请先到脚本确认页核对最新制作单')
    if(production&&p.production.local)throw Error('本地建模仅支持导出制作单')
    return {...data,revision:data.revision??p.updatedAt}
  }
  const acceptedQuote=pv=>pv?.quote?{quote:pv.quote,revision:pv.revision}:{}
  async function api(path, data, opts = {}) {
    const url = path.startsWith('/api/') ? path : '/api/' + path.replace(/^\/+/, '')
    if(url.startsWith('/api/studio/'))data=checkDraft(url,data)
    const timeoutMs = opts.timeoutMs || 30000
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const fetchOpts = { signal: ctrl.signal }
    if (data !== undefined) {
      fetchOpts.method = opts.method || 'POST'
      fetchOpts.headers = { 'Content-Type': 'application/json' }
      const reasoningEffort = requestEffort(url, data)
      fetchOpts.body = JSON.stringify(reasoningEffort ? { ...data, reasoningEffort } : data)
    }
    try {
      const res = await fetch(url, fetchOpts)
      const text = await res.text()
      let body = {}
      if (text) {
        try { body = JSON.parse(text) } catch { body = { raw: text } }
      }
      if (!res.ok) {
        const msg = body.error || (res.status === 404 ? `接口未就绪或不存在 (${url})` : `请求失败 (${res.status})`)
        const err = Error(msg)
        err.status = res.status
        err.body = body
        throw err
      }
      return body
    } catch (err) {
      if (err.name === 'AbortError') throw Error(`请求超时（${Math.round(timeoutMs / 1000)}s）：${url}`)
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  async function extractScriptFile(file) {
    const ext = (file.name.match(/\.[^.]+$/) || [''])[0].toLowerCase()
    if (['.md', '.markdown', '.txt'].includes(ext) || !ext) {
      return await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('读取文件失败'))
        reader.readAsText(file, 'utf-8')
      })
    }
    const dataBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('读取文件失败'))
      reader.readAsDataURL(file)
    })
    const r = await api('/api/studio/script/extract', { name: file.name, dataBase64 }, { timeoutMs: 180000 })
    return String(r.text || '')
  }

  const state = {
    booted: false,
    loadError: '',
    view: 'overview',
    openAiPickerId: '',

    config: {
      rootDir: '',
      models: [],
      defaultSpec: { modelId: '', aspect: '9:16', resolution: '720p' },
      ratios: ['9:16', '16:9', '1:1'],
      resolutions: ['480p', '720p', '1080p'],
      controller: '',
      controllers: [],
      imageChannels: IMAGE_CHANNELS,
      imageModels: IMAGE_MODELS,
      defaultImage: { channel: 'platform', modelId: '' },
    },

    projects: [],
    recentTasks: [],
    recentTasksLoading: false,
    projectId: '',
    project: null,
    selectedSceneId: '',

    memesList: [],
    memesLoading: false,
    memeSearchQ: '',

    scriptJobs: [],
    scriptJobCache: {},

    newForm: {
      sourceType: 'meme',
      scriptJobId: '',
      scriptExpanded: false,
      scriptMd: '',
      uploadedFileName: '',
      replicateKind: 'path',
      replicatePath: '',
      replicateUrl: '',
      replicateMemeId: '',
      replicateText: '',
      replicateAutoAnalyze: false,
      recipe: initial(), manualBrief: false,
      remake: remakeOptions(),
      dirName: '',
      date: todayYYMMDD(),
      title: '',
      style: 'story',
      brief: '',
      modelId: '',
      aspect: '9:16',
      resolution: '720p',
      imageChannel: 'platform',
      imageModelId: '',
      submitting: false
    },

    aiPickers: {
      replicate: '',
      skills: '',
      split: '',
      prompt: ''
    },

    scriptEditDraft: '',
    scriptEditDirty: false,
    scriptSaving: false,
    settingsDraft: null,
    settingsSaving: false,

    replicateForm: {
      remake: remakeOptions(),
      open: false,
      kind: 'path',
      path: '',
      url: '',
      memeId: '',
      text: ''
    },
    replicateResult: null,
    replicateApplying: false,

    csvData: {
      loadedFor: '',
      loading: false,
      error: '',
      columns: CSV_COLUMNS,
      rows: [],
      useCsv: false,
      dirty: false,
      saving: false,
      applying: false,
      importOpen: false,
      importText: '',
      importPreview: null,
      importError: ''
    },

    skillsData: {
      loadedFor: '',
      loading: false,
      error: '',
      detectedType: null,
      enabled: [],
      catalog: [],
      addSkillId: '',
      addReason: '',
      saving: false,
      classifying: false,
      dirty: false
    },

    reviewUi: {
      mode: 'blind',
      decision: 'pass',
      comment: '',
      submitting: false
    },

    scenesDraft: [],
    scenesDirty: false,
    scenesSaving: false,
    showSplitInstruction: false,
    splitInstruction: '',
    showScriptDrawer: false,
    appendSceneForm: {
      open: false,
      submitting: false,
      title: '',
      startSec: '',
      endSec: '',
      durationSec: '5',
      prompt: '',
      refIds: []
    },

    promptDrafts: {},
    promptSaving: false,
    promptAdjustText: '',

    stickmanUi: {
      framesPerScene: 4,
      seed: '',
      generating: false,
      redrawingKey: ''
    },

    imageUi: {
      sceneId: '',
      prompt: '',
      refIds: [],
      channel: 'platform',
      modelId: '',
      aspect: '9:16',
      note: '',
      savingDefault: false
    },

    refUpload: {
      file: null,
      fileName: '',
      dataBase64: '',
      kind: 'image',
      name: '',
      note: '',
      autoName: true,
      uploading: false
    },
    taskSubmitting: false,

    artifactsData: {
      loadedFor: '',
      loading: false,
      error: '',
      groups: [],
      activeGroup: 'all'
    },

    filesData: null,
    filesLoading: false,
    filePreviews: {},

    musicData: { loadedFor: '', data: null },
    musicUi: { loadedFor: '', mode: '', query: '', notes: '', theme: '', filePath: '', title: '', artist: '', sourceUrl: '', clipRange: '', sourceKind: 'original' },
    motionMount: { motionType: 'skeleton', filePath: '', name: '', note: '', bindScope: 'all', dataBase64: '', uploading: false },

    scenesTool: 'storyboard',
    deliverTab: 'music',
    scriptSkillsOpen: false,
    figuresList: [],
    figuresLoaded: false,
    showFigureRefPicker: false,
    addingFigureId: '',
    pipelineBusy: false,
    submitConfirm: null,
    returnBox: { open: false, reason: '', sceneId: '', submitting: false },
    roughcut: {
      loadedFor: '',
      loading: false,
      saving: false,
      syncing: false,
      error: '',
      clips: [],
      dirty: false,
      candidates: [],
      versions: [],
      selectedVersion: 0,
      timeUnit: 'sec',
      ffmpeg: { ok: true, ffmpeg: '', ffprobe: '', error: '' },
      addFile: ''
    },

    aiJobs: {},

    bsegments: { loadedFor: '', loading: false, error: '', data: null, uploadCat: '', uploadBusy: false, scanBusy: false, sel: [], baseFile: '', transType: 'fadewhite', transSec: 0.35, busy: false, job: null },

    iterate: { loaded: false, loading: false, error: '', root: '', items: [], filter: '', selected: '', drafts: new Map(), controller: '', busy: false, phase: '', scanBusy: false }
  }

  let taskPollInterval = null
  let tickInterval = null
  const aiPollTimers = new Map()

  function stopAiPoll(key) {
    const t = aiPollTimers.get(key)
    if (t) {
      clearTimeout(t)
      aiPollTimers.delete(key)
    }
  }

  function stopProjectPolls() {
    for (const key of [...aiPollTimers.keys()]) {
      stopAiPoll(key)
    }
    state.aiJobs = {}
    if (taskPollInterval) {
      clearInterval(taskPollInterval)
      taskPollInterval = null
    }
    updateTicker()
  }

  function hasActiveAiJob() {
    return Object.values(state.aiJobs).some(j => j && j.running)
  }

  function hasRunningTasks() {
    const tasks = state.project?.tasks || []
    return tasks.some(t => ACTIVE_TASK_STATUSES.has(t.status))
  }

  function updateTaskPolling() {
    const need = hasRunningTasks()
    if (need && !taskPollInterval) {
      taskPollInterval = setInterval(pollActiveTasks, 5000)
    } else if (!need && taskPollInterval) {
      clearInterval(taskPollInterval)
      taskPollInterval = null
    }
    updateTicker()
  }

  function updateTicker() {
    const need = hasActiveAiJob()
    if (need && !tickInterval) {
      tickInterval = setInterval(() => {
        let changed = false
        for (const [k, job] of Object.entries(state.aiJobs)) {
          if (job && job.running) {
            job.elapsedSec = Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000))
            const el = document.querySelector(`[data-job-elapsed="${k}"]`)
            if (el) el.textContent = `${job.elapsedSec}s`
            changed = true
          }
        }
        if (!changed) updateTicker()
      }, 1000)
    } else if (!need && tickInterval) {
      clearInterval(tickInterval)
      tickInterval = null
    }
  }

  function startAiPoll(key, jobId, { projectId, meta = {}, onDone, onFail } = {}) {
    stopAiPoll(key)
    state.aiJobs[key] = {
      running: true,
      jobId,
      projectId: projectId || state.projectId,
      phase: '排队启动中…',
      startedAt: Date.now(),
      elapsedSec: 0,
      meta
    }
    updateTicker()
    renderCurrentView()

    const poll = async () => {
      const cur = state.aiJobs[key]
      if (!cur || !cur.running || cur.jobId !== jobId) return
      if (cur.projectId && state.projectId && cur.projectId !== state.projectId) {
        stopAiPoll(key)
        return
      }
      try {
        const res = await api(`/api/studio/ai-status?id=${encodeURIComponent(jobId)}&jobId=${encodeURIComponent(jobId)}`)
        if (state.aiJobs[key] !== cur || !cur.running) return
        if (cur.projectId && state.projectId !== cur.projectId) { stopAiPoll(key); return }
        const st = res.status || res.state
        if (res.phase) cur.phase = res.phase
        else if (Array.isArray(res.logs) && res.logs.length) cur.phase = res.logs[res.logs.length - 1]
        if (res.elapsedMs != null) cur.elapsedSec = Math.round(res.elapsedMs / 1000)
        else if (res.elapsedSec != null) cur.elapsedSec = res.elapsedSec

        if (st === 'done') {
          cur.running = false
          stopAiPoll(key)
          updateTicker()
          if (onDone) await onDone(res.result, res)
          return
        }
        if (st === 'failed') {
          cur.running = false
          cur.error = res.error || 'AI 任务执行失败'
          stopAiPoll(key)
          updateTicker()
          if (onFail) await onFail(cur.error, res)
          return
        }
        const phaseEl = document.querySelector(`[data-job-phase="${key}"]`)
        if (phaseEl && cur.phase) phaseEl.textContent = cur.phase
      } catch (err) {
        if (err.status === 404) {
          cur.running = false
          cur.error = '任务状态已过期或不存在'
          stopAiPoll(key)
          updateTicker()
          if (onFail) await onFail(cur.error)
          return
        }
      }
      aiPollTimers.set(key, setTimeout(poll, 2200))
    }

    aiPollTimers.set(key, setTimeout(poll, 1400))
  }

  async function pollActiveTasks() {
    if (!state.projectId) return
    const prevId = state.projectId
    try {
      const res = await api('/api/studio/project?id=' + encodeURIComponent(prevId))
      if (state.projectId !== prevId) return
      if (res.project) {
        syncProjectToDrafts(res.project)
        syncChrome()
        if (state.view === 'prompts' || state.view === 'overview' || state.view === 'roughcut' || state.view === 'deliver') {
          renderCurrentView()
        }
      }
    } catch {}
  }

  function getControllers() {
    return Array.isArray(state.config.controllers) ? state.config.controllers : []
  }

  function findController(id) {
    const target = id || state.config.controller
    return getControllers().find(c => c.id === target) || null
  }

  function effectiveControllerId(pickerKey) {
    return (pickerKey && state.aiPickers[pickerKey]) || state.config.controller || ''
  }

  function findVideoModel(modelId) {
    return (state.config.models || []).find(m => m.id === modelId) || null
  }

  function videoModelLabel(modelId) {
    const m = findVideoModel(modelId)
    return m ? (m.label || m.id) : (modelId || '未指定模型')
  }

  function getImageModelsFor(channel) {
    const map = state.config.imageModels || IMAGE_MODELS
    return Array.isArray(map[channel]) ? map[channel] : []
  }

  function imageChannelLabel(channel) {
    const ch = (state.config.imageChannels || IMAGE_CHANNELS).find(c => c.id === channel)
    return ch ? ch.label : (channel || '未设置')
  }

  function imageModelLabel(channel, modelId) {
    const list = getImageModelsFor(channel)
    const found = list.find(m => m.id === modelId)
    return found ? found.label || found.id : (modelId || '未配置')
  }

  function projectImageSettings(project) {
    const def = state.config.defaultImage
    const s = project?.imageSettings || {}
    const channel = 'platform'
    const models = getImageModelsFor(channel)
    const modelId = models.some(m => m.id === s.modelId) ? s.modelId : def.modelId
    return { channel, modelId }
  }

  function reviewBadgeInfo(review, reviewMode) {
    const mode = review?.mode || reviewMode
    if (mode === 'off') return { text: '审核已关', cls: '', nav: '已关' }
    if (!review) return { text: '未审', cls: '', nav: '未审' }
    if (review.status === 'pending') return { text: '待人工审', cls: 'amber', nav: '待审' }
    const v = review.manual?.decision || review.verdict || ''
    if (v === 'pass') return { text: '审核通过', cls: 'lime', nav: '通过' }
    if (v === 'revise') return { text: '需修改', cls: 'amber', nav: '需改' }
    if (v === 'reject') return { text: '已拒绝', cls: 'rose', nav: '拒绝' }
    return { text: review.status === 'done' ? '已审核' : '审核中', cls: 'ice', nav: '已审' }
  }

  function sourceBadgeHtml(project, withBackLink = false) {
    const src = project?.scriptSource || {}
    const rep = project?.replicateSource || project?.replicate?.source
    const t = src.type || (rep ? 'replicate' : 'paste')
    if (t === 'meme' || t === 'meme-script') {
      const jobTag = src.jobId ? ` · ${src.jobId.slice(0, 10)}` : ''
      const modelTag = src.modelLabel || src.model ? ` · ${src.modelLabel || src.model}` : ''
      return `
        <span class="badge lime">来源：梗库${esc(jobTag)}${esc(modelTag)}</span>
        ${withBackLink ? `<a class="btn-outline btn-sm" href="/" target="_blank" rel="noopener">回梗库 ↗</a>` : ''}
      `
    }
    if (t === 'iterate') {
      return `<span class="badge amber">来源：视频迭代（同款）</span>`
    }
    if (t === 'replicate' || rep) {
      const kindMap = { path: '本地媒体', url: '链接', meme: '梗库素材', candidate: '采集候选', text: '纯文本' }
      return `<span class="badge amber">来源：视频复刻 · ${esc(kindMap[rep?.kind] || '复刻')}</span>`
    }
    if (t === 'upload') {
      return `<span class="badge ice">来源：上传脚本</span>`
    }
    return `<span class="badge">来源：粘贴脚本</span>`
  }

  function renderAiPicker({ pickerId, value = '', allowFollowGlobal = false, compact = false, alignLeft = false, requireVision = false, labelPrefix = '主控 AI' }) {
    const list = getControllers()
    const isOpen = state.openAiPickerId === pickerId
    const followGlobal = allowFollowGlobal && !value
    const activeCtl = findController(followGlobal ? state.config.controller : value) || null
    const displayName = activeCtl?.available === false ? '当前角色未配置' : followGlobal
      ? `跟随主控 · ${activeCtl ? (activeCtl.label || activeCtl.id) : '未配置'}`
      : (activeCtl ? (activeCtl.label || activeCtl.id) : '未配置主控 AI')
    const visionWarn = activeCtl && activeCtl.available !== false && activeCtl.vision === false

    const menuItems = []
    if (allowFollowGlobal) {
      const gCtl = findController(state.config.controller)
      menuItems.push(`
        <button class="ai-picker-item${followGlobal ? ' is-selected' : ''}" type="button" data-ai-pick="${esc(pickerId)}" data-ai-val="">
          <div class="ai-picker-item-body">
            <div class="ai-picker-item-top">
              <span class="ai-picker-item-name">跟随全局主控</span>
              <span class="ai-vision-tag yes">${esc(gCtl?.label || gCtl?.id || '默认')}</span>
            </div>
            <div class="ai-picker-item-desc">始终使用右上角选定的全局主控 AI 控制器</div>
          </div>
        </button>
      `)
    }

    for (const c of list) {
      const isSel = !followGlobal && (value || state.config.controller) === c.id
      const unavail = c.available === false
      const noVis = c.vision !== true
      menuItems.push(`
        <button class="ai-picker-item${isSel ? ' is-selected' : ''}${unavail ? ' is-unavailable' : ''}" type="button" data-ai-pick="${esc(pickerId)}" data-ai-val="${esc(c.id)}" ${unavail ? 'disabled' : ''}>
          <div class="ai-picker-item-body">
            <div class="ai-picker-item-top">
              <span class="ai-picker-item-name">${esc(c.label || c.id)}</span>
              ${unavail
                ? '<span class="ai-vision-tag off">不可用</span>'
                : noVis
                  ? '<span class="ai-vision-tag no">纯文本·不支持读图</span>'
                  : '<span class="ai-vision-tag yes">支持读图</span>'}
            </div>
            <div class="ai-picker-item-desc">${esc(c.desc || c.id)}</div>
          </div>
        </button>
      `)
    }

    if (!menuItems.length) {
      menuItems.push('<div class="studio-hint" style="padding:10px">暂无可用主控，请先配置 AI</div>')
    }

    return `
      ${compact ? '' : '<div class="ai-pair">'}
      <div class="ai-picker${compact ? '' : ' is-box is-full'}${alignLeft ? ' align-left' : ''}" data-ai-picker="${esc(pickerId)}">
        <button class="ai-picker-trigger" type="button" data-ai-toggle="${esc(pickerId)}" aria-expanded="${isOpen ? 'true' : 'false'}">
          <span class="ai-picker-main">
            <span class="ai-picker-k">${esc(labelPrefix)}${visionWarn ? ' · 纯文本' : ''}</span>
            <span class="ai-picker-label">${esc(displayName)}</span>
          </span>
          ${requireVision && visionWarn ? '<span class="ai-vision-tag no">不支持读图</span>' : ''}
          <span class="ai-picker-caret" aria-hidden="true">${isOpen ? '▴' : '▾'}</span>
        </button>
        ${isOpen ? `<div class="ai-picker-menu" role="listbox">${menuItems.join('')}</div>` : ''}
      </div>
      ${thinking.render(pickerId, activeCtl?.id)}
      ${compact ? '' : '</div>'}
    `
  }

  function renderAiInlineBadge(controllerId, labelOverride) {
    const ctl = findController(controllerId)
    const label = labelOverride || (ctl?.available === false ? '未配置' : ctl?.label || controllerId || '未配置')
    return `
      <span class="ai-inline-badge">
        <span>${esc(label)}</span>
      </span>
    `
  }

  function computeSceneRefSlots(project, scene) {
    const refs = project?.refs || []
    const byId = new Map(refs.map(r => [r.id, r]))
    const counts = { image: 0, audio: 0, video: 0 }
    const slotByRefId = new Map()
    const ordered = []
    for (const rid of getSceneRefIds(scene)) {
      const ref = byId.get(rid)
      if (!ref) continue
      const k = ref.kind || 'image'
      counts[k] = (counts[k] || 0) + 1
      const slot = counts[k]
      const prefix = k === 'image' ? '@图片' : k === 'audio' ? '@音频' : '@视频'
      const tag = `${prefix}${slot}`
      const item = { kind: k, slot, tag, ref }
      slotByRefId.set(rid, item)
      ordered.push(item)
    }
    return { counts, slotByRefId, ordered }
  }

  function analyzePromptSelfCheck(promptText, project, scene) {
    const text = String(promptText || '')
    const { counts } = computeSceneRefSlots(project, scene)
    const warnings = []
    if (!text.trim()) {
      return { empty: true, warnings: [], mentioned: { image: [], audio: [], video: [] } }
    }
    const kindMap = { '图片': 'image', '音频': 'audio', '视频': 'video' }
    const labelMap = { image: '图片', audio: '音频', video: '视频' }
    const mentioned = { image: new Set(), audio: new Set(), video: new Set() }
    const re = /@(图片|音频|视频)(\d+)/g
    let m
    while ((m = re.exec(text)) !== null) {
      mentioned[kindMap[m[1]]].add(Number(m[2]))
    }
    for (const k of ['image', 'audio', 'video']) {
      const nums = [...mentioned[k]].sort((a, b) => a - b)
      const invalid = nums.filter(n => n < 1 || n > counts[k])
      if (invalid.length) {
        const badTags = invalid.map(n => `@${labelMap[k]}${n}`).join('、')
        warnings.push(`引用了未挂载的编号 ${badTags}（当前片场仅挂载 ${counts[k]} 个${labelMap[k]}参考）`)
      }
    }
    if (mentioned.image.size === 0) {
      if (counts.image > 0) {
        warnings.push(`当前片场已挂载 ${counts.image} 张参考图，但提示词未引用任何 @图片N`)
      } else {
        warnings.push('提示词未引用任何 @图片N 参考图（如需锁脸/锁道具，请先挂载参考图并在文中标注 @图片1）')
      }
    }
    return {
      empty: false,
      warnings,
      mentioned: { image: [...mentioned.image], audio: [...mentioned.audio], video: [...mentioned.video] }
    }
  }

  function deriveProjectStages(item) {
    const sc = Number(item.sceneCount) || 0
    const pr = Number(item.promptReadyCount) || 0
    const tc = Number(item.taskCount) || 0
    const rt = Number(item.runningTasks) || 0

    const s1 = { name: '脚本', state: 'done', sub: '已入库' }
    const s2 = sc > 0 ? { name: '分镜', state: 'done', sub: `${sc} 片场` } : { name: '分镜', state: 'active', sub: '待拆分' }
    let s3
    if (sc === 0) s3 = { name: '提示词', state: 'pending', sub: '未开始' }
    else if (pr >= sc) s3 = { name: '提示词', state: 'done', sub: `${pr}/${sc} 就绪` }
    else s3 = { name: '提示词', state: 'active', sub: `${pr}/${sc} 就绪` }

    let s4
    if (rt > 0) s4 = { name: '平台', state: 'running', sub: `${rt} 进行中` }
    else if (tc > 0) s4 = { name: '平台', state: 'done', sub: `${tc} 任务` }
    else if (pr > 0) s4 = { name: '平台', state: 'active', sub: '可提交' }
    else s4 = { name: '平台', state: 'pending', sub: '未提交' }
    return [s1, s2, s3, s4]
  }

  function getActiveScene(fromDraft = false) {
    const list = fromDraft ? state.scenesDraft : (state.project?.scenes || [])
    if (!list.length) return null
    const found = list.find(s => s.id === state.selectedSceneId)
    if (found) return found
    state.selectedSceneId = list[0].id
    return list[0]
  }

  function getPromptValue(scene) {
    if (!scene) return ''
    if (Object.prototype.hasOwnProperty.call(state.promptDrafts, scene.id)) return state.promptDrafts[scene.id]
    return getScenePromptText(scene)
  }

  function isPromptDirty(scene) {
    if (!scene) return false
    if (!Object.prototype.hasOwnProperty.call(state.promptDrafts, scene.id)) return false
    return state.promptDrafts[scene.id] !== getScenePromptText(scene)
  }

  function promptStatusBadge(scene) {
    if (!scene) return '<span class="badge">未生成</span>'
    const txt = getScenePromptText(scene).trim()
    if (scene.promptStatus === 'ready' && txt) return '<span class="badge lime">已保存</span>'
    if (txt || scene.promptStatus === 'draft') return '<span class="badge amber">草稿</span>'
    return '<span class="badge">未生成</span>'
  }

  function kindLabel(k) {
    if (k === 'image') return '图片'
    if (k === 'audio') return '音频'
    if (k === 'video') return '视频'
    return k || '文件'
  }

  function guessKindFromFile(file) {
    const t = String(file?.type || '').toLowerCase()
    const n = String(file?.name || '').toLowerCase()
    if (t.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|flac)$/.test(n)) return 'audio'
    if (t.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi)$/.test(n)) return 'video'
    return 'image'
  }

  function stripExt(name) {
    return String(name || '').replace(/\.[^.]+$/, '')
  }

  function detectFileType(rel) {
    const ext = String(rel || '').split('.').pop().toLowerCase()
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'].includes(ext)) return 'image'
    if (['mp4', 'webm', 'mov'].includes(ext)) return 'video'
    if (['mp3', 'wav', 'm4a', 'ogg'].includes(ext)) return 'audio'
    if (['txt', 'md', 'json', 'log', 'csv'].includes(ext)) return 'text'
    return 'other'
  }

  function totalStickmanFrames(project) {
    const map = project?.stickman || {}
    return Object.values(map).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0)
  }

  function openLightbox({ url, title = '预览', meta = '', isVideo = false, downloadName = '' }) {
    const lb = $('#studio-lightbox')
    if (!lb) return
    $('#studio-lb-title').textContent = title
    $('#studio-lb-meta').textContent = meta
    const dl = $('#studio-lb-download')
    if (dl) {
      if (url && !isVideo) {
        dl.href = url
        dl.download = downloadName || ''
        dl.hidden = false
      } else {
        dl.hidden = true
      }
    }
    const stage = $('#studio-lb-stage')
    if (stage) {
      stage.innerHTML = isVideo
        ? `<video controls autoplay src="${esc(url)}"></video>`
        : `<img src="${esc(url)}" alt="${esc(title)}">`
    }
    lb.hidden = false
    lb.setAttribute('aria-hidden', 'false')
  }

  function closeLightbox() {
    const lb = $('#studio-lightbox')
    if (!lb) return
    lb.hidden = true
    lb.setAttribute('aria-hidden', 'true')
    const stage = $('#studio-lb-stage')
    if (stage) stage.innerHTML = ''
  }

  function applySubTab(view, sub) {
    if (!sub) return
    if (view === 'script' && sub === 'skills') state.scriptSkillsOpen = true
    if (view === 'scenes' && ['storyboard', 'csv', 'refs', 'stickman', 'image', 'review'].includes(sub)) state.scenesTool = sub
    if (view === 'deliver' && ['music', 'artifacts', 'files', 'bsegments'].includes(sub)) state.deliverTab = sub
  }

  function parseLocation() {
    const params = new URLSearchParams(window.location.search)
    const rawView = params.get('view') || ''
    const rawSub = params.get('sub') || ''
    const rawHash = decodeURIComponent(window.location.hash || '').replace(/^#/, '')
    const fromJob = params.get('fromJob') || ''
    const project = params.get('project') || ''
    const source = params.get('source') || ''

    if (fromJob) {
      state.view = 'new'
      state.newForm.sourceType = 'meme'
      state.newForm.scriptJobId = fromJob
    } else if (rawHash || rawView) {
      const r = resolveStudioRoute(rawHash || rawView)
      state.view = r.view || 'overview'
      applySubTab(state.view, rawSub || r.sub)
    } else if (project) {
      state.view = 'script'
    } else {
      state.view = 'overview'
    }

    if (source && ['meme', 'paste', 'replicate'].includes(source)) {
      state.newForm.sourceType = source
      if (state.view === 'new' && source === 'replicate' && (params.has('memeId') || params.has('library'))) {
        Object.assign(state.newForm, {replicateKind:'meme',replicateMemeId:params.get('memeId') || '',remake:remakeOptions({videoKey:params.get('videoKey')})})
        state.memeSearchQ = ''
      }
    }

    if (project) {
      state.projectId = project
      saveStoredProjectId(project)
    } else if (!state.projectId) {
      state.projectId = loadStoredProjectId()
    }
  }

  function pushUrl(replace = false) {
    const url = new URL(window.location.href)
    url.searchParams.delete('tab')
    url.searchParams.set('view', state.view)
    if (state.view === 'scenes' && state.scenesTool !== 'storyboard') url.searchParams.set('sub', state.scenesTool)
    else if (state.view === 'deliver' && state.deliverTab !== 'music') url.searchParams.set('sub', state.deliverTab)
    else url.searchParams.delete('sub')
    if (state.projectId) url.searchParams.set('project', state.projectId)
    else url.searchParams.delete('project')
    if (state.view !== 'new') {
      url.searchParams.delete('fromJob')
      for (const k of ['source','library','memeId','videoKey']) url.searchParams.delete(k)
    }
    url.hash = ''
    history[replace ? 'replaceState' : 'pushState'](null, '', url.pathname + url.search)
  }

  async function ensureActiveSubData() {
    if (state.view === 'iterate') { await ensureIterateLoaded(); return }
    if (!state.projectId) return
    if (state.view === 'script') {
      if (state.skillsData.loadedFor !== state.projectId) await loadProjectSkills(state.projectId, { silent: true })
    } else if (state.view === 'scenes') {
      if (state.skillsData.loadedFor !== state.projectId) loadProjectSkills(state.projectId, { silent: true }).then(() => { if (state.view === 'scenes') renderCurrentView() })
      if (state.scenesTool === 'csv') await loadProjectCsv(state.projectId)
      else if (state.scenesTool === 'refs') await ensureFiguresLoaded()
      else if (state.scenesTool === 'image') syncImageUiFromProject()
    } else if (state.view === 'prompts') {
      if (state.skillsData.loadedFor !== state.projectId) loadProjectSkills(state.projectId, { silent: true }).then(() => { if (state.view === 'prompts') renderCurrentView() })
    } else if (state.view === 'roughcut') {
      await loadProjectRoughcut(state.projectId)
    } else if (state.view === 'deliver') {
      if (state.deliverTab === 'music') await loadProjectMusic(state.projectId)
      else if (state.deliverTab === 'artifacts') await loadProjectArtifacts(state.projectId)
      else if (state.deliverTab === 'files') await loadFiles(state.projectId)
      else if (state.deliverTab === 'bsegments') await loadBsegmentsData(state.projectId)
    }
  }

  async function navigate(view, opts = {}) {
    const r = resolveStudioRoute(view)
    const nextView = r.view || 'overview'
    const projectChanged = Boolean(opts.projectId && opts.projectId !== state.projectId)
    state.openAiPickerId = ''

    if (projectChanged) {
      stopProjectPolls()
      state.projectId = opts.projectId
      saveStoredProjectId(opts.projectId)
    }
    if (opts.sceneId) state.selectedSceneId = opts.sceneId
    if (opts.sourceType && ['meme', 'paste', 'replicate'].includes(opts.sourceType)) {
      state.newForm.sourceType = opts.sourceType
    }
    if (opts.fromJob) {
      state.newForm.sourceType = 'meme'
      state.newForm.scriptJobId = opts.fromJob
    }
    state.view = nextView
    applySubTab(nextView, opts.sub || r.sub)

    pushUrl(Boolean(opts.replace))
    syncChrome()
    renderCurrentView()

    if (projectChanged || (state.projectId && (!state.project || state.project.id !== state.projectId))) {
      await loadProject(state.projectId, { silent: true })
    }

    if (nextView === 'overview') {
      ensureScriptJobsLoaded().then(() => { if (state.view === 'overview') renderCurrentView() })
      loadRecentTasksForOverview()
    } else if (nextView === 'new') {
      await ensureScriptJobsLoaded()
      if (state.newForm.sourceType === 'replicate' && state.newForm.replicateKind === 'meme') {
        ensureMemesLoaded()
      }
    } else {
      await ensureActiveSubData()
    }

    syncChrome()
    renderCurrentView()
    if (!opts.keepScroll) window.scrollTo(0, 0)
  }

  function syncChrome() {
    const jump=$('#desk-jump')
    if(jump)jump.value=state.view
    all('#sidebar-nav .nav-item[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === state.view)
    })

    const meta = VIEW_META[state.view] || VIEW_META.overview
    if ($('#topbar-code')) $('#topbar-code').textContent = meta.code
    if ($('#topbar-title')) $('#topbar-title').textContent = meta.title
    if ($('#topbar-sub')) $('#topbar-sub').textContent = meta.sub

    const aiSlot = $('#topbar-ai-picker')
    if (aiSlot) {
      aiSlot.innerHTML = renderAiPicker({
        pickerId: 'global',
        value: state.config.controller,
        compact: true,
        labelPrefix: '主控 AI'
      })
    }

    const setBadge = (id, text, cls = '') => {
      const el = $(id)
      if (!el) return
      el.textContent = text
      el.classList.remove('accent', 'running', 'amber', 'rose')
      if (cls) el.classList.add(cls)
    }

    setBadge('#nav-badge-projects', String(state.projects.length))
    const cur = state.project
    if (cur) {
      const sc = (cur.scenes || []).length
      const ready = (cur.scenes || []).filter(s => s.promptStatus === 'ready' && getScenePromptText(s).trim()).length
      const tc = (cur.tasks || []).length
      const running = (cur.tasks || []).filter(t => ACTIVE_TASK_STATUSES.has(t.status)).length
      const doneTasks = (cur.tasks || []).filter(t => t.status === 'completed'&&!t.stale).length
      const rev = reviewBadgeInfo(cur.review, cur.reviewMode)
      const pipe = normalizePipelineUi(cur.pipeline)
      const pipeRunning = pipe.status === 'running' || Boolean(state.aiJobs.pipeline?.running)
      const rcVers = cur.roughcut?.versions || []
      const rcRunning = Boolean(state.aiJobs.roughcut?.running) || (pipeRunning && pipe.stage === 'roughcut')

      setBadge('#nav-badge-script', pipe.status === 'waiting-review' && pipe.waitingAt === 'script' ? '待审' : (cur.scriptMd?.trim() ? `${cur.scriptMd.trim().length}字` : '空'), pipe.waitingAt === 'script' ? 'amber' : (cur.scriptMd?.trim() ? 'accent' : ''))
      setBadge('#nav-badge-scenes', pipeRunning && pipe.stage === 'design' ? '拆中' : (pipe.waitingAt === 'design' ? '待审' : `${sc}场·${rev.nav}`), pipeRunning && pipe.stage === 'design' ? 'running' : (pipe.waitingAt === 'design' ? 'amber' : (rev.cls === 'lime' ? 'accent' : rev.cls)))
      setBadge('#nav-badge-prompts', running > 0 ? `${running}跑` : (pipe.waitingAt === 'prompt' || pipe.waitingAt === 'result' ? '待审' : (sc ? `${ready}/${sc}` : '0')), running > 0 || (pipeRunning && ['prompt', 'generate'].includes(pipe.stage)) ? 'running' : (pipe.waitingAt === 'prompt' || pipe.waitingAt === 'result' ? 'amber' : (sc > 0 && ready >= sc ? 'accent' : '')))
      setBadge('#nav-badge-roughcut', rcRunning ? '剪中' : (pipe.waitingAt === 'roughcut' ? '待审' : (rcVers.length ? `v${rcVers[0].version}` : (doneTasks ? `${doneTasks}段` : '—'))), rcRunning ? 'running' : (pipe.waitingAt === 'roughcut' ? 'amber' : (rcVers.length ? 'accent' : '')))
      const mu = cur.music || {}
      setBadge('#nav-badge-deliver', pipe.waitingAt === 'package' ? '待审' : (pipe.status === 'done' ? '完成' : (mu.result ? '配乐✓' : (rcVers.length ? `v${rcVers[0].version}` : '交付'))), pipe.waitingAt === 'package' ? 'amber' : (pipe.status === 'done' || mu.result || rcVers.length ? 'accent' : ''))
    } else {
      for (const id of ['#nav-badge-script', '#nav-badge-scenes', '#nav-badge-prompts', '#nav-badge-roughcut', '#nav-badge-deliver']) {
        setBadge(id, '—')
      }
    }

    const mTitle = $('#sidebar-proj-title')
    const mPath = $('#sidebar-proj-path')
    const mMeta = $('#sidebar-proj-meta')
    if (cur) {
      if (mTitle) mTitle.textContent = cur.title || cur.dirName || cur.id
      if (mPath) { mPath.textContent = cur.dirPath || cur.dirName || ''; mPath.title = cur.dirPath || '' }
      if (mMeta) mMeta.textContent = `${(cur.scenes || []).length} 片场`
    } else {
      const summary = state.projects.find(p => p.id === state.projectId)
      if (summary) {
        if (mTitle) mTitle.textContent = summary.title || summary.dirName
        if (mPath) { mPath.textContent = summary.dirPath || summary.dirName || ''; mPath.title = summary.dirPath || '' }
        if (mMeta) mMeta.textContent = `${summary.sceneCount || 0} 片场`
      } else {
        if (mTitle) mTitle.textContent = '暂无选中项目'
        if (mPath) { mPath.textContent = '选择或新建一个项目开始制作'; mPath.title = '' }
        if (mMeta) mMeta.textContent = '未选择'
      }
    }
  }

  function syncImageUiFromProject() {
    const p = state.project
    if (!p) return
    const imgCfg = projectImageSettings(p)
    state.imageUi.channel = imgCfg.channel
    state.imageUi.modelId = imgCfg.modelId
    state.imageUi.aspect = p.spec?.aspect || state.config.defaultSpec.aspect || '9:16'
    if (state.selectedSceneId && !state.imageUi.sceneId) {
      state.imageUi.sceneId = state.selectedSceneId
    }
  }

  function syncProjectToDrafts(project, opts = {}) {
    const prevId = state.project?.id
    const isSameProject = prevId === project?.id
    const keepSettings = isSameProject && !state.settingsSaving && settingsDirty()
    state.project = project

    if (!project) {
      state.scenesDraft = []
      state.scenesDirty = false
      state.promptDrafts = {}
      state.selectedSceneId = ''
      state.scriptEditDraft = ''
      state.scriptEditDirty = false
      state.settingsDraft = null
      state.replicateResult = null
      updateTaskPolling()
      return
    }

    if (!isSameProject || (opts.forceResetDrafts&&(!project.recipe||state.scenesSaving)) || !state.scenesDirty) {
      state.scenesDraft = clone(project.scenes || [])
      state.scenesDirty = false
    } else {
      const serverById = new Map((project.scenes || []).map(s => [s.id, s]))
      state.scenesDraft = state.scenesDraft.map(sc => {
        const sv = serverById.get(sc.id)
        if (!sv) return sc
        return {
          ...sc,
          promptText: getScenePromptText(sv),
          promptFile: sv.promptFile || sc.promptFile || '',
          promptSavedAt: sv.promptSavedAt || null,
          promptStatus: sv.promptStatus || sc.promptStatus
        }
      })
    }

    if (!isSameProject || !state.scriptEditDirty) {
      state.scriptEditDraft = String(project.scriptMd || '')
      state.scriptEditDirty = false
    }

    const imgCfg = projectImageSettings(project)
    if (!keepSettings && (!isSameProject || opts.forceResetDrafts || !state.settingsDraft || project.recipe)) {
      state.settingsDraft = {
        title: project.title || '',
        brief: project.brief || '',
        modelId: project.spec?.modelId || state.config.defaultSpec.modelId || '',
        aspect: project.spec?.aspect || state.config.defaultSpec.aspect || '9:16',
        resolution: project.spec?.resolution || state.config.defaultSpec.resolution || '720p',
        imageChannel: imgCfg.channel,
        imageModelId: imgCfg.modelId
      }
    }

    if (!isSameProject) {
      state.promptDrafts = {}
      state.filePreviews = {}
      state.filesData = null
      state.showScriptDrawer = false
      state.replicateResult = project.replicate?.template ? project.replicate : null
      state.replicateForm = replicateForm(project.replicate?.source || project.replicateSource)
      state.artifactsData.activeGroup = 'all'
      state.returnBox = { open: false, reason: '', sceneId: '', submitting: false }
      state.roughcut.loadedFor = ''
      state.roughcut.clips = clone(project.roughcut?.clips || [])
      state.roughcut.versions = clone(project.roughcut?.versions || [])
      state.roughcut.selectedVersion = state.roughcut.versions[0]?.version || 0
      state.roughcut.dirty = false
      syncImageUiFromProject()
    } else {
      if (project.replicate?.template) state.replicateResult = project.replicate
      if (project.roughcut && !state.roughcut.dirty) {
        state.roughcut.clips = clone(project.roughcut.clips || [])
      }
      if (project.roughcut?.versions) {
        state.roughcut.versions = clone(project.roughcut.versions)
        if (!state.roughcut.versions.some(v => v.version === state.roughcut.selectedVersion)) {
          state.roughcut.selectedVersion = state.roughcut.versions[0]?.version || 0
        }
      }
    }

    const scenes = project.scenes || []
    if (!scenes.some(s => s.id === state.selectedSceneId)) {
      state.selectedSceneId = scenes[0]?.id || ''
    }
    if (project.reviewMode && ['off', 'manual', 'blind', 'self'].includes(project.reviewMode)) {
      state.reviewUi.mode = project.reviewMode
    }
    if (project.pipeline?.status === 'running' && project.pipeline?.jobId && !state.aiJobs.pipeline?.running) {
      resumePipelinePoll(project.id, project.pipeline.jobId)
    }

    updateTaskPolling()
  }

  async function loadConfig() {
    const cfg = await api('/api/studio/config')
    const imageChannels = IMAGE_CHANNELS
    const imageModels = { platform: Array.isArray(cfg.imageModels?.platform) ? cfg.imageModels.platform : [] }
    const defaultImage = {
      channel: 'platform',
      modelId: imageModels.platform.find(m => m.id === cfg.defaultImage?.modelId)?.id || imageModels.platform[0]?.id || ''
    }
    const controllers = window.controllerOptions(cfg.controllers || cfg.aiControllers || cfg.ai?.options)

    state.config = {
      rootDir: cfg.rootDir || '',
      models: Array.isArray(cfg.models) ? cfg.models : [],
      defaultSpec: cfg.defaultSpec || { modelId: '', aspect: '9:16', resolution: '720p' },
      ratios: Array.isArray(cfg.ratios) && cfg.ratios.length ? cfg.ratios : ['9:16', '16:9', '1:1'],
      resolutions: Array.isArray(cfg.resolutions) && cfg.resolutions.length ? cfg.resolutions : ['480p', '720p', '1080p'],
      controller: controllers.find(c => c.id === cfg.controller)?.id || '',
      controllers,
      imageChannels,
      imageModels,
      defaultImage,
    }

    if (!state.newForm.modelId) state.newForm.modelId = state.config.defaultSpec.modelId || state.config.models[0]?.id || ''
    if (!state.newForm.aspect) state.newForm.aspect = state.config.defaultSpec.aspect || '9:16'
    if (!state.newForm.resolution) state.newForm.resolution = state.config.defaultSpec.resolution || '720p'
    if (!state.newForm.imageChannel) state.newForm.imageChannel = defaultImage.channel
    if (!imageModels.platform.some(m => m.id === state.newForm.imageModelId)) state.newForm.imageModelId = defaultImage.modelId
  }

  async function loadProjects() {
    const res = await api('/api/studio/projects')
    state.projects = Array.isArray(res.items) ? res.items : []
    if (state.projectId && !state.projects.some(p => p.id === state.projectId)) {
      state.projectId = ''
      saveStoredProjectId('')
      syncProjectToDrafts(null)
    }
  }

  async function loadProject(id, opts = {}) {
    if (!id) {
      syncProjectToDrafts(null)
      return null
    }
    try {
      const res = await api('/api/studio/project?id=' + encodeURIComponent(id))
      const proj = res.project || null
      if (proj) {
        state.projectId = proj.id
        saveStoredProjectId(proj.id)
      }
      syncProjectToDrafts(proj, opts)
      return proj
    } catch (err) {
      if (!opts.silent) toast(err.message, 'error')
      return null
    }
  }

  const scriptEdits = new Map()
  function projectEdits(f) {
    if (f.sourceType !== 'meme' || !f.scriptJobId) return f
    if (!scriptEdits.has(f.scriptJobId)) scriptEdits.set(f.scriptJobId, {})
    return scriptEdits.get(f.scriptJobId)
  }

  function selectedScriptJob(f) {
    return f.scriptJobId ? (state.scriptJobCache[f.scriptJobId] || state.scriptJobs.find(j => j.id === f.scriptJobId)) : null
  }

  function projectFields(f) {
    const edits = projectEdits(f)
    if (edits === f) return { style: f.style, brief: defaultBrief(f), manualBrief: f.manualBrief }

    const job = state.scriptJobCache[f.scriptJobId]
    const style = edits.style || selectedScriptJob(f)?.style || (job ? 'story' : undefined)
    const brief = edits.brief ?? job?.brief ?? (job ? defaultBrief({ ...f, style, manualBrief: false }) : undefined)
    return { style, brief, manualBrief: edits.manualBrief }
  }

  async function ensureScriptJobsLoaded(force = false) {
    if (!force && state.scriptJobs.length) {
      if (state.newForm.scriptJobId) await loadScriptJobDetail(state.newForm.scriptJobId)
      return
    }
    try {
      const jobs = await api('/api/script/jobs')
      state.scriptJobs = Array.isArray(jobs) ? jobs.filter(j => j.state === 'done') : []
    } catch {
      state.scriptJobs = []
    }
    if (state.newForm.scriptJobId) {
      await loadScriptJobDetail(state.newForm.scriptJobId)
    }
  }

  async function loadScriptJobDetail(jobId) {
    if (!jobId) return null
    if (state.scriptJobCache[jobId]) return state.scriptJobCache[jobId]
    try {
      const job = await api('/api/script/job?id=' + encodeURIComponent(jobId))
      if (job.id !== jobId) throw Error('返回的任务与选稿不符')
      state.scriptJobCache[jobId] = job
      if (job.state === 'done' && !state.scriptJobs.some(x => x.id === job.id)) {
        state.scriptJobs.unshift(job)
      }
      return job
    } catch (err) {
      toast('读取梗库脚本失败：' + err.message, 'error')
      return null
    }
  }

  async function ensureMemesLoaded() {
    if (state.memesList.length || state.memesLoading) return
    state.memesLoading = true
    try {
      const rows = await api('/api/studio/replicate/library')
      state.memesList = rows.sort((x,y) => Number(!!y.videos.length) - Number(!!x.videos.length) || Number(x.candidate) - Number(y.candidate))
    } catch (err) {
      toast('原片列表读取失败：' + err.message,'error')
      state.memesList = []
    } finally {
      state.memesLoading = false
      if (state.booted && (state.view === 'new' || state.view === 'script')) renderCurrentView()
    }
  }

  async function ensureFiguresLoaded(force = false) {
    if (!force && state.figuresLoaded) return
    try {
      const res = await api('/api/figures?enabled=1')
      state.figuresList = Array.isArray(res.items) ? res.items : []
      state.figuresLoaded = true
    } catch {
      state.figuresList = []
    }
  }

  async function loadProjectCsv(id, force = false) {
    if (!id) return
    if (!force && state.csvData.loadedFor === id && !state.csvData.error) return
    state.csvData.loading = true
    state.csvData.error = ''
    try {
      const res = await api('/api/studio/project/csv?id=' + encodeURIComponent(id))
      state.csvData.loadedFor = id
      state.csvData.rows = Array.isArray(res.rows) ? res.rows : []
      state.csvData.useCsv = Boolean(res.useCsv)
      state.csvData.dirty = false
    } catch (err) {
      state.csvData.loadedFor = id
      state.csvData.error = err.message
      state.csvData.rows = Array.isArray(state.project?.csv?.rows) ? clone(state.project.csv.rows) : []
      state.csvData.useCsv = Boolean(state.project?.useCsv)
    } finally {
      state.csvData.loading = false
    }
  }

  async function loadProjectSkills(id, opts = {}) {
    if (!id) return
    if (!opts.force && state.skillsData.loadedFor === id && !state.skillsData.error) return
    state.skillsData.loading = true
    state.skillsData.error = ''
    try {
      const res = await api('/api/studio/project/skills?id=' + encodeURIComponent(id))
      state.skillsData.loadedFor = id
      state.skillsData.detectedType = res.detectedType || { id: 'ad', label: '前贴 / 剧情', reason: '', confidence: 0.7 }
      state.skillsData.enabled = Array.isArray(res.enabled) ? res.enabled : []
      state.skillsData.catalog = Array.isArray(res.catalog) ? res.catalog : []
      state.skillsData.dirty = false
      if (!state.skillsData.catalog.length) {
        try {
          const cat = await api('/api/studio/skills/catalog')
          state.skillsData.catalog = Array.isArray(cat.skills) ? cat.skills : []
        } catch {}
      }
    } catch (err) {
      state.skillsData.loadedFor = id
      state.skillsData.error = err.message
      if (!opts.silent) {
        state.skillsData.detectedType = state.project?.skills?.detectedType || null
        state.skillsData.enabled = Array.isArray(state.project?.skills?.enabled) ? state.project.skills.enabled : []
      }
    } finally {
      state.skillsData.loading = false
    }
  }

  async function loadProjectArtifacts(id) {
    if (!id) return
    state.artifactsData.loading = true
    state.artifactsData.error = ''
    try {
      const res = await api('/api/studio/project/artifacts?id=' + encodeURIComponent(id))
      state.artifactsData.loadedFor = id
      state.artifactsData.groups = Array.isArray(res.groups) ? res.groups : []
    } catch (err) {
      state.artifactsData.loadedFor = id
      state.artifactsData.error = err.message
      state.artifactsData.groups = []
    } finally {
      state.artifactsData.loading = false
    }
  }

  async function loadProjectRoughcut(id, force = false) {
    if (!id) return
    if (!force && state.roughcut.loadedFor === id && !state.roughcut.error) return
    state.roughcut.loading = true
    state.roughcut.error = ''
    try {
      const res = await api('/api/studio/project/roughcut?id=' + encodeURIComponent(id))
      state.roughcut.loadedFor = id
      if (!state.roughcut.dirty || force) {
        state.roughcut.clips = clone(res.roughcut?.clips || [])
        state.roughcut.dirty = false
      }
      state.roughcut.versions = clone(res.roughcut?.versions || [])
      state.roughcut.candidates = Array.isArray(res.candidates) ? res.candidates : []
      state.roughcut.ffmpeg = res.ffmpeg || { ok: false, error: '未检测 ffmpeg 状态' }
      if (!state.roughcut.versions.some(v => v.version === state.roughcut.selectedVersion)) {
        state.roughcut.selectedVersion = state.roughcut.versions[0]?.version || 0
      }
      if (!state.roughcut.addFile && state.roughcut.candidates[0]) {
        state.roughcut.addFile = state.roughcut.candidates[0].relFile
      }
    } catch (err) {
      state.roughcut.loadedFor = id
      state.roughcut.error = err.message
    } finally {
      state.roughcut.loading = false
    }
  }

  async function loadFiles(id) {
    if (!id) return
    state.filesLoading = true
    try {
      const res = await api('/api/studio/files?id=' + encodeURIComponent(id))
      state.filesData = {
        projectId: id,
        dirPath: res.dirPath || state.project?.dirPath || '',
        groups: Array.isArray(res.groups) ? res.groups : []
      }
    } catch (err) {
      toast('读取项目文件失败：' + err.message, 'error')
      state.filesData = { projectId: id, dirPath: state.project?.dirPath || '', groups: [] }
    } finally {
      state.filesLoading = false
    }
  }

  async function loadRecentTasksForOverview() {
    const candidates = state.projects.filter(p => (Number(p.taskCount) || 0) > 0).slice(0, 4)
    if (!candidates.length) {
      state.recentTasks = []
      return
    }
    state.recentTasksLoading = true
    try {
      const results = await Promise.all(candidates.map(async p => {
        if (state.project && state.project.id === p.id) return state.project
        try {
          const r = await api('/api/studio/project?id=' + encodeURIComponent(p.id))
          return r.project
        } catch { return null }
      }))
      const flat = []
      for (const proj of results) {
        if (!proj) continue
        for (const t of (proj.tasks || [])) {
          flat.push({ ...t, _projectId: proj.id, _projectTitle: proj.title || proj.dirName })
        }
      }
      flat.sort((a, b) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime())
      state.recentTasks = flat.slice(0, 10)
    } finally {
      state.recentTasksLoading = false
      if (state.view === 'overview') {
        const box = $('#overview-recent-tasks')
        if (box) box.innerHTML = renderRecentTasksInner()
      }
    }
  }

  async function refreshAll(silent = false) {
    state.loadError = ''
    try {
      state.memesList = []
      await Promise.all([loadConfig(), loadProjects(), ensureMemesLoaded()])
      if (state.projectId) {
        await loadProject(state.projectId, { silent: true })
      }
      if (state.view === 'overview') {
        await ensureScriptJobsLoaded(true)
        loadRecentTasksForOverview()
      } else if (state.view === 'new') {
        await ensureScriptJobsLoaded(true)
      } else {
        await ensureActiveSubData()
      }
      state.booted = true
      syncChrome()
      renderCurrentView()
      if (!silent) toast('已同步最新制作台数据')
    } catch (err) {
      state.booted = true
      state.loadError = err.message
      syncChrome()
      renderCurrentView()
      toast('加载制作台数据失败：' + err.message, 'error')
    }
  }

  function renderProjectSelectorEmpty(title) {
    const projects = state.projects
    return `
      <section class="panel proj-selector-panel">
        <div class="studio-row-between">
          <div>
            <div class="studio-eyebrow"><span class="kicker-dot"></span>PROJECT REQUIRED</div>
            <h2 class="serif" style="margin:0;font-size:22px">${esc(title)} · 请先选择项目</h2>
            <p class="studio-muted" style="margin:6px 0 0">当前尚未选中制作台项目。点击下方任意项目即可进入，或新建一个项目。</p>
          </div>
          <div class="studio-row">
            <button class="btn-outline" type="button" data-nav="overview">返回总览</button>
            <button class="btn-primary" type="button" data-nav="new">＋ 新建项目</button>
          </div>
        </div>
        ${projects.length ? `
          <div class="proj-selector-list">
            ${projects.map(p => `
              <button class="proj-pick-card" type="button" data-pick-project="${esc(p.id)}">
                <div class="studio-row-between">
                  <strong style="font-size:15px">${esc(p.title || p.dirName)}</strong>
                  <span class="badge lime">${esc(p.sceneCount || 0)} 片场</span>
                </div>
                <div class="mono" style="font-size:11px;color:var(--text-muted)">${esc(p.dirName || p.id)}</div>
                <div class="studio-row" style="margin-top:4px">
                  <span class="badge">${esc(videoModelLabel(p.spec?.modelId))}</span>
                  <span class="badge">${esc(p.spec?.aspect || '9:16')} · ${esc(p.spec?.resolution || '720p')}</span>
                </div>
              </button>
            `).join('')}
          </div>
        ` : `
          <div class="empty-state" style="margin-top:16px">
            <h4>还没有制作台项目</h4>
            <p>可以从梗库脚本导入、粘贴/上传脚本文稿，或导入一条目标视频发起复刻。</p>
            <button class="btn-primary" type="button" data-nav="new">＋ 立即新建项目</button>
          </div>
        `}
      </section>
    `
  }

  function renderProjectHeaderBar(project, rightActionsHtml = '') {
    const rev = reviewBadgeInfo(project.review)
    const imgCfg = projectImageSettings(project)
    return `
      <section class="panel proj-header-panel">
        <div class="proj-header-top">
          <div class="proj-header-title-wrap">
            <div class="studio-row">
              <h2 class="proj-header-title">${esc(project.title || project.dirName)}</h2>
              ${sourceBadgeHtml(project, true)}
              <span class="badge ${esc(rev.cls)}" title="脚本审核状态">审核：${esc(rev.text)}</span>
              ${project.useCsv ? '<span class="badge ice">CSV 输入源</span>' : ''}
            </div>
            <div class="studio-row" style="gap:7px">
              <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(project.dirPath || project.dirName)}</span>
              <span class="badge">${esc(videoModelLabel(project.spec?.modelId))}</span>
              <span class="badge">${esc(project.spec?.aspect || '9:16')} · ${esc(project.spec?.resolution || '720p')}</span>
              <span class="badge ice">${esc(imageChannelLabel(imgCfg.channel))} · ${esc(imageModelLabel(imgCfg.channel, imgCfg.modelId))}</span>
            </div>
          </div>
          <div class="studio-row">
            ${rightActionsHtml}
            <button class="btn-outline btn-sm" type="button" data-nav="artifacts">产出物</button>
          </div>
        </div>
      </section>
    `
  }

  function renderCompactSkillStrip(project) {
    const s = state.skillsData.loadedFor === project.id ? state.skillsData : (project.skills || {})
    const dt = s.detectedType
    const enabled = Array.isArray(s.enabled) ? s.enabled : []
    return `
      <div class="compact-status-bar">
        <div class="studio-row" style="gap:8px">
          <span class="mono" style="font-size:10.5px;color:var(--lime);letter-spacing:0.1em">SKILLS</span>
          <span class="badge ice">${esc(dt?.label || dt?.id || '待识别类型')}</span>
          <span class="badge lime">${enabled.length} 个 Skill 已启用</span>
          ${enabled.slice(0, 4).map(k => `<span class="badge">${esc(k.name || k.skillId)}</span>`).join('')}
          ${enabled.length > 4 ? `<span class="studio-hint">+${enabled.length - 4}</span>` : ''}
          ${project.useCsv ? '<span class="badge amber">输入源：CSV 脚本模型</span>' : ''}
        </div>
        <div class="studio-row">
          <button class="btn-outline btn-sm" type="button" data-nav="skills">管理 Skill →</button>
          <button class="btn-outline btn-sm" type="button" data-nav="review">脚本审核 →</button>
        </div>
      </div>
    `
  }

  function renderGenerationSettingsFields({ prefix, modelId, aspect, resolution, imageChannel, imageModelId }) {
    const vModels = state.config.models || []
    const ratios = state.config.ratios || ['9:16', '16:9', '1:1']
    const resolutions = state.config.resolutions || ['480p', '720p', '1080p']
    const channels = state.config.imageChannels || IMAGE_CHANNELS
    const curCh = imageChannel || channels[0]?.id || 'platform'
    const iModels = getImageModelsFor(curCh)
    const curImgModel = iModels.some(m => m.id === imageModelId) ? imageModelId : (iModels[0]?.id || '')

    return `
      <div class="field-row-3">
        <div class="form-field">
          <label for="${esc(prefix)}-model"><span>视频模型</span><span class="mono">VIDEO</span></label>
          <select class="select" id="${esc(prefix)}-model" data-spec-field="${esc(prefix)}:modelId">
            ${vModels.length
              ? vModels.map(m => `<option value="${esc(m.id)}" ${m.id === modelId ? 'selected' : ''}>${esc(m.label && m.label !== m.id ? m.label + ' · ' + m.id : m.id)}</option>`).join('')
              : `<option value="${esc(modelId || '')}">${esc(modelId || '等待模型配置')}</option>`}
          </select>
          <span class="studio-hint">请按<a href="/setup">配置说明</a>将协议键映射到自己的视频模型。</span>
        </div>
        <div class="form-field">
          <label for="${esc(prefix)}-aspect"><span>画幅比例</span><span class="mono">RATIO</span></label>
          <select class="select" id="${esc(prefix)}-aspect" data-spec-field="${esc(prefix)}:aspect">
            ${ratios.map(r => `<option value="${esc(r)}" ${r === aspect ? 'selected' : ''}>${esc(r)}</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label for="${esc(prefix)}-res"><span>清晰度</span><span class="mono">RES</span></label>
          <select class="select" id="${esc(prefix)}-res" data-spec-field="${esc(prefix)}:resolution">
            ${resolutions.map(r => `<option value="${esc(r)}" ${r === resolution ? 'selected' : ''}>${esc(r)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-field" style="margin-top:10px">
        <label><span>图片生成渠道</span><span class="mono">IMAGE CHANNEL</span></label>
        <div class="channel-radio-group">
          ${channels.map(ch => `
            <label class="channel-radio-card${ch.id === curCh ? ' active' : ''}" data-channel-card="${esc(prefix)}:${esc(ch.id)}">
              <input type="radio" name="${esc(prefix)}-img-ch" value="${esc(ch.id)}" ${ch.id === curCh ? 'checked' : ''}>
              <span class="channel-radio-title">${esc(ch.label)}</span>
              <span class="channel-radio-desc">${esc(ch.desc || '')}</span>
            </label>
          `).join('')}
        </div>
      </div>
      <div class="form-field" style="margin-top:10px">
        <label for="${esc(prefix)}-img-model"><span>图片模型</span><span class="mono">IMAGE MODEL</span></label>
        <select class="select" id="${esc(prefix)}-img-model" data-spec-field="${esc(prefix)}:imageModelId">
          ${iModels.length
            ? iModels.map(m => `<option value="${esc(m.id)}" ${m.id === curImgModel ? 'selected' : ''}>${esc(m.label || m.id)}</option>`).join('')
            : '<option value="">当前渠道暂无可用图片模型</option>'}
        </select>
        <span class="studio-hint">请在分镜中设置各场时长。</span>
      </div>
    `
  }

  function renderJobRunningBanner(key, label) {
    const job = state.aiJobs[key]
    if (!job || !job.running) return ''
    return `
      <div class="running-banner">
        <div class="studio-row">
          <span class="pulse-dot ice"></span>
          <strong>${esc(label)}</strong>
          <span class="studio-muted" data-job-phase="${esc(key)}">${esc(job.phase || 'AI 处理中…')}</span>
        </div>
        <span class="badge ice mono" data-job-elapsed="${esc(key)}">${esc(job.elapsedSec || 0)}s</span>
      </div>
    `
  }

  function renderPipelineModeCard(project) {
    if (!project) return ''
    const pipe = normalizePipelineUi(project.pipeline)
    const isAuto = pipe.mode === 'auto'
    const cp = pipe.checkpoints || {}
    const checkedCount = PIPELINE_CHECKPOINTS.filter(c => cp[c.key]).length

    return `
      <section class="panel pipeline-mode-card">
        <div class="studio-row-between">
          <div>
            <div class="studio-eyebrow"><span class="kicker-dot"></span>EXECUTION MODE &amp; 6 CHECKPOINTS · 生成模式与工序停点</div>
            <h3 class="serif" style="margin:0;font-size:18px">推进方式：${isAuto ? '自动模式' : `分步审核（已勾 ${checkedCount}/6 关）`}</h3>
          </div>
          <div class="studio-row" style="gap:6px">
            <span class="badge ${isAuto ? 'ice' : 'lime'}">${isAuto ? 'AUTO · 自动推进' : `STEP · ${checkedCount} 处停关`}</span>
          </div>
        </div>

        <div class="pipeline-mode-toggle">
          <button class="mode-choice-btn${!isAuto ? ' active' : ''}" type="button" data-pipe-mode="step">
            <div class="studio-row-between">
              <strong style="font-size:13.5px">分步审核（工序停点）</strong>
              <span class="badge ${!isAuto ? 'lime' : ''}">${!isAuto ? '当前使用' : '切换'}</span>
            </div>
            <span class="studio-hint">勾选需要人工检查的步骤，逐关通过或退回。跳过审核关不代表已确认费用。</span>
          </button>
          <button class="mode-choice-btn is-auto${isAuto ? ' active' : ''}" type="button" data-pipe-mode="auto">
            <div class="studio-row-between">
              <strong style="font-size:13.5px">自动模式（按清单推进）</strong>
              <span class="badge ${isAuto ? 'ice' : ''}">${isAuto ? '当前使用' : '切换'}</span>
            </div>
            <span class="studio-hint">先核对片场、模型与时长，再推进分镜、提示词、平台生成和粗剪。${project.recipe?'提交范围变了会停下重审，失败不会自动重送。':''}</span>
          </button>
        </div>

        ${!isAuto ? `
          <div class="studio-stack" style="gap:8px">
            <div class="studio-row-between">
              <span class="mono" style="font-size:11px;color:var(--text-dim)">勾选需要人工停下审核的关卡（取消勾选 = 自动跳过；已有盲审/自审结果会在停关面板一并展示，但不替代人工通过）：</span>
              <div class="studio-row" style="gap:6px">
                <button class="btn-micro" type="button" data-pipe-preset="all">全选 6 关</button>
                <button class="btn-micro" type="button" data-pipe-preset="package-only">只勾⑥包装前</button>
                <button class="btn-micro" type="button" data-pipe-preset="none">全部跳过</button>
              </div>
            </div>
            <div class="checkpoint-grid">
              ${PIPELINE_CHECKPOINTS.map(c => {
                const on = Boolean(cp[c.key])
                return `
                  <label class="checkpoint-chip${on ? ' checked' : ''}">
                    <input type="checkbox" data-pipe-cp="${esc(c.key)}" ${on ? 'checked' : ''}>
                    <div>
                      <div class="checkpoint-chip-title">${esc(c.num)} ${esc(c.title)}</div>
                      <div class="checkpoint-chip-desc">${esc(c.desc)}</div>
                    </div>
                  </label>
                `
              }).join('')}
            </div>
          </div>
        ` : `
          <div class="studio-hint" style="padding:8px 11px;border-radius:9px;background:rgba(127,216,255,0.06);border:1px solid rgba(127,216,255,0.25)">
            当前为 <strong>自动模式</strong>：${project.recipe?'跳过常规工序审核，不跳过制作单或费用确认。平台只制作共用画面，多版声音和字幕另行交接。':'跳过 6 个常规审核关；启动前需确认平台额度和耗时预估。'}
          </div>
        `}
      </section>
    `
  }

  function renderPipelineStatusBanner(project) {
    if (!project) return ''
    const pipe = normalizePipelineUi(project.pipeline)
    const job = state.aiJobs.pipeline
    const isRunning = pipe.status === 'running' || Boolean(job?.running)
    const st = isRunning ? 'running' : (pipe.status || 'idle')

    if (!isRunning && st === 'idle' && !pipe.stepDetail && !pipe.error) return ''

    const cpMeta = PIPELINE_CHECKPOINTS.find(c => c.key === pipe.waitingAt)
    const retMeta = PIPELINE_CHECKPOINTS.find(c => c.key === pipe.returnedFrom)
    const stageLabels = {
      script: '① 脚本', design: '② 画面设计', split: '② 画面设计', review: '② 画面审核',
      prompt: '③ 提示词', submit: '④ 平台生成', generate: '④ 平台生成',
      roughcut: '⑤ 粗剪', package: '⑥ 包装与交付', done: '全部完成'
    }
    const stageTxt = stageLabels[pipe.stage] || '流程推进'
    const detail = (isRunning && job?.phase) ? job.phase : (pipe.stepDetail || pipe.error || '')

    if (!isRunning && st === 'waiting-review' && cpMeta) {
      const rev = project.review
      const revIssues = Array.isArray(rev?.issues) ? rev.issues : []
      const showRevSummary = (cpMeta.key === 'design' || cpMeta.key === 'script') && rev && rev.mode !== 'off'
      const rb = state.returnBox
      const scenes = project.scenes || []
      return `
        <div class="checkpoint-gate-card">
          <div class="studio-row-between">
            <div class="studio-row" style="gap:8px;flex-wrap:wrap">
              <span class="badge amber">停关审核 · ${esc(cpMeta.num)} ${esc(cpMeta.title)}</span>
              <strong style="font-size:14.5px">${esc(detail || cpMeta.desc)}</strong>
            </div>
            <div class="studio-row" style="gap:8px">
              ${cpMeta.view && state.view !== cpMeta.view ? `<button class="btn-outline btn-sm" type="button" data-nav="${esc(cpMeta.view)}">去${esc(cpMeta.title)}页查看</button>` : ''}
              <button class="btn-outline btn-sm" type="button" id="btn-pipe-return-toggle" ${state.pipelineBusy ? 'disabled' : ''}>${rb.open ? '取消退回' : '退回修改'}</button>
              <button class="btn-primary btn-sm" type="button" id="btn-pipe-approve" data-cp="${esc(cpMeta.key)}" ${state.pipelineBusy ? 'disabled' : ''}>
                ${state.pipelineBusy ? '处理中…' : '通过并继续 →'}
              </button>
            </div>
          </div>

          ${showRevSummary ? `
            <div class="gate-issues-list">
              <div class="studio-row" style="gap:8px;flex-wrap:wrap;font-size:12.5px">
                <span class="badge ice">原有审核参考（${esc(rev.mode === 'blind' ? '跨模型盲审' : rev.mode === 'manual' ? '人工审核' : '模型自审')}）</span>
                <span>总分：<strong>${esc(rev.total ?? '—')}</strong></span>
                <span class="badge ${rev.verdict === 'pass' ? 'lime' : rev.verdict === 'reject' ? 'rose' : 'amber'}">${esc(rev.verdict === 'pass' ? '建议通过' : rev.verdict === 'reject' ? '建议拒绝' : '建议修改')}</span>
                <span class="studio-hint">（AI 审核仅供停关参考，不替代人工通过）</span>
                <button class="btn-micro" type="button" data-nav="review">打开完整审核面板 →</button>
              </div>
              ${revIssues.slice(0, 5).map(it => `
                <div class="gate-issue-row">
                  <div>
                    <span class="badge ${it.severity === 'high' ? 'rose' : it.severity === 'low' ? 'ice' : 'amber'}">${esc(it.location || it.dim || '问题')}</span>
                    <span style="margin-left:6px">${esc(it.problem || it.detail || '')}${it.fix ? ` → ${esc(it.fix)}` : ''}</span>
                  </div>
                  ${it.sceneId ? `<button class="btn-micro" type="button" data-jump-scene-review="${esc(it.sceneId)}">定位片场 ${esc(it.sceneIndex || '')} →</button>` : ''}
                </div>
              `).join('')}
            </div>
          ` : ''}

          ${rb.open ? `
            <div class="gate-return-form">
              <div class="mono" style="font-size:11px;color:var(--amber)">填写退回原因并可定位到具体片场（退回后流程停住并列出问题清单）：</div>
              <div class="field-row-2">
                <input class="input" id="pipe-return-reason" placeholder="例如：片场 2 动作节奏太慢 / 提示词缺关键道具 / 粗剪第 3 段开头需裁掉 0.5s" value="${esc(rb.reason)}">
                <select class="select" id="pipe-return-scene">
                  <option value="">（可选）定位到具体片场 — 全局问题</option>
                  ${scenes.map(sc => `<option value="${esc(sc.id)}"${rb.sceneId === sc.id ? ' selected' : ''}>片场 ${esc(sc.index)} · ${esc(sc.title || sc.id)}</option>`).join('')}
                </select>
              </div>
              <div class="studio-row-between">
                <span class="studio-hint">退回后将停在「${esc(cpMeta.num)} ${esc(cpMeta.title)}」并展示问题清单。</span>
                <button class="btn-primary btn-sm" type="button" id="btn-pipe-return-confirm" data-cp="${esc(cpMeta.key)}" ${rb.submitting ? 'disabled' : ''}>
                  ${rb.submitting ? '提交退回…' : '确认退回'}
                </button>
              </div>
            </div>
          ` : ''}
        </div>
      `
    }

    if (!isRunning && st === 'returned') {
      const issues = Array.isArray(pipe.returnIssues) ? pipe.returnIssues : []
      return `
        <div class="checkpoint-gate-card is-returned">
          <div class="studio-row-between">
            <div class="studio-row" style="gap:8px;flex-wrap:wrap">
              <span class="badge rose">已退回 · ${esc(retMeta ? `${retMeta.num} ${retMeta.title}` : stageTxt)}</span>
              <strong style="font-size:14px">${esc(detail || '已停住，请先处理问题清单')}</strong>
            </div>
            <button class="btn-primary btn-sm" type="button" id="btn-pipe-approve" data-cp="${esc(pipe.returnedFrom || 'design')}" ${state.pipelineBusy ? 'disabled' : ''}>
              修改完毕，通过并继续 →
            </button>
          </div>
          ${issues.length ? `
            <div class="gate-issues-list">
              ${issues.map(it => `
                <div class="gate-issue-row">
                  <div>
                    <span class="badge ${it.severity === 'high' ? 'rose' : 'amber'}">${esc(it.title || '问题')}</span>
                    <span style="margin-left:6px">${esc(it.detail || '')}</span>
                  </div>
                  ${it.sceneId ? `<button class="btn-micro" type="button" data-jump-scene-review="${esc(it.sceneId)}">定位片场 ${esc(it.sceneIndex || '')} →</button>` : ''}
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `
    }

    let actionBtn = ''
    if (!isRunning && (st === 'waiting_submit') && state.view !== 'prompts') {
      actionBtn = `<button class="btn-primary btn-sm" type="button" data-nav="prompts">前往提示词与生成 →</button>`
    } else if (!isRunning && st === 'done' && state.view !== 'deliver') {
      actionBtn = `<button class="btn-primary btn-sm" type="button" data-nav="deliver">前往配乐与交付 →</button>`
    }
    return `
      <div class="pipeline-status-banner is-${esc(st)}">
        <div class="studio-row">
          ${isRunning ? '<span class="pulse-dot ice"></span>' : ''}
          <span class="badge ${isRunning ? 'ice' : st === 'failed' ? 'rose' : 'lime'}">${esc(stageTxt)}</span>
          <span style="font-size:13px">${esc(detail)}</span>
        </div>
        <div class="studio-row">
          ${isRunning && job ? `<span class="badge ice mono" data-job-elapsed="pipeline">${esc(job.elapsedSec || 0)}s</span>` : ''}
          ${actionBtn}
        </div>
      </div>
    `
  }

  function nextStepForProject(project) {
    if (!project) return { view: 'new', label: '1. 新建 / 导入', hint: '先创建一个项目' }
    const pipe = normalizePipelineUi(project.pipeline)
    if (pipe.status === 'waiting-review' && pipe.waitingAt) {
      const cp = PIPELINE_CHECKPOINTS.find(c => c.key === pipe.waitingAt)
      if (cp) return { view: cp.view, label: `待审核：${cp.num} ${cp.title} →`, hint: pipe.stepDetail || cp.desc }
    }
    const sc = (project.scenes || []).length
    const ready = (project.scenes || []).filter(s => s.promptStatus === 'ready' && getScenePromptText(s).trim()).length
    const tc = (project.tasks || []).length
    const done = (project.tasks || []).filter(t => t.status === 'completed'&&!t.stale).length
    const rcCount = (project.roughcut?.versions || []).length
    if (!project.scriptMd?.trim() && !(project.useCsv && project.csv?.rows?.length)) {
      return { view: 'script', label: '2. 确认脚本与生成模式 →', hint: '请先完善脚本内容并设置自动/分步审核' }
    }
    if (sc === 0) return { view: 'script', label: '2. 确认脚本并推进画面设计 →', hint: '脚本已就绪，点击主按钮按所选模式推进' }
    if (ready < sc) return { view: 'scenes', label: '3. 画面设计与生成提示词 →', hint: `已有 ${sc} 场分镜，${ready}/${sc} 提示词就绪` }
    if (tc === 0) return { view: 'prompts', label: '4. 提示词与提交平台生成 →', hint: `${ready}/${sc} 提示词已就绪，确认额度后提交` }
    if (done < tc) return { view: 'prompts', label: '4. 查看平台视频生成进度 →', hint: `已提交 ${tc} 个任务，完成 ${done} 个` }
    if (rcCount === 0) return { view: 'roughcut', label: '5. 粗剪（拼接 9:16 纯剪版） →', hint: `已有 ${done} 段平台视频，可调序/裁切并合成粗剪` }
    return { view: 'deliver', label: '6. 配乐与交付（包装） →', hint: `已生成粗剪 v${project.roughcut.versions[0].version}，可继续配乐与导出` }
  }

  function renderFigureRefPickerBox(project) {
    const figs = state.figuresList || []
    if (!state.showFigureRefPicker) return ''
    return `
      <div class="figure-ref-picker">
        <div class="studio-row-between">
          <div>
            <strong style="font-size:13.5px;color:var(--ice)">从全局常用形象库添加参考图</strong>
            <span class="studio-hint" style="margin-left:8px">点击后将形象参考图复制到本项目参考库（真人常驻角色默认使用素描投喂版）</span>
          </div>
          <div class="studio-row">
            <a class="btn-outline btn-sm" href="/?tab=figures" target="_blank" rel="noopener">管理形象库 ↗</a>
            <button class="btn-outline btn-sm" type="button" id="btn-close-figure-picker">收起</button>
          </div>
        </div>
        ${figs.length ? `
          <div class="figure-ref-grid">
            ${figs.map(f => {
              const firstRef = (f.refs || [])[0]
              const busy = state.addingFigureId === f.id
              return `
                <div class="figure-ref-card">
                  ${f.coverUrl ? `<img src="${esc(f.coverUrl)}" alt="${esc(f.name)}" loading="lazy">` : '<div class="studio-hint" style="height:92px;display:flex;align-items:center;justify-content:center">无参考图</div>'}
                  <div class="studio-row-between">
                    <strong style="font-size:13px">${esc(f.name)}</strong>
                    <span class="badge">${esc(f.kindLabel || f.kind)}</span>
                  </div>
                  <div class="studio-hint" style="font-size:11px;min-height:28px">${esc((firstRef?.label || f.summary || '').slice(0, 32))}</div>
                  <button class="btn-primary btn-sm" type="button" data-add-figure-ref="${esc(f.id)}" ${busy || !firstRef ? 'disabled' : ''}>
                    ${busy ? '添加中…' : (firstRef ? '＋ 挂进项目参考' : '无图可挂')}
                  </button>
                </div>
              `
            }).join('')}
          </div>
        ` : '<div class="studio-hint" style="margin-top:8px">暂无已启用的常用形象（可在梗库「常用形象」页维护）。</div>'}
      </div>
    `
  }

  function renderMotionRefMountPanel(project, active) {
    const m = state.motionMount
    const motionRefs = (project.refs || []).filter(r => r.kind === 'video')
    const typeLabel = t => t === 'depth' ? '深度图' : t === 'video' ? '原舞视频' : '动作骨架'
    return `
      <section class="panel studio-panel-pad" style="border-color:rgba(198,255,74,0.35)">
        <div class="studio-row-between" style="margin-bottom:10px;flex-wrap:wrap;gap:8px">
          <div>
            <div class="studio-eyebrow" style="color:var(--lime)"><span class="kicker-dot"></span>MOTION REFERENCE · 动作参考挂载区（@视频N）</div>
            <h3 class="serif" style="margin:0;font-size:17px">动作骨架 / 深度图 / 原舞视频参考</h3>
            <span class="studio-hint">舞蹈动作类梗必须挂载动作参考视频，提示词将自动按 <code>@视频1</code> 引用，提交平台时作为视频参考槽位（<code>vids</code>）。</span>
          </div>
          <span class="badge ${motionRefs.length ? 'lime' : 'rose'}">${motionRefs.length ? `已挂载 ${motionRefs.length} 个视频参考` : '尚未挂载动作参考'}</span>
        </div>

        ${motionRefs.length ? `
          <div class="studio-row" style="flex-wrap:wrap;gap:8px;margin-bottom:12px">
            ${motionRefs.map((r, i) => `
              <span class="badge lime">@视频${i + 1} · ${esc(typeLabel(r.motionType))} · ${esc(r.name)}</span>
            `).join('')}
          </div>
        ` : ''}

        <div class="ref-add-grid" style="margin-top:8px">
          <div class="form-field">
            <label><span>参考类型</span></label>
            <select class="select" id="motion-mount-type">
              <option value="skeleton" ${m.motionType === 'skeleton' ? 'selected' : ''}>动作骨架（skeleton）</option>
              <option value="depth" ${m.motionType === 'depth' ? 'selected' : ''}>深度图（depth）</option>
              <option value="video" ${m.motionType === 'video' ? 'selected' : ''}>原舞视频（video）</option>
            </select>
          </div>
          <div class="form-field" style="grid-column:span 2">
            <label><span>本地视频路径（推荐，直接导入不走浏览器内存）</span></label>
            <input class="input mono" id="motion-mount-path" placeholder="输入服务端可访问的视频路径" value="${esc(m.filePath)}">
          </div>
          <div class="form-field">
            <label><span>或上传本地视频</span></label>
            <input class="input" type="file" id="motion-mount-file" accept="video/*,.mp4,.mov,.webm">
          </div>
          <div class="form-field">
            <label><span>自动绑定范围</span></label>
            <select class="select" id="motion-mount-bind">
              <option value="all" ${m.bindScope === 'all' ? 'selected' : ''}>全部片场（推荐）</option>
              ${active ? `<option value="current" ${m.bindScope === 'current' ? 'selected' : ''}>仅当前片场（片场 ${esc(active.index)}）</option>` : ''}
              <option value="none" ${m.bindScope === 'none' ? 'selected' : ''}>仅导入素材库</option>
            </select>
          </div>
          <div class="form-field">
            <label><span>动作说明</span></label>
            <input class="input" id="motion-mount-note" placeholder="描述动作或关键帧" value="${esc(m.note)}">
          </div>
          <button class="btn-primary btn-sm" type="button" id="btn-motion-mount" ${m.uploading ? 'disabled' : ''}>${m.uploading ? '挂载中…' : '挂载动作参考 →'}</button>
        </div>
      </section>
    `
  }

  function renderAcceptanceChecklist(project) {
    const cl = project?.checklist || {}
    const items = [
      { key: 'mute05sRecognize', label: '静音 0.5s 能否一眼认出原梗', hint: '关闭声音看前 0.5 秒画面，动作姿态/识别锚点是否清晰成立' },
      { key: 'cutToBloomCausal', label: '动作和结果衔接清晰', hint: '核对关键动作与后续反应的时序和画面连续性' },
      { key: 'motionRefBound', label: '动作类已挂载动作骨架 / 深度图参考', hint: '提交平台使用 @视频N 动作参考槽位，而非只靠文字描述动作' },
      { key: 'originalAudioFirst', label: '配乐与画面匹配', hint: '核对原声、配乐的使用授权和节拍' },
      { key: 'logoCleanNoDup', label: '标识和字幕清晰', hint: '检查重复、变形或缺字' }
    ]
    const done = items.filter(it => cl[it.key]?.checked).length
    return `
      <section class="panel studio-panel-pad" style="border-color:rgba(127,216,255,0.35)">
        <div class="studio-row-between" style="margin-bottom:10px">
          <div>
            <div class="studio-eyebrow" style="color:var(--ice)"><span class="kicker-dot" style="background:var(--ice)"></span>ACCEPTANCE CHECKLIST · 质检验收清单</div>
            <h3 class="serif" style="margin:0;font-size:17px">动作还原与成片验收核对</h3>
          </div>
          <span class="badge ${done === items.length ? 'lime' : 'ice'}">${done} / ${items.length} 已核验</span>
        </div>
        <div style="display:grid;gap:8px">
          ${items.map(it => {
            const on = Boolean(cl[it.key]?.checked)
            return `
              <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid ${on ? 'rgba(198,255,74,0.4)' : 'var(--border)'};border-radius:10px;background:${on ? 'rgba(198,255,74,0.06)' : 'rgba(255,255,255,0.02)'};cursor:pointer">
                <input type="checkbox" data-checklist-key="${esc(it.key)}" ${on ? 'checked' : ''} style="margin-top:3px">
                <div>
                  <strong style="font-size:13.5px;display:block">${esc(it.label)}</strong>
                  <span class="studio-hint">${esc(it.hint)}</span>
                </div>
              </label>
            `
          }).join('')}
        </div>
      </section>
    `
  }

  function renderRefsToolPanel(project) {
    const active = getActiveScene(false)
    const refs = project.refs || []
    const { slotByRefId } = active ? computeSceneRefSlots(project, active) : { slotByRefId: new Map() }
    const activeRefIds = new Set(getSceneRefIds(active))
    const u = state.refUpload

    return `
      <div class="studio-stack">
        ${renderMotionRefMountPanel(project, active)}
        <section class="panel studio-panel-pad">
          <div class="studio-row-between">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>REFERENCE ASSETS (${refs.length})</div>
              <h3 class="serif" style="margin:0;font-size:18px">项目参考素材库</h3>
            </div>
            <div class="studio-row">
              <button class="btn-ice btn-sm" type="button" id="btn-toggle-figure-picker">
                ${state.showFigureRefPicker ? '收起常用形象库' : '＋ 从常用形象添加'}
              </button>
              <button class="btn-outline btn-sm" type="button" data-scenes-tool="image">AI 生成参考图 →</button>
            </div>
          </div>

          ${renderFigureRefPickerBox(project)}

          ${refs.length ? `
            <div class="ref-grid">
              ${refs.map(r => {
                const mounted = activeRefIds.has(r.id)
                const slot = slotByRefId.get(r.id)
                const rel = getRefRelPath(r)
                const url = rel ? mediaUrl(project.id, rel) : (r.url || '')
                return `
                  <article class="ref-card${mounted ? ' mounted' : ''}">
                    <div class="ref-thumb-wrap" ${r.kind === 'image' && url ? `data-lightbox-url="${esc(url)}" data-lightbox-title="${esc(r.name || r.id)}" data-lightbox-meta="${esc(r.note || '')}"` : ''}>
                      ${slot ? `<span class="ref-slot-tag ${r.kind} ref-corner-slot">${esc(slot.tag)}</span>` : ''}
                      <span class="badge ref-corner-kind">${esc(kindLabel(r.kind))}</span>
                      ${r.kind === 'image' && url ? `<img src="${esc(url)}" alt="${esc(r.name || '')}" loading="lazy">`
                        : r.kind === 'video' && url ? `<video src="${esc(url)}" muted preload="metadata"></video>`
                        : `<div class="ref-audio-placeholder"><span class="mono">AUDIO</span>${url ? `<audio controls src="${esc(url)}"></audio>` : ''}</div>`}
                    </div>
                    <div class="ref-card-body">
                      <div class="studio-row-between">
                        <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.name)}">${esc(r.name || r.id)}</strong>
                        ${r.url ? '<span class="badge lime">已上云</span>' : '<span class="badge">本地</span>'}
                      </div>
                      <div class="ref-note-row">
                        <input class="input" data-ref-note-input="${esc(r.id)}" placeholder="备注说明…" value="${esc(r.note || '')}">
                        <button class="btn-micro" type="button" data-ref-note-save="${esc(r.id)}">存</button>
                      </div>
                      <div class="studio-row-between" style="margin-top:auto">
                        ${active ? `<button class="btn-micro" type="button" data-ref-toggle-mount="${esc(r.id)}">${mounted ? '取消挂载本场' : '挂载到片场 ' + esc(active.index)}</button>` : '<span></span>'}
                        <button class="btn-micro danger" type="button" data-ref-remove="${esc(r.id)}">删除</button>
                      </div>
                    </div>
                  </article>
                `
              }).join('')}
            </div>
          ` : '<div class="studio-hint" style="margin-top:10px">暂无参考素材，可点击右上角「＋ 从常用形象添加」、下方上传本地文件，或切换到「图片生成」子标签生图。</div>'}

          <div class="ref-add-panel">
            <div class="mono" style="font-size:11px;color:var(--lime)">＋ 上传新参考素材（图片 / 音频 / 视频，≤ 30MB）</div>
            <div class="ref-add-grid">
              <div class="form-field">
                <label><span>选择文件</span></label>
                <input class="input" type="file" id="ref-upload-file" accept="image/*,audio/*,video/*">
              </div>
              <div class="form-field">
                <label><span>类型</span></label>
                <select class="select" id="ref-upload-kind">
                  <option value="image" ${u.kind === 'image' ? 'selected' : ''}>图片</option>
                  <option value="audio" ${u.kind === 'audio' ? 'selected' : ''}>音频</option>
                  <option value="video" ${u.kind === 'video' ? 'selected' : ''}>视频</option>
                </select>
              </div>
              <div class="form-field">
                <label><span>素材名称</span></label>
                <input class="input" id="ref-upload-name" placeholder="自动取文件名" value="${esc(u.name)}">
              </div>
              <div class="form-field">
                <label><span>用途备注</span></label>
                <input class="input" id="ref-upload-note" placeholder="如：女主正面锁脸" value="${esc(u.note)}">
              </div>
              <button class="btn-primary btn-sm" type="button" id="btn-ref-upload" ${u.uploading || !u.dataBase64 ? 'disabled' : ''}>${u.uploading ? '上传中…' : '导入素材'}</button>
            </div>
          </div>
        </section>
      </div>
    `
  }

  function renderSubmitConfirmModal() {
    const modal = $('#studio-confirm-modal')
    const body = $('#studio-confirm-body')
    if (!modal || !body) return
    const sc = state.submitConfirm
    if (!sc) {
      modal.hidden = true
      modal.setAttribute('aria-hidden', 'true')
      body.innerHTML = ''
      return
    }
    const pv = sc.preview || {}
    const single=sc.action==='single'
    const isAutoStart = sc.confirmKind === 'pipeline-start'
    const readyList = pv.readyScenes || []
    const skippedList = pv.skippedScenes || []
    const canConfirm = isAutoStart ? true : readyList.length > 0
    body.innerHTML = `
      <div class="studio-eyebrow" style="color:var(--amber)"><span class="kicker-dot" style="background:var(--amber)"></span>COST &amp; QUOTA CONFIRMATION · ${isAutoStart ? '自动模式启动前额度/耗时确认' : '提交前确认'}</div>
      <h3 class="serif" style="margin:4px 0 8px;font-size:21px">${single?'只提交所选的这一场？':isAutoStart ? '确认启动自动推进（含平台提交与粗剪）？' : '确认提交全部就绪片场到视频平台？'}</h3>
      <p class="studio-muted" style="margin:0 0 14px">${pv.quote?(readyList.length?'平台视频生成会消耗额度，具体费用未知。只确认本次清单，10 分钟内有效；范围变化或中途停审后，提交前需再次核对。失败不自动重送。':'当前没有待提交的视频任务。拆分或提示词分析可能调用联网服务，费用未知；新增付费视频任务需重新确认。'):isAutoStart
        ? '本次确认后将不再中途询问额度：系统会按所选模式依次推进分镜、提示词、提交 AI 平台生成视频、取回成片并合成 9:16 粗剪（若有已勾选的审核关会在对应关卡停下）。'
        : '本次操作将调用已配置的视频服务并消耗生成额度；确认后后台将依次提交并自动轮询取回成片。'}</p>
      <div class="studio-config-ribbon" style="margin-bottom:12px">
        <div class="config-pill">
          <span class="config-pill-k">${isAutoStart ? '预计片场数' : '提交片场数'}</span>
          <span class="config-pill-v" style="color:var(--lime)">${esc(isAutoStart && !skippedList.length ? (pv.readyCount ?? pv.sceneEstimate ?? '—') : (pv.readyCount || 0))} 场</span>
        </div>
        <div class="config-pill">
          <span class="config-pill-k">视频模型</span>
          <span class="config-pill-v">${esc(pv.modelLabel || pv.modelId || '—')}</span>
        </div>
        <div class="config-pill">
          <span class="config-pill-k">画幅 / 分辨率</span>
          <span class="config-pill-v">${esc(pv.ratio || '9:16')} · ${esc(pv.resolution || '720p')}</span>
        </div>
        <div class="config-pill">
          <span class="config-pill-k">预计总时长 / 耗时</span>
          <span class="config-pill-v" style="color:var(--ice)">约 ${esc(pv.totalDurationSec || 0)} 秒 · ~${esc(pv.estimatedMinutes ?? '—')} 分钟</span>
        </div>
      </div>

      ${readyList.length ? `
        <div class="mono" style="font-size:11px;color:var(--lime)">将提交以下 ${readyList.length} 个片场：</div>
        <div class="confirm-scene-list">
          ${readyList.map(s => `
            <div class="confirm-scene-row">
              <strong>片场 ${esc(s.index)} · ${esc(s.title || s.id)}${s.notice?'<br><span class="rd-warn">'+esc(s.notice)+'</span>':''}</strong>
              <span class="mono" style="color:var(--text-dim)">${s.effectiveDuration > 0 ? s.effectiveDuration + 's' : '自动时长'} · ${s.refCount || 0} 个参考</span>
            </div>
          `).join('')}
        </div>
      ` : (isAutoStart
        ? '<div class="studio-hint" style="padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:rgba(255,255,255,0.03)">当前没有已列出的待提交片场。新复刻项目拆分后如有新增片场，须另行核对提交范围。</div>'
        : '<div class="dryrun-alert blocker">当前没有可提交的就绪片场（请确认提示词已保存且尚未完成）。</div>')}

      ${skippedList.length ? `
        <details style="margin-top:8px" ${pv.quote?'open':''}>
          <summary class="mono" style="font-size:11px;color:var(--text-muted);cursor:pointer">已自动跳过 ${skippedList.length} 个片场（点开查看原因）</summary>
          <div class="confirm-scene-list">
            ${skippedList.map(s => `<div class="confirm-scene-row"><span>片场 ${esc(s.index)} · ${esc(s.title || s.id)}</span><span class="badge">${esc(s.reason)}</span></div>`).join('')}
          </div>
        </details>
      ` : ''}

      <div class="studio-row-between" style="margin-top:18px;padding-top:12px;border-top:1px solid var(--border)">
        <button class="btn-outline" type="button" id="btn-confirm-submit-cancel" ${sc.submitting ? 'disabled' : ''}>取消，再检查一下</button>
        <button class="btn-primary" type="button" id="btn-confirm-submit-go" ${sc.submitting || !canConfirm ? 'disabled' : ''}>
          ${sc.submitting ? '正在启动…' : (isAutoStart ? (pv.quote&&!readyList.length?'继续核对，不提交视频 →':'确认额度并开始推进 →') : `确认提交这 ${readyList.length} 场 →`)}
        </button>
      </div>
    `
    modal.hidden = false
    modal.setAttribute('aria-hidden', 'false')
  }

  function renderRecentTasksInner() {
    if (state.recentTasksLoading) return '<div class="studio-hint">正在汇总最近平台任务…</div>'
    if (!state.recentTasks.length) {
      return '<div class="studio-hint">暂无平台生成任务记录。完成片场提示词后即可在「平台任务」页一键提交视频生成。</div>'
    }
    return `
      <div class="recent-tasks-list">
        ${state.recentTasks.map(t => {
          const stCls = t.status === 'completed' ? 'lime' : t.status === 'failed' ? 'rose' : 'ice'
          return `
            <div class="recent-task-row" data-open-project="${esc(t._projectId)}" data-open-view="platform">
              <span class="badge ${stCls}">${esc(t.status || '—')}</span>
              <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t._projectTitle)}</strong>
              <span class="studio-muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.sceneTitle || t.sceneId || '—')}</span>
              <span class="mono hide-md" style="font-size:11px;color:var(--text-dim)">${esc(videoModelLabel(t.modelId))}</span>
              <span class="mono hide-md" style="font-size:11px;color:var(--text-muted)">${esc(fmtLocal(t.submittedAt))}</span>
              <span class="btn-micro">查看 →</span>
            </div>
          `
        }).join('')}
      </div>
    `
  }

  function renderOverview() {
    const projects = state.projects
    const totalScenes = projects.reduce((s, p) => s + (Number(p.sceneCount) || 0), 0)
    const totalPromptsReady = projects.reduce((s, p) => s + (Number(p.promptReadyCount) || 0), 0)
    const totalTasks = projects.reduce((s, p) => s + (Number(p.taskCount) || 0), 0)
    const runningTasks = projects.reduce((s, p) => s + (Number(p.runningTasks) || 0), 0)
    const defSpec = state.config.defaultSpec || {}
    const defImg = state.config.defaultImage
    const recentJobs = state.scriptJobs.slice(0, 3)

    return `
      <div class="studio-stack">

        <section class="panel studio-hero-panel">
          <div class="studio-hero-top">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>MAKE 00 · AI PRODUCTION COMMAND</div>
              <h1 class="serif studio-hero-title">AI 视频制作台</h1>
              <p class="studio-muted" style="margin:6px 0 0;max-width:680px">
                从脚本、文档或原片创建项目，编排分镜和提示词，核对生成任务与交付文件。
              </p>
            </div>
            <div class="studio-row">
              ${state.project ? `<button class="btn-outline" type="button" data-nav="artifacts">产出物中心</button>` : ''}
              <button class="btn-primary" type="button" data-nav="new">＋ 新建制作项目</button>
            </div>
          </div>

          <div class="studio-config-ribbon">
            <div class="config-pill">
              <span class="config-pill-k">视频协议档位</span>
              <span class="config-pill-v">${esc(videoModelLabel(defSpec.modelId))}</span>
              <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(defSpec.aspect || '9:16')} · ${esc(defSpec.resolution || '720p')}</span>
            </div>
            <div class="config-pill">
              <span class="config-pill-k">默认生图渠道</span>
              <span class="config-pill-v" style="color:var(--ice)">${esc(imageChannelLabel(defImg.channel))}</span>
              <span class="mono" style="font-size:11px;color:var(--text-dim)">${esc(imageModelLabel(defImg.channel, defImg.modelId))}</span>
            </div>
            <div class="config-pill">
              <span class="config-pill-k">主控 AI</span>
              ${renderAiInlineBadge(state.config.controller)}
            </div>
            <div class="config-pill">
              <span class="config-pill-k">工程根目录</span>
              <span class="mono" style="font-size:11.5px;color:var(--text-dim)">${esc(state.config.rootDir || "由服务端指定")}</span>
            </div>
          </div>
        </section>

        ${state.project ? (() => {
          const nxt = nextStepForProject(state.project)
          return `
            <div class="pipeline-cta-bar">
              <div class="pipeline-cta-meta">
                <span class="mono" style="font-size:11px;color:var(--lime)">CURRENT PROJECT · 当前项目推荐下一步</span>
                <strong style="font-size:16px">${esc(state.project.title || state.project.dirName)}</strong>
                <span class="studio-muted" style="font-size:12.5px">${esc(nxt.hint)}</span>
              </div>
              <div class="pipeline-cta-actions">
                <button class="btn-primary" type="button" data-nav="${esc(nxt.view)}">${esc(nxt.label)}</button>
              </div>
            </div>
          `
        })() : ''}

        <section class="entry-cards-3">
          <div class="entry-card accent-lime">
            <span class="entry-card-k">SOURCE A · 梗库脚本</span>
            <h3 class="entry-card-title">从梗库选脚本</h3>
            <p class="entry-card-desc">直接导入梗库已生成的脚本任务，自动继承主梗/辅梗、风格倾向与生成模型溯源。</p>
            <div class="entry-job-mini-list">
              ${recentJobs.length ? recentJobs.map(j => `
                <button class="entry-job-mini" type="button" data-new-from-job="${esc(j.id)}">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600">${esc(j.mainName || j.id)}</span>
                  <span class="mono" style="font-size:10.5px;color:var(--lime);flex-shrink:0">${esc(j.modelLabel || j.model || '脚本')} →</span>
                </button>
              `).join('') : '<div class="studio-hint">暂无已完成的梗库脚本任务，可前往梗库转化生成。</div>'}
            </div>
            <div class="entry-card-foot">
              <button class="btn-primary btn-sm" type="button" data-new-source="meme">选择梗库脚本</button>
              <a class="btn-outline btn-sm" href="/?tab=convert">前往梗库写脚本 →</a>
            </div>
          </div>

          <div class="entry-card accent-ice">
            <span class="entry-card-k">SOURCE B · 独立文稿</span>
            <h3 class="entry-card-title">粘贴 / 上传脚本</h3>
            <p class="entry-card-desc">支持直接粘贴 Markdown / 纯文本脚本文稿，或从本地上传 .md / .txt 文件立项。</p>
            <div class="studio-row" style="gap:6px;margin-top:4px">
              <span class="badge ice">FileReader 本地读入</span>
              <span class="badge">支持 CSV 建模</span>
              <span class="badge">AI 拆分镜</span>
            </div>
            <div class="entry-card-foot">
              <button class="btn-ice btn-sm" type="button" data-new-source="paste">粘贴或上传脚本 →</button>
            </div>
          </div>

          <div class="entry-card accent-amber">
            <span class="entry-card-k">SOURCE C · 视频复刻</span>
            <h3 class="entry-card-title">视频复刻分析</h3>
            <p class="entry-card-desc">从梗库或本地视频还原原片节奏，可保留原样、指定微调、自由融梗，或仅提取模板。</p>
            <div class="studio-row" style="gap:6px;margin-top:4px">
              <span class="badge amber">节奏表 + 台词槽位</span>
              <span class="badge">一键采用为脚本</span>
            </div>
            <div class="entry-card-foot">
              <button class="btn-outline btn-sm" type="button" data-new-source="replicate" style="border-color:rgba(255,184,77,0.45);color:var(--amber)">发起视频复刻 →</button>
            </div>
          </div>
        </section>

        <section class="studio-kpi-4">
          <div class="kpi-card">
            <div class="kpi-top"><span class="mono">PROJECTS</span><span class="badge lime">本地建库</span></div>
            <div class="kpi-num lime">${projects.length}</div>
            <div class="kpi-foot">已建档制作台项目总数</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-top"><span class="mono">SCENES</span><span class="badge ice">片场分镜</span></div>
            <div class="kpi-num ice">${totalScenes}</div>
            <div class="kpi-foot">累计拆分片场数量</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-top"><span class="mono">PROMPTS</span><span class="badge">视频</span></div>
            <div class="kpi-num">${totalPromptsReady}<span style="font-size:16px;color:var(--text-muted)">/${totalScenes}</span></div>
            <div class="kpi-foot">提示词已保存就绪</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-top"><span class="mono">TASKS</span><span class="badge ${runningTasks ? 'ice' : ''}">${runningTasks ? runningTasks + ' 运行中' : '平台任务'}</span></div>
            <div class="kpi-num">${totalTasks}</div>
            <div class="kpi-foot">已提交的视频生成任务</div>
          </div>
        </section>

        <section class="studio-stack" style="gap:12px">
          <div class="studio-row-between">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>RECENT PROJECTS</div>
              <h2 class="serif" style="margin:0;font-size:21px">最近项目</h2>
            </div>
            <span class="mono" style="font-size:11.5px;color:var(--text-muted)">共 ${projects.length} 个项目 · 点击卡片进入制作管线</span>
          </div>

          ${projects.length ? `
            <div class="studio-proj-grid">
              ${projects.map(p => {
                const stages = deriveProjectStages(p)
                const isCur = p.id === state.projectId
                const rev = reviewBadgeInfo(p.review)
                const imgCfg = projectImageSettings(p)
                return `
                  <article class="studio-proj-card${isCur ? ' is-current' : ''}" data-open-project="${esc(p.id)}" data-open-view="script">
                    <div class="proj-card-head">
                      <div style="min-width:0">
                        <h3 class="proj-card-title">${esc(p.title || p.dirName)}</h3>
                        <div class="proj-card-dir">${esc(p.dirName || p.id)}</div>
                      </div>
                      <span class="badge ${esc(rev.cls)}">${esc(rev.text)}</span>
                    </div>

                    <div class="proj-spec-row">
                      ${sourceBadgeHtml(p, false)}
                      <span class="badge">${esc(videoModelLabel(p.spec?.modelId))}</span>
                      <span class="badge">${esc(p.spec?.aspect || '9:16')} · ${esc(p.spec?.resolution || '720p')}</span>
                      <span class="badge ice">${esc(imageChannelLabel(imgCfg.channel))} · ${esc(imageModelLabel(imgCfg.channel, imgCfg.modelId))}</span>
                    </div>

                    <div class="studio-stage-bar">
                      ${stages.map(st => `
                        <div class="stage-step ${st.state}">
                          <div class="stage-step-top">
                            <span>${esc(st.name)}</span>
                            ${st.state === 'running' ? '<span class="pulse-dot"></span>' : ''}
                          </div>
                          <div class="stage-step-sub">${esc(st.sub)}</div>
                        </div>
                      `).join('')}
                    </div>

                    <div class="proj-card-foot">
                      <span class="mono" style="font-size:11px;color:var(--text-muted)">更新 ${esc(fmtLocal(p.updatedAt))}</span>
                      <div class="studio-row" style="gap:6px">
                        <button class="btn-micro" type="button" data-open-project="${esc(p.id)}" data-open-view="scenes">分镜</button>
                        <button class="btn-micro" type="button" data-open-project="${esc(p.id)}" data-open-view="artifacts">产出物</button>
                        <button class="btn-micro danger" type="button" data-delete-project="${esc(p.id)}" data-delete-title="${esc(p.title || p.dirName)}">删除</button>
                      </div>
                    </div>
                  </article>
                `
              }).join('')}
            </div>
          ` : `
            <div class="panel empty-state" style="padding:36px">
              <h4>还没有制作台项目</h4>
              <p>选择上方任意来源卡片（从梗库选脚本 / 粘贴上传脚本 / 视频复刻）创建第一个 AI 制作项目。</p>
              <button class="btn-primary" type="button" data-nav="new">＋ 创建第一个项目</button>
            </div>
          `}
        </section>

        <section class="panel studio-panel-pad">
          <div class="studio-row-between" style="margin-bottom:12px">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>PLATFORM TELEMETRY</div>
              <h3 class="serif" style="margin:0;font-size:18px">最近平台任务</h3>
            </div>
            <span class="mono" style="font-size:11px;color:var(--text-muted)">汇总最近 4 个含任务项目</span>
          </div>
          <div id="overview-recent-tasks">${renderRecentTasksInner()}</div>
        </section>
      </div>
    `
  }

  const remakeModes = {exact:'1:1 原样', replace:'指定微调', remix:'自由融梗', template:'提取模板'}
  function remakeOptions(src = {}) {
    return {mode:src.mode || 'exact', videoKey:src.videoKey || '', overridePath:src.overridePath || '', visual:src.visual || '', dialogue:src.dialogue || '', mixIds:[...(src.mixIds || [])], bindVideo:src.bindVideo !== false, muteTranscript:!!src.muteTranscript}
  }
  function replicateForm(src) {
    return {open:!!src, kind:src?.kind === 'candidate' ? 'meme' : src?.kind || 'path', path:src?.path || '', url:src?.url || '', memeId:src?.memeId || '', text:src?.text || '', remake:remakeOptions(src && !src.mode ? {mode:'template'} : src)}
  }
  function remakeForm() { return state.view === 'new' ? state.newForm : state.replicateForm }
  function originalOptions(id) {
    const q = state.memeSearchQ.trim().toLowerCase()
    const rows = state.memesList.filter(m => m.id === id || !q || `${m.name} ${m.category} ${m.id}`.toLowerCase().includes(q))
    return `<option value="">— 选择梗或采集候选 · 有视频的排在前面 —</option>${rows.map(m => `<option value="${esc(m.id)}" ${m.id === id ? 'selected' : ''}>${m.videos.length ? '▶ ' : ''}${esc(m.name)}（${esc(m.category || '')} · ${esc(m.id)}）</option>`).join('')}`
  }
  function withRemake(source, opts) {
    if (source.kind === 'text') return source
    const row = source.kind === 'meme' && state.memesList.find(m => m.id === source.memeId)
    if (source.kind === 'meme' && !row) throw Error('请从列表选择有效的梗或候选')
    if (row?.candidate) source.kind = 'candidate'
    const {mode, videoKey, overridePath, visual, dialogue, mixIds, bindVideo, muteTranscript} = opts
    if (mode === 'template') {
      if (row?.candidate) throw Error('采集候选请用原片复刻，提取模板需先入库')
      return source
    }
    if (row) {
      source.videoKey = videoKey || row.videos[0]?.key || ''
      source.overridePath = overridePath.trim()
      if (!source.overridePath && !row.videos.some(v => v.key === source.videoKey)) throw Error('没有找到选中的视频，请补本地原片路径，或切到视频直链')
    }
    if (mode === 'replace' && !visual.trim() && !dialogue.trim()) throw Error('请写明画面或台词怎么改，不改请选「1:1 原样」')
    return {...source, mode, bindVideo, muteTranscript, ...(mode !== 'exact' ? {visual,dialogue} : {}), ...(mode === 'remix' ? {mixIds:[...mixIds]} : {})}
  }
  function renderRemake(kind, id, opts) {
    if (kind === 'text') return '<span class="studio-hint">文本仅提取模板。要核对原片切点和对白，请改用视频。</span>'
    const row = kind === 'meme' && state.memesList.find(m => m.id === id)
    const v = opts.videoKey ? row?.videos?.find(x => x.key === opts.videoKey) : row?.videos?.[0]
    const mode = opts.mode
    const modes = Object.entries(remakeModes).filter(([key]) => key !== 'template' || !row?.candidate)
    const pool = mode === 'remix' ? state.memesList.filter(m => !m.candidate) : []
    const field = (key,title,hint) => `<div class="form-field"><label for="remake-${key}">${title}</label><textarea id="remake-${key}" class="textarea" data-remake="${key}" maxlength="1600" rows="2" placeholder="${hint}">${esc(opts[key])}</textarea></div>`
    return `<section class="remake-box">
      <div class="remake-choices">${modes.map(([key,label]) => `<button type="button" class="seg-btn${key === mode ? ' active' : ''}" data-remake-mode="${key}" aria-pressed="${key === mode}">${label}</button>`).join('')}</div>
      ${mode === 'template' ? '<div class="studio-hint">快速提炼节奏和可替换槽位。支持图片，视频只取约 9 帧，不转录、不锁定原片时间。</div>' : `
        <div class="studio-hint">${mode === 'exact' ? '保留原画面内容、机位、动作与转录台词，不主动加梗。' : mode === 'replace' ? '只改你点名的部分，留空的保持原样。' : '保留镜次、停顿和包袱落点，让 AI 在原时长内改编。'} 按原片切点建分镜，不是逐像素复制。</div>
        ${kind === 'meme' && id ? row ? `
          ${row.videos.length > 1 || (!v && row.videos.length) ? `<select class="select" data-remake="videoKey" aria-label="原片选择"><option value="" disabled ${!v?'selected':''}>选择原视频</option>${row.videos.map(x => `<option value="${esc(x.key)}" ${x === v ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>` : ''}
          ${v ? `<div class="remake-source">${v.preview ? `<video controls playsinline preload="metadata" src="${esc(v.preview)}"></video>` : ''}<div><strong>${esc(row.name)}</strong><div class="studio-hint">${esc(v.label)} · ${v.remote ? '远程直链，分析时下载' : '本地原片'}</div></div></div>` : '<strong>未找到原片，封面不能代替视频。</strong>'}
          ${!v || opts.overridePath ? `<input class="input" data-remake="overridePath" aria-label="补充本地原片" placeholder="补充本地视频绝对路径，或切换到视频 URL" value="${esc(opts.overridePath)}">` : ''}` : `<div class="studio-hint">${state.memesLoading ? '正在查找原片…' : '此条目不可用，请重选或刷新。'}</div>` : ''}
        ${mode === 'remix' ? `<div class="form-field"><label>指定梗（最多 3 个，留空由 AI 从梗库挑选）</label><select class="select" data-remake="mix" aria-label="加入指定梗" ${opts.mixIds.length >= 3 ? 'disabled' : ''}><option value="">${opts.mixIds.length ? '继续添加…' : 'AI 自选'}</option>${pool.filter(m => !opts.mixIds.includes(m.id)).map(m => `<option value="${esc(m.id)}">${esc(m.name)} · ${esc(m.category)}</option>`).join('')}</select><div class="remake-choices">${opts.mixIds.map(mid => `<button type="button" class="btn-outline btn-sm" data-unmix="${esc(mid)}">${esc(pool.find(m => m.id === mid)?.name || mid)} ×</button>`).join('')}</div></div>` : ''}
        ${mode !== 'exact' ? field('visual','画面改动','说明场景、人物或道具的改动') + field('dialogue','台词改动','说明需要保留或调整的台词和停顿') : ''}
        <label><input type="checkbox" data-remake="bindVideo" ${opts.bindVideo ? 'checked' : ''}> 按场挂载静音原片，供后续生成参考动作</label>
        <label><input type="checkbox" data-remake="muteTranscript" ${opts.muteTranscript ? 'checked' : ''}> 不把转录当作台词（适合歌舞、纯配乐）</label>
        <div class="studio-hint">本地逐帧检测切点和动作变化，提取音频起音与语音；视觉模型读取带时间码的连续画面和转录。最长 180 秒、256 MB。分析后先核对，不自动生成视频。</div>`}
    </section>`
  }
  function renderShotReview(rep, t) {
    const e = t.evidence, applied = state.project?.scriptSource?.analysisId === t.analysisId
    const line = (s,original) => `<div>${esc(original ? s.originalVisual : s.visual)}<div class="studio-hint">${esc((original ? s.originalLine : s.dialogueSlot) || '—')}</div></div>`
    return `<section class="remake-box">
      <div class="studio-row-between"><strong>${esc(remakeModes[t.mode])} · ${esc(t.title)}</strong>${renderAiInlineBadge(rep.controller,rep.model)}</div>
      <div>${esc(e.durationSec)} 秒 · ${e.shotCount} 镜 → ${t.windows.length} 场 · ${e.frameCount} 格时序画面 · ${e.onsetCount} 处起音 · ${e.transcript.length} 段转录</div>
      <div class="studio-hint">${esc(t.sourceSummary)} ${esc(t.coreRhythm.structure)} ${esc(t.replicatePrompt)}</div>
      ${t.usedMemes.length ? `<div>融梗：${esc(t.usedMemes.map(m=>m.name).join('、'))}</div>` : ''}
      ${e.warnings.map(w=>`<div class="remake-warning">${esc(w)}</div>`).join('')}
      ${rep.reviewFile ? '<div data-original></div><div class="rd-sub">原始证据 · 点击动作变化定位。仅作视听核对，不等同于玩法校验。</div>' : ''}
      <details><summary>${esc(e.audioStatus)} · 原声转录</summary>${e.transcript.map(l=>`<div>${esc(l.start)}–${esc(l.end)}s　${esc(l.text)}</div>`).join('')}</details>
      <div class="remake-scroll"><div class="remake-row"><strong>原片时间</strong><strong>原画面 / 转录</strong><strong>目标画面 / 台词</strong></div>
      ${t.shots.map(s=>`<div class="remake-row"><div>场 ${s.scene} · 镜 ${s.shot}${s.continuation ? ' 续' : ''}<div class="mono">${rep.reviewFile?`<button type="button" class="rd-link" data-rseek="${esc(s.timeStart)}">${s.timeStart}–${s.timeEnd}s</button>`:`${s.timeStart}–${s.timeEnd}s`}</div></div>${line(s,true)}${line(s,false)}<details><summary>动作与机位 · ${s.motionTimes.length} 处变化</summary>${esc(s.action)} · ${esc(s.camera)}<br>动作变化（秒）：${rep.reviewFile?s.motionTimes.map(at=>`<button type="button" class="rd-link" data-rseek="${esc(at)}">${esc(at)}</button>`).join(' / ')||'—':esc(s.motionTimes.join(' / ') || '—')}<br>声音起音（秒）：${esc(s.onsets.join(' / ') || '—')}</details></div>`).join('')}</div>
      <div class="studio-hint">${esc(rep.file || '')} · ${t.bindVideo ? '采用后各场将绑定静音视频参考' : '只采用逐镜稿，不挂参考视频'}。如需纠正转录，请在画面设计中编辑对应场次。</div>
      <button class="btn-primary" type="button" id="btn-replicate-apply" ${applied || state.replicateApplying || state.aiJobs.replicate?.running ? 'disabled' : ''}>${applied ? '已采用 · 请在画面设计中核对' : state.replicateApplying ? '正在应用…' : '采用逐镜稿并建立分镜 →'}</button>
    </section>`
  }

  function renderNewProject() {
    const f = state.newForm
    const isRep = f.sourceType === 'replicate', local = isRep && f.recipe.method === 'local'
    const {style, brief, manualBrief} = projectFields(f)
    const fullDirPreview = directoryPreview()
    const selJob = selectedScriptJob(f)

    let sourcePanel = ''
    if (f.sourceType === 'meme') {
      sourcePanel = `
        <div class="form-field">
          <label for="new-job-select"><span>选择已生成的梗库脚本任务</span><span class="mono">GET /api/script/jobs</span></label>
          <select class="select" id="new-job-select">
            <option value="">— 请选择一条已完成脚本 —</option>
            ${state.scriptJobs.map(j => {
              const label = `${j.mainName || j.id} · ${j.modelLabel || j.model || ''}${j.duration ? ' · ' + j.duration + 's' : ''} (${fmtLocal(j.finishedAt || j.createdAt)})`
              return `<option value="${esc(j.id)}" ${j.id === f.scriptJobId ? 'selected' : ''}>${esc(label)}</option>`
            }).join('')}
          </select>
        </div>
        ${selJob ? `
          <div class="studio-row" style="margin:8px 0">
            ${selJob.modelLabel || selJob.model ? `<span class="badge lime">模型：${esc(selJob.modelLabel || selJob.model)}</span>` : ''}
            ${selJob.tendency ? `<span class="badge ice">倾向：${esc(Array.isArray(selJob.tendency) ? selJob.tendency.join(' / ') : selJob.tendency)}</span>` : ''}
            ${Array.isArray(selJob.names) && selJob.names.length ? `<span class="badge">梗：${esc(selJob.names.join(' + '))}</span>` : ''}
          </div>
          <div class="script-preview-box">
            <div class="script-preview-head">
              <span class="mono">脚本预览 · ${esc((selJob.result || '').length)} 字</span>
              <button class="btn-micro" type="button" id="btn-new-toggle-preview">${f.scriptExpanded ? '收起' : '展开全文'}</button>
            </div>
            <pre class="script-preview-pre" style="${f.scriptExpanded ? 'max-height:560px' : 'max-height:220px'}">${esc(selJob.result || '正在载入脚本文本…')}</pre>
          </div>
        ` : `<div class="studio-hint" style="margin-top:8px">没有合适的脚本？可先 <a href="/?tab=convert" style="color:var(--lime)">前往梗库转化生成 →</a>，或切到「粘贴/上传脚本」。</div>`}
      `
    } else if (f.sourceType === 'paste') {
      sourcePanel = `
        <div class="upload-drop-strip">
          <div>
            <strong style="font-size:13px">从本地上传脚本文稿 (.md / .txt / .docx / .doc / .wps)</strong>
            <div class="studio-hint">${f.uploadedFileName ? `已读入文件：${esc(f.uploadedFileName)}` : 'Word / WPS 文档会先在服务端解析成纯文本再填入下方脚本框（只读源文件，不改原件）'}</div>
          </div>
          <label class="btn-outline btn-sm" style="cursor:pointer">
            选择脚本文件
            <input type="file" id="new-script-file" accept=".md,.markdown,.txt,.docx,.doc,.wps,.rtf,text/markdown,text/plain" hidden>
          </label>
        </div>
        <div class="form-field">
          <label for="new-script-md"><span>脚本文本（上传文件或粘贴内容）</span><span class="mono">${f.scriptMd.length} 字</span></label>
          <textarea class="textarea" id="new-script-md" style="min-height:290px;font-family:var(--font-mono);font-size:12.5px" placeholder="粘贴脚本内容（支持 ## 分场标题、台词、画面、音效说明）…">${esc(f.scriptMd)}</textarea>
        </div>
      `
    } else {
      sourcePanel = `
        <div class="form-field">
          <label><span>复刻素材来源方式</span><span class="mono">REPLICATE SOURCE</span></label>
          <div class="seg-tabs" style="width:fit-content">
            <button class="seg-btn${f.replicateKind === 'path' ? ' active' : ''}" type="button" data-new-rep-kind="path">本地路径</button>
            <button class="seg-btn${f.replicateKind === 'url' ? ' active' : ''}" type="button" data-new-rep-kind="url">视频 URL</button>
            <button class="seg-btn${f.replicateKind === 'meme' ? ' active' : ''}" type="button" data-new-rep-kind="meme">梗库 / 候选</button>
            <button class="seg-btn${f.replicateKind === 'text' ? ' active' : ''}" type="button" data-new-rep-kind="text">目标文本</button>
          </div>
        </div>
        ${f.replicateKind === 'path' ? `
          <div class="form-field" style="margin-top:10px">
            <label for="new-rep-path"><span>本地视频 / 图片绝对路径</span><span class="mono">PATH</span></label>
            <input class="input" id="new-rep-path" placeholder="输入视频或图片路径" value="${esc(f.replicatePath)}">
            <span class="studio-hint">建项时会自动复制一份源素材进项目目录，图片请选「提取模板」。</span>
          </div>
        ` : f.replicateKind === 'url' ? `
          <div class="form-field" style="margin-top:10px">
            <label for="new-rep-url"><span>视频或图片直链（不支持播放页）</span><span class="mono">URL</span></label>
            <input class="input" id="new-rep-url" placeholder="输入素材直链" value="${esc(f.replicateUrl)}">
            <span class="studio-hint">远程下载默认关闭。可使用本地文件或自行开启远程素材支持。</span>
          </div>
        ` : f.replicateKind === 'meme' ? `
          <div class="form-field" style="margin-top:10px">
            <label for="new-rep-meme-q"><span>从梗库选择参考梗</span><span class="mono">${state.memesList.length} 条</span></label>
            <input class="input" id="new-rep-meme-q" placeholder="搜索梗名 / 分类…" value="${esc(state.memeSearchQ)}">
            <select class="select" id="new-rep-meme" style="margin-top:8px">
              ${originalOptions(f.replicateMemeId)}
            </select>
          </div>
        ` : `
          <div class="form-field" style="margin-top:10px">
            <label for="new-rep-text"><span>目标脚本 / 复刻参考描述（纯文本模式）</span><span class="mono">TEXT</span></label>
            <textarea class="textarea" id="new-rep-text" style="min-height:180px" placeholder="粘贴想复刻的爆款视频文案、节奏拆解或画面描述…">${esc(f.replicateText)}</textarea>
          </div>
        `}
        ${renderRemake(f.replicateKind,f.replicateMemeId,f.remake)}
        <div class="form-field" style="margin-top:12px">
          <label><span>复刻分析 AI 控制器</span><span class="mono">ANALYZER</span></label>
          ${renderAiPicker({
            pickerId: 'replicate',
            value: state.aiPickers.replicate,
            allowFollowGlobal: true,
            alignLeft: true,
            requireVision: f.replicateKind !== 'text',
            labelPrefix: '分析模型'
          })}
        </div>
        <div style="margin-top:12px">
          <label class="toggle-switch">
            <input type="checkbox" id="new-rep-auto" ${f.replicateAutoAnalyze ? 'checked' : ''}>
            <span class="toggle-track"></span>
            <span>建项后联网分析原片（费用待核，不生成成片）</span>
          </label>
        </div>
      `
    }

    return `
      <div class="studio-stack">
        <div class="source-cards-3">
          <button class="source-card${f.sourceType === 'meme' ? ' active' : ''}" type="button" data-new-source-tab="meme">
            <span class="source-card-k">SOURCE A · MEME SCRIPT</span>
            <span class="source-card-title">从梗库选脚本</span>
            <span class="source-card-desc">选择梗库转化生成的脚本，自动关联梗源与模型信息。</span>
          </button>
          <button class="source-card${f.sourceType === 'paste' ? ' active' : ''}" type="button" data-new-source-tab="paste">
            <span class="source-card-k">SOURCE B · PASTE / UPLOAD</span>
            <span class="source-card-title">粘贴 / 上传脚本</span>
            <span class="source-card-desc">粘贴文本或上传脚本文档。</span>
          </button>
          <button class="source-card${f.sourceType === 'replicate' ? ' active' : ''}" type="button" data-new-source-tab="replicate">
            <span class="source-card-k">SOURCE C · REPLICATE</span>
            <span class="source-card-title">视频复刻</span>
            <span class="source-card-desc">按原片时间轴建分镜：1:1、指定微调、自由融梗。图片和文本可提取模板。</span>
          </button>
        </div>

        <form class="new-layout${isRep?' rd-new':''}${local?' rd-local':''}" id="new-project-form">
          <section class="panel studio-panel-pad">
            <div class="studio-eyebrow"><span class="kicker-dot"></span>STEP 1 · 内容来源</div>
            <h3 class="serif" style="margin:0 0 14px;font-size:19px">${f.sourceType === 'meme' ? '选择梗库脚本' : f.sourceType === 'paste' ? '输入或上传脚本' : '选择复刻素材'}</h3>
            ${sourcePanel}
          </section>

          <section class="panel studio-panel-pad">
            <div class="studio-eyebrow"><span class="kicker-dot"></span>STEP 2 · 工程目录与生成设置</div>
            <h3 class="serif" style="margin:0 0 14px;font-size:19px">${isRep?'工程目录与制作单':'建项与默认模型配置'}</h3>

            <div class="field-row-2">
              <div class="form-field">
                <label for="new-dir-name"><span>目录简称（必填，不含日期前缀）</span><span class="mono">DIR</span></label>
                <input class="input" id="new-dir-name" required placeholder="输入项目简称" value="${esc(f.dirName)}">
              </div>
              <div class="form-field">
                <label for="new-date"><span>日期前缀 (yy.MM.dd)</span><span class="mono">DATE</span></label>
                <input class="input mono" id="new-date" required placeholder="YY.MM.DD" value="${esc(f.date)}">
              </div>
            </div>

            <div class="dir-preview-bar">
              <span class="dir-preview-k">本地工程目录预览</span>
              <span class="dir-preview-v" id="new-dir-preview">${esc(fullDirPreview)}</span>
            </div>

            ${isRep?desk.form():''}
            <div class="form-field" ${local?'hidden':''}>
              <label><span>片型模式（剧情 / 动作卡点展示）</span><span class="mono">PROJECT STYLE</span></label>
              <div class="seg-tabs" style="width:fit-content">
                <button class="seg-btn${style === 'story' ? ' active' : ''}" type="button" data-new-style="story">剧情型（story）</button>
                <button class="seg-btn${style === 'showcase' ? ' active' : ''}" type="button" data-new-style="showcase">动作卡点展示型（showcase）</button>
              </div>
              <span class="studio-hint">${!style ? '未手选时沿用原稿片型。' : style === 'showcase' ? '纯动作卡点 + 原版配乐展示（无复杂剧情/对白，自动优先挂载主梗动作骨架参考与原曲）。' : '标准短剧剧情片型（带故事冲突与反转）。'}</span>
            </div>

            <div class="form-field" style="margin-top:10px">
              <label for="new-title"><span>项目标题</span><span class="mono">TITLE</span></label>
              <input class="input" id="new-title" placeholder="留空默认与目录简称一致" value="${esc(f.title)}">
            </div>

            <div class="form-field" style="margin-top:10px">
              <label for="new-brief"><span>项目简介 / 风格基调</span><span class="mono">BRIEF</span></label>
              <input class="input" id="new-brief" value="${esc(brief)}"><span class="studio-hint" id="brief-hint">${manualBrief?'手填内容 · 保留不覆盖':brief == null?'未手填时沿用原稿简报':'可自行填写'}</span>
            </div>

            <div class="rd-spec" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border)">
              ${renderGenerationSettingsFields({
                prefix: 'new',
                modelId: f.modelId,
                aspect: f.aspect,
                resolution: f.resolution,
                imageChannel: f.imageChannel,
                imageModelId: f.imageModelId
              })}
            </div>

            <div class="studio-row-between" style="margin-top:18px;padding-top:14px;border-top:1px solid var(--border)">
              <button class="btn-outline" type="button" data-nav="overview">取消</button>
              <button class="btn-primary" type="submit" ${f.submitting ? 'disabled' : ''}>
                ${f.submitting ? '正在创建项目…' : (f.sourceType === 'replicate' && f.replicateAutoAnalyze ? '创建并启动复刻分析 →' : isRep ? '只创建项目 →' : '创建项目并进入 →')}
              </button>
            </div>
          </section>
        </form>
      </div>
    `
  }

  function renderReplicateTemplate(rep) {
    const tpl = rep?.template || rep
    if (!tpl || typeof tpl !== 'object') return ''
    if (tpl.analysisId && tpl.evidence) return renderShotReview(rep,tpl)
    const rhythm = tpl.coreRhythm || {}
    const beats = Array.isArray(rhythm.beatSlots) ? rhythm.beatSlots : []
    const shots = Array.isArray(tpl.shots) ? tpl.shots : []
    const lineSlots = Array.isArray(tpl.lineSlots) ? tpl.lineSlots : []
    const turns = Array.isArray(tpl.emotionTurns) ? tpl.emotionTurns : []
    const laughs = Array.isArray(tpl.laughPoints) ? tpl.laughPoints : []

    return `
      <div class="studio-stack" style="gap:14px;margin-top:14px;padding-top:14px;border-top:1px solid var(--border)">
        <div class="studio-row-between">
          <div>
            <h4 class="serif" style="margin:0;font-size:18px;color:var(--lime)">${esc(tpl.title || '复刻分析模板')}</h4>
            <div class="studio-muted" style="margin-top:3px">${esc(tpl.sourceSummary || '')}</div>
          </div>
          <div class="studio-row">
            ${rep.model || rep.controller ? renderAiInlineBadge(rep.controller, rep.model) : ''}
            ${rep.file ? `<span class="badge lime">已落盘：${esc(rep.file)}</span>` : ''}
            <button class="btn-primary btn-sm" type="button" id="btn-replicate-apply" ${state.replicateApplying ? 'disabled' : ''}>${state.replicateApplying ? '应用中…' : '采用为脚本 →'}</button>
          </div>
        </div>

        <div class="collapsible-box">
          <div class="studio-row-between">
            <span class="mono" style="font-size:11px;color:var(--ice)">核心节奏 · ${esc(rhythm.structure || '未标注结构')}</span>
            ${rhythm.bpm ? `<span class="badge ice">BPM ${esc(rhythm.bpm)}</span>` : ''}
          </div>
          ${beats.length ? `
            <div class="beat-strip">
              ${beats.map(b => `<span class="beat-pill"><span class="beat-pill-t">${esc(b.beat || '')}</span><span>${esc(b.what || '')}</span></span>`).join('')}
            </div>
          ` : ''}
        </div>

        ${shots.length ? `
          <div>
            <div class="mono" style="font-size:11px;color:var(--text-dim);margin-bottom:6px">拆解分镜表（${shots.length} 镜）</div>
            <div class="data-table-wrap">
              <table class="data-table">
                <thead>
                  <tr><th>#</th><th>时间</th><th>画面</th><th>动作</th><th>运镜</th><th>台词槽位</th><th>情绪</th></tr>
                </thead>
                <tbody>
                  ${shots.map(sh => `
                    <tr class="${sh.laughPoint ? 'is-laugh' : ''}">
                      <td class="mono">${esc(sh.index ?? '')}${sh.laughPoint ? ' ★' : ''}</td>
                      <td class="mono" style="white-space:nowrap">${esc(sh.timeStart ?? 0)}s / ${esc(sh.durationSec ?? 0)}s</td>
                      <td>${esc(sh.visual || '')}</td>
                      <td>${esc(sh.action || '')}</td>
                      <td>${esc(sh.camera || '')}</td>
                      <td>${esc(sh.dialogueSlot || '')}</td>
                      <td>${esc(sh.emotion || '')}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : ''}

        ${lineSlots.length ? `
          <div>
            <div class="mono" style="font-size:11px;color:var(--text-dim);margin-bottom:6px">台词槽位（${lineSlots.length}）</div>
            <div class="studio-row" style="align-items:stretch">
              ${lineSlots.map(ls => `
                <div class="collapsible-box" style="flex:1;min-width:220px">
                  <div class="mono" style="font-size:10.5px;color:var(--lime)">镜 ${esc(ls.sceneIndex ?? '')} · ${esc(ls.slot || '')}</div>
                  <div style="font-size:12.5px;margin-top:4px">${esc(ls.example || '')}</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="field-row-2">
          <div class="collapsible-box">
            <div class="mono" style="font-size:10.5px;color:var(--ice);margin-bottom:6px">情绪转折</div>
            ${turns.length ? turns.map(t => `<div style="font-size:12.5px;margin-bottom:4px">• ${esc(t)}</div>`).join('') : '<span class="studio-hint">无</span>'}
          </div>
          <div class="collapsible-box">
            <div class="mono" style="font-size:10.5px;color:var(--amber);margin-bottom:6px">关键笑点</div>
            ${laughs.length ? laughs.map(l => `<div style="font-size:12.5px;margin-bottom:4px">★ ${esc(l)}</div>`).join('') : '<span class="studio-hint">无</span>'}
          </div>
        </div>

        ${tpl.replicatePrompt ? `
          <div class="script-preview-box" style="margin-top:0">
            <div class="script-preview-head">
              <span class="mono">可复用复刻模板（Markdown）</span>
              <button class="btn-micro" type="button" id="btn-copy-replicate-prompt">复制模板全文</button>
            </div>
            <pre class="script-preview-pre" style="max-height:260px">${esc(tpl.replicatePrompt)}</pre>
          </div>
        ` : ''}
      </div>
    `
  }

  function renderScriptView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('脚本与来源')

    const sd = state.settingsDraft || {
      title: project.title || '',
      brief: project.brief || '',
      modelId: project.spec?.modelId || '',
      aspect: project.spec?.aspect || '9:16',
      resolution: project.spec?.resolution || '720p',
      ...(() => { const x = projectImageSettings(project); return { imageChannel: x.channel, imageModelId: x.modelId } })()
    }
    const rf = state.replicateForm
    const repJob = state.aiJobs.replicate
    const repData = state.replicateResult || project.replicate || null
    const local = project.recipe?.method==='local'
    const pending = project.recipe && (!project.production?.confirmed || desk.isDirty())
    const src = project.scriptSource || {}
    const memes = Array.isArray(src.memes) ? src.memes : []
    const pipeRunning = project.pipeline?.status === 'running' || Boolean(state.aiJobs.pipeline?.running)
    const curRevMode = project.reviewMode || project.review?.mode || state.reviewUi.mode || 'self'
    const skData = state.skillsData
    const skLoaded = skData.loadedFor === project.id
    const skEnabled = skLoaded ? (skData.enabled || []) : (project.skills?.enabled || [])
    const skType = skLoaded ? skData.detectedType : project.skills?.detectedType

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-nav="scenes">直接看画面设计</button>
        `)}

        ${src.type === 'iterate' && src.timeline ? renderIterateHandoff(src) : ''}
        ${project.recipe ? desk.form() : ''}
        ${local ? '<div class="rd-notice">本地工程交接 · 不启动 AI 视频生产。可在下方单独分析原片。</div>' : `
        <div class="pipeline-cta-bar">
          <div class="pipeline-cta-meta">
            <span class="mono" style="font-size:11px;color:var(--lime)">STEP 02 · 6 步流程启动（${normalizePipelineUi(project.pipeline).mode === 'auto' ? '自动模式' : '分步审核'}）</span>
            <strong style="font-size:15px">${normalizePipelineUi(project.pipeline).mode === 'auto'
              ? (project.recipe?'自动推进共用画面 · 提交前核对清单 · 声音与字幕另行交接':'自动模式：分镜 → 提示词 → 生成 → 粗剪 → 交付')
              : `分步审核：${PIPELINE_CHECKPOINTS.filter(c => normalizePipelineUi(project.pipeline).checkpoints[c.key]).map(c => c.num + c.title).join(' · ') || '全部关卡跳过（等效自动）'}`}</strong>
          </div>
          <div class="pipeline-cta-actions">
            <label class="studio-row" style="gap:6px;font-size:12.5px;color:var(--text-dim)">
              <span>原有审核参考</span>
              <select class="select" id="script-review-mode" style="width:auto;padding:5px 10px;font-size:12.5px">
                <option value="self"${curRevMode === 'self' ? ' selected' : ''}>自审</option>
                <option value="blind"${curRevMode === 'blind' ? ' selected' : ''}>跨模型盲审</option>
                <option value="manual"${curRevMode === 'manual' ? ' selected' : ''}>手动审核</option>
                <option value="off"${curRevMode === 'off' ? ' selected' : ''}>关闭</option>
              </select>
            </label>
            <button class="btn-primary" type="button" id="btn-advance-script" ${pending || pipeRunning || state.pipelineBusy ? 'disabled' : ''}>
              ${pending ? '先确认制作单' : pipeRunning ? '流程推进中…' : (normalizePipelineUi(project.pipeline).mode === 'auto' ? '查看启动清单 →' : '确认脚本，开始按关推进 →')}
            </button>
          </div>
        </div>

        ${renderPipelineStatusBanner(project)}
        ${renderPipelineModeCard(project)}`}

        <div class="script-view-grid">

          <div class="studio-stack">
            <section class="panel studio-panel-pad">
              <div class="studio-row-between" style="margin-bottom:12px">
                <div>
                  <div class="studio-eyebrow"><span class="kicker-dot"></span>MASTER SCRIPT</div>
                  <h3 class="serif" style="margin:0;font-size:19px">项目脚本文稿</h3>
                </div>
                <div class="studio-row">
                  ${state.scriptEditDirty ? '<span class="studio-dirty-pill">有未保存修改</span>' : ''}
                  <label class="btn-outline btn-sm" style="cursor:pointer">
                    导入脚本 (.md/.txt/.doc/.wps)
                    <input type="file" id="script-replace-file" accept=".md,.markdown,.txt,.docx,.doc,.wps,.rtf,text/markdown,text/plain" hidden>
                  </label>
                  <button class="btn-outline btn-sm" type="button" id="btn-copy-script">复制脚本</button>
                  <button class="btn-primary btn-sm" type="button" id="btn-save-script" ${state.scriptSaving ? 'disabled' : ''}>${state.scriptSaving ? '保存中…' : '保存脚本'}</button>
                </div>
              </div>

              ${memes.length || src.tendency ? `
                <div class="studio-row" style="margin-bottom:10px">
                  ${src.tendency ? `<span class="badge ice">倾向：${esc(Array.isArray(src.tendency) ? src.tendency.join(' / ') : src.tendency)}</span>` : ''}
                  ${memes.map(m => `<span class="badge lime">${esc(m.role ? m.role + '：' : '')}${esc(m.name || m.id)}</span>`).join('')}
                </div>
              ` : ''}

              ${project.scriptSource?.analysisId ? '<div class="studio-hint">已锁定原片时间轴。此处仅编辑脚本文档；要修改生成内容，请到「画面设计」逐场改动作和台词，再更新提示词。</div>' : ''}
              <textarea class="prompt-editor" id="project-script-editor" style="min-height:320px" placeholder="在这里撰写或粘贴项目脚本（支持 ## 分场标题、台词、画面、音效等）…">${esc(state.scriptEditDraft)}</textarea>
              <div class="studio-row-between" style="margin-top:8px">
                <span class="mono" style="font-size:11px;color:var(--text-muted)">落盘文件：文稿素材/脚本.md · 当前 ${state.scriptEditDraft.length} 字</span>
                <button class="btn-outline btn-sm" type="button" id="btn-toggle-script-skills-2">${state.scriptSkillsOpen ? '收起 Skill 详细配置' : '配置 Skill 规则包'}</button>
              </div>
            </section>

            <section class="panel studio-panel-pad replicate-panel">
              <div class="studio-row-between">
                <div>
                  <div class="studio-eyebrow" style="color:var(--amber)"><span class="kicker-dot" style="background:var(--amber)"></span>VIDEO REPLICATE ANALYZER</div>
                  <h3 class="serif" style="margin:0;font-size:19px">视频复刻分析面板</h3>
                </div>
                <button class="btn-outline btn-sm" type="button" id="btn-toggle-replicate-form">
                  ${rf.open ? '收起输入区' : '展开复刻分析'}
                </button>
              </div>

              ${renderJobRunningBanner('replicate', '正在分析复刻素材…')}

              ${rf.open ? `
                <div class="studio-stack" style="gap:12px;margin-top:14px">
                  <div class="seg-tabs" style="width:fit-content">
                    <button class="seg-btn${rf.kind === 'path' ? ' active' : ''}" type="button" data-rep-kind="path">本地路径</button>
                    <button class="seg-btn${rf.kind === 'url' ? ' active' : ''}" type="button" data-rep-kind="url">视频 URL</button>
                    <button class="seg-btn${rf.kind === 'meme' ? ' active' : ''}" type="button" data-rep-kind="meme">梗库 / 候选</button>
                    <button class="seg-btn${rf.kind === 'text' ? ' active' : ''}" type="button" data-rep-kind="text">目标文本</button>
                  </div>

                  ${rf.kind === 'path' ? `
                    <input class="input" id="rep-input-path" placeholder="输入视频或图片路径" value="${esc(rf.path)}">
                  ` : rf.kind === 'url' ? `
                    <input class="input" id="rep-input-url" placeholder="视频或图片 HTTP(S) 直链，不是网页" value="${esc(rf.url)}">
                  ` : rf.kind === 'meme' ? `
                    <div class="field-row-2">
                      <input class="input" id="rep-meme-q" placeholder="筛选梗名…" value="${esc(state.memeSearchQ)}">
                      <select class="select" id="rep-input-meme">
                        ${originalOptions(rf.memeId)}
                      </select>
                    </div>
                  ` : `
                    <textarea class="textarea" id="rep-input-text" style="min-height:110px" placeholder="粘贴目标视频文案/结构描述（纯文本复刻分析）…">${esc(rf.text)}</textarea>
                  `}

                  ${renderRemake(rf.kind,rf.memeId,rf.remake)}
                  <div class="studio-row-between" style="flex-wrap:wrap;gap:10px">
                    <div style="min-width:240px;flex:1;max-width:360px">
                      ${renderAiPicker({
                        pickerId: 'replicate',
                        value: state.aiPickers.replicate,
                        allowFollowGlobal: true,
                        alignLeft: true,
                        requireVision: rf.kind !== 'text',
                        labelPrefix: '分析模型'
                      })}
                    </div>
                    <button class="btn-primary" type="button" id="btn-run-replicate" ${repJob?.running ? 'disabled' : ''}>
                      ${repJob?.running ? '分析中…' : (repData ? '重新分析' : '发起复刻分析 →')}
                    </button>
                  </div>
                </div>
              ` : ''}

              ${repData ? renderReplicateTemplate(repData) : (!rf.open ? '<p class="studio-hint" style="margin:10px 0 0">尚未进行视频复刻分析。点右上角「展开复刻分析」可输入本地视频/链接/梗/文本生成可复用模板。</p>' : '')}
            </section>
          </div>

          <div class="studio-stack">
            <section class="panel studio-panel-pad">
              <div class="studio-eyebrow"><span class="kicker-dot"></span>GENERATION SETTINGS</div>
              <h3 class="serif" style="margin:0 0 14px;font-size:18px">项目规格与渠道设置</h3>

              <div class="form-field">
                <label for="set-title"><span>项目标题</span><span class="mono">TITLE</span></label>
                <input class="input" id="set-title" data-spec-field="settings:title" value="${esc(sd.title)}">
              </div>
              <div class="form-field" style="margin-top:10px">
                <label for="set-brief"><span>项目简介</span><span class="mono">BRIEF</span></label>
                <textarea class="textarea" id="set-brief" style="min-height:66px" data-spec-field="settings:brief">${esc(sd.brief)}</textarea>
              </div>

              <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
                ${renderGenerationSettingsFields({
                  prefix: 'settings',
                  modelId: sd.modelId,
                  aspect: sd.aspect,
                  resolution: sd.resolution,
                  imageChannel: sd.imageChannel,
                  imageModelId: sd.imageModelId
                })}
              </div>

              <div class="studio-row-between" style="margin-top:16px">
                <span class="studio-hint">将同步保存视频规格与图片渠道/模型</span>
                <button class="btn-primary btn-sm" type="button" id="btn-save-settings" ${state.settingsSaving ? 'disabled' : ''}>
                  ${state.settingsSaving ? '保存中…' : '保存项目设置'}
                </button>
              </div>
            </section>

            <section class="panel studio-panel-pad">
              <div class="studio-row-between" style="margin-bottom:10px">
                <div>
                  <div class="studio-eyebrow"><span class="kicker-dot"></span>SKILL AUTO-ROUTING · 本步小卡</div>
                  <h3 class="serif" style="margin:0;font-size:17px">Skill 调用（${skEnabled.length} 项）</h3>
                </div>
                <div class="studio-row">
                  <button class="btn-outline btn-sm" type="button" id="btn-skill-classify" ${skData.classifying ? 'disabled' : ''}>${skData.classifying ? '识别中…' : 'AI 重新匹配'}</button>
                  <button class="btn-outline btn-sm" type="button" id="btn-toggle-script-skills">${state.scriptSkillsOpen ? '收起' : '增删编辑'}</button>
                </div>
              </div>
              <div class="studio-row" style="margin-bottom:8px;flex-wrap:wrap">
                <span class="badge ice">判定类型：${esc(skType?.label || skType?.id || '自动识别中')}</span>
                ${skEnabled.length
                  ? skEnabled.map(s => `<span class="badge lime">${esc(s.name || s.skillId)}</span>`).join('')
                  : '<span class="studio-hint">尚未启用额外 Skill（点「增删编辑」可配置）</span>'}
              </div>
              <div class="studio-hint">Skill 会在拆片场和写提示词时自动注入专业规范；点「增删编辑」可在下方展开完整 Skill 配置面板。</div>
            </section>
          </div>
        </div>
        ${state.scriptSkillsOpen ? `<div class="studio-stack">${renderSkillsView()}</div>` : ''}
      </div>
    `
  }

  function renderCsvView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('脚本建模 CSV')
    const d = state.csvData

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-nav="scenes">分镜工作台</button>
          <button class="btn-primary btn-sm" type="button" id="btn-csv-save" ${d.saving ? 'disabled' : ''}>${d.saving ? '保存中…' : '保存 CSV'}</button>
        `)}

        ${d.error ? `
          <div class="api-fallback-card">
            <h4>CSV 接口暂未就绪（仍可在前端编辑预演）</h4>
            <div class="studio-muted">${esc(d.error)}</div>
            <div class="studio-row" style="margin-top:4px">
              <button class="btn-outline btn-sm" type="button" id="btn-csv-reload">重试读取</button>
            </div>
          </div>
        ` : ''}

        <section class="panel studio-panel-pad">
          <div class="studio-row-between" style="margin-bottom:12px">
            <div class="studio-row">
              <span class="mono-path">落盘位置：文稿素材/脚本模型.csv</span>
              <span class="badge lime">${d.rows.length} 行</span>
              ${d.dirty ? '<span class="studio-dirty-pill">有未保存更改</span>' : ''}
            </div>
            <label class="toggle-switch">
              <input type="checkbox" id="csv-use-switch" ${project.scriptSource?.analysisId ? 'disabled' : d.useCsv ? 'checked' : ''}>
              <span class="toggle-track"></span>
              <span><strong>作为拆分镜 / 提示词输入源</strong> (useCsv)</span>
            </label>
          </div>

          <div class="studio-row-between" style="margin-bottom:14px">
            <div class="studio-row">
              <button class="btn-outline btn-sm" type="button" id="btn-csv-add-row">＋ 新增一行</button>
              <button class="btn-outline btn-sm" type="button" id="btn-csv-toggle-import">${d.importOpen ? '收起导入' : '导入 CSV'}</button>
              <button class="btn-outline btn-sm" type="button" id="btn-csv-export">导出 CSV</button>
              ${(project.scenes || []).length ? `<button class="btn-outline btn-sm" type="button" id="btn-csv-from-scenes">从现有分镜载入 (${project.scenes.length}场)</button>` : ''}
            </div>
            <div class="studio-row">
              <button class="btn-ice btn-sm" type="button" id="btn-csv-apply" ${project.scriptSource?.analysisId || d.applying || !d.rows.length ? 'disabled' : ''}>
                ${project.scriptSource?.analysisId ? '沿用原片分镜' : d.applying ? '生成中…' : '用 CSV 生成分镜 →'}
              </button>
              <button class="btn-primary btn-sm" type="button" id="btn-csv-save-2" ${d.saving ? 'disabled' : ''}>
                ${d.saving ? '保存中…' : '保存至项目'}
              </button>
            </div>
          </div>

          ${d.importOpen ? `
            <div class="collapsible-box" style="margin-bottom:14px">
              <div class="studio-row-between" style="margin-bottom:8px">
                <strong style="font-size:13.5px">导入 CSV（文件上传或直接粘贴文本）</strong>
                <label class="btn-outline btn-sm" style="cursor:pointer">
                  选择 .csv 文件
                  <input type="file" id="csv-import-file" accept=".csv,text/csv,text/plain" hidden>
                </label>
              </div>
              <textarea class="textarea" id="csv-import-text" style="min-height:110px;font-family:var(--font-mono);font-size:12px" placeholder="镜号,片场,起始秒,时长秒,画面,动作,台词,音效,景别/运镜,屏幕字,参考,备注">${esc(d.importText)}</textarea>
              ${d.importError ? `<div class="field-error" style="margin-top:6px">${esc(d.importError)}</div>` : ''}
              <div class="studio-row-between" style="margin-top:10px">
                <span class="studio-hint">${d.importPreview ? `解析成功：共 ${d.importPreview.rows.length} 行，点击右侧确认载入表格` : '点击「解析预览」调用 POST /api/studio/csv/parse 校验格式'}</span>
                <div class="studio-row">
                  <button class="btn-outline btn-sm" type="button" id="btn-csv-parse">解析预览</button>
                  ${d.importPreview ? `<button class="btn-primary btn-sm" type="button" id="btn-csv-confirm-import">确认载入 ${d.importPreview.rows.length} 行</button>` : ''}
                </div>
              </div>
            </div>
          ` : ''}

          ${d.loading ? `
            <div class="loading-shell"><div class="loading-bar"></div><p class="mono">读取脚本模型 CSV…</p></div>
          ` : d.rows.length ? `
            <div class="csv-table-wrap">
              <table class="csv-table">
                <thead>
                  <tr>
                    ${CSV_COLUMNS.map(c => `<th class="${c.cls}">${esc(c.label)}<small>${esc(c.key)}</small></th>`).join('')}
                    <th class="csv-col-ops">操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${d.rows.map((row, idx) => `
                    <tr>
                      ${CSV_COLUMNS.map(c => {
                        const val = row[c.key] ?? ''
                        return `
                          <td class="${c.cls}">
                            ${c.multiline
                              ? `<textarea class="csv-cell-area" data-csv-cell="${idx}:${c.key}">${esc(val)}</textarea>`
                              : `<input class="csv-cell-input" data-csv-cell="${idx}:${c.key}" value="${esc(val)}">`}
                          </td>
                        `
                      }).join('')}
                      <td class="csv-col-ops">
                        <div class="studio-row" style="justify-content:center;gap:3px">
                          <button class="btn-micro" type="button" data-csv-move="${idx}:-1" ${idx === 0 ? 'disabled' : ''} title="上移">↑</button>
                          <button class="btn-micro" type="button" data-csv-move="${idx}:1" ${idx === d.rows.length - 1 ? 'disabled' : ''} title="下移">↓</button>
                          <button class="btn-micro danger" type="button" data-csv-del="${idx}" title="删除">✕</button>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : `
            <div class="empty-state" style="padding:28px">
              <h4>项目尚无脚本建模 CSV</h4>
              <p>标准 12 列字段规范如下，你可以添加首行、导入外部 CSV 文件，或从现有分镜一键生成表格：</p>
              <div class="csv-schema-bar" style="justify-content:center;margin:12px 0 16px">
                ${CSV_COLUMNS.map(c => `<span class="badge">${esc(c.label)} <span class="mono" style="opacity:0.65">${esc(c.key)}</span></span>`).join('')}
              </div>
              <div class="studio-row" style="justify-content:center">
                <button class="btn-primary btn-sm" type="button" id="btn-csv-empty-add">＋ 添加第一行</button>
                <button class="btn-outline btn-sm" type="button" id="btn-csv-empty-import">导入 CSV</button>
              </div>
            </div>
          `}
        </section>
      </div>
    `
  }

  function renderSkillsView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('Skill 调用')
    const d = state.skillsData
    const dt = d.detectedType || { id: 'ad', label: '未识别', reason: '尚未调用判定接口', confidence: 0 }
    const confPct = Math.max(0, Math.min(100, Math.round((Number(dt.confidence) || 0) * (Number(dt.confidence) <= 1 ? 100 : 1))))
    const enabledIds = new Set((d.enabled || []).map(x => x.skillId))
    const catalog = Array.isArray(d.catalog) ? d.catalog : []
    const availableToAdd = catalog.filter(c => !enabledIds.has(c.id))

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          ${d.dirty ? '<span class="studio-dirty-pill">有未保存修改</span>' : ''}
          <button class="btn-primary btn-sm" type="button" id="btn-skills-save" ${d.saving ? 'disabled' : ''}>${d.saving ? '保存中…' : '保存 Skill 配置'}</button>
        `)}

        ${d.error ? `
          <div class="api-fallback-card">
            <h4>Skill 接口暂未就绪或暂无数据</h4>
            <div class="studio-muted">${esc(d.error)}</div>
            <div class="studio-row"><button class="btn-outline btn-sm" type="button" id="btn-skills-reload">重新拉取</button></div>
          </div>
        ` : ''}

        ${d.loading ? `
          <div class="panel loading-shell"><div class="loading-bar"></div><p class="mono">读取脚本类型与 Skill 目录…</p></div>
        ` : `
          <div class="skills-grid">

            <section class="skill-type-card">
              <div class="studio-eyebrow" style="color:var(--ice)"><span class="kicker-dot" style="background:var(--ice)"></span>SCRIPT TYPE DETECTION</div>
              <div class="studio-row-between">
                <h3 class="serif" style="margin:0;font-size:21px">${esc(dt.label || dt.id || '默认前贴')}</h3>
                <span class="badge ice mono">置信度 ${confPct}%</span>
              </div>
              <div class="confidence-bar"><div class="confidence-fill" style="width:${confPct}%"></div></div>
              <div class="collapsible-box">
                <div class="mono" style="font-size:10.5px;color:var(--text-muted);margin-bottom:4px">判定理由 / 命中关键词</div>
                <div style="font-size:12.5px;color:var(--text-dim);line-height:1.55">${esc(dt.reason || '按脚本特征启发式判定')}</div>
              </div>

              <div class="form-field">
                <label for="skill-type-select"><span>手动覆盖脚本类型</span><span class="mono">OVERRIDE</span></label>
                <select class="select" id="skill-type-select">
                  ${SKILL_TYPES.map(t => `<option value="${esc(t.id)}" ${t.id === dt.id ? 'selected' : ''}>${esc(t.label)} (${esc(t.id)})</option>`).join('')}
                  ${!SKILL_TYPES.some(t => t.id === dt.id) && dt.id ? `<option value="${esc(dt.id)}" selected>${esc(dt.label || dt.id)}</option>` : ''}
                </select>
              </div>

              <div style="padding-top:10px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:10px">
                <div class="form-field">
                  <label><span>AI 重判主控模型</span><span class="mono">CLASSIFIER</span></label>
                  ${renderAiPicker({
                    pickerId: 'skills',
                    value: state.aiPickers.skills,
                    allowFollowGlobal: true,
                    alignLeft: true,
                    labelPrefix: '判定模型'
                  })}
                </div>
                <button class="btn-ice" type="button" id="btn-skills-classify" ${d.classifying ? 'disabled' : ''}>
                  ${d.classifying ? 'AI 识别中…' : '重新识别类型与 Skill →'}
                </button>
              </div>
            </section>

            <section class="panel studio-panel-pad">
              <div class="studio-row-between" style="margin-bottom:14px">
                <div>
                  <div class="studio-eyebrow"><span class="kicker-dot"></span>ENABLED SKILLS (${(d.enabled || []).length})</div>
                  <h3 class="serif" style="margin:0;font-size:19px">已启用规则 Skill 列表</h3>
                  <div class="studio-hint">保存后，拆分镜与提示词生成时会自动把这些 Skill 的核心规范注入 AI 上下文。</div>
                </div>
                <button class="btn-primary btn-sm" type="button" id="btn-skills-save-2" ${d.saving ? 'disabled' : ''}>${d.saving ? '保存中…' : '保存更改'}</button>
              </div>

              <div class="skill-enabled-list">
                ${(d.enabled || []).length ? d.enabled.map((item, idx) => `
                  <div class="skill-card">
                    <div style="min-width:0;flex:1">
                      <div class="studio-row" style="gap:7px">
                        <strong style="font-size:14px">${esc(item.name || item.skillId)}</strong>
                        <span class="skill-card-id">${esc(item.skillId)}</span>
                        <span class="badge ${item.addedBy === 'user' ? 'ice' : 'lime'}">${item.addedBy === 'user' ? '手动添加' : '自动匹配'}</span>
                      </div>
                      <div class="studio-muted" style="margin-top:4px">${esc(item.reason || '按脚本类型启用')}</div>
                    </div>
                    <button class="btn-micro danger" type="button" data-skill-remove="${idx}">移除</button>
                  </div>
                `).join('') : '<div class="empty-state"><h4>暂无已启用 Skill</h4><p>点击左侧「重新识别」或从下方目录手动添加。</p></div>'}
              </div>

              <div class="ref-add-panel" style="margin-top:16px">
                <div class="mono" style="font-size:11px;color:var(--lime);margin-bottom:8px">＋ 从本地 Skill 目录添加（共 ${catalog.length} 项）</div>
                <div class="field-row-2" style="align-items:end">
                  <div class="form-field">
                    <label for="skill-add-select"><span>选择 Skill</span></label>
                    <select class="select" id="skill-add-select">
                      <option value="">— 选择要启用的 Skill —</option>
                      ${availableToAdd.map(c => `<option value="${esc(c.id)}" ${c.id === d.addSkillId ? 'selected' : ''}>${esc(c.name || c.id)} [${esc(c.group || c.id)}]</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-field">
                    <label for="skill-add-reason"><span>启用理由（可选）</span></label>
                    <div class="studio-row" style="flex-wrap:nowrap">
                      <input class="input" id="skill-add-reason" placeholder="例如：含角色换装需锁定外观" value="${esc(d.addReason)}">
                      <button class="btn-outline" type="button" id="btn-skill-add" style="flex-shrink:0">添加</button>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        `}
      </div>
    `
  }

  function renderReviewView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('脚本审核')

    const ui = state.reviewUi
    const review = project.review || null
    const revJob = state.aiJobs.review
    const badge = reviewBadgeInfo(review)
    const isManualPending = review && review.mode === 'manual' && review.status === 'pending'

    const renderScoreboard = () => {
      if (!review) {
        return `
          <div class="panel empty-state" style="padding:32px">
            <h4>尚未发起脚本审核</h4>
            <p>选择上方任意审核模式（手动 / 跨模型盲审 / 自审），点击「开始审核」即可出分与归档。</p>
          </div>
        `
      }

      const verdict = review.manual?.decision || review.verdict || ''
      const scoreCls = verdict === 'reject' ? 'reject' : verdict === 'revise' ? 'revise' : ''
      const scores = review.scores || {}
      const issues = Array.isArray(review.issues) ? review.issues : []
      const suggestions = Array.isArray(review.suggestions) ? review.suggestions : []

      return `
        <section class="panel studio-panel-pad">
          <div class="studio-row-between" style="margin-bottom:16px">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>REVIEW REPORT · ${esc(String(review.mode || '').toUpperCase())}</div>
              <h3 class="serif" style="margin:0;font-size:20px">审核结论与质检详情</h3>
            </div>
            <div class="studio-row">
              <span class="badge ${esc(badge.cls)}" style="font-size:12.5px;padding:4px 12px">${esc(badge.text)}</span>
              <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(fmtLocal(review.createdAt))}</span>
              <button class="btn-outline btn-sm" type="button" id="btn-review-copy">复制审核报告</button>
            </div>
          </div>

          ${(review.reviewer || review.generatedBy) ? `
            <div class="collapsible-box studio-row-between" style="margin-bottom:16px">
              <div class="studio-row">
                <span class="mono" style="font-size:11px;color:var(--text-muted)">审稿模型</span>
                ${renderAiInlineBadge(review.reviewer?.controller, review.reviewer?.label || review.reviewer?.model || '—')}
                <span class="mono" style="color:var(--lime);margin:0 4px">VS</span>
                <span class="mono" style="font-size:11px;color:var(--text-muted)">生成模型</span>
                ${renderAiInlineBadge(review.generatedBy?.controller || review.generatedBy?.model, review.generatedBy?.label || review.generatedBy?.model || project.scriptSource?.modelLabel || '人工/未知')}
              </div>
              <span class="badge">${review.mode === 'blind' ? '跨模型独立盲审' : review.mode === 'self' ? '同模型自查' : '人工审核'}</span>
            </div>
          ` : ''}

          ${isManualPending ? `
            <div class="collapsible-box" style="margin-bottom:16px;border-color:rgba(255,184,77,0.4)">
              <div class="mono" style="font-size:11px;color:var(--amber);margin-bottom:10px">人工审核裁决 · PENDING</div>
              <div class="studio-row" style="margin-bottom:10px">
                <button class="btn-sm ${ui.decision === 'pass' ? 'btn-primary' : 'btn-outline'}" type="button" data-rev-decision="pass">✓ 通过 (pass)</button>
                <button class="btn-sm ${ui.decision === 'revise' ? 'btn-ice' : 'btn-outline'}" type="button" data-rev-decision="revise">✎ 需修改 (revise)</button>
                <button class="btn-sm ${ui.decision === 'reject' ? 'btn-danger' : 'btn-outline'}" type="button" data-rev-decision="reject">✕ 拒绝 (reject)</button>
              </div>
              <textarea class="textarea" id="review-manual-comment" style="min-height:90px" placeholder="填写审核意见、需修改的具体镜号或放行备注…">${esc(ui.comment)}</textarea>
              <div class="studio-row-between" style="margin-top:10px">
                <span class="studio-hint">提交后将写入 文稿素材/审核意见.md 并更新项目状态</span>
                <button class="btn-primary btn-sm" type="button" id="btn-review-decide" ${ui.submitting ? 'disabled' : ''}>${ui.submitting ? '提交中…' : '提交人工审核决定'}</button>
              </div>
            </div>
          ` : ''}

          ${review.manual ? `
            <div class="collapsible-box" style="margin-bottom:16px">
              <div class="studio-row-between">
                <span class="mono" style="font-size:11px;color:var(--lime)">人工裁决记录</span>
                <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(fmtLocal(review.manual.decidedAt))}</span>
              </div>
              <div style="margin-top:6px;font-size:13px">${esc(review.manual.comment || '（无附言）')}</div>
            </div>
          ` : ''}

          ${(review.total != null || Object.keys(scores).length > 0) ? `
            <div class="review-result-grid" style="margin-bottom:16px">
              <div class="review-score-box">
                <span class="mono" style="font-size:10.5px;color:var(--text-muted);letter-spacing:0.12em">TOTAL SCORE</span>
                <div class="review-score-big ${scoreCls}">${esc(review.total ?? '—')}</div>
                <span class="mono" style="font-size:11px;color:var(--text-dim)">/ 100 分制</span>
                <span class="badge ${esc(badge.cls)}">${esc(badge.text)}</span>
              </div>
              <div class="score-dim-list">
                ${REVIEW_DIMS.map(dim => {
                  const raw = scores[dim.key]
                  const val = typeof raw === 'object' && raw !== null ? Number(raw.score ?? raw.value ?? 0) : Number(raw ?? 0)
                  const reason = typeof raw === 'object' && raw !== null ? (raw.reason || raw.note || '') : ''
                  const pct = Math.max(0, Math.min(100, val * 10))
                  const barCls = val >= 8 ? '' : val >= 6 ? 'mid' : 'low'
                  return `
                    <div class="score-dim-item">
                      <div class="studio-row-between">
                        <strong style="font-size:13px">${esc(review.labels?.[dim.key] || dim.label)}</strong>
                        <span class="mono" style="font-size:12px;color:var(--lime)">${val} / 10</span>
                      </div>
                      <div class="score-dim-track"><div class="score-dim-bar ${barCls}" style="width:${pct}%"></div></div>
                      <div class="studio-hint">${esc(reason || '—')}</div>
                    </div>
                  `
                }).join('')}
              </div>
            </div>
          ` : ''}

          ${review.summary ? `
            <div class="collapsible-box" style="margin-bottom:14px">
              <div class="mono" style="font-size:10.5px;color:var(--ice);margin-bottom:4px">综合评语</div>
              <div style="font-size:13px;line-height:1.65">${esc(review.summary)}</div>
            </div>
          ` : ''}

          ${issues.length ? `
            <div style="margin-bottom:14px">
              <div class="mono" style="font-size:11px;color:var(--text-dim);margin-bottom:8px">发现问题（${issues.length}）</div>
              <div class="studio-stack" style="gap:8px">
                ${issues.map(iss => {
                  const sev = String(iss.severity || 'mid').toLowerCase()
                  const sevBadge = sev === 'high' ? 'rose' : sev === 'mid' ? 'amber' : 'ice'
                  return `
                    <div class="issue-card sev-${esc(sev)}">
                      <div class="studio-row-between">
                        <div class="studio-row">
                          <span class="badge ${sevBadge}">${esc(sev.toUpperCase())}</span>
                          <strong style="font-size:13px">${esc(iss.where || '分镜/脚本位置')}</strong>
                        </div>
                        ${iss.sceneId ? `<button class="btn-ice btn-sm" type="button" data-locate-scene="${esc(iss.sceneId)}">定位到片场 ${esc(iss.sceneIndex || '')} →</button>` : ''}
                      </div>
                      <div style="font-size:12.5px;color:var(--text)">问题：${esc(iss.problem || '')}</div>
                      ${iss.suggestion ? `<div style="font-size:12px;color:var(--lime)">建议：${esc(iss.suggestion)}</div>` : ''}
                    </div>
                  `
                }).join('')}
              </div>
            </div>
          ` : ''}

          ${suggestions.length ? `
            <div class="collapsible-box">
              <div class="mono" style="font-size:10.5px;color:var(--lime);margin-bottom:6px">优化建议（${suggestions.length}）</div>
              ${suggestions.map((sg, i) => `<div style="font-size:12.5px;margin-bottom:4px">${i + 1}. ${esc(sg)}</div>`).join('')}
            </div>
          ` : ''}

          ${(verdict === 'pass' || review.mode === 'off') ? `
            <div class="studio-row-between" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
              <span class="studio-hint">审核已放行，可立即推进生成提示词。</span>
              <button class="btn-primary btn-sm" type="button" id="btn-advance-scenes-from-rev">确认分镜，生成提示词 →</button>
            </div>
          ` : ''}
        </section>
      `
    }

    return `
      <div class="studio-stack">
        <section class="panel studio-panel-pad">
          <div class="studio-row-between" style="margin-bottom:14px">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>STORYBOARD QUALITY GATE · 画面设计末尾质检</div>
              <h3 class="serif" style="margin:0;font-size:19px">分镜与脚本审核（四档可选）</h3>
              <span class="studio-hint">审核对象：脚本 + 已拆分的 ${(project.scenes || []).length} 场分镜 + 启用 Skill。不通过时每条问题会定位到具体片场。</span>
            </div>
            <button class="btn-primary" type="button" id="btn-review-run" ${ui.submitting || revJob?.running ? 'disabled' : ''}>
              ${revJob?.running ? 'AI 审核进行中…' : (ui.mode === 'off' ? '保存：关闭审核' : '开始审核 →')}
            </button>
          </div>

          <div class="review-mode-grid cols-4">
            <button class="review-mode-card${ui.mode === 'off' ? ' active' : ''}" type="button" data-rev-mode="off">
              <span class="mono" style="font-size:10px;color:var(--text-dim)">MODE 00 · OFF</span>
              <strong class="serif" style="font-size:17px">关闭审核</strong>
              <span class="studio-muted">拆片场后直接自动生成提示词，不暂停。</span>
            </button>
            <button class="review-mode-card${ui.mode === 'manual' ? ' active' : ''}" type="button" data-rev-mode="manual">
              <span class="mono" style="font-size:10px;color:var(--amber)">MODE 01 · MANUAL</span>
              <strong class="serif" style="font-size:17px">手动审核</strong>
              <span class="studio-muted">拆完片场后暂停，人工确认通过 / 需修改 / 拒绝。</span>
            </button>
            <button class="review-mode-card${ui.mode === 'blind' ? ' active' : ''}" type="button" data-rev-mode="blind">
              <span class="mono" style="font-size:10px;color:var(--lime)">MODE 02 · CROSS-MODEL BLIND</span>
              <strong class="serif" style="font-size:17px">跨模型盲审</strong>
              <span class="studio-muted">另一模型独立审脚本+分镜，通过自动生提示词，否则停下定位问题。</span>
            </button>
            <button class="review-mode-card${ui.mode === 'self' ? ' active' : ''}" type="button" data-rev-mode="self">
              <span class="mono" style="font-size:10px;color:var(--ice)">MODE 03 · SELF CHECK</span>
              <strong class="serif" style="font-size:17px">自审</strong>
              <span class="studio-muted">原生成模型（或主控）自查脚本与分镜，按规则打分定位片场问题。</span>
            </button>
          </div>

          <div style="margin-top:12px">${renderJobRunningBanner('review', 'AI 正在按 6 维度审核脚本与分镜…')}</div>
        </section>

        ${renderAcceptanceChecklist(project)}

        ${renderScoreboard()}
      </div>
    `
  }

  function renderSceneStickmanStrip(project, scene) {
    const frames = project?.stickman?.[scene.id] || []
    return `
      <div class="ref-pick-box" style="margin-top:16px;margin-bottom:0">
        <div class="studio-row-between">
          <div>
            <strong style="font-size:13.5px">火柴人动作参考（本场）</strong>
            <span class="mono" style="font-size:11px;color:var(--text-muted);margin-left:8px">${frames.length} 帧</span>
          </div>
          <div class="studio-row">
            <select class="select" id="scene-stickman-fps" style="width:auto;padding:4px 8px;font-size:12px">
              ${[2, 3, 4, 5, 6, 8].map(n => `<option value="${n}" ${n === state.stickmanUi.framesPerScene ? 'selected' : ''}>${n} 帧/场</option>`).join('')}
            </select>
            <button class="btn-ice btn-sm" type="button" data-stickman-gen="${esc(scene.id)}" ${state.stickmanUi.generating ? 'disabled' : ''}>
              ${state.stickmanUi.generating ? '生成中…' : '生成本场火柴人'}
            </button>
            <button class="btn-outline btn-sm" type="button" data-nav="stickman">全部片场 →</button>
          </div>
        </div>

        ${frames.length ? `
          <div class="stickman-grid">
            ${frames.map(fr => {
              const url = fr.viewUrl || mediaUrl(project.id, fr.relPath || fr.file)
              const rKey = `${scene.id}:${fr.frame}`
              return `
                <div class="stickman-card">
                  <div class="stickman-stage" data-lightbox-url="${esc(url)}" data-lightbox-title="片场 ${esc(scene.index)} · 第 ${esc(fr.frame)} 帧" data-lightbox-meta="${esc(fr.action || fr.label || '')}">
                    <span class="stickman-frame-pill">#${esc(fr.frame)}</span>
                    <img src="${esc(url)}" alt="火柴人帧 ${esc(fr.frame)}" loading="lazy">
                  </div>
                  <div class="stickman-body">
                    <div class="stickman-action" title="${esc(fr.action || fr.label || '')}">${esc(fr.label || fr.action || '动作参考')}</div>
                    <div class="studio-row-between" style="gap:4px">
                      <button class="btn-micro" type="button" data-stickman-redraw="${esc(scene.id)}:${esc(fr.frame)}" ${state.stickmanUi.redrawingKey === rKey ? 'disabled' : ''}>${state.stickmanUi.redrawingKey === rKey ? '…' : '重绘'}</button>
                      <a class="btn-micro" href="${esc(url)}" download="片场${esc(scene.index)}-帧${esc(fr.frame)}.svg" style="text-decoration:none">下载</a>
                    </div>
                  </div>
                </div>
              `
            }).join('')}
          </div>
        ` : '<div class="studio-hint" style="margin-top:8px">尚未生成本场火柴人动作参考，点击上方按钮即可按动作与台词关键词生成 SVG 序列帧。</div>'}
      </div>
    `
  }

  function renderScenesView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('分镜工作台')

    const scenes = state.scenesDraft
    const active = getActiveScene(true)
    const splitJob = state.aiJobs.split
    const locked = !!project.scriptSource?.analysisId
    const inOriginal = sc => locked && sc?.timeStart < project.scriptSource.sourceDuration - 0.0005

    let editorHtml = `
      <div class="panel empty-state" style="padding:44px">
        <h4>还没有拆出片场</h4>
        <p>点击上方「AI 拆片场」自动按脚本（或已启用的 CSV 建模表）拆分片场，也可手动追加一个片场。</p>
        <div class="studio-row" style="justify-content:center;gap:8px">
          <button class="btn-primary" type="button" data-scene-append-open="1">＋ 追加片场</button>
          <button class="btn-outline" type="button" id="btn-scene-add-empty">＋ 手动草稿</button>
        </div>
      </div>
    `

    if (active) {
      const { slotByRefId } = computeSceneRefSlots(project, active)
      const refs = project.refs || []
      const byKind = {
        image: refs.filter(r => r.kind === 'image'),
        audio: refs.filter(r => r.kind === 'audio'),
        video: refs.filter(r => r.kind === 'video')
      }
      const refIds = getSceneRefIds(active)

      editorHtml = `
        <section class="panel scene-editor-panel">
          <div class="studio-row-between" style="margin-bottom:14px">
            <div class="studio-row">
              <span class="badge lime">片场 ${esc(active.index)}</span>
              <h3 class="serif" style="margin:0;font-size:20px">${esc(active.title || '未命名片场')}</h3>
              ${state.scenesDirty ? '<span class="studio-dirty-pill">有未保存修改</span>' : ''}
            </div>
            <div class="studio-row">
              <button class="btn-outline btn-sm" type="button" data-open-imggen="${esc(active.id)}">生成本场参考图</button>
              <button class="btn-ice btn-sm" type="button" data-nav="prompts" data-scene-jump="${esc(active.id)}">去写提示词 →</button>
              <button class="btn-primary btn-sm" type="button" id="btn-scenes-save" ${state.scenesSaving ? 'disabled' : ''}>${state.scenesSaving ? '保存中…' : '保存全部分镜'}</button>
            </div>
          </div>

          <div class="field-row-2">
            <div class="form-field">
              <label><span>片场标题</span></label>
              <input class="input" data-scene-field="title" value="${esc(active.title || '')}">
            </div>
            <div class="field-row-3">
              <div class="form-field">
                <label><span>起始(s)</span></label>
                <input class="input mono" type="number" step="0.001" ${inOriginal(active) ? 'readonly title="采用原片时间轴"' : ''} data-scene-field="timeStart" value="${esc(active.timeStart ?? 0)}">
              </div>
              <div class="form-field">
                <label><span>结束(s)</span></label>
                <input class="input mono" type="number" step="0.001" ${inOriginal(active) ? 'readonly title="采用原片时间轴"' : ''} data-scene-field="timeEnd" value="${esc(active.timeEnd ?? 0)}">
              </div>
              <div class="form-field">
                <label><span>时长(s)</span></label>
                <input class="input mono" type="number" step="0.001" ${inOriginal(active) ? 'readonly title="采用原片时间轴"' : ''} data-scene-field="durationSec" value="${esc(active.durationSec ?? 0)}">
              </div>
            </div>
          </div>

          <div class="form-field" style="margin-top:10px">
            <label><span>画面与动作描述</span><span class="mono">SUMMARY</span></label>
            <textarea class="textarea" style="min-height:92px" data-scene-field="summary">${esc(active.summary || '')}</textarea>
            ${locked ? `<label>逐镜动作 · 核对姿态和落点</label><textarea class="textarea" rows="4" data-scene-field="action">${esc(active.action || '')}</textarea>` : ''}
          </div>

          <div class="field-row-2" style="margin-top:10px">
            <div class="form-field">
              <label><span>台词 / 旁白</span><span class="mono">DIALOGUE</span></label>
              <textarea class="textarea" style="min-height:74px" data-scene-field="dialogue">${esc(active.dialogue || '')}</textarea>
            </div>
            <div class="form-field">
              <label><span>音效 / 配乐</span><span class="mono">SFX</span></label>
              <textarea class="textarea" style="min-height:74px" data-scene-field="sfx">${esc(active.sfx || '')}</textarea>
            </div>
          </div>

          <div class="field-row-2" style="margin-top:10px">
            <div class="form-field">
              <label><span>景别 / 运镜</span><span class="mono">CAMERA</span></label>
              <input class="input" data-scene-field="camera" value="${esc(active.camera || '')}">
            </div>
            <div class="form-field">
              <label><span>屏幕文字 / 花字</span><span class="mono">ON-SCREEN TEXT</span></label>
              <input class="input" data-scene-field="onScreenText" value="${esc(active.onScreenText || '')}">
            </div>
          </div>

          <div class="form-field" style="margin-top:10px;margin-bottom:16px">
            <label><span>硬约束 / 避坑说明</span><span class="mono">CONSTRAINTS</span></label>
            <textarea class="textarea" rows="${locked ? 5 : 2}" data-scene-field="constraints">${esc(active.constraints || '')}</textarea>
          </div>

          <div class="ref-pick-box">
            <div class="studio-row-between">
              <div>
                <strong style="font-size:13.5px">挂载参考素材（按勾选顺序自动编号 @图片N / @音频N / @视频N）</strong>
              </div>
              <div class="studio-row">
                <button class="btn-ice btn-sm" type="button" data-scenes-tool="refs" data-open-fig-picker="1">＋ 从常用形象添加</button>
                <button class="btn-outline btn-sm" type="button" data-open-imggen="${esc(active.id)}">＋ AI 生图作参考</button>
                <button class="btn-outline btn-sm" type="button" data-scenes-tool="refs">管理参考库 →</button>
              </div>
            </div>
            ${refs.length ? `
              <div class="ref-pick-groups">
                ${['image', 'audio', 'video'].map(k => {
                  const arr = byKind[k]
                  if (!arr.length) return ''
                  return `
                    <div>
                      <div class="ref-pick-group-label">${kindLabel(k)}参考（${arr.length}）</div>
                      <div class="ref-pick-grid">
                        ${arr.map(r => {
                          const checked = refIds.includes(r.id)
                          const slot = slotByRefId.get(r.id)
                          const rel = getRefRelPath(r)
                          const thumb = k === 'image' && rel ? mediaUrl(project.id, rel) : ''
                          return `
                            <label class="ref-pick-chip${checked ? ' checked' : ''}">
                              <input type="checkbox" data-scene-ref="${esc(r.id)}" ${checked ? 'checked' : ''}>
                              ${thumb ? `<img class="ref-pick-thumb" src="${esc(thumb)}" alt="">` : ''}
                              ${slot ? `<span class="ref-slot-tag ${k}">${esc(slot.tag)}</span>` : ''}
                              <span>${esc(r.name || r.id)}</span>
                            </label>
                          `
                        }).join('')}
                      </div>
                    </div>
                  `
                }).join('')}
              </div>
            ` : '<div class="studio-hint" style="margin-top:8px">项目暂无参考素材。可点击「AI 生图作参考」或去「平台任务」页上传本地图/音/视频。</div>'}
          </div>

          ${renderSceneStickmanStrip(project, active)}
        </section>
      `
    }

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" id="btn-toggle-script-drawer">${state.showScriptDrawer ? '收起原文' : '查看脚本原文'}</button>
          <button class="btn-outline btn-sm" type="button" id="btn-toggle-split-inst" ${locked ? 'disabled' : ''}>${state.showSplitInstruction ? '收起补充要求' : '拆分补充要求'}</button>
          <button class="btn-ice btn-sm" type="button" data-scene-append-open="1">${state.appendSceneForm.open ? '收起追加表单' : '＋ 追加片场'}</button>
          <div style="width:240px">
            ${renderAiPicker({ pickerId: 'split', value: state.aiPickers.split, allowFollowGlobal: true, labelPrefix: '拆分模型' })}
          </div>
          <button class="btn-primary btn-sm" type="button" id="btn-ai-split" ${locked || splitJob?.running ? 'disabled' : ''}>
            ${locked ? '沿用原片时间轴' : splitJob?.running ? 'AI 拆分中…' : 'AI 拆片场'}
          </button>
        `)}

        ${renderCompactSkillStrip(project)}
        ${renderJobRunningBanner('split', 'AI 正在按脚本与启用 Skill 拆分片场…')}
        ${renderAppendScenePanel(project)}

        ${!locked && state.showSplitInstruction ? `
          <div class="collapsible-box studio-row">
            <input class="input" style="flex:1" id="split-instruction-input" placeholder="给 AI 拆分镜的额外指令（例如：控制在 3 个片场、每场 5 秒、强调反转镜头）" value="${esc(state.splitInstruction)}">
            <button class="btn-primary btn-sm" type="button" id="btn-ai-split-2" ${splitJob?.running ? 'disabled' : ''}>立即拆分</button>
          </div>
        ` : ''}

        ${state.showScriptDrawer ? `
          <div class="collapsible-box">
            <div class="studio-row-between">
              <span class="mono" style="font-size:11px;color:var(--lime)">项目脚本原文</span>
              <button class="btn-micro" type="button" data-nav="script">前往编辑</button>
            </div>
            <pre class="script-drawer-pre">${esc(project.scriptMd || '（暂无脚本文本）')}</pre>
          </div>
        ` : ''}

        <div class="studio-split">
          <aside class="panel scene-rail">
            <div class="scene-rail-head">
              <strong style="font-size:13.5px">片场列表 (${scenes.length})</strong>
              <div class="studio-row" style="gap:4px">
                <button class="btn-micro" type="button" id="btn-scene-append-open" data-scene-append-open="1" title="追加片场并直接保存落盘">＋ 追加片场</button>
                <button class="btn-micro" type="button" id="btn-scene-add" title="本地新增草稿片场">＋ 草稿</button>
              </div>
            </div>
            ${scenes.length ? scenes.map((sc, idx) => {
              const isAct = active && sc.id === active.id
              const stCount = (project.stickman?.[sc.id] || []).length
              return `
                <div class="scene-item${isAct ? ' active' : ''}" data-select-scene="${esc(sc.id)}">
                  <div class="scene-item-top">
                    <span class="scene-num">SCENE ${String(sc.index || idx + 1).padStart(2, '0')}</span>
                    ${promptStatusBadge(sc)}
                  </div>
                  <div class="scene-item-title">${esc(sc.title || '未命名片场')}</div>
                  <div class="scene-item-meta">
                    <span>${esc(sc.timeStart ?? 0)}–${esc(sc.timeEnd ?? 0)}s (${esc(sc.durationSec ?? 0)}s)</span>
                    <span>图${getSceneRefIds(sc).length}${stCount ? ` · 柴${stCount}` : ''}</span>
                  </div>
                  <div class="scene-item-ops">
                    ${inOriginal(sc) ? '<span class="studio-hint">原片时间锁定</span>' : `
                    <button class="btn-micro" type="button" data-scene-move="${idx}:-1" ${idx === 0 || inOriginal(scenes[idx-1]) ? 'disabled' : ''}>↑</button>
                    <button class="btn-micro" type="button" data-scene-move="${idx}:1" ${idx === scenes.length - 1 ? 'disabled' : ''}>↓</button>
                    <button class="btn-micro danger" type="button" data-scene-del="${idx}">删</button>`}
                  </div>
                </div>
              `
            }).join('') : '<div class="studio-hint" style="padding:10px">暂无片场</div>'}
          </aside>
          <div>${editorHtml}</div>
        </div>
      </div>
    `
  }

  function openAppendSceneForm() {
    const project = state.project
    if (!project) return
    const f = state.appendSceneForm
    if (f.open) {
      f.open = false
      renderCurrentView()
      return
    }
    const lastEnd = (project.scenes || []).reduce((m, s) => Math.max(m, Number(s.timeEnd) || 0), 0)
    f.open = true
    f.submitting = false
    f.title = ''
    f.startSec = String(lastEnd)
    f.durationSec = '5'
    f.endSec = String(Number((lastEnd + 5).toFixed(2)))
    f.prompt = ''
    f.refIds = []
    renderCurrentView()
  }

  function renderAppendScenePanel(project) {
    const f = state.appendSceneForm
    if (!f.open || !project) return ''
    const nextIdx = (project.scenes || []).length + 1
    const refs = project.refs || []
    const byKind = {
      image: refs.filter(r => r.kind === 'image'),
      audio: refs.filter(r => r.kind === 'audio'),
      video: refs.filter(r => r.kind === 'video')
    }
    const { slotByRefId } = computeSceneRefSlots(project, { refIds: f.refIds })
    const previewTitle = (f.title || '').trim() || `片场${nextIdx}`
    return `
      <section class="panel" style="border-color:var(--ice);margin-bottom:14px">
        <div class="studio-row-between" style="margin-bottom:10px">
          <div class="studio-row">
            <span class="badge ice">片场 ${nextIdx}</span>
            <strong style="font-size:14.5px">追加片场（直接保存并落盘提示词）</strong>
          </div>
          <button class="btn-micro" type="button" id="btn-scene-append-cancel">取消</button>
        </div>
        <div class="field-row-2">
          <div class="form-field">
            <label><span>片场标题</span><span class="mono">TITLE</span></label>
            <input class="input" id="append-scene-title" placeholder="例如：结尾（默认：片场 ${nextIdx}）" value="${esc(f.title)}">
          </div>
          <div class="field-row-3">
            <div class="form-field">
              <label><span>起始(s)</span></label>
              <input class="input mono" type="number" step="0.1" id="append-scene-start" value="${esc(f.startSec)}">
            </div>
            <div class="form-field">
              <label><span>结束(s)</span></label>
              <input class="input mono" type="number" step="0.1" id="append-scene-end" value="${esc(f.endSec)}">
            </div>
            <div class="form-field">
              <label><span>时长(s)</span></label>
              <input class="input mono" type="number" step="0.1" id="append-scene-dur" value="${esc(f.durationSec)}">
            </div>
          </div>
        </div>
        <div class="form-field" style="margin-top:10px">
          <label><span>视频提示词（选填；填写后自动落盘为 <span class="mono">文稿素材/提示词/片场${nextIdx}-${esc(previewTitle)}.txt</span>）</span><span class="mono">PROMPT</span></label>
          <textarea class="textarea" id="append-scene-prompt" style="min-height:110px" placeholder="可直接粘贴该片场（如片场4-结尾）的 视频提示词，支持 @图片1/@图片2/@图片3 引用…">${esc(f.prompt)}</textarea>
        </div>
        <div class="ref-pick-box" style="margin-top:10px">
          <strong style="font-size:12.5px">选择参考素材（按勾选顺序自动编号 @图片N / @音频N / @视频N）</strong>
          ${refs.length ? `
            <div class="ref-pick-groups" style="margin-top:8px">
              ${['image', 'audio', 'video'].map(k => {
                const arr = byKind[k]
                if (!arr.length) return ''
                return `
                  <div>
                    <div class="ref-pick-group-label">${kindLabel(k)}参考（${arr.length}）</div>
                    <div class="ref-pick-grid">
                      ${arr.map(r => {
                        const checked = f.refIds.includes(r.id)
                        const slot = slotByRefId.get(r.id)
                        const rel = getRefRelPath(r)
                        const thumb = k === 'image' && rel ? mediaUrl(project.id, rel) : ''
                        return `
                          <label class="ref-pick-chip${checked ? ' checked' : ''}">
                            <input type="checkbox" data-append-scene-ref="${esc(r.id)}" ${checked ? 'checked' : ''}>
                            ${thumb ? `<img class="ref-pick-thumb" src="${esc(thumb)}" alt="">` : ''}
                            ${slot ? `<span class="ref-slot-tag ${k}">${esc(slot.tag)}</span>` : ''}
                            <span>${esc(r.name || r.id)}</span>
                          </label>
                        `
                      }).join('')}
                    </div>
                  </div>
                `
              }).join('')}
            </div>
          ` : '<div class="studio-hint" style="margin-top:6px">项目暂无参考素材，可在「参考素材」面板上传后再挂载。</div>'}
        </div>
        <div class="studio-row" style="margin-top:12px;justify-content:flex-end;gap:8px">
          <button class="btn-outline btn-sm" type="button" id="btn-scene-append-cancel-2">取消</button>
          <button class="btn-primary btn-sm" type="button" id="btn-scene-append-submit" ${f.submitting ? 'disabled' : ''}>${f.submitting ? '追加保存中…' : `确认追加片场 ${nextIdx}`}</button>
        </div>
      </section>
    `
  }

  async function submitAppendScene() {
    const project = state.project
    const f = state.appendSceneForm
    if (!project || f.submitting) return
    f.submitting = true
    renderCurrentView()
    try {
      const payload = {
        id: project.id,
        title: f.title.trim() || undefined,
        prompt: f.prompt,
        refIds: f.refIds
      }
      if (f.startSec !== '' && Number.isFinite(Number(f.startSec))) payload.startSec = Number(f.startSec)
      if (f.endSec !== '' && Number.isFinite(Number(f.endSec))) payload.endSec = Number(f.endSec)
      if (f.durationSec !== '' && Number.isFinite(Number(f.durationSec))) payload.durationSec = Number(f.durationSec)
      const res = await api('/api/studio/project/scenes/append', payload)
      if (res.project) syncProjectToDrafts(res.project)
      if (res.scene?.id) state.selectedSceneId = res.scene.id
      f.open = false
      f.submitting = false
      syncChrome()
      renderCurrentView()
      toast(`已追加片场 ${res.scene?.index || ''}「${res.scene?.title || ''}」${res.scene?.promptFile ? ' · 提示词已落盘' : ''}`)
    } catch (err) {
      f.submitting = false
      renderCurrentView()
      toast('追加片场失败：' + err.message, 'error')
    }
  }

  function renderPromptsView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('提示词工坊')

    const scenes = project.scenes || []
    const active = getActiveScene(false)
    const promptJob = state.aiJobs.prompt

    let rightHtml = `
      <div class="panel empty-state" style="padding:44px">
        <h4>还没有片场可编写提示词</h4>
        <p>请先在「分镜工作台」拆出片场，或用 CSV 生成分镜。</p>
        <button class="btn-primary" type="button" data-nav="scenes">前往分镜工作台 →</button>
      </div>
    `

    if (active) {
      const val = getPromptValue(active)
      const dirty = isPromptDirty(active)
      const { ordered } = computeSceneRefSlots(project, active)
      const check = analyzePromptSelfCheck(val, project, active)

      rightHtml = `
        <section class="panel scene-editor-panel">
          <div class="studio-row-between" style="margin-bottom:12px">
            <div class="studio-row">
              <span class="badge lime">片场 ${esc(active.index)}</span>
              <h3 class="serif" style="margin:0;font-size:19px">${esc(active.title || '未命名片场')}</h3>
              ${promptStatusBadge(active)}
              ${dirty ? '<span class="studio-dirty-pill">未保存</span>' : ''}
            </div>
            <div class="studio-row">
              <div style="width:230px">
                ${renderAiPicker({ pickerId: 'prompt', value: state.aiPickers.prompt, allowFollowGlobal: true, labelPrefix: '提示词模型' })}
              </div>
              <button class="btn-ice btn-sm" type="button" id="btn-prompt-gen" ${promptJob?.running ? 'disabled' : ''}>
                ${promptJob?.running ? 'AI 生成中…' : (val.trim() ? 'AI 重写提示词' : 'AI 生成提示词')}
              </button>
            </div>
          </div>

          ${renderJobRunningBanner('prompt', `AI 正在编写片场 ${active.index} 的 视频提示词…`)}

          <div class="prompt-info-bar" style="margin-top:10px">
            <div class="studio-row-between">
              <span class="mono" style="font-size:11px;color:var(--text-dim)">已挂载参考槽位（点击一键插入光标处）</span>
              <button class="btn-micro" type="button" data-nav="scenes">修改本场参考 →</button>
            </div>
            <div class="slot-map-list">
              ${ordered.length ? ordered.map(it => `
                <button class="slot-map-pill" type="button" data-insert-slot="${esc(it.tag)}">
                  <span class="ref-slot-tag ${it.kind}">${esc(it.tag)}</span>
                  <span>${esc(it.ref.name || it.ref.id)}</span>
                  ${it.ref.note ? `<span class="slot-map-note">${esc(it.ref.note)}</span>` : ''}
                </button>
              `).join('') : '<span class="studio-hint">本场尚未挂载参考素材（可在分镜工作台或图片生成页挂载）。</span>'}
            </div>
          </div>

          ${!check.empty ? `
            <div class="selfcheck-bar ${check.warnings.length ? 'warn' : 'ok'}">
              ${check.warnings.length
                ? check.warnings.map(w => `<div>⚠ ${esc(w)}</div>`).join('')
                : '<div>✓ 引用编号自检通过：所有 @图片 / @音频 / @视频 均与当前片场参考一致</div>'}
            </div>
          ` : ''}

          <textarea class="prompt-editor" id="prompt-textarea" placeholder="点击上方「AI 生成提示词」或手动编写 视频提示词…">${esc(val)}</textarea>

          <div class="prompt-action-bar">
            <span class="mono" style="font-size:11px;color:var(--text-muted)">
              ${active.promptFile ? `文件：${esc(active.promptFile)}` : '保存后将写入 文稿素材/提示词/片场' + esc(active.index) + '.txt'} · ${val.length} 字
            </span>
            <div class="studio-row">
              <button class="btn-outline btn-sm" type="button" id="btn-prompt-copy">复制提示词</button>
              <button class="btn-primary btn-sm" type="button" id="btn-prompt-save" ${state.promptSaving ? 'disabled' : ''}>${state.promptSaving ? '保存中…' : '保存提示词'}</button>
              <button class="btn-ice btn-sm" type="button" data-nav="platform">去提交平台任务 →</button>
            </div>
          </div>

          <div class="prompt-adjust-row">
            <input class="input" id="prompt-adjust-input" placeholder="微调指令（例如：加强推镜速度、去掉字幕说明、把动作写得更夸张）" value="${esc(state.promptAdjustText)}">
            <button class="btn-outline btn-sm" type="button" id="btn-prompt-adjust" ${promptJob?.running ? 'disabled' : ''}>按指令重调 →</button>
          </div>
        </section>
      `
    }

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-nav="scenes">返回分镜</button>
          <button class="btn-primary btn-sm" type="button" data-nav="platform">平台任务 →</button>
        `)}
        ${renderCompactSkillStrip(project)}

        <div class="studio-split">
          <aside class="panel scene-rail">
            <div class="scene-rail-head">
              <strong style="font-size:13.5px">片场提示词 (${scenes.length})</strong>
            </div>
            ${scenes.length ? scenes.map((sc, idx) => `
              <button class="scene-item${active && sc.id === active.id ? ' active' : ''}" type="button" data-select-scene="${esc(sc.id)}">
                <div class="scene-item-top">
                  <span class="scene-num">SCENE ${String(sc.index || idx + 1).padStart(2, '0')}</span>
                  ${promptStatusBadge(sc)}
                </div>
                <div class="scene-item-title">${esc(sc.title || '未命名片场')}</div>
                <div class="scene-item-meta">
                  <span>${esc(sc.durationSec ?? 0)}s</span>
                  <span>${getPromptValue(sc).length} 字</span>
                </div>
              </button>
            `).join('') : '<div class="studio-hint" style="padding:10px">暂无片场</div>'}
          </aside>
          <div>${rightHtml}</div>
        </div>
      </div>
    `
  }

  function renderStickmanView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('火柴人参考')
    const scenes = project.scenes || []
    const ui = state.stickmanUi

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-nav="scenes">分镜工作台</button>
          <button class="btn-outline btn-sm" type="button" data-nav="artifacts">产出物查看</button>
        `)}

        <section class="panel studio-panel-pad">
          <div class="studio-row-between">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>STICKMAN POSE SEQUENCE</div>
              <h3 class="serif" style="margin:0;font-size:19px">批量生成火柴人动作分镜</h3>
              <div class="studio-hint">依据每场动作/台词/运镜关键词生成确定性 SVG 姿态序列（落盘 文稿素材/火柴人/）。点击任意帧可放大检视。</div>
            </div>
            <div class="studio-row">
              <label class="studio-row" style="gap:6px">
                <span class="mono" style="font-size:11px;color:var(--text-dim)">每场帧数</span>
                <select class="select" id="stickman-fps-select" style="width:92px">
                  ${[2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${n === ui.framesPerScene ? 'selected' : ''}>${n} 帧</option>`).join('')}
                </select>
              </label>
              <input class="input mono" id="stickman-seed-input" style="width:128px" placeholder="可选 Seed" value="${esc(ui.seed)}">
              <button class="btn-primary" type="button" data-stickman-gen="ALL" ${ui.generating || !scenes.length ? 'disabled' : ''}>
                ${ui.generating ? '批量生成中…' : `批量生成全部 (${scenes.length}场)`}
              </button>
            </div>
          </div>
        </section>

        ${!scenes.length ? `
          <div class="panel empty-state" style="padding:36px">
            <h4>项目尚无片场</h4>
            <p>请先在「分镜工作台」或「脚本建模 CSV」生成片场，再批量绘制火柴人动作参考。</p>
            <button class="btn-primary" type="button" data-nav="scenes">前往分镜工作台 →</button>
          </div>
        ` : scenes.map(sc => {
          const frames = project.stickman?.[sc.id] || []
          return `
            <section class="panel studio-panel-pad">
              <div class="studio-row-between">
                <div>
                  <div class="studio-row">
                    <span class="badge lime">片场 ${esc(sc.index)}</span>
                    <strong style="font-size:16px">${esc(sc.title || '未命名片场')}</strong>
                    <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(sc.timeStart ?? 0)}–${esc(sc.timeEnd ?? 0)}s · ${frames.length} 帧</span>
                  </div>
                  <div class="studio-muted" style="margin-top:4px">${esc(sc.summary || '—')}</div>
                </div>
                <div class="studio-row">
                  <button class="btn-ice btn-sm" type="button" data-stickman-gen="${esc(sc.id)}" ${ui.generating ? 'disabled' : ''}>${frames.length ? '重新生成本场' : '生成本场火柴人'}</button>
                  ${frames.length ? `<button class="btn-outline btn-sm" type="button" data-stickman-dl-all="${esc(sc.id)}">下载本场全部 (${frames.length})</button>` : ''}
                </div>
              </div>

              ${frames.length ? `
                <div class="stickman-grid" style="margin-top:14px">
                  ${frames.map(fr => {
                    const url = fr.viewUrl || mediaUrl(project.id, fr.relPath || fr.file)
                    const rKey = `${sc.id}:${fr.frame}`
                    return `
                      <div class="stickman-card">
                        <div class="stickman-stage" data-lightbox-url="${esc(url)}" data-lightbox-title="片场 ${esc(sc.index)} · 第 ${esc(fr.frame)} 帧" data-lightbox-meta="${esc(fr.action || fr.label || '')}">
                          <span class="stickman-frame-pill">帧 ${esc(fr.frame)}</span>
                          <img src="${esc(url)}" alt="火柴人帧 ${esc(fr.frame)}" loading="lazy">
                        </div>
                        <div class="stickman-body">
                          <div class="stickman-action" title="${esc(fr.action || fr.label || '')}">${esc(fr.label || fr.action || '动作帧')}</div>
                          <div class="studio-row-between" style="gap:4px">
                            <button class="btn-micro" type="button" data-stickman-redraw="${esc(sc.id)}:${esc(fr.frame)}" ${ui.redrawingKey === rKey ? 'disabled' : ''}>${ui.redrawingKey === rKey ? '重绘中…' : '随机重绘'}</button>
                            <a class="btn-micro" href="${esc(url)}" download="片场${esc(sc.index)}-帧${esc(fr.frame)}.svg" style="text-decoration:none">下载 SVG</a>
                          </div>
                        </div>
                      </div>
                    `
                  }).join('')}
                </div>
              ` : '<div class="studio-hint" style="margin-top:10px">该片场尚未生成火柴人帧。</div>'}
            </section>
          `
        }).join('')}
      </div>
    `
  }

  function renderImageGenView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('图片生成')

    const ui = state.imageUi
    const scenes = project.scenes || []
    const imgRefs = (project.refs || []).filter(r => r.kind === 'image')
    const channels = state.config.imageChannels || IMAGE_CHANNELS
    const curCh = ui.channel || channels[0]?.id || 'platform'
    const iModels = getImageModelsFor(curCh)
    const curModel = iModels.some(m => m.id === ui.modelId) ? ui.modelId : (iModels[0]?.id || '')
    const ratios = state.config.ratios || ['9:16', '16:9', '1:1']
    const imgJob = state.aiJobs.image
    const images = Array.isArray(project.images) ? project.images : []
    const targetScene = scenes.find(s => s.id === ui.sceneId) || null
    const targetSceneRefIds = new Set(getSceneRefIds(targetScene))

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-nav="scenes">分镜工作台</button>
          <button class="btn-outline btn-sm" type="button" data-nav="platform">参考库与任务</button>
        `)}

        ${renderJobRunningBanner('image', `正在通过 ${imageChannelLabel(curCh)} (${imageModelLabel(curCh, curModel)}) 生成参考图…`)}

        <div class="imggen-layout">

          <section class="panel studio-panel-pad">
            <div class="studio-eyebrow"><span class="kicker-dot"></span>REFERENCE IMAGE GENERATOR</div>
            <h3 class="serif" style="margin:0 0 14px;font-size:19px">生成片场参考图</h3>

            <div class="form-field">
              <label for="imggen-scene"><span>关联片场（可选，生成后自动加入该场参考）</span><span class="mono">SCENE</span></label>
              <div class="studio-row" style="flex-wrap:nowrap">
                <select class="select" id="imggen-scene" style="flex:1">
                  <option value="">— 不绑定特定片场（仅存入项目参考库） —</option>
                  ${scenes.map(s => `<option value="${esc(s.id)}" ${s.id === ui.sceneId ? 'selected' : ''}>片场 ${esc(s.index)} · ${esc(s.title || s.id)}</option>`).join('')}
                </select>
                <button class="btn-outline btn-sm" type="button" id="btn-imggen-fill-scene" ${!ui.sceneId ? 'disabled' : ''} style="flex-shrink:0">填入本场摘要</button>
              </div>
            </div>

            <div class="form-field" style="margin-top:12px">
              <label for="imggen-prompt"><span>生图提示词 (Prompt)</span><span class="mono">${ui.prompt.length} 字</span></label>
              <textarea class="textarea" id="imggen-prompt" style="min-height:130px" placeholder="描述需要生成的角色定妆、场景背景或道具特写画面…">${esc(ui.prompt)}</textarea>
            </div>

            <div class="form-field" style="margin-top:12px">
              <label><span>垫图 / 图生图参考（可选，勾选已有参考图）</span><span class="mono">已选 ${ui.refIds.length} 张</span></label>
              ${imgRefs.length ? `
                <div class="ref-pick-grid">
                  ${imgRefs.map(r => {
                    const checked = ui.refIds.includes(r.id)
                    const thumb = mediaUrl(project.id, getRefRelPath(r))
                    return `
                      <label class="ref-pick-chip${checked ? ' checked' : ''}">
                        <input type="checkbox" data-imggen-ref="${esc(r.id)}" ${checked ? 'checked' : ''}>
                        ${thumb ? `<img class="ref-pick-thumb" src="${esc(thumb)}" alt="">` : ''}
                        <span>${esc(r.name || r.id)}</span>
                      </label>
                    `
                  }).join('')}
                </div>
              ` : '<div class="studio-hint">当前项目暂无图片参考，将执行纯文生图。</div>'}
            </div>

            <div class="form-field" style="margin-top:12px">
              <label><span>图片生成渠道</span><span class="mono">CHANNEL</span></label>
              <div class="channel-radio-group">
                ${channels.map(ch => `
                  <label class="channel-radio-card${ch.id === curCh ? ' active' : ''}" data-channel-card="imggen:${esc(ch.id)}">
                    <input type="radio" name="imggen-ch" value="${esc(ch.id)}" ${ch.id === curCh ? 'checked' : ''}>
                    <span class="channel-radio-title">${esc(ch.label)}</span>
                    <span class="channel-radio-desc">${esc(ch.desc || '')}</span>
                  </label>
                `).join('')}
              </div>
            </div>

            <div class="field-row-2" style="margin-top:10px">
              <div class="form-field">
                <label for="imggen-model"><span>图片模型</span><span class="mono">MODEL</span></label>
                <select class="select" id="imggen-model" data-spec-field="imggen:modelId">
                  ${iModels.map(m => `<option value="${esc(m.id)}" ${m.id === curModel ? 'selected' : ''}>${esc(m.label || m.id)}</option>`).join('')}
                </select>
              </div>
              <div class="form-field">
                <label for="imggen-aspect"><span>输出画幅</span><span class="mono">ASPECT</span></label>
                <select class="select" id="imggen-aspect" data-spec-field="imggen:aspect">
                  ${ratios.map(r => `<option value="${esc(r)}" ${r === ui.aspect ? 'selected' : ''}>${esc(r)}</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="form-field" style="margin-top:10px">
              <label for="imggen-note"><span>参考图备注（可选）</span></label>
              <input class="input" id="imggen-note" placeholder="例如：女主正面特写锁脸图" value="${esc(ui.note)}">
            </div>

            <div class="studio-row-between" style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border)">
              <button class="btn-outline btn-sm" type="button" id="btn-imggen-save-default" ${ui.savingDefault ? 'disabled' : ''}>设为项目默认渠道/模型</button>
              <button class="btn-primary" type="button" id="btn-imggen-run" ${imgJob?.running ? 'disabled' : ''}>
                ${imgJob?.running ? '生成中…' : '开始生成图片 →'}
              </button>
            </div>
          </section>

          <section class="panel studio-panel-pad">
            <div class="studio-row-between" style="margin-bottom:14px">
              <div>
                <div class="studio-eyebrow"><span class="kicker-dot"></span>GENERATED GALLERY (${images.length})</div>
                <h3 class="serif" style="margin:0;font-size:19px">项目生成图片</h3>
                <div class="studio-hint">生成图片自动落盘至 图片素材/生成/ 并加入项目参考库。</div>
              </div>
              <span class="badge ice">${esc(imageChannelLabel(curCh))} · ${esc(imageModelLabel(curCh, curModel))}</span>
            </div>

            ${images.length ? `
              <div class="gen-img-grid">
                ${[...images].reverse().map(img => {
                  const url = img.url || mediaUrl(project.id, img.relPath || img.file)
                  const matchingRef = (project.refs || []).find(r => getRefRelPath(r) === (img.relPath || img.file) || r.id === img.refId)
                  const alreadyInTarget = targetScene && matchingRef && targetSceneRefIds.has(matchingRef.id)
                  return `
                    <article class="gen-img-card">
                      <div class="gen-img-thumb" data-lightbox-url="${esc(url)}" data-lightbox-title="${esc(img.note || img.id || '生成图片')}" data-lightbox-meta="${esc(img.prompt || '')}">
                        <img src="${esc(url)}" alt="${esc(img.note || '生成图')}" loading="lazy">
                      </div>
                      <div class="gen-img-body">
                        <div class="studio-row" style="gap:5px">
                          <span class="badge ice">${esc(imageChannelLabel(img.channel))}</span>
                          <span class="badge">${esc(imageModelLabel(img.channel, img.modelId))}</span>
                        </div>
                        <div class="gen-img-prompt" title="${esc(img.prompt || '')}">${esc(img.prompt || img.note || '—')}</div>
                        <div class="studio-row-between" style="margin-top:auto;padding-top:6px;border-top:1px solid var(--border)">
                          <a class="btn-micro" href="${esc(url)}" target="_blank" rel="noopener" style="text-decoration:none">原图 ↗</a>
                          ${targetScene && matchingRef ? (
                            alreadyInTarget
                              ? '<span class="badge lime">已挂载本场</span>'
                              : `<button class="btn-micro" type="button" data-mount-ref="${esc(matchingRef.id)}" data-mount-scene="${esc(targetScene.id)}">设为片场${esc(targetScene.index)}参考</button>`
                          ) : '<span class="mono" style="font-size:10.5px;color:var(--text-muted)">' + esc(fmtLocal(img.createdAt)) + '</span>'}
                        </div>
                      </div>
                    </article>
                  `
                }).join('')}
              </div>
            ` : `
              <div class="empty-state" style="padding:36px">
                <h4>还没有 AI 生成的图片</h4>
                <p>请先配置图像服务，再输入提示词生成参考图。</p>
              </div>
            `}
          </section>
        </div>
      </div>
    `
  }

  function renderPlatformView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('平台任务')

    const scenes = project.scenes || []
    const active = getActiveScene(false)
    const refs = project.refs || []
    const tasks = [...(project.tasks || [])].sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0))
    const { slotByRefId } = active ? computeSceneRefSlots(project, active) : { slotByRefId: new Map() }
    const activeRefIds = new Set(getSceneRefIds(active))
    const u = state.refUpload

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-nav="image">AI 生成参考图</button>
          <button class="btn-outline btn-sm" type="button" data-nav="prompts">提示词工坊</button>
        `)}

        <section class="panel submit-panel">
          <div class="platform-top-bar">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>SUBMIT TO VIDEO PLATFORM</div>
              <h3 class="serif" style="margin:0;font-size:19px">提交片场视频生成任务</h3>
            </div>
            <div class="studio-row">
              <select class="select" id="platform-scene-select" style="min-width:240px">
                ${scenes.length
                  ? scenes.map(s => `<option value="${esc(s.id)}" ${active && s.id === active.id ? 'selected' : ''}>片场 ${esc(s.index)} · ${esc(s.title || s.id)} (${esc(s.durationSec || 0)}s)</option>`).join('')
                  : '<option value="">请先在分镜工作台拆分片场</option>'}
              </select>
              <button class="btn-primary" type="button" id="btn-platform-submit" ${state.taskSubmitting || !active ? 'disabled' : ''}>
                ${state.taskSubmitting ? '提交中…' : '上传参考并提交生成 →'}
              </button>
            </div>
          </div>
          ${active ? `
            <div class="studio-row" style="margin-top:10px;gap:8px">
              <span class="badge">${esc(videoModelLabel(project.spec?.modelId))}</span>
              <span class="badge">${esc(project.spec?.aspect || '9:16')} · ${esc(project.spec?.resolution || '720p')}</span>
              <span class="badge ice">本场时长：${esc(active.durationSec || 0)}s</span>
              ${promptStatusBadge(active)}
              <span class="studio-hint">${getScenePromptText(active).trim() ? `提示词 ${getScenePromptText(active).trim().length} 字` : '⚠ 本场尚无提示词'}</span>
            </div>
          ` : ''}
        </section>

        <section class="panel studio-panel-pad">
          <div class="studio-row-between">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>REFERENCE ASSETS (${refs.length})</div>
              <h3 class="serif" style="margin:0;font-size:18px">项目参考素材库</h3>
            </div>
            <span class="studio-hint">${active ? `当前片场：片场 ${esc(active.index)}（点击卡片开关挂载）` : ''}</span>
          </div>

          ${refs.length ? `
            <div class="ref-grid">
              ${refs.map(r => {
                const mounted = activeRefIds.has(r.id)
                const slot = slotByRefId.get(r.id)
                const rel = getRefRelPath(r)
                const url = rel ? mediaUrl(project.id, rel) : (r.url || '')
                return `
                  <article class="ref-card${mounted ? ' mounted' : ''}">
                    <div class="ref-thumb-wrap" ${r.kind === 'image' && url ? `data-lightbox-url="${esc(url)}" data-lightbox-title="${esc(r.name || r.id)}" data-lightbox-meta="${esc(r.note || '')}"` : ''}>
                      ${slot ? `<span class="ref-slot-tag ${r.kind} ref-corner-slot">${esc(slot.tag)}</span>` : ''}
                      <span class="badge ref-corner-kind">${esc(kindLabel(r.kind))}</span>
                      ${r.kind === 'image' && url ? `<img src="${esc(url)}" alt="${esc(r.name || '')}" loading="lazy">`
                        : r.kind === 'video' && url ? `<video src="${esc(url)}" muted preload="metadata"></video>`
                        : `<div class="ref-audio-placeholder"><span class="mono">AUDIO</span>${url ? `<audio controls src="${esc(url)}"></audio>` : ''}</div>`}
                    </div>
                    <div class="ref-card-body">
                      <div class="studio-row-between">
                        <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.name)}">${esc(r.name || r.id)}</strong>
                        ${r.url ? '<span class="badge lime">已上云</span>' : '<span class="badge">本地</span>'}
                      </div>
                      <div class="ref-note-row">
                        <input class="input" data-ref-note-input="${esc(r.id)}" placeholder="备注说明…" value="${esc(r.note || '')}">
                        <button class="btn-micro" type="button" data-ref-note-save="${esc(r.id)}">存</button>
                      </div>
                      <div class="studio-row-between" style="margin-top:auto">
                        ${active ? `<button class="btn-micro" type="button" data-ref-toggle-mount="${esc(r.id)}">${mounted ? '取消挂载' : '挂载本场'}</button>` : '<span></span>'}
                        <button class="btn-micro danger" type="button" data-ref-remove="${esc(r.id)}">删除</button>
                      </div>
                    </div>
                  </article>
                `
              }).join('')}
            </div>
          ` : '<div class="studio-hint" style="margin-top:10px">暂无参考素材，可通过下方表单上传或去「图片生成」页直接生成。</div>'}

          <div class="ref-add-panel">
            <div class="mono" style="font-size:11px;color:var(--lime)">＋ 上传新参考素材（图片 / 音频 / 视频，≤ 30MB）</div>
            <div class="ref-add-grid">
              <div class="form-field">
                <label><span>选择文件</span></label>
                <input class="input" type="file" id="ref-upload-file" accept="image/*,audio/*,video/*">
              </div>
              <div class="form-field">
                <label><span>类型</span></label>
                <select class="select" id="ref-upload-kind">
                  <option value="image" ${u.kind === 'image' ? 'selected' : ''}>图片</option>
                  <option value="audio" ${u.kind === 'audio' ? 'selected' : ''}>音频</option>
                  <option value="video" ${u.kind === 'video' ? 'selected' : ''}>视频</option>
                </select>
              </div>
              <div class="form-field">
                <label><span>素材名称</span></label>
                <input class="input" id="ref-upload-name" placeholder="自动取文件名" value="${esc(u.name)}">
              </div>
              <div class="form-field">
                <label><span>用途备注</span></label>
                <input class="input" id="ref-upload-note" placeholder="如：女主正面锁脸" value="${esc(u.note)}">
              </div>
              <button class="btn-primary btn-sm" type="button" id="btn-ref-upload" ${u.uploading || !u.dataBase64 ? 'disabled' : ''}>${u.uploading ? '上传中…' : '导入素材'}</button>
            </div>
          </div>
        </section>

        <section class="panel studio-panel-pad">
          <div class="studio-row-between">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>PLATFORM TASKS (${tasks.length})</div>
              <h3 class="serif" style="margin:0;font-size:18px">视频生成任务队列</h3>
            </div>
            <button class="btn-outline btn-sm" type="button" id="btn-tasks-refresh">刷新状态</button>
          </div>

          <div class="task-list">
            ${tasks.length ? tasks.map(t => {
              const stCls = t.status === 'completed' ? 'lime' : t.status === 'failed' ? 'rose' : 'ice'
              const videoUrl = t.resultFile ? mediaUrl(project.id, t.resultFile) : (t.resultUrl || t.remoteUrl || '')
              const absPath = t.resultFile ? joinProjectPath(project.dirPath, t.resultFile) : ''
              return `
                <article class="task-card status-${esc(t.status || 'queued')}">
                  <div class="studio-row-between">
                    <div class="studio-row">
                      ${ACTIVE_TASK_STATUSES.has(t.status) ? '<span class="pulse-dot ice"></span>' : ''}
                      <span class="badge ${stCls}">${esc(t.status)}</span>
                      <strong>${esc(t.sceneTitle || t.sceneId || t.id)}</strong>
                      <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(t.id)}</span>
                    </div>
                    <div class="studio-row">
                      <span class="badge">${esc(videoModelLabel(t.modelId))}</span>
                      <span class="badge">${esc(t.ratio || '')} · ${esc(t.resolution || '')} · ${esc(t.duration || '')}s</span>
                      <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(fmtLocal(t.submittedAt))}</span>
                    </div>
                  </div>
                  ${t.error ? `<div class="dryrun-alert blocker">错误：${esc(t.error)}</div>` : ''}
                  ${Array.isArray(t.log) && t.log.length ? `<div class="task-log-box">${esc(t.log.slice(-5).join('\n'))}</div>` : ''}
                  ${videoUrl ? `
                    <div class="task-result-wrap">
                      <video class="task-video" controls preload="metadata" src="${esc(videoUrl)}"></video>
                      <div class="studio-stack" style="gap:8px">
                        <div class="mono" style="font-size:11.5px;color:var(--lime)">成片已取回</div>
                        ${absPath ? `<div class="mono-path">${esc(absPath)}</div>` : ''}
                        <div class="studio-row">
                          <a class="btn-outline btn-sm" href="${esc(videoUrl)}" target="_blank" rel="noopener">新窗口打开 ↗</a>
                          ${absPath ? `<button class="btn-outline btn-sm" type="button" data-copy-text="${esc(absPath)}" data-copy-label="成片路径">复制绝对路径</button>` : ''}
                        </div>
                      </div>
                    </div>
                  ` : ''}
                </article>
              `
            }).join('') : '<div class="studio-hint">尚未提交平台视频生成任务。</div>'}
          </div>
        </section>
      </div>
    `
  }

  async function loadProjectMusic(id) {
    if (!id) return
    try {
      const res = await api('/api/studio/project/music?id=' + encodeURIComponent(id))
      state.musicData = { loadedFor: id, data: res }
      const mm = res?.music || {}
      const ui = state.musicUi
      if (ui.loadedFor !== id) {
        ui.loadedFor = id
        Object.assign(ui, { filePath: '', title: '', artist: '', sourceUrl: '', clipRange: '' })
        ui.mode = mm.mode || 'original'
        ui.notes = mm.config?.notes || ''
        ui.theme = mm.config?.theme || ''
        ui.query = mm.config?.query || ''
      } else if (mm.mode) {
        ui.mode = mm.mode
      }
    } catch (err) {
      toast('加载配乐数据失败：' + err.message, 'error')
    }
  }

  function renderMusicView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('配乐工坊')
    const loaded = state.musicData.loadedFor === project.id ? state.musicData.data : null
    if (!loaded) return `<div class="loading-shell"><div class="loading-bar"></div><p class="mono">正在读取配乐配置…</p></div>`
    const m = loaded.music || {}
    const opts = loaded.options || {}
    const modes = (opts.modes || []).filter(x => ['original', 'external', 'theme'].includes(x.id))
    const ui = state.musicUi
    const mode = modes.find(x => x.id === (ui.mode || m.mode))?.id || modes[0]?.id || 'original'
    const cfg = m.config || {}
    const banner = (key, label) => renderJobRunningBanner(key, label)

    const result = m.result
    const resultCard = result ? `
      <div class="panel studio-panel-pad" style="margin-top:14px">
        <div class="studio-row-between">
          <div>
            <div class="studio-eyebrow"><span class="kicker-dot"></span>SELECTED TRACK</div>
            <h3 class="serif" style="margin:4px 0 0;font-size:18px">已选配乐 · ${esc(result.title || '未命名')}</h3>
          </div>
          <span class="tag lime">${esc(m.mode === 'original' ? '原版 / 现成配乐' : m.mode === 'theme' ? '专项配乐' : '本地配乐')}</span>
        </div>
        <audio controls preload="metadata" src="${esc(result.url)}" style="width:100%;margin-top:12px"></audio>
        <div class="studio-muted" style="margin-top:8px;font-size:12.5px">
          ${esc(result.artist || '未知作者')} · ${result.durationSec ? Number(result.durationSec).toFixed(1) + 's' : '时长未知'} · ${esc(result.source || '')}<br>
          ${(result.note || result.sourceUrl) ? '来源：' + esc(result.note || result.sourceUrl) + ' · ' : ''}${result.clipRange ? '截取：' + esc(result.clipRange) + ' · ' : ''}${result.license ? '授权：' + esc(result.license) + ' · ' : ''}文件：${esc(result.file || result.relPath || '')}
        </div>
        ${(m.alternatives && m.alternatives.length) ? `<div style="margin-top:10px"><div class="mono" style="font-size:11px;color:var(--muted)">同批另一首</div>${m.alternatives.map(a => `<div class="studio-row" style="margin-top:6px"><audio controls preload="none" src="${esc(a.url)}" style="flex:1;height:32px"></audio><span class="studio-muted" style="font-size:12px">${esc(a.title || '')}</span></div>`).join('')}</div>` : ''}
      </div>` : ''

    let body = ''
    if (mode === 'original') {
      body = `
        <section class="panel studio-panel-pad" style="border-color:rgba(198,255,74,0.35)">
          <div class="studio-eyebrow" style="color:var(--lime)"><span class="kicker-dot"></span>ORIGINAL / EXISTING AUDIO FIRST · 优先使用原版或现成配乐</div>
          <h3 class="serif" style="margin:0 0 6px;font-size:18px">原版 / 现成配乐导入</h3>
          <p class="studio-muted" style="margin:0 0 14px">导入有使用授权的音频，记录来源与截取区间。</p>
          <div class="field-row-2">
            <div class="form-field">
              <label><span>曲名</span></label>
              <input class="input" id="music-orig-title" placeholder="音频标题" value="${esc(ui.title || cfg.title || project.scriptSource?.audio?.title || '')}">
            </div>
            <div class="form-field">
              <label><span>艺人 / 演唱</span></label>
              <input class="input" id="music-orig-artist" placeholder="创作者或来源" value="${esc(ui.artist || cfg.artist || project.scriptSource?.audio?.artist || '')}">
            </div>
          </div>
          <div class="field-row-2" style="margin-top:10px">
            <div class="form-field">
              <label><span>来源备注</span></label>
              <input class="input" id="music-orig-source" placeholder="记录授权或出处" value="${esc(ui.sourceUrl || result?.note || cfg.sourceUrl || project.scriptSource?.audio?.sourceUrl || '')}">
            </div>
            <div class="form-field">
              <label><span>截取区间 / 响度备注</span></label>
              <input class="input" id="music-orig-range" placeholder="输入起止时间" value="${esc(ui.clipRange || cfg.clipRange || '')}">
            </div>
          </div>
          <div class="studio-row" style="margin-top:12px;flex-wrap:wrap">
            <input class="input mono" id="music-local-path" placeholder="曲库内的相对路径" value="${esc(ui.filePath || '')}" style="flex:1;min-width:260px">
            <button class="btn-primary" type="button" id="btn-music-local">导入本地音频 →</button>
          </div>
          <div class="studio-row" style="margin-top:10px;flex-wrap:wrap">
            <input type="file" id="music-orig-upload-input" accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac" class="input" style="flex:1;min-width:220px">
            <button class="btn-outline" type="button" id="btn-music-orig-upload">或上传本地音频</button>
            <span class="studio-muted" style="font-size:12px">≤ 45MB · 自动归档至 音频素材/配乐/</span>
          </div>
        </section>`
    } else if (mode === 'external') {
      const results = Array.isArray(m.searchResults) ? m.searchResults : []
      const meta = m.searchMeta || null
      body = `
        ${banner('musicSearch', '正在检索本地曲库…')}
        <section class="panel studio-panel-pad">
          <div class="studio-eyebrow"><span class="kicker-dot"></span>LOCAL SOUNDTRACK</div>
          <h3 class="serif" style="margin:0 0 6px;font-size:18px">本地曲库 · 检索与上传</h3>
          <p class="studio-muted" style="margin:0 0 14px">按文件名和子目录检索，可用空格分隔多个关键词。${opts.external?.note ? '（' + esc(opts.external.provider || '') + '：' + esc(opts.external.note) + '）' : ''}</p>
          <div class="studio-row" style="flex-wrap:wrap">
            <input class="input" id="music-search-input" placeholder="文件名或子目录，可留空" value="${esc(ui.query || '')}" style="flex:1;min-width:260px">
            <button class="btn-primary" type="button" id="btn-music-search">检索本地曲库</button>
          </div>
          ${meta && meta.keywords?.length ? `<div class="studio-muted" style="margin-top:10px;font-size:12px">检索词：${meta.keywords.map(k => `<span class="tag">${esc(k)}</span>`).join(' ')}${meta.style ? ' · 风格：' + esc(meta.style) : ''}${meta.mood ? ' · 情绪：' + esc(meta.mood) : ''}</div>` : ''}
          ${results.length ? `<div style="margin-top:14px;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px">
            ${results.map(c => `<div class="panel" style="padding:12px">
              <div class="studio-row-between" style="align-items:flex-start;gap:8px"><strong style="font-size:13.5px">${esc(c.title || c.identifier)}</strong><span class="tag">${esc(c.year || '—')}</span></div>
              <div class="studio-muted" style="font-size:12px;margin-top:4px">${esc(c.creator || '未知作者')} · ${Number(c.downloads || 0).toLocaleString()} 下载 · 来自 ${esc(c.keyword || 'search')}</div>
              <div class="studio-row" style="margin-top:8px">
                <button class="btn-primary btn-sm" type="button" data-music-pick="${esc(c.identifier)}" data-music-title="${esc(c.title || '')}" data-music-artist="${esc(c.creator || '')}">选用这首</button>
              </div>
            </div>`).join('')}
          </div>` : `<div class="studio-muted" style="margin-top:14px;font-size:12.5px">还没有候选。点「检索本地曲库」查找音频。</div>`}
          <div class="studio-row" style="margin-top:10px;flex-wrap:wrap">
            <input type="file" id="music-upload-input" accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac" class="input" style="flex:1;min-width:220px">
            <button class="btn-outline" type="button" id="btn-music-upload">上传本地音频</button>
            <span class="studio-muted" style="font-size:12px">≤ 45MB</span>
          </div>
        </section>`
    } else if (mode === 'theme') {
      const ta = m.themeAnalysisData
      body = `
        ${banner('musicTheme', 'AI 正在分析主题曲并生成画面映射…')}
        <section class="panel studio-panel-pad">
          <div class="studio-eyebrow"><span class="kicker-dot"></span>THEME-DRIVEN SCORE</div>
          <h3 class="serif" style="margin:0 0 6px;font-size:18px">专项配乐 · 让画面跟着主题曲走</h3>
          <p class="studio-muted" style="margin:0 0 14px">输入主题曲或主题，让 AI 根据情绪和节拍提供画面建议。</p>
          <div class="studio-row" style="flex-wrap:wrap">
            <input class="input" id="music-theme-input" placeholder="输入主题曲或主题" value="${esc(ui.theme || cfg.theme || '')}" style="flex:1;min-width:260px">
            <button class="btn-primary" type="button" id="btn-music-theme">AI 生成主题分析</button>
          </div>
          ${m.themeAnalysis ? `<div class="panel" style="margin-top:14px;padding:14px">
            <div class="studio-row-between"><strong style="font-size:13.5px">主题分析结果</strong><span class="tag ice">已写入 文稿素材/配乐主题.md</span></div>
            ${ta ? `<div class="studio-muted" style="margin-top:8px;font-size:12.5px">情绪：${esc((ta.mood || []).join(' / ') || '—')} · 母题：${esc(ta.motif || '—')}</div>
            ${ta.visualTheme ? `<div style="margin-top:8px;font-size:13.5px"><strong>画面主题：</strong>${esc(ta.visualTheme)}</div>` : ''}
            ${Array.isArray(ta.sceneMap) && ta.sceneMap.length ? `<ul style="margin:8px 0 0 18px;font-size:12.5px;line-height:1.7">${ta.sceneMap.map(x => `<li>第 ${esc(x.sceneIndex ?? '?')} 场「${esc(x.sceneTitle || '')}」· 音乐段：${esc(x.useMusicPart || '—')} · 画面：${esc(x.visualAdjust || '—')}</li>`).join('')}</ul>` : ''}
            ${Array.isArray(ta.keywords) && ta.keywords.length ? `<div class="studio-row" style="margin-top:10px;flex-wrap:wrap">${ta.keywords.map(k => `<button class="btn-outline btn-sm" type="button" data-music-theme-kw="${esc(k)}">用「${esc(k)}」找外部曲</button>`).join('')}</div>` : ''}
            <details style="margin-top:10px"><summary class="studio-muted" style="cursor:pointer;font-size:12px">展开完整分析 Markdown</summary><pre style="white-space:pre-wrap;font-size:12px;line-height:1.6;margin-top:8px">${esc(m.themeAnalysis)}</pre></details>` : `<pre style="white-space:pre-wrap;font-size:12.5px;line-height:1.65;margin-top:12px">${esc(m.themeAnalysis)}</pre>`}
          </div>` : ''}
        </section>
        <section class="panel studio-panel-pad" style="margin-top:14px">
          <div class="studio-row-between">
            <div><strong style="font-size:14px">配套音源（可选）</strong><div class="studio-muted" style="font-size:12px;margin-top:4px">可在曲库中选用配套音源。没有选定音源时只保存主题分析，不阻塞后续流程。</div></div>
            <button class="btn-outline btn-sm" type="button" data-music-mode="external">去本地配乐找曲 →</button>
          </div>
        </section>`
    }

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-nav="artifacts">产出物</button>
        `)}
        <section class="panel studio-panel-pad">
          <div class="studio-eyebrow"><span class="kicker-dot"></span>MAKE 11 · SCORE & SOUNDTRACK</div>
          <h2 class="serif" style="margin:4px 0 6px;font-size:24px">配乐工坊</h2>
          <p class="studio-muted" style="margin:0 0 14px">可导入自己的配乐。其他方式取决于后端提供的服务。</p>
          <div class="studio-row" style="flex-wrap:wrap">
            ${modes.map(x => `<button class="btn-${mode === x.id ? 'primary' : 'outline'} btn-sm" type="button" data-music-mode="${esc(x.id)}">${esc(x.label)}</button>`).join('')}
          </div>
          <div class="studio-muted" style="margin-top:8px;font-size:12px">${esc((modes.find(x => x.id === mode) || {}).desc || '')}</div>
        </section>
        ${resultCard}
        <div style="margin-top:14px">${body}</div>
      </div>`
  }

  function bindMusicEvents() {
    const root = $('#view-root')
    if (!root) return

    const startMusicJob = async (key, path, body, okText) => {
      try {
        const res = await api(path, { id: state.projectId, ...body })
        if (!res?.jobId) throw Error('后端没有返回任务 ID')
        toast('任务已提交，后台运行中…', 'info')
        startAiPoll(key, res.jobId, {
          projectId: state.projectId,
          onDone: async () => {
            await loadProjectMusic(state.projectId)
            syncChrome()
            renderCurrentView()
            toast(okText)
          },
          onFail: async errMsg => {
            await loadProjectMusic(state.projectId).catch(() => {})
            renderCurrentView()
            toast('配乐任务失败：' + errMsg, 'error')
          }
        })
      } catch (err) {
        toast('提交失败：' + err.message, 'error')
      }
    }

    root.addEventListener('click', async e => {
      const t = e.target
      if (!(t instanceof Element)) return

      const modeBtn = t.closest('[data-music-mode]')
      if (modeBtn) {
        const mode = modeBtn.getAttribute('data-music-mode')
        state.musicUi.mode = mode
        try {
          const config = {}
          if (state.musicUi.query) config.query = state.musicUi.query
          if (state.musicUi.theme) config.theme = state.musicUi.theme
          await api('/api/studio/project/music/config', { id: state.projectId, mode, config })
          await loadProjectMusic(state.projectId)
        } catch (err) { toast('切换配乐模式失败：' + err.message, 'error') }
        syncChrome()
        renderCurrentView()
        return
      }

      if (t.closest('#btn-music-search')) {
        state.musicUi.query = $('#music-search-input')?.value || ''
        await startMusicJob('musicSearch', '/api/studio/project/music/search', { query: state.musicUi.query, notes: state.musicUi.notes || '' }, '配乐检索完成，已列出候选')
        return
      }

      const pickBtn = t.closest('[data-music-pick]')
      if (pickBtn) {
        const identifier = pickBtn.getAttribute('data-music-pick')
        try {
          toast('正在导入配乐…', 'info')
          await api('/api/studio/project/music/pick', {
            id: state.projectId,
            identifier,
            title: pickBtn.getAttribute('data-music-title') || '',
            artist: pickBtn.getAttribute('data-music-artist') || ''
          }, { timeoutMs: 200000 })
          await loadProjectMusic(state.projectId)
          syncChrome()
          renderCurrentView()
          toast('已选用本地配乐')
        } catch (err) { toast('选用失败：' + err.message, 'error') }
        return
      }

      if (t.closest('#btn-music-local')) {
        const filePath = ($('#music-local-path')?.value || '').trim()
        const title = ($('#music-orig-title')?.value || '').trim()
        const artist = ($('#music-orig-artist')?.value || '').trim()
        const sourceUrl = ($('#music-orig-source')?.value || '').trim()
        const clipRange = ($('#music-orig-range')?.value || '').trim()
        Object.assign(state.musicUi, { filePath, title, artist, sourceUrl, clipRange })
        if (!filePath) { toast('请先填写音频在曲库内的相对路径', 'error'); return }
        try {
          toast('正在导入原版/现成音频…', 'info')
          await api('/api/studio/project/music/local', { id: state.projectId, filePath, title, artist, note: sourceUrl, clipRange, sourceKind: 'original' }, { timeoutMs: 200000 })
          await loadProjectMusic(state.projectId)
          syncChrome()
          renderCurrentView()
          toast('已导入原版/现成配乐')
        } catch (err) { toast('导入失败：' + err.message, 'error') }
        return
      }

      if (t.closest('#btn-music-orig-upload')) {
        const inp = $('#music-orig-upload-input')
        const file = inp?.files?.[0]
        if (!file) { toast('请先选择一个音频文件', 'error'); return }
        if (file.size > 45 * 1024 * 1024) { toast('音频超过 45MB 上限', 'error'); return }
        const title = ($('#music-orig-title')?.value || '').trim()
        const artist = ($('#music-orig-artist')?.value || '').trim()
        const sourceUrl = ($('#music-orig-source')?.value || '').trim()
        const clipRange = ($('#music-orig-range')?.value || '').trim()
        Object.assign(state.musicUi, { title, artist, sourceUrl, clipRange })
        try {
          toast('正在上传原版/现成音频…', 'info')
          const dataBase64 = await new Promise((resolve, reject) => {
            const r = new FileReader()
            r.onload = () => resolve(String(r.result || ''))
            r.onerror = () => reject(new Error('读取文件失败'))
            r.readAsDataURL(file)
          })
          await api('/api/studio/project/music/upload', { id: state.projectId, mode: 'original', sourceKind: 'original', filename: file.name, dataBase64, title, artist, note: sourceUrl, clipRange }, { timeoutMs: 200000 })
          await loadProjectMusic(state.projectId)
          syncChrome()
          renderCurrentView()
          toast('已上传并采用原版/现成配乐')
        } catch (err) { toast('上传失败：' + err.message, 'error') }
        return
      }

      if (t.closest('#btn-music-upload')) {
        const inp = $('#music-upload-input')
        const file = inp?.files?.[0]
        if (!file) { toast('请先选择一个音频文件', 'error'); return }
        if (file.size > 45 * 1024 * 1024) { toast('音频超过 45MB 上限', 'error'); return }
        try {
          toast('正在上传音频…', 'info')
          const dataBase64 = await new Promise((resolve, reject) => {
            const r = new FileReader()
            r.onload = () => resolve(String(r.result || ''))
            r.onerror = () => reject(new Error('读取文件失败'))
            r.readAsDataURL(file)
          })
          await api('/api/studio/project/music/upload', { id: state.projectId, filename: file.name, dataBase64 }, { timeoutMs: 200000 })
          await loadProjectMusic(state.projectId)
          syncChrome()
          renderCurrentView()
          toast('已上传并采用本地配乐')
        } catch (err) { toast('上传失败：' + err.message, 'error') }
        return
      }

      if (t.closest('#btn-music-theme')) {
        state.musicUi.theme = $('#music-theme-input')?.value || ''
        if (!state.musicUi.theme.trim()) { toast('请先填写主题曲 / 主题', 'error'); return }
        await startMusicJob('musicTheme', '/api/studio/project/music/theme', { theme: state.musicUi.theme.trim(), notes: state.musicUi.notes || '' }, '主题分析已生成')
        return
      }

      const kwBtn = t.closest('[data-music-theme-kw]')
      if (kwBtn) {
        state.musicUi.query = kwBtn.getAttribute('data-music-theme-kw') || ''
        state.musicUi.mode = 'external'
        try {
          await api('/api/studio/project/music/config', { id: state.projectId, mode: 'external', config: { query: state.musicUi.query } })
        } catch {}
        await startMusicJob('musicSearch', '/api/studio/project/music/search', { query: state.musicUi.query }, '已按主题关键词检索本地曲目')
        return
      }

    })

    root.addEventListener('input', e => {
      const t = e.target
      if (!(t instanceof Element)) return
      if (t.id === 'music-search-input') state.musicUi.query = t.value
      else if (t.id === 'music-theme-input') state.musicUi.theme = t.value
    })
  }

  function renderArtifactItem(project, groupId, item) {
    const rel = item.relPath || item.file || ''
    const url = item.url || item.resultUrl || (rel ? mediaUrl(project.id, rel) : '')
    const kind = item.kind || ''
    const isSvg = kind === 'svg' || groupId === 'stickman' || /\.svg(\?|$)/i.test(url)
    const isImg = isSvg || kind === 'image' || (kind === 'ref' && /\.(png|jpe?g|webp|gif|avif|svg)(\?|$)/i.test(url || rel))
    const isVideo = kind === 'video' || groupId === 'videos' || /\.(mp4|webm|mov)(\?|$)/i.test(url || rel)
    const isAudio = /\.(mp3|wav|m4a|ogg|aac)(\?|$)/i.test(url || rel)

    const snippet = item.snippet ? String(item.snippet).slice(0, groupId === 'script' ? 600 : 320) : ''

    return `
      <article class="art-item-card">
        <div class="studio-row-between">
          <strong style="font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(item.label || rel)}">${esc(item.label || rel || '产出项')}</strong>
          ${item.status ? `<span class="badge ${item.status === 'completed' || item.status === 'ready' || item.status === 'pass' ? 'lime' : item.status === 'failed' || item.status === 'reject' ? 'rose' : 'ice'}">${esc(item.status)}</span>` : (kind ? `<span class="badge">${esc(kind)}</span>` : '')}
        </div>

        ${isImg && url ? `
          <img class="art-media-preview${isSvg ? ' is-svg' : ''}" src="${esc(url)}" alt="${esc(item.label || '')}" loading="lazy"
            data-lightbox-url="${esc(url)}" data-lightbox-title="${esc(item.label || '预览')}" data-lightbox-meta="${esc(rel)}">
        ` : isVideo && url ? `
          <video class="art-video-preview" controls preload="metadata" src="${esc(url)}"></video>
        ` : isAudio && url ? `
          <audio controls src="${esc(url)}" style="width:100%"></audio>
        ` : ''}

        ${snippet ? `<pre class="script-preview-pre" style="max-height:170px;padding:9px 10px;border-radius:8px;border:1px solid var(--border);background:#060907;font-size:11.5px">${esc(snippet)}${String(item.snippet).length > 600 ? '…' : ''}</pre>` : ''}

        ${item.meta ? `<div class="studio-hint">${esc(typeof item.meta === 'string' ? item.meta : JSON.stringify(item.meta))}</div>` : ''}

        <div class="studio-row-between" style="margin-top:auto;padding-top:6px;border-top:1px solid var(--border)">
          <span class="mono" style="font-size:10.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:170px" title="${esc(rel)}">${esc(rel || item.modelId || '')}</span>
          <div class="studio-row" style="gap:5px">
            ${url ? `<a class="btn-micro" href="${esc(url)}" target="_blank" rel="noopener" style="text-decoration:none">打开 ↗</a>` : ''}
            ${rel ? `<button class="btn-micro" type="button" data-copy-text="${esc(joinProjectPath(project.dirPath, rel))}" data-copy-label="文件路径">路径</button>` : ''}
          </div>
        </div>
      </article>
    `
  }

  function renderArtifactsView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('产出物')
    const a = state.artifactsData
    const groups = a.groups || []
    const visibleGroups = a.activeGroup === 'all' ? groups : groups.filter(g => g.id === a.activeGroup)

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" id="btn-art-reload">刷新产出物</button>
          <button class="btn-outline btn-sm" type="button" data-nav="files">项目文件树 →</button>
        `)}

        ${a.error ? `
          <div class="api-fallback-card">
            <h4>产出物聚合接口暂未就绪</h4>
            <div class="studio-muted">${esc(a.error)}</div>
            <div class="studio-row">
              <button class="btn-outline btn-sm" type="button" id="btn-art-reload-2">重试加载</button>
              <button class="btn-outline btn-sm" type="button" data-nav="files">前往项目文件树 →</button>
            </div>
          </div>
        ` : a.loading ? `
          <div class="panel loading-shell"><div class="loading-bar"></div><p class="mono">聚合各阶段产出物…</p></div>
        ` : groups.length ? `
          <div class="art-filter-strip">
            <button class="art-filter-btn${a.activeGroup === 'all' ? ' active' : ''}" type="button" data-art-filter="all">
              <span>全部产出</span>
              <span class="mono">${groups.reduce((s, g) => s + (Number(g.count) || (g.items || []).length), 0)}</span>
            </button>
            ${groups.map(g => `
              <button class="art-filter-btn${a.activeGroup === g.id ? ' active' : ''}" type="button" data-art-filter="${esc(g.id)}">
                <span>${esc(g.title || g.id)}</span>
                <span class="mono">${esc(g.count ?? (g.items || []).length)}</span>
              </button>
            `).join('')}
          </div>

          ${visibleGroups.map(g => {
            const items = Array.isArray(g.items) ? g.items : []
            return `
              <section class="panel studio-panel-pad">
                <div class="studio-row-between">
                  <div class="studio-row">
                    <h3 class="serif" style="margin:0;font-size:18px">${esc(g.title || g.id)}</h3>
                    <span class="badge lime">${items.length} 项</span>
                  </div>
                  ${SECTION_ROUTES[g.id] ? `<button class="btn-micro" type="button" data-nav="${esc(SECTION_ROUTES[g.id])}">前往工作台 →</button>` : ''}
                </div>
                ${items.length ? `
                  <div class="art-cards-grid">
                    ${items.map(it => renderArtifactItem(project, g.id, it)).join('')}
                  </div>
                ` : '<div class="studio-hint" style="margin-top:8px">本组暂无产出。</div>'}
              </section>
            `
          }).join('')}
        ` : '<div class="panel empty-state"><h4>暂无产出物</h4><p>完成脚本、分镜、提示词或生成任务后，所有产物会在这里统一归档展示。</p></div>'}
      </div>
    `
  }

  function renderFilesView() {
    const project = state.project
    if (!project) return renderProjectSelectorEmpty('项目文件')
    const data = state.filesData
    const groups = data?.groups || []

    return `
      <div class="studio-stack">
        ${renderProjectHeaderBar(project, `
          <button class="btn-outline btn-sm" type="button" data-copy-text="${esc(project.dirPath || '')}" data-copy-label="项目目录路径">复制工程路径</button>
          <button class="btn-outline btn-sm" type="button" id="btn-files-reload">重新扫描目录</button>
        `)}

        ${state.filesLoading ? `
          <div class="panel loading-shell"><div class="loading-bar"></div><p class="mono">扫描本地项目目录…</p></div>
        ` : `
          <div class="files-groups">
            ${groups.map(g => `
              <section class="panel file-group-panel">
                <div class="studio-row-between">
                  <strong class="serif" style="font-size:17px">${esc(g.dir)}</strong>
                  <span class="badge">${(g.files || []).length} 文件</span>
                </div>
                ${(g.files || []).length ? `
                  <div class="file-list">
                    ${g.files.map(f => {
                      const fType = detectFileType(f.rel)
                      const url = mediaUrl(project.id, f.rel)
                      const abs = joinProjectPath(data.dirPath || project.dirPath, f.rel)
                      const prev = state.filePreviews[f.rel]
                      const ext = String(f.name || '').split('.').pop().toUpperCase().slice(0, 4)
                      return `
                        <div class="file-row">
                          <div class="file-row-main">
                            ${fType === 'image'
                              ? `<img class="file-thumb" src="${esc(url)}" alt="" loading="lazy">`
                              : `<div class="file-ext-ico">${esc(ext || 'FILE')}</div>`}
                            <div class="file-info">
                              <div class="file-name" title="${esc(f.rel)}">${esc(f.name)}</div>
                              <div class="file-meta">${esc(fmtBytes(f.size))} · ${esc(fmtLocal(f.mtime))}</div>
                            </div>
                            <div class="studio-row" style="gap:5px">
                              ${fType !== 'other' ? `<button class="btn-micro" type="button" data-file-preview="${esc(f.rel)}">${prev?.open ? '收起' : '预览'}</button>` : ''}
                              <a class="btn-micro" href="${esc(url)}" target="_blank" rel="noopener" style="text-decoration:none">打开</a>
                              <button class="btn-micro" type="button" data-copy-text="${esc(abs)}" data-copy-label="绝对路径">路径</button>
                            </div>
                          </div>
                          ${prev?.open ? `
                            <div class="file-preview-box">
                              ${fType === 'image' ? `<img src="${esc(url)}" alt="${esc(f.name)}">`
                                : fType === 'video' ? `<video controls preload="metadata" src="${esc(url)}"></video>`
                                : fType === 'audio' ? `<audio controls src="${esc(url)}"></audio>`
                                : prev.loading ? '<span class="studio-hint">加载文本内容…</span>'
                                : `<pre>${esc(prev.text ?? '')}</pre>`}
                            </div>
                          ` : ''}
                        </div>
                      `
                    }).join('')}
                  </div>
                ` : '<div class="studio-hint">目录为空</div>'}
              </section>
            `).join('')}
          </div>
        `}
      </div>
    `
  }

    function fileToDataURL(file) {
      return new Promise((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result || ''))
        r.onerror = () => reject(Error('读取本地文件失败'))
        r.readAsDataURL(file)
      })
    }

    async function pollStudioJob(jobId, onUpdate) {
      for (let i = 0; i < 400; i++) {
        await new Promise(r => setTimeout(r, 2500))
        let j = null
        try { j = await api('/api/studio/ai-status?id=' + encodeURIComponent(jobId)) } catch (e) { continue }
        if (typeof onUpdate === 'function') onUpdate(j)
        if (j && (j.status === 'done' || j.state === 'done')) return j
        if (j && (j.status === 'failed' || j.state === 'failed')) throw Object.assign(Error(j.error || '任务失败'),{terminal:true})
      }
      throw Error('任务轮询超时')
    }

    async function loadBsegmentsData(projectId, force = false) {
      const bs = state.bsegments
      if (!projectId) return
      if (!force && bs.loadedFor === projectId && bs.data) return
      bs.loading = true
      bs.error = ''
      try {
        const d = await api('/api/studio/project/bsegments?id=' + encodeURIComponent(projectId))
        bs.data = d
        bs.loadedFor = projectId
        bs.uploadCat = bs.uploadCat || (d.library?.categories?.[0] || '未分类')
        bs.sel = (d.bsegs?.items || []).map(x => ({ itemId: x.itemId, inSec: x.inSec, outSec: x.outSec }))
        bs.baseFile = d.bsegs?.baseFile || (d.aEndCandidates?.find(c => c.recommended)?.file || d.aEndCandidates?.[0]?.file || '')
        bs.transType = d.bsegs?.transitionType || 'fadewhite'
        bs.transSec = d.bsegs?.transitionSec ?? 0.35
      } catch (err) {
        bs.error = err.message
        bs.data = null
        bs.loadedFor = ''
      } finally {
        bs.loading = false
        if (state.view === 'deliver' && state.deliverTab === 'bsegments') renderCurrentView()
      }
    }

    function bsegFmtSize(n) {
      const x = Number(n) || 0
      if (x > 1024 * 1024) return (x / 1024 / 1024).toFixed(1) + ' MB'
      if (x > 1024) return (x / 1024).toFixed(0) + ' KB'
      return x + ' B'
    }

    function renderBsegmentsView() {
      const project = state.project
      if (!project) return ''
      const bs = state.bsegments
      if (bs.loading && !bs.data) {
        return `<div class="panel loading-shell"><div class="loading-bar"></div><p class="mono">读取 B段库与 A端候选…</p></div>`
      }
      if (bs.error && !bs.data) {
        return `<section class="panel studio-panel-pad"><div class="studio-muted">读取 B段 数据失败：${esc(bs.error)}</div><button class="btn-outline btn-sm" type="button" data-bseg-action="reload" style="margin-top:10px">重试</button></section>`
      }
      const d = bs.data
      if (!d) return ''
      const lib = d.library || { items: [], categories: [] }
      const items = (lib.items || []).filter(it => !it.missing)
      const cats = [...new Set([...(lib.categories || []), ...items.map(i => i.category || '未分类'), '未分类'])]
      const byId = new Map(items.map(it => [it.id, it]))
      const sel = (bs.sel || []).filter(x => byId.has(x.itemId))
      const cands = d.aEndCandidates || []
      const outputs = (d.bsegs?.outputs || [])
      const transOpts = d.transitionOptions || []
      const job = bs.job
      const ff = d.ffmpeg || {}
      const streamUrl = it => `/api/studio/bsegments/stream?file=${encodeURIComponent(it.file)}`
      const libGroups = {}
      for (const it of items) {
        const c = it.category || '未分类'
        ;(libGroups[c] = libGroups[c] || []).push(it)
      }
      const selHtml = sel.length ? sel.map((x, idx) => {
        const it = byId.get(x.itemId)
        return `<div class="panel" style="padding:10px 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <span class="mono" style="font-size:11px;color:var(--lime);min-width:22px">${idx + 1}</span>
          <strong style="font-size:12.5px;flex:1;min-width:140px;word-break:break-all">${esc(it.name)}</strong>
          <span class="tag">${esc(it.category || '未分类')}</span>
          <span class="mono" style="font-size:11px;color:var(--text-dim)">${it.durationSec ? esc(it.durationSec) + 's' : '—'}</span>
          <label style="font-size:11px;color:var(--text-dim)">入点 <input class="input" type="number" step="0.1" min="0" style="width:72px;padding:4px 6px" value="${x.inSec ?? ''}" placeholder="0" data-bseg-in="${esc(x.itemId)}"></label>
          <label style="font-size:11px;color:var(--text-dim)">出点 <input class="input" type="number" step="0.1" min="0" style="width:72px;padding:4px 6px" value="${x.outSec ?? ''}" placeholder="末尾" data-bseg-out="${esc(x.itemId)}"></label>
          <button class="btn-outline btn-sm" type="button" data-bseg-move="${esc(x.itemId)}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn-outline btn-sm" type="button" data-bseg-move="${esc(x.itemId)}" data-dir="1" ${idx === sel.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="btn-outline btn-sm" type="button" data-bseg-remove="${esc(x.itemId)}">移除</button>
        </div>`
      }).join('') : `<div class="studio-muted" style="font-size:12.5px">还没选 B 段：在下方 B段库里点「选入」。可以选多段，按列表顺序接到 A端之后。</div>`

      const libHtml = items.length ? Object.keys(libGroups).map(cat => `
        <div style="margin-top:12px">
          <div class="studio-eyebrow" style="margin-bottom:6px"><span class="kicker-dot"></span>${esc(cat)} <span class="tag ice">${libGroups[cat].length}</span></div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px">
            ${libGroups[cat].map(it => {
              const pickedIdx = sel.findIndex(x => x.itemId === it.id)
              return `<article class="panel" style="padding:10px">
                <video controls preload="metadata" muted src="${esc(streamUrl(it))}" style="width:100%;max-height:150px;background:#000;border-radius:8px;object-fit:contain"></video>
                <div class="studio-row-between" style="margin-top:8px;gap:6px">
                  <strong style="font-size:12.5px;word-break:break-all">${esc(it.name)}</strong>
                  <span class="tag">${it.durationSec ? esc(it.durationSec) + 's' : '—'}</span>
                </div>
                <div class="studio-muted" style="font-size:11px;margin-top:3px">${esc(it.width)}×${esc(it.height)} · ${bsegFmtSize(it.sizeBytes)}</div>
                <div class="studio-row" style="margin-top:8px;gap:6px;flex-wrap:wrap">
                  <button class="${pickedIdx >= 0 ? 'btn-primary' : 'btn-outline'} btn-sm" type="button" data-bseg-pick="${esc(it.id)}">${pickedIdx >= 0 ? '✓ 已选（第 ' + (pickedIdx + 1) + ' 段）' : '选入'}</button>
                  <select class="input" style="flex:1;min-width:90px;padding:4px 6px;font-size:11.5px" data-bseg-cat="${esc(it.id)}">
                    ${cats.map(c => `<option value="${esc(c)}" ${c === (it.category || '未分类') ? 'selected' : ''}>${esc(c)}</option>`).join('')}
                  </select>
                  <button class="btn-outline btn-sm" type="button" data-bseg-del="${esc(it.id)}">删</button>
                </div>
                <input class="input" style="margin-top:6px;padding:4px 6px;font-size:11.5px;width:100%" placeholder="备注（可选）" value="${esc(it.note || '')}" data-bseg-note="${esc(it.id)}">
              </article>`
            }).join('')}
          </div>
        </div>`).join('') : `<div class="studio-muted" style="margin-top:10px;font-size:12.5px">B段库里还没有视频。把既往成片放进目录（可在目录里按分类建子文件夹），再点「扫描素材库」；也可以直接上传。</div>`

      const outputsHtml = outputs.length ? outputs.map(o => `
        <div class="panel" style="padding:12px;margin-top:10px">
          <div class="studio-row-between" style="gap:10px;flex-wrap:wrap">
            <strong style="font-size:13px">成片AB-v${esc(o.version)} · ${esc(o.durationSec)}s · ${esc(o.width)}×${esc(o.height)}</strong>
            <span class="tag lime">${esc(o.transition?.type || '')} ${esc(o.transition?.durationSec || 0)}s · ${bsegFmtSize(o.sizeBytes)}</span>
          </div>
          <div class="studio-muted" style="font-size:11.5px;margin-top:4px">A端：${esc(o.baseFile || '')} · ${esc(o.createdAt || '').slice(0, 19).replace('T', ' ')}</div>
          <video controls preload="metadata" src="/api/studio/media?project=${encodeURIComponent(project.id)}&file=${encodeURIComponent(o.file)}" style="width:100%;max-width:300px;margin-top:8px;border-radius:8px;background:#000"></video>
          <div class="studio-muted mono" style="font-size:11px;margin-top:4px;word-break:break-all">${esc(o.file)}</div>
        </div>`).join('') : `<div class="studio-muted" style="font-size:12.5px">还没有 AB 成片。选好 B 段后点「生成 AB 成片」。</div>`

      return `
        <div class="studio-stack">
          <section class="panel studio-panel-pad">
            <div class="studio-eyebrow"><span class="kicker-dot"></span>STEP 06 · B-SEGMENT MIXER</div>
            <h3 class="serif" style="margin:4px 0 6px;font-size:18px">B段库 &amp; A端拼接</h3>
            <p class="studio-muted" style="margin:0 0 12px">把既往成片（福利类/选择类/其他类）按分类放进 B段库，在项目里挑几段接到 A端成片之后，选一个小转场（闪白/淡入淡出/左擦除…），一键合成为 成片AB-vN.mp4（9:16，响度自动校到 -14 LUFS）。</p>
            <div class="studio-hint" style="margin-bottom:8px">扫描本地 B 段素材库，子目录名称作为分类。</div>
            <div class="studio-row" style="flex-wrap:wrap;gap:8px">
              <button class="btn-primary" type="button" data-bseg-action="scan" ${bs.scanBusy ? 'disabled' : ''}>${bs.scanBusy ? '扫描中…' : '扫描素材库'}</button>
            </div>
            <div class="studio-row" style="margin-top:10px;flex-wrap:wrap;gap:8px;align-items:center">
              <span class="studio-muted" style="font-size:12px">上传到库：</span>
              <select class="input" id="bseg-upload-cat" style="min-width:150px">
                ${cats.map(c => `<option value="${esc(c)}" ${c === bs.uploadCat ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
              <input type="file" id="bseg-upload-file" accept="video/*" ${bs.uploadBusy ? 'disabled' : ''} style="font-size:12px">
              <span class="studio-muted" style="font-size:11.5px">${bs.uploadBusy ? '上传中…' : '单文件 ≤ 150MB'}</span>
            </div>
            <div class="studio-muted" style="font-size:11.5px;margin-top:8px">ffmpeg：${ff.ok ? '<span class="tag lime">就绪</span>' : '<span class="tag rose">缺失</span> ' + esc(ff.error || '')}</div>
          </section>

          <section class="panel studio-panel-pad">
            <div class="studio-row-between" style="flex-wrap:wrap;gap:8px">
              <strong style="font-size:14px">B段库素材（${items.length} 条）</strong>
              <span class="studio-muted" style="font-size:12px">${esc(lib.libraryPath || '')}</span>
            </div>
            ${libHtml}
          </section>

          <section class="panel studio-panel-pad">
            <div class="studio-eyebrow"><span class="kicker-dot"></span>A-END + B-SEGMENTS</div>
            <h3 class="serif" style="margin:4px 0 10px;font-size:16px">拼接设置</h3>
            <div class="form-field">
              <label><span>A端成片（项目生成里的成片）</span></label>
              <select class="input" id="bseg-base">
                ${cands.length ? cands.map(c => `<option value="${esc(c.file)}" ${(bs.baseFile || '') === c.file ? 'selected' : ''}>${esc(c.name)}（${esc(c.durationSec || 0)}s · ${esc(c.width || 0)}×${esc(c.height || 0)}）${c.recommended ? ' · 推荐' : ''}</option>`).join('') : '<option value="">（项目生成里暂无成片，请先出包装成片）</option>'}
              </select>
            </div>
            <div class="studio-row" style="margin-top:10px;flex-wrap:wrap;gap:10px">
              <div class="form-field" style="flex:1;min-width:180px">
                <label><span>转场</span></label>
                <select class="input" id="bseg-trans">
                  ${transOpts.map(t => `<option value="${esc(t.id)}" ${t.id === bs.transType ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
                </select>
              </div>
              <div class="form-field" style="min-width:140px">
                <label><span>转场时长（秒，0.12–1.5）</span></label>
                <input class="input" id="bseg-trans-sec" type="number" step="0.05" min="0.12" max="1.5" value="${esc(bs.transSec)}">
              </div>
            </div>
            <div class="studio-eyebrow" style="margin-top:14px;margin-bottom:6px"><span class="kicker-dot"></span>已选 B段顺序（${sel.length} 段）</div>
            <div class="studio-stack" style="gap:8px">${selHtml}</div>
            <div class="studio-row" style="margin-top:14px;flex-wrap:wrap;gap:8px">
              <button class="btn-outline" type="button" data-bseg-action="save" ${bs.busy ? 'disabled' : ''}>保存选择</button>
              <button class="btn-primary" type="button" data-bseg-action="render" ${(!sel.length || bs.busy) ? 'disabled' : ''}>${bs.busy ? '合成中…' : '生成 AB 成片'}</button>
              ${job && job.running ? `<span class="studio-muted mono" style="font-size:12px">${esc(job.phase || '合成中…')}</span>` : ''}
            </div>
          </section>

          <section class="panel studio-panel-pad">
            <div class="studio-eyebrow"><span class="kicker-dot"></span>AB OUTPUTS</div>
            <h3 class="serif" style="margin:4px 0 6px;font-size:16px">已生成 AB 成片（${outputs.length}）</h3>
            ${outputsHtml}
          </section>
        </div>`
    }

    async function bsegScan() {
      const bs = state.bsegments
      bs.scanBusy = true
      try {
        const res = await api('/api/studio/bsegments/scan', {}, { timeoutMs: 90000 })
        if (bs.data) bs.data.library = { libraryPath: res.libraryPath, categories: res.categories, items: res.items }
        if (!res.categories.includes(bs.uploadCat)) bs.uploadCat = res.categories[0] || '未分类'
        toast(`B段库扫描完成：${res.items.filter(x => !x.missing).length} 条素材`)
      } catch (err) { toast('扫描 B段库失败：' + err.message, 'error') }
      finally { bs.scanBusy = false; renderCurrentView() }
    }

    async function bsegSave(quiet = false) {
      const bs = state.bsegments
      const id = state.projectId
      if (!id) throw Error('没有当前项目')
      const res = await api('/api/studio/project/bsegments/save', {
        id,
        items: bs.sel.map(x => ({ itemId: x.itemId, inSec: x.inSec, outSec: x.outSec })),
        baseFile: bs.baseFile,
        transitionType: bs.transType,
        transitionSec: bs.transSec
      })
      if (bs.data) bs.data.bsegs = res.bsegs
      if (!quiet) toast('B段选择已保存')
      return res
    }

    async function bsegRender() {
      const bs = state.bsegments
      if (!bs.sel.length) { toast('请先选入至少 1 段 B段', 'error'); return }
      bs.busy = true
      bs.job = { running: true, phase: '保存选择并提交合成任务…' }
      renderCurrentView()
      try {
        await bsegSave(true)
        const res = await api('/api/studio/project/bsegments/render', { id: state.projectId })
        const jobId = res.jobId
        if (!jobId) throw Error('后端没有返回任务 ID')
        const j = await pollStudioJob(jobId, jj => { bs.job = { running: true, phase: jj?.phase || '合成中…' }; renderCurrentView() })
        await loadBsegmentsData(state.projectId, true)
        toast(`已生成 成片AB-v${j.result?.version?.version || ''}`)
      } catch (err) { toast('合成 AB 成片失败：' + err.message, 'error') }
      finally { bs.busy = false; bs.job = null; renderCurrentView() }
    }

    async function bsegUploadFile(file) {
      const bs = state.bsegments
      if (file.size > 150 * 1024 * 1024) { toast('B段视频不能超过 150MB', 'error'); return }
      bs.uploadBusy = true
      renderCurrentView()
      try {
        const dataBase64 = await fileToDataURL(file)
        const res = await api('/api/studio/bsegments/upload', { fileName: file.name, dataBase64, category: bs.uploadCat }, { timeoutMs: 180000 })
        if (bs.data) bs.data.library = { libraryPath: res.view.libraryPath, categories: res.view.categories, items: res.view.items }
        toast('已上传到 B段库：' + res.uploaded)
      } catch (err) { toast('上传失败：' + err.message, 'error') }
      finally { bs.uploadBusy = false; renderCurrentView() }
    }

    function bsegTogglePick(itemId) {
      const bs = state.bsegments
      const i = bs.sel.findIndex(x => x.itemId === itemId)
      if (i >= 0) bs.sel.splice(i, 1)
      else bs.sel.push({ itemId, inSec: null, outSec: null })
      renderCurrentView()
    }
    function bsegMoveSel(itemId, dir) {
      const bs = state.bsegments
      const i = bs.sel.findIndex(x => x.itemId === itemId)
      if (i < 0) return
      const j = i + dir
      if (j < 0 || j >= bs.sel.length) return
      const t = bs.sel[i]
      bs.sel[i] = bs.sel[j]
      bs.sel[j] = t
      renderCurrentView()
    }
    function bsegRemoveSel(itemId) {
      const bs = state.bsegments
      bs.sel = bs.sel.filter(x => x.itemId !== itemId)
      renderCurrentView()
    }
    async function bsegChangeCat(id, category) {
      try {
        const view = await api('/api/studio/bsegments/item', { id, category })
        if (state.bsegments.data) state.bsegments.data.library = { libraryPath: view.libraryPath, categories: view.categories, items: view.items }
        toast('分类已更新')
      } catch (err) { toast('修改分类失败：' + err.message, 'error') }
      renderCurrentView()
    }
    async function bsegDeleteItem(id) {
      try {
        const view = await api('/api/studio/bsegments/item/delete', { id })
        const bs = state.bsegments
        if (bs.data) bs.data.library = { libraryPath: view.libraryPath, categories: view.categories, items: view.items }
        bs.sel = bs.sel.filter(x => x.itemId !== id)
        toast('已从 B段库索引移除（不删源文件）')
      } catch (err) { toast('移除失败：' + err.message, 'error') }
      renderCurrentView()
    }
    async function bsegSaveNote(id, note) {
      try {
        const view = await api('/api/studio/bsegments/item', { id, note })
        if (state.bsegments.data) state.bsegments.data.library = { libraryPath: view.libraryPath, categories: view.categories, items: view.items }
      } catch (err) { toast('保存备注失败：' + err.message, 'error') }
    }

    const iterLabels = { dialogue: '台词', character: '人物', prop: '关键道具', scene: '场景', note: '其他要求' }
    const iterDraftKey = id => 'workbench.iterate.draft.' + id
    const iterPendingKey = 'workbench.iterate.pending'
    function iterateDraft(id) {
      const drafts = state.iterate.drafts
      if (!drafts.has(id)) {
        let saved
        try { saved = JSON.parse(localStorage.getItem(iterDraftKey(id))) } catch {}
        const text = value => typeof value === 'string' ? value : ''
        const replacements = {}
        for (const key of Object.keys(iterLabels)) replacements[key] = text(saved?.replacements?.[key])
        const controller = state.config.controllers.find(c => c.available !== false && c.id === saved?.controller)?.id || ''
        drafts.set(id, { direction: text(saved?.direction), title: text(saved?.title), dirName: text(saved?.dirName), replacements, controller })
      }
      return drafts.get(id)
    }

    function hasIterateText(d) {
      return Boolean(d.direction.trim()) || Object.values(d.replacements).some(v => v.trim())
    }

    function iterateExtrasLabel(d) {
      const filled = Object.keys(iterLabels).filter(k => d.replacements[k].trim()).map(k => iterLabels[k])
      return '补充替换细节（可选）' + (filled.length ? ' · 已填' + filled.join('、') : '')
    }

    function editIterateDraft(t) {
      const it = state.iterate
      if (it.busy || !it.selected) return
      const d = iterateDraft(it.selected)
      const field = t.getAttribute('data-iter-rep')
      if (Object.hasOwn(iterLabels, field)) {
        d.replacements[field] = t.value
        $('#iter-extras').textContent = iterateExtrasLabel(d)
      } else if (t.id === 'iter-controller') {
        d.controller = t.value
        $('#iter-thinking').innerHTML = thinking.render('iterate', t.value)
      } else if (t.id === 'iter-direction') d.direction = t.value
      else if (t.id === 'iter-title') d.title = t.value
      else if (t.id === 'iter-dir') d.dirName = t.value
      else return
      try {
        if (hasIterateText(d) || d.title || d.dirName) localStorage.setItem(iterDraftKey(it.selected), JSON.stringify(d))
        else localStorage.removeItem(iterDraftKey(it.selected))
      } catch {
        if (!it.storageError) toast('浏览器无法保存草稿，本页切换母版仍会保留。刷新前请复制原话。', 'error')
        it.storageError = true
      }
    }

    function selectIterateSource(id) {
      const it = state.iterate
      if (it.busy || it.scanBusy) return
      it.selected = it.items.some(x => x.id === id) ? id : ''
      it.error = ''
      renderCurrentView()
      const input = $('#iter-direction')
      input?.focus({ preventScroll: true })
      input?.scrollIntoView({ block: 'center' })
    }

    async function ensureIterateLoaded(quiet = false) {
      const it = state.iterate
      if (it.loading || it.loaded) return
      it.loading = true
      it.error = ''
      try {
        const lib = await api('/api/studio/iterate/library')
        it.root = it.root || lib.root || ''
        it.items = lib.items || []
        it.controller = lib.controller || ''
        it.loaded = true

        let pending
        try { pending = JSON.parse(sessionStorage.getItem(iterPendingKey)) } catch {}
        if (pending?.jobId && it.items.some(x => x.id === pending.sourceId)) {
          it.selected = pending.sourceId
          void iterateApply(pending)
        }
      } catch (err) {
        it.error = err.message
        if (!quiet) toast('读取母版清单失败。' + err.message, 'error')
      } finally {
        it.loading = false
        if (state.view === 'iterate') renderCurrentView()
      }
    }

    async function iterateScan() {
      const it = state.iterate
      if (it.scanBusy || it.busy || it.loading) return
      it.scanBusy = true
      it.error = ''
      renderCurrentView()
      try {
        const res = await api('/api/studio/iterate/scan', {}, { timeoutMs: 180000 })
        it.root = res.root
        it.items = res.items || []
        it.loaded = true
        it.filter = ''
        if (!it.items.some(x => x.id === it.selected)) it.selected = ''
        toast(`扫描完成，找到 ${it.items.length} 份母版`)
      } catch (err) { it.error = '扫描失败。' + err.message }
      finally {
        it.scanBusy = false
        if (state.view === 'iterate') renderCurrentView()
      }
    }

    async function iterateApply(pending = null) {
      const it = state.iterate
      if (it.scanBusy || it.busy) return
      const sourceId = it.selected
      if (!it.items.some(x => x.id === sourceId)) { toast('请先选一份原稿当母版', 'error'); return }
      const draft = iterateDraft(sourceId)
      if (!pending) {
        let prev = it.receipt
        try { prev ||= JSON.parse(sessionStorage.getItem(iterPendingKey)) } catch {}
        if (prev?.jobId) {
          if (prev.sourceId !== sourceId) { toast('上次改编结果还没核对，请先切回对应母版查询。', 'error'); return }
          pending = prev
        }
      }
      if (!pending && !hasIterateText(draft)) {
        toast('写下这版想怎么改，也可以只填写补充项', 'error')
        $('#iter-direction')?.focus()
        return
      }
      const submitted = pending?.submitted || JSON.stringify(draft)
      it.busy = true
      it.phase = pending ? '正在查询上次改编的进度…' : '正在提交改编要求…'
      it.error = ''
      renderCurrentView()
      let result, retain = false
      try {
        let jobId = pending?.jobId
        if (!jobId) {
          const controller = draft.controller || state.config.controller || it.controller
          const requestId = crypto.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>((crypto.getRandomValues(new Uint8Array(1))[0] & (c==='y'?3:15)) | (c==='y'?8:0)).toString(16))
          jobId = 'sj-' + requestId
          it.receipt = {sourceId, jobId, submitted}
          try { sessionStorage.setItem(iterPendingKey, JSON.stringify(it.receipt)) } catch {}
          const res = await api('/api/studio/iterate/apply', { sourceId, ...draft, controller: controller || undefined, requestId })
          if (res.jobId !== jobId) throw Error('任务编号未确认，请先核对项目列表')
        } else {
          it.receipt = pending
          const last = await api('/api/studio/ai-status?id=' + encodeURIComponent(jobId))
          if (!last || last.kind !== 'iterate') throw Error('未核实上次任务，请先核对项目列表')
        }
        const job = await pollStudioJob(jobId, j => {
          it.phase = j.phase || 'AI 改写中…'
          const status = $('#iter-phase')
          if (status) status.textContent = it.phase
        })
        result = job.result
        if (!result?.projectId) throw Error('未收到新项目编号，请核对项目列表')
        const from = result.project?.scriptSource?.sourceId
        if (from && from !== sourceId) throw Error('返回的项目与所选母版不符，请核对任务')
        if (JSON.stringify(draft) === submitted) it.drafts.delete(sourceId)
        try {

          if (localStorage.getItem(iterDraftKey(sourceId)) === submitted) localStorage.removeItem(iterDraftKey(sourceId))
        } catch {}
        it.selected = ''
      } catch (err) {
        retain = !!it.receipt && !err.terminal && !(err.status >= 400 && err.status < 500)
        it.error = (retain ? '暂未确认改编结果。再次点击只查原任务，不会重发。' : '改编未完成，草稿已保留。') + err.message
        toast(it.error, 'error')
        return
      } finally {
        if (!retain) {
          it.receipt = null
          try { sessionStorage.removeItem(iterPendingKey) } catch {}
        }
        it.busy = false
        it.phase = ''
        if (state.view === 'iterate') renderCurrentView()
      }
      toast('同款项目已创建，请核对改编稿。' + (result.title || ''))
      try { await loadProjects() } catch {}
      if (state.view === 'iterate' && !it.selected) await navigate('script', { projectId: result.projectId })
    }

    function renderIterateHandoff(src) {
      return `<section class="rd-summary rd-form">
        <strong>改编自《${esc(src.sourceTitle)}》 · 建项时${esc(src.timeline)}</strong>
        ${(src.warnings || []).map(w => `<div class="rd-warn">${esc(w)}</div>`).join('')}
        ${src.timelineQuote ? `<div>调整片场的依据 · ${esc(src.timelineQuote)}</div>` : ''}
        <div>请点「直接看画面设计」核对已有分镜、逐场提示词和参考素材。「确认脚本」会重新拆场。</div>
        <details><summary>改编要求与出处</summary>
          <div>${esc(src.direction || '').replaceAll('\n', '<br>')}</div>
          ${Object.entries(iterLabels).filter(([key]) => src.replacements?.[key]).map(([key, label]) =>
            `<div class="rd-sub">${label} · ${esc(src.replacements[key])}</div>`).join('')}
          <div class="rd-sub">母版目录 · ${esc(src.sourceDirPath)}<br>新项目的「文稿素材」内可查看同款原稿.json 和同款改编说明.md。</div>
        </details>
      </section>`
    }

    function renderIterateEditor(it, selected, disabled) {
      const d = iterateDraft(selected.id)
      const controllers = (state.config?.controllers || []).filter(c => c.available !== false)
      const controller = d.controller || state.config.controller || it.controller
      return `<div class="rd-set">
        <label for="iter-direction"><strong>这版想怎么改？</strong> 写在这里就够了。</label>
        <textarea class="textarea" rows="6" id="iter-direction" aria-describedby="iter-tip" ${disabled} placeholder="描述要保留的内容和需要修改的镜头、节奏或台词">
${esc(d.direction)}</textarea>
        <div id="iter-tip" class="rd-sub">默认沿用原稿的骨架和节奏。想换叙事、运镜或节奏，直接写明。改场数或时长后，请核对分镜和切点。</div>
        <details>
          <summary id="iter-extras">${iterateExtrasLabel(d)}</summary>
          <div class="rd-set">
            <div class="rd-sub">只补充上面没写清的细节。有冲突时，以上面的原话为准。</div>
            ${Object.entries(iterLabels).map(([key, label]) => `<label>${label}
              <textarea class="textarea" rows="2" data-iter-rep="${key}" ${disabled}>
${esc(d.replacements[key])}</textarea></label>`).join('')}
          </div>
        </details>
        <details>
          <summary>标题、目录与改写模型（可选）</summary>
          <div class="rd-columns">
            <label>新项目标题<input class="input" id="iter-title" value="${esc(d.title)}" placeholder="留空自动拟题" ${disabled}></label>
            <label>目录简称<input class="input" id="iter-dir" value="${esc(d.dirName)}" placeholder="留空按标题命名，重名自动编号" ${disabled}></label>
          </div>
          <div class="rd-columns">
            <label>改写模型<select class="select" id="iter-controller" ${disabled}>
              ${controllers.map(c => `<option value="${esc(c.id)}" ${controller === c.id ? 'selected' : ''}>${esc(c.label || c.id)}</option>`).join('')}
            </select></label>
            <div id="iter-thinking">${thinking.render('iterate', controller)}</div>
          </div>
        </details>
        <div class="rd-actions">
          <button class="btn-primary" type="button" data-iter-action="apply" ${disabled}>${it.busy ? '改编中…' : it.receipt?.sourceId === selected.id ? '查询原任务' : '改写并新建同款项目'}</button>
          <span class="rd-sub" role="status" id="iter-phase">${esc(it.phase || '将原稿和要求发给改写模型，可能消耗模型额度。另存脚本、分镜和提示词，不提交视频生成。')}</span>
        </div>
      </div>`
    }

    function iterateMatches(item, filter) {
      return [item.title, item.projectName, item.date].join(' ').toLowerCase().includes(filter.trim().toLowerCase())
    }

    function filterIterateCards(value) {
      const it = state.iterate
      it.filter = value
      let count = 0
      all('[data-iter-card]').forEach((card, i) => {
        card.hidden = !iterateMatches(it.items[i], value)
        if (!card.hidden) count++
      })
      $('#iter-count').textContent = count
      $('#iter-no-match').hidden = count > 0
    }

    function renderIterateView() {
      const it = state.iterate
      const items = it.items
      if (it.loading && !items.length) return '<div class="panel loading-shell"><div class="loading-bar"></div>正在读取母版…</div>'
      const selected = items.find(x => x.id === it.selected)
      const disabled = it.busy || it.scanBusy ? 'disabled' : ''
      const count = items.filter(x => iterateMatches(x, it.filter)).length
      const info = x => `${x.sceneCount || 0} 场${x.durationSec ? (x.kind === 'legacy' ? ' · 约 ' : ' · ') + x.durationSec + ' 秒' : ''}`
      const select = items.length ? `<div class="rd-summary">
        <label for="iter-source"><strong>${selected ? '当前母版' : '先选一份原稿当母版'}</strong> · 每份母版单独保留草稿</label>
        <select class="select" id="iter-source" ${disabled}>
          <option value="">选择母版，或在下方预览后选择</option>
          ${items.map(x => {
            const draft = iterateDraft(x.id)
            const mark = hasIterateText(draft) || draft.title || draft.dirName ? '〔草稿〕' : ''
            const dir = x.projectName && x.projectName !== x.title ? ' · ' + x.projectName : ''
            return `<option value="${esc(x.id)}" ${x.id === it.selected ? 'selected' : ''}>${esc(mark + x.title + ' · ' + info(x) + dir)}</option>`
          }).join('')}
        </select>
      </div>` : `<div class="rd-summary"><strong>先扫描旧项目，选择一份原稿当母版</strong>
        <div>可使用有提示词的制作台项目，或「文稿素材」下有视频提示词的旧目录。</div></div>`
      const scan = `<div class="rd-set">
        <label>旧项目根目录<input readonly class="input" id="iter-root" value="${esc(it.root)}" placeholder="输入旧项目所在目录" ${disabled}></label>
        <div class="rd-actions">
          <button class="${items.length ? 'btn-outline btn-sm' : 'btn-primary'}" type="button" data-iter-action="scan" ${disabled}>${it.scanBusy ? '扫描中…' : '扫描母版'}</button>
          <span class="rd-sub">同时查找制作台项目和这个目录下的旧项目。</span>
        </div>
      </div>`
      const cards = items.map(x => {
        const chosen = x.id === it.selected
        return `<article class="panel studio-panel-pad" data-iter-card ${iterateMatches(x, it.filter) ? '' : 'hidden'}>
          <div class="rd-set">
            <div><strong>${esc(x.title)}</strong>
              <div class="rd-sub">${x.kind === 'studio' ? '制作台项目' : '旧目录'} · ${esc(info(x))} · ${esc(x.promptCount || 0)} 份提示词</div>
              ${x.projectName !== x.title ? `<div class="rd-sub">${esc(x.projectName)}</div>` : ''}
            </div>
            <button class="${chosen ? 'btn-primary' : 'btn-outline'} btn-sm" type="button" data-iter-select="${esc(x.id)}" ${disabled}>${chosen ? '回到改编要求' : '选这份母版'}</button>
            ${x.videoPath ? `<video controls preload="metadata" muted aria-label="${esc(x.title)}视频预览" src="/api/studio/iterate/stream?path=${encodeURIComponent(x.videoPath)}" style="width:100%;aspect-ratio:9/16;max-height:260px;background:#000;border-radius:8px;object-fit:contain"></video>` : '<div class="rd-sub">暂无视频预览，可用原稿改编。</div>'}
          </div>
        </article>`
      }).join('')
      return `<div class="studio-stack">
        <section class="panel studio-panel-pad rd-form">
          ${select}
          ${selected ? renderIterateEditor(it, selected, disabled) : ''}
          ${it.error ? `<div class="rd-warn" role="alert">${esc(it.error)}</div>` : ''}
          ${items.length ? '' : scan}
        </section>
        ${items.length ? `<section class="panel studio-panel-pad rd-form">
          <div class="rd-line">
            <h3>原稿与预览 · <span id="iter-count">${count}</span> / ${items.length}</h3>
            <details ${it.scanBusy ? 'open' : ''}><summary>重新扫描母版</summary>${scan}</details>
          </div>
          <label>搜索母版<input class="input" type="search" id="iter-filter" value="${esc(it.filter)}" placeholder="标题、目录或日期"></label>
          <div class="rd-sub" id="iter-no-match" ${count ? 'hidden' : ''}>没有匹配的母版，请换个关键词。</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:10px">${cards}</div>
        </section>` : ''}
      </div>`
    }

  const desk = makeDesk({state,api,esc,toast,loadProject,loadProjects,render:renderCurrentView})
  function renderCurrentView() {
    const root = $('#view-root')
    if (!root) return

    desk.unmount()
    if (!state.booted) {
      root.innerHTML = `<div class="loading-shell"><div class="loading-bar"></div><p class="mono">正在加载制作台…</p></div>`
      return
    }

    if (state.loadError && !state.projects.length) {
      root.innerHTML = `
        <div class="api-fallback-card">
          <h4>无法连接制作台后端服务</h4>
          <div class="studio-muted">${esc(state.loadError)}</div>
          <div class="studio-row"><button class="btn-primary btn-sm" type="button" id="btn-retry-boot">重试连接</button></div>
        </div>
      `
      return
    }

    function renderScenesStepView() {
      const project = state.project
      if (!project) return renderProjectSelectorEmpty('画面设计')
      const tool = state.scenesTool || 'storyboard'
      const sc = (project.scenes || []).length
      const csvRows = project.csv?.rows?.length ?? (state.csvData.loadedFor === project.id ? state.csvData.rows.length : 0)
      const refCount = (project.refs || []).length
      const stFrames = totalStickmanFrames(project)
      const imgCount = (project.images || []).length
      const rev = reviewBadgeInfo(project.review, project.reviewMode)
      const pipeRunning = project.pipeline?.status === 'running' || Boolean(state.aiJobs.pipeline?.running)
      const readyPrompts = (project.scenes || []).filter(s => s.promptStatus === 'ready' && getScenePromptText(s).trim()).length

      let bodyHtml = ''
      if (tool === 'csv') bodyHtml = renderCsvView()
      else if (tool === 'refs') bodyHtml = renderRefsToolPanel(project)
      else if (tool === 'stickman') bodyHtml = renderStickmanView()
      else if (tool === 'image') bodyHtml = renderImageGenView()
      else if (tool === 'review') bodyHtml = renderReviewView()
      else bodyHtml = renderScenesView()

      return `
        <div class="studio-stack">
          <div class="pipeline-cta-bar">
            <div class="pipeline-cta-meta">
              <span class="mono" style="font-size:11px;color:var(--lime)">STEP 03 · 画面设计（分镜工作台）</span>
              <strong style="font-size:15px">共 ${sc} 场分镜 · 提示词就绪 ${readyPrompts}/${sc} · 审核：${esc(rev.text)}${project.useCsv ? ` · CSV ${csvRows} 行已启用` : ''}</strong>
            </div>
            <div class="pipeline-cta-actions">
              <button class="btn-outline btn-sm" type="button" data-scenes-tool="review">画面审核 (${esc(rev.nav)})</button>
              <button class="btn-primary" type="button" id="btn-advance-scenes" ${pipeRunning || state.pipelineBusy || !sc ? 'disabled' : ''}>
                ${pipeRunning ? '自动生成中…' : '确认分镜，生成提示词 →'}
              </button>
            </div>
          </div>

          ${renderPipelineStatusBanner(project)}

          <div class="tool-subtabs" role="tablist" aria-label="画面设计工具面板">
            <button class="tool-subtab${tool === 'storyboard' ? ' active' : ''}" type="button" data-scenes-tool="storyboard">
              <span>分镜编辑</span><span class="badge ${sc ? 'lime' : ''}">${sc}</span>
            </button>
            <button class="tool-subtab${tool === 'csv' ? ' active' : ''}" type="button" data-scenes-tool="csv">
              <span>CSV 建模</span><span class="badge ${project.useCsv ? 'lime' : ''}">${csvRows ? csvRows + '行' : '空'}${project.useCsv ? '·启用' : ''}</span>
            </button>
            <button class="tool-subtab${tool === 'refs' ? ' active' : ''}" type="button" data-scenes-tool="refs">
              <span>参考素材</span><span class="badge ${refCount ? 'ice' : ''}">${refCount}</span>
            </button>
            <button class="tool-subtab${tool === 'stickman' ? ' active' : ''}" type="button" data-scenes-tool="stickman">
              <span>火柴人参考</span><span class="badge">${stFrames ? stFrames + '帧' : '0'}</span>
            </button>
            <button class="tool-subtab${tool === 'image' ? ' active' : ''}" type="button" data-scenes-tool="image">
              <span>图片生成</span><span class="badge">${imgCount}</span>
            </button>
            <button class="tool-subtab${tool === 'review' ? ' active' : ''}" type="button" data-scenes-tool="review">
              <span>画面审核</span><span class="badge ${esc(rev.cls)}">${esc(rev.nav)}</span>
            </button>
          </div>

          ${bodyHtml}
          ${renderAcceptanceChecklist(project)}
        </div>
      `
    }

    function sceneTaskStatusBadge(project, sceneId) {
      const tasks = (project.tasks || []).filter(t => t.sceneId === sceneId).sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0))
      const latest = tasks[0]
      if (!latest) return '<span class="badge">未提交</span>'
      if (project.recipe && !ACTIVE_TASK_STATUSES.has(latest.status) && tasks.some(t => t.status === 'completed' && !t.stale)) return '<span class="badge lime">可复用</span>'
      if (latest.stale) return '<span class="badge amber">旧版或文件缺失</span>'
      if (latest.status === 'completed') return '<span class="badge lime">成片完成</span>'
      if (latest.status === 'failed') return '<span class="badge rose">提交失败</span>'
      return '<span class="badge ice">提交/生成中</span>'
    }

    function renderPromptsStepView() {
      const project = state.project
      if (!project) return renderProjectSelectorEmpty('提示词与提交')

      const scenes = project.scenes || []
      const active = getActiveScene(false)
      const promptJob = state.aiJobs.prompt
      const tasks = [...(project.tasks || [])].sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0))
      const readyCount = scenes.filter(s => s.promptStatus === 'ready' && getScenePromptText(s).trim()).length
      const doneTasks = project.recipe ? new Set(tasks.filter(t=>t.status==='completed'&&!t.stale).map(t=>t.sceneId)).size : tasks.filter(t => t.status === 'completed').length
      const runningTasks = tasks.filter(t => ACTIVE_TASK_STATUSES.has(t.status)).length
      const pipeRunning = project.pipeline?.status === 'running' || Boolean(state.aiJobs.pipeline?.running)

      let rightEditorHtml = `
        <div class="panel empty-state" style="padding:44px">
          <h4>还没有片场可编写提示词</h4>
          <p>请先在「画面设计」拆出片场，或用 CSV 生成分镜。</p>
          <button class="btn-primary" type="button" data-nav="scenes">前往画面设计 →</button>
        </div>
      `

      if (active) {
        const val = getPromptValue(active)
        const dirty = isPromptDirty(active)
        const { ordered } = computeSceneRefSlots(project, active)
        const check = analyzePromptSelfCheck(val, project, active)

        rightEditorHtml = `
          <section class="panel scene-editor-panel">
            <div class="studio-row-between" style="margin-bottom:12px">
              <div class="studio-row">
                <span class="badge lime">片场 ${esc(active.index)}</span>
                <h3 class="serif" style="margin:0;font-size:19px">${esc(active.title || '未命名片场')}</h3>
                ${promptStatusBadge(active)}
                ${sceneTaskStatusBadge(project, active.id)}
                ${dirty ? '<span class="studio-dirty-pill">未保存</span>' : ''}
              </div>
              <div class="studio-row">
                <div style="width:220px">
                  ${renderAiPicker({ pickerId: 'prompt', value: state.aiPickers.prompt, allowFollowGlobal: true, labelPrefix: '提示词模型' })}
                </div>
                <button class="btn-ice btn-sm" type="button" id="btn-prompt-gen" ${promptJob?.running ? 'disabled' : ''}>
                  ${promptJob?.running ? 'AI 生成中…' : (val.trim() ? 'AI 重写' : 'AI 生成提示词')}
                </button>
              </div>
            </div>

            ${renderJobRunningBanner('prompt', `AI 正在编写片场 ${active.index} 的 视频提示词…`)}

            <div class="prompt-info-bar" style="margin-top:10px">
              <div class="studio-row-between">
                <span class="mono" style="font-size:11px;color:var(--text-dim)">已挂载参考槽位（点击一键插入光标处）</span>
                <button class="btn-micro" type="button" data-nav="scenes" data-scene-jump="${esc(active.id)}">修改本场参考 →</button>
              </div>
              <div class="slot-map-list">
                ${ordered.length ? ordered.map(it => `
                  <button class="slot-map-pill" type="button" data-insert-slot="${esc(it.tag)}">
                    <span class="ref-slot-tag ${it.kind}">${esc(it.tag)}</span>
                    <span>${esc(it.ref.name || it.ref.id)}</span>
                    ${it.ref.note ? `<span class="slot-map-note">${esc(it.ref.note)}</span>` : ''}
                  </button>
                `).join('') : '<span class="studio-hint">本场尚未挂载参考素材（可在「画面设计 → 参考素材」挂载）。</span>'}
              </div>
            </div>

            ${!check.empty ? `
              <div class="selfcheck-bar ${check.warnings.length ? 'warn' : 'ok'}">
                ${check.warnings.length
                  ? check.warnings.map(w => `<div>⚠ ${esc(w)}</div>`).join('')
                  : '<div>✓ 引用编号自检通过：所有 @图片 / @音频 / @视频 均与当前片场参考一致</div>'}
              </div>
            ` : ''}

            <textarea class="prompt-editor" id="prompt-textarea" placeholder="点击上方「AI 生成提示词」或手动编写 视频提示词…">${esc(val)}</textarea>

            <div class="prompt-action-bar">
              <span class="mono" style="font-size:11px;color:var(--text-muted)">
                ${active.promptFile ? `文件：${esc(active.promptFile)}` : '保存后将写入 文稿素材/提示词/片场' + esc(active.index) + '.txt'} · ${val.length} 字
              </span>
              <div class="studio-row">
                <button class="btn-outline btn-sm" type="button" id="btn-prompt-copy">复制提示词</button>
                <button class="btn-primary btn-sm" type="button" id="btn-prompt-save" ${state.promptSaving ? 'disabled' : ''}>${state.promptSaving ? '保存中…' : '保存提示词'}</button>
                <button class="btn-ice btn-sm" type="button" id="btn-platform-submit" ${state.taskSubmitting || !val.trim() ? 'disabled' : ''}>${state.taskSubmitting ? '提交中…' : '单场提交生成 →'}</button>
              </div>
            </div>

            <div class="prompt-adjust-row">
              <input class="input" id="prompt-adjust-input" placeholder="微调指令（例如：加强推镜速度、去掉字幕说明、把动作写得更夸张）" value="${esc(state.promptAdjustText)}">
              <button class="btn-outline btn-sm" type="button" id="btn-prompt-adjust" ${promptJob?.running ? 'disabled' : ''}>按指令重调 →</button>
            </div>
          </section>
        `
      }

      const taskQueueHtml = `
        <section class="panel studio-panel-pad">
          <div class="studio-row-between">
            <div>
              <div class="studio-eyebrow"><span class="kicker-dot"></span>PLATFORM VIDEO QUEUE (${tasks.length})</div>
              <h3 class="serif" style="margin:0;font-size:18px">平台任务与成片状态</h3>
            </div>
            <div class="studio-row">
              <button class="btn-outline btn-sm" type="button" id="btn-tasks-refresh">刷新状态</button>
              <button class="btn-outline btn-sm" type="button" data-nav="roughcut">前往粗剪 (Step 5) →</button>
            </div>
          </div>

          <div class="task-list">
            ${tasks.length ? tasks.map(t => {
              const stCls = t.status === 'completed' ? 'lime' : t.status === 'failed' ? 'rose' : 'ice'
              const videoUrl = t.resultFile ? mediaUrl(project.id, t.resultFile) : (t.resultUrl || t.remoteUrl || '')
              const absPath = t.resultFile ? joinProjectPath(project.dirPath, t.resultFile) : ''
              return `
                <article class="task-card status-${esc(t.status || 'queued')}">
                  ${t.stale?'<p class="rd-warn">历史结果 · 内容已改或文件缺失，不会自动放入新粗剪。</p>':''}
                  <div class="studio-row-between">
                    <div class="studio-row">
                      ${ACTIVE_TASK_STATUSES.has(t.status) ? '<span class="pulse-dot ice"></span>' : ''}
                      <span class="badge ${stCls}">${esc(t.status)}</span>
                      <strong>${esc(t.sceneTitle || t.sceneId || t.id)}</strong>
                      <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(t.id)}</span>
                    </div>
                    <div class="studio-row">
                      <span class="badge">${esc(videoModelLabel(t.modelId))}</span>
                      <span class="badge">${esc(t.ratio || '')} · ${esc(t.resolution || '')} · ${esc(t.duration || '')}s</span>
                      <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(fmtLocal(t.submittedAt))}</span>
                    </div>
                  </div>
                  ${t.error ? `<div class="dryrun-alert blocker">错误：${esc(t.error)}</div>` : ''}
                  ${Array.isArray(t.log) && t.log.length ? `<div class="task-log-box">${esc(t.log.slice(-5).join('\n'))}</div>` : ''}
                  ${videoUrl ? `
                    <div class="task-result-wrap">
                      <video class="task-video" controls preload="metadata" src="${esc(videoUrl)}"></video>
                      <div class="studio-stack" style="gap:8px">
                        <div class="mono" style="font-size:11.5px;color:var(--lime)">成片已取回</div>
                        ${absPath ? `<div class="mono-path">${esc(absPath)}</div>` : ''}
                        <div class="studio-row">
                          <a class="btn-outline btn-sm" href="${esc(videoUrl)}" target="_blank" rel="noopener">新窗口打开 ↗</a>
                          ${absPath ? `<button class="btn-outline btn-sm" type="button" data-copy-text="${esc(absPath)}" data-copy-label="成片路径">复制绝对路径</button>` : ''}
                        </div>
                      </div>
                    </div>
                  ` : ''}
                </article>
              `
            }).join('') : '<div class="studio-hint">尚未提交平台视频生成任务。核对提示词后可点击上方「提交全部就绪片场 →」（先弹成本确认）或逐场手动提交。</div>'}
          </div>
        </section>
      `

      return `
        <div class="studio-stack">
          ${renderProjectHeaderBar(project, `
            <button class="btn-outline btn-sm" type="button" data-nav="scenes">返回画面设计</button>
            <button class="btn-outline btn-sm" type="button" data-nav="roughcut">前往粗剪 (Step 5) →</button>
          `)}

          <div class="pipeline-cta-bar">
            <div class="pipeline-cta-meta">
              <span class="mono" style="font-size:11px;color:var(--lime)">STEP 04 · 提示词与平台生成</span>
              <strong style="font-size:15px">提示词就绪 ${readyCount}/${scenes.length} 场 · 平台成片 ${doneTasks} ${project.recipe?'场可复用':'完成'} / ${runningTasks} 进行中 · ${esc(videoModelLabel(project.spec?.modelId))} (${esc(project.spec?.aspect || '9:16')} ${esc(project.spec?.resolution || '720p')})</strong>
            </div>
            <div class="pipeline-cta-actions">
              ${readyCount < scenes.length ? `<button class="btn-outline btn-sm" type="button" id="btn-advance-scenes" ${pipeRunning ? 'disabled' : ''}>补全未就绪提示词</button>` : ''}
              <button class="btn-primary" type="button" id="btn-advance-submit-all" ${pipeRunning || state.pipelineBusy || !readyCount ? 'disabled' : ''}>
                ${project.recipe?'核对需要生成的片场':'提交全部就绪片场'} →
              </button>
            </div>
          </div>

          ${renderPipelineStatusBanner(project)}
          ${renderCompactSkillStrip(project)}

          <div class="studio-split">
            <aside class="panel scene-rail">
              <div class="scene-rail-head">
                <strong style="font-size:13.5px">逐场提示词与状态 (${scenes.length})</strong>
              </div>
              ${scenes.length ? scenes.map((sc, idx) => `
                <button class="scene-item${active && sc.id === active.id ? ' active' : ''}" type="button" data-select-scene="${esc(sc.id)}">
                  <div class="scene-item-top">
                    <span class="scene-num">SCENE ${String(sc.index || idx + 1).padStart(2, '0')}</span>
                    ${promptStatusBadge(sc)}
                  </div>
                  <div class="scene-item-title">${esc(sc.title || '未命名片场')}</div>
                  <div class="scene-item-meta">
                    <span>${esc(sc.durationSec ?? 0)}s · ${getPromptValue(sc).length}字</span>
                    ${sceneTaskStatusBadge(project, sc.id)}
                  </div>
                </button>
              `).join('') : '<div class="studio-hint" style="padding:10px">暂无片场</div>'}
            </aside>
            <div class="studio-stack">
              ${rightEditorHtml}
              ${taskQueueHtml}
            </div>
          </div>
        </div>
      `
    }

    function renderRoughcutView() {
      const project = state.project
      if (!project) return renderProjectSelectorEmpty('粗剪')
      const rc = state.roughcut
      const clips = rc.clips || []
      const versions = rc.versions || []
      const candidates = rc.candidates || []
      const ff = rc.ffmpeg || { ok: true }
      const rcJob = state.aiJobs.roughcut
      const pipeRunning = project.pipeline?.status === 'running' || Boolean(state.aiJobs.pipeline?.running)
      const busy = Boolean(rcJob?.running) || rc.saving || rc.syncing || pipeRunning
      const isMs = rc.timeUnit === 'ms'

      const clipEffDur = c => {
        const s = Math.max(0, Number(c.inSec) || 0)
        const e = (c.outSec !== null && c.outSec !== undefined && c.outSec !== '') ? Number(c.outSec) : (Number(c.durationSec) || 0)
        return Math.max(0, Number((e - s).toFixed(3)))
      }
      const enabledClips = clips.filter(c => c.enabled !== false)
      const totalDur = Number(enabledClips.reduce((sum, c) => sum + clipEffDur(c), 0).toFixed(2))
      const selectedVer = versions.find(v => Number(v.version) === Number(rc.selectedVersion)) || versions[0] || null
      const previewUrl = selectedVer?.file ? mediaUrl(project.id, selectedVer.file) : ''
      const previewAbs = selectedVer?.file ? joinProjectPath(project.dirPath, selectedVer.file) : ''

      const fmtTrimVal = sec => {
        if (sec === null || sec === undefined || sec === '') return ''
        const n = Number(sec)
        if (!Number.isFinite(n)) return ''
        return isMs ? String(Math.round(n * 1000)) : String(Number(n.toFixed(2)))
      }

      return `
        <div class="studio-stack">
          ${renderProjectHeaderBar(project, `
            <button class="btn-outline btn-sm" type="button" data-nav="prompts">← 返回提示词与生成</button>
            <button class="btn-outline btn-sm" type="button" data-nav="deliver">前往配乐与交付 (Step 6) →</button>
          `)}

          <div class="pipeline-cta-bar">
            <div class="pipeline-cta-meta">
              <span class="mono" style="font-size:11px;color:var(--lime)">STEP 05 · 粗剪（纯剪辑 · 无配乐 · 无字幕 · 无包装）</span>
              <strong style="font-size:15px">时间线 ${enabledClips.length}/${clips.length} 段启用 · 预计总时长 ${totalDur}s · 已有 ${versions.length} 个粗剪版本 · 9:16 (${esc(project.spec?.resolution || '720p')})</strong>
            </div>
            <div class="pipeline-cta-actions">
              <button class="btn-outline btn-sm" type="button" id="btn-rc-sync" ${busy ? 'disabled' : ''}>${rc.syncing ? '同步中…' : '同步新成片'}</button>
              <button class="btn-primary" type="button" id="btn-rc-render" ${busy || !enabledClips.length || !ff.ok ? 'disabled' : ''}>
                ${rcJob?.running ? '粗剪合成中…' : (versions.length ? '重新生成新版本粗剪 →' : '生成粗剪 (v1) →')}
              </button>
            </div>
          </div>

          ${renderPipelineStatusBanner(project)}
          ${renderJobRunningBanner('roughcut', 'ffmpeg 正在合成 9:16 粗剪（无配乐/无字幕/无包装）…')}

          ${!ff.ok ? `
            <div class="dryrun-alert blocker">
              <strong>缺少 ffmpeg / ffprobe：</strong>
              <span>${esc(ff.error || '未在本地检测到 ffmpeg，无法合成粗剪')}</span>
            </div>
          ` : ''}

          ${rc.error ? `<div class="dryrun-alert blocker">加载粗剪数据失败：${esc(rc.error)}</div>` : ''}

          <div class="roughcut-layout">

            <section class="panel studio-panel-pad studio-stack" style="gap:14px">
              <div class="studio-row-between" style="flex-wrap:wrap;gap:8px">
                <div>
                  <div class="studio-eyebrow"><span class="kicker-dot"></span>ROUGHCUT TIMELINE (${clips.length})</div>
                  <h3 class="serif" style="margin:0;font-size:19px">片段时间线 · 调序 / 裁入出点 / 替换</h3>
                </div>
                <div class="studio-row" style="gap:6px;flex-wrap:wrap">
                  ${rc.dirty ? '<span class="studio-dirty-pill">有未保存调整</span>' : ''}
                  <div class="seg-tabs">
                    <button class="seg-btn${!isMs ? ' active' : ''}" type="button" data-rc-unit="sec">秒 (s)</button>
                    <button class="seg-btn${isMs ? ' active' : ''}" type="button" data-rc-unit="ms">毫秒 (ms)</button>
                  </div>
                  <button class="btn-outline btn-sm" type="button" id="btn-rc-reset" ${busy ? 'disabled' : ''}>按片场重置</button>
                  <button class="btn-primary btn-sm" type="button" id="btn-rc-save" ${busy || !rc.dirty ? 'disabled' : ''}>${rc.saving ? '保存中…' : '保存时间线'}</button>
                </div>
              </div>

              ${clips.length ? `
                <div class="rc-timeline-bar" title="粗剪拼接顺序预览">
                  ${clips.map((c, idx) => {
                    const dur = clipEffDur(c) || 1
                    const pct = totalDur > 0 ? Math.max(10, Math.round((dur / totalDur) * 100)) : Math.round(100 / clips.length)
                    return `
                      <div class="rc-timeline-seg${c.enabled === false ? ' disabled' : ''}" style="flex:${pct} 1 0">
                        <span class="mono" style="color:var(--lime)">#${String(idx + 1).padStart(2, '0')} ${c.sceneIndex ? `场${c.sceneIndex}` : ''}</span>
                        <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.sceneTitle || c.sourceFile.split('/').pop())}</span>
                        <span class="mono" style="font-size:10px;color:var(--text-dim)">${dur}s</span>
                      </div>
                    `
                  }).join('')}
                </div>
              ` : ''}

              ${rc.loading ? `
                <div class="loading-shell"><div class="loading-bar"></div><p class="mono">读取片段与探测视频时长…</p></div>
              ` : clips.length ? `
                <div class="rc-clips-list">
                  ${clips.map((c, idx) => {
                    const dur = clipEffDur(c)
                    const clipUrl = c.sourceFile ? mediaUrl(project.id, c.sourceFile) : ''
                    const hasInCandidates = candidates.some(x => x.relFile === c.sourceFile)
                    return `
                      <article class="rc-clip-card${c.enabled === false ? ' is-disabled' : ''}">
                        <div class="studio-row-between" style="flex-wrap:wrap;gap:8px">
                          <div class="studio-row" style="gap:8px;flex-wrap:wrap">
                            <label class="studio-row" style="gap:6px;cursor:pointer">
                              <input type="checkbox" data-rc-toggle="${idx}" ${c.enabled !== false ? 'checked' : ''}>
                              <span class="badge lime mono">#${String(idx + 1).padStart(2, '0')}</span>
                            </label>
                            ${c.sceneIndex ? `<span class="badge ice">片场 ${esc(c.sceneIndex)}</span>` : ''}
                            <strong style="font-size:13.5px">${esc(c.sceneTitle || '视频片段')}</strong>
                            ${candidates.some(x=>x.relFile===c.sourceFile&&x.stale)?'<span class="rd-warn">旧版 · 请在下方单独替换视频源</span>':''}
                            <span class="mono" style="font-size:11px;color:var(--text-muted)">
                              原片 ${c.durationSec ? c.durationSec + 's' : '—'}${c.width && c.height ? ` · ${c.width}×${c.height}` : ''} → 实剪 <b style="color:var(--lime)">${dur}s</b> (${Math.round(dur * 1000)}ms)
                            </span>
                          </div>
                          <div class="studio-row" style="gap:5px">
                            <button class="btn-micro" type="button" data-rc-move="${idx}:-1" ${idx === 0 ? 'disabled' : ''}>↑ 上移</button>
                            <button class="btn-micro" type="button" data-rc-move="${idx}:1" ${idx === clips.length - 1 ? 'disabled' : ''}>↓ 下移</button>
                            ${clipUrl ? `<a class="btn-micro" href="${esc(clipUrl)}" target="_blank" rel="noopener" style="text-decoration:none">预览 ↗</a>` : ''}
                            <button class="btn-micro danger" type="button" data-rc-remove="${idx}">移除</button>
                          </div>
                        </div>

                        <div class="rc-clip-controls">
                          <div class="form-field">
                            <label><span>视频源（替换片段）</span><span class="mono">SOURCE</span></label>
                            <select class="select" data-rc-replace="${idx}">
                              ${!hasInCandidates ? `<option value="${esc(c.sourceFile)}" selected>${esc(c.sourceFile)}</option>` : ''}
                              ${candidates.map(cand => `<option value="${esc(cand.relFile)}"${cand.relFile === c.sourceFile ? ' selected' : ''}>${esc(cand.label)}</option>`).join('')}
                            </select>
                          </div>
                          <div class="form-field">
                            <label><span>入点 (${isMs ? 'ms' : 's'})</span><span class="mono">IN</span></label>
                            <input class="input mono" type="number" step="${isMs ? '100' : '0.1'}" min="0" data-rc-in="${idx}" value="${esc(fmtTrimVal(c.inSec))}" placeholder="0">
                          </div>
                          <div class="form-field">
                            <label><span>出点 (${isMs ? 'ms' : 's'})</span><span class="mono">OUT</span></label>
                            <input class="input mono" type="number" step="${isMs ? '100' : '0.1'}" min="0" data-rc-out="${idx}" value="${esc(fmtTrimVal(c.outSec))}" placeholder="${isMs ? Math.round((c.durationSec || 0) * 1000) : (c.durationSec || '片尾')}">
                          </div>
                          <button class="btn-outline btn-sm" type="button" data-rc-reset-trim="${idx}" title="恢复全段不裁切">全段</button>
                        </div>
                      </article>
                    `
                  }).join('')}
                </div>
              ` : `
                <div class="empty-state" style="padding:36px 20px">
                  <h4>暂无粗剪片段</h4>
                  <p>请先在「Step 4 提示词与生成」完成平台视频取回，或点击上方「同步新成片」从项目视频目录导入片段。</p>
                  <div class="studio-row" style="justify-content:center;gap:8px;margin-top:8px">
                    <button class="btn-outline btn-sm" type="button" id="btn-rc-sync-empty">扫描并同步项目视频</button>
                    <button class="btn-primary btn-sm" type="button" data-nav="prompts">前往提示词与生成 →</button>
                  </div>
                </div>
              `}

              ${candidates.length ? `
                <div class="studio-row" style="gap:8px;padding-top:10px;border-top:1px solid var(--border);flex-wrap:wrap">
                  <select class="select" id="rc-add-candidate" style="flex:1;min-width:220px">
                    ${candidates.map(cand => `<option value="${esc(cand.relFile)}"${cand.relFile === rc.addFile ? ' selected' : ''}>${esc(cand.label)}</option>`).join('')}
                  </select>
                  <button class="btn-outline btn-sm" type="button" id="btn-rc-add-clip">＋ 追加片段到末尾</button>
                </div>
              ` : ''}
            </section>

            <div class="studio-stack">
              <section class="panel studio-panel-pad studio-stack" style="gap:12px">
                <div class="studio-row-between">
                  <div>
                    <div class="studio-eyebrow"><span class="kicker-dot"></span>ROUGHCUT PREVIEW</div>
                    <h3 class="serif" style="margin:0;font-size:18px">${selectedVer ? `粗剪 v${selectedVer.version} 预览` : '粗剪预览'}</h3>
                  </div>
                  <span class="badge lime">9:16 纯剪版</span>
                </div>

                ${previewUrl ? `
                  <video class="rc-preview-video" controls preload="metadata" src="${esc(previewUrl)}"></video>
                  <div class="studio-row" style="gap:6px;flex-wrap:wrap">
                    <span class="badge ice">${esc(selectedVer.durationSec || 0)}s</span>
                    <span class="badge">${esc(selectedVer.width || 720)}×${esc(selectedVer.height || 1280)}</span>
                    <span class="badge">${esc(fmtBytes(selectedVer.sizeBytes || 0))}</span>
                    <span class="badge">${esc(selectedVer.clipCount || 0)} 段拼接</span>
                  </div>
                  <div class="mono-path" title="${esc(previewAbs)}">${esc(selectedVer.file)}</div>
                  <div class="studio-row" style="gap:8px;flex-wrap:wrap">
                    <a class="btn-outline btn-sm" href="${esc(previewUrl)}" target="_blank" rel="noopener">新窗口播放 ↗</a>
                    <button class="btn-outline btn-sm" type="button" data-copy-text="${esc(previewAbs)}" data-copy-label="粗剪路径">复制绝对路径</button>
                    <button class="btn-primary btn-sm" type="button" data-nav="deliver">满意，去配乐与交付 →</button>
                  </div>
                ` : `
                  <div class="empty-state" style="padding:30px 16px">
                    <h4>尚未生成粗剪版本</h4>
                    <p>在左侧确认片段顺序和入出点后，点击「生成粗剪」即可用 ffmpeg 合成 9:16 纯粗剪（无配乐、无字幕、无包装），输出至 <span class="mono">文稿素材/粗剪/粗剪-v1.mp4</span>。</p>
                  </div>
                `}
              </section>

              <section class="panel studio-panel-pad studio-stack" style="gap:10px">
                <div class="studio-row-between">
                  <div>
                    <div class="studio-eyebrow"><span class="kicker-dot"></span>VERSION HISTORY (${versions.length})</div>
                    <h3 class="serif" style="margin:0;font-size:17px">粗剪版本列表</h3>
                  </div>
                  <button class="btn-micro" type="button" data-nav="artifacts">在产出物中心查看 →</button>
                </div>
                ${versions.length ? `
                  <div class="rc-version-list">
                    ${versions.map(v => `
                      <button class="rc-version-item${Number(v.version) === Number(selectedVer?.version) ? ' active' : ''}" type="button" data-rc-select-ver="${esc(v.version)}">
                        <div>
                          <div class="studio-row" style="gap:6px">
                            <span class="badge lime mono">v${esc(v.version)}</span>
                            <strong style="font-size:13px">${esc(v.file.split('/').pop())}</strong>
                          </div>
                          <div class="studio-hint" style="margin-top:3px">${esc(v.durationSec || 0)}s · ${esc(v.width || 720)}×${esc(v.height || 1280)} · ${esc(v.clipCount || 0)} 段 · ${esc(fmtBytes(v.sizeBytes || 0))}</div>
                        </div>
                        <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(fmtLocal(v.createdAt))}</span>
                      </button>
                    `).join('')}
                  </div>
                ` : '<div class="studio-hint">每次点击「生成粗剪」会自动保留历史版本（v1、v2…），不会覆盖旧版。</div>'}
              </section>
            </div>
          </div>
        </div>
      `
    }

    function renderDeliverView() {
      const project = state.project
      if (!project) return renderProjectSelectorEmpty('配乐与交付')
      const tab = state.deliverTab || 'music'
      const mu = project.music || {}
      const rcVers = project.roughcut?.versions || []
      const latestRc = rcVers[0] || null
      const artSum = state.artifactsData.loadedFor === project.id
        ? state.artifactsData.groups.reduce((a, g) => a + (Number(g.count) || (g.items || []).length), 0)
        : ((project.tasks?.length || 0) + rcVers.length)

      let bodyHtml = ''
      if (tab === 'artifacts') bodyHtml = renderArtifactsView()
      else if (tab === 'files') bodyHtml = renderFilesView()
      else if (tab === 'bsegments') bodyHtml = renderBsegmentsView()
      else bodyHtml = renderMusicView()

      return `
        <div class="studio-stack">
          ${renderPipelineStatusBanner(project)}

          <div class="pipeline-cta-bar">
            <div class="pipeline-cta-meta">
              <span class="mono" style="font-size:11px;color:var(--lime)">STEP 06 · 配乐与交付（包装）</span>
              <strong style="font-size:14.5px">${latestRc
                ? `当前粗剪底片：v${latestRc.version}（${latestRc.durationSec || 0}s · ${latestRc.width || 720}×${latestRc.height || 1280}）· 可继续配乐包装或在产出物中心导出`
                : '尚未生成粗剪底片，建议先在「Step 5 粗剪」合成 9:16 纯粗剪后再做配乐包装'}</strong>
            </div>
            <div class="pipeline-cta-actions">
              <button class="btn-outline btn-sm" type="button" data-nav="roughcut">← 返回粗剪 (Step 5)</button>
            </div>
          </div>

          <div class="tool-subtabs" role="tablist" aria-label="配乐与交付子面板">
            <button class="tool-subtab${tab === 'music' ? ' active' : ''}" type="button" data-deliver-tab="music">
              <span>配乐工坊</span><span class="badge ${mu.result ? 'lime' : ''}">${mu.result ? '已就绪' : (mu.mode || '待配')}</span>
            </button>
            <button class="tool-subtab${tab === 'artifacts' ? ' active' : ''}" type="button" data-deliver-tab="artifacts">
              <span>产出物中心</span><span class="badge ice">${artSum}</span>
            </button>
            <button class="tool-subtab${tab === 'files' ? ' active' : ''}" type="button" data-deliver-tab="files">
              <span>项目文件</span><span class="badge">DIR</span>
            </button>
            <button class="tool-subtab${tab === 'bsegments' ? ' active' : ''}" type="button" data-deliver-tab="bsegments">
              <span>B段库 · AB拼接</span><span class="badge ice">B</span>
            </button>
          </div>
          ${bodyHtml}
          ${renderAcceptanceChecklist(project)}
        </div>
      `
    }

    let html = ''
    switch (state.view) {
      case 'overview': html = renderOverview(); break
      case 'new': html = renderNewProject(); break
      case 'script': html = renderScriptView(); break
      case 'scenes': html = renderScenesStepView(); break
      case 'prompts': html = renderPromptsStepView(); break
      case 'roughcut': html = renderRoughcutView(); break
      case 'deliver': html = renderDeliverView(); break
      case 'iterate': html = renderIterateView(); break
      default: html = renderOverview()
    }
    root.innerHTML = html
    if (state.view==='script') desk.mount(root)
    renderSubmitConfirmModal()
  }

  async function handleGlobalControllerChange(id) {
    if (!id) return
    try {
      const res = await api('/api/ai/config', { controller: id })
      state.config.controller = res.controller || id
      if (Array.isArray(res.options)) state.config.controllers = window.controllerOptions(res.options)
      state.openAiPickerId = ''
      syncChrome()
      renderCurrentView()
      toast(`已切换全局主控 AI：${findController(state.config.controller)?.label || id}`)
    } catch (err) {
      toast('切换主控 AI 失败：' + err.message, 'error')
    }
  }

  async function submitNewProject() {
    const f = state.newForm
    const dirName = f.dirName.trim()
    if (!dirName) { toast('请填写项目目录简称', 'error'); return }

    const {style, brief} = projectFields(f)
    const payload = {
      dirName,
      date: f.date.trim() || todayYYMMDD(),
      title: f.title.trim() || dirName,
      style,
      brief: brief?.trim(),
      spec: {
        modelId: f.modelId || state.config.defaultSpec.modelId,
        aspect: f.aspect || '9:16',
        resolution: f.resolution || '720p'
      },
      imageSettings: {
        channel: f.imageChannel || state.config.defaultImage.channel,
        modelId: f.imageModelId || state.config.defaultImage.modelId
      }
    }

    let replicateSource = null
    if (f.sourceType === 'meme') {
      if (!f.scriptJobId) { toast('请先选择一条梗库脚本任务', 'error'); return }
      payload.fromJob = f.scriptJobId
      payload.scriptJobId = f.scriptJobId
    } else if (f.sourceType === 'paste') {
      payload.sourceType = f.uploadedFileName ? 'upload' : 'paste'
      payload.scriptMd = f.scriptMd
    } else {
      replicateSource = { kind: f.replicateKind }
      if (f.replicateKind === 'path') replicateSource.path = f.replicatePath.trim()
      else if (f.replicateKind === 'url') replicateSource.url = f.replicateUrl.trim()
      else if (f.replicateKind === 'meme') replicateSource.memeId = f.replicateMemeId
      else replicateSource.text = f.replicateText.trim()

      const hasVal = replicateSource.path || replicateSource.url || replicateSource.memeId || replicateSource.text
      if (!hasVal) { toast('请填写视频复刻的来源内容', 'error'); return }
      payload.sourceType = 'replicate'
      try {
        replicateSource = withRemake(replicateSource,f.remake)
      } catch (err) { toast(err.message,'error'); return }
      const model = findController(effectiveControllerId('replicate'))
      if (f.replicateAutoAnalyze && f.replicateKind !== 'text' && !model?.vision) { toast('请先选择可读图的分析模型','error'); return }
      if(!f.recipe.versions.length){toast('至少保留一个成片版本','error');return}
      payload.recipe=structuredClone(f.recipe)
      payload.replicateSource = replicateSource
    }

    f.submitting = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/projects', payload)
      let proj = res.project
      if (!proj?.id) throw Error('服务端未返回新建项目信息')
      if (payload.imageSettings && (proj.imageSettings?.channel !== payload.imageSettings.channel || proj.imageSettings?.modelId !== payload.imageSettings.modelId)) {
        try {
          const upd = await api('/api/studio/project', { id: proj.id, patch: { imageSettings: payload.imageSettings } })
          if (upd.project) proj = upd.project
        } catch {}
      }
      await loadProjects()
      syncProjectToDrafts(proj, { forceResetDrafts: true })
      state.projectId = proj.id
      saveStoredProjectId(proj.id)
      f.dirName = ''
      f.title = ''
      f.uploadedFileName = ''
      toast(`已创建项目「${proj.title}」`)

      await navigate('script', { projectId: proj.id })
      if (replicateSource && f.replicateAutoAnalyze) {
        state.replicateForm = replicateForm(replicateSource)
        await runReplicateAnalyze()
      }
    } catch (err) {
      toast('新建项目失败：' + err.message, 'error')
    } finally {
      f.submitting = false
      renderCurrentView()
    }
  }

  async function runReplicateAnalyze() {
    const project = state.project
    if (!project) return
    const rf = state.replicateForm
    let source = { kind: rf.kind }
    if (rf.kind === 'path') source.path = rf.path.trim()
    else if (rf.kind === 'url') source.url = rf.url.trim()
    else if (rf.kind === 'meme') source.memeId = rf.memeId
    else source.text = rf.text.trim()

    if (!(source.path || source.url || source.memeId || source.text)) {
      toast('请先填写复刻分析的源路径 / URL / 梗或文本', 'error')
      return
    }

    try { source = withRemake(source,rf.remake) } catch (err) { toast(err.message,'error'); return }
    const ctlId = effectiveControllerId('replicate')
    const ctlObj = findController(ctlId)
    if (rf.kind !== 'text' && ctlObj && ctlObj.vision === false) {
      toast('当前所选模型不支持读图（纯文本），请先切换为支持读图的 AI 控制器', 'error')
      return
    }

    try {
      const res = await api('/api/studio/replicate/analyze', {
        projectId: project.id,
        source,
        controller: ctlId || undefined
      })
      if (res.jobId) {
        toast('已启动视频复刻分析，正在抽帧与拆解…', 'info')
        startAiPoll('replicate', res.jobId, {
          projectId: project.id,
          onDone: async result => {
            state.replicateResult = result
            await loadProject(project.id, { silent: true })
            syncChrome()
            renderCurrentView()
            toast('分析完成，请核对后再采用')
          },
          onFail: errMsg => {
            renderCurrentView()
            toast('复刻分析失败：' + errMsg, 'error')
          }
        })
      } else if (res.template) {
        state.replicateResult = res
        await loadProject(project.id, { silent: true })
        renderCurrentView()
        toast('分析完成，请核对后再采用')
      }
    } catch (err) {
      toast('发起复刻分析失败：' + err.message, 'error')
    }
  }

  async function applyReplicateAsScript() {
    const project = state.project
    const rep = state.replicateResult || project?.replicate
    const template = rep?.template || rep
    if (!project || !template) return
    if (state.scriptEditDirty || state.scenesDirty || project.scenes?.some(isPromptDirty) || state.roughcut.dirty) { toast('请先保存或撤销未保存的编辑','error'); return }
    const replaceExisting = !!(project.scriptMd?.trim() || project.scenes?.length || project.useCsv)
    if (replaceExisting && !window.confirm(template.analysisId ? '将备份并替换当前脚本和分镜，确定采用这份逐镜稿？' : '确定用模板替换当前脚本？')) return
    state.replicateApplying = true
    renderCurrentView()
    try {
      await api('/api/studio/project/replicate/apply', { id: project.id, template: template.analysisId ? {analysisId:template.analysisId} : template, revision:project.updatedAt, replaceExisting })
      await loadProject(project.id, { forceResetDrafts: true, silent: true })
      state.scriptEditDraft = state.project?.scriptMd || ''
      state.scriptEditDirty = false
      syncChrome()
      toast(template.analysisId ? '已建立分镜，请在画面设计里核对' : '已将复刻模板采用为项目脚本')
    } catch (err) {
      toast('采用为脚本失败：' + err.message, 'error')
    } finally {
      state.replicateApplying = false
      renderCurrentView()
    }
  }

  async function saveProjectScript() {
    if (!state.project) return
    state.scriptSaving = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project', { id: state.project.id, patch: { scriptMd: state.scriptEditDraft } })
      if (res.project) syncProjectToDrafts(res.project)
      state.scriptEditDirty = false
      syncChrome()
      toast('已保存脚本文稿')
      return true
    } catch (err) {
      toast('保存脚本失败：' + err.message, 'error')
      return false
    } finally {
      state.scriptSaving = false
      renderCurrentView()
    }
  }

  async function saveProjectSettings() {
    const project = state.project
    const sd = state.settingsDraft
    if (!project || !sd) return
    state.settingsSaving = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project', {
        id: project.id,
        patch: {
          title: sd.title.trim() || project.title,
          brief: sd.brief,
          spec: { modelId: sd.modelId, aspect: sd.aspect, resolution: sd.resolution },
          imageSettings: { channel: sd.imageChannel, modelId: sd.imageModelId }
        }
      })
      if (res.project) syncProjectToDrafts(res.project, { forceResetDrafts: true })
      await loadProjects()
      syncChrome()
      toast('已保存项目规格与生图渠道配置')
    } catch (err) {
      toast('保存项目设置失败：' + err.message, 'error')
    } finally {
      state.settingsSaving = false
      renderCurrentView()
    }
  }

  async function saveCsvProject() {
    if (!state.project) return
    const d = state.csvData
    d.saving = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/csv', {
        id: state.project.id,
        columns: CSV_COLUMNS.map(({ key, label }) => ({ key, label })),
        rows: d.rows,
        useCsv: d.useCsv
      })
      d.rows = Array.isArray(res.rows) ? res.rows : d.rows
      d.useCsv = Boolean(res.useCsv ?? d.useCsv)
      d.dirty = false
      d.error = ''
      await loadProject(state.project.id, { silent: true })
      syncChrome()
      toast('已保存至 文稿素材/脚本模型.csv')
    } catch (err) {
      toast('保存 CSV 失败：' + err.message, 'error')
    } finally {
      d.saving = false
      renderCurrentView()
    }
  }

  async function exportCsvFile() {
    const d = state.csvData
    try {
      const res = await api('/api/studio/csv/serialize', {
        columns: CSV_COLUMNS.map(({ key, label }) => ({ key, label })),
        rows: d.rows
      })
      const csvText = res.csvText ?? ''
      const blob = new Blob([csvText.startsWith('\uFEFF') ? csvText : '\uFEFF' + csvText], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      triggerDownload(url, `${state.project?.title || '脚本模型'}.csv`)
      setTimeout(() => URL.revokeObjectURL(url), 5000)
      toast('已导出脚本模型 CSV')
    } catch (err) {
      toast('导出 CSV 失败：' + err.message, 'error')
    }
  }

  async function applyCsvToScenes() {
    if (!state.project) return
    const d = state.csvData
    if (d.dirty) {
      await saveCsvProject()
      if (d.dirty) return
    }
    if ((state.project.scenes || []).length && !window.confirm('用 CSV 生成分镜将替换当前片场列表，确定继续？')) return
    d.applying = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/csv/apply', { id: state.project.id })
      if (res.project) syncProjectToDrafts(res.project, { forceResetDrafts: true })
      else await loadProject(state.project.id, { forceResetDrafts: true, silent: true })
      syncChrome()
      toast('已由 CSV 生成分镜片场！', 'ok', { label: '去分镜工作台 →', onClick: () => navigate('scenes') })
    } catch (err) {
      toast('用 CSV 生成分镜失败：' + err.message, 'error')
    } finally {
      d.applying = false
      renderCurrentView()
    }
  }

  async function saveProjectSkills() {
    if (!state.project) return
    const d = state.skillsData
    d.saving = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/skills', {
        id: state.project.id,
        detectedType: d.detectedType,
        enabled: d.enabled
      })
      d.detectedType = res.detectedType || d.detectedType
      d.enabled = Array.isArray(res.enabled) ? res.enabled : d.enabled
      d.dirty = false
      d.error = ''
      await loadProject(state.project.id, { silent: true })
      syncChrome()
      toast('Skill 调用配置已保存，下次拆分镜/提示词立即生效')
    } catch (err) {
      toast('保存 Skill 失败：' + err.message, 'error')
    } finally {
      d.saving = false
      renderCurrentView()
    }
  }

  async function classifyProjectSkills() {
    if (!state.project) return
    const d = state.skillsData
    d.classifying = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/skills/classify', {
        id: state.project.id,
        controller: effectiveControllerId('skills') || undefined
      }, { timeoutMs: 90000 })
      d.detectedType = res.detectedType || d.detectedType
      d.enabled = Array.isArray(res.enabled) ? res.enabled : d.enabled
      if (Array.isArray(res.catalog)) d.catalog = res.catalog
      d.dirty = false
      d.error = ''
      await loadProject(state.project.id, { silent: true })
      syncChrome()
      toast(`已重新识别脚本类型：${d.detectedType?.label || d.detectedType?.id}`)
    } catch (err) {
      toast('重新识别失败：' + err.message, 'error')
    } finally {
      d.classifying = false
      renderCurrentView()
    }
  }

  async function runScriptReview() {
    if (!state.project) return
    const ui = state.reviewUi
    ui.submitting = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/review/run', { id: state.project.id, mode: ui.mode })
      if (ui.mode === 'off') {
        await loadProject(state.project.id, { silent: true })
        syncChrome()
        toast('已关闭审核（拆完片场后将直接自动生成提示词）')
      } else if (ui.mode === 'manual') {
        await loadProject(state.project.id, { silent: true })
        syncChrome()
        toast('已开启手动审核，请在下方提交裁决结果')
      } else if (res.jobId) {
        toast(`已启动${ui.mode === 'blind' ? '跨模型盲审' : '自审'}，请等待评分返回…`, 'info')
        startAiPoll('review', res.jobId, {
          projectId: state.project.id,
          onDone: async () => {
            await loadProject(state.project.id, { silent: true })
            syncChrome()
            renderCurrentView()
            toast('AI 脚本审核完成！')
          },
          onFail: errMsg => {
            renderCurrentView()
            toast('AI 审核失败：' + errMsg, 'error')
          }
        })
      } else {
        await loadProject(state.project.id, { silent: true })
        syncChrome()
        toast('审核结果已更新')
      }
    } catch (err) {
      toast('发起审核失败：' + err.message, 'error')
    } finally {
      ui.submitting = false
      renderCurrentView()
    }
  }

  async function decideManualReview() {
    if (!state.project) return
    const ui = state.reviewUi
    ui.submitting = true
    renderCurrentView()
    try {
      await api('/api/studio/project/review/decide', {
        id: state.project.id,
        decision: ui.decision,
        comment: ui.comment
      })
      await loadProject(state.project.id, { silent: true })
      syncChrome()
      toast('人工审核决定已提交并归档至 文稿素材/审核意见.md')
    } catch (err) {
      toast('提交审核决定失败：' + err.message, 'error')
    } finally {
      ui.submitting = false
      renderCurrentView()
    }
  }

  async function saveScenesDraft() {
    if (!state.project) return
    state.scenesSaving = true
    renderCurrentView()
    try {
      const normalized = state.scenesDraft.map((sc, i) => ({ ...sc, index: i + 1 }))
      const res = await api('/api/studio/project', { id: state.project.id, patch: { scenes: normalized } })
      if (res.project) syncProjectToDrafts(res.project, { forceResetDrafts: true })
      await loadProjects()
      syncChrome()
      toast('已保存全部分镜')
      return true
    } catch (err) {
      toast('保存分镜失败：' + err.message, 'error')
      return false
    } finally {
      state.scenesSaving = false
      renderCurrentView()
    }
  }

  async function runAiSplit() {
    if (!state.project) return
    try {
      const res = await api('/api/studio/split', {
        id: state.project.id,
        instruction: state.splitInstruction.trim(),
        controller: effectiveControllerId('split') || undefined
      })
      toast('已启动 AI 拆片场…', 'info')
      startAiPoll('split', res.jobId, {
        projectId: state.project.id,
        onDone: async () => {
          await loadProject(state.project.id, { forceResetDrafts: true, silent: true })
          await loadProjects()
          syncChrome()
          renderCurrentView()
          toast(`AI 拆分完成，共 ${(state.project?.scenes || []).length} 个片场`)
        },
        onFail: errMsg => {
          renderCurrentView()
          toast('AI 拆分失败：' + errMsg, 'error')
        }
      })
    } catch (err) {
      toast('发起 AI 拆片场失败：' + err.message, 'error')
    }
  }

  async function runPromptGenerate(instruction = '') {
    const project = state.project
    const scene = getActiveScene(false)
    if (!project || !scene) return
    try {
      const res = await api('/api/studio/prompt/generate', {
        id: project.id,
        sceneId: scene.id,
        instruction,
        controller: effectiveControllerId('prompt') || undefined
      })
      toast(`已启动片场 ${scene.index} 提示词生成…`, 'info')
      startAiPoll('prompt', res.jobId, {
        projectId: project.id,
        meta: { sceneId: scene.id },
        onDone: async result => {
          await loadProject(project.id, { silent: true })
          if (result?.sceneId) delete state.promptDrafts[result.sceneId]
          else delete state.promptDrafts[scene.id]
          state.promptAdjustText = ''
          syncChrome()
          renderCurrentView()
          toast(`片场 ${scene.index} 提示词已生成并保存`)
        },
        onFail: errMsg => {
          renderCurrentView()
          toast('生成提示词失败：' + errMsg, 'error')
        }
      })
    } catch (err) {
      toast('发起提示词生成失败：' + err.message, 'error')
    }
  }

  async function saveActivePrompt() {
    const project = state.project
    const scene = getActiveScene(false)
    if (!project || !scene) return
    const text = getPromptValue(scene).trim()
    if (!text) { toast('提示词不能为空', 'error'); return }
    state.promptSaving = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/prompt/save', { id: project.id, sceneId: scene.id, promptText: text })
      if (res.project) syncProjectToDrafts(res.project)
      delete state.promptDrafts[scene.id]
      await loadProjects()
      syncChrome()
      toast(`片场 ${scene.index} 提示词已保存`)
    } catch (err) {
      toast('保存提示词失败：' + err.message, 'error')
    } finally {
      state.promptSaving = false
      renderCurrentView()
    }
  }

  async function generateStickman(sceneIdOrAll) {
    if (!state.project) return
    const ui = state.stickmanUi
    ui.generating = true
    renderCurrentView()
    try {
      const body = {
        id: state.project.id,
        framesPerScene: Number(ui.framesPerScene) || 4
      }
      if (sceneIdOrAll && sceneIdOrAll !== 'ALL') body.sceneId = sceneIdOrAll
      if (ui.seed.trim()) body.seed = ui.seed.trim()
      await api('/api/studio/project/stickman/generate', body, { timeoutMs: 60000 })
      await loadProject(state.project.id, { silent: true })
      syncChrome()
      toast(sceneIdOrAll === 'ALL' ? '已批量生成全部片场火柴人参考' : '已生成该片场火柴人动作参考')
    } catch (err) {
      toast('生成火柴人失败：' + err.message, 'error')
    } finally {
      ui.generating = false
      renderCurrentView()
    }
  }

  async function redrawStickmanFrame(sceneId, frame) {
    if (!state.project) return
    const ui = state.stickmanUi
    const key = `${sceneId}:${frame}`
    ui.redrawingKey = key
    renderCurrentView()
    try {
      const randomSeed = String(Math.floor(Math.random() * 1e9))
      await api('/api/studio/project/stickman/redraw', {
        id: state.project.id,
        sceneId,
        frame: Number(frame),
        seed: randomSeed
      })
      await loadProject(state.project.id, { silent: true })
      syncChrome()
      toast(`已重绘第 ${frame} 帧火柴人`)
    } catch (err) {
      toast('重绘火柴人失败：' + err.message, 'error')
    } finally {
      ui.redrawingKey = ''
      renderCurrentView()
    }
  }

  async function runImageGenerate() {
    if (!state.project) return
    const ui = state.imageUi
    if (!ui.prompt.trim()) { toast('请先输入生图提示词', 'error'); return }
    try {
      const res = await api('/api/studio/project/image/generate', {
        id: state.project.id,
        sceneId: ui.sceneId || undefined,
        prompt: ui.prompt.trim(),
        refs: ui.refIds,
        channel: ui.channel,
        modelId: ui.modelId,
        aspect: ui.aspect,
        note: ui.note.trim() || undefined
      })
      if (res.jobId) {
        toast('已提交生图任务，后台轮询结果…', 'info')
        startAiPoll('image', res.jobId, {
          projectId: state.project.id,
          onDone: async () => {
            await loadProject(state.project.id, { silent: true })
            syncChrome()
            renderCurrentView()
            toast('参考图生成完成并已写入项目参考库！')
          },
          onFail: errMsg => {
            renderCurrentView()
            toast('图片生成失败：' + errMsg, 'error')
          }
        })
      } else {
        await loadProject(state.project.id, { silent: true })
        syncChrome()
        renderCurrentView()
        toast('图片已生成')
      }
    } catch (err) {
      toast('发起图片生成失败：' + err.message, 'error')
    }
  }

  async function saveImageDefaultSettings() {
    if (!state.project) return
    state.imageUi.savingDefault = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project', {
        id: state.project.id,
        patch: { imageSettings: { channel: state.imageUi.channel, modelId: state.imageUi.modelId } }
      })
      if (res.project) syncProjectToDrafts(res.project)
      syncChrome()
      toast('已保存默认图片渠道与模型')
    } catch (err) {
      toast('保存失败：' + err.message, 'error')
    } finally {
      state.imageUi.savingDefault = false
      renderCurrentView()
    }
  }

  async function mountRefToScene(refId, sceneId) {
    const project = state.project
    if (!project) return
    const scenes = clone(project.scenes || [])
    const target = scenes.find(s => s.id === sceneId)
    if (!target) return
    const curIds = getSceneRefIds(target)
    if (curIds.includes(refId)) { toast('该参考图已挂载到目标片场', 'info'); return }
    target.refIds = [...curIds, refId]
    try {
      const res = await api('/api/studio/project', { id: project.id, patch: { scenes } })
      if (res.project) syncProjectToDrafts(res.project, { forceResetDrafts: true })
      renderCurrentView()
      toast(`已挂载为片场 ${target.index} 的参考图`)
    } catch (err) {
      toast('挂载失败：' + err.message, 'error')
    }
  }

  async function submitPlatformTask(pv) {
    const project = state.project
    const scene = getActiveScene(false)
    if (!project || !scene) return
    if (!getScenePromptText(scene).trim()) { toast('该片场还没有提示词，请先前往提示词工坊编写', 'error'); return }
    state.taskSubmitting = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/task/submit', { id: project.id, sceneId: scene.id, confirmed:!!pv, ...acceptedQuote(pv) }, { timeoutMs: 120000 })
      if(res.needsConfirm){
        state.submitConfirm={confirmKind:'single',action:'single',sceneId:scene.id,preview:res.preview,submitting:false}
        renderSubmitConfirmModal();return
      }
      if (res.project) syncProjectToDrafts(res.project)
      await loadProjects()
      syncChrome()
      toast(`已提交片场 ${scene.index} 生成任务，后台自动轮询`)
    } catch (err) {
      toast('提交平台任务失败：' + err.message, 'error')
    } finally {
      state.taskSubmitting = false
      renderCurrentView()
    }
  }

  function resumePipelinePoll(projectId, jobId) {
    if (!projectId || !jobId) return
    startAiPoll('pipeline', jobId, {
      projectId,
      onDone: async () => {
        const proj = await loadProject(projectId, { forceResetDrafts: true, silent: true })
        await loadProjects()
        const pipe = normalizePipelineUi(proj?.pipeline)
        const st = pipe.status
        if (st === 'waiting-review') {
          const cp = PIPELINE_CHECKPOINTS.find(c => c.key === pipe.waitingAt)
          toast(pipe.stepDetail || `已停在审核关：${cp ? cp.num + cp.title : pipe.waitingAt}`, 'info')
          if (cp?.key === 'design') await navigate('scenes', { projectId, sub: proj?.review && proj.review.mode !== 'off' ? 'review' : 'storyboard' })
          else if (cp?.view) await navigate(cp.view, { projectId })
          else { syncChrome(); renderCurrentView() }
        } else if (st === 'waiting_submit') {
          toast('提示词已全部就绪，请核对并在确认成本后提交！')
          await navigate('prompts', { projectId })
        } else if (st === 'done') {
          toast(pipe.stepDetail || '全流程 6 步已完成！')
          await navigate('deliver', { projectId })
        } else {
          syncChrome()
          renderCurrentView()
        }
      },
      onFail: async errMsg => {
        await loadProject(projectId, { silent: true })
        syncChrome()
        renderCurrentView()
        toast('流程推进中断：' + errMsg, 'error')
      }
    })
  }

  async function savePipelineConfig(patch) {
    const project = state.project
    if (!project) return
    try {
      const res = await api('/api/studio/project/pipeline/config', { id: project.id, ...patch })
      if (res.project) syncProjectToDrafts(res.project)
      syncChrome()
      renderCurrentView()
    } catch (err) {
      toast('保存生成模式配置失败：' + err.message, 'error')
    }
  }

  async function advanceConfirmScript(confirmed = false,pv) {
    if (desk.isDirty()) { toast('请先保存或放弃制作单的改动','error'); return }
    const project = state.project
    if (!project) return
    state.pipelineBusy = true
    renderCurrentView()
    try {
      if (state.scriptEditDirty) {
        if(!(await saveProjectScript()))return
        if(project.recipe){toast('脚本已更新，请先重新确认制作单');return}
      }
      const modeEl = $('#script-review-mode')
      const reviewMode = modeEl ? modeEl.value : (project.reviewMode || state.reviewUi.mode || 'self')
      const pipe = normalizePipelineUi(project.pipeline)
      const res = await api('/api/studio/project/advance', {
        id: project.id,
        action: 'confirm-script',
        mode: pipe.mode,
        checkpoints: pipe.checkpoints,
        reviewMode,
        confirmed,...acceptedQuote(pv),
        controller: effectiveControllerId('split') || undefined
      })
      if (res.needsConfirm) {
        state.submitConfirm = {
          confirmKind: res.confirmKind || 'pipeline-start',
          action: 'confirm-script',
          preview: res.preview || {},
          submitting: false
        }
        renderSubmitConfirmModal()
        return
      }
      if (res.project) syncProjectToDrafts(res.project)
      toast(pipe.mode === 'auto' ? '已启动自动推进，可随时查看进度和待确认项' : '已按分步审核配置启动推进（刷新不中断）', 'info')
      if (res.jobId) resumePipelinePoll(project.id, res.jobId)
      await navigate('scenes', { projectId: project.id, sub: 'storyboard' })
    } catch (err) {
      toast('启动流程推进失败：' + err.message, 'error')
    } finally {
      state.pipelineBusy = false
      syncChrome()
      renderCurrentView()
    }
  }

  async function advanceConfirmScenes(pv) {
    const project = state.project
    if (!project) return
    state.pipelineBusy = true
    renderCurrentView()
    try {
      if (state.scenesDirty && !(await saveScenesDraft())) return
      const res = await api('/api/studio/project/advance', {
        id: project.id,
        action: 'confirm-scenes',confirmed:!!pv,...acceptedQuote(pv),
        controller: effectiveControllerId('prompt') || undefined
      })
      if(res.needsConfirm){
        state.submitConfirm={confirmKind:res.confirmKind,action:'confirm-scenes',preview:res.preview,submitting:false}
        renderSubmitConfirmModal();return
      }
      if (res.project) syncProjectToDrafts(res.project)
      toast('已启动批量生成未就绪提示词…', 'info')
      if (res.jobId) resumePipelinePoll(project.id, res.jobId)
      syncChrome()
      renderCurrentView()
    } catch (err) {
      toast('启动提示词生成失败：' + err.message, 'error')
    } finally {
      state.pipelineBusy = false
      renderCurrentView()
    }
  }

  async function approvePipelineNow(checkpoint, confirmed = false,pv) {
    const project = state.project
    if (!project) return
    state.pipelineBusy = true
    renderCurrentView()
    try {
      if (state.scriptEditDirty && checkpoint === 'script' && !(await saveProjectScript()))return
      if (state.scenesDirty && checkpoint === 'design' && !(await saveScenesDraft())) return
      if (state.roughcut.dirty && checkpoint === 'roughcut' && !(await saveRoughcutTimeline({ silent: true }))) return
      const res = await api('/api/studio/project/pipeline/approve', {
        id: project.id,
        checkpoint,
        confirmed,...acceptedQuote(pv),
        controller: effectiveControllerId(checkpoint === 'design' ? 'prompt' : 'split') || undefined
      })
      if (res.needsConfirm) {
        state.submitConfirm = {
          confirmKind: res.confirmKind || 'submit-all',
          action: 'approve',
          checkpoint,
          preview: res.preview || {},
          submitting: false
        }
        renderSubmitConfirmModal()
        return
      }
      state.returnBox = { open: false, reason: '', sceneId: '', submitting: false }
      if (res.project) syncProjectToDrafts(res.project)
      toast('已通过当前审核关，自动继续推进…', 'info')
      if (res.jobId) resumePipelinePoll(project.id, res.jobId)
      syncChrome()
      renderCurrentView()
    } catch (err) {
      toast('通过并继续失败：' + err.message, 'error')
    } finally {
      state.pipelineBusy = false
      syncChrome()
      renderCurrentView()
    }
  }

  async function returnPipelineNow(checkpoint) {
    const project = state.project
    if (!project) return
    state.returnBox.submitting = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/pipeline/return', {
        id: project.id,
        checkpoint,
        reason: state.returnBox.reason || '',
        sceneId: state.returnBox.sceneId || ''
      })
      state.returnBox = { open: false, reason: '', sceneId: '', submitting: false }
      if (res.project) syncProjectToDrafts(res.project)
      toast('已退回并停住流程，请查看下方问题清单', 'info')
      syncChrome()
      renderCurrentView()
    } catch (err) {
      state.returnBox.submitting = false
      toast('退回操作失败：' + err.message, 'error')
      renderCurrentView()
    }
  }

  async function requestSubmitAllConfirm() {
    const project = state.project
    if (!project) return
    state.pipelineBusy = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/advance', {
        id: project.id,
        action: 'submit-all',
        confirmed: false
      })
      state.submitConfirm = { confirmKind: 'submit-all', action: 'submit-all', preview: res.preview || {}, submitting: false }
      renderSubmitConfirmModal()
    } catch (err) {
      toast('获取提交清单失败：' + err.message, 'error')
    } finally {
      state.pipelineBusy = false
      renderCurrentView()
    }
  }

  async function confirmSubmitAllNow() {
    const project = state.project
    const sc = state.submitConfirm
    if (!project || !sc || sc.submitting) return
    const pv=sc.preview
    if(pv?.quote&&(pv.projectId!==project.id||pv.revision!==project.updatedAt||sc.action==='single'&&getActiveScene(false)?.id!==sc.sceneId)){
      state.submitConfirm=null;renderSubmitConfirmModal();toast('项目或片场已变化，请重新获取提交清单','error');return
    }
    sc.submitting = true
    renderSubmitConfirmModal()
    try {
      if (sc.action==='single'||sc.action==='confirm-scenes') {
        state.submitConfirm=null;renderSubmitConfirmModal()
        if(sc.action==='single')await submitPlatformTask(pv)
        else await advanceConfirmScenes(pv)
        return
      }
      if (sc.action === 'confirm-script') {
        state.submitConfirm = null
        renderSubmitConfirmModal()
        await advanceConfirmScript(true,pv)
        return
      }
      if (sc.action === 'approve') {
        const cp = sc.checkpoint
        state.submitConfirm = null
        renderSubmitConfirmModal()
        await approvePipelineNow(cp, true,pv)
        return
      }
      const res = await api('/api/studio/project/advance', {
        id: project.id,
        action: 'submit-all',
        confirmed: true,...acceptedQuote(pv)
      })
      state.submitConfirm = null
      renderSubmitConfirmModal()
      if (res.project) syncProjectToDrafts(res.project)
      toast('已确认提交全部就绪片场，后台批量提交并按流程推进…', 'info')
      if (res.jobId) resumePipelinePoll(project.id, res.jobId)
      syncChrome()
      renderCurrentView()
    } catch (err) {
      if(pv?.quote)state.submitConfirm=null
      else if (state.submitConfirm) state.submitConfirm.submitting = false
      renderSubmitConfirmModal()
      toast('确认提交失败：' + err.message, 'error')
    }
  }

  async function syncRoughcut(forceReset = false) {
    const project = state.project
    if (!project) return
    state.roughcut.syncing = true
    renderCurrentView()
    try {
      const res = await api('/api/studio/project/roughcut/sync', { id: project.id, forceReset })
      if (res.project) syncProjectToDrafts(res.project)
      state.roughcut.clips = clone(res.roughcut?.clips || [])
      state.roughcut.versions = clone(res.roughcut?.versions || [])
      state.roughcut.candidates = Array.isArray(res.candidates) ? res.candidates : []
      state.roughcut.ffmpeg = res.ffmpeg || state.roughcut.ffmpeg
      state.roughcut.dirty = false
      toast(forceReset ? `已按片场顺序重置 ${state.roughcut.clips.length} 段素材` : `已同步粗剪素材（共 ${state.roughcut.clips.length} 段）`)
    } catch (err) {
      toast('同步粗剪片段失败：' + err.message, 'error')
    } finally {
      state.roughcut.syncing = false
      syncChrome()
      renderCurrentView()
    }
  }

  async function saveRoughcutTimeline(opts = {}) {
    const project = state.project
    if (!project) return false
    state.roughcut.saving = true
    if (!opts.silent) renderCurrentView()
    try {
      const res = await api('/api/studio/project/roughcut/clips', { id: project.id, clips: state.roughcut.clips })
      if (res.project) syncProjectToDrafts(res.project)
      state.roughcut.clips = clone(res.roughcut?.clips || [])
      state.roughcut.dirty = false
      if (!opts.silent) toast('已保存粗剪时间线')
      return true
    } catch (err) {
      toast('保存时间线失败：' + err.message, 'error')
      return false
    } finally {
      state.roughcut.saving = false
      syncChrome()
      if (!opts.silent) renderCurrentView()
    }
  }

  async function renderRoughcutNow() {
    const project = state.project
    if (!project) return
    try {
      if (state.roughcut.dirty) {
        const ok = await saveRoughcutTimeline({ silent: true })
        if (!ok) return
      }
      const res = await api('/api/studio/project/roughcut/render', { id: project.id, clips: state.roughcut.clips })
      toast('已启动 ffmpeg 合成 9:16 纯粗剪（无配乐/无字幕/无包装）…', 'info')
      if (res.jobId) {
        startAiPoll('roughcut', res.jobId, {
          projectId: project.id,
          onDone: async result => {
            await loadProject(project.id, { silent: true })
            await loadProjectRoughcut(project.id, true)
            await loadProjects()
            if (result?.version?.version) state.roughcut.selectedVersion = result.version.version
            syncChrome()
            renderCurrentView()
            toast(`粗剪 v${result?.version?.version || ''} 已生成（${result?.version?.durationSec || 0}s）！`)
          },
          onFail: async errMsg => {
            await loadProjectRoughcut(project.id, true)
            renderCurrentView()
            toast('生成粗剪失败：' + errMsg, 'error')
          }
        })
      }
    } catch (err) {
      toast('启动粗剪合成失败：' + err.message, 'error')
    }
  }

  async function addFigureRefToProject(figureId) {
    const project = state.project
    if (!project || !figureId) return
    state.addingFigureId = figureId
    renderCurrentView()
    try {
      const res = await api('/api/studio/refs', { id: project.id, action: 'from-figure', figureId })
      if (res.project) syncProjectToDrafts(res.project)
      await loadProjects()
      syncChrome()
      toast('已从常用形象库挂载参考图到本项目')
    } catch (err) {
      toast('添加常用形象参考图失败：' + err.message, 'error')
    } finally {
      state.addingFigureId = ''
      renderCurrentView()
    }
  }

  function bindEvents() {

    $('#sidebar-nav')?.addEventListener('click', e => {
      const btn = e.target.closest('.nav-item[data-view]')
      if (btn) navigate(btn.dataset.view)
    })

    const jump=$('#desk-jump')
    if(jump){
      jump.innerHTML=Object.entries(VIEW_META).map(([key,m])=>`<option value="${key}">${esc(m.title)}</option>`).join('')
      jump.addEventListener('change',()=>navigate(jump.value))
    }
    window.addEventListener('beforeunload',e=>{
      const p=state.project
      if(desk.hasUnsaved()||p?.recipe&&(settingsDirty()||state.scriptEditDirty||state.scenesDirty||p.scenes?.some(isPromptDirty))){e.preventDefault();e.returnValue=true}
    })

    $('#btn-refresh')?.addEventListener('click', () => refreshAll(false))

    $('#studio-lb-close')?.addEventListener('click', closeLightbox)
    $('#studio-lightbox')?.addEventListener('click', e => {
      if (e.target === $('#studio-lightbox')) closeLightbox()
    })

    $('#studio-confirm-modal')?.addEventListener('click', async e => {
      if (e.target === $('#studio-confirm-modal') || e.target.closest('#btn-confirm-submit-cancel')) {
        if (!state.submitConfirm?.submitting) {
          state.submitConfirm = null
          renderSubmitConfirmModal()
        }
        return
      }
      if (e.target.closest('#btn-confirm-submit-go')) {
        await confirmSubmitAllNow()
      }
    })

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (state.submitConfirm && !state.submitConfirm.submitting) {
          state.submitConfirm = null
          renderSubmitConfirmModal()
        }
        if (!$('#studio-lightbox')?.hidden) closeLightbox()
        if (state.openAiPickerId) {
          state.openAiPickerId = ''
          syncChrome()
          renderCurrentView()
        }
      }
    })

    document.addEventListener('click', async e => {
      const target = e.target

      if (target.matches('[data-remake-mode],[data-unmix]')) {
        const opts = remakeForm().remake
        if (target.dataset.unmix) opts.mixIds = opts.mixIds.filter(mid => mid !== target.dataset.unmix)
        else opts.mode = target.dataset.remakeMode
        renderCurrentView(); return
      }

      const aiToggle = target.closest('[data-ai-toggle]')
      if (aiToggle) {
        e.stopPropagation()
        const pid = aiToggle.getAttribute('data-ai-toggle')
        state.openAiPickerId = state.openAiPickerId === pid ? '' : pid
        syncChrome()
        renderCurrentView()
        return
      }

      const aiPick = target.closest('[data-ai-pick]')
      if (aiPick) {
        e.stopPropagation()
        const pid = aiPick.getAttribute('data-ai-pick')
        const val = aiPick.getAttribute('data-ai-val') || ''
        if (pid === 'global') {
          await handleGlobalControllerChange(val)
        } else {
          state.aiPickers[pid] = val
          state.openAiPickerId = ''
          renderCurrentView()
        }
        return
      }

      if (state.openAiPickerId && !target.closest('[data-ai-picker]')) {
        state.openAiPickerId = ''
        syncChrome()
        renderCurrentView()
      }

      const lbEl = target.closest('[data-lightbox-url]')
      if (lbEl) {
        openLightbox({
          url: lbEl.getAttribute('data-lightbox-url'),
          title: lbEl.getAttribute('data-lightbox-title') || '预览',
          meta: lbEl.getAttribute('data-lightbox-meta') || ''
        })
        return
      }

      const copyEl = target.closest('[data-copy-text]')
      if (copyEl) {
        copyText(copyEl.getAttribute('data-copy-text'), copyEl.getAttribute('data-copy-label') || '内容')
        return
      }
    })

    const root = $('#view-root')
    if (!root) return
    desk.bind(root)

    root.addEventListener('click', async e => {
      const target = e.target

      const iterAct = target.closest('[data-iter-action]')
      if (iterAct) {
        const a = iterAct.getAttribute('data-iter-action')
        if (a === 'scan') await iterateScan()
        else if (a === 'apply') await iterateApply()
        return
      }
      const iterSel = target.closest('[data-iter-select]')
      if (iterSel) { selectIterateSource(iterSel.getAttribute('data-iter-select')); return }

      const bsegAct = target.closest('[data-bseg-action]')
      if (bsegAct) {
        const a = bsegAct.getAttribute('data-bseg-action')
        if (a === 'scan') await bsegScan()
        else if (a === 'reload') await loadBsegmentsData(state.projectId, true)
        else if (a === 'save') { try { await bsegSave() } catch (err) { toast('保存失败：' + err.message, 'error') } renderCurrentView() }
        else if (a === 'render') await bsegRender()
        return
      }
      const bsegPick = target.closest('[data-bseg-pick]')
      if (bsegPick) { bsegTogglePick(bsegPick.getAttribute('data-bseg-pick')); return }
      const bsegMove = target.closest('[data-bseg-move]')
      if (bsegMove) { bsegMoveSel(bsegMove.getAttribute('data-bseg-move'), Number(bsegMove.getAttribute('data-dir')) || -1); return }
      const bsegRm = target.closest('[data-bseg-remove]')
      if (bsegRm) { bsegRemoveSel(bsegRm.getAttribute('data-bseg-remove')); return }
      const bsegDel = target.closest('[data-bseg-del]')
      if (bsegDel) { await bsegDeleteItem(bsegDel.getAttribute('data-bseg-del')); return }

      if (target.closest('#btn-retry-boot')) { refreshAll(false); return }

      if (target.closest('#btn-advance-script')) { await advanceConfirmScript(false); return }
      if (target.closest('#btn-advance-scenes') || target.closest('#btn-advance-scenes-from-rev')) { await advanceConfirmScenes(); return }
      if (target.closest('#btn-advance-submit-all')) { await requestSubmitAllConfirm(); return }

      const pipeModeBtn = target.closest('[data-pipe-mode]')
      if (pipeModeBtn) {
        const mode = pipeModeBtn.getAttribute('data-pipe-mode')
        await savePipelineConfig({ mode })
        toast(mode === 'auto' ? '已切换为自动模式，提交前仍需核对费用' : '已切换为分步审核模式')
        return
      }
      const pipePresetBtn = target.closest('[data-pipe-preset]')
      if (pipePresetBtn) {
        const p = pipePresetBtn.getAttribute('data-pipe-preset')
        const cp = p === 'all'
          ? { script: true, design: true, prompt: true, result: true, roughcut: true, package: true }
          : p === 'package-only'
            ? { script: false, design: false, prompt: false, result: false, roughcut: false, package: true }
            : { script: false, design: false, prompt: false, result: false, roughcut: false, package: false }
        await savePipelineConfig({ mode: 'step', checkpoints: cp })
        toast(p === 'package-only' ? '已设置：常规审核只保留⑥包装前' : (p === 'all' ? '已全选 6 个审核关' : '已取消全部审核关'))
        return
      }
      const approveBtn = target.closest('#btn-pipe-approve')
      if (approveBtn) {
        await approvePipelineNow(approveBtn.getAttribute('data-cp') || '', false)
        return
      }
      if (target.closest('#btn-pipe-return-toggle')) {
        state.returnBox.open = !state.returnBox.open
        renderCurrentView()
        return
      }
      const returnConfirmBtn = target.closest('#btn-pipe-return-confirm')
      if (returnConfirmBtn) {
        await returnPipelineNow(returnConfirmBtn.getAttribute('data-cp') || '')
        return
      }
      const jumpScRev = target.closest('[data-jump-scene-review]')
      if (jumpScRev) {
        const sid = jumpScRev.getAttribute('data-jump-scene-review')
        if (sid) {
          state.selectedSceneId = sid
          await navigate('scenes', { sceneId: sid, sub: 'storyboard' })
          toast('已定位到对应片场', 'info')
        }
        return
      }

      if (target.closest('#btn-rc-sync') || target.closest('#btn-rc-sync-empty')) { await syncRoughcut(false); return }
      if (target.closest('#btn-rc-reset')) {
        if (!state.roughcut.clips.length || window.confirm('按片场顺序重新生成片段列表（会覆盖当前手动排序与入出点）？')) {
          await syncRoughcut(true)
        }
        return
      }
      if (target.closest('#btn-rc-save')) { await saveRoughcutTimeline(); return }
      if (target.closest('#btn-rc-render')) { await renderRoughcutNow(); return }
      const rcUnitBtn = target.closest('[data-rc-unit]')
      if (rcUnitBtn) {
        state.roughcut.timeUnit = rcUnitBtn.getAttribute('data-rc-unit') === 'ms' ? 'ms' : 'sec'
        renderCurrentView()
        return
      }
      const rcMoveBtn = target.closest('[data-rc-move]')
      if (rcMoveBtn) {
        const [idxStr, deltaStr] = rcMoveBtn.getAttribute('data-rc-move').split(':')
        const idx = Number(idxStr), next = idx + Number(deltaStr)
        if (next >= 0 && next < state.roughcut.clips.length) {
          const arr = state.roughcut.clips
          ;[arr[idx], arr[next]] = [arr[next], arr[idx]]
          state.roughcut.dirty = true
          renderCurrentView()
        }
        return
      }
      const rcRemBtn = target.closest('[data-rc-remove]')
      if (rcRemBtn) {
        const idx = Number(rcRemBtn.getAttribute('data-rc-remove'))
        if (idx >= 0 && idx < state.roughcut.clips.length) {
          state.roughcut.clips.splice(idx, 1)
          state.roughcut.dirty = true
          renderCurrentView()
        }
        return
      }
      const rcResetTrim = target.closest('[data-rc-reset-trim]')
      if (rcResetTrim) {
        const idx = Number(rcResetTrim.getAttribute('data-rc-reset-trim'))
        const clip = state.roughcut.clips[idx]
        if (clip) {
          clip.inSec = 0
          clip.outSec = clip.durationSec || null
          state.roughcut.dirty = true
          renderCurrentView()
        }
        return
      }
      if (target.closest('#btn-rc-add-clip')) {
        const sel = $('#rc-add-candidate')
        const rel = sel ? sel.value : state.roughcut.addFile
        const cand = state.roughcut.candidates.find(c => c.relFile === rel)
        if (cand) {
          state.roughcut.clips.push({
            id: 'clip-' + Math.random().toString(36).slice(2, 10),
            sceneId: cand.sceneId || '',
            sceneIndex: cand.sceneIndex || 0,
            sceneTitle: cand.sceneTitle || cand.name,
            taskId: cand.taskId || '',
            sourceFile: cand.relFile,
            sourceKind: cand.sourceKind || 'local',
            inSec: 0,
            outSec: null,
            durationSec: 0,
            width: 0,
            height: 0,
            enabled: true
          })
          state.roughcut.dirty = true
          await saveRoughcutTimeline({ silent: true })
          await loadProjectRoughcut(state.projectId, true)
          renderCurrentView()
          toast('已追加视频片段到粗剪末尾')
        }
        return
      }
      const rcVerBtn = target.closest('[data-rc-select-ver]')
      if (rcVerBtn) {
        state.roughcut.selectedVersion = Number(rcVerBtn.getAttribute('data-rc-select-ver')) || 0
        renderCurrentView()
        return
      }

      if (target.closest('#btn-toggle-script-skills') || target.closest('#btn-toggle-script-skills-2')) {
        state.scriptSkillsOpen = !state.scriptSkillsOpen
        if (state.scriptSkillsOpen && state.projectId && state.skillsData.loadedFor !== state.projectId) {
          await loadProjectSkills(state.projectId, { silent: true })
        }
        renderCurrentView()
        return
      }

      const scTool = target.closest('[data-scenes-tool]')
      if (scTool) {
        const nextTool = scTool.getAttribute('data-scenes-tool')
        if (nextTool) {
          state.scenesTool = nextTool
          if (scTool.getAttribute('data-open-fig-picker') === '1') state.showFigureRefPicker = true
          pushUrl(true)
          await ensureActiveSubData()
          syncChrome()
          renderCurrentView()
        }
        return
      }

      const locScene = target.closest('[data-locate-scene]')
      if (locScene) {
        const sid = locScene.getAttribute('data-locate-scene')
        if (sid) {
          state.selectedSceneId = sid
          state.scenesTool = 'storyboard'
          pushUrl(true)
          renderCurrentView()
          toast('已定位到对应片场', 'info')
        }
        return
      }

      if (target.closest('#btn-toggle-figure-picker')) {
        state.showFigureRefPicker = !state.showFigureRefPicker
        if (state.showFigureRefPicker) await ensureFiguresLoaded()
        renderCurrentView()
        return
      }
      if (target.closest('#btn-close-figure-picker')) {
        state.showFigureRefPicker = false
        renderCurrentView()
        return
      }
      const addFigBtn = target.closest('[data-add-figure-ref]')
      if (addFigBtn) {
        await addFigureRefToProject(addFigBtn.getAttribute('data-add-figure-ref'))
        return
      }

      const delTab = target.closest('[data-deliver-tab]')
      if (delTab) {
        const nextTab = delTab.getAttribute('data-deliver-tab')
        if (nextTab) {
          state.deliverTab = nextTab
          pushUrl(true)
          await ensureActiveSubData()
          syncChrome()
          renderCurrentView()
        }
        return
      }

      const navBtn = target.closest('[data-nav]')
      if (navBtn) {
        const sceneJump = navBtn.getAttribute('data-scene-jump')
        navigate(navBtn.getAttribute('data-nav'), sceneJump ? { sceneId: sceneJump } : {})
        return
      }

      const fromJobBtn = target.closest('[data-new-from-job]')
      if (fromJobBtn) {
        navigate('new', { fromJob: fromJobBtn.getAttribute('data-new-from-job') })
        return
      }
      const newSrcBtn = target.closest('[data-new-source]')
      if (newSrcBtn) {
        navigate('new', { sourceType: newSrcBtn.getAttribute('data-new-source') })
        return
      }

      const delProj = target.closest('[data-delete-project]')
      if (delProj) {
        e.stopPropagation()
        const id = delProj.getAttribute('data-delete-project')
        const title = delProj.getAttribute('data-delete-title') || id
        if (!window.confirm(`确定从制作台移除项目「${title}」？（仅从索引移除，本地磁盘文件不会删除）`)) return
        try {
          await api('/api/studio/project/delete', { id })
          if (state.projectId === id) {
            stopProjectPolls()
            state.projectId = ''
            saveStoredProjectId('')
            syncProjectToDrafts(null)
          }
          await loadProjects()
          syncChrome()
          renderCurrentView()
          toast('已移除项目索引')
        } catch (err) {
          toast('删除失败：' + err.message, 'error')
        }
        return
      }

      const openProj = target.closest('[data-open-project]')
      if (openProj) {
        e.stopPropagation()
        navigate(openProj.getAttribute('data-open-view') || 'script', { projectId: openProj.getAttribute('data-open-project') })
        return
      }

      const pickProj = target.closest('[data-pick-project]')
      if (pickProj) {
        navigate(state.view, { projectId: pickProj.getAttribute('data-pick-project') })
        return
      }

      const chCard = target.closest('[data-channel-card]')
      if (chCard) {
        const [prefix, chId] = chCard.getAttribute('data-channel-card').split(':')
        const models = getImageModelsFor(chId)
        const nextModel = models[0]?.id || ''
        if (prefix === 'new') {
          state.newForm.imageChannel = chId
          state.newForm.imageModelId = nextModel
        } else if (prefix === 'settings' && state.settingsDraft) {
          state.settingsDraft.imageChannel = chId
          state.settingsDraft.imageModelId = nextModel
        } else if (prefix === 'imggen') {
          state.imageUi.channel = chId
          state.imageUi.modelId = nextModel
        }
        renderCurrentView()
        return
      }

      const newStyleBtn = target.closest('[data-new-style]')
      if (newStyleBtn) {
        projectEdits(state.newForm).style = newStyleBtn.getAttribute('data-new-style') === 'showcase' ? 'showcase' : 'story'
        renderCurrentView()
        return
      }

      if (target.closest('#btn-motion-mount')) {
        const m = state.motionMount
        m.motionType = $('#motion-mount-type')?.value || m.motionType || 'skeleton'
        m.filePath = ($('#motion-mount-path')?.value || '').trim()
        m.note = ($('#motion-mount-note')?.value || '').trim()
        m.bindScope = $('#motion-mount-bind')?.value || 'all'
        if (!m.filePath && !m.dataBase64) {
          toast('请填写本地视频路径或选择一个本地视频文件', 'error')
          return
        }
        const active = getActiveScene(false)
        const bindSceneIds = m.bindScope === 'all' ? 'all' : (m.bindScope === 'current' && active ? [active.id] : null)
        m.uploading = true
        renderCurrentView()
        try {
          const res = await api('/api/studio/refs', {
            action: 'mount-motion',
            id: state.projectId,
            motionType: m.motionType,
            filePath: m.filePath || undefined,
            dataBase64: m.filePath ? undefined : m.dataBase64,
            name: m.name || undefined,
            note: m.note || undefined,
            bindSceneIds
          }, { timeoutMs: 120000 })
          if (res.project) state.project = res.project
          m.dataBase64 = ''; m.name = ''; m.uploading = false
          renderCurrentView()
          toast('动作参考已挂载，提示词将自动按 @视频N 引用')
        } catch (err) {
          m.uploading = false
          renderCurrentView()
          toast('挂载动作参考失败：' + err.message, 'error')
        }
        return
      }

      const newTab = target.closest('[data-new-source-tab]')
      if (newTab) {
        state.newForm.sourceType = newTab.getAttribute('data-new-source-tab')
        if (state.newForm.sourceType === 'replicate' && state.newForm.replicateKind === 'meme') ensureMemesLoaded()
        renderCurrentView()
        return
      }
      const newRepKind = target.closest('[data-new-rep-kind]')
      if (newRepKind) {
        state.newForm.replicateKind = newRepKind.getAttribute('data-new-rep-kind')
        if (state.newForm.replicateKind === 'meme') ensureMemesLoaded()
        renderCurrentView()
        return
      }
      if (target.closest('#btn-new-toggle-preview')) {
        state.newForm.scriptExpanded = !state.newForm.scriptExpanded
        renderCurrentView()
        return
      }

      if (target.closest('#btn-copy-script')) { copyText(state.scriptEditDraft, '脚本文稿'); return }
      if (target.closest('#btn-save-script')) { await saveProjectScript(); return }
      if (target.closest('#btn-save-settings')) { await saveProjectSettings(); return }
      if (target.closest('#btn-toggle-replicate-form')) {
        state.replicateForm.open = !state.replicateForm.open
        if (state.replicateForm.open && state.replicateForm.kind === 'meme') ensureMemesLoaded()
        renderCurrentView()
        return
      }
      const repKindBtn = target.closest('[data-rep-kind]')
      if (repKindBtn) {
        state.replicateForm.kind = repKindBtn.getAttribute('data-rep-kind')
        if (state.replicateForm.kind === 'meme') ensureMemesLoaded()
        renderCurrentView()
        return
      }
      if (target.closest('#btn-run-replicate')) { await runReplicateAnalyze(); return }
      if (target.closest('#btn-replicate-apply')) { await applyReplicateAsScript(); return }
      if (target.closest('#btn-copy-replicate-prompt')) {
        const rep = state.replicateResult || state.project?.replicate
        copyText((rep?.template || rep)?.replicatePrompt || '', '复刻模板')
        return
      }

      if (target.closest('#btn-csv-reload')) { await loadProjectCsv(state.projectId, true); renderCurrentView(); return }
      if (target.closest('#btn-csv-add-row') || target.closest('#btn-csv-empty-add')) {
        const rows = state.csvData.rows
        const lastEnd = rows.reduce((m, r) => Math.max(m, (Number(r.timeStart) || 0) + (Number(r.durationSec) || 0)), 0)
        rows.push({
          no: String(rows.length + 1),
          scene: `片场${rows.length + 1}`,
          timeStart: String(lastEnd),
          durationSec: '3',
          visual: '', action: '', dialogue: '', sfx: '', camera: '', onScreenText: '', refs: '', note: ''
        })
        state.csvData.dirty = true
        renderCurrentView()
        return
      }
      if (target.closest('#btn-csv-toggle-import') || target.closest('#btn-csv-empty-import')) {
        state.csvData.importOpen = !state.csvData.importOpen
        if (target.closest('#btn-csv-empty-import')) state.csvData.importOpen = true
        renderCurrentView()
        return
      }
      if (target.closest('#btn-csv-parse')) {
        const text = state.csvData.importText
        if (!text.trim()) { toast('请先粘贴或上传 CSV 内容', 'error'); return }
        state.csvData.importError = ''
        try {
          const parsed = await api('/api/studio/csv/parse', { csvText: text })
          state.csvData.importPreview = { rows: Array.isArray(parsed.rows) ? parsed.rows : [] }
          toast(`解析成功，共 ${state.csvData.importPreview.rows.length} 行`)
        } catch (err) {
          state.csvData.importError = err.message
          state.csvData.importPreview = null
          toast('CSV 解析失败：' + err.message, 'error')
        }
        renderCurrentView()
        return
      }
      if (target.closest('#btn-csv-confirm-import')) {
        if (state.csvData.importPreview) {
          state.csvData.rows = clone(state.csvData.importPreview.rows)
          state.csvData.dirty = true
          state.csvData.importOpen = false
          state.csvData.importPreview = null
          renderCurrentView()
          toast(`已载入 ${state.csvData.rows.length} 行，请点击「保存 CSV」写入项目`)
        }
        return
      }
      if (target.closest('#btn-csv-from-scenes')) {
        const scs = state.project?.scenes || []
        state.csvData.rows = scs.map((s, i) => ({
          no: String(i + 1),
          scene: s.title || `片场${s.index || i + 1}`,
          timeStart: String(s.timeStart ?? 0),
          durationSec: String(s.durationSec ?? 0),
          visual: s.summary || '',
          action: s.action || '',
          dialogue: s.dialogue || '',
          sfx: s.sfx || '',
          camera: s.camera || '',
          onScreenText: s.onScreenText || '',
          refs: getSceneRefIds(s).join('、'),
          note: s.constraints || ''
        }))
        state.csvData.dirty = true
        renderCurrentView()
        toast(`已从现有 ${scs.length} 个片场载入表格`)
        return
      }
      if (target.closest('#btn-csv-export')) { await exportCsvFile(); return }
      if (target.closest('#btn-csv-save') || target.closest('#btn-csv-save-2')) { await saveCsvProject(); return }
      if (target.closest('#btn-csv-apply')) { await applyCsvToScenes(); return }

      const csvMove = target.closest('[data-csv-move]')
      if (csvMove) {
        const [iStr, deltaStr] = csvMove.getAttribute('data-csv-move').split(':')
        const i = Number(iStr), j = i + Number(deltaStr)
        const rows = state.csvData.rows
        if (j >= 0 && j < rows.length) {
          ;[rows[i], rows[j]] = [rows[j], rows[i]]
          state.csvData.dirty = true
          renderCurrentView()
        }
        return
      }
      const csvDel = target.closest('[data-csv-del]')
      if (csvDel) {
        const i = Number(csvDel.getAttribute('data-csv-del'))
        state.csvData.rows.splice(i, 1)
        state.csvData.dirty = true
        renderCurrentView()
        return
      }

      if (target.closest('#btn-skills-reload')) { await loadProjectSkills(state.projectId, { force: true }); renderCurrentView(); return }
      if (target.closest('#btn-skills-classify')) { await classifyProjectSkills(); return }
      if (target.closest('#btn-skills-save') || target.closest('#btn-skills-save-2')) { await saveProjectSkills(); return }
      const skillRem = target.closest('[data-skill-remove]')
      if (skillRem) {
        const idx = Number(skillRem.getAttribute('data-skill-remove'))
        state.skillsData.enabled.splice(idx, 1)
        state.skillsData.dirty = true
        renderCurrentView()
        return
      }
      if (target.closest('#btn-skill-add')) {
        const sid = state.skillsData.addSkillId
        if (!sid) { toast('请先从目录选择一个 Skill', 'error'); return }
        const cat = state.skillsData.catalog.find(c => c.id === sid)
        state.skillsData.enabled.push({
          skillId: sid,
          name: cat?.name || sid,
          reason: state.skillsData.addReason.trim() || cat?.description || '人工手动添加',
          addedBy: 'user'
        })
        state.skillsData.addSkillId = ''
        state.skillsData.addReason = ''
        state.skillsData.dirty = true
        renderCurrentView()
        return
      }

      const revMode = target.closest('[data-rev-mode]')
      if (revMode) {
        state.reviewUi.mode = revMode.getAttribute('data-rev-mode')
        renderCurrentView()
        return
      }
      const revDec = target.closest('[data-rev-decision]')
      if (revDec) {
        state.reviewUi.decision = revDec.getAttribute('data-rev-decision')
        renderCurrentView()
        return
      }
      if (target.closest('#btn-review-run')) { await runScriptReview(); return }
      if (target.closest('#btn-review-decide')) { await decideManualReview(); return }
      if (target.closest('#btn-review-copy')) {
        const rev = state.project?.review
        if (!rev) return
        const lines = [
          `# 脚本审核报告（${rev.mode || ''}）`,
          `- 结论：${rev.manual?.decision || rev.verdict || rev.status || ''}`,
          rev.total != null ? `- 总分：${rev.total}/100` : '',
          rev.reviewer ? `- 审稿模型：${rev.reviewer.label || rev.reviewer.model || rev.reviewer.controller || ''}` : '',
          rev.summary ? `\n## 综合评语\n${rev.summary}` : '',
          rev.manual?.comment ? `\n## 人工意见\n${rev.manual.comment}` : '',
          Array.isArray(rev.issues) && rev.issues.length ? `\n## 问题列表\n${rev.issues.map(i => `- [${i.severity}] ${i.where}：${i.problem}（建议：${i.suggestion || '—'}）`).join('\n')}` : '',
          Array.isArray(rev.suggestions) && rev.suggestions.length ? `\n## 优化建议\n${rev.suggestions.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : ''
        ].filter(Boolean).join('\n')
        copyText(lines, '审核报告')
        return
      }

      if (target.closest('#btn-toggle-script-drawer')) { state.showScriptDrawer = !state.showScriptDrawer; renderCurrentView(); return }
      if (target.closest('#btn-toggle-split-inst')) { state.showSplitInstruction = !state.showSplitInstruction; renderCurrentView(); return }
      if (target.closest('#btn-scene-append-open') || target.closest('[data-scene-append-open]')) { openAppendSceneForm(); return }
      if (target.closest('#btn-scene-append-cancel') || target.closest('#btn-scene-append-cancel-2')) { state.appendSceneForm.open = false; renderCurrentView(); return }
      if (target.closest('#btn-scene-append-submit')) { await submitAppendScene(); return }
      if (target.closest('#btn-ai-split') || target.closest('#btn-ai-split-2')) { await runAiSplit(); return }
      if (target.closest('#btn-scenes-save')) { await saveScenesDraft(); return }
      if (target.closest('#btn-scene-add') || target.closest('#btn-scene-add-empty')) {
        const nextIdx = state.scenesDraft.length + 1
        const lastEnd = state.scenesDraft.reduce((m, s) => Math.max(m, Number(s.timeEnd) || 0), 0)
        const id = 'sc-' + Date.now().toString(36).slice(-4) + nextIdx
        state.scenesDraft.push({
          id, index: nextIdx, title: `片场 ${nextIdx}`,
          timeStart: lastEnd, timeEnd: lastEnd + 5, durationSec: 5,
          summary: '', dialogue: '', sfx: '', camera: '', onScreenText: '', constraints: '',
          refIds: [], promptText: '', promptStatus: 'draft'
        })
        state.selectedSceneId = id
        state.scenesDirty = true
        renderCurrentView()
        return
      }
      const scMove = target.closest('[data-scene-move]')
      if (scMove) {
        e.stopPropagation()
        const [iStr, dStr] = scMove.getAttribute('data-scene-move').split(':')
        const i = Number(iStr), j = i + Number(dStr)
        if (j >= 0 && j < state.scenesDraft.length) {
          ;[state.scenesDraft[i], state.scenesDraft[j]] = [state.scenesDraft[j], state.scenesDraft[i]]
          state.scenesDraft.forEach((s, k) => { s.index = k + 1 })
          state.scenesDirty = true
          renderCurrentView()
        }
        return
      }
      const scDel = target.closest('[data-scene-del]')
      if (scDel) {
        e.stopPropagation()
        const idx = Number(scDel.getAttribute('data-scene-del'))
        state.scenesDraft.splice(idx, 1)
        state.scenesDraft.forEach((s, k) => { s.index = k + 1 })
        state.scenesDirty = true
        renderCurrentView()
        return
      }
      const selScene = target.closest('[data-select-scene]')
      if (selScene) {
        state.selectedSceneId = selScene.getAttribute('data-select-scene')
        renderCurrentView()
        return
      }
      const openImgGen = target.closest('[data-open-imggen]')
      if (openImgGen) {
        const sid = openImgGen.getAttribute('data-open-imggen')
        state.imageUi.sceneId = sid
        const sc = (state.project?.scenes || []).find(s => s.id === sid)
        if (sc && !state.imageUi.prompt.trim()) {
          state.imageUi.prompt = sc.summary || getScenePromptText(sc) || sc.title || ''
        }
        navigate('image', { sceneId: sid })
        return
      }

      const slotBtn = target.closest('[data-insert-slot]')
      if (slotBtn) {
        const tag = slotBtn.getAttribute('data-insert-slot')
        const ta = $('#prompt-textarea')
        const active = getActiveScene(false)
        if (ta && active) {
          const start = ta.selectionStart ?? ta.value.length
          const end = ta.selectionEnd ?? ta.value.length
          const next = ta.value.slice(0, start) + tag + ta.value.slice(end)
          state.promptDrafts[active.id] = next
          renderCurrentView()
          const ta2 = $('#prompt-textarea')
          if (ta2) { ta2.focus(); ta2.setSelectionRange(start + tag.length, start + tag.length) }
        }
        return
      }
      if (target.closest('#btn-prompt-gen')) { await runPromptGenerate(''); return }
      if (target.closest('#btn-prompt-adjust')) {
        if (!state.promptAdjustText.trim()) { toast('请先输入微调指令', 'error'); return }
        await runPromptGenerate(state.promptAdjustText.trim())
        return
      }
      if (target.closest('#btn-prompt-save')) { await saveActivePrompt(); return }
      if (target.closest('#btn-prompt-copy')) {
        const sc = getActiveScene(false)
        copyText(getPromptValue(sc), '提示词')
        return
      }

      const stGen = target.closest('[data-stickman-gen]')
      if (stGen) {
        await generateStickman(stGen.getAttribute('data-stickman-gen'))
        return
      }
      const stRedraw = target.closest('[data-stickman-redraw]')
      if (stRedraw) {
        const [sid, frame] = stRedraw.getAttribute('data-stickman-redraw').split(':')
        await redrawStickmanFrame(sid, frame)
        return
      }
      const stDlAll = target.closest('[data-stickman-dl-all]')
      if (stDlAll) {
        const sid = stDlAll.getAttribute('data-stickman-dl-all')
        const frames = state.project?.stickman?.[sid] || []
        const sc = (state.project?.scenes || []).find(s => s.id === sid)
        frames.forEach((fr, idx) => {
          const url = fr.viewUrl || mediaUrl(state.project.id, fr.relPath || fr.file)
          setTimeout(() => triggerDownload(url, `片场${sc?.index || 1}-帧${fr.frame}.svg`), idx * 240)
        })
        toast(`正在触发下载本场全部 ${frames.length} 帧 SVG`)
        return
      }

      if (target.closest('#btn-imggen-fill-scene')) {
        const sc = (state.project?.scenes || []).find(s => s.id === state.imageUi.sceneId)
        if (sc) {
          state.imageUi.prompt = [sc.title, sc.summary, sc.camera].filter(Boolean).join('；') || getScenePromptText(sc)
          renderCurrentView()
          toast(`已填入片场 ${sc.index} 摘要`)
        }
        return
      }
      if (target.closest('#btn-imggen-run')) { await runImageGenerate(); return }
      if (target.closest('#btn-imggen-save-default')) { await saveImageDefaultSettings(); return }
      const mountRefBtn = target.closest('[data-mount-ref]')
      if (mountRefBtn) {
        await mountRefToScene(mountRefBtn.getAttribute('data-mount-ref'), mountRefBtn.getAttribute('data-mount-scene'))
        return
      }

      if (target.closest('#btn-platform-submit')) { await submitPlatformTask(); return }
      if (target.closest('#btn-tasks-refresh')) { await pollActiveTasks(); toast('已刷新平台任务状态'); return }
      if (target.closest('#btn-ref-upload')) {
        const u = state.refUpload
        if (!state.project || !u.dataBase64) return
        u.uploading = true
        renderCurrentView()
        try {
          const res = await api('/api/studio/refs', {
            id: state.project.id,
            action: 'add',
            kind: u.kind,
            name: u.name.trim() || u.fileName || 'ref',
            dataBase64: u.dataBase64,
            note: u.note.trim()
          }, { timeoutMs: 60000 })
          if (res.project) syncProjectToDrafts(res.project)
          state.refUpload = { file: null, fileName: '', dataBase64: '', kind: 'image', name: '', note: '', autoName: true, uploading: false }
          toast('参考素材已导入')
        } catch (err) {
          toast('导入参考素材失败：' + err.message, 'error')
          u.uploading = false
        }
        renderCurrentView()
        return
      }
      const refNoteSave = target.closest('[data-ref-note-save]')
      if (refNoteSave) {
        const rid = refNoteSave.getAttribute('data-ref-note-save')
        const inp = root.querySelector(`[data-ref-note-input="${CSS.escape(rid)}"]`)
        try {
          const res = await api('/api/studio/refs', { id: state.project.id, action: 'update', refId: rid, patch: { note: inp?.value || '' } })
          if (res.project) syncProjectToDrafts(res.project)
          toast('备注已更新')
        } catch (err) { toast(err.message, 'error') }
        return
      }
      const refMount = target.closest('[data-ref-toggle-mount]')
      if (refMount) {
        const rid = refMount.getAttribute('data-ref-toggle-mount')
        const active = getActiveScene(false)
        if (!active) return
        const scenes = clone(state.project.scenes || [])
        const sc = scenes.find(s => s.id === active.id)
        const cur = getSceneRefIds(sc)
        sc.refIds = cur.includes(rid) ? cur.filter(x => x !== rid) : [...cur, rid]
        try {
          const res = await api('/api/studio/project', { id: state.project.id, patch: { scenes } })
          if (res.project) syncProjectToDrafts(res.project, { forceResetDrafts: true })
          renderCurrentView()
        } catch (err) { toast(err.message, 'error') }
        return
      }
      const refRem = target.closest('[data-ref-remove]')
      if (refRem) {
        const rid = refRem.getAttribute('data-ref-remove')
        if (!window.confirm('确定删除该参考素材？')) return
        try {
          const res = await api('/api/studio/refs', { id: state.project.id, action: 'remove', refId: rid })
          if (res.project) syncProjectToDrafts(res.project, { forceResetDrafts: true })
          renderCurrentView()
          toast('已删除参考素材')
        } catch (err) { toast(err.message, 'error') }
        return
      }

      if (target.closest('#btn-art-reload') || target.closest('#btn-art-reload-2')) {
        await loadProjectArtifacts(state.projectId); syncChrome(); renderCurrentView(); return
      }
      const artFilt = target.closest('[data-art-filter]')
      if (artFilt) {
        state.artifactsData.activeGroup = artFilt.getAttribute('data-art-filter')
        renderCurrentView()
        return
      }

      if (target.closest('#btn-files-reload')) { await loadFiles(state.projectId); renderCurrentView(); return }
      const filePrevBtn = target.closest('[data-file-preview]')
      if (filePrevBtn) {
        const rel = filePrevBtn.getAttribute('data-file-preview')
        const cur = state.filePreviews[rel] || { open: false }
        cur.open = !cur.open
        state.filePreviews[rel] = cur
        const fType = detectFileType(rel)
        if (cur.open && fType === 'text' && cur.text === undefined) {
          cur.loading = true
          renderCurrentView()
          try {
            const r = await fetch(mediaUrl(state.projectId, rel))
            cur.text = r.ok ? await r.text() : `无法读取文件 (${r.status})`
          } catch (err) {
            cur.text = '读取异常：' + err.message
          } finally {
            cur.loading = false
          }
        }
        renderCurrentView()
        return
      }
    })

    root.addEventListener('input', e => {
      const t = e.target

      if (t.id === 'bseg-trans-sec') { state.bsegments.transSec = Number(t.value) || 0.35; return }
      if (t.id === 'iter-filter') { filterIterateCards(t.value); return }
      if (t.id === 'iter-direction' || t.id === 'iter-title' || t.id === 'iter-dir' || t.hasAttribute('data-iter-rep')) {
        editIterateDraft(t)
        return
      }

      if (['visual','dialogue','overridePath'].includes(t.dataset.remake)) { remakeForm().remake[t.dataset.remake] = t.value; return }

      if (t.id === 'new-dir-name') {
        state.newForm.dirName = t.value
        const prev = $('#new-dir-preview')
        if (prev) prev.textContent = directoryPreview()
        return
      }
      if (t.id === 'new-date') {
        state.newForm.date = t.value
        const prev = $('#new-dir-preview')
        if (prev) prev.textContent = directoryPreview()
        return
      }
      if (t.id === 'new-title') { state.newForm.title = t.value; return }
      if (t.id === 'new-brief') { Object.assign(projectEdits(state.newForm), { brief: t.value, manualBrief: true }); $('#brief-hint').textContent='手填内容 · 保留不覆盖'; return }
      if (t.id === 'new-script-md') { state.newForm.scriptMd = t.value; return }
      if (t.id === 'new-rep-path') { state.newForm.replicatePath = t.value; return }
      if (t.id === 'new-rep-url') { state.newForm.replicateUrl = t.value; return }
      if (t.id === 'new-rep-text') { state.newForm.replicateText = t.value; return }
      if (t.id === 'new-rep-meme-q' || t.id === 'rep-meme-q') {
        state.memeSearchQ = t.value
        const isNew = t.id === 'new-rep-meme-q'
        $(isNew ? '#new-rep-meme' : '#rep-input-meme').innerHTML = originalOptions(isNew ? state.newForm.replicateMemeId : state.replicateForm.memeId)
        return
      }

      if (t.id === 'project-script-editor') {
        state.scriptEditDraft = t.value
        state.scriptEditDirty = t.value !== String(state.project?.scriptMd || '')
        return
      }
      if (t.id === 'rep-input-path') { state.replicateForm.path = t.value; return }
      if (t.id === 'rep-input-url') { state.replicateForm.url = t.value; return }
      if (t.id === 'rep-input-text') { state.replicateForm.text = t.value; return }

      const specAttr = t.getAttribute('data-spec-field')
      if (specAttr) {
        const [prefix, field] = specAttr.split(':')
        if (prefix === 'new') state.newForm[field] = t.value
        else if (prefix === 'settings' && state.settingsDraft) state.settingsDraft[field] = t.value
        else if (prefix === 'imggen') state.imageUi[field] = t.value
        return
      }

      const csvCell = t.getAttribute('data-csv-cell')
      if (csvCell) {
        const [idxStr, key] = csvCell.split(':')
        const row = state.csvData.rows[Number(idxStr)]
        if (row) {
          row[key] = t.value
          state.csvData.dirty = true
        }
        return
      }
      if (t.id === 'csv-import-text') { state.csvData.importText = t.value; return }

      if (t.id === 'skill-add-reason') { state.skillsData.addReason = t.value; return }

      if (t.id === 'review-manual-comment') { state.reviewUi.comment = t.value; return }

      const scField = t.getAttribute('data-scene-field')
      if (scField) {
        const active = getActiveScene(true)
        if (active) {
          active[scField] = ['timeStart', 'timeEnd', 'durationSec'].includes(scField) ? Number(t.value) : t.value
          state.scenesDirty = true
        }
        return
      }
      if (t.id === 'split-instruction-input') { state.splitInstruction = t.value; return }
      if (t.id === 'append-scene-title') { state.appendSceneForm.title = t.value; return }
      if (t.id === 'append-scene-prompt') { state.appendSceneForm.prompt = t.value; return }
      if (t.id === 'append-scene-start') {
        state.appendSceneForm.startSec = t.value
        const st = Number(t.value), dur = Number(state.appendSceneForm.durationSec)
        if (Number.isFinite(st) && Number.isFinite(dur) && dur >= 0) {
          state.appendSceneForm.endSec = String(Number((st + dur).toFixed(2)))
          const endEl = $('#append-scene-end'); if (endEl) endEl.value = state.appendSceneForm.endSec
        }
        return
      }
      if (t.id === 'append-scene-end') {
        state.appendSceneForm.endSec = t.value
        const st = Number(state.appendSceneForm.startSec), en = Number(t.value)
        if (Number.isFinite(st) && Number.isFinite(en) && en >= st) {
          state.appendSceneForm.durationSec = String(Number((en - st).toFixed(2)))
          const durEl = $('#append-scene-dur'); if (durEl) durEl.value = state.appendSceneForm.durationSec
        }
        return
      }
      if (t.id === 'append-scene-dur') {
        state.appendSceneForm.durationSec = t.value
        const st = Number(state.appendSceneForm.startSec), dur = Number(t.value)
        if (Number.isFinite(st) && Number.isFinite(dur) && dur >= 0) {
          state.appendSceneForm.endSec = String(Number((st + dur).toFixed(2)))
          const endEl = $('#append-scene-end'); if (endEl) endEl.value = state.appendSceneForm.endSec
        }
        return
      }

      if (t.id === 'prompt-textarea') {
        const active = getActiveScene(false)
        if (active) state.promptDrafts[active.id] = t.value
        return
      }
      if (t.id === 'prompt-adjust-input') { state.promptAdjustText = t.value; return }

      if (t.id === 'stickman-seed-input') { state.stickmanUi.seed = t.value; return }

      if (t.id === 'imggen-prompt') { state.imageUi.prompt = t.value; return }
      if (t.id === 'imggen-note') { state.imageUi.note = t.value; return }

      if (t.id === 'ref-upload-name') { state.refUpload.name = t.value; state.refUpload.autoName = false; return }
      if (t.id === 'ref-upload-note') { state.refUpload.note = t.value; return }

      if (t.id === 'pipe-return-reason') { state.returnBox.reason = t.value; return }
      const rcIn = t.getAttribute('data-rc-in')
      if (rcIn !== null) {
        const clip = state.roughcut.clips[Number(rcIn)]
        if (clip) {
          const val = Number(t.value)
          const sec = Number.isFinite(val) && val >= 0 ? (state.roughcut.timeUnit === 'ms' ? val / 1000 : val) : 0
          clip.inSec = Number(sec.toFixed(3))
          state.roughcut.dirty = true
        }
        return
      }
      const rcOut = t.getAttribute('data-rc-out')
      if (rcOut !== null) {
        const clip = state.roughcut.clips[Number(rcOut)]
        if (clip) {
          if (t.value === '') {
            clip.outSec = null
          } else {
            const val = Number(t.value)
            if (Number.isFinite(val) && val >= 0) {
              const sec = state.roughcut.timeUnit === 'ms' ? val / 1000 : val
              clip.outSec = Number(sec.toFixed(3))
            }
          }
          state.roughcut.dirty = true
        }
        return
      }
    })

    root.addEventListener('change', async e => {
      const t = e.target

      if (t.id === 'bseg-base') { state.bsegments.baseFile = t.value; return }
      if (t.id === 'bseg-trans') { state.bsegments.transType = t.value; return }
      if (t.id === 'bseg-trans-sec') { state.bsegments.transSec = Number(t.value) || 0.35; return }
      if (t.id === 'bseg-upload-cat') { state.bsegments.uploadCat = t.value; return }
      if (t.id === 'bseg-upload-file' && t.files && t.files[0]) { const f = t.files[0]; t.value = ''; await bsegUploadFile(f); return }
      if (t.id === 'iter-source') { selectIterateSource(t.value); return }
      if (t.id === 'iter-controller') { editIterateDraft(t); return }
      if (t.getAttribute && t.getAttribute('data-bseg-cat')) { await bsegChangeCat(t.getAttribute('data-bseg-cat'), t.value); return }
      if (t.getAttribute && t.getAttribute('data-bseg-note')) { await bsegSaveNote(t.getAttribute('data-bseg-note'), t.value); return }
      if (t.getAttribute && t.getAttribute('data-bseg-in')) { const sIt = state.bsegments.sel.find(x => x.itemId === t.getAttribute('data-bseg-in')); if (sIt) sIt.inSec = t.value === '' ? null : Number(t.value); return }
      if (t.getAttribute && t.getAttribute('data-bseg-out')) { const sIt2 = state.bsegments.sel.find(x => x.itemId === t.getAttribute('data-bseg-out')); if (sIt2) sIt2.outSec = t.value === '' ? null : Number(t.value); return }

      if (t.id === 'new-job-select') {
        const id = t.value
        state.newForm.scriptJobId = id
        if (id) {
          renderCurrentView()
          const job = await loadScriptJobDetail(id)
          if (state.newForm.sourceType !== 'meme' || state.newForm.scriptJobId !== id) return
          if (job && !state.newForm.dirName) {
            state.newForm.dirName = (job.mainName || '').replace(/[\\/:*?"<>|]/g, '').slice(0, 18)
            state.newForm.title = job.mainName || ''
          }
        }
        renderCurrentView()
        return
      }
      if (t.id === 'new-rep-meme' || t.id === 'rep-input-meme') {
        const f = remakeForm()
        f[t.id === 'new-rep-meme' ? 'replicateMemeId' : 'memeId'] = t.value
        f.remake.videoKey = ''; f.remake.overridePath = ''
        if (f.remake.mode === 'template' && state.memesList.find(m=>m.id === t.value)?.candidate) f.remake.mode = 'exact'
        renderCurrentView(); return
      }
      if (t.dataset.remake) {
        const key = t.dataset.remake, opts = remakeForm().remake
        if (key === 'bindVideo' || key === 'muteTranscript') opts[key] = t.checked
        if (key === 'videoKey') { opts.videoKey = t.value; opts.overridePath = ''; renderCurrentView() }
        if (key === 'mix' && t.value && opts.mixIds.length < 3) { opts.mixIds.push(t.value); renderCurrentView() }
        return
      }
      if (t.id === 'new-rep-auto') { state.newForm.replicateAutoAnalyze = t.checked; return }

      if (t.id === 'new-script-file' && t.files?.[0]) {
        const file = t.files[0]
        try {
          toast('正在解析脚本文件…', 'info')
          const text = await extractScriptFile(file)
          state.newForm.scriptMd = text
          state.newForm.uploadedFileName = file.name
          if (!state.newForm.dirName) state.newForm.dirName = stripExt(file.name).slice(0, 20)
          if (!state.newForm.title) state.newForm.title = stripExt(file.name)
          renderCurrentView()
          toast(`已读取文件「${file.name}」(${state.newForm.scriptMd.length} 字)`)
        } catch (err) { toast('读取本地脚本文件失败：' + err.message, 'error') }
        return
      }

      if (t.id === 'script-replace-file' && t.files?.[0]) {
        const file = t.files[0]
        try {
          toast('正在解析脚本文件…', 'info')
          const text = await extractScriptFile(file)
          state.scriptEditDraft = text
          state.scriptEditDirty = true
          renderCurrentView()
          toast(`已载入「${file.name}」，请点击「保存脚本」写入项目`)
        } catch (err) { toast('读取本地脚本文件失败：' + err.message, 'error') }
        return
      }

      if (t.id === 'csv-use-switch') {
        state.csvData.useCsv = t.checked
        state.csvData.dirty = true
        return
      }
      if (t.id === 'csv-import-file' && t.files?.[0]) {
        const file = t.files[0]
        const reader = new FileReader()
        reader.onload = () => {
          state.csvData.importText = String(reader.result || '')
          renderCurrentView()
          toast(`已读取 CSV 文件「${file.name}」，点击「解析预览」校验`)
        }
        reader.readAsText(file, 'utf-8')
        return
      }

      if (t.id === 'skill-type-select') {
        const opt = SKILL_TYPES.find(x => x.id === t.value)
        state.skillsData.detectedType = {
          ...(state.skillsData.detectedType || {}),
          id: t.value,
          label: opt ? opt.label : t.value
        }
        state.skillsData.dirty = true
        return
      }
      if (t.id === 'skill-add-select') { state.skillsData.addSkillId = t.value; return }

      const appendScRef = t.getAttribute('data-append-scene-ref')
      if (appendScRef) {
        const cur = state.appendSceneForm.refIds || []
        state.appendSceneForm.refIds = t.checked ? [...new Set([...cur, appendScRef])] : cur.filter(x => x !== appendScRef)
        renderCurrentView()
        return
      }
      const scRef = t.getAttribute('data-scene-ref')
      if (scRef) {
        const active = getActiveScene(true)
        if (active) {
          const cur = getSceneRefIds(active)
          active.refIds = t.checked ? [...new Set([...cur, scRef])] : cur.filter(x => x !== scRef)
          state.scenesDirty = true
          renderCurrentView()
        }
        return
      }

      if (t.id === 'stickman-fps-select' || t.id === 'scene-stickman-fps') {
        state.stickmanUi.framesPerScene = Math.max(2, Math.min(8, Number(t.value) || 4))
        return
      }

      if (t.id === 'imggen-scene') {
        state.imageUi.sceneId = t.value
        renderCurrentView()
        return
      }
      const imgRef = t.getAttribute('data-imggen-ref')
      if (imgRef) {
        state.imageUi.refIds = t.checked
          ? [...new Set([...state.imageUi.refIds, imgRef])]
          : state.imageUi.refIds.filter(x => x !== imgRef)
        renderCurrentView()
        return
      }

      if (t.id === 'platform-scene-select') {
        state.selectedSceneId = t.value
        renderCurrentView()
        return
      }
      if (t.id === 'ref-upload-kind') { state.refUpload.kind = t.value; return }
      if (t.id === 'ref-upload-file' && t.files?.[0]) {
        const file = t.files[0]
        if (file.size > MAX_UPLOAD_BYTES) { toast('文件超过 30MB 上限', 'error'); return }
        const kind = guessKindFromFile(file)
        state.refUpload.file = file
        state.refUpload.fileName = file.name
        state.refUpload.kind = kind
        if (state.refUpload.autoName || !state.refUpload.name) state.refUpload.name = stripExt(file.name)
        const reader = new FileReader()
        reader.onload = () => {
          state.refUpload.dataBase64 = String(reader.result || '')
          renderCurrentView()
        }
        reader.readAsDataURL(file)
        return
      }

      if (t.id === 'script-review-mode' && state.project) {
        const mode = t.value
        state.reviewUi.mode = mode
        try {
          const res = await api('/api/studio/project', { id: state.project.id, patch: { reviewMode: mode } })
          if (res.project) syncProjectToDrafts(res.project)
          syncChrome()
          renderCurrentView()
        } catch (err) {
          toast('保存审核模式失败：' + err.message, 'error')
        }
        return
      }
      const cpKey = t.getAttribute('data-pipe-cp')
      if (cpKey && state.project) {
        await savePipelineConfig({ checkpoints: { [cpKey]: t.checked } })
        return
      }
      if (t.id === 'pipe-return-scene') {
        state.returnBox.sceneId = t.value
        return
      }

      const rcTog = t.getAttribute('data-rc-toggle')
      if (rcTog !== null) {
        const clip = state.roughcut.clips[Number(rcTog)]
        if (clip) {
          clip.enabled = t.checked
          state.roughcut.dirty = true
          renderCurrentView()
        }
        return
      }
      const rcRep = t.getAttribute('data-rc-replace')
      if (rcRep !== null) {
        const clip = state.roughcut.clips[Number(rcRep)]
        const cand = state.roughcut.candidates.find(c => c.relFile === t.value)
        if (clip && t.value) {
          clip.sourceFile = t.value
          if (cand) {
            clip.taskId = cand.taskId || ''
            clip.sourceKind = cand.sourceKind || 'local'
          }
          clip.inSec = 0
          clip.outSec = null
          clip.durationSec = 0
          state.roughcut.dirty = true
          await saveRoughcutTimeline({ silent: true })
          await loadProjectRoughcut(state.projectId, true)
          renderCurrentView()
          toast('已替换该段视频并重新探测时长')
        }
        return
      }
      if (t.id === 'motion-mount-file') {
        const file = t.files?.[0]
        if (!file) return
        if (file.size > 40 * 1024 * 1024) { toast('动作参考视频不能超过 40MB', 'error'); return }
        const r = new FileReader()
        r.onload = () => {
          state.motionMount.dataBase64 = String(r.result || '')
          state.motionMount.name = file.name
          toast('已读取视频文件：' + file.name + '，点击「挂载动作参考」导入')
        }
        r.readAsDataURL(file)
        return
      }
      if (t.dataset?.checklistKey && state.projectId) {
        const key = t.dataset.checklistKey
        const cur = state.project?.checklist || {}
        const next = { ...cur, [key]: { checked: Boolean(t.checked), note: cur[key]?.note || '' } }
        try {
          const res = await api('/api/studio/project', { id: state.projectId, patch: { checklist: next } })
          if (res.project) state.project = res.project
          renderCurrentView()
          toast('验收清单已保存')
        } catch (err) {
          toast('保存验收清单失败：' + err.message, 'error')
        }
        return
      }
      if (t.id === 'rc-add-candidate') {
        state.roughcut.addFile = t.value
        return
      }
    })

    root.addEventListener('submit', async e => {
      if (e.target.id === 'new-project-form') {
        e.preventDefault()
        await submitNewProject()
      }
    })

    bindMusicEvents()

    window.addEventListener('popstate', () => {
      parseLocation()
      navigate(state.view, { projectId: state.projectId, replace: true, keepScroll: true })
    })

    window.addEventListener('hashchange', () => {
      const rawHash = decodeURIComponent(window.location.hash || '').replace(/^#/, '')
      if (rawHash) navigate(rawHash, { projectId: state.projectId, replace: true, keepScroll: true })
    })
  }

  async function boot() {
    parseLocation()
    bindEvents()
    syncChrome()
    await refreshAll(true)
  }

  boot()
})()
