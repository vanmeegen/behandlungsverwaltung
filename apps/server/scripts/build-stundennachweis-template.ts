#!/usr/bin/env bun
/**
 * Baut aus einem Briefpapier-PDF die Stundennachweis-Vorlage
 * („Nachweis über durchgeführte Therapiestunden", Jugendamt München).
 *
 * Kopf- und Fußzeile (als `/Artifact`-Header/-Footer markiert) werden aus
 * dem Quell-PDF übernommen, der Seiteninhalt dazwischen wird verworfen und
 * sauber neu gesetzt: Einleitung mit vier AcroForm-Textfeldern
 * (`kindName`, `geburtsdatum`, `aktenzeichen`, `bescheidDatum`) plus die
 * leeren Tabellen zum händischen Ausfüllen.
 *
 * Aufruf:
 *   bun apps/server/scripts/build-stundennachweis-template.ts \
 *     <briefpapier.pdf> <ziel.pdf> [--therapeut "Vorname Nachname"]
 */
import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { STUNDENNACHWEIS_FIELDS } from '../src/pdf/stundennachweisPdf';

interface Cell {
  /** Zeilen der Zelle; `small` = kleinere Schrift (Klammerzusatz). */
  lines: readonly string[];
  small?: readonly string[];
}

const LEFT = 71;
const RIGHT = 541;
const WIDTH = RIGHT - LEFT;
const BODY_TOP = 710;
/** Oberkante der Fußzeile (Trennlinie des Briefpapiers bei y ≈ 135). */
const BODY_BOTTOM_LIMIT = 142;

const TEXT_SIZE = 11;
const HEAD_SIZE = 9;
const SMALL_SIZE = 7;
const NOTE_SIZE = 8;
const PAD = 4;
const LINE_W = 0.6;
const BLACK = rgb(0, 0, 0);
const GRAY = rgb(0.45, 0.45, 0.45);

const DIRECT_COLS = [98, 92, 84, 98, 98] as const;
const DIRECT_ROWS = 7;
const DIRECT_ROW_H = 19;
const INDIRECT_COLS = [130, 90, 70, 90, 90] as const;
const INDIRECT_ROW_H = 19;

const UNTERSCHRIFT_THERAPEUT: Cell = {
  lines: ['Unterschrift', 'der Therapeutin/', 'des Therapeuten'],
};
const ANZAHL_EINHEITEN: Cell = { lines: ['Anzahl der', 'benötigten', 'Einheiten'] };
const LEER: Cell = { lines: [] };

const DIRECT_HEADER: readonly Cell[] = [
  { lines: ['Therapieart'] },
  { lines: ['Datum der', 'Therapiestunde'] },
  { lines: ['Anzahl der', 'Behandlungs-', 'einheiten'] },
  { lines: ['Unterschrift', 'der Therapeutin/', 'des Therapeuten 1)'] },
  { lines: ['Unterschrift', 'der/des Sorge-', 'berechtigten 1)'] },
];

interface IndirectBlock {
  header: readonly Cell[];
  /** Anzahl leerer Zeilen zum Ausfüllen unter der Kopfzeile. */
  rows: number;
}

const INDIRECT_BLOCKS: readonly IndirectBlock[] = [
  {
    rows: 1,
    header: [
      {
        lines: ['Berichterstellung'],
        small: [
          '(differenzierter Behandlungsplan,',
          'Weiterbewilligungsbericht,',
          'Abschlussbericht)',
        ],
      },
      { lines: ['Berichte vom', '(Datum)'] },
      ANZAHL_EINHEITEN,
      UNTERSCHRIFT_THERAPEUT,
      LEER,
    ],
  },
  {
    rows: 1,
    header: [
      { lines: ['Gespräche mit', 'schulischem System'] },
      { lines: ['Zeitraum, in dem', 'Gespräche', 'stattfanden'] },
      ANZAHL_EINHEITEN,
      UNTERSCHRIFT_THERAPEUT,
      LEER,
    ],
  },
  {
    rows: 2,
    header: [
      { lines: ['Elternarbeit'] },
      { lines: ['Zeitraum'] },
      ANZAHL_EINHEITEN,
      UNTERSCHRIFT_THERAPEUT,
      { lines: ['Unterschrift', 'der/des Sorge-', 'berechtigten'] },
    ],
  },
];

