import path from 'node:path'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {getProject,updateTask} from './studio-store.mjs'
import {pollAndDownload} from './studio-platform.mjs'

const [id,taskId]=process.argv.slice(2)
function stamp(date){
 const d=new Date(date||Date.now())
 if(!Number.isFinite(+d))throw Error('任务提交时间无效')
 const pad=n=>String(n).padStart(2,'0')
 return d.getFullYear()+pad(d.getMonth()+1)+pad(d.getDate())+'-'+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds())
}
let log=[]
try{
 const p=getProject(id),task=p.tasks.find(t=>t.id===taskId)
 if(!task)throw Error('任务不存在')
 log=[...task.log]
 const scene=p.scenes.find(s=>s.id===task.sceneId)
 if(!scene)throw Error('任务对应片场不存在')
 const outDir=path.join(p.dirPath,'视频素材/生成')
 const base='片场'+scene.index+'-'+stamp(task.submittedAt)
 // 每个 worker 独立下载，完成后用硬链接独占发布，避免覆盖同秒提交的成片。
 const staging=randomUUID()+'.part'
 let fileName=base+'.mp4'
 const {url,file}=await pollAndDownload({msgId:task.aiMessageId,modelId:task.modelId,outDir,fileName:staging,onLog(line){
  log.push(line)
  updateTask(id,taskId,{log})
 }})
 for(let n=2;;n++){
  try{fs.linkSync(file,path.join(outDir,fileName));break}
  catch(e){
   if(e.code!=='EEXIST')throw e
   fileName=base+'-'+n+'.mp4'
  }
 }
 try{fs.unlinkSync(file)}catch{log.push('下载临时文件未清理')}
 const resultFile='视频素材/生成/'+fileName
 updateTask(id,taskId,{status:'completed',resultFile,remoteUrl:url,error:'',finishedAt:new Date().toISOString(),log:[...log,'已下载 '+resultFile]})
}catch(e){
 const error=String(e.message||e).slice(-500)
 console.error(error)
 process.exitCode=1
 try{updateTask(id,taskId,{status:'failed',error,finishedAt:new Date().toISOString(),log:[...log,'失败 '+error]})}
 catch(err){console.error('无法保存任务状态',err.message)}
}
