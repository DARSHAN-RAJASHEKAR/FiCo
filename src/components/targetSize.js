// The "Target size [1] [MB]" choice used by the image and PDF compressors.
// It sits in a group of radio buttons named "quality".
import { formatBytes } from '../lib/format.js';

/**
 * @param {string} noun - what each file is called, e.g. 'image'
 * @param {string} hint - explanation shown until there is a problem to report
 */
export function targetSizeMarkup(noun, hint) {
  return `
    <div class="target-size-row">
      <label class="opt-row"><input type="radio" name="quality" value="target"/><span class="box">Target size</span></label>
      <input type="number" id="target-value" class="bureau-num-input" value="1" min="0" step="any" inputmode="decimal" aria-label="Target size per ${noun}" />
      <select id="target-unit" class="bureau-num-input" aria-label="Target size unit">
        <option value="MB">MB</option>
        <option value="KB">KB</option>
      </select>
    </div>
    <div class="opt-hint target-note">
      <span id="target-hint">${hint}</span>
      <span id="target-error" role="status"></span>
    </div>
  `;
}

/**
 * Wire up the control inside `page`.
 * @param {HTMLElement} page
 * @param {Object} options
 * @param {string} options.noun
 * @param {function} options.getSizes - sizes in bytes of the files added so far
 * @param {function} options.onChange - called when the choice or the number changes
 */
export function bindTargetSize(page, { noun, getSizes, onChange }) {
  const radio = page.querySelector('input[name="quality"][value="target"]');
  const value = page.querySelector('#target-value');
  const unit  = page.querySelector('#target-unit');
  const hint  = page.querySelector('#target-hint');
  const error = page.querySelector('#target-error');
  let edited = false; // once someone types a size, stop suggesting one

  const largest = () => Math.max(...getSizes());
  const label = () => `${parseFloat(value.value)} ${unit.value}`;

  // 1 MB counts as 1,000,000 bytes, so the result passes upload limits
  // whether the other side counts in thousands or in 1024s.
  const bytes = () => parseFloat(value.value) * (unit.value === 'KB' ? 1000 : 1000000);

  // A target at or above the largest file leaves nothing to compress. Compared
  // in the same 1024-based units the file list shows, so the numbers agree.
  function tooBig() {
    if (!radio.checked || !getSizes().length) return '';
    const shown = parseFloat(value.value) * (unit.value === 'KB' ? 1024 : 1048576);
    if (!(shown >= largest())) return '';
    return `Your ${getSizes().length > 1 ? `largest ${noun}` : noun} is only ${formatBytes(largest())}. Enter a smaller target size.`;
  }

  function refresh() {
    const message = tooBig();
    error.textContent = message;
    hint.style.visibility = message ? 'hidden' : 'visible';
    value.setAttribute('aria-invalid', String(!!message));
    onChange();
  }

  function select() {
    radio.checked = true;
    refresh();
  }

  page.querySelectorAll('input[name="quality"]').forEach(r => r.addEventListener('change', refresh));
  value.addEventListener('click', select); // not on focus: tabbing past must not select it
  value.addEventListener('input', () => { edited = true; select(); });
  unit.addEventListener('change', () => { edited = true; select(); });

  return {
    isOn: () => radio.checked,
    bytes,
    label,
    focus: () => value.focus(),
    turnOn: select,
    /** Why the target can't be used, or '' when it can. */
    problem: () => (radio.checked && !(bytes() > 0) ? 'Enter a target size above 0, for example 1 MB' : tooBig()),
    /** Call when the files change. Until a size is typed, suggests 1 MB, or about half of a smaller file. */
    filesChanged() {
      if (!edited) {
        const big = largest() > 1.5 * 1048576;
        value.value = big ? 1 : Math.max(1, Number((largest() / 2 / 1024).toPrecision(2)));
        unit.value = big ? 'MB' : 'KB';
      }
      refresh();
    },
  };
}
