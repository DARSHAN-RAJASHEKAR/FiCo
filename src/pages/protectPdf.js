import { saveAs } from 'file-saver';
import { createDropzone } from '../components/dropzone.js';
import { showToast } from '../components/toast.js';
import { baseName, formatBytes, plural } from '../lib/format.js';
import { openErrorMessage, openForEditing, savePdf } from '../lib/pdfDocument.js';

export function renderProtectPdf() {
  let source = null; // { file, bytes }

  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-job-order">
      <span class="form-no">Form No. 15</span>
      <h1>Protect PDF.</h1>
    </div>
    <div class="tool-card">
      <div id="dropzone-mount"></div>

      <form id="work-area" hidden novalidate>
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
            <button type="button" class="file-item-remove" id="remove-file" title="Remove" aria-label="Remove this PDF">✕</button>
          </div>
        </div>

        <div class="options-bar bureau-opts">
          <div class="bureau-slip-head">
            <span>SLIP C · PASSWORD</span>
            <span>REQUIRED</span>
          </div>
          <div class="password-fields">
            <div>
              <label class="opt-label" for="password">Password to open the PDF</label>
              <input type="password" id="password" class="bureau-text-input" autocomplete="new-password" />
            </div>
            <div>
              <label class="opt-label" for="password-again">Same password again</label>
              <input type="password" id="password-again" class="bureau-text-input" autocomplete="new-password" aria-describedby="password-error" />
            </div>
          </div>
          <div class="password-notes">
            <label class="opt-row"><input type="checkbox" id="show-password"/><span class="box">Show password</span></label>
            <div class="opt-error" id="password-error" role="alert"></div>
          </div>
          <div class="opt-hint is-wide">A longer password is harder to guess: 12 characters or more is a good choice. Write it down somewhere safe. If it is lost, nobody can open the file, and FiCo can't recover it.</div>
        </div>

        <button id="protect-btn" class="btn btn-primary btn-large btn-convert">Seal &amp; Export →</button>
      </form>

      <div id="result" class="result-section" hidden></div>
    </div>
  `;

  const $ = selector => page.querySelector(selector);
  const form = $('#work-area');
  const password = $('#password');
  const again = $('#password-again');
  const button = $('#protect-btn');
  const result = $('#result');

  $('#dropzone-mount').appendChild(createDropzone({
    accept: 'application/pdf,.pdf',
    multiple: false,
    icon: '🔏',
    title: 'Drop the PDF to protect.',
    subtitle: 'accepts: pdf · one file at a time',
    onFiles: ([file]) => openFile(file),
  }));

  async function openFile(file) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pages = (await openForEditing(bytes)).getPageCount();
      source = { file, bytes };
      $('#slip-b-count').textContent = `01 ITEM · ${formatBytes(file.size)}`;
      $('#file-name').textContent = file.name;
      $('#file-size').textContent = `${plural(pages, 'page')} · ${formatBytes(file.size)}`;
      form.hidden = false;
      result.hidden = true;
      password.focus({ preventScroll: true });
    } catch (err) {
      console.error(err);
      showToast(err.name === 'PasswordException'
        ? `${file.name} already has a password. To change it, remove it with Unlock PDF first.`
        : openErrorMessage(file.name, err), 'error');
    }
  }

  $('#remove-file').addEventListener('click', () => {
    source = null;
    form.reset();
    password.type = again.type = 'password';
    form.hidden = true;
    result.hidden = true;
  });

  $('#show-password').addEventListener('change', (e) => {
    password.type = again.type = e.target.checked ? 'text' : 'password';
  });

  function findProblem() {
    if (!password.value) return [password, 'Enter a password.'];
    if (password.value !== again.value) return [again, 'The two passwords are different.'];
    return null;
  }

  // Checked on submit first; after that, the message goes as soon as it's fixed.
  let submitted = false;
  function check() {
    const problem = findProblem();
    $('#password-error').textContent = problem ? problem[1] : '';
    password.setAttribute('aria-invalid', String(problem?.[0] === password));
    again.setAttribute('aria-invalid', String(problem?.[0] === again));
    return problem;
  }
  form.addEventListener('input', () => {
    result.hidden = true; // the exported file has the old password
    if (submitted) check();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submitted = true;
    const problem = check();
    if (problem) {
      problem[0].focus();
      return;
    }

    button.disabled = true;
    button.innerHTML = '<span class="spinner"></span> Sealing...';
    try {
      const pdfDoc = await openForEditing(source.bytes);
      await pdfDoc.encrypt({
        userPassword: password.value,
        ownerPassword: password.value,
        // Whoever has the password may do everything with the file.
        permissions: {
          printing: 'highResolution', modifying: true, copying: true, annotating: true,
          fillingForms: true, contentAccessibility: true, documentAssembly: true,
        },
      });
      const blob = new Blob([await savePdf(pdfDoc)], { type: 'application/pdf' });
      const fileName = `${baseName(source.file.name)}-protected.pdf`;

      result.hidden = false;
      result.innerHTML = `
        <h3>✓ PDF Sealed!</h3>
        <p>Locked with AES-256 encryption · ${formatBytes(blob.size)}</p>
        <button class="btn btn-primary" id="download-result">⬇ Download PDF</button>
      `;
      $('#download-result').addEventListener('click', () => saveAs(blob, fileName));
      showToast('Protected PDF ready to download');
    } catch (err) {
      console.error(err);
      showToast('Failed to protect the PDF: ' + err.message, 'error');
    } finally {
      button.disabled = false;
      button.innerHTML = 'Seal &amp; Export →';
    }
  });

  return page;
}