const FUSSNOTE =
  '1) Die Sorgeberechtigten sowie die Therapeutinnen/Therapeuten bestätigen jeweils mit ihrer ' +
  'Unterschrift (Handzeichen reicht nicht aus), dass die Therapiestunden für oben genanntes ' +
  'Kind/oben genannten Jugendlichen tatsächlich und mit der vereinbarten Therapeutin/dem ' +
  'vereinbarten Therapeuten in persona stattgefunden haben. Diese Bestätigung ist ' +
  'Grundvoraussetzung für die Abrechnung mit dem Stadtjugendamt. Gewissenhafte Aufzeichnungen ' +
  'über die Therapiestunden auch von Seiten der Sorgeberechtigten sind daher unerlässlich. Eine ' +
  'Vertretung durch eine andere Therapeutin/einen anderen Therapeuten ist grundsätzlich nicht ' +
  'zulässig.';

function parseArgs(argv: readonly string[]): { src: string; out: string; therapeut: string } {
  const positional: string[] = [];
  let therapeut = 'Birgit van Meegen-Friedrich';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--therapeut') {
      const value = argv[++i];
      if (!value) throw new Error('--therapeut braucht einen Wert');
      therapeut = value.trim();
    } else {
      positional.push(arg);
    }
  }
  const [src, out] = positional;
  if (!src || !out) {
    throw new Error(
      'Aufruf: build-stundennachweis-template.ts <briefpapier.pdf> <ziel.pdf> [--therapeut "…"]',
    );
  }
  return { src, out, therapeut };
}

/**
 * Kürzt den Content-Stream der Seite auf Kopf-/Fußzeile: alles nach dem
 * letzten als Header/Footer markierten Artefakt fliegt raus.
 */
function keepOnlyLetterhead(doc: PDFDocument, page: PDFPage): void {
  const contents = page.node.Contents();
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((ref) => doc.context.lookup(ref))
      : [contents];
  let content = '';
  for (const stream of streams) {
    if (!(stream instanceof PDFRawStream)) {
      throw new Error('Unerwarteter Content-Stream-Typ im Briefpapier');
    }
    content += Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1') + '\n';
  }
  const marker = /\/Artifact\s*<<[^>]*\/Subtype\s*\/(?:Header|Footer)[^>]*>>/g;
  let lastStart = -1;
  for (const match of content.matchAll(marker)) lastStart = match.index;
  if (lastStart < 0) {
    throw new Error('Briefpapier enthält keine als Kopf-/Fußzeile markierten Artefakte');
  }
  const end = content.indexOf('EMC', lastStart);
  if (end < 0) throw new Error('Kopf-/Fußzeilen-Artefakt ist nicht abgeschlossen (EMC fehlt)');
  // q/Q kapselt Text-/Farbzustand der Fußzeile (z. B. Zeichenabstand `Tc`),
  // damit er nicht in den neu gesetzten Inhalt durchschlägt.
  const kept = `q\n${content.slice(0, end + 3)}\nQ\n`;
  const ref = doc.context.register(doc.context.flateStream(Buffer.from(kept, 'latin1')));
  page.node.set(PDFName.of('Contents'), ref);
  page.node.delete(PDFName.of('StructParents'));
}

