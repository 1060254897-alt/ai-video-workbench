;(() => {
  'use strict'

  const mounts = new WeakMap()
  let playingScreen = null
  const number = value => Number.isFinite(+value) && +value > 0 ? +value : 0
  const bounded = (at, end) => Math.min(number(at), end || Infinity)
  const pad = (n, size = 2) => String(n).padStart(size, '0')
  const stamp = seconds => {
    const ms = Math.round(seconds * 1000)
    return pad(Math.floor(ms / 60000)) + ':' + pad(Math.floor(ms / 1000) % 60) + '.' + pad(ms % 1000, 3)
  }
  const icons = {
    screen: 'M3 4h18v13H3zM8 21h8M10 8l5 2.5-5 2.5z',
    safe: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M8 8h8v8H8z',
    play: 'M6 4l13 8-13 8z',
    pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
    prev: 'M5 5v14m14 0L9 12l10-7z',
    next: 'M19 5v14M5 19l10-7L5 5z',
    volume: 'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8m3-11q6 7 0 14',
    mute: 'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
    loop: 'M17 2l4 4-4 4M3 11V9q0-3 3-3h15M7 22l-4-4 4-4m14-1v2q0 3-3 3H3',
    cue: 'M5 21V4h14l-3 5 3 5H5'
  }
  const icon = name => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[name] + '"/></svg>'

  function element(tag, cls, parent, text) {
    const node = document.createElement(tag)
    node.className = 'ss-' + cls
    if (text != null) node.textContent = text
    parent.append(node)
    return node
  }

  function button(parent, cls, label, action, symbol, text) {
    const node = element('button', cls, parent)
    node.type = 'button'
    node.title = label
    node.setAttribute('aria-label', label)
    if (symbol) node.innerHTML = icon(symbol)
    if (text) node.append(text)
    node.onclick = action
    return node
  }

  function localURL(raw) {
    if (typeof raw !== 'string' || !raw.trim()) throw Error('没有可加载的地址')
    const url = new URL(raw, document.baseURI)
    const allowed = ['http:', 'https:'].includes(url.protocol) || url.protocol === 'blob:'
    if (!allowed || url.origin !== location.origin || url.username || url.password) {
      throw Error('请使用制作台同源的素材地址')
    }
    return url.href
  }

  function mount(container, options = {}) {
    mounts.get(container)?.destroy()
    const { key, onVisit } = options
    const sources = (options.sources || []).filter(s => s?.id != null)
    const events = (options.events || []).filter(e => e && Number.isFinite(+e.at) && +e.at >= 0)
      .map(e => ({ ...e, at: +e.at })).sort((a, b) => a.at - b.at)
    const fps = number(options.fps) || 30
    const length = number(options.duration)
    let duration = length
    let at = bounded(options.startAt, duration)
    let session = null
    let destroyed = false
    let wanted = false
    let scrubPointer = null
    let muted = false
    let loopAt = null
    let marked = -1
    let state = 'empty'

    const root = document.createElement('section')
    root.className = 'studio-screen'
    root.tabIndex = 0
    root.setAttribute('aria-label', '审片播放器')
    const grid = element('div', 'grid', root)
    const head = element('div', 'head', grid)
    const title = element('strong', 'title', head, '同帧审片')
    title.insertAdjacentHTML('afterbegin', icon('screen'))
    const status = element('span', 'status', head)
    status.setAttribute('role', 'status')
    const view = element('div', 'view', grid)
    const picture = element('div', 'picture', view)
    const canvas = element('div', 'canvas', picture)
    const mask = element('div', 'safe', picture)
    mask.setAttribute('aria-hidden', 'true')
    mask.hidden = true
    const safe = button(head, 'guide', '模拟安全区', () => {
      mask.hidden = !mask.hidden
      safe.setAttribute('aria-pressed', String(!mask.hidden))
    }, 'safe', '安全区')
    safe.setAttribute('aria-pressed', 'false')
    safe.title = '模拟短视频界面遮挡范围'
    const surface = button(view, 'surface', '播放或暂停', toggle)
    surface.tabIndex = -1
    const panel = element('div', 'panel', view)
    const message = element('span', 'message', panel)
    const retry = button(panel, 'retry', '重试加载', () => load(session.source), null, '重新加载')

    const versions = element('div', 'versions', grid)
    versions.setAttribute('role', 'group')
    versions.setAttribute('aria-label', '切换版本并保持进度')
    const tabs = sources.map(source => {
      const id = String(source.id)
      const label = String(source.label || id)
      const letter = /^[abc]$/i.test(id)
      const tab = button(versions, 'version', letter && label !== id ? id + ' ' + label : label, () => select(id))
      if (letter) element('b', 'letter', tab, id.toUpperCase())
      if (!letter || label !== id) element('span', 'name', tab, label)
      return tab
    })

    const controls = element('div', 'controls', grid)
    const readout = element('div', 'readout', controls)
    const now = element('strong', 'now', readout).appendChild(document.createTextNode(''))
    const total = element('span', 'total', readout)
    const frame = element('span', 'frame', readout).appendChild(document.createTextNode(''))
    const timeline = element('div', 'timeline', controls)
    const rail = element('div', 'rail', timeline)
    const band = element('div', 'band', rail)
    const slider = element('input', 'slider', timeline)
    slider.type = 'range'
    slider.min = 0
    slider.step = 'any'
    slider.setAttribute('aria-label', '审片进度')
    slider.oninput = () => seek(slider.valueAsNumber)
    const transport = element('div', 'transport', controls)
    const prev = button(transport, 'step', '上一帧', () => step(-1), 'prev')
    const playButton = button(transport, 'play', '播放', toggle, 'play')
    const next = button(transport, 'step', '下一帧', () => step(1), 'next')
    const sound = button(transport, 'sound', '静音', () => {
      if (!session?.media || session.source.visualOnly) return
      muted = !muted
      if (session.media) session.media.muted = muted
      renderSound()
    }, 'volume')
    const loop = button(transport, 'loop', '局部循环', toggleLoop, 'loop', '循环 ±1s')
    loop.title = '从当前位置前 1 秒循环到后 1 秒'
    const interval = element('div', 'interval', controls)

    const cues = element('div', 'cues', grid)
    cues.hidden = !events.length
    const cueTitle = element('strong', 'cue-title', cues, '审片点')
    cueTitle.insertAdjacentHTML('afterbegin', icon('cue'))
    element('small', 'count', cueTitle, events.length)
    const list = element('div', 'list', cues)
    const rows = events.map(({ at: time, label, note }, i) => {
      const name = label || '审片点 ' + (i + 1)
      const row = button(list, 'event', [stamp(time), name, note].filter(Boolean).join(' '), () => {
        pause()
        if (loopAt !== null) loopAt = time
        seek(time)
      })
      element('span', 'time', row, stamp(time))
      element('span', 'label', row, name)
      if (note) element('span', 'note', row, note)
      return { row, tick: element('i', 'tick', rail) }
    })
    const keys = element('div', 'keys', grid)
    const shortcuts = ['A', 'B', 'C'].filter(id => sources.some(s => String(s.id).toUpperCase() === id))
    keys.textContent = '空格 播放 / 暂停　← → 逐帧' + (shortcuts.length ? '　' + shortcuts.join(' / ') + ' 切版' : '')
    container.replaceChildren(root)

    function setIcon(node, symbol, label) {
      if (node.title === label) return
      node.title = label
      node.setAttribute('aria-label', label)
      node.innerHTML = icon(symbol)
    }

    function renderSound() {
      const silent = !session?.media || !!session.source.visualOnly
      sound.disabled = silent
      setIcon(sound, muted || silent ? 'mute' : 'volume', session?.source.visualOnly ? '新声音待补，已停用原声' : silent ? '无音轨' : muted ? '取消静音' : '静音')
    }

    function phase(value, detail) {
      state = value
      root.dataset.ssState = value
      const busy = ['loading', 'buffering', 'seeking'].includes(value)
      const unavailable = value === 'empty' || value === 'error'
      const text = {
        empty: '暂无片源', loading: '加载中', buffering: '缓冲中', seeking: '定位中',
        ready: '已就绪', playing: '播放中', paused: '已暂停', ended: '已结束', error: '加载失败'
      }[value]
      status.textContent = text
      view.setAttribute('aria-busy', String(busy))
      retry.hidden = value !== 'error'
      panel.hidden = !unavailable && !detail && (!busy || value === 'seeking')
      message.textContent = detail || text
      surface.disabled = playButton.disabled = prev.disabled = next.disabled = loop.disabled = unavailable
      slider.disabled = unavailable || !duration
      setIcon(playButton, wanted ? 'pause' : 'play', wanted ? '暂停' : '播放')
      clearTimeout(session?.timeout)
      if (busy) {
        const current = session
        current.timeout = setTimeout(() => {
          if (current !== session) return
          fail('媒体加载超时，请检查素材')
        }, 15000)
      }
    }

    const loopStart = () => Math.max(0, loopAt - 1)
    const loopEnd = () => bounded(loopAt + 1, duration)
    function renderScale() {
      slider.max = duration || 1
      slider.disabled = !duration || state === 'error' || !session
      total.textContent = '/ ' + (duration ? stamp(duration) : '--:--.---')
      rows.forEach(({ row, tick }, i) => {
        const time = events[i].at
        row.disabled = !!duration && time > duration
        tick.hidden = !duration || row.disabled
        if (!tick.hidden) tick.style.left = (time / duration * 100) + '%'
      })
      renderLoop()
    }

    function renderLoop() {
      const on = loopAt !== null
      loop.setAttribute('aria-pressed', String(on))
      interval.hidden = !on
      band.hidden = !on || !duration
      if (!on) return
      interval.textContent = '循环区间　' + stamp(loopStart()) + ' – ' + stamp(loopEnd())
      if (duration) {
        band.style.left = loopStart() * 100 / duration + '%'
        band.style.width = (loopEnd() - loopStart()) * 100 / duration + '%'
      }
    }

    function frameIndex() {
      const index = Math.floor(at * fps + 0.0001)
      return duration ? Math.min(index, Math.ceil(duration * fps) - 1) : index
    }
    function renderTime() {
      now.data = stamp(at)
      frame.data = '#' + pad(frameIndex(), 3) + ' · ' + fps + ' fps'
      slider.value = duration ? at : 0
      slider.setAttribute('aria-valuetext', now.data)
      rail.style.setProperty('--ss-progress', (duration ? at / duration * 100 : 0) + '%')
      const index = events.findLastIndex(e => e.at <= at + 0.00001)
      if (index === marked) return
      rows[marked]?.row.removeAttribute('aria-current')
      rows[index]?.row.setAttribute('aria-current', 'true')
      marked = index
    }

    function setDuration(end) {
      if (end === duration) return
      duration = end
      at = bounded(at, end)
      if (loopAt !== null) loopAt = bounded(loopAt, end)
      renderScale()
      renderTime()
    }

    function readClock(s) {
      if (state !== 'playing') return at
      return bounded(s.wallStart == null ? s.media.currentTime : (performance.now() - s.wallStart) / 1000, duration)
    }

    function paint(s) {
      s.drawnFrame = frameIndex()
      renderTime()
      return true
    }

    function stopClock(s) {
      cancelAnimationFrame(s.raf)
      s.wallStart = null
      s.stalled = false
      s.audibleStart = null
      s.request++
      s.media?.pause()
    }

    function dispose(s) {
      if (!s) return
      s.abort.abort()
      clearInterval(s.poll)
      clearTimeout(s.timeout)
      stopClock(s)
      if (s.media) {
        s.media.muted = true
        s.media.removeAttribute('src')
        s.media.load()
      }
      canvas.replaceChildren()
    }

    function release() {
      wanted = false
      if (playingScreen === api) playingScreen = null
    }

    function fail(reason) {
      release()
      dispose(session)
      session.media = null
      renderSound()
      phase('error', reason)
    }

    function tick(s) {
      if (session !== s || state !== 'playing') return
      at = readClock(s)

      if (!s.playbackReported && typeof options.onPlayback === 'function') {
        const m = s.media
        if (s.source.visualOnly || !m || m.muted || !m.volume || m.paused || m.seeking || m.ended || document.hidden || s.wallStart != null) s.audibleStart = null
        else {
          s.audibleStart ??= at
          if (at - s.audibleStart >= .5) {
            s.playbackReported = true
            options.onPlayback({ sourceId: s.source.id, at })
          }
        }
      }
      if (loopAt !== null && at >= loopEnd()) {
        seek(loopStart())
        return
      }
      if (duration && at >= duration) {
        finish(s)
        return
      }

      if (s.drawnFrame !== frameIndex() && !paint(s)) return
      s.raf = requestAnimationFrame(() => tick(s))
    }

    function finish(s) {
      if (loopAt !== null) {
        seek(loopStart())
      } else {
        release()
        stopClock(s)
        at = duration || at
        if (paint(s)) phase('ended')
      }
    }

    function visible() {
      return !document.hidden && root.getClientRects().length > 0 && getComputedStyle(root).visibility === 'visible'
    }

    function visit() {
      const s = session
      if (!s?.loaded || s.visited || state === 'error' || state === 'seeking' || !visible()) return
      s.visited = true
      if (typeof onVisit === 'function') onVisit({ sourceId: s.source.id, at })
    }

    function run(s) {
      if (!wanted || s !== session || scrubPointer !== null) return
      if (!visible()) return pause()
      if (!s.media) {
        cancelAnimationFrame(s.raf)
        s.wallStart = performance.now() - at * 1000
        phase('playing')
        tick(s)
        return
      }
      const request = ++s.request
      const current = () => session === s && wanted && request === s.request
      const rejected = error => {
        if (!current()) return
        if (error.name === 'NotSupportedError') return fail('无法播放，请检查媒体格式')
        pause()
        phase('paused', '播放未启动，请点击播放重试')
      }
      phase('buffering')
      s.media.play().then(() => {
        if (!current()) return
        phase('playing')
        tick(s)
      }, rejected)
    }

    function settle(s) {
      if (s !== session || state === 'error') return
      if (s.media && (!s.positioned || s.media.seeking || s.media.readyState < 2)) return
      if (state !== 'loading' && state !== 'seeking') return
      if (s.media && Math.abs(s.media.currentTime - s.target) > 0.5 / fps) {
        fail('媒体未能定位到指定时间，请检查是否支持拖动')
        return
      }
      if (!paint(s)) return
      phase(s.loaded ? 'paused' : 'ready')
      s.loaded = true
      visit()
      if (state === 'ready' || state === 'paused') run(s)
    }

    function position(s) {
      if (s.media) {
        if (!s.media.readyState) return
        const target = s.target = bounded(at, number(s.media.duration))
        try {
          if (s.media.currentTime !== target) s.media.currentTime = target
          s.positioned = true
        } catch {
          fail('无法定位，请检查媒体是否支持拖动')
          return
        }
      }
      settle(s)
    }

    function seek(value) {
      if (destroyed || !session || state === 'error' || !Number.isFinite(+value)) return
      stopClock(session)
      at = bounded(value, duration)
      if (loopAt !== null && (at < loopStart() || at > loopEnd())) loopAt = null
      renderLoop()
      renderTime()
      if (session.loaded) phase('seeking')
      position(session)
    }

    function step(delta) {
      pause()
      seek((frameIndex() + delta) / fps)
    }

    function toggleLoop() {
      if (loopAt !== null) {
        loopAt = null
        renderLoop()
        return
      }
      loopAt = readClock(session)
      seek(loopStart())
      play()
    }

    function toggle() {
      if (wanted) pause()
      else play()
    }

    function play() {
      if (destroyed || !session || state === 'error' || wanted || !visible()) return
      playingScreen?.pause()
      playingScreen = api
      wanted = true
      setIcon(playButton, 'pause', '暂停')
      if (duration && at >= duration) seek(loopAt === null ? 0 : loopStart())
      else if (session.loaded && state !== 'seeking') run(session)
    }

    function pause() {
      if (!wanted) return
      release()
      at = readClock(session)
      stopClock(session)
      setIcon(playButton, 'play', '播放')
      if (session.loaded && state !== 'seeking' && paint(session)) phase('paused')
    }

    function attachMedia(s, url, isVideo) {
      const media = s.media = element(isVideo ? 'video' : 'audio', 'media', canvas)
      media.preload = 'auto'
      media.playsInline = true
      media.muted = muted || !!s.source.visualOnly
      if (s.source.visualOnly) media.volume = 0
      media.tabIndex = -1
      const listen = (type, handler) => media.addEventListener(type, handler, { signal: s.abort.signal })
      const metadata = () => {
        if (!media.readyState) return
        const actual = number(media.duration)
        if (isVideo && media.videoWidth) {
          picture.style.setProperty('--ss-ratio', media.videoWidth / media.videoHeight)
        }
        setDuration(isVideo && actual ? bounded(actual, length) : length || actual)
        if (!s.positioned) position(s)
      }
      listen('loadedmetadata', metadata)
      listen('durationchange', metadata)
      for (const event of ['loadeddata', 'canplay', 'seeked']) listen(event, () => settle(s))
      listen('waiting', () => {
        if (state !== 'playing' || media.paused || s.wallStart != null) return
        at = readClock(s)
        cancelAnimationFrame(s.raf)
        s.stalled = true
        phase('buffering')
      })
      listen('playing', () => {
        if (!s.stalled || !wanted || state !== 'buffering') return
        s.stalled = false
        phase('playing')
        tick(s)
      })
      listen('pause', () => {
        if (state === 'playing' && media.paused && !media.ended && s.wallStart == null) pause()
      })
      listen('ended', () => {
        if (!wanted || !media.ended || state === 'seeking') return
        at = bounded(media.currentTime, duration)
        if (!isVideo && duration > at) run(s)
        else finish(s)
      })
      listen('error', () => fail((isVideo ? '视频' : '音轨') + '无法加载，请检查文件或格式'))
      media.src = url
    }

    function load(source) {
      if (destroyed) return
      if (session) {
        at = readClock(session)
        dispose(session)
      }
      const s = session = { source, abort: new AbortController(), request: 0 }
      root.dataset.ssSource = source.id
      tabs.forEach((tab, i) => tab.setAttribute('aria-pressed', String(sources[i] === source)))
      picture.style.setProperty('--ss-ratio', 9 / 16)
      duration = length || 0
      phase('loading', '正在载入视频…')
      renderScale()
      renderTime()
      try {
        attachMedia(s, localURL(source.url), true)
      } catch (error) {
        fail(error.message)
      }
      renderSound()
    }

    function select(id) {
      if (destroyed) return false
      const source = sources.find(item => String(item.id) === String(id))
      if (!source) return false
      if (source !== session?.source || state === 'error') load(source)
      return true
    }

    function keydown(event) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const target = event.target
      if (target !== root && !target.closest('button')) return
      if (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]')) return
      const key = event.key
      if (shortcuts.includes(key.toUpperCase())) {
        event.preventDefault()
        if (!event.repeat) select(sources.find(s => String(s.id).toUpperCase() === key.toUpperCase()).id)
      } else if (key === ' ' && target === root && !playButton.disabled) {
        event.preventDefault()
        if (!event.repeat) toggle()
      } else if ((key === 'ArrowLeft' || key === 'ArrowRight') && !prev.disabled) {
        event.preventDefault()
        step(key === 'ArrowLeft' ? -1 : 1)
      }
    }

    const lifetime = new AbortController()
    const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: lifetime.signal })
    listen(root, 'keydown', keydown)

    listen(root, 'click', e => {
      if (e.detail && !destroyed) root.focus({ preventScroll: true })
    })

    listen(slider, 'pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || slider.disabled) return
      scrubPointer = e.pointerId
      if (wanted) seek(readClock(session))
    })
    function endScrub(e) {
      if (scrubPointer !== e.pointerId) return
      scrubPointer = null
      if (state === 'paused' || state === 'ready') run(session)
    }
    listen(window, 'pointerup', endScrub)
    listen(window, 'pointercancel', endScrub)
    listen(document, 'visibilitychange', () => {
      if (document.hidden) {
        scrubPointer = null
        pause()
      } else visit()
    })
    listen(window, 'pagehide', pause)
    const observer = new MutationObserver(() => {
      if (!root.isConnected || root.parentNode !== container) destroy()
    })
    observer.observe(document.documentElement, { childList: true, subtree: true })
    const size = new ResizeObserver(() => {
      if (!visible()) pause()
      else {
        visit()
      }
    })
    size.observe(picture)

    function destroy() {
      if (destroyed) return
      destroyed = true
      observer.disconnect()
      size.disconnect()
      lifetime.abort()
      release()
      dispose(session)
      session = null
      state = 'destroyed'
      slider.oninput = null
      for (const node of root.querySelectorAll('button')) node.onclick = null
      root.remove()
      mounts.delete(container)
    }

    const api = {
      destroy, seek, select, play, pause,
      reload() { if (session) load(session.source) },
      getState() {
        return {
          key, sourceId: session?.source.id, at: readClock(session), duration, fps, state,
          ready: ['ready', 'playing', 'paused', 'ended'].includes(state),
          playing: state === 'playing', muted: muted || !!session?.source.visualOnly, safe: !mask.hidden,
          loop: loopAt === null ? null : [loopStart(), loopEnd()]
        }
      }
    }
    mounts.set(container, api)
    if (sources.length) load(sources[0])
    else {
      renderScale()
      renderTime()
      renderSound()
      phase('empty', '暂无可审片素材')
    }
    return api
  }

  window.StudioScreen = { mount }
})()
