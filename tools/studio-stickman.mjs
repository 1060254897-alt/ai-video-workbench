import path from 'node:path'
import fs from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {change,write} from './studio-store.mjs'

// 两侧肘、手坐标相对肩点，末三项为身体倾斜、髋部下移、步幅。
const poses=[
 [/滑步|横移|侧滑/,'滑步',[-54,20,-105,0,44,40,95,32,-26,12,85]],
 [/叉腰/,'叉腰',[-58,50,-10,81,58,50,10,81,0,0,54]],
 [/举物|高举|举起/,'举物',[-55,-43,-28,-100,55,-43,28,-100,0,0,46]],
 [/抬手|挥手|举手/,'抬手',[-40,54,-47,111,53,-26,67,-90,0,0,40]],
 [/甩头|摇头/,'甩头',[-44,38,-80,89,50,44,86,91,-23,6,55]],
 [/转身|转圈/,'转身',[-19,52,21,91,49,19,95,-12,10,2,25]],
 [/递|送出/,'递物',[35,58,92,34,56,25,111,18,18,4,52]],
 [/触|碰|伸手/,'触碰',[-28,55,-34,111,61,0,122,-8,13,5,45]],
 [/蹲|坐下/,'下蹲',[22,46,78,42,56,0,107,20,27,80,60]],
 [/落地/,'落地',[-58,22,-95,66,55,29,89,75,21,47,70]],
 [/跑|冲刺/,'奔跑',[-57,28,-94,78,41,46,86,5,28,7,77]],
 [/跳|腾空/,'跳起',[-41,-41,-80,-78,43,-43,79,-80,0,-32,79]],
 [/歪头|偏头/,'歪头',[-27,52,-34,116,37,55,22,113,12,0,32]],
 [/拍手|鼓掌/,'拍手',[-43,38,-3,-3,43,38,3,-3,0,0,38]],
 [/.*/,'站立',[-27,54,-31,116,27,54,31,116,0,0,34]]
]
const svg=(w,body,height=480)=>'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+height+'">'+body+'</svg>'
function draw(scene,frame,count,seed){
 const text=[scene.action,scene.summary,scene.camera,scene.dialogue].join(' ')
 const hits=poses.slice(0,-1).filter(([re])=>re.test(text))
 const [_,action,[a,b,c,d,e,f,g,h,lean,down,stride]]=hits[Math.floor((frame-1)*hits.length/count)]||poses.at(-1)
 const hash=createHash('sha256').update(JSON.stringify([seed,scene.id,frame])).digest()
 const t=(frame-1)/(count-1),beat=Math.sin(t*Math.PI),side=frame%2?1:-1
 const y=264+down*(0.7+0.3*beat),x=150+(hash[0]%13-6)+(action==='滑步'?60*t-30:0)
 const shoulder=x+lean+(hash[1]%11-5),top=y-104,tilt=/头/.test(action)?side*24:lean/3
 const label='帧'+frame+' · '+(scene.timeStart+(scene.timeEnd-scene.timeStart)*(frame-1)/count).toFixed(1)+'s'
 const file='片场'+scene.index+'-帧'+frame+'.svg',relPath='文稿素材/火柴人/'+file
 let body='<rect width="320" height="480" rx="18" fill="#101a2d"/><path d="M26 402H294" stroke="#52708c" stroke-width="2"/>'
 body+='<g fill="none" stroke="#e0edff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">'
 const limb=(x,y,u,v,m,n)=>'<polyline points="'+[x,y,u,v,m,n].join(' ')+'"/><circle cx="'+u+'" cy="'+v+'" r="6" stroke="#63dec9"/>'
 body+=limb(x,y,shoulder,top,shoulder+tilt,top-44)
 body+='<circle cx="'+(shoulder+tilt)+'" cy="'+(top-45)+'" r="32" fill="#101a2d"/>'
 body+='<circle cx="'+(shoulder+tilt+14)+'" cy="'+(top-49)+'" r="2" stroke="#63dec9"/>'
 const swing=side*(4+hash[2]%12)
 body+=limb(shoulder,top,shoulder+a,top+b,shoulder+c,top+d+swing)
 body+=limb(shoulder,top,shoulder+e,top+f,shoulder+g,top+h-swing)
 for(const dir of [-1,1]){
  const lift=action==='跳起'?32+beat*42:action==='奔跑'&&side===dir?50:0
  const foot=396-lift
  body+=limb(x,y,x+dir*(stride/2+Math.max(down,0)*0.5)+swing,(y+foot)/2,x+dir*stride,foot)
 }
 body+='</g><g fill="#98f4df" font-family="Microsoft YaHei,sans-serif" font-size="20"><text x="20" y="34">'+label+'</text><text x="20" y="452">'+action+'</text></g>'
 return {body,item:{frame,label,action,file,relPath}}
}
export function stickman({id,sceneId,frame,framesPerScene=4,seed},redraw=false){
 const items=Object.create(null)
 change(id,p=>{
  const scenes=p.scenes.filter(s=>!sceneId||s.id===sceneId)
  if(!scenes.length||redraw&&!sceneId)throw Error('片场不存在')
  const dir=path.join(p.dirPath,'文稿素材/火柴人')
  for(const scene of scenes){
   const old=p.stickman[scene.id],count=redraw?old?.length:framesPerScene
   if(!Number.isInteger(count)||count<2||count>8)throw Error('请先生成 2–8 帧')
   if(redraw&&(!Number.isInteger(frame)||frame<1||frame>count))throw Error('帧号无效')
   fs.mkdirSync(dir,{recursive:true})
   const sequence=[],rows=[],cols=count<=4?count:Math.ceil(count/2)
   for(let i=1;i<=count;i++){
    const {body,item}=draw(scene,i,count,seed??(redraw?randomUUID():0))
    const file=path.join(dir,item.file)
    let content
    if(!redraw||frame===i){
     content=svg(320,body)
     write(file,content)
     rows.push({...item,viewUrl:'/api/studio/media?project='+id+'&file='+encodeURIComponent(item.relPath),createdAt:p.updatedAt})
    }else{
     content=fs.readFileSync(file,'utf8')
     rows.push(old[i-1])
    }
    sequence.push('<g transform="translate('+320*((i-1)%cols)+' '+480*Math.floor((i-1)/cols)+')">'+content.replace(/^<svg[^>]*>|<\/svg>$/g,'')+'</g>')
   }
   write(path.join(dir,'片场'+scene.index+'-序列.svg'),svg(cols*320,sequence.join(''),480*Math.ceil(count/cols)))
   items[scene.id]=rows
   Object.defineProperty(p.stickman,scene.id,{value:rows,enumerable:true,configurable:true,writable:true})
  }
 })
 return redraw?{ok:true,item:items[sceneId][frame-1]}:{ok:true,items}
}
