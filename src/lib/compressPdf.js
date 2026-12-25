// Makes a PDF smaller by re-encoding the pictures inside it. Text, links and
// layout are left alone, so the text stays selectable. As a last resort, and
// only when asked, whole pages can be turned into pictures instead.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { LAYOUT_DPI, addPicturePage, deflate, encodePage, findRichAreas, toFourShades, toJpeg } from './pagePicture.js';
import { drawPage, openForViewing } from './pdfjs.js';
import { dropUnused, openForEditing, savePdf } from './pdfDocument.js';

const name = (value) => PDFName.of(value);

export const LEVELS = {
  light:    { dpi: 200, quality: 0.82 },
  balanced: { dpi: 150, quality: 0.7 },
  strong:   { dpi: 100, quality: 0.5 },
};

// Used to reach a target size: from barely touched to very small.
const STEP_COUNT = 32;
const STEPS = Array.from({ length: STEP_COUNT }, (_, i) => ({
  dpi: Math.round(220 * (45 / 220) ** (i / (STEP_COUNT - 1))),
  quality: 0.85 - 0.5 * (i / (STEP_COUNT - 1)),
}));

const READABLE_DPI = 75;        // below this, small text on a page picture gets hard to read
const MIN_BYTES = 6000;         // smaller pictures aren't worth re-encoding
const MAX_PIXELS = 16_000_000;   // iPhones can't draw a bigger picture than this
const MAX_PAGE_POINTS = 17 * 72; // pages "as big as the photo" are still viewed at normal size

/* ----- Reading the pictures out of the PDF ----- */

function filtersOf(dict) {
  const filter = dict.lookup(name('Filter'));
  if (filter instanceof PDFArray) return filter.asArray().map((_, i) => filter.lookup(i));
  return filter ? [filter] : [];
}

function paramsOf(dict, index) {
  const params = dict.lookup(name('DecodeParms'));
  const own = params instanceof PDFArray ? params.lookup(index) : params;
  return own instanceof PDFDict ? own : undefined;
}

function numberIn(dict, key, fallback) {
  const value = dict?.lookup(name(key));
  return value instanceof PDFNumber ? value.asNumber() : fallback;
}

// How to turn stored values into gray or RGB. Null means "not one we handle"
// (CMYK, Lab, spot colours): pdf.js draws those pictures instead.
function readColorSpace(space) {
  if (space instanceof PDFName) {
    if (['DeviceRGB', 'CalRGB'].some(n => space === name(n))) return { channels: 3 };
    if (['DeviceGray', 'CalGray'].some(n => space === name(n))) return { channels: 1 };
    return null;
  }
  if (!(space instanceof PDFArray)) return null;

  const kind = space.lookup(0);
  if (kind === name('CalRGB')) return { channels: 3 };
  if (kind === name('CalGray')) return { channels: 1 };
  if (kind === name('ICCBased')) {
    const channels = numberIn(space.lookup(1)?.dict, 'N');
    return channels === 1 || channels === 3 ? { channels } : null;
  }
  if (kind === name('Indexed')) {
    const base = readColorSpace(space.lookup(1));
    const table = space.lookup(3);
    if (!base || base.palette || !table) return null;
    const palette = table instanceof PDFRawStream ? decodePDFRawStream(table).decode() : table.asBytes?.();
    return palette ? { channels: 1, palette, paletteChannels: base.channels } : null;
  }
  return null;
}

