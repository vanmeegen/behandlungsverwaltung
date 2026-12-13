import { builder } from '../builder';

export interface StundennachweisPayload {
  dateiname: string;
}

export const StundennachweisRef = builder
  .objectRef<StundennachweisPayload>('Stundennachweis')
  .implement({
    fields: (t) => ({
      dateiname: t.exposeString('dateiname'),
    }),
  });

export const CreateStundennachweisInputRef = builder.inputType('CreateStundennachweisInput', {
  fields: (t) => ({
    kindId: t.id({ required: true }),
    auftraggeberId: t.id({ required: true }),
  }),
});
