import { z } from "zod";
import { hashCanonical } from "./hash.ts";

const SPEC_DOMAIN = "TLATOANI/MARKET-SPEC/v1";

const IsoUtc = z.string().datetime({ precision: 0 });

export const MarketStatusSchema = z.enum(["draft", "open", "locked", "resolved", "voided"]);
export const MarketCategorySchema = z.enum(["crypto", "macro", "clima"]);

/**
 * Cómo se resolverá el mercado, definido ANTES de abrirlo.
 * El umbral se guarda como entero + escala (valor = threshold / 10^scale),
 * igual que los montos de tokens en Solana: así no hay decimales que hashear.
 * Ejemplo: 20.1234 -> threshold 201234, scale 4.
 */
export const ResolutionSpecSchema = z
  .object({
    source: z.string().regex(/^[a-z0-9_]{2,40}$/),
    series_id: z.string().min(1).max(100),
    observe_at: IsoUtc,
    comparison: z.enum(["gt", "gte", "lt", "lte"]),
    threshold: z.number().int(),
    scale: z.number().int().min(0).max(18),
    void_after_hours: z.number().int().min(1).max(720),
  })
  .strict();

export type ResolutionSpec = z.infer<typeof ResolutionSpecSchema>;

export function computeSpecHash(input: unknown): string {
  return hashCanonical(SPEC_DOMAIN, ResolutionSpecSchema.parse(input));
}

/** Espejo de la tabla `markets` (solo mercados binarios en Fase 1). */
export const MarketSchema = z
  .object({
    id: z.string().uuid(),
    season_id: z.string().uuid(),
    question: z.string().min(10).max(300),
    description: z.string().max(2000).nullable(),
    category: MarketCategorySchema,
    opens_at: IsoUtc,
    locks_at: IsoUtc,
    resolves_at: IsoUtc,
    resolution_spec: ResolutionSpecSchema,
    spec_hash: z.string().regex(/^[0-9a-f]{64}$/),
    status: MarketStatusSchema,
    created_at: IsoUtc,
  })
  .strict()
  // Orden obligatorio: abre < cierra <= se observa el dato <= se resuelve.
  .refine(
    (m) =>
      Date.parse(m.opens_at) < Date.parse(m.locks_at) &&
      Date.parse(m.locks_at) <= Date.parse(m.resolution_spec.observe_at) &&
      Date.parse(m.resolution_spec.observe_at) <= Date.parse(m.resolves_at),
    {
      message: "se exige opens_at < locks_at <= observe_at <= resolves_at",
      path: ["locks_at"],
    },
  )
  .refine((m) => computeSpecHash(m.resolution_spec) === m.spec_hash, {
    message: "spec_hash no coincide con la especificación",
    path: ["spec_hash"],
  });

export type Market = z.infer<typeof MarketSchema>;
