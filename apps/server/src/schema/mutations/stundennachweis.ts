import { GraphQLError } from 'graphql';
import {
  createStundennachweis,
  StundennachweisEntityNotFoundError,
} from '../../services/stundennachweisService';
import { StundennachweisVorlageOhneFelderError } from '../../pdf/stundennachweisPdf';
import { TemplateFileMissingError, TemplateNotFoundError } from '../../services/templateResolver';
import { builder, resolvePaths } from '../builder';
import { CreateStundennachweisInputRef, StundennachweisRef } from '../types/stundennachweis';

builder.mutationField('createStundennachweis', (t) =>
  t.field({
    type: StundennachweisRef,
    args: {
      input: t.arg({ type: CreateStundennachweisInputRef, required: true }),
    },
    resolve: async (_parent, args, ctx) => {
      const paths = resolvePaths(ctx);
      const kindId = Number(args.input.kindId);
      const auftraggeberId = Number(args.input.auftraggeberId);
      if (!Number.isInteger(kindId) || !Number.isInteger(auftraggeberId)) {
        throw new GraphQLError('Kind oder Auftraggeber ist ungültig', {
          extensions: { code: 'VALIDATION_ERROR' },
        });
      }
      try {
        return await createStundennachweis(ctx.db, paths, { kindId, auftraggeberId });
      } catch (err) {
        if (err instanceof StundennachweisEntityNotFoundError) {
          throw new GraphQLError('Kind oder Auftraggeber nicht gefunden', {
            extensions: { code: 'NOT_FOUND' },
          });
        }
        if (err instanceof StundennachweisVorlageOhneFelderError) {
          throw new GraphQLError(
            'Die Stundennachweis-Vorlage enthält keine Formularfelder. Bitte die Vorlage mit den Feldern kindName, geburtsdatum, aktenzeichen und bescheidDatum hochladen.',
            { extensions: { code: 'TEMPLATE_WITHOUT_FIELDS' } },
          );
        }
        if (err instanceof TemplateNotFoundError) {
          throw new GraphQLError('Keine Stundennachweis-Vorlage hinterlegt.', {
            extensions: { code: 'TEMPLATE_NOT_FOUND' },
          });
        }
        if (err instanceof TemplateFileMissingError) {
          throw new GraphQLError('Vorlagen-Datei fehlt auf der Festplatte.', {
            extensions: { code: 'TEMPLATE_FILE_MISSING' },
          });
        }
        throw err;
      }
    },
  }),
);
