// Uses arxiv.org; run only with an isolated temporary library.
const $=s=>document.querySelector(s);
const call=(action,payload={})=>webkit.messageHandlers.local.postMessage({action,payload});
const wait=async (test,name)=>{for(let n=0;n<90;n++){if(await test())return;await new Promise(r=>setTimeout(r,250))}
   throw Error(name+' · '+$('#toast').textContent+' '+document.body.innerText.slice(0,130))};
const db=async()=>JSON.parse(await call('load'));
const paper=async()=>(await db()).papers[0];
await wait(()=>window.command,'启动');
$('.idForm input').value='https://arxiv.org/abs/1706.03762';
$('.idForm').requestSubmit();
await wait(()=>$('#busy').hidden,'导入');
const result=await paper();
if(result?.title!=='Attention Is All You Need'||result.pages!==15)throw Error('未取得论文：'+$('#toast').textContent);
await wait(()=>$('.rd-text span'),'文字层');
$('[data-act=detail]').click();
function create(k,name){
  $('[data-act=createFor][data-value='+k+']').click();
  $('#editor input[name=name]').value=name;
  $('#editor').requestSubmit();
}
create('groups','深度学习');create('groups','待精读');
create('tags','Transformer');create('tags','语言模型');
$('[data-act=notes]').click();
for (const note of ['研究问题','模型结构']) {
  $('[data-act=newNote]').click();
  $('#editor textarea').value=note;
  $('#editor').requestSubmit();
}
await wait(()=>$('.note-body')&&document.querySelectorAll('.note-body').length===2,'同页批注');
await wait(async()=> (await paper()).marks.length===2,'写入批注');
const p=await paper();
if(p.tags.length!==2||p.groups.length!==2)throw Error('分类错误');
const url=await call('export',{value:p.id,format:'pdf',marks:p.marks,test:true});
$('[data-act=home]').click();
await wait(()=>$('.preview img')?.naturalWidth,'缩略图');
await snapshot('overview');
$('.row .more').click();$('#menu [data-act=trash]').click();
await wait(async()=> (await paper()).trash,'回收站');
$('[data-act=libMenu]').click();$('#menu [data-value=trash]').click();
$('#rows [data-act=restore]').click();
await wait(async()=>!(await paper()).trash&&$('.rd-text span'),'恢复');
return {title:p.title,id:p.arxiv,groups:p.groups.length,tags:p.tags.length,marks:p.marks.length,exported:url};
