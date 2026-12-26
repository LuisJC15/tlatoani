import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { address, getAddressDecoder, getAddressFromPublicKey } from "@solana/addresses";
import { createKeyPairFromBytes, generateKeyPair } from "@solana/keys";
import { ARENA_PROGRAM } from "./addresses.ts";
import { checkedDevnetRpc, rpcClient } from "./accounts.ts";

export async function loadAuthority(path: string) {
  let bytes: Uint8Array;
  try {
    const values = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(values) || values.length !== 64 ||
        !values.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) throw new Error();
    bytes = Uint8Array.from(values);
    values.fill(0);
  } catch {
    throw new Error("No se pudo leer el archivo de clave de prueba");
  }
  try {
    return await createKeyPairFromBytes(bytes);
  } finally {
    bytes.fill(0);
  }
}

// Identidad del despliegue sBPF v3 aprobado. Una actualización requiere volver a cotejarlo.
const digest = "49b9b0a54f43e2e26f51cc69d445bb863ae0c6cc09b314e5856f48576bbb0242";
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const clock = address("SysvarC1ock11111111111111111111111111111111");
const timeout = () => ({ abortSignal: AbortSignal.timeout(15000) });

export async function devnetRound(path: string) {
  if ((await stat(path)).mode & 0o077) throw new Error("Permisos de clave inseguros");
  const rpc = await checkedDevnetRpc();
  const client = rpcClient(rpc);
  const config = await client.getConfig();
  const authority = await loadAuthority(path);
  if (!config || config.authority !== await getAddressFromPublicKey(authority.publicKey)) {
    throw new Error("Autoridad de Arena incorrecta");
  }
  const programData = address("5Bn8oTybaBkqE91k8gBfrCgzF1a7JwqCnHEMWAgYp85h");
  const { value: [program,data] } = await rpc.getMultipleAccounts([ARENA_PROGRAM,programData], {
    encoding:"base64",commitment:"finalized",
  }).send(timeout());
  const header = program && Buffer.from(program.data[0],"base64");
  const bytes = data && Buffer.from(data.data[0],"base64");
  if (!program?.executable || program.owner !== loader || !header || header.readUInt32LE() !== 2 ||
      !data || data.executable || data.owner !== loader || !bytes || bytes.readUInt32LE() !== 3 ||
      bytes[12] !== 1 || createHash("sha256").update(bytes.subarray(45)).digest("hex") !== digest) {
    throw new Error("Ejecutable de Arena inesperado");
  }
  const decoder = getAddressDecoder();
  if (decoder.decode(header.subarray(4)) !== programData ||
      decoder.decode(bytes.subarray(13,45)) !== config.authority) throw new Error("Programa incorrecto");
  const balance = async () => (await rpc.getBalance(config.authority,{commitment:"finalized"}).send(timeout())).value;
  const before = await balance();
  if (before < 10000000n) throw new Error("Saldo de prueba insuficiente");
  const agent = await generateKeyPair();
  const agentKey = await getAddressFromPublicKey(agent.publicKey);
  if (agentKey === config.authority) throw new Error("Firmantes idénticos");
  async function now() {
    const { value, context } = await rpc.getAccountInfo(clock,{
      encoding:"base64",commitment:"finalized",
    }).send(timeout());
    const buf = value && Buffer.from(value.data[0],"base64");
    if (!buf || buf.length !== 40 || buf.readBigUInt64LE() !== context.slot ||
        value?.owner !== "Sysvar1111111111111111111111111111111111111") throw new Error("Clock inválido");
    return buf.readBigInt64LE(32);
  }
  return { client, authority, agent, agentKey, before, balance, now, digest };
}
