import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';
import { baseName, formatBytes, formatNum, plural } from '../lib/format.js';
import { arrangePages, openErrorMessage, openForEditing, savePdf } from '../lib/pdfDocument.js';
import { drawPage, openForViewing } from '../lib/pdfjs.js';

const icon = path => `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const ICONS = {
  back:    icon('<path d="M10 3 5 8l5 5"/>'),
  forward: icon('<path d="m6 3 5 5-5 5"/>'),
  rotate:  icon('<path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M13.2 1.8v3h-3"/>'),
  remove:  icon('<path d="m4 4 8 8M12 4l-8 8"/>'),
  restore: icon('<path d="M3 6.5h6.5a3.5 3.5 0 0 1 0 7H6"/><path d="M5.8 3.5 3 6.5l2.8 3"/>'),
};

const THUMB_SIZE = 320; // longest side in canvas pixels

export function renderOrganizePdf() {
  let source = null; // { file, bytes, pdf }
  let sheets = [];   // in their new order: { index, turn, removed, el }
  let dragged = null;

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 12</span>
      <h1>Organize PDF.</h1>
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

        <div class="sheets-slip">
          <div class="bureau-slip-head">
            <span>SLIP C · PAGES</span>
            <span>DRAG TO REORDER</span>
          </div>
          <div class="sheets-tools">
            <button class="btn btn-secondary btn-sm" id="rotate-all">Rotate all pages</button>
            <button class="btn btn-secondary btn-sm" id="reset">Start over</button>
          </div>
          <ol class="sheets" id="sheets"></ol>
          <div class="visually-hidden" id="announce" role="status"></div>
        </div>

        <div class="bureau-slip is-totals">
          <div class="bureau-slip-head">
            <span>SLIP D · TOTALS</span>
          </div>
          <div class="bureau-slip-row"><span class="k">pages in</span><span class="d"></span><span class="v" id="totals-in">-</span></div>
          <div class="bureau-slip-row"><span class="k">removed</span><span class="d"></span><span class="v" id="totals-removed">-</span></div>
          <div class="bureau-slip-row bureau-totals"><span class="k">PAGES OUT</span><span class="d"></span><span class="v" id="totals-out">-</span></div>
        </div>

        <button id="save-btn" class="btn btn-primary btn-large btn-convert">Rearrange &amp; Export →</button>
      </div>

      <div id="result" class="result-section" hidden></div>
    </div>
  `;

  const workArea = page.querySelector('#work-area');
  const grid     = page.querySelector('#sheets');
  const announce = page.querySelector('#announce');
  const saveBtn  = page.querySelector('#save-btn');
  const result   = page.querySelector('#result');

  page.querySelector('#dropzone-mount').appendChild(createDropzone({
    accept: 'application/pdf,.pdf',
    multiple: false,
    icon: '🗂️',
    title: 'Drop your PDF here.',
    subtitle: 'accepts: pdf · one file at a time',
    onFiles: ([file]) => openFile(file),
  }));

  // Thumbnails are drawn only as they come into view, one after another.
  let drawing = Promise.resolve();
  const observer = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const { pdf } = source;
      drawing = drawing.then(async () => {
        if (source?.pdf !== pdf) return; // another file was opened meanwhile
        const pdfPage = await pdf.getPage(Number(target.dataset.index) + 1);
        const { width, height } = pdfPage.getViewport({ scale: 1 });
        const canvas = await drawPage(pdfPage, THUMB_SIZE / Math.max(width, height));
        target.querySelector('.sheet-frame').prepend(canvas);
      }).catch(err => console.error(err));
    }
  }, { rootMargin: '300px' });

  function makeSheet(index) {
    const el = document.createElement('li');
    el.className = 'sheet';
    el.draggable = true;
    el.dataset.index = index;
    el.innerHTML = `
      <div class="sheet-frame"></div>
      <div class="sheet-label"></div>
      <div class="sheet-actions">
        <button data-do="back" title="Move earlier">${ICONS.back}</button>
        <button data-do="rotate" title="Rotate">${ICONS.rotate}</button>
        <button data-do="remove"></button>
        <button data-do="forward" title="Move later">${ICONS.forward}</button>
      </div>
    `;
    return { index, turn: 0, removed: false, el };
  }

  function update() {
    result.hidden = true;
    let position = 0;
    sheets.forEach((sheet, i) => {
      const { el, index, turn, removed } = sheet;
      if (!removed) position++;
      el.classList.toggle('is-removed', removed);
      el.style.setProperty('--turn', `${turn}deg`);
      el.querySelector('.sheet-label').textContent = removed
        ? 'removed'
        : position === index + 1 ? `${position}` : `${position} · was ${index + 1}`;

      const button = action => el.querySelector(`[data-do="${action}"]`);
      button('back').disabled = i === 0;
      button('forward').disabled = i === sheets.length - 1;
      button('rotate').disabled = removed;
      button('remove').innerHTML = removed ? ICONS.restore : ICONS.remove;
      button('remove').title = removed ? 'Put back' : 'Remove';
      el.querySelectorAll('button').forEach(b => b.setAttribute('aria-label', `${b.title}, page ${index + 1}`));
    });

    page.querySelector('#totals-in').textContent = formatNum(sheets.length);
    page.querySelector('#totals-removed').textContent = formatNum(sheets.length - position);
    page.querySelector('#totals-out').textContent = formatNum(position);
  }

  function move(from, to) {
    if (to < 0 || to >= sheets.length || from === to) return;
    const [sheet] = sheets.splice(from, 1);
    sheets.splice(to, 0, sheet);
    grid.insertBefore(sheet.el, sheets[to + 1]?.el || null);
    update();
  }

  grid.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const at = sheets.findIndex(s => s.el === button.closest('.sheet'));
    const sheet = sheets[at];

    switch (button.dataset.do) {
      case 'back':    move(at, at - 1); break;
      case 'forward': move(at, at + 1); break;
      case 'rotate':  sheet.turn += 90; update(); break;
      case 'remove':  sheet.removed = !sheet.removed; update(); break;
    }
    // Moving an element drops its focus; keep it so the button can be pressed again.
    if (!button.disabled) button.focus({ preventScroll: true });
    announce.textContent = `Page ${sheet.index + 1}: ${sheet.removed ? 'removed' : `position ${sheets.indexOf(sheet) + 1}, turned ${sheet.turn % 360} degrees`}`;
  });

  /* Drag and drop: a line shows where the page will land */
  const clearMarks = () => grid.querySelectorAll('.drop-before, .drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
  const isAfter = (e, el) => {
    const box = el.getBoundingClientRect();
    return e.clientX > box.left + box.width / 2;
  };
  grid.addEventListener('dragstart', (e) => {
    dragged = sheets.find(s => s.el === e.target.closest('.sheet'));
    dragged.el.classList.add('is-dragged');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ''); // Firefox won't start a drag without data
  });
  grid.addEventListener('dragover', (e) => {
    const over = e.target.closest('.sheet');
    if (!dragged) return;
    e.preventDefault();
    clearMarks();
    if (over && over !== dragged.el) over.classList.add(isAfter(e, over) ? 'drop-after' : 'drop-before');
  });
  grid.addEventListener('drop', (e) => {
    const over = e.target.closest('.sheet');
    if (!dragged) return;
    e.preventDefault();
    if (!over || over === dragged.el) return;
    const from = sheets.indexOf(dragged);
    let to = sheets.findIndex(s => s.el === over) + (isAfter(e, over) ? 1 : 0);
    if (from < to) to--;
    move(from, to);
  });
  grid.addEventListener('dragend', () => {
    clearMarks();
    dragged?.el.classList.remove('is-dragged');
    dragged = null;
  });

  function startOver() {
    observer.disconnect();
    sheets = Array.from({ length: source.pdf.numPages }, (_, i) => makeSheet(i));
    grid.replaceChildren(...sheets.map(s => s.el));
    sheets.forEach(s => observer.observe(s.el));
    update();
  }

  function closeFile() {
    observer.disconnect();
    source?.pdf.destroy();
    source = null;
    sheets = [];
    grid.replaceChildren();
    workArea.hidden = true;
    result.hidden = true;
  }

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
    page.querySelector('#slip-b-count').textContent = `01 ITEM · ${formatBytes(file.size)}`;
    page.querySelector('#file-name').textContent = file.name;
    page.querySelector('#file-size').textContent = `${plural(source.pdf.numPages, 'page')} · ${formatBytes(file.size)}`;
    workArea.hidden = false;
    startOver();
  }

  page.querySelector('#remove-file').addEventListener('click', closeFile);
  page.querySelector('#reset').addEventListener('click', startOver);
  page.querySelector('#rotate-all').addEventListener('click', () => {
    sheets.forEach(s => { if (!s.removed) s.turn += 90; });
    update();
  });

  saveBtn.addEventListener('click', async () => {
    const order = sheets.filter(s => !s.removed).map(({ index, turn }) => ({ index, turn: turn % 360 }));
    if (!order.length) {
      showToast('Keep at least one page', 'error');
      return;
    }
    if (order.length === sheets.length && order.every((s, i) => s.index === i && !s.turn)) {
      showToast('Nothing has changed yet. Move, rotate, or remove a page first.', 'error');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner"></span> Rearranging...';
    try {
      const pdfDoc = await openForEditing(source.bytes);
      arrangePages(pdfDoc, order);
      const blob = new Blob([await savePdf(pdfDoc)], { type: 'application/pdf' });
      const fileName = `${baseName(source.file.name)}-organized.pdf`;

      result.hidden = false;
      result.innerHTML = `
        <h3>✓ PDF Rearranged!</h3>
        <p>${plural(order.length, 'page')} · ${formatBytes(blob.size)}</p>
        <button class="btn btn-primary" id="download-result">⬇ Download PDF</button>
      `;
      result.querySelector('#download-result').addEventListener('click', () => saveAs(blob, fileName));
      showToast(`${plural(order.length, 'page')} ready to download`);
    } catch (err) {
      console.error(err);
      showToast('Failed to rearrange the PDF: ' + err.message, 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerHTML = 'Rearrange &amp; Export →';
    }
  });

  return page;
}
