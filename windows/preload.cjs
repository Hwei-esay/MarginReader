'use strict';
const {contextBridge,ipcRenderer,webUtils}=require('electron');
contextBridge.exposeInMainWorld('marginHost',{
  call:(action,payload)=>ipcRenderer.invoke('reader',action,payload),
  receive:cb=>{ipcRenderer.on('papers',(_event,ids)=>cb(ids))}
});
// Keep raw paths on the isolated side of the bridge. Internal library drags
// carry no Files and continue to use the shared shelf's own drop handler.
for(const name of ['dragover','drop'])window.addEventListener(name,e=>{
  if(!e.isTrusted || !e.dataTransfer?.types.includes('Files'))return;
  e.preventDefault();
  if(name==='drop'){
    const paths=Array.from(e.dataTransfer.files).map(f=>webUtils.getPathForFile(f)).filter(Boolean);
    ipcRenderer.send('drop-pdf',paths);
  }
},true);
