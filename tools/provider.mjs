import {readFileSync} from 'node:fs'
import {parseEnv} from 'node:util'

const configFile=new URL('../.env',import.meta.url)
const labels={writer:'写作与分镜',reviewer:'独立审稿',vision:'视觉分析',image:'图像生成',video:'标准视频','video-long':'长片场视频','video-fast':'快速试片'}
// Only read the explicit workbench file. Never inherit credentials from unrelated apps.
function settings(){
 try{return parseEnv(readFileSync(configFile,'utf8').replace(/^\uFEFF/,''))}
 catch(e){if(e.code==='ENOENT')return {};throw Error('无法解析 .env，请检查文件格式和权限')}
}
function resolveRole(id,cfg){
 if(!Object.hasOwn(labels,id))throw Error('未知模型角色')
 const group=id.split('-')[0].toUpperCase(), modelKey=id.toUpperCase().replace('-','_')+'_MODEL'
 const model=cfg[modelKey]?.trim(),base=cfg[group+'_BASE_URL']?.trim(),key=cfg[group+'_API_KEY']?.trim()
 const missing=[]
 if(!model)missing.push(modelKey)
 if(!base)missing.push(group+'_BASE_URL')
 let url
 if(base){
  try{url=new URL(base)}catch{throw Error(group+'_BASE_URL 格式错误')}
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||local&&url.protocol==='http:'))throw Error(group+'_BASE_URL 仅允许 HTTPS 或本机 HTTP，不含凭证、查询或锚点')
  if(!key&&!local)missing.push(group+'_API_KEY')
 }
 if(missing.length)throw Error('缺少 '+missing.join('、')+'，请打开 /setup')
 const max=Number(cfg[group+'_MAX_TOKENS']||8192)
 if(!Number.isSafeInteger(max)||max<1||max>131072)throw Error(group+'_MAX_TOKENS 应为 1–131072 的整数')
 return {model,key,base:url.href.replace(/\/+$/,''),max}
}
export const provider=id=>resolveRole(id,settings())
export function setupStatus(){
 const cfg=settings()
 return Object.entries(labels).map(([id,label])=>{
  try{resolveRole(id,cfg);return {id,label,ready:true}}
  catch(e){return {id,label,ready:false,reason:e.message}}
 })
}
export async function send(service,route,{body,timeout=120000,raw=false}={}){
 const headers=service.key?{Authorization:'Bearer '+service.key}:{}
 if(body!==undefined&&!(body instanceof FormData)){
  headers['Content-Type']='application/json';body=JSON.stringify(body)
 }
 let response
 try{response=await fetch(service.base+route,{method:body===undefined?'GET':'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(timeout)})}
 catch{throw Error('服务连接失败或超时；请检查地址。已发送的生成请求请先查服务记录，不要直接重试。')}
 if(!response.ok){await response.body?.cancel();throw Error('模型服务返回 HTTP '+response.status+'；请检查授权、模型和接口协议')}
 if(raw)return response
 try{return await response.json()}catch{throw Error('服务未返回有效 JSON')}
}
