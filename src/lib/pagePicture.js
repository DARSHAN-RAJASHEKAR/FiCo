// Stores a drawn PDF page as pictures: plain text in four shades of gray, which
// stays crisp and packs small, and only the coloured or photo parts as JPEG.
import {
  PDFRawStream, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState,
} from '@cantoo/pdf-lib';

const BLOCK = 12; // pixels, on a page drawn at LAYOUT_DPI
export const LAYOUT_DPI = 100;

export async function toJpeg(canvas, quality) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('a page is too large for your browser');
  return new Uint8Array(await blob.arrayBuffer());
}

export async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The canvas in four shades of gray, two bits per pixel, packed for a PDF. */
export async function toFourShades(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const rowBytes = Math.ceil(width / 4);
  const packed = new Uint8Array(rowBytes * height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const shade = Math.round((data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 85);
      packed[y * rowBytes + (x >> 2)] |= shade << (6 - (x & 3) * 2);
    }
  }
  return deflate(packed);
}

/** Is this small square of the page more than black on white? */
function isRich(data, width, left, top, right, bottom) {
  const sum = [0, 0, 0];
  let plain = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) sum[channel] += data[i + channel];
      if (data[i + 1] > 225 || data[i + 1] < 40) plain++;
    }
  }
  const count = (bottom - top) * (right - left);
  // Averaged, because Windows draws letters with thin coloured edges that cancel out.
  const colour = (Math.max(...sum) - Math.min(...sum)) / count;
  return colour > 6 || plain < count * 0.25;
}

/**
 * Find the parts of a page that need JPEG.
 * @param {HTMLCanvasElement} canvas - the page at LAYOUT_DPI
 * @returns {{ left, top, right, bottom }[]} areas, as fractions of the page
 */
export function findRichAreas(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const areas = [];
  let area = null;
  for (let top = 0; top < height; top += BLOCK) {
    const bottom = Math.min(top + BLOCK, height);
    let left = Infinity;
    let right = 0;
    for (let x = 0; x < width; x += BLOCK) {
      const end = Math.min(x + BLOCK, width);
      if (!isRich(data, width, x, top, end, bottom)) continue;
      left = Math.min(left, x);
      right = end;
    }
    if (!right) {
      area = null;
      continue;
    }
    if (!area) areas.push(area = { left: 1, top: top / height, right: 0, bottom: 0 });
    area.left = Math.min(area.left, left / width);
    area.right = Math.max(area.right, right / width);
    area.bottom = bottom / height;
  }
  return areas;
}

/** Encode a drawn page. `size` is roughly what it adds to the file, in bytes. */
export async function encodePage(canvas, richAreas, quality) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const patches = [];
  for (const area of richAreas) {
    const x = Math.floor(area.left * width);
    const y = Math.floor(area.top * height);
    const w = Math.max(1, Math.ceil(area.right * width) - x);
    const h = Math.max(1, Math.ceil(area.bottom * height) - y);
    const cut = document.createElement('canvas');
    cut.width = w;
    cut.height = h;
    cut.getContext('2d').drawImage(canvas, -x, -y);
    patches.push({ x, y, w, h, jpeg: await toJpeg(cut, quality) });
  }
  ctx.fillStyle = '#ffffff';
  patches.forEach(({ x, y, w, h }) => ctx.fillRect(x, y, w, h));
  const gray = await toFourShades(canvas);
  return { width, height, gray, patches, size: patches.reduce((sum, p) => sum + p.jpeg.length + 300, gray.length + 700) };
}

/** Add the encoded page to a PDF, at its size in points. */
export async function addPicturePage(doc, { width, height, gray, patches }, [pageWidth, pageHeight]) {
  const sheet = doc.addPage([pageWidth, pageHeight]);
  const image = PDFRawStream.of(doc.context.obj({
    Type: 'XObject',
    Subtype: 'Image',
    Width: width,
    Height: height,
    ColorSpace: 'DeviceGray',
    BitsPerComponent: 2,
    Filter: 'FlateDecode',
    Interpolate: true,
  }), gray);
  const key = sheet.node.newXObject('Page', doc.context.register(image));
  sheet.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(pageWidth, 0, 0, pageHeight, 0, 0),
    drawObject(key),
    popGraphicsState(),
  );
  const across = pageWidth / width;
  const down = pageHeight / height;
  for (const { x, y, w, h, jpeg } of patches) {
    sheet.drawImage(await doc.embedJpg(jpeg), {
      x: x * across, y: pageHeight - (y + h) * down, width: w * across, height: h * down,
    });
  }
}
