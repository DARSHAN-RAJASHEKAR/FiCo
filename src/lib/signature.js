// Turning a drawn, typed or photographed signature into a tightly cropped,
// see-through picture.
import { brightness, paperLight } from './images.js';

/** Cut away the empty margin. Returns null when there is nothing on the canvas. */
export function trimCanvas(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 16) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return null;

  const pad = 4;
  const out = document.createElement('canvas');
  out.width = right - left + 1 + pad * 2;
  out.height = bottom - top + 1 + pad * 2;
  out.getContext('2d').drawImage(canvas, pad - left, pad - top);
  return out;
}

/** A name written in a handwriting font. */
export async function typedSignature(text, font, color) {
  const size = 160;
  await document.fonts.load(`${size}px ${font}`, text).catch(() => {}); // falls back to a system script font
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = `${size}px ${font}`;
  canvas.width = Math.min(4000, Math.ceil(ctx.measureText(text).width) + size * 2); // room for long tails
  canvas.height = size * 3;
  ctx.font = `${size}px ${font}`; // resizing the canvas resets it
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size, canvas.height / 2, canvas.width - size * 1.5);
  return trimCanvas(canvas);
}

/**
 * A photo or scan of a signature. Paper is made see-through by comparing each
 * pixel with the brightness of the paper around it, so shadows don't matter.
 */
export function photoSignature(bitmap, removePaper) {
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  const width = canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  const height = canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, width, height);
  const image = ctx.getImageData(0, 0, width, height);
  const { data } = image;

  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 128) clear++;
  const alreadyClear = clear > width * height * 0.02;

  if (removePaper && !alreadyClear) {
    const paper = paperLight(canvas);
    for (let i = 0; i < data.length; i += 4) {
      const darker = 1 - brightness(data, i) / Math.max(1, paper[i]);
      data[i + 3] = 255 * Math.min(1, Math.max(0, (darker - 0.15) / 0.25));
    }
    ctx.putImageData(image, 0, 0);
  }
  return trimCanvas(canvas);
}
