import { afterEach, expect, it, vi } from "vitest";
import { readLocalRound } from "./round-reader.ts";

const { connect, query, end } = vi.hoisted(() => ({
  connect: vi.fn(), query: vi.fn(), end: vi.fn(async () => {}),
}));
vi.mock("pg", () => ({
  Client: class {
    connect = connect;
    query = query;
    end = end;
    on() {}
  },
}));

const record = {
  question: "Ejemplo", revision: 2, slot: "123", signature: "a".repeat(88),
  commitment: "b".repeat(64), committed_at: new Date(1000), locks_at: new Date(2000),
  closed: true, bps: 4321, payload: {}, salt: "synthetic", key_id: "synthetic",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("no recurre a la conexión por defecto ni a hosts remotos", async () => {
  for (const host of [undefined, "db.invalid", "/tmp/arena-123456/.."]) {
    vi.stubEnv("ARENA_READER_SOCKET",host);
    expect(await readLocalRound()).toBeNull();
  }
  expect(connect).not.toHaveBeenCalled();
});

it.each([{closed:false}, {bps:null}, {bps:0}, {bps:10000}, {bps:1.5}, {bps:"4321"}])(
  "omite la cifra si faltan condiciones de apertura %#", async override => {
    vi.stubEnv("ARENA_READER_SOCKET","/tmp/arena-123456");
    query.mockResolvedValueOnce({rows:[{...record,...override}]});
    expect((await readLocalRound())?.forecast).toEqual({state:"hidden"});
    expect(end).toHaveBeenCalledOnce();
  },
);

it("solo proyecta campos públicos", async () => {
  vi.stubEnv("ARENA_READER_SOCKET","/tmp/arena-123456");
  query.mockResolvedValueOnce({rows:[record]});
  expect(await readLocalRound()).toEqual({
    question:record.question, revision:2, slot:"123", signature:record.signature,
    commitment:record.commitment, committed:record.committed_at.toISOString(),
    closes:record.locks_at.toISOString(), closed:true, forecast:{state:"revealed",bps:4321},
  });
});

it("no reutiliza respuestas ante ambigüedad, ausencia o error", async () => {
  vi.stubEnv("ARENA_READER_SOCKET","/tmp/arena-123456");
  query.mockResolvedValueOnce({rows:[record,record]}).mockResolvedValueOnce({rows:[]})
    .mockRejectedValueOnce(new Error("diagnóstico privado"));
  for (let i=0; i<3; i++) expect(await readLocalRound()).toBeNull();
  expect(end).toHaveBeenCalledTimes(3);
});
