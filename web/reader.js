import { getDocument, GlobalWorkerOptions, TextLayer } from './vendor/pdfjs/pdf.min.mjs';
import {extract, boxesFor, needsAlignment, alignLegacy} from './geometry.js';

const assets = new URL('./vendor/pdfjs/', import.meta.url).href;
GlobalWorkerOptions.workerSrc = assets + 'pdf.worker.min.mjs';
function loadPDF(data) {
  return getDocument({
    data, cMapUrl:assets+'cmaps/', cMapPacked:true,
    standardFontDataUrl:assets+'standard_fonts/', wasmUrl:assets+'wasm/', iccUrl:assets+'iccs/',
    useWorkerFetch:false, isEvalSupported:false
  });
}
async function readPDF(url,signal) {
  const response=await fetch(url,{signal});
  if (!response.ok && response.status!==0) throw new Error('无法读取本地文件');
  return new Uint8Array(await response.arrayBuffer());
}

// Export can be initiated from the library without ever visiting the marked
// pages. Resolve legacy marks on a copy, not by rewriting the user's index.
export async function exportMarks(url, marks, reader) {
  const pending=marks.filter(m=>needsAlignment(m) && !reader?.aligned.has(m));
  const aligned=new Map();
  let task;
  try {
    if (pending.length) {
      let pdf=reader?.pdf;
      if (!pdf) {
        task=loadPDF(await readPDF(url));
        pdf=await task.promise;
      }
      for (const n of new Set(pending.map(m=>m.page))) {
        const page=await pdf.getPage(n);
        const content=await page.getTextContent().catch(()=>null);
        if (!content) continue;
        const layout=extract(content,page.getViewport({scale:1}));
        for (const m of pending) if (m.page===n) aligned.set(m,alignLegacy(layout,m));
      }
    }
    return marks.map(m=>({...m,rects:aligned.get(m) || reader?.aligned.get(m) || m.rects}));
  } finally { await task?.destroy(); }
}

const paths = {
  outline: 'M4 5h2m4 0h10M4 12h2m4 0h10M4 19h2m4 0h10',
  prev: 'M6 15l6-6 6 6', next: 'M6 9l6 6 6-6',
  minus: 'M5 12h14', plus: 'M5 12h14M12 5v14',
  fit: 'M3 5v14M21 5v14M6 12h12M9 9l-3 3 3 3m6-6 3 3-3 3',
  area: 'M4 8V4h4m8 0h4v4m0 8v4h-4M8 20H4v-4M8 12h8m-4-4v8',
  find: 'M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0Zm-2 5 6 6',
  close: 'M6 6l12 12M6 18 18 6',
  note: 'M19 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3v4l5-4h4a2 2 0 0 0 2-2ZM7 8h8m-8 5h5',
  ask: 'M10 4Q11 12 18 13Q11 14 10 22Q9 14 2 13Q9 12 10 4ZM19 2v6m-3-3h6'
};
const colors = {yellow:'黄色',green:'绿色',blue:'蓝色',pink:'粉色'};
const icon = name => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const button = (action, label, body=icon(action)) =>
  `<button type="button" data-rd="${action}" title="${label}" aria-label="${label}">${body}</button>`;
const toolbar = `
<div class="rd-tools" role="toolbar" aria-label="PDF 阅读">
  ${button('outline','目录')}
  <div class="rd-controls">
    ${button('prev','上一页')}
    <input class="rd-number" aria-label="跳到指定页" inputmode="numeric" autocomplete="off" value="1">
    <span class="rd-count"></span>
    ${button('next','下一页')}
    <i></i>
    ${button('minus','缩小')}${button('actual','实际大小','100%')}${button('plus','放大')}
    ${button('fit','适应宽度')}
  </div>
  <div class="rd-actions">
    ${button('area','框选高亮或批注 · 可用于图片和扫描件')}
    ${button('find','文内查找  ⌘F')}
  </div>
</div>
<div class="rd-scroll" aria-label="论文正文" tabindex="0">
  <div class="rd-strip"></div>
</div>
<div class="rd-float rd-outline" hidden></div>
<div class="rd-float rd-guide" hidden>在 PDF 上拖动框选区域 · Esc 取消</div>
<div class="rd-float rd-find" hidden>
  <input type="text" aria-label="文内查找" placeholder="查找文中内容" spellcheck="false">
  <span class="rd-result"></span>
  ${button('before','上一处  ⇧↩',icon('prev'))}${button('after','下一处  ↩',icon('next'))}${button('close','关闭查找')}
</div>
<div class="rd-float rd-selection" hidden>
  ${Object.entries(colors).map(([color,title])=>button(color,title+'高亮',`<i class="rd-${color}"></i>`)).join('')}
  <i></i>
  ${button('note','添加批注', icon('note')+'批注')}
  ${button('ask','询问 AI 助手', icon('ask')+'问 AI')}
</div>`;
const clamp = (x,a,b) => Math.min(b, Math.max(a,x));
const element = (className, text) => {
  const el = document.createElement('div');
  el.className = className;
  if (text) el.textContent = text;
  return el;
};
const uid = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');

