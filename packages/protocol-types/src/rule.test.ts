import { describe, expect, it } from "vitest";
import { evaluateRule, parseDecimalString } from "./rule";

describe("parseDecimalString", () => {
  it("convierte texto decimal a entero + escala", () => {
    expect(parseDecimalString("20.31")).toEqual({ value: 2031, scale: 2 });
    expect(parseDecimalString("-3.5")).toEqual({ value: -35, scale: 1 });
    expect(parseDecimalString("7")).toEqual({ value: 7, scale: 0 });
  });

  it("conserva los ceros finales como parte de la escala", () => {
    expect(parseDecimalString("20.3100")).toEqual({ value: 203100, scale: 4 });
  });

  it("rechaza formatos que no son decimales simples", () => {
    for (const mal of ["1e5", ".5", "5.", "abc", "", "1,5", "+3", " 3"]) {
      expect(() => parseDecimalString(mal)).toThrow();
    }
  });

  it("rechaza más de 18 decimales y valores fuera del rango seguro", () => {
    expect(() => parseDecimalString("0.1234567890123456789")).toThrow(RangeError);
    expect(() => parseDecimalString("99999999999999999999")).toThrow(RangeError);
  });
});

describe("evaluateRule", () => {
  // Umbral: 20.1234
  const umbral = { threshold: 201234, scale: 4 };

  it("gt: compara valores con escalas distintas", () => {
    const spec = { ...umbral, comparison: "gt" as const };
    expect(evaluateRule(spec, parseDecimalString("20.31"))).toBe(true);
    expect(evaluateRule(spec, parseDecimalString("20.1234"))).toBe(false);
    expect(evaluateRule(spec, parseDecimalString("20.12339"))).toBe(false);
  });

  it("gte, lt y lte tratan bien la igualdad", () => {
    const igual = parseDecimalString("20.1234");
    expect(evaluateRule({ ...umbral, comparison: "gte" }, igual)).toBe(true);
    expect(evaluateRule({ ...umbral, comparison: "lte" }, igual)).toBe(true);
    expect(evaluateRule({ ...umbral, comparison: "lt" }, igual)).toBe(false);
  });

  it("detecta la igualdad aunque las escalas sean distintas", () => {
    const igualOtraEscala = parseDecimalString("20.123400");
    expect(evaluateRule({ ...umbral, comparison: "gt" }, igualOtraEscala)).toBe(false);
    expect(evaluateRule({ ...umbral, comparison: "gte" }, igualOtraEscala)).toBe(true);
  });

  it("funciona con números negativos", () => {
    const spec = { threshold: -15, scale: 1, comparison: "gte" as const }; // -1.5
    expect(evaluateRule(spec, parseDecimalString("-1.50"))).toBe(true);
    expect(evaluateRule(spec, parseDecimalString("-1.51"))).toBe(false);
    expect(evaluateRule({ ...spec, comparison: "lt" }, parseDecimalString("-1.51"))).toBe(true);
  });

  it("rechaza valores observados con escala inválida", () => {
    const spec = { ...umbral, comparison: "gt" as const };
    expect(() => evaluateRule(spec, { value: 1, scale: 40 })).toThrow(RangeError);
    expect(() => evaluateRule(spec, { value: 1.5, scale: 0 })).toThrow(RangeError);
  });
});
