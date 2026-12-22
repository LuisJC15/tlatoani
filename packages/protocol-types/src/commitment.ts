import { createHash } from "node:crypto";
import { canonicalize } from "./canonical.ts";
import { PredictionPayloadSchema, type PredictionPayload } from "./prediction.ts";

const DOMAIN = "TLATOANI/PRED/v1";

/** JSON canónico del payload de una predicción. */
export function canonicalJson(payload: PredictionPayload): string {
  return canonicalize(payload);
}

/**
 * commitment = sha256( "TLATOANI/PRED/v1" || JSON canónico || sal )
 * Devuelve el hash en hexadecimal minúscula (64 caracteres).
 */
export function computeCommitment(input: unknown, saltHex: string): string {
  const payload = PredictionPayloadSchema.parse(input);
  if (!/^[0-9a-f]{64}$/.test(saltHex)) {
    throw new RangeError("la sal debe ser de 32 bytes en hex minúsculas");
  }
  return createHash("sha256")
    .update(DOMAIN, "utf8")
    .update(canonicalJson(payload), "utf8")
    .update(Buffer.from(saltHex, "hex"))
    .digest("hex");
}
