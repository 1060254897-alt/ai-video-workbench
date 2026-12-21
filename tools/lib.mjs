import * as fs from 'node:fs'
import {basename,dirname,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash,randomUUID} from 'node:crypto'
import {load,categories} from './validate.mjs'
const root=fileURLToPath(new URL('../',import.meta.url))
export function path(name){
 if(!/^[\w.-]+$/.test(name)||name==='.'||name==='..')throw Error('数据文件名无效')
 return resolve(root,'data',name)
}

// 仅解析工作台媒体目录内的普通文件。禁止绝对路径、链接跳转及网络位置。
export function localMediaFile(value){
 const rel=String(value??'').replaceAll('\\','/').replace(/^\/media\//,'media/')
 if(!rel.startsWith('media/')||/[:?#\x00-\x1f]/.test(rel)||rel.split('/').some(x=>!x||/[. ]$/.test(x)))return null
 const full=resolve(root,rel)
 try{
  const real=fs.realpathSync(full)
  if(!real.startsWith(resolve(fs.realpathSync(root),'media')+sep)||real!==resolve(fs.realpathSync(root),rel))return null
  const st=fs.statSync(real)
  return st.isFile()&&st.size>0?{full:real,rel,size:st.size}:null
 }catch{return null}
}
export const hash=s=>createHash('sha256').update(s).digest('hex').slice(0,16)
export const candidatesFile=path('candidates.json')
const library=path('memes.json')
export function candidates(file=candidatesFile){
 const rows=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')):[]
 if(!Array.isArray(rows)||rows.some(x=>!x.id?.startsWith('cand-')||!x.name))throw Error('候选文件格式错误')
 return rows
}
export function locked(fn){
 const lock=path('.writing')
 fs.mkdirSync(dirname(lock),{recursive:true})
 const fd=fs.openSync(lock,'wx')
 try{return fn()}finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
export function save(file,rows){
 fs.mkdirSync(dirname(file),{recursive:true})
 const tmp=file+'.'+randomUUID()
 fs.writeFileSync(tmp,JSON.stringify(rows,null,2)+'\n',{flag:'wx'})
 fs.renameSync(tmp,file)
}
function commit(rows){
 load(rows)
 const d=new Date(),stamp=new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','-')
 const prefix=library+'.bak-'+stamp
 let bak=prefix,n=2
 while(fs.existsSync(bak))bak=prefix+'-'+n++
 if(fs.existsSync(library))fs.copyFileSync(library,bak,fs.constants.COPYFILE_EXCL)
 else save(bak,[])
 save(library,rows)
 return basename(bak)
}
export function edit(id,patch){
 return locked(()=>{
 const rows=load(),r=rows.find(x=>x.id===id)
 if(!r||!patch||!Object.keys(patch).length)throw Error('条目不存在或修改为空')
 const optionalKeys=new Set(['motion','audio','anchor','understanding','media'])
 for(const [k,v] of Object.entries(patch)){
 if((!Object.hasOwn(r,k)&&!optionalKeys.has(k))||k==='id')throw Error('不可编辑 '+k)
 r[k]=v
 }
 return {row:r,backup:commit(rows)}
 })
}
export function addRows(items){
 return locked(()=>{
 const rows=load()
 const have=new Set(rows.map(x=>x.name.toLowerCase()))
 const deleted=new Set(deletions().map(x=>String(x.name||'').toLowerCase()))
 const added=[]
 for(const item of items){
 if(!item||!item.name)throw Error('缺 name')
 if(have.has(item.name.toLowerCase())||deleted.has(item.name.toLowerCase()))continue
 rows.push(item);have.add(item.name.toLowerCase());added.push(item)
 }
 if(!added.length)return {added:0,backup:null}
 const backup=commit(rows)
 return {added:added.length,backup}
 })
}
export function review(action,{id,category,signature,howToUse,risks,statusNote,metric,value}){
 return locked(()=>{
 const cs=candidates(),c=cs.find(x=>x.id===id)
 if(!c||c.status!=='pending')throw Error('候选不存在或已处理')
 if(action==='reject'){c.status='rejected';save(candidatesFile,cs);return c}
 if(action!=='approve'||!categories.includes(category)||![signature,howToUse].every(x=>typeof x==='string'&&x.trim()))throw Error('请选择分类并填写标志特征和用法')
 const rows=load(),base=c.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')
 const slug=/^[a-z]/.test(base)?base:'meme-'+hash(c.name).slice(0,8)
 let key=slug,i=2
 while(rows.some(x=>x.id===key))key=slug+'-'+i++
 const evidence=[c.platform,c.date,c.snippet].filter(Boolean).join(' | ')
 const metricName=metric||(c.plays!=null?'播放量':c.likes!=null?'点赞量':c.hotValue!=null?'热榜值':null)
 const heatValue=value??(metricName==='播放量'?c.plays:metricName==='点赞量'?c.likes:metricName==='热榜值'?c.hotValue:null)
 const heat=heatValue==null||!c.date||!c.platform?null:{platform:c.platform,date:c.date,evidence,value:heatValue,metric:metricName||'播放量',onChart30d:typeof c.onChart30d==='boolean'?c.onChart30d:null,remixes30d:null}
 const cleanRisks=(Array.isArray(risks)?risks:[]).map(x=>String(x||'').trim()).filter(Boolean).slice(0,3)
 const note=(typeof statusNote==='string'&&statusNote.trim())?statusNote.trim()+'；':'热度待核实，评分暂占最低档；'
 let finalNote=note+evidence
 if(!/待核实/.test(finalNote))finalNote+='；热度待核实'
 const row={id:key,name:c.name,category,subcategory:'待细分',firstSeen:null,heat,signature:signature.trim(),howToUse:howToUse.trim(),memorability:1,transferability:1,productFit:['待评估'],risks:cleanRisks.length?cleanRisks:['授权待核实'],status:'caution',statusNote:finalNote}
 rows.push(row)
 const backup=commit(rows)
 c.status='approved'
 try{save(candidatesFile,cs)}catch(e){fs.copyFileSync(path(backup),library);throw e}
 return {row,backup}
 })
}


// ===== 手动删除入库 + 删除理由 -> 后台筛选依据 =====
const deletionsFile=path('deletions.json')
const selectionRulesFile=path('selection-rules.md')

export function deletions(){
 if(!fs.existsSync(deletionsFile))return []
 const rows=JSON.parse(fs.readFileSync(deletionsFile,'utf8').replace(/^\uFEFF/,''))
 if(!Array.isArray(rows))throw Error('删除记录文件格式错误')
 return rows
}

export function selectionRules(){
 return fs.existsSync(selectionRulesFile)?fs.readFileSync(selectionRulesFile,'utf8'):''
}

export function deleteRow(id,reason){
 const why=String(reason??'').trim()
 if(why.length<2)throw Error('请填写删除理由（至少 2 个字）')
 if(why.length>500)throw Error('删除理由过长（最多 500 字）')
 return locked(()=>{
  const rows=load(),idx=rows.findIndex(x=>x.id===id)
  if(idx<0)throw Error('条目不存在（可能已被删除）')
  const row=rows[idx]
  rows.splice(idx,1)
  const list=deletions()
  const backup=commit(rows)
  list.push({id:row.id,name:row.name,category:row.category,reason:why,deletedAt:new Date().toISOString(),reviewed:false,row})
  try{save(deletionsFile,list)}catch(e){fs.copyFileSync(path(backup),library);throw e}
  return {deleted:{id:row.id,name:row.name,category:row.category},reason:why,deletions:list.length,backup}
 })
}

export function markDeletionsReviewed(ids){
 return locked(()=>{
  const list=deletions()
  const want=Array.isArray(ids)&&ids.length?new Set(ids):null
  let updated=0
  for(const d of list){
   if(want&&!want.has(d.id))continue
   if(!d.reviewed){d.reviewed=true;d.reviewedAt=new Date().toISOString();updated++}
  }
  if(updated)save(deletionsFile,list)
  return {updated,total:list.length}
 })
}

export function deletionFeedback({limit=60}={}){
 const list=deletions()
 const rules=selectionRules().trim()
 const parts=[]
 if(list.length){
  const recent=list.slice(-limit).reverse()
  parts.push('## 已删除条目与复盘理由（仅作筛选参考）\n'+recent.map(d=>`- [${String(d.deletedAt||'').slice(0,10)}] 《${d.name}》（${d.category||'—'}）：${d.reason}`).join('\n'))
 }
 if(rules)parts.push(rules)
 return parts.join('\n\n')
}
