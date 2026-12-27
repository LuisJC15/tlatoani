import { expect, it } from "vitest";
import { forecast } from "./round";

const proof = { revision: 2, verified: true, bps: 4321, salt: "never", rationale: "private" };

it("omite los valores privados en la vista previa incluso si hay revelación posterior", () => {
  expect(forecast("before", 2, proof)).toEqual({ state: "hidden" });
});

it.each([null, { ...proof, verified: false }, { ...proof, revision: 1 }, { ...proof, bps: 10000 },
  { ...proof, bps: 0 }, { ...proof, bps: 1.3 }])("falla de forma cerrada sin evidencia final válida %#", evidence => {
  expect(forecast("after", 2, evidence)).toEqual({ state: "hidden" });
});

it("proyecta solo el porcentaje publicado de la revisión final", () => {
  expect(forecast("after", 2, proof)).toEqual({ state: "revealed", bps: 4321 });
});
