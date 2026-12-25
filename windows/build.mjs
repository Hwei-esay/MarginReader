// Package the same reader as the macOS host. Build tools never enter the release.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createPackage, listPackage} from '@electron/asar';
import seven from '7zip-bin';
import {NtExecutable, NtExecutableResource, Data, Resource} from 'resedit';

const win=import.meta.dirname;
const project=path.dirname(win);
const pkg=JSON.parse(fs.readFileSync(path.join(win,'package.json'),'utf8'));
const cache=path.resolve(process.env.MARGIN_WIN_CACHE||path.join(os.homedir(),'.cache','margin-win'));
const out=path.join(project,'dist');
const runtime='electron-v45.8.1-win32-x64.zip';
const release='Margin-'+pkg.version.replace(/\.0$/,'')+'-Windows-x64';
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'MarginWin-'));
const stage=path.join(scratch,'app');
const icon=path.join(win,'Margin.ico');
const copy=(src,to)=>fs.copyFileSync(src,to);

function prepare(){
  const web=path.join(stage,'web');
  fs.mkdirSync(stage);
  fs.cpSync(path.join(project,'web'),web,{recursive:true,filter:f=>!path.basename(f).startsWith('.')});
  for(const f of ['main.cjs','assistant.cjs','library.cjs','annotate.cjs','preload.cjs'])copy(path.join(win,f),path.join(stage,f));
  for(const f of ['host.css','host.js','pdf-inspect.js','margin.png'])copy(path.join(win,f),path.join(web,f));
  const index=path.join(web,'index.html');
  const html=fs.readFileSync(index,'utf8');
  const entry='<script type="module" src="app.js"></script>';
  if(!html.includes(entry))throw Error('Missing reader entry');
  fs.writeFileSync(index,html.replace(entry,'<link rel="stylesheet" href="host.css">\n<script type="module" src="host.js"></script>\n'+entry));
  for(const file of ['app.js','reader.js','assistant.js']){
    const f=path.join(web,file);
    fs.writeFileSync(f,fs.readFileSync(f,'utf8').replaceAll('⌘','Ctrl+').replaceAll('Finder','资源管理器')
      .replaceAll('系统钥匙串','Windows 加密存储'));
  }
  const {name,version,productName,description,main}=pkg;
  fs.writeFileSync(path.join(stage,'package.json'),JSON.stringify({name,version,productName,description,main}));
  // The upstream UMD distribution contains the complete portable PDF writer.
  const pdf=path.join(stage,'node_modules','pdf-lib');
  fs.mkdirSync(pdf,{recursive:true});
  copy(path.join(win,'node_modules/pdf-lib/dist/pdf-lib.min.js'),path.join(pdf,'index.js'));
  for(const name of ['pdf-lib','@pdf-lib/standard-fonts','@pdf-lib/upng','pako','tslib']){
    const dir=path.join(win,'node_modules',name);
    for(const f of fs.readdirSync(dir).filter(f=>/^(license|copyright)/i.test(f)))
      copy(path.join(dir,f),path.join(pdf,path.basename(name)+'-'+f));
  }
  if(!createRequire(path.join(stage,'main.cjs'))('pdf-lib').PDFDocument)throw Error('Missing PDF writer');
  console.log('Stage:',stage);
}

function brand(folder){
  const original=path.join(folder,'electron.exe');
  const exe=NtExecutable.from(fs.readFileSync(original),{ignoreCert:true});
  const res=NtExecutableResource.from(exe);
  const icons=Data.IconFile.from(fs.readFileSync(icon)).icons.map(i=>i.data);
  for(const entry of Resource.IconGroupEntry.fromEntries(res.entries))
    Resource.IconGroupEntry.replaceIconsForResource(res.entries,entry.id,entry.lang,icons);
  const vi=Resource.VersionInfo.fromEntries(res.entries)[0];
  const version=pkg.version.split('.').map(Number);
  vi.setFileVersion(...version,0,1033);
  vi.setProductVersion(...version,0,1033);
  vi.setStringValues({lang:1033,codepage:1200},{FileDescription:pkg.description,CompanyName:'Margin',
    ProductName:'页边 · Margin',OriginalFilename:'Margin.exe',InternalName:'Margin',LegalCopyright:'© Margin'});
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(path.join(folder,'Margin.exe'),Buffer.from(exe.generate()));
  fs.unlinkSync(original);
}
async function build(){
  fs.mkdirSync(out,{recursive:true});
  const native=process.platform==='win32';
  const nsis=path.join(cache,'nsis');
  const compiler=path.join(nsis,native?'makensis.exe':process.platform==='darwin'?'mac/makensis':'linux/makensis');
  const input=path.join(cache,runtime);
  for(const file of [input,compiler])if(!fs.existsSync(file))throw Error('Missing '+file+' (see windows/README.md)');
  const sevenzip=path.join(scratch,native?'7za.exe':'7za');
  copy(seven.path7za,sevenzip);
  if(!native)fs.chmodSync(sevenzip,0o755);
  const folder=path.join(scratch,'Margin');
  execFileSync(sevenzip,['x','-o'+folder,input]);
  brand(folder);
  const archive=path.join(folder,'resources','app.asar');
  fs.unlinkSync(path.join(folder,'resources','default_app.asar'));
  await createPackage(stage,archive);
  const entries=listPackage(archive).map(f=>f.replaceAll('\\','/'));
  for(const file of ['main.cjs','preload.cjs','web/index.html','web/vendor/pdfjs/pdf.worker.min.mjs','node_modules/pdf-lib/index.js'])
    if(!entries.includes('/'+file))throw Error('Missing '+file);
  console.log('Packaged:',entries.length,'entries');
  const zip=release+'-Portable.zip', installer=release+'-Setup.exe';
  execFileSync(sevenzip,['a','-tzip','-mx=5',zip,'Margin'],{cwd:scratch});
  execFileSync(sevenzip,['t',zip],{cwd:scratch});
  copy(path.join(scratch,zip),path.join(out,zip));
  console.log('Portable:',path.join(out,zip));
  execFileSync(compiler,['-V2','-DAPPDIR='+folder,'-DOUTFILE='+path.join(scratch,installer),'-DAPPICON='+icon,
    '-DVERSION='+pkg.version,path.join(win,'installer.nsi')],{stdio:'inherit',env:{...process.env,NSISDIR:nsis}});
  copy(path.join(scratch,installer),path.join(out,installer));
  console.log('Installer:',path.join(out,installer));
}
try{
  prepare();
  if(!process.argv.includes('--stage'))await build();
}finally{
  if(!process.argv.includes('--stage') && !process.env.MARGIN_KEEP_BUILD)
    fs.rmSync(scratch,{recursive:true,force:true});
}
