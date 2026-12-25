import { Reader, exportMarks } from './reader.js';
import { Assistant } from './assistant.js';
import { icon as i } from './icons.js';
const $ = (s,root=document)=>root.querySelector(s);
const call = window.desktopRequest || ((action,payload={})=>window.webkit.messageHandlers.local.postMessage({action,payload}));
const h = v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const id = ()=>Array.from(crypto.getRandomValues(new Uint8Array(10)),x=>x.toString(16).padStart(2,'0')).join('');
const slim=s=>String(s??'').trim().toLocaleLowerCase().normalize('NFKC');
const dialog=$('#popup'),menu=$('#menu');
const btn=(act,icon,title,label='',value='',cls='')=>`<button type="button" class="action ${cls}" data-act="${act}" data-value="${h(value)}" title="${h(title)}" aria-label="${h(title)}">${icon?i(icon):''}${label?h(label):''}</button>`;
const colors=['#77894d','#447eb2','#b4743d','#9b6db1','#bb6479','#318c88'];
const inks={yellow:'黄色',green:'绿色',blue:'蓝色',pink:'粉色'};
const $paper=()=>db.papers.find(p=>p.id===db.current);
const getGroup=(key=scope)=>[...db.groups,...db.tags].find(g=>g.id===key);
const isTag=key=>db.tags.some(t=>t.id===key);
const notice=$('#toast');
let reader,assistant,db,query='',scope='all',side='ai',trees='groups',filter='all',timer,busy=false;
let left=true,right=innerWidth>=1100,focusBefore=null,sortBy='added';
const titles={all:'全部论文',stars:'我的收藏',ungrouped:'未归类',noted:'有批注',trash:'回收站'};
const sorts={added:'导入时间',last:'最近阅读',title:'标题',year:'年份'};
const filters={all:'全部',star:'已收藏',mark:'有标记',fresh:'未读完'};
function toast(s,bad=false){
  clearTimeout(timer);notice.classList.toggle('bad',bad);notice.hidden=false;notice.textContent=s;
  timer=setTimeout(()=>notice.hidden=true,bad?6500:2200);
}
function problem(err){toast(err?.message||String(err),true)}
window.addEventListener('unhandledrejection',e=>problem(e.reason));
window.addEventListener('error',e=>{if(e.message)problem(e.message)});
let writes=Promise.resolve();
function save(){
  const value=JSON.stringify(db);
  writes=writes.then(()=>call('save',{value})).then(()=>{
    $('#fail')?.remove();
  }).catch(e=>{
    let label=$('#fail');
    if(!label){label=document.createElement('button');label.id='fail';label.onclick=save;document.body.append(label)}
    label.textContent='未保存，点击重试 · '+e.message;
  });
  return writes;
}
function belongs(p,key){
  if(key==='trash') return !!p.trash;
  if(p.trash)return false;
  switch(key){
    case 'all':return true;
    case 'stars':return p.star;
    case 'ungrouped':return !p.groups.length;
    case 'noted':return p.marks.length>0;
    default:return p.groups.includes(key)||p.tags.includes(key);
  }
}
function matches(p,q){
  if(!q.trim())return true;
  const text=slim([p.title,p.authors,p.year,p.arxiv,p.filename,p.abstract,p.doi,
    ...p.tags.map(t=>getGroup(t)?.name),...p.marks.map(m=>m.note+' '+m.quote)].join(' '));
  return slim(q).split(/\s+/).every(x=>text.includes(x));
}
function list(){
  const result=db.papers.filter(p=>belongs(p,scope)&&matches(p,query)&&(
    filter==='all'||filter==='star'&&p.star||filter==='mark'&&p.marks.length||filter==='fresh'&&!p.done));
  if(sortBy==='title')return result.sort((a,b)=>a.title.localeCompare(b.title));
  return result.sort((a,b)=>(+b[sortBy]||0)-(+a[sortBy]||0));
}
function meta(p){
  let people=(p.authors||'').split(/, |; |，|、| and /);
  return [people.length>1?people[0]+' 等':people[0],p.year,p.arxiv?'arXiv':'PDF'].filter(Boolean).join('  ·  ');
}
function tagLabel(t){return `<span class="pill" style="--tone:${t.color}">${h(t.name)}</span>`}
function nav(key,name,glyph,tint){
  const count=db.papers.filter(p=>belongs(p,key)).length;
  return `<div class="nav ${scope===key?'picked':''}" data-key="${key}">
    <button data-act="scope" data-value="${key}">${tint?`<span style="color:${tint}">${i(glyph)}</span>`:i(glyph)}<span class="clip">${h(name)}</span><small>${count}</small></button>
    ${titles[key]?'':btn('groupMenu','Ellipsis','更多操作','',key,'more')}</div>`;
}
function row(p,open='open'){
  return `<div class="row ${p.id===db.current?'active':''}" data-doc="${p.id}" draggable="${!p.trash}">
  <button class="pick" data-act="${p.trash?'restore':open}" data-value="${p.id}" title="${h(p.title)}">
   ${i(p.trash?'Undo2':p.done?'CircleCheck':'FileText',14)}
   <div><div class="row-title">${h(p.title)}</div><div class="clip meta">${h(meta(p))}</div>
   ${p.tags.length?`<div class="pills">${p.tags.slice(0,3).map(getGroup).filter(Boolean).map(tagLabel).join('')}</div>`:''}</div>
   <div class="flags">${p.star?i('Star',12):''}${p.marks.length?`<small>${p.marks.length}</small>`:''}</div>
  </button>
  ${p.trash?btn('restore','Undo2','恢复论文','恢复',p.id):btn('paperMenu','Ellipsis','论文操作','',p.id,'more')}
  </div>`;
}
function shelf(){
  const el=$('#shelf'),top=$('#treeList')?.scrollTop||0,offset=$('#rows')?.scrollTop||0;
  const tags=trees==='tags',name=tags?'标签':'文库';
  el.innerHTML=`<section id="tree">
    <header>${btn('trees','FolderTree','文库','文库','groups',!tags?'active':'')}
    ${btn('trees','Tags','标签','标签','tags',tags?'active':'')}<span class="space"></span>
    ${btn('new','Plus','新建'+name,'',trees)}</header>
    <div id="treeList">
      ${nav('all','全部论文','Library')}${nav('stars','我的收藏','Star')}${!tags?nav('ungrouped','未归类','Inbox'):nav('noted','有批注','Highlighter')}
      <div class="rule"></div>
      ${db[trees].map(g=>nav(g.id,g.name,tags?'Tag':'Folder',g.color)).join('')}
      ${btn('new','Plus','新建'+name,'新建'+name,trees,'addnew')}
    </div>
   </section>
   <div class="vgrip" data-grip="split"></div>
   <section id="library">
     <header><span class="chip">${i('Library')}论文库</span><small class="clip">${scope==='all'?'':h(titles[scope]||getGroup()?.name)}</small><span class="space"></span>
       ${btn('choose','FilePlus2','导入本地 PDF  ⌘O')}${btn('add','Link2','从 arXiv 导入  ⌘I')}${btn('libMenu','Ellipsis','文库选项')}
     </header>
     <div class="libsearch">${i('Search')}<input id="query" placeholder="搜索或添加论文" value="${h(query)}" autocomplete="off">
        ${btn('clear','X','清空搜索')}${btn('add','Plus','添加论文')}</div>
     <div id="listTools"></div><div id="rows"></div>
   </section>`;
  $('#treeList').scrollTop=top;
  $('#query').oninput=e=>{query=e.target.value;drawList()};
  $('#query').onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){query='';e.target.value='';drawList()}
    if(e.key==='Enter'){
      if(looksLikeID(query))importID(query);
      else if(list().length&&!list()[0].trash)openPaper(list()[0].id);
    }
  };
  drawList();$('#rows').scrollTop=offset;
}
// A drag adds membership; it never silently removes other libraries.
let draggingPaper=null;
document.addEventListener('dragstart',e=>{
  const row=e.target.closest('.row[draggable=true]');
  if(!row)return;
  draggingPaper=db.papers.find(p=>p.id===row.dataset.doc);
  e.dataTransfer.setData('text/plain',draggingPaper.title);
  e.dataTransfer.effectAllowed='copy';
});
function endDrag(){
  draggingPaper=null;
  $('.drop-here')?.classList.remove('drop-here');
}
document.addEventListener('dragend',endDrag);
document.addEventListener('dragover',e=>{
  if(!draggingPaper)return;
  const target=e.target.closest('.nav');
  const key=target?.dataset.key;
  if($('.drop-here')!==target)$('.drop-here')?.classList.remove('drop-here');
  if(!key||(!getGroup(key)&&key!=='stars'))return;
  e.preventDefault();
  e.dataTransfer.dropEffect='copy';
  target.classList.add('drop-here');
});
document.addEventListener('drop',e=>{
  if(!draggingPaper)return;
  const key=e.target.closest('.nav')?.dataset.key;
  const p=draggingPaper;
  endDrag();
  if(!key||(!getGroup(key)&&key!=='stars'))return;
  e.preventDefault();
  if(key==='stars')p.star=true;
  else{
    const ids=p[isTag(key)?'tags':'groups'];
    if(!ids.includes(key))ids.push(key);
  }
  refresh();toast('已添加到「'+(titles[key]||getGroup(key).name)+'」');
});
function drawList(){
  const papers=list();
  $('[data-act=clear]').hidden=!query;
  $('#listTools').innerHTML=`<small class="clip" title="${h(titles[scope]||getGroup()?.name)}">${papers.length} 篇论文</small>
    <span class="space"></span>${btn('filter','ListFilter','筛选',filter==='all'?'筛选':filters[filter],'',filter==='all'?'':'active')}
    ${btn('sort','ArrowDownUp','排序',sorts[sortBy])}`;
  $('#rows').innerHTML=papers.map(p=>row(p)).join('')||(looksLikeID(query)?
    btn('importQuery','ArrowDownToLine','从 arXiv 导入','导入这篇 arXiv 论文','','wide'):
    `<div class="empty">${i('Files',24)}<p>${scope==='trash'?'回收站为空':query||filter!=='all'?'没有匹配的论文':'暂无论文'}</p>
    ${scope==='trash'?'':query||filter!=='all'?btn('reset','','清除筛选','清除筛选'):btn('add','Plus','导入论文','导入论文')}</div>`);
}
function selectScope(key){
  scope=key;query='';filter='all';
  if(!titles[key])trees=isTag(key)?'tags':'groups';
  shelf();$('#rows').scrollTop=0;
  if(!db.current)home();
}
function layout(){
  let w=innerWidth-22;
  let rt=Math.max(280,Math.min(db.layout.right||Math.round(w*.24),w*.34));
  let lt=Math.max(248,Math.min(db.layout.left||Math.round(w*.225),w*.34));
  if(left&&right&&lt+rt>w-414){lt=Math.max(238,w-414-rt);rt=Math.max(268,w-414-lt)}
  $('#shelf').hidden=$('[data-grip=left]').hidden=!left;
  $('#side').hidden=$('[data-grip=right]').hidden=!right;
  $('#shelf').style.width=lt+'px';$('#side').style.width=rt+'px';
  $('#shelf').style.setProperty('--height',Math.max(175,Math.min(innerHeight-270,db.layout.split||Math.min(310,innerHeight*.32)))+'px');
}
function reveal(which){
  focusBefore=null;
  if(which==='left'){left=true;if(innerWidth<980)right=false}
  else{right=true;if(innerWidth<980)left=false}
  layout();
}
window.addEventListener('resize',()=>{if(db)layout()});
document.addEventListener('pointerdown',e=>{
  if(!menu.contains(e.target))menu.hidden=true;
  const divider=e.target.closest('[data-grip]');if(!divider)return;
  e.preventDefault();const grip=divider.dataset.grip;
  divider.setPointerCapture(e.pointerId);
  divider.onpointermove=ev=>{
    db.layout[grip]=grip==='split'?ev.clientY-$('#shelf').getBoundingClientRect().top:grip==='left'?ev.clientX-11:innerWidth-ev.clientX-11;
    layout();
  };
  divider.onlostpointercapture=()=>{divider.onpointermove=null;save()};
});
function importBox(){
  return `<form class="idForm">
    <div class="arxiv">${i('Link2',17)}<input aria-label="arXiv 链接或编号" placeholder="粘贴 arXiv 链接或编号" autocomplete="off" required maxlength="2048">
    <button class="primary" type="submit">导入${i('ArrowRight')}</button></div>
    ${btn('choose','FileUp','导入本地 PDF','选择本地 PDF','','local')}<small>也可将 PDF 直接拖到窗口</small>
    </form>`;
}
function home(){
  const recent=db.papers.filter(p=>belongs(p,scope)).sort((a,b)=>b.last-a.last);
  $('#home').innerHTML=recent.length?
   `<div class="overview"><div class="overview-title"><div><small>论文库</small><h2>${h(titles[scope]||getGroup()?.name)}</h2></div>
      ${btn('add','Plus','添加论文','添加论文','','primary')}</div>
     <div class="covers">${recent.map(p=>`<button data-act="${p.trash?'restore':'open'}" data-value="${p.id}" class="cover"><div class="preview"><img loading="lazy" alt="" src="/thumbs/${p.id}.jpg"></div>
     <strong>${h(p.title)}</strong><small class="clip">${p.trash?'点击恢复':h(meta(p))}</small>
     <small>${p.done?'已读完':'第 '+p.page+' / '+p.pages+' 页'} · ${p.marks.length} 条标记</small></button>`).join('')}</div></div>`:
   `<div class="welcome">
    <div class="folio" aria-hidden="true"><div class="sheet back"></div><div class="sheet front">
      <em></em><b></b><span></span><span></span><span></span><div class="columns"></div><u></u></div></div>
    <h1>${scope==='all'?'添加第一篇论文':h(titles[scope]||getGroup()?.name)}</h1>
    ${importBox()}</div>`;
}
function tabs(){
  const p=$paper();
  $('#home').hidden=!!p;$('#pdf').hidden=!p;
  $('#tabs').innerHTML=`${btn('home','BookOpen','文库概览',p?'':'文库概览','',p?'':'active')}
    ${p?`<div class="chip paper-name" title="${h(p.title)}">${i('FileText',14)}<span class="clip">${h(p.title)}</span>${btn('home','X','关闭论文')}</div>`:''}
    <span class="space"></span>
    ${p?btn('star','Star',p.star?'取消收藏':'收藏','',p.id,p.star?'gold':'')+btn('detail','Tags','文库与标签','分类')+btn('notes','Highlighter','查看批注','批注')+btn('paperMenu','Ellipsis','更多操作','',p.id):btn('add','Plus','导入论文','导入论文')}`;
  statusBar();
}
function statusBar(){
  const p=$paper();
  $('#status').innerHTML=p?`${btn('detail','Folder','管理文库',p.groups.map(g=>getGroup(g)?.name).join('、')||'未归类','','crumb')}
    ${btn('detail','Tag','添加标签',p.tags.map(g=>getGroup(g)?.name).join('、')||'添加标签','','crumb')}
    <span class="space"></span>${btn('notes','Highlighter','查看所有标记',p.marks.length+' 条')}
    ${btn('done','CircleCheck','切换阅读状态',p.done?'已读完':'标为已读',p.id,p.done?'checked':'')}`:
    `${btn('folder','FolderOpen','在 Finder 中显示文库','本机文库')}<span class="space"></span>${btn('scope','Trash2','回收站','回收站','trash')}`;
}

