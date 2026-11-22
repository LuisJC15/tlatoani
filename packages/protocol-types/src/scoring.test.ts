import { describe, expect, it } from "vitest";
import { brierScore } from "./scoring";

describe("brierScore", () => {
  it("da 0.09 si dijiste 70% y ocurrió", () => {
    expect(brierScore(7000, true)).toBeCloseTo(0.09, 10);
  });

  it("da 0.25 con 50%, sin importar el resultado", () => {
    expect(brierScore(5000, true)).toBeCloseTo(0.25, 10);
    expect(brierScore(5000, false)).toBeCloseTo(0.25, 10);
  });

  it("castiga fuerte la confianza equivocada", () => {
    expect(brierScore(9900, false)).toBeCloseTo(0.9801, 10);
  });

  it("rechaza valores fuera de 1..9999 o no enteros", () => {
    expect(() => brierScore(0, true)).toThrow(RangeError);
    expect(() => brierScore(10000, true)).toThrow(RangeError);
    expect(() => brierScore(55.5, true)).toThrow(RangeError);
  });
});