// Rows in Flate data are often stored as differences from their neighbours.
function undoPredictor(data, params, channels, bits, width) {
  const predictor = numberIn(params, 'Predictor', 1);
  if (predictor === 1) return data;

  const colors = numberIn(params, 'Colors', channels);
  const depth = numberIn(params, 'BitsPerComponent', bits);
  const rowBytes = Math.ceil((numberIn(params, 'Columns', width) * colors * depth) / 8);
  const step = Math.max(1, (colors * depth) >> 3);

  if (predictor === 2) {
    if (depth !== 8) return null;
    const out = data.slice();
    for (let row = 0; row + rowBytes <= out.length; row += rowBytes) {
      for (let i = step; i < rowBytes; i++) out[row + i] += out[row + i - step];
    }
    return out;
  }

  const rows = Math.floor(data.length / (rowBytes + 1));
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowBytes + 1)];
    const from = r * (rowBytes + 1) + 1;
    const to = r * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= step ? out[to + i - step] : 0;
      const up = r ? out[to + i - rowBytes] : 0;
      const upLeft = r && i >= step ? out[to + i - rowBytes - step] : 0;
      let guess = 0;
      if (type === 1) guess = left;
      else if (type === 2) guess = up;
      else if (type === 3) guess = (left + up) >> 1;
      else if (type === 4) {
        const p = left + up - upLeft;
        const dLeft = Math.abs(p - left);
        const dUp = Math.abs(p - up);
        const dUpLeft = Math.abs(p - upLeft);
        guess = dLeft <= dUp && dLeft <= dUpLeft ? left : dUp <= dUpLeft ? up : upLeft;
      }
      out[to + i] = data[from + i] + guess;
    }
  }
  return out;
}

function toImageData(data, { channels, palette, paletteChannels }, bits, width, height) {
  const image = new ImageData(width, height);
  const out = image.data;
  const rowBytes = Math.ceil((width * channels * bits) / 8);
  if (data.length < rowBytes * height) return null;
  const max = 2 ** bits - 1;

  const sample = (row, index) => {
    if (bits === 8) return data[row + index];
    if (bits === 16) return data[row + index * 2];
    const bit = index * bits;
    return (data[row + (bit >> 3)] >> (8 - bits - (bit & 7))) & max;
  };
  const toByte = bits < 8 && !palette ? 255 / max : 1;

  let o = 0;
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++, o += 4) {
      if (palette) {
        const p = sample(row, x) * paletteChannels;
        out[o] = palette[p];
        out[o + 1] = palette[paletteChannels === 3 ? p + 1 : p];
        out[o + 2] = palette[paletteChannels === 3 ? p + 2 : p];
      } else if (channels === 3) {
        out[o] = sample(row, x * 3) * toByte;
        out[o + 1] = sample(row, x * 3 + 1) * toByte;
        out[o + 2] = sample(row, x * 3 + 2) * toByte;
      } else {
        out[o] = out[o + 1] = out[o + 2] = sample(row, x) * toByte;
      }
      out[o + 3] = 255;
    }
  }
  return image;
}

// Firefox can't decode a picture from a blob made of several pieces.
function joinBytes(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// PDF viewers ignore the rotation flag and colour profile inside a JPEG, but
// browsers act on them. Cut both out so the picture decodes as the PDF shows it.
function readJpeg(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts = [bytes.subarray(0, 2)];
  let components = 0;

  for (let pos = 2; pos < bytes.length - 4;) {
    if (bytes[pos] !== 0xff) return null;
    const marker = bytes[pos + 1];
    if (marker === 0xff) { pos++; continue; }
    if (marker === 0xda) {
      parts.push(bytes.subarray(pos));
      return components ? { blob: new Blob([joinBytes(parts)], { type: 'image/jpeg' }), components } : null;
    }
    const end = pos + 2 + ((bytes[pos + 2] << 8) | bytes[pos + 3]);
    const isSize = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSize) components = bytes[pos + 9];
    if (marker !== 0xe1 && marker !== 0xe2) parts.push(bytes.subarray(pos, end));
    pos = end;
  }
  return null;
}

// Without a colour table or value remapping, 0 is black and the maximum is white.
function hasPlainDecode(dict) {
  const decode = dict.lookup(name('Decode'));
  if (!(decode instanceof PDFArray)) return true;
  return decode.asArray().every((value, i) => value instanceof PDFNumber && value.asNumber() === i % 2);
}

