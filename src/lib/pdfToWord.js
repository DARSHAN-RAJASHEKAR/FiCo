// Converts a PDF to an editable Word document, entirely in the browser.
//
// A PDF has no paragraphs, tables or columns: only pieces of text at fixed
// positions, plus lines and pictures. This file works the structure back out:
//   1. readPage       collects text, ruled lines and picture areas of a page
//   2. layoutPage     groups them into columns, tables, lists and paragraphs
//   3. pdfToWord      turns the pages into Word sections (see docxWriter.js)
//
// Coordinates are in points, measured from the top-left corner of the page.
// "Row" means everything on one baseline; a "segment" is a stretch of a row
// without a wide gap in it.

import * as pdfjsLib from 'pdfjs-dist';
import { writeDocx } from './docxWriter.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.mjs',
  import.meta.url
).toString();

const { OPS, Util, AnnotationMode } = pdfjsLib;

const sum    = (list, fn) => list.reduce((s, x) => s + fn(x), 0);
const minOf  = (list, fn) => list.reduce((m, x) => Math.min(m, fn(x)), Infinity);
const maxOf  = (list, fn) => list.reduce((m, x) => Math.max(m, fn(x)), -Infinity);
const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const clamp  = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/* ─── Fonts ─────────────────────────────────────────────────────────────── */

// Fonts most computers lack, mapped to one with (nearly) the same letter widths.
const FONT_SUBSTITUTES = [
  [/^(arial|helvetica|liberation ?sans|nimbus ?san|arimo)(?!.*narrow)/i, 'Arial'],
  [/^(times|liberation ?serif|nimbus ?rom|tinos)/i, 'Times New Roman'],
  [/^(courier|liberation ?mono|nimbus ?mon|cousine|cmtt|lmmono)/i, 'Courier New'],
  [/^carlito/i, 'Calibri'],
  [/^(caladea|cm[a-z]+\d|lm[a-z]+\d|sf[a-z]+\d{4})/i, 'Cambria'],
];
const GENERIC_FONTS = { serif: 'Times New Roman', monospace: 'Courier New' };

// Height of a single-spaced line, as a multiple of the font size.
const LINE_HEIGHT = { Calibri: 1.22, Verdana: 1.215, Georgia: 1.136, 'Courier New': 1.133, Arial: 1.15, 'Times New Roman': 1.15 };
const lineHeight = font => LINE_HEIGHT[font] || 1.17;

function describeFont(font, generic) {
  const raw = (font?.name || '').replace(/^[A-Z]{6}\+/, '');
  const bold = !!(font?.bold || font?.black) || /bold|black|heavy|demi|-medi|-bd|-blk|-hv|cmbx/i.test(raw);
  const italic = !!font?.italic || /ital|obli|slanted|cmti|cmsl|-(bold|bd|blk|hv)?it$/i.test(raw);
  let family = FONT_SUBSTITUTES.find(([pattern]) => pattern.test(raw))?.[1];
  if (!family) {
    family = raw
      .split(/[-,]/)[0]
      .replace(/(PS)?MT$|PS$/, '')
      .replace(/(Bold|Italic|Regular|Oblique|Light|Medium|Semi)+$/, '')
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim();
    // Made-up names such as "F1" or "g_d0_f3" mean nothing to Word.
    if (!/^[A-Z][A-Za-z ]{2,}/.test(family)) family = GENERIC_FONTS[generic] || 'Arial';
  }
  return { family, bold, italic };
}

function loadFont(pdfPage, name) {
  return new Promise(resolve => {
    setTimeout(() => resolve(null), 2000); // a broken font may never arrive
    pdfPage.commonObjs.get(name, resolve);
  });
}

/* ─── Step 1: read a page ───────────────────────────────────────────────── */

function boxOf(points) {
  return {
    x: minOf(points, p => p[0]), y: minOf(points, p => p[1]),
    right: maxOf(points, p => p[0]), bottom: maxOf(points, p => p[1]),
  };
}

const contains = (box, x, y) => x >= box.x && x <= box.right && y >= box.y && y <= box.bottom;

// A box with rounded corners: mostly straight, level sides.
function isRoundedBox({ points, lines }) {
  const box = boxOf(points);
  const level = lines.filter(([a, b]) => Math.abs(a[0] - b[0]) < 0.6 || Math.abs(a[1] - b[1]) < 0.6);
  const length = sum(level, ([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]));
  return level.length === lines.length && length > 0.8 * (box.right - box.x + box.bottom - box.y);
}

function readPath([ops, coords], ctm) {
  const subpaths = [];
  let current = null;
  let j = 0;
  const at = i => Util.applyTransform([coords[i], coords[i + 1]], ctm);
  const start = p => { current = { points: [p], lines: [], curved: false }; subpaths.push(current); };
  const lineTo = p => { current.lines.push([current.points.at(-1), p]); current.points.push(p); };

  for (const op of ops) {
    if (op === OPS.rectangle) {
      const [x, y, w, h] = coords.slice(j, j + 4);
      const corner = (a, b) => Util.applyTransform([a, b], ctm);
      start(corner(x, y));
      lineTo(corner(x + w, y)); lineTo(corner(x + w, y + h)); lineTo(corner(x, y + h)); lineTo(corner(x, y));
      j += 4;
    } else if (op === OPS.moveTo) {
      start(at(j)); j += 2;
    } else if (op === OPS.lineTo) {
      if (current) lineTo(at(j)); else start(at(j));
      j += 2;
    } else if (op === OPS.closePath) {
      if (current) lineTo(current.points[0]);
    } else { // curveTo, curveTo2, curveTo3
      const size = op === OPS.curveTo ? 6 : 4;
      if (!current) start(at(j));
      for (let i = 0; i < size; i += 2) current.points.push(at(j + i));
      current.curved = true;
      j += size;
    }
  }
  return subpaths.map(s => ({
    ...s,
    box: boxOf(s.points),
    isRoundedBox: s.curved && isRoundedBox(s),
    straight: !s.curved && s.lines.every(([a, b]) => Math.abs(a[0] - b[0]) < 0.6 || Math.abs(a[1] - b[1]) < 0.6),
  }));
}

