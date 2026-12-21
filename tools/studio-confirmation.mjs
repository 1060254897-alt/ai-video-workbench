import {normalize,concerns,describe} from '../webui/public/studio-recipe.mjs'
import {createHash} from 'node:crypto'

// Bind confirmation to the exact source evidence, intended outputs and production settings.
// A pipeline step updates updatedAt; it MUST NOT invalidate confirmation by itself.
export function recipeKey(p){
  const input=[p.recipe,p.brief,p.style,p.spec,p.scriptMd,p.scriptSource?.analysisId,p.useCsv,p.useCsv?p.csv:null,p.imageSettings,p.replicate?.source||p.replicateSource,p.replicate?.template?.analysisId,p.replicate?.createdAt]
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}
export function productionState(p){
  if(!p.recipe)return null
  const recipe=normalize(p.recipe), source=p.replicate?.source||p.replicateSource
  const issues=concerns(recipe,p.brief,source)
  if(recipe.method==='platform'&&p.replicate?.template?.analysisId&&p.scriptSource?.analysisId!==p.replicate.template.analysisId)issues.push('请先核对并采用最近一次逐镜稿')
  return {issues,confirmed:!issues.length&&p.recipeApproval?.key===recipeKey(p),local:recipe.method==='local'}
}
export function saveRecipe(store,b){
  return store.change(String(b.id||''),(p,previous)=>{
    if(!p.recipe || !b.revision || b.revision!==previous)throw Error('制作要求有新版本，请刷新后核对再保存')
    if(p.pipeline?.status==='running'||p.tasks?.some(t=>['queued','submitting','processing'].includes(t.status)))throw Error('生产进行中，暂不能改制作要求')
    p.recipe=normalize(b.recipe)
    if(p.pipeline)p.pipeline.autoConfirmed=false
    const {issues}=productionState(p)
    if(b.confirm===true && issues.length)throw Error(issues.join('；'))
    p.recipeApproval=b.confirm===true?{key:recipeKey(p),at:p.updatedAt}:null
  })
}
export function requireCurrent(p,b){
  if(p.recipe && p.updatedAt!==b.revision)throw Error('项目已更新，请同步数据，重新核对后再操作')
}
// The platform may take seconds to log in/upload. Ignore URL bookkeeping for local
// references, but never submit a different scene, prompt, project or approval.
function sceneInput(p,s){
  return [s.id,s.title,s.timeStart,s.timeEnd,s.durationSec,s.summary,s.action,s.dialogue,s.sfx,s.camera,s.onScreenText,s.constraints,s.promptText?.trim(),s.refIds?.map(id=>{
    const r=p.refs.find(r=>r.id===id)
    return [id,r?.kind,r?.note,r?.file||r?.url]
  })]
}
// Output choices and approvals are not video inputs. A revised line in another scene
// must not invalidate this take. Keep the identity captured *before* the request.
export function sceneKey(p,s){
  if(!p.recipe||!s)return ''
  return createHash('sha256').update(JSON.stringify([p.spec,p.style,visualDirection(p),sceneInput(p,s)])).digest('hex')
}
export function matchesScene(p,t,s=p.scenes.find(s=>s.id===t.sceneId)){
  return !p.recipe||Boolean(s&&s.id===t.sceneId&&s.promptStatus==='ready'&&s.promptText?.trim()&&t.sceneKey===sceneKey(p,s))
}
export function dispatchKey(p){
  if(!p.recipe)return ''
  const scenes=p.scenes.map(s=>[s.promptStatus,...sceneInput(p,s)])
  return createHash('sha256').update(JSON.stringify([recipeKey(p),p.recipeApproval?.at,scenes])).digest('hex')
}
export function guardProduction(p,options={}){
  const state=productionState(p)
  if(!state)return
  if(state.local)throw Error('选择的是本地前端建模，不会转交平台。请打开玩法母版或下载工程交接单。')
  if(state.issues.length)throw Error(state.issues.join('；'))
  if(!state.confirmed)throw Error('请先到「脚本确认」核对并确认最新制作单。此操作不会代替平台费用确认。')
  if(options.dispatch && options.dispatch!==dispatchKey(p))throw Error('片场或制作单在等待时发生变化，已停止提交，请重新核对')
  if((options.modelId&&options.modelId!==p.spec.modelId)||(options.resolution&&options.resolution!==p.spec.resolution)||(options.ratio&&options.ratio!==p.spec.aspect))throw Error('提交规格与已确认的制作单不同，请先修改项目设置并重新确认')
}
export function recipeDoc(p){
  const s=productionState(p),src=p.replicate?.source||p.replicateSource
  return JSON.stringify({title:p.title,brief:p.brief,spec:s.local?{aspect:p.spec.aspect,resolution:p.spec.resolution}:p.spec,source:src,analysis:p.replicate?.file||null,summary:describe(p.recipe),recipe:p.recipe,confirmedAt:s.confirmed?p.recipeApproval.at:null,issues:s.issues,transfer:s.local?'本地建模交接，不送视频平台':'平台只制作共用画面；解说、字幕与混音版本分轨交接',published:false},null,2)+'\n'
}
export function visualDirection(p){
  if(!p?.recipe)return ''
  const {prop,roles,rules,locks}=p.recipe
  return {锁定:locks,规则:rules,道具:prop,用途:roles.map(r=>({opening:'开场由主体拼出，不能只在片尾揭示',reward:'结尾展示奖励',look:'仅参考造型，不强加出镜'}[r])),说明:'只约束改编目标画面，不当作口播或原片证据，不改变原片转录和本次复刻模式。声音与字幕另行分轨。'}
}
