// 纯文本直接解码，压缩文档只在内存中读取正文，不启动桌面程序。
import fs from 'node:fs'
import path from 'node:path'
import {inflateRawSync} from 'node:zlib'

const LIMIT=25*1024*1024
const SUPPORTED=new Set(['.md','.markdown','.txt','.docx','.wps','.rtf','.doc'])

export function supportedExt(name){
 return SUPPORTED.has(path.extname(String(name||'')).toLowerCase())
}

function readBytes(file){
 const stat=fs.statSync(file)
 if(!stat.isFile()||stat.size>LIMIT)throw Error('请选择不超过 25MB 的文档')
 return fs.readFileSync(file)
}

// 从 ZIP 中央目录定位正文，允许局部文件头使用数据描述符。
function documentXml(buf){
 const invalid=()=>{throw Error('文档结构无效，请另存为未加密的 DOCX 或纯文本')}
 let end=buf.length-22
 const min=Math.max(0,end-65535)
 for(;end>=min;end--){
  if(buf.readUInt32LE(end)===0x06054b50&&end+22+buf.readUInt16LE(end+20)===buf.length)break
 }
 if(end<min||buf.readUInt32LE(end+4)!==0)invalid()
 const count=buf.readUInt16LE(end+10)
 let p=buf.readUInt32LE(end+16)
 for(let i=0;i<count;i++){
  if(p+46>end||buf.readUInt32LE(p)!==0x02014b50)invalid()
  const nameLen=buf.readUInt16LE(p+28)
  const next=p+46+nameLen+buf.readUInt16LE(p+30)+buf.readUInt16LE(p+32)
  if(next>end)invalid()
  if(buf.toString('utf8',p+46,p+46+nameLen)==='word/document.xml'){
   const method=buf.readUInt16LE(p+10),size=buf.readUInt32LE(p+20),expected=buf.readUInt32LE(p+24)
   const local=buf.readUInt32LE(p+42)
   if((buf.readUInt16LE(p+8)&1)||expected>LIMIT||local+30>p||buf.readUInt32LE(local)!==0x04034b50)invalid()
   const start=local+30+buf.readUInt16LE(local+26)+buf.readUInt16LE(local+28)
   if(start+size>p||![0,8].includes(method))invalid()
   const data=buf.subarray(start,start+size)
   let xml
   try{xml=method===8?inflateRawSync(data,{maxOutputLength:LIMIT}):data}catch{invalid()}
   if(xml.length!==expected)invalid()
   return decodeBytes(xml)
  }
  p=next
 }
 invalid()
}

function docxText(buf){
 const xml=documentXml(buf)
 const parts=[]
 // 仅收集正文文本与排版分隔符，跳过域指令、删除记录及外部关系。
 for(const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<\/w:(p|tc|tr)>/g)){
  if(m[1]!==undefined)parts.push(m[1])
  else parts.push(m[2]==='tab'||m[3]==='tc'?'\t':'\n')
 }
 const text=parts.join('').replace(/&(lt|gt|amp|quot|apos|#x[\da-fA-F]+|#\d+);/g,(_,key)=>{
  if(!key.startsWith('#'))return {lt:'<',gt:'>',amp:'&',quot:'"',apos:"'"}[key]
  const n=key[1]==='x'?parseInt(key.slice(2),16):Number(key.slice(1))
  return n<=0x10ffff?String.fromCodePoint(n):''
 })
 return normalize(text)
}

function normalize(raw){
 const text=raw.replace(/\u00a0/g,' ').replace(/\r\n?/g,'\n').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
 if(!text)throw Error('文件内容为空')
 return text+'\n'
}

export function extractDocx(file){
 return docxText(readBytes(file))
}

function decodeBytes(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2))
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2))
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8')
  const sample = buf.subarray(0, Math.min(buf.length, 4000))
  let zeros = 0
  for (let i = 1; i < sample.length; i += 2) if (sample[i] === 0) zeros++
  if (zeros > sample.length / 8) return new TextDecoder('utf-16le').decode(buf)
  try { return new TextDecoder('utf-8', {fatal: true}).decode(buf) } catch {}
  try { return new TextDecoder('gbk').decode(buf) } catch {}
  return buf.toString('utf8')
}

