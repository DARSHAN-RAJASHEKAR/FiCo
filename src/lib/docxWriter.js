// Writes a .docx file (a ZIP of XML parts) from a simple description of the
// document. Knows nothing about PDFs. All lengths are in points.
//
// sections: [{ width, height, margin, continuous, columns, blocks, header, footer, pageStart }]
//   margin: { top, right, bottom, left, header, footer }
//   columns: null, or [{ width, space }] for side-by-side columns
//   header, footer: paragraphs; later sections inherit them from the first
// block:
//   { type: 'p', runs, align, indent, hanging, firstLine, before, line, heading, bullet, tabs,
//     pageBreak, columnBreak }
//   { type: 'table', widths, heights, rows: [[{ blocks, span, merge }]], border, indent, before, pageBreak }
//     border: 'all', 'rows', 'outer' or null
//   { type: 'image', data, ext, width, height, align, indent, before, pageBreak, columnBreak }
//     with at: { x, y } the picture floats there on the page; wrap: 'none', 'square' or 'behind'
//     with beside: [images] those pictures follow on the same line, each after a tab
// run: { text, bold, italic, size, font, vert, rtl, field }, or { tab: true }

import JSZip from 'jszip';

const twips = pt => Math.round(pt * 20);
const emu   = pt => Math.max(1, Math.round(pt * 12700));

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
].join(' ');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function esc(text) {
  return text
    .toWellFormed()
    // Characters XML 1.0 forbids; Word refuses to open a file that has them.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function runXml(run) {
  const font = run.font ? esc(run.font) : null;
  const props = [
    font && `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`,
    run.bold && '<w:b/><w:bCs/>',
    run.italic && '<w:i/><w:iCs/>',
    run.size && `<w:sz w:val="${Math.round(run.size * 2)}"/><w:szCs w:val="${Math.round(run.size * 2)}"/>`,
    run.vert && `<w:vertAlign w:val="${run.vert}"/>`,
    run.rtl && '<w:rtl/>',
  ].filter(Boolean).join('');
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  if (run.field) {
    return [
      '<w:fldChar w:fldCharType="begin"/>', `<w:instrText xml:space="preserve"> ${run.field} </w:instrText>`,
      '<w:fldChar w:fldCharType="separate"/>', `<w:t>${esc(run.text)}</w:t>`, '<w:fldChar w:fldCharType="end"/>',
    ].map(part => `<w:r>${rPr}${part}</w:r>`).join('');
  }
  return `<w:r>${rPr}${run.tab ? '<w:tab/>' : `<w:t xml:space="preserve">${esc(run.text)}</w:t>`}</w:r>`;
}

function paragraphXml(p, content, sectPr = '') {
  const ind = [
    p.indent && `w:left="${twips(p.indent)}"`,
    p.hanging && `w:hanging="${twips(p.hanging)}"`,
    p.firstLine && `w:firstLine="${twips(p.firstLine)}"`,
  ].filter(Boolean).join(' ');
  // Word is strict about the order of these elements.
  const props = [
    p.heading && `<w:pStyle w:val="Heading${p.heading}"/>`,
    p.pageBreak && '<w:pageBreakBefore/>',
    p.bullet && '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>',
    p.tabs?.length && `<w:tabs>${p.tabs.map(t => `<w:tab w:val="${t.align}"${t.leader ? ` w:leader="${t.leader}"` : ''} w:pos="${twips(t.at)}"/>`).join('')}</w:tabs>`,
    p.rtl && '<w:bidi/>',
    // The paragraph that holds a floating picture should take up no room.
    p.at
      ? '<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>'
      : `<w:spacing w:before="${twips(p.before || 0)}" w:after="0" w:line="${Math.round((p.line || 1) * 240)}" w:lineRule="auto"/>`,
    ind && `<w:ind ${ind}/>`,
    p.align && `<w:jc w:val="${p.align}"/>`,
    sectPr,
  ].filter(Boolean).join('');
  const columnBreak = p.columnBreak ? '<w:r><w:br w:type="column"/></w:r>' : '';
  return `<w:p><w:pPr>${props}</w:pPr>${columnBreak}${content}</w:p>`;
}

