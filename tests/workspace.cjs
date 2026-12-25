// Full workspace interactions on a 900px-wide laptop. No network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../web');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  const page=await browser.newPage({viewport:{width:900,height:624}});
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.setContent('<article><h1>Single article</h1><p>Readable passage with a few tokens.</p></article>');
    const bytes=await page.pdf();
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.host!=='workspace.test')return route.abort();
      if(url.pathname.endsWith('.pdf'))return route.fulfill({body:bytes,contentType:'application/pdf'});
      if(url.pathname.endsWith('.jpg'))return route.abort();
      await route.fulfill({path:path.join(root,url.pathname),...(url.pathname.endsWith('mjs')?{contentType:'text/javascript'}:{})});
    });
    await page.addInitScript(()=>{
      window.webkit={messageHandlers:{local:{postMessage:async ({action,payload})=>{
        if(action==='save')window.db=JSON.parse(payload.value);
        if(action==='ai.config')return {provider:'local',tools:{codex:'',agy:''}};
        if(action==='load')return '';
        if(action==='ready')window.started=true;
        if(action==='export')window.output=payload;
        return true;
      }}}};
    });
    await page.goto('https://workspace.test/index.html');
    await page.waitForFunction(()=>window.started);
    const click=act=>page.locator('[data-act="'+act+'"]:visible').first().click();
    const create=async name=>{
      await click('new');await page.fill('#editor input[name=name]',name);await page.click('#editor [type=submit]');
    };
    await create('分类 A');await create('分类 B');
    await page.locator('.nav').first().click();
    for(const n of [1,2])await page.evaluate(n=>receivePaper({id:String(n).repeat(64),title:'Article '+n,authors:'He Wang, John Doe',pages:1,year:'2023',arxiv:'',abstract:''}),n);
    await page.waitForSelector('.rd-text span');
    await page.locator('.row.active').dragTo(page.locator('.nav').filter({hasText:'分类 A'}));
    await page.waitForFunction(()=>db.papers[0].groups.length===1);
    await page.locator('.row.active').dragTo(page.locator('.nav').filter({hasText:'分类 B'}));
    await page.waitForFunction(()=>db.papers[0].groups.length===2);
    await page.locator('.nav').filter({hasText:'分类 B'}).click();
    assert.equal(await page.locator('.row').count(),1);
    await page.locator('#tabs [data-act=detail]').click();
    await page.click('[data-act=createFor][data-value=tags]');
    await page.fill('#editor input[name=name]','<input onfocus=bad()>');await page.click('#editor [type=submit]');
    assert.equal(await page.locator('.pickset input').count(),0);
    await page.click('#sideTabs [data-act=notes]');await click('newNote');
    await page.fill('#editor textarea','页批注');await page.click('#editor [type=submit]');
    await click('exportMenu');await click('annotated');
    assert.equal(await page.evaluate(()=>output.format),'pdf');
    assert.equal(await page.evaluate(()=>output.marks[0].note),'页批注');
    await page.keyboard.press('Meta+k');await page.fill('#global input','Article 1');
    await page.keyboard.press('Enter');await page.waitForSelector('.rd-text span');
    assert.equal(await page.locator('.paper-name span').textContent(),'Article 1');
    assert.equal(await page.locator('.note').count(),0);
    assert.deepEqual(await page.evaluate(()=>['#sideTabs','#tabs','#status','.rd-tools'].filter(s=>{const el=document.querySelector(s);return el.clientWidth+1<el.scrollWidth})),[]);
    assert.deepEqual(errors,[]);
    console.log('Workspace: drag to multiple libraries, scope, tag escaping, side panel, page annotation, export action, search and article switch passed.');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
