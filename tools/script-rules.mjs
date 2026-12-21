// 只用于原创工单。复刻 / 编辑母版不经此处。动作计划不等于存在的文件，存在也不等于看过。
import {readFileSync} from 'node:fs'
import {localMediaFile} from './lib.mjs'

// 可选的结构提示，只读取当前工作台的数据目录。
const deckPath=new URL('../data/script-rules.md',import.meta.url)
const indexPath=new URL('../data/script-cues.txt',import.meta.url)
export function readCues(file=indexPath){
  const out=new Map(), duplicate=new Set()
  let text
  try {text=readFileSync(file,'utf8')} catch {return out}
  for(const line of text.split(/\r?\n/)){
    const hit=/^(M\d{2,4})\s+([^|\t]{1,70})\|/.exec(line)
    if(!hit||!hit[2].trim())continue
    if(out.has(hit[1]))duplicate.add(hit[1])
    out.set(hit[1],hit[2].trim())
  }
  for(const id of duplicate)out.delete(id)
  return out
}
export function readRules(style, file=deckPath){
  const bySource=new Map()
  let text
  try { text=readFileSync(file,'utf8') } catch { return bySource }
  for(const line of text.split(/\r?\n/)){
    const cols=line.trim().split('|').map(v=>v.trim())
    if(cols.length!==9||cols[0]||cols[8])continue
    const [,id,source,modes,,rule,,avoid]=cols
    if(!/^M\d{2,4}$/.test(id)||!modes.split(',').includes(style)||!rule||!avoid)continue
    if(!bySource.has(source))bySource.set(source,`${id}：${rule}；失效：${avoid}`)
  }
  return bySource
}

export function motionFile(row){
  const ref=row?.motion
  if(!['skeleton','depth','video'].includes(ref?.refType))return false
  return typeof ref.refPath==='string'&&/\.(?:mp4|mov|m4v|webm|avi)$/i.test(ref.refPath)&&!!localMediaFile(ref.refPath)
}
export function scriptSeconds(value){
  if(value===undefined)return 15 // 脚本默认值，不是平台生成参数
  if(!['string','number'].includes(typeof value)||!/^\d+$/.test(String(value).trim())||Number(value)<3||Number(value)>300)throw Error('目标时长须为 3–300 的整数秒')
  return Number(value)
}
export function scriptStyle(style='story'){
  if(!['story','showcase'].includes(style))throw Error('未知片型，请明确选择 story 或 showcase')
  return style
}
export function eligible(row,needsMotion=false){
  return ['active','caution'].includes(row?.status)&&(!(needsMotion||row.category==='舞蹈动作类')||motionFile(row))
}
export function checkSelection(chosen,main,style){
  if(!main||!chosen.includes(main))throw Error('主梗必须在已选梗列表中')
  for(const row of chosen){
    if(!['active','caution'].includes(row?.status))throw Error('所选组合包含已禁用（banned）或状态未知条目，无法生成')
    if(!eligible(row,style==='showcase'&&row===main))throw Error(`[缺动作参考] 请为「${row.name||row.id}」核对可用的本地动作骨架、深度或视频（motion.refPath）；请使用 media/ 内的有效视频文件`)
  }
}
