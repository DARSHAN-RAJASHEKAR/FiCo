import { defineConfig } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SITE_URL, ROUTE_META, NOT_FOUND_META } from './src/seo.js';

const escapeAttr = (s) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Rewrite the SEO tags in the built index.html for one page.
function withMeta(html, { title, description, url, noindex = false }) {
  const t = escapeAttr(title);
  const d = escapeAttr(description);
  let out = html
    .replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${d}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${t}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${d}$2`);

  if (noindex) {
    out = out
      .replace(/\s*<link rel="canonical"[^>]*>/, '')
      .replace(/\s*<meta property="og:url"[^>]*>/, '')
      .replace('</title>', '</title>\n    <meta name="robots" content="noindex" />');
  } else {
    out = out
      .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`)
      .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`);
  }
  return out;
}

// After the build, write one HTML file per route (served by Vercel via
// cleanUrls), a 404 page, robots.txt, and sitemap.xml. Crawlers and link
// previews then get the right title/description without running JavaScript.
function seoPages() {
  let outDir;
  return {
    name: 'fico-seo-pages',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const template = readFileSync(resolve(outDir, 'index.html'), 'utf-8');

      for (const [path, meta] of Object.entries(ROUTE_META)) {
        const url = path === '/' ? `${SITE_URL}/` : SITE_URL + path;
        const file = path === '/' ? 'index.html' : `${path.slice(1)}.html`;
        writeFileSync(resolve(outDir, file), withMeta(template, { ...meta, url }));
      }

      writeFileSync(resolve(outDir, '404.html'), withMeta(template, { ...NOT_FOUND_META, noindex: true }));

      writeFileSync(
        resolve(outDir, 'robots.txt'),
        `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`
      );

      const lastmod = new Date().toISOString().slice(0, 10);
      const urls = Object.keys(ROUTE_META)
        .map((p) => `  <url>\n    <loc>${p === '/' ? `${SITE_URL}/` : SITE_URL + p}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`)
        .join('\n');
      writeFileSync(
        resolve(outDir, 'sitemap.xml'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
      );
    },
  };
}

export default defineConfig({
  plugins: [seoPages()],
  worker: { format: 'es' }, // lets a worker load parts of itself on demand
});
