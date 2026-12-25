// node tests/windows-smoke.cjs /path/to/Electron /path/to/stage /path/to/1706.03762.pdf [--online]
const winRequire=require('node:module').createRequire(require.resolve('../windows/main.cjs'));
const { _electron }=winRequire('playwright');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const [executablePath,stage,pdf,online]=process.argv.slice(2);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'MarginCheck-'));
const root=path.join(tmp,'Library');
const index=path.join(root,'library.json');
const read=()=>JSON.parse(fs.readFileSync(index,'utf8'));
console.log('Test folder:',tmp);
async function run(){
  const app=await _electron.launch({executablePath,args:['--user-data-dir='+tmp,stage,pdf],timeout:30000});
  let p;
  try{
    p=await app.firstWindow({timeout:20000});
    p.setDefaultTimeout(14000);
    p.on('pageerror',e=>console.log('Error:',String(e).slice(0,250)));
    p.on('console',m=>{if(m.type()==='error')console.log('Console:',m.text().slice(0,260))});
    assert.equal(fs.realpathSync(await app.evaluate(({app})=>app.getPath('userData'))),fs.realpathSync(tmp));
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1360,840));
    const title=p.locator('.rd-sheet[data-page="1"] .rd-text span',{hasText:'Attention'}).first();
    await title.waitFor();
    assert.equal(read().papers[0].pages,15);
    assert.equal(fs.readdirSync(path.join(root,'thumbs')).length,1);
    console.log('Local PDF:',read().papers[0].title);
    const points=await title.evaluate(span=>[2,5].map(n=>{
      const r=new Range(), node=span.firstChild;
      r.setStart(node,node.data.indexOf('Attention')+n);
      r.collapse(true);
      const b=r.getBoundingClientRect();
      return [b.left,b.top+b.height/2];
    }));
    await p.mouse.move(...points[0]);
    await p.mouse.down();
    await p.mouse.move(...points[1],{steps:8});
    await p.mouse.up();
    await p.locator('.rd-selection').waitFor();
    assert.equal(await p.evaluate(()=>getSelection().toString().trim()),'Attention');
    await p.locator('.rd-selection [data-rd="yellow"]').click();
    await p.locator('.rd-ink .rd-yellow').first().waitFor();
    await p.evaluate(()=>window.flushShelf());
    assert.equal(read().papers[0].marks[0].quote,'Attention');
    console.log('Word snap and saved highlight OK');
    await p.keyboard.press('Control+k');
    await p.locator('#global input').waitFor();
    await p.keyboard.press('Escape');
    await p.locator('#titlebar [data-act="settings"]').click();
    await p.getByText('兼容 API',{exact:true}).first().waitFor();
    await p.screenshot({path:path.join(tmp,'settings.png')});
    if(online==='--online'){
      const result=await p.evaluate(async()=>await window.desktopRequest('arxiv',{value:'https://arxiv.org/abs/1706.03762'}));
      assert.equal(result.pages,15);
      console.log('Online arXiv:',result.arxiv,result.title);
    }
    await p.evaluate(async text=>{
      const db=JSON.parse(await window.desktopRequest('load'));
      db.papers[0].history=[{provider:'api',role:'assistant',text,model:'Markdown'}];
      await window.desktopRequest('save',{value:JSON.stringify(db)});
    },fs.readFileSync(path.join(__dirname,'answer.md'),'utf8'));
    await p.reload();
    await p.locator('.as-answer table').first().waitFor();
    await p.locator('.as-answer .katex-display').first().waitFor();
    await p.locator('.rd-ink .rd-yellow').first().waitFor();
    await p.evaluate(()=>document.querySelector('.as-answer h2').scrollIntoView());
    await p.evaluate(()=>document.fonts.ready);
    await p.screenshot({path:path.join(tmp,'reader.png')});
    console.log('Ctrl+K, settings, Markdown, KaTeX and restored highlight OK');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
    await app.waitForEvent('close',{timeout:8000});
    console.log('Clean close OK');
  }catch(err){
    if(p&&!p.isClosed()){
      console.log('Window:',(await p.locator('body').innerText()).slice(0,360));
      await p.screenshot({path:path.join(tmp,'fail.png')});
    }
    await app.close().catch(()=>{});
    throw err;
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
