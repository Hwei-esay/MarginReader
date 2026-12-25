// NODE_PATH=<playwright directory> node tests/assistant.cjs
const { chromium }=require('playwright');
const { strict:assert }=require('node:assert');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  const p=await browser.newPage({viewport:{width:300,height:630}});
  const errors=[];
  p.setDefaultTimeout(4000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)});
  const shot=async name=>{
    if (process.env.AI_SCREENSHOTS) await p.screenshot({path:process.env.AI_SCREENSHOTS+'-'+name+'.png'});
    assert(await p.evaluate(()=>!Array.from(document.querySelectorAll('.as-thread,.as-main,.as-settings')).some(x=>x.scrollWidth>x.clientWidth)));
  };
  try {
    await p.route('**/*',r=>{
      const url=new URL(r.request().url());
      if (url.origin!=='https://test.invalid') return r.abort();
      if (url.pathname==='/') return r.fulfill({contentType:'text/html',body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="style.css"><style>body{margin:0}main{height:100vh}</style><link rel="stylesheet" href="assistant.css"><link rel="stylesheet" href="vendor/katex/katex.min.css"><main id="assistant"></main>'});
      if (!/^\/(assistant\.(css|js)|markdown\.js|style\.css|vendor\/(markdown-it|katex)\/(fonts\/)?[\w.-]+)$/.test(url.pathname)) return r.abort();
      return r.fulfill({path:path.join(__dirname,'../web',url.pathname)});
    });
    await p.goto('https://test.invalid/');
    await p.evaluate(async()=>{
      const {Assistant}=await import('./assistant.js');
      window.s={history:[],calls:[],cfg:{provider:'codex',tools:{codex:'/Applications/Codex.app/Contents/Resources/codex',agy:''}}};
      window.a=new Assistant(document.querySelector('main'),{
        async call(action,payload) {
          s.calls.push({action,payload});
          if (action==='ai.config') return structuredClone(s.cfg);
          if (action==='ai.save') {
            if (s.saveFail) throw Error('mock save failure');
            s.cfg.provider=payload.provider;
            if(payload.provider==='api')s.cfg.api={base:payload.base,model:payload.model,hasKey:!!payload.key};
            return structuredClone(s.cfg);
          }
          if (action==='ai.chat') {
            s.chat=payload;
            if (s.hang) return await new Promise(resolve=>s.resume=()=>resolve({text:'Stale'}));
            if (s.fail) throw Error('mock failure');
            return {text:'**晶格** [p.2] [p.88] <img src=x onerror=alert(1)>'};
          }
          return {};
        },
        async text(p) {return ['', 'Introduction and abstract. Local only.', 'Methods: lattice dynamics.', 'Conclusion: strong coupling.'][p]},
        go(p){s.page=p},page:()=>2,history(m){s.history=m}
      });
      window.paper={id:'p',pages:3,title:'Paper',authors:'A',abstract:'Local only.',history:[]};
      a.open(paper);
      await a.ready;
    });
    await shot('welcome');
    assert.equal(await p.locator('.as-mode').textContent(),'Codex CLI');
    await p.locator('.as-mode').click();
    const choose=id=>p.locator('input[name=provider][value='+id+']');
    assert(await choose('agy').isDisabled());
    assert.equal(await p.locator('.as-settings input:not([type=radio])').count(),0);
    await shot('missing');
    await choose('local').check();
    await p.click('.as-save');
    assert.deepEqual(await p.evaluate(()=>s.calls.at(-1).payload),{provider:'local'});
    await p.getByText('查找研究方法').click();
    await p.keyboard.press('Enter');
    await p.locator('.as-page').click();
    assert.equal(await p.evaluate(()=>s.page),2);
    assert.equal(await p.evaluate(()=>s.chat),undefined);
    await shot('local');
    await p.locator('.as-mode').click();
    await p.evaluate(()=>s.cfg.tools.agy='/Users/example/.local/bin/agy');
    await p.click('.as-refresh');
    assert(await choose('agy').isEnabled());
    assert(await choose('local').isChecked());
    await choose('codex').check();
    await shot('settings');
    await p.evaluate(()=>s.saveFail=true);
    await p.click('.as-save');
    await p.getByText('mock save failure').waitFor();
    await p.evaluate(()=>s.saveFail=false);
    await p.click('.as-save');
    await p.evaluate(()=>a.ask({quote:'selected quote',page:2}));
    await p.evaluate(()=>a.select(null));
    await shot('selection');
    assert.equal(await p.evaluate(()=>s.chat),undefined);
    await p.click('.as-send');
    await p.waitForFunction(()=>s.history.length===4);
    assert.deepEqual(await p.evaluate(()=>Object.keys(s.chat).sort()),['context','history','id','provider','question']);
    assert.equal(await p.evaluate(()=>s.chat.provider),'codex');
    assert.match(await p.evaluate(()=>s.chat.context),/selected quote/);
    assert(!await p.evaluate(()=>s.chat.context.includes('Local only.')));
    assert.deepEqual(await p.evaluate(()=>s.chat.history),[]);
    assert.equal(await p.locator('.as-page').count(),2);
    assert.equal(await p.locator('img').count(),0);
    await p.locator('button[aria-label="复制回复"]').last().click();
    assert.equal(await p.evaluate(()=>s.calls.at(-1).action),'ai.copy');
    await shot('chat');
    await p.selectOption('.as-scope','page');
    await p.fill('textarea','page question');
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>s.history.length===6);
    assert.match(await p.evaluate(()=>s.chat.context),/lattice dynamics/);
    assert.equal(await p.evaluate(()=>s.chat.history.length),2);
    await p.evaluate(()=>a.open({...paper,history:[
      {role:'user',text:'old private'}, {role:'assistant',model:'old model',text:'legacy answer'}, ...s.history]}));
    assert.equal(await p.locator('.as-byline').first().textContent(),'old model');
    await p.click('.as-mode');
    await choose('agy').check();
    await p.click('.as-save');
    await p.fill('textarea','question for agy only');
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>s.history.length===10);
    assert.equal(await p.evaluate(()=>s.chat.provider),'agy');
    assert.deepEqual(await p.evaluate(()=>s.chat.history),[]);
    await p.click('.as-mode');
    await choose('codex').check();
    await p.click('.as-save');
    for (let n=1; n<=3; n++) {
      await p.fill('textarea','codex '+n);
      await p.keyboard.press('Enter');
      await p.waitForFunction(n=>s.history.length===10+2*n,n);
    }
    assert.deepEqual(await p.evaluate(()=>s.chat.history.filter(x=>x.role==='user').map(x=>x.text)),['page question','codex 1','codex 2']);
    await p.evaluate(()=>s.fail=true);
    await p.selectOption('.as-scope','all');
    await p.fill('textarea','whole paper');
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>a.notice.textContent==='mock failure');
    assert.match(await p.evaluate(()=>s.chat.context),/Conclusion/);
    assert.equal(await p.inputValue('textarea'),'whole paper');
    await p.evaluate(()=>{s.fail=false;s.hang=true});
    await p.click('.as-send');
    await p.waitForFunction(()=>s.resume);
    await p.click('.as-send');
    assert.equal(await p.evaluate(()=>s.calls.at(-1).action),'ai.cancel');
    await p.evaluate(()=>{s.resume(); s.resume=null;});
    assert.equal(await p.inputValue('textarea'),'whole paper');
    await p.click('.as-send');
    await p.waitForFunction(()=>s.resume);
    await p.evaluate(()=>{a.open({...paper,id:'second'}); s.resume()});
    assert.equal(await p.evaluate(()=>s.calls.at(-1).action),'ai.cancel');
    assert.equal(await p.evaluate(()=>a.messages.length),0);
    assert.equal(await p.locator('.as-quote button').count(),0);
    await p.evaluate(()=>a.open({...paper,history:s.history}));
    assert.equal(await p.locator('.as-answer').count(),8);
    await p.locator('[aria-label="清空对话"]').click();
    await p.getByText('确认清空').click();
    assert.equal(await p.evaluate(()=>s.history.length),0);
    await p.evaluate(()=>{
      a.api.text=async i=>i===1?'Abstract: opening':i===20?'Conclusion: ending':'Methods: protocol '+i;
      a.open({...paper,id:'long',pages:20});
      s.hang=false;
    });
    await p.getByText('概括全文').click();
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>s.history.length===2);
    assert.match(await p.evaluate(()=>s.chat.context),/\[p.20\] Conclusion: ending/);
    assert.deepEqual(await p.evaluate(()=>s.chat.history),[]);
    await p.evaluate(()=>a.open(paper));
    const md=require('node:fs').readFileSync(path.join(__dirname,'answer.md'),'utf8');
    await p.evaluate(text=>a.open({...paper,history:[
      {role:'user',text:'old question',base:'http://localhost:60018/v1'},
      {role:'assistant',text,model:'prior',base:'http://localhost:60018/v1',pages:[1]}]}),md);
    assert.equal(await p.locator('.as-answer h2').count(),3);
    assert.equal(await p.locator('.as-answer tbody tr').count(),3);
    assert.equal(await p.locator('.as-answer hr').count(),1);
    assert.equal(await p.locator('.as-answer .katex-display').count(),1);
    assert.equal(await p.locator('.as-answer .as-inline .katex').count(),2);
    assert.equal(await p.locator('.as-answer .as-page').count(),1);
    assert.equal(await p.locator('.as-answer .as-math-source').count(),0);
    assert.match(await p.locator('.as-answer pre code').textContent(),/print.*\[p\.1\]/);
    await p.locator('button[aria-label="复制回复"]').click();
    assert.equal(await p.evaluate(()=>s.calls.at(-1).payload.text),md);
    await p.evaluate(async()=>{await document.fonts.ready; document.querySelector('.as-thread').scrollTop=0});
    await shot('md');
    await p.click('.as-mode');
    await choose('api').check();
    await p.getByText('Ollama',{exact:true}).click();
    assert.equal(await p.inputValue('input[name=base]'),'http://localhost:11434/v1');
    await p.fill('input[name=base]','http://localhost:60018/v1');
    await p.fill('input[name=model]','test');
    await p.click('.as-save');
    await p.fill('textarea','prior question');
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>s.chat.provider==='api');
    assert.equal(await p.evaluate(()=>s.chat.history.length),2);
    assert.equal(await p.evaluate(()=>s.chat.model),'test');
    assert.match(await p.locator('.as-privacy').textContent(),/localhost:60018/);
    await p.click('.as-mode');
    await p.fill('input[name=base]','http://127.0.0.1:1999/v1');
    await p.click('.as-save');
    await p.fill('textarea','new provider');
    await p.keyboard.press('Enter');
    await p.waitForFunction(()=>s.chat.base.includes('1999'));
    assert.deepEqual(await p.evaluate(()=>s.chat.history),[]);
    await p.click('.as-mode');
    await choose('codex').check();
    await p.click('.as-save');
    await p.setViewportSize({width:260,height:500});
    await p.evaluate(text=>a.open({...paper,history:[{role:'assistant',provider:'agy',pages:[1],text}]}),
      md+'\n$$x^2+y^2=z^2$$\n\n![no](https://test.invalid/beacon) <svg onload=alert(1)></svg> [bad](javascript:alert(1))\n\n'+
      '\\[\\href{javascript:alert(1)}{bad}\\]\n\n|A|B|C|D|E|\n|---|---|---|---|---|\n|1|2|3|4|5|\n\n'+
      '\\['+Array(100).fill('x').join('+')+'\\]');
    assert.equal(await p.locator('.as-answer img, .as-answer svg[onload], .as-answer a, .as-answer script').count(),0);
    assert.equal(await p.locator('.as-answer .katex-display').count(),4);
    // Wait for ResizeObserver and the scheduled frame to contain the long equation.
    await p.waitForFunction(()=>{
      const box=document.querySelector('.as-answer .as-display:last-child');
      return box && box.scrollWidth>box.clientWidth && getComputedStyle(box).overflowX==='auto';
    });
    await shot('mathNarrow');
    // WebKit gives short KaTeX subscripts a few pixels of phantom overflow.
    // Only genuinely wide, unbreakable math should become a scroll container.
    const equation=Array(16).fill('x_i').join('+');
    const unbroken='\\mathrm{'+'W'.repeat(28)+'}';
    const math='寿命 $\\tau_\\lambda$，模式布居 $\\delta f_\\lambda$。\n\n$'+equation+'$\n\n$'+unbroken+'$\n\n$$x^2$$\n\n$$'+equation+'$$';
    await p.evaluate(async text=>{
      a.open({...paper,history:[{role:'assistant',provider:'agy',text}]});
      void document.body.offsetWidth;
      await document.fonts.ready;
    },math);
    const checkScroll=async narrow=>{
      await p.waitForFunction(small=>{
        const boxes=[...document.querySelectorAll('.as-body :is(.as-inline,.as-display)')];
        return boxes.length===6 && boxes.every((box,i)=>{
          const style=getComputedStyle(box);
          if(small && (i===3 || i===5)) {
            box.scrollLeft=12;
            return style.overflowX==='auto' && box.scrollLeft>0 && style.overflowY!=='auto';
          }
          return style.overflowX==='visible' && style.overflowY==='visible';
        });
      },narrow);
      await shot(narrow?'formula-scroll':'formula-fit');
    };
    await checkScroll(true);
    await p.setViewportSize({width:820,height:500});
    await checkScroll(false);
    await p.setViewportSize({width:260,height:500});
    await checkScroll(true);
    await p.evaluate(()=>a.open(paper));
    await shot('narrow');
    await p.click('.as-mode');
    await p.evaluate(()=>{s.cfg.tools.codex=''; s.cfg.provider='agy'});
    await p.click('.as-refresh');
    assert(await choose('codex').isChecked());
    assert(await p.locator('.as-save').isDisabled());
    await shot('narrowSettings');
    await p.locator('[aria-label="关闭设置"]').click();
    await p.fill('textarea','do not send');
    await p.keyboard.press('Enter');
    assert(await p.locator('.as-send').isDisabled());
    assert.equal(await p.evaluate(()=>s.calls.at(-1).action),'ai.config');
    assert.match(await p.locator('.as-privacy').textContent(),/未找到 Codex CLI/);
    assert.deepEqual(errors,[]);
    console.log('Assistant UI: local retrieval, citations, CLI selection and refresh, isolation, scopes, errors, cancellation, unavailable provider and clear passed.');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
