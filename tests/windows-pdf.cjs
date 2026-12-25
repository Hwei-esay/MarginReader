// Node + Playwright. All browser requests are intercepted. Optional public sample:
// node tests/windows-pdf.cjs /path/to/1706.03762.pdf
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const windows = path.resolve(__dirname, '../windows');
const vendor = path.resolve(__dirname, '../web/vendor/pdfjs');
const {annotatedPDF} = require('../windows/annotate.cjs');
const winRequire = require('node:module').createRequire(path.join(windows, 'annotate.cjs'));
const {chromium} = winRequire('playwright');
const {PDFDocument, degrees, PDFHexString} = winRequire('pdf-lib');

async function fixture() {
  const doc = await PDFDocument.create();
  doc.setTitle('层状材料的振动谱');
  doc.setAuthor('Jane Smith, Ada Lee');
  const marks = [];
  for (let i = 0; i < 4; i++) {
    const page = doc.addPage([320,450]);
    page.setCropBox(30,25,240,350);
    page.setRotation(degrees(90*i));
    page.drawText('Original text', {x:112, y:210, size:11});
    page.drawText('DOI: 10.1000/xyz-1', {x:112, y:185, size:9});
    const old = doc.context.obj({Type:'Annot', Subtype:'Text', Rect:[180,185,197,202],
      Contents:PDFHexString.fromText('原有批注'), Name:'Note'});
    page.node.addAnnot(doc.context.register(old));
    marks.push({page:i+1, color:['yellow','green','blue','pink'][i], note:'首条笔记\n第二行',
      rects:[[0.1,0.17,0.55,0.04],[0.1,0.22,0.35,0.04]]});
    marks.push({page:i+1, area:true, note:'区域', color:'blue', rects:[[0.2,0.6,0.3,0.15]]});
    for (let n = 1; n <= 2; n++) marks.push({page:i+1, note:'页批注 ' + n, rects:[], whole:true});
  }
  return {bytes:await doc.save(), marks};
}

