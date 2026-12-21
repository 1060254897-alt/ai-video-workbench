import fs from 'node:fs'
import path from 'node:path'
import {change} from './studio-store.mjs'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../agents/',import.meta.url))
const rules=[
 ['mv','音乐短片',/唱|歌词|MV/i,'shot-design music-video music-qc'],
 ['dance','舞蹈',/舞|跳|卡点/,'shot-design dance video-qc'],
 ['oral','口播',/口播|带货|推荐/,'script-draft shot-design video-qc'],
 ['ad','剧情广告',/前贴|买量|剧情|反转/,'script-draft shot-design video-qc'],
 ['visual','画面展示',/纯画面|展示/,'shot-design video-qc']
]
function load(id){
 const text=fs.readFileSync(path.join(root,id,'SKILL.md'),'utf8').replace(/^\uFEFF/,'').replaceAll('\r\n','\n')
 const front=text.match(/^---\s*\n([\s\S]*?)\n---(?:\n|$)/)
 const field=k=>front?.[1].match(new RegExp('^'+k+': *(.*(?:\\n[ \\t]+.*)*)','m'))?.[1].replace(/^[>|][-+]?|^["']|["']$/g,'').trim()
 return {body:text.slice(front?.[0].length||0).trim(),entry:{id,name:field('name')||id,description:field('description')||'',group:field('group')||id.split('-')[0]}}
}
export function catalog(){
 if(!fs.existsSync(root))return []
 return fs.readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()&&fs.existsSync(path.join(root,d.name,'SKILL.md'))).map(d=>load(d.name).entry)
}
export function detectTypeAndSkills(p,list=catalog()){
 const text=[p.scriptMd,p.brief,p.title,p.useCsv?JSON.stringify(p.csv?.rows):''].join('\n')
 const [id,label,re,skills]=rules.find(r=>r[2].test(text))||rules[3]
 const match=text.match(re)?.[0],reason=match?'命中关键词「'+match+'」':'未命中特定类型，按剧情广告处理'
 const locked=p.scriptSource?.analysisId&&p.scriptSource.mode!=='remix'
 const enabled=('production '+skills).split(' ').filter(k=>!(locked&&k==='script-draft')&&list.some(s=>s.id===k)).map(skillId=>({
  skillId,name:list.find(s=>s.id===skillId).name,reason:reason+'，用于'+label,addedBy:'auto'
 }))
 return {detectedType:{id,label,reason,confidence:match?0.9:0.5},enabled}
}
export function skillsView(p,list=catalog()){
 return {...(p.skills||detectTypeAndSkills(p,list)),catalog:list}
}
export function saveSkills(p,data,list=catalog()){
 const detectedType=data.detectedType||skillsView(p,list).detectedType
 const rule=rules.find(r=>r[0]===detectedType.id)
 if(!rule||!Array.isArray(data.enabled))throw Error('类型或 Skill 列表无效')
 const enabled=data.enabled.map(({skillId,reason,addedBy})=>{
  const item=list.find(x=>x.id===skillId)
  if(!item)throw Error('未知 Skill '+skillId)
  return {skillId,name:item.name,reason:reason||'手动选择',addedBy:addedBy==='auto'?'auto':'user'}
 })
 if(new Set(enabled.map(x=>x.skillId)).size!==enabled.length)throw Error('Skill 重复')
 return skillsView(change(p.id,q=>{
  q.skills={detectedType:{...detectedType,label:rule[1]},enabled,updatedAt:q.updatedAt}
 }),list)
}
export function skillContext(p){
 const list=catalog(),{enabled}=Array.isArray(p.skills?.enabled)?p.skills:detectTypeAndSkills(p,list)
 const ids=[]
 let notes=''
 for(const {skillId} of enabled){
  if(skillId==='script-draft'&&p.scriptSource?.analysisId&&p.scriptSource.mode!=='remix')continue
  if(!list.some(s=>s.id===skillId))continue
  const prefix='\n### '+skillId+'\n'
  if(notes.length+prefix.length>=6000)break
  notes=(notes+prefix+load(skillId).body.slice(0,1200)).slice(0,6000)
  ids.push(skillId)
 }
 return {ids,notes:notes||'（无）'}
}
