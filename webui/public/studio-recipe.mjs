export const tracks = {voice:'解说', captions:'解说字幕', music:'配乐', fx:'动作音效'}
export const roles = {opening:'开场拼图', reward:'结尾奖励', look:'仅作造型参考'}
export const locks = {rules:'玩法规则', timing:'时长 / 节奏', framing:'机位 / 构图'}
export const methods = {platform:'AI 视频 · 逐场制作', local:'本地前端建模 · 工程交接'}
export const mixes = {A:'解说与字幕', B:'配乐与音效', C:'纯画面音效'}
export const preset = id => ({id, voice:id==='A', captions:id==='A', music:id!=='C', fx:true})
const pick = (list, dict) => Object.keys(dict).filter(k=>list?.includes(k))
export function initial(local=false){
  return {method:local?'local':'platform',locks:local?['rules','timing','framing']:['timing','framing'],rules:'',prop:'',roles:[],stems:true,versions:(local?['A','B','C']:['A']).map(preset)}
}
export function normalize(raw){
  if(!raw || !Object.hasOwn(methods,raw.method) || !Array.isArray(raw.locks) || !Array.isArray(raw.roles) || !Array.isArray(raw.versions))throw Error('请检查制作方式、锁定项和版本表')
  if(!raw.versions.length||raw.versions.length>3||new Set(raw.versions.map(v=>v.id)).size!==raw.versions.length)throw Error('请选择 1–3 个不同的成片版本')
  const versions=raw.versions.map(v=>{
    if(!Object.hasOwn(mixes,v.id)||Object.keys(tracks).some(k=>typeof v[k]!=='boolean'))throw Error('版本标识或声画选项无效')
    return {id:v.id,...Object.fromEntries(Object.keys(tracks).map(k=>[k,v[k]]))}
  }).sort((a,b)=>a.id.localeCompare(b.id))
  return {method:raw.method,locks:pick(raw.locks,locks),roles:pick(raw.roles,roles),prop:String(raw.prop||'').trim().slice(0,120),rules:String(raw.rules||'').trim().slice(0,500),stems:raw.stems!==false,versions}
}
export function concerns(r,brief='',source={}){
  const out=[]
  if(!r.versions.length)out.push('至少保留一个版本')
  if(r.locks.includes('rules')&&!r.rules.trim())out.push('已锁玩法，请写清必须保留的规则')
  if(r.roles.length&&!r.prop.trim())out.push('已指定用途，请填道具名')
  if(r.prop.trim()&&!r.roles.length)out.push('请给道具指定出现位置')
  if(r.roles.includes('look')&&r.roles.length>1)out.push('仅作参考不能与出镜位置同时选择')
  const desc=brief+' '+(source.mode==='exact'?'':source.visual||'')
  if(r.roles.includes('opening')&&/只(?:能|在|于|到)?(?:结尾|最后|通关后|末尾)|散开后才|开场不/.test(desc))out.push('开场拼图与“只在结尾出现”冲突')
  if(r.method==='local'&&/真人实拍/.test(desc))out.push('本地建模与真人实拍要求冲突，请核对简介')
  if(r.versions.some(v=>!v.voice&&!v.music&&!v.fx))out.push('存在全静音版本，请至少选择一种声音')
  return out
}
export function describe(r){
  const labels=(keys,dict)=>keys.map(k=>dict[k]).join('、')||'未额外指定'
  return [methods[r.method],`锁定：${labels(r.locks,locks)}`,r.rules&&`规则：${r.rules}`,r.prop&&`${r.prop}：${labels(r.roles,roles)}`,r.stems?'保留分轨工程':'仅要求成片',...r.versions.map(v=>`${v.id} · ${labels(Object.keys(tracks).filter(k=>v[k]),tracks)}`)].filter(Boolean)
}
export function defaultBrief(f){
  if(f.manualBrief)return f.brief
  if(f.sourceType==='replicate')return f.recipe.method==='local'?'本地工程交接':f.replicateKind==='text'||f.remake.mode==='template'?'按参考提取可复用结构':'按原片时间轴复刻，先核对目标稿'
  return ''
}
