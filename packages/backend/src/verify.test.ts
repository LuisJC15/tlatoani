import type { Client } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { computeSpecHash } from "@tlatoani/protocol-types";
import { verifyDevnetPrediction } from "@tlatoani/arena-client";
import { verifyPrediction } from "./verify.ts";
import round from "../scripts/round.json" with { type: "json" };

vi.mock("@tlatoani/arena-client", () => ({ verifyDevnetPrediction: vi.fn() }));
const spec = round.market.resolution_spec;
const row = { spec, specHash: computeSpecHash(spec), opensAt: "1", locksAt: "100", observeAt: "101",
  revision: 2, tx: "signature" };
const query = vi.fn();
const db = { query } as unknown as Client;
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(verifyDevnetPrediction).mockResolvedValue({ tx: row.tx, slot: 9007199254740993n, blockTime: 20n });
  query.mockResolvedValue({ rows: [row], rowCount: 1 });
});

it("persiste slot sin redondeo y tiempo del bloque", async () => {
  const result = await verifyPrediction(db,"id");
  expect(query).toHaveBeenCalledWith(expect.stringContaining("confirm_prediction"),
    ["id",row.tx,"9007199254740993","1970-01-01T00:00:20.000Z"]);
  expect(result.revision).toBe(2);
  expect(query).toHaveBeenLastCalledWith("COMMIT");
});

it.each([[],[{ ...row, specHash: "ab".repeat(32) }]])("rechaza datos ausentes o alterados %#", async (...rows) => {
  query.mockResolvedValueOnce({ rows });
  await expect(verifyPrediction(db,"id")).rejects.toThrow();
  expect(verifyDevnetPrediction).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(1);
});

it("un timeout no cambia el intento", async () => {
  vi.mocked(verifyDevnetPrediction).mockRejectedValue(new Error("Timeout"));
  await expect(verifyPrediction(db,"id")).rejects.toThrow("Timeout");
  expect(query).toHaveBeenCalledTimes(1);
});

it("revierte si otra transición ganó la carrera", async () => {
  query.mockResolvedValue({ rows: [row], rowCount: 0 });
  await expect(verifyPrediction(db,"id")).rejects.toThrow("incompatible");
  expect(query).toHaveBeenLastCalledWith("ROLLBACK");
});
