import path from 'node:path'
import {change,write,updateProject} from './studio-store.mjs'

export const columns='no:镜号 scene:片场 timeStart:起始秒 durationSec:时长秒 visual:画面 action:动作 dialogue:台词 sfx:音效 camera:景别/运镜 onScreenText:屏幕字 refs:参考 note:备注'.split(' ').map(pair=>{
 const [key,label]=pair.split(':')
 return {key,label}
})
function headers(list){
 if(!Array.isArray(list)||!list.length)throw Error('缺少 CSV 表头')
 const cols=list.map(c=>{
  if(typeof c==='string'){
   const name=c.trim()
   return columns.find(x=>x.key===name||x.label===name)||{key:name,label:name}
  }
  return {key:c.key,label:c.label||c.key}
 })
 for(const key of ['key','label']){
  if(cols.some(c=>typeof c[key]!=='string'||!c[key].trim())||new Set(cols.map(c=>c[key])).size!==cols.length)throw Error('CSV 表头为空或重复')
 }
 return cols
}
export function parseCsv(text){
 if(typeof text!=='string')throw Error('缺少 csvText')
 text=text.replace(/^\uFEFF/,'')
 let row=[],cell='',quoted=false,closed=false,cols
 const rows=[]
 function finish(){
  row.push(cell)
  if(!cols)cols=headers(row)
  else{
   if(row.length>cols.length)throw Error('CSV 数据列多于表头')
   rows.push(Object.fromEntries(cols.map(({key},i)=>[key,row[i]??''])))
  }
  row=[];cell='';closed=false
 }
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(quoted){
   if(c!=='"')cell+=c
   else if(text[i+1]==='"'){cell+='"';i++}
   else{quoted=false;closed=true}
  }else if(c===','){row.push(cell);cell='';closed=false}
  else if(c==='\n'||c==='\r'){
   if(row.length||cell||closed)finish()
   if(c==='\r'&&text[i+1]==='\n')i++
  }else if(closed)throw Error('CSV 引号后存在多余字符')
  else if(c==='"'){
   if(cell)throw Error('CSV 引号位置错误')
   quoted=true
  }else cell+=c
 }
 if(quoted)throw Error('CSV 引号未闭合')
 if(row.length||cell||closed)finish()
 return {columns:cols||columns,rows}
}
export function serializeCsv(cols=columns,rows){
 cols=headers(cols)
 if(!Array.isArray(rows)||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw Error('CSV rows 无效')
 const line=values=>values.map(v=>{
  const s=String(v??'')
  return /[",\r\n]/.test(s)||!s?'"'+s.replaceAll('"','""')+'"':s
 }).join(',')
 return '\uFEFF'+[line(cols.map(c=>c.label)),...rows.map(r=>line(cols.map(c=>r[c.key])))].join('\r\n')+'\r\n'
}
export function csvView(p){
 const {columns:cols=columns,rows=[]}=p.csv||{}
 return {columns:cols,rows,csvText:serializeCsv(cols,rows),useCsv:p.useCsv}
}
export function saveCsv(b){
 const data=b.csvText!=null?parseCsv(b.csvText):{columns:headers(b.columns??columns),rows:b.rows}
 const csvText=serializeCsv(data.columns,data.rows),file='文稿素材/脚本模型.csv'
 const p=change(b.id,p=>{
  p.csv={...data,updatedAt:p.updatedAt}
  p.useCsv=Boolean(b.useCsv??p.useCsv)
  write(path.join(p.dirPath,file),csvText)
 })
 return {ok:true,...csvView(p),file}
}
export function applyCsv(p){
 if(!p.csv?.rows.length)throw Error('CSV 无数据')
 let end=0
 const scenes=p.csv.rows.map((r,i)=>{
  const timeStart=String(r.timeStart??'').trim()?Number(r.timeStart):end
  const durationSec=Number(r.durationSec||0)
  end=Number((timeStart+durationSec).toFixed(6))
  if(!Number.isFinite(end)||timeStart<0||durationSec<0)throw Error('第 '+(i+1)+' 行时间无效')
  const refIds=String(r.refs||'').split(/[,，、;\s]+/).filter(id=>p.refs.some(x=>x.id===id||x.name===id)).map(id=>p.refs.find(x=>x.id===id||x.name===id).id)
  return {id:p.scenes[i]?.id||'csv-'+(i+1),title:String(r.visual||'').slice(0,18)||r.scene,
   timeStart,timeEnd:end,durationSec,summary:r.visual,action:r.action,dialogue:r.dialogue,sfx:r.sfx,
   camera:r.camera,onScreenText:r.onScreenText,constraints:r.note,refIds}
 })
 return {ok:true,project:updateProject(p.id,{scenes,replaceScenes:true})}
}
export function table(head,rows){
 const line=row=>'| '+row.map(x=>String(x??'').replaceAll('|','\\|').replace(/\r?\n/g,'<br>')).join(' | ')+' |'
 return [head,head.map(()=>'---'),...rows].map(line).join('\n')
}
export function csvData(p){
 if(!p.useCsv||!p.csv?.rows.length)return '（无）'
 return table(p.csv.columns.map(c=>c.label),p.csv.rows.map(r=>p.csv.columns.map(c=>r[c.key])))
}
