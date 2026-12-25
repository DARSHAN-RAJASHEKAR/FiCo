import { PDFDocument } from '@cantoo/pdf-lib';
import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';
import { baseName, escapeHtml, formatBytes, plural } from '../lib/format.js';
import { openErrorMessage, openForEditing, savePdf } from '../lib/pdfDocument.js';

export function renderUnlockPdf() {
  let pdfFile = null;

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 05</span>
      <h1>Unlock PDF.</h1>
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
            <span>SLIP C · CREDENTIALS</span>
            <span>REQUIRED</span>
          </div>
          <div class="opt-group">
            <div class="opt-label">PDF password</div>
            <div class="password-input-wrapper" style="margin-top:4px">
              <input type="password" id="pdf-password"
                placeholder="Enter the PDF password"
                autocomplete="off"
                style="font-family:var(--font-mono);font-size:13px;padding:10px 44px 10px 12px;
                  border:1.5px solid var(--ink-3);border-radius:4px;background:var(--paper);
                  color:var(--ink);width:100%;box-sizing:border-box;outline:none;" />
              <button class="password-toggle" id="toggle-password" type="button">👁</button>
            </div>
          </div>
        </div>
      </div>

      <button id="unlock-btn" class="btn btn-primary btn-large btn-convert" style="display:none" disabled>
        Unseal &amp; Download →
      </button>
      <div id="result" class="result-section" style="display:none"></div>
    </div>
  `;

  const dropzoneMount   = page.querySelector('#dropzone-mount');
  const fileListSection = page.querySelector('#file-list-section');
  const fileList        = page.querySelector('#file-list');
  const slipBCount      = page.querySelector('#slip-b-count');
  const optionsSection  = page.querySelector('#options-section');
  const passwordInput   = page.querySelector('#pdf-password');
  const togglePassword  = page.querySelector('#toggle-password');
  const unlockBtn       = page.querySelector('#unlock-btn');
  const result          = page.querySelector('#result');

  const dropzone = createDropzone({
    accept: 'application/pdf,.pdf',
    multiple: false,
    icon: '🔒',
    title: 'Drop your locked PDF here.',
    subtitle: 'accepts: pdf (password-protected)',
    onFiles: handleFile,
  });
  dropzoneMount.appendChild(dropzone);

  // Toggle password visibility
  togglePassword.addEventListener('click', () => {
    const isPassword = passwordInput.type === 'password';
    passwordInput.type = isPassword ? 'text' : 'password';
    togglePassword.textContent = isPassword ? '🙈' : '👁';
  });

  // Enable button when password is typed
  passwordInput.addEventListener('input', () => {
    unlockBtn.disabled = !passwordInput.value;
  });

  // Allow Enter key to submit
  passwordInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !unlockBtn.disabled) unlockBtn.click();
  });

  async function handleFile([file]) {
    try {
      await openForEditing(new Uint8Array(await file.arrayBuffer()));
      showToast(`${file.name} has no password, so there is nothing to unlock.`, 'error');
      return;
    } catch (err) {
      if (err.name !== 'PasswordException') {
        console.error(err);
        showToast(openErrorMessage(file.name, err), 'error');
        return;
      }
    }

    pdfFile = file;
    result.style.display = 'none';

    // Build SLIP B file row
    const head = fileList.querySelector('.bureau-slip-head');
    fileList.innerHTML = '';
    fileList.appendChild(head);

    const row = document.createElement('div');
    row.className = 'file-item';
    row.innerHTML = `
      <div class="file-item-thumb" style="display:flex;align-items:center;justify-content:center;
        font-family:var(--font-mono);font-weight:700;font-size:13px;color:var(--ink-2)">01</div>
      <div class="file-item-info">
        <div class="file-item-name">${escapeHtml(file.name)}</div>
        <div class="file-item-size">${formatBytes(file.size)}</div>
      </div>
      <button class="file-item-remove" id="remove-file" title="Remove">✕</button>
    `;
    fileList.appendChild(row);

    page.querySelector('#remove-file').addEventListener('click', () => {
      pdfFile = null;
      fileListSection.style.display = 'none';
      optionsSection.style.display  = 'none';
      unlockBtn.style.display       = 'none';
      result.style.display          = 'none';
      passwordInput.value           = '';
    });

    slipBCount.textContent = `01 ITEM · ${formatBytes(file.size)}`;
    fileListSection.style.display = 'block';
    optionsSection.style.display  = 'block';
    unlockBtn.style.display       = 'flex';
    unlockBtn.disabled            = !passwordInput.value;
    passwordInput.focus();
  }

  unlockBtn.addEventListener('click', async () => {
    if (!pdfFile || !passwordInput.value) return;

    const password = passwordInput.value;

    unlockBtn.disabled = true;
    unlockBtn.innerHTML = '<span class="spinner"></span> Unsealing...';
    result.style.display = 'none';

    try {
      // The document itself is decrypted, so text, links and forms stay as they were.
      const pdfDoc = await PDFDocument.load(await pdfFile.arrayBuffer(), { password, updateMetadata: false });
      const blob = new Blob([await savePdf(pdfDoc)], { type: 'application/pdf' });
      const downloadName = `${baseName(pdfFile.name)}-unlocked.pdf`;

      result.style.display = 'block';
      result.innerHTML = `
        <h3>✓ PDF Unsealed!</h3>
        <p>${plural(pdfDoc.getPageCount(), 'page')} · ${formatBytes(blob.size)}</p>
        <button class="btn btn-primary" id="download-result">⬇ Download Unlocked PDF</button>
      `;
      page.querySelector('#download-result').addEventListener('click', () => saveAs(blob, downloadName));

      showToast('PDF unlocked successfully!');
    } catch (err) {
      if (/password/i.test(err.message)) {
        showToast('Incorrect password. Please try again.', 'error');
        passwordInput.focus();
      } else {
        console.error(err);
        showToast('Failed to unlock PDF: ' + err.message, 'error');
      }
    } finally {
      unlockBtn.disabled = false;
      unlockBtn.innerHTML = 'Unseal &amp; Download →';
    }
  });

  return page;
}
