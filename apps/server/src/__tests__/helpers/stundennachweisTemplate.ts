import { PDFDocument } from 'pdf-lib';
import { STUNDENNACHWEIS_FIELDS } from '../../pdf/stundennachweisPdf';

const ALL_FIELDS: readonly string[] = Object.values(STUNDENNACHWEIS_FIELDS);

/** Leere A4-Vorlage mit den AcroForm-Textfeldern des Stundennachweises. */
export async function makeStundennachweisTemplate(
  fieldNames: readonly string[] = ALL_FIELDS,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const form = doc.getForm();
  fieldNames.forEach((name, i) => {
    form.createTextField(name).addToPage(page, { x: 70, y: 700 - i * 24, width: 300, height: 16 });
  });
  return doc.save();
}