/** Decode a common kind of picture. Returns { bitmap, keepsColorSpace }, or null for any other kind. */
async function decodePicture(context, stream) {
  const { dict } = stream;
  const filters = filtersOf(dict);
  const last = filters[filters.length - 1];
  const width = numberIn(dict, 'Width');
  const height = numberIn(dict, 'Height');
  if (!width || !height || !hasPlainDecode(dict)) return null;

  const space = readColorSpace(dict.lookup(name('ColorSpace')));
  if (!space) return null;

  if (last === name('DCTDecode')) {
    if (paramsOf(dict, filters.length - 1)) return null;
    let bytes = stream.getContents();
    if (filters.length > 1) {
      const outer = context.obj({});
      outer.set(name('Filter'), context.obj(filters.slice(0, -1)));
      bytes = decodePDFRawStream(PDFRawStream.of(outer, bytes)).decode();
    }
    const jpeg = readJpeg(bytes);
    if (!jpeg || jpeg.components !== space.channels) return null;
    const bitmap = await createImageBitmap(jpeg.blob, { colorSpaceConversion: 'none' });
    return { bitmap, keepsColorSpace: space.channels === 3 };
  }

  const bits = numberIn(dict, 'BitsPerComponent', 8);
  const known = ['FlateDecode', 'LZWDecode', 'RunLengthDecode', 'ASCII85Decode', 'ASCIIHexDecode'].map(name);
  if (bits === 1 || !filters.every(f => known.includes(f))) return null;

  const raw = decodePDFRawStream(stream).decode();
  const data = undoPredictor(raw, paramsOf(dict, filters.length - 1), space.channels, bits, width);
  const image = data && toImageData(data, space, bits, width, height);
  return image && { bitmap: await createImageBitmap(image), keepsColorSpace: space.channels === 3 };
}

/**
 * Decode any other kind (print colours, JPEG 2000, black-and-white scans) by
 * letting pdf.js draw it, alone on a page. Resolves to a JPEG close to lossless.
 */
async function drawPicture(context, { dict, contents }) {
  const width = numberIn(dict, 'Width');
  const height = numberIn(dict, 'Height');
  if (!width || !height || numberIn(dict, 'SMaskInData', 0)) return null;

  const doc = await PDFDocument.create();
  const plain = dict.clone(context);
  for (const key of ['SMask', 'Mask', 'OC', 'Metadata']) plain.delete(name(key)); // these stay on the original
  const copy = PDFObjectCopier.for(context, doc.context).copy(PDFRawStream.of(plain, contents));
  const sheet = doc.addPage([width, height]);
  sheet.node.set(name('Resources'), doc.context.obj({ XObject: { Picture: doc.context.register(copy) } }));
  sheet.node.set(name('Contents'), doc.context.register(doc.context.stream(`${width} 0 0 ${height} 0 0 cm /Picture Do`)));

  const pdf = await openForViewing(await savePdf(doc));
  try {
    const canvas = await drawPage(await pdf.getPage(1), Math.min(1, Math.sqrt(MAX_PIXELS / (width * height))));
    return new Blob([await toJpeg(canvas, 0.95)], { type: 'image/jpeg' });
  } finally {
    pdf.destroy();
  }
}

/* ----- Writing smaller versions ----- */

function drawScaled(bitmap, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  return { canvas, ctx };
}

/** Find every picture in the PDF that can be re-encoded. */
function findPictures(pdfDoc) {
  const { context } = pdfDoc;
  const streams = context.enumerateIndirectObjects()
    .filter(([, obj]) => obj instanceof PDFRawStream && obj.dict.lookup(name('Subtype')) === name('Image'));

  // Transparency masks are stored as separate gray pictures and must stay gray.
  const masks = new Set(streams.map(([, s]) => s.dict.get(name('SMask'))).filter(Boolean));

  return streams
    .filter(([, { dict, contents }]) => contents.length >= MIN_BYTES
      && dict.lookup(name('ImageMask'))?.asBoolean?.() !== true
      && !(dict.lookup(name('Mask')) instanceof PDFArray)                      // exact colours mean "see-through"
      && !dict.lookup(name('SMask'))?.dict?.has(name('Matte')))
    .map(([ref, stream]) => ({ ref, stream, isMask: masks.has(ref), size: stream.contents.length }));
}

