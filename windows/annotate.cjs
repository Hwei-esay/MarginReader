'use strict';
const {PDFDocument, PDFHexString, PDFString, EncryptedPDFError} = require('pdf-lib');

const inks = new Map([
  ['yellow', [255,220,74]], ['green', [112,217,145]],
  ['blue', [113,186,255]], ['pink', [255,147,183]]
]);

// Match PDF.js's visible box, including pages whose crop extends outside the media box.
function geometry(page) {
  const m = page.getMediaBox(), c = page.getCropBox();
  let left = Math.max(m.x,c.x), bottom = Math.max(m.y,c.y);
  let right = Math.min(m.x+m.width,c.x+c.width), top = Math.min(m.y+m.height,c.y+c.height);
  if (right <= left || top <= bottom) {
    left = m.x; bottom = m.y; right = m.x+m.width; top = m.y+m.height;
  }
  const w = right-left, h = top-bottom;
  if (![left, bottom, right, top].every(Number.isFinite) || w <= 0 || h <= 0) {
    throw new Error('PDF 页面没有可用的显示区域。');
  }
  const rotate = (page.getRotation().angle % 360 + 360) % 360;
  // Reader uses a rotated, top-left coordinate system. PDF annotations use absolute page space.
  function point(u,v) {
    switch (rotate) {
      case 90:  return [left+v*w, bottom+u*h];
      case 180: return [right-u*w, bottom+v*h];
      case 270: return [right-v*w, top-u*h];
      default:  return [left+u*w, top-v*h];
    }
  }
  const sideways = rotate === 90 || rotate === 270;
  return {rotate, point, width:sideways ? h : w, height:sideways ? w : h};
}

function quad(view, box, pageNo) {
  const invalid = () => new Error('第 ' + pageNo + ' 页的批注位置无效，请检查后重试。');
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) throw invalid();
  const [x,y,w,h] = box;
  const l = Math.max(0,x), t = Math.max(0,y), r = Math.min(1,x+w), b = Math.min(1,y+h);
  if (l >= r || t >= b) throw invalid();
  return [view.point(l,t),view.point(r,t),view.point(l,b),view.point(r,b)];
}

function bounds(points) {
  let l = Infinity, b = Infinity, r = -Infinity, t = -Infinity;
  for (const [x,y] of points) {
    l = Math.min(l,x); b = Math.min(b,y); r = Math.max(r,x); t = Math.max(t,y);
  }
  return [l,b,r,t];
}

function noteBox(view, index, pageNo) {
  const {width,height,rotate} = view;
  const step = Math.min(28,width,height), size = Math.min(24,step);
  const rows = Math.floor(height / step);
  const pad = (rotate === 90 || rotate === 180) ? Math.min(step,width-step) : 0;
  const x = width-pad-(Math.floor(index/rows)+1)*step, y = (index%rows+1)*step-size;
  if (x < 0) throw new Error('第 ' + pageNo + ' 页的页批注过多，无法排放。');
  return [x/width, y/height, size/width, size/height];
}

// The reader renders page canvases, without PDF.js's separate HTML annotation layer.
// Supply an icon stream so a saved sticky note also shows up when reopened there.
function noteAppearance(context, color, rotate) {
  const rgb = color.map(n=>n.toFixed(5)).join(' ');
  const upright = {90:[0,1,-1,0,24,0], 180:[-1,0,0,-1,24,24], 270:[0,-1,1,0,0,24]};
  const icon = context.flateStream([
    'q', rgb+' rg', '0.16 0.16 0.15 RG 1 w 1 j',
    '3 21 m 21 21 l 21 9 l 15 3 l 3 3 l h B',
    '15 3 m 15 9 l 21 9 l S', '7 16 m 17 16 l 7 12 m 14 12 l S', 'Q'
  ].join('\n'), {Type:'XObject', Subtype:'Form', BBox:[0,0,24,24], Matrix:upright[rotate], Resources:{}});
  return {N:context.register(icon)};
}

// Explicit multiply-mode appearance keeps multi-line highlights visible without covering text,
// including in PDF viewers that don't synthesize an appearance for rotated QuadPoints.
function highlightAppearance(context, boundsInPage, lines, rgb) {
  const [left,bottom,right,top] = boundsInPage;
  const commands = ['q /Ink gs', rgb.map(n => n.toFixed(5)).join(' ') + ' rg'];
  for (const line of lines) {
    const [l,b,r,t] = bounds(line);
    commands.push([l-left,b-bottom,r-l,t-b].map(n => n.toFixed(4)).join(' ') + ' re');
  }
  commands.push('f Q');
  const appearance = context.flateStream(commands.join('\n'), {
    Type:'XObject', Subtype:'Form', BBox:[0,0,right-left,top-bottom],
    Resources:{ExtGState:{Ink:{Type:'ExtGState',BM:'Multiply'}}}
  });
  return {N:context.register(appearance)};
}

async function annotatedPDF(bytes, marks) {
  if (!Array.isArray(marks)) throw new Error('批注列表无效。');
  let doc;
  try {
    doc = await PDFDocument.load(bytes, {updateMetadata:false});
  } catch (error) {
    if (error instanceof EncryptedPDFError) throw new Error('原始 PDF 已加密。请先解锁并另存副本。');
    throw new Error('无法打开原始 PDF。请检查文件是否完整。', {cause:error});
  }
  const context = doc.context, notes = new Map(), pages = doc.getPages();
  for (const mark of marks) {
    const n = mark?.page;
    if (!Number.isInteger(n) || n < 1 || n > pages.length) throw new Error('批注页码超出了原始 PDF 的范围。');
    const page = pages[n-1], view = geometry(page);
    const color = (inks.get(mark.color) || inks.get('yellow')).map(value => value/255);
    const add = (type, rect, options) => {
      const annotation = context.obj({
        Type:'Annot', Subtype:type, Rect:rect, P:page.ref, F:4, T:PDFHexString.fromText('Margin'),
        M:PDFString.fromDate(new Date()), C:color,
        Contents:mark.note ? PDFHexString.fromText(String(mark.note)) : undefined,
        ...options
      });
      page.node.addAnnot(context.register(annotation));
    };
    if (mark.whole) {
      const index = notes.get(n) || 0;
      const box = noteBox(view, index, n);
      notes.set(n, index+1);
      add('Text', bounds(quad(view, box, n)), {Name:'Note', Open:false, AP:noteAppearance(context,color,view.rotate)});
      continue;
    }
    if (!Array.isArray(mark.rects) || !mark.rects.length) throw new Error('第 ' + n + ' 页的批注位置无效。');
    const lines = mark.rects.map(box => quad(view, box, n));
    if (mark.area) {
      for (const line of lines) add('Square', bounds(line), {C:color.map(v=>v*0.77), BS:{W:1.5,S:'S'}});
    } else {
      const points = lines.flat(), rect = bounds(points), ink = color.map(v=>0.36+0.64*v);
      add('Highlight', rect, {C:ink, QuadPoints:points.flat(), AP:highlightAppearance(context,rect,lines,ink)});
    }
  }
  try {
    return await doc.save({updateFieldAppearances:false});
  } catch (error) {
    throw new Error('无法生成带批注的 PDF 副本。', {cause:error});
  }
}

module.exports = {annotatedPDF};
