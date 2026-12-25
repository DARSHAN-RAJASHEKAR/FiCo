// Decoding and encoding images in the browser, shared by the image tools.

// Some browsers can't encode WebP: canvas.toBlob silently returns a PNG instead.
export function canEncodeWebp() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return canvas.toDataURL('image/webp').startsWith('data:image/webp');
}

export function drawToCanvas(bitmap, scale, type) {
  const canvas = document.createElement('canvas');
  canvas.width  = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (type === 'image/jpeg') {
    // JPEG has no transparency; without this, transparent areas turn black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Resolves to null when the canvas is too big for this browser. */
export function encode(canvas, type, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

export function isHeic(file) {
  return file.type === 'image/heic' || file.type === 'image/heif' || /\.(heic|heif)$/i.test(file.name);
}

/** Open any image the browser can show, plus HEIC. Photos come out the right way up. */
export async function openImage(file) {
  if (!isHeic(file)) return createImageBitmap(file);
  const { heicTo } = await import('heic-to');
  return createImageBitmap(await heicTo({ blob: file, type: 'image/png' }));
}

export const brightness = (pixels, i) => pixels[i] * 0.3 + pixels[i + 1] * 0.59 + pixels[i + 2] * 0.11;

/**
 * How bright the paper is at every pixel of a photographed page, shadows
 * included. Returns canvas pixels (RGBA) whose red value is that brightness.
 */
export function paperLight(canvas) {
  // The brightest spot in each area is paper: ink never wins.
  const columns = 16;
  const rows = Math.max(2, Math.round((columns * canvas.height) / canvas.width));
  const detail = 8; // spots looked at per area, in each direction
  const fine = document.createElement('canvas');
  fine.width = columns * detail;
  fine.height = rows * detail;
  const fineCtx = fine.getContext('2d', { willReadFrequently: true });
  fineCtx.drawImage(canvas, 0, 0, fine.width, fine.height);
  const spots = fineCtx.getImageData(0, 0, fine.width, fine.height).data;

  const small = document.createElement('canvas');
  small.width = columns;
  small.height = rows;
  const smallCtx = small.getContext('2d');
  const areas = smallCtx.createImageData(columns, rows);
  for (let y = 0; y < fine.height; y++) {
    for (let x = 0; x < fine.width; x++) {
      const to = (Math.floor(y / detail) * columns + Math.floor(x / detail)) * 4;
      const light = Math.max(areas.data[to], brightness(spots, (y * fine.width + x) * 4));
      areas.data.set([light, light, light, 255], to);
    }
  }
  smallCtx.putImageData(areas, 0, 0);

  // Enlarging it again blends the areas into a smooth map.
  const map = document.createElement('canvas');
  map.width = canvas.width;
  map.height = canvas.height;
  const mapCtx = map.getContext('2d', { willReadFrequently: true });
  mapCtx.imageSmoothingQuality = 'high';
  mapCtx.drawImage(small, 0, 0, map.width, map.height);
  return mapCtx.getImageData(0, 0, map.width, map.height).data;
}

/** Turn a photographed page into even black on white, for reading by machine. */
export function evenOutLight(canvas) {
  const ctx = canvas.getContext('2d');
  const paper = paperLight(canvas);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = (255 * brightness(data, i)) / Math.max(1, paper[i]);
  }
  ctx.putImageData(image, 0, 0);
}