/** A picture's smaller version, or null when it can't be made meaningfully smaller. */
async function shrinkPicture(context, picture, { dpi, quality }, pagePoints) {
  const { stream, isMask, size } = picture;
  let decoded;
  try {
    if (!picture.drawn) decoded = await decodePicture(context, stream);
    if (!decoded && !isMask) {
      picture.drawn ??= await drawPicture(context, stream); // kept, because a target size takes several tries
      decoded = picture.drawn && { bitmap: await createImageBitmap(picture.drawn), keepsColorSpace: false };
    }
  } catch (err) {
    console.warn('Picture left as it was:', err);
  }
  if (!decoded) return null;

  const { bitmap, keepsColorSpace } = decoded;
  // The picture is shown no larger than the page, which tells us its resolution there.
  const shownDpi = 72 * Math.max(
    Math.max(bitmap.width, bitmap.height) / pagePoints.long,
    Math.min(bitmap.width, bitmap.height) / pagePoints.short
  );
  const scale = Math.min(1, dpi / shownDpi);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const { canvas, ctx } = drawScaled(bitmap, width, height);
  bitmap.close();

  // Black-and-white scans, unless their two colours are something else.
  const isLineArt = !isMask && numberIn(stream.dict, 'BitsPerComponent') === 1
    && !readColorSpace(stream.dict.lookup(name('ColorSpace')))?.palette;
  let bytes;
  if (isLineArt) {
    bytes = await toFourShades(canvas);
  } else if (isMask) {
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const gray = new Uint8Array(width * height);
    for (let i = 0; i < gray.length; i++) gray[i] = pixels[i * 4];
    bytes = await deflate(gray);
  } else {
    bytes = await toJpeg(canvas, quality);
  }
  // Black-and-white scans are razor sharp, so only a good saving is worth softening them.
  if (bytes.length > size * (isLineArt ? 0.7 : 0.95)) return null;
  return { bytes, width, height, keepsColorSpace, grayBits: isLineArt ? 2 : isMask ? 8 : 0 };
}

/** `grayBits` is set for plain gray pixels, and 0 for a JPEG. */
function replacePicture(context, { ref, stream }, { bytes, width, height, grayBits, keepsColorSpace }) {
  const dict = stream.dict.clone(context);
  for (const key of ['DecodeParms', 'Decode', 'Alternates']) dict.delete(name(key));
  dict.set(name('Width'), PDFNumber.of(width));
  dict.set(name('Height'), PDFNumber.of(height));
  dict.set(name('BitsPerComponent'), PDFNumber.of(grayBits || 8));
  dict.set(name('Filter'), name(grayBits ? 'FlateDecode' : 'DCTDecode'));
  if (grayBits) dict.set(name('ColorSpace'), name('DeviceGray'));
  else if (!keepsColorSpace) dict.set(name('ColorSpace'), name('DeviceRGB'));
  context.assign(ref, PDFRawStream.of(dict, bytes));
}

/** Pack any part of the file that was stored uncompressed. */
async function packLooseStreams({ context }) {
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || filtersOf(obj.dict).length || obj.contents.length < 200) continue;
    if (obj.dict.lookup(name('Type')) === name('Metadata')) continue; // meant to be readable as plain text
    const bytes = await deflate(obj.contents);
    if (bytes.length >= obj.contents.length) continue;
    const dict = obj.dict.clone(context);
    dict.set(name('Filter'), name('FlateDecode'));
    dict.delete(name('DecodeParms'));
    context.assign(ref, PDFRawStream.of(dict, bytes));
  }
}

/** The highest step (closest to the original) whose size fits, or the last step when none does. */
async function findStep(measure, targetBytes) {
  let low = 0;
  let high = STEPS.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (await measure(mid) <= targetBytes) high = mid;
    else low = mid + 1;
  }
  return low;
}

/* ----- Whole pages as pictures ----- */