// 只读常见 RTF 正文字段。忽略嵌入对象、域指令、元数据和隐藏文本。
function rtfText(buf){
 const data=buf.toString('latin1')
 const hidden=new Set('fonttbl colortbl stylesheet info pict object objdata header headerl headerr headerf footer footerl footerr footerf fldinst filetbl listtable listoverridetable generator datastore xmlnstbl nonshppict shppict annotation atnauthor'.split(' '))
 const stack=[]
 const token=/\\(?:([a-zA-Z]+)(-?\d+)? ?|'([\da-fA-F]{2})|(.))|[{}]|[^\\{}\r\n]+/gy
 let state={skip:false,uc:1,encoding:'windows-1252'},fallback=0,text='',bytes=[]
 function flush(){
  if(bytes.length)text+=new TextDecoder(state.encoding).decode(Uint8Array.from(bytes))
  bytes=[]
 }
 function append(s){
  if(state.skip)return
  if(fallback){const n=Math.min(s.length,fallback);s=s.slice(n);fallback-=n}
  for(let i=0;i<s.length;i++){
   bytes.push(s.charCodeAt(i))
   if(bytes.length===65536)flush()
  }
 }
 let p=0
 while(p<data.length){
  if(data[p]==='\n'||data[p]==='\r'){p++;continue}
  token.lastIndex=p
  const hit=token.exec(data)
  if(!hit)throw Error('RTF 格式无效')
  p=token.lastIndex
  const [raw,word,num,hex,symbol]=hit
  if(hex){append(String.fromCharCode(parseInt(hex,16)));continue}
  if(!word&&!symbol&&raw!=='{'&&raw!=='}'){append(raw);continue}
  flush()
  if(raw==='{'){
   if(stack.length>=256)throw Error('RTF 嵌套过深')
   stack.push(state)
   state={...state}
  }else if(raw==='}'){
   if(!stack.length)throw Error('RTF 结构无效')
   state=stack.pop()
   if(!stack.length)break
  }else if(word==='bin'){
   const size=Number(num)
   if(!Number.isSafeInteger(size)||size<0||p+size>data.length)throw Error('RTF 长度无效')
   p+=size
  }else if(symbol==='*'||hidden.has(word)||word==='v'&&num!=='0')state.skip=true
  else if(!state.skip){
   if(word==='ansicpg')state.encoding=({'936':'gbk','950':'big5','932':'shift_jis','65001':'utf-8'})[num]||'windows-1252'
   else if(word==='uc')state.uc=Math.max(0,Math.min(16,Number(num)||0))
   else if(word==='u'){text+=String.fromCharCode(Number(num));fallback=state.uc}
   else if(word==='par'||word==='line'||word==='row')text+='\n'
   else if(word==='tab'||word==='cell')text+='\t'
   else if(symbol&&'\\{}'.includes(symbol))append(symbol)
   else if(symbol==='~')append(' ')
  }
 }
 if(stack.length)throw Error('RTF 结构无效')
 return normalize(text)
}

function extract(buf,name){
 if(!supportedExt(name))throw Error('此文档需先另存为 .docx、.md 或 .txt')
 if(!buf.length||buf.length>LIMIT)throw Error('文件为空或超过 25MB')
 if(/\.(docx|doc|wps|rtf)$/i.test(name)){
  if(buf.toString('latin1',0,5)==='{\\rtf')return rtfText(buf)
  if(buf[0]===0x50&&buf[1]===0x4b)return docxText(buf)
  throw Error('旧版二进制或损坏的文档请另存为 .docx 或 .txt')
 }
 const text=decodeBytes(buf)
 if(text.includes('\0'))throw Error('文件内容不是纯文本')
 return normalize(text)
}

export function extractTextFromFile(file,originalName){
 return extract(readBytes(file),originalName||file)
}

export function extractFromBase64({name,dataBase64}={}){
 const encoded=String(dataBase64||'').replace(/^data:[^,]*,/,'').replace(/\s/g,'')
 if(encoded.length>Math.ceil(LIMIT/3)*4)throw Error('文件过大（上限 25MB）')
 if(!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)||encoded.length%4===1)throw Error('文件数据无效')
 return extract(Buffer.from(encoded,'base64'),name)
}