async function main() {
  const {bytes,marks} = await fixture();
  const untouched = bytes.slice();
  const annotated = await annotatedPDF(bytes, marks);
  assert.ok(annotated instanceof Uint8Array);
  assert.deepEqual(bytes, untouched);
  for (const mark of [{page:0},{page:5},{page:2,rects:[[1,0.1]]},{page:1,rects:[[1,0,0,1]]}]) {
    await assert.rejects(annotatedPDF(bytes,[mark]), /批注/);
  }
  await assert.rejects(annotatedPDF(Buffer.from('Not PDF'), []), /无法打开/);
  const data = new Map([['/original.pdf', bytes], ['/annotated.pdf', annotated]]);
  if (process.argv[2]) {
    const sample = fs.readFileSync(process.argv[2]);
    data.set('/sample.pdf', sample);
    data.set('/marked.pdf', await annotatedPDF(sample, [{
      page:1, color:'yellow', note:'标题注释', rects:[[0.34557,0.18960,0.30785,0.01954]]
    }]));
  }
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/*', route => {
      const {hostname,pathname} = new URL(route.request().url());
      if (hostname !== 'reader.test') return route.abort();
      if (pathname === '/') return route.fulfill({body:'<!doctype html><meta charset="utf-8">',contentType:'text/html'});
      if (pathname === '/pdf-inspect.js') return route.fulfill({path:path.join(windows,'pdf-inspect.js'),contentType:'text/javascript'});
      if (data.has(pathname)) return route.fulfill({contentType:'application/pdf',body:Buffer.from(data.get(pathname))});
      if (pathname.startsWith('/vendor/pdfjs/')) return route.fulfill({
        path:path.join(vendor,pathname.slice(14)),contentType:pathname.endsWith('.mjs')?'text/javascript':'application/octet-stream'
      });
      return route.abort();
    });
    await page.goto('https://reader.test/');
    await page.evaluate(async () => {
      const {inspectPDF} = await import('./pdf-inspect.js');
      const {getDocument} = await import('./vendor/pdfjs/pdf.min.mjs');
      window.inspect = async (url, name, id='') => {
        const buffer = new Uint8Array(await (await fetch(url)).arrayBuffer());
        const {thumbnail,...fields} = await inspectPDF(buffer, name, id);
        if (buffer.length === 0) throw new Error('Caller buffer detached');
        if (!(thumbnail instanceof Uint8Array) || thumbnail[0] !== 255 || thumbnail[1] !== 216) throw new Error('Missing JPEG');
        return {...fields, jpg:btoa(String.fromCharCode(...thumbnail))};
      };
      window.badFile = () => inspectPDF(new Uint8Array([2,0,2,6]), 'test.pdf');
      window.render = async (url, n) => {
        const doc = await getDocument({url,standardFontDataUrl:location.origin+'/vendor/pdfjs/standard_fonts/',
                                      isEvalSupported:false,useWorkerFetch:false}).promise;
        const pdfPage = await doc.getPage(n);
        const text = (await pdfPage.getTextContent()).items.map(t=>t.str).join(' ');
        const annotations = await pdfPage.getAnnotations();
        const notes = annotations.map(a=>a.contentsObj?.str || '');
        const viewport = pdfPage.getViewport({scale:2});
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width; canvas.height = viewport.height;
        const ctx = canvas.getContext('2d',{willReadFrequently:true});
        await pdfPage.render({canvasContext:ctx,viewport}).promise;
        const rgb = (x,y) => [...ctx.getImageData(Math.floor(viewport.width*x), Math.floor(viewport.height*y),1,1).data].slice(0,3);
        const colored = (x,y) => Math.max(...rgb(x,y))-Math.min(...rgb(x,y)) > 20;
        const area = Array.from({length:13},(_,i)=>colored(0.2+(i-6)/viewport.width,0.67)).some(Boolean);
        const pin = Array.from({length:15},(_,i)=>colored(1-(16+6*i)/viewport.width, 20/viewport.height)).some(Boolean);
        const result = {text,notes,area,pin,colors:[colored(0.2,0.19),colored(0.2,0.24),colored(0.56,0.24)],
                        png:canvas.toDataURL().split(',')[1]};
        await doc.destroy();
        return result;
      };
    });
    const preview = (file, base64) => {
      if (process.env.PDF_PREVIEWS) fs.writeFileSync(path.join(process.env.PDF_PREVIEWS,file),Buffer.from(base64,'base64'));
    };
    await assert.rejects(page.evaluate(()=>window.badFile()), /不是有效的 PDF/);
    const info = await page.evaluate(()=>window.inspect('/original.pdf','源文件.pdf','cond-mat/9901234v2'));
    assert.equal(info.title,'层状材料的振动谱');
    assert.equal(info.authors,'Jane Smith, Ada Lee');
    assert.equal(info.pages,4);
    assert.equal(info.year,'1999');
    assert.equal(info.doi,'10.1000/xyz-1');
    for (let n = 1; n <= 4; n++) {
      const result = await page.evaluate(n=>window.render('/annotated.pdf',n), n);
      preview('rotate-' + n + '.png',result.png);
      assert.match(result.text,/Original text/);
      assert.deepEqual(result.notes.sort(), ['原有批注','首条笔记\n第二行','区域','页批注 1','页批注 2'].sort());
      assert.deepEqual(result.colors,[true,true,false], 'multiline highlight on page ' + n);
      assert.equal(result.area,true,'area border on page ' + n);
      assert.equal(result.pin,true,'visible page note on page ' + n);
    }
    console.log('OK: metadata, Unicode notes, original annotations and text, JPEG, rotated crop boxes, invalid input');
    if (data.has('/sample.pdf')) {
      const result = await page.evaluate(()=>window.inspect('/sample.pdf','paper.pdf','1706.03762'));
      preview('thumb.jpg', result.jpg);
      assert.equal(result.title, 'Attention Is All You Need');
      assert.equal(result.pages,15);
      assert.equal(result.year,'2017');
      assert.equal(result.arxiv,'1706.03762v7');
      assert.match(result.authors, /Ashish Vaswani.*Illia Polosukhin/);
      assert.match(result.abstract,/Transformer/);
      assert.doesNotMatch(result.abstract,/Equal contribution/);
      const marked = await page.evaluate(()=>window.render('/marked.pdf',1));
      preview('sample.png',marked.png);
      assert.ok(marked.notes.includes('标题注释'));
      assert.match(marked.text, /Attention Is All You Need/);
      console.log('OK: arXiv:1706.03762v7 first-page extraction, original title preserved, annotated PDF reopened');
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
main().catch(error=>{ console.error(error); process.exitCode = 1; });