function sideView(mode=side,show=false){
  side=mode;
  if(show)reveal('right');
  const p=$paper();
  $('#sideTabs').innerHTML=[['ai','Bot','AI 助手'],['notes','TextQuote','批注'],['detail','Info','详情']].map(
    ([key,glyph,name])=>btn(key,glyph,name,name,'',side===key?'active':'')).join('')+
    '<span class="space"></span>'+btn('right','X','收起侧栏');
  $('#assistant').hidden=side!=='ai';
  const target=$('#detail');target.hidden=side==='ai';
  if(side==='ai')return;
  const old=target.scrollTop;
  if(!p){target.innerHTML=`<div class="empty">${i('BookOpen',26)}<p>请先打开论文</p></div>`;return}
  if(side==='notes'){
    const marks=[...p.marks].sort((a,b)=>a.page-b.page||((a.rects?.[0]?.[1]??-1)-(b.rects?.[0]?.[1]??-1)));
    target.innerHTML=`<div class="linehead">${marks.length} 条标记<span class="space"></span>${btn('newNote','Plus','为当前页添加批注','页批注')}${marks.length?btn('exportMenu','Download','导出 PDF 或 Markdown'):''}</div>`+
      (marks.map(m=>`<div class="note" data-id="${m.id}" style="--ink:var(--${m.color})">
        <div class="linehead">${btn('jump','Bookmark','跳转到原文','第 '+m.page+' 页',m.id)}<span class="space"></span>
        ${m.area||m.whole?'':btn('askMark','Sparkles','询问 AI 助手','',m.id)}
        ${btn('editNote','Pencil','编辑标记','',m.id)}</div>
        <button data-act="jump" data-value="${m.id}" class="note-body">
        <blockquote>${h(m.quote)}</blockquote>${m.note?`<p>${h(m.note)}</p>`:''}</button></div>`).join('')||
        `<div class="empty">${i('Highlighter',25)}<p>选中文字进行高亮或批注</p><small>用工具栏的框选功能标记公式和图片</small></div>`);
  }else{
    const section=(k,label,glyph)=>`<section class="pickset">
      <div class="linehead">${i(glyph)}${label}<span class="space"></span>${btn('createFor','Plus','新建'+label+'并添加','新建',k)}</div>
      <div class="choices">${db[k].map(g=>`<button data-act="toggleGroup" data-value="${g.id}" class="choice ${p[k].includes(g.id)?'selected':''}" style="--tone:${g.color}">
        ${i(p[k].includes(g.id)?'Check':glyph,13)}${h(g.name)}</button>`).join('')||
        btn('createFor','Plus','新建'+label,'添加到新'+label,k,'wide')}</div></section>`;
    target.innerHTML=`<div class="paperinfo">
      <div class="linehead">文献信息<span class="space"></span>${btn('edit','Pencil','修改题录','编辑')}</div>
      <h3>${h(p.title)}</h3><p>${h(p.authors)}</p>
      <div class="identifiers">${h([p.year,p.pages+' 页'].filter(Boolean).join(' · '))}${p.arxiv?btn('source','ExternalLink','在浏览器中打开','arXiv:'+p.arxiv):''}</div>
      ${p.doi?`<p>DOI: ${h(p.doi)}</p>`:''}
      ${section('groups','文库','Folder')}${section('tags','标签','Tag')}
      <div class="linehead">${btn('bib','Quote','复制 BibTeX','复制 BibTeX')}${btn('reveal','FolderOpen','在 Finder 显示','查看 PDF')}</div>
      ${p.abstract?`<div class="abstract"><b>摘要</b><p>${h(p.abstract)}</p></div>`:''}</div>`;
  }
  target.scrollTop=show?0:old;
}
function refresh(){
  shelf();tabs();sideView();if(!$paper())home();
  return save();
}
function openPaper(key,mode){
  if($paper()?.id===key&&reader){
    if(mode)sideView(mode,true);
    return;
  }
  reader?.destroy();reader=null;
  const p=db.papers.find(p=>p.id===key&&!p.trash);
  db.current=p?.id||'';
  if(p)p.last=Date.now();
  assistant.open(p||null);
  if(mode||!p)sideView(mode||'ai',!!mode);
  refresh();
  $('#detail').scrollTop=0;
  if(!p)return;
  const r=reader=new Reader($('#pdf'),{
    onPage:n=>{if(p.page!==n){p.page=n;save()}},
    onError:problem,
    onSelection:part=>assistant.select(part),
    onAsk:part=>{sideView('ai',true);assistant.ask(part)},
    onMark:(mark,edit)=>{p.marks.push(mark);marksChanged(p);if(edit)editMark(mark)},
    onEdit:key=>editMark(p.marks.find(m=>m.id===key))
  });
  r.open('/papers/'+p.id+'.pdf',{page:p.page,marks:p.marks});
  $('#rows .active')?.scrollIntoView({block:'nearest'});
}
function marksChanged(p){
  reader.setMarks(p.marks);
  statusBar();shelf();if(side==='notes')sideView();
  save();
}
function modal(title,body,ok,submit,extra=''){
  menu.hidden=true;
  if(dialog.open)dialog.close();
  dialog.innerHTML=`<header><strong>${h(title)}</strong><span class="space"></span>${btn('cancel','X','关闭')}</header>`+
    (ok?`<form id="editor">${body}<p id="validation" hidden></p><footer>${extra}<span class="space"></span>
      ${btn('cancel','','取消','取消')}<button class="primary" type="submit">${h(ok)}</button></footer></form>`:body);
  dialog.showModal();
  if(ok)$('#editor').onsubmit=e=>{
    e.preventDefault();
    const issue=submit(new FormData(e.target));
    if(typeof issue==='string'){$('#validation').hidden=false;$('#validation').textContent=issue;return}
    dialog.close();
  };
  const focus=$('[autofocus]',dialog)||$('input:not([type=radio]),textarea',dialog);
  focus?.focus();
  if(focus?.type==='text')focus.select();
}
function editMark(mark,create=false){
  if(!mark)return;
  const p=$paper();
  modal('第 '+mark.page+' 页 · 批注',`<blockquote class="excerpt">${h(mark.quote)}</blockquote>
   <div class="colors">${Object.keys(inks).map(c=>`<label title="${inks[c]}"><input type="radio" name="color" value="${c}" ${c===mark.color?'checked':''}><span style="background:var(--${c})">${i('Check',14)}</span></label>`).join('')}</div>
   <textarea name="note" rows="6" autofocus placeholder="记录想法、问题或引用…">${h(mark.note)}</textarea>`,
   '保存',data=>{
     const note=data.get('note').trim();
     if(mark.whole&&!note)return '请输入页批注。';
     if(create)p.marks.push(mark);
     mark.note=note;mark.color=data.get('color');
     marksChanged(p);sideView('notes',true);
     $(`[data-id="${mark.id}"]`)?.scrollIntoView({block:'nearest'});
   },create?'':btn('deleteNote','Trash2','删除标记','删除',mark.id,'danger'));
}
function groupDialog(k,key,assign=false){
  const group=key?getGroup(key):null;
  const label=k==='tags'?'标签':'文库';
  const tone=group?.color||colors[(db[k].length+(k==='tags'?1:0))%colors.length];
  const p=assign?$paper():null;
  modal((group?'重命名':'新建')+label,
    `<input name="name" autocomplete="off" required maxlength="75" placeholder="${label}名称" value="${h(group?.name)}">
    <div class="colors">${colors.map(c=>`<label><input type="radio" name="color" value="${c}" ${c===tone?'checked':''}><span style="background:${c};color:white">${i('Check')}</span></label>`).join('')}</div>`,
    group?'保存':assign?'创建并添加':'创建',data=>{
      const name=data.get('name').trim(),color=data.get('color');
      if(!name)return '请输入名称。';
      if(db[k].some(g=>g!==group&&slim(g.name)===slim(name)))return '名称已存在。';
      const g=group||{id:id()};
      Object.assign(g,{name,color});
      if(!group){db[k].push(g);if(p)p[k].push(g.id);else selectScope(g.id)}
      refresh();
    });
}
function removeGroup(key){
  const g=getGroup(key),k=isTag(key)?'tags':'groups';
  modal('移除'+(k==='tags'?'标签':'文库'),`<p>移除「${h(g.name)}」？论文和批注会保留在“全部论文”中。</p>`,'移除',()=>{
    db[k]=db[k].filter(x=>x.id!==key);
    for(const p of db.papers)p[k]=p[k].filter(x=>x!==key);
    if(scope===key)selectScope('all');
    refresh();
  });
}
function editPaper(p){
  modal('编辑题录',`<label>标题<textarea rows="2" name="title" required>${h(p.title)}</textarea></label>
    <label>作者<input name="authors" value="${h(p.authors)}"></label>
    <label>年份<input name="year" value="${h(p.year)}" maxlength="4" placeholder="YYYY"></label>
    <label>DOI<input name="doi" value="${h(p.doi)}"></label>
    <label>摘要<textarea rows="5" name="abstract">${h(p.abstract)}</textarea></label>`,'保存',data=>{
      if(!data.get('title').trim())return '请输入标题。';
      if(!/^(\d{4})?$/.test(data.get('year').trim()))return '年份应为 4 位数字。';
      for(const [key,v] of data)p[key]=v.trim();
      refresh();
    });
}
function popupMenu(anchor,items){
  menu.innerHTML=items.map(x=>!x?'<div class="rule"></div>':btn(...x)).join('');
  const box=anchor.getBoundingClientRect();menu.hidden=false;
  menu.style.left=Math.max(6,Math.min(innerWidth-menu.offsetWidth-6,box.right-menu.offsetWidth))+'px';
  menu.style.top=(box.bottom+menu.offsetHeight<innerHeight?box.bottom:Math.max(4,box.top-menu.offsetHeight))+'px';
}
function showAdd(){
  modal('导入论文',importBox());
  if(looksLikeID(query))$('.idForm input',dialog).value=query;
}
function looksLikeID(s){return /arxiv\.org\/|^arxiv:|^\d{4}\.\d{4,5}|^[a-z.-]+\/\d{7}/i.test(s.trim())}
function acceptPaper(data,dest=scope){
  if(data.error){problem(data.error);return}
  if(dialog.open)dialog.close();
  let p=db.papers.find(p=>p.id===data.id);
  const existing=!!p;
  if(!p){
    p={...data,groups:[],tags:[],history:[],marks:[],added:Date.now(),page:1,star:false,done:false};
    db.papers.unshift(p);
  }else{
    p.trash=false;
    for(const field of ['arxiv','doi','abstract','year','authors'])if(!p[field]&&data[field])p[field]=data[field];
  }
  if(getGroup(dest)){
    const ids=p[isTag(dest)?'tags':'groups'];
    if(!ids.includes(dest))ids.push(dest);
  }
  if(dest==='stars')p.star=true;
  selectScope(belongs(p,dest)?dest:'all');
  if(p.id===db.current){refresh()}else openPaper(p.id);
  toast(existing?'同一 PDF 已在文库，已保留原标记。':'已导入 · '+p.title);
  return writes;
}
async function importID(value){
  if(busy)return;
  const dest=scope;
  busy=true;dialog.close();
  $('#busy').textContent='正在从 arXiv 下载 · '+value;$('#busy').hidden=false;
  try{await acceptPaper(await call('arxiv',{value}),dest)}
  catch(e){problem(e)}
  finally{busy=false;$('#busy').hidden=true}
}
function palette(){
  modal('搜索论文',`<form id="global"><input autofocus autocomplete="off" placeholder="标题、作者、标签、批注或 arXiv 链接…"></form><div id="hits"></div>`);
  const field=$('#global input');
  const search=()=>{
    const docs=db.papers.filter(p=>!p.trash&&matches(p,field.value)).sort((a,b)=>b.last-a.last).slice(0,40);
    $('#hits').innerHTML=(looksLikeID(field.value)?btn('fromGlobal','Link2','从 arXiv 导入','从 arXiv 导入','','wide'):'')+
      docs.map(p=>`<button data-act="result" data-value="${p.id}">${i('FileText')}<div class="clip">${h(p.title)}<small class="clip">${h(meta(p))}</small></div></button>`).join('')||
      '<small>没有找到论文</small>';
  };
  field.oninput=search;search();
  $('#global').onsubmit=e=>{e.preventDefault();$('#hits button')?.click()};
}
function bib(p){
  const clean=s=>String(s).replace(/[{}\\]/g,'').replace(/[&%#_]/g,c=>'\\'+c);
  const key=(p.authors?.split(/,|;/)[0].split(/\s+/).pop().replace(/[^a-z0-9]/ig,'')||'ref')+(p.year||'')+'_'+p.id.slice(0,5);
  const fields={title:p.title,author:p.authors?.split(/, |; |，|、| and /).join(' and '),year:p.year,
      doi:p.doi,eprint:p.arxiv,archivePrefix:p.arxiv?'arXiv':''};
  return `@misc{${key},\n`+Object.entries(fields).filter(([,v])=>v).map(([k,v])=>`  ${k} = {${clean(v)}}`).join(',\n')+'\n}\n';
}
function notes(p){
  return ['# '+p.title,[p.authors,p.year].filter(Boolean).join(' · '),p.arxiv?'https://arxiv.org/abs/'+p.arxiv:'',
    ...[...p.marks].sort((a,b)=>a.page-b.page).map(m=>`## 第 ${m.page} 页 · ${inks[m.color]}\n\n> ${m.quote.replaceAll('\n','\n> ')}\n\n${m.note}`)].filter(Boolean).join('\n\n');
}
function perform(action,val='',sender=null){
  const p=$paper(),doc=db.papers.find(p=>p.id===val)||p;
  const m=p?.marks.find(m=>m.id===val);
  const item=(act,icon,label,key='',cls='')=>[act,icon,label,label,key,cls];
  const option=(kind,map,now)=>Object.entries(map).map(([key,name])=>item(kind,key===now?'Check':'',name,key));
  switch(action){
    case 'home':openPaper('');break;
    case 'left':case 'right':
      if(action==='left'?left:right){
        if(action==='left')left=false;else right=false;
        focusBefore=null;layout();
      }else reveal(action);
      break;
    case 'focus':
      if(!left&&!right){[left,right]=focusBefore||[true,innerWidth>=1100];focusBefore=null}
      else{focusBefore=[left,right];left=right=false}
      layout();break;
    case 'folder':return call('folder');
    case 'settings':sideView('ai',true);assistant.settings();break;
    case 'search':palette();break;
    case 'fromGlobal':return importID($('#global input').value);
    case 'result':dialog.close();selectScope('all');openPaper(val);break;
    case 'find':if(reader)reader.find();else palette();break;
    case 'add':showAdd();break;
    case 'importQuery':return importID(query);
    case 'choose':dialog.close();return call('choose');
    case 'open':openPaper(val);break;
    case 'detail':case 'ai':case 'notes':sideView(action,true);break;
    case 'clear':query='';$('#query').value='';$('#query').focus();drawList();break;
    case 'reset':selectScope(scope);break;
    case 'scope':reveal('left');selectScope(val);break;
    case 'trees':trees=val;shelf();break;
    case 'new':reveal('left');groupDialog(val||'groups');break;
    case 'createFor':groupDialog(val,null,true);break;
    case 'groupMenu':popupMenu(sender,[item('rename','Pencil','编辑名称与颜色',val),item('removeGroup','Trash2','移除',val,'danger')]);break;
    case 'rename':groupDialog(isTag(val)?'tags':'groups',val);break;
    case 'removeGroup':removeGroup(val);break;
    case 'toggleGroup':{
      const k=isTag(val)?'tags':'groups';
      if(p[k].includes(val))p[k]=p[k].filter(g=>g!==val);else p[k].push(val);
      refresh();break;
    }
    case 'sort':popupMenu(sender,option('by',sorts,sortBy));break;
    case 'filter':popupMenu(sender,option('show',filters,filter));break;
    case 'by':sortBy=val;drawList();break;
    case 'show':filter=val;drawList();break;
    case 'libMenu':popupMenu(sender,[item('new','FolderPlus','新建文库','groups'),item('new','Tag','新建标签','tags'),
      item('exportList','Quote','导出列表为 BibTeX'),null,item('scope','Trash2','回收站','trash'),item('folder','FolderOpen','在 Finder 显示文库')]);break;
    case 'paperMenu':
      popupMenu(sender,[item('classify','FolderInput','文库与标签',doc.id),item('star','Star',doc.star?'取消收藏':'收藏',doc.id),
       item('done','CircleCheck',doc.done?'标为未读完':'标为已读',doc.id),item('edit','Pencil','编辑题录',doc.id),null,
       item('bib','Quote','复制 BibTeX',doc.id),item('annotated','FilePenLine','导出带批注的 PDF',doc.id),item('export','Download','导出 Markdown 批注',doc.id),
       item('reveal','FolderOpen','在 Finder 中显示',doc.id),null,item('trash','Trash2','移到回收站',doc.id,'danger')]);break;
    case 'star':case 'done':doc[action]=!doc[action];refresh();break;
    case 'classify':openPaper(doc.id,'detail');break;
    case 'trash':
      doc.trash=true;
      if(p===doc)openPaper('');else refresh();
      toast('已移到回收站。可从论文库菜单恢复。');break;
    case 'restore':doc.trash=false;selectScope('all');openPaper(doc.id);toast('已恢复论文');break;
    case 'edit':editPaper(doc);break;
    case 'source':return call('source',{value:p.arxiv});
    case 'reveal':return call('reveal',{value:doc.id});
    case 'newNote':
      editMark({id:id(),page:p.page,whole:true,quote:'页批注',color:'yellow',note:'',rects:[]},true);break;
    case 'editNote':editMark(m);break;
    case 'jump':reader.go(m.page,m.id);break;
    case 'askMark':sideView('ai',true);assistant.ask(m);break;
    case 'deleteNote':{
      dialog.close();p.marks=p.marks.filter(x=>x!==m);marksChanged(p);
      toast('已删除标记');
      const undo=document.createElement('button');undo.textContent='撤销';
      undo.onclick=()=>{p.marks.push(m);if(p===$paper())marksChanged(p);else refresh();notice.hidden=true};
      notice.append(undo);break;
    }
    case 'exportMenu':
      popupMenu(sender,[item('annotated','FilePenLine','带批注的 PDF'),item('export','TextQuote','Markdown 笔记')]);break;
    case 'annotated':
      if(!doc?.marks.length)return toast('请先打开有标记的论文');
      return exportMarks('/papers/'+doc.id+'.pdf',doc.marks,doc===p ? reader : null)
        .then(marks=>call('export',{format:'pdf',value:doc.id,title:doc.title,marks}))
        .then(ok=>{if(ok)toast('已导出带批注的 PDF')});
    case 'exportList':{
      const papers=list();
      if(!papers.length)return toast('当前列表为空');
      return call('export',{value:papers.map(bib).join('\n'),title:titles[scope]||getGroup().name,format:'bib'});
    }
    case 'bib':case 'export':
      if(!doc)return toast('请先打开论文');
      if(action==='bib'&&sender)return call('ai.copy',{text:bib(doc)}).then(()=>toast('已复制 BibTeX'));
      if(action==='export'&&!doc.marks.length)return toast('这篇论文还没有标记');
      return call('export',{value:action==='bib'?bib(doc):notes(doc),title:doc.title,format:action==='bib'?'bib':'md'});
    case 'cancel':dialog.close();break;
  }
}
document.addEventListener('submit',event=>{
  if(!event.target.matches('.idForm'))return;
  event.preventDefault();importID($('input',event.target).value);
});
document.addEventListener('click',event=>{
  const sender=event.target.closest('[data-act]');if(!sender)return;
  menu.hidden=true;
  perform(sender.dataset.act,sender.dataset.value,sender);
});
document.addEventListener('contextmenu',event=>{
  const el=event.target.closest('.row,.nav');
  if(!el)return;
  const more=$('.more',el);
  if(more){event.preventDefault();more.click()}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!menu.hidden){menu.hidden=true;e.preventDefault();return}
  if(!(window.desktopRequest?e.ctrlKey:e.metaKey)||e.altKey||e.isComposing||dialog.open)return;
  const act={o:'choose',i:'add',k:'search',n:'new',f:'find','1':'left','2':'right','3':'focus',',':'settings'}[e.key.toLowerCase()];
  if(act){e.preventDefault();perform(act)}
});
dialog.addEventListener('click',e=>{if(e.target===dialog){
  const r=dialog.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
}});
async function boot(){
  const saved=await call('load');
  db=saved?JSON.parse(saved):{version:1,papers:[],groups:[],tags:[],layout:{},current:''};
  if(db.version!==1||![db.papers,db.groups,db.tags].every(Array.isArray))throw Error('文库格式不兼容，已停止写入。');
  assistant=new Assistant($('#assistant'),{
    call,go:n=>reader?.go(n),page:()=>$paper()?.page||1,text:n=>reader?.text(n)||'',
    history:items=>{const p=$paper();if(p){p.history=items;save()}}
  });
  layout();
  openPaper(db.current);
  window.receivePaper=acceptPaper;
  window.command=key=>{if(!dialog.open)perform(key)};
  if(window.desktopRequest)window.flushShelf=async()=>{await writes;return !$('#fail')};
  await call('ready');
}
boot().catch(error=>{
  const head=document.createElement('p');head.className='loaderror';head.textContent='文库未能打开：'+error.message;
  $('#workspace').replaceChildren(head);
});
