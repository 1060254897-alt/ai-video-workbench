// Tests only run on an isolated copy, with local fixtures instead of real model credentials.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
const src = fileURLToPath(new URL('../',import.meta.url))
const listen = async server => { server.listen(0,'127.0.0.1'); await once(server,'listening'); return server.address().port }

test('本地工作台 · 零密钥启动和模拟服务联测', {timeout:30000}, async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'workbench-test-'))
  const file = name => path.join(tmp,name)
  let child, mock
  t.after(async () => {
    if(child && child.exitCode===null && child.signalCode===null){const stopped=once(child,'exit');child.kill();await stopped}
    if(mock){mock.closeAllConnections();mock.close()}
    if(path.dirname(tmp)===path.resolve(os.tmpdir()) && /^workbench-test-[a-zA-Z0-9]+$/.test(path.basename(tmp))) fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3})
  })
  for(const name of ['webui','tools','prompts','agents','package.json','.env.example']) {
    fs.cpSync(path.join(src,name),file(name),{recursive:true,filter:f=>!fs.lstatSync(f).isSymbolicLink() && (!path.basename(f).startsWith('.')||path.basename(f)==='.env.example')})
  }
  mock = createServer(async (req,res) => {
    const chunks=[]; for await(const b of req) chunks.push(b)
    const body=Buffer.concat(chunks).toString(), route=req.url
    requests.push({route,auth:req.headers.authorization,body})
    if(route==='/v1/videos/jobA/content') {res.writeHead(200,{'Content-Type':'video/mp4'});return res.end('fixture')}
    const output=route==='/v1/chat/completions'?{choices:[{message:{content:JSON.stringify({scenes:[{title:'开场',summary:'翻开书页',timeStart:0,timeEnd:5}]})}}]}:
      route==='/v1/images/generations'?{data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}]}:
      route==='/v1/videos'?{id:'jobA'}:route==='/v1/videos/jobA'?{status:'completed'}:null
    res.writeHead(output?200:401,{'Content-Type':'application/json'});res.end(JSON.stringify(output||{error:req.headers.authorization}))
  })
  const requests=[], endpoint=`http://127.0.0.1:${await listen(mock)}/v1`
  const probe=createServer(), port=await listen(probe); await new Promise(resolve=>probe.close(resolve))
  const base=`http://127.0.0.1:${port}`
  child=spawn(process.execPath,['webui/server.mjs','--port',String(port)],{cwd:tmp,stdio:['ignore','pipe','inherit'],env:{...process.env,WRITER_BASE_URL:endpoint,WRITER_MODEL:'must-not-inherit'}})
  const started=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>['stopped'])]);assert.equal(String(started[0]).trim(),base)
  const api=async (url,body) => {
    const r=await fetch(base+'/api/'+url,body?{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body)}:{})
    const json=await r.json();assert.ok(r.ok,url+': '+(json.error||r.status));return json
  }
  const load=name=>import(pathToFileURL(file('tools/'+name+'.mjs')).href)
  await t.test('页面、空库、七个角色与配置隔离',async()=>{
    for(const p of ['/','/studio','/setup','/setup.js','/demo'])assert.equal((await fetch(base+p)).status,200)
    assert.deepEqual(await api('memes'),[]);assert.deepEqual(await api('candidates'),[])
    assert.equal((await api('studio/skills/catalog')).skills.length,7)
    const roles=await api('setup');assert.equal(roles.length,7);assert.ok(roles.every(s=>!s.ready))
    assert.equal((await fetch(base+'/api/setup',{headers:{Origin:'https://example.invalid'}})).status,403)
    assert.equal(requests.length,0)
  })
  await t.test('手动录入、去重、审核入库',async()=>{
    const data={keywords:'纸飞机，纸飞机\n翻页'}
    assert.equal((await api('candidates/add',data)).added,2);assert.equal((await api('candidates/add',data)).added,0)
    const [{id}]=await api('candidates');await api('candidates/approve',{id,category:'剧情类',signature:'纸飞机折返',howToUse:'接住纸飞机揭开谜底'})
    assert.equal((await api('memes'))[0].name,'纸飞机')
  })
  const {project}=await api('studio/projects',{title:'示例',scriptMd:'翻开书页，纸飞机飞出。'})
  await t.test('分步审核默认开启，视频档位未配时明确拦截',async()=>{
    assert.equal(project.pipeline.mode,'step');assert.equal(Object.values(project.pipeline.checkpoints).filter(Boolean).length,6)
    const report=await api('studio/project/workflow/dry-run',{id:project.id,target:'video'})
    assert.match(report.blockers.join(' '),/VIDEO_MODEL/);assert.equal(requests.length,0)
  })
  const secret=randomUUID(), config=['WRITER','VISION','IMAGE','VIDEO'].map(role=>`${role}_BASE_URL=${endpoint}\n${role}_MODEL=model-${role}\n${role}_API_KEY=${role}-${secret}`).join('\n')
  const setup=()=>execFileSync(process.execPath,['tools/setup.mjs'],{cwd:tmp,encoding:'utf8'})
  await t.test('配置向导不覆盖现有值、不回显凭据或地址',async()=>{
    setup();assert.equal(fs.readFileSync(file('.env'),'utf8'),fs.readFileSync(file('.env.example'),'utf8'))
    fs.writeFileSync(file('.env'),config);const log=setup();assert.equal(fs.readFileSync(file('.env'),'utf8'),config)
    const states=await api('setup');assert.equal(states.filter(x=>x.ready).length,4)
    const output=log+JSON.stringify([states,await api('ai/config'),await api('studio/config')]);for(const s of [secret,endpoint,'model-WRITER']) assert.ok(!output.includes(s))
    assert.equal((await fetch(base+'/.env')).status,404);assert.equal(requests.length,0)
  })
  await t.test('写作拆场、图像生成和视觉输入使用独立密钥',async()=>{
    const {splitScenes}=await load('studio-ai');const {scenes}=await splitScenes(project)
    assert.equal(scenes[0].durationSec,5);assert.ok(scenes[0].skillsUsed.includes('production'))
    assert.equal(requests.at(-1).auth,'Bearer WRITER-'+secret);assert.ok(!requests.at(-1).body.includes('{{SCRIPT}}'))
    const {generateImage}=await load('studio-image');const {ref}=await generateImage({id:project.id,prompt:'纸飞机'},()=>{})
    assert.equal(requests.at(-1).auth,'Bearer IMAGE-'+secret)
    const {runController}=await load('ai-controller');await runController({user:'识别主体',images:[ref.file]})
    assert.equal(requests.at(-1).auth,'Bearer VISION-'+secret);assert.match(requests.at(-1).body,/data:image\/png;base64,/)
    await assert.rejects(runController({user:'审核',controller:'reviewer'}),/REVIEWER_MODEL/)
  })
  await t.test('视频网关提交、查询、下载协议（非视频解码测试）',async()=>{
    const v=await load('studio-platform');const promptFile=file('prompt.txt');fs.writeFileSync(promptFile,'纸飞机折返')
    const job=await v.submitVideo({promptFile,dur:5,modelId:'video',resolution:'720p',ratio:'9:16'})
    const out=await v.pollAndDownload({msgId:job.aiMessageId,modelId:'video',outDir:tmp,fileName:'mock.mp4'})
    assert.equal(fs.readFileSync(out.file,'utf8'),'fixture');assert.ok(requests.slice(-3).every(r=>r.auth==='Bearer VIDEO-'+secret))
    await assert.rejects(v.submitVideo({promptFile,dur:5,modelId:'video-long'}),/VIDEO_LONG_MODEL/)
  })
  await t.test('拒绝不安全的远端地址，错误不回传服务正文',async()=>{
    const {provider,send,setupStatus}=await load('provider')
    await assert.rejects(send(provider('writer'),'/unauthorized'),err=>err.message.includes('401')&&!err.message.includes(secret))
    fs.writeFileSync(file('.env'),'WRITER_BASE_URL=http://example.invalid/v1\nWRITER_MODEL=demo')
    assert.equal(setupStatus().find(s=>s.id==='writer').ready,false)
  })
})