// Walks the page's drawing instructions, following every change of
// coordinates, and notes where lines, shapes and pictures end up.
function readDrawing({ fnArray, argsArray }, viewport) {
  const rules = [];     // straight lines: { vertical, pos, from, to }
  const shapes = [];    // areas covered by curved or slanted drawing
  const pictures = [];  // areas covered by images
  const dots = [];      // small round or square marks, possibly list bullets
  const stack = [];
  const groups = [];
  let ctm = viewport.transform;
  let path = null;
  let hiddenMode = false;
  let hidden = 0;
  let shown = 0;

  const pop = () => { ctm = stack.pop() || ctm; };
  const addPicture = matrix => {
    pictures.push(boxOf([[0, 0], [1, 0], [0, 1], [1, 1]].map(p => Util.applyTransform(p, matrix))));
  };
  const addRule = (a, b) => {
    const vertical = Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]);
    const [along, across] = vertical ? [1, 0] : [0, 1];
    const from = Math.min(a[along], b[along]);
    const to = Math.max(a[along], b[along]);
    if (to - from > 4) rules.push({ vertical, pos: (a[across] + b[across]) / 2, from, to });
  };
  const isDot = ({ x, y, right, bottom }) =>
    right - x > 1.5 && right - x < 8 && Math.abs((right - x) - (bottom - y)) < 1.5;
  const paint = stroked => {
    if (!path || groups.some(Boolean)) return;
    const outline = boxOf(path.flatMap(p => p.points));
    if (isDot(outline) && path.every(p => p.curved || p.straight)) dots.push(outline);
    const nested = path.length > 1 && path.some(p => path.some(q => p !== q &&
      contains(p.box, q.box.x, q.box.y) && contains(p.box, q.box.right, q.box.bottom)));
    for (const p of path) {
      const { box } = p;
      if (p.isRoundedBox) continue;
      if (!p.straight) { shapes.push({ ...box, detail: p.points.length }); continue; }
      const w = box.right - box.x;
      const h = box.bottom - box.y;
      // Many programs draw a border as a very thin filled box, or as a
      // filled box with a slightly smaller hole in it.
      if (Math.min(w, h) < 2.5) {
        const mid = w > h ? (box.y + box.bottom) / 2 : (box.x + box.right) / 2;
        addRule(w > h ? [box.x, mid] : [mid, box.y], w > h ? [box.right, mid] : [mid, box.bottom]);
      } else if (stroked || nested) {
        p.lines.forEach(([a, b]) => addRule(a, b));
      }
    }
  };

  for (let i = 0; i < fnArray.length; i++) {
    const args = argsArray[i];
    switch (fnArray[i]) {
      case OPS.save: stack.push(ctm); break;
      case OPS.restore: pop(); break;
      case OPS.transform: ctm = Util.transform(ctm, args); break;
      case OPS.paintFormXObjectBegin:
        stack.push(ctm);
        if (args[0]) ctm = Util.transform(ctm, args[0]);
        break;
      case OPS.paintFormXObjectEnd: pop(); break;
      case OPS.beginGroup: stack.push(ctm); groups.push(!!args[0].smask); break; // masks are not visible themselves
      case OPS.endGroup: pop(); groups.pop(); break;
      case OPS.constructPath: path = readPath(args, ctm); break;
      case OPS.stroke: case OPS.closeStroke: case OPS.fillStroke:
      case OPS.eoFillStroke: case OPS.closeFillStroke: case OPS.closeEOFillStroke:
        paint(true); path = null; break;
      case OPS.fill: case OPS.eoFill: paint(false); path = null; break;
      case OPS.endPath: path = null; break;
      case OPS.setTextRenderingMode: hiddenMode = args[0] === 3; break;
      case OPS.showText: if (hiddenMode) hidden++; else shown++; break;
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject:
        if (!groups.some(Boolean)) addPicture(ctm);
        break;
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, at] = args;
        for (let k = 0; k < at.length; k += 2) addPicture(Util.transform(ctm, [sx, 0, 0, sy, at[k], at[k + 1]]));
        break;
      }
      case OPS.paintImageMaskXObjectRepeat: {
        const [, a, b, c, d, at] = args;
        for (let k = 0; k < at.length; k += 2) addPicture(Util.transform(ctm, [a, b, c, d, at[k], at[k + 1]]));
        break;
      }
      case OPS.paintImageMaskXObjectGroup: args[0].forEach(m => addPicture(Util.transform(ctm, m.transform))); break;
      case OPS.paintInlineImageXObjectGroup: args[1].forEach(m => addPicture(Util.transform(ctm, m.transform))); break;
    }
  }
  return { rules, shapes, dots, pictures, isOcr: hidden > shown };
}

// Joins picture and shape areas that touch into whole figures. Straight lines
// only count when they touch a shape, like the axes of a chart.
function findFigures({ shapes, pictures, rules }, width, height, minSize = 12) {
  const figures = [];
  const lines = !shapes.length || rules.length > 3000 ? [] : rules.map(r => r.vertical
    ? { x: r.pos, right: r.pos, y: r.from, bottom: r.to }
    : { x: r.from, right: r.to, y: r.pos, bottom: r.pos });
  const parts = [
    ...pictures.map(b => ({ ...b, shapes: 0, detail: 0, solid: true })),
    ...shapes.map(b => ({ ...b, shapes: 1, solid: true })),
    ...lines.map(b => ({ ...b, shapes: 0, detail: 0, solid: false })),
  ].map(b => ({ ...b, x: Math.max(0, b.x), y: Math.max(0, b.y), right: Math.min(width, b.right), bottom: Math.min(height, b.bottom) }))
    .filter(b => b.right >= b.x && b.bottom >= b.y);

  for (let part of parts) {
    for (let i = figures.length - 1; i >= 0; i--) {
      const f = figures[i];
      if (f.x > part.right + 4 || part.x > f.right + 4 || f.y > part.bottom + 4 || part.y > f.bottom + 4) continue;
      part = {
        x: Math.min(f.x, part.x), y: Math.min(f.y, part.y),
        right: Math.max(f.right, part.right), bottom: Math.max(f.bottom, part.bottom),
        shapes: f.shapes + part.shapes,
        detail: f.detail + part.detail,
        solid: f.solid || part.solid,
      };
      figures.splice(i, 1);
      i = figures.length; // the area grew, so it may touch others now
    }
    figures.push(part);
  }
  return figures.filter(f => f.solid && f.right - f.x >= minSize && f.bottom - f.y >= minSize);
}

// The area covered by text that runs up or down the page.
function turnedBox({ x, y, right, size, angle }) {
  const long = right - x;
  return angle < 0
    ? { x: x - size, right: x + size * 0.3, y: y - long, bottom: y }
    : { x: x - size * 0.3, right: x + size, y, bottom: y + long };
}

// Tick labels and axis titles sit just outside a chart. Grows the chart's area
// over short, small texts next to it, so they stay part of the picture.
function absorbLabels(figure, items) {
  const bodySize = median(items.map(i => i.size));
  const isLabel = i => i.angle !== 0 || (i.size < bodySize * 0.95 && i.str.length < 25);
  for (let round = 0; round < 3; round++) {
    for (const i of items) {
      if (!isLabel(i)) continue;
      const box = Math.abs(i.angle) > 45 ? turnedBox(i) : { x: i.x, right: i.right, y: i.y - i.size, bottom: i.y + i.size * 0.3 };
      const reach = i.size;
      if (box.x > figure.right + reach || box.right < figure.x - reach || box.y > figure.bottom + reach || box.bottom < figure.y - reach) continue;
      figure.x = Math.min(figure.x, box.x); figure.right = Math.max(figure.right, box.right);
      figure.y = Math.min(figure.y, box.y); figure.bottom = Math.max(figure.bottom, box.bottom);
    }
  }
}

// List bullets are often drawn as little shapes instead of typed.
function addDrawnBullets(items, dots, rules) {
  for (const dot of dots) {
    // Touching a line: part of a drawing, not a bullet.
    if (rules.some(r => {
      const [x, right, y, bottom] = r.vertical ? [r.pos, r.pos, r.from, r.to] : [r.from, r.to, r.pos, r.pos];
      return right - x + bottom - y > 8 && x < dot.right + 2 && right > dot.x - 2 && y < dot.bottom + 2 && bottom > dot.y - 2;
    })) continue;
    const midY = (dot.y + dot.bottom) / 2;
    const sameLine = items.filter(i => i.angle === 0 && Math.abs(i.y - i.size * 0.3 - midY) < i.size * 0.3);
    const next = sameLine.filter(i => i.x > dot.right).sort((a, b) => a.x - b.x)[0];
    if (!next || next.x - dot.right > next.size * 2 || sameLine.some(i => i.x < dot.x && i.right > dot.x - 12)) continue;
    items.push({ ...next, str: '•', x: dot.x, right: dot.right, spaceAfter: true, rtl: false });
  }
}

// LaTeX files often store "ü" as a loose "¨" followed by "u".
const ACCENTS = { '¨': '\u0308', '´': '\u0301', 'ˆ': '\u0302', '˜': '\u0303', 'ˇ': '\u030c' };
function joinAccents(text) {
  return text.replace(/([¨´ˆ˜ˇ]) ?(\p{L})/gu, (whole, accent, letter) => {
    const joined = (letter + ACCENTS[accent]).normalize('NFC');
    return joined.length === 1 ? joined : whole;
  });
}

