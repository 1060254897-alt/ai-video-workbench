// 常用形象库（全局库，梗库与制作台共用）
// 数据：data/figures.json；参考图自包含于 data/figures/<id>/
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomBytes,randomUUID} from 'node:crypto'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
export const FIGURES_FILE=path.join(root,'data','figures.json')
export const FIGURES_DIR=path.join(root,'data','figures')

export const FIGURE_KIND_LABELS={
 character:'角色',
 logo:'LOGO',
 prop:'道具',
 scene:'场景'
}

const IMAGE_MIME={
 '.png':'image/png',
 '.jpg':'image/jpeg',
 '.jpeg':'image/jpeg',
 '.webp':'image/webp',
 '.gif':'image/gif',
 '.avif':'image/avif',
}

export function imageExt(buf){
 if(buf.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return '.png'
 if(buf.subarray(0,3).toString('hex')==='ffd8ff')return '.jpg'
 if(/^GIF8[79]a$/.test(buf.toString('ascii',0,6)))return '.gif'
 if(buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP')return '.webp'
 if(/^ftypavi[fs]$/.test(buf.toString('ascii',4,12)))return '.avif'
 throw Error('无法识别参考图格式')
}

const nowIso=()=>new Date().toISOString()
function stamp(){
 const d=new Date(),p=n=>String(n).padStart(2,'0')
 return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function atomicWrite(file,text){
 fs.mkdirSync(path.dirname(file),{recursive:true})
 const tmp=file+'.'+randomUUID()+'.tmp'
 fs.writeFileSync(tmp,text,{encoding:'utf8',flag:'wx'})
 fs.renameSync(tmp,file)
}

function backupFigures(){
 if(!fs.existsSync(FIGURES_FILE))return ''
 const dir=path.dirname(FIGURES_FILE)
 let bak=path.join(dir,`figures.bak-${stamp()}.json`)
 let i=2
 while(fs.existsSync(bak))bak=path.join(dir,`figures.bak-${stamp()}-${i++}.json`)
 fs.copyFileSync(FIGURES_FILE,bak)
 return bak
}

function cleanStr(v,max=2000){
 return String(v??'').trim().slice(0,max)
}

function cleanTags(v){
 const raw=Array.isArray(v)?v:String(v??'').split(/[,，、;\n]+/)
 return [...new Set(raw.map(x=>String(x??'').trim()).filter(Boolean))].slice(0,20)
}

export function normalizeRelFile(file){
 return String(file??'').trim().replaceAll('\\','/').replace(/^\/+/,'')
}

export function resolveFigureImage(relFile){
 const raw=normalizeRelFile(relFile)
 if(!raw||raw.includes('..')||raw.includes('\0')||/[:?#\x00-\x1f]/.test(raw)||raw.split('/').some(x=>!x||/[. ]$/.test(x)))throw Error('非法的形象图片路径')
 if(!raw.startsWith('data/figures/'))throw Error('形象图片必须位于 data/figures/ 目录内')
 const base=path.resolve(FIGURES_DIR)
 const full=path.resolve(root,raw)
 if(!full.startsWith(base+path.sep))throw Error('非法的形象图片路径')
 if(!fs.existsSync(full))return {full,rel:raw,exists:false,mime:''}
 const realBase=path.join(fs.realpathSync(root),'data','figures')
 const realFull=fs.realpathSync(full)
 if(realFull!==path.resolve(realBase,raw.slice('data/figures/'.length)))throw Error('非法的形象图片路径')
 const st=fs.statSync(realFull)
 if(!st.isFile())return {full:realFull,rel:raw,exists:false,mime:''}
 const mime=IMAGE_MIME[path.extname(realFull).toLowerCase()]
 if(!mime)throw Error('不支持的形象图片类型')
 return {full:realFull,rel:raw,exists:true,size:st.size,mime}
}

export function validateFiguresDoc(doc){
 const errors=[]
 if(!doc||typeof doc!=='object'||Array.isArray(doc))return ['figures.json 根节点必须是对象']
 if(typeof doc.version!=='number'||doc.version<1)errors.push('version 须为 >= 1 的数字')
 if(!Array.isArray(doc.items))return [...errors,'items 必须是数组']
 const ids=new Set()
 doc.items.forEach((it,i)=>{
  const p=`items[${i}]`
  if(!it||typeof it!=='object'||Array.isArray(it)){errors.push(p+' 必须是对象');return}
  if(!it.id||typeof it.id!=='string'||!/^[a-z0-9][a-z0-9_-]{1,63}$/i.test(it.id))errors.push(p+'.id 无效')
  else if(ids.has(it.id))errors.push(p+' 重复 id '+it.id)
  else ids.add(it.id)
  if(!String(it.name||'').trim())errors.push(p+'.name 不能为空')
  if(!String(it.kind||'').trim())errors.push(p+'.kind 不能为空')
  if(!Array.isArray(it.tags))errors.push(p+'.tags 必须是数组')
  if(typeof it.summary!=='string')errors.push(p+'.summary 必须是字符串')
  if(typeof it.visual!=='string')errors.push(p+'.visual 必须是字符串')
  if(typeof it.usage!=='string')errors.push(p+'.usage 必须是字符串')
  if(typeof it.taboos!=='string')errors.push(p+'.taboos 必须是字符串')
  if(typeof it.enabled!=='boolean')errors.push(p+'.enabled 必须是布尔值')
  if(!Array.isArray(it.refs))errors.push(p+'.refs 必须是数组')
  else{
   const rids=new Set()
   it.refs.forEach((r,j)=>{
    const rp=`${p}.refs[${j}]`
    if(!r||typeof r!=='object'){errors.push(rp+' 无效');return}
    if(!String(r.id||'').trim())errors.push(rp+'.id 不能为空')
    else if(rids.has(r.id))errors.push(rp+' 重复 ref id '+r.id)
    else rids.add(r.id)
    const rel=normalizeRelFile(r.file)
    if(!rel)errors.push(rp+'.file 不能为空')
    else{
     try{
      const info=resolveFigureImage(rel)
      if(!info.exists)errors.push(rp+` 文件不存在：${rel}`)
     }catch(e){
      errors.push(rp+' '+e.message)
     }
    }
   })
  }
 })
 return errors
}

export function readFiguresDoc(){
 if(!fs.existsSync(FIGURES_FILE)){
  return {version:1,updatedAt:nowIso(),items:[]}
 }
 const raw=fs.readFileSync(FIGURES_FILE,'utf8').replace(/^\uFEFF/,'')
 const doc=JSON.parse(raw)
 if(!Array.isArray(doc?.items))throw Error('形象库格式错误')
 return doc
}

export function saveFiguresDoc(doc,{backup=true}={}){
 doc.version=doc.version||1
 doc.updatedAt=nowIso()
 const errors=validateFiguresDoc(doc)
 if(errors.length)throw Error('常用形象校验失败：\n'+errors.join('\n'))
 if(backup)backupFigures()
 atomicWrite(FIGURES_FILE,JSON.stringify(doc,null,2)+'\n')
 return doc
}

export function enrichFigureForApi(item){
 const refs=(item.refs||[]).map(r=>{
  const file=normalizeRelFile(r.file)
  const {sourcePath,...safe}=r
  return {...safe,file,url:'/api/figures/image?file='+encodeURIComponent(file)}
 })
 return {
  ...item,
  kindLabel:FIGURE_KIND_LABELS[item.kind]||item.kind,
  refs,
  coverUrl:refs[0]?.url||''
 }
}

export function listFigures({enabledOnly=false}={}){
 const doc=readFiguresDoc()
 const items=(doc.items||[]).filter(x=>!enabledOnly||x.enabled!==false).map(enrichFigureForApi)
 return {version:doc.version||1,updatedAt:doc.updatedAt||'',total:items.length,items}
}

export function getFigure(id){
 const doc=readFiguresDoc()
 const item=(doc.items||[]).find(x=>x.id===String(id||''))
 if(!item){const e=Error('常用形象不存在：'+id);e.statusCode=404;throw e}
 return enrichFigureForApi(item)
}

export function createFigure(body={}){
 const name=cleanStr(body.name,80)
 if(!name)throw Error('请填写形象名称')
 const kind=cleanStr(body.kind||'character',32)||'character'
 const doc=readFiguresDoc()
 const now=nowIso()
 const id='fig-'+randomBytes(4).toString('hex')
 const item={
  id,
  name,
  kind,
  tags:cleanTags(body.tags),
  summary:cleanStr(body.summary,300),
  visual:cleanStr(body.visual,2000),
  usage:cleanStr(body.usage,1500),
  taboos:cleanStr(body.taboos,1500),
  refs:[],
  enabled:body.enabled!==false,
  createdBy:'user',
  createdAt:now,
  updatedAt:now
 }
 doc.items.push(item)
 saveFiguresDoc(doc,{backup:true})
 return {item:enrichFigureForApi(item)}
}

export function updateFigure(id,patch={}){
 const sid=String(id||'')
 const doc=readFiguresDoc()
 const item=doc.items.find(x=>x.id===sid)
 if(!item){const e=Error('常用形象不存在：'+sid);e.statusCode=404;throw e}
 const previousRefs=item.refs.slice()
 const p=patch&&typeof patch==='object'?patch:{}
 if('name' in p){
  const v=cleanStr(p.name,80)
  if(!v)throw Error('形象名称不能为空')
  item.name=v
 }
 if('kind' in p){
  const v=cleanStr(p.kind,32)
  if(!v)throw Error('类别不能为空')
  item.kind=v
 }
 if('tags' in p)item.tags=cleanTags(p.tags)
 if('summary' in p)item.summary=cleanStr(p.summary,300)
 if('visual' in p)item.visual=cleanStr(p.visual,2000)
 if('usage' in p)item.usage=cleanStr(p.usage,1500)
 if('taboos' in p)item.taboos=cleanStr(p.taboos,1500)
 if('enabled' in p)item.enabled=Boolean(p.enabled)
 if('refs' in p){
  if(!Array.isArray(p.refs))throw Error('refs 必须是数组')
  const oldById=new Map((item.refs||[]).map(r=>[r.id,r]))
  item.refs=p.refs.map(r=>{
   const prev=oldById.get(String(r.id||''))
   if(!prev)throw Error('请通过图片上传接口新增参考图')
   return {
    id:prev.id,
    label:cleanStr(r.label??prev.label,160)||'参考图',
    file:prev.file,
    role:cleanStr(r.role??prev.role,80)||'参考图'
   }
  })
 }
 if(p.coverRefId){
  const idx=item.refs.findIndex(r=>r.id===String(p.coverRefId))
  if(idx>0){
   const [picked]=item.refs.splice(idx,1)
   item.refs.unshift(picked)
  }
 }
 if(p.removeRefId){
  const rid=String(p.removeRefId)
  item.refs=item.refs.filter(r=>r.id!==rid)
 }
 item.updatedAt=nowIso()
 saveFiguresDoc(doc,{backup:true})
 removeUnused(doc,previousRefs)
 return {item:enrichFigureForApi(item)}
}

function removeUnused(doc,refs){
 const keep=new Set(doc.items.flatMap(it=>it.refs.map(r=>normalizeRelFile(r.file))))
 for(const r of refs){
  if(keep.has(normalizeRelFile(r.file)))continue
  try{
   const info=resolveFigureImage(r.file)
   if(info.exists)fs.unlinkSync(info.full)
  }catch{}
 }
}

export function deleteFigure(id){
 const sid=String(id||'')
 const doc=readFiguresDoc()
 const idx=doc.items.findIndex(x=>x.id===sid)
 if(idx<0){const e=Error('常用形象不存在：'+sid);e.statusCode=404;throw e}
 const [removed]=doc.items.splice(idx,1)
 saveFiguresDoc(doc,{backup:true})
 removeUnused(doc,removed.refs)
 return {ok:true,id:removed.id}
}

export function uploadFigureImage({id,dataBase64='',label='参考图',role='参考图',setCover=false}={}){
 const sid=String(id||'')
 const doc=readFiguresDoc()
 const item=doc.items.find(x=>x.id===sid)
 if(!item){const e=Error('常用形象不存在：'+sid);e.statusCode=404;throw e}
 const raw=String(dataBase64||'')
 if(!raw)throw Error('缺少图片数据 dataBase64')
 const m=/^data:([^;,]+);base64,(.+)$/s.exec(raw)
 const b64=m?m[2]:raw
 const buf=Buffer.from(b64,'base64')
 if(!buf.length)throw Error('图片内容为空')
 if(buf.length>20*1024*1024)throw Error('单张参考图不超过 20MB')
 if(!/^[a-z0-9][a-z0-9_-]{1,63}$/i.test(sid))throw Error('形象 ID 无效')
 const fileName=randomUUID()+imageExt(buf)
 const dir=path.join(FIGURES_DIR,sid)
 for(const folder of [path.join(root,'data'),FIGURES_DIR,dir]){
  if(!fs.existsSync(folder))fs.mkdirSync(folder)
  if(fs.lstatSync(folder).isSymbolicLink())throw Error('形象目录不能使用链接')
 }
 const full=path.join(dir,fileName)
 fs.writeFileSync(full,buf,{flag:'wx'})
 const rel=`data/figures/${sid}/${fileName}`
 const nextNum=1+Math.max(0,...(item.refs||[]).map(r=>Number(String(r.id||'').replace(/^r/,''))||0))
 const ref={
  id:'r'+nextNum,
  label:cleanStr(label||'参考图',160)||'参考图',
  file:rel,
  role:cleanStr(role||'参考图',80)||'参考图'
 }
 if(setCover)item.refs.unshift(ref)
 else item.refs.push(ref)
 item.updatedAt=nowIso()
 try{saveFiguresDoc(doc,{backup:true})}catch(e){fs.unlinkSync(full);throw e}
 return {item:enrichFigureForApi(item),ref:{...ref,url:'/api/figures/image?file='+encodeURIComponent(rel)}}
}

export function formatFiguresForPrompt(selectedIds=[]){
 const {items}=listFigures({enabledOnly:true})
 if(!items.length)return '（暂无常用形象）'
 const selSet=new Set((Array.isArray(selectedIds)?selectedIds:[]).map(String))
 const selectedItems=items.filter(x=>selSet.has(x.id))
 if(!selectedItems.length)return '（未指定常用形象）'
 const header=['仅使用本次选中的形象。遵守外观、用法与禁忌，参考图标签只供定位，不能当作看过图片的依据。']
 const lines=selectedItems.map(x=>{
   const refLabels=(x.refs||[]).map(r=>`${r.label}${r.role?`（${r.role}）`:''}`).join(' / ')||'无'
  return [
   `- **${x.name}**（${x.kindLabel}｜id: ${x.id}）：${x.summary||'—'}`,
   `  - 外观锁：${x.visual||'—'}`,
   `  - 用法：${x.usage||'—'}`,
   `  - 禁忌：${x.taboos||'—'}`,
   `  - 参考图标签：${refLabels}`
  ].join('\n')
 })
 return header.join('\n')+'\n\n'+lines.join('\n')
}
