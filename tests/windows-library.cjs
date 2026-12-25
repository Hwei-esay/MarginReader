'use strict';
// node tests/windows-library.cjs: no Electron, browser, existing library or network required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Library,arxivID} = require('../windows/library.cjs');
const winRequire = require('node:module').createRequire(require.resolve('../windows/library.cjs'));
const {PDFDocument,PDFName} = winRequire('pdf-lib');

async function sample(title) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.addPage([320,450]).drawText('A lattice vibration', {x:40,y:380,size:14});
  return Buffer.from(await doc.save());
}

async function imports(tmp, library, bytes) {
  const file = path.join(tmp,'原始文件.PDF');
  fs.writeFileSync(file,bytes);
  const tokens = library.queue([file,'./paper.pdf',path.join(tmp,'paper.txt'),null]);
  assert.equal(tokens.length,1);
  const token = tokens[0];
  assert.notEqual(token,file);
  const staged = await library.prepare({token});
  assert.equal(staged.filename,path.basename(file));
  assert.equal(staged.id,'');
  assert.deepEqual(library.incoming.get(staged.ticket).bytes,bytes);
  assert.deepEqual(fs.readdirSync(path.join(library.root,'papers')),[]);
  await assert.rejects(library.prepare({arxiv:'1706.03762'}),/正在读取/);
  // The browser test verifies JPEG generation; this tests the IPC byte-array contract.
  const thumbnail = Uint8Array.of(255,216,255,217);
  const paper = library.commit({ticket:staged.ticket,thumbnail});
  assert.match(paper.id,/^[a-f0-9]{64}$/);
  assert.deepEqual(fs.readFileSync(library.asset(paper.id)),bytes);
  assert.deepEqual(fs.readFileSync(library.asset(paper.id,true)),Buffer.from(thumbnail));
  assert.throws(()=>library.commit({ticket:staged.ticket}),/没有等待/);
  await assert.rejects(library.prepare({token}),/请选择/);
  assert.throws(()=>library.asset('../paper'),/文献编号/);
  const renamed = path.join(tmp,'renamed.pdf');
  fs.renameSync(file,renamed);
  const duplicate = await library.prepare({token:library.queue([renamed])[0]});
  assert.equal(library.commit(duplicate).id,paper.id);

  const citation = '<head><meta name="citation_title" content="Spin &amp; phonon">' +
    '<meta name="citation_author" content="Smith, Ada"><meta name="citation_author" content="李明">' +
    '<meta name="citation_date" content="2017/06/12"><meta name="citation_abstract" content="A  &#x3B1; &#38; B">' +
    '<meta name="citation_doi" content="10.1000/xyz"></head><meta name="citation_title" content="Ignore body">';
  const requests = [];
  library.fetch = async (url,opts) => {
    requests.push([url,opts.redirect,opts.credentials]);
    if (url.includes('/abs/')) return new Response(citation);
    if (url.startsWith('https://arxiv.org/')) {
      return Response.redirect('https://www.arxiv.org/pdf/1706.03762v7',302);
    }
    return new Response(bytes);
  };
  const remote = await library.prepare({arxiv:'https://arxiv.org/pdf/1706.03762V7.pdf?src=test#page=2'});
  assert.equal(remote.id,'1706.03762v7');
  assert.deepEqual(requests,[
    ['https://arxiv.org/pdf/1706.03762v7','manual','omit'],
    ['https://www.arxiv.org/pdf/1706.03762v7','manual','omit'],
    ['https://arxiv.org/abs/1706.03762v7','manual','omit']
  ]);
  const online = library.commit({ticket:remote.ticket,thumbnail:Uint8Array.of(255,216,0,255,217)});
  assert.deepEqual(online,{id:paper.id,filename:'1706.03762v7.pdf',title:'Spin & phonon',
    authors:'Ada Smith, 李明',year:'2017',abstract:'A α & B',doi:'10.1000/xyz'});
  assert.deepEqual(fs.readdirSync(path.join(library.root,'papers')),[paper.id+'.pdf']);
  assert.deepEqual(fs.readFileSync(library.asset(paper.id,true)),Buffer.from(thumbnail));
  const another = await sample('Different work');
  library.fetch = async url => url.includes('/abs/') ? new Response(null,{status:503}) : new Response(another);
  const fallback = await library.prepare({arxiv:'cond-mat/9901234v2'});
  const distinct = library.commit({ticket:fallback.ticket,thumbnail:Buffer.from('not a jpeg')});
  assert.equal(distinct.filename,'cond-mat-9901234v2.pdf');
  assert.notEqual(distinct.id,paper.id);
  assert.deepEqual(fs.readFileSync(library.asset(distinct.id)),another);
  assert.ok(!fs.existsSync(library.asset(distinct.id,true)));
  console.log('OK: one-use local file handles, staged bytes, arXiv redirect and metadata, deduplication, metadata outage');
  return online;
}

