import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFParse } from 'pdf-parse';
import { auftraggeber, kinder, templateFiles, therapien } from '../../db/schema';
import {
  createStundennachweis,
  StundennachweisEntityNotFoundError,
} from '../../services/stundennachweisService';
import { TemplateFileMissingError, TemplateNotFoundError } from '../../services/templateResolver';
import { makeStundennachweisTemplate } from '../helpers/stundennachweisTemplate';
import { createTestDb, type TestDb } from '../helpers/testDb';

async function writeTemplate(ctx: TestDb, filename: string): Promise<void> {
  const bytes = await makeStundennachweisTemplate();
  writeFileSync(join(ctx.paths.templatesDir, filename), Buffer.from(bytes));
}

async function readPdfText(path: string): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(readFileSync(path)) });
  return ((await parser.getText()) as { text: string }).text;
}

interface Seed {
  kindId: number;
  auftraggeberId: number;
}

function seedKindAndAuftraggeber(
  ctx: TestDb,
  kindNames: { vorname: string; nachname: string },
): Seed {
  const [k] = ctx.db
    .insert(kinder)
    .values({
      vorname: kindNames.vorname,
      nachname: kindNames.nachname,
      geburtsdatum: new Date('2018-03-14T00:00:00.000Z'),
      strasse: 'Hauptstr.',
      hausnummer: '12',
      plz: '50667',
      stadt: 'Köln',
      aktenzeichen: 'K-2026-001',
    })
    .returning()
    .all();
  const [a] = ctx.db
    .insert(auftraggeber)
    .values({
      typ: 'firma',
      firmenname: 'Jugendamt Köln',
      strasse: 'Kalker Hauptstr.',
      hausnummer: '247-273',
      plz: '51103',
      stadt: 'Köln',
      stundensatzCents: 4500,
      rechnungskopfText: 'Mein Honorar …:',
    })
    .returning()
    .all();
  return { kindId: k!.id, auftraggeberId: a!.id };
}

function seedTherapie(
  ctx: TestDb,
  seed: Seed,
  values: { startdatum: string; bescheiddatum: string | null },
): void {
  ctx.db
    .insert(therapien)
    .values({
      kindId: seed.kindId,
      auftraggeberId: seed.auftraggeberId,
      form: 'lerntherapie',
      bewilligteBe: 60,
      startdatum: new Date(`${values.startdatum}T00:00:00.000Z`),
      bescheiddatum: values.bescheiddatum
        ? new Date(`${values.bescheiddatum}T00:00:00.000Z`)
        : null,
    })
    .run();
}

