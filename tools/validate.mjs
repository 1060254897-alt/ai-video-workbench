import {readFileSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readFiguresDoc,validateFiguresDoc} from './figures.mjs'

// 只定义梗卡结构。新库允许为空，来源平台由录入者填写。
const str={type:'string'}, text={...str,pattern:'\\S'}, date={...str,format:'date'}
const integer={type:'integer',minimum:0}, rating={...integer,minimum:1,maximum:5}
const list={type:'array',items:text,minItems:1,uniqueItems:true}
const nullable=spec=>({anyOf:[spec,{type:'null'}]})
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false})
const strings=(keys,field=str)=>Object.fromEntries(keys.split(' ').map(key=>[key,field]))
export const categories=['舞蹈动作类','形象类','剧情类','台词/口癖类','行为/仪式类','玩法类','音效/BGM 类']
const fields={
 id:{...str,pattern:'^[a-z][a-z0-9-]*$'},name:text,category:{enum:categories},subcategory:text,firstSeen:nullable(date),
 heat:nullable(object({platform:text,metric:{enum:['播放量','热榜值','点赞量']},value:integer,date,evidence:text,
  onChart30d:nullable({type:'boolean'}),remixes30d:nullable(integer)})),
 memorability:rating,transferability:rating,productFit:list,signature:text,howToUse:text,risks:list,
 status:{enum:['active','caution','banned']},statusNote:text
}
export const schema={type:'array',minItems:0,uniqueItems:true,items:object({
 ...fields,
 media:{type:'array',items:object({type:{enum:['image','video']},...strings('url local caption source credit poster')},['type'])},
 understanding:nullable(object(strings('beats rhythm mechanism combos fit boundaries sourceLines updatedAt generatedBy'),[])),
 motion:nullable(object({refType:{enum:['skeleton','depth','video','plan']},...strings('refPath sourceVideo sourceUrl note',nullable(str))},['refType'])),
 audio:nullable(object({...strings('title artist sourceUrl hook',nullable(str)),verified:{type:'boolean'}},[])),
 anchor:nullable(str)
},Object.keys(fields))}
function readLibrary(){
 const file=new URL('../data/memes.json',import.meta.url)
 if(!existsSync(file))return []
 return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
}
// Implements the keywords used by this draft-07 schema.
function check(x,s,p,errors){
 const fail=m=>errors.push(p+' '+m)
 if(s.anyOf){
  const branches=s.anyOf.map(b=>{const e=[];check(x,b,p,e);return e})
  if(branches.every(e=>e.length))errors.push(...branches[0])
  return
 }
 if(s.enum&&!s.enum.includes(x))fail('可选值 '+s.enum.join(' / '))
 if(s.type && !(s.type==='integer'?Number.isSafeInteger(x):s.type==='array'?Array.isArray(x):s.type==='null'?x===null:x!==null&&!Array.isArray(x)&&typeof x===s.type))return fail('要求 '+s.type)
 if(s.pattern&&!new RegExp(s.pattern).test(x))fail('格式错误')
 if(s.format==='date'&&(!/^\d{4}-\d\d-\d\d$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x))fail('日期错误')
 if(x<s.minimum||x>s.maximum)fail('数值越界')
 if(s.items){
  if(x.length<s.minItems)fail('至少 '+s.minItems+' 项')
  if(s.uniqueItems&&new Set(x.map(v=>JSON.stringify(v))).size!==x.length)fail('存在重复项')
  x.forEach((v,i)=>check(v,s.items,p+'['+i+']',errors))
 }
 if(s.properties){
  for(const k of s.required)if(!Object.hasOwn(x,k))fail('缺少 '+k)
  for(const [k,v] of Object.entries(x)){
   if(Object.hasOwn(s.properties,k))check(v,s.properties[k],p+'.'+k,errors)
   else if(s.additionalProperties===false)fail('未知字段 '+k)
  }
 }
}
export function hasMotionRef(r){
 const m=r&&typeof r.motion==='object'?r.motion:null
 if(!m)return false
 if(typeof m.refPath==='string'&&m.refPath.trim())return true
 if(r.status==='caution'&&m.refType==='plan'&&typeof m.note==='string'&&m.note.trim())return true
 return false
}
export function load(rows=readLibrary()){
 const errors=[],ids=new Set()
 check(rows,schema,'memes',errors)
 if(Array.isArray(rows))rows.forEach((r,i)=>{
  if(!r||typeof r!=='object')return
  if(ids.has(r.id))errors.push('memes['+i+'] 重复 id '+r.id)
  ids.add(r.id)
  if(r.heat?.metric!=='播放量'&&(r.status==='active'||!String(r.statusNote).includes('待核实')))errors.push('memes['+i+'] 缺播放量须停用并标待核实')
  if(r.category==='舞蹈动作类'&&r.status==='active'&&!hasMotionRef(r))errors.push('memes['+i+'] ('+r.id+') 舞蹈动作类 status=active 必须配置非空 motion.refPath（plan+note 仅允许 caution）')
 })
 if(errors.length)throw Error(errors.join('\n'))
 return rows
}
export function grade({heat:h}){
 if(h?.metric!=='播放量')return '?'
 const v=h.value,n=h.remixes30d
 if(n===null||h.onChart30d===null)return v>=1e7?'S~':v>=1e6?'A~':v>=3e5?'B~':'C~'
 if(h.onChart30d&&v>=1e7&&n>=1000)return 'S'
 if(v>=1e6&&n>=100&&h.onChart30d)return 'A'
 if(v>=3e5&&n>=20)return 'B'
 return 'C'
}
if(resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)){
 try{
  const rows=load(),count=f=>rows.filter(f).length
  console.log('总数',rows.length)
  for(const c of categories)console.log(c,count(r=>r.category===c))
  console.log('热度（含暂评）',...[...'SABC'].map(g=>g+' '+count(r=>grade(r)[0]===g)))
  console.log('待核实（无播放量）',count(r=>grade(r)==='?'),'暂评（缺维度）',count(r=>grade(r).endsWith('~')))
  const doc=readFiguresDoc(),errors=validateFiguresDoc(doc)
  if(errors.length)throw Error(errors.join('\n'))
  console.log('常用形象库',doc.items.length,'条')
 }catch(e){console.error(e.message);process.exitCode=1}
}
