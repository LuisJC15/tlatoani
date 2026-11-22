import { describe, expect, it } from "vitest";
import { hashCanonical } from "./hash";

describe("hashCanonical", () => {
  it("no depende del orden de las claves", () => {
    expect(hashCanonical("X/v1", { a: 1, b: 2 })).toBe(hashCanonical("X/v1", { b: 2, a: 1 }));
  });

  it("da hashes distintos con dominios distintos", () => {
    expect(hashCanonical("X/v1", { a: 1 })).not.toBe(hashCanonical("Y/v1", { a: 1 }));
  });

  it("devuelve 64 caracteres hexadecimales", () => {
    expect(hashCanonical("X/v1", { a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });
});