async function readText(pdfPage, viewport) {
  const [content, annotations] = await Promise.all([pdfPage.getTextContent(), pdfPage.getAnnotations()]);
  const fonts = {};
  for (const name of new Set(content.items.map(i => i.fontName))) {
    fonts[name] = describeFont(await loadFont(pdfPage, name), content.styles[name]?.fontFamily);
  }

  const items = [];
  for (const item of content.items) {
    if (!item.str.trim()) {
      if (item.str && items.length) items.at(-1).spaceAfter = true;
      continue;
    }
    const m = Util.transform(viewport.transform, item.transform);
    const font = fonts[item.fontName];
    items.push({
      // Some PDFs store everyday Chinese characters as look-alike "radicals".
      str: joinAccents(item.str.replace(/[\u2f00-\u2fdf]/g, c => c.normalize('NFKC'))),
      x: m[4], y: m[5], right: m[4] + item.width,
      size: Math.hypot(m[2], m[3]) || 10,
      angle: Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI),
      rtl: item.dir === 'rtl',
      ...font,
    });
  }

  // What people typed into a form is stored apart from the page text.
  for (const a of annotations) {
    if (a.subtype !== 'Widget' || a.hidden) continue;
    const isTicked = a.checkBox && a.fieldValue && a.fieldValue !== 'Off' && a.fieldValue === a.exportValue;
    const value = isTicked ? 'X' : a.checkBox || a.radioButton || a.pushButton || a.fieldType === 'Sig' ? '' : [a.fieldValue ?? ''].flat().join(', ');
    if (!String(value).trim()) continue;
    const [x0, y0, x1, y1] = viewport.convertToViewportRectangle(a.rect);
    const lines = String(value).split(/\r\n?|\n/);
    const box = { x: Math.min(x0, x1), y: Math.min(y0, y1), h: Math.abs(y1 - y0) };
    const size = Math.min(12, a.defaultAppearanceData?.fontSize || Math.max(6, box.h * 0.65 / lines.length));
    const top = lines.length > 1 ? box.y + size : box.y + box.h / 2 + size * 0.35;
    lines.forEach((str, i) => str.trim() && items.push({
      str, x: box.x + 2, y: top + i * size * 1.2, right: box.x + 2 + str.length * size * 0.5,
      size, angle: 0, family: 'Arial', bold: false, italic: false,
    }));
  }
  return items;
}

async function renderPage(pdfPage, viewport, { withText }) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!withText) ctx.fillText = ctx.strokeText = () => {};
  await pdfPage.render({
    canvasContext: ctx,
    viewport,
    annotationMode: withText ? AnnotationMode.ENABLE : AnnotationMode.DISABLE,
  }).promise;
  return canvas;
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(
  b => b ? resolve(b) : reject(new Error('a page is too large for your browser')), type, quality));

// PNG keeps logos and charts crisp; JPEG keeps photos small.
async function encodePicture(canvas) {
  const [png, jpg] = await Promise.all([toBlob(canvas, 'image/png'), toBlob(canvas, 'image/jpeg', 0.92)]);
  const pick = png.size <= jpg.size * 1.5 ? png : jpg;
  return { data: await pick.arrayBuffer(), ext: pick === png ? 'png' : 'jpg' };
}

async function cropPicture(source, { x, y, right, bottom }, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((right - x) * scale);
  canvas.height = Math.ceil((bottom - y) * scale);
  canvas.getContext('2d').drawImage(source, -x * scale, -y * scale);
  return { type: 'image', ...await encodePicture(canvas), x, right, width: right - x, height: bottom - y, top: y, bottom };
}

// About 200 dpi, less for poster-sized pages.
const pictureScale = ({ width, height }) => Math.min(200 / 72, 4000 / Math.max(width, height));

async function pageAsPicture(pdfPage, rotation) {
  const size = pdfPage.getViewport({ scale: 1, rotation });
  const canvas = await renderPage(pdfPage, pdfPage.getViewport({ scale: pictureScale(size), rotation }), { withText: true });
  const picture = await encodePicture(canvas);
  return { type: 'image', ...picture, width: size.width, height: size.height, at: { x: 0, y: 0 }, wrap: 'behind', top: 0, bottom: 0 };
}

async function readPage(pdfPage, rotation = pdfPage.rotate) {
  const viewport = pdfPage.getViewport({ scale: 1, rotation });
  const { width, height } = viewport;
  // First, because this is also what makes pdf.js load the page's fonts.
  const operators = await pdfPage.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
  let items = await readText(pdfPage, viewport);

  // A sideways table on an upright page: turn the page so it reads normally.
  const chars = sum(items, i => i.str.length);
  if (rotation === pdfPage.rotate) {
    for (const angle of [90, -90]) {
      if (sum(items.filter(i => i.angle === angle), i => i.str.length) > chars * 0.6) {
        return readPage(pdfPage, (rotation - angle + 360) % 360);
      }
    }
  }

  const drawing = readDrawing(operators, viewport);
  const isBackdrop = b => (b.right - b.x) * (b.bottom - b.y) > width * height * 0.8;
  const isScan = chars < 100 && drawing.pictures.some(isBackdrop);
  const hasContent = chars || drawing.rules.length || drawing.shapes.length || drawing.pictures.length;
  if (hasContent && (!chars || isScan)) {
    return { width, height, picture: await pageAsPicture(pdfPage, rotation) };
  }

  // Page-sized pictures are backgrounds, or the scan behind recognised text.
  drawing.pictures = drawing.isOcr ? [] : drawing.pictures.filter(b => !isBackdrop(b));
  drawing.shapes = drawing.shapes.filter(b => !isBackdrop(b));

  const figures = [];
  let plain = null;
  let full = null;
  for (const f of findFigures(drawing, width, height)) {
    const inside = items.filter(i => contains(f, (i.x + i.right) / 2, i.y - i.size * 0.3));
    // A detailed drawing is a chart or diagram: its labels belong to the
    // picture. One or two simple shapes around text are just decoration.
    const isChart = inside.length && (f.shapes >= 3 || f.detail > 40) && sum(inside, i => i.str.length) < 400;
    if (f.shapes && !isChart && inside.length) continue;
    if (isChart) {
      absorbLabels(f, items);
      items = items.filter(i => !contains(f, (i.x + i.right) / 2, i.y - i.size * 0.3) && !(i.angle && contains(f, i.x, i.y)));
    }

    const scale = pictureScale(viewport);
    const big = pdfPage.getViewport({ scale, rotation });
    const source = isChart
      ? full ||= await renderPage(pdfPage, big, { withText: true })
      : plain ||= await renderPage(pdfPage, big, { withText: false });
    figures.push(await cropPicture(source, f, scale));
  }

  // Text running up or down the margin has no simple equivalent in Word, so it
  // stays where it is as a small picture.
  const sideways = items.filter(i => Math.abs(Math.abs(i.angle) - 90) <= 10).map(i => ({ ...turnedBox(i), item: i }));
  for (const f of findFigures({ pictures: sideways, shapes: [], rules: [] }, width, height, 4)) {
    full ||= await renderPage(pdfPage, pdfPage.getViewport({ scale: pictureScale(viewport), rotation }), { withText: true });
    figures.push({ ...await cropPicture(full, f, pictureScale(viewport)), at: { x: f.x, y: f.y }, wrap: 'none' });
  }
  items = items.filter(i => !sideways.some(s => s.item === i));

  addDrawnBullets(items, drawing.dots.filter(d => !figures.some(f => contains({ ...f, y: f.top }, d.x, d.y))), drawing.rules);

  return {
    width, height, rules: drawing.rules, figures,
    items: items.filter(i => Math.abs(i.angle) <= 10),
    turned: items.filter(i => Math.abs(i.angle) > 10),
  };
}

/* ─── Step 2: rows and segments ─────────────────────────────────────────── */

const BULLET = /^[•◦▪▫■□●○‣⁃∙·➢➤✓✔\uf0b7\uf0a7\uf0d8\uf076\uf0fc]$/u;
const DASH   = /^[-–—*]$/;
const NUMBER = /^(\[\d{1,3}\]|\(?(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)]|\d{1,2}(\.\d{1,2}){1,3}\.?)$/;
const isMarker = text => BULLET.test(text) || DASH.test(text) || NUMBER.test(text);

