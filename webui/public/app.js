(() => {
  const $ = s => document.querySelector(s)
  const all = s => [...document.querySelectorAll(s)]
  const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

  const CATEGORY_ORDER = ['形象类', '剧情类', '舞蹈动作类', '台词/口癖类', '行为/仪式类', '玩法类', '音效/BGM 类']
  const CATEGORY_META = {
    '形象类': {
      code: 'LIBRARY 02',
      en: 'CHARACTER & SILHOUETTE',
      tagline: '靠剪影轮廓、配色与符号瞬间识别，以彩蛋位嫁接道具，不夺主产品焦点。',
      specLabels: ['标志特征', '形象要素', '产品用法']
    },
    '剧情类': {
      code: 'LIBRARY 03',
      en: 'NARRATIVE & TWIST ARC',
      tagline: '以问答冲突与预期反转驱动完播，将桥段按目标时长压缩为起-承-转-合四拍结构。',
      specLabels: ['剧情结构', '核心反转点', '适用套路']
    },
    '舞蹈动作类': {
      code: 'LIBRARY 04',
      en: 'MOTION & BEAT CADENCE',
      tagline: '靠连续节拍与可辨认起止帧建立强记忆点，每次定格触发可见的产品状态变化。',
      specLabels: ['标志动作', '节拍与实证', '可用道具与画面联动']
    },
    '台词/口癖类': {
      code: 'LIBRARY 05',
      en: 'LINE & SUBTITLE HOOK',
      tagline: '单句脱离原片即可辨认，重语气反转与黄金字幕带排布，绝不写字幕解释笑点。',
      specLabels: ['核心台词', '口气与产品语境', '字幕位置建议']
    },
    '行为/仪式类': {
      code: 'LIBRARY 06',
      en: 'RITUAL & 3-BEAT ACTION',
      tagline: '靠明确手势与动作对象形成仪式感，1→2→3 拍动作链必须落到具体产品反馈。',
      specLabels: ['触发条件', '动作步骤', '结果反馈']
    },
    '玩法类': {
      code: 'LIBRARY 07',
      en: 'GAMEPLAY',
      tagline: '描述目标、规则和反馈，说明玩法如何融入画面。',
      specLabels: ['核心玩法', '复刻要点', '项目应用方式']
    },
    '音效/BGM 类': {
      code: 'LIBRARY 08',
      en: 'AUDIO & BEAT-SYNC HIT',
      tagline: '短音型即可唤起条件反射联想，重拍严格卡画面揭晓点，并保证静音可读。',
      specLabels: ['声音特征', '音型与时长建议', '画面落点与合规']
    }
  }

  const DELETE_REASON_PRESETS = ['与项目不匹配', '时效不足', '效果不佳', '制作难度高', '存在风险', '受众不匹配']

  const ALL_TABS = [
    'overview',
    'figures',
    ...CATEGORY_ORDER.map(c => 'cat:' + c),
    'collect',
    'review',
    'convert'
  ]

  const FIGURE_KINDS = [
    { id: 'all', label: '全部' },
    { id: 'character', label: '角色' },
    { id: 'logo', label: 'LOGO' },
    { id: 'prop', label: '道具' },
    { id: 'scene', label: '场景' }
  ]
  const FIGURE_KIND_MAP = { character: '角色', logo: 'LOGO', prop: '道具', scene: '场景' }

  function loadSession(key, fallback) {
    try {
      const raw = sessionStorage.getItem(key)
      return raw ? JSON.parse(raw) : fallback
    } catch {
      return fallback
    }
  }

  function saveSession(key, val) {
    try { sessionStorage.setItem(key, JSON.stringify(val)) } catch {}
  }

  const DURATION_PRESETS = [10, 15, 20, 30, 45, 60]
  const TENDENCY_PRESETS = ['幽默', '荒诞', '快节奏反转', '情绪共鸣', '知识科普', '悬疑', '热血', '治愈']
  const ICONS = {
    overview: '◫', collect: '⌕', review: '✓', convert: '✎', alert: '⚠',
    '形象类': '◎', '剧情类': '◈', '舞蹈动作类': '↗', '台词/口癖类': '“”',
    '行为/仪式类': '⟳', '玩法类': '✥', '音效/BGM 类': '♫'
  }

  const state = {
    loaded: false,
    tab: 'overview',
    memes: [],
    stats: null,
    overview: null,
    figures: [],
    figuresUi: {
      kind: 'all',
      q: '',
      drawerId: null,
      creating: false,
      uploading: false,
      deleteConfirmId: ''
    },
    candidates: [],
    deletions: [],
    selectionRules: '',
    chosen: loadSession('library_chosen', []),
    lineDrafts: loadSession('library_line_drafts', []),
    recentScript: loadSession('library_recent_script', null),
    filtersByCat: Object.fromEntries(CATEGORY_ORDER.map(c => [c, { q: '', grade: '', sort: 'heat' }])),
    focusMemeByCat: {},
    collect: {
      fuzzy: { query: '', running: false, result: null, error: '' }
    },
    aiConfig: { controller: '', options: [] },
    review: {
      filter: 'pending',
      activeId: null,
      drafts: {},
      ai: { running: false, forId: '', error: '', result: null }
    },
    convert: {
      brief: '',
      style: 'story',
      duration: 15,
      elements: '',
      figureIds: [],
      extra: '',
      tendency: [],
      tendencyExtra: '',
      resultText: '',
      viewMode: 'timeline',
      downloadUrl: null,
      model: '',
      models: [],
      memory: null,
      feedback: { rating: '', comment: '', submitting: false },
      jobs: [],
      job: null,
      autoPick: null,
      autoPickRunning: false
    },
    drawerMemeId: null,
    drawerEditing: false,
    lightbox: {
      memeId: null,
      idx: 0
    }
  }

  function toast(msg, type = 'ok', action = null) {
    const stack = $('#toast-stack')
    const el = document.createElement('div')
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'info' ? ' toast-info' : '')
    const span = document.createElement('span')
    span.textContent = msg
    el.appendChild(span)
    if (action) {
      const btn = document.createElement('button')
      btn.className = 'btn-outline btn-sm'
      btn.textContent = action.label
      btn.onclick = () => { action.onClick(); el.remove() }
      el.appendChild(btn)
    }
    stack.appendChild(el)
    setTimeout(() => { if (el.isConnected) el.remove() }, action ? 7500 : 4200)
  }

  const roleReady = id => state.aiConfig.options.some(o => o.id === id && o.available !== false)
  const thinking = window.reasoningUI(() => state.aiConfig.options, () => state.aiConfig.controller, esc)

  async function api(path, data) {
    if (data && ['candidates/ai-fill','memes/fuzzy-search','script/run','script/auto-pick'].includes(path)) {
      const scope = path === 'script/run' ? 'script' : path === 'script/auto-pick' ? 'auto' : 'global'
      const id = scope === 'script' ? data.model : scope === 'auto' ? 'writer' : 'reviewer'
      data = { ...data, reasoningEffort: thinking.value(scope, id) }
    }
    const res = await fetch('/api/' + path, data ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    } : {})
    const body = await res.json()
    if (!res.ok) throw Error(body.error || '请求失败 (' + res.status + ')')
    return body
  }

  async function apiReq(path, method, data) {
    const opts = { method }
    if (data !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' }
      opts.body = JSON.stringify(data)
    }
    const res = await fetch('/api/' + path, opts)
    const body = await res.json()
    if (!res.ok) throw Error(body.error || '请求失败 (' + res.status + ')')
    return body
  }

  function gradeOf(m) {
    return state.stats?.grades?.[m.id] ?? state.overview?.grades?.[m.id] ?? '?'
  }

  function fmtLocal(iso) {
    const d = new Date(iso)
    if (!iso || Number.isNaN(d.getTime())) return String(iso || '').slice(5, 16).replace('T', ' ')
    const p = n => String(n).padStart(2, '0')
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  }

  function gradeClass(g) {
    const ch = String(g || '?')[0]
    return ch === '?' ? 'grade-Q' : 'grade-' + ch
  }

  function formatNum(n) {
    if (n == null || !Number.isFinite(n)) return '—'
    if (n >= 1e8) return (n / 1e8).toFixed(2) + ' 亿'
    if (n >= 1e4) return (n / 1e4).toFixed(1) + ' 万'
    return String(n)
  }

  function formatHeatSummary(m) {
    if (!m.heat) return '待核实（无播放量）'
    const metric = m.heat.metric || '指标'
    return `${m.heat.platform || '平台'} · ${metric} ${formatNum(m.heat.value)}`
  }

  function extractUrl(m) {
    const src = `${m.heat?.evidence || ''} ${m.statusNote || ''}`
    return src.match(/https?:\/\/[^\s|]+/)?.[0] || null
  }

  function renderPips(val, cls = 'on') {
    const n = Math.max(0, Math.min(5, Number(val) || 0))
    return `<span class="pips" aria-label="${n}/5">${Array.from({ length: 5 }, (_, i) => `<i class="pip${i < n ? ' ' + cls : ''}"></i>`).join('')}</span>`
  }

  function getSubtitleSuggestion(m) {
    if (m.subcategory === '双关') return '人物/道具旁气泡大字，双关词加荧光高亮，单行 ≤ 7 字'
    if (m.subcategory === '吐槽') return '画面中下 1/3 黄金字幕带居中，拖长音配微缩放，避开底部 UI'
    return '动作抬手处弹出短句字幕卡，停顿 0.8s，不额外解释笑点'
  }

  function getAudioDurationHint(m) {
    if (m.subcategory === '提示音') return '提示音 · 建议 0.5–1.2s 短促落点（创作参考，非实测值）'
    if (m.subcategory === '冷场') return '冷场反差 · 建议 1.0–2.0s 静场后两声起拍（创作参考）'
    return '悬念音型 · 建议 2.0–3.0s 三短一长，长拍揭晓产品（创作参考）'
  }

  function getRitualTrigger(m) {
    if (m.subcategory === '驱赶') return '用特写明确动作对象'
    if (m.subcategory === '手势') return '主体居中，手势入画时避免遮挡关键细节'
    return '明确角色的动作对象和起始姿态'
  }

  function persistChosen() {

    const validIds = new Set(state.memes.map(m => m.id))
    state.chosen = [...new Set(state.chosen.filter(id => validIds.has(id)))]
    saveSession('library_chosen', state.chosen)
  }

  function pickContext() {
    const c = state.convert
    return JSON.stringify([state.chosen, c.style, c.duration, c.brief, c.elements, c.extra, c.tendency, c.tendencyExtra])
  }

  function applyAutoPick(pick, context) {
    if (pickContext() !== context) throw Error('选梗期间组合或工单已更改，保留当前选择，未采用旧建议或提交写稿')
    const ids = pick.ids
    const valid = new Set(state.memes.filter(m => m.status !== 'banned').map(m => m.id))
    if (!Array.isArray(ids) || !ids.length || ids[0] !== pick.mainId || !ids.every(id => valid.has(id))) {
      throw Error('建议的主梗或辅梗与当前梗库不符，请刷新核对，未替换组合或提交写稿')
    }
    state.chosen = ids
    persistChosen()
    state.convert.autoPick = pick
    syncChrome()
  }

  function remakeLink(row, {allowMissing = false, key = ''} = {}) {
    const info = state.originals?.get(row.id)
    if (!info || ['banned','rejected'].includes(row.status)) return ''
    const video = key ? info.videos.find(v => v.key === key) : info.videos[0]
    if (!video && !allowMissing) return ''
    const q = new URLSearchParams({view:'new',source:'replicate',memeId:row.id})
    if (video) q.set('videoKey',video.key)
    return `<a href="/studio?${esc(q.toString())}" target="_blank" rel="noopener" class="${video ? 'btn-ice' : 'btn-outline'} btn-sm remake-link" title="${video ? '原片节奏 · 原样、微调或融梗' : '没有原片，需在制作台补本地视频'}">${video ? '原片复刻 ↗' : '补视频复刻 ↗'}</a>`
  }

  function getMediaList(m) {
    if (!Array.isArray(m?.media)) return []
    return m.media.filter(x => x && (x.local || x.url))
  }

  function resolveMediaSrc(item) {
    if (!item) return ''
    if (item.local) {
      const p = String(item.local).trim().replace(/^\/+/, '')
      return p.startsWith('media/') ? '/' + p : '/media/' + p
    }
    return String(item.url || '').trim()
  }

  function resolvePosterSrc(item) {
    if (!item?.poster) return ''
    const p = String(item.poster).trim()
    if (/^media\//i.test(p)) return '/' + p
    return p
  }

  function parseMediaInput(raw) {
    return String(raw || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .map(line => {
        const sepIdx = line.indexOf('|')
        const rawUrl = (sepIdx === -1 ? line : line.slice(0, sepIdx)).trim()
        const caption = sepIdx === -1 ? '' : line.slice(sepIdx + 1).trim()
        if (!rawUrl) return null
        const clean = rawUrl.split(/[?#]/)[0].toLowerCase()
        const type = /\.(mp4|webm)$/.test(clean) ? 'video' : 'image'
        const entry = { type, source: '人工录入' }
        if (/^\/?media\//i.test(rawUrl)) entry.local = rawUrl.replace(/^\/+/, '')
        else entry.url = rawUrl
        if (caption) entry.caption = caption
        return entry
      })
      .filter(Boolean)
  }

  function renderCardMediaThumb(m) {
    const list = getMediaList(m)
    if (!list.length) return ''
    const first = list[0]
    const src = resolveMediaSrc(first)
    const fallback = first.local && first.url ? String(first.url).trim() : ''
    const isVideo = first.type === 'video'
    const poster = resolvePosterSrc(first)
    let inner = ''
    if (isVideo) {
      inner = poster
        ? `<img class="card-media-img" src="${esc(poster)}" alt="${esc(first.caption || m.name)}" loading="lazy">`
        : `<video class="card-media-video-preview" src="${esc(src)}" preload="metadata" muted playsinline></video>`
      inner += `<span class="card-media-video-badge" aria-label="视频素材">▶</span>`
    } else {
      inner = `<img class="card-media-img" src="${esc(src)}"${fallback ? ` data-fallback-src="${esc(fallback)}"` : ''} alt="${esc(first.caption || m.name)}" loading="lazy">`
    }
    const countLabel = list.length > 1 ? `1 / ${list.length}` : (isVideo ? 'VIDEO' : 'IMG')
    return `
      <button class="card-media-thumb" type="button" data-lightbox-meme="${esc(m.id)}" data-lightbox-idx="0" title="点击放大预览参考素材">
        ${inner}
        ${first.caption ? `<span class="card-media-cap">${esc(first.caption)}</span>` : ''}
        <span class="card-media-count">${esc(countLabel)}</span>
      </button>
    `
  }

  function renderMediaMeta(item) {
    const bits = []
    if (item.credit) bits.push(`<span>作者/标题：${esc(item.credit)}</span>`)
    let sourceUrl = null
    if (item.source) {
      const m = String(item.source).match(/https?:\/\/[^\s|]+/i)
      if (m) {
        sourceUrl = m[0]
        const label = String(item.source).replace(sourceUrl, '').trim()
        bits.push(`<span>来源：${esc(label || '外链')} <a class="ext-link" href="${esc(sourceUrl)}" target="_blank" rel="noreferrer">打开来源 ↗</a></span>`)
      } else {
        bits.push(`<span>来源：${esc(item.source)}</span>`)
      }
    }
    if (item.url && /^https?:\/\//i.test(item.url) && item.url !== sourceUrl) {
      bits.push(`<a class="ext-link" href="${esc(item.url)}" target="_blank" rel="noreferrer">原图/媒体外链 ↗</a>`)
    }
    return bits.join('')
  }

  function renderDrawerMediaGallery(m) {
    const list = getMediaList(m)
    if (!list.length) return ''
    return `
      <section class="media-gallery">
        <div class="media-gallery-head">
          <span>MEDIA GALLERY · 参考素材（${list.length}）</span>
          <span style="color:var(--text-muted)">点击图片放大预览</span>
        </div>
        <div class="media-gallery-grid${list.length === 1 ? ' single' : ''}">
          ${list.map((item, idx) => {
            const src = resolveMediaSrc(item)
            const fallback = item.local && item.url ? String(item.url).trim() : ''
            const poster = resolvePosterSrc(item)
            const visual = item.type === 'video'
              ? `<video class="media-video-el" src="${esc(src)}"${poster ? ` poster="${esc(poster)}"` : ''} controls preload="metadata" playsinline></video>`
              : `<button class="media-thumb-btn" type="button" data-lightbox-meme="${esc(m.id)}" data-lightbox-idx="${idx}" aria-label="放大查看 ${esc(item.caption || m.name)}">
                   <img src="${esc(src)}"${fallback ? ` data-fallback-src="${esc(fallback)}"` : ''} alt="${esc(item.caption || m.name)}" loading="lazy">
                   <span class="media-zoom-tag">放大</span>
                 </button>`
            return `
              <figure class="media-item-card" style="margin:0">
                ${visual}
                <figcaption class="media-item-info">
                  ${item.caption ? `<div class="media-caption">${esc(item.caption)}</div>` : ''}
                  <div class="media-meta-row">
                    ${renderMediaMeta(item)}
                    ${item.type === 'video' ? remakeLink(m, {key:'media-'+m.media.indexOf(item)}) : ''}
                    ${item.type === 'video' ? `<button class="btn-outline btn-sm" type="button" style="padding:2px 7px;font-size:11px;margin-left:auto" data-lightbox-meme="${esc(m.id)}" data-lightbox-idx="${idx}">全屏预览</button>` : ''}
                  </div>
                </figcaption>
              </figure>
            `
          }).join('')}
        </div>
      </section>
    `
  }

  function openLightbox(memeId, idx = 0) {
    const m = state.memes.find(x => x.id === memeId)
    const list = getMediaList(m)
    if (!list.length) return
    state.lightbox.memeId = memeId
    state.lightbox.idx = Math.max(0, Math.min(idx, list.length - 1))
    renderLightbox()
    const ov = $('#lightbox')
    ov.hidden = false
    ov.setAttribute('aria-hidden', 'false')
  }

  function closeLightbox() {
    state.lightbox.memeId = null
    state.lightbox.idx = 0
    const ov = $('#lightbox')
    if (ov) {
      ov.hidden = true
      ov.setAttribute('aria-hidden', 'true')
    }
    const stage = $('#lightbox-stage')
    if (stage) stage.innerHTML = ''
  }

  function stepLightbox(delta) {
    if (!state.lightbox.memeId) return
    const m = state.memes.find(x => x.id === state.lightbox.memeId)
    const list = getMediaList(m)
    if (!list.length) return closeLightbox()
    state.lightbox.idx = (state.lightbox.idx + delta + list.length) % list.length
    renderLightbox()
  }

  function renderLightbox() {
    const m = state.memes.find(x => x.id === state.lightbox.memeId)
    const list = getMediaList(m)
    if (!list.length) return closeLightbox()
    const idx = Math.max(0, Math.min(state.lightbox.idx, list.length - 1))
    const item = list[idx]
    const src = resolveMediaSrc(item)
    const fallback = item.local && item.url ? String(item.url).trim() : ''
    const poster = resolvePosterSrc(item)

    $('#lightbox-counter').textContent = `${m.name} · ${idx + 1} / ${list.length}`
    $('#lightbox-prev').hidden = list.length <= 1
    $('#lightbox-next').hidden = list.length <= 1
    $('#lightbox-stage').innerHTML = item.type === 'video'
      ? `<video src="${esc(src)}"${poster ? ` poster="${esc(poster)}"` : ''} controls autoplay playsinline></video>`
      : `<img src="${esc(src)}"${fallback ? ` data-fallback-src="${esc(fallback)}"` : ''} alt="${esc(item.caption || m.name)}">`
    $('#lightbox-meta').innerHTML = `
      <div style="font-weight:600;color:var(--text)">${esc(item.caption || m.name)}</div>
      <div class="media-meta-row">${renderMediaMeta(item) || '<span>本地/人工媒体素材</span>'}</div>
    `
  }

  function addToCombo(id) {
    const target = state.memes.find(m => m.id === id)
    if (!target) return false
    if (target.status === 'banned') {
      toast('该梗已禁用，无法加入组合', 'error')
      return false
    }
    if (state.chosen.includes(id)) {
      toast(`「${target.name}」已在当前组合中`, 'info')
      return true
    }
    state.chosen.push(id)
    persistChosen()
    clearConvertResult()
    toast(`已加入组合：「${target.name}」（${state.chosen.length === 1 ? '主梗' : '辅梗'}）`)
    syncChrome()
    renderCurrentView()
    return true
  }

  function setMainCombo(id) {
    if (!state.chosen.includes(id)) return
    state.chosen = [id, ...state.chosen.filter(x => x !== id)]
    persistChosen()
    clearConvertResult()
    const m = state.memes.find(x => x.id === id)
    toast(`已将「${m?.name || id}」设为主梗`)
    syncChrome()
    renderCurrentView()
  }

  function removeFromCombo(id) {
    const m = state.memes.find(x => x.id === id)
    state.chosen = state.chosen.filter(x => x !== id)
    persistChosen()
    clearConvertResult()
    toast(`已移出组合：「${m?.name || id}」`, 'info')
    syncChrome()
    renderCurrentView()
  }

  function addLineDraft(meme) {
    if (state.lineDrafts.some(d => d.id === meme.id)) {
      return toast(`「${meme.name}」已在台词草稿区`, 'info')
    }
    state.lineDrafts.push({
      id: meme.id,
      text: `${meme.name} — ${meme.signature}`,
      sourceName: meme.name,
      position: getSubtitleSuggestion(meme)
    })
    saveSession('library_line_drafts', state.lineDrafts)
    toast(`已送入脚本台词草稿区：「${meme.name}」`, 'ok', {
      label: '去脚本转化 →',
      onClick: () => switchTab('convert')
    })
    renderCurrentView()
  }

  function removeLineDraft(idx) {
    state.lineDrafts.splice(idx, 1)
    saveSession('library_line_drafts', state.lineDrafts)
    renderCurrentView()
  }

  function resolveTab(raw) {
    if (!raw) return 'overview'
    const val = String(raw).trim()
    if (ALL_TABS.includes(val)) return val
    if (CATEGORY_ORDER.includes(val)) return 'cat:' + val
    return 'overview'
  }

  function buildSidebarCategories() {
    const box = $('#nav-categories')
    const icons = ICONS
    box.innerHTML = CATEGORY_ORDER.map(cat => {
      const cnt = state.overview?.categories?.find(c => c.name === cat)?.count ?? '—'
      return `
        <button class="nav-item${state.tab === 'cat:' + cat ? ' active' : ''}" type="button" data-tab="cat:${esc(cat)}">
          <span class="nav-ico">${icons[cat] || ''}</span>
          <span class="nav-title">${esc(cat)}</span>
          <span class="nav-badge mono">${cnt}</span>
        </button>
      `
    }).join('')
  }

  function injectStaticIcons() {
    const icons = ICONS
    all('[data-icon]').forEach(el => {
      const k = el.dataset.icon
      if (icons[k]) el.innerHTML = icons[k]
    })
  }

  function getTabMeta(tab) {
    if (tab === 'overview') return { code: 'LIBRARY 01', title: '梗库总览', sub: '素材筛选、结构化拆解与竖屏脚本转化工作台（目标时长可选，默认 15s）' }
    if (tab === 'figures') return { code: 'ASSETS', title: '常用形象库', sub: '游戏角色、常驻真人、LOGO、核心道具与场景资产库（全局共用，AI 写脚本可直接调用）' }
    if (tab.startsWith('cat:')) {
      const cat = tab.slice(4)
      const m = CATEGORY_META[cat]
      return { code: m?.code || 'LIBRARY', title: cat, sub: m?.tagline || '' }
    }
    if (tab === 'collect') return { code: 'LIBRARY 08', title: '检索与候选', sub: '在自己的梗库中检索，查看已有候选记录' }
    if (tab === 'review') return { code: 'LIBRARY 09', title: '候选审核台', sub: '选择候选条目，核对分类和参考素材，再确认是否入库' }
    return { code: 'LIBRARY 10', title: '脚本转化室', sub: '1 条主梗 + 不限条数辅梗（同类别可多选、可跨类）· 目标时长可选（默认 15s）· 生成后可给该模型提意见' }
  }

  function syncChrome() {
    buildSidebarCategories()
    all('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === state.tab))

    const total = state.overview?.total ?? state.memes.length
    const pendingCand = state.overview?.candidates?.pending ?? state.candidates.filter(c => c.status === 'pending').length
    $('#nav-badge-total').textContent = total
    const figBadge = $('#nav-badge-figures')
    if (figBadge) figBadge.textContent = state.figures.length
    const revBadge = $('#nav-badge-review')
    revBadge.textContent = pendingCand
    revBadge.classList.toggle('warn', pendingCand > 0)
    $('#nav-badge-picked').textContent = `${state.chosen.length}`
    $('#sidebar-combo-count').textContent = `${state.chosen.length} 条`

    const slotIdx = [0, 1, 2]
    const slots = slotIdx.map(idx => {
      const id = state.chosen[idx]
      const m = id ? state.memes.find(x => x.id === id) : null
      if (!m) {
        return `<div class="slot-mini empty"><span class="slot-role ${idx ? 'sub' : 'main'}">${idx ? '辅' + idx : '主'}</span><span class="slot-mini-name">${idx ? '可选辅梗' : '待选主梗'}</span></div>`
      }
      return `<div class="slot-mini"><span class="slot-role ${idx ? 'sub' : 'main'}">${idx ? '辅' : '主'}</span><span class="slot-mini-name">${esc(m.name)}</span></div>`
    }).join('') + (state.chosen.length > 3 ? `<div class="slot-mini empty"><span class="slot-role sub">…</span><span class="slot-mini-name">还有 ${state.chosen.length - 3} 条辅梗</span></div>` : '')
    $('#sidebar-combo-slots').innerHTML = slots

    const meta = getTabMeta(state.tab)
    $('#topbar-code').textContent = meta.code
    $('#topbar-title').textContent = meta.title
    $('#topbar-sub').textContent = meta.sub

    const tbCombo = $('#topbar-combo')
    if (!state.chosen.length) {
      tbCombo.innerHTML = `<span class="badge mono">组合 0 条 · 1 主不限辅（同类可多选）</span>`
    } else {
      tbCombo.innerHTML = state.chosen.map((id, i) => {
        const m = state.memes.find(x => x.id === id)
        return `<button class="combo-chip ${i ? 'is-sub' : 'is-main'}" type="button" data-jump="convert" title="前往脚本转化"><span class="mono">${i ? '辅' : '主'}</span><span>${esc(m?.name || id)}</span></button>`
      }).join('')
    }

    const aiSel = $('#ai-controller-select')
    if (aiSel) {
      const ac = state.aiConfig
      const opts = ac.options || []
      aiSel.innerHTML = opts.map(o => {
            const tags = []
            if (o.vision === false) tags.push('纯文本·不支持读图')
            if (o.available === false) tags.push('不可用')
            const suffix = tags.length ? `（${tags.join(' · ')}）` : ''
            return `<option value="${esc(o.id)}" ${o.id === ac.controller ? 'selected' : ''} ${o.available === false ? 'disabled' : ''}>${esc(o.label || o.id)}${suffix}</option>`
          }).join('')
      if (!opts.some(o => o.id === ac.controller && o.available !== false)) {
        aiSel.insertAdjacentHTML('afterbegin', '<option disabled value="">请配置 AI</option>')
        aiSel.value = ''
      } else aiSel.value = ac.controller
      $('#main-effort').innerHTML = thinking.render('global')
      aiSel.disabled = !opts.some(o => o.available !== false)
    }

  }

  function updateUrlParams(push = false) {
    const u = new URL(window.location.href)
    u.searchParams.set('tab', state.tab)
    u.hash = ''
    const nextUrl = u.pathname + u.search
    const currentUrl = window.location.pathname + window.location.search
    if (push && nextUrl !== currentUrl) {
      history.pushState({ tab: state.tab }, '', nextUrl)
    } else {
      history.replaceState({ tab: state.tab }, '', nextUrl)
    }
  }

  function switchTab(tab, { pushHistory = true } = {}) {
    const nextTab = resolveTab(tab)
    const changed = nextTab !== state.tab
    state.tab = nextTab
    updateUrlParams(pushHistory && changed)
    syncChrome()
    renderCurrentView()
    window.scrollTo(0, 0)
    if (nextTab === 'convert' && state.loaded) ensureScriptMeta().then(() => { if (state.tab === 'convert') renderCurrentView() })
  }

  function renderOverview() {
    const ov = state.overview
    if (!ov) return ''
    const total = ov.total || 0
    const heat = ov.heat || { S: 0, A: 0, B: 0, C: 0, '?': 0 }
    const heatKnown = (heat.S || 0) + (heat.A || 0) + (heat.B || 0) + (heat.C || 0)
    const heatColors = { S: '#C6FF4A', A: '#7FD8FF', B: '#94A89B', C: '#5F6B63', '?': '#FF5C7A' }
    const catColors = ['#C6FF4A', '#7FD8FF', '#58D68D', '#A3E4D7', '#FFB84D', '#FF5C7A']

    const catDistBar = ov.categories.map((c, i) => {
      const pct = total ? (c.count / total * 100).toFixed(2) : 0
      return `<div class="dist-seg" style="width:${pct}%;background:${catColors[i % catColors.length]}" title="${esc(c.name)} ${c.count}"></div>`
    }).join('')

    const heatDistBar = ['S', 'A', 'B', 'C', '?'].map(k => {
      const pct = total ? ((heat[k] || 0) / total * 100).toFixed(2) : 0
      return pct > 0 ? `<div class="dist-seg" style="width:${pct}%;background:${heatColors[k]}" title="${k === '?' ? '无播放量' : k + '档'} ${heat[k]}"></div>` : ''
    }).join('')

    const icons = ICONS
    const catCards = CATEGORY_ORDER.map((catName, idx) => {
      const info = ov.categories.find(c => c.name === catName) || { count: 0, active: 0, caution: 0, bestGrade: '?', topNames: [] }
      const meta = CATEGORY_META[catName]
      return `
        <button class="cat-entry stagger-item" type="button" style="animation-delay:${idx * 35}ms" data-jump="cat:${esc(catName)}">
          <div class="cat-entry-head">
            <div class="cat-entry-ico">${icons[catName] || ''}</div>
            <div class="inline-flex">
              <span class="badge ${gradeClass(info.bestGrade)}">${info.bestGrade === '?' ? '待核实' : '最高 ' + info.bestGrade}</span>
              <span class="cat-entry-count">${info.count}</span>
            </div>
          </div>
          <div>
            <h3>${esc(catName)}</h3>
            <p class="cat-entry-desc">${esc(meta.tagline)}</p>
          </div>
          <div class="cat-entry-tags">
            ${info.topNames.map(n => `<span class="tag-chip">${esc(n)}</span>`).join('') || '<span class="tag-chip">暂无条目</span>'}
          </div>
          <div class="mono" style="font-size:11px;color:var(--text-muted);display:flex;justify-content:space-between;margin-top:auto">
            <span>active ${info.active} · 暂缓 ${info.caution}</span>
            <span style="color:var(--lime)">进入分类 →</span>
          </div>
        </button>
      `
    }).join('')

    const comboHtml = state.chosen.length
      ? state.chosen.map((id, i) => {
          const m = state.memes.find(x => x.id === id)
          if (!m) return ''
          return `
            <div class="picked-card ${i === 0 ? 'is-main' : ''}">
              <div style="min-width:0">
                <div class="inline-flex" style="margin-bottom:4px">
                  <span class="badge ${i === 0 ? 'lime' : 'ice'}">${i === 0 ? '主梗 · ≥60% 画面' : '辅梗 ' + i}</span>
                  <span class="badge">${esc(m.category)}</span>
                  <span class="badge ${gradeClass(gradeOf(m))}">${esc(gradeOf(m))}</span>
                </div>
                <div style="font-weight:600;font-size:15px">${esc(m.name)}</div>
                <div style="font-size:12px;color:var(--text-dim)">${esc(m.howToUse)}</div>
              </div>
              <div class="inline-flex">
                ${i > 0 ? `<button class="btn-outline btn-sm" data-main="${esc(id)}">设为主</button>` : ''}
                <button class="btn-outline btn-sm" data-drawer="${esc(id)}">详情</button>
                <button class="btn-danger btn-sm" data-remove="${esc(id)}">移出</button>
              </div>
            </div>
          `
        }).join('')
      : `<div class="empty-state"><h4>尚未组建梗组合</h4><p>1 条主梗 + 不限条数辅梗，同类别可多选、可跨类。例如主梗舞蹈＋多位角色分别 COS 不同形象。</p><button class="btn-primary btn-sm" type="button" data-jump="cat:舞蹈动作类">去舞蹈动作类选主梗 →</button></div>`

    const recent = state.recentScript
    const recentHtml = recent
      ? `
        <div class="spec-list">
          <div class="spec-row">
            <div class="spec-k">最近生成时间 · 目标时长</div>
            <div class="spec-v mono">${esc(recent.createdAt)} · ${esc(recent.duration)} 秒</div>
          </div>
          <div class="spec-row">
            <div class="spec-k">使用组合（主 / 辅）</div>
            <div class="spec-v">${esc(recent.names.join(' ＋ '))}</div>
          </div>
          <div class="spec-row">
            <div class="spec-k">提示词摘要</div>
            <div class="spec-v dim">${esc(recent.excerpt)}</div>
          </div>
        </div>
        <div style="margin-top:12px;display:flex;gap:8px">
          <button class="btn-primary btn-sm" type="button" data-jump="convert">打开脚本转化室 →</button>
        </div>
      `
      : `<div class="empty-state"><h4>本次会话暂无生成记录</h4><p>在「脚本转化」页生成脚本后，摘要会保留在当前会话中。</p><button class="btn-outline btn-sm" type="button" data-jump="convert">前往脚本转化 / 查看示例分镜 →</button></div>`

    return `
      <section class="hero-plate hero-overview">
        <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap">
          <div>
            <div class="kicker"><span class="kicker-dot"></span>MEME LIBRARY · 创意素材管理</div>
            <h1 class="hero-title">创意素材库</h1>
            <p class="hero-lead">按分类整理素材，审核候选条目，组合主梗与辅梗，生成分镜脚本。</p>
          </div>
          <div class="inline-flex">
            <button class="btn-outline" type="button" data-jump="collect">检索与候选</button>
            <button class="btn-primary" type="button" data-jump="convert">前往脚本转化 →</button>
          </div>
        </div>
      </section>

      <div class="kpi-grid-5">
        <div class="kpi-card stagger-item">
          <div class="kpi-top"><span>库内总梗数</span><span class="mono">TOTAL</span></div>
          <div class="kpi-num lime">${total}</div>
          <div class="kpi-foot mono">可初筛 active ${ov.active} · 禁用 ${ov.banned}</div>
        </div>

        <div class="kpi-card stagger-item" style="animation-delay:40ms">
          <div class="kpi-top"><span>七大类分布</span><span class="mono">7 CATEGORIES</span></div>
          <div class="kpi-num">${ov.categories.length}</div>
          <div class="dist-bar">${catDistBar}</div>
          <div class="kpi-foot mono">${ov.categories.map(c => c.name.slice(0, 2) + ' ' + c.count).join(' · ')}</div>
        </div>

        <div class="kpi-card stagger-item" style="animation-delay:80ms">
          <div class="kpi-top"><span>S/A/B/C 热度分布</span><span class="mono">PROVISIONAL ~${ov.provisional}</span></div>
          <div class="kpi-num ice">${heatKnown}</div>
          <div class="dist-bar">${heatDistBar}</div>
          <div class="heat-pills">
            <span class="heat-pill">S<strong>${heat.S}</strong></span>
            <span class="heat-pill">A<strong>${heat.A}</strong></span>
            <span class="heat-pill">B<strong>${heat.B}</strong></span>
            <span class="heat-pill">C<strong>${heat.C}</strong></span>
          </div>
        </div>

        <div class="kpi-card stagger-item" style="animation-delay:120ms">
          <div class="kpi-top"><span>无播放量 / 暂缓</span><span class="mono">CAUTION</span></div>
          <div class="kpi-num rose">${ov.noPlays}</div>
          <div class="kpi-foot mono">无播放量 ${ov.noPlays} · 暂缓 caution ${ov.caution}</div>
        </div>

        <div class="kpi-card stagger-item" style="animation-delay:160ms">
          <div class="kpi-top"><span>待审候选数</span><span class="mono">CANDIDATES</span></div>
          <div class="kpi-num">${ov.candidates.pending}</div>
          <div class="kpi-foot mono">${ov.candidates.total ? `候选池 ${ov.candidates.total} · 已审 ${ov.candidates.approved + ov.candidates.rejected}` : '候选池为空 · 待接入候选'}</div>
        </div>
      </div>

      <div class="sec-head">
        <div>
          <h2 class="sec-title">浏览七大分类</h2>
          <p class="sec-sub">选择分类可筛选条目、查看详情或加入组合。</p>
        </div>
        <span class="mono" style="font-size:11.5px;color:var(--text-muted)">~ 暂评（缺榜单/二创维度） · ? 热度待核实</span>
      </div>
      <div class="cat-entry-grid">${catCards}</div>

      <div class="overview-bottom">
        <div class="overview-box">
          <div class="overview-box-head">
            <h3>当前已选组合 <span class="mono" style="font-size:12px;color:var(--lime);margin-left:6px">${state.chosen.length} 条</span></h3>
            <button class="btn-outline btn-sm" data-jump="convert">进入转化 →</button>
          </div>
          ${comboHtml}
        </div>

        <div class="overview-box">
          <div class="overview-box-head">
            <h3>最近生成的脚本摘要</h3>
            <span class="mono" style="font-size:11px;color:var(--text-muted)">SESSION STORAGE</span>
          </div>
          ${recentHtml}
        </div>
      </div>
    `
  }

  function renderCategoryPage(category) {
    const meta = CATEGORY_META[category]
    const allInCat = state.memes.filter(m => m.category === category)
    const f = state.filtersByCat[category]
    const q = f.q.trim().toLowerCase()

    const filtered = allInCat.filter(m => {
      const g = gradeOf(m)
      if (f.grade && !g.startsWith(f.grade)) return false
      if (q && ![m.name, m.subcategory, m.signature, m.howToUse, (m.risks || []).join(' ')].join(' ').toLowerCase().includes(q)) return false
      return true
    })

    const order = 'SABC?'
    filtered.sort((a, b) => {
      if (f.sort === 'heat') {
        const ga = gradeOf(a), gb = gradeOf(b)
        return order.indexOf(ga[0]) - order.indexOf(gb[0]) || ((b.heat?.value || 0) - (a.heat?.value || 0)) || (b.memorability - a.memorability)
      }
      return (b[f.sort] || 0) - (a[f.sort] || 0)
    })

    const focusId = state.focusMemeByCat[category]
    const focusMeme = allInCat.find(m => m.id === focusId) || filtered[0] || allInCat[0] || null
    const catInfo = state.overview?.categories?.find(c => c.name === category) || { count: allInCat.length, active: 0, caution: 0, bestGrade: '?', avgMemorability: null, avgTransferability: null }

    let specialtyHtml = ''
    if (category === '形象类') {
      const pickedInCat = allInCat.filter(m => state.chosen.includes(m.id))
      const pickedSummary = pickedInCat
        .map(m => `「${esc(m.name)}」（${state.chosen[0] === m.id ? '主梗' : '辅梗'}）`)
        .join('、')
      specialtyHtml = `
        <div class="specialty-strip lime-strip">
          <div class="specialty-left">
            <span class="badge lime">形象要素多选器</span>
            <div>
              <div class="specialty-title">${pickedInCat.length ? `已勾选 ${pickedInCat.length} 条形象要素：${pickedSummary}` : '勾选下方形象要素卡片即可并入当前创作组合（支持同类别多选）'}</div>
              <div class="specialty-desc">1 条主梗 + 不限条数辅梗，同类别可多选、可跨类（例如主角与配角分别 COS 多个形象同场出镜）。</div>
            </div>
          </div>
          <div class="inline-flex">
            ${pickedInCat.length ? `<button class="btn-outline btn-sm" type="button" data-jump="convert">去脚本转化检查角色位 →</button>` : `<span class="mono" style="font-size:11.5px;color:var(--text-muted)">待勾选形象元素</span>`}
          </div>
        </div>
      `
    } else if (category === '舞蹈动作类') {
      specialtyHtml = `
        <div class="specialty-strip warn-strip">
          <div class="specialty-left">
            <span class="badge rose">${ICONS.alert} 需参考视频 / 骨架提示</span>
            <div>
              <div class="specialty-title">舞蹈动作类拍前核查：每个条目均需准备动作参考视频或 1–4 拍关键帧骨架（仅作导演提示，不生成视频）</div>
              <div class="specialty-desc">务必保证动作起止帧可辨、切拍不断帧，且避用原艺人肖像与未授权原曲。</div>
            </div>
          </div>
          <span class="badge mono">当前聚焦：${esc(focusMeme?.name || '—')}</span>
        </div>
      `
    } else if (category === '台词/口癖类') {
      specialtyHtml = `
        <div class="specialty-strip">
          <div class="specialty-left">
            <span class="badge ice">台词草稿直通车</span>
            <div>
              <div class="specialty-title">已收集 ${state.lineDrafts.length} 条台词进入「脚本转化 · 台词草稿区」</div>
              <div class="specialty-desc">${state.lineDrafts.length ? state.lineDrafts.map(d => '「' + esc(d.sourceName) + '」').join(' · ') : '点击卡片上的「＋ 加入台词草稿」即可一键同步到脚本转化页。'}</div>
            </div>
          </div>
          <button class="btn-ice btn-sm" data-jump="convert">查看台词草稿区 →</button>
        </div>
      `
    } else if (category === '剧情类') {
      specialtyHtml = `
        <div class="specialty-strip">
          <div class="specialty-left">
            <span class="badge ice">四拍反转推演</span>
            <div>
              <div class="specialty-title">点击任意剧情卡「推演四拍」，上方起-承-转-合时间线即刻切换对应反转点</div>
              <div class="specialty-desc">当前聚焦：<strong>${esc(focusMeme?.name || '—')}</strong>（${esc(focusMeme?.subcategory || '—')}）</div>
            </div>
          </div>
          <span class="badge mono">四拍按目标时长比例伸缩（如 15s 参考 3/5/4/3s）</span>
        </div>
      `
    } else if (category === '行为/仪式类') {
      specialtyHtml = `
        <div class="specialty-strip">
          <div class="specialty-left">
            <span class="badge ice">三拍分镜条联动</span>
            <div>
              <div class="specialty-title">1→2→3 拍动作序列必须具备明确对象与产品反馈，避免空做手势</div>
              <div class="specialty-desc">当前聚焦：<strong>${esc(focusMeme?.name || '—')}</strong> · ${esc(focusMeme?.howToUse || '—')}</div>
            </div>
          </div>
        </div>
      `
    } else if (category === '玩法类') {
      specialtyHtml = `
        <div class="specialty-strip lime-strip">
          <div class="specialty-left">
            <span class="badge lime">假玩法素材 · 玩法复刻台</span>
            <div>
              <div class="specialty-title">提取玩法规则与反馈节奏，选择适合本项目的角色和道具。</div>
              <div class="specialty-desc">版式可用棋盘、分栏找茬、倒计时关卡等；原游戏 UI、美术与音效必须原创重绘，不搬运原游戏画面。</div>
            </div>
          </div>
          <span class="badge mono">当前聚焦：${esc(focusMeme?.name || '—')}</span>
        </div>
      `
    } else if (category === '音效/BGM 类') {
      specialtyHtml = `
        <div class="specialty-strip">
          <div class="specialty-left">
            <span class="badge ice">音画落点与静音兜底</span>
            <div>
              <div class="specialty-title">短音型须使用原创拟音或已核权素材，且静音刷到也能靠画面动作读懂反转</div>
              <div class="specialty-desc">当前聚焦：<strong>${esc(focusMeme?.name || '—')}</strong> · 避用平台专属原声</div>
            </div>
          </div>
        </div>
      `
    }

    const cardsHtml = filtered.map((m, idx) => {
      const g = gradeOf(m)
      const pickedIdx = state.chosen.indexOf(m.id)
      const isPicked = pickedIdx !== -1
      const isMain = pickedIdx === 0
      const isFocused = focusMeme && focusMeme.id === m.id
      const inDraft = state.lineDrafts.some(d => d.id === m.id)

      let specs = []
      if (category === '形象类') {
        specs = [
          { k: '标志特征', v: m.signature },
          { k: '形象要素', v: `${m.subcategory} · 适配：${(m.productFit || []).join('、') || '—'} · 边界：${(m.risks || []).join('；') || '—'}` },
          { k: '产品用法', v: m.howToUse }
        ]
      } else if (category === '剧情类') {
        specs = [
          { k: '结构定位', v: `${m.subcategory} · 按目标时长压缩为起-承-转-合四拍` },
          { k: '核心反转点', v: m.signature },
          { k: '适用套路', v: `${m.howToUse}${m.risks?.length ? '（边界：' + m.risks.join('；') + '）' : ''}` }
        ]
      } else if (category === '舞蹈动作类') {
        specs = [
          { k: '标志动作', v: m.signature },
          { k: '节拍类型与热度实证', v: `${m.subcategory} · ${formatHeatSummary(m)}` },
          { k: '可用道具与产品联动', v: m.howToUse }
        ]
      } else if (category === '台词/口癖类') {
        specs = [
          { k: '核心台词', v: `「${m.name}」— ${m.signature}` },
          { k: '口气与产品语境', v: `${m.subcategory} · ${m.howToUse}` },
          { k: '字幕位置建议', v: getSubtitleSuggestion(m) }
        ]
      } else if (category === '行为/仪式类') {
        specs = [
          { k: '触发条件', v: getRitualTrigger(m) },
          { k: '动作步骤', v: m.signature },
          { k: '结果反馈', v: m.howToUse }
        ]
      } else if (category === '玩法类') {
        specs = [
          { k: '核心玩法', v: m.signature },
          { k: '复刻要点', v: `${m.subcategory} · ${m.risks?.length ? '边界：' + m.risks.join('；') : '规则一眼可懂，可拍成假玩法素材'}` },
          { k: '项目应用方式', v: m.howToUse }
        ]
      } else {
        specs = [
          { k: '声音特征', v: m.signature },
          { k: '时长与音型建议', v: getAudioDurationHint(m) },
          { k: '画面落点', v: `${m.howToUse}${m.risks?.length ? '（注意：' + m.risks.join('；') + '）' : ''}` }
        ]
      }

      const extraNotice = category === '舞蹈动作类'
        ? `<div class="card-notice rose">${ICONS.alert}<span>拍摄提示：需提前准备「${esc(m.name)}」参考视频 / 1–4 拍关键帧骨架（${esc((m.risks || []).join('；') || '注意动作起止帧')}）</span></div>`
        : (category === '音效/BGM 类'
          ? `<div class="card-notice"><span>静音兜底：确保静音播放时，画面在重拍落点仍能直白传达「${esc(m.howToUse)}」</span></div>`
          : (category === '玩法类'
            ? `<div class="card-notice"><span>假玩法提示：只借玩法规则与反馈节奏；UI / 美术 / 音效须原创重绘，不搬运原游戏画面。</span></div>`
            : ''))

      let specialtyAction = ''
      if (category === '形象类') {
        specialtyAction = `
          <label class="element-check${isPicked ? ' checked' : ''}">
            <input type="checkbox" data-image-check="${esc(m.id)}" ${isPicked ? 'checked' : ''} ${m.status === 'banned' ? 'disabled' : ''}>
            <span>${isPicked ? '已勾选要素' : '勾选加入组合'}</span>
          </label>
        `
      } else if (category === '台词/口癖类') {
        specialtyAction = `<button class="btn-ice btn-sm" data-draft-line="${esc(m.id)}">${inDraft ? '✓ 已在台词草稿' : '＋ 加入台词草稿'}</button>`
      } else {
        const focusText = '聚焦此条'
        specialtyAction = `<button class="btn-outline btn-sm" data-focus-cat="${esc(category)}" data-focus-id="${esc(m.id)}">${isFocused ? '● 已聚焦' : focusText}</button>`
      }

      const comboAction = isPicked
        ? `
          ${!isMain ? `<button class="btn-outline btn-sm" data-main="${esc(m.id)}">设为主梗</button>` : `<span class="badge lime">主梗位</span>`}
          <button class="btn-danger btn-sm" data-remove="${esc(m.id)}">移出组合</button>
        `
        : `<button class="btn-primary btn-sm" data-add="${esc(m.id)}" ${m.status === 'banned' ? 'disabled' : ''}>${m.status === 'banned' ? '已禁用' : '＋ 加入组合'}</button>`

      const mediaThumbHtml = renderCardMediaThumb(m)
      const motionTypeLabels = { skeleton: '骨架参考', depth: '深度参考', video: '视频参考', plan: '动作计划' }
      const hasMotion = Boolean(m.motion && (m.motion.refPath || (m.motion.refType === 'plan' && m.motion.note)))
      const motionBadge = hasMotion
        ? `<span class="badge lime">${esc(motionTypeLabels[m.motion.refType] || '动作参考')}</span>`
        : (m.category === '舞蹈动作类' ? `<span class="badge rose">缺动作参考</span>` : '')
      const audioBadge = m.audio?.title
        ? `<span class="badge ice">${m.audio.verified ? '原曲' : '配乐'} · ${esc(m.audio.title)}</span>`
        : ''
      const extraSpecs = [...specs]
      if (m.anchor) extraSpecs.push({ k: '0.5s 锚点', v: m.anchor })
      if (m.motion?.refPath) extraSpecs.push({ k: '动作参考', v: `${motionTypeLabels[m.motion.refType] || m.motion.refType} · ${m.motion.refPath.split(/[\\/]/).pop()}` })
      if (m.audio?.title) extraSpecs.push({ k: '配乐来源', v: `《${m.audio.title}》${m.audio.artist ? ' - ' + m.audio.artist : ''}${m.audio.verified ? '（已核验原版）' : ''}` })

      return `
        <article class="meme-card stagger-item${isPicked ? ' is-picked' : ''}${isFocused && !isPicked ? ' is-focused' : ''}" style="animation-delay:${idx * 35}ms">
          ${mediaThumbHtml}
          <div class="card-head">
            <div class="card-badges">
              <span class="badge ${gradeClass(g)}">${g === '?' ? '? 待核实' : g + ' 档'}</span>
              <span class="badge status-${esc(m.status)}">${esc(m.status)}</span>
              <span class="badge">${esc(m.subcategory)}</span>
              ${motionBadge}
              ${audioBadge}
              ${isPicked ? `<span class="badge ${isMain ? 'lime' : 'ice'}">${isMain ? '已选 · 主梗' : '已选 · 辅梗'}</span>` : ''}
            </div>
            <span class="card-id">${esc(m.id)}</span>
          </div>

          <div class="card-title-row">
            <h3 class="card-title">${esc(m.name)}</h3>
            <span class="mono" style="font-size:11.5px;color:var(--text-dim)">${m.heat?.value ? formatNum(m.heat.value) : '—'}</span>
          </div>

          <div class="spec-list">
            ${extraSpecs.map(sp => `
              <div class="spec-row">
                <div class="spec-k">${esc(sp.k)}</div>
                <div class="spec-v">${esc(sp.v)}</div>
              </div>
            `).join('')}
          </div>

          ${extraNotice}

          <div class="metrics-row">
            <div class="meter"><span>记忆度</span>${renderPips(m.memorability, 'on')}<strong class="mono">${m.memorability}</strong></div>
            <div class="meter"><span>可迁移</span>${renderPips(m.transferability, 'on-ice')}<strong class="mono">${m.transferability}</strong></div>
          </div>

          <div class="card-actions">
            <div class="card-actions-left">
              ${specialtyAction}
              ${remakeLink(m)}
              <button class="btn-outline btn-sm" data-drawer="${esc(m.id)}">详情抽屉</button>
            </div>
            <div class="card-actions-right">
              ${comboAction}
            </div>
          </div>
        </article>
      `
    }).join('')

    return `
      <section class="hero-plate hero-overview">
        <div class="hero-copy">
          <div>
            <div class="kicker"><span class="kicker-dot"></span>${esc(meta.code)} · ${esc(meta.en)}</div>
            <h1 class="hero-title">${esc(category)}</h1>
            <p class="hero-lead">${esc(meta.tagline)}</p>
          </div>
          <div class="hero-kpi-row">
            <div class="mini-kpi">
              <div class="mini-kpi-label">该类条数</div>
              <div class="mini-kpi-val lime">${catInfo.count}</div>
              <div class="mini-kpi-sub">active ${catInfo.active} / 暂缓 ${catInfo.caution}</div>
            </div>
            <div class="mini-kpi">
              <div class="mini-kpi-label">最高热度档</div>
              <div class="mini-kpi-val ${catInfo.bestGrade === '?' ? 'rose' : 'ice'}">${catInfo.bestGrade === '?' ? '—' : esc(catInfo.bestGrade)}</div>
              <div class="mini-kpi-sub">${catInfo.bestGrade === '?' ? '全类待补播放量' : '含暂评口径'}</div>
            </div>
            <div class="mini-kpi">
              <div class="mini-kpi-label">均值记忆度</div>
              <div class="mini-kpi-val">${catInfo.avgMemorability ?? '—'}</div>
              <div class="mini-kpi-sub">满分 5.0</div>
            </div>
            <div class="mini-kpi">
              <div class="mini-kpi-label">均值可迁移性</div>
              <div class="mini-kpi-val">${catInfo.avgTransferability ?? '—'}</div>
              <div class="mini-kpi-sub">满分 5.0</div>
            </div>
          </div>
        </div>
      </section>

      ${specialtyHtml}

      <div class="toolbar">
        <div class="toolbar-filters">
          <input class="input input-search" type="search" id="cat-search" data-cat="${esc(category)}" placeholder="搜索 ${esc(category)} 名称、特征、用法、风险…" value="${esc(f.q)}">
          <select class="select" id="cat-grade" data-cat="${esc(category)}" aria-label="热度档筛选">
            <option value="" ${f.grade === '' ? 'selected' : ''}>全部热度档</option>
            <option value="S" ${f.grade === 'S' ? 'selected' : ''}>S 档</option>
            <option value="A" ${f.grade === 'A' ? 'selected' : ''}>A 档</option>
            <option value="B" ${f.grade === 'B' ? 'selected' : ''}>B 档</option>
            <option value="C" ${f.grade === 'C' ? 'selected' : ''}>C 档</option>
            <option value="?" ${f.grade === '?' ? 'selected' : ''}>? 热度待核实</option>
          </select>
          <select class="select" id="cat-sort" data-cat="${esc(category)}" aria-label="排序方式">
            <option value="heat" ${f.sort === 'heat' ? 'selected' : ''}>按热度档排序</option>
            <option value="memorability" ${f.sort === 'memorability' ? 'selected' : ''}>按记忆度排序</option>
            <option value="transferability" ${f.sort === 'transferability' ? 'selected' : ''}>按可迁移性排序</option>
          </select>
        </div>
        <div class="inline-flex">
          <span class="mono" style="font-size:12px;color:var(--text-dim)">匹配 ${filtered.length} / ${allInCat.length} 条</span>
          <button class="btn-outline btn-sm" data-jump="convert">当前组合 ${state.chosen.length} 条 →</button>
        </div>
      </div>

      ${filtered.length
        ? `<div class="meme-grid">${cardsHtml}</div>`
        : `<div class="empty-state"><h4>当前筛选条件下无匹配条目</h4><p>请清空关键词或放宽热度档过滤条件。</p></div>`
      }
    `
  }

  function renderCollect() {
    const c = state.collect
    const cs = state.candidates.slice().reverse()
    const candCards = cs.map(item => {
      const viaBadge = item.foundVia ? 'ice' : ''
      const stClass = item.status === 'approved' ? 'status-active' : item.status === 'rejected' ? 'status-banned' : 'status-caution'
      const timeStr = item.collectedAt ? new Date(item.collectedAt).toLocaleString() : '—'
      const srcHtml = /^https?:\/\//i.test(item.sourceUrl || '')
        ? `<a class="ext-link" href="${esc(item.sourceUrl)}" target="_blank" rel="noreferrer">查看来源 ↗</a>`
        : `<span class="mono" style="font-size:11.5px;color:var(--text-muted)">无直链（按标题核查）</span>`
      return `
        <article class="cand-card">
          <div class="card-head">
            <div class="card-badges">
              <span class="badge ${viaBadge}">${esc(item.foundVia || 'unknown')}</span>
              <span class="badge">${esc(item.platform || '—')}</span>
              <span class="badge ${stClass}">${esc(item.status)}</span>
            </div>
            <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(item.id)}</span>
          </div>
          <h3 class="card-title" style="font-size:18px">${esc(item.name)}</h3>
          <p style="margin:0;font-size:13px;color:var(--text-dim)">${esc(item.snippet || '—')}</p>
          <div class="mono" style="font-size:11.5px;color:var(--text-dim);display:flex;gap:14px;flex-wrap:wrap">
            <span>热榜值 ${formatNum(item.hotValue)}</span>
            <span>播放 ${formatNum(item.plays)}</span>
            <span>${esc(timeStr)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border)">
            ${srcHtml}
            ${remakeLink(item, {allowMissing:true})}
            ${item.status === 'pending' ? `<button class="btn-outline btn-sm" data-review-jump="${esc(item.id)}">去审核 →</button>` : ''}
          </div>
        </article>
      `
    }).join('')

    return `
      <section class="hero-plate hero-overview">
        <h1 class="hero-title">检索与候选</h1>
        <p class="hero-lead">手动录入创意，审核后再加入梗库。录入不需要模型，也不会联网。</p>
        <form id="candidate-add" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:16px">
          <textarea class="input" name="keywords" rows="3" required aria-label="候选名称" placeholder="每行一个名称，最多 100 条。已有候选会自动跳过。" style="min-height:80px;flex:1;min-width:240px"></textarea>
          <button type="submit" class="btn-primary" style="align-self:flex-end">加入候选</button>
        </form>
      </section>
      ${(() => {
        const fz = c.fuzzy
        const r = fz.result
        const fzHtml = r ? `
          ${r.intent ? `<div class="fuzzy-intent">AI 理解：${esc(r.intent)}</div>` : ''}
          <div class="fuzzy-block">
            <div class="mono fuzzy-label">扩展关键词</div>
            <div class="tendency-chips">${(r.keywords || []).map(k => `<span class="badge">${esc(k)}</span>`).join('') || '<span class="dur-hint">无</span>'}</div>
          </div>
          <div class="fuzzy-block">
            <div class="mono fuzzy-label">本地梗库匹配（${(r.matches || []).length} 条 · 由 ${esc(r.label || r.controller || 'AI')} 联想）</div>
            <div class="fuzzy-matches">
              ${(r.matches || []).map(m => `<article class="fuzzy-match">
                <div class="card-head"><div class="card-badges"><span class="badge">${esc(m.category)}</span><span class="badge lime">${Number(m.score) || 0} 分</span></div><span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(m.id)}</span></div>
                <h4 style="margin:0;font-size:16px" class="serif">${esc(m.name)}</h4>
                <p style="margin:4px 0;font-size:12.5px;color:var(--text-dim)">${esc(m.signature || '')}</p>
                <p style="margin:0;font-size:12.5px;color:var(--ice)">匹配理由：${esc(m.reason || '—')}</p>
                <div class="inline-flex" style="margin-top:8px"><button class="btn-outline btn-sm" data-drawer="${esc(m.id)}">看详情</button><button class="btn-outline btn-sm" data-add="${esc(m.id)}">加入组合</button></div>
              </article>`).join('') || '<div class="dur-hint">本地梗库暂无匹配，请尝试其他描述。</div>'}
            </div>
          </div>
        ` : ''
        return `
        <div class="panel" style="padding:20px 24px;margin-top:16px">
          <h3 class="serif" style="margin:0 0 6px;font-size:19px">模糊找梗 · AI 联想检索</h3>
          <p style="margin:0 0 14px;font-size:13px;color:var(--text-dim)">配置审稿角色后，输入一段描述即可联想关键词、匹配本地条目。也可直接使用各分类的搜索框。</p>
          <form id="fuzzy-form" style="display:flex;gap:8px;flex-wrap:wrap">
            <input class="input" id="fuzzy-query" name="query" style="flex:1;min-width:220px" placeholder="比如：那个猫猫转圈的 / 之前很火的职场发疯梗 / 摆一排东西换位置的" value="${esc(fz.query)}">
            <button class="btn-primary" type="submit" ${fz.running || !roleReady('reviewer') ? 'disabled' : ''}>${fz.running ? 'AI 联想中…' : 'AI 联想找梗'}</button>
          </form>
          ${fz.error ? `<div class="error-raw-box" style="margin-top:12px">${esc(fz.error)}</div>` : ''}
          ${fzHtml}
        </div>`;
      })()}

      <div class="sec-head">
        <div>
          <h2 class="sec-title">已有候选</h2>
          <p class="sec-sub">查看已导入候选的来源、时间和审核状态。</p>
        </div>
        <button class="btn-outline btn-sm" data-jump="review">前往候选审核台 →</button>
      </div>
      ${cs.length
        ? `<div class="candidate-grid">${candCards}</div>`
        : `<div class="empty-state"><h4>候选池暂无记录</h4><p>在上方输入名称，点击「加入候选」。</p></div>`
      }
    `
  }

  function renderReview() {
    const deletedList = state.deletions || []
    const pendingDel = deletedList.filter(d => !d.reviewed).length
    const deleteRowsHtml = deletedList.length
      ? `<div class="del-log">${deletedList.slice().reverse().slice(0, 30).map(d => `
          <div class="del-log-row">
            <span class="mono del-log-date">${esc(fmtLocal(d.deletedAt))}</span>
            <span class="badge">${esc(d.category || '—')}</span>
            <strong>${esc(d.name)}</strong>
            <span class="del-log-reason">${esc(d.reason)}</span>
            <span class="badge ${d.reviewed ? 'status-active' : 'status-caution'}">${d.reviewed ? '已复盘' : '待复盘'}</span>
          </div>`).join('')}</div>`
      : `<p class="mono" style="font-size:12px;color:var(--text-muted);margin:10px 0 0">暂无删除记录。在任意条目的详情抽屉底部可以填写理由并删除。</p>`
    const pendingList = state.candidates.filter(c => c.status === 'pending')
    const displayList = state.review.filter === 'pending' ? pendingList : state.candidates.slice().reverse()
    let active = displayList.find(c => c.id === state.review.activeId) || displayList[0] || null
    if (active) state.review.activeId = active.id

    const dupMatch = active
      ? state.memes.find(m => m.name.includes(active.name) || active.name.includes(m.name))
      : null

    const draft = active ? (state.review.drafts[active.id] || { category: '', signature: '', howToUse: '', mediaText: '' }) : null
    const rvAi = state.review.ai || { running: false, forId: '', error: '', result: null }
    const aiRunning = rvAi.running && rvAi.forId === active?.id
    const aiResult = rvAi.forId === active?.id ? rvAi.result : null
    const aiError = rvAi.forId === active?.id ? rvAi.error : ''

    return `
      <section class="hero-plate hero-overview" style="padding:22px 26px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap">
          <div>
            <div class="kicker"><span class="kicker-dot"></span>LIBRARY 09 · EDITORIAL REVIEW WORKBENCH</div>
            <h1 class="hero-title" style="font-size:30px">候选审核工作台</h1>
            <p class="hero-lead">审核通过后按热度待核实状态入库。</p>
          </div>
          <div class="seg-tabs">
            <button class="seg-btn${state.review.filter === 'pending' ? ' active' : ''}" data-rev-filter="pending">待审核 (${pendingList.length})</button>
            <button class="seg-btn${state.review.filter === 'all' ? ' active' : ''}" data-rev-filter="all">全部记录 (${state.candidates.length})</button>
          </div>
        </div>
      </section>

      <div class="review-split">
        <div class="queue-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 6px">
            <span class="mono" style="font-size:11px;color:var(--text-muted)">REVIEW QUEUE · ${displayList.length} ITEMS</span>
            <button class="btn-outline btn-sm" data-jump="collect">查看候选</button>
          </div>
          ${displayList.length ? displayList.map(c => `
            <button class="queue-item${active && active.id === c.id ? ' active' : ''}" data-rev-select="${esc(c.id)}">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                <strong style="font-size:14.5px">${esc(c.name)}</strong>
                <span class="badge ${c.status === 'pending' ? 'status-caution' : c.status === 'approved' ? 'status-active' : 'status-banned'}">${esc(c.status)}</span>
              </div>
              <div class="mono" style="font-size:11px;color:var(--text-dim)">${esc(c.platform)} · ${esc(c.foundVia)} · ${c.date || '—'}</div>
              <div style="font-size:12px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.snippet || '—')}</div>
            </button>
          `).join('') : `
            <div class="empty-state" style="padding:26px 14px">
              <h4>暂无${state.review.filter === 'pending' ? '待审核' : ''}候选</h4>
              <p style="font-size:12.5px">当前筛选条件下暂无候选。可前往检索页查看所有记录。</p>
              <button class="btn-primary btn-sm" data-jump="collect">检索与候选 →</button>
            </div>
          `}
        </div>

        <div class="review-form-panel">
          ${active ? `
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:16px">
              <div>
                <div class="card-badges" style="margin-bottom:8px">
                  <span class="badge ice">${esc(active.foundVia)}</span>
                  <span class="badge">${esc(active.platform)}</span>
                  <span class="badge mono">${esc(active.id)}</span>
                  ${remakeLink(active, {allowMissing:true})}
                </div>
                <h2 class="serif" style="margin:0;font-size:26px">${esc(active.name)}</h2>
              </div>
              ${/^https?:\/\//i.test(active.sourceUrl || '')
                ? `<a class="btn-outline btn-sm" href="${esc(active.sourceUrl)}" target="_blank" rel="noreferrer">打开原始来源 ↗</a>`
                : `<span class="badge">未提供来源链接</span>`
              }
            </div>

            <div class="spec-list" style="margin-bottom:16px">
              <div class="spec-row">
                <div class="spec-k">采集摘要与原始证据</div>
                <div class="spec-v">${esc(active.snippet || '—')}</div>
              </div>
              <div class="spec-row">
                <div class="spec-k">采集指标快照</div>
                <div class="spec-v mono">热榜值：${formatNum(active.hotValue)} ｜ 播放量：${formatNum(active.plays)} ｜ 采集时间：${active.collectedAt ? new Date(active.collectedAt).toLocaleString() : '—'}</div>
              </div>
            </div>

            ${dupMatch ? `
              <div class="card-notice rose" style="margin-bottom:16px">
                ${ICONS.alert}
                <span>重名提醒：库内已有相近条目「${esc(dupMatch.name)}」（${esc(dupMatch.category)} / id: ${esc(dupMatch.id)}），请先核对避免重复入库。</span>
              </div>
            ` : ''}

            ${active.status === 'pending' ? `
              <div class="ai-fill-box">
                <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
                  <button class="btn-primary btn-sm" type="button" id="btn-review-ai" data-cand-id="${esc(active.id)}" ${aiRunning || !roleReady('reviewer') || !roleReady('vision') ? 'disabled' : ''}>${aiRunning ? 'AI 识别中…' : '✦ AI 自动识别填写'}</button>
                  <span class="dur-hint">需要本地参考图及视觉、审稿两个角色。没有图片时请手动填写。</span>
                </div>
                ${aiRunning ? '<div class="ai-fill-note">正在分析本地图片并整理字段…</div>' : ''}
                ${aiError ? `<div class="ai-fill-error">AI 识别失败：${esc(aiError)}</div>` : ''}
                ${aiResult ? `<div class="ai-fill-result">
                  <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
                    <strong>AI 看图预判</strong>
                    <span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(aiResult.controllerLabel || aiResult.model || 'AI')} · ${esc(aiResult.mediaCount || 0)} 张画面 · ${esc(((aiResult.elapsedMs || 0) / 1000).toFixed(1))}s</span>
                  </div>
                  ${aiResult.visualObservation ? `<div class="ai-visual"><div class="mono ai-k">画面实录 · AI 实际看到的内容</div><div class="ai-visual-text">${esc(aiResult.visualObservation)}</div>${(aiResult.onScreenText || []).length ? `<div class="ai-visual-sub"><span class="mono ai-k">屏上文字</span> ${esc(aiResult.onScreenText.join(' / '))}</div>` : ''}${(aiResult.mediaWarnings || []).length ? `<div class="ai-visual-sub"><span class="mono ai-k">画面采集提醒</span> ${esc(aiResult.mediaWarnings.join('；'))}</div>` : ''}</div>` : ''}
                  <div><span class="mono ai-k">风险</span> ${esc((aiResult.risks || []).join('；') || '—')}</div>
                  <div><span class="mono ai-k">备注</span> ${esc(aiResult.statusNote || '—')}</div>
                  <div class="dur-hint" style="margin-top:4px">以上字段已填入下方表单（媒体参考素材也已带上本地封面/关键帧）；请人工核对画面/玩法后再通过入库。</div>
                </div>` : ''}
              </div>
              <form id="review-form" data-cand-id="${esc(active.id)}">
                <div class="form-field">
                  <label for="rev-cat"><span>定唯一主类（七大类）</span><span class="mono">REQUIRED</span></label>
                  <select class="select" id="rev-cat" name="category" required>
                    <option value="">请选择分类…</option>
                    ${CATEGORY_ORDER.map(cat => `<option value="${esc(cat)}" ${draft.category === cat ? 'selected' : ''}>${esc(cat)}</option>`).join('')}
                  </select>
                </div>
                <div class="form-field">
                  <label for="rev-sig"><span>标志特征（signature）</span><span class="mono">拟拍信号</span></label>
                  <input class="input" id="rev-sig" name="signature" required value="${esc(draft.signature)}" placeholder="例如：双臂交叉切拍，开肘定格">
                </div>
                <div class="form-field">
                  <label for="rev-use"><span>产品用法（howToUse）</span><span class="mono">动作须触发可见产品变化</span></label>
                  <textarea class="textarea" id="rev-use" name="howToUse" required placeholder="例如：动作完成时切到道具特写">${esc(draft.howToUse)}</textarea>
                </div>
                <div class="form-field">
                  <label for="rev-media"><span>媒体参考素材（可选）</span><span class="mono">每行一条：URL 或 URL | 说明</span></label>
                  <textarea class="textarea" id="rev-media" name="mediaText" style="min-height:84px" placeholder="素材链接 | 说明，每行一条">${esc(draft.mediaText)}</textarea>
                </div>
                <div style="display:flex;gap:10px;align-items:center;padding-top:6px">
                  <button class="btn-primary" type="submit" value="approve">通过入库</button>
                  <button class="btn-danger" type="submit" value="reject" formnovalidate>驳回候选</button>
                </div>
              </form>
            ` : `
              <div class="empty-state">
                <h4>该候选已处理（${esc(active.status)}）</h4>
                <p>已审核条目仅作留痕展示，不会重复写入梗库。</p>
              </div>
            `}
          ` : `
            <div class="empty-state" style="padding:60px 24px">
              <h4>审核表单待命</h4>
              <p>从左侧队列选择一条待审核候选，即可核对来源、定主类并一键入库。</p>
            </div>
          `}
        </div>
      </div>
      <section class="hero-plate" style="padding:18px 22px;margin-top:18px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div>
            <div class="kicker"><span class="kicker-dot"></span>SELECTION FEEDBACK · 删除理由 → 筛选依据</div>
            <p class="hero-lead" style="margin:6px 0 0">这里记录删除理由，方便复核筛选规则。</p>
          </div>
          <span class="badge ${pendingDel ? 'rose' : ''}">待复盘 ${pendingDel}</span>
        </div>
        ${deleteRowsHtml}
      </section>
    `
  }

  function parseStoryboardCards(text) {
    if (!text) return null
    const lines = text.split(/\r?\n/)

    const tableRows = lines.filter(l => /^\|\s*\d/.test(l.trim()))
    if (tableRows.length >= 2) {
      return {
        kind: 'storyboard',
        beats: tableRows.map(row => {
          const cols = row.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim())
          if (cols.length >= 5) {
            const hasDurCol = /^\d+(?:\.\d+)?\s*(?:s|秒)?$/i.test(cols[1] || '')
            const time = hasDurCol ? `${cols[0]}（${cols[1]}）` : (cols[0] || '—')
            const sub = hasDurCol ? (cols[2] || '机位') : (cols[1] || '机位')
            const bodyParts = hasDurCol ? [cols[3], cols[4] ? '梗落点：' + cols[4] : ''] : [cols[2], cols[3] ? '梗落点：' + cols[3] : '']
            const tail = cols.slice(hasDurCol ? 5 : 4).filter(Boolean).join(' / ')
            return {
              time,
              sub,
              body: bodyParts.filter(Boolean).join(' ｜ '),
              meta: tail ? '声音 / 字幕：' + tail : ''
            }
          }
          return {
            time: cols[0] || '—',
            sub: cols[1] || '机位',
            body: cols[2] || '',
            meta: cols[3] ? '声音 / 字幕：' + cols[3] : ''
          }
        })
      }
    }

    const timedLines = lines.filter(l => /^[-*]?\s*(\d+(?:\.\d+)?\s*[–\-~]\s*\d+(?:\.\d+)?\s*(?:s|秒)?|\u62cd\s*\d+)/i.test(l.trim()))
    if (timedLines.length >= 2) {
      return {
        kind: 'storyboard',
        beats: timedLines.map((l, i) => {
          const m = l.trim().match(/^[-*]?\s*(\d+(?:\.\d+)?\s*[–\-~]\s*\d+(?:\.\d+)?\s*(?:s|秒)?|\u62cd\s*\d+)[:：\s|]*(.*)$/i)
          return { time: m?.[1] || `拍 ${i + 1}`, sub: '分镜节点', body: m?.[2] || l.trim(), meta: '' }
        })
      }
    }

    const briefM = text.match(/-\s*产品简报\s+([^\n]+)/)
    const durM = text.match(/-\s*目标时长\s+([^\n]+)/)
    const elemM = text.match(/-\s*必现品牌元素\s+([^\n]+)/)
    const memeLines = lines.filter(l => /^\s*-\s*(主梗|辅梗)\s+/.test(l))
    const graftLines = lines.filter(l => /^[123]\.\s+/.test(l.trim()))
    const deliverLine = lines.find(l => l.includes('直接输出 9:16 分镜表'))

    if (briefM || memeLines.length) {
      const durText = durM ? durM[1].trim() : `${state.convert.duration || 15} 秒`
      const durNum = Number((durText.match(/\d+/) || [])[0]) || 15
      const minMainSec = Number((durNum * 0.6).toFixed(1))
      const beats = []
      if (durM || briefM) {
        beats.push({
          time: durText,
          sub: '简报与目标窗口',
          body: briefM ? briefM[1].trim() : '—',
          meta: elemM ? '必现元素：' + elemM[1].trim() : ''
        })
      }
      memeLines.forEach((ml, i) => {
        const clean = ml.trim().replace(/^-\s*/, '')
        const parts = clean.split('｜').map(x => x.trim())
        const roleHead = parts[0] || ''
        const isMain = roleHead.startsWith('主梗')
        beats.push({
          time: isMain ? `主梗轨 · ≥${minMainSec}s` : `辅梗轨 0${i}`,
          sub: `${parts[2] || '已选梗'}${isMain ? '（≥60%）' : ''}`,
          body: `${roleHead.replace(/^(主梗|辅梗)\s*/, '')} — ${parts[3] || ''}`,
          meta: `产品嫁接：${parts[4] || '—'} ｜ 状态：${parts[6] || '—'} ｜ 风险：${parts[5] || '—'}`,
          ice: !isMain
        })
      })
      if (graftLines.length) {
        beats.push({
          time: '嫁接法则',
          sub: '换主体 / 场景 / 因果',
          body: graftLines.join('　'),
          meta: '保留一眼可辨动作节奏，删掉梗仍能认出产品'
        })
      }
      if (deliverLine) {
        beats.push({
          time: `0–${durNum}s 交付`,
          sub: '9:16 分镜表要求',
          body: deliverLine.trim(),
          meta: `按 ${durNum} 秒比例伸缩排布，表后附主梗有效秒数占比（≥60%）、品牌露出时点与待核权项`,
          ice: true
        })
      }
      return { kind: 'blueprint', beats }
    }
    return null
  }

  let scriptPollTimer = null
  let scriptSelection = 0
  const feedbackDrafts = new Map()

  let memoryRequest = 0
  async function refreshScriptMemory() {
    const c = state.convert
    const model = c.model
    const request = ++memoryRequest
    if (!model) return
    try {
      const memory = await api('script/memory?model=' + encodeURIComponent(model))
      if (request === memoryRequest && c.model === model) c.memory = memory
    } catch {}
  }

  function stopScriptPolling() {
    if (scriptPollTimer) { clearInterval(scriptPollTimer); scriptPollTimer = null }
  }

  function clearConvertResult() {
    ++scriptSelection
    state.convert.resultText = ''
    state.convert.job = null
    state.convert.feedback = { rating: '', comment: '', submitting: false }
    stopScriptPolling()
    if (state.convert.downloadUrl) {
      try { URL.revokeObjectURL(state.convert.downloadUrl) } catch {}
      state.convert.downloadUrl = null
    }
  }

  function setConvertResult(text) {
    const c = state.convert
    if (c.downloadUrl) { try { URL.revokeObjectURL(c.downloadUrl) } catch {} }
    c.resultText = text || ''
    c.downloadUrl = c.resultText ? URL.createObjectURL(new Blob([c.resultText], { type: 'text/markdown' })) : null
  }

  function applyScriptJob(job) {
    const c = state.convert
    stopScriptPolling()
    if (!feedbackDrafts.has(job.id)) feedbackDrafts.set(job.id, { rating: '', comment: '', submitting: false, edits: 0 })
    c.feedback = feedbackDrafts.get(job.id)
    c.job = job || null
    if (job && job.state === 'done') {
      setConvertResult(job.result || '')
      const names = job.names || []
      state.recentScript = {
        createdAt: new Date(job.createdAt).toLocaleString(),
        duration: job.duration,
        names,
        mainName: job.mainName || names[0],
        excerpt: (job.result || '').replace(/\s+/g, ' ').slice(0, 140) + '…',
        jobId: job.id,
        model: job.modelLabel
      }
      saveSession('library_recent_script', state.recentScript)
    } else {
      setConvertResult('')
    }
  }

  function startScriptPolling(id) {
    stopScriptPolling()
    const timer = scriptPollTimer = setInterval(async () => {
      try {
        const job = await api('script/job?id=' + encodeURIComponent(id))
        const prev = state.convert.job
        if (timer !== scriptPollTimer || prev?.id !== id || job.id !== id) return
        if (job.state === 'running') {
          state.convert.job = job
          const el = $('#script-run-elapsed')
          if (el) el.textContent = String(job.elapsedSec ?? '')
          return
        }
        applyScriptJob(job)
        if (state.tab === 'convert') renderCurrentView()
        if (job.state === 'done') toast('脚本已生成（' + (job.modelLabel || '') + '）')
        else toast('脚本生成失败：' + (job.error || '未知错误').slice(0, 120), 'error')
        try { state.convert.jobs = await api('script/jobs') } catch {}
        if (state.convert.job === job && state.tab === 'convert') renderCurrentView()
      } catch (e) {  }
    }, 3000)
  }

  async function ensureScriptMeta() {
    const c = state.convert
    const selection = scriptSelection
    try {
      if (!c.models.length) {
        c.models = window.controllerOptions(await api('script/models')).filter(m => m.available !== false && roleReady(m.id))
        if (!c.models.some(x => x.id === c.model)) c.model = c.models[0]?.id || ''
      }
      await refreshScriptMemory()
      c.jobs = await api('script/jobs')
      if (selection !== scriptSelection) return
      if (c.job && c.job.state === 'running') { startScriptPolling(c.job.id); return }
      if (!c.job && c.jobs[0]) {
        const id = c.jobs[0].id
        const job = await api('script/job?id=' + encodeURIComponent(id))
        if (selection !== scriptSelection || c.job || job.id !== id) return
        applyScriptJob(job)
        if (job.state === 'running') startScriptPolling(job.id)
      }
    } catch (e) { console.warn('[script]', e) }
  }

  function renderScriptMarkdown(md) {
    const inline = s => esc(s)
      .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
    const lines = String(md).replace(/\r\n/g, '\n').split('\n')
    const out = []
    let i = 0
    const isTableSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l)
    while (i < lines.length) {
      const line = lines[i]
      if (/^```/.test(line)) {
        const buf = []
        i++
        while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++ }
        i++
        out.push('<pre class="script-pre">' + esc(buf.join('\n')) + '</pre>')
        continue
      }
      if (/^\s*$/.test(line)) { i++; continue }
      const h = line.match(/^(#{1,6})\s+(.*)$/)
      if (h) {
        const lv = Math.min(4, h[1].length)
        out.push(`<h${lv} class="script-h">${inline(h[2])}</h${lv}>`)
        i++
        continue
      }
      if (/^\s*\|/.test(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const cells = r => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
        const head = cells(line)
        i += 2
        const rows = []
        while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(cells(lines[i])); i++ }
        out.push('<div class="script-table-wrap"><table class="script-table"><thead><tr>' + head.map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>' + head.map((_, ci) => `<td>${inline(r[ci] ?? '')}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>')
        continue
      }
      if (/^\s*[-*]\s+/.test(line)) {
        const items = []
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*[-*]\s+/, '')); i++ }
        out.push('<ul class="script-ul">' + items.map(x => `<li>${inline(x)}</li>`).join('') + '</ul>')
        continue
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = []
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+[.)]\s+/, '')); i++ }
        out.push('<ol class="script-ol">' + items.map(x => `<li>${inline(x)}</li>`).join('') + '</ol>')
        continue
      }
      const para = []
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6}\s|```|\s*\||\s*[-*]\s+|\s*\d+[.)]\s+)/.test(lines[i])) { para.push(lines[i]); i++ }
      out.push('<p class="script-p">' + para.map(inline).join('<br>') + '</p>')
    }
    return out.join('')
  }

  function renderConvert() {
    const c = state.convert
    const job = c.job
    const running = Boolean(job && job.state === 'running')
    const failed = Boolean(job && job.state === 'failed')
    const modelInfo = c.models.find(m => m.id === c.model) || null
    const modelMem = (c.memory && c.memory.model === c.model) ? c.memory : null
    const pickedHtml = state.chosen.length
      ? state.chosen.map((id, i) => {
          const m = state.memes.find(x => x.id === id)
          if (!m) return ''
          return `
            <div class="picked-card ${i === 0 ? 'is-main' : ''}">
              <div style="min-width:0">
                <div class="inline-flex" style="margin-bottom:4px">
                  <span class="badge ${i === 0 ? 'lime' : 'ice'}">${i === 0 ? '主梗' : '辅梗 ' + i}</span>
                  <span class="badge">${esc(m.category)}</span>
                  <span class="badge ${gradeClass(gradeOf(m))}">${esc(gradeOf(m))}</span>
                </div>
                <div style="font-weight:600">${esc(m.name)}</div>
                <div style="font-size:12px;color:var(--text-dim)">${esc(m.signature)}</div>
              </div>
              <div class="inline-flex">
                ${i > 0 ? `<button class="btn-outline btn-sm" data-main="${esc(id)}">设为主</button>` : ''}
                <button class="btn-danger btn-sm" data-remove="${esc(id)}">移除</button>
              </div>
            </div>
          `
        }).join('')
      : `
        <div class="empty-state" style="padding:20px 16px">
          <h4>当前组合为空</h4>
          <p style="font-size:12.5px">1 条主梗 + 不限条数辅梗，同类别可多选、可跨类。选好后把工单交给模型原创写脚本。</p>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px">
            <button class="btn-primary btn-sm" type="button" data-jump="cat:舞蹈动作类">去选舞蹈梗</button>
            <button class="btn-outline btn-sm" type="button" data-jump="cat:形象类">去选形象梗</button>
            <button class="btn-outline btn-sm" type="button" data-jump="cat:剧情类">去选剧情梗</button>
          </div>
        </div>
      `

    const draftListHtml = state.lineDrafts.length
      ? `<div class="draft-chip-list">
          ${state.lineDrafts.map((d, i) => `
            <div class="draft-line-item">
              <div style="min-width:0">
                <div style="font-weight:600;color:var(--text)">${esc(d.text)}</div>
                <div style="font-size:11.5px;color:var(--text-dim)">字幕位：${esc(d.position)}</div>
              </div>
              <button class="btn-outline btn-sm" type="button" data-del-draft="${i}">移除</button>
            </div>
          `).join('')}
        </div>
        <div class="dur-hint" style="margin-top:8px">这些草稿会作为「备选台词」随工单一起交给模型，用不用、怎么改由模型决定。</div>`
      : `<div style="font-size:12.5px;color:var(--text-muted);padding:6px 0">暂无台词草稿。可从「台词/口癖类」一键添加，或在下方快速录入（可选）。</div>`

    let rightBody = ''
    if (running) {
      rightBody = `
        <div class="empty-state" style="padding:46px 24px">
          <h4>模型正在写脚本…</h4>
          <p>${esc(job.modelLabel || '所选模型')} 正在读 ${esc(job.duration)} 秒工单和 ${(job.names || []).length} 条梗，原创编写分镜脚本；一般需要 1–3 分钟。</p>
          <p class="mono" style="color:var(--lime);font-size:13px">已用时 <span id="script-run-elapsed">${esc(job.elapsedSec ?? 0)}</span> 秒 · 完成后自动刷新</p>
          <p class="mono" style="font-size:11.5px;color:var(--text-muted)">job ${esc(job.id)}</p>
        </div>`
    } else if (!c.resultText) {
      rightBody = `
        <div class="empty-state" style="padding:46px 24px">
          <h4>${failed ? '这次生成失败了' : '等待提交给模型'}</h4>
          <p>${failed ? esc(job.error || '未知错误') : '左侧选好梗、确认简报 / 时长 / 模型后，点「交给模型生成脚本」。所选模型将根据素材和简报生成脚本。'}</p>
          ${failed ? `<p class="mono" style="font-size:11.5px;color:var(--text-dim)">job ${esc(job.id)} · ${esc(job.modelLabel || '')}</p>` : ''}
        </div>`
    } else if (c.viewMode === 'raw') {
      rightBody = `<textarea class="raw-output" id="output" readonly>${esc(c.resultText)}</textarea>`
    } else {
      rightBody = `<div class="script-result">${renderScriptMarkdown(c.resultText)}</div><textarea id="output" hidden readonly>${esc(c.resultText)}</textarea>`
    }

    const fb = c.feedback || { rating: '', comment: '', submitting: false }
    const jobFb = Array.isArray(job?.feedback) ? job.feedback : []
    const ratingLabels = { good: '满意', ok: '一般', bad: '不满意' }
    const feedbackHtml = (job && job.state === 'done' && c.resultText) ? `
      <div class="feedback-box" id="feedback-box">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
          <h4 class="serif" style="margin:0;font-size:16px">给这个模型提意见</h4>
          <span class="mono" style="font-size:11px;color:var(--text-muted)">→ 写入「${esc(job.modelLabel || '该模型')}」的长期记忆</span>
        </div>
        <p class="dur-hint" style="margin:6px 0 10px">按模型留档。新稿只参考同片型、梗有交集的近期意见，每稿取最新一条。写清哪一镜要改、什么要保留，比只打分更有用。</p>
        <div class="fb-rating-row" role="group" aria-label="脚本评价">
          ${['good', 'ok', 'bad'].map(r => `<button type="button" class="fb-rating${fb.rating === r ? ' active' : ''}" data-fb-rating="${r}">${ratingLabels[r]}</button>`).join('')}
        </div>
        <textarea class="textarea" id="fb-comment" placeholder="例如：第 3 镜节奏太拖；想要更抽象一点；关键道具应更早出现；这个梗用得尬……" style="min-height:74px;margin-top:8px">${esc(fb.comment)}</textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap">
          <span class="dur-hint">不选评价也可以只写意见；提交后立即记入该模型的记忆文件。</span>
          <button class="btn-primary btn-sm" type="button" id="btn-submit-feedback" data-feedback-job="${esc(job.id)}" ${fb.submitting ? 'disabled' : ''}>${fb.submitting ? '提交中…' : '提交意见 →'}</button>
        </div>
        ${jobFb.length ? `<div class="fb-history">
          <span class="mono" style="font-size:11px;color:var(--text-dim)">这个脚本已收到的意见（${jobFb.length}）</span>
          ${jobFb.map(x => `<div class="fb-item"><span class="fb-tag">${esc(x.ratingLabel || '意见')}</span><span>${esc(x.comment || '（只给了评价，没写文字）')}</span><span class="mono fb-time">${esc(fmtLocal(x.createdAt))}</span></div>`).join('')}
        </div>` : ''}
      </div>` : ''

    const jobsHtml = c.jobs && c.jobs.length
      ? `<div class="handoff-box" style="margin-top:16px">
          <span class="mono" style="font-size:11px;color:var(--lime);letter-spacing:0.1em">RECENT JOBS · 最近生成</span>
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">
            ${c.jobs.slice(0, 6).map(j => `
              <button class="btn-outline btn-sm" style="justify-content:space-between;text-align:left" type="button" data-script-job="${esc(j.id)}">
                <span>${esc((j.names || []).join(' + ') || j.id)} · ${esc(j.duration)}s · ${esc(j.modelLabel || '')}</span>
                <span class="mono">${j.state === 'done' ? '✓ 完成' : j.state === 'running' ? '… 生成中' : '✗ 失败'} · ${esc(fmtLocal(j.createdAt))}</span>
              </button>
            `).join('')}
          </div>
        </div>`
      : ''

    return `
      <section class="hero-plate hero-overview" style="padding:22px 26px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap">
          <div>
            <div class="kicker"><span class="kicker-dot"></span>LIBRARY 10 · SCRIPT CONVERSION STUDIO</div>
            <h1 class="hero-title" style="font-size:30px">脚本转化工作室</h1>
            <p class="hero-lead">选梗、写简报，选择已配置的模型生成分镜脚本。</p>
          </div>
        </div>
      </section>

      <div class="convert-split">
        <div style="display:flex;flex-direction:column;gap:16px">
          <div class="panel" style="padding:20px 22px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px;flex-wrap:wrap">
              <h3 class="serif" style="margin:0;font-size:18px">1. 已选梗组合</h3>
              <div class="inline-flex" style="gap:10px;align-items:center">
                <span class="mono" style="font-size:12px;color:var(--lime)">${state.chosen.length} 条（1 主不限辅 · 同类可多选）</span>
                ${thinking.render('auto', 'writer')}
                <button class="btn-outline btn-sm" type="button" id="btn-auto-pick" ${!roleReady('writer') || c.autoPickRunning || running ? 'disabled' : ''}>${c.autoPickRunning ? 'AI 选梗中…' : '✨ AI 自动选梗'}</button>
              </div>
            </div>
            ${pickedHtml}
            ${c.autoPick ? `<div class="pick-reason" style="margin-top:10px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font-size:12.5px;color:var(--text-dim);line-height:1.7"><b style="color:var(--lime)">AI 选梗思路</b>：${esc(c.autoPick.combination || '')}${c.autoPick.reason ? ' — ' + esc(c.autoPick.reason) : ''}</div>` : ''}
            <div class="dur-hint" style="margin-top:10px">自动选梗需要配置创作主控。也可从分类中手动选择主梗与辅梗。</div>
          </div>

          <div class="panel" style="padding:20px 22px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <h3 class="serif" style="margin:0;font-size:18px">2. 台词草稿区</h3>
              <button class="btn-outline btn-sm" data-jump="cat:台词/口癖类">从台词类挑选</button>
            </div>
            ${draftListHtml}
            <form id="manual-draft-form" style="display:flex;gap:8px;margin-top:10px">
              <input class="input" name="line" style="flex:1" placeholder="手动补充一句备选台词…">
              <button class="btn-outline btn-sm" type="submit">添加</button>
            </form>
          </div>

          <div class="panel" style="padding:20px 22px">
            <h3 class="serif" style="margin:0 0 12px;font-size:18px">3. 交给模型</h3>
            <form id="convert-form">
              <div class="form-field">
                <label><span>片型模式（story 剧情型 / showcase 动作卡点展示型）</span><span class="mono">SCRIPT STYLE</span></label>
                <div class="tendency-chips" role="group" aria-label="片型选择">
                  <button type="button" class="tendency-chip${(c.style || 'story') === 'story' ? ' active' : ''}" data-script-style="story">剧情型（story · 默认）</button>
                  <button type="button" class="tendency-chip${c.style === 'showcase' ? ' active' : ''}" data-script-style="showcase">动作卡点展示型（showcase · 纯动作+原曲无对白）</button>
                </div>
                <div class="dur-hint" style="margin-top:6px">${c.style === 'showcase' ? '按填写的目标时长排 9:16 卡点。自动只选一个有本地参考的主梗，无对白，优先原曲。' : '剧情型：带情节冲突/反转故事线；动作类主梗仍会强注入动作参考与原版配乐优先级。'}</div>
              </div>
              <div class="form-field">
                <label for="conv-brief">项目简报</label>
                <textarea class="textarea" id="conv-brief" name="brief" placeholder="填写项目目标、受众和画面要求" required>${esc(c.brief)}</textarea>
              </div>
              <div class="form-field">
                <label for="conv-dur"><span>目标时长（预设或自定义 3–300 秒）</span><span class="mono">DEFAULT 15s</span></label>
                <div class="dur-picker">
                  <div class="dur-presets" role="group" aria-label="目标时长预设">
                    ${DURATION_PRESETS.map(sec => `<button class="dur-preset-btn${Number(c.duration) === sec ? ' active' : ''}" type="button" data-dur-preset="${sec}">${sec} 秒</button>`).join('')}
                  </div>
                  <div class="dur-custom-row">
                    <input class="input" id="conv-dur" name="duration" type="number" min="3" max="300" step="1" required value="${esc(c.duration)}">
                    <span class="mono" style="font-size:12.5px;color:var(--text-dim)">秒</span>
                    <span class="dur-hint">自定义整数 3–300 秒（默认 15s）</span>
                  </div>
                </div>
              </div>
              <div class="form-field">
                <label for="conv-elem"><span>必现元素</span><span class="mono">ELEMENTS + FIGURES</span></label>
                <input class="input" id="conv-elem" name="elements" placeholder="输入必须出现的元素" required value="${esc(c.elements)}">
                ${(() => {
                  const enabledFigs = (state.figures || []).filter(f => f.enabled !== false)
                  if (!enabledFigs.length) return ''
                  const sel = new Set(c.figureIds || [])
                  return `<div class="fig-picker-box">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                      <span class="mono" style="font-size:11px;color:var(--ice)">从常用形象选择（点名并加入必现元素 · AI 工单会自动带入全部 ${enabledFigs.length} 个已启用形象）</span>
                      ${sel.size ? `<span class="badge lime">已点名 ${sel.size} 项</span>` : `<button type="button" class="btn-outline btn-sm" data-jump="figures">管理形象库 →</button>`}
                    </div>
                    <div class="fig-picker-strip">
                      ${enabledFigs.map(f => {
                        const on = sel.has(f.id)
                        return `<button type="button" class="fig-pick-chip${on ? ' active' : ''}" data-conv-fig="${esc(f.id)}" title="${esc(f.summary || f.name)}">
                          ${f.coverUrl ? `<img src="${esc(f.coverUrl)}" alt="">` : ''}
                          <span>${esc(f.name)}</span>
                          <span class="mono" style="font-size:10px;opacity:0.75">${esc(f.kindLabel || FIGURE_KIND_MAP[f.kind] || f.kind)}</span>
                        </button>`
                      }).join('')}
                    </div>
                  </div>`
                })()}
              </div>
              <div class="form-field">
                <label for="conv-extra">创意方向 / 补充要求（可选）</label>
                <textarea class="textarea" id="conv-extra" name="extra" style="min-height:70px" placeholder="比如：想要伪纪录片感、结尾要抽象……">${esc(c.extra)}</textarea>
              </div>
              <div class="form-field">
                <label><span>脚本倾向（可多选，硬约束注入生成提示词）</span><span class="mono">STYLE BIAS</span></label>
                <div class="tendency-chips" role="group" aria-label="脚本倾向标签">
                  ${TENDENCY_PRESETS.map(t => `<button type="button" class="tendency-chip${c.tendency.includes(t) ? ' active' : ''}" data-tendency="${esc(t)}">${esc(t)}</button>`).join('')}
                </div>
                <input class="input" id="conv-tendency-extra" name="tendencyExtra" style="margin-top:8px" placeholder="补充倾向描述（可选），比如：更荒诞、结尾突然收住、多用第一人称……" value="${esc(c.tendencyExtra)}">
              </div>
              <div class="form-field">
                <label for="conv-model">交给哪个模型写脚本</label>
                <div class="model-grid" id="conv-model" role="radiogroup" aria-label="选择脚本生成模型">
                  ${c.models.length
                    ? c.models.map(m => `<label class="model-opt${m.id === c.model ? ' active' : ''}" title="${esc(m.desc || '')}">
                        <input type="radio" name="model" value="${esc(m.id)}" ${m.id === c.model ? 'checked' : ''}>
                        <span class="model-opt-txt"><b>${esc(m.label || m.id)}</b><small>${esc(m.vendor || '')}</small></span>
                      </label>`).join('')
                    : '<a class="ext-link" href="/setup">配置脚本模型 →</a>'}
                </div>
                <div class="dur-hint" style="margin-top:6px">${modelInfo ? esc(modelInfo.desc || '') : ''}</div>
                <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:9px">${thinking.render('script', c.model)}<span class="dur-hint">只在本页生效，刷新恢复默认</span></div>
                ${modelMem ? `<details style="margin-top:8px">
                  <summary class="mono" style="font-size:11.5px;color:var(--text-dim);cursor:pointer">该模型的长期记忆（${Number(modelMem.entries) || 0} 条反馈）${(Number(modelMem.entries) || 0) ? ' · 点开查看' : ' · 暂无'}</summary>
                  <pre class="fb-memory-pre">${esc(modelMem.text || '（还没有反馈。生成一条脚本后，在右侧「给这个模型提意见」写下的意见会长期记在这里，新稿按片型与梗检索，纯评分只留档。）')}</pre>
                </details>` : ''}
              </div>
              <button class="btn-primary" style="width:100%" type="submit" ${!c.model || !roleReady(c.model) || (!state.chosen.length && !roleReady('writer')) || running || c.autoPickRunning ? 'disabled' : ''}>${!c.model ? '请先配置脚本模型' : running ? '模型生成中…' : state.chosen.length === 0 ? 'AI 自动选梗并生成脚本 →' : '交给模型生成脚本 →'}</button>
              <div class="dur-hint" style="margin-top:8px">提交后可在任务记录中查看生成进度与结果。</div>
            </form>
          </div>
        </div>

        <div class="panel" style="padding:22px 24px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div>
              <h3 class="serif" style="margin:0;font-size:20px">模型生成的脚本</h3>
              <span class="mono" style="font-size:11px;color:var(--text-muted)">MODEL WRITTEN${job ? ' · ' + esc(job.modelLabel || '') + ' · ' + esc(job.duration) + 's' : ''}</span>
            </div>
            <div class="seg-tabs">
              <button class="seg-btn${c.viewMode === 'timeline' ? ' active' : ''}" type="button" data-conv-view="timeline">渲染阅读</button>
              <button class="seg-btn${c.viewMode === 'raw' ? ' active' : ''}" type="button" data-conv-view="raw">原始 Markdown</button>
            </div>
          </div>

          ${c.resultText ? `
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
              <button class="btn-primary btn-sm" type="button" id="btn-copy-output">复制脚本</button>
              <a class="btn-outline btn-sm" id="btn-download-md" href="${esc(c.downloadUrl || '#')}" download="${esc(((job && job.mainName) || '分镜脚本') + '-' + ((job && job.duration) || c.duration) + 's-脚本.md')}">下载 .md</a>
              ${job ? `<button class="btn-primary btn-sm" type="button" id="btn-to-studio">→ 送入制作台</button>` : ''}
            </div>
          ` : ''}

          ${rightBody}
          ${feedbackHtml}
          ${jobsHtml}
        </div>
      </div>
    `
  }

  function renderFigures() {
    const ui = state.figuresUi
    const allItems = state.figures || []
    const q = String(ui.q || '').trim().toLowerCase()
    const filtered = allItems.filter(f => {
      if (ui.kind !== 'all' && f.kind !== ui.kind) return false
      if (!q) return true
      const hay = [f.name, f.summary, f.visual, f.usage, f.taboos, ...(f.tags || [])].join(' ').toLowerCase()
      return hay.includes(q)
    })
    const enabledCount = allItems.filter(f => f.enabled !== false).length
    const kindCount = id => id === 'all' ? allItems.length : allItems.filter(f => f.kind === id).length

    return `
      <section class="hero-plate hero-overview" style="padding:22px 26px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap">
          <div>
            <div class="kicker"><span class="kicker-dot"></span>GLOBAL ASSETS · 常用形象库</div>
            <h1 class="hero-title" style="font-size:30px">常用形象库</h1>
            <p class="hero-lead">沉淀游戏角色、常驻真人、品牌 LOGO、核心道具与常用场景。AI 写脚本时自动读取已启用形象的外观锁与禁忌；制作台画面设计可直接挂载参考图。</p>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
            <span class="badge lime">共 ${allItems.length} 条 · 已启用 ${enabledCount} 条</span>
            <button class="btn-primary" type="button" id="btn-fig-new">＋ 新增形象</button>
          </div>
        </div>
      </section>

      <div class="panel" style="padding:18px 20px">
        <div class="fig-toolbar">
          <div class="fig-kind-tabs" role="tablist">
            ${FIGURE_KINDS.map(k => `<button type="button" class="fig-kind-btn${ui.kind === k.id ? ' active' : ''}" data-fig-kind="${esc(k.id)}">${esc(k.label)} <span class="mono" style="opacity:0.75">${kindCount(k.id)}</span></button>`).join('')}
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex:1;max-width:340px">
            <input class="input" id="fig-search" type="search" placeholder="搜索名称、外观、标签、禁忌…" value="${esc(ui.q)}" style="width:100%">
          </div>
        </div>

        ${filtered.length ? `
          <div class="fig-grid">
            ${filtered.map(f => `
              <button type="button" class="fig-card${f.enabled === false ? ' is-disabled' : ''}" data-fig-open="${esc(f.id)}">
                <div class="fig-cover">
                  ${f.coverUrl
                    ? `<img src="${esc(f.coverUrl)}" alt="${esc(f.name)}" loading="lazy">`
                    : `<span class="fig-cover-empty mono">NO COVER</span>`
                  }
                  <div class="fig-cover-badges">
                    <span class="badge ice">${esc(f.kindLabel || FIGURE_KIND_MAP[f.kind] || f.kind)}</span>
                    <span class="badge ${f.enabled === false ? '' : 'lime'}">${f.enabled === false ? '已停用' : '启用中'}</span>
                  </div>
                </div>
                <div class="fig-card-body">
                  <div class="fig-card-title">
                    <span>${esc(f.name)}</span>
                    <span class="mono" style="font-size:11px;color:var(--text-muted)">${(f.refs || []).length} 图</span>
                  </div>
                  <div class="fig-card-summary">${esc(f.summary || f.visual || '—')}</div>
                  <div class="fig-card-tags">
                    ${(f.tags || []).slice(0, 4).map(t => `<span class="badge">${esc(t)}</span>`).join('')}
                  </div>
                </div>
              </button>
            `).join('')}
          </div>
        ` : `
          <div class="empty-state" style="padding:36px 20px">
            <h4>没有匹配的常用形象</h4>
            <p>可切换类别筛选、清空搜索词，或点击右上角「＋ 新增形象」。</p>
          </div>
        `}
      </div>
    `
  }

  function openFigureDrawer(id) {
    const f = (state.figures || []).find(x => x.id === id)
    if (!f) return
    state.drawerMemeId = null
    state.drawerEditing = false
    state.figuresUi.drawerId = id
    state.figuresUi.creating = false
    state.figuresUi.deleteConfirmId = ''
    renderFigureDrawer()
    $('#drawer-backdrop').hidden = false
    $('#detail-drawer').classList.add('open')
    $('#detail-drawer').setAttribute('aria-hidden', 'false')
  }

  function openNewFigureDrawer() {
    state.drawerMemeId = null
    state.drawerEditing = false
    state.figuresUi.drawerId = null
    state.figuresUi.creating = true
    state.figuresUi.deleteConfirmId = ''
    renderFigureDrawer()
    $('#drawer-backdrop').hidden = false
    $('#detail-drawer').classList.add('open')
    $('#detail-drawer').setAttribute('aria-hidden', 'false')
  }

  function renderFigureDrawer() {
    const ui = state.figuresUi
    const isNew = ui.creating
    const f = isNew
      ? { id: '', name: '', kind: 'character', tags: [], summary: '', visual: '', usage: '', taboos: '', refs: [], enabled: true }
      : (state.figures || []).find(x => x.id === ui.drawerId)
    if (!f) { closeDrawer(); return }

    $('#drawer-kicker').textContent = isNew ? 'NEW FIGURE · 新增常用形象' : `FIGURE · ${f.kindLabel || FIGURE_KIND_MAP[f.kind] || f.kind} · ${f.id}`
    $('#drawer-title').textContent = isNew ? '新增常用形象' : f.name

    const refsHtml = !isNew ? `
      <section class="panel" style="padding:14px 16px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
          <span class="mono" style="font-size:11px;color:var(--ice)">REFERENCE IMAGES · 参考图（${(f.refs || []).length} 张）</span>
          <span class="mono" style="font-size:11px;color:var(--text-muted)">第 1 张为封面图</span>
        </div>
        ${(f.refs || []).length ? `
          <div class="fig-ref-list" id="fig-ref-list">
            ${(f.refs || []).map((r, idx) => `
              <div class="fig-ref-item" data-fig-ref-row="${esc(r.id)}">
                <a class="fig-ref-thumb" href="${esc(r.url)}" target="_blank" rel="noreferrer" title="点击查看原图">
                  <img src="${esc(r.url)}" alt="${esc(r.label)}">
                </a>
                <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
                  <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                    ${idx === 0 ? `<span class="badge lime">封面</span>` : `<button type="button" class="btn-outline btn-sm" data-fig-set-cover="${esc(r.id)}">设为封面</button>`}
                    <button type="button" class="btn-danger btn-sm" data-fig-del-ref="${esc(r.id)}">删图</button>
                    <span class="mono" style="font-size:10.5px;color:var(--text-muted);margin-left:auto">${esc(r.id)}</span>
                  </div>
                  <input class="input" data-fig-ref-label="${esc(r.id)}" value="${esc(r.label || '')}" placeholder="标注说明（如：素描参考·投喂用）" style="font-size:12px;padding:5px 8px">
                  <input class="input" data-fig-ref-role="${esc(r.id)}" value="${esc(r.role || '')}" placeholder="用途角色（如：投喂参考图 / 三视图）" style="font-size:12px;padding:5px 8px">
                </div>
              </div>
            `).join('')}
          </div>
          <div style="margin-top:10px;display:flex;justify-content:flex-end">
            <button type="button" class="btn-outline btn-sm" id="btn-fig-save-refs">保存参考图标注</button>
          </div>
        ` : `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px">暂无参考图，可在下方上传本地图片。</div>`}

        <form id="fig-upload-form" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:8px">
          <div class="mono" style="font-size:11px;color:var(--lime)">＋ 上传本地参考图（写入 data/figures/${esc(f.id)}/）</div>
          <input class="input" type="file" name="file" accept="image/*" required style="font-size:12px">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <input class="input" name="label" placeholder="图片说明（如：正面立绘）" value="">
            <input class="input" name="role" placeholder="用途（如：参考图 / 投喂图）" value="参考图">
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-dim);cursor:pointer">
              <input type="checkbox" name="setCover"> 设为封面图
            </label>
            <button type="submit" class="btn-primary btn-sm" ${ui.uploading ? 'disabled' : ''}>${ui.uploading ? '上传中…' : '上传图片'}</button>
          </div>
        </form>
      </section>
    ` : ''

    const deleteHtml = !isNew ? `
      <div class="delete-zone">
        <div class="delete-zone-head">
          <span class="mono">DANGER ZONE</span>
          <h4>删除常用形象</h4>
        </div>
        <p class="delete-zone-hint">删除后该形象不再注入 AI 写脚本工单。</p>
        ${ui.deleteConfirmId === f.id
          ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
               <button type="button" class="btn-danger btn-sm" id="btn-fig-delete-confirm">确认永久删除「${esc(f.name)}」</button>
               <button type="button" class="btn-outline btn-sm" id="btn-fig-delete-cancel">取消</button>
             </div>`
          : `<button type="button" class="btn-danger btn-sm" id="btn-fig-delete-arm">删除该形象…</button>`
        }
      </div>
    ` : ''

    $('#drawer-body').innerHTML = `
      <form id="fig-edit-form" class="panel" style="padding:16px">
        <div style="display:grid;grid-template-columns:1fr 140px;gap:10px">
          <div class="form-field">
            <label>名称（name）*</label>
            <input class="input" name="name" required value="${esc(f.name)}" placeholder="角色或道具名称">
          </div>
          <div class="form-field">
            <label>类别（kind）*</label>
            <select class="input" name="kind">
              <option value="character"${f.kind === 'character' ? ' selected' : ''}>角色 (character)</option>
              <option value="logo"${f.kind === 'logo' ? ' selected' : ''}>LOGO (logo)</option>
              <option value="prop"${f.kind === 'prop' ? ' selected' : ''}>道具 (prop)</option>
              <option value="scene"${f.kind === 'scene' ? ' selected' : ''}>场景 (scene)</option>
            </select>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr auto;gap:10px;align-items:end">
          <div class="form-field">
            <label>标签（逗号分隔）</label>
            <input class="input" name="tags" value="${esc((f.tags || []).join('、'))}" placeholder="项目、道具、场景">
          </div>
          <div class="form-field" style="padding-bottom:6px">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
              <input type="checkbox" name="enabled" ${f.enabled !== false ? 'checked' : ''}> 启用（注入 AI 脚本）
            </label>
          </div>
        </div>
        <div class="form-field">
          <label>一句话简介（summary）</label>
          <input class="input" name="summary" value="${esc(f.summary)}" placeholder="一句话概括角色/道具定位">
        </div>
        <div class="form-field">
          <label>外观锁（visual：颜色、材质、造型、比例、必现细节）</label>
          <textarea class="textarea" name="visual" style="min-height:84px" placeholder="严格按真实参考图描写外观细节…">${esc(f.visual)}</textarea>
        </div>
        <div class="form-field">
          <label>脚本用法（usage：适合放哪、和谁搭配、什么节奏出现）</label>
          <textarea class="textarea" name="usage" style="min-height:68px" placeholder="在短剧脚本里怎么用效果最好…">${esc(f.usage)}</textarea>
        </div>
        <div class="form-field">
          <label>禁忌 / 雷点（taboos：避免望文生义或越界）</label>
          <textarea class="textarea" name="taboos" style="min-height:68px" placeholder="写清楚不能碰的设定或投喂限制…">${esc(f.taboos)}</textarea>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="submit" class="btn-primary btn-sm">${isNew ? '创建形象并继续传图 →' : '保存修改'}</button>
        </div>
      </form>
      ${refsHtml}
      ${deleteHtml}
    `
  }

  function openDrawer(id) {
    const m = state.memes.find(x => x.id === id)
    if (!m) return
    state.figuresUi.drawerId = null
    state.figuresUi.creating = false
    state.drawerMemeId = id
    state.drawerEditing = false
    renderDrawer()
    $('#drawer-backdrop').hidden = false
    $('#detail-drawer').classList.add('open')
    $('#detail-drawer').setAttribute('aria-hidden', 'false')
  }

  function closeDrawer() {
    state.drawerMemeId = null
    state.drawerEditing = false
    state.figuresUi.drawerId = null
    state.figuresUi.creating = false
    state.figuresUi.deleteConfirmId = ''
    $('#detail-drawer').classList.remove('open')
    $('#detail-drawer').setAttribute('aria-hidden', 'true')
    $('#drawer-backdrop').hidden = true
  }

  function renderDrawerMotionAudio(m) {
    const mo = m && m.motion && typeof m.motion === 'object' ? m.motion : null
    const au = m && m.audio && typeof m.audio === 'object' ? m.audio : null
    const anchor = m && m.anchor ? String(m.anchor) : ''
    const isDance = m && m.category === '舞蹈动作类'
    if (!mo && !au && !anchor && !isDance) return ''
    const typeLabels = { skeleton: '动作骨架（skeleton）', depth: '深度图（depth）', video: '原舞视频（video）', plan: '采集计划（plan）' }
    return `
      <section class="panel" style="padding:14px;border-color:${mo?.refPath ? 'var(--lime-border, rgba(198,255,74,0.35))' : 'rgba(255,107,138,0.4)'}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;flex-wrap:wrap">
          <span class="mono" style="font-size:11px;letter-spacing:0.08em;color:var(--lime)">MOTION & AUDIO · 动作参考 / 原版配乐 / 0.5s 锚点</span>
          ${mo?.refPath ? `<span class="badge lime">${esc(typeLabels[mo.refType] || mo.refType)}</span>` : (isDance ? `<span class="badge rose">缺动作参考</span>` : '')}
        </div>
        <div class="spec-list">
          <div class="spec-row">
            <div class="spec-k">0.5s 识别锚点（anchor）</div>
            <div class="spec-v${anchor ? '' : ' dim'}">${esc(anchor || '未填写')}</div>
          </div>
          <div class="spec-row">
            <div class="spec-k">动作参考（motion）</div>
            <div class="spec-v${mo?.refPath ? '' : ' dim'}">${mo
              ? `类型：${esc(typeLabels[mo.refType] || mo.refType || '—')}<br>参考文件：<span class="mono" style="font-size:12px;word-break:break-all">${esc(mo.refPath || '未配置')}</span>${mo.sourceVideo ? `<br>原舞视频：<span class="mono" style="font-size:12px;word-break:break-all">${esc(mo.sourceVideo)}</span>` : ''}${mo.sourceUrl ? `<br>来源：<a class="ext-link" href="${esc(mo.sourceUrl)}" target="_blank" rel="noreferrer">${esc(mo.sourceUrl)} ↗</a>` : ''}${mo.note ? `<br><span style="color:var(--text-dim);font-size:12.5px">${esc(mo.note)}</span>` : ''}`
              : (isDance ? '未配置（舞蹈动作类必须补齐骨架/深度参考才可置为 active）' : '无')
            }</div>
          </div>
          <div class="spec-row">
            <div class="spec-k">原版配乐（audio）</div>
            <div class="spec-v${au?.title ? '' : ' dim'}">${au
              ? `《${esc(au.title || '未知曲目')}》${au.artist ? ` · ${esc(au.artist)}` : ''} ${au.verified ? '<span class="badge lime" style="margin-left:6px">原版已核验</span>' : '<span class="badge" style="margin-left:6px">待核验</span>'}${au.hook ? `<br>核心 Hook：${esc(au.hook)}` : ''}${au.sourceUrl ? `<br>来源：<a class="ext-link" href="${esc(au.sourceUrl)}" target="_blank" rel="noreferrer">${esc(au.sourceUrl)} ↗</a>` : ''}`
              : '未配置'
            }</div>
          </div>
        </div>
      </section>
    `
  }

  function renderDrawerUnderstanding(m) {
    const u = m && m.understanding && typeof m.understanding === 'object' ? m.understanding : null
    if (!u) {
      return `
        <section class="panel" style="padding:12px 14px;border-style:dashed">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <span class="mono" style="font-size:11px;letter-spacing:0.08em;color:var(--text-muted)">UNDERSTANDING CARD · 梗理解卡</span>
            <span class="badge">未收录</span>
          </div>
          <div style="margin-top:6px;font-size:12.5px;color:var(--text-dim)">该条目暂未补齐理解卡（可用 <code>node tools/enrich-cards.mjs --ids ${esc(m.id)}</code> 补卡）。</div>
        </section>
      `
    }
    const fields = [
      ['动作逐拍拆解（beats）', u.beats],
      ['节奏 / BGM 特征（rhythm）', u.rhythm],
      ['笑点 / 抽象机制（mechanism）', u.mechanism],
      ['常见二创 / 搭配（combos）', u.combos],
      ['适用长度 / 情绪 / 语境（fit）', u.fit],
      ['边界 / 雷点（boundaries）', u.boundaries],
      ['原片台词 / 字幕（sourceLines）', u.sourceLines || '未收录']
    ]
    const meta = [u.generatedBy ? `生成：${u.generatedBy}` : '', u.updatedAt ? `更新：${u.updatedAt}` : ''].filter(Boolean).join(' · ')
    return `
      <section class="panel" style="padding:14px;border-color:var(--ice-border)">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px">
          <span class="mono" style="font-size:11px;letter-spacing:0.08em;color:var(--ice)">UNDERSTANDING CARD · 梗理解卡</span>
          ${meta ? `<span class="mono" style="font-size:11px;color:var(--text-muted)">${esc(meta)}</span>` : '<span class="badge">已收录</span>'}
        </div>
        <div class="spec-list">
          ${fields.map(([label, val]) => `
            <div class="spec-row">
              <div class="spec-k">${esc(label)}</div>
              <div class="spec-v${!val || val === '未收录' ? ' dim' : ''}">${esc(val || '未收录')}</div>
            </div>
          `).join('')}
        </div>
      </section>
    `
  }

  function renderDrawer() {
    const m = state.memes.find(x => x.id === state.drawerMemeId)
    if (!m) return
    const g = gradeOf(m)
    const url = extractUrl(m)
    const pickedIdx = state.chosen.indexOf(m.id)

    $('#drawer-kicker').textContent = `${m.category} · ID ${m.id}`
    $('#drawer-title').textContent = m.name

    $('#drawer-body').innerHTML = `
      <div class="card-badges">
        <span class="badge ${gradeClass(g)}">${g === '?' ? '? 热度待核实' : g + ' 档'}</span>
        <span class="badge status-${esc(m.status)}">${esc(m.status)}</span>
        <span class="badge">${esc(m.subcategory)}</span>
        ${m.firstSeen ? `<span class="badge">首现 ${esc(m.firstSeen)}</span>` : `<span class="badge">首现未知</span>`}
        ${m.understanding ? `<span class="badge" style="color:var(--ice);border-color:var(--ice-border);background:var(--ice-dim)">已补理解卡</span>` : ''}
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${pickedIdx === -1
          ? `<button class="btn-primary btn-sm" data-add="${esc(m.id)}" ${m.status === 'banned' ? 'disabled' : ''}>＋ 加入组合</button>`
          : `${pickedIdx > 0 ? `<button class="btn-outline btn-sm" data-main="${esc(m.id)}">设为主梗</button>` : `<span class="badge lime">当前主梗</span>`}<button class="btn-danger btn-sm" data-remove="${esc(m.id)}">移出组合</button>`
        }
        ${m.category === '台词/口癖类' ? `<button class="btn-ice btn-sm" data-draft-line="${esc(m.id)}">＋ 加入台词草稿</button>` : ''}
        ${remakeLink(m, {allowMissing:true})}
        <button class="btn-outline btn-sm" id="btn-toggle-edit">${state.drawerEditing ? '取消编辑' : '快速编辑字段'}</button>
      </div>

      ${renderDrawerMediaGallery(m)}

      ${state.drawerEditing ? `
        <form id="drawer-edit-form" class="panel" style="padding:16px">
          <div class="form-field">
            <label>标志特征（signature）</label>
            <input class="input" name="signature" required value="${esc(m.signature)}">
          </div>
          <div class="form-field">
            <label>产品用法（howToUse）</label>
            <textarea class="textarea" name="howToUse" required style="min-height:76px">${esc(m.howToUse)}</textarea>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div class="form-field">
              <label>记忆度 (1–5)</label>
              <input class="input" type="number" min="1" max="5" name="memorability" required value="${esc(m.memorability)}">
            </div>
            <div class="form-field">
              <label>可迁移性 (1–5)</label>
              <input class="input" type="number" min="1" max="5" name="transferability" required value="${esc(m.transferability)}">
            </div>
          </div>
          <div class="form-field">
            <label>状态备注（statusNote）</label>
            <input class="input" name="statusNote" required value="${esc(m.statusNote)}">
          </div>
          <button class="btn-primary btn-sm" type="submit">保存修改</button>
        </form>
      ` : ''}

      <div class="spec-list">
        <div class="spec-row"><div class="spec-k">标志特征（signature）</div><div class="spec-v">${esc(m.signature)}</div></div>
        <div class="spec-row"><div class="spec-k">产品用法（howToUse）</div><div class="spec-v">${esc(m.howToUse)}</div></div>
        <div class="spec-row"><div class="spec-k">热度证据（heat）</div><div class="spec-v">${m.heat
          ? `${esc(m.heat.platform)} · ${esc(m.heat.metric)} ${formatNum(m.heat.value)}（${esc(m.heat.date)}）<br><span style="color:var(--text-dim);font-size:12.5px">${esc(m.heat.evidence)}</span><br><span class="mono" style="font-size:11.5px;color:var(--text-muted)">onChart30d: ${m.heat.onChart30d ?? 'null'} · remixes30d: ${m.heat.remixes30d ?? 'null'}</span>`
          : 'null（待核实：暂无播放量证据）'
        }</div></div>
        <div class="spec-row"><div class="spec-k">状态说明（statusNote）</div><div class="spec-v dim">${esc(m.statusNote)}</div></div>
        <div class="spec-row"><div class="spec-k">风险与合规边界（risks）</div><div class="spec-v">${esc((m.risks || []).join('；') || '—')}</div></div>
        <div class="spec-row"><div class="spec-k">适配产品（productFit）</div><div class="spec-v">${esc((m.productFit || []).join('、') || '—')}</div></div>
      </div>

      ${renderDrawerMotionAudio(m)}
      ${renderDrawerUnderstanding(m)}

      <div class="metrics-row" style="padding:10px 12px;background:rgba(255,255,255,0.025);border-radius:10px;border:1px solid var(--border)">
        <div class="meter"><span>记忆度</span>${renderPips(m.memorability, 'on')}<strong class="mono">${m.memorability}/5</strong></div>
        <div class="meter"><span>可迁移性</span>${renderPips(m.transferability, 'on-ice')}<strong class="mono">${m.transferability}/5</strong></div>
      </div>

      <div>
        ${url ? `<a class="ext-link" href="${esc(url)}" target="_blank" rel="noreferrer">打开证据链接 ↗</a>` : `<span class="mono" style="font-size:11.5px;color:var(--text-muted)">来源：无直链</span>`}
      </div>

      <details>
        <summary class="mono" style="font-size:12px;color:var(--text-dim);cursor:pointer">查看原始 JSON 记录</summary>
        <pre class="drawer-pre">${esc(JSON.stringify(m, null, 2))}</pre>
      </details>

      <div class="delete-zone">
        <div class="delete-zone-head">
          <span class="mono">REMOVE FROM LIBRARY</span>
          <h4>从梗库删除</h4>
        </div>
        <p class="delete-zone-hint">删除后会记录原因，供后续筛选时参考。</p>
        <div class="reason-presets">
          ${DELETE_REASON_PRESETS.map(r => `<button type="button" class="tag-chip" data-del-reason="${esc(r)}">${esc(r)}</button>`).join('')}
        </div>
        <div class="form-field">
          <label for="drawer-del-reason">删除理由（必填）</label>
          <textarea class="textarea" id="drawer-del-reason" placeholder="为什么不要这个梗？例如：与项目不匹配 / 玩法太旧 / 不适合当前风格 / 难拍"></textarea>
        </div>
        <button class="btn-danger btn-sm" id="btn-delete-meme" type="button">删除该条并记录理由</button>
      </div>
    `
  }

  function renderCurrentView() {
    const root = $('#view-root')
    if (!state.loaded) {
      root.innerHTML = `<div class="loading-shell"><div class="loading-bar"></div><p class="mono">正在装载梗库数据…</p></div>`
      return
    }
    let html = ''
    if (state.tab === 'overview') html = renderOverview()
    else if (state.tab === 'figures') html = renderFigures()
    else if (state.tab.startsWith('cat:')) html = renderCategoryPage(state.tab.slice(4))
    else if (state.tab === 'collect') html = renderCollect()
    else if (state.tab === 'review') html = renderReview()
    else html = renderConvert()
    root.innerHTML = html
    if (state.drawerMemeId) renderDrawer()
    else if (state.figuresUi.drawerId || state.figuresUi.creating) renderFigureDrawer()
    if (state.lightbox.memeId) renderLightbox()
  }

  async function refreshAll(silent = false) {
    try {
      const [memes, stats, overview, candidates, delData, aiCfg, figData, originals] = await Promise.all([
        api('memes'),
        api('stats'),
        api('overview'),
        api('candidates'),
        api('deletions').catch(() => ({ items: [], rules: '' })),
        api('ai/config').catch(() => null),
        api('figures').catch(() => ({ items: [] })),
        api('studio/replicate/library').catch(() => [])
      ])
      state.originals = new Map(originals.map(m => [m.id, m]))
      state.loaded = true
      state.memes = memes
      state.stats = stats
      state.overview = overview
      state.figures = figData?.items || []
      state.candidates = candidates
      state.deletions = delData.items || []
      state.selectionRules = delData.rules || ''
      state.convert.models = []
      state.aiConfig = { controller: aiCfg?.controller || '', options: window.controllerOptions(aiCfg?.options) }
      persistChosen()
      syncChrome()
      renderCurrentView()
      if (state.tab === 'convert') ensureScriptMeta().then(() => { if (state.tab === 'convert') renderCurrentView() })
      if (!silent) toast('已同步本地梗库与候选数据', 'info')
    } catch (e) {
      toast('数据加载失败：' + e.message, 'error')
      $('#view-root').innerHTML = `<div class="empty-state"><h4>无法连接本地接口</h4><p>${esc(e.message)}</p></div>`
    }
  }

  document.addEventListener('error', e => {
    const img = e.target
    if (!(img instanceof HTMLImageElement)) return
    const fb = img.getAttribute('data-fallback-src')
    if (fb && img.getAttribute('src') !== fb) {
      img.removeAttribute('data-fallback-src')
      img.src = fb
      return
    }
    if (!img.dataset.fallbackDone) {
      img.dataset.fallbackDone = '1'
      const ph = document.createElement('div')
      ph.className = 'card-media-fallback'
      ph.innerHTML = `<span class="mono" style="font-size:11px;color:var(--text-muted)">MEDIA UNAVAILABLE</span><span>${esc(img.alt || '图片加载失败')}</span>`
      img.replaceWith(ph)
    }
  }, true)

  document.addEventListener('click', async e => {
    const target = e.target instanceof Element ? e.target : e.target?.parentElement
    if (!target) return

    const styleBtn = target.closest('[data-script-style]')
    if (styleBtn) {
      const st = styleBtn.getAttribute('data-script-style') === 'showcase' ? 'showcase' : 'story'
      state.convert.style = st
      renderCurrentView()
      return
    }

    const tChip = target.closest('[data-tendency]')
    if (tChip) {
      const t = tChip.getAttribute('data-tendency')
      state.convert.tendency = state.convert.tendency.includes(t) ? state.convert.tendency.filter(x => x !== t) : [...state.convert.tendency, t]
      renderCurrentView()
      return
    }

    const figPick = target.closest('[data-conv-fig]')
    if (figPick) {
      const fid = figPick.getAttribute('data-conv-fig')
      const fig = (state.figures || []).find(x => x.id === fid)
      if (!fig) return
      const has = (state.convert.figureIds || []).includes(fid)
      state.convert.figureIds = has
        ? state.convert.figureIds.filter(x => x !== fid)
        : [...(state.convert.figureIds || []), fid]
      if (!has) {
        const cur = String(state.convert.elements || '').trim()
        const parts = cur ? cur.split(/[、,，]+/).map(s => s.trim()).filter(Boolean) : []
        if (!parts.includes(fig.name)) {
          parts.push(fig.name)
          state.convert.elements = parts.join('、')
        }
      }
      renderCurrentView()
      return
    }

    const figKindBtn = target.closest('[data-fig-kind]')
    if (figKindBtn) {
      state.figuresUi.kind = figKindBtn.getAttribute('data-fig-kind') || 'all'
      renderCurrentView()
      return
    }

    if (target.id === 'btn-fig-new') {
      openNewFigureDrawer()
      return
    }

    const figOpen = target.closest('[data-fig-open]')
    if (figOpen) {
      openFigureDrawer(figOpen.getAttribute('data-fig-open'))
      return
    }

    const figCoverBtn = target.closest('[data-fig-set-cover]')
    if (figCoverBtn && state.figuresUi.drawerId) {
      const rid = figCoverBtn.getAttribute('data-fig-set-cover')
      try {
        await apiReq('figures', 'PATCH', { id: state.figuresUi.drawerId, patch: { coverRefId: rid } })
        await refreshAll(true)
        toast('已设为封面图')
      } catch (err) { toast(err.message, 'error') }
      return
    }

    const figDelRefBtn = target.closest('[data-fig-del-ref]')
    if (figDelRefBtn && state.figuresUi.drawerId) {
      const rid = figDelRefBtn.getAttribute('data-fig-del-ref')
      try {
        await apiReq('figures', 'PATCH', { id: state.figuresUi.drawerId, patch: { removeRefId: rid } })
        await refreshAll(true)
        toast('已删除该参考图')
      } catch (err) { toast(err.message, 'error') }
      return
    }

    if (target.id === 'btn-fig-save-refs' && state.figuresUi.drawerId) {
      const f = (state.figures || []).find(x => x.id === state.figuresUi.drawerId)
      if (!f) return
      const refs = (f.refs || []).map(r => {
        const lEl = document.querySelector(`[data-fig-ref-label="${CSS.escape(r.id)}"]`)
        const rEl = document.querySelector(`[data-fig-ref-role="${CSS.escape(r.id)}"]`)
        return { id: r.id, label: lEl ? lEl.value.trim() : r.label, role: rEl ? rEl.value.trim() : r.role }
      })
      try {
        await apiReq('figures', 'PATCH', { id: f.id, patch: { refs } })
        await refreshAll(true)
        toast('已保存参考图标注')
      } catch (err) { toast(err.message, 'error') }
      return
    }

    if (target.id === 'btn-fig-delete-arm' && state.figuresUi.drawerId) {
      state.figuresUi.deleteConfirmId = state.figuresUi.drawerId
      renderFigureDrawer()
      return
    }

    if (target.id === 'btn-fig-delete-cancel') {
      state.figuresUi.deleteConfirmId = ''
      renderFigureDrawer()
      return
    }

    if (target.id === 'btn-fig-delete-confirm' && state.figuresUi.drawerId) {
      try {
        await apiReq('figures', 'DELETE', { id: state.figuresUi.drawerId })
        closeDrawer()
        await refreshAll(true)
        toast('已删除常用形象')
      } catch (err) { toast(err.message, 'error') }
      return
    }

    const navBtn = target.closest('[data-tab]')
    if (navBtn) return switchTab(navBtn.getAttribute('data-tab'))

    const jumpEl = target.closest('[data-jump]')
    if (jumpEl) return switchTab(jumpEl.getAttribute('data-jump'))

    const revJump = target.closest('[data-review-jump]')
    if (revJump) {
      state.review.activeId = revJump.getAttribute('data-review-jump')
      state.review.filter = 'pending'
      return switchTab('review')
    }

    const lbTrigger = target.closest('[data-lightbox-meme]')
    if (lbTrigger) {
      return openLightbox(lbTrigger.getAttribute('data-lightbox-meme'), Number(lbTrigger.getAttribute('data-lightbox-idx')) || 0)
    }

    const durPreset = target.closest('[data-dur-preset]')
    if (durPreset) {
      const sec = Number(durPreset.getAttribute('data-dur-preset'))
      if (Number.isInteger(sec) && sec >= 3 && sec <= 300) {
        state.convert.duration = sec
        const input = $('#conv-dur')
        if (input) input.value = String(sec)
        all('[data-dur-preset]').forEach(btn => btn.classList.toggle('active', Number(btn.getAttribute('data-dur-preset')) === sec))
      }
      return
    }

    const drawerBtn = target.closest('[data-drawer]')
    if (drawerBtn) return openDrawer(drawerBtn.getAttribute('data-drawer'))

    const addBtn = target.closest('[data-add]')
    if (addBtn) return addToCombo(addBtn.getAttribute('data-add'))

    const mainBtn = target.closest('[data-main]')
    if (mainBtn) return setMainCombo(mainBtn.getAttribute('data-main'))

    const remBtn = target.closest('[data-remove]')
    if (remBtn) return removeFromCombo(remBtn.getAttribute('data-remove'))

    const focusBtn = target.closest('[data-focus-id]')
    if (focusBtn) {
      state.focusMemeByCat[focusBtn.getAttribute('data-focus-cat')] = focusBtn.getAttribute('data-focus-id')
      renderCurrentView()
      return
    }

    const draftBtn = target.closest('[data-draft-line]')
    if (draftBtn) {
      const m = state.memes.find(x => x.id === draftBtn.getAttribute('data-draft-line'))
      if (m) addLineDraft(m)
      return
    }

    const delDraft = target.closest('[data-del-draft]')
    if (delDraft) return removeLineDraft(Number(delDraft.getAttribute('data-del-draft')))

    const revFilter = target.closest('[data-rev-filter]')
    if (revFilter) {
      state.review.filter = revFilter.getAttribute('data-rev-filter')
      renderCurrentView()
      return
    }

    const revSel = target.closest('[data-rev-select]')
    if (revSel) {
      state.review.activeId = revSel.getAttribute('data-rev-select')
      renderCurrentView()
      return
    }

    if (target.id === 'btn-auto-pick') {
      const context = pickContext()
      state.convert.autoPickRunning = true
      renderCurrentView()
      try {
        const brief = state.convert.brief, elements = state.convert.elements, extra = state.convert.extra, duration = state.convert.duration
        const res = await api('script/auto-pick', { brief, elements, extra, duration, style: state.convert.style || 'story', tendency: state.convert.tendency, tendencyExtra: state.convert.tendencyExtra })
        applyAutoPick(res, context)
        state.convert.autoPickRunning = false
        renderCurrentView()
        toast('AI 已选好梗：' + ((res.picks || []).map(p => p.name).join(' + ') || ''), 'info')
      } catch (err) {
        state.convert.autoPickRunning = false
        renderCurrentView()
        toast('AI 自动选梗失败：' + (err.message || err), 'error')
      }
      return
    }

    const convView = target.closest('[data-conv-view]')
    if (convView) {
      state.convert.viewMode = convView.getAttribute('data-conv-view') === 'raw' ? 'raw' : 'timeline'
      renderCurrentView()
      return
    }

    if (target.id === 'btn-to-studio') {
      const job = state.convert.job
      if (!job || !job.id) { toast('当前没有可送入的脚本任务', 'error'); return }
      const btn = target
      btn.disabled = true
      const prevText = btn.textContent
      btn.textContent = '正在送入制作台…'
      try {
        const payload = { fromJob: job.id }
        if (job.mainName) payload.title = job.mainName
        if (job.brief) payload.brief = job.brief
        const res = await api('studio/projects', payload)
        const id = res?.project?.id || res?.id
        if (!id) throw Error('服务端未返回项目 ID')
        window.location.href = '/studio?project=' + encodeURIComponent(id)
      } catch (err) {
        toast('送入制作台失败：' + (err.message || '未知错误'), 'error')
        btn.disabled = false
        btn.textContent = prevText
      }
      return
    }

    const scriptJobBtn = target.closest('[data-script-job]')
    if (scriptJobBtn) {
      const id = scriptJobBtn.getAttribute('data-script-job')
      const selection = ++scriptSelection
      try {
        const job = await api('script/job?id=' + encodeURIComponent(id))
        if (selection !== scriptSelection) return
        if (job.id !== id) throw Error('返回的任务与所选脚本不符')
        applyScriptJob(job)
        state.convert.viewMode = 'timeline'
        if (job.state === 'running') { startScriptPolling(job.id); toast('该任务仍在生成中，继续等待…', 'info') }
        else if (job.state === 'done') toast('已载入脚本「' + (job.mainName || '') + '」')
        else toast('该任务失败：' + (job.error || '未知'), 'error')
        renderCurrentView()
      } catch (err) { if (selection === scriptSelection) toast(err.message, 'error') }
      return
    }

    if (target.id === 'btn-review-ai') {
      const id = target.getAttribute('data-cand-id')
      if (!id) return
      state.review.ai = { running: true, forId: id, error: '', result: null }
      renderCurrentView()
      try {
        const res = await api('candidates/ai-fill', { id })
        const fill = res.fields || {}
        const cur = state.review.drafts[id] || { category: '', signature: '', howToUse: '', mediaText: '' }
        const mediaText = Array.isArray(res.mediaLines) && res.mediaLines.length ? res.mediaLines.join('\n') : cur.mediaText
        state.review.drafts[id] = {
          ...cur,
          category: fill.category || cur.category,
          signature: fill.signature || cur.signature,
          howToUse: fill.howToUse || cur.howToUse,
          mediaText
        }
        state.review.ai = {
          running: false, forId: id, error: '',
          result: {
            ...fill,
            model: res.model,
            controllerLabel: res.controllerLabel || res.model,
            visualObservation: res.visualObservation || '',
            onScreenText: res.onScreenText || [],
            mediaCount: res.mediaCount || 0,
            mediaWarnings: res.mediaWarnings || [],
            elapsedMs: res.elapsedMs
          }
        }
        if (['review','convert'].includes(state.tab)) renderCurrentView()
        toast('AI 已看过画面并填好表单字段，请核对后再入库')
      } catch (err) {
        state.review.ai = { running: false, forId: id, error: err.message || '识别失败', result: null }
        if (['review','convert'].includes(state.tab)) renderCurrentView()
        toast('AI 识别失败：' + (err.message || '未知错误'), 'error')
      }
      return
    }

    if (target.id === 'btn-insert-drafts') {
      const lines = state.lineDrafts.map(d => d.text).join('；')
      if (!lines) return
      const addition = `\n备选台词草稿：${lines}`
      if (!state.convert.brief.includes(lines)) {
        state.convert.brief = state.convert.brief.trim() + addition
        toast('已将台词草稿并入产品简报')
        renderCurrentView()
      } else {
        toast('产品简报已包含当前台词草稿', 'info')
      }
      return
    }

    const fbRating = target.closest('[data-fb-rating]')
    if (fbRating) {
      const r = fbRating.getAttribute('data-fb-rating')
      const cur = state.convert.feedback.rating
      state.convert.feedback.rating = cur === r ? '' : r
      state.convert.feedback.edits++
      all('[data-fb-rating]').forEach(b => b.classList.toggle('active', b.getAttribute('data-fb-rating') === state.convert.feedback.rating))
      return
    }

    if (target.id === 'btn-submit-feedback') {
      const c = state.convert
      const jobId = target.getAttribute('data-feedback-job')
      const job = c.job
      if (!jobId || job?.id !== jobId || job.state !== 'done') return toast('脚本已切换，请核对当前稿件再提交意见', 'error')
      const draft = c.feedback
      if (draft.submitting) return
      const { rating, edits } = draft
      const comment = draft.comment.trim()
      if (!rating && !comment) return toast('先写点意见，或至少选一个评价', 'error')
      draft.submitting = true
      target.disabled = true
      target.textContent = '提交中…'
      try {
        const res = await api('script/feedback', { jobId, rating, comment })
        if (res.jobId !== jobId) throw Error('反馈回执与提交稿件不符，请核对历史')
        if (draft.edits === edits) Object.assign(draft, { rating: '', comment: '' })

        if (c.job?.id === jobId) {
          const rows = c.job.feedback ||= []
          if (!rows.some(row => row.id === res.id)) rows.push(res)
        }
        toast(res.warning || ('「' + (job.mainName || jobId) + '」反馈已保存，已记入「' + (job.modelLabel || '该模型') + '」的历史意见（累计 ' + (res.memoryCount ?? '?') + ' 条）'))
      } catch (err) {
        toast('「' + (job.mainName || jobId) + '」' + err.message, 'error')
        return
      } finally {
        draft.submitting = false
        if (c.feedback === draft && state.tab === 'convert') renderCurrentView()
      }
      if (c.feedback === draft && c.model === job.model) {
        await refreshScriptMemory()
        if (c.feedback === draft && state.tab === 'convert') renderCurrentView()
      }
      return
    }

    if (target.id === 'btn-copy-output') {
      try {
        await navigator.clipboard.writeText(state.convert.resultText)
        toast('已复制脚本到剪贴板')
      } catch {
        toast('剪贴板不可用，请切到「原始文本」手动复制', 'error')
      }
      return
    }

    const delReasonBtn = target.closest('[data-del-reason]')
    if (delReasonBtn) {
      const ta = $('#drawer-del-reason')
      if (ta) { ta.value = delReasonBtn.getAttribute('data-del-reason'); ta.focus() }
      return
    }

    if (target.id === 'btn-delete-meme') {
      const id = state.drawerMemeId
      const ta = $('#drawer-del-reason')
      const reason = ta ? String(ta.value || '').trim() : ''
      if (!id) return
      if (reason.length < 2) return toast('请先填写删除理由（至少 2 个字）', 'error')
      target.disabled = true
      target.textContent = '删除中…'
      try {
        const res = await api('memes/' + encodeURIComponent(id) + '/delete', { reason })
        state.chosen = state.chosen.filter(x => x !== id)
        persistChosen()
        state.lineDrafts = state.lineDrafts.filter(d => d.id !== id)
        saveSession('library_line_drafts', state.lineDrafts)
        clearConvertResult()
        closeDrawer()
        await refreshAll(true)
        toast(`已从梗库删除「${res.deleted?.name || id}」并记录理由（第 ${res.deletions} 条）`)
      } catch (err) {
        target.disabled = false
        target.textContent = '删除该条并记录理由'
        toast(err.message, 'error')
      }
      return
    }

    if (target.id === 'btn-toggle-edit') {
      state.drawerEditing = !state.drawerEditing
      renderDrawer()
      return
    }
  })

  document.addEventListener('change', async e => {
    const target = e.target instanceof Element ? e.target : null
    if (!target) return
    const cb = target.closest('[data-image-check]')
    if (cb) {
      const id = cb.getAttribute('data-image-check')
      if (cb.checked) {
        const added = addToCombo(id)
        if (!added) cb.checked = false
      } else {
        removeFromCombo(id)
      }
      return
    }

    if (target.id === 'ai-controller-select') {
      const want = target.value
      try {
        const res = await api('ai/config', { controller: want })
        state.aiConfig = { controller: res.controller, options: window.controllerOptions(res.options || state.aiConfig.options) }
        syncChrome()
        const opt = (res.options || []).find(o => o.id === res.controller)
        toast('主控 AI 已切换为：' + (opt?.label || res.controller))
        if (['review','convert'].includes(state.tab)) renderCurrentView()
      } catch (err) {
        toast('切换主控 AI 失败：' + err.message, 'error')
        syncChrome()
      }
      return
    }

    if (target.matches && target.matches('#convert-form input[name="model"]')) {
      state.convert.model = target.value
      await refreshScriptMemory()
      renderCurrentView()
      return
    }

    if (target.id === 'cat-grade' || target.id === 'cat-sort') {
      const cat = target.dataset.cat
      if (target.id === 'cat-grade') state.filtersByCat[cat].grade = target.value
      else state.filtersByCat[cat].sort = target.value
      renderCurrentView()
    }
  })

  document.addEventListener('input', e => {
    const target = e.target instanceof Element ? e.target : null
    if (!target) return
    if (target.id === 'fb-comment') {
      state.convert.feedback.comment = target.value
      state.convert.feedback.edits++
      return
    }
    if (target.id === 'cat-search') {
      const cat = target.dataset.cat
      state.filtersByCat[cat].q = target.value
      const pos = target.selectionStart
      renderCurrentView()
      const next = $('#cat-search')
      if (next) { next.focus(); next.setSelectionRange(pos, pos) }
      return
    }

    if (target.closest('#review-form')) {
      const f = target.closest('#review-form')
      const cid = f.dataset.candId
      state.review.drafts[cid] = Object.fromEntries(new FormData(f))
      return
    }

    if (target.id === 'fig-search') {
      state.figuresUi.q = target.value || ''
      const pos = target.selectionStart
      renderCurrentView()
      const inp = $('#fig-search')
      if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos) } catch {} }
      return
    }

    if (target.closest('#convert-form')) {
      const f = target.closest('#convert-form')
      const fd = new FormData(f)
      state.convert.brief = String(fd.get('brief') || '')
      const rawDur = String(fd.get('duration') || '').trim()
      state.convert.duration = rawDur === '' ? '' : Number(rawDur)
      state.convert.elements = String(fd.get('elements') || '')
      state.convert.extra = String(fd.get('extra') || '')
      state.convert.tendencyExtra = String(fd.get('tendencyExtra') || '')
      state.convert.model = String(fd.get('model') || state.convert.model)
      if (target.id === 'conv-dur') {
        const n = Number(rawDur)
        all('[data-dur-preset]').forEach(btn => btn.classList.toggle('active', Number(btn.getAttribute('data-dur-preset')) === n))
      }
    }
  })

  document.addEventListener('submit', async e => {
    e.preventDefault()
    const f = e.target

    if (f.id === 'candidate-add') {
      const btn = f.querySelector('button')
      if (btn.disabled) return
      btn.disabled = true
      try {
        const {added} = await api('candidates/add', {keywords: new FormData(f).get('keywords')})
        await refreshAll(true)
        toast(added ? `已加入 ${added} 条，请前往候选审核台` : '候选已存在，未重复添加', 'info')
      } catch (err) { toast(err.message, 'error') }
      finally { btn.disabled = false }
      return
    }

    if (f.id === 'fuzzy-form') {
      const q = String(new FormData(f).get('query') || '').trim()
      if (q.length < 2) return toast('请至少输入 2 个字的模糊描述', 'error')
      state.collect.fuzzy.query = q
      state.collect.fuzzy.running = true
      state.collect.fuzzy.error = ''
      state.collect.fuzzy.result = null
      renderCurrentView()
      try {
        const res = await api('memes/fuzzy-search', { query: q })
        state.collect.fuzzy.result = res
      } catch (err) {
        state.collect.fuzzy.error = err.message
      } finally {
        state.collect.fuzzy.running = false
        if (state.tab === 'collect') renderCurrentView()
      }
      return
    }

    if (f.id === 'review-form') {
      const action = e.submitter?.value
      const id = f.dataset.candId
      const raw = Object.fromEntries(new FormData(f))
      const payload = { id, category: raw.category, signature: raw.signature, howToUse: raw.howToUse }
      if (action === 'approve') {
        const media = parseMediaInput(raw.mediaText)
        if (media.length) payload.media = media
        const ai = state.review.ai
        if (ai && ai.forId === id && ai.result) {
          payload.risks = ai.result.risks
          payload.statusNote = ai.result.statusNote
        }
      }
      if (e.submitter) e.submitter.disabled = true
      try {
        const res = await api('candidates/' + action, payload)
        delete state.review.drafts[id]
        if (state.review.ai && state.review.ai.forId === id) state.review.ai = { running: false, forId: '', error: '', result: null }
        await refreshAll(true)
        if (action === 'approve') {
          const bak = res.backup ? String(res.backup).split(/[/\\]/).pop() : ''
          toast(`已审核入库「${res.row?.name || id}」（caution · 自动备份 ${bak}）`)
        } else {
          toast('已驳回该候选', 'info')
        }
      } catch (err) {
        toast(err.message, 'error')
      } finally {
        if (e.submitter) e.submitter.disabled = false
      }
      return
    }

    if (f.id === 'manual-draft-form') {
      const val = String(new FormData(f).get('line') || '').trim()
      if (!val) return
      state.lineDrafts.push({ id: 'manual-' + Date.now(), text: val, sourceName: '自拟', position: '画面中下 1/3 安全区' })
      saveSession('library_line_drafts', state.lineDrafts)
      toast('已加入台词草稿区')
      renderCurrentView()
      return
    }

    if (f.id === 'convert-form') {
      const fd = new FormData(f)
      const brief = String(fd.get('brief') || '').trim()
      const elements = String(fd.get('elements') || '').trim()
      const extra = String(fd.get('extra') || '').trim()
      const model = String(fd.get('model') || state.convert.model || '')
      const rawDur = String(fd.get('duration') || '').trim()
      const duration = /^\d+$/.test(rawDur) ? Number(rawDur) : NaN
      const tendencyExtra = String(fd.get('tendencyExtra') || '').trim()
      if (!model) return toast('请选择要交给的模型', 'error')
      if (!Number.isInteger(duration) || duration < 3 || duration > 300) {
        return toast('目标时长须为 3–300 之间的整数秒', 'error')
      }
      state.convert.duration = duration
      state.convert.brief = brief
      state.convert.elements = elements
      state.convert.extra = extra
      state.convert.tendencyExtra = tendencyExtra
      state.convert.model = model
      const btn = f.querySelector('button[type="submit"]')
      const selection = ++scriptSelection
      if (btn) btn.disabled = true
      try {
        if (!state.chosen.length) {
          const context = pickContext()
          const pick = await api('script/auto-pick', { brief, elements, extra, duration, style: state.convert.style || 'story', tendency: state.convert.tendency, tendencyExtra })
          applyAutoPick(pick, context)
          if (btn) btn.textContent = '正在写脚本…'
        }
        const job = await api('script/run', {
          ids: state.chosen,
          mainId: state.chosen[0],
          style: state.convert.style || 'story',
          duration,
          brief,
          elements,
          extra,
          model,
          tendency: state.convert.tendency,
          tendencyExtra: state.convert.tendencyExtra,
          lineDrafts: state.lineDrafts.map(d => d.text),
          figureIds: state.convert.figureIds || []
        })
        if (selection === scriptSelection) {
          applyScriptJob(job)
          state.convert.viewMode = 'timeline'
          if (job.state === 'running') startScriptPolling(job.id)
          renderCurrentView()
        }
        try { state.convert.jobs = await api('script/jobs') } catch {}
        renderCurrentView()
        toast('已交给 ' + (job.modelLabel || '模型') + '，正在写脚本…')
      } catch (err) {
        if (btn) btn.disabled = false
        toast(err.message, 'error')
      }
      return
    }

    if (f.id === 'fig-edit-form') {
      const fd = new FormData(f)
      const payload = {
        name: String(fd.get('name') || '').trim(),
        kind: String(fd.get('kind') || 'character').trim(),
        tags: String(fd.get('tags') || '').split(/[,，、;]+/).map(x => x.trim()).filter(Boolean),
        enabled: fd.get('enabled') === 'on',
        summary: String(fd.get('summary') || '').trim(),
        visual: String(fd.get('visual') || '').trim(),
        usage: String(fd.get('usage') || '').trim(),
        taboos: String(fd.get('taboos') || '').trim()
      }
      try {
        if (state.figuresUi.creating) {
          const res = await apiReq('figures', 'POST', payload)
          state.figuresUi.creating = false
          state.figuresUi.drawerId = res.item?.id || null
          await refreshAll(true)
          toast(`已新增常用形象「${payload.name}」，可继续上传参考图`)
        } else if (state.figuresUi.drawerId) {
          await apiReq('figures', 'PATCH', { id: state.figuresUi.drawerId, patch: payload })
          await refreshAll(true)
          toast(`已保存「${payload.name}」`)
        }
      } catch (err) {
        toast(err.message, 'error')
      }
      return
    }

    if (f.id === 'fig-upload-form' && state.figuresUi.drawerId) {
      const fileInput = f.querySelector('input[type="file"]')
      const file = fileInput?.files?.[0]
      if (!file) return toast('请先选择一张本地图片', 'error')
      const fd = new FormData(f)
      state.figuresUi.uploading = true
      renderFigureDrawer()
      try {
        const dataBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result || ''))
          reader.onerror = () => reject(Error('读取文件失败'))
          reader.readAsDataURL(file)
        })
        await apiReq('figures/image', 'POST', {
          id: state.figuresUi.drawerId,
          name: file.name,
          dataBase64,
          label: String(fd.get('label') || '').trim() || file.name.replace(/\.[^.]+$/, ''),
          role: String(fd.get('role') || '').trim() || '参考图',
          setCover: fd.get('setCover') === 'on'
        })
        state.figuresUi.uploading = false
        await refreshAll(true)
        toast('已上传参考图到形象库')
      } catch (err) {
        state.figuresUi.uploading = false
        renderFigureDrawer()
        toast(err.message, 'error')
      }
      return
    }

    if (f.id === 'drawer-edit-form') {
      const id = state.drawerMemeId
      const fd = new FormData(f)
      const patch = {
        signature: String(fd.get('signature') || '').trim(),
        howToUse: String(fd.get('howToUse') || '').trim(),
        memorability: Number(fd.get('memorability')),
        transferability: Number(fd.get('transferability')),
        statusNote: String(fd.get('statusNote') || '').trim()
      }
      try {
        const res = await api('memes/' + encodeURIComponent(id), patch)
        state.drawerEditing = false
        await refreshAll(true)
        const bak = res.backup ? String(res.backup).split(/[/\\]/).pop() : ''
        toast(`已更新条目并自动备份（${bak}）`)
      } catch (err) {
        toast(err.message, 'error')
      }
    }
  })

  $('#btn-refresh').onclick = () => refreshAll(false)
  $('#sidebar-go-convert').onclick = () => switchTab('convert')
  $('#drawer-close').onclick = closeDrawer
  $('#drawer-backdrop').onclick = closeDrawer
  $('#lightbox-close').onclick = closeLightbox
  $('#lightbox-prev').onclick = () => stepLightbox(-1)
  $('#lightbox-next').onclick = () => stepLightbox(1)
  $('#lightbox').addEventListener('click', e => {
    if (e.target.id === 'lightbox') closeLightbox()
  })

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (state.lightbox.memeId) return closeLightbox()
      if (state.drawerMemeId || state.figuresUi.drawerId || state.figuresUi.creating) return closeDrawer()
      return
    }
    if (state.lightbox.memeId) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); return stepLightbox(-1) }
      if (e.key === 'ArrowRight') { e.preventDefault(); return stepLightbox(1) }
      return
    }
    const activeEl = document.activeElement
    const isTyping = activeEl && (
      activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      activeEl.tagName === 'SELECT' ||
      activeEl.isContentEditable
    )
    if (!isTyping && !state.drawerMemeId && !state.figuresUi.drawerId && !state.figuresUi.creating && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault()
      const i = ALL_TABS.indexOf(state.tab)
      const next = e.key === 'ArrowRight' ? (i + 1) % ALL_TABS.length : (i - 1 + ALL_TABS.length) % ALL_TABS.length
      switchTab(ALL_TABS[next])
    }
  })

  function syncFromLocation() {
    const params = new URLSearchParams(window.location.search)
    const rawTab = params.get('tab') || decodeURIComponent(window.location.hash.replace(/^#/, ''))
    state.tab = resolveTab(rawTab)
  }

  window.addEventListener('popstate', () => {
    syncFromLocation()
    syncChrome()
    renderCurrentView()
    window.scrollTo(0, 0)
  })

  window.addEventListener('hashchange', () => {
    const hashTab = decodeURIComponent(window.location.hash.replace(/^#/, ''))
    if (hashTab) switchTab(hashTab, { pushHistory: false })
  })

  syncFromLocation()
  injectStaticIcons()
  syncChrome()
  refreshAll(true)
})()
