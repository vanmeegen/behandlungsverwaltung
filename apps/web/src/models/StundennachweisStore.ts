import { makeAutoObservable, runInAction } from 'mobx';
import type { GraphQLFetcher } from '../api/graphqlClient';

export type StundennachweisErrorCode =
  | 'TEMPLATE_NOT_FOUND'
  | 'TEMPLATE_FILE_MISSING'
  | 'TEMPLATE_WITHOUT_FIELDS'
  | 'VALIDATION_ERROR'
  | 'UNKNOWN';

export interface Stundennachweis {
  dateiname: string;
}

export interface CreateStundennachweisInput {
  kindId: string;
  auftraggeberId: string;
}

const CREATE_STUNDENNACHWEIS = /* GraphQL */ `
  mutation CreateStundennachweis($input: CreateStundennachweisInput!) {
    createStundennachweis(input: $input) {
      dateiname
    }
  }
`;

// Der Stundennachweis ist ein Blanko-Vordruck pro Kind und Auftraggeber —
// er braucht weder Monat noch Rechnung.
export class StundennachweisDraft {
  kindId = '';
  auftraggeberId = '';

  constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }

  setKindId(id: string): void {
    this.kindId = id;
  }
  setAuftraggeberId(id: string): void {
    this.auftraggeberId = id;
  }

  reset(): void {
    this.kindId = '';
    this.auftraggeberId = '';
  }

  valid(): boolean {
    return this.kindId.length > 0 && this.auftraggeberId.length > 0;
  }
}

function parseError(err: unknown): { code: StundennachweisErrorCode; message: string } {
  if (!(err instanceof Error)) return { code: 'UNKNOWN', message: String(err) };
  const msg = err.message;
  if (msg.includes('Keine Stundennachweis-Vorlage hinterlegt')) {
    return { code: 'TEMPLATE_NOT_FOUND', message: 'Keine Stundennachweis-Vorlage hinterlegt.' };
  }
  if (msg.includes('Vorlage enthält keine Formularfelder')) {
    return { code: 'TEMPLATE_WITHOUT_FIELDS', message: msg };
  }
  if (msg.includes('Vorlagen-Datei fehlt')) {
    return { code: 'TEMPLATE_FILE_MISSING', message: 'Vorlagen-Datei fehlt auf der Festplatte.' };
  }
  return { code: 'UNKNOWN', message: msg };
}

export class StundennachweisStore {
  lastCreated: Stundennachweis | null = null;
  error: { code: StundennachweisErrorCode; message: string } | null = null;
  draftStundennachweis = new StundennachweisDraft();

  constructor(private readonly fetcher: GraphQLFetcher) {
    makeAutoObservable(this, {}, { autoBind: true });
  }

  async saveDraft(): Promise<Stundennachweis | null> {
    if (!this.draftStundennachweis.valid()) return null;
    this.error = null;
    this.lastCreated = null;
    try {
      const data = await this.fetcher<{ createStundennachweis: Stundennachweis }>(
        CREATE_STUNDENNACHWEIS,
        {
          input: {
            kindId: this.draftStundennachweis.kindId,
            auftraggeberId: this.draftStundennachweis.auftraggeberId,
          },
        },
      );
      runInAction(() => {
        this.lastCreated = data.createStundennachweis;
      });
      return data.createStundennachweis;
    } catch (err) {
      runInAction(() => {
        this.error = parseError(err);
      });
      return null;
    }
  }

  dismissError(): void {
    this.error = null;
  }
}