function makeSegment(items) {
  const main = items.reduce((a, b) => b.size > a.size ? b : a);
  return {
    items, x: minOf(items, i => i.x), right: maxOf(items, i => i.right), y: main.y, size: main.size,
    text: items.map(i => i.str + (i.spaceAfter ? ' ' : '')).join('').trim(),
  };
}

function makeRow(segs) {
  return { segs, y: segs[0].y, size: maxOf(segs, s => s.size), top: minOf(segs, s => s.y - s.size * 0.8), bottom: maxOf(segs, s => s.y + s.size * 0.2) };
}

// Moves superscripts and subscripts onto the line of the text they touch.
function settleScripts(items) {
  for (const small of items) {
    const host = items.find(i => small.size < i.size * 0.85 &&
      Math.abs(i.y - small.y) > i.size * 0.08 && Math.abs(i.y - small.y) < i.size * 0.6 &&
      small.x - i.right < i.size * 0.4 && i.x - small.right < i.size * 0.4);
    if (!host) continue;
    small.vert = small.y < host.y ? 'superscript' : 'subscript';
    small.size = host.size;
    small.y = host.y;
  }
}

function toRows(items, rules = []) {
  settleScripts(items);
  const lines = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.findLast(l => Math.abs(l.y - item.y) <= 0.35 * Math.min(l.size, item.size));
    if (line) { line.items.push(item); if (item.size > line.size) { line.size = item.size; line.y = item.y; } }
    else lines.push({ y: item.y, size: item.size, items: [item] });
  }

  const vertical = rules.filter(r => r.vertical);
  return lines.sort((a, b) => a.y - b.y).map(line => {
    const sorted = line.items.sort((a, b) => a.x - b.x);
    const groups = [[sorted[0]]];
    for (const item of sorted.slice(1)) {
      const prev = groups.at(-1).at(-1);
      const gap = item.x - prev.right;
      const divided = vertical.some(r => r.pos > prev.right - 1 && r.pos < item.x + 1 && r.from < line.y && r.to > line.y - line.size * 0.5);
      if (gap > line.size * 1.5 || divided) groups.push([item]);
      else groups.at(-1).push(item);
    }
    // "•" or "1." and the text after it belong together.
    const first = groups[0].map(i => i.str).join('').trim();
    if (groups.length > 1 && groups[1][0].x - groups[0].at(-1).right < 40 &&
        (BULLET.test(first) || (groups.length === 2 && isMarker(first)))) {
      groups.splice(0, 2, [...groups[0], ...groups[1]]);
    }
    return makeRow(groups.map(makeSegment));
  });
}

const objectRow = block => ({
  block, y: block.bottom, size: 0, top: block.top, bottom: block.bottom,
  segs: [{ items: [], x: block.x, right: block.right, y: block.bottom, size: 0, text: '' }],
});

/* ─── Paragraphs ────────────────────────────────────────────────────────── */

const DOTTED_LINE = /\s*(?:\.\s?){6,}\s*/;
const LATIN_WORD = /\p{Ll}-$/u;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

function rowInfo(row) {
  const items = row.segs.flatMap(s => s.items);
  const text = row.segs.map(s => s.text).join(' ');
  const markerItem = items[0];
  const marker = text.match(/^\S+/)?.[0] || '';
  const rest = text.slice(marker.length).trim();
  let list = null;
  if (rest && isMarker(marker) && row.segs.length === 1) {
    // Where the text after the marker starts.
    const next = items.find((i, k) => k > 0 && !marker.startsWith(i.str.trim()));
    const own = markerItem.str.trim() === marker && next;
    const perChar = (markerItem.right - markerItem.x) / markerItem.str.length;
    list = { marker, certain: BULLET.test(marker), bullet: BULLET.test(marker) || DASH.test(marker), textX: own ? next.x : markerItem.x + perChar * (marker.length + 1) };
  }
  const firstWord = (items[0].str.trim().split(/\s+/)[0].length / items[0].str.length) * (items[0].right - items[0].x);
  return {
    row, items, list, firstWord, y: row.y, size: row.size,
    x: minOf(row.segs, s => s.x), right: maxOf(row.segs, s => s.right),
    bold: items.every(i => i.bold), split: row.segs.length > 1,
    rtl: sum(items, i => i.rtl ? i.str.length : 0) > text.length / 2,
  };
}

function continues(lines, next, wrapAt) {
  const prev = lines.at(-1);
  const gap = next.y - prev.y;
  const em = next.size;
  if (prev.split || next.split || prev.bold !== next.bold || prev.rtl !== next.rtl) return false;
  if (Math.abs(prev.size - next.size) > em * 0.08) return false;
  if (gap > em * 1.9 || (lines.length > 1 && gap > (prev.y - lines.at(-2).y) * 1.2)) return false;
  // If the next word would have fitted on the line above, the break was deliberate.
  if (!next.rtl && prev.right + em * 0.25 + next.firstWord < wrapAt - em * 0.5) return false;
  // "Y. Bengio" at the start of a wrapped line is a name, not list item Y.
  if (next.list && (next.list.certain || (lines[0].list && Math.abs(next.x - lines[0].x) < em * 0.6))) return false;
  const centred = Math.abs((prev.x + prev.right) - (next.x + next.right)) < em;
  if (centred || next.rtl) return true;
  if (lines.length > 1) return Math.abs(next.x - prev.x) < em * 0.8;
  if (prev.list) return next.x < prev.list.textX + em && next.x > prev.x - em * 0.5;
  return next.x < prev.x + em * 0.8 && next.x > prev.x - em * 5;
}

function sameFormat(a, b) {
  return !a.tab && !b.tab && a.font === b.font && a.size === b.size && a.bold === b.bold && a.italic === b.italic && a.vert === b.vert && a.rtl === b.rtl;
}

