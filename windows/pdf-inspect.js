// Packaged beside reader.js. This module runs only in the sandboxed renderer.
import {getDocument, GlobalWorkerOptions} from './vendor/pdfjs/pdf.min.mjs';

const assets = new URL('./vendor/pdfjs/', import.meta.url).href;
GlobalWorkerOptions.workerSrc = assets + 'pdf.worker.min.mjs';

const idPart = /(?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z][a-z-]{0,23}(?:\.[a-z]{2})?\/\d{2}(?:0[1-9]|1[0-2])\d{3})(?:v[1-9]\d*)?/i;
const exactID = new RegExp('^(' + idPart.source + ')$', 'i');
const stampID = new RegExp('^arxiv:\\s*(' + idPart.source + ')\\b', 'im');
const clean = s => typeof s === 'string' ? s.replace(/[\s\0]+/g, ' ').trim() : '';
const heading = /^(abstract\b|摘\s*要)\s*[:：.‒–—-]?\s*/i;
const introduction = /^(?:[I1][.、 ]\s*)?(?:introduction\b|引言)/i;

function arxivID(value) {
  const bare = clean(value).replace(/^(?:https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*|(?:https?:\/\/doi\.org\/)?10\.48550\/arxiv\.)/i,'')
    .replace(/\.pdf$/i, '');
  return exactID.test(bare) ? bare.replace(/V(?=\d+$)/, 'v') : '';
}

// PDF.js can split one line into a name, superscripts and punctuation.
function firstPageLines(items) {
  const rows = [];
  let text = '', size = 0, remaining = 32_000;
  const flush = () => {
    const line = clean(text);
    if (line) rows.push({line, size});
    text = ''; size = 0;
  };
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    text += item.str.slice(0, remaining);
    remaining -= item.str.length;
    if (item.str.trim()) size = Math.max(size, item.height || 0);
    if (item.hasEOL) flush();
    if (remaining <= 0) break;
  }
  flush();
  return rows;
}

function guessHeader(rows) {
  const header = [];
  for (const row of rows) {
    if (heading.test(row.line) || introduction.test(row.line) || header.length === 35) break;
    if (row.line.length < 2 || /^(arxiv:|https?:\/\/|doi:|©|preprint\b|submitted\b)/i.test(row.line)) continue;
    header.push(row);
  }
  if (!header.length) return {};
  let first = 0;
  for (let i = 1; i < Math.min(header.length, 12); i++) {
    if (header[i].size > header[first].size) first = i;
  }
  const size = header[first].size;
  let end = first + 1;
  if (size > 0 && header.some(row => row.size < size * 0.92)) {
    while (end < Math.min(header.length, first + 4) && Math.abs(header[end].size - size) < size * 0.06) end++;
  }
  const title = header.slice(first, end).map(row => row.line).join(' ');
  const candidates = header.slice(end).map(row => row.line);
  const starred = candidates.filter(line => line.includes('∗') && !line.includes('@') && line.length < 100);
  const authors = (starred.length ? starred : candidates.slice(0, 1))
    .filter(line => !/@|\b(university|department|institute|received|published)\b/i.test(line))
    .map(line => clean(line.replace(/[∗*†‡]/g, ''))).join(', ');
  return {title, authors};
}

function summary(lines) {
  const start = lines.findIndex(line => heading.test(line));
  if (start >= 0) {
    const parts = [lines[start].replace(heading, '')];
    for (const line of lines.slice(start + 1)) {
      if (introduction.test(line) || /^(?:\d+[.、]\s+|keywords?\b|index terms\b|doi:|PACS\b|arxiv:|[∗*†‡]|关键词)/i.test(line)) break;
      parts.push(line);
    }
    return clean(parts.join('\n').replace(/-\n/g, '-')).slice(0, 5000);
  }
  // REVTeX commonly omits the Abstract heading. Only use prose after a clear affiliation.
  const end = lines.findIndex(line => introduction.test(line));
  if (end < 0) return '';
  const last = lines.slice(0, end).findLastIndex(line =>
    /@|\b(university|institute|department|laboratory|dated|china|USA|germany|japan|UK|france|italy|canada)\b/i.test(line));
  if (last < 0 || end - last < 4) return '';
  const paragraph = lines.slice(last + 1, end).join('\n');
  return /^[A-Z][\s\S]{198,4998}\.$/.test(paragraph) ? clean(paragraph.replace(/-\n(?=[a-z])/g, '')) : '';
}

