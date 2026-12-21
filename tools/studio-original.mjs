// Resolve a library selection by ID, never by a path received in a browser link.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {candidates} from './lib.mjs'
import {mediaKind} from './studio-store.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const mediaRoot=path.join(root,'media')
const library=()=>JSON.parse(fs.readFileSync(path.join(root,'data/memes.json'),'utf8').replace(/^\uFEFF/,''))
const isFile=f=>{try{return fs.statSync(f).isFile()&&mediaKind(f)==='video'}catch{return false}}
function localMedia(file){
 if(!file)return ''
 const f=path.resolve(root,String(file).replace(/^\/media\//,'media/'))
 if(!isFile(f))return ''
 const rel=path.relative(fs.realpathSync(mediaRoot),fs.realpathSync(f))
 return !path.isAbsolute(rel)&&!rel.startsWith('..')?f:''
}
function sourceInfo(row,candidate=false){
 const videos=[]
 function add(key,label,file,url){
  const preview=file?.startsWith(mediaRoot+path.sep)?'/media/'+path.relative(mediaRoot,file).split(path.sep).map(encodeURIComponent).join('/'):''
  if(file||/^https?:\/\//i.test(url||''))videos.push({key,label,preview,file,url:file?'':url})
 }
 if(candidate){
  if(/^cand-[\da-z-]+$/i.test(row.id))add('clip','已下载的采集视频',localMedia(`media/candidates/${row.id}/clip.mp4`))
 }else{
  for(const [i,media] of (Array.isArray(row.media)?row.media:[]).entries()){
   if(media?.type==='video')add('media-'+i,media.caption||`视频 ${i+1}`,localMedia(media.local||media.path||media.file),media.url)
  }
  const original=row.motion?.sourceVideo||(row.motion?.refType==='video'?row.motion.refPath:'')
  if(original){const file=path.resolve(root,original);if(isFile(file))add('original','原始动作视频',file)}
  if(row.mediaFile)add('legacy','本地视频',localMedia(row.mediaFile))
 }
 return {id:row.id,name:row.name,category:candidate?'采集候选':row.category,candidate,videos}
}
export function replicationLibrary(){
 return [...library().filter(m=>m.status!=='banned').map(m=>sourceInfo(m)),...candidates().filter(c=>c.status!=='rejected').map(c=>sourceInfo(c,true))]
 .map(r=>({...r,videos:r.videos.map(({key,label,preview,url})=>({key,label,preview,remote:!!url}))}))
}
export function originalSelection(source){
 const candidate=source.kind==='candidate'
 const row=(candidate?candidates():library()).find(m=>m.id===source.memeId)
 if(!row||['banned','rejected'].includes(row.status))throw Error('选中的梗或候选已不存在或被禁用，请重新选择')
 const info=sourceInfo(row,candidate)
 const chosen=source.videoKey?info.videos.find(v=>v.key===source.videoKey):info.videos[0]
 return {chosen,row}
}
const trim=(v,n=400)=>String(v||'').trim().slice(0,n)
export const MODES={exact:'1:1 原样复刻',replace:'指定微调',remix:'自由融梗'}
export function replicationPlan(source){
 const mode=source.mode||'template'
 if(mode==='template'&&source.kind!=='candidate')return null
 if(!Object.hasOwn(MODES,mode))throw Error('请为原片选择复刻模式')
 if(!['meme','candidate','path','url'].includes(source.kind))throw Error('高还原复刻必须使用真实视频，不能用图片或文本代替')
 let chosen,origin
 if(['meme','candidate'].includes(source.kind)){
  const hit=originalSelection(source)
  chosen=hit.chosen;origin={id:hit.row.id,name:hit.row.name}
  if(source.overridePath?.trim())chosen={file:source.overridePath.trim()}
 }else chosen=source.kind==='path'?{file:source.path}:{url:source.url}
 if(!chosen||(!chosen.file&&!chosen.url))throw Error('未找到这段原视频。请补本地视频路径或提供媒体直链；封面、骨架和网页不能替代原片。')
 if(chosen.file&&(!path.isAbsolute(chosen.file)||!isFile(chosen.file)))throw Error('请选择存在的本地视频文件（绝对路径），不能用图片替代')
 if(chosen.url&&(!/^https?:\/\//i.test(chosen.url)||/\.(jpe?g|png|gif|webp)(?:\?|$)/i.test(chosen.url)))throw Error('需要 HTTP(S) 视频直链')
 const visual=mode==='exact'?'':trim(source.visual,1600),dialogue=mode==='exact'?'':trim(source.dialogue,1600)
 if(mode==='replace'&&!visual&&!dialogue)throw Error('请填写至少一项画面或台词微调；不改请选 1:1 原样复刻')
 let memes=[]
 if(mode==='remix'){
  const ids=[...new Set(source.mixIds||[])];if(ids.length>3)throw Error('最多指定三个梗')
  const all=library().filter(m=>m.status!=='banned')
  const options=ids.length?ids.map(id=>{const m=all.find(x=>x.id===id);if(!m)throw Error('所选融梗条目已失效');return m}):all.filter(m=>m.id!==origin?.id)
  memes=options.map(m=>({id:m.id,name:m.name,signature:trim(m.signature,ids.length?320:40),...(ids.length?{usage:trim(m.howToUse),mechanism:trim(m.understanding?.mechanism)}:{})}))
 }
 return {mode,visual,dialogue,origin,chosen,memes,muteTranscript:source.muteTranscript===true,requested:mode==='remix'&&Boolean(source.mixIds?.length),bindVideo:source.bindVideo!==false}
}
