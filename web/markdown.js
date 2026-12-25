// These local UMD builds also publish globals when loaded as ES modules.
import './vendor/markdown-it/markdown-it.min.js';
import './vendor/katex/katex.min.js';

const md = globalThis.markdownit({html:false,linkify:false,typographer:false});
const escape = md.utils.escapeHtml;

// Only explicit HTTPS links may leave the reader. Loading a reply must not
// contact an image host, execute HTML, or create native-bridge commands.
md.validateLink = href => {
  try {
    const url = new URL(href);
    return url.protocol==='https:' && !url.username && !url.password;
  } catch { return false }
};
const render = md.renderer.rules;
render.image = (tokens,i) => escape(tokens[i].content);
render.link_open = (tokens,i) => {
  const href=escape(tokens[i].attrGet('href'));
  return '<a href="'+href+'" title="'+href+'" rel="noreferrer noopener">';
};
render.table_open = () => '<div class="as-table"><table>';
render.table_close = () => '</table></div>\n';

function math(source,display) {
  let html;
  try {
    html=globalThis.katex.renderToString(source,{
      displayMode:display,trust:false,strict:'ignore',throwOnError:true,maxExpand:600,maxSize:15
    });
  } catch {
    // A typo in one formula should never prevent the rest of a reply from rendering.
    html='<code class="as-math-source">'+escape(source)+'</code>';
  }
  return '<span class="'+(display?'as-display':'as-inline')+'">'+html+'</span>';
}
const fence = render.fence;
render.fence = (tokens,i,...args) => /^math$/i.test(tokens[i].info.trim())
  ? math(tokens[i].content,true) : fence(tokens,i,...args);

// Parse math before Markdown consumes backslashes, underscores or line breaks.
// Backtick spans and fenced code are tokenized separately and remain literal.
const pairs = new Map([['\\[','\\]'],['\\(','\\)'],['$$','$$'],['$','$']]);
md.inline.ruler.before('escape','math',(state,silent)=>{
  const {src,pos,posMax}=state;
  if (src[pos]!=='\\' && src[pos]!=='$') return false;
  const pair=src.slice(pos,pos+2);
  const open=pairs.has(pair)?pair:src[pos], close=pairs.get(open);
  if (!close) return false;
  const start=pos+open.length;
  if (open==='$' && /\s/.test(src[start])) return false;
  let end=start;
  for (;end<posMax;end++) {
    if (src.startsWith(close,end)) break;
    if (src[end]==='\\') end++;
    else if (open==='$' && src[end]==='\n') return false;
  }
  if (end===start || end+close.length>posMax) return false;
  if (open==='$' && (/\s/.test(src[end-1]) || /\d/.test(src[end+1]))) return false;
  if (!silent) {
    const token=state.push('math','',0);
    token.content=src.slice(start,end);
    token.block=open==='$$' || open==='\\[';
  }
  state.pos=end+close.length;
  return true;
});
render.math = (tokens,i) => math(tokens[i].content,tokens[i].block);

// A stand-alone display can contain empty lines or start immediately after
// a paragraph. Do not let the block parser split its matrix into paragraphs.
md.block.ruler.before('fence','display_math',(state,start,end,silent)=>{
  if (state.sCount[start]-state.blkIndent>=4) return false;
  const at=state.bMarks[start]+state.tShift[start];
  const open=state.src.slice(at,at+2);
  if (open!=='\\[' && open!=='$$') return false;
  const close=pairs.get(open);
  for (let line=start;line<end;line++) {
    const text=state.src.slice(line===start?at+2:state.bMarks[line],state.eMarks[line]).trimEnd();
    if (!text.includes(close)) continue;
    if (text.indexOf(close)!==text.length-2) return false;
    if (silent) return true;
    const token=state.push('math','',0);
    token.block=true;
    token.content=state.getLines(start,line+1,state.sCount[start],false).trim().slice(2,-2).trim();
    state.line=line+1;
    return true;
  }
  return false;
},{alt:['paragraph','blockquote','list']});

function textWithCitations(text,pages) {
  return escape(text).replace(/\[p\.\s*(\d{1,6})\]/gi,(raw,num)=>pages?.includes(+num)
    ? '<button type="button" class="as-page" data-page="'+num+'">第 '+(+num)+' 页</button>'
    : raw);
}
render.text = (tokens,i,opts,env) => textWithCitations(tokens[i].content,env.pages);

// KaTeX scripts can add a few pixels of scrollable ink in WebKit even
// when the formula fits. Compare the actual layout boxes, not scrollWidth.
function watchMath(body) {
  const formulas=body.querySelectorAll('.as-inline > .katex, .as-display > .katex-display');
  if (!formulas.length) return;
  const resize=new ResizeObserver(entries=>{
    const boxes=new Set(entries.map(({target})=>target.closest('.as-inline, .as-display')));
    const changes=[];
    for (const box of boxes) {
      if (!box?.isConnected) continue;
      const wide=box.firstElementChild.getBoundingClientRect().width > box.getBoundingClientRect().width + .5;
      if (wide!==box.classList.contains('as-math-scroll')) changes.push([box,wide]);
    }
    // Native scrollbars may change the line height. Write outside the
    // observer callback so the resize never feeds back into the same frame.
    if (changes.length) requestAnimationFrame(()=>{
      for (const [box,wide] of changes) box.classList.toggle('as-math-scroll',wide);
    });
  });
  for (const formula of formulas) {
    resize.observe(formula);
    resize.observe(formula.parentElement);
  }
}

export function renderAnswer(body,msg,go) {
  const local=msg.provider==='local' || (!msg.provider && !msg.model && !msg.base);
  const text=String(msg.text??'');
  body.classList.toggle('as-markdown',!local);
  try {
    body.innerHTML=local ? textWithCitations(text,msg.pages) : md.render(text,{pages:msg.pages});
  } catch {
    body.textContent=text;
  }
  if (!local) watchMath(body);
  body.addEventListener('click',e=>{
    const ref=e.target.closest('button.as-page');
    if (!ref || !msg.pages?.includes(+ref.dataset.page)) return;
    e.preventDefault();
    go(+ref.dataset.page);
  });
}
