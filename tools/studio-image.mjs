import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {provider,send} from './provider.mjs'
import {getConfig,getProject,change,imageOptions} from './studio-store.mjs'

export async function generateImage(b,phase){
 const p=getProject(b.id),prompt=String(b.prompt||'').trim(),aspect=b.aspect||p.spec.aspect
 const {channel,modelId}=imageOptions(p.imageSettings,b)
 if(!prompt||!getConfig().ratios.includes(aspect))throw Error('缺少提示词或画幅无效')
 if(b.sceneId&&!p.scenes.some(s=>s.id===b.sceneId))throw Error('片场不存在')
 if(p.refs.length>=60)throw Error('参考素材已达 60 个')
 const refs=(b.refs||[]).map(id=>{
  const r=p.refs.find(r=>r.id===id&&r.kind==='image')
  if(!r)throw Error('参考图不存在')
  return r
 })
 const s=provider('image')
 const size=aspect==='1:1'?'1024x1024':Number(aspect.split(':')[0])>Number(aspect.split(':')[1])?'1536x1024':'1024x1536'
 const fields={model:s.model,prompt:prompt+'\n画幅：'+aspect,size}
 let body=fields
 if(refs.length){
  body=new FormData()
  for(const [k,v] of Object.entries(fields))body.set(k,v)
  for(const r of refs){
   const ext=path.extname(r.file).toLowerCase(),type={'.jpg':'jpeg','.jpeg':'jpeg','.webp':'webp','.png':'png'}[ext]
   if(!type)throw Error('参考图仅支持 JPG、PNG、WebP')
   body.append('image[]',new Blob([fs.readFileSync(r.file)],{type:'image/'+type}),'ref'+ext)
  }
 }
 phase('请求图像服务')
 const result=await send(s,refs.length?'/images/edits':'/images/generations',{body,timeout:600000})
 const png=Buffer.from(result?.data?.[0]?.b64_json||'','base64')
 if(!png.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('需要返回 b64_json 编码的 PNG，请检查图像服务')
  phase('保存图片')
  let image,ref
  change(p.id,q=>{
   const scene=q.scenes.find(x=>x.id===b.sceneId)
   if(b.sceneId&&!scene||q.refs.length>=60)throw Error('片场已变更或参考数已满')
   const stamp=new Date().toLocaleString('sv-SE',{hour12:false}).replace(/[-:]/g,'').replace(' ','-')
   const base='图片素材/生成/图片-'+stamp+'-'+(scene?.index||'all')
   fs.mkdirSync(path.join(q.dirPath,'图片素材/生成'),{recursive:true})
   let relPath=base+'.png'
   for(let i=2;fs.existsSync(path.join(q.dirPath,relPath));i++)relPath=base+'-'+i+'.png'
   const url='/api/studio/media?project='+p.id+'&file='+encodeURIComponent(relPath)
   const createdAt=q.updatedAt
   image={id:'img-'+randomUUID(),sceneId:b.sceneId,file:relPath,relPath,url,modelId,channel,prompt,refs:b.refs||[],note:b.note||'',createdAt}
   const id='ref-'+(1+Math.max(0,...q.refs.map(r=>Number(r.id.slice(4)))))
   ref={id,kind:'image',name:'AI生图-'+stamp,relPath,relFile:relPath,file:path.join(q.dirPath,relPath),url,note:prompt.slice(0,80),createdAt}
   fs.writeFileSync(ref.file,png,{flag:'wx'})
   q.images.push(image)
   q.refs.push(ref)
   if(scene)scene.refs=scene.refIds=[...scene.refIds,id]
  })
  return {image,ref}
}
