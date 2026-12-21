import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {pipeline} from 'node:stream/promises'
import {Transform} from 'node:stream'
import {setTimeout as wait} from 'node:timers/promises'
import {provider,send} from './provider.mjs'

export const PLATFORM_MODELS=[
 {id:'video',label:'标准视频',maxDuration:15,maxRefs:{image:9,video:3,audio:3},desc:'VIDEO_MODEL · 最长 15 秒'},
 {id:'video-long',label:'长片场',maxDuration:30,maxRefs:{image:30,video:10,audio:10},desc:'VIDEO_LONG_MODEL · 最长 30 秒'},
 {id:'video-fast',label:'快速试片',maxDuration:15,maxRefs:{image:9,video:3,audio:3},desc:'VIDEO_FAST_MODEL · 最长 15 秒'}
]
export function extractMentionSlots(promptText){
 const slots=re=>[...new Set(String(promptText).matchAll(re).map(m=>+m[1]))].sort((a,b)=>a-b)
 return {image:slots(/@(?:图片|图)(\d+)/g),audio:slots(/@音频(\d+)/g),video:slots(/@视频(\d+)/g)}
}
export async function platformLogin(id){provider(id);return {ok:true}}
export async function ensureVideoSession(){return {sessionId:randomUUID()}}
export async function uploadAsset({kind,file}){
 const type={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.mp3':'audio/mpeg','.wav':'audio/wav','.aac':'audio/aac','.m4a':'audio/mp4'}[path.extname(file).toLowerCase()]
 if(!type?.startsWith(kind+'/')||fs.statSync(file).size>48*1024**2)throw Error('参考素材类型无效或超过 48 MB')
 return {url:`data:${type};base64,${fs.readFileSync(file).toString('base64')}`}
}
const validId=id=>/^[a-zA-Z0-9_-]{1,160}$/.test(String(id??''))
export async function submitVideo({sessionId,promptFile,imgs=[],auds=[],vids=[],dur,resolution,ratio,modelId}){
 const profile=PLATFORM_MODELS.find(m=>m.id===modelId)
 if(!profile||!Number.isInteger(+dur)||+dur<4||+dur>profile.maxDuration)throw Error('请明确填写符合档位限制的视频秒数（至少 4 秒）')
 const service=provider(modelId)
 const body={model:service.model,prompt:fs.readFileSync(promptFile,'utf8'),duration:+dur,resolution,ratio,images:imgs,audio:auds,videos:vids}
 const res=await send(service,'/videos',{body})
 if(!validId(res?.id))throw Error('网关未返回有效任务 ID。请在服务端核实，不要重复提交')
 return {sessionId,aiMessageId:String(res.id),status:'processing'}
}
export async function pollAndDownload({msgId,modelId,outDir,fileName,timeoutSec=900,onLog}){
 if(!validId(msgId)||!fileName||path.basename(fileName)!==fileName)throw Error('任务参数错误')
 const service=provider(modelId),route='/videos/'+msgId,end=Date.now()+timeoutSec*1000
 while(Date.now()<end){
  const {status}=await send(service,route,{timeout:30000})
  if(status==='completed'){
   const response=await send(service,route+'/content',{raw:true,timeout:180000})
   if(!response.headers.get('content-type')?.startsWith('video/mp4'))throw Error('网关应返回 video/mp4 文件')
   const file=path.join(outDir,fileName)
   let size=0
   await pipeline(response.body,new Transform({transform(chunk,enc,cb){size+=chunk.length;cb(size>512*1024**2?Error('视频超过 512 MB'):null,chunk)}}),fs.createWriteStream(file,{flags:'wx'}))
   if(!size)throw Error('视频为空')
   onLog?.('已接收视频 '+size+' 字节');return {url:'',file}
  }
  if(!['queued','processing','in_progress'].includes(status))throw Error('网关任务失败或状态未知，请查看原任务')
  await wait(10000)
 }
 throw Error('等待超时，请向网关查询原任务')
}
