import { createHash } from "node:crypto";
import { PredictionPayloadSchema, type PredictionPayload } from "./prediction";

const DOMAIN = "TLATOANI/PRED/v1";

/**
 * JSON canónico: claves ordenadas, sin espacios. Suficiente para este payload
 * porque solo contiene textos y enteros (equivale a RFC 8785 en ese caso).
 */
export function canonicalJson(payload: PredictionPayload): string {
  const ordenado = Object.fromEntries(
    Object.entries(payload).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return JSON.stringify(ordenado);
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