function buildParagraph(lines, region, doc) {
  const { left, right } = region;
  const width = right - left;
  const first = lines[0];
  const size = median(lines.map(l => l.size));
  const runs = [];
  const tabs = [];
  const push = run => {
    if (runs.length && sameFormat(runs.at(-1), run)) runs.at(-1).text += run.text;
    else runs.push(run);
  };
  const lastText = () => runs.at(-1)?.text ?? '';

  lines.forEach((line, li) => {
    const row = line.row;
    row.segs.forEach((seg, si) => {
      if (si > 0) {
        const atRight = si === row.segs.length - 1 && seg.right > right - 6;
        tabs.push(atRight ? { align: 'right', at: width } : { align: 'left', at: seg.x - left });
        runs.push({ tab: true });
      }
      const items = line.rtl ? [...seg.items].sort((a, b) => b.x - a.x) : seg.items;
      items.forEach((item, ii) => {
        const run = {
          text: item.str, font: item.family, size: Math.round(item.size * 2) / 2,
          bold: item.bold, italic: item.italic, vert: item.vert, rtl: item.rtl || undefined,
        };
        const before = lastText();
        if (ii > 0) {
          const prev = items[ii - 1];
          const gap = line.rtl ? prev.x - item.right : item.x - prev.right;
          if ((prev.spaceAfter || gap > item.size * 0.18) && !/\s$/.test(before) && !/^\s/.test(run.text)) run.text = ' ' + run.text;
        } else if (li > 0 && si === 0) {
          if (/\u00ad$/.test(before) || (doc.hyphenated && LATIN_WORD.test(before) && /^\p{Ll}/u.test(run.text))) {
            runs.at(-1).text = before.slice(0, -1);
          } else if (!/[\s-]$/.test(before) && !(CJK.test(before.at(-1)) && CJK.test(run.text[0]))) {
            run.text = ' ' + run.text;
          }
        }
        push(run);
      });
    });
  });

  const p = { type: 'p', runs, tabs, size, rtl: first.rtl };

  // Page numbers in a table of contents: "Chapter 1 ........ 5"
  const dotted = runs.findIndex(r => !r.tab && DOTTED_LINE.test(r.text));
  const [title, page, more] = dotted >= 0 ? runs[dotted].text.split(DOTTED_LINE) : [];
  if (dotted >= 0 && more === undefined) {
    const after = runs.slice(dotted + 1).filter(r => !r.tab);
    if (after[0] && !page) after[0].text = after[0].text.trimStart();
    runs.splice(dotted, Infinity, { ...runs[dotted], text: title }, { tab: true }, { ...runs[dotted], text: page }, ...after);
    p.tabs = [{ align: 'right', at: width, leader: 'dot' }];
  }

  // Alignment and indents
  const rest = lines.slice(1);
  const bodyX = rest.length ? minOf(rest, l => l.x) : first.x;
  const slack = width * 0.02 + 2;
  const centred = l => Math.abs((l.x + l.right) / 2 - (left + right) / 2) < slack;
  const flushRight = l => l.right > right - 2.5;
  if (first.list) {
    const { list } = first;
    p.indent = list.textX - left;
    p.hanging = list.textX - first.x;
    let drop = list.marker.length;
    while (drop > 0 && runs.length) {
      const cut = Math.min(drop, runs[0].text.length);
      runs[0].text = runs[0].text.slice(cut);
      drop -= cut;
      if (!runs[0].text) runs.shift();
    }
    if (runs[0]) runs[0].text = runs[0].text.trimStart();
    if (list.bullet) p.bullet = true;
    else runs.unshift({ ...runs[0], text: list.marker, vert: undefined }, { tab: true });
  } else if (p.tabs.length) {
    p.indent = first.x - left;
  } else if (lines.every(centred) && maxOf(lines, l => l.x) - left > width * 0.04 + 4) {
    p.align = 'center';
  } else if (p.rtl) {
    // Right-to-left text already starts at the right margin.
  } else if (lines.every(flushRight) && minOf(lines, l => l.x) - left > width * 0.15) {
    p.align = 'right';
  } else {
    p.indent = bodyX - left;
    if (first.x - bodyX > 3) p.firstLine = first.x - bodyX;
    if (bodyX - first.x > 3) p.hanging = bodyX - first.x;
  }
  if (!p.align && lines.length > 1 && !p.rtl) {
    const edge = maxOf(lines, l => l.right);
    if (lines.slice(0, -1).every(l => edge - l.right < 1.5) && (lines.length > 2 || flushRight(first))) p.align = 'both';
  }
  if (Math.abs(p.indent || 0) < 3) p.indent = 0;

  const natural = size * lineHeight(runs.find(r => r.font)?.font);
  p.line = rest.length ? clamp((lines.at(-1).y - first.y) / rest.length / natural, 0.7, 3) : 1;
  p.top = first.y - natural * p.line * 0.8;
  p.bottom = lines.at(-1).y + natural * p.line * 0.2;
  p.x = minOf(lines, l => l.x);
  p.right = maxOf(lines, l => l.right);
  return p;
}

function toParagraphs(rows, region, doc) {
  const infos = rows.map(rowInfo);
  // Where lines wrap. A column may be wider than any line in it, so its widest
  // line only counts as the edge when several lines end there and the next
  // column starts soon after.
  const widest = maxOf(infos, l => l.right);
  const atEdge = infos.filter(l => widest - l.right < (region.right - region.left) * 0.08).length;
  const wrapRight = region.outer && (atEdge < 3 || region.outer - region.right > 36) ? region.outer : region.right;
  const paragraphs = [];
  let lines = [];
  infos.forEach((info, i) => {
    // Text usually wraps at the right margin. A narrower block, such as a
    // quotation, shows as several lines ending at about the same place.
    const near = infos.slice(Math.max(0, i - 3), i + 3).filter(l => !l.split && Math.abs(l.size - info.size) < 1);
    const edge = maxOf(near, l => l.right);
    const even = near.length >= 4 && near.filter(l => edge - l.right < (edge - info.x) * 0.12).length >= near.length - 1;
    const wrapAt = even ? edge : wrapRight;
    if (lines.length && !continues(lines, info, wrapAt)) { paragraphs.push(lines); lines = []; }
    lines.push(info);
  });
  if (lines.length) paragraphs.push(lines);
  return paragraphs.map(p => buildParagraph(p, region, doc));
}

// Sets each block's space-before from the gap to the block above it.
function setSpacing(blocks, startY) {
  let y = startY;
  for (const b of blocks) {
    if (b.wrap) continue; // floating pictures take up no room in the text
    b.before = Math.max(0, b.top - y);
    y = Math.max(y, b.bottom);
  }
  return y;
}

// Fonts and line breaks never match to the last point. On a page that was full
// to begin with, a slightly tighter fit keeps a line from spilling over.
function tighten(blocks) {
  for (const b of blocks) {
    if (b.before) b.before *= 0.85;
    if (b.line) b.line *= 0.97;
  }
}

/* ─── Tables ────────────────────────────────────────────────────────────── */

function clusterPositions(values, tolerance) {
  const out = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    if (out.length && v - out.at(-1).at(-1) <= tolerance) out.at(-1).push(v);
    else out.push([v]);
  }
  return out.map(g => sum(g, v => v) / g.length);
}

// Whether a column of text lines up on its left, right or centre.
function columnAlign(boxes) {
  const lined = key => {
    const mid = median(boxes.map(key));
    return boxes.filter(b => Math.abs(key(b) - mid) < 2).length >= boxes.length * 0.7;
  };
  if (boxes.length < 2 || lined(b => b.x)) return undefined;
  if (lined(b => b.right)) return 'right';
  if (lined(b => (b.x + b.right) / 2)) return 'center';
  return undefined;
}

// cells: [{ row, col, span, rowSpan, rows }] → the block docxWriter expects
function buildTable(cells, xs, ys, border, doc) {
  const widths = xs.slice(1).map((x, i) => x - xs[i]);
  const grid = Array.from({ length: ys.length - 1 }, () => []);
  const aligns = widths.map((_, c) =>
    columnAlign(cells.filter(cell => cell.col === c && cell.span === 1).flatMap(cell => cell.rows.flatMap(r => r.segs))));

  for (const cell of cells.sort((a, b) => a.row - b.row || a.col - b.col)) {
    const region = { left: xs[cell.col] + 3, right: xs[cell.col + cell.span] - 3 };
    const blocks = toParagraphs(cell.rows, region, doc);
    const align = cell.span === 1 ? aligns[cell.col] : undefined;
    blocks.forEach(b => {
      if (b.bullet || b.tabs.length || b.hanging) return;
      if (cell.span === 1) b.align = align;
      if (b.align || b.indent < 8) { b.indent = 0; b.firstLine = 0; }
    });
    setSpacing(blocks, ys[cell.row]);
    for (let r = 0; r < cell.rowSpan; r++) {
      grid[cell.row + r].push({
        col: cell.col, span: cell.span, blocks: r ? [] : blocks,
        merge: cell.rowSpan > 1 ? (r ? 'continue' : 'restart') : null,
      });
    }
  }
  grid.forEach(row => row.sort((a, b) => a.col - b.col));
  return {
    type: 'table', widths, border, rows: grid, heights: ys.slice(1).map((y, i) => y - ys[i]),
    x: xs[0], right: xs.at(-1), top: ys[0], bottom: ys.at(-1),
  };
}

