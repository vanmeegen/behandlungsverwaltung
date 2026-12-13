import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFParse } from 'pdf-parse';
import { TIMESHEETS_DIR } from './helpers/paths';
import {
  resetDb,
  seedAuftraggeber,
  seedKind,
  seedTherapie,
  uploadFixtureTemplate,
} from './helpers/seed';
import { StundennachweisPage } from './pages/StundennachweisPage';

// Leere A4-Seite mit den AcroForm-Feldern kindName, geburtsdatum,
// aktenzeichen und bescheidDatum.
const FIXTURE_PATH = resolve(
  fileURLToPath(import.meta.url),
  '..',
  'fixtures',
  'template-stundennachweis.pdf',
);

const DATEINAME = 'ST-Anna_Musterfrau.pdf';

async function seedHappyPath(): Promise<{ kindId: string; auftraggeberId: string }> {
  const kind = await seedKind({
    vorname: 'Anna',
    nachname: 'Musterfrau',
    geburtsdatum: '2018-03-14',
    strasse: 'Hauptstr.',
    hausnummer: '12',
    plz: '50667',
    stadt: 'Köln',
    aktenzeichen: 'WJH-4711/2026',
  });
  const ag = await seedAuftraggeber({
    typ: 'firma',
    firmenname: 'Jugendamt Köln',
    strasse: 'Kalker Hauptstr.',
    hausnummer: '247-273',
    plz: '51103',
    stadt: 'Köln',
    stundensatzCents: 4500,
  });
  await seedTherapie({
    kindId: kind.id,
    auftraggeberId: ag.id,
    form: 'lerntherapie',
    bewilligteBe: 60,
    taetigkeit: 'lerntherapie',
    bescheiddatum: '2026-01-15',
  });
  await uploadFixtureTemplate({
    kind: 'stundennachweis',
    auftraggeberId: null,
    base64: readFileSync(FIXTURE_PATH).toString('base64'),
  });
  return { kindId: kind.id, auftraggeberId: ag.id };
}

test.describe('UC-3.3 Stundennachweis erstellen', () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test('erstellen: Vordruck enthält die Stammdaten des Kindes — ohne Rechnung und ohne Monat', async ({
    page,
  }) => {
    const { kindId, auftraggeberId } = await seedHappyPath();

    const formPage = new StundennachweisPage(page);
    await formPage.goto();
    await formPage.chooseKind(kindId);
    // AC-STD-05: der einzige passende Auftraggeber wird automatisch gewählt.
    await expect(formPage.auftraggeberSelect).toHaveValue(auftraggeberId);
    await formPage.submitAndWait();

    await expect(formPage.successToast).toBeVisible();
    await expect(formPage.successLink).toHaveAttribute('href', `/timesheets/${DATEINAME}`);

    const timesheetsPath = join(TIMESHEETS_DIR, DATEINAME);
    expect(existsSync(timesheetsPath)).toBe(true);

    const text = (
      (await new PDFParse({
        data: new Uint8Array(readFileSync(timesheetsPath)),
      }).getText()) as { text: string }
    ).text;

    expect(text).toContain('Musterfrau, Anna');
    expect(text).toContain('14.03.2018');
    expect(text).toContain('WJH-4711/2026');
    expect(text).toContain('15.01.2026');
  });
});
