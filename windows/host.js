import {icon} from './icons.js';
import {inspectPDF} from './pdf-inspect.js';

async function call(action,payload={}) {
  const {result,error}=await window.marginHost.call(action,payload);
  if(error)throw Error(error);
  return result;
}
async function inspect(source) {
  const {ticket,filename,id}=await call('prepare',source);
  try{
    const res=await fetch('/incoming/'+ticket+'.pdf');
    if(!res.ok)throw Error('无法打开 PDF。');
    const {thumbnail,...data}=await inspectPDF(new Uint8Array(await res.arrayBuffer()),filename,id);
    return {...data,...await call('commit',{ticket,thumbnail})};
  }catch(err){
    await call('discard',{ticket});
    throw err;
  }
}
let queue=Promise.resolve();
function enqueue(fn){
  const result=queue.then(fn);
  queue=result.catch(()=>{});
  return result;
}
window.marginHost.receive(ids=>{
  for(const token of ids)enqueue(async()=>{
    try{await window.receivePaper(await inspect({token}))}
    catch(err){await window.receivePaper({error:err.message})}
  });
});
window.desktopRequest=(action,payload)=>action==='arxiv'
  ? enqueue(()=>inspect({arxiv:payload.value})) : call(action,payload);

const bar=document.createElement('div');
bar.id='titlebar';
const tool=(action,glyph,label,title)=>'<button type="button" class="action" data-act="'+action+
  '" aria-label="'+title+'" title="'+title+'">'+icon(glyph,16)+label+'</button>';
bar.innerHTML='<button class="brand" data-act="home" title="文库概览"><img src="margin.png" alt="">页边</button>'+
  tool('left','PanelLeft','论文库','论文库  Ctrl+1')+
  '<button class="search" data-act="search">'+icon('Search',15)+'搜索论文或粘贴 arXiv 链接<kbd>Ctrl+K</kbd></button>'+
  '<div class="end">'+tool('add','Plus','导入','导入论文  Ctrl+I')+tool('focus','Maximize2','专注','专注阅读  Ctrl+3')+
  tool('settings','Settings2','','助手设置  Ctrl+,')+tool('right','PanelRight','侧栏','侧栏  Ctrl+2')+'</div>';
document.body.prepend(bar);
