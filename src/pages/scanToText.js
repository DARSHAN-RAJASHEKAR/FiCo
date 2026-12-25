import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';
import { baseName, escapeHtml, formatBytes, formatNum, plural } from '../lib/format.js';
import { HARD_TO_READ, LANGUAGES, closePages, listPages, makeSearchablePdf, readPages } from '../lib/ocr.js';
import { openErrorMessage, openForEditing } from '../lib/pdfDocument.js';

const isPdf = file => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
const isImage = file => file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name);

export function renderScanToText() {
  let files = []; // { file, pages }
  let read = [];  // the pages of the last run
  let stop;       // ends the current run

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 16</span>
      <h1>Scan → Text.</h1>
    </div>
    <div class="tool-card">
      <div id="dropzone-mount"></div>

      <div id="work-area" hidden>
        <div class="file-list" id="file-list">
          <div class="bureau-slip-head">
            <span>SLIP B · MATERIALS ENUMERATED</span>
            <span id="slip-b-count"></span>
          </div>
        </div>

        <div class="options-bar bureau-opts">
          <div class="bureau-slip-head">
            <span>SLIP C · LANGUAGE</span>
            <span>SELECT ONE</span>
          </div>
          <div class="opt-group">
            <label class="opt-label" for="language">Language on the page</label>
            <div class="opt-line is-centered">
              <div class="select-wrapper">
                <select id="language">
                  ${Object.entries(LANGUAGES).map(([code, label]) => `<option value="${code}">${label}</option>`).join('')}
                </select>
              </div>
              <label class="opt-row" id="with-english-row" hidden><input type="checkbox" id="with-english" checked/><span class="box">Also has English</span></label>
            </div>
          </div>
          <div class="opt-hint is-wide">Files are read in this order and joined into one document. The first time you use a language, its file (up to 3 MB) is downloaded. Your scans stay on this device.</div>
        </div>

        <button id="read-btn" class="btn btn-primary btn-large btn-convert">Read &amp; Transcribe →</button>
      </div>

      <div id="progress-area" hidden>
        <div class="progress-bar"><div class="progress-fill" id="progress-fill"></div></div>
        <div class="progress-text" id="progress-text"></div>
        <div class="progress-cancel"><button class="btn btn-secondary btn-sm" id="cancel-btn">Cancel</button></div>
      </div>

      <div id="results" hidden>
        <div class="result-section">
          <h3 id="result-title"></h3>
          <p id="result-note"></p>
          <div class="result-actions">
            <button class="btn btn-primary" id="download-pdf">⬇ Searchable PDF</button>
            <button class="btn btn-secondary" id="download-txt">⬇ Text file</button>
            <button class="btn btn-secondary" id="copy-text">Copy text</button>
          </div>
        </div>
        <label class="opt-label transcript-label" for="transcript">Transcript · fix any mistakes here before you copy or save the text</label>
        <textarea id="transcript" class="bureau-textarea" rows="16" spellcheck="false"></textarea>
      </div>
    </div>
  `;

  const $ = selector => page.querySelector(selector);
  const fileList = $('#file-list');
  const readBtn = $('#read-btn');
  const results = $('#results');
  const transcript = $('#transcript');

  $('#dropzone-mount').appendChild(createDropzone({
    accept: 'application/pdf,.pdf,image/*,.heic,.heif',
    multiple: true,
    icon: '🔎',
    title: 'Drop scans or photos here.',
    subtitle: 'accepts: pdf · jpg · png · heic · webp',
    onFiles: addFiles,
  }));

  $('#language').addEventListener('change', (e) => {
    $('#with-english-row').hidden = e.target.value === 'eng';
  });

  function renderFileList() {
    results.hidden = true;
    $('#work-area').hidden = !files.length;
    const total = files.reduce((sum, f) => sum + f.pages, 0);
    $('#slip-b-count').textContent = `${formatNum(files.length)} ITEM${files.length === 1 ? '' : 'S'} · ${plural(total, 'page')}`;

    fileList.querySelectorAll('.file-item').forEach(row => row.remove());
    files.forEach(({ file, pages }, i) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        <div class="file-item-thumb is-number">${formatNum(i + 1)}</div>
        <div class="file-item-info">
          <div class="file-item-name">${escapeHtml(file.name)}</div>
          <div class="file-item-size">${plural(pages, 'page')} · ${formatBytes(file.size)}</div>
        </div>
        <button class="file-item-remove" title="Remove" aria-label="Remove ${escapeHtml(file.name)}">✕</button>
      `;
      row.querySelector('.file-item-remove').addEventListener('click', () => {
        files.splice(i, 1);
        renderFileList();
      });
      fileList.appendChild(row);
    });
  }

  async function addFiles(newFiles) {
    for (const file of newFiles) {
      if (isPdf(file)) {
        try {
          files.push({ file, pages: (await openForEditing(new Uint8Array(await file.arrayBuffer()))).getPageCount() });
        } catch (err) {
          console.error(err);
          showToast(openErrorMessage(file.name, err), 'error');
        }
      } else if (isImage(file)) {
        files.push({ file, pages: 1 });
      } else {
        showToast(`${file.name} isn't a PDF or a picture`, 'error');
      }
    }
    renderFileList();
  }

  function showResults() {
    const text = read.map(p => p.text).filter(Boolean).join('\n\n\n');
    const words = text.split(/\s+/).filter(Boolean).length;
    const hard = read.flatMap((p, i) => (p.text && p.confidence < HARD_TO_READ ? [i + 1] : []));
    const notes = [];
    if (hard.length) notes.push(`${hard.length > 1 ? 'Pages' : 'Page'} ${hard.join(', ')} ${hard.length > 1 ? 'were' : 'was'} hard to read, so check ${hard.length > 1 ? 'them' : 'it'} against the original.`);
    if (read.some(p => p.pdf && p.confidence === undefined)) notes.push('Pages that already had real text were copied as they are.');

    transcript.value = text;
    results.hidden = false;
    $('#result-title').textContent = words ? `✓ ${words.toLocaleString()} ${words === 1 ? 'Word' : 'Words'} Transcribed!` : 'No text found.';
    $('#result-note').textContent = words
      ? notes.join(' ') || plural(read.length, 'page')
      : 'Check that the picture is sharp, the right way up, and that the language matches.';
    results.querySelector('.result-section').classList.toggle('is-empty', !words);
    results.scrollIntoView({ block: 'nearest' });
  }

  $('#cancel-btn').addEventListener('click', () => {
    stop.abort();
  });

  readBtn.addEventListener('click', async () => {
    stop = new AbortController();
    readBtn.disabled = true;
    readBtn.innerHTML = '<span class="spinner"></span> Transcribing...';
    $('#progress-area').hidden = false;
    $('#progress-fill').style.width = '0%';
    $('#progress-text').textContent = 'Opening the files...';
    results.hidden = true;

    const language = $('#language').value;
    const languages = language !== 'eng' && $('#with-english').checked ? [language, 'eng'] : [language];

    let pages = [];
    try {
      closePages(read);
      read = [];
      pages = await listPages(files.map(f => f.file));
      await readPages(pages, {
        languages,
        signal: stop.signal,
        onProgress: (message, fraction) => {
          if (!page.isConnected) stop.abort(); // leaving the page stops the work too
          $('#progress-text').textContent = message;
          $('#progress-fill').style.width = `${fraction * 100}%`;
        },
      });
      read = pages;
      showResults();
    } catch (err) {
      closePages(pages);
      if (stop.signal.aborted) return;
      console.error(err);
      showToast('Failed to read the scan: ' + (err.message || err), 'error');
    } finally {
      readBtn.disabled = false;
      readBtn.innerHTML = 'Read &amp; Transcribe →';
      $('#progress-area').hidden = true;
    }
  });

  const outputName = () => baseName(read[0].file.name);

  $('#download-pdf').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      saveAs(await makeSearchablePdf(read), `${outputName()}-searchable.pdf`);
    } catch (err) {
      console.error(err);
      showToast('Failed to make the PDF: ' + err.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  $('#download-txt').addEventListener('click', () => {
    saveAs(new Blob([transcript.value], { type: 'text/plain;charset=utf-8' }), `${outputName()}.txt`);
  });

  $('#copy-text').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(transcript.value);
      showToast('Text copied');
    } catch {
      transcript.select();
      showToast('Press Ctrl+C or ⌘C to copy the selected text', 'error');
    }
  });

  return page;
}
