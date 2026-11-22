import { z } from "zod";

const IsoUtc = z.string().datetime();

export const ResolutionStatusSchema = z.enum(["resolved", "voided", "failed"]);

/**
 * Espejo de la tabla `resolutions`. Cada intento de resolver un mercado queda
 * registrado; solo uno es final.
 * `observed_value` es texto decimal (así lo devuelve PostgreSQL para `numeric`);
 * se convierte con parseDecimalString antes de comparar.
 */
export const ResolutionSchema = z
  .object({
    id: z.string().uuid(),
    market_id: z.string().uuid(),
    attempt: z.number().int().min(1),
    status: ResolutionStatusSchema,
    outcome_yes: z.boolean().nullable(),
    observed_value: z
      .string()
      .regex(/^-?\d+(\.\d+)?$/)
      .nullable(),
    source: z.string().min(1).max(100),
    source_url: z.string().url().nullable(),
    fetched_at: IsoUtc,
    raw_payload_sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    resolver_version: z.string().min(1).max(100),
    void_reason: z.string().min(1).max(500).nullable(),
    is_final: z.boolean(),
    created_at: IsoUtc,
  })
  .strict()
  .superRefine((r, ctx) => {
    if ((r.status === "resolved") !== (r.outcome_yes !== null)) {
      ctx.addIssue({
        code: "custom",
        message: "outcome_yes existe si y solo si status es 'resolved'",
        path: ["outcome_yes"],
      });
    }
    if (r.status === "resolved" && r.observed_value === null) {
      ctx.addIssue({
        code: "custom",
        message: "una resolución 'resolved' debe incluir observed_value",
        path: ["observed_value"],
      });
    }
    if (r.status === "voided" && r.void_reason === null) {
      ctx.addIssue({
        code: "custom",
        message: "una anulación debe explicar su motivo",
        path: ["void_reason"],
      });
    }
    if (r.status === "failed" && r.is_final) {
      ctx.addIssue({
        code: "custom",
        message: "un intento fallido no puede ser final",
        path: ["is_final"],
      });
    }
  });

export type Resolution = z.infer<typeof ResolutionSchema>;
