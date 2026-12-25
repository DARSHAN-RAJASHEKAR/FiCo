// Every tool, grouped the way the menu and the home register show them.
// `form` is the number printed on the tool's own page. `load` fetches the
// page's code only when it is opened. Titles and descriptions for search
// engines live in seo.js.

export const TOOL_GROUPS = [
  {
    id: 'pdf',
    label: 'PDF',
    tools: [
      { path: '/merge-pdf', form: 3, icon: '📎', title: 'Merge PDF', blurb: 'Combine multiple PDFs into one, in any order',
        load: () => import('./pages/mergePdf.js').then(m => m.renderMergePdf) },
      { path: '/split-pdf', form: 4, icon: '✂️', title: 'Split PDF', blurb: 'Extract page ranges or break a PDF into separate files',
        load: () => import('./pages/splitPdf.js').then(m => m.renderSplitPdf) },
      { path: '/organize-pdf', form: 12, icon: '🗂️', title: 'Organize PDF', blurb: 'Rotate, remove, and reorder the pages of a PDF',
        load: () => import('./pages/organizePdf.js').then(m => m.renderOrganizePdf) },
      { path: '/compress-pdf', form: 11, icon: '📦', title: 'Compress PDF', blurb: 'Make a PDF smaller, or bring it under a size you set',
        load: () => import('./pages/compressPdf.js').then(m => m.renderCompressPdf) },
      { path: '/sign-pdf', form: 14, icon: '🖋️', title: 'Sign PDF', blurb: 'Draw, type, or upload a signature and place it on a page',
        load: () => import('./pages/signPdf.js').then(m => m.renderSignPdf) },
      { path: '/protect-pdf', form: 15, icon: '🔏', title: 'Protect PDF', blurb: 'Lock a PDF so it only opens with a password',
        load: () => import('./pages/protectPdf.js').then(m => m.renderProtectPdf) },
      { path: '/unlock-pdf', form: 5, icon: '🔓', title: 'Unlock PDF', blurb: 'Strip password protection from a PDF',
        load: () => import('./pages/unlockPdf.js').then(m => m.renderUnlockPdf) },
    ],
  },
  {
    id: 'images',
    label: 'Images',
    tools: [
      { path: '/compress-image', form: 6, icon: '🗜️', title: 'Compress Image', blurb: 'Reduce file size while keeping great visual quality',
        load: () => import('./pages/compressImage.js').then(m => m.renderCompressImage) },
      { path: '/resize-image', form: 7, icon: '📐', title: 'Resize Image', blurb: 'Change dimensions by pixels, percentage, or presets',
        load: () => import('./pages/resizeImage.js').then(m => m.renderResizeImage) },
      { path: '/convert-image', form: 13, icon: '🔄', title: 'Convert Image', blurb: 'Turn HEIC, PNG, WebP, or JPG photos into JPG, PNG, or WebP',
        load: () => import('./pages/convertImage.js').then(m => m.renderConvertImage) },
      { path: '/remove-background', form: 17, icon: '🪄', title: 'Remove Background', blurb: 'Cut out a person, pet, or product, on see-through or any colour',
        load: () => import('./pages/removeBackground.js').then(m => m.renderRemoveBackground) },
    ],
  },
  {
    id: 'convert',
    label: 'Convert',
    tools: [
      { path: '/images-to-pdf', form: 1, icon: '🖼️', title: 'Images → PDF', blurb: 'Merge JPG, PNG, or WebP images into a single PDF',
        load: () => import('./pages/imagesToPdf.js').then(m => m.renderImagesToPdf) },
      { path: '/pdf-to-images', form: 2, icon: '📄', title: 'PDF → Images', blurb: 'Extract every page of a PDF as high-quality PNGs',
        load: () => import('./pages/pdfToImages.js').then(m => m.renderPdfToImages) },
      { path: '/doc-to-pdf', form: 9, icon: '📝', title: 'Docs → PDF', blurb: 'Convert Word documents & text files to PDF instantly',
        load: () => import('./pages/docToPdf.js').then(m => m.renderDocToPdf) },
      { path: '/pdf-to-word', form: 10, icon: '📘', title: 'PDF → Word', blurb: 'Turn a PDF into a Word document you can edit',
        load: () => import('./pages/pdfToWord.js').then(m => m.renderPdfToWord) },
      { path: '/scan-to-text', form: 16, icon: '🔎', title: 'Scan → Text', blurb: 'Read the text in scans and photos, or make a scan searchable',
        load: () => import('./pages/scanToText.js').then(m => m.renderScanToText) },
    ],
  },
  {
    id: 'ai',
    label: 'AI',
    menuLabel: 'AI Analyzer', // a single tool, so the menu links straight to it
    tools: [
      { path: '/ai-analyzer', form: 8, icon: '🤖', title: 'AI Doc Analyzer', blurb: 'Summarise contracts & flag hidden clauses before you sign',
        load: () => import('./pages/aiAnalyzer.js').then(m => m.renderAiAnalyzer) },
    ],
  },
];

export const TOOLS = TOOL_GROUPS.flatMap(group => group.tools);
