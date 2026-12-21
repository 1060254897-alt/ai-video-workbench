// Read-only registered sources; mutable data lives in the studio's own isolated store.
// There is deliberately no dependency on a video platform, uploader or TTS provider here.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {write} from './studio-store.mjs'
import {safeProjectPath,resourceDir,dataRoot} from './studio-roughcut.mjs'
import {preset,mixes} from '../webui/public/studio-recipe.mjs'

const safe=(base,rel)=>safeProjectPath(base,rel).full
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
const sourceDir=()=>resourceDir('variants')
const storeDir=()=>safe(dataRoot,'studio/variants')
const video=/\.(mp4|webm|mov|mkv)$/i
const audio=/\.(mp3|wav|m4a|ogg|flac|aac)$/i
const image=/\.(png|jpe?g|webp)$/i
const hash=b=>createHash('sha256').update(b).digest('hex')
const key=o=>hash(JSON.stringify(o))
const idRx=/^[a-f0-9]{24}$/
const text=(v,max,label)=>{
  if(typeof v!=='string'||!v.trim()||[...v.trim()].length>max||/[\x00-\x1f]/.test(v))throw Error(label+'格式或长度不正确')
  return v.trim()
}
function validateDetail(raw={}){
  const detail={}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('画面细节无效')
  if(raw.fieldColor!==undefined){
    if(!/^#[0-9a-f]{6}$/i.test(raw.fieldColor))throw Error('无效颜色')
    detail.fieldColor=String(raw.fieldColor)
  }
  if(raw.rewardDelay!==undefined){
    if(!Number.isFinite(raw.rewardDelay)||raw.rewardDelay<0||raw.rewardDelay>0.6)throw Error('延时无效')
    detail.rewardDelay=raw.rewardDelay
  }
  if(raw.callouts!==undefined){
    if(!Array.isArray(raw.callouts)||raw.callouts.length>4)throw Error('画面提示不能超过四条')
    detail.callouts=raw.callouts.map(({start,end,text:line})=>{
      if(![start,end].every(Number.isFinite)||start<0||end<=start)throw Error('提示时间无效')
      return {start,end,text:text(line,40,'画面提示')}
    })
  }
  return detail
}
function saveDirection(x,previous=[]){
  if(x==null)return {pending:[...previous]}
  const {mode}=x
  if(!['ai','local','note','manual'].includes(mode))throw Error('请重新核对改动清单')
  const list=(values=[])=>{
    if(!Array.isArray(values)||values.length>80)throw Error('改动清单无效')
    return values.map(v=>text(v,3000,'改动条目'))
  }
  const withdraw=list(x.withdraw),pending=list(x.pending)
  if(withdraw.some(t=>!previous.includes(t)))throw Error('待办已变更')
  const description=mode==='manual'?'':text(x.text,3000,'改动要求')
  if(mode==='note'&&!pending.includes(description))pending.push(description)
  const direction={mode,text:description,keep:list(x.keep),skipped:list(x.skipped),withdraw,pending,summary:String(x.summary||'').slice(0,600)}
  return {direction,pending:[...new Set([...previous.filter(t=>!withdraw.includes(t)),...pending])]}
}
function changes(a,b){
  const picture=['level','guide','theme','pattern','imageData','usePrize','finishText','detail'].filter(k=>key(a[k]??null)!==key(b[k]??null))
  const diff=k=>b[k].flatMap((v,i)=>a[k][i]===v?[]:[i+1])
  const lines=diff('voiceLines'),plates=diff('captionLines')
  const ids=s=>s.versions.map(v=>v.id)
  const added=ids(b).filter(id=>!ids(a).includes(id)),removed=ids(a).filter(id=>!ids(b).includes(id))
  const affected=b.versions.filter(v=>picture.length||v.captions&&plates.length||v.voice&&lines.length||a.versions.find(t=>t.id===v.id)?.captions!==v.captions).map(v=>v.id)
  return {picture,lines,plates,added,removed,affected}
}
function digest(file){
  const fd=fs.openSync(file,'r'),h=createHash('sha256'),buf=Buffer.alloc(1024*1024)
  try{
    let n
    while((n=fs.readSync(fd,buf,0,buf.length,null)))h.update(buf.subarray(0,n))
    return h.digest('hex')
  }finally{fs.closeSync(fd)}
}
const cache=new Map()
function intact(file,expected,refresh=false){
  try{
    const st=fs.statSync(file),sig=[st.size,st.mtimeMs,st.ctimeMs,st.ino].join('/')
    if(!st.isFile()||!st.size)return false
    if(refresh||cache.get(file)?.sig!==sig)cache.set(file,{sig,sha:digest(file)})
    return cache.get(file).sha===expected
  }catch{return false}
}
// Take a fresh manifest snapshot for each operation. A missing library is a
// normal empty state; adding files does not require restarting the workbench.
function library(){
  const source=sourceDir(),root=storeDir(),manifest=safe(source,'master.json')
  const ready=fs.existsSync(manifest)
  const master=ready?read(manifest):{title:'本地母版',fps:30,duration:0,items:{},plates:[],spoken:[]}
  if(!master.items||typeof master.items!=='object'||!Array.isArray(master.plates)||!Array.isArray(master.spoken)||
     !Number.isFinite(master.duration)||master.duration<0||!Number.isFinite(master.fps)||master.fps<=0)throw Error('母版清单格式无效')
  const inRange=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>a&&b<=master.duration
  if(master.plates.some(([a,b])=>!inRange(a,b))||master.spoken.some(({start,end})=>!inRange(start,end)))throw Error('母版时间窗无效')
  const events=(master.events||[]).map(({at,label,note})=>({at:Number(at),label:String(label),note:String(note||'')}))
  const captionGroups=master.spoken.map(({start,end})=>master.plates.flatMap(([a,b],i)=>a<end&&b>start?[i]:[]))
  const ids=Object.keys(mixes).filter(id=>!ready||Object.hasOwn(master.items,id))
  if(!ids.length)throw Error('请在母版中登记 A、B 或 C 版')
  for(const id of ids){
    if(ready&&(!master.items[id]||typeof master.items[id]!=='object'))throw Error('母版媒体清单无效')
  }
  const orig={theme:'ice',guide:'classic',pattern:'default',level:'classic',finishText:'完成',imageData:'',usePrize:false,
    captionLines:master.plates.map(a=>a[2]),voiceLines:master.spoken.map(a=>a.text),versions:ids.map(preset)}
  const base={id:'master',title:master.title||'本地母版',parent:null,settings:orig,stage:null,createdAt:'',
    checks:[{label:'母版清单',ok:ready,detail:ready?'已读取本地母版':'请在 data/resources/variants 放入 master.json 和对应媒体'}]}
  const fingerprint=key(master)
  function validateSettings(s){
    const one=(k,pool)=>{if(!pool.includes(s?.[k]))throw Error('母版选项无效：'+k);return s[k]}
    const lines=(k,n,max)=>{
      if(!Array.isArray(s[k])||s[k].length!==n)throw Error('请保留全部时间窗')
      return s[k].map((v,i)=>text(v,max,(k==='voiceLines'?'解说':'字幕')+(i+1)))
    }
    const pattern=one('pattern',['default','heart','custom'])
    const imageData=pattern==='custom'?s.imageData:''
    if(pattern==='custom'){
      if(typeof imageData!=='string'||imageData.length>2100000||!/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(imageData))throw Error('请选用不超过 1.5 MB 的 PNG')
      const b=Buffer.from(imageData.split(',')[1],'base64')
      if(b.length<45||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||b.toString('ascii',12,16)!=='IHDR'||[16,20].some(i=>b.readUInt32BE(i)<1||b.readUInt32BE(i)>1024))throw Error('无效 PNG 或尺寸超出 1024 × 1024')
    }
    if(!Array.isArray(s.versions)||!s.versions.length||s.versions.length>3||new Set(s.versions.map(v=>v.id)).size!==s.versions.length)throw Error('至少保留一种声音，不可重复')
    const versions=s.versions.map(v=>{
      if(!ids.includes(v.id)||typeof v.captions!=='boolean')throw Error('未知声音方案')
      return {...preset(v.id),captions:v.captions}
    }).sort((a,b)=>a.id.localeCompare(b.id))
    const detail=validateDetail(s.detail)
    return {...(Object.keys(detail).length?{detail}:{}),theme:one('theme',['ice','mint','peach']),guide:one('guide',['classic','clear','off']),pattern,level:one('level',['classic','mirror']),finishText:text(s.finishText,10,'结束语'),imageData,usePrize:one('usePrize',[true,false]),captionLines:lines('captionLines',master.plates.length,120),voiceLines:lines('voiceLines',master.spoken.length,300),versions}
  }
  const picture=({theme,guide,pattern,level,finishText,imageData,usePrize,detail})=>key([theme,guide,pattern,level,finishText,imageData,usePrize,...(detail?[detail]:[])])
  const artKey=(s,cc)=>key([picture(s),cc?s.captionLines:null])
  // A preview is a registered local video. No project-supplied scripts or
  // browser entry points are loaded. Bind reviews to the exact media registry.
  function previews(id){
    if(id==='master')return null
    const dir=safe(source,'previews/'+id)
    const file=safe(dir,'media.json')
    return fs.existsSync(file)?{dir,items:read(file)}:null
  }
  function approvals(s,id){
    const media=previews(id)?.items||null
    const lines=s.versions.some(v=>v.voice)?s.voiceLines:null
    const captions=s.versions.some(v=>v.captions)?s.captionLines:null
    const tracks=s.versions.map(v=>[v.id,v.voice?s.voiceLines:null])
    return {look:key([picture(s),media]),copy:key([lines,captions,media]),sound:key([tracks,media]),
      export:key([picture(s),tracks,s.versions.map(v=>v.captions),captions,media])}
  }
  function folder(id){if(typeof id!=='string'||!idRx.test(id))throw Error('无效派生编号');return safe(root,id)}
  function find(id){
    if(id==='master')return base
    const file=safe(folder(id),'variant.json')
    if(!fs.existsSync(file))throw Error('未找到这个派生版，请回到母版')
    const v=read(file)
    if(v.masterKey!==fingerprint)throw Error('母版清单已变更，请从当前母版另存')
    if(v.id!==id)throw Error('快照编号不符')
    return v
  }
  function history(){
    if(!fs.existsSync(root))return []
    return fs.readdirSync(root).filter(t=>idRx.test(t)&&fs.existsSync(safe(folder(t),'summary.json'))&&fs.existsSync(safe(folder(t),'variant.json'))).map(t=>read(safe(folder(t),'summary.json'))).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  }
  const defaultReview=()=>({rev:0,accepted:{},note:'',rights:{}})
  function review(v){
    if(v===base)return defaultReview()
    const f=safe(folder(v.id),'review.json')
    return fs.existsSync(f)?read(f):defaultReview()
  }
  function receipt(v){
    const r=review(v),sig=approvals(v.settings,v.id)
    return {...r,accepted:Object.fromEntries(Object.keys(sig).map(k=>[k,r.accepted[k]===sig[k]]))}
  }
  function registered(dir,name,format){
    if(typeof name!=='string'||path.isAbsolute(name)||name.split(/[\\/]/).includes('..')||!format.test(name))throw Error('未登记对应媒体')
    return safe(dir,name)
  }
  function verified(dir,name,format,sha,refresh,check=intact){
    if(!name)return false
    return check(registered(dir,name,format),sha,refresh)
  }
  function takeFor(window,bay,material){
    if(typeof bay!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(bay)||typeof material!=='string'||/[\\/:]/.test(material))throw Error('补录目录或文件名无效')
    const file=registered(safe(source,'pickups/'+bay),material,audio)
    if(!fs.statSync(file,{throwIfNoEntry:false})?.size)throw Error('补录文件不存在')
    const sha=digest(file)
    return {file,take:{bay,material,sha,receipt:key([window,bay,material,sha])}}
  }
  function pickupStatus(c,r){
    if(c.kind!=='voice'||c.op!=='待配新句')return
    const {start,end}=master.spoken[c.n-1]
    const window={key:c.key,n:c.n,start,end,text:c.label}
    const saved=r.takes?.[c.key]
    if(!saved)return {status:'needed',window}
    try{
      const {take}=takeFor(window,saved.bay,saved.material)
      if(take.receipt===saved.receipt)return {status:'linked',window,take}
    }catch{}
    return {status:'changed',window}
  }
  function audioAudit(s,refresh=false,check=intact){
    return s.versions.map(({id,captions,voice})=>{
      const m=master.items[id]||{},clips=m.clips||[],missing=[],counts={}
      const printOK=verified(source,m.audio,audio,m.audioSha,refresh,check)
      for(const c of clips){
        const mat=m.materials?.[c.material]
        if(!['fx','music','voice'].includes(c.kind))throw Error('母版音轨类型无效')
        const group=counts[c.kind]??={label:({voice:'解说',music:'配乐',fx:'音效'})[c.kind],count:0,ready:0}
        group.count++
        if(mat&&verified(source,mat.file,audio,mat.sha,refresh,check)){group.ready++;continue}
        missing.push({key:key([id,c.kind,c.n,c.material]),kind:c.kind,n:c.n,start:c.start,label:c.label,op:'核对分轨',plates:[]})
      }
      if(voice)s.voiceLines.forEach((label,i)=>{
        if(label!==orig.voiceLines[i])missing.push({key:key([fingerprint,id,i,label]),kind:'voice',n:i+1,start:master.spoken[i].start,label,op:'待配新句',plates:captions?captionGroups[i].map(n=>n+1):[]})
      })
      if(!printOK)missing.push({key:key([id,'mix']),kind:'mix',label:'混音',op:'请核对音频和校验值',plates:[]})
      return {id,counts,trackCount:clips.length,bay:id,missing,printOK,bayOK:!missing.length,photo:artKey(s,captions),usable:printOK&&!missing.length}
    })
  }
  function buildSources(v,audit,refresh){
    const registry=previews(v.id)
    return v.settings.versions.map(({id,captions},i)=>{
      const m=master.items[id]||{},a=audit[i],label=mixes[id]
      const preview=registry?.items?.[id]
      if(preview){
        if(preview.pictureKey!==a.photo||!verified(registry.dir,preview.movie,video,preview.sha,refresh))return {id,label,unavailable:true}
        return {id,label,type:'video',url:'/api/studio/play/stage/'+v.id+'/'+id,visualOnly:!a.usable}
      }
      if(a.photo===artKey(orig,preset(id).captions)&&verified(source,m.movie,video,m.sha,refresh)){
        return {id,label,type:'video',url:'/api/studio/play/media/movie/'+id,visualOnly:!a.usable}
      }
      return {id,label,unavailable:true}
    })
  }
  function snapshot(id,refresh=false){
    const v=find(id),s=v.settings,audit=audioAudit(s,refresh),r=receipt(v)
    for(const a of audit)for(const c of a.missing){
      const pickup=pickupStatus(c,r)
      if(pickup)c.pickup=pickup
    }
    const sources=buildSources(v,audit,refresh),checks=[...v.checks]
    const stage=previews(v.id)?v.id:null
    const blocked=[]
    if(v.pending?.length)blocked.push('还有 '+v.pending.length+' 项改动未完成，不能把待办当成已实现的改动')
    if(!ready)blocked.push(base.checks[0].detail)
    else if(sources.some(x=>x.unavailable)||checks.some(c=>!c.ok))blocked.push('缺少与当前画面和字幕匹配的成片，请核对母版资源或按内部清单另行制作。')
    if(audit.some(a=>!a.bayOK||!a.printOK||a.missing.length))blocked.push('分轨或混音有缺项，请先核对回执')
    const rights=[{key:'media',label:'本地媒体及字体',reason:'核对使用范围'}]
    if(s.pattern==='custom')rights.push({key:'image',label:'上传图案 · 开场'+(s.usePrize?'、结尾':''),reason:'确认图片使用范围'})
    const releaseBlocks=[...blocked,...rights.filter(x=>!r.rights[x.key]).map(x=>'待核授权：'+x.label)]
    if(Object.values(r.accepted).some(b=>!b))releaseBlocks.push('分项审片没有全部确认')
    const report={direction:v.direction||null,pending:v.pending||[],applied:v.applied||[]}
    const manual=[...(v.manual||[]),...(s.detail?.callouts||[]).map(t=>({label:'画面提示',at:(t.start+t.end)/2,detail:t.start+'–'+t.end+' 秒「'+t.text+'」，核对遮挡与阅读速度'}))]
    return {...report,id,title:v.title,parent:v.parent,createdAt:v.createdAt,settings:s,delta:v.delta,stage,stageDir:stage?'data/resources/variants/previews/'+stage:null,manual,checks,review:r,audit,sources,events,rights,blocked,releaseBlocks,fps:master.fps,duration:master.duration,plates:master.plates,spoken:master.spoken,base:orig,history:history(),engine:false}
  }
  function inspect(id='master',refresh=false){return snapshot(id,refresh)}
  async function derive({id='master',title,settings,requestId,direction}){
    const parent=find(id),s=validateSettings(settings)
    title=text(title,54,'版本名')
    if(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/.test(requestId))throw Error('需要本次建版的唯一凭据')
    const vid=hash(requestId).slice(0,24),dir=folder(vid)
    const delta=changes(parent.settings,s)
    const brief=saveDirection(direction,parent.pending||[])
    const applied=Object.entries(delta).filter(([k,v])=>k!=='affected'&&v.length).map(([k,v])=>({picture:'画面',lines:'解说',plates:'字幕',added:'增加版本',removed:'移除版本'})[k]+' · '+v.join('、'))
    if(fs.existsSync(safe(dir,'variant.json'))){
      const v=find(vid)
      if(v.parent!==id||v.title!==title||key(v.settings)!==key(s)||key(v.direction??null)!==key(brief.direction??null))throw Error('重复凭据的内容不同，请重新打开版本核对')
      return snapshot(vid)
    }
    fs.mkdirSync(root,{recursive:true})
    fs.mkdirSync(dir)
    const createdAt=new Date().toISOString(),summary={id:vid,parent:id,title,createdAt}
    const v={...summary,...brief,applied,settings:s,delta,stage:null,checks:base.checks,masterKey:fingerprint}
    const previous=review(parent),sig=approvals(s,vid),r=defaultReview()
    for(const [k,value] of Object.entries(sig))if(previous.accepted[k]===value)r.accepted[k]=value
    for(const c of audioAudit(s).flatMap(a=>a.missing)){
      if(previous.takes?.[c.key]&&pickupStatus(c,previous)?.status==='linked')(r.takes??={})[c.key]=previous.takes[c.key]
    }
    // Reuse an attestation only within its recorded versions and placements.
    if(brief.pending.length||brief.direction||parent.pending?.length)delete r.accepted.export
    if(!delta.affected.length&&previous.rights.media)r.rights.media=previous.rights.media
    if(previous.rights.image&&parent.settings.imageData===s.imageData&&!delta.affected.length)r.rights.image=previous.rights.image
    write(path.join(dir,'review.json'),JSON.stringify(r,null,2))
    write(path.join(dir,'summary.json'),JSON.stringify(summary))
    write(safe(dir,'variant.json'),JSON.stringify(v,null,2)) // commit last
    return snapshot(vid)
  }
  function mark(b){
    if(b.action==='check'&&!['look','copy','sound','export'].includes(b.field))throw Error('未知审片项')
    const v=find(b.id)
    if(v===base)throw Error('母版只读，请另存一版')
    const r=review(v),sig=approvals(v.settings,v.id),now=snapshot(v.id,true)
    if(b.revision!==r.rev)throw Error('审片记录已更新，请重新打开此版')
    if(b.action==='note')r.note=String(b.note||'').trim().slice(0,600)
    else if(b.action==='pickup'){
      if(!now.review.accepted.copy)throw Error('先在审片中确认台词与字幕，再关联补录')
      const c=now.audit.flatMap(a=>a.missing).find(c=>c.key===b.key&&c.pickup)
      if(!c)throw Error('本版没有这条待补句，请重新核对')
      r.takes??={}
      if(b.unlink===true)delete r.takes[c.key]
      else r.takes[c.key]=takeFor(c.pickup.window,b.bay,b.material).take
      delete r.accepted.sound;delete r.accepted.export
    }
    else if(b.action==='rights'){
      if(!now.rights.some(t=>t.key===b.field))throw Error('授权项不存在')
      if(!b.evidence){delete r.rights[b.field];delete r.accepted.export}
      else r.rights[b.field]=text(b.evidence,200,'授权凭据')
    }else if(b.action==='check'&&Object.hasOwn(sig,b.field)){
      if(b.value===true){
        if(b.field==='export'&&(now.blocked.length||now.rights.some(t=>!r.rights[t.key])||!['copy','look','sound'].every(k=>now.review.accepted[k])))throw Error('先补齐缺项并确认授权、造型、台词、声音')
        if(b.field==='sound'&&now.audit.some(a=>!a.usable||a.missing.length||!a.bayOK))throw Error('缺少可核对的声轨，不能通过声音审核')
        if(b.field==='sound'&&now.sources.some(s=>s.unavailable||!Array.isArray(b.played)||!b.played.includes(s.id)))throw Error('请先非静音播放每条所选版本，再人工确认声音')
        if(['copy','look'].includes(b.field)&&!now.sources.some(s=>!s.unavailable&&Array.isArray(b.seen)&&b.seen.includes(s.id)))throw Error('请先打开本版画面再确认')
        if(b.field==='copy'&&v.settings.versions.some(t=>t.captions)&&!v.settings.versions.some(t=>t.captions&&b.seen.includes(t.id)&&now.sources.some(s=>s.id===t.id&&!s.unavailable)))throw Error('请切到带解说字幕的版本再确认台词与字幕')
        if(b.field==='look'&&now.checks.some(c=>!c.ok))throw Error('先解决规则检查中的问题')
        r.accepted[b.field]=sig[b.field]
      }else{delete r.accepted[b.field];delete r.accepted.export}
    }else throw Error('未知审片操作')
    r.rev++;write(safe(folder(v.id),'review.json'),JSON.stringify(r,null,2))
    return snapshot(v.id)
  }
  function pickupMedia(id,receipt){
    const v=find(id),r=review(v)
    if(v===base||!receipt||!r.takes)throw Error('本版没有该回执')
    for(const c of audioAudit(v.settings).flatMap(a=>a.missing)){
      const saved=r.takes[c.key]
      if(saved?.receipt!==receipt)continue
      const record=pickupStatus(c,r)
      if(record?.status==='linked')return takeFor(record.window,saved.bay,saved.material).file
    }
    throw Error('请重新核对补录回执')
  }
  function handoff(id,mode,only,which){
    if(!['internal','external','missing','pickup'].includes(mode))throw Error('未知清单类型')
    if(only&&mode!=='internal')throw Error('分版清单仅供内部交接')
    const data=snapshot(id,true)
    if(mode==='external'&&data.releaseBlocks.length)throw Error(data.releaseBlocks.join('；'))
    const {review,blocked,releaseBlocks,stageDir,delta,checks}=data
    const audit=data.audit.filter(a=>!only||a.id===only)
    if(!audit.length)throw Error('本次没有选取该版本')
    const settings={...data.settings,versions:data.settings.versions.filter(v=>!only||v.id===only)}
    const missing=audit.flatMap(a=>a.missing.map(m=>({id:a.id,...m})))
    if(mode==='pickup'){
      if(!review.accepted.copy)throw Error('先在审片中确认台词与字幕，再开补录单')
      const c=missing.find(m=>m.pickup&&m.key===which)
      if(!c||c.pickup.status!=='needed')throw Error('无待配新句，或已有补录凭据，请先核对，不要重送')
      return {id,parent:data.parent,title:data.title,mode,notPublished:true,version:c.id,sourceBay:c.id,request:c.pickup.window,
        instruction:'按指定时间窗补录，在本地补录目录保存新文件，核对后关联，不改母版。',
        relatedCaptions:c.plates.map(i=>({n:i,start:master.plates[i-1][0],end:master.plates[i-1][1],text:settings.captionLines[i-1]}))}
    }
    const plans=audit.map(a=>{
      const from=master.items[a.id]||{}
      const stems=(from.clips||[]).map(c=>{
        const m=a.missing.find(t=>t.kind===c.kind&&t.n===c.n&&t.pickup)||a.missing.find(t=>t.kind===c.kind&&t.n===c.n)
        if(!m)return {kind:c.kind,n:c.n,start:c.start,material:c.material,op:'reuse',sha:from.materials[c.material].sha}
        const t=m.pickup?.take
        return {kind:c.kind,n:c.n,label:m.label,start:c.start,key:m.key,op:t?'link-take':m.pickup?.status==='changed'?'verify-receipt':m.pickup?'pickup':'verify-source',...(t?{take:t,pan:c.pan,gain:c.gain,fadeIn:c.fadeIn,fadeOut:c.fadeOut}:{})}
      })
      return {id:a.id,pictureKey:a.photo,bay:a.bay,voicePrint:a.usable?from.audio:null,editSourceUnchanged:a.bayOK,counts:a.counts,stems}
    })
    const {direction,pending,applied}=data
    const result={id,parent:data.parent,title:data.title,mode,notPublished:true,direction,pending,applied,instruction:'先按 key 核对回执，状态不明不重送。新句另开工程，保留旧 take；共用 pictureKey 的画面只需制作一次。',missing,blocked,releaseBlocks}
    result.toRecord=missing.filter(c=>c.pickup?.status==='needed').map(c=>c.pickup.window)
    result.toMix=missing.filter(c=>c.pickup?.status==='linked').map(c=>c.pickup)
    if(mode==='missing')return result
    if(only){result.version=only;result.notice='单版内部清单，所有审片、授权和放行条件按整轮记录，不代表本版已发布。'}
    const captioned=settings.versions.some(v=>v.captions),narrated=settings.versions.some(v=>v.voice)
    const record={...review}
    if(!narrated)delete record.takes
    if(mode==='external'){
      delete record.note
      delete record.takes
      record.rights=Object.fromEntries(Object.keys(record.rights).map(k=>[k,true]))
    }
    return {...result,stageDir,masterDir:'data/resources/variants',settings,delta,review:record,checks,plans,events,fps:master.fps,duration:master.duration,
      plateWindows:captioned?master.plates.map(([start,end],i)=>({start,end,text:settings.captionLines[i]})):[],
      voiceWindows:narrated?master.spoken.map(({start,end},i)=>({start,end,text:settings.voiceLines[i],plates:captioned?captionGroups[i].map(n=>n+1):[]})):[]}
  }
  function media(kind,id){
    if(!ids.includes(id))throw Error('无效版本')
    const item=master.items[id]||{}
    const options={movie:[item.movie,video,item.sha],audio:[item.audio,audio,item.audioSha],
      poster:[master.poster,image,master.posterSha],prize:[master.prize,image,master.prizeSha]}
    if(!Object.hasOwn(options,kind))throw Error('未知素材')
    const [name,format,sha]=options[kind],file=registered(source,name,format)
    if(!intact(file,sha))throw Error('已登记素材内容有变化，请先核对')
    return file
  }
  function stageAsset(id,name){
    const v=find(id)
    if(v===base||!v.settings.versions.some(t=>t.id===name))throw Error('未登记的预览资源')
    const item=snapshot(id,true).sources.find(t=>t.id===name)
    if(!item||item.unavailable)throw Error('尚无可预览的视频')
    const registry=previews(id)
    const preview=registry?.items?.[name]
    if(!preview)throw Error('未登记的预览资源')
    return registered(registry.dir,preview.movie,video)
  }
  return {validateSettings,audioAudit,inspect,derive,mark,pickupMedia,handoff,media,stageAsset}
}

export function validateSettings(...args){return library().validateSettings(...args)}
export function audioAudit(...args){return library().audioAudit(...args)}
export function inspect(...args){return library().inspect(...args)}
export async function derive(...args){return library().derive(...args)}
export function mark(...args){return library().mark(...args)}
export function pickupMedia(...args){return library().pickupMedia(...args)}
export function handoff(...args){return library().handoff(...args)}
export function media(...args){return library().media(...args)}
export function stageAsset(...args){return library().stageAsset(...args)}
