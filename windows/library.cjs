'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID, createHash}=require('node:crypto');
const {annotatedPDF}=require('./annotate.cjs');

const limit=200*1024*1024;
const large='单篇 PDF 不能超过 200 MiB。';
function arxivID(text) {
  const match=typeof text==='string' && text.length<=2048 && text.trim().match(
    /^(?:(?:https?:\/\/)?(?:(?:www|export)\.)?arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*|(?:https:\/\/doi\.org\/)?10\.48550\/arxiv\.)?((?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z][a-z-]{0,23}(?:\.[a-z]{2})?\/\d{2}(?:0[1-9]|1[0-2])\d{3})(?:v[1-9]\d*)?)(?:\.pdf)?\/?(?:[?#].*)?$/i);
  if(!match) throw Error('请输入 arXiv 链接或编号，例如 1706.03762。');
  return match[1].replace(/V(?=\d+$)/,'v');
}
function citation(data) {
  const html=data.toString('utf8',0,512*1024).split(/<\/head>/i)[0];
  const result={}, authors=[];
  for (const [,name,value] of html.matchAll(/<meta\s+name="citation_(title|author|date|abstract|doi)"\s+content="([^"]*)"/gi)) {
    const v=value.replace(/&(amp|quot|lt|gt|apos|#\d{1,7}|#x[\da-f]{1,6});/gi,(m,k)=>{
      if(k[0]!=='#')return {amp:'&',quot:'"',lt:'<',gt:'>',apos:"'"}[k.toLowerCase()];
      const n=k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):Number(k.slice(1));
      return n<=0x10ffff?String.fromCodePoint(n):m;
    }).replace(/\s+/g,' ').trim();
    if(!v)continue;
    if(name==='author')authors.push(v.replace(/^([^,]+), ([^,]+)$/,'$2 $1'));
    else if(name==='date'){if(/^\d{4}/.test(v))result.year=v.slice(0,4)}
    else result[name]=v;
  }
  if(authors.length)result.authors=authors.join(', ');
  return result;
}
async function download(fetcher,url,max,timeout) {
  const signal=AbortSignal.timeout(timeout);
  for(let redirects=0;redirects<=3;redirects++) {
    const response=await fetcher(url,{signal,redirect:'manual',credentials:'omit',
      headers:{'User-Agent':'MarginReader/1.2 (Windows; user-requested import)'}});
    if (response.status>=300 && response.status<400) {
      const to=new URL(response.headers.get('location'),url);
      await response.body?.cancel();
      if(!['arxiv.org','www.arxiv.org','export.arxiv.org'].includes(to.host) ||
         to.protocol!=='https:' || to.username || to.password) throw Error('arXiv 跳转地址无效。');
      url=to.href;
      continue;
    }
    if(!response.ok || !response.body)throw Error('arXiv 请求失败（'+response.status+'）。请核对编号或稍后重试。');
    if(Number(response.headers.get('content-length'))>max){await response.body.cancel();throw Error(large)}
    const chunks=[];
    let size=0;
    for await(const block of response.body) {
      if((size+=block.byteLength)>max)throw Error(large);
      chunks.push(block);
    }
    return Buffer.concat(chunks,size);
  }
  throw Error('arXiv 跳转次数过多。');
}
function atomic(file,bytes) {
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,bytes,{flag:'wx',flush:true});
    fs.renameSync(tmp,file);
  } finally {
    if(fs.existsSync(tmp))fs.unlinkSync(tmp);
  }
}
function validIndex(text) {
  const data=JSON.parse(text);
  if(data?.version!==1 || !['papers','groups','tags'].every(k=>Array.isArray(data[k])) ||
      data.papers.some(p=>!validID(p.id))) throw Error('文库格式有误，请检查备份。');
}
function validID(id) {return typeof id==='string' && /^[0-9a-f]{64}$/.test(id)}
class Library {
  constructor(root,fetcher) {
    this.root=root;
    this.fetch=fetcher;
    this.file=path.join(root,'library.json');
    this.backups=path.join(root,'Backups');
    for(const folder of ['papers','thumbs','Backups'])fs.mkdirSync(path.join(root,folder),{recursive:true});
    this.loaded=false;
    this.nextBackup=0;
    this.files=new Map();
    this.incoming=new Map();
    this.generation=0;
  }
  resetImports() {
    ++this.generation;
    this.files.clear();
    this.incoming.clear();
  }
  load() {
    this.loaded=false;
    const value=fs.existsSync(this.file)?fs.readFileSync(this.file,'utf8'):'';
    if(value || fs.existsSync(this.file))validIndex(value);
    this.loaded=true;
    this.previous=value;
    return value;
  }
  save(value) {
    if(!this.loaded)throw Error('文库尚未读取，无法保存。');
    if(value===this.previous)return;
    validIndex(value);
    const now=Date.now();
    if(now>=this.nextBackup && this.previous) {
      const backup=path.join(this.backups,'library-'+now+'.json');
      fs.copyFileSync(this.file,backup,fs.constants.COPYFILE_EXCL);
      this.nextBackup=now+900000;
      const files=fs.readdirSync(this.backups).filter(f=>/^library-\d{13}\.json$/.test(f)).sort();
      for(const name of files.slice(0,-12)) fs.unlinkSync(path.join(this.backups,name));
    }
    atomic(this.file,value);
    this.previous=value;
  }
  asset(id,thumbnail=false) {
    if(!validID(id))throw Error('文献编号无效。');
    return path.join(this.root,thumbnail?'thumbs':'papers',id+(thumbnail?'.jpg':'.pdf'));
  }
  // Assign one-use handles only to paths provided by the native picker, launch or trusted drop.
  queue(files) {
    return files.filter(f=>typeof f==='string' && path.isAbsolute(f) && /\.pdf$/i.test(f))
      .map(f=>{const token=randomUUID();this.files.set(token,f);return token});
  }
  async prepare({token,arxiv}) {
    const generation=this.generation;
    if(this.incoming.size)throw Error('正在读取文献，请稍候。');
    let bytes,filename,info={},id='';
    if(arxiv!==undefined) {
      id=arxivID(arxiv);
      filename=id.replace('/','-')+'.pdf';
      const pdf=await download(this.fetch,'https://arxiv.org/pdf/'+id,limit,90000);
      bytes=pdf;
      try{info=citation(await download(this.fetch,'https://arxiv.org/abs/'+id,2*1024*1024,8000))}catch{}
    }else {
      const file=this.files.get(token);
      this.files.delete(token);
      if(!file)throw Error('请选择本机 PDF。');
      filename=path.basename(file);
      const stat=await fs.promises.stat(file);
      if(!stat.isFile())throw Error('请选择文件。');
      if(stat.size>limit)throw Error(large);
      bytes=await fs.promises.readFile(file);
    }
    if(bytes.length>limit)throw Error(large);
    if(!bytes.subarray(0,1024).includes('%PDF-'))throw Error('未能读取有效 PDF：'+filename);
    if(generation!==this.generation)throw Error('已取消导入。');
    const ticket=randomUUID();
    this.incoming.set(ticket,{bytes,filename,info});
    return {ticket,filename,id};
  }
  commit({ticket,thumbnail}) {
    const entry=this.incoming.get(ticket);
    this.incoming.delete(ticket);
    if(!entry)throw Error('没有等待导入的文献。');
    const {bytes,filename,info}=entry;
    // The macOS library keys PDF files, notes and history by this exact content ID.
    const id=createHash('sha256').update(bytes).digest('hex');
    const pdf=this.asset(id),thumb=this.asset(id,true);
    if(!fs.existsSync(pdf))atomic(pdf,bytes);
    if(thumbnail instanceof Uint8Array && thumbnail.byteLength<2*1024*1024 &&
        thumbnail[0]===255 && thumbnail[1]===216 && !fs.existsSync(thumb))atomic(thumb,thumbnail);
    return {id,filename,...info};
  }
  async exportTo(dest,{format,value,marks}) {
    if(!['md','bib','pdf'].includes(format) || path.extname(dest).toLowerCase()!=='.'+format)throw Error('请保留正确的导出文件扩展名。');
    const folder=fs.realpathSync(path.dirname(dest));
    const diff=path.relative(fs.realpathSync(this.root),folder);
    if(!path.isAbsolute(diff) && diff!=='..' && !diff.startsWith('..'+path.sep))throw Error('请选择文库文件夹以外的位置。');
    const bytes=format==='pdf'?await annotatedPDF(await fs.promises.readFile(this.asset(value)),marks):value;
    atomic(dest,bytes);
    return true;
  }
}
module.exports={Library,arxivID,citation};
