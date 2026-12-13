import { stundennachweisDateiname } from '@behandlungsverwaltung/shared';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../db/client';
import { auftraggeber as auftraggeberTbl, kinder as kinderTbl, therapien } from '../db/schema';
import type { Paths } from '../paths';
import { renderStundennachweisPdf } from '../pdf/stundennachweisPdf';
import { resolveTemplate } from './templateResolver';

export class StundennachweisEntityNotFoundError extends Error {
  constructor(entity: 'Kind' | 'Auftraggeber', id: number) {
    super(`${entity} ${id} nicht gefunden`);
    this.name = 'StundennachweisEntityNotFoundError';
  }
}

export interface CreateStundennachweisInput {
  kindId: number;
  auftraggeberId: number;
}

export interface CreateStundennachweisResult {
  dateiname: string;
}

// „Gemäß dem Bescheid vom …": Bescheid-Datum der jüngsten Therapie
// (nach Startdatum) dieses Kindes beim Auftraggeber, die eines hinterlegt hat.
function findBescheidDatum(db: Db, kindId: number, auftraggeberId: number): Date | null {
  const [row] = db
    .select({ bescheiddatum: therapien.bescheiddatum })
    .from(therapien)
    .where(
      and(
        eq(therapien.kindId, kindId),
        eq(therapien.auftraggeberId, auftraggeberId),
        isNotNull(therapien.bescheiddatum),
      ),
    )
    .orderBy(desc(therapien.startdatum), desc(therapien.id))
    .limit(1)
    .all();
  return row?.bescheiddatum ?? null;
}

// AC-STD-01..04: Der Stundennachweis ist ein Blanko-Vordruck pro Kind und
// Auftraggeber. Er braucht weder Monat noch Rechnung: die Vorlage wird mit
// den Stammdaten des Kindes gefüllt und als `ST-<Vorname>_<Nachname>.pdf`
// nach `paths.timesheetsDir` geschrieben; die Tabelle füllt die Therapeutin
// von Hand aus.
export async function createStundennachweis(
  db: Db,
  paths: Paths,
  input: CreateStundennachweisInput,
): Promise<CreateStundennachweisResult> {
  const [kind] = db.select().from(kinderTbl).where(eq(kinderTbl.id, input.kindId)).all();
  if (!kind) throw new StundennachweisEntityNotFoundError('Kind', input.kindId);
  const [ag] = db
    .select({ id: auftraggeberTbl.id })
    .from(auftraggeberTbl)
    .where(eq(auftraggeberTbl.id, input.auftraggeberId))
    .all();
  if (!ag) throw new StundennachweisEntityNotFoundError('Auftraggeber', input.auftraggeberId);

  const templatePath = resolveTemplate(db, paths, 'stundennachweis', input.auftraggeberId);
  const templateBytes = new Uint8Array(readFileSync(templatePath));

  const pdfBytes = await renderStundennachweisPdf({
    templateBytes,
    kind: {
      vorname: kind.vorname,
      nachname: kind.nachname,
      geburtsdatum: kind.geburtsdatum,
      aktenzeichen: kind.aktenzeichen,
    },
    bescheidDatum: findBescheidDatum(db, input.kindId, input.auftraggeberId),
  });

  const dateiname = stundennachweisDateiname(kind.vorname, kind.nachname);
  // Der Ordner wird beim Start angelegt, kann aber zur Laufzeit gelöscht
  // worden sein (z. B. beim Aufräumen von Hand).
  mkdirSync(paths.timesheetsDir, { recursive: true });
  writeFileSync(join(paths.timesheetsDir, dateiname), pdfBytes);

  return { dateiname };
}
