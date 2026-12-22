import { createHash } from "node:crypto";
import { canonicalize } from "./canonical.ts";

/**
 * sha256( dominio || JSON canónico del valor ), en hex minúscula.
 * El dominio ("TLATOANI/...") evita que el hash de un tipo de dato pueda
 * confundirse con el de otro.
 */
export function hashCanonical(domain: string, value: unknown): string {
  return createHash("sha256")
    .update(domain, "utf8")
    .update(canonicalize(value), "utf8")
    .digest("hex");
}
