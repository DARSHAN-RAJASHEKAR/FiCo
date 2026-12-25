import { saveAs } from 'file-saver';
import { degrees } from '@cantoo/pdf-lib';
import { createDropzone } from '../components/dropzone.js';
import { createSignaturePad } from '../components/signaturePad.js';
import { showToast } from '../components/toast.js';
import { baseName, formatBytes, plural } from '../lib/format.js';
import { openImage } from '../lib/images.js';
import { openErrorMessage, openForEditing, savePdf } from '../lib/pdfDocument.js';
import { drawPage, openForViewing } from '../lib/pdfjs.js';
import { photoSignature, trimCanvas, typedSignature } from '../lib/signature.js';

const FONTS = [
  { family: 'Dancing Script', label: 'Flowing' },
  { family: 'Caveat', label: 'Casual' },
  { family: 'Allura', label: 'Formal' },
];
const FONTS_URL = 'https://fonts.googleapis.com/css2?family=Allura&family=Caveat&family=Dancing+Script&display=swap';

const INKS = { black: '#16130f', blue: '#1c3f94' };

const MIN_WIDTH = 0.04; // of the page width

export function renderSignPdf() {
  let source = null;     // { file, bytes, pdf }
  let pageNumber = 1;
  let signatures = [];   // { page, x, y, width, height, picture } as fractions of the page, from its top left
  let photo = null;      // the uploaded signature picture
  let drawTicket = 0;

  if (!document.querySelector(`link[href="${FONTS_URL}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONTS_URL;
    document.head.appendChild(link);
  }

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 14</span>
      <h1>Sign PDF.</h1>
    </div>
    <div class="tool-card">
      <div id="dropzone-mount"></div>

      <div id="work-area" hidden>
        <div class="file-list">
          <div class="bureau-slip-head">
            <span>SLIP B · MATERIALS ENUMERATED</span>
            <span id="slip-b-count"></span>
          </div>
          <div class="file-item">
            <div class="file-item-thumb is-number">01</div>
            <div class="file-item-info">
              <div class="file-item-name" id="file-name"></div>
              <div class="file-item-size" id="file-size"></div>
            </div>
            <button class="file-item-remove" id="remove-file" title="Remove" aria-label="Remove this PDF">✕</button>
          </div>
        </div>

        <div class="options-bar bureau-opts">
          <div class="bureau-slip-head">
            <span>SLIP C · YOUR SIGNATURE</span>
            <span>SELECT ONE</span>
          </div>
          <div class="opt-group">
            <div class="opt-label">Make it by</div>
            <div class="opt-line">
              <label class="opt-row"><input type="radio" name="mode" value="draw" checked/><span class="box">Drawing</span></label>
              <label class="opt-row"><input type="radio" name="mode" value="type"/><span class="box">Typing</span></label>
              <label class="opt-row"><input type="radio" name="mode" value="photo"/><span class="box">Uploading a photo</span></label>
            </div>
          </div>
          <div class="opt-group" id="ink-group">
            <div class="opt-label">Ink</div>
            <div class="opt-line">
              <label class="opt-row"><input type="radio" name="ink" value="black" checked/><span class="box">Black</span></label>
              <label class="opt-row"><input type="radio" name="ink" value="blue"/><span class="box">Blue</span></label>
            </div>
          </div>

          <div class="sign-panel" data-panel="draw">
            <div id="pad-mount"></div>
            <div class="sign-tools">
              <button class="btn btn-secondary btn-sm" id="pad-undo">Undo stroke</button>
              <button class="btn btn-secondary btn-sm" id="pad-clear">Clear</button>
            </div>
          </div>

          <div class="sign-panel" data-panel="type" hidden>
            <label class="opt-label" for="typed-name">Your name</label>
            <input type="text" id="typed-name" class="bureau-text-input" autocomplete="name" maxlength="60" />
            <div class="sign-fonts">
              ${FONTS.map(({ family, label }, i) => `
                <label class="opt-row"><input type="radio" name="font" value="${family}" ${i ? '' : 'checked'}/><span class="box">${label}</span><span class="sign-sample" style="font-family:'${family}',cursive"></span></label>
              `).join('')}
            </div>
          </div>

          <div class="sign-panel" data-panel="photo" hidden>
            <div class="sign-tools">
              <button class="btn btn-secondary btn-sm" id="pick-photo">Choose a photo</button>
              <input type="file" id="photo-input" accept="image/*,.heic,.heif" hidden />
              <label class="opt-row"><input type="checkbox" id="remove-paper" checked/><span class="box">Remove the paper background</span></label>
            </div>
            <div class="sign-preview" id="photo-preview"><span class="opt-hint">Sign on plain paper, take a photo, and add it here.</span></div>
          </div>
        </div>

        <div class="sheets-slip">
          <div class="bureau-slip-head">
            <span>SLIP D · PLACE IT</span>
            <span id="placed-count"></span>
          </div>
          <div class="sign-bar">
            <button class="btn btn-primary btn-sm" id="place-btn">Place signature on this page</button>
            <div class="pager">
              <button class="btn btn-secondary btn-sm" id="prev-page" aria-label="Previous page">◂</button>
              <span id="page-label" role="status"></span>
              <button class="btn btn-secondary btn-sm" id="next-page" aria-label="Next page">▸</button>
            </div>
          </div>
          <div class="sign-stage" id="stage"></div>
          <div class="opt-hint">Drag the signature to move it, pull its corner to resize it. With a keyboard: arrow keys move, + and − resize, Delete removes.</div>
        </div>

        <button id="save-btn" class="btn btn-primary btn-large btn-convert">Sign &amp; Export →</button>
        <div class="opt-hint sign-legal">This puts a picture of your signature on the page. It is not a certificate-based digital signature, which some offices ask for.</div>
      </div>

      <div id="result" class="result-section" hidden></div>
    </div>
  `;

  const $ = selector => page.querySelector(selector);
  const checked = group => $(`input[name="${group}"]:checked`).value;
  const ink = () => INKS[checked('ink')];
  const stage = $('#stage');
  const saveBtn = $('#save-btn');
  const result = $('#result');

  $('#dropzone-mount').appendChild(createDropzone({
    accept: 'application/pdf,.pdf',
    multiple: false,
    icon: '🖋️',
    title: 'Drop the PDF to sign.',
    subtitle: 'accepts: pdf · one file at a time',
    onFiles: ([file]) => openFile(file),
  }));

  /* ----- Making the signature ----- */

  const pad = createSignaturePad({ getColor: ink });
  $('#pad-mount').appendChild(pad.el);
  $('#pad-undo').addEventListener('click', pad.undo);
  $('#pad-clear').addEventListener('click', pad.clear);

  function updateSamples() {
    const text = $('#typed-name').value.trim() || 'Your name';
    page.querySelectorAll('.sign-sample').forEach(sample => {
      sample.textContent = text;
      sample.style.color = ink();
    });
  }
  $('#typed-name').addEventListener('input', updateSamples);
  updateSamples();

  page.querySelectorAll('input[name="ink"]').forEach(radio => radio.addEventListener('change', () => {
    pad.redraw();
    updateSamples();
  }));

  page.querySelectorAll('input[name="mode"]').forEach(radio => radio.addEventListener('change', () => {
    page.querySelectorAll('.sign-panel').forEach(panel => { panel.hidden = panel.dataset.panel !== checked('mode'); });
    $('#ink-group').hidden = checked('mode') === 'photo';
  }));

  const makePhoto = () => photo && photoSignature(photo, $('#remove-paper').checked);

  function showPhoto() {
    if (!photo) return;
    const picture = makePhoto();
    $('#photo-preview').replaceChildren(picture || 'No signature found in this picture. Try a clearer photo.');
  }
  $('#pick-photo').addEventListener('click', () => $('#photo-input').click());
  $('#remove-paper').addEventListener('change', showPhoto);
  $('#photo-input').addEventListener('change', async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (!file) return;
    try {
      photo = await openImage(file);
      showPhoto();
    } catch (err) {
      console.error(err);
      showToast(`${file.name} couldn't be opened as a picture`, 'error');
    }
  });

  /** The current signature as a canvas, or null with a message about what's missing. */
  async function makeSignature() {
    const mode = checked('mode');
    let picture = null;
    if (mode === 'draw') picture = trimCanvas(pad.el);
    if (mode === 'type') {
      const text = $('#typed-name').value.trim();
      picture = text ? await typedSignature(text, `"${checked('font')}", cursive`, ink()) : null;
    }
    if (mode === 'photo') picture = makePhoto();
    if (!picture) {
      showToast({
        draw: 'Draw your signature in the box first',
        type: 'Type your name first',
        photo: 'Choose a photo of your signature first',
      }[mode], 'error');
    }
    return picture;
  }

  /* ----- Placing it on the page ----- */

  function updateCount() {
    const pages = new Set(signatures.map(s => s.page)).size;
    $('#placed-count').textContent = signatures.length ? `${plural(signatures.length, 'signature')} · ${plural(pages, 'page')}` : 'none placed yet';
    result.hidden = true;
  }

  // Keep the shape, and keep the signature on the page.
  function fit(signature, box, wantedWidth = signature.width) {
    const shape = (signature.picture.height / signature.picture.width) * (box.width / box.height);
    signature.width = Math.min(1, 1 / shape, Math.max(MIN_WIDTH, wantedWidth));
    signature.height = signature.width * shape;
    signature.x = Math.min(1 - signature.width, Math.max(0, signature.x));
    signature.y = Math.min(1 - signature.height, Math.max(0, signature.y));
  }

  function showSignature(signature) {
    const el = document.createElement('div');
    el.className = 'placed';
    el.tabIndex = 0;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'Signature. Arrow keys move it, plus and minus resize it, Delete removes it.');
    const img = document.createElement('img');
    img.src = signature.picture.toDataURL();
    img.alt = '';
    img.draggable = false;
    el.append(img);
    el.insertAdjacentHTML('beforeend', `
      <button class="placed-remove" title="Remove" aria-label="Remove this signature">✕</button>
      <span class="placed-corner"></span>
    `);
    stage.appendChild(el);

    const place = (width) => {
      fit(signature, stage.getBoundingClientRect(), width);
      for (const [side, value] of [['left', signature.x], ['top', signature.y], ['width', signature.width], ['height', signature.height]]) {
        el.style[side] = `${value * 100}%`;
      }
    };
    place();

    function remove() {
      signatures = signatures.filter(s => s !== signature);
      el.remove();
      updateCount();
      $('#place-btn').focus({ preventScroll: true });
    }
    el.querySelector('.placed-remove').addEventListener('click', remove);

    let drag = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('.placed-remove')) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      el.setPointerCapture(e.pointerId);
      drag = { resize: e.target.closest('.placed-corner'), fromX: e.clientX, fromY: e.clientY, start: { ...signature } };
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      result.hidden = true; // the exported file no longer matches
      const box = stage.getBoundingClientRect();
      const dx = (e.clientX - drag.fromX) / box.width;
      const dy = (e.clientY - drag.fromY) / box.height;
      if (drag.resize) {
        // Never wider than the space to the right, so the top-left corner stays put.
        const shape = drag.start.height / drag.start.width;
        place(Math.min(drag.start.width + dx, 1 - drag.start.x, (1 - drag.start.y) / shape));
      } else {
        signature.x = drag.start.x + dx;
        signature.y = drag.start.y + dy;
        place();
      }
    });
    const stop = () => { drag = null; };
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);

    el.addEventListener('keydown', (e) => {
      if (e.target !== el) return;
      const step = e.shiftKey ? 0.05 : 0.01;
      const actions = {
        ArrowLeft:  () => { signature.x -= step; place(); },
        ArrowRight: () => { signature.x += step; place(); },
        ArrowUp:    () => { signature.y -= step; place(); },
        ArrowDown:  () => { signature.y += step; place(); },
        '+': () => place(signature.width * 1.1),
        '=': () => place(signature.width * 1.1),
        '-': () => place(signature.width / 1.1),
        Delete: remove,
        Backspace: remove,
      };
      if (!actions[e.key]) return;
      e.preventDefault();
      result.hidden = true;
      actions[e.key]();
    });
    return el;
  }

  async function showPage(number) {
    pageNumber = number;
    const total = source.pdf.numPages;
    $('#page-label').textContent = `Page ${number} of ${total}`;
    $('#prev-page').disabled = number === 1;
    $('#next-page').disabled = number === total;

    const ticket = ++drawTicket;
    const pdfPage = await source.pdf.getPage(number);
    const { width } = pdfPage.getViewport({ scale: 1 });
    const canvas = await drawPage(pdfPage, 1500 / width);
    if (ticket !== drawTicket) return; // another page was asked for meanwhile
    stage.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
    stage.replaceChildren(canvas);
    signatures.filter(s => s.page === number).forEach(showSignature);
  }

  $('#prev-page').addEventListener('click', () => showPage(pageNumber - 1));
  $('#next-page').addEventListener('click', () => showPage(pageNumber + 1));

  $('#place-btn').addEventListener('click', async () => {
    const picture = await makeSignature();
    if (!picture) return;
    // Bottom right, where most forms want it. A second one on the page goes a little higher.
    const already = signatures.filter(s => s.page === pageNumber).length;
    const signature = { page: pageNumber, picture, x: 0.58, y: 0.8 - 0.12 * (already % 6), width: 0.32, height: 0 };
    signatures.push(signature);
    updateCount();
    const el = showSignature(signature);
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });

  /* ----- Opening and saving ----- */

  function closeFile() {
    drawTicket++;
    source?.pdf.destroy();
    source = null;
    signatures = [];
    stage.replaceChildren();
    $('#work-area').hidden = true;
    result.hidden = true;
  }
  $('#remove-file').addEventListener('click', closeFile);

  async function openFile(file) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await openForEditing(bytes); // fails here, not at the end, if the file can't be changed
      const pdf = await openForViewing(bytes);
      closeFile();
      source = { file, bytes, pdf };
    } catch (err) {
      console.error(err);
      showToast(openErrorMessage(file.name, err), 'error');
      return;
    }
    $('#slip-b-count').textContent = `01 ITEM · ${formatBytes(file.size)}`;
    $('#file-name').textContent = file.name;
    $('#file-size').textContent = `${plural(source.pdf.numPages, 'page')} · ${formatBytes(file.size)}`;
    $('#work-area').hidden = false;
    updateCount();
    await showPage(1);
  }

  saveBtn.addEventListener('click', async () => {
    if (!signatures.length) {
      showToast('Place your signature on a page first', 'error');
      $('#place-btn').focus();
      return;
    }

    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner"></span> Signing...';
    try {
      const pdfDoc = await openForEditing(source.bytes);
      const embedded = new Map(); // the same signature on many pages is stored once
      for (const { page: number, picture, x, y, width, height } of signatures) {
        const png = picture.toDataURL();
        if (!embedded.has(png)) embedded.set(png, await pdfDoc.embedPng(png));
        const viewport = (await source.pdf.getPage(number)).getViewport({ scale: 1 });
        // The viewport knows about page rotation and cropping; ask it where the bottom-left corner is.
        const [left, bottom] = viewport.convertToPdfPoint(x * viewport.width, (y + height) * viewport.height);
        pdfDoc.getPage(number - 1).drawImage(embedded.get(png), {
          x: left,
          y: bottom,
          width: width * viewport.width,
          height: height * viewport.height,
          rotate: degrees(viewport.rotation),
        });
      }
      const blob = new Blob([await savePdf(pdfDoc)], { type: 'application/pdf' });
      const fileName = `${baseName(source.file.name)}-signed.pdf`;

      result.hidden = false;
      result.innerHTML = `
        <h3>✓ PDF Signed!</h3>
        <p>${plural(signatures.length, 'signature')} · ${formatBytes(blob.size)}</p>
        <button class="btn btn-primary" id="download-result">⬇ Download PDF</button>
      `;
      $('#download-result').addEventListener('click', () => saveAs(blob, fileName));
      showToast('Signed PDF ready to download');
    } catch (err) {
      console.error(err);
      showToast('Failed to sign the PDF: ' + err.message, 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerHTML = 'Sign &amp; Export →';
    }
  });

  return page;
}