// Tables drawn with lines: the lines say exactly where the cells are.
function findRuledTables(items, rules, doc) {
  if (rules.length > 3000) return []; // a map or technical drawing, not a table
  const group = rules.map((_, i) => i);
  const find = i => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
  rules.forEach((h, i) => {
    if (h.vertical) return;
    rules.forEach((v, j) => {
      if (v.vertical && v.pos > h.from - 3 && v.pos < h.to + 3 && h.pos > v.from - 3 && h.pos < v.to + 3) group[find(i)] = find(j);
    });
  });
  const byGroup = Map.groupBy(rules, (_, i) => find(i));

  const tables = [];
  for (const lines of byGroup.values()) {
    const vs = lines.filter(l => l.vertical);
    const hs = lines.filter(l => !l.vertical);
    const xs = clusterPositions(vs.map(l => l.pos), 3);
    let ys = clusterPositions(hs.map(l => l.pos), 3);
    if (xs.length < 3 || ys.length < 2 || xs.length > 40) continue;
    const box = { x: xs[0], right: xs.at(-1), y: ys[0], bottom: ys.at(-1) };
    const inside = items.filter(i => contains(box, (i.x + i.right) / 2, i.y - i.size * 0.3));
    if (!inside.length) continue;

    // Some tables have no line between rows. Text that lines up across the
    // columns then marks the rows, unless the cells hold wrapped sentences.
    ys = ys.flatMap((y, i) => {
      if (i === ys.length - 1) return [y];
      const rows = toRows(inside.filter(t => t.y > y && t.y <= ys[i + 1]), vs);
      const aligned = rows.filter(r => r.segs.length > 1).length >= rows.length * 0.8;
      const colWidth = (box.right - box.x) / (xs.length - 1);
      const short = rows.length && median(rows.flatMap(r => r.segs.map(s => s.right - s.x))) < colWidth * 0.75;
      if (rows.length < 3 || !aligned || !short) return [y];
      return [y, ...rows.slice(1).map((r, k) => (rows[k].bottom + r.top) / 2)];
    });

    const wall = (list, pos, at) => list.some(l => Math.abs(l.pos - pos) < 4 && l.from < at && l.to > at);
    const cols = xs.length - 1;
    const taken = ys.slice(1).map(() => Array(cols).fill(false));
    const cells = [];
    for (let r = 0; r < taken.length; r++) {
      for (let c = 0; c < cols; c++) {
        if (taken[r][c]) continue;
        const midY = (ys[r] + ys[r + 1]) / 2;
        let span = 1;
        while (c + span < cols && !taken[r][c + span] && !wall(vs, xs[c + span], midY)) span++;
        let rowSpan = 1;
        const open = row => {
          const isDrawn = hs.some(l => Math.abs(l.pos - ys[row]) < 4);
          return isDrawn && Array.from({ length: span }, (_, k) => c + k)
            .every(k => !taken[row][k] && !wall(hs, ys[row], (xs[k] + xs[k + 1]) / 2));
        };
        while (r + rowSpan < taken.length && open(r + rowSpan)) rowSpan++;
        for (let i = 0; i < rowSpan; i++) for (let k = 0; k < span; k++) taken[r + i][c + k] = true;
        const cell = { x: xs[c], right: xs[c + span], y: ys[r], bottom: ys[r + rowSpan] };
        cells.push({ row: r, col: c, span, rowSpan, items: [], box: cell });
      }
    }
    const lost = [];
    for (const item of inside) {
      const cell = cells.find(cl => contains(cl.box, item.x + Math.min(3, (item.right - item.x) / 2), item.y - item.size * 0.3));
      (cell ? cell.items : lost).push(item);
    }
    cells.forEach(cell => { cell.rows = cell.items.length ? toRows(cell.items) : []; });
    const used = new Set(inside.filter(i => !lost.includes(i)));
    tables.push({ block: buildTable(cells, xs, ys, 'all', doc), used });
  }
  return tables;
}

// Tables without lines: rows of short texts that line up in columns.
// Returns the table and how many rows it used, or null.
function findOpenTable(rows, start, rules, doc) {
  let end = start;
  for (let i = start, singles = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.block || row.segs.some(s => DOTTED_LINE.test(s.text))) break;
    const gap = i > start ? row.y - rows[i - 1].y : 0;
    if (gap > row.size * 4) break;
    if (row.segs.length > 1) { end = i + 1; singles = 0; }
    else if (++singles > 2 || gap > row.size * 1.6) break;
  }
  let used = rows.slice(start, end);
  // A wrapped last cell continues below the final full row.
  while (rows[end] && !rows[end].block && rows[end].segs.length === 1 &&
         rows[end].y - rows[end - 1].y < rows[end].size * 1.45 &&
         used[0].segs.length > 1 && rows[end].segs[0].x > used[0].segs[1].x - 4) {
    used = rows.slice(start, ++end);
  }
  const full = used.filter(r => r.segs.length > 1).length;
  if (full < 2) return null;

  const columns = [];
  for (const s of used.flatMap(r => r.segs).sort((a, b) => a.x - b.x)) {
    if (columns.length && s.x < columns.at(-1).right + s.size * 0.4) columns.at(-1).right = Math.max(columns.at(-1).right, s.right);
    else columns.push({ x: s.x, right: s.right });
  }
  if (columns.length < 2 || (columns.length === 2 && full < 3)) return null;

  const left = columns[0].x;
  const right = columns.at(-1).right;
  const lines = rules.filter(r => !r.vertical && r.to - r.from > (right - left) * 0.6 && r.from < left + 20 && r.to > right - 20 &&
    r.pos > used[0].top - 12 && r.pos < used.at(-1).bottom + 12);
  const between = (a, b) => lines.some(l => l.pos > a.y && l.pos < b.y);
  // With a line between every two rows, unlined rows are wrapped text.
  const pairs = used.slice(1).map((r, i) => ({ lined: between(used[i], r), whole: r.segs.length === columns.length }));
  const ruled = pairs.filter(p => p.lined).length >= 2 && !pairs.some(p => !p.lined && p.whole);

  const tableRows = [];
  used.forEach((row, i) => {
    const prev = used[i - 1];
    const wrapped = prev && (ruled
      ? !between(prev, row)
      : row.segs[0].x > columns[0].right && row.y - prev.y < row.size * 1.45);
    if (wrapped) tableRows.at(-1).push(row); else tableRows.push([row]);
  });

  const xs = [left - 3, ...columns.slice(1).map((c, i) => Math.max((columns[i].right + c.x) / 2, c.x - 8)), right + 6];
  const ys = tableRows.map((r, i) => i ? (tableRows[i - 1].at(-1).bottom + r[0].top) / 2 : r[0].top);
  ys.push(used.at(-1).bottom);
  const cells = tableRows.flatMap((group, r) => columns.map((col, c) => ({
    row: r, col: c, span: 1, rowSpan: 1,
    rows: group.map(row => row.segs.filter(s => s.x >= col.x - 1 && s.x <= col.right)).filter(s => s.length)
      .map(segs => makeRow([makeSegment(segs.flatMap(s => s.items))])),
  })));
  const border = ruled ? 'rows' : lines.length > 1 ? 'outer' : null;
  return { block: buildTable(cells, xs, ys, border, doc), count: end - start };
}

/* ─── Columns ───────────────────────────────────────────────────────────── */

// Looks for a run of rows with an empty strip down the middle and running
// text on both sides. Returns { from, to, x } or null.
function findColumns(rows) {
  const left = minOf(rows, r => minOf(r.segs, s => s.x));
  const right = maxOf(rows, r => maxOf(r.segs, s => s.right));
  let best = null;
  for (let x = left + 60; x <= right - 60; x += 3) {
    let from = 0;
    for (let i = 0; i <= rows.length; i++) {
      if (i < rows.length && !rows[i].segs.some(s => s.x < x + 4 && s.right > x - 4)) continue;
      const band = i - from >= 5 && checkColumns(rows, from, i, x);
      if (band && (!best || band.score > best.score)) best = band;
      from = i + 1;
    }
  }
  return best;
}

