import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';
import { canCutFine, openCutter } from '../lib/cutout.js';
import { baseName, escapeHtml, formatBytes, formatNum, plural } from '../lib/format.js';
import { encode } from '../lib/images.js';

export function renderRemoveBackground() {
  let files = [];
  let done = []; // { name, blob, width, height }: see-through PNGs
  let stop;      // ends the current run

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 17</span>
      <h1>Remove Background.</h1>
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
            <div class="opt-label">Cut</div>
            <label class="opt-row"><input type="radio" name="cut" value="quick" checked/><span class="box">Quick · good for most photos</span></label>
            <label class="opt-row"><input type="radio" name="cut" value="fine"/><span class="box">Fine · cleaner hair and thin parts</span></label>
          </div>
          <div class="opt-group">
            <div class="opt-label">New background</div>
            <label class="opt-row"><input type="radio" name="backing" value="none" checked/><span class="box">See-through · PNG</span></label>
            <label class="opt-row"><input type="radio" name="backing" value="white"/><span class="box">White · JPG</span></label>
            <div class="backing-row">
              <label class="opt-row"><input type="radio" name="backing" value="colour"/><span class="box">Colour · JPG</span></label>
              <input type="color" id="colour" value="#b8d4e8" aria-label="Background colour"/>
            </div>
          </div>
          <div class="opt-hint is-wide">The first time, Quick downloads about 10 MB and Fine about 95 MB. Fine can take up to a minute per picture on older computers. Your pictures stay on this device.</div>
        </div>

        <button id="cut-btn" class="btn btn-primary btn-large btn-convert">Cut &amp; Clear →</button>
      </div>

      <div id="progress-area" hidden>
        <div class="progress-bar"><div class="progress-fill" id="progress-fill"></div></div>
        <div class="progress-text" id="progress-text"></div>
        <div class="progress-cancel"><button class="btn btn-secondary btn-sm" id="cancel-btn">Cancel</button></div>
      </div>
      <div id="results" hidden></div>
    </div>
  `;

  const $ = selector => page.querySelector(selector);
  const fileList = $('#file-list');
  const cutBtn = $('#cut-btn');
  const results = $('#results');
  const checked = group => $(`input[name="${group}"]:checked`).value;

  $('#dropzone-mount').appendChild(createDropzone({
    accept: 'image/*,.heic,.heif,.avif',
    multiple: true,
    icon: '🪄',
    title: 'Drop photos to cut out.',
    subtitle: 'accepts: jpg · png · heic · webp · avif',
    onFiles: addFiles,
  }));

  canCutFine().then((can) => {
    if (can) return;
    const fine = $('input[value="fine"]');
    fine.disabled = true;
    fine.closest('.opt-row').classList.add('is-off');
    fine.nextElementSibling.textContent = 'Fine · needs a computer or a newer phone';
  });

  /** The colour behind the subject, or null for see-through. */
  function backing() {
    return { none: null, white: '#ffffff', colour: $('#colour').value }[checked('backing')];
  }
  const showBacking = () => results.style.setProperty('--backing', backing() || 'transparent');
  page.querySelectorAll('input[name="backing"]').forEach(radio => radio.addEventListener('change', showBacking));
  $('#colour').addEventListener('input', () => {
    $('input[value="colour"]').checked = true;
    showBacking();
  });

  function renderFileList() {
    results.hidden = true;
    $('#work-area').hidden = !files.length;
    $('#slip-b-count').textContent =
      `${formatNum(files.length)} ITEM${files.length === 1 ? '' : 'S'} · ${formatBytes(files.reduce((sum, f) => sum + f.size, 0))}`;

    fileList.querySelectorAll('.file-item').forEach(row => row.remove());
    files.forEach((file, i) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        <div class="file-item-thumb is-number">${formatNum(i + 1)}</div>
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
  }

  function addFiles(newFiles) {
    const images = newFiles.filter(f => f.type.startsWith('image/') || /\.(heic|heif|avif)$/i.test(f.name));
    if (images.length < newFiles.length) showToast('Only pictures can be cut out here', 'error');
    files.push(...images);
    renderFileList();
  }

  /** The file to save, on the background chosen right now. */
  async function finish({ name, blob }) {
    const colour = backing();
    if (!colour) return { name: `${name}-cutout.png`, blob };
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return { name: `${name}-cutout.jpg`, blob: await encode(canvas, 'image/jpeg', 0.92) };
  }

  async function downloadAll() {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    // Numbered, so photo.heic and photo.png don't become the same file.
    for (const [i, item] of done.entries()) {
      const { name, blob } = await finish(item);
      zip.file(`${formatNum(i + 1)}-${name}`, blob);
    }
    saveAs(await zip.generateAsync({ type: 'blob' }), 'cutouts.zip');
  }

  function showResults() {
    results.hidden = false;
    results.innerHTML = `
      <div class="result-section">
        <h3>✓ ${plural(done.length, 'Cutout')} Ready!</h3>
        <p>Change the background above and it updates here.</p>
        ${done.length > 1 ? '<div class="result-actions"><button class="btn btn-primary" id="download-all">⬇ Download all as ZIP</button></div>' : ''}
      </div>
      <ul class="cutouts">
        ${done.map((d, i) => `
          <li class="cutout">
            <div class="cutout-frame"><img alt="${escapeHtml(d.name)} without its background" width="${d.width}" height="${d.height}"/></div>
            <div class="file-item-name">${escapeHtml(d.name)}</div>
            <div class="file-item-size">${d.width} × ${d.height} px</div>
            <button class="btn ${done.length > 1 ? 'btn-secondary' : 'btn-primary'}" data-index="${i}" aria-label="Download ${escapeHtml(d.name)}">⬇ Download</button>
          </li>
        `).join('')}
      </ul>
    `;
    results.querySelectorAll('img').forEach((img, i) => {
      img.onload = () => URL.revokeObjectURL(img.src);
      img.src = URL.createObjectURL(done[i].blob);
    });
    results.querySelectorAll('.cutout .btn').forEach(button => button.addEventListener('click', async () => {
      const { name, blob } = await finish(done[Number(button.dataset.index)]);
      saveAs(blob, name);
    }));
    results.querySelector('#download-all')?.addEventListener('click', downloadAll);
    showBacking();
  }

  $('#cancel-btn').addEventListener('click', () => stop.abort());

  cutBtn.addEventListener('click', async () => {
    stop = new AbortController();
    const { signal } = stop;
    const jobs = [...files];
    done = [];
    cutBtn.disabled = true;
    cutBtn.innerHTML = '<span class="spinner"></span> Cutting...';
    results.hidden = true;
    $('#progress-area').hidden = false;

    const report = (message, fraction) => {
      if (!page.isConnected) stop.abort(); // leaving the page stops the work too
      $('#progress-text').textContent = message;
      $('#progress-fill').style.width = `${fraction * 100}%`;
    };

    let cutter;
    try {
      report('Getting the cutting tool ready...', 0);
      cutter = await openCutter(checked('cut'), {
        signal,
        onDownload: (received, total) => report(received < total
          ? `Downloading the cutting tool, first time only: ${formatBytes(received)} of ${formatBytes(total)}`
          : 'Getting the cutting tool ready...', received / total),
      });
      for (const [i, file] of jobs.entries()) {
        report(`Cutting picture ${i + 1} of ${jobs.length}...`, i / jobs.length);
        try {
          const cutout = await cutter.cut(file);
          if (cutout) done.push({ name: baseName(file.name), ...cutout });
          else showToast(`Nothing stands out from the background in ${file.name}`, 'error');
        } catch (err) {
          if (signal.aborted) throw err;
          console.error(err);
          showToast(`Couldn't cut out ${file.name}. It may be damaged, or a kind this browser can't open.`, 'error');
        }
      }
    } catch (err) {
      if (!signal.aborted) {
        console.error(err);
        showToast('Failed to remove the background: ' + err.message, 'error');
      }
    } finally {
      cutter?.close();
      if (done.length) showResults();
      cutBtn.disabled = false;
      cutBtn.innerHTML = 'Cut &amp; Clear →';
      $('#progress-area').hidden = true;
    }
  });

  return page;
}
