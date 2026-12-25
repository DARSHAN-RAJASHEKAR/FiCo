import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';
import { baseName, escapeHtml, formatBytes, formatNum, plural } from '../lib/format.js';
import { canEncodeWebp, drawToCanvas, encode, openImage } from '../lib/images.js';

const FORMATS = {
  jpeg: { type: 'image/jpeg', ext: '.jpg',  label: 'JPG' },
  png:  { type: 'image/png',  ext: '.png',  label: 'PNG' },
  webp: { type: 'image/webp', ext: '.webp', label: 'WebP' },
};

const FORMAT_NOTES = {
  jpeg: 'Opens everywhere. See-through areas become white.',
  png: 'Loses no detail and keeps see-through areas, but photos get much bigger.',
  webp: 'Small files that keep see-through areas. A few older apps can\'t open it.',
};

const numberThumb = i => `<div class="file-item-thumb is-number">${formatNum(i + 1)}</div>`;

export function renderConvertImage() {
  let files = [];
  const webpWorks = canEncodeWebp();

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 13</span>
      <h1>Convert Image.</h1>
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
            <span>SLIP C · OPTIONS &amp; PREFERENCES</span>
            <span>SELECT ONE</span>
          </div>
          <div class="opt-group">
            <div class="opt-label">Convert to</div>
            <label class="opt-row"><input type="radio" name="format" value="jpeg" checked/><span class="box">JPG</span></label>
            <label class="opt-row"><input type="radio" name="format" value="png"/><span class="box">PNG</span></label>
            <label class="opt-row ${webpWorks ? '' : 'is-off'}"><input type="radio" name="format" value="webp" ${webpWorks ? '' : 'disabled'}/><span class="box">WebP${webpWorks ? '' : ' · not available in this browser'}</span></label>
          </div>
          <div class="opt-group">
            <div class="opt-label">Quality · JPG and WebP</div>
            <label class="opt-row"><input type="radio" name="quality" value="95"/><span class="box">Best · 95%</span></label>
            <label class="opt-row"><input type="radio" name="quality" value="85" checked/><span class="box">Standard · 85%</span></label>
            <label class="opt-row"><input type="radio" name="quality" value="70"/><span class="box">Small file · 70%</span></label>
          </div>
          <div class="opt-hint is-wide"><span id="format-note">${FORMAT_NOTES.jpeg}</span> Location and camera details are left out of the new files.</div>
        </div>

        <div class="bureau-slip is-totals">
          <div class="bureau-slip-head">
            <span>SLIP D · TOTALS</span>
            <span>EST. ONLY</span>
          </div>
          <div class="bureau-slip-row"><span class="k">total input size</span><span class="d"></span><span class="v" id="totals-size">-</span></div>
          <div class="bureau-slip-row bureau-totals"><span class="k">TOTAL</span><span class="d"></span><span class="v" id="totals-output">-</span></div>
        </div>

        <button id="convert-btn" class="btn btn-primary btn-large btn-convert">Convert &amp; Export →</button>
      </div>

      <div id="progress-area" hidden>
        <div class="progress-bar"><div class="progress-fill" id="progress-fill"></div></div>
        <div class="progress-text" id="progress-text"></div>
      </div>
      <div id="results" hidden></div>
    </div>
  `;

  const workArea     = page.querySelector('#work-area');
  const fileList     = page.querySelector('#file-list');
  const convertBtn   = page.querySelector('#convert-btn');
  const progressArea = page.querySelector('#progress-area');
  const progressFill = page.querySelector('#progress-fill');
  const progressText = page.querySelector('#progress-text');
  const results      = page.querySelector('#results');

  const checked = (group) => page.querySelector(`input[name="${group}"]:checked`).value;

  page.querySelector('#dropzone-mount').appendChild(createDropzone({
    accept: 'image/*,.heic,.heif,.avif',
    multiple: true,
    icon: '🔄',
    title: 'Drop images to convert.',
    subtitle: 'accepts: heic · png · webp · jpg · avif · gif',
    onFiles: addFiles,
  }));

  page.querySelectorAll('input[name="format"]').forEach(radio => radio.addEventListener('change', updateChoice));

  function updateChoice() {
    page.querySelector('#format-note').textContent = FORMAT_NOTES[checked('format')];
    page.querySelector('#totals-output').textContent = `${formatNum(files.length)} × ${FORMATS[checked('format')].label}`;
  }

  function renderFileList() {
    results.hidden = true;
    workArea.hidden = !files.length;
    if (!files.length) return;

    const totalSize = files.reduce((sum, f) => sum + f.size, 0);
    page.querySelector('#slip-b-count').textContent =
      `${formatNum(files.length)} ITEM${files.length > 1 ? 'S' : ''} · ${formatBytes(totalSize)}`;
    page.querySelector('#totals-size').textContent = formatBytes(totalSize);

    fileList.querySelectorAll('.file-item').forEach(row => row.remove());
    files.forEach((file, i) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        ${numberThumb(i)}
        <div class="file-item-info">
          <div class="file-item-name">${escapeHtml(file.name)}</div>
          <div class="file-item-size">${formatBytes(file.size)}</div>
        </div>
        <button class="file-item-remove" title="Remove" aria-label="Remove ${escapeHtml(file.name)}">✕</button>
      `;
      row.querySelector('.file-item-remove').addEventListener('click', () => {
        files.splice(i, 1);
        renderFileList();
      });
      fileList.appendChild(row);
    });
    updateChoice();
  }

  function addFiles(newFiles) {
    const images = newFiles.filter(f => f.type.startsWith('image/') || /\.(heic|heif|avif)$/i.test(f.name));
    if (images.length < newFiles.length) showToast('Only images can be converted here', 'error');
    files.push(...images);
    renderFileList();
  }

  function showResults(done) {
    const total = done.reduce((sum, d) => sum + d.blob.size, 0);
    results.hidden = false;
    results.innerHTML = `
      <div class="result-section">
        <h3>✓ Conversion Complete!</h3>
        <p>${plural(done.length, 'image')} · ${formatBytes(total)}</p>
      </div>
      <div class="file-list" style="margin-top:var(--space-md)">
        <div class="bureau-slip-head"><span>RESULTS</span><span>${formatBytes(total)}</span></div>
        ${done.map((d, i) => `
          <div class="file-item">
            ${numberThumb(i)}
            <div class="file-item-info">
              <div class="file-item-name">${escapeHtml(d.name)}</div>
              <div class="file-item-size">${d.width} × ${d.height} px · ${formatBytes(d.blob.size)}</div>
            </div>
            <button class="btn btn-secondary download-single" data-index="${i}" aria-label="Download ${escapeHtml(d.name)}">⬇</button>
          </div>
        `).join('')}
      </div>
      ${done.length > 1 ? '<button id="download-all" class="btn btn-primary btn-large btn-convert">⬇ Download All as ZIP</button>' : ''}
    `;
    results.querySelectorAll('.download-single').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = done[Number(btn.dataset.index)];
        saveAs(d.blob, d.name);
      });
    });
    results.querySelector('#download-all')?.addEventListener('click', async () => {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      // Numbered, so photo.heic and photo.png don't both become photo.jpg.
      done.forEach((d, i) => zip.file(`${formatNum(i + 1)}-${d.name}`, d.blob));
      saveAs(await zip.generateAsync({ type: 'blob' }), 'converted-images.zip');
    });
  }

  convertBtn.addEventListener('click', async () => {
    convertBtn.disabled = true;
    convertBtn.innerHTML = '<span class="spinner"></span> Converting...';
    progressArea.hidden = false;
    results.hidden = true;

    const jobs = [...files];
    const { type, ext, label } = FORMATS[checked('format')];
    const quality = Number(checked('quality')) / 100;
    const done = [];

    for (const [i, file] of jobs.entries()) {
      progressText.textContent = `Converting ${i + 1} of ${jobs.length}...`;
      progressFill.style.width = `${(i / jobs.length) * 100}%`;
      try {
        const bitmap = await openImage(file);
        const canvas = drawToCanvas(bitmap, 1, type);
        bitmap.close();
        const blob = await encode(canvas, type, quality);
        if (!blob) throw new Error('image too large for this browser');
        done.push({ name: baseName(file.name) + ext, blob, width: canvas.width, height: canvas.height });
      } catch (err) {
        console.error(err);
        showToast(`Couldn't convert ${file.name}. It may be damaged, or a kind this browser can't open.`, 'error');
      }
    }

    if (done.length) {
      showResults(done);
      showToast(`${plural(done.length, 'image')} converted to ${label}`);
    }
    convertBtn.disabled = false;
    convertBtn.innerHTML = 'Convert &amp; Export →';
    progressArea.hidden = true;
  });

  return page;
}