function assertFits(font: PDFFont, text: string, size: number, maxWidth: number): void {
  const width = font.widthOfTextAtSize(text, size);
  if (width > maxWidth) {
    throw new Error(`Text „${text}" (${width.toFixed(1)} pt) passt nicht in ${maxWidth} pt`);
  }
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function cellHeight(cell: Cell): number {
  const small = cell.small ? cell.small.length * (SMALL_SIZE + 1.5) + 1 : 0;
  return cell.lines.length * (HEAD_SIZE + 2) + small + 2 * PAD;
}

class Builder {
  y = BODY_TOP;

  constructor(
    private readonly page: PDFPage,
    private readonly font: PDFFont,
    private readonly bold: PDFFont,
  ) {}

  text(text: string, x: number, size: number, font: PDFFont = this.font): number {
    this.page.drawText(text, { x, y: this.y, size, font, color: BLACK });
    return x + font.widthOfTextAtSize(text, size);
  }

  hline(y: number, x1 = LEFT, x2 = RIGHT, thickness = LINE_W, color = BLACK): void {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color });
  }

  vlines(cols: readonly number[], top: number, bottom: number): void {
    let x = LEFT;
    for (const w of [0, ...cols]) {
      x += w;
      this.page.drawLine({
        start: { x, y: top },
        end: { x, y: bottom },
        thickness: LINE_W,
        color: BLACK,
      });
    }
  }

  /** Kopfzeile einer Tabelle; liefert die neue Unterkante. */
  headerRow(cols: readonly number[], cells: readonly Cell[], top: number): number {
    const height = Math.max(...cells.map(cellHeight));
    let x = LEFT;
    cells.forEach((cell, i) => {
      const colWidth = cols[i]!;
      let y = top - PAD - HEAD_SIZE + 1.5;
      for (const line of cell.lines) {
        assertFits(this.bold, line, HEAD_SIZE, colWidth - 2 * PAD);
        this.page.drawText(line, { x: x + PAD, y, size: HEAD_SIZE, font: this.bold, color: BLACK });
        y -= HEAD_SIZE + 2;
      }
      y += 1;
      for (const line of cell.small ?? []) {
        assertFits(this.font, line, SMALL_SIZE, colWidth - 2 * PAD);
        this.page.drawText(line, {
          x: x + PAD,
          y,
          size: SMALL_SIZE,
          font: this.font,
          color: BLACK,
        });
        y -= SMALL_SIZE + 1.5;
      }
      x += colWidth;
    });
    const bottom = top - height;
    this.hline(bottom);
    this.vlines(cols, top, bottom);
    return bottom;
  }

  blankRows(cols: readonly number[], top: number, count: number, rowHeight: number): number {
    let y = top;
    for (let i = 0; i < count; i++) {
      y -= rowHeight;
      this.hline(y);
    }
    this.vlines(cols, top, y);
    return y;
  }
}

