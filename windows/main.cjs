'use strict';
const {app,BrowserWindow,Menu,protocol,ipcMain,shell,dialog,net,safeStorage,clipboard,session,screen}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {Library,arxivID}=require('./library.cjs');
const {createAssistant}=require('./assistant.cjs');

const start='atlas://app/index.html';
app.setName('MarginReader');
app.setAppUserModelId('Margin.Reader');
if(!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData',path.join(app.getPath('appData'),'MarginReader'));
protocol.registerSchemesAsPrivileged([{scheme:'atlas',privileges:{
  standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true
}}]);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.wasm':'application/wasm','.woff2':'font/woff2','.jpg':'image/jpeg','.pdf':'application/pdf','.png':'image/png'};
function assets(library) {
  const web=path.join(__dirname,'web');
  protocol.handle('atlas',async request=>{
    const url=new URL(request.url);
    if(url.host!=='app'||request.method!=='GET')return new Response(null,{status:403});
    try{
      const name=decodeURIComponent(url.pathname);
      const paper=name.match(/^\/papers\/([a-f0-9]{64})\.pdf$/);
      const thumb=name.match(/^\/thumbs\/([a-f0-9]{64})\.jpg$/);
      const upload=name.match(/^\/incoming\/([a-f0-9-]{36})\.pdf$/);
      let data;
      if(upload)data=library.incoming.get(upload[1])?.bytes;
      else if(paper||thumb)data=await fs.promises.readFile(library.asset((paper||thumb)[1],!!thumb));
      else if(name.split('/').slice(1).every(segment=>/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(segment)))
        data=await fs.promises.readFile(path.join(web,name));
      if(!data)return new Response(null,{status:404});
      return new Response(data,{headers:{
        'Content-Type':mime[path.extname(name)]||'application/octet-stream',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
      }});
    }catch{return new Response(null,{status:404})}
  });
}
function launchPapers(args,cwd=process.cwd()) {
  return args.filter(arg=>!arg.startsWith('-')&&/\.pdf$/i.test(arg)).map(arg=>path.resolve(cwd,arg));
}
let win, library, assistant, ready=false;
let pending=launchPapers(process.argv.slice(1));
function offer(files) {
  if(!ready){pending.push(...files);return}
  const tickets=library.queue(files);
  if(tickets.length)win.webContents.send('papers',tickets);
}
async function reply(action,p) {
  switch(action){
    case 'load':return library.load();
    case 'save':library.save(p.value);return true;
    case 'ready':ready=true;offer(pending);pending=[];return true;
    case 'choose':{
      const r=await dialog.showOpenDialog(win,{title:'导入本地 PDF',buttonLabel:'导入',
        filters:[{name:'PDF 文献',extensions:['pdf']}],properties:['openFile','multiSelections']});
      if(!r.canceled)offer(r.filePaths);
      return true;
    }
    case 'prepare':return library.prepare(p);
    case 'commit':return library.commit(p);
    case 'discard':library.incoming.delete(p.ticket);return true;
    case 'source':await shell.openExternal('https://arxiv.org/abs/'+arxivID(p.value));return true;
    case 'folder':{
      const error=await shell.openPath(library.root);
      if(error)throw Error('无法打开文库目录。');
      return true;
    }
    case 'reveal':shell.showItemInFolder(library.asset(p.value));return true;
    case 'export':{
      const ext=p.format;
      if(!['pdf','bib','md'].includes(ext))throw Error('不支持的导出格式。');
      const name=(String(p.title||'文献').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').trim().slice(0,86)||'文献');
      const file=await dialog.showSaveDialog(win,{title:'导出文献',buttonLabel:'保存',
        defaultPath:name+(ext==='pdf'?' - 批注':'')+'.'+ext,
        filters:[{name:{pdf:'带批注的 PDF',bib:'BibTeX',md:'Markdown'}[ext],extensions:[ext]}]});
      if(file.canceled)return false;
      return library.exportTo(file.filePath,p);
    }
    default:
      if(action.startsWith('ai.'))return assistant.handle(action,p);
      throw Error('未知操作。');
  }
}
function validSender(e) {
  return e.sender===win?.webContents && e.senderFrame===e.sender.mainFrame && e.senderFrame.url===start;
}
async function open() {
  const root=path.join(app.getPath('userData'),'Library');
  library=new Library(root,(url,opts)=>net.fetch(url,opts));
  assistant=createAssistant({root,safeStorage,clipboard});
  assets(library);
  session.defaultSession.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  session.defaultSession.on('will-download',e=>e.preventDefault());
  ipcMain.handle('reader',async(e,action,payload={})=>{
    if(!validSender(e)||typeof action!=='string')return {error:'消息来源无效。'};
    try{return {result:await reply(action,payload)}}
    catch(err){return {error:err.message||'操作失败，请重试。'}}
  });
  ipcMain.on('drop-pdf',(e,files)=>{if(validSender(e)&&Array.isArray(files))offer(files)});
  Menu.setApplicationMenu(null);
  const {width,height}=screen.getPrimaryDisplay().workAreaSize;
  win=new BrowserWindow({
    width:Math.min(1540,width-44),height:Math.min(1000,height-40),
    minWidth:900,minHeight:560,show:false,title:'页边 · Margin',backgroundColor:'#f7f7f8',
    ...(process.platform==='win32'?{titleBarStyle:'hidden',
      titleBarOverlay:{color:'#fafafa',symbolColor:'#39393d',height:42}}:{}),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,
      contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,spellcheck:false}
  });
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(e,href)=>{
    e.preventDefault();
    try {
      const u=new URL(href);
      if(u.protocol==='https:'&&!u.username&&!u.password)void shell.openExternal(u.href);
    }catch{}
  });
  win.webContents.on('render-process-gone',()=>{
    ready=false;assistant.cancelAll();library.resetImports();
    if(!win.isDestroyed())win.reload();
  });
  let closing=false,canClose=false;
  win.on('close',async e=>{
    assistant.cancelAll();
    if(canClose || !ready || win.webContents.isCrashed())return;
    e.preventDefault();
    if(closing)return;
    closing=true;
    const saved=await win.webContents.executeJavaScript('window.flushShelf()').catch(()=>false);
    closing=false;
    if(!saved){
      const c=await dialog.showMessageBox(win,{type:'warning',buttons:['返回','退出'],
        message:'文库尚未保存。退出将丢失最近修改，仍要退出吗？',cancelId:0,defaultId:0});
      if(c.response!==1)return;
    }
    canClose=true;
    win.close();
  });
  win.once('ready-to-show',()=>win.show());
  await win.loadURL(start);
}
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',(_event,args,cwd)=>{
    if(win?.isMinimized())win.restore();
    win?.focus();offer(launchPapers(args.slice(1),cwd));
  });
  app.on('window-all-closed',()=>app.quit());
  app.whenReady().then(open).catch(e=>{dialog.showErrorBox('页边启动失败',e.message);app.quit()});
}
