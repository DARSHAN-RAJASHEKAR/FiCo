// Small text helpers shared by the tool pages.

export function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

export function formatNum(n) { return String(n).padStart(2, '0'); }

export function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }

export function percentChange(from, to) {
  const pct = Math.round((1 - to / from) * 100);
  return pct >= 0 ? `−${pct}%` : `+${-pct}%`;
}

export function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

export function baseName(fileName) { return fileName.replace(/\.[^.]+$/, ''); }
