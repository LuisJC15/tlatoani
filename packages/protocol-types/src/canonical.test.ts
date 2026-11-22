import { describe, expect, it } from "vitest";
import { canonicalize } from "./canonical";

describe("canonicalize", () => {
  it("ordena las claves en todos los niveles", () => {
    expect(canonicalize({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
  });

  it("conserva el orden de los arreglos", () => {
    expect(canonicalize({ x: ["b", "a"] })).toBe('{"x":["b","a"]}');
  });

  it("serializa null, booleanos y textos con escapes", () => {
    expect(canonicalize({ n: null, t: true, s: 'a"b' })).toBe('{"n":null,"s":"a\\"b","t":true}');
  });

  it("rechaza decimales", () => {
    expect(() => canonicalize({ p: 0.7 })).toThrow(TypeError);
  });

  it("rechaza undefined en vez de omitirlo en silencio", () => {
    expect(() => canonicalize({ a: undefined })).toThrow(TypeError);
  });
});
