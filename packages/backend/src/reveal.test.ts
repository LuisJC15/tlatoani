import { expect, it, vi } from "vitest";
import type { Client } from "pg";
import { checkEvidence } from "./verify.ts";
import { revealPrediction } from "./reveal.ts";

vi.mock("./verify.ts", () => ({checkEvidence:vi.fn()}));

it("sin cierre o confirmación no consulta la cadena ni obtiene claves", async () => {
  const query = vi.fn().mockResolvedValue({rowCount:0});
  const key = vi.fn();
  await expect(revealPrediction({query} as unknown as Client,"id",key)).rejects.toThrow("no revelable");
  expect(query).toHaveBeenCalledOnce();
  expect(checkEvidence).not.toHaveBeenCalled();
  expect(key).not.toHaveBeenCalled();
});

it("si falla la conciliación no carga el secreto", async () => {
  const query = vi.fn().mockResolvedValue({rowCount:1});
  const key = vi.fn();
  vi.mocked(checkEvidence).mockRejectedValueOnce(new Error("RPC"));
  await expect(revealPrediction({query} as unknown as Client,"id",key)).rejects.toThrow("RPC");
  expect(checkEvidence).toHaveBeenCalledWith({query},"id",true);
  expect(query).toHaveBeenCalledOnce();
  expect(key).not.toHaveBeenCalled();
});

it("rechaza metadatos incompatibles o secreto ausente antes de descifrar", async () => {
  const query = vi.fn().mockResolvedValueOnce({rowCount:1}).mockResolvedValueOnce({rows:[]});
  const key = vi.fn();
  vi.mocked(checkEvidence).mockResolvedValueOnce({
    tx:"tx",slot:"100",revision:1,committedAt:"2026-12-22T22:21:22Z",commitment:"test",
  });
  await expect(revealPrediction({query} as unknown as Client,"id",key)).rejects.toThrow("incompleta");
  expect(key).not.toHaveBeenCalled();
});
