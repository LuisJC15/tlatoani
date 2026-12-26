import { z } from "zod";
import { hashCanonical } from "./hash.ts";

const RULES_DOMAIN = "TLATOANI/SEASON-RULES/v1";

/** Fecha ISO 8601 en UTC (termina en "Z"); rechaza otras zonas horarias. */
const IsoUtc = z.string().datetime();

export const SeasonStatusSchema = z.enum(["draft", "open", "closed", "finalized"]);

/**
 * Reglas fijas de la temporada. Se hashean al crearla y no cambian después.
 * `missing_p_yes_bps`: un mercado sin predicción se puntúa como si el agente
 * hubiera dicho esta probabilidad (5000 = 50%, o sea Brier 0.25).
 * `allowed_models`: vacío significa cualquier modelo.
 */
export const SeasonRulesSchema = z
  .object({
    scoring: z.literal("brier_v1"),
    missing_p_yes_bps: z.number().int().min(1).max(9999),
    allowed_models: z
      .array(z.string().min(1).max(100))
      .transform((m) => [...new Set(m)].sort())
      .default([]),
  })
  .strict();

export type SeasonRules = z.infer<typeof SeasonRulesSchema>;

export function computeRulesHash(input: unknown): string {
  return hashCanonical(RULES_DOMAIN, SeasonRulesSchema.parse(input));
}

/** Espejo de la tabla `seasons`. */
export const SeasonSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).min(3).max(40),
    name: z.string().min(1).max(100),
    status: SeasonStatusSchema,
    starts_at: IsoUtc,
    ends_at: IsoUtc,
    min_predictions: z.number().int().min(1),
    max_agents_per_owner: z.number().int().min(1),
    rules: SeasonRulesSchema,
    rules_hash: z.string().regex(/^[0-9a-f]{64}$/),
    created_at: IsoUtc,
  })
  .strict()
  .refine((s) => Date.parse(s.starts_at) < Date.parse(s.ends_at), {
    message: "ends_at debe ser posterior a starts_at",
    path: ["ends_at"],
  })
  .refine((s) => computeRulesHash(s.rules) === s.rules_hash, {
    message: "rules_hash no coincide con las reglas",
    path: ["rules_hash"],
  });

export type Season = z.infer<typeof SeasonSchema>;
