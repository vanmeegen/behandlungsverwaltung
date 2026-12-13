import { describe, expect, it, vi } from 'vitest';
import type { GraphQLFetcher } from '../../api/graphqlClient';
import { StundennachweisStore } from '../../models/StundennachweisStore';

describe('StundennachweisStore.saveDraft', () => {
  it('dispatches createStundennachweis and stores the result as lastCreated', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      createStundennachweis: { dateiname: 'ST-Anna_Musterfrau.pdf' },
    });
    const store = new StundennachweisStore(fetcher as unknown as GraphQLFetcher);
    store.draftStundennachweis.setKindId('10');
    store.draftStundennachweis.setAuftraggeberId('20');

    const r = await store.saveDraft();
    expect(r?.dateiname).toBe('ST-Anna_Musterfrau.pdf');
    expect(store.lastCreated?.dateiname).toBe('ST-Anna_Musterfrau.pdf');
    expect(store.error).toBeNull();
    expect(fetcher.mock.calls[0]?.[1]).toEqual({ input: { kindId: '10', auftraggeberId: '20' } });
  });

  it('maps the missing-template errors', async () => {
    const notFound = vi
      .fn()
      .mockRejectedValue(
        new Error('Keine Stundennachweis-Vorlage hinterlegt.'),
      ) as unknown as GraphQLFetcher;
    const store1 = new StundennachweisStore(notFound);
    store1.draftStundennachweis.setKindId('10');
    store1.draftStundennachweis.setAuftraggeberId('20');
    await store1.saveDraft();
    expect(store1.error?.code).toBe('TEMPLATE_NOT_FOUND');

    const fileMissing = vi
      .fn()
      .mockRejectedValue(
        new Error('Vorlagen-Datei fehlt auf der Festplatte.'),
      ) as unknown as GraphQLFetcher;
    const store2 = new StundennachweisStore(fileMissing);
    store2.draftStundennachweis.setKindId('10');
    store2.draftStundennachweis.setAuftraggeberId('20');
    await store2.saveDraft();
    expect(store2.error?.code).toBe('TEMPLATE_FILE_MISSING');
  });

  it('maps the template-without-fields error and keeps the server message', async () => {
    const message =
      'Die Stundennachweis-Vorlage enthält keine Formularfelder. Bitte die Vorlage mit den Feldern kindName, geburtsdatum, aktenzeichen und bescheidDatum hochladen.';
    const store = new StundennachweisStore(
      vi.fn().mockRejectedValue(new Error(message)) as unknown as GraphQLFetcher,
    );
    store.draftStundennachweis.setKindId('10');
    store.draftStundennachweis.setAuftraggeberId('20');
    await store.saveDraft();
    expect(store.error).toEqual({ code: 'TEMPLATE_WITHOUT_FIELDS', message });
  });

  it('refuses saveDraft when required fields are empty', async () => {
    const fetcher = vi.fn();
    const store = new StundennachweisStore(fetcher as unknown as GraphQLFetcher);
    const r = await store.saveDraft();
    expect(r).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
