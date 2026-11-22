/**
 * JSON canónico: claves ordenadas en todos los niveles y sin espacios.
 * Equivale a RFC 8785 para el subconjunto que usamos. Por diseño solo acepta
 * enteros (nada de decimales) para que cualquier lenguaje dé los mismos bytes.
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError(`solo se permiten enteros seguros, recibido: ${value}`);
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  if (typeof value === "object") {
    const partes = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`);
    return `{${partes.join(",")}}`;
  }
  throw new TypeError(`tipo no permitido en JSON canónico: ${typeof value}`);
}