describe('createStundennachweis (AC-STD-01, AC-STD-03, AC-STD-04)', () => {
  let ctx: TestDb;
  let seed: Seed;

  beforeEach(async () => {
    ctx = createTestDb();
    seed = seedKindAndAuftraggeber(ctx, { vorname: 'Anna', nachname: 'Musterfrau' });
    await writeTemplate(ctx, 'stunden-global.pdf');
    ctx.db
      .insert(templateFiles)
      .values({ kind: 'stundennachweis', auftraggeberId: null, filename: 'stunden-global.pdf' })
      .run();
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it('writes the PDF under timesheets/ as ST-<Kindesname>.pdf — ohne Rechnung und ohne Monat', async () => {
    const result = await createStundennachweis(ctx.db, ctx.paths, seed);
    expect(result.dateiname).toBe('ST-Anna_Musterfrau.pdf');

    const timesheetsPath = join(ctx.paths.timesheetsDir, result.dateiname);
    expect(existsSync(timesheetsPath)).toBe(true);
    expect(existsSync(join(ctx.paths.billsDir, result.dateiname))).toBe(false);
  });

  it('recreates a missing timesheets/ directory', async () => {
    rmSync(ctx.paths.timesheetsDir, { recursive: true, force: true });
    const result = await createStundennachweis(ctx.db, ctx.paths, seed);
    expect(existsSync(join(ctx.paths.timesheetsDir, result.dateiname))).toBe(true);
  });

  it('fills the Stammdaten of the Kind into the template (AC-STD-02)', async () => {
    const result = await createStundennachweis(ctx.db, ctx.paths, seed);
    const text = await readPdfText(join(ctx.paths.timesheetsDir, result.dateiname));
    expect(text).toContain('Musterfrau, Anna');
    expect(text).toContain('14.03.2018');
    expect(text).toContain('K-2026-001');
  });

  it('takes the Bescheid-Datum from the latest Therapie that has one', async () => {
    seedTherapie(ctx, seed, { startdatum: '2025-01-01', bescheiddatum: '2024-12-10' });
    seedTherapie(ctx, seed, { startdatum: '2026-02-01', bescheiddatum: '2026-01-15' });
    seedTherapie(ctx, seed, { startdatum: '2026-06-01', bescheiddatum: null });
    const result = await createStundennachweis(ctx.db, ctx.paths, seed);
    const text = await readPdfText(join(ctx.paths.timesheetsDir, result.dateiname));
    expect(text).toContain('15.01.2026');
    expect(text).not.toContain('10.12.2024');
  });

  it('ignores the Bescheid-Datum of another Auftraggeber', async () => {
    const other = seedKindAndAuftraggeber(ctx, { vorname: 'Ben', nachname: 'Beispiel' });
    seedTherapie(
      ctx,
      { kindId: seed.kindId, auftraggeberId: other.auftraggeberId },
      { startdatum: '2026-02-01', bescheiddatum: '2026-01-15' },
    );
    const result = await createStundennachweis(ctx.db, ctx.paths, seed);
    const text = await readPdfText(join(ctx.paths.timesheetsDir, result.dateiname));
    expect(text).not.toContain('15.01.2026');
  });

  it('folds umlauts in the filename (AC-STD-04)', async () => {
    const bjoern = seedKindAndAuftraggeber(ctx, { vorname: 'Björn', nachname: 'Über-Meier' });
    const result = await createStundennachweis(ctx.db, ctx.paths, bjoern);
    expect(result.dateiname).toBe('ST-Bjoern_Ueber_Meier.pdf');
  });

  it('throws StundennachweisEntityNotFoundError for an unknown Kind', async () => {
    await expect(
      createStundennachweis(ctx.db, ctx.paths, { ...seed, kindId: 9999 }),
    ).rejects.toBeInstanceOf(StundennachweisEntityNotFoundError);
  });

  it('prefers per-Auftraggeber template over global (AC-STD-03)', async () => {
    await writeTemplate(ctx, 'stunden-ag.pdf');
    ctx.db
      .insert(templateFiles)
      .values({
        kind: 'stundennachweis',
        auftraggeberId: seed.auftraggeberId,
        filename: 'stunden-ag.pdf',
      })
      .run();
    // Globale Datei entfernen: gewinnt die Auftraggeber-Vorlage, klappt es trotzdem.
    rmSync(join(ctx.paths.templatesDir, 'stunden-global.pdf'));
    const result = await createStundennachweis(ctx.db, ctx.paths, seed);
    expect(existsSync(join(ctx.paths.timesheetsDir, result.dateiname))).toBe(true);
  });

  it('throws TemplateNotFoundError when no stundennachweis template is registered', async () => {
    ctx.db.delete(templateFiles).run();
    await expect(createStundennachweis(ctx.db, ctx.paths, seed)).rejects.toBeInstanceOf(
      TemplateNotFoundError,
    );
  });

  it('throws TemplateFileMissingError when the template row points at a missing file', async () => {
    ctx.db.delete(templateFiles).run();
    ctx.db
      .insert(templateFiles)
      .values({ kind: 'stundennachweis', auftraggeberId: null, filename: 'does-not-exist.pdf' })
      .run();
    await expect(createStundennachweis(ctx.db, ctx.paths, seed)).rejects.toBeInstanceOf(
      TemplateFileMissingError,
    );
  });
});
