import {createServer} from 'node:http'
import {readFileSync,statSync,createReadStream,realpathSync,existsSync} from 'node:fs'
import {resolve,sep,extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {randomUUID} from 'node:crypto'
import {load,grade,categories} from '../tools/validate.mjs'
import {review,candidates,edit,locked,save,path as dataPath,deleteRow,deletions,selectionRules} from '../tools/lib.mjs'
import {collect} from '../tools/collect.mjs'
import {setupStatus} from '../tools/provider.mjs'
import {mkdirSync,writeFileSync} from 'node:fs'
import {MODELS,createScriptJob,readScriptJob,listScriptJobs,readModelMemory,addScriptFeedback} from '../tools/script-gen.mjs'
import {aiFillCandidate,fuzzySearchMemes} from '../tools/ai-review.mjs'
import {autoPickMemes} from '../tools/script-autopick.mjs'
import {getAiConfig,setAiController} from '../tools/ai-controller.mjs'
import {effortOptions,withReasoningEffort} from '../tools/reasoning-effort.mjs'
import {listFigures,createFigure,updateFigure,deleteFigure,uploadFigureImage,resolveFigureImage} from '../tools/figures.mjs'
import {handleStudio} from './studio-routes.mjs'

const port=Number(parseArgs({options:{port:{type:'string',default:'8787'}}}).values.port)
if(!Number.isInteger(port)||port<1||port>65535)throw Error('端口无效')
const host='127.0.0.1:'+port,origin='http://'+host
const read=f=>readFileSync(new URL(f,import.meta.url),'utf8')
const mediaRoot=resolve(fileURLToPath(new URL('../media',import.meta.url)))

const MEDIA_MIME={
 '.jpg':'image/jpeg',
 '.jpeg':'image/jpeg',
 '.png':'image/png',
 '.webp':'image/webp',
 '.gif':'image/gif',
 '.svg':'image/svg+xml',
 '.avif':'image/avif',
 '.mp4':'video/mp4',
 '.webm':'video/webm',
 '.mov':'video/quicktime',
 '.mp3':'audio/mpeg',
 '.wav':'audio/wav'
}

const files=new Map([
 ['/',['public/index.html','text/html']],
 ['/index.html',['public/index.html','text/html']],
 ['/app.js',['public/app.js','text/javascript']],
 ['/reasoning-ui.js',['public/reasoning-ui.js','text/javascript']],
 ['/style.css',['public/style.css','text/css']],
 ['/studio',['public/studio.html','text/html']],
 ['/studio.html',['public/studio.html','text/html']],
 ['/studio.css',['public/studio.css','text/css']],
 ['/studio.js',['public/studio.js','text/javascript']],
 ['/studio-screen.js',['public/studio-screen.js','text/javascript']],
 ['/studio-screen.css',['public/studio-screen.css','text/css']],
 ['/studio-recipe.mjs',['public/studio-recipe.mjs','text/javascript']],
 ['/studio-desk.mjs',['public/studio-desk.mjs','text/javascript']],
 ['/studio-desk.css',['public/studio-desk.css','text/css']],
 ['/setup',['setup.html','text/html']],
 ['/setup.js',['setup.js','text/javascript']],
 ['/demo',['example.md','text/plain']]
])

const dataDir=new URL('../data/',import.meta.url)
mkdirSync(dataDir,{recursive:true})
for(const f of ['memes.json','candidates.json']){
 try{writeFileSync(new URL(f,dataDir),'[]\n',{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}
}
const jobs=new Map()

function run({keywords,limit,dryRun}){
 if([...jobs.values()].some(j=>j.state==='running'))throw Error('已有任务运行中')
 const jobId=randomUUID(),job={state:'running',logs:[],startedAt:new Date().toISOString(),keywords:String(keywords||''),dryRun:dryRun===true}
 if(jobs.size>=50)jobs.delete(jobs.keys().next().value)
 jobs.set(jobId,job)
 setImmediate(async()=>{
  try{
   job.result=await collect({keywords,limit,dryRun:dryRun===true},s=>job.logs.push(s))
   job.state=job.result.errors?'需要人工处理':'完成'
  }catch(e){
   job.state='失败'
   job.logs.push(e.message)
  }
 })
 return {jobId}
}

function normalizeMedia(raw){
 if(raw===undefined||raw===null)return []
 if(!Array.isArray(raw))throw Error('media 必须是数组')
 const out=[]
 for(const item of raw){
  if(!item||typeof item!=='object'||Array.isArray(item))throw Error('media 项格式错误')
  const url=typeof item.url==='string'?item.url.trim():''
  const local=typeof item.local==='string'?item.local.trim():''
  if(!url&&!local)throw Error('每条媒体至少需要 url 或 local')
  const probe=(local||url).split(/[?#]/)[0].toLowerCase()
  const inferred=/\.(mp4|webm)$/.test(probe)?'video':'image'
  const type=item.type??inferred
  if(type!=='image'&&type!=='video')throw Error('媒体 type 仅支持 image 或 video')
  const entry={type}
  if(url)entry.url=url
  if(local)entry.local=local
  if(typeof item.caption==='string'&&item.caption.trim())entry.caption=item.caption.trim()
  entry.source=typeof item.source==='string'&&item.source.trim()?item.source.trim():'人工录入'
  if(typeof item.credit==='string'&&item.credit.trim())entry.credit=item.credit.trim()
  if(typeof item.poster==='string'&&item.poster.trim())entry.poster=item.poster.trim()
  out.push(entry)
 }
 return out
}

function approveCandidate(b){
 const media=normalizeMedia(b.media)
 const result=review('approve',{...b,id:b.id??b.candidateId})
 if(media.length){
  locked(()=>{
   const rows=load(),row=rows.find(x=>x.id===result.row.id)
   if(row){
    row.media=media
    load(rows)
    save(dataPath('memes.json'),rows)
    result.row=row
   }
  })
 }
 return result
}

function serveMedia(req,res,rawPath,p,json){
 if(/(^|[\\/])\.\.([\\/]|$)|%2e%2e|%5c|\\|%00/i.test(rawPath))return json({error:'非法路径'},403)
 let rel
 try{rel=decodeURIComponent(p.slice('/media/'.length))}catch{return json({error:'非法路径'},400)}
 if(!rel||rel.startsWith('/')||rel.includes('..')||rel.includes('\\')||rel.includes('\0'))return json({error:'非法路径'},403)
 const full=resolve(mediaRoot,rel)
 if(!full.startsWith(mediaRoot+sep))return json({error:'非法路径'},403)
 if(!existsSync(mediaRoot)||!existsSync(full))return json({error:'媒体文件不存在'},404)
 let st,realRoot,realFile
 try{
  st=statSync(full)
  if(!st.isFile())return json({error:'媒体文件不存在'},404)
  realRoot=realpathSync(mediaRoot)
  realFile=realpathSync(full)
 }catch{return json({error:'媒体文件不存在'},404)}
 if(!realFile.startsWith(realRoot+sep))return json({error:'非法路径'},403)
 const mime=MEDIA_MIME[extname(realFile).toLowerCase()]||'application/octet-stream'
 if(mime==='image/svg+xml')res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'")
  res.setHeader('Content-Type',mime)
 res.setHeader('Accept-Ranges','bytes')
 res.setHeader('X-Content-Type-Options','nosniff')
 if(req.method==='HEAD'){
  res.setHeader('Content-Length',st.size)
  res.writeHead(200)
  return res.end()
 }
 const range=req.headers.range
 if(range&&/^bytes=\d*-\d*$/.test(range)){
  const [sStr,eStr]=range.slice(6).split('-')
  const start=sStr?Number(sStr):Math.max(0,st.size-Number(eStr||0))
  const end=eStr?Math.min(st.size-1,Number(eStr)):st.size-1
  if(Number.isNaN(start)||Number.isNaN(end)||start>end||start>=st.size){
   res.writeHead(416,{'Content-Range':'bytes */'+st.size})
   return res.end()
  }
  res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${st.size}`,'Content-Length':end-start+1})
  return createReadStream(realFile,{start,end}).pipe(res)
 }
 res.setHeader('Content-Length',st.size)
 res.writeHead(200)
 createReadStream(realFile).pipe(res)
}

function buildOverview(){
 const rows=load(),cs=candidates()
 const grades=Object.fromEntries(rows.map(x=>[x.id,grade(x)]))
 const heat=Object.fromEntries([...'SABC?'].map(g=>[g,rows.filter(x=>grades[x.id][0]===g).length]))
 const order='SABC?'
 const catStats=categories.map(name=>{
  const list=rows.filter(x=>x.category===name)
  const sorted=[...list].sort((a,b)=>order.indexOf(grades[a.id][0])-order.indexOf(grades[b.id][0])||(b.heat?.value||0)-(a.heat?.value||0)||b.memorability-a.memorability)
  const best=sorted[0]?grades[sorted[0].id]:'?'
  const avg=k=>list.length?Number((list.reduce((s,x)=>s+x[k],0)/list.length).toFixed(1)):null
  return {
   name,
   count:list.length,
   active:list.filter(x=>x.status==='active').length,
   caution:list.filter(x=>x.status==='caution').length,
   banned:list.filter(x=>x.status==='banned').length,
   noPlays:list.filter(x=>grades[x.id]==='?').length,
   bestGrade:best,
   avgMemorability:avg('memorability'),
   avgTransferability:avg('transferability'),
   topNames:sorted.slice(0,3).map(x=>x.name)
  }
 })
 return {
  total:rows.length,
  active:rows.filter(x=>x.status==='active').length,
  caution:rows.filter(x=>x.status==='caution').length,
  banned:rows.filter(x=>x.status==='banned').length,
  noPlays:rows.filter(x=>grades[x.id]==='?').length,
  provisional:rows.filter(x=>grades[x.id].endsWith('~')).length,
  heat,
  grades,
  categories:catStats,
  candidates:{
   total:cs.length,
   pending:cs.filter(x=>x.status==='pending').length,
   approved:cs.filter(x=>x.status==='approved').length,
   rejected:cs.filter(x=>x.status==='rejected').length
  }
 }
}

createServer(async(req,res)=>{
 function json(v,status=200){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(v))
 }
 try{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Pragma','no-cache')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  if(req.headers['sec-fetch-site']==='cross-site')return json({error:'仅限本机同源'},403)
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; media-src 'self' https: http: blob:; frame-ancestors 'none'; base-uri 'none'")
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin)return json({error:'仅限本机同源'},403)
  const rawPath=(req.url||'/').split('?')[0]
  if(/^\/media(\/|$)/i.test(rawPath)&&/(^|[\\/])\.\.([\\/]|$)|%2e%2e|%5c|\\|%00/i.test(rawPath))return json({error:'非法路径'},403)
  const {pathname:p,searchParams:q}=new URL(req.url,origin)
  if(req.method==='GET'||req.method==='HEAD'){
   if(p==='/favicon.ico'){res.writeHead(204);return res.end()}
   if(p.startsWith('/media/'))return serveMedia(req,res,rawPath,p,json)
   if(files.has(p)){
    const [file,type]=files.get(p)
    if(!existsSync(new URL(file,import.meta.url))){res.writeHead(404,{'Content-Type':'application/json; charset=utf-8'});return res.end(JSON.stringify({error:'文件不存在'}))}
    const s=read(file)
    res.setHeader('Content-Type',type+'; charset=utf-8')
    res.setHeader('Content-Length',Buffer.byteLength(s,'utf8'))
    res.writeHead(200)
    return res.end(req.method==='HEAD'?undefined:s)
   }
   if(p.startsWith('/api/studio/')&&(req.method==='GET'||p==='/api/studio/media'||p.startsWith('/api/studio/play/'))){if(await handleStudio({method:req.method,p,q,req,res,json}))return}
   if(p==='/api/figures/image'){
    const info=resolveFigureImage(q.get('file')||'')
    if(!info.exists)return json({error:'形象参考图不存在'},404)
    res.setHeader('Content-Type',info.mime)
    res.setHeader('Content-Length',info.size)
    res.setHeader('X-Content-Type-Options','nosniff')
    if(info.mime==='image/svg+xml')res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'")
    res.writeHead(200)
    return req.method==='HEAD'?res.end():createReadStream(info.full).pipe(res)
   }
   if(req.method==='GET'){
    if(p==='/api/figures')return json(listFigures({enabledOnly:q.get('enabled')==='1'}))
    if(p==='/api/memes')return json(load())
    if(p==='/api/candidates')return json(candidates())
    if(p==='/api/deletions')return json({items:deletions(),rules:selectionRules()})
    if(p==='/api/stats'){
     const rows=load(),grades=Object.fromEntries(rows.map(x=>[x.id,grade(x)]))
     return json({total:rows.length,categories,heat:Object.fromEntries([...'SABC?'].map(g=>[g,rows.filter(x=>grade(x)[0]===g).length])),pending:rows.filter(x=>x.status==='caution').length,grades})
    }
    if(p==='/api/overview')return json(buildOverview())
    if(p==='/api/setup')return json(setupStatus())
    if(p==='/api/ai/config')return json(getAiConfig())
    if(p==='/api/script/models')return json(Object.values(MODELS).map(m=>({id:m.id,label:m.label,vendor:m.vendor,desc:m.desc,...effortOptions(m.id)})))
    if(p==='/api/script/job')return json(readScriptJob(q.get('id')))
    if(p==='/api/script/jobs')return json(listScriptJobs())
    if(p==='/api/script/memory')return json(readModelMemory(q.get('model')||''))
    if(p==='/api/collect/status'){const j=jobs.get(q.get('jobId'));return j?json(j):json({error:'任务不存在'},404)}
   }
  }
  if(req.method==='POST'||(req.method==='PATCH'&&(p==='/api/studio/project'||p==='/api/figures'))||(req.method==='DELETE'&&p==='/api/figures')){
   let b={}
   const needsBody=!(req.method==='DELETE'&&q.get('id')&&!req.headers['content-type'])
   if(needsBody){
    if(req.headers['content-type']?.split(';')[0]!=='application/json')throw Error('需要 application/json')
    let raw=''
    req.setEncoding('utf8')
    const bodyLimit=p==='/api/studio/refs'||p==='/api/studio/script/extract'||p==='/api/figures/image'||p==='/api/studio/project/music/upload'||p==='/api/studio/project/music/local'?48*1024*1024:p.startsWith('/api/studio/')?4*1024*1024:256*1024
    for await(const chunk of req){raw+=chunk;if(raw.length>bodyLimit)throw Error('请求过长')}
    b=raw.trim()?JSON.parse(raw):{}
   }
   // 临时强度与业务数据分离，不能由项目/配置保存接口写回默认值。
   const effort=b?.reasoningEffort
   if(effort!==undefined)delete b.reasoningEffort
   return await withReasoningEffort(effort,async()=>{
    if(p==='/api/figures'){
     if(req.method==='POST')return json(createFigure(b),201)
     if(req.method==='PATCH')return json(updateFigure(b.id,b.patch||b))
     if(req.method==='DELETE')return json(deleteFigure(b.id||q.get('id')))
    }
    if(req.method==='POST'&&p==='/api/figures/image')return json(uploadFigureImage(b),201)
    if(p.startsWith('/api/studio/')){if(await handleStudio({method:req.method,p,q,b,req,res,json}))return}
    if(p==='/api/ai/config')return json(setAiController(b.controller))
    if(p==='/api/candidates/add')return json(await collect({keywords:b.keywords},()=>{}),201)
    if(p==='/api/collect/run')return json(run(b),202)
    if(p==='/api/script/auto-pick')return json(await autoPickMemes(b))
    if(p==='/api/script/run')return json(createScriptJob(b),202)
    if(p==='/api/script/feedback')return json(addScriptFeedback(b))
    if(p==='/api/memes/fuzzy-search')return json(await fuzzySearchMemes(b.query))
    if(p==='/api/candidates/ai-fill')return json(await aiFillCandidate(b.id??b.candidateId))
    if(p==='/api/candidates/approve')return json(approveCandidate(b))
    if(p==='/api/candidates/reject')return json(review('reject',{...b,id:b.id??b.candidateId}))
    if(/^\/api\/memes\/[^/]+\/delete$/.test(p))return json(deleteRow(decodeURIComponent(p.split('/')[3]),b.reason))
    if(/^\/api\/memes\/[^/]+$/.test(p))return json(edit(p.split('/').pop(),b))
    return json({error:'路径不存在'},404)
   })
  }
  json({error:'路径不存在'},404)
 }catch(e){json({error:e.message},e.statusCode===404?404:400)}
}).on('error',e=>{
 console.error(e.code==='EADDRINUSE'?'端口 '+port+' 已占用，请用 --port 更换':e.message)
 process.exitCode=1
}).listen(port,'127.0.0.1',()=>console.log(origin))
