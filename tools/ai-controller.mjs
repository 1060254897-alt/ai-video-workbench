import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {extname} from 'node:path'
import {provider,send,setupStatus} from './provider.mjs'
import {effortOptions} from './reasoning-effort.mjs'

const choice=new URL('../data/controller.json',import.meta.url)
export const CONTROLLERS=[
 {id:'writer',label:'创作主控',desc:'选梗、写稿、分镜、提示词与自审'},
 {id:'reviewer',label:'独立审稿',desc:'盲审或交叉检查，建议使用不同模型'},
 {id:'vision',label:'视觉分析',desc:'需要多模态图片输入，供参考图与视频抽帧分析'}
].map(c=>({...c,kind:'chat',vision:c.id==='vision'}))
export function listAiControllers(){
 const state=setupStatus()
 return CONTROLLERS.map(c=>({...c,available:state.find(s=>s.id===c.id).ready,...effortOptions(c.id)}))
}
export function getAiController(){
 let selected='writer'
 try{selected=JSON.parse(readFileSync(choice,'utf8')).controller}catch{}
 const opts=listAiControllers().filter(c=>c.available)
 return (opts.find(c=>c.id===selected))?.id||'writer'
}
export const getAiConfig=()=>({controller:getAiController(),options:listAiControllers()})
export function setAiController(id){
 if(!CONTROLLERS.some(c=>c.id===id))throw Error('未知主控')
 provider(id)
 mkdirSync(new URL('../data/',import.meta.url),{recursive:true})
 writeFileSync(choice,JSON.stringify({controller:id}))
 return getAiConfig()
}
export function extractJson(text){
 const t=String(text||'').trim()
 for(const s of [t,t.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1],t.slice(t.indexOf('{'),t.lastIndexOf('}')+1)]){
  if(s)try{return JSON.parse(s)}catch{}
 }
 throw Error('模型未返回可解析的 JSON，请确认模型支持结构化输出')
}
export async function runController({system,user,images=[],maxTokens=2500,timeoutMs=240000,controller,textOnly=false}={}){
 if(textOnly&&images.length)throw Error('文字任务不接收附件')
 const id=images.length?'vision':controller||getAiController(),opt=CONTROLLERS.find(c=>c.id===id)
 if(!opt)throw Error('未知主控模型，请重新选择')
 const t=Date.now(),service=provider(id)
 const content=images.length?[{type:'text',text:String(user)},...images.map(file=>{
  const type={'.png':'png','.jpg':'jpeg','.jpeg':'jpeg','.gif':'gif','.webp':'webp'}[extname(file).toLowerCase()]
  if(!type)throw Error('视觉输入必须是 PNG、JPEG、GIF 或 WebP')
  return {type:'image_url',image_url:{url:`data:image/${type};base64,${readFileSync(file).toString('base64')}`}}
 })]:String(user)
 const messages=[...(system?[{role:'system',content:String(system)}]:[]),{role:'user',content}]
 const res=await send(service,'/chat/completions',{body:{model:service.model,messages,max_tokens:Math.min(service.max,maxTokens),stream:false},timeout:timeoutMs})
 const text=res?.choices?.[0]?.message?.content
 if(typeof text!=='string'||!text.trim())throw Error('模型未返回文本，请检查模型协议和输出限额')
 return {controller:id,label:opt.label,model:id,text:text.trim(),usage:res.usage||null,elapsedMs:Date.now()-t}
}
