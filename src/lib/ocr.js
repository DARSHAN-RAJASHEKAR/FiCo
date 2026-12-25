// Reads the text in scans and photos with Tesseract, on this device. The
// engine is served from this site; only the language data comes from a CDN.
import Tesseract from 'tesseract.js';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import { drawToCanvas, encode, evenOutLight, openImage } from './images.js';
import { openForEditing, savePdf } from './pdfDocument.js';
import { drawPage, openForViewing } from './pdfjs.js';

export const LANGUAGES = {
  eng: 'English', hin: 'Hindi', kan: 'Kannada', tam: 'Tamil', tel: 'Telugu', mal: 'Malayalam',
  mar: 'Marathi', ben: 'Bengali', guj: 'Gujarati', pan: 'Punjabi', urd: 'Urdu', ara: 'Arabic',
  fra: 'French', deu: 'German', spa: 'Spanish', por: 'Portuguese', ita: 'Italian', rus: 'Russian',
  jpn: 'Japanese', chi_sim: 'Chinese (Simplified)',
};

const LONG_SIDE = 4000;       // pixels: more is slower without reading better
const SHORT_OF_DETAIL = 1600; // smaller photos are enlarged first
const REAL_TEXT = 100;        // letters on a PDF page that mean it isn't a scan
export const HARD_TO_READ = 60;

/** Open the files and list their pages, in order. */
export async function listPages(files) {
  const pages = [];
  for (const file of files) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pdf = await openForViewing(bytes);
      for (let number = 1; number <= pdf.numPages; number++) pages.push({ file, bytes, pdf, number });
    } else {
      pages.push({ file });
    }
  }
  return pages;
}

async function readPdfPage({ pdf, number }) {
  const pdfPage = await pdf.getPage(number);
  const { items } = await pdfPage.getTextContent();
  const text = items.map(item => item.str + (item.hasEOL ? '\n' : '')).join('');
  if (text.replace(/\s/g, '').length >= REAL_TEXT) return { text };

  const { width, height } = pdfPage.getViewport({ scale: 1 });
  return { canvas: await drawPage(pdfPage, Math.min(300 / 72, LONG_SIDE / Math.max(width, height))) };
}

async function readImage({ file }) {
  const bitmap = await openImage(file);
  const longest = Math.max(bitmap.width, bitmap.height);
  const canvas = drawToCanvas(bitmap, longest < SHORT_OF_DETAIL ? 2 : Math.min(1, LONG_SIDE / longest), 'image/jpeg');
  bitmap.close();
  return { canvas, picture: await encode(canvas, 'image/jpeg', 0.85) };
}

async function startWorker(languages, onStatus) {
  try {
    // createWorker() never settles when the language download fails, so its
    // errorHandler has to end the wait.
    const worker = await new Promise((resolve, reject) => {
      Tesseract.createWorker(languages, Tesseract.OEM.LSTM_ONLY, {
        workerPath: new URL(workerUrl, window.location.href).href,
        corePath: new URL(coreUrl, window.location.href).href,
        workerBlobURL: false,
        logger: onStatus,
        errorHandler: reject,
      }).then(resolve, reject);
    });
    await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.AUTO, user_defined_dpi: '300' });
    return worker;
  } catch (err) {
    console.error(err);
    throw new Error('the language file couldn\'t be downloaded. Check your connection and try again');
  }
}

/**
 * Read every page. Fills in text, confidence (0-100) and layer (a PDF page of
 * invisible text) on each entry of `pages`.
 * @param {Object[]} pages - from listPages()
 * @param {Object} options
 * @param {string[]} options.languages
 * @param {function} options.onProgress - (message, fraction)
 * @param {AbortSignal} options.signal - aborting stops at once and rejects
 */