// Coordinates are fractions of the displayed crop box, independent of zoom and Retina scale.
function rectangles(range, page) {
  const {left,top,width,height} = page.getBoundingClientRect();
  const boxes = [];
  for (const r of range.getClientRects()) {
    const x = Math.max(r.left - left,0), y = Math.max(r.top - top,0);
    const w = Math.min(r.right - left,width) - x, h = Math.min(r.bottom - top,height) - y;
    if (w < .2 || h < .2) continue;
    const last = boxes.at(-1);
    if (last && Math.abs(last[1]-y)<1 && Math.abs(last[3]-h)<1 && x>=last[0] && x<=last[0]+last[2]+1) {
      last[2] = Math.max(x+w-last[0],last[2]);
    } else boxes.push([x,y,w,h]);
  }
  return boxes.map(([x,y,w,h]) => [x/width,y/height,w/width,h/height]);
}

// PDF.js initially scales from canvas.measureText. WebKit's actual span
// widths can differ considerably. Fit each invisible hit target to its run.
function fitTextLayer(row) {
  const {runs,width}=row.extracted, scale=row.sheet.getBoundingClientRect().width/width;
  const changes=[];
  row.layer.textDivs.forEach((span,i)=>{
    const box=runs[i]?.box;
    if (!box || box.dx<=0 || Math.abs(box.dy)>.001) return;
    const actual=span.getBoundingClientRect().width;
    const target=box.width*box.dx*scale;
    if (actual && Math.abs(actual-target)>.05)
      changes.push([span,(parseFloat(span.style.getPropertyValue('--scale-x'))||1)*target/actual]);
  });
  for (const [span,k] of changes) span.style.setProperty('--scale-x',k);
}

function textOffsets(row,range) {
  const {text,runs}=row.extracted;
  const nodes=row.layer.textDivs;
  function offset(node,pos,start) {
    const i=nodes.indexOf(node.nodeType===Node.TEXT_NODE?node.parentElement:node);
    if (i>=0) return node===nodes[i] ? (pos?runs[i].end:runs[i].start) : runs[i].start+pos;
    // The browser can put endpoints on the layer itself, e.g. over a
    // line break or when the selection extends onto another page.
    const inside=span=>span.firstChild && span.isConnected && range.intersectsNode(span);
    const run=runs[start ? nodes.findIndex(inside) : nodes.findLastIndex(inside)];
    return start ? run?.start : run?.end;
  }
  let start=offset(range.startContainer,range.startOffset,true);
  let end=offset(range.endContainer,range.endOffset,false);
  while (start<end && /\s/.test(text[start])) start++;
  while (end>start && /\s/.test(text[end-1])) end--;
  return start<end ? {start,end,quote:text.slice(start,end)} : null;
}
function rangeFor(row, start, end) {
  const {runs} = row.extracted, nodes = row.layer.textDivs;
  const a = runs.findIndex(run => run.end > start);
  const b = runs.findIndex(run => run.end >= end);
  if (!nodes[a]?.firstChild || !nodes[b]?.firstChild) return null;
  const range = new Range();
  range.setStart(nodes[a].firstChild, start - runs[a].start);
  range.setEnd(nodes[b].firstChild, end - runs[b].start);
  return range;
}

