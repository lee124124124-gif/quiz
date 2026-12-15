// 업로드한 문서에서 글 줄을 뽑아낸다. 모두 브라우저 안에서 처리하고 서버로 보내지 않는다.
// - PDF  : pdf.js
// - HWPX : 한글 2014 이후 기본 형식 (ZIP + XML)
// - DOCX : 워드 (ZIP + XML)
// - XLSX : 엑셀 첫 번째 시트
// - TXT / CSV
// 표는 한 행을 "칸<TAB>칸" 한 줄로 만들어서 parser.js가 표 형식으로 읽게 한다.

const loaded = new Map();
function loadScript(src) {
  if (loaded.has(src)) return loaded.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(src + ' 파일을 불러오지 못했어요'));
    document.head.append(s);
  });
  loaded.set(src, p);
  return p;
}

export async function extractLines(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  switch (ext) {
    case 'pdf':
      return pdfLines(file);
    case 'hwpx':
      return hwpxLines(file);
    case 'docx':
      return docxLines(file);
    case 'xlsx':
      return xlsxLines(file);
    case 'csv':
      return csvLines(file);
    case 'txt':
    case 'text':
    case 'md':
      return (await readText(file)).split(/\r?\n/);
    case 'hwp':
      throw new Error('HWP(예전 한글 형식)는 바로 읽을 수 없어요. 한글에서 [파일 → 다른 이름으로 저장]을 눌러 형식을 "HWPX" 또는 "PDF"로 바꿔 저장한 뒤 올려 주세요.');
    case 'doc':
      throw new Error('DOC(예전 워드 형식)는 바로 읽을 수 없어요. 워드에서 "DOCX" 형식으로 저장한 뒤 올려 주세요.');
    case 'xls':
      throw new Error('XLS(예전 엑셀 형식)는 바로 읽을 수 없어요. "XLSX"로 저장하거나, 표를 복사해 "텍스트 붙여넣기"에 붙여 넣어 주세요.');
    default:
      throw new Error('지원하지 않는 파일이에요. PDF, HWPX, DOCX, XLSX, TXT, CSV 파일을 올려 주세요.');
  }
}

async function readText(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let s;
  try {
    s = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // 메모장 예전 기본값(ANSI = EUC-KR/CP949)으로 저장된 파일
    s = new TextDecoder('euc-kr').decode(buf);
  }
  return s.replace(/^﻿/, '');
}

// ── CSV ────────────────────────────────────────────────
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

async function csvLines(file) {
  return parseCsv(await readText(file)).map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, ' ').trim()).join('\t'));
}

// ── PDF ────────────────────────────────────────────────
async function pdfLines(file) {
  await loadScript('vendor/pdf.min.js');
  const lib = window.pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await lib.getDocument({ data, cMapUrl: 'vendor/cmaps/', cMapPacked: true, isEvalSupported: false }).promise;
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let line = '';
    let lastY = null;
    let lastEnd = null;
    const push = () => {
      if (line.trim()) out.push(line.replace(/[ ]{2,}/g, ' '));
      line = '';
      lastY = null;
      lastEnd = null;
    };
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const [a, b, c, d, x, y] = it.transform;
      const fh = Math.hypot(c, d) || Math.hypot(a, b) || 10;
      if (lastY !== null && Math.abs(y - lastY) > fh * 0.55) push();
      if (it.str) {
        if (lastEnd !== null) {
          const gap = x - lastEnd;
          if (gap > fh * 1.1) line += '\t';
          else if (gap > fh * 0.22 && !line.endsWith(' ') && !it.str.startsWith(' ')) line += ' ';
        }
        line += it.str;
        lastY = y;
        lastEnd = x + (it.width || 0);
      }
      if (it.hasEOL) push();
    }
    push();
    page.cleanup();
  }
  await doc.destroy();
  if (!out.length) throw new Error('PDF에서 글자를 찾지 못했어요. 스캔한 그림 PDF는 읽을 수 없어요 (글자를 직접 입력하거나 한글/워드 파일을 올려 주세요).');
  return out;
}

// ── ZIP + XML 공통 ─────────────────────────────────────
async function openZip(file) {
  await loadScript('vendor/jszip.min.js');
  try {
    return await window.JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new Error('파일을 열 수 없어요. 암호가 걸려 있거나 손상된 파일일 수 있어요.');
  }
}