export async function readPages(pages, { languages, onProgress, signal }) {
  signal.throwIfAborted();
  const workers = [];
  const partial = new Map(); // progress of the pages being read right now
  let started = 0;
  let finished = 0;
  let over = false;

  const report = () => {
    const reading = [...partial.values()].reduce((sum, value) => sum + value, 0);
    onProgress(`Reading page ${Math.min(finished + 1, pages.length)} of ${pages.length}...`, (finished + reading) / pages.length);
  };

  const getWorker = async (id) => {
    if (!id) onProgress('Getting the language file ready...', 0);
    const worker = await startWorker(languages, ({ status, progress }) => {
      if (over || status !== 'recognizing text') return;
      partial.set(id, progress);
      report();
    });
    if (over) worker.terminate();
    return worker;
  };

  const work = async (id, onFirstPage) => {
    while (started < pages.length && !over) {
      const page = pages[started++];
      const source = page.pdf ? await readPdfPage(page) : await readImage(page);
      if (over) return;
      page.picture = source.picture;
      page.text = source.text;

      if (source.canvas) {
        evenOutLight(source.canvas);
        workers[id] ??= await getWorker(id);
        if (over) return;
        const { data } = await workers[id].recognize(source.canvas, { pdfTextOnly: true, pdfTitle: '' }, { text: true, pdf: true });
        page.text = data.text;
        page.confidence = data.confidence;
        page.layer = data.text.trim() ? Uint8Array.from(data.pdf) : null;
      }
      page.text = page.text.replace(/\n{3,}/g, '\n\n').trim();
      partial.delete(id);
      finished++;
      report();
      if (finished === 1) onFirstPage?.();
    }
  };

  try {
    await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      const helpers = [];
      // The first page is read alone, so the language file is downloaded only once.
      const startHelpers = () => {
        const wanted = Math.min(pages.length - 1, Math.floor((navigator.hardwareConcurrency || 2) / 2), 3);
        for (let id = 1; id < wanted; id++) {
          helpers.push(work(id));
          helpers.at(-1).catch(reject);
        }
      };
      work(0, startHelpers).then(() => Promise.all(helpers)).then(resolve, reject);
    });
  } finally {
    over = true;
    workers.forEach(worker => worker?.terminate());
  }
}

/** The pages as they were, with invisible text on top that can be selected and searched. */
export async function makeSearchablePdf(pages) {
  const onlyFile = pages.every(page => page.pdf && page.pdf === pages[0].pdf);
  const out = onlyFile ? await openForEditing(pages[0].bytes) : await PDFDocument.create();
  const opened = new Map();

  for (const [i, page] of pages.entries()) {
    let sheet;
    let viewport;
    if (page.pdf) {
      if (!onlyFile) {
        if (!opened.has(page.pdf)) opened.set(page.pdf, await openForEditing(page.bytes));
        const [copy] = await out.copyPages(opened.get(page.pdf), [page.number - 1]);
        out.addPage(copy);
      }
      sheet = out.getPage(i);
      viewport = (await page.pdf.getPage(page.number)).getViewport({ scale: 1 });
    } else {
      const image = await out.embedJpg(await page.picture.arrayBuffer());
      const scale = 842 / Math.max(image.width, image.height); // A4 height
      sheet = out.addPage([image.width * scale, image.height * scale]);
      sheet.drawImage(image, { x: 0, y: 0, width: sheet.getWidth(), height: sheet.getHeight() });
    }
    if (!page.layer) continue;

    const [layer] = await out.embedPdf(page.layer, [0]);
    const [x, y] = viewport ? viewport.convertToPdfPoint(0, viewport.height) : [0, 0];
    sheet.drawPage(layer, {
      x,
      y,
      width: viewport ? viewport.width : sheet.getWidth(),
      height: viewport ? viewport.height : sheet.getHeight(),
      rotate: degrees(viewport ? viewport.rotation : 0),
    });
  }
  return new Blob([await savePdf(out)], { type: 'application/pdf' });
}

export function closePages(pages) {
  new Set(pages.map(page => page.pdf).filter(Boolean)).forEach(pdf => pdf.destroy());
}