// Use PDF text offsets, not individual span boundaries: font changes can
// split a word. Leave CJK selections intact and join only internal hyphens
// and apostrophes, including a hyphen at the end of a typeset line.
const wordPart = String.raw`[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{M}]+`;
const words = new RegExp(String.raw`${wordPart}(?:(?:['’]|[-‐‑\u00ad]\n?)${wordPart})*`, 'gu');
function wordEdge(rows, node, offset, start, point) {
  const span=node.nodeType===Node.TEXT_NODE ? node.parentElement : node;
  const row=rows[Number(span.closest?.('.rd-sheet')?.dataset.page)-1];
  if(!row?.layer) return null;
  const run=row.extracted.runs[row.layer.textDivs.indexOf(span)];
  if(!run) return null;
  let pos=node===span && offset ? run.end : run.start+offset;
  // A substitute font can put a word boundary several characters away
  // even after fitting the line. Use the glyph under the physical cursor.
  const box=run.box;
  if (box?.edges && box.dx>0 && Math.abs(box.dy)<.001 && point?.target===span) {
    const x=(point.clientX-span.getBoundingClientRect().left)/(box.dx*row.scale);
    for (let i=0;i<box.edges.length;i+=2) {
      if (box.edges[i]<=x && x<box.edges[i+1]) { pos=run.start+i/2+.5;break }
    }
  }
  for(const match of row.extracted.text.matchAll(words)) {
    if(match.index>=pos) break;
    const end=match.index+match[0].length;
    if(end<=pos) continue;
    const range=rangeFor(row,match.index,end);
    if(!range) break;
    return start ? [range.startContainer,range.startOffset] : [range.endContainer,range.endOffset];
  }
  return null;
}
function selectWholeWords(rows, selection, down, up) {
  const r=selection.getRangeAt(0);
  const reversed=selection.anchorNode===r.endContainer && selection.anchorOffset===r.endOffset;
  const left=wordEdge(rows,r.startContainer,r.startOffset,true,reversed?up:down);
  const right=wordEdge(rows,r.endContainer,r.endOffset,false,reversed?down:up);
  if(!left && !right) return;
  const start=left ?? [r.startContainer,r.startOffset];
  const end=right ?? [r.endContainer,r.endOffset];
  if(reversed) selection.setBaseAndExtent(...end,...start);
  else selection.setBaseAndExtent(...start,...end);
}

