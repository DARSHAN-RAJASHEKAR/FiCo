// Router, page shell, home and 404 markup ("Bureau Ledger" look). The tools
// themselves are listed in tools.js and live in src/pages/*.

import './style.css';
import { renderNav } from './components/nav.js';
import { TOOL_GROUPS, TOOLS } from './tools.js';
import { SITE_URL, ROUTE_META, NOT_FOUND_META } from './seo.js';

const app = document.querySelector('#app');

const AI_PATH = '/ai-analyzer'; // the only tool that sends a file anywhere

function renderHome() {
  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header is-bureau">
      <h1>The File Bureau.</h1>
      <p>${TOOLS.length} small instruments &middot; for keeping documents &middot; in good order</p>
      <div class="bureau-stamp" aria-hidden="true">Your Files Stay With You</div>
    </div>
    <aside class="bureau-slip" aria-label="Bureau information">
      <div class="bureau-slip-head">
        <span>SLIP &#8470; 001 &middot; INTAKE</span>
        <span>00:00:00</span>
      </div>
      <div class="bureau-slip-row"><span class="k">how it works</span><span class="d"></span><span class="v">drop &middot; choose &middot; download</span></div>
      <div class="bureau-slip-row"><span class="k">where files go</span><span class="d"></span><span class="v">your device &middot; nowhere else</span></div>
      <div class="bureau-slip-row"><span class="k">one exception</span><span class="d"></span><span class="v">AI Doc Analyzer</span></div>
    </aside>
    <div class="bureau-slip-head register-head">
      <span>SLIP &#8470; 002 &middot; REGISTER OF TOOLS</span>
      <span>QTY &middot; ${String(TOOLS.length).padStart(2, '0')}</span>
    </div>
    <div class="tools-grid">
      ${TOOL_GROUPS.map(group => `
        <section class="register-group" aria-labelledby="register-${group.id}">
          <h2 id="register-${group.id}">${group.label}</h2>
          ${group.tools.map(t => `
            <a href="${t.path}" class="tool-link-card" id="tool-${t.path.slice(1)}" data-form="${String(t.form).padStart(2, '0')}">
              <span class="card-icon" aria-hidden="true">${t.icon}</span>
              <div>
                <h3>${t.title}</h3>
                <p>${t.blurb}</p>
              </div>
            </a>
          `).join('')}
        </section>
      `).join('')}
    </div>
  `;
  return page;
}

function render404() {
  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header">
      <h1>404 · Slip not on file.</h1>
      <p>The page you requested isn't in the bureau's registry. Try the ledger.</p>
    </div>
    <div style="text-align:center;margin-top:32px">
      <a href="/" class="btn btn-primary btn-large" style="display:inline-flex">▸ Back to Ledger</a>
    </div>
  `;
  return page;
}

// Shown when a tool's code can't be fetched: offline, or the site was updated
// while this tab was open.
function renderLoadError() {
  const page = document.createElement('div');
  page.innerHTML = `
    <div class="page-header">
      <h1>This page didn't load.</h1>
      <p>Check your connection, then try again.</p>
    </div>
    <div style="text-align:center;margin-top:32px">
      <button class="btn btn-primary btn-large">▸ Reload page</button>
    </div>
  `;
  page.querySelector('button').addEventListener('click', () => window.location.reload());
  return page;
}

function updateMeta(path) {
  const meta = ROUTE_META[path] || NOT_FOUND_META;
  document.title = meta.title;
  const setAttr = (selector, attr, value) => {
    const el = document.querySelector(selector);
    if (el) el.setAttribute(attr, value);
  };
  const url = SITE_URL + path;
  setAttr('meta[name="description"]', 'content', meta.description);
  setAttr('link[rel="canonical"]', 'href', url);
  setAttr('meta[property="og:url"]', 'content', url);
  setAttr('meta[property="og:title"]', 'content', meta.title);
  setAttr('meta[property="og:description"]', 'content', meta.description);
}

let renderCount = 0;

async function render() {
  const thisRender = ++renderCount;
  const path = window.location.pathname;
  const tool = TOOLS.find(t => t.path === path);

  updateMeta(path);

  const main = document.createElement('main');
  main.className = 'main';

  const footer = document.createElement('footer');
  footer.className = 'footer';
  footer.textContent = path === AI_PATH
    ? 'FiCo: this tool sends your document to an outside AI service. Every other tool works on your device.'
    : 'FiCo: your files are processed in your browser and never uploaded. Only the AI Doc Analyzer sends a document out.';

  app.replaceChildren(renderNav(), main, footer);

  if (!tool) {
    main.appendChild(path === '/' ? renderHome() : render404());
    return;
  }

  main.innerHTML = '<p class="page-loading" role="status">Fetching the form...</p>';
  let content;
  try {
    const renderPage = await tool.load();
    if (thisRender !== renderCount) return; // the visitor has already moved on
    content = renderPage();
  } catch (err) {
    console.error(err);
    if (thisRender !== renderCount) return;
    content = renderLoadError();
  }
  main.replaceChildren(content);
}

// Navigation handling
export function navigateTo(url) {
  // Update the title before pushState so analytics (GTM/GA4 history-change
  // page views) record the new page's title, not the previous one.
  updateMeta(new URL(url, window.location.href).pathname);
  window.history.pushState(null, null, url);
  window.scrollTo(0, 0);
  render();
}

window.addEventListener('popstate', render);

// Hijack link clicks
document.addEventListener('click', (e) => {
  const link = e.target.closest('a');
  if (link && link.href.startsWith(window.location.origin)) {
    e.preventDefault();
    navigateTo(link.getAttribute('href'));
  }
});

// Initial render
render();