function checkColumns(rows, from, to, x) {
  const isLeft = r => r.segs.some(s => s.right <= x);
  const isRight = r => r.segs.some(s => s.x >= x);
  const own = rows.slice(from, to);
  if (!own.some(isLeft) || !own.some(isRight)) return null;
  const bothFrom = from + Math.max(own.findIndex(isLeft), own.findIndex(isRight));
  const bothTo = from + Math.min(own.findLastIndex(isLeft), own.findLastIndex(isRight)) + 1;
  if (bothFrom >= bothTo) return null; // one above the other, not side by side
  // Keep one-sided rows at either end only while they follow on closely.
  const size = median(own.map(r => r.size)) || 10;
  let a = bothFrom;
  let b = bothTo;
  while (a > from && rows[a].top - rows[a - 1].bottom < size * 1.2) a--;
  while (b < to && rows[b].top - rows[b - 1].bottom < size * 1.8) b++;

  const band = rows.slice(a, b);
  const weight = list => sum(list, r => r.block ? Math.max(1, (r.bottom - r.top) / 14) : 1);
  const lefts = band.filter(isLeft);
  const rights = band.filter(isRight);
  if (weight(lefts) < 4 || weight(rights) < 4) return null;

  const both = band.filter(r => isLeft(r) && isRight(r)).length;
  if (both > Math.min(lefts.length, rights.length) * 0.6) {
    // Rows line up across the gap: either a table or neatly set columns.
    // Only columns are filled from edge to edge with running text.
    for (const [list, side] of [[lefts, s => s.right <= x], [rights, s => s.x >= x]]) {
      const segs = list.flatMap(r => r.segs.filter(side));
      const width = maxOf(segs, s => s.right) - minOf(segs, s => s.x);
      if (width < 110 || median(segs.map(s => s.right - s.x)) < width * 0.6) return null;
    }
  }
  return { from: a, to: b, x, score: lefts.length + rights.length };
}

/* ─── Page layout ───────────────────────────────────────────────────────── */

const flat = bands => bands.flatMap(b => b.sides ? b.sides.flatMap(s => s.blocks) : b.blocks);

// Returns bands from top to bottom: { blocks } for full-width content, or
// { sides: [{ blocks, left, right }, …] } for side-by-side columns.
function layoutRows(rows, region, rules, doc) {
  if (!rows.length) return [];
  const cols = findColumns(rows);
  if (cols) {
    const band = rows.slice(cols.from, cols.to);
    const rightStart = minOf(band, r => minOf(r.segs, s => s.x >= cols.x ? s.x : Infinity));
    const sides = [s => s.right <= cols.x, s => s.x >= cols.x].map((side, i) => {
      const own = band.map(r => ({ row: r, segs: r.segs.filter(side) })).filter(r => r.segs.length)
        .map(({ row, segs }) => row.block ? row : makeRow(segs));
      const left = minOf(own, r => minOf(r.segs, s => s.x));
      const right = maxOf(own, r => maxOf(r.segs, s => s.right));
      return { left, right, blocks: flat(layoutRows(own, { left, right, outer: i ? region.right : rightStart - 8 }, rules, doc)) };
    });
    return [
      ...layoutRows(rows.slice(0, cols.from), region, rules, doc),
      { sides },
      ...layoutRows(rows.slice(cols.to), region, rules, doc),
    ];
  }

  const blocks = [];
  let text = [];
  const flush = () => { if (text.length) blocks.push(...toParagraphs(text, region, doc)); text = []; };
  for (let i = 0; i < rows.length; i++) {
    const { block } = rows[i];
    if (block) {
      flush();
      if (block.type === 'table') { blocks.push({ ...block, indent: block.x - region.left }); continue; }
      // Pictures next to each other share one line.
      const group = [block];
      const isNext = b => b?.type === 'image' && b.top < block.bottom - block.height / 2 &&
        group.every(g => b.x >= g.right - 1 || b.right <= g.x + 1);
      while (isNext(rows[i + 1]?.block)) group.push(rows[++i].block);
      blocks.push(placePicture(group.sort((a, b) => a.x - b.x), rows, region));
      continue;
    }
    const table = rows[i].segs.length > 1 && findOpenTable(rows, i, rules, doc);
    if (table) {
      flush();
      blocks.push({ ...table.block, indent: table.block.x - region.left });
      i += table.count - 1;
    } else {
      text.push(rows[i]);
    }
  }
  flush();
  return [{ blocks }];
}

function placePicture([image, ...others], rows, region) {
  if (others.length) {
    const all = [image, ...others];
    return {
      ...image, indent: Math.max(0, image.x - region.left), top: minOf(all, b => b.top), bottom: maxOf(all, b => b.bottom),
      beside: others, tabs: others.map(b => ({ align: 'left', at: b.x - region.left })),
    };
  }
  const beside = rows.filter(r => !r.block && r.y > image.top + 2 && r.top < image.bottom - 2);
  if (beside.length) {
    // Text next to it: pin the picture in place instead of pushing text down.
    const textOnRight = beside.every(r => r.segs[0].x > image.x + image.width / 2);
    return { ...image, at: { x: image.x, y: image.top }, wrap: textOnRight ? 'none' : 'square' };
  }
  const isCentred = Math.abs(image.x - region.left - (region.right - image.right)) < 8 && image.x - region.left > 8;
  return isCentred ? { ...image, align: 'center' } : { ...image, indent: Math.max(0, image.x - region.left) };
}

function layoutPage(page, region, doc) {
  const tables = findRuledTables(page.items, page.rules, doc);
  const used = new Set(tables.flatMap(t => [...t.used]));
  const inTable = f => tables.some(t => contains({ ...t.block, y: t.block.top }, (f.x + f.right) / 2, (f.top + f.bottom) / 2));
  const rows = [
    ...toRows(page.items.filter(i => !used.has(i)), page.rules),
    ...tables.map(t => objectRow(t.block)),
    ...page.figures.filter(f => !f.at && !inTable(f)).map(objectRow),
  ].sort((a, b) => a.top - b.top);
  const bands = layoutRows(rows, region, page.rules, doc);
  const pinned = page.figures.filter(f => f.at);
  if (pinned.length) {
    if (!bands.length) bands.push({ blocks: [] });
    (bands[0].blocks || bands[0].sides[0].blocks).unshift(...pinned);
  }

  // Slanted text such as watermarks goes last.
  if (page.turned.length) {
    const runs = page.turned.map(i => ({ text: i.str + ' ', font: i.family, size: Math.min(12, Math.round(i.size * 2) / 2), bold: i.bold, italic: i.italic }));
    const last = Math.max(0, ...bands.flatMap(b => flat([b])).map(b => b.bottom));
    bands.push({ blocks: [{ type: 'p', runs, tabs: [], size: 0, line: 1, top: last, bottom: last + 12 }] });
  }
  return bands;
}

/* ─── Headers, footers and document-wide facts ──────────────────────────── */

// Lines that repeat at the top or bottom of the pages become a real Word
// header or footer. Removes them from the pages; returns { rows, y, start }.
function takeRepeatedLines(pages, edge) {
  const isTop = edge === 'top';
  const textPages = pages.filter(p => p.items);
  const found = [];
  let start = null;
  while (textPages.length > 1 && found.length < 3) {
    const lines = textPages.map(page => {
      const rows = toRows(page.items.filter(i => isTop ? i.y < page.height * 0.12 : i.y > page.height * 0.88).map(i => ({ ...i, source: i })));
      const row = isTop ? rows[0] : rows.at(-1);
      const text = row?.segs.map(s => s.text).join(' ') || '';
      return { page, row, key: text.replace(/\d+/g, '#'), numbers: (text.match(/\d+/g) || []).map(Number) };
    }).filter(l => l.row);
    const sameKey = [...Map.groupBy(lines, l => l.key).values()].sort((a, b) => b.length - a.length)[0] || [];
    if (sameKey.length < Math.max(2, textPages.length * 0.6)) break;

    // The number that goes up with every page is the page number.
    const offset = (l, k) => l.numbers[k] - pages.indexOf(l.page);
    const steady = sameKey[0].numbers.map((n, k) => sameKey.every(l => l.numbers[k] === n));
    const paged = sameKey[0].numbers.findIndex((_, k) => !steady[k] && sameKey.every(l => offset(l, k) === offset(sameKey[0], k)));
    if (steady.some((s, k) => !s && k !== paged)) break;
    if (paged >= 0) {
      if (offset(sameKey[0], paged) < 0) break;
      start = offset(sameKey[0], paged);
    }
    found.push({ row: sameKey[0].row, paged });
    for (const l of sameKey) {
      const own = new Set(l.row.segs.flatMap(s => s.items.map(i => i.source)));
      l.page.items = l.page.items.filter(i => !own.has(i));
    }
  }
  if (!found.length) return null;
  if (!isTop) found.reverse();
  return { found, start, y: isTop ? found[0].row.top : textPages[0].height - found.at(-1).row.bottom };
}

