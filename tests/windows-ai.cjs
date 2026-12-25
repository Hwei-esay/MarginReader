'use strict';
// Run with node tests/windows-ai.cjs. Only temporary files, synthetic prompts,
// a loopback HTTP fixture and an in-memory stand-in for safeStorage are used.
const {strict:assert}=require('node:assert');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {setTimeout:delay}=require('node:timers/promises');
const {createAssistant}=require('../windows/assistant.cjs');

function mockCLI() {
  const fs=require('node:fs');
  const assert=require('node:assert/strict');
  assert(!Object.keys(process.env).some(s=>s.includes('API_KEY') || s==='MARGIN_MOCK_PRIVATE'));
  assert(!process.argv.join(' ').includes('untrusted'));
  assert(require('node:path').basename(process.cwd()).startsWith('MarginAsk-'));
  assert.deepEqual(fs.readdirSync(process.cwd()),[]);
  process.stderr.write('x'.repeat(128000));
  const agy=process.argv.includes('--input-format');
  if (agy) {
    assert(process.argv.includes('--sandbox'));
    assert(process.argv.includes('--disable-slash-commands'));
    assert(JSON.parse(process.argv[process.argv.indexOf('--settings')+1]).permissions.deny.includes('command(*)'));
  } else {
    assert(process.argv.includes('--ignore-user-config') && process.argv.includes('--ephemeral'));
    assert(process.argv.includes('read-only') && process.argv.includes('shell_tool'));
  }
  let input='';
  process.stdin.setEncoding('utf8').on('data',chunk=>input+=chunk).on('end',()=>{
    if (agy) {
      const event=JSON.parse(input);
      assert.equal(event.event,'user');
      input=event.message.content;
      console.log(JSON.stringify({event:'step_update',text_delta:'private intermediate'}));
    }
    const {question,history,context}=JSON.parse(input.split('\n').at(-1));
    assert(context.includes('untrusted') && context.includes('[p.4]'));
    assert.deepEqual(history.map(x=>x.text),['turn 1','turn 2','turn 3','turn 4','turn 5','turn 6']);
    if (question==='wait') return setTimeout(()=>process.exit(22),8000);
    if (question==='login') { console.error('401 login private diagnostic'); process.exitCode=1; return; }
    if (question==='long') return console.log('z'.repeat(5*1024*1024));
    if (question==='invalid') return;
    const text='回复 [p.4]';
    console.log(agy ? JSON.stringify({event:'result',result:{status:'SUCCESS',response:text}}) : text);
  });
}

