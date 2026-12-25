import { TOOL_GROUPS } from '../tools.js';

const withArrow = title => title.replace('→', '<span class="nav-arr">→</span>');

function renderGroup({ id, label, menuLabel = label, tools }, currentPath) {
  const isCurrent = tools.some(t => t.path === currentPath);

  if (tools.length === 1) {
    return `<a href="${tools[0].path}" class="nav-link ${isCurrent ? 'active' : ''}" ${isCurrent ? 'aria-current="page"' : ''}>${menuLabel}</a>`;
  }

  return `
    <div class="nav-group">
      <button type="button" class="nav-link nav-toggle ${isCurrent ? 'active' : ''}" aria-expanded="false" aria-controls="nav-menu-${id}">${menuLabel}</button>
      <div class="nav-menu" id="nav-menu-${id}">
        ${tools.map(t => `
          <a href="${t.path}" class="nav-menu-link" ${t.path === currentPath ? 'aria-current="page"' : ''}>${withArrow(t.title)}</a>
        `).join('')}
      </div>
    </div>
  `;
}

export function renderNav() {
  const currentPath = window.location.pathname;

  const nav = document.createElement('nav');
  nav.className = 'nav';
  nav.innerHTML = `
    <div class="nav-inner">
      <a href="/" class="nav-brand">
        <span>F<span class="brand-i">i</span>Co</span>
      </a>
      <div class="nav-links">
        <a href="/" class="nav-link ${currentPath === '/' ? 'active' : ''}" ${currentPath === '/' ? 'aria-current="page"' : ''}>Home</a>
        ${TOOL_GROUPS.map(group => renderGroup(group, currentPath)).join('')}
      </div>
    </div>
  `;
  return nav;
}

function closeMenus(except) {
  document.querySelectorAll('.nav-toggle[aria-expanded="true"]').forEach(toggle => {
    if (toggle !== except) toggle.setAttribute('aria-expanded', 'false');
  });
}

// One set of listeners for the whole site: the nav itself is rebuilt on every page.
document.addEventListener('click', (e) => {
  const toggle = e.target.closest('.nav-toggle');
  if (!toggle && e.target.closest('.nav-menu')) return;
  closeMenus(toggle);
  if (toggle) toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = document.querySelector('.nav-toggle[aria-expanded="true"]');
  if (!open) return;
  closeMenus();
  open.focus();
});

document.addEventListener('focusin', (e) => {
  if (!e.target.closest('.nav-group')) closeMenus();
});
