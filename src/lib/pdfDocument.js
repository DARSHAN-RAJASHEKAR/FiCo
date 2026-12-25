// Opening, cleaning and saving PDFs with pdf-lib.
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, EncryptedPDFError,
} from '@cantoo/pdf-lib';

const name = (value) => PDFName.of(value);

/** Open a PDF for editing. Locked files fail with a message that says what to do. */
export async function openForEditing(bytes) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    if (err instanceof EncryptedPDFError) {
      const locked = new Error('it is password-protected. Remove the password with Unlock PDF first');
      locked.name = 'PasswordException';
      throw locked;
    }
    throw err;
  }
}

/** Message for a PDF that couldn't be opened. */
export function openErrorMessage(fileName, err) {
  return err.name === 'PasswordException'
    ? `${fileName} is password-protected. Remove the password with Unlock PDF first.`
    : `${fileName} couldn't be opened. It may be damaged or not a PDF.`;
}

/** Delete everything the document no longer points to, so removed pages and old versions don't stay in the file. */
export function dropUnused(pdfDoc) {
  const { context } = pdfDoc;
  const used = new Set();
  const queue = Object.values(context.trailerInfo).filter(Boolean);

  while (queue.length) {
    const obj = queue.pop();
    if (obj instanceof PDFRef) {
      if (used.has(obj)) continue;
      used.add(obj);
      const target = context.lookup(obj);
      if (target) queue.push(target);
    } else if (obj instanceof PDFDict) {
      for (const value of obj.values()) queue.push(value);
    } else if (obj instanceof PDFArray) {
      for (const value of obj.asArray()) queue.push(value);
    } else if (obj instanceof PDFStream) {
      queue.push(obj.dict);
    }
  }

  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!used.has(ref)) context.delete(ref);
  }
}

/**
 * Keep only the listed pages, in the given order. Pages left out are deleted
 * from the file, not just hidden.
 * @param {{ index: number, turn: number }[]} order - page index and extra rotation in degrees
 */
export function arrangePages(pdfDoc, order) {
  const { context, catalog } = pdfDoc;
  const pages = pdfDoc.getPages();
  const rootRef = catalog.get(name('Pages'));

  const kept = order.map(({ index, turn }) => {
    const { node, ref } = pages[index];
    // Settings can come from a parent group that is about to go away.
    for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
      const value = node.getInheritableAttribute(name(key));
      if (value && !node.has(name(key))) node.set(name(key), value);
    }
    if (turn) {
      const angle = (node.Rotate()?.asNumber() || 0) + turn;
      node.set(name('Rotate'), PDFNumber.of(((angle % 360) + 360) % 360));
    }
    return ref;
  });

  const keptSet = new Set(kept);
  const goneFields = new Set();
  for (const { node, ref } of pages) {
    if (keptSet.has(ref)) {
      node.set(name('Parent'), rootRef);
      continue;
    }
    for (const annotation of node.Annots()?.asArray() || []) {
      if (!(annotation instanceof PDFRef)) continue;
      goneFields.add(annotation);
      context.delete(annotation);
    }
    context.delete(ref);
  }

  const root = catalog.Pages();
  root.set(name('Kids'), context.obj(kept));
  root.set(name('Count'), PDFNumber.of(kept.length));

  const form = catalog.lookupMaybe(name('AcroForm'), PDFDict);
  const fields = form?.lookupMaybe(name('Fields'), PDFArray);
  if (fields) form.set(name('Fields'), context.obj(fields.asArray().filter(f => !goneFields.has(f))));

  dropUnused(pdfDoc);
}

/** Save without touching form fields or adding pages. */
export function savePdf(pdfDoc) {
  return pdfDoc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
}
