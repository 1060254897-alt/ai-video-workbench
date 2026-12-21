import fs from 'node:fs'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {getProject,jobDir,write} from './studio-store.mjs'
import {parseCsv,serializeCsv,csvView,saveCsv,applyCsv} from './studio-csv.mjs'
import {catalog,saveSkills,skillsView} from './studio-skills.mjs'
import {classify,manual,review,decide,disableReview} from './studio-review.mjs'
import {analyze,applyTemplate} from './studio-replicate.mjs'
import {stickman} from './studio-stickman.mjs'
import {artifacts,workflow,dryRun} from './studio-workflow.mjs'
import {generateImage} from './studio-image.mjs'
import {musicView,saveMusicConfig,musicSearch,pickExternal,uploadMusic,attachLocalMusic,analyzeTheme} from './studio-music.mjs'
import {roughcutView,syncRoughcutClips,saveRoughcutClips,renderRoughcut} from './studio-roughcut.mjs'
import {packageView,renderPackage} from './studio-package.mjs'
import {libraryView,scanBsegments,saveBsegmentItem,deleteBsegmentItem,uploadBsegment,bsegmentsView,saveBsegs,renderBsegs} from './studio-bsegments.mjs'
import {iterateLibrary,scanIterate,applyIterate} from './studio-iterate.mjs'

