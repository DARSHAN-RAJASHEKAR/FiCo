// Page titles and descriptions. Shared by the client router (src/main.js)
// and the build step in vite.config.js that writes a separate HTML file per
// route, so crawlers and link previews see the right tags without running JS.
// Keep this file free of browser-only code.

export const SITE_URL = 'https://fico.darshanrajashekar.dev';

export const SITE_NAME = 'FiCo - Bureau of Small File Works';

export const ROUTE_META = {
  '/': {
    title: SITE_NAME,
    description: 'A small bureau of file utilities. Convert, compress, merge, split, sign, and unlock documents right in your browser. Only the AI analyzer sends a file out.',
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
    description: 'Summarise contracts and flag hidden clauses before you sign. Your document is sent to an outside AI service to be read.',
  },
  '/doc-to-pdf': {
    title: `Docs to PDF Converter - ${SITE_NAME}`,
    description: 'Convert Word documents and text files to PDF instantly, right in your browser.',
  },
  '/compress-pdf': {
    title: `Compress PDF - ${SITE_NAME}`,
    description: 'Make a PDF smaller, or bring it under an exact size such as 1 MB, while keeping its text selectable. Runs in your browser, nothing is uploaded.',
  },
  '/organize-pdf': {
    title: `Organize PDF - Rotate, Delete, Reorder Pages - ${SITE_NAME}`,
    description: 'Rotate, remove, and reorder PDF pages using page thumbnails, entirely in your browser. Nothing is uploaded.',
  },
  '/convert-image': {
    title: `Convert Image - HEIC, PNG, WebP, JPG - ${SITE_NAME}`,
    description: 'Convert HEIC, PNG, WebP, and JPG photos to JPG, PNG, or WebP, several at a time, right in your browser. Nothing is uploaded.',
  },
  '/sign-pdf': {
    title: `Sign PDF - ${SITE_NAME}`,
    description: 'Draw, type, or upload your signature and place it on any page of a PDF, entirely in your browser. Nothing is uploaded.',
  },
  '/protect-pdf': {
    title: `Protect PDF - Add a Password - ${SITE_NAME}`,
    description: 'Lock a PDF with a password using AES-256 encryption, entirely in your browser. Neither the file nor the password is uploaded.',
  },
  '/remove-background': {
    title: `Remove Background from Image - ${SITE_NAME}`,
    description: 'Cut the background out of photos of people, pets, and products, and save a transparent PNG or a new colour. Free, no sign-up, photos never leave your browser.',
  },
  '/scan-to-text': {
    title: `Scan to Text (OCR) - Searchable PDF - ${SITE_NAME}`,
    description: 'Read the text in scanned PDFs and photos in English, Hindi, Kannada, Tamil, and more, or make a scan searchable. Runs in your browser, nothing is uploaded.',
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
