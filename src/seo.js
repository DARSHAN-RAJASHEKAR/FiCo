// Page titles and descriptions. Shared by the client router (src/main.js)
// and the build step in vite.config.js that writes a separate HTML file per
// route, so crawlers and link previews see the right tags without running JS.
// Keep this file free of browser-only code.

export const SITE_URL = 'https://fico.darshanrajashekar.dev';

export const SITE_NAME = 'FiCo - Bureau of Small File Works';

export const ROUTE_META = {
  '/': {
    title: SITE_NAME,
    description: 'A small bureau of ten file utilities. Convert, compress, merge, split, unlock, and analyse documents, entirely in your browser. Nothing is uploaded.',
  },
  '/images-to-pdf': {
    title: `Images to PDF Converter - ${SITE_NAME}`,
    description: 'Merge JPG, PNG, or WebP images into a single PDF, entirely in your browser. No uploads, no accounts. Free and private.',
  },
  '/pdf-to-images': {
    title: `PDF to Images Converter - ${SITE_NAME}`,
    description: 'Extract every page of a PDF as high-quality PNG images, processed locally in your browser. Nothing is uploaded.',
  },
  '/merge-pdf': {
    title: `Merge PDF Files - ${SITE_NAME}`,
    description: 'Combine multiple PDFs into one document, in any order you choose. Fast, free, and processed entirely in your browser.',
  },
  '/split-pdf': {
    title: `Split PDF - ${SITE_NAME}`,
    description: 'Extract page ranges, split every N pages, or break a PDF into individual pages, all processed locally in your browser.',
  },
  '/unlock-pdf': {
    title: `Unlock PDF - Remove Password - ${SITE_NAME}`,
    description: 'Strip password protection from a PDF using its password, entirely in your browser. Nothing is uploaded to a server.',
  },
  '/compress-image': {
    title: `Compress Image - ${SITE_NAME}`,
    description: 'Reduce image file size by quality, or to an exact target such as 1 MB. Fast, free, browser-based image compression.',
  },
  '/resize-image': {
    title: `Resize Image - ${SITE_NAME}`,
    description: 'Change image dimensions by pixels, percentage, or common presets, instantly in your browser.',
  },
  '/ai-analyzer': {
    title: `AI Document Analyzer - ${SITE_NAME}`,
    description: 'Summarise contracts and flag hidden clauses before you sign, powered by AI.',
  },
  '/doc-to-pdf': {
    title: `Docs to PDF Converter - ${SITE_NAME}`,
    description: 'Convert Word documents and text files to PDF instantly, right in your browser.',
  },
  '/pdf-to-word': {
    title: `PDF to Word Converter - ${SITE_NAME}`,
    description: 'Convert a PDF to an editable Word document (DOCX) with its text, tables, and pictures, entirely in your browser. Nothing is uploaded.',
  },
};

export const NOT_FOUND_META = {
  title: `404 - Page Not Found - ${SITE_NAME}`,
  description: 'The page you requested isn\'t in the bureau\'s registry.',
};
