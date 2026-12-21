// Only ingest explicit names into the review queue. Never fetch trends or create fake metrics.
import {randomUUID} from 'node:crypto'
import {locked,candidates,candidatesFile,save} from './lib.mjs'
export async function collect({keywords,dryRun},log){
 const input=[...new Set(String(keywords||'').split(/[\n,，、]+/).map(x=>x.trim()).filter(Boolean))]
 if(!input.length||input.length>100||input.some(x=>x.length>100))throw Error('一次输入 1–100 个名称，每个最多 100 字')
 return locked(()=>{
  const rows=candidates(),seen=new Set(rows.map(x=>x.name))
  const names=input.filter(n=>!seen.has(n))
  const items=names.map(name=>({id:'cand-'+randomUUID(),name,status:'pending',platform:'手动录入',date:new Date().toISOString().slice(0,10),foundVia:'手动录入',snippet:'',sourceUrl:''}))
  if(!dryRun)save(candidatesFile,[...rows,...items])
  log((dryRun?'预览：':'已加入候选：')+items.length+' 条。未连接外部采集服务。')
  return {added:dryRun?0:items.length,total:items.length,errors:0}
 })
}
