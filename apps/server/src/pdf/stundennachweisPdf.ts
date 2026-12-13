import { formatDateDe } from '@behandlungsverwaltung/shared';
import { PDFDocument, StandardFonts, type PDFFont, type PDFForm } from 'pdf-lib';

/**
 * AcroForm-Feldnamen der Stundennachweis-Vorlage. Die Vorlage selbst
 * enthält Briefkopf, Einleitungstext und die leeren Tabellen — die App
 * füllt nur diese Felder; die Tabellen werden von Hand ausgefüllt.
 */
export const STUNDENNACHWEIS_FIELDS = {
  kindName: 'kindName',
  geburtsdatum: 'geburtsdatum',
  aktenzeichen: 'aktenzeichen',
  bescheidDatum: 'bescheidDatum',
} as const;

export interface StundennachweisKindForPdf {
  vorname: string;
  nachname: string;
  geburtsdatum: Date;
  aktenzeichen: string;
}

export interface StundennachweisPdfInput {
  templateBytes: Uint8Array;
  kind: StundennachweisKindForPdf;
  /** Datum des Bewilligungsbescheids; `null` ⇒ Feld bleibt zum Eintragen leer. */
  bescheidDatum: Date | null;
}

/**
 * Die Vorlage enthält keines der erwarteten Felder — typischerweise wurde
 * das Original-PDF ohne Formularfelder hochgeladen. Ohne diesen Fehler käme
 * die Vorlage unverändert (mit Platzhaltern) als „Stundennachweis" heraus.
 */
export class StundennachweisVorlageOhneFelderError extends Error {
  constructor() {
    super(
      `Stundennachweis-Vorlage enthält keines der Formularfelder ${Object.values(
        STUNDENNACHWEIS_FIELDS,
      ).join(', ')}`,
    );
    this.name = 'StundennachweisVorlageOhneFelderError';
  }
}

function setField(form: PDFForm, font: PDFFont, name: string, value: string): void {
  const field = form.getFieldMaybe(name);
  if (!field) {
    // Vorlage ist autor-kontrolliert: ein fehlendes Feld bricht den Druck
    // nicht ab, wird aber geloggt, damit auffällt, dass Stammdaten fehlen.
    console.warn(`[stundennachweisPdf] Vorlage enthält kein AcroForm-Feld "${name}"`);
    return;
  }
  try {
    const textField = form.getTextField(name);
    // Eine maxLength der Vorlage darf validierte Stammdaten nicht abweisen.
    textField.setMaxLength(undefined);
    textField.setText(value);
    textField.updateAppearances(font);
  } catch (err) {
    // Falsch konfiguriertes Feld (z. B. Checkbox statt Textfeld): Druck
    // läuft weiter, die Therapeutin sieht im Log, dass die Vorlage klemmt.
    console.error(`[stundennachweisPdf] AcroForm-Feld "${name}" konnte nicht gefüllt werden:`, err);
  }
}

export async function renderStundennachweisPdf(
  input: StundennachweisPdfInput,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(input.templateBytes);
  if (doc.getPageCount() === 0) throw new Error('Template-PDF hat keine Seiten');
  const font = await doc.embedFont(StandardFonts.HelveticaBold);

  const { kind } = input;
  const form = doc.getForm();
  const hasAnyField = Object.values(STUNDENNACHWEIS_FIELDS).some(
    (name) => form.getFieldMaybe(name) !== undefined,
  );
  if (!hasAnyField) throw new StundennachweisVorlageOhneFelderError();
  setField(form, font, STUNDENNACHWEIS_FIELDS.kindName, `${kind.nachname}, ${kind.vorname}`);
  setField(form, font, STUNDENNACHWEIS_FIELDS.geburtsdatum, formatDateDe(kind.geburtsdatum));
  setField(form, font, STUNDENNACHWEIS_FIELDS.aktenzeichen, kind.aktenzeichen);
  setField(
    form,
    font,
    STUNDENNACHWEIS_FIELDS.bescheidDatum,
    input.bescheidDatum ? formatDateDe(input.bescheidDatum) : '',
  );

  // Abflachen ergibt einen fertigen Vordruck, der in jedem Viewer und auf
  // Papier gleich aussieht.
  form.flatten();

  return doc.save();
}