function describe({info = {}, metadata}, rows, stem, requestedID) {
  const lines = rows.map(r => r.line);
  const text = lines.join('\n');
  const xmp = key => metadata?.get(key);
  const get = key => clean(info.Custom?.[key]);
  const stamp = arxivID(get('arXivID')) || arxivID(xmp('dc:identifier')) || arxivID(text.match(stampID)?.[1]);
  let arxiv = arxivID(requestedID);
  if (!arxiv || stamp.startsWith(arxiv + 'v')) arxiv = stamp || arxivID(stem);
  let year = '';
  if (arxiv) {
    const yy = Number(arxiv.split('/').at(-1).slice(0, 2));
    year = String((arxiv.includes('/') && yy >= 91 ? 1900 : 2000) + yy);
  } else {
    year = text.match(/(?:published|copyright|©|出版)[^\n]{0,40}?\b((?:19|20)\d{2})\b/i)?.[1]
      || clean(info.CreationDate).match(/^(?:D:)?((?:19|20)\d{2})/)?.[1] || '';
  }
  let title = clean(info.Title) || clean(xmp('dc:title'));
  if (title.length < 3 || /^(?:untitled|未命名|Microsoft Word\s*-|.*\.(?:pdf|docx?|tex|dvi)$)/i.test(title)) title = '';
  const creators = xmp('dc:creator');
  const authors = clean(info.Author) || (Array.isArray(creators) ? creators.map(clean).filter(Boolean).join(', ') : clean(creators));
  const guessed = title && authors ? {} : guessHeader(rows);
  const doi = text.match(/(?:doi\s*:?\s*|doi\.org\/)(10\.\d{4,9}\/[-._;()/:a-z0-9]+)/i)?.[1]
    || (get('DOI') || clean(xmp('prism:doi'))).match(/^(?:https?:\/\/doi\.org\/)?(10\.\d{4,9}\/\S+)$/i)?.[1] || '';
  return {
    title: (title || guessed.title || stem || '未命名文献').slice(0, 600),
    authors: (authors || guessed.authors || '').slice(0, 12_000),
    year, arxiv, doi: doi.replace(/[.;]+$/, ''),
    abstract: summary(lines) || clean(xmp('dc:description')).slice(0, 5000)
  };
}

async function cover(page) {
  const view = page.getViewport({scale: 1});
  const viewport = page.getViewport({scale: Math.min(300 / view.width, 416 / view.height)});
  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    await page.render({canvasContext: canvas.getContext('2d', {alpha:false}), viewport}).promise;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob?.type === 'image/jpeg' ? new Uint8Array(await blob.arrayBuffer()) : null;
  } finally { canvas.width = canvas.height = 0; }
}

export async function inspectPDF(bytes, filename, requestedID = '') {
  const name = clean(filename).split(/[\\/]/).at(-1) || '文献';
  if (bytes.byteLength > 200 * 1024 * 1024) throw new Error('单篇 PDF 不能超过 200 MiB。');
  const invalid = '「' + name + '」不是有效的 PDF。';
  if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error(invalid);
  // PDF.js transfers its input buffer to a worker; keep the caller's bytes usable for storage.
  const task = getDocument({
    data: new Uint8Array(bytes), cMapUrl: assets + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/',
    useWorkerFetch: false, isEvalSupported: false
  });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    // A bad font or missing text layer need not prevent importing a readable scan.
    const meta = await doc.getMetadata().catch(() => ({}));
    const text = await page.getTextContent().catch(() => ({items: []}));
    const details = describe(meta, firstPageLines(text.items), name.replace(/\.pdf$/i, ''), requestedID);
    return {...details, pages: doc.numPages, thumbnail: await cover(page).catch(() => null)};
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('「' + name + '」需要密码。请先解锁并另存副本。');
    throw new Error(invalid, {cause: error});
  } finally {
    await task.destroy();
  }
}