function pictureXml(img, relId, id) {
  const cx = emu(img.width);
  const cy = emu(img.height);
  const graphic =
    `<wp:docPr id="${id}" name="Picture ${id}"/>` +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    '</pic:pic></a:graphicData></a:graphic>';
  const offset = pt => `<wp:posOffset>${Math.round(pt * 12700)}</wp:posOffset>`;
  const body = img.at
    ? `<wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="${id}" behindDoc="${img.wrap === 'behind' ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1">` +
      '<wp:simplePos x="0" y="0"/>' +
      `<wp:positionH relativeFrom="page">${offset(img.at.x)}</wp:positionH>` +
      `<wp:positionV relativeFrom="page">${offset(img.at.y)}</wp:positionV>` +
      `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `${img.wrap === 'square' ? '<wp:wrapSquare wrapText="bothSides"/>' : '<wp:wrapNone/>'}${graphic}</wp:anchor>`
    : `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>${graphic}</wp:inline>`;
  return `<w:r><w:drawing>${body}</w:drawing></w:r>`;
}

const TABLE_EDGES = {
  all: ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'],
  rows: ['top', 'bottom', 'insideH'],
  outer: ['top', 'bottom'],
};

function tableXml(table, blockXml) {
  const borders = table.border
    ? `<w:tblBorders>${TABLE_EDGES[table.border].map(e => `<w:${e} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('')}</w:tblBorders>`
    : '';
  const total = table.widths.reduce((s, w) => s + w, 0);
  const rows = table.rows.map((cells, r) => {
    let col = 0;
    const cellsXml = cells.map(({ blocks, span, merge }) => {
      const width = table.widths.slice(col, col + span).reduce((s, w) => s + w, 0);
      col += span;
      // Every cell has to contain a paragraph, even an empty one.
      return `<w:tc><w:tcPr><w:tcW w:w="${twips(width)}" w:type="dxa"/>` +
        (span > 1 ? `<w:gridSpan w:val="${span}"/>` : '') +
        (merge ? `<w:vMerge w:val="${merge}"/>` : '') +
        `</w:tcPr>${blocks.map(b => blockXml(b)).join('') || paragraphXml({}, '')}</w:tc>`;
    }).join('');
    return `<w:tr><w:trPr><w:trHeight w:val="${twips(table.heights[r])}" w:hRule="atLeast"/></w:trPr>${cellsXml}</w:tr>`;
  }).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${twips(total)}" w:type="dxa"/><w:tblInd w:w="${twips(table.indent || 0)}" w:type="dxa"/>${borders}` +
    '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
    `<w:tblGrid>${table.widths.map(w => `<w:gridCol w:w="${twips(w)}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`;
}

function sectionXml(s, references) {
  const landscape = s.width > s.height ? ' w:orient="landscape"' : '';
  const m = s.margin;
  const cols = s.columns
    ? `<w:cols w:num="${s.columns.length}" w:equalWidth="0">${s.columns.map(c => `<w:col w:w="${twips(c.width)}" w:space="${twips(c.space)}"/>`).join('')}</w:cols>`
    : '<w:cols w:space="720"/>';
  return '<w:sectPr>' +
    references +
    `<w:type w:val="${s.continuous ? 'continuous' : 'nextPage'}"/>` +
    `<w:pgSz w:w="${twips(s.width)}" w:h="${twips(s.height)}"${landscape}/>` +
    `<w:pgMar w:top="${twips(m.top)}" w:right="${twips(m.right)}" w:bottom="${twips(m.bottom)}" w:left="${twips(m.left)}" w:header="${twips(m.header || 0)}" w:footer="${twips(m.footer || 0)}" w:gutter="0"/>` +
    (s.pageStart != null ? `<w:pgNumType w:start="${s.pageStart}"/>` : '') +
    `${cols}</w:sectPr>`;
}

function stylesXml(base) {
  const heading = level =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`;
  const font = esc(base.font);
  const size = Math.round(base.size * 2);
  return `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>` +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    `${[1, 2, 3].map(heading).join('')}</w:styles>`;
}

const NUMBERING = `${XML}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>` +
  '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl>' +
  '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';

// Compat mode 15 = current Word. Without it Word opens the file in
// "Compatibility Mode" and lays it out with Word 2007 rules.
const settingsXml = hyphenate => `${XML}<w:settings ${NS}>${hyphenate ? '<w:autoHyphenation/>' : ''}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

export async function writeDocx({ sections, base, hyphenate }) {
  const zip = new JSZip();
  // No separate entries for folders: Word can refuse a file that has them.
  const addFile = (name, data) => zip.file(name, data, { createFolders: false });
  const rels = [
    `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>`,
    `<Relationship Id="rId3" Type="${REL}/settings" Target="settings.xml"/>`,
  ];
  const addRel = (type, target) => {
    const id = `rId${rels.length + 1}`;
    rels.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`);
    return id;
  };
  let pictures = 0;

  function blockXml(block, sectPr = '') {
    if (block.type === 'image') {
      const content = [block, ...(block.beside || [])].map(img => {
        const id = ++pictures;
        const name = `media/image${id}.${img.ext}`;
        addFile(`word/${name}`, img.data);
        return pictureXml(img, addRel('image', name), id);
      }).join('<w:r><w:tab/></w:r>');
      return paragraphXml(block, content, sectPr);
    }
    if (block.type === 'table') return tableXml(block, blockXml);
    return paragraphXml(block, block.runs.map(runXml).join(''), sectPr);
  }

  const spacer = { type: 'p', runs: [{ text: '', size: 1 }], line: 0.1 };
  const extraParts = [];
  let body = '';
  sections.forEach((section, si) => {
    const references = ['header', 'footer'].filter(kind => section[kind]).map(kind => {
      const name = `${kind}${si + 1}.xml`;
      const tag = kind === 'header' ? 'hdr' : 'ftr';
      extraParts.push([kind, name]);
      addFile(`word/${name}`, `${XML}<w:${tag} ${NS}>${section[kind].map(p => blockXml(p)).join('')}</w:${tag}>`);
      return `<w:${kind}Reference w:type="default" r:id="${addRel(kind, name)}"/>`;
    }).join('');
    const sectPr = sectionXml(section, references);
    const last = si === sections.length - 1;
    const blocks = [];
    for (const block of section.blocks) {
      // Tables can't start a new page or column themselves, and two tables
      // in a row merge into one, so a hairline paragraph goes in between.
      if (block.type === 'table' && (block.pageBreak || block.columnBreak || block.before || blocks.at(-1)?.type === 'table')) {
        blocks.push({ ...spacer, pageBreak: block.pageBreak, columnBreak: block.columnBreak, before: block.before });
      }
      blocks.push(block);
    }
    // A section's settings live in its last paragraph, and a document has to
    // end with a paragraph.
    if (!blocks.length || blocks.at(-1).type === 'table') blocks.push(spacer);
    body += blocks.map((b, i) => blockXml(b, !last && i === blocks.length - 1 ? sectPr : '')).join('');
    if (last) body += sectPr;
  });

  addFile('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>' +
    ['document.main:document', 'styles:styles', 'numbering:numbering', 'settings:settings']
      .map(x => x.split(':')).map(([type, part]) => `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${type}+xml"/>`).join('') +
    extraParts.map(([kind, name]) => `<Override PartName="/word/${name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`).join('') +
    '</Types>');
  addFile('_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`);
  addFile('word/document.xml', `${XML}<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  addFile('word/_rels/document.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
  addFile('word/styles.xml', stylesXml(base));
  addFile('word/numbering.xml', NUMBERING);
  addFile('word/settings.xml', settingsXml(hyphenate));

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}
