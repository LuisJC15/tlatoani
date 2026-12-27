import { expect, it, vi } from "vitest";
import type { Client } from "pg";
import { latestAttempt } from "./resume.ts";

const row = {id:"second",commit_tx:"signature",commit_status:"pending"};
function connection(rows: unknown[]) {
  const query = vi.fn().mockResolvedValue({rows});
  return {query} as unknown as Client;
}

it("recupera una firma pendiente solo para verificar", async () => {
  const db = connection([row]);
  expect(await latestAttempt(db,"market","agent","verify")).toBe(row.id);
  await expect(latestAttempt(db,"market","agent","reveal")).rejects.toThrow("conciliar");
  expect(db.query).toHaveBeenCalledWith(expect.any(String),["market","agent"]);
});

it("no adivina la firma ni el identificador", async () => {
  await expect(latestAttempt(connection([]),"m","a","verify")).rejects.toThrow("recuperable");
  await expect(latestAttempt(connection([{...row,commit_tx:null}]),"m","a","verify")).rejects.toThrow("Sin firma");
});

it("un intento confirmado se puede volver a verificar o revelar", async () => {
  const db = connection([{...row,commit_status:"confirmed"}]);
  for (const op of ["verify","reveal"] as const) expect(await latestAttempt(db,"m","a",op)).toBe(row.id);
});
