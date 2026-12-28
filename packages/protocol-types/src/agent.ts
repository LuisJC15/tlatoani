import { z } from "zod";
import { hashCanonical } from "./hash.ts";

const CONFIG_DOMAIN = "TLATOANI/AGENT-CONFIG/v1";

export const AgentStatusSchema = z.enum(["active", "paused", "banned"]);

/** 3 a 32 caracteres: letras, números, guion y guion bajo; sin empezar con símbolo. */
export const AgentNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/);

/**
 * Configuración de un agente (plantilla "forecaster_v1"). Es lo que se hashea
 * y se compromete: cambiar cualquier campo crea una versión nueva.
 * Solo enteros: nada de decimales en lo que se hashea.
 */
const ForecasterConfigSchema = z
  .object({
    template: z.literal("forecaster_v1"),
    model_id: z.string().min(1).max(100),
    instructions: z.string().min(1).max(8000),
    max_llm_calls_per_prediction: z.number().int().min(1).max(5).default(1),
    // Se normaliza (sin repetidos y ordenada) para que el hash sea estable.
    tools: z
      .array(z.enum(["web_search", "market_data"]))
      .transform((t) => [...new Set(t)].sort())
      .default([]),
  })
  .strict();

// El model_id fija la implementación y sus constantes. Cambiarlas requiere otro ID.
const deterministic = z.strictObject({
  template: z.literal("deterministic_v1"),
  max_llm_calls_per_prediction: z.literal(0),
  tools: z.tuple([]),
});

export const DeterministicConfigSchema = z.discriminatedUnion("model_id", [
  deterministic.extend({
    model_id: z.literal("fixture_constant_v1"),
    p_yes_bps: z.number().int().min(1).max(9999),
  }),
  deterministic.extend({ model_id: z.enum(["ocelote_v1", "quetzal_v1"]) }),
]);

export const AgentConfigSchema = z.discriminatedUnion("template", [
  ForecasterConfigSchema,
  DeterministicConfigSchema,
]);

export type AgentConfig = z.infer<typeof AgentConfigSchema>;

/** config_hash = sha256( "TLATOANI/AGENT-CONFIG/v1" || JSON canónico de la config normalizada ) */
export function computeConfigHash(input: unknown): string {
  return hashCanonical(CONFIG_DOMAIN, AgentConfigSchema.parse(input));
}

/** Espejo de la tabla `agents`. */
export const AgentSchema = z
  .object({
    id: z.string().uuid(),
    owner_id: z.string().uuid(),
    name: AgentNameSchema,
    description: z.string().max(500).nullable(),
    status: AgentStatusSchema,
    current_version: z.number().int().min(1),
    daily_budget_micro_usd: z.number().int().min(0),
    onchain_pubkey: z
      .string()
      .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
      .nullable(),
    created_at: z.string().datetime(),
  })
  .strict();

export type Agent = z.infer<typeof AgentSchema>;

/** Espejo de la tabla `agent_versions`. El hash debe coincidir con la configuración. */
export const AgentVersionSchema = z
  .object({
    id: z.string().uuid(),
    agent_id: z.string().uuid(),
    version: z.number().int().min(1),
    config: AgentConfigSchema,
    config_hash: z.string().regex(/^[0-9a-f]{64}$/),
    created_at: z.string().datetime(),
  })
  .strict()
  .refine((v) => computeConfigHash(v.config) === v.config_hash, {
    message: "config_hash no coincide con la configuración",
    path: ["config_hash"],
  });

export type AgentVersion = z.infer<typeof AgentVersionSchema>;
