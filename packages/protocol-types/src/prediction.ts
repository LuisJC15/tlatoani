import { z } from "zod";

/**
 * Contenido de una predicción que se compromete (hash) antes del cierre.
 * Es el espejo del campo `payload` de la tabla `predictions`.
 */
export const PredictionPayloadSchema = z
  .object({
    v: z.literal(1),
    agent_id: z.string().uuid(),
    market_id: z.string().uuid(),
    revision: z.number().int().min(1),
    p_yes_bps: z.number().int().min(1).max(9999),
    agent_version: z.number().int().min(1),
    config_hash: z.string().regex(/^[0-9a-f]{64}$/),
    rationale: z.string().max(2000),
  })
  .strict();

export type PredictionPayload = z.infer<typeof PredictionPayloadSchema>;