async function main(): Promise<void> {
  const { src, out, therapeut } = parseArgs(process.argv.slice(2));
  const source = await PDFDocument.load(readFileSync(src));
  const sourcePage = source.getPages()[0];
  if (!sourcePage) throw new Error('Briefpapier-PDF hat keine Seiten');
  keepOnlyLetterhead(source, sourcePage);

  // In ein frisches Dokument kopieren: so landen nur noch erreichbare
  // Objekte in der Vorlage (alter Inhalt, Strukturbaum etc. entfallen).
  const doc = await PDFDocument.create();
  const [page] = await doc.copyPages(source, [0]);
  if (!page) throw new Error('Seite konnte nicht kopiert werden');
  doc.addPage(page);
  doc.setTitle('Nachweis über durchgeführte Therapiestunden');
  doc.setLanguage('de-DE');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const form = doc.getForm();
  const b = new Builder(page, font, bold);

  const addField = (name: string, x: number, width: number): void => {
    const field = form.createTextField(name);
    // Schriftgröße vorab in der Default Appearance setzen: ein späteres
    // `setFontSize` würde den Appearance-Stream neu erzeugen und einen
    // toten XRef-Eintrag hinterlassen.
    field.acroField.setDefaultAppearance(`/${bold.name} ${TEXT_SIZE} Tf`);
    field.addToPage(page, {
      x,
      y: b.y - 4,
      width,
      height: 15,
      font: bold,
      textColor: BLACK,
      borderWidth: 0,
      borderColor: undefined,
      backgroundColor: undefined,
    });
    b.hline(b.y - 3.5, x, x + width, 0.4, GRAY);
  };

  // --- Einleitung ---------------------------------------------------------
  const lead = 15;
  for (const line of [
    'Nachweis über durchgeführte Therapiestunden im Rahmen der ambulanten',
    'Eingliederungshilfe nach § 35a SGB VIII',
  ]) {
    assertFits(bold, line, 12, WIDTH);
    b.text(line, LEFT, 12, bold);
    b.y -= lead;
  }
  b.y -= 6;

  let x = b.text('für', LEFT, TEXT_SIZE) + 6;
  const gebLabelWidth = font.widthOfTextAtSize('geb.', TEXT_SIZE);
  const gebFieldWidth = 72;
  const gebLabelX = RIGHT - gebFieldWidth - 6 - gebLabelWidth;
  addField(STUNDENNACHWEIS_FIELDS.kindName, x, gebLabelX - 10 - x);
  b.text('geb.', gebLabelX, TEXT_SIZE);
  addField(STUNDENNACHWEIS_FIELDS.geburtsdatum, RIGHT - gebFieldWidth, gebFieldWidth);
  b.y -= lead + 6;

  x = b.text('AZ:', LEFT, TEXT_SIZE) + 6;
  addField(STUNDENNACHWEIS_FIELDS.aktenzeichen, x, 220);
  b.y -= lead + 8;

  // Das Leerzeichen gehört zum Text (damit es beim Kopieren erhalten
  // bleibt); vor dem fetten Namen wirkt ein einfacher Wortabstand zu eng,
  // deshalb kommt etwas Luft dazu.
  x = b.text('Für o.g. Kind wurden folgende Therapiestunden durch ', LEFT, TEXT_SIZE) + 2.5;
  assertFits(bold, therapeut, TEXT_SIZE, RIGHT - x);
  b.text(therapeut, x, TEXT_SIZE, bold);
  b.y -= lead + 4;
  x = b.text('gemäß dem Bescheid vom', LEFT, TEXT_SIZE) + 6;
  addField(STUNDENNACHWEIS_FIELDS.bescheidDatum, x, 72);
  b.text('erbracht:', x + 72 + 6, TEXT_SIZE);
  b.y -= 12;

  // --- Tabelle direkte Leistungen ------------------------------------------
  let y = b.y;
  b.hline(y);
  y = b.headerRow(DIRECT_COLS, DIRECT_HEADER, y);
  y = b.blankRows(DIRECT_COLS, y, DIRECT_ROWS, DIRECT_ROW_H);

  // --- Tabelle indirekte Leistungen ----------------------------------------
  const titleHeight = 17;
  page.drawText('Indirekte Leistungen', {
    x: LEFT + PAD,
    y: y - titleHeight + 5,
    size: 10.5,
    font: bold,
    color: BLACK,
  });
  b.vlines([WIDTH], y, y - titleHeight);
  y -= titleHeight;
  b.hline(y);
  for (const block of INDIRECT_BLOCKS) {
    y = b.headerRow(INDIRECT_COLS, block.header, y);
    y = b.blankRows(INDIRECT_COLS, y, block.rows, INDIRECT_ROW_H);
  }

  // --- Fußnote -------------------------------------------------------------
  y -= 11;
  for (const line of wrap(font, FUSSNOTE, NOTE_SIZE, WIDTH)) {
    page.drawText(line, { x: LEFT, y, size: NOTE_SIZE, font, color: BLACK });
    y -= NOTE_SIZE + 1.8;
  }
  const bottom = y + NOTE_SIZE;
  if (bottom < BODY_BOTTOM_LIMIT) {
    throw new Error(
      `Inhalt ragt in die Fußzeile: Unterkante ${bottom.toFixed(1)} < ${BODY_BOTTOM_LIMIT}`,
    );
  }

  // Appearances existieren seit addToPage; ein erneutes Erzeugen beim
  // Speichern würde nur tote XRef-Einträge hinterlassen.
  writeFileSync(out, await doc.save({ updateFieldAppearances: false }));
  console.log(`Vorlage geschrieben: ${out} (Inhalt endet bei y=${bottom.toFixed(1)})`);
}

await main();