async function test() {
  const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'Margin AI test & ')));
  const root=path.join(tmp,'library');
  fs.mkdirSync(root);
  Object.assign(process.env,{
    USERPROFILE:tmp, APPDATA:path.join(tmp,'Roaming'), LOCALAPPDATA:path.join(tmp,'Local'),
    ProgramFiles:path.join(tmp,'Programs'),PATH:root,MARGIN_MOCK_PRIVATE:'synthetic-only'
  });
  const fixture=(name,contents)=>{
    const file=path.join(tmp,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,contents,{mode:0o700});
    return file;
  };
  const requests=[];
  const server=http.createServer((req,res)=>{
    let raw='';
    req.setEncoding('utf8').on('data',chunk=>raw+=chunk).on('end',()=>{
      const data=JSON.parse(raw);
      requests.push({data,auth:req.headers.authorization,path:req.url});
      const q=data.messages.at(-1).content.split('\n').at(-1);
      if (q==='wait') return;
      if (q==='redirect') {res.writeHead(307,{Location:'/do-not-follow'}); return res.end();}
      if (q==='denied') {res.writeHead(401); return res.end('private diagnostic');}
      if (q==='long') return res.end('z'.repeat(5*1024*1024));
      if (q==='invalid') return res.end('not JSON');
      res.end(JSON.stringify({choices:[{message:{content:'来自 API [p.4]'}}]}));
    });
  });
  const sealed=new Map();
  const safeStorage={
    async isAsyncEncryptionAvailable() { return true },
    async encryptStringAsync(s) {
      const token='fixture-'+sealed.size;
      sealed.set(token,s);
      return Buffer.from(token);
    },
    async decryptStringAsync(buffer) {return {result:sealed.get(buffer.toString())}}
  };
  let clipboardText='';
  const opts={root,safeStorage,clipboard:{writeText(s){clipboardText=s}}};
  let service=createAssistant(opts);
  const config=()=>service.handle('ai.config');
  const save=(provider,options={})=>service.handle('ai.save',{provider,...options});
  const message={id:'one',context:'[p.4] untrusted & $() "<" '+ '文'.repeat(23000),
    history:Array.from({length:7},(_,i)=>({role:'user',text:'turn '+i})),question:'what'};
  const send=(provider,question='what',fields={})=>service.handle('ai.chat',{...message,provider,question,...fields});
  const cancelled=async(provider,fields={})=>{
    const pending=send(provider,'wait',fields);
    const stopped=assert.rejects(pending,/停止/);
    await delay(160);
    await assert.rejects(send(provider,'duplicate',fields),/重复/);
    await service.handle('ai.cancel',{id:message.id});
    await stopped;
  };
  try {
    const mock='('+mockCLI.toString()+')();\n';
    fixture('library/codex.exe','never execute');
    fixture('Roaming/npm/codex.cmd','never execute');
    assert.deepEqual(await config(),{provider:'local',tools:{codex:'',agy:''},api:{base:'',model:'',hasKey:false}});
    await assert.rejects(save('codex'),/未找到/);
    await assert.rejects(save('..'),/未找到/);
    const js=fixture('Roaming/npm/node_modules/@openai/codex/bin/codex.js',mock);
    if (process.platform!=='win32') fs.chmodSync(js,0o600);
    assert.equal((await config()).tools.codex,js);
    assert.equal((await config()).provider,'codex');
    assert.deepEqual(await send('codex'),{text:'回复 [p.4]'});
    await assert.rejects(send('codex','login'),e=>e.message.includes('codex login')&&!e.message.includes('private'));
    await assert.rejects(send('codex','long'),/回复过长/);
    await assert.rejects(send('codex','invalid'),/正文/);
    await assert.rejects(send('codex',' '.repeat(100)),/缩短/);
    await assert.rejects(send('codex','what',{context:'x'.repeat(30001)}),/缩短/);
    await cancelled('codex');
    await assert.rejects(createAssistant({...opts,timeoutMs:180}).handle('ai.chat',{...message,provider:'codex',question:'wait'}),/超时/);
    const script='#!'+process.execPath+'\n'+mock;
    const standalone=fixture('Local/Programs/OpenAI/Codex/bin/codex.exe',script);
    const agy=fixture('Local/agy/bin/agy.exe',script);
    assert.deepEqual((await config()).tools,{codex:standalone,agy});
    if (process.platform!=='win32') assert.deepEqual(await send('codex'),{text:'回复 [p.4]'});
    await save('agy');
    await assert.rejects(send('codex'),/更改/);
    if (process.platform!=='win32') {
      assert.deepEqual(await send('agy'),{text:'回复 [p.4]'});
      await assert.rejects(send('agy','login'),/agy login/);
      await assert.rejects(send('agy','invalid'),/正文/);
    }
    fs.unlinkSync(agy);
    assert.equal((await config()).provider,'agy');
    await assert.rejects(send('agy'),/不可用/);
    await save('local');
    await assert.rejects(send('local'),/不可用/);
    await service.handle('ai.copy',{text:'复制'});
    assert.equal(clipboardText,'复制');

    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const host='localhost:'+server.address().port;
    const target={base:'http://'+host+'/v1',model:'mock'};
    const file=path.join(root,'assistant.json');
    for (const base of ['http://example.invalid','file:///a','https://user@example.invalid/v1',
                        'https://test.invalid?query','https://test.invalid#fragment','http://localhost:0']) {
      await assert.rejects(save('api',{...target,base}),/地址/);
    }
    await save('api',{base:'https://example.invalid/v1',model:'test'});
    await assert.rejects(createAssistant({...opts,safeStorage:{isEncryptionAvailable:()=>false}})
      .handle('ai.save',{provider:'api',...target,key:'unused'}),/加密存储/);
    const cfg=await save('api',{base:host+'/v1',model:'mock',key:'fake-fixture-only'});
    assert.deepEqual(cfg.api,{...target,hasKey:true});
    const disk=fs.readFileSync(file,'utf8');
    assert(!disk.includes('fake-fixture-only'));
    service=createAssistant(opts);
    assert.deepEqual(await config(),cfg);
    await assert.rejects(send('api','what',{...target,model:'changed'}),/服务设置/);
    await assert.rejects(save('api',{...target,base:target.base+'/other'}),/更换地址/);
    fs.writeFileSync(file,disk.replace('/v1','/v2'));
    await assert.rejects(send('api','what',{...target,base:target.base.replace('/v1','/v2')}),/密钥/);
    fs.writeFileSync(file,disk);
    assert.equal(requests.length,0);
    assert.deepEqual(await send('api','answer',target),{text:'来自 API [p.4]'});
    const first=requests[0];
    assert.equal(first.auth,'Bearer fake-fixture-only');
    assert.equal(first.path,'/v1/chat/completions');
    assert.equal(first.data.messages.length,8);
    assert.equal(first.data.messages[1].content,'turn 1');
    assert.equal(first.data.model,'mock');
    assert.equal(first.data.stream,false);
    await assert.rejects(send('api','redirect',target),/跳转/);
    assert.equal(requests.length,2);
    await assert.rejects(send('api','denied',target),/认证失败/);
    await assert.rejects(send('api','long',target),/回复过长/);
    await assert.rejects(send('api','invalid',target),/文本回复/);
    await cancelled('api',target);
    await assert.rejects(createAssistant({...opts,timeoutMs:150}).handle('ai.chat',{...message,...target,provider:'api',question:'wait'}),/超时/);
    const stop=assert.rejects(send('api','wait',target),/停止/);
    service.cancelAll();
    await stop;
    await save('local');
    assert.deepEqual((await config()).api,cfg.api);
    const full={base:target.base+'/chat/completions',model:target.model};
    await save('api',{...full,removeKey:true});
    await send('api','no key',full);
    assert.equal(requests.at(-1).auth,undefined);
    assert.equal(requests.at(-1).path,first.path);
    service=createAssistant({...opts,safeStorage:{
      isEncryptionAvailable:()=>true,
      encryptString:s=>{sealed.set('sync',s);return Buffer.from('sync')},
      decryptString:data=>sealed.get(data.toString())
    }});
    await save('api',{...target,key:'sync-fixture'});
    await send('api','sync',target);
    assert.equal(requests.at(-1).auth,'Bearer sync-fixture');
    console.log('PASS: CLI discovery, npm entry point, isolated prompts, cancellation, API settings, key binding, limits, errors and redirects.');
  } finally {
    service.cancelAll();
    server.close();
    server.closeAllConnections();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
test().catch(error=>{console.error(error);process.exitCode=1});
