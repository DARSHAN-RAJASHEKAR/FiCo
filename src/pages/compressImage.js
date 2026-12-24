import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function formatNum(n) { return String(n).padStart(2, '0'); }

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function percentChange(from, to) {
  const pct = Math.round((1 - to / from) * 100);
  return pct >= 0 ? `−${pct}%` : `+${-pct}%`;
}

// Some browsers can't encode WebP: canvas.toBlob silently returns a PNG instead.
function canEncodeWebp() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return canvas.toDataURL('image/webp').startsWith('data:image/webp');
}

function drawToCanvas(bitmap, scale, type) {
  const canvas = document.createElement('canvas');
  canvas.width  = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (type === 'image/jpeg') {
    // JPEG has no transparency; without this, transparent areas turn black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function encode(canvas, type, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

const MIN_QUALITY = 0.55; // below this, a smaller image looks better than a blurry one
const MAX_QUALITY = 0.95;

// Find the best-looking version that fits in targetBytes: lower the quality
// first, and shrink the dimensions only when quality alone can't get there.
async function compressToTarget(bitmap, type, targetBytes) {
  let scale = 1;
  let smallest = null;

  for (let attempt = 0; attempt < 12; attempt++) {
    const canvas = drawToCanvas(bitmap, scale, type);
    const dims = { width: canvas.width, height: canvas.height };
    const floor = await encode(canvas, type, MIN_QUALITY);

    if (floor && floor.size <= targetBytes) {
      let best = floor;
      let low = MIN_QUALITY;
      let high = MAX_QUALITY;
      for (let i = 0; i < 6; i++) {
        const mid = (low + high) / 2;
        const blob = await encode(canvas, type, mid);
        if (blob && blob.size <= targetBytes) { best = blob; low = mid; }
        else high = mid;
      }
      return { blob: best, ...dims, fits: true };
    }

    if (floor && (!smallest || floor.size < smallest.blob.size)) smallest = { blob: floor, ...dims, fits: false };
    if (canvas.width === 1 && canvas.height === 1) break;

    // File size grows roughly with pixel count, so scale each side by the
    // square root. A null blob means the canvas was too big for this browser.
    scale *= floor ? Math.min(0.95, Math.sqrt(targetBytes / floor.size)) : 0.7;
  }

  if (!smallest) throw new Error('this image is too large for your browser');
  return smallest;
}

export function renderCompressImage() {
  let files = []; // { file, url }

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 06</span>
      <h1>Compress Image.</h1>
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
            <div class="opt-label">Quality or file size</div>
            <label class="opt-row"><input type="radio" name="quality" value="85" checked/><span class="box">High · 85%</span></label>
            <label class="opt-row"><input type="radio" name="quality" value="70"/><span class="box">Standard · 70%</span></label>
            <label class="opt-row"><input type="radio" name="quality" value="50"/><span class="box">Small · 50%</span></label>
            <div class="target-size-row">
              <label class="opt-row"><input type="radio" name="quality" value="target"/><span class="box">Target size</span></label>
              <input type="number" id="target-value" class="bureau-num-input" value="1" min="0" step="any" inputmode="decimal" aria-label="Target size per image" />
              <select id="target-unit" class="bureau-num-input" aria-label="Target size unit">
                <option value="MB">MB</option>
                <option value="KB">KB</option>
              </select>
            </div>
            <div class="opt-hint target-note">
              <span id="target-hint">Target size brings each image under the size you set. Very large photos may also get smaller dimensions.</span>
              <span id="target-error" role="status"></span>
            </div>
          </div>
          <div class="opt-group">
            <div class="opt-label">Output format</div>
            <label class="opt-row"><input type="radio" name="format" value="auto" checked/><span class="box">Auto (keep original)</span></label>
            <label class="opt-row"><input type="radio" name="format" value="jpeg"/><span class="box">JPEG</span></label>
            <label class="opt-row"><input type="radio" name="format" value="webp"/><span class="box">WebP</span></label>
          </div>
        </div>
      </div>

      <div id="totals-section" class="bureau-slip is-totals" style="display:none">
        <div class="bureau-slip-head">
          <span>SLIP D · TOTALS</span>
          <span>EST. ONLY</span>
        </div>
        <div class="bureau-slip-row"><span class="k">images</span><span class="d"></span><span class="v" id="totals-count">-</span></div>
        <div class="bureau-slip-row"><span class="k">total input size</span><span class="d"></span><span class="v" id="totals-size">-</span></div>
        <div class="bureau-slip-row bureau-totals"><span class="k">TOTAL</span><span class="d"></span><span class="v" id="totals-output">-</span></div>
      </div>

      <button id="compress-btn" class="btn btn-primary btn-large btn-convert" style="display:none">
        Compress &amp; Export →
      </button>
      <div id="progress-area" style="display:none">
        <div class="progress-bar"><div class="progress-fill" id="progress-fill"></div></div>
        <div class="progress-text" id="progress-text">Compressing...</div>
      </div>
      <div id="results" style="display:none"></div>
    </div>
  `;

  const dropzoneMount   = page.querySelector('#dropzone-mount');
  const fileListSection = page.querySelector('#file-list-section');
  const fileList        = page.querySelector('#file-list');
  const slipBCount      = page.querySelector('#slip-b-count');
  const optionsSection  = page.querySelector('#options-section');
  const targetValue     = page.querySelector('#target-value');
  const targetUnit      = page.querySelector('#target-unit');
  const targetHint      = page.querySelector('#target-hint');
  const targetError     = page.querySelector('#target-error');
  const totalsSection   = page.querySelector('#totals-section');
  const totalsCount     = page.querySelector('#totals-count');
  const totalsSize      = page.querySelector('#totals-size');
  const totalsOutput    = page.querySelector('#totals-output');
  const compressBtn     = page.querySelector('#compress-btn');
  const progressArea    = page.querySelector('#progress-area');
  const progressFill    = page.querySelector('#progress-fill');
  const progressText    = page.querySelector('#progress-text');
  const results         = page.querySelector('#results');

  const dropzone = createDropzone({
    accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif',
    multiple: true,
    icon: '🗜️',
    title: 'Drop images to compress.',
    subtitle: 'accepts: jpg · png · webp · heic',
    onFiles: addFiles,
  });
  dropzoneMount.appendChild(dropzone);

  function isTargetMode() {
    return page.querySelector('input[name="quality"]:checked')?.value === 'target';
  }

  // 1 MB counts as 1,000,000 bytes, so the result passes upload limits
  // whether the other side counts in thousands or in 1024s.
  function getTargetBytes() {
    return parseFloat(targetValue.value) * (targetUnit.value === 'KB' ? 1000 : 1000000);
  }

  function targetLabel() { return `${parseFloat(targetValue.value)} ${targetUnit.value}`; }

  let targetEdited = false; // once someone types a size, stop suggesting one

  function largestSize() { return Math.max(...files.map(f => f.file.size)); }

  // Until a size is typed, suggest one that suits the upload: 1 MB, or about
  // half the size of a smaller image.
  function suggestTarget() {
    if (targetEdited) return;
    const big = largestSize() > 1.5 * 1048576;
    targetValue.value = big ? 1 : Math.max(1, Number((largestSize() / 2 / 1024).toPrecision(2)));
    targetUnit.value = big ? 'MB' : 'KB';
  }

  // A target at or above the largest image leaves nothing to compress. Compared
  // in the same 1024-based units the file list shows, so the numbers agree.
  function getTargetProblem() {
    if (!isTargetMode() || !files.length) return '';
    const shown = parseFloat(targetValue.value) * (targetUnit.value === 'KB' ? 1024 : 1048576);
    if (!(shown >= largestSize())) return '';
    return `Your ${files.length > 1 ? 'largest image' : 'image'} is only ${formatBytes(largestSize())}. Enter a smaller target size.`;
  }

  function updateTotals() {
    const problem = getTargetProblem();
    targetError.textContent = problem;
    targetHint.style.visibility = problem ? 'hidden' : 'visible';
    targetValue.setAttribute('aria-invalid', String(!!problem));
    const outcome = isTargetMode() && !problem && getTargetBytes() > 0 ? `under ${targetLabel()}` : 'compressed';
    totalsOutput.textContent = `${formatNum(files.length)} × ${outcome}`;
  }

  function selectTargetMode() {
    page.querySelector('input[name="quality"][value="target"]').checked = true;
    updateTotals();
  }

  page.querySelectorAll('input[name="quality"]').forEach(r => r.addEventListener('change', updateTotals));
  targetValue.addEventListener('click', selectTargetMode); // not on focus: tabbing past must not select it
  targetValue.addEventListener('input', () => { targetEdited = true; selectTargetMode(); });
  targetUnit.addEventListener('change', () => { targetEdited = true; selectTargetMode(); });

  function totalBytes() { return files.reduce((s, f) => s + f.file.size, 0); }

  function renderFileList() {
    results.style.display = 'none';

    if (!files.length) {
      fileListSection.style.display = 'none';
      optionsSection.style.display  = 'none';
      totalsSection.style.display   = 'none';
      compressBtn.style.display     = 'none';
      return;
    }

    const tb = totalBytes();
    slipBCount.textContent =
      `${formatNum(files.length)} ITEM${files.length > 1 ? 'S' : ''} · ${formatBytes(tb)}`;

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
          <div class="file-item-size">${formatBytes(f.file.size)}</div>
        </div>
        <button class="file-item-remove" data-index="${i}" title="Remove">✕</button>
      `;
      fileList.appendChild(row);
    });

    fileList.querySelectorAll('.file-item-remove').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.index);
        files.splice(idx, 1);
        renderFileList();
      });
    });

    totalsCount.textContent  = formatNum(files.length);
    totalsSize.textContent   = formatBytes(tb);
    suggestTarget();
    updateTotals();

    fileListSection.style.display = 'block';
    optionsSection.style.display  = 'block';
    totalsSection.style.display   = 'block';
    compressBtn.style.display     = 'flex';
  }

  function isHeic(f) {
    return f.type === 'image/heic' || f.type === 'image/heif' || /\.(heic|heif)$/i.test(f.name);
  }

  async function addFiles(newFiles) {
    const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const converted = [];

    for (const f of newFiles) {
      if (validTypes.includes(f.type)) {
        converted.push(f);
      } else if (isHeic(f)) {
        try {
          const { heicTo } = await import('heic-to');
          const jpgBlob = await heicTo({ blob: f, type: 'image/jpeg', quality: 0.92 });
          converted.push(new File([jpgBlob], f.name.replace(/\.(heic|heif)$/i, '.jpg'), { type: 'image/jpeg' }));
        } catch (err) {
          console.error(err);
          showToast(`Couldn't convert ${f.name}: ${err?.message || err}`, 'error');
        }
      }
    }

    if (!converted.length) {
      showToast('Please select valid images (JPG, PNG, WebP, HEIC)', 'error');
      return;
    }
    converted.forEach(file => files.push({ file }));
    renderFileList();
  }

  function getQuality() {
    return parseInt(page.querySelector('input[name="quality"]:checked')?.value || '70') / 100;
  }

  function getFormat() {
    return page.querySelector('input[name="format"]:checked')?.value || 'auto';
  }

  function getOutputType(originalType) {
    const fmt = getFormat();
    if (fmt === 'jpeg') return 'image/jpeg';
    // auto: PNG → WebP (for better compression), others keep original
    const type = fmt === 'webp' || originalType === 'image/png' ? 'image/webp' : originalType;
    return type === 'image/webp' && !canEncodeWebp() ? 'image/jpeg' : type;
  }

  compressBtn.addEventListener('click', async () => {
    if (!files.length) return;

    const targetBytes = isTargetMode() ? getTargetBytes() : null;
    if (targetBytes !== null && !(targetBytes > 0)) {
      showToast('Enter a target size above 0, for example 1 MB', 'error');
      targetValue.focus();
      return;
    }
    const problem = getTargetProblem();
    if (problem) {
      showToast(problem, 'error');
      targetValue.focus();
      return;
    }

    compressBtn.disabled = true;
    compressBtn.innerHTML = '<span class="spinner"></span> Processing...';
    progressArea.style.display = 'block';
    results.style.display = 'none';

    const quality = getQuality();
    const label = targetLabel();
    const compressed = [];
    let missed = 0; // images that could not reach the target size

    try {
      for (let i = 0; i < files.length; i++) {
        progressFill.style.width = `${((i + 1) / files.length) * 100}%`;
        progressText.textContent = `Compressing ${i + 1} of ${files.length}...`;

        const { file } = files[i];
        const outputType = getOutputType(file.type);

        // Already small enough: re-encoding would only lose quality.
        if (targetBytes && file.size <= targetBytes && (getFormat() === 'auto' || outputType === file.type)) {
          compressed.push({
            name: file.name,
            blob: file,
            originalSize: file.size,
            newSize: file.size,
            kept: true,
            note: `already under ${label}, left as is`,
          });
          continue;
        }

        const bitmap = await createImageBitmap(file);
        let blob;
        let note = '';
        if (targetBytes) {
          const out = await compressToTarget(bitmap, outputType, targetBytes);
          blob = out.blob;
          if (out.width !== bitmap.width) note = `now ${out.width} × ${out.height} px`;
          if (!out.fits) { note = `can't go under ${label}, this is the smallest`; missed++; }
        } else {
          blob = await encode(drawToCanvas(bitmap, 1, outputType), outputType, quality);
          if (!blob) throw new Error('this image is too large for your browser');
        }
        bitmap.close();

        const ext      = outputType === 'image/webp' ? '.webp' : outputType === 'image/png' ? '.png' : '.jpg';
        const baseName = file.name.replace(/\.[^.]+$/, '');
        compressed.push({
          name: baseName + '-compressed' + ext,
          blob,
          originalSize: file.size,
          newSize: blob.size,
          note,
        });
      }

      const totalOriginal = compressed.reduce((s, c) => s + c.originalSize, 0);
      const totalNew      = compressed.reduce((s, c) => s + c.newSize, 0);
      const savedPct      = Math.round((1 - totalNew / totalOriginal) * 100);

      results.style.display = 'block';
      results.innerHTML = `
        <div class="result-section">
          <h3>✓ Compression Complete!</h3>
          <p>${savedPct > 0 ? `Saved ${savedPct}%: ` : ''}${formatBytes(totalOriginal)} → ${formatBytes(totalNew)}</p>
        </div>
        <div class="file-list" style="margin-top:var(--space-md)">
          <div class="bureau-slip-head"><span>RESULTS</span><span>${percentChange(totalOriginal, totalNew)}</span></div>
          ${compressed.map((c, i) => {
            const change = c.kept
              ? formatBytes(c.newSize)
              : `${formatBytes(c.originalSize)} → ${formatBytes(c.newSize)} (${percentChange(c.originalSize, c.newSize)})`;
            return `
              <div class="file-item">
                <div class="file-item-thumb" style="display:flex;align-items:center;justify-content:center;
                  font-family:var(--font-mono);font-weight:700;font-size:13px;color:var(--ink-2)">${formatNum(i + 1)}</div>
                <div class="file-item-info">
                  <div class="file-item-name">${escapeHtml(c.name)}</div>
                  <div class="file-item-size">${change}${c.note ? ` · ${c.note}` : ''}</div>
                </div>
                <button class="btn btn-secondary download-single" data-index="${i}"
                  style="font-size:var(--text-xs);padding:6px 12px;flex-shrink:0">⬇</button>
              </div>
            `;
          }).join('')}
        </div>
        ${compressed.length > 1 ? `<button id="download-all" class="btn btn-primary btn-large btn-convert">⬇ Download All as ZIP</button>` : ''}
      `;

      results.querySelectorAll('.download-single').forEach(btn => {
        btn.addEventListener('click', () => {
          const c = compressed[parseInt(btn.dataset.index)];
          saveAs(c.blob, c.name);
        });
      });

      if (compressed.length > 1) {
        const { default: JSZip } = await import('jszip');
        results.querySelector('#download-all').addEventListener('click', async () => {
          const zip = new JSZip();
          compressed.forEach(c => zip.file(c.name, c.blob));
          const zipBlob = await zip.generateAsync({ type: 'blob' });
          saveAs(zipBlob, 'compressed-images.zip');
        });
      }

      if (missed) {
        showToast(`${missed} image${missed > 1 ? 's' : ''} couldn't get under ${label}. Try a larger target size.`, 'error');
      } else {
        showToast(`${files.length} image${files.length > 1 ? 's' : ''} compressed${savedPct > 0 ? `, saved ${savedPct}%` : ''}!`);
      }
    } catch (err) {
      console.error(err);
      showToast('Compression failed: ' + err.message, 'error');
    } finally {
      compressBtn.disabled = false;
      compressBtn.innerHTML = 'Compress &amp; Export →';
      progressArea.style.display = 'none';
    }
  });

  return page;
}
