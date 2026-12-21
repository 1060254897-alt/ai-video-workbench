const tips={
 writer:'建议先配 · 支持 Chat Completions 的指令模型。负责选梗、写稿、自审、画面设计和逐场提示词。',
 reviewer:'可选 · 另一个擅长逻辑和结构化评价的对话模型。用于盲审；没有时选自审或人工。',
 vision:'可选 · 支持 image_url 图片输入的多模态对话模型。用于参考图、视频抽帧分析；可复用主控的同款模型，需单独填一组。',
 image:'可选 · Images 接口，返回 PNG 的 b64_json。带参考图需要支持编辑接口；也可手动上传图片。',
 video:'可选 · 异步视频网关，支持提交、轮询与下载。请核对 docs/providers.md，不是所有视频厂商都能直接接入。',
 'video-long':'可选 · 与标准视频共用网关与密钥。为最长 30 秒的片场指定模型。',
 'video-fast':'可选 · 与标准视频共用网关与密钥。为短镜头试片指定模型。'
}
const box=document.querySelector('#roles'),statusLine=document.querySelector('#status'),button=document.querySelector('#refresh')
function element(tag,text){const el=document.createElement(tag);el.textContent=text;return el}
async function refresh(){
 button.disabled=true;box.replaceChildren()
 try{
  const response=await fetch('/api/setup',{cache:'no-store'}),roles=await response.json()
  if(!response.ok)throw Error(roles.error)
  statusLine.textContent=roles[0].ready?'创作主控已填写 · '+roles.filter(r=>r.ready).length+' / '+roles.length+' 组已配置':'尚未配置写作主控，可先使用手动模式'
  for(const {label,id,ready,reason} of roles){
   const row=element('article',''),head=element('header',''),state=element('strong',ready?'字段齐全':id==='writer'?'待配置':'未启用')
   if(ready)state.className='ok'
   head.append(element('h2',label),state);row.append(head,element('p',tips[id]))
   if(!ready)row.append(element('code',reason.replace('，请打开 /setup','')))
   box.append(row)
  }
 }catch{statusLine.textContent='无法读取本地配置，请检查服务和 .env 格式'}finally{button.disabled=false}
}
button.addEventListener('click',refresh);refresh()
