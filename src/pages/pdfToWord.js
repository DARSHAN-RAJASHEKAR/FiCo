import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';
import { countPdfPages, pdfToWord } from '../lib/pdfToWord.js';

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function formatNum(n) { return String(n).padStart(2, '0'); }

function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

const MODE_NOTES = {
  text: 'Text, headings, lists, tables and pictures you can edit in Word. Text comes out in black, and complex layouts may shift a little.',
  pictures: 'Every page looks exactly like the PDF, but as a picture: the text can\'t be edited.',
};

export function renderPdfToWord() {
  let files = []; // { file, totalPages }

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 10</span>
      <h1>PDF → Word.</h1>
    </div>
    <div class="tool-card">
      <div id="dropzone-mount"></div>

      <div id="file-list-section" style="display:none">
        <div class="file-list" id="file-list">
          <div class="bureau-slip-head">
            <span>SLIP B · MATERIALS ENUMERATED</span>
            <span id="slip-b-count"></span>
          </div>
        </div>
      </div>

      <div id="options-section" style="display:none">
        <div class="options-bar bureau-opts">
          <div class="bureau-slip-head">
            <span>SLIP C · OPTIONS &amp; PREFERENCES</span>
            <span>SELECT ONE</span>
          </div>
          <div class="opt-group">
            <div class="opt-label">Convert to</div>
            <label class="opt-row"><input type="radio" name="mode" value="text" checked/><span class="box">Editable text</span></label>
            <label class="opt-row"><input type="radio" name="mode" value="pictures"/><span class="box">Exact look · as pictures</span></label>
          </div>
          <div class="opt-group">
            <div class="opt-label">What you get</div>
            <div class="opt-hint" id="mode-note">${MODE_NOTES.text}</div>
          </div>
        </div>
      </div>

      <div id="totals-section" class="bureau-slip is-totals" style="display:none">
        <div class="bureau-slip-head">
          <span>SLIP D · TOTALS</span>
          <span>EST. ONLY</span>
        </div>
        <div class="bureau-slip-row"><span class="k">pages to convert</span><span class="d"></span><span class="v" id="totals-pages">-</span></div>
        <div class="bureau-slip-row bureau-totals"><span class="k">TOTAL</span><span class="d"></span><span class="v" id="totals-output">-</span></div>
      </div>

      <button id="convert-btn" class="btn btn-primary btn-large btn-convert" style="display:none">
        Transcribe &amp; Export →
      </button>
      <div id="progress-area" style="display:none">
        <div class="progress-bar"><div class="progress-fill" id="progress-fill"></div></div>
        <div class="progress-text" id="progress-text">Loading PDF...</div>
      </div>
      <div id="result" class="result-section" style="display:none"></div>
    </div>
  `;

  const dropzoneMount   = page.querySelector('#dropzone-mount');
  const fileListSection = page.querySelector('#file-list-section');
  const fileList        = page.querySelector('#file-list');
  const slipBCount      = page.querySelector('#slip-b-count');
  const optionsSection  = page.querySelector('#options-section');
  const modeNote        = page.querySelector('#mode-note');
  const totalsSection   = page.querySelector('#totals-section');
  const totalsPages     = page.querySelector('#totals-pages');
  const totalsOutput    = page.querySelector('#totals-output');
  const convertBtn      = page.querySelector('#convert-btn');
  const progressArea    = page.querySelector('#progress-area');
  const progressFill    = page.querySelector('#progress-fill');
  const progressText    = page.querySelector('#progress-text');
  const result          = page.querySelector('#result');

  const dropzone = createDropzone({
    accept: 'application/pdf,.pdf',
    multiple: true,
    icon: '📘',
    title: 'Drop your PDFs here.',
    subtitle: 'accepts: pdf · multiple files supported',
    onFiles: addFiles,
  });
  dropzoneMount.appendChild(dropzone);

  function getMode() {
    return page.querySelector('input[name="mode"]:checked').value;
  }

  page.querySelectorAll('input[name="mode"]').forEach(radio => {
    radio.addEventListener('change', () => { modeNote.textContent = MODE_NOTES[getMode()]; });
  });

  function renderFileList() {
    result.style.display = 'none';

    const display = files.length ? 'block' : 'none';
    fileListSection.style.display = display;
    optionsSection.style.display  = display;
    totalsSection.style.display   = display;
    convertBtn.style.display      = files.length ? 'flex' : 'none';
    if (!files.length) return;

    const totalSize = files.reduce((s, f) => s + f.file.size, 0);
    slipBCount.textContent =
      `${formatNum(files.length)} ITEM${files.length > 1 ? 'S' : ''} · ${formatBytes(totalSize)}`;

    const head = fileList.querySelector('.bureau-slip-head');
    fileList.innerHTML = '';
    fileList.appendChild(head);

    files.forEach((f, i) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        <div class="file-item-thumb" style="display:flex;align-items:center;justify-content:center;
          font-family:var(--font-mono);font-weight:700;font-size:13px;color:var(--ink-2)">
          ${formatNum(i + 1)}
        </div>
        <div class="file-item-info">
          <div class="file-item-name">${escapeHtml(f.file.name)}</div>
          <div class="file-item-size">${plural(f.totalPages, 'page')} · ${formatBytes(f.file.size)}</div>
        </div>
        <button class="file-item-remove" title="Remove">✕</button>
      `;
      row.querySelector('.file-item-remove').addEventListener('click', () => {
        files.splice(i, 1);
        renderFileList();
      });
      fileList.appendChild(row);
    });

    totalsPages.textContent  = formatNum(files.reduce((s, f) => s + f.totalPages, 0));
    totalsOutput.textContent = `${formatNum(files.length)} WORD FILE${files.length > 1 ? 'S' : ''}`;
  }

  async function addFiles(newFiles) {
    const valid = newFiles.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!valid.length) {
      showToast('Please select valid PDF files', 'error');
      return;
    }

    for (const file of valid) {
      try {
        files.push({ file, totalPages: await countPdfPages(file) });
      } catch (err) {
        console.error(err);
        showToast(err.name === 'PasswordException'
          ? `${file.name} is password-protected. Remove the password with Unlock PDF first.`
          : `Failed to load ${file.name}`, 'error');
      }
    }

    renderFileList();
  }

  convertBtn.addEventListener('click', async () => {
    if (!files.length) return;

    convertBtn.disabled = true;
    convertBtn.innerHTML = '<span class="spinner"></span> Transcribing...';
    progressArea.style.display = 'block';
    progressFill.style.width = '0%';
    result.style.display = 'none';

    const jobs = [...files];
    const asPictures = getMode() === 'pictures';
    const totalPages = jobs.reduce((s, f) => s + f.totalPages, 0);

    try {
      const outputs = [];
      let donePages = 0;
      let picturePages = 0;

      for (const { file, totalPages: count } of jobs) {
        const baseName = file.name.replace(/\.pdf$/i, '');
        const out = await pdfToWord(file, {
          asPictures,
          onPage: n => {
            progressFill.style.width = `${((donePages + n) / totalPages) * 100}%`;
            progressText.textContent = `Reading ${baseName}, page ${n} of ${count}...`;
          },
        });
        donePages += count;
        picturePages += out.picturePages;
        outputs.push({ name: `${baseName}.docx`, blob: out.blob });
      }

      let { name, blob } = outputs[0];
      if (outputs.length > 1) {
        progressText.textContent = 'Packaging archive...';
        const zip = new JSZip();
        // Numbered, so two PDFs with the same name don't overwrite each other.
        outputs.forEach((o, i) => zip.file(`${formatNum(i + 1)}-${o.name}`, o.blob));
        name = 'pdf-to-word.zip';
        blob = await zip.generateAsync({ type: 'blob' });
      }

      const scanNote = !asPictures && picturePages
        ? `<p>${plural(picturePages, 'page')} had no selectable text (probably a scan) and went in as ${picturePages > 1 ? 'pictures' : 'a picture'}.</p>`
        : '';
      result.style.display = 'block';
      result.innerHTML = `
        <h3>✓ Word ${outputs.length > 1 ? 'Files' : 'File'} Ready!</h3>
        <p>${plural(totalPages, 'page')} · ${formatBytes(blob.size)}</p>
        ${scanNote}
        <button class="btn btn-primary" id="download-result">⬇ Download ${outputs.length > 1 ? 'ZIP' : 'DOCX'}</button>
      `;
      result.querySelector('#download-result').addEventListener('click', () => saveAs(blob, name));

      showToast(`${plural(outputs.length, 'Word file')} created!`);
    } catch (err) {
      console.error(err);
      showToast('Failed to convert: ' + err.message, 'error');
    } finally {
      convertBtn.disabled = false;
      convertBtn.innerHTML = 'Transcribe &amp; Export →';
      progressArea.style.display = 'none';
    }
  });

  return page;
}
