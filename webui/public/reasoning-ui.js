window.controllerOptions = options => Array.isArray(options)
  ? options.filter(entry => ['writer', 'reviewer', 'vision'].includes(entry?.id))
  : []

window.reasoningUI = function (getModels, getGlobal, esc) {
  const overrides = new Map()
  const model = id => getModels().find(m => m.id === id)
  const key = (scope, id) => `${scope}:${id}`
  const allowed = (id, value) => model(id)?.efforts?.some(e => e.id === value)
  function value(scope, id = getGlobal()) {
    const local = overrides.get(key(scope, id))
    const v = local ?? (id === getGlobal() ? overrides.get(key('global', id)) : null)
    return allowed(id, v) ? v : undefined
  }
  function render(scope, id = getGlobal()) {
    const m = model(id)
    if (!m?.efforts?.length || m.available === false) return ''
    const list = m.efforts || []
    const inherit = scope !== 'global' && id === getGlobal()
    const name = v => list.find(e => e.id === v)?.label || v
    const initial = m.defaultEffort ? `默认 · ${name(m.defaultEffort)}` : '模型默认'
    const current = overrides.get(key(scope,id)) ?? (inherit ? '' : 'default')
    const options = list.length ? [
      ...(inherit ? [{id:'', label:'随主控 · ' + (name(value('global')) || '默认')}] : []),
      {id:'default', label:initial}, ...list
    ] : [{id:'default',label:'通道固定'}]
    const hint = list.length ? '临时设置，仅本页有效；刷新恢复默认。高强度可能耗时更长。' : '此通道未确认支持调节强度，使用原设置。'
    return `<label class="effort-field" title="${esc(hint)}"><span>${scope === 'global' ? '临时思考' : '思考强度'}</span><select aria-label="${esc(m.label || id)} 思考强度" data-effort-scope="${esc(scope)}" data-effort-model="${esc(id)}" ${list.length ? '' : 'disabled'}>${options.map(e => `<option value="${esc(e.id)}" ${current === e.id ? 'selected' : ''}>${esc(e.label)}</option>`).join('')}</select></label>`
  }
  function set(scope,id,v) {
    if (v === '') overrides.delete(key(scope,id))
    else if (v === 'default' || allowed(id,v)) overrides.set(key(scope,id),v)
  }
  document.addEventListener('change', e => {
    const t = e.target
    if (!t.matches('select[data-effort-scope]')) return
    set(t.dataset.effortScope, t.dataset.effortModel, t.value)

    for (const el of document.querySelectorAll('select[data-effort-scope]')) {
      if (el !== t) el.closest('.effort-field').outerHTML = render(el.dataset.effortScope,el.dataset.effortModel)
    }
  })
  return {value,render,set}
}
