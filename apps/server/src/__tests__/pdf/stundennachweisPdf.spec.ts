import { describe, expect, it } from 'bun:test';
import { PDFDocument } from 'pdf-lib';
import { PDFParse } from 'pdf-parse';
import {
  renderStundennachweisPdf,
  StundennachweisVorlageOhneFelderError,
  STUNDENNACHWEIS_FIELDS,
  type StundennachweisPdfInput,
} from '../../pdf/stundennachweisPdf';
import { makeStundennachweisTemplate } from '../helpers/stundennachweisTemplate';

async function parsePdfText(bytes: Uint8Array): Promise<string> {
  const parser = new PDFParse({ data: bytes });
  const r = (await parser.getText()) as { text: string };
  return r.text;
}

function input(
  templateBytes: Uint8Array,
  overrides: Partial<StundennachweisPdfInput> = {},
): StundennachweisPdfInput {
  return {
    templateBytes,
    kind: {
      vorname: 'Anna',
      nachname: 'Musterfrau',
      geburtsdatum: new Date('2018-03-14T00:00:00.000Z'),
      aktenzeichen: 'WJH-4711/2026',
    },
    bescheidDatum: new Date('2026-01-15T00:00:00.000Z'),
    ...overrides,
  };
}

describe('renderStundennachweisPdf (AC-STD-02)', () => {
  it('füllt die Formularfelder der Vorlage mit den Stammdaten des Kindes', async () => {
    const template = await makeStundennachweisTemplate();
    const text = await parsePdfText(await renderStundennachweisPdf(input(template)));
    expect(text).toContain('Musterfrau, Anna');
    expect(text).toContain('14.03.2018');
    expect(text).toContain('WJH-4711/2026');
    expect(text).toContain('15.01.2026');
  });

  it('flacht das Formular ab — das Ergebnis enthält keine Formularfelder mehr', async () => {
    const template = await makeStundennachweisTemplate();
    const bytes = await renderStundennachweisPdf(input(template));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(1);
  });

  it('lässt das Bescheid-Datum leer, wenn keines hinterlegt ist', async () => {
    const template = await makeStundennachweisTemplate();
    const text = await parsePdfText(
      await renderStundennachweisPdf(input(template, { bescheidDatum: null })),
    );
    expect(text).toContain('Musterfrau, Anna');
    expect(text).not.toContain('15.01.2026');
  });

  it('kommt mit einer Vorlage zurecht, der einzelne Felder fehlen', async () => {
    const template = await makeStundennachweisTemplate([STUNDENNACHWEIS_FIELDS.kindName]);
    const text = await parsePdfText(await renderStundennachweisPdf(input(template)));
    expect(text).toContain('Musterfrau, Anna');
    expect(text).not.toContain('WJH-4711/2026');
  });

  it('lehnt eine Vorlage ohne jedes der Formularfelder ab', async () => {
    const template = await makeStundennachweisTemplate([]);
    await expect(renderStundennachweisPdf(input(template))).rejects.toBeInstanceOf(
      StundennachweisVorlageOhneFelderError,
    );
  });

  it('kürzt keine Werte an einer maxLength der Vorlage', async () => {
    const doc = await PDFDocument.load(await makeStundennachweisTemplate());
    doc.getForm().getTextField(STUNDENNACHWEIS_FIELDS.kindName).setMaxLength(5);
    const text = await parsePdfText(await renderStundennachweisPdf(input(await doc.save())));
    expect(text).toContain('Musterfrau, Anna');
  });
});
