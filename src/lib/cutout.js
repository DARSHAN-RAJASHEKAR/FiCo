// Page side of background removal: opens pictures, and hands them to the
// worker that finds the subject and cuts it out.
import { encode, openImage } from './images.js';

const MOST_PIXELS = 16_000_000; // iPhones can't draw a bigger picture than this
const SMALL_SIDE = 1024;        // edges are worked out at this size

/** Can the graphics chip run the large model? */
async function hasGpu() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  return Boolean(adapter?.features.has('shader-f16'));
}

/** Without the graphics chip, the large model needs more memory than a phone gives a page. */
export async function canCutFine() {
  return !window.matchMedia('(pointer: coarse)').matches || hasGpu();
}

function pixels(bitmap, width, height, onWhite) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (onWhite) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  return { canvas, ctx, image: ctx.getImageData(0, 0, width, height) };
}

/**
 * Get the cutting tool ready.
 * @param {'quick'|'fine'} kind
 * @param {Object} options
 * @param {function} options.onDownload - (bytes received, bytes in total)
 * @param {AbortSignal} options.signal - aborting stops at once and rejects
 * @returns {Promise<{ cut: function, close: function }>} cut(file) resolves to
 *   { blob, width, height }, or to null when no subject stands out
 */
export async function openCutter(kind, { onDownload, signal }) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./cutout.worker.js', import.meta.url), { type: 'module' });
  let answer; // settles the question the worker is busy with

  worker.onmessage = ({ data }) => {
    if (data.type === 'download') onDownload(data.received, data.bytes);
    else if (data.type === 'error') answer.reject(new Error(data.message));
    else answer.resolve(data);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    answer.reject(new Error('the cutting tool couldn\'t start. Reload the page and try again'));
  };
  const ask = (message, transfer = []) => new Promise((resolve, reject) => {
    signal.throwIfAborted();
    answer = { resolve, reject };
    worker.postMessage(message, transfer);
  });
  signal.addEventListener('abort', () => {
    worker.terminate();
    answer?.reject(signal.reason);
  });

  let size;
  try {
    ({ size } = await ask({ kind, gpu: kind === 'fine' && await hasGpu() }));
  } catch (err) {
    worker.terminate();
    throw err;
  }

  async function cut(file) {
    const bitmap = await openImage(file);
    const fit = Math.min(1, Math.sqrt(MOST_PIXELS / (bitmap.width * bitmap.height)));
    const width = Math.max(1, Math.floor(bitmap.width * fit));
    const height = Math.max(1, Math.floor(bitmap.height * fit));
    const reduce = Math.min(1, SMALL_SIDE / Math.max(width, height));

    const { canvas, ctx, image } = pixels(bitmap, width, height);
    const small = pixels(bitmap, Math.max(1, Math.round(width * reduce)), Math.max(1, Math.round(height * reduce)), true).image;
    const input = pixels(bitmap, size, size, true).image;
    bitmap.close();

    const { picture } = await ask({ picture: image, small, input }, [image.data.buffer]);
    if (!picture) return null;
    ctx.putImageData(picture, 0, 0);
    const blob = await encode(canvas, 'image/png');
    if (!blob) throw new Error('image too large for this browser');
    return { blob, width, height };
  }

  return { cut, close: () => worker.terminate() };
}