function repeatedBlocks({ found }, region, doc) {
  const blocks = found.flatMap(({ row, paged }) => {
    const paragraphs = toParagraphs([row], region, doc);
    if (paged < 0) return paragraphs;
    let seen = -1;
    for (const p of paragraphs) {
      p.runs = p.runs.flatMap(run => run.tab ? [run] : run.text.split(/(\d+)/).filter(Boolean).map(text =>
        /^\d+$/.test(text) && ++seen === paged ? { ...run, text, field: 'PAGE' } : { ...run, text }));
    }
    return paragraphs;
  });
  setSpacing(blocks, blocks[0].top);
  return blocks;
}

function describeDocument(pages) {
  const items = pages.flatMap(p => p.items || []);
  const tally = key => {
    const counts = new Map();
    items.forEach(i => counts.set(key(i), (counts.get(key(i)) || 0) + i.str.length));
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  // Only drop hyphens at line ends when the document clearly splits words;
  // otherwise "well-known" would turn into "wellknown".
  const lines = pages.flatMap(p => p.items ? toRows(p.items.map(i => ({ ...i }))).flatMap(r => r.segs) : []).filter(s => s.text.length > 20);
  const broken = lines.filter(s => LATIN_WORD.test(s.text)).length;
  return {
    size: tally(i => Math.round(i.size * 2) / 2) || 11,
    font: tally(i => i.family) || 'Calibri',
    hyphenated: broken >= 4 && broken > lines.length * 0.04,
  };
}

// Text area shared by pages of the same size.
function textRegion(pages) {
  const { width } = pages[0];
  const rows = pages.flatMap(p => p.items ? toRows(p.items.map(i => ({ ...i }))) : []);
  const objects = pages.flatMap(p => p.figures || []);
  if (!rows.length && !objects.length) return { left: 72, right: width - 72 };
  // Ignore the odd stray mark in the margin.
  const starts = rows.map(r => ({ x: r.segs[0].x, n: sum(r.segs, s => s.text.length) })).sort((a, b) => a.x - b.x);
  const enough = sum(starts, s => s.n) * 0.015;
  let seen = 0;
  const left = clamp(starts.find(s => (seen += s.n) >= enough)?.x ?? minOf(objects, o => o.x), 18, width * 0.4);
  const right = Math.min(width - 14, Math.max(width - left, maxOf(rows, r => maxOf(r.segs, s => s.right)) + 1));
  return { left, right };
}

function markHeadings(blocks, doc) {
  const isHeading = b => b.type === 'p' && b.size >= doc.size * 1.15 && !b.bullet && sum(b.runs, r => r.text?.length || 0) < 200;
  const headings = blocks.filter(isHeading);
  const sizes = [...new Set(headings.map(b => Math.round(b.size)))].sort((a, b) => b - a);
  headings.forEach(b => { b.heading = Math.min(3, sizes.indexOf(Math.round(b.size)) + 1); });
}

/* ─── Step 3: put it together ───────────────────────────────────────────── */

const sameSize = (a, b) => Math.abs(a.width - b.width) < 2 && Math.abs(a.height - b.height) < 2;

function buildSections(pages) {
  const runs = []; // consecutive pages of one size
  for (const page of pages) {
    if (runs.length && sameSize(runs.at(-1)[0], page)) runs.at(-1).push(page);
    else runs.push([page]);
  }

  const doc = describeDocument(pages);
  const header = takeRepeatedLines(pages, 'top');
  const footer = takeRepeatedLines(pages, 'bottom');
  const sections = [];

  for (const group of runs) {
    const { width, height } = group[0];
    const region = textRegion(group);
    const laidOut = group.map(page => page.picture ? [{ blocks: [page.picture] }] : page.items ? layoutPage(page, region, doc) : []);
    const tops = laidOut.flatMap(bands => flat(bands).filter(b => !b.wrap).map(b => b.top));
    const top = clamp(Math.min(72, ...tops), 14, height / 3);
    // Leave some spare room at the bottom: fonts differ a little, and one
    // extra line should not spill onto a new page.
    const margin = { top, bottom: 24, header: header?.y, footer: footer?.y };

    const limit = height - (footer ? footer.y + footer.found.length * 14 : margin.bottom);

    laidOut.forEach((bands, pi) => {
      let y = top;
      const isFull = maxOf(flat(bands).filter(b => !b.wrap), b => b.bottom) > top + (limit - top) * 0.9;
      if (!bands.length) bands = [{ blocks: [{ type: 'p', runs: [], tabs: [], line: 1, top, bottom: top }] }];
      bands.forEach((band, bi) => {
        const newPage = bi === 0;
        const prev = sections.at(-1);
        if (band.sides) {
          const [a, b] = band.sides;
          const bandTop = y;
          y = Math.max(...band.sides.map(s => setSpacing(s.blocks, bandTop)));
          if (b.blocks[0]) b.blocks[0].columnBreak = true;
          const space = Math.max(6, b.left - a.right);
          if (isFull) band.sides.forEach(s => tighten(s.blocks));
          sections.push({
            width, height, continuous: !newPage,
            margin: { ...margin, left: a.left, right: Math.max(0, width - b.right - 1) },
            columns: [{ width: b.left - a.left - space, space }, { width: b.right + 1 - b.left, space: 0 }],
            blocks: band.sides.flatMap(s => s.blocks),
          });
          return;
        }
        y = setSpacing(band.blocks, y);
        if (isFull) tighten(band.blocks);
        if (newPage && pi > 0 && prev && !prev.columns && band.blocks[0]) {
          band.blocks[0].pageBreak = true;
          prev.blocks.push(...band.blocks);
        } else {
          sections.push({
            width, height, continuous: !newPage, columns: null, blocks: band.blocks,
            margin: { ...margin, left: region.left, right: width - region.right },
          });
        }
      });
    });
  }

  if (sections.length) {
    const { width, margin } = sections[0];
    const region = { left: margin.left, right: width - margin.right };
    if (header) sections[0].header = repeatedBlocks(header, region, doc);
    if (footer) sections[0].footer = repeatedBlocks(footer, region, doc);
    const start = footer?.start ?? header?.start;
    if (start != null && start !== 1) sections[0].pageStart = start;
  }
  markHeadings(sections.flatMap(s => s.blocks), doc);
  return { sections, base: { font: doc.font, size: doc.size }, hyphenate: doc.hyphenated };
}

export async function countPdfPages(file) {
  const task = pdfjsLib.getDocument({ data: await file.arrayBuffer() });
  try {
    return (await task.promise).numPages;
  } finally {
    task.destroy();
  }
}

/**
 * @param {File} file
 * @param {Object} options
 * @param {boolean} options.asPictures - Put a picture of each page in the document instead of editable text
 * @param {function} options.onPage - Called with the page number before each page
 * @returns {Promise<{ blob: Blob, pages: number, picturePages: number }>}
 *   picturePages counts the pages that had no text to extract, such as scans
 */
export async function pdfToWord(file, { asPictures = false, onPage = () => {} } = {}) {
  const task = pdfjsLib.getDocument({ data: await file.arrayBuffer() });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      onPage(n);
      const pdfPage = await pdf.getPage(n);
      if (asPictures) {
        const { width, height } = pdfPage.getViewport({ scale: 1 });
        pages.push({ width, height, picture: await pageAsPicture(pdfPage, pdfPage.rotate) });
      } else {
        pages.push(await readPage(pdfPage));
      }
      pdfPage.cleanup();
    }
    const blob = await writeDocx(buildSections(pages));
    return { blob, pages: pages.length, picturePages: pages.filter(p => p.picture).length };
  } finally {
    task.destroy();
  }
}