function xml(str) {
  const d = new DOMParser().parseFromString(str, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error('문서 내용을 읽지 못했어요.');
  return d;
}

function closest(node, name) {
  for (let n = node; n && n.nodeType === 1; n = n.parentNode) if (n.localName === name) return n;
  return null;
}

function byName(root, name) {
  return [...root.getElementsByTagNameNS('*', name)];
}

/** 한 문단의 글자 (안쪽 문단·표는 빼고) */
function paraText(p, cfg) {
  const acc = [];
  const rec = (node, inT) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        if (inT) acc.push(c.data);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const n = c.localName;
      if (cfg.skip.has(n) || n === cfg.P || n === cfg.TBL) continue;
      if (n === cfg.T) {
        rec(c, true);
        continue;
      }
      if (n === 'tab' || n === 'fwSpace' || n === 'nbSpace') acc.push(' ');
      else if (n === 'lineBreak' || n === 'br' || n === 'cr') acc.push('\n');
      else if (n === 'noBreakHyphen' || n === 'hyphen') acc.push('-');
      else rec(c, inT);
    }
  };
  rec(p, false);
  return acc.join('');
}

function rowLine(tr, tbl, cfg) {
  const cells = byName(tr, cfg.TC).filter((tc) => closest(tc.parentNode, cfg.TR) === tr);
  return cells
    .map((tc) => byName(tc, cfg.P).map((p) => paraText(p, cfg)).join(' ').replace(/[\t\n]+/g, ' ').trim())
    .join('\t');
}

/** 문서 순서대로 문단은 한 줄, 표는 행마다 한 줄 */
function walk(node, cfg, out) {
  for (const c of node.children) {
    const n = c.localName;
    if (cfg.skip.has(n)) continue;
    if (n === cfg.TBL) {
      for (const tr of byName(c, cfg.TR).filter((r) => closest(r.parentNode, cfg.TBL) === c)) {
        const l = rowLine(tr, c, cfg);
        if (l.replace(/\t/g, '').trim()) out.push(l);
      }
      continue;
    }
    if (n === cfg.P) {
      const prefix = cfg.numbering ? cfg.numbering(c) : '';
      const parts = paraText(c, cfg).split('\n');
      parts.forEach((t, i) => out.push((i === 0 ? prefix : '') + t));
      walk(c, cfg, out); // 글상자 등 문단 안의 문단/표
      continue;
    }
    walk(c, cfg, out);
  }
}

// ── HWPX ───────────────────────────────────────────────
async function hwpxLines(file) {
  const zip = await openZip(file);
  const sections = Object.keys(zip.files)
    .filter((f) => /^Contents\/section\d+\.xml$/i.test(f))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)[1]) - Number(b.match(/(\d+)\.xml$/i)[1]));
  if (!sections.length) throw new Error('HWPX 문서 안에서 본문을 찾지 못했어요.');

  // 자동 번호 문단(1. 2. 3. ...) 번호 만들어 주기
  const numberedPara = new Map();
  const header = zip.file('Contents/header.xml');
  if (header) {
    try {
      const hd = xml(await header.async('string'));
      for (const pp of byName(hd, 'paraPr')) {
        const hdg = [...pp.children].find((c) => c.localName === 'heading');
        if (hdg && hdg.getAttribute('type') === 'NUMBER' && (hdg.getAttribute('level') || '0') === '0')
          numberedPara.set(pp.getAttribute('id'), hdg.getAttribute('idRef') || '0');
      }
    } catch {
      /* 번호 정보 없이 진행 */
    }
  }
  const counters = new Map();
  const cfg = {
    P: 'p', T: 't', TBL: 'tbl', TR: 'tr', TC: 'tc',
    skip: new Set(['ctrl', 'secPr', 'linesegarray', 'pic', 'equation', 'ole', 'video']),
    numbering: (p) => {
      const ref = numberedPara.get(p.getAttribute('paraPrIDRef'));
      if (ref == null) return '';
      const n = (counters.get(ref) || 0) + 1;
      counters.set(ref, n);
      return `${n}. `;
    },
  };
  const out = [];
  for (const s of sections) walk(xml(await zip.file(s).async('string')).documentElement, cfg, out);
  return out;
}

