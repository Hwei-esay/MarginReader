// MARGIN_TEST_PDF=/path/to/2612.14196v1.pdf node tests/highlight-alignment.cjs
// All requests are intercepted. The fixture holds only public text and old rectangles.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const web = path.resolve(__dirname, '../web');
const pdf = process.env.MARGIN_TEST_PDF;
assert.ok(pdf, 'Set MARGIN_TEST_PDF to the local arXiv:2612.14196v1 PDF.');

const legacy = [
  {quote:'However, how to manipulate their topological charges remains largely un-\nexplored.', rects:[
    [.3437062,.2827194,.5239712,.0158539], [.1777997,.2959218,.0620452,.0158539]
  ]},
  {quote:'identify La(OH)3 and BaAl2O4', rects:[
    [.5864007,.3884215,.1059300,.0158539],
    [.6604887,.3948805,.0058891,.0075416], [.6604887,.3942567,.0058828,.0087893],
    [.6664965,.3948805,.0058891,.0075416], [.6664965,.3942567,.0058828,.0087893],
    [.6710914,.3906876,.0634629,.0113216], [.6710914,.3884203,.0634570,.0158562],
    [.7328909,.3948805,.0058891,.0075416], [.7328909,.3942567,.0058828,.0087893],
    [.7396941,.3906876,.0112438,.0113216], [.7396941,.3884203,.0112418,.0158562],
    [.7513892,.3948805,.0058891,.0075416], [.7513892,.3942567,.0058828,.0087893]
  ]}
].map((m,i)=>({...m,page:1,id:'old-'+i,color:'yellow',note:'test'}));

// Independent ground truth: Poppler pdftotext -f 1 -l 1 -bbox on the original.
// [left, top, right, bottom] in points from top left of 612 x 792 pt page 1.
const expected = [
  [208.471,226.674,507.301,234.636],  // However, ... un-
  [108.794,237.134,145.428,245.096],  // explored.
  [339.767,310.360,463.537,318.739]   // identify ... BaAl2O4, including subscripts
];
function check(boxes, wanted, label) {
  assert.equal(boxes.length,wanted.length,label+': expected one non-overlapping rectangle per line');
  boxes.sort((a,b)=>a[1]-b[1]).forEach(([l,t,r,b],i)=>{
    const [x,y,end,bottom]=wanted[i];
    const msg=label+' line '+(i+1)+': '+JSON.stringify([l,t,r,b])+' vs '+JSON.stringify(wanted[i]);
    assert.ok(Math.abs(l-x)<1.5 && Math.abs(r-end)<1.5,msg);
    assert.ok(t<=y+1 && b>=bottom-1 && t>=y-3 && b<=bottom+3,msg);
  });
}

async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try {
    const p=await browser.newPage({viewport:{width:1348,height:910}});
    p.setDefaultTimeout(10000);
    await p.route('**/*',route=>{
      const url=new URL(route.request().url()), file=url.pathname;
      if(url.host!=='reader.test')return route.abort();
      if(file==='/')return route.fulfill({contentType:'text/html',body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="reader.css">'+
        '<style>body{margin:0}main{height:100vh}</style><main></main>'});
      if(file==='/paper.pdf')return route.fulfill({path:pdf,contentType:'application/pdf'});
      if(file.startsWith('/vendor/pdfjs/') || /\.(?:js|css)$/.test(file))
        return route.fulfill({path:path.join(web,file),...(file.endsWith('.mjs')?{contentType:'text/javascript'}:{})});
      return route.abort();
    });
    await p.goto('https://reader.test/');
    await p.evaluate(async marks=>{
      const {Reader}=await import('./reader.js');
      window.reader=new Reader(document.querySelector('main'),{
        onMark:m=>{window.saved=m;reader.setMarks([m])},
        onSelection:s=>window.selected=s,onEdit:id=>window.edited=id
      });
      await reader.open('/paper.pdf',{marks});
    },legacy);
    const sheet=p.locator('.rd-sheet[data-page="1"]');
    await sheet.locator('.rd-text span').first().waitFor();
    assert.equal(await p.evaluate(()=>reader.pages),34,'Expected arXiv:2612.14196v1');
    const painted=(selector='.rd-ink .rd-yellow')=>sheet.evaluate((page,selector)=>{
      const box=page.getBoundingClientRect();
      return Array.from(page.querySelectorAll(selector),node=>{
        const r=node.getBoundingClientRect();
        return [(r.left-box.left)*612/box.width,(r.top-box.top)*792/box.height,
                (r.right-box.left)*612/box.width,(r.bottom-box.top)*792/box.height];
      });
    },selector);
    const points=marks=>marks.flatMap(m=>m.rects.map(([x,y,w,h])=>[612*x,792*y,612*(x+w),792*(y+h)]));
    const zoom=async scale=>{
      await p.evaluate(s=>reader.setZoom(s),scale);
      await p.waitForFunction(()=>!reader.zoomTimer && reader.rows[0].job?.task===null);
    };
    check(await painted(),expected,'legacy 161%');
    const exported=await p.evaluate(async()=>{
      const {exportMarks}=await import('./reader.js');
      const open=await exportMarks('/paper.pdf',reader.marks,reader);
      const closed=await exportMarks('/paper.pdf',reader.marks,null);
      return {open,closed,original:reader.marks};
    });
    assert.deepEqual(exported.original,legacy);
    for(const key of ['open','closed'])check(points(exported[key]),expected,'export '+key);
    await zoom(4/3);
    check(await painted(),expected,'legacy 100%');

    // Use the PDF glyphs, NOT the DOM text layer, for actual drag coordinates.
    const rect=await sheet.boundingBox();
    const at=(x,y)=>[rect.x+x*rect.width/612,rect.y+y*rect.height/792];
    await p.mouse.click(...at(344,314)); // previously not clickable
    assert.equal(await p.evaluate(()=>window.edited),legacy[1].id);
    await p.evaluate(()=>reader.setMarks([]));
    await p.mouse.move(...at(146.5,241));
    await p.mouse.down();
    await p.mouse.move(...at(217,231),{steps:12});
    await p.mouse.up();
    await p.locator('.rd-selection').waitFor();
    assert.equal(await p.evaluate(()=>selected.quote),legacy[0].quote);
    check(await painted('.rd-preview .rd-selected'),expected.slice(0,2),'reverse multiline selection');
    await p.locator('[data-rd="yellow"]').click();
    check(points([await p.evaluate(()=>saved)]),expected.slice(0,2),'multiline saved');
    await p.evaluate(()=>reader.setMarks([]));
    await p.mouse.move(...at(350,314));
    await p.mouse.down();
    await p.mouse.move(...at(456,314),{steps:12});
    await p.mouse.up();
    await p.locator('.rd-selection').waitFor();
    assert.equal(await p.evaluate(()=>selected.quote),legacy[1].quote);
    check(await painted('.rd-preview .rd-selected'),expected.slice(2),'formula selection');
    await p.locator('[data-rd="yellow"]').click();
    const mark=await p.evaluate(()=>saved);
    assert.equal(mark.quote,legacy[1].quote);
    const formula=expected.slice(2);
    check(points([mark]),formula,'saved');
    check(await painted(),formula,'new 100%');
    await zoom(null);
    check(await painted(),formula,'new 161%');
    console.log('Highlight geometry: legacy lines, word snapping, subscripts, saved rectangles and zoom OK');
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
