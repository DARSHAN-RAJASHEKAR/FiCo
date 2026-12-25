import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { bindTargetSize, targetSizeMarkup } from '../components/targetSize.js';
import { showToast } from '../components/toast.js';
import { compressPdf } from '../lib/compressPdf.js';
import { baseName, escapeHtml, formatBytes, formatNum, percentChange, plural } from '../lib/format.js';
import { openErrorMessage, openForEditing } from '../lib/pdfDocument.js';

const numberThumb = i => `<div class="file-item-thumb is-number">${formatNum(i + 1)}</div>`;

export function renderCompressPdf() {
  let files = []; // { file, pages }

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 11</span>
      <h1>Compress PDF.</h1>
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
            <div class="opt-label">Quality or file size</div>
            <label class="opt-row"><input type="radio" name="quality" value="light"/><span class="box">Light · best looking</span></label>
            <label class="opt-row"><input type="radio" name="quality" value="balanced" checked/><span class="box">Balanced</span></label>
            <label class="opt-row"><input type="radio" name="quality" value="strong"/><span class="box">Strong · smallest</span></label>
            ${targetSizeMarkup('PDF', 'Only the pictures inside the PDF are compressed, so the text stays sharp and selectable.')}
          </div>
          <div class="opt-group">
            <div class="opt-label">If the target size is out of reach</div>
            <label class="opt-row"><input type="radio" name="fallback" value="text" checked/><span class="box">Keep the text selectable</span></label>
            <label class="opt-row"><input type="radio" name="fallback" value="pictures"/><span class="box">Turn pages into pictures</span></label>
            <div class="opt-hint">Pictures can get much smaller, but the text can't be selected or searched afterwards.</div>
          </div>
        </div>

        <div class="bureau-slip is-totals">
          <div class="bureau-slip-head">
            <span>SLIP D · TOTALS</span>
            <span>EST. ONLY</span>
          </div>
          <div class="bureau-slip-row"><span class="k">pages</span><span class="d"></span><span class="v" id="totals-pages">-</span></div>
          <div class="bureau-slip-row"><span class="k">total input size</span><span class="d"></span><span class="v" id="totals-size">-</span></div>
          <div class="bureau-slip-row bureau-totals"><span class="k">TOTAL</span><span class="d"></span><span class="v" id="totals-output">-</span></div>
        </div>

        <button id="compress-btn" class="btn btn-primary btn-large btn-convert">Compress &amp; Export →</button>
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
  const totalsOutput = page.querySelector('#totals-output');
  const compressBtn  = page.querySelector('#compress-btn');
  const progressArea = page.querySelector('#progress-area');
  const progressFill = page.querySelector('#progress-fill');
  const progressText = page.querySelector('#progress-text');
  const results      = page.querySelector('#results');

  page.querySelector('#dropzone-mount').appendChild(createDropzone({
    accept: 'application/pdf,.pdf',
    multiple: true,
    icon: '📦',
    title: 'Drop PDFs to compress.',
    subtitle: 'accepts: pdf · multiple files supported',
    onFiles: addFiles,
  }));

  const target = bindTargetSize(page, {
    noun: 'PDF',
    getSizes: () => files.map(f => f.file.size),
    onChange: updateTotals,
  });

  function updateTotals() {
    const outcome = target.isOn() && !target.problem() ? `under ${target.label()}` : 'compressed';
    totalsOutput.textContent = `${formatNum(files.length)} × ${outcome}`;
  }

  function renderFileList() {
    results.hidden = true;
    workArea.hidden = !files.length;
    if (!files.length) return;

    const totalSize = files.reduce((sum, f) => sum + f.file.size, 0);
    page.querySelector('#slip-b-count').textContent =
      `${formatNum(files.length)} ITEM${files.length > 1 ? 'S' : ''} · ${formatBytes(totalSize)}`;

    fileList.querySelectorAll('.file-item').forEach(row => row.remove());
    files.forEach((f, i) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        ${numberThumb(i)}
        <div class="file-item-info">
          <div class="file-item-name">${escapeHtml(f.file.name)}</div>
          <div class="file-item-size">${plural(f.pages, 'page')} · ${formatBytes(f.file.size)}</div>
        </div>
        <button class="file-item-remove" title="Remove" aria-label="Remove ${escapeHtml(f.file.name)}">✕</button>
      `;
      row.querySelector('.file-item-remove').addEventListener('click', () => {
        files.splice(i, 1);
        renderFileList();
      });
      fileList.appendChild(row);
    });

    page.querySelector('#totals-pages').textContent = formatNum(files.reduce((sum, f) => sum + f.pages, 0));
    page.querySelector('#totals-size').textContent = formatBytes(totalSize);
    target.filesChanged();
  }

  async function addFiles(newFiles) {
    for (const file of newFiles) {
      try {
        const pdfDoc = await openForEditing(new Uint8Array(await file.arrayBuffer()));
        files.push({ file, pages: pdfDoc.getPageCount() });
      } catch (err) {
        console.error(err);
        showToast(openErrorMessage(file.name, err), 'error');
      }
    }
    renderFileList();
  }

  const picturesAllowed = () => page.querySelector('input[name="fallback"]:checked').value === 'pictures';

  function describe({ from, to, kept, fits, asPictures, isRough }) {
    const change = kept ? formatBytes(to) : `${formatBytes(from)} → ${formatBytes(to)} (${percentChange(from, to)})`;
    if (!fits) return `${change} · can't get under ${target.label()}${picturesAllowed() ? ', even as pictures' : ' with its text kept'}`;
    if (kept) return `${change} · ${target.isOn() ? `already under ${target.label()}` : 'this setting doesn\'t make it smaller'}, left as is`;
    if (!asPictures) return change;
    return `${change} · pages are now pictures${isRough ? ', and small text may be hard to read' : ''}`;
  }

  function showResults(outputs) {
    const from = outputs.reduce((sum, o) => sum + o.from, 0);
    const to   = outputs.reduce((sum, o) => sum + o.to, 0);
    const missed = outputs.filter(o => !o.fits).length;
    const isSame = to === from;
    const canTryPictures = (missed > 0 || isSame) && !(target.isOn() && picturesAllowed());

    results.hidden = false;
    results.innerHTML = `
      <div class="result-section ${missed ? 'is-missed' : isSame ? 'is-same' : ''}">
        <h3>${missed ? `Not under ${target.label()} yet.` : to < from ? '✓ Compression Complete!' : 'This setting doesn\'t make it smaller.'}</h3>
        <p>${isSame ? formatBytes(from) : `${formatBytes(from)} → ${formatBytes(to)}`}${to < from ? ` · saved ${Math.round((1 - to / from) * 100)}%` : ''}</p>
        ${canTryPictures ? `
          <p>The size probably comes from text, fonts, or drawings. Those only shrink if the pages become pictures, and then the text can't be selected or searched.</p>
          <div class="result-actions"><button class="btn btn-primary" id="as-pictures">Get under ${target.label()} anyway</button></div>` : ''}
      </div>
      <div class="file-list" style="margin-top:var(--space-md)">
        <div class="bureau-slip-head"><span>RESULTS</span><span>${isSame ? 'UNCHANGED' : percentChange(from, to)}</span></div>
        ${outputs.map((o, i) => `
          <div class="file-item">
            ${numberThumb(i)}
            <div class="file-item-info">
              <div class="file-item-name">${escapeHtml(o.name)}</div>
              <div class="file-item-size">${describe(o)}</div>
            </div>
            <button class="btn btn-secondary download-single" data-index="${i}" aria-label="Download ${escapeHtml(o.name)}">⬇</button>
          </div>
        `).join('')}
      </div>
      ${outputs.length > 1 ? '<button id="download-all" class="btn btn-primary btn-large btn-convert">⬇ Download All as ZIP</button>' : ''}
    `;

    results.querySelector('#as-pictures')?.addEventListener('click', () => {
      page.querySelector('input[name="fallback"][value="pictures"]').checked = true;
      target.turnOn();
      compressBtn.click();
    });
    results.querySelectorAll('.download-single').forEach(btn => {
      btn.addEventListener('click', () => {
        const o = outputs[Number(btn.dataset.index)];
        saveAs(o.blob, o.name);
      });
    });
    results.querySelector('#download-all')?.addEventListener('click', async () => {
      const zip = new JSZip();
      // Numbered, so two PDFs with the same name don't overwrite each other.
      outputs.forEach((o, i) => zip.file(`${formatNum(i + 1)}-${o.name}`, o.blob));
      saveAs(await zip.generateAsync({ type: 'blob' }), 'compressed-pdfs.zip');
    });

    if (missed) showToast(`${plural(missed, 'PDF')} couldn't get under ${target.label()}`, 'error');
    else if (to < from) showToast(`Saved ${Math.round((1 - to / from) * 100)}%`);
  }

  compressBtn.addEventListener('click', async () => {
    const problem = target.problem();
    if (problem) {
      showToast(problem, 'error');
      target.focus();
      return;
    }

    compressBtn.disabled = true;
    compressBtn.innerHTML = '<span class="spinner"></span> Compressing...';
    progressArea.hidden = false;
    results.hidden = true;

    const jobs = [...files];
    const targetBytes = target.isOn() ? target.bytes() : 0;
    const options = {
      level: page.querySelector('input[name="quality"]:checked').value,
      targetBytes,
      allowPictures: picturesAllowed(),
    };

    try {
      const outputs = [];
      for (const [i, { file }] of jobs.entries()) {
        const original = { name: file.name, blob: file, from: file.size, to: file.size, fits: true, kept: true };
        if (targetBytes && file.size <= targetBytes) {
          outputs.push(original);
          continue;
        }
        const out = await compressPdf(new Uint8Array(await file.arrayBuffer()), {
          ...options,
          onProgress: (message, fraction) => {
            progressText.textContent = jobs.length > 1 ? `File ${i + 1} of ${jobs.length}: ${message}` : message;
            if (fraction !== undefined) progressFill.style.width = `${fraction * 100}%`;
          },
        });
        // A percent or two isn't worth a new file, unless it was enough to reach the target.
        const isWorthIt = out.bytes.length < file.size * (targetBytes && out.fits ? 1 : 0.98);
        outputs.push(!isWorthIt ? { ...original, fits: out.fits } : {
          name: `${baseName(file.name)}-compressed.pdf`,
          blob: new Blob([out.bytes], { type: 'application/pdf' }),
          from: file.size,
          to: out.bytes.length,
          fits: out.fits,
          asPictures: out.asPictures,
          isRough: out.isRough,
        });
      }
      showResults(outputs);
    } catch (err) {
      console.error(err);
      showToast('Compression failed: ' + err.message, 'error');
    } finally {
      compressBtn.disabled = false;
      compressBtn.innerHTML = 'Compress &amp; Export →';
      progressArea.hidden = true;
    }
  });

  return page;
}
