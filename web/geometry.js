// All distances below are in the displayed crop box at scale 1. DOM text is
// selectable, but its substitute fonts are NOT the fonts drawn on the canvas.
import {Util} from './vendor/pdfjs/pdf.min.mjs';

function metrics(item, style, view) {
  if (!item.width || !item.height || style.vertical || item.dir !== 'ltr') return null;
  const [a,b,c,d,x,y]=Util.transform(view.transform,item.transform);
  const length=Math.hypot(a,b);
  if (!length || !Number.isFinite(length)) return null;
  const size=Math.hypot(c,d);
  const above=Math.min(1,Math.max(.74,style.ascent || .8))+.03;
  const below=Math.min(.33,Math.max(.19,-style.descent || .2))+.03;
  // Project distances along the baseline, including pages rotated by PDF /Rotate.
  return {x,y,dx:a/length*view.scale,dy:b/length*view.scale,
    top:above*size,bottom:below*size,width:item.width,edges:item.glyphEdges};
}

export function extract(content,view) {
  let text='';
  const runs=[];
  for (const item of content.items) {
    if (item.str===undefined) continue;
    const start=text.length;
    text+=item.str;
    const box=view && metrics(item,content.styles[item.fontName],view);
    runs.push({start,end:text.length,box});
    if (item.hasEOL) text+='\n';
  }
  return {text,runs,width:view?.width,height:view?.height};
}

// Spaces, kerning, ligatures and changes of type size are already reflected
// in glyphEdges. Never divide the line width evenly among its characters.
function segment(box,start,end,length) {
  const {x,y,dx,dy,width,edges,top,bottom}=box;
  if (!edges && (start!==0 || end!==length)) return null;
  const from=edges ? edges[2*start] : 0;
  const to=edges ? edges[2*end-1] : width;
  if (!(from>=-.01 && to>from && to<=width+.1)) return null;
  const ux=dy/Math.hypot(dx,dy),uy=-dx/Math.hypot(dx,dy);
  const l=x+Math.min(dx*from,dx*to)+Math.min(ux*top,-ux*bottom);
  const t=y+Math.min(dy*from,dy*to)+Math.min(uy*top,-uy*bottom);
  return [l,t,l+Math.abs(dx)*(to-from)+Math.abs(ux)*(top+bottom),
    t+Math.abs(dy)*(to-from)+Math.abs(uy)*(top+bottom)];
}

export function boxesFor(layout,start,end) {
  const {text,runs,width,height}=layout;
  const lines=[];
  for (const run of runs) {
    if (run.end<=start) continue;
    if (run.start>=end) break;
    let a=Math.max(run.start,start),b=Math.min(run.end,end);
    while (a<b && /\s/.test(text[a])) a++;
    while (a<b && /\s/.test(text[b-1])) b--;
    if (a===b) continue;
    const rect=run.box && segment(run.box,a-run.start,b-run.start,run.end-run.start);
    if (!rect) return null; // Unsupported script/direction: let the native range handle it.
    const [l,t,r,bottom]=rect;
    const prev=lines.at(-1);
    // Merge adjacent pieces on a common line (including subscripts), never
    // bridge columns or separate lines. Distinct marks remain independent.
    if (prev && run.box.dx>0 && Math.abs(run.box.dy)<.001) {
      const overlap=Math.min(prev[3],bottom)-Math.max(prev[1],t);
      const small=Math.min(bottom-t,prev[3]-prev[1]);
      const gap=Math.max(bottom-t,prev[3]-prev[1])*.85;
      if (overlap>small*.45 && l<=prev[2]+gap && r>=prev[0]-gap) {
        prev[0]=Math.min(prev[0],l);prev[1]=Math.min(prev[1],t);
        prev[2]=Math.max(prev[2],r);prev[3]=Math.max(prev[3],bottom);
        continue;
      }
    }
    lines.push(rect);
  }
  const result=[];
  for (const [left,top,right,bottom] of lines) {
    const l=Math.max(0,left),t=Math.max(0,top);
    const w=Math.min(width,right)-l,h=Math.min(height,bottom)-t;
    if (w>0 && h>0) result.push([l/width,t/height,w/width,h/height]);
  }
  return result.length ? result : null;
}

// Retain original stored rectangles as a fallback. A legacy quote can occur
// more than once: choose the closest occurrence on its original line only.
export function needsAlignment(mark) {
  return !mark.area && !mark.whole && !!mark.quote && !!mark.rects?.length && mark.textStart==null;
}
export function alignLegacy(layout,mark) {
  const {text,width,height}=layout;
  const [x,y,,h]=mark.rects[0];
  let best=null,score=Infinity;
  for(let pos=text.indexOf(mark.quote);pos>=0;pos=text.indexOf(mark.quote,pos+1)) {
    const rects=boxesFor(layout,pos,pos+mark.quote.length);
    if (!rects) continue;
    const [l,t,,rh]=rects[0];
    const dy=Math.abs((y+h/2)-(t+rh/2));
    if (dy>Math.max(rh,h)*.55) continue;
    const distance=Math.hypot((l-x)*width,dy*height*3);
    if (distance<score) {best=rects;score=distance}
  }
  return best || mark.rects;
}