const jobs=new Map()
const replicateJobs=new Map()
function startReplication(body){
 const id=body.projectId
 if(!id)return startJob('replicate',phase=>analyze(body,phase))
 if(replicateJobs.has(id))throw Error('该项目正在分析原片，请稍后刷新查看结果，不要重复提交')
 const job=startJob('replicate',async phase=>{
  try{return await analyze(body,phase)}finally{replicateJobs.delete(id)}
 })
 replicateJobs.set(id,job.jobId)
 return job
}
const jobFile=id=>path.join(jobDir,id+'.json')
function persist(j){
 fs.mkdirSync(jobDir,{recursive:true})
 write(jobFile(j.id),JSON.stringify(j))
 jobs.set(j.id,j)
 if(jobs.size>80)jobs.delete(jobs.keys().next().value)
}
// The browser knows the receipt ID before sending. A lost response or refresh can
// therefore query the original rewrite without charging another model call.
export function startJob(kind,run,request){
 const token=kind==='iterate'&&request?.requestId
 if(token&&!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(token))throw Error('无效改编请求编号')
 const id='sj-'+(token||randomUUID()),createdAt=new Date().toISOString()
 const fingerprint=token?createHash('sha256').update(JSON.stringify(request)).digest('hex'):''
 if(token){
  const old=viewJob(id)
  if(old){
   if(old.kind!==kind||old.fingerprint!==fingerprint)throw Error('该请求已对应另一份改编稿，先核对原任务')
   return {jobId:id}
  }
 }
 const job={id,kind,phase:'准备中',status:'running',createdAt,result:null,error:'',...(token?{fingerprint}:{})}
 persist(job)
 setImmediate(async()=>{
  try{
   job.result=await run(phase=>{job.phase=phase;persist(job)},id)
   job.status='done'
  }catch(e){
   job.error=String(e.message||e).replace(/Bearer\s+\S+|sk-[\w-]+/gi,'***')
   job.status='failed'
  }
  job.phase=job.status
  job.finishedAt=Date.now()
  persist(job)
 })
 return {jobId:id}
}
export function viewJob(id){
 if(!/^sj-[a-f0-9-]{36}$/.test(id))return
 const j=jobs.get(id)||(fs.existsSync(jobFile(id))&&JSON.parse(fs.readFileSync(jobFile(id),'utf8')))
 if(!j)return
 const elapsedMs=(j.finishedAt||Date.now())-Date.parse(j.createdAt)
 if(j.status==='running'&&elapsedMs>1800000){
  Object.assign(j,{status:'failed',phase:'failed',error:'任务超过 30 分钟或服务中断',finishedAt:Date.now()})
  persist(j)
 }
 return {...j,state:j.status,type:j.kind,startedAt:j.createdAt,elapsedMs,elapsedSec:Math.round(elapsedMs/1000)}
}
const reads={
 'skills/catalog':()=>({skills:catalog()}),
 'project/csv':id=>csvView(getProject(id)),
 'project/skills':id=>skillsView(getProject(id)),
 'project/workflow':id=>workflow(getProject(id)),
 'project/artifacts':id=>artifacts(getProject(id)),
 'project/music':id=>musicView(id),
 'project/roughcut':id=>roughcutView(id),
 'project/package':id=>packageView(id),
 'bsegments/library':()=>libraryView(),
 'project/bsegments':id=>bsegmentsView(id),
 'iterate/library':()=>iterateLibrary()
}
const posts={
 'csv/parse':b=>parseCsv(b.csvText),
 'csv/serialize':b=>({csvText:serializeCsv(b.columns,b.rows)}),
 'project/csv':saveCsv,
 'project/csv/apply':b=>applyCsv(getProject(b.id)),
 'project/replicate/apply':applyTemplate,
 'project/stickman/generate':b=>stickman(b),
 'project/stickman/redraw':b=>stickman(b,true),
 'project/skills/classify':b=>classify(getProject(b.id),b.controller),
 'project/skills':b=>saveSkills(getProject(b.id),b),
 'project/review/decide':decide,
 'project/workflow/dry-run':b=>dryRun(getProject(b.id),b.target),
 'project/music/config':saveMusicConfig,
 'project/music/pick':pickExternal,
 'project/music/upload':uploadMusic,
 'project/music/local':attachLocalMusic,
 'project/roughcut/sync':b=>syncRoughcutClips(b.id,{forceReset:Boolean(b.forceReset)}),
 'project/roughcut/clips':b=>saveRoughcutClips(b.id,b.clips),
 'bsegments/scan':b=>scanBsegments(b),
 'bsegments/item':b=>saveBsegmentItem(b),
 'bsegments/item/delete':b=>deleteBsegmentItem(b),
 'bsegments/upload':b=>uploadBsegment(b),
 'project/bsegments/save':b=>saveBsegs(b),
 'iterate/scan':b=>scanIterate(b)
}
export async function handleV2(method,key,q,b,json){
 if(method==='GET'&&Object.hasOwn(reads,key))json(reads[key](q.get('id')))
 else if(method!=='POST')return false
 else if(Object.hasOwn(posts,key))json(await posts[key](b))
 else if(key==='replicate/analyze')json(startReplication(b),202)
 else if(key==='project/image/generate')json(startJob('image',phase=>generateImage(b,phase)),202)
 else if(key==='project/music/search')json(startJob('music',phase=>musicSearch(b,phase)),202)
 else if(key==='project/music/theme')json(startJob('music',phase=>analyzeTheme(b,phase)),202)
 else if(key==='project/roughcut/render')json(startJob('roughcut',phase=>renderRoughcut(b.id,{clips:b.clips},phase)),202)
 else if(key==='project/package/render'){
  const project=getProject(b.id),original=Boolean(project.recipe||project.scriptSource?.analysisId)
  const opts=original?{autoMusic:b.autoMusic===true,logo:b.logo===true,subtitles:false}:{autoMusic:b.autoMusic!==false,logo:b.logo!==false}
  json(startJob('package',phase=>renderPackage(b.id,opts,phase)),202)
 }
 else if(key==='project/bsegments/render')json(startJob('bsegments',phase=>renderBsegs(b.id,phase)),202)
 else if(key==='iterate/apply')json(startJob('iterate',phase=>applyIterate(b,phase),b),202)
 else if(key==='project/review/run'){
  if(b.mode==='off')json(disableReview(b))
  else if(b.mode==='manual')json(manual(b))
  else if(['blind','self'].includes(b.mode))json(startJob('review',phase=>review(b,phase)),202)
  else throw Error('审核模式无效')
 }else return false
 return true
}
