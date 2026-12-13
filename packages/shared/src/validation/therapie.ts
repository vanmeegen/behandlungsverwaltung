import { z } from 'zod';
import { TAETIGKEIT_VALUES } from './taetigkeit';
import { THERAPIE_FORM_VALUES, type TherapieFormValue } from './therapieFormValues';

export { THERAPIE_FORM_VALUES, type TherapieFormValue };

const idSchema = z
  .union([z.string().min(1), z.number().int().positive()], { error: 'ID ist Pflicht' })
  .transform((v) => String(v));

// Tätigkeit ist optional auf Therapie-Ebene: sie dient nur als Vorbelegung
// für daraus erfasste Behandlungen (§2.3/§2.4). Nicht-Enum-Werte aus
// Freitext-Altbeständen werden auf null abgebildet.
const taetigkeitNullableSchema = z
  .string()
  .nullish()
  .transform((v) => {
    if (v === null || v === undefined) return null;
    const trimmed = v.trim();
    if (trimmed.length === 0) return null;
    return (TAETIGKEIT_VALUES as readonly string[]).includes(trimmed)
      ? (trimmed as (typeof TAETIGKEIT_VALUES)[number])
      : null;
  });

const kommentarSchema = z
  .string()
  .nullish()
  .transform((v) => {
    if (v === null || v === undefined) return null;
    const trimmed = v.trim();
    return trimmed.length === 0 ? null : trimmed;
  });

// Bescheid-Datum ist optional; leere Eingaben werden zu null.
const bescheiddatumSchema = z
  .string()
  .nullish()
  .transform((v, ctx) => {
    if (v === null || v === undefined) return null;
    const trimmed = v.trim();
    if (trimmed.length === 0) return null;
    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({ code: 'custom', message: 'Bescheid-Datum ist ungültig' });
      return z.NEVER;
    }
    return date;
  });

export const therapieSchema = z
  .object({
    kindId: idSchema,
    auftraggeberId: idSchema,
    form: z.enum(THERAPIE_FORM_VALUES, {
      error: 'Therapieform ist ungültig',
    }),
    kommentar: kommentarSchema,
    startdatum: z
      .string({ error: 'Startdatum ist Pflicht' })
      .min(1, 'Startdatum ist Pflicht')
      .pipe(z.coerce.date()),
    bescheiddatum: bescheiddatumSchema,
    bewilligteBe: z
      .number({ error: 'Bewilligte Behandlungseinheiten müssen > 0 sein' })
      .int('Bewilligte Behandlungseinheiten müssen > 0 sein')
      .positive('Bewilligte Behandlungseinheiten müssen > 0 sein'),
    taetigkeit: taetigkeitNullableSchema,
    gruppentherapie: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.form === 'sonstiges' && !data.kommentar) {
      ctx.addIssue({
        code: 'custom',
        path: ['kommentar'],
        message: 'Kommentar ist Pflicht bei Sonstiges',
      });
    }
  });

export type TherapieInputType = z.infer<typeof therapieSchema>;
