// Run with Node + Playwright. All requests are intercepted; the test PDF is generated in memory.
const {chromium}=require('playwright');
const {strict:assert}=require('node:assert');
const path=require('node:path');
const web=path.resolve(__dirname,'../web');
const pdfRoot=path.join(web,'vendor/pdfjs');
const main=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="reader.css">
<style>body{margin:0}main{height:100vh}</style><main></main>
<script type="module">
import { Reader } from './reader.js'
window.state={marks:[],errors:[]};
window.start=async(page=1)=>{
  window.reader?.destroy();
  window.reader = new Reader(document.querySelector('main'),{
    onMark:(mark,note)=>{state.marks.push(mark);state.note=note;reader.setMarks(state.marks)},
    onPage:(n,total)=>{state.page=n;state.total=total;},
    onEdit:id=>state.edit=id,onAsk:o=>state.ask=o,onSelection:s=>state.selection=s,
    onError:e=>{state.errors.push(e);console.error(e);}
  });
  await reader.open('/paper.pdf',{page,marks:state.marks});
};
await start();
</script>`;
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  const p=await browser.newPage({viewport:{width:720,height:820}});
  const errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)});
  p.on('console',m=>{if(m.type()!=='debug')console.log(m.text())});
  p.setDefaultTimeout(5000);
  try {
    await p.setContent(`<style>section{break-before:page} body{font:13pt/1.5 serif} h1{font-size:20pt}
      @page { size:A4 portrait; } @page wide { size:A3 landscape; } section:nth-of-type(5){ page:wide; }
      .footer{position:absolute;top:900px}</style>`+
      Array.from({length:12},(_,i)=>`<section><h1>Report chapter ${i+1}</h1><p>Electron and phonon interactions at low temperature.</p>
      <p>Interaction between crystal lattice vibrations and spin waves</p>
      <p>晶格振动与拓扑声子</p>
      <p>The sample’s (magneto-optical) response, measured in <b>super</b>conductors.</p>
      ${i===0?'<div class="footer">Transition across</div>':''}</section>`).join(''));
    const pdf=await p.pdf({preferCSSPageSize:true,tagged:true,outline:true,margin:{left:'60px',top:'60px'}});
    await p.route('**/*',r=>{
      const url=new URL(r.request().url());
      assert.equal(url.host,'reader.test');
      const route=url.pathname;
      if(route==='/') return r.fulfill({body:main,contentType:'text/html'});
      if(route==='/paper.pdf') return r.fulfill({body:pdf,contentType:'application/pdf'});
      if(route.startsWith('/vendor/pdfjs/')) return r.fulfill({path:path.join(pdfRoot,route.slice(14)),contentType:route.endsWith('mjs')?'text/javascript':'application/octet-stream'});
      if(route==='/reader.js' || route==='/geometry.js' || route==='/reader.css') return r.fulfill({path:path.join(web,route)});
      return r.abort();
    });
    const click=a=>p.locator('[data-rd='+a+']').click();
    const loaded=n=>p.locator('.rd-sheet[data-page="'+n+'"] .rd-text span').first().waitFor();
    const pick=async needle=>{
      const l=p.locator('.rd-sheet[data-page="1"] .rd-text span',{hasText:needle}).first();
      const box=await l.boundingBox();
      await p.mouse.move(box.x+1,box.y+box.height*.5);
      await p.mouse.down();
      await p.mouse.move(box.x+box.width-1,box.y+box.height*.5,{steps:10});
      await p.mouse.up();
      await p.locator('.rd-selection').waitFor({state:'visible'});
    };
    // Derive genuine pointer coordinates from a PDF glyph boundary, including
    // the horizontal text transforms applied by PDF.js.
    const at=async(needle,offset,page=1)=>p.locator('.rd-sheet[data-page="'+page+'"] .rd-text span',{hasText:needle}).first().evaluate((span,{needle,offset})=>{
      const node=span.firstChild;
      const r=new Range();
      r.setStart(node,node.data.indexOf(needle)+offset);
      r.collapse(true);
      const b=r.getBoundingClientRect();
      return [b.left,b.top+b.height/2];
    },{needle,offset});
    const drag=async(from,to,expected)=>{
      await p.evaluate(()=>getSelection().removeAllRanges());
      await p.mouse.move(...await at(...from));
      await p.mouse.down();
      await p.mouse.move(...await at(...to),{steps:10});
      const partial=await p.evaluate(()=>getSelection().getRangeAt(0).toString());
      await p.mouse.up();
      await p.locator('.rd-selection').waitFor({state:'visible'});
      const result=await p.evaluate(()=>{
        const selection=getSelection(), range=selection.getRangeAt(0);
        const data=new DataTransfer();
        selection.anchorNode.parentElement.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data}));
        return {native:range.toString(),quote:state.selection.quote,copy:data.getData('text/plain'),
          backward:selection.anchorNode===range.endContainer && selection.anchorOffset===range.endOffset};
      });
      assert.equal(result.quote,expected);
      assert.equal(result.copy,expected);
      assert.equal(result.native,expected.replaceAll('\n',''));
      return {partial,...result};
    };
    await p.goto('https://reader.test/');
    await loaded(1);
    assert.equal(await p.evaluate(()=>reader.pages),12);
    assert.match(await p.evaluate(()=>reader.text(1)),/phonon/);
    assert.ok(await p.locator('.rd-sheet canvas').count()<=3);
    const word=await drag(['response',2],['response',6],'response');
    assert.notEqual(word.partial,word.native);
    assert.equal(word.backward,false);
    await click('ask');
    assert.equal(await p.evaluate(()=>state.ask.quote),'response');
    const backward=await drag(['interactions',5],['Electron',3],'Electron and phonon interactions');
    assert.equal(backward.backward,true);
    await drag(['optical',1],['optical',4],'magneto-optical');
    await drag(['sample',2],['sample',4],'sample’s');
    await drag(['conductors',2],['conductors',6],'superconductors');
    assert.equal(await p.evaluate(()=>getSelection().anchorNode!==getSelection().focusNode),true);
    await drag(['晶格',2],['晶格',4],'振动');
    await p.evaluate(()=>getSelection().removeAllRanges());
    await p.mouse.dblclick(...await at('temperature',3));
    assert.equal(await p.evaluate(()=>state.selection.quote),'temperature');
    await p.evaluate(()=>{getSelection().removeAllRanges();reader.scroll.scrollTop=680;});
    await loaded(2);
    await drag(['Transition',5],['Report',3,2],'Transition across\nReport');
    assert.deepEqual(await p.evaluate(()=>reader.selection.parts.map(part=>part.page)),[1,2]);
    await p.evaluate(()=>reader.go(1));
    await pick('phonon');
    if(process.env.READER_PREVIEW) await p.screenshot({path:path.join(__dirname,'reader-preview.png')});
    await click('blue');
    const mark=await p.evaluate(()=>state.marks[0]);
    assert.equal(mark.color,'blue');
    assert.match(mark.quote,/phonon/);
    assert.ok(mark.rects[0].every(v=>v>=0 && v<=1));
    const rect=await p.locator('.rd-ink .rd-blue').first().boundingBox();
    await p.mouse.click(rect.x+5,rect.y+rect.height/2);
    assert.equal(await p.evaluate(()=>state.edit),mark.id);
    await drag(['conductors',4],['super',2],'superconductors');
    await click('pink');
    assert.equal(await p.evaluate(()=>state.marks.at(-1).quote),'superconductors');
    await drag(['magneto',3],['optical',4],'magneto-optical');
    await click('note');
    assert.equal(await p.evaluate(()=>state.marks.at(-1).quote),'magneto-optical');
    await pick('crystal');
    await click('note');
    assert.equal(await p.evaluate(()=>state.note),true);
    await pick('晶格');
    await click('ask');
    assert.match(await p.evaluate(()=>state.ask.quote),/晶格/);
    await click('area');
    await p.mouse.move(95,320);
    await p.mouse.down();
    await p.mouse.move(314,470,{steps:8});
    await p.mouse.up();
    assert.ok(await p.locator('[data-rd=ask]').isHidden());
    await click('green');
    const area=await p.evaluate(()=>state.marks.at(-1));
    assert.equal(area.area,true);
    assert.equal(area.color,'green');
    assert.ok(Math.abs(area.rects[0][2]-219/688)<.001);
    await p.mouse.click(140,350);
    assert.equal(await p.evaluate(()=>state.edit),area.id);
    await click('next');
    await loaded(2);
    assert.equal(await p.evaluate(()=>state.page),2);
    await p.locator('.rd-number').fill('9');
    await p.locator('.rd-number').press('Enter');
    await loaded(9);
    assert.equal(await p.evaluate(()=>reader.page),9);
    await click('prev');
    assert.equal(await p.evaluate(()=>reader.page),8);
    await click('find');
    await p.locator('.rd-find input').fill('phonon');
    await p.waitForFunction(()=>document.querySelector('.rd-result').textContent==='8 / 12');
    await click('after');
    await p.waitForFunction(()=>reader.page===9);
    await click('before');
    await p.waitForFunction(()=>reader.page===8);
    await click('close');
    await click('outline');
    await p.locator('.rd-outline button').nth(3).click();
    await p.waitForFunction(()=>reader.page===4);
    await p.evaluate(()=>reader.go(5));
    await loaded(5);
    const wide=await p.locator('.rd-sheet[data-page="5"]').boundingBox();
    assert.equal(wide.width,688);
    assert.ok(wide.height<wide.width);
    await p.evaluate(()=>{for(const n of [7,4,2,3,1,9,12,1,6,3]) reader.go(n)});
    await loaded(3);
    assert.equal(await p.evaluate(()=>reader.page),3);
    await p.evaluate(()=>start(11));
    await loaded(11);
    assert.equal(await p.evaluate(()=>reader.page),11);
    await p.evaluate(()=>reader.go(1,state.marks[0].id));
    await loaded(1);
    await click('plus');
    await p.waitForFunction(()=>!reader.zoomTimer && reader.rows[0].job?.task===null);
    const zoomed=await p.locator('.rd-ink .rd-blue').first().boundingBox();
    assert.ok(Math.abs(zoomed.width/rect.width-1.15)<.01);
    await click('fit');
    await p.setViewportSize({width:360,height:660});
    await p.waitForFunction(()=>reader.rows[0].sheet.offsetWidth===328);
    assert.ok(await p.evaluate(()=>reader.root.clientWidth>=reader.root.scrollWidth));
    await p.evaluate(()=>reader.destroy());
    assert.deepEqual(await p.evaluate(()=>state.errors),[]);
    assert.deepEqual(errors,[]);
    console.log('PDF reader: pass');
  } catch(err) {
    console.error(await p.evaluate(()=>({state:window.state,text:document.body.innerText.slice(0,400)})));
    throw err;
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e);process.exitCode=1; });