function paint(container, boxes, className) {
  for (const [x,y,w,h] of boxes || []) {
    const el = element(className);
    Object.assign(el.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'});
    container.append(el);
  }
}

export class Reader {
  constructor(root, callbacks={}) {
    this.root = root;
    this.events = callbacks;
    this.page = 1;
    this.pages = 0;
    this.rows = [];
    this.active = new Set();
    this.aligned = new WeakMap();
    this.abort = new AbortController();
    this.hits = [];
    this.hit = -1;
    this.searchID = 0;
    this.zoom = null;
    root.classList.add('reader');
    root.innerHTML = toolbar;
    const $ = s => root.querySelector(s);
    this.scroll = $('.rd-scroll');
    this.strip = $('.rd-strip');
    this.number = $('.rd-number');
    this.outline = $('.rd-outline');
    this.finder = $('.rd-find');
    this.input = $('.rd-find input');
    this.popover = $('.rd-selection');
    this.guide = $('.rd-guide');
    this.strip.append(element('rd-message','正在打开论文…'));
    this.tool = action => $(`[data-rd="${action}"]`);
    this.tool('area').setAttribute('aria-pressed','false');

    const on = (el,type,fn,opts={}) => el.addEventListener(type, fn, {...opts,signal:this.abort.signal});
    on(root,'click',e=>this.click(e));
    on(this.number,'focus',()=>this.number.select());
    on(this.number,'change',()=>this.jumpInput());
    on(this.number,'keydown',e=>{
      if(e.key==='Escape') this.number.value = this.page;
      if(e.key==='Enter' || e.key==='Escape') this.scroll.focus({preventScroll:true});
    });
    on(this.scroll,'keydown',e=>{
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key==='ArrowLeft' || e.key==='ArrowRight') {
        e.preventDefault();
        this.go(this.page+(e.key==='ArrowRight'?1:-1));
      }
    });
    on(root,'keydown',e=>{
      if(e.key==='Escape') {
        if (!this.finder.hidden) this.closeFind();
        this.outline.hidden=true;
        this.areaMode(false);
        this.clearSelection();
        this.scroll.focus({preventScroll:true});
        e.stopPropagation();
      }
    });
    on(this.input,'input',()=>this.searchSoon());
    on(this.input,'keydown',e=>{
      if(e.key!=='Enter' || e.isComposing) return;
      e.preventDefault();
      if(this.timer) { clearTimeout(this.timer); this.search(); }
      else this.step(e.shiftKey?-1:1);
    });
    on(this.scroll,'scroll',()=>this.schedule(),{passive:true});
    this.resize = new ResizeObserver(()=>{
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame=requestAnimationFrame(()=>this.resizeView());
    });
    this.resizeView=()=>{
      if (!this.pages || !this.scroll.clientWidth) return;
      if (this.width!==this.scroll.clientWidth) this.layout();
      if (this.queuedPage) {
        const args=this.queuedPage;
        this.queuedPage=null;
        this.go(...args);
      }
      this.schedule();
    };
    this.resize.observe(this.scroll);
    on(this.popover,'mousedown',e=>e.preventDefault());
    on(document,'pointerdown',e=>{
      if (!this.outline.contains(e.target) && !this.tool('outline').contains(e.target)) this.outline.hidden=true;
      if (this.selection?.region && !this.popover.contains(e.target)) this.clearSelection();
      if (e.button!==0) return;
      if (this.areaEnabled && e.target.closest('.rd-sheet') && this.scroll.contains(e.target)) {
        this.startArea(e);
        return;
      }
      if (this.scroll.contains(e.target)) { this.dragging=e; this.popover.hidden=true; }
    });
    on(document,'pointerup',e=>{
      if (this.drawing) return this.finishArea(e);
      const down=this.dragging;
      if (down) { this.dragging=null; this.readSelection(down,e); }
    });
    on(document,'pointercancel',()=>{this.dragging=false; this.areaMode(false);});
    on(document,'selectionchange',()=>{ if(!this.selection?.region) this.readSelection(); });
    on(this.scroll,'copy',e=>{
      // Positioned spans can cause spurious line breaks in a browser copy.
      if(!e.clipboardData || !this.selection?.range || getSelection()?.isCollapsed) return;
      e.clipboardData.setData('text/plain',this.selectionQuote().quote);
      e.preventDefault();
    });
    on(this.scroll,'pointermove',e=>{
      if(this.drawing) return this.moveArea(e);
      if (!this.dragging) this.scroll.classList.toggle('rd-over-mark',!!this.markAt(e));
    });
    on(this.scroll,'wheel',e=>{
      if(!e.ctrlKey) return;
      e.preventDefault();
      this.setZoom(this.scale()*Math.exp(-e.deltaY*.01));
    },{passive:false});
    on(this.scroll,'gesturestart',e=>{e.preventDefault(); this.pinch=this.scale();});
    on(this.scroll,'gesturechange',e=>{e.preventDefault(); this.setZoom(this.pinch*e.scale);});
  }

  get dead() { return this.abort.signal.aborted; }
  async open(url, {page=1,marks=[]}={}) {
    this.marks = marks;
    try {
      const data=typeof url==='string' || url instanceof URL ? await readPDF(url,this.abort.signal) : url;
      if (this.dead) return;
      this.task = loadPDF(data);
      this.pdf = await this.task.promise;
      const first = await this.pdf.getPage(1);
      if (this.dead) return;
      const {width,height} = first.getViewport({scale:1});
      const fragment = document.createDocumentFragment();
      for (let n=1;n<=this.pdf.numPages;n++) {
        const sheet = element('rd-sheet');
        sheet.dataset.page = n;
        sheet.setAttribute('aria-label', '第 '+n+' 页');
        this.rows.push({n,sheet,width,height,hits:[]});
        fragment.append(sheet);
      }
      this.pages = this.rows.length;
      this.strip.replaceChildren(fragment);
      this.root.querySelector('.rd-count').textContent = '/ '+this.pages;
      this.layout();
      this.go(page);
      this.loadOutline().catch(()=>this.outline.replaceChildren(element('rd-empty','目录无法读取')));
    } catch (err) {
      if (this.dead) return;
      const message = err.name==='PasswordException' ? 'PDF 受密码保护，请导入无密码副本。' : '无法打开 PDF：'+err.message;
      this.strip.replaceChildren(element('rd-message',message));
      this.events.onError?.(message);
    }
  }
  destroy() {
    this.abort.abort();
    this.clearSelection();
    this.resize.disconnect();
    cancelAnimationFrame(this.resizeFrame);
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    clearTimeout(this.zoomTimer);
    for(const row of this.active) this.unload(row);
    this.task?.destroy().catch(()=>{});
    this.root.replaceChildren();
    this.root.classList.remove('reader');
    this.rows=[];
    this.hits=[];
    this.task=null;
    this.pdf=null;
    this.pages=0;
  }
  async content(row) {
    if(!row.extraction) row.extraction = this.pdf.getPage(row.n)
      .then(page=>page.getTextContent()).then(extract);
    return row.extraction;
  }
  async text(page=this.page) {
    const row = this.rows[page-1];
    return row ? (await this.content(row)).text : '';
  }
  async loadOutline() {
    const items = await this.pdf.getOutline();
    if (this.dead) return;
    this.outline.replaceChildren(element('rd-heading','目录'));
    if (!items?.length) {
      this.outline.append(element('rd-empty','此 PDF 未提供目录'));
      return;
    }
    const append = (entries, depth) => {
      for(const entry of entries) {
        const node = document.createElement('button');
        node.type = 'button';
        node.style.paddingLeft = (10+12*Math.min(depth,6))+'px';
        node.textContent = entry.title;
        node.disabled = !entry.dest;
        node.onclick = async () => {
          try {
            const dest=typeof entry.dest==='string'? await this.pdf.getDestination(entry.dest) : entry.dest;
            const index=typeof dest[0]==='number'?dest[0]:await this.pdf.getPageIndex(dest[0]);
            if (this.dead) return;
            const page=await this.pdf.getPage(index+1);
            if (this.dead) return;
            const view=page.getViewport({scale:1});
            const y = dest[1]?.name==='XYZ' ? dest[3] : dest[1]?.name==='FitH' ? dest[2] : null;
            this.outline.hidden=true;
            this.go(index+1);
            if(Number.isFinite(y)) this.reveal(this.rows[index],0,view.convertToViewportPoint(0,y)[1]/view.height,.12);
          } catch { if (!this.dead) this.events.onError?.('此目录项无法定位'); }
        };
        this.outline.append(node);
        if(entry.items?.length) append(entry.items,depth+1);
      }
    };
    append(items,0);
  }

  // Pages start at the first page's dimensions; refine lazily for mixed-size PDFs.
  scale() { return this.zoom ?? this.rows[this.page-1]?.scale ?? 1; }
  layout() {
    const {scroll,rows}=this;
    this.width=scroll.clientWidth;
    if(!this.width || !this.pages) return;
    const anchor=rows[this.page-1].sheet;
    const dy=(scroll.scrollTop-anchor.offsetTop)/Math.max(anchor.offsetHeight,1);
    const dx=(scroll.scrollLeft+this.width/2-anchor.offsetLeft)/Math.max(anchor.offsetWidth,1);
    for (const row of rows) {
      row.scale=this.zoom ?? Math.max(this.width-32,80)/row.width;
      row.sheet.style.width=(row.width*row.scale)+'px';
      row.sheet.style.height=(row.height*row.scale)+'px';
    }
    scroll.scrollTop=anchor.offsetTop+dy*anchor.offsetHeight;
    scroll.scrollLeft=anchor.offsetLeft+dx*anchor.offsetWidth-this.width/2;
    this.zoomLabel();
  }
  zoomLabel() {
    this.tool('actual').textContent = Math.round(this.scale()*75)+'%';
    this.tool('fit').setAttribute('aria-pressed',this.zoom===null);
  }
  setZoom(scale) {
    if(!this.pages) return;
    this.clearSelection();
    this.zoom=scale===null ? null : clamp(scale,.35,5.34);
    this.layout();
    clearTimeout(this.zoomTimer);
    this.zoomTimer = setTimeout(()=>{this.zoomTimer=null;this.update();},80);
  }
  jumpInput() {
    const target=Number(this.number.value);
    this.go(Number.isInteger(target) && target>0 ? target : this.page);
    this.number.value=this.page;
  }
  go(page,markId) {
    if(!this.pages) return;
    if(!this.scroll.clientWidth) { this.queuedPage=[page,markId]; return; }
    if(!this.width) this.layout();
    this.clearSelection();
    const n=clamp(Math.trunc(page)||1,1,this.pages);
    const row=this.rows[n-1];
    this.scroll.scrollTop=row.sheet.offsetTop-16;
    this.scroll.scrollLeft=row.sheet.offsetLeft-16;
    const mark=markId && this.marks.find(m=>m.id===markId);
    const rects=mark && this.markRects(mark);
    this.pendingMark=null;
    if(rects?.length) this.reveal(row,rects[0][0],rects[0][1]);
    this.pinned={n,y:this.scroll.scrollTop};
    this.update(n);
    if(mark && row.ink) this.flash(row,mark);
    else if(mark) this.pendingMark=mark;
  }
  reveal(row,x,y,offset=.35) {
    const {sheet}=row;
    this.scroll.scrollTop=sheet.offsetTop+y*sheet.offsetHeight-this.scroll.clientHeight*offset;
    const left=sheet.offsetLeft+x*sheet.offsetWidth;
    if(left < this.scroll.scrollLeft+12 || left > this.scroll.scrollLeft+this.width-100)
      this.scroll.scrollLeft=left-this.width*.25;
    this.pinned={n:row.n,y:this.scroll.scrollTop};
    this.schedule();
  }
  flash(row,mark) {
    const flash=element('rd-ink');
    paint(flash,this.markRects(mark),'rd-box rd-flash');
    row.sheet.append(flash);
    setTimeout(()=>flash.remove(),1100);
  }
  schedule() {
    if (!this.frame) this.frame=requestAnimationFrame(()=>{ this.frame=null; this.update(); });
  }
  rowAt(y) {
    let l=0, h=this.pages;
    while(l+1<h) {
      const m=(h+l)>>1;
      if (this.rows[m].sheet.offsetTop<=y) l=m;
      else h=m;
    }
    return l;
  }
  update(target) {
    const {scroll,rows}=this;
    if (!this.pages || !scroll.clientWidth || this.dead) return;
    const y=scroll.scrollTop, h=scroll.clientHeight;
    if(this.pinned?.y!==y) this.pinned=null;
    const page=target ?? this.pinned?.n ?? this.rowAt(y+h*.40)+1;
    if (this.page!==page || !this.announced) {
      this.page=page;
      this.announced=true;
      this.tool('prev').disabled=page<=1;
      this.tool('next').disabled=page>=this.pages;
      if(document.activeElement!==this.number) this.number.value=page;
      this.zoomLabel();
      this.events.onPage?.(page,this.pages);
    }
    const start=this.rowAt(y-h*.45), end=this.rowAt(y+h*1.5);
    for(const row of this.active) {
      if(row.n<start+1 || row.n>end+1) this.unload(row);
    }
    if(!this.zoomTimer) {
      this.draw(rows[page-1]);
      for(let i=start;i<=end;i++) this.draw(rows[i]);
    }
    if(this.selection) this.positionPopover();
  }
  unload(row) {
    if(this.selection?.region && this.selection.parts[0].page===row.n) this.clearSelection();
    if(this.drawing?.sheet===row.sheet) this.areaMode(false);
    this.active.delete(row);
    row.job?.task?.cancel();
    row.job=null;
    row.layer=null;
    row.ink=null;
    row.preview=null;
    if(row.extracted) {
      // Whole-document searches need strings, not per-glyph geometry.
      row.extraction=Promise.resolve({text:row.extracted.text});
      row.extracted=null;
    }
    row.sheet.querySelectorAll('canvas').forEach(c=>c.width=0);
    row.sheet.replaceChildren();
    row.pdfPage?.cleanup();
    row.pdfPage=null;
  }
  async draw(row) {
    if (!row || row.job?.scale===row.scale) return;
    row.job?.task?.cancel();
    this.active.add(row);
    const job=row.job={scale:row.scale};
    try {
      const page=await this.pdf.getPage(row.n);
      if(job!==row.job) return;
      row.pdfPage=page;
      const base=page.getViewport({scale:1});
      if(base.width!==row.width || base.height!==row.height) {
        row.width=base.width;
        row.height=base.height;
        this.layout();
        this.schedule();
        job.scale=row.scale;
      }
      const viewport=page.getViewport({scale:job.scale});
      const ratio=Math.min(Math.max(1.5,devicePixelRatio),Math.sqrt(12000000/(viewport.width*viewport.height)),8192/Math.max(viewport.width,viewport.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width*ratio);
      canvas.height=Math.ceil(viewport.height*ratio);
      const text=element('rd-text');
      text.style.setProperty('--total-scale-factor',job.scale*page.userUnit);
      const extractText = page.getTextContent().then(async content=>{
        if(job!==row.job) return;
        const layer=new TextLayer({textContentSource:content,container:text,viewport});
        await layer.render();
        return {layer,extracted:extract(content,base)};
      }).catch(()=>null);
      // WebKit suspends animation frames for occluded windows. PDF.js's print
      // scheduler can finish a background load before the window is revealed.
      job.task=page.render({canvas,viewport,intent:document.hidden?'print':'display',transform:[ratio,0,0,ratio,0,0]});
      await job.task.promise;
      const info=await extractText;
      if(job!==row.job) {canvas.width=0;return;}
      job.task=null;
      row.layer=info?.layer;
      if(info) {
        row.extracted=info.extracted;
        row.extraction=Promise.resolve(info.extracted);
      }
      row.ink=element('rd-ink');
      row.preview=element('rd-preview');
      row.sheet.querySelectorAll('canvas').forEach(c=>c.width=0);
      const region=row.sheet.querySelector('.rd-region');
      row.sheet.replaceChildren(canvas,row.ink,row.preview,text);
      if(info) fitTextLayer(row);
      if (region) row.sheet.append(region);
      this.paintRow(row);
      if(this.pendingMark?.page===row.n) {
        this.flash(row,this.pendingMark);
        this.pendingMark=null;
      }
    } catch(err) {
      if (job!==row.job) return;
      row.sheet.replaceChildren(element('rd-message','第 '+row.n+' 页无法显示'));
      this.events.onError?.('第 '+row.n+' 页：'+err.message);
    }
  }

  setMarks(marks) {
    this.marks=marks;
    for(const row of this.active) this.paintRow(row);
  }
  markRects(mark) { return this.aligned.get(mark) || mark.rects; }
  paintRow(row) {
    if(!row.ink) return;
    row.ink.replaceChildren();
    for(const mark of this.marks) if(mark.page===row.n) {
      if(row.layer && needsAlignment(mark) && !this.aligned.has(mark))
        this.aligned.set(mark,alignLegacy(row.extracted,mark));
      paint(row.ink,this.markRects(mark),'rd-box rd-'+mark.color+(mark.note?' rd-has-note':'')+(mark.area?' rd-area':''));
    }
    if(!row.layer || !row.hits.length) return;
    for(const hit of row.hits) {
      const range=rangeFor(row,hit.start,hit.end);
      if(!range) continue;
      const boxes=boxesFor(row.extracted,hit.start,hit.end) || rectangles(range,row.sheet);
      const current=this.hits[this.hit]===hit;
      paint(row.ink,boxes,'rd-box '+(current?'rd-current':'rd-match'));
      if(current && this.pendingHit===hit && boxes.length) {
        this.pendingHit=null;
        this.reveal(row,boxes[0][0],boxes[0][1]);
      }
    }
  }
  markAt(e) {
    const sheet=e.target.closest('.rd-sheet');
    if(!sheet || !this.marks) return;
    const bounds=sheet.getBoundingClientRect();
    const x=(e.clientX-bounds.left)/bounds.width, y=(e.clientY-bounds.top)/bounds.height;
    return this.marks.findLast(m=>m.page===Number(sheet.dataset.page) &&
      this.markRects(m)?.some(([l,t,w,h])=> x>=l && x<=l+w && y>=t && y<=t+h));
  }
  clearSelection(remove=true) {
    if(!this.selection) return;
    for(const row of this.active) row.preview?.replaceChildren();
    this.selection.region?.remove();
    this.selection=null;
    this.popover.hidden=true;
    if(remove && this.scroll.contains(getSelection()?.anchorNode)) getSelection().removeAllRanges();
    this.events.onSelection?.(null);
  }
  areaMode(enable) {
    this.areaEnabled=enable;
    this.drawing?.region.remove();
    this.drawing=null;
    this.scroll.classList.toggle('rd-area-mode',enable);
    this.tool('area').setAttribute('aria-pressed',enable);
    this.guide.hidden=!enable;
    if(enable) {
      this.clearSelection();
      this.scroll.focus({preventScroll:true});
    }
  }
  startArea(e) {
    e.preventDefault();
    const sheet=e.target.closest('.rd-sheet');
    sheet.setPointerCapture(e.pointerId);
    const region=element('rd-region');
    sheet.append(region);
    const bounds=sheet.getBoundingClientRect();
    this.drawing={sheet,region,x:e.clientX-bounds.left,y:e.clientY-bounds.top};
    this.guide.hidden=true;
  }
  moveArea(e) {
    const {sheet,region,x,y}=this.drawing;
    const bounds=sheet.getBoundingClientRect();
    const endX=clamp(e.clientX-bounds.left,0,bounds.width);
    const endY=clamp(e.clientY-bounds.top,0,bounds.height);
    const left=Math.min(x,endX), top=Math.min(y,endY), width=Math.abs(x-endX), height=Math.abs(y-endY);
    Object.assign(region.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
    return [left/bounds.width,top/bounds.height,width/bounds.width,height/bounds.height];
  }
  finishArea(e) {
    const {sheet,region}=this.drawing;
    const box=this.moveArea(e);
    if (region.offsetWidth<5 || region.offsetHeight<5) return this.areaMode(true);
    Object.assign(region.style,{left:box[0]*100+'%',top:box[1]*100+'%',width:box[2]*100+'%',height:box[3]*100+'%'});
    this.drawing=null;
    this.areaMode(false);
    this.selection={region,parts:[{page:Number(sheet.dataset.page),area:true,quote:'区域批注',rects:[box]}]};
    this.positionPopover();
  }
  selectionQuote() {
    const {parts}=this.selection;
    return {page:parts[0].page,quote:parts.map(m=>m.quote).join('\n')};
  }
  readSelection(down,up) {
    const sel=getSelection();
    if(!sel?.rangeCount || sel.isCollapsed || !this.strip.contains(sel.anchorNode))
      return this.clearSelection(false);
    if(down && this.strip.contains(sel.focusNode)) selectWholeWords(this.rows,sel,down,up);
    const range=sel.getRangeAt(0);
    const parts=[];
    for(const row of [...this.active].sort((a,b)=>a.n-b.n)) {
      row.preview?.replaceChildren();
      const text=row.sheet.querySelector('.rd-text');
      if(!row.layer || !text || !range.intersectsNode(text)) continue;
      const fragment=range.cloneRange();
      if(!text.contains(fragment.startContainer)) fragment.setStart(text,0);
      if(!text.contains(fragment.endContainer)) fragment.setEnd(text,text.childNodes.length);
      const offsets=textOffsets(row,fragment);
      if(!offsets) continue;
      const {start,end,quote}=offsets;
      const rects=boxesFor(row.extracted,start,end) || rectangles(fragment,row.sheet);
      if(rects.length) {
        parts.push({page:row.n,quote,rects,textStart:start});
        paint(row.preview,rects,'rd-box rd-selected');
      }
    }
    if(!parts.length) return this.clearSelection(false);
    this.selection={parts,range};
    if(this.dragging) return;
    this.events.onSelection?.(this.selectionQuote());
    this.positionPopover();
  }
  positionPopover() {
    if(this.dragging) return;
    const {range,region}=this.selection;
    const rect=(region || range).getBoundingClientRect();
    this.tool('ask').hidden=!!region;
    const container=this.root.getBoundingClientRect();
    const viewport=this.scroll.getBoundingClientRect();
    const pop=this.popover;
    pop.hidden=!rect.width || rect.bottom<viewport.top || rect.top>viewport.bottom;
    if(pop.hidden) return;
    const left=(rect.left+rect.right-pop.offsetWidth)/2-container.left;
    const above=rect.top-pop.offsetHeight-8;
    const top=above<viewport.top+4 ? rect.bottom+8 : above;
    pop.style.left=clamp(left,5,container.width-pop.offsetWidth-5)+'px';
    pop.style.top=(clamp(top,viewport.top+4,viewport.bottom-pop.offsetHeight-4)-container.top)+'px';
  }
  click(e) {
    const action=e.target.closest('[data-rd]')?.dataset.rd;
    if(!action) {
      const mark=this.markAt(e);
      if(mark && !this.selection && !this.areaEnabled && e.detail===1) this.events.onEdit?.(mark.id);
      return;
    }
    if (this.selection && (colors[action] || action==='note' || action==='ask')) {
      const {parts}=this.selection, excerpt=this.selectionQuote();
      this.clearSelection();
      if(action==='ask') this.events.onAsk?.(excerpt);
      else {
        const color=colors[action]?action:'yellow';
        parts.forEach((part,i)=>this.events.onMark?.({...part,id:uid(),color,note:''},action==='note' && i===0));
      }
      return;
    }
    switch(action) {
      case 'outline': this.outline.hidden=!this.outline.hidden; break;
      case 'prev': this.go(this.page-1); break;
      case 'next': this.go(this.page+1); break;
      case 'minus': this.setZoom(this.scale()/1.15); break;
      case 'plus': this.setZoom(this.scale()*1.15); break;
      case 'actual': this.setZoom(4/3); break;
      case 'fit': this.setZoom(null); break;
      case 'area': this.areaMode(!this.areaEnabled); break;
      case 'find': this.find(); break;
      case 'before': this.step(-1); break;
      case 'after': this.step(1); break;
      case 'close': this.closeFind(); break;
    }
  }

  find() {
    const quote=!this.selection?.region && this.selection?.parts[0].quote;
    this.areaMode(false);
    this.clearSelection();
    this.outline.hidden=true;
    this.finder.hidden=false;
    this.input.focus();
    if(quote && quote.length<=200) this.input.value=quote.replace(/\s+/g,' ');
    this.input.select();
    if(this.input.value) this.searchSoon();
  }
  resetHits() {
    clearTimeout(this.timer);
    this.timer=null;
    this.searchID++;
    this.hits=[];
    this.hit=-1;
    this.pendingHit=null;
    this.truncated=false;
    for(const row of this.rows) row.hits=[];
    for(const row of this.active) this.paintRow(row);
    this.countHits('');
  }
  closeFind() {
    this.finder.hidden=true;
    this.resetHits();
    this.scroll.focus({preventScroll:true});
  }
  searchSoon() {
    this.resetHits();
    if(this.input.value.trim()) this.timer=setTimeout(()=>this.search(),180);
  }
  countHits(s) {
    this.root.querySelector('.rd-result').textContent=s ??
      (this.hits.length?(this.hit+1)+' / '+this.hits.length+(this.truncated?'+':''):'无结果');
  }
  async search() {
    this.timer=null;
    const id=this.searchID;
    const query=this.input.value.trim();
    if(!query || !this.pages) return;
    this.countHits('查找中');
    const pattern=query.split(/\s+/).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+');
    const regex=new RegExp(pattern,'giu');
    for(const row of this.rows) {
      const text=await this.text(row.n).catch(()=>'');
      if(id!==this.searchID || this.dead) return;
      for(const match of text.matchAll(regex)) {
        const hit={row,start:match.index,end:match.index+match[0].length};
        row.hits.push(hit);
        this.hits.push(hit);
        if(this.hits.length>=5000) { this.truncated=true; break; }
      }
      if(this.truncated) break;
    }
    const next=this.hits.findIndex(h=>h.row.n>=this.page);
    this.hit=Math.max(next,0)-1;
    this.step(1);
    for(const row of this.active) if(row!==this.hits[this.hit]?.row) this.paintRow(row);
  }
  step(delta) {
    const count=this.hits.length;
    if(!count) return this.countHits();
    const prev=this.hits[this.hit]?.row;
    this.hit=(this.hit+delta+count)%count;
    this.countHits();
    const hit=this.pendingHit=this.hits[this.hit];
    if(prev && prev!==hit.row) this.paintRow(prev);
    if(!hit.row.layer) this.go(hit.row.n);
    else this.paintRow(hit.row);
  }
}
