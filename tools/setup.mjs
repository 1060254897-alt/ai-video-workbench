import {readFileSync,writeFileSync} from 'node:fs'
import {setupStatus} from './provider.mjs'
const file=name=>new URL('../'+name,import.meta.url)
try{
 writeFileSync(file('.env'),readFileSync(file('.env.example')),{flag:'wx',mode:0o600})
 console.log('已创建本机 .env。请在文本编辑器中填写，勿上传。')
}catch(e){if(e.code!=='EEXIST')throw e;console.log('沿用现有 .env，未覆盖。')}
console.log('建议先填 WRITER（中文对话 + JSON）；其他模型按需配置。')
for(const role of setupStatus())console.log(role.label,role.ready?'字段齐全':role.reason)
console.log('启动：npm start  |  配置指南：http://127.0.0.1:8787/setup')