async function pagesToPictures(bytes, targetBytes, onProgress) {
  const pdf = await openForViewing(bytes);
  try {
    const total = pdf.numPages;
    const richAreas = new Map(); // per page: they don't change with the quality
    const pictureOf = async (number, { dpi, quality }) => {
      const pdfPage = await pdf.getPage(number);
      const { width, height } = pdfPage.getViewport({ scale: 1 });
      const fit = Math.min(1, MAX_PAGE_POINTS / Math.max(width, height)) / 72;
      if (!richAreas.has(number)) richAreas.set(number, findRichAreas(await drawPage(pdfPage, LAYOUT_DPI * fit)));
      const picture = await encodePage(await drawPage(pdfPage, dpi * fit), richAreas.get(number), quality);
      pdfPage.cleanup();
      return { picture, pageSize: [width, height] };
    };

    // Judge the size from a few pages, then make the real thing.
    const sample = [...new Set([0, 0.25, 0.5, 0.75, 1].map(at => 1 + Math.round(at * (total - 1))))];
    let step = await findStep(async (i) => {
      onProgress('Finding the best quality that fits...');
      let size = 0;
      for (const number of sample) size += (await pictureOf(number, STEPS[i])).picture.size;
      return (size / sample.length) * total;
    }, targetBytes * 0.97);

    for (; step < STEPS.length; step++) {
      const out = await PDFDocument.create();
      for (let number = 1; number <= total; number++) {
        onProgress(`Turning page ${number} of ${total} into a picture...`, number / total);
        const { picture, pageSize } = await pictureOf(number, STEPS[step]);
        await addPicturePage(out, picture, pageSize);
      }
      const saved = await savePdf(out);
      if (saved.length <= targetBytes) return { bytes: saved, isRough: STEPS[step].dpi < READABLE_DPI };
    }
    return null;
  } finally {
    pdf.destroy();
  }
}

/**
 * Compress one PDF.
 * @param {Uint8Array} bytes
 * @param {Object} options
 * @param {'light'|'balanced'|'strong'} [options.level]
 * @param {number} [options.targetBytes] - reach this size instead of using a level
 * @param {boolean} [options.allowPictures] - turn pages into pictures if the target can't be reached otherwise
 * @param {function} options.onProgress - (message, fraction)
 * @returns {Promise<{ bytes, fits, asPictures, isRough }>} fits is false when the target size couldn't
 *   be reached, isRough is true when small text on the page pictures may be hard to read
 */
export async function compressPdf(bytes, { level = 'balanced', targetBytes = 0, allowPictures = false, onProgress }) {
  onProgress('Reading the PDF...', 0);
  const pdfDoc = await openForEditing(bytes);
  const { context } = pdfDoc;
  dropUnused(pdfDoc);
  await packLooseStreams(pdfDoc);

  const pictures = findPictures(pdfDoc);
  const sizes = pdfDoc.getPages().map(p => p.getSize());
  const longest = Math.max(...sizes.map(s => Math.max(s.width, s.height)));
  const shrink = Math.min(1, MAX_PAGE_POINTS / longest);
  const pagePoints = {
    long: longest * shrink,
    short: Math.max(...sizes.map(s => Math.min(s.width, s.height))) * shrink,
  };

  const shrinkAll = async (settings) => {
    const smaller = [];
    for (const [i, picture] of pictures.entries()) {
      onProgress(`Compressing picture ${i + 1} of ${pictures.length}...`, (i + 1) / pictures.length);
      smaller.push(await shrinkPicture(context, picture, settings, pagePoints));
    }
    return smaller;
  };

  let smaller;
  if (targetBytes) {
    const withoutPictures = (await savePdf(pdfDoc)).length - pictures.reduce((sum, p) => sum + p.size, 0);
    const tried = new Map();
    const measure = async (i) => {
      tried.set(i, await shrinkAll(STEPS[i]));
      return withoutPictures + tried.get(i).reduce((sum, s, n) => sum + (s ? s.bytes.length : pictures[n].size), 0);
    };
    const step = pictures.length ? await findStep(measure, targetBytes * 0.995) : 0;
    smaller = tried.get(step) || await shrinkAll(STEPS[step]);
  } else {
    smaller = await shrinkAll(LEVELS[level]);
  }

  smaller.forEach((version, i) => { if (version) replacePicture(context, pictures[i], version); });
  onProgress('Saving...', 1);
  const saved = await savePdf(pdfDoc);
  const best = saved.length < bytes.length ? saved : bytes;

  if (!targetBytes || best.length <= targetBytes) return { bytes: best, fits: true, asPictures: false };

  if (allowPictures) {
    const flat = await pagesToPictures(bytes, targetBytes, onProgress);
    if (flat) return { ...flat, fits: true, asPictures: true };
  }
  return { bytes: best, fits: false, asPictures: false };
}
