// pdf.js with its worker set up, plus the small helpers the PDF tools share.
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.mjs',
  import.meta.url
).toString();

/** Open a PDF for viewing. pdf.js takes over the buffer it is given, so pass a copy. */
export function openForViewing(bytes, options = {}) {
  return pdfjsLib.getDocument({
    data: bytes.slice(),
    // The browser's own decoder turns photos by their rotation flag, which PDFs ignore.
    isImageDecoderSupported: false,
    ...options,
  }).promise;
}

/** Draw one page on a white canvas, `scale` canvas pixels per PDF point. */
export async function drawPage(pdfPage, scale, extraRotation = 0) {
  const viewport = pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + extraRotation) % 360 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  await pdfPage.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport }).promise;
  return canvas;
}