// ── DOCX ───────────────────────────────────────────────
async function docxLines(file) {
  const zip = await openZip(file);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('워드 문서 안에서 본문을 찾지 못했어요.');
  const fmtOf = new Map();
  const numXml = zip.file('word/numbering.xml');
  if (numXml) {
    try {
      const nd = xml(await numXml.async('string'));
      const absFmt = new Map();
      for (const an of byName(nd, 'abstractNum')) {
        const lvl0 = [...an.children].find((c) => c.localName === 'lvl' && attr(c, 'ilvl') === '0');
        const fmt = lvl0 && [...lvl0.children].find((c) => c.localName === 'numFmt');
        absFmt.set(attr(an, 'abstractNumId'), fmt ? attr(fmt, 'val') : 'bullet');
      }
      for (const num of byName(nd, 'num')) {
        if (num.parentNode !== nd.documentElement) continue;
        const a = [...num.children].find((c) => c.localName === 'abstractNumId');
        fmtOf.set(attr(num, 'numId'), absFmt.get(a ? attr(a, 'val') : '') || 'bullet');
      }
    } catch {
      /* 번호 정보 없이 진행 */
    }
  }
  const counters = new Map();
  const cfg = {
    P: 'p', T: 't', TBL: 'tbl', TR: 'tr', TC: 'tc',
    skip: new Set(['pPr', 'rPr', 'sectPr', 'Fallback', 'del', 'moveFrom', 'instrText', 'delText', 'tblPr', 'tblGrid', 'trPr', 'tcPr']),
    numbering: (p) => {
      const pPr = [...p.children].find((c) => c.localName === 'pPr');
      const numPr = pPr && [...pPr.children].find((c) => c.localName === 'numPr');
      if (!numPr) return '';
      const ilvl = [...numPr.children].find((c) => c.localName === 'ilvl');
      const numId = [...numPr.children].find((c) => c.localName === 'numId');
      if ((ilvl ? attr(ilvl, 'val') : '0') !== '0' || !numId) return '';
      const id = attr(numId, 'val');
      const fmt = fmtOf.get(id) || 'decimal';
      if (id === '0' || fmt === 'bullet' || fmt === 'none') return '';
      const n = (counters.get(id) || 0) + 1;
      counters.set(id, n);
      return `${n}. `;
    },
  };
  const d = xml(await docFile.async('string'));
  const body = byName(d, 'body')[0] || d.documentElement;
  const out = [];
  walk(body, cfg, out);
  return out;
}

function attr(el, name) {
  // w:val 처럼 접두어가 붙은 속성도 찾는다
  if (el.hasAttribute(name)) return el.getAttribute(name);
  for (const a of el.attributes) if (a.localName === name) return a.value;
  return null;
}

// ── XLSX (첫 번째 시트) ─────────────────────────────────
async function xlsxLines(file) {
  const zip = await openZip(file);
  const shared = [];
  const ssf = zip.file('xl/sharedStrings.xml');
  if (ssf) {
    const sd = xml(await ssf.async('string'));
    for (const si of byName(sd, 'si')) shared.push(byName(si, 't').map((t) => t.textContent).join(''));
  }
  const sheets = Object.keys(zip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  if (!sheets.length) throw new Error('엑셀 시트를 찾지 못했어요.');
  const sd = xml(await zip.file(sheets[0]).async('string'));
  const out = [];
  for (const row of byName(sd, 'row')) {
    const cells = [];
    for (const c of [...row.children].filter((x) => x.localName === 'c')) {
      const ref = attr(c, 'r') || '';
      const letters = (ref.match(/^[A-Z]+/) || [''])[0];
      let col = cells.length;
      if (letters) {
        col = 0;
        for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64);
        col -= 1;
      }
      const t = attr(c, 't');
      const v = [...c.children].find((x) => x.localName === 'v');
      let val = '';
      if (t === 's' && v) val = shared[Number(v.textContent)] ?? '';
      else if (t === 'inlineStr') val = byName(c, 't').map((x) => x.textContent).join('');
      else if (v) val = v.textContent;
      while (cells.length < col) cells.push('');
      cells[col] = String(val).replace(/[\t\r\n]+/g, ' ').trim();
    }
    if (cells.some((x) => x)) out.push(cells.join('\t'));
  }
  return out;
}
