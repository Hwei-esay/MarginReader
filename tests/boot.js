const call=(action,payload={})=>webkit.messageHandlers.local.postMessage({action,payload});
const mod=await import('./reader.js');
const p=await call('testImport',{value:fixture});
const root=document.getElementById("pdf");root.hidden=false;root.style.height='80vh';
let error='';
const r=new mod.Reader(root,{onError:s=>error=s});
await r.open('atlas://app/papers/'+p.id+'.pdf');
return {error, paper:p.title, pages:r.pages, text:r.pages?(await r.text(1)).slice(0,40):'',url:location.href}