function persistence(library, paper) {
  const mark = {id:'m1',page:1,quote:'A lattice vibration',note:'声子批注',color:'pink',rects:[[0.1,0.13,0.42,0.03]]};
  const record = {...paper,marks:[mark],groups:['g1'],tags:['t1'],history:[{role:'user',text:'试读'}],page:1};
  const index = {version:1,papers:[record],groups:[{id:'g1',name:'声子'}],tags:[{id:'t1',name:'待读'}],current:paper.id};
  const original = JSON.stringify(index);
  assert.throws(()=>library.save(original),/尚未读取/);
  assert.equal(library.load(),'');
  const backups = () => fs.readdirSync(library.backups).filter(n=>/^library-\d{13}\.json$/.test(n)).sort();
  library.save(original);
  library.save(original);
  assert.deepEqual(backups(),[]);
  assert.throws(()=>library.save(JSON.stringify({...index,papers:[{id:'bad-id'}]})),/文库格式/);
  assert.equal(fs.readFileSync(library.file,'utf8'),original);
  const now = Date.now;
  try {
    // Advance the clock without waiting for fifteen-minute backup intervals.
    let time = 1760000000000;
    Date.now = () => time;
    library.save(JSON.stringify({...index,revision:1}));
    assert.equal(fs.readFileSync(path.join(library.backups,backups()[0]),'utf8'),original);
    time += 899999;
    library.save(JSON.stringify({...index,revision:2}));
    assert.equal(backups().length,1);
    fs.writeFileSync(path.join(library.backups,'manual.json'),'keep');
    time += 1;
    for (let revision=3; revision<=15; revision++) {
      library.save(JSON.stringify({...index,revision}));
      const snapshot = JSON.parse(fs.readFileSync(path.join(library.backups,backups().at(-1)),'utf8'));
      assert.equal(snapshot.revision,revision-1);
      time += 900000;
    }
    assert.equal(backups().length,12);
    assert.equal(fs.readFileSync(path.join(library.backups,'manual.json'),'utf8'),'keep');
  } finally { Date.now = now; }
  const reopened = new Library(library.root,library.fetch);
  assert.deepEqual(JSON.parse(reopened.load()),{...index,revision:15});
  fs.writeFileSync(reopened.file,'{"incomplete":');
  assert.throws(()=>reopened.load());
  assert.throws(()=>reopened.save(original),/尚未读取/);
  assert.equal(fs.readFileSync(reopened.file,'utf8'),'{"incomplete":');
  const backup = fs.readFileSync(path.join(reopened.backups,backups().at(-1)),'utf8');
  fs.writeFileSync(reopened.file,backup);
  assert.deepEqual(JSON.parse(reopened.load()),{...index,revision:14});
  console.log('OK: load guard, saved paper/tag/group/history, backup cadence and 12-file retention, corrupt index and recovery');
  return record;
}

async function exportsAndErrors(tmp, library, paper, bytes) {
  for (const [format,value] of [['bib','@misc{test, title={声子}}'], ['md','# 读书笔记\n\n声子批注']]) {
    const dest = path.join(tmp,'输出.'+format);
    assert.equal(await library.exportTo(dest,{format,value}),true);
    assert.equal(fs.readFileSync(dest,'utf8'),value);
  }
  const request = {format:'pdf',value:paper.id,marks:paper.marks};
  const target = path.join(tmp,'带批注.PDF');
  assert.equal(await library.exportTo(target,request),true);
  const output = await PDFDocument.load(fs.readFileSync(target));
  const annotation = output.getPage(0).node.Annots().lookup(0);
  assert.equal(annotation.get(PDFName.of('Subtype')).toString(),'/Highlight');
  assert.equal(annotation.get(PDFName.of('Contents')).decodeText(),paper.marks[0].note);
  await assert.rejects(library.exportTo(library.asset(paper.id),request),/文库文件夹/);
  await assert.rejects(library.exportTo(path.join(library.root,'a.md'),{format:'md',value:'test'}),/文库文件夹/);
  await assert.rejects(library.exportTo(path.join(tmp,'bad.txt'),request),/扩展名/);
  assert.deepEqual(fs.readFileSync(library.asset(paper.id)),bytes);

  assert.equal(arxivID('https://doi.org/10.48550/arXiv.1706.03762'),'1706.03762');
  assert.equal(arxivID('arXiv: math.GT/0309132'),'math.GT/0309132');
  const failImport = async (fetcher,pattern) => {
    library.fetch = fetcher;
    await assert.rejects(library.prepare({arxiv:'1706.03762'}),pattern);
    assert.equal(library.incoming.size,0);
  };
  await assert.rejects(library.prepare({arxiv:'https://arxiv.org.example.org/pdf/1706.03762'}),/请输入/);
  await failImport(async()=>Response.redirect('https://example.org/paper.pdf'),/跳转地址/);
  await failImport(async url=>Response.redirect(url),/跳转次数/);
  await failImport(async()=>new Response(null,{status:404}),/404/);
  await failImport(async()=>new Response('<html>bad response</html>'),/有效 PDF/);
  await failImport(async()=>new Response(bytes,{headers:{'content-length':String(200*1024*1024+1)}}),/200 MiB/);
  library.fetch=async()=>new Response(bytes);
  const interrupted=library.prepare({arxiv:'1706.03762'});
  library.resetImports();
  await assert.rejects(interrupted,/已取消/);
  assert.equal(library.incoming.size,0);
  const invalid = path.join(tmp,'broken.pdf');
  fs.writeFileSync(invalid,'not a PDF');
  await assert.rejects(library.prepare({token:library.queue([invalid])[0]}),/有效 PDF/);
  assert.equal(library.incoming.size,0);
  assert.ok(!fs.readdirSync(tmp,{recursive:true}).some(name=>name.endsWith('.tmp')));
  console.log('OK: PDF/BibTeX/Markdown exports, protected library, wrong suffix, invalid PDF, unsafe redirects, HTTP and size errors');
}

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'MarginLibrary-'));
  try {
    const library = new Library(path.join(tmp,'Library'),async()=>assert.fail('Unexpected fetch'));
    const bytes = await sample('Local paper');
    const paper = await imports(tmp,library,bytes);
    const record = persistence(library,paper);
    await exportsAndErrors(tmp,library,record,bytes);
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
}
run().catch(error=>{ console.error(error); process.exitCode = 1; });
