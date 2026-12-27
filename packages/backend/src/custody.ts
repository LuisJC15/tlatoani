import {
  createCipheriv, createDecipheriv, createHash, createPublicKey, privateDecrypt,
  publicEncrypt, randomBytes, randomUUID, type KeyObject,
} from "node:crypto";
import type { Client } from "pg";
import {
  canonicalJson, computeCommitment, computeConfigHash, PredictionPayloadSchema,
} from "@tlatoani/protocol-types";

function fingerprint(key: KeyObject) {
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 3072) {
    throw new Error("Se requiere RSA de 3072 bits");
  }
  const pub = key.type === "private" ? createPublicKey(key) : key;
  return createHash("sha256").update(pub.export({ type: "spki", format: "der" })).digest("hex");
}

interface Binding {
  id: string;
  commitment: string;
  keyId: string;
}

function aad({ id, commitment, keyId }: Binding) {
  return Buffer.from(JSON.stringify(["TLATOANI/SEALED/v1", id, commitment, keyId]));
}

// El escritor solo recibe la clave pública. Cada intento usa una clave AES independiente.
export function seal(id: string, input: unknown, salt: Buffer, publicKey: KeyObject) {
  const payload = PredictionPayloadSchema.parse(input);
  const commitment = computeCommitment(payload, salt.toString("hex"));
  const keyId = fingerprint(publicKey);
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  try {
    const wrapped = publicEncrypt({ key: publicKey, oaepHash: "sha256" }, key);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad({ id, commitment, keyId }));
    const sealed = Buffer.concat([Buffer.from([1]), wrapped, nonce, cipher.update(salt),
      cipher.update(canonicalJson(payload), "utf8"), cipher.final(), cipher.getAuthTag()]);
    return { commitment, keyId, sealed };
  } finally {
    key.fill(0);
  }
}

export function unseal(row: Binding & { sealed: Buffer }, privateKey: KeyObject) {
  const { sealed } = row;
  if (sealed[0] !== 1 || sealed.length <= 445 || fingerprint(privateKey) !== row.keyId) {
    throw new Error("Clave o formato incorrecto");
  }
  const key = privateDecrypt({ key: privateKey, oaepHash: "sha256" }, sealed.subarray(1,385));
  let bytes: Buffer | undefined;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(385,397));
    decipher.setAAD(aad(row));
    decipher.setAuthTag(sealed.subarray(-16));
    bytes = decipher.update(sealed.subarray(397,-16));
    decipher.final();
    const canonical = bytes.toString("utf8",32);
    const payload = PredictionPayloadSchema.parse(JSON.parse(canonical));
    const salt = bytes.subarray(0,32);
    if (canonicalJson(payload) !== canonical ||
        computeCommitment(payload, salt.toString("hex")) !== row.commitment) {
      throw new Error("Compromiso incorrecto");
    }
    return { canonical, salt: Buffer.from(salt) };
  } finally {
    key.fill(0);
    bytes?.fill(0);
  }
}

export async function storePrediction(db: Client, input: unknown, publicKey: KeyObject) {
  const p = PredictionPayloadSchema.parse(input);
  const id = randomUUID();
  const salt = randomBytes(32);
  try {
    const { keyId, sealed, commitment } = seal(id, p, salt, publicKey);
    const { rows: [version] } = await db.query(
      "SELECT id,config FROM agent_versions WHERE agent_id=$1 AND version=$2 AND config_hash=decode($3,'hex')",
      [p.agent_id,p.agent_version,p.config_hash]);
    if (!version || computeConfigHash(version.config) !== p.config_hash) throw new Error("Versión inválida");
    // Una sola sentencia. Ninguno de los parámetros contiene el payload ni la sal.
    await db.query(`WITH attempt AS (
      INSERT INTO predictions(id,agent_id,agent_version_id,market_id,revision,commitment)
      VALUES ($1,$2,$3,$4,$5,decode($6,'hex')) RETURNING id
    ) INSERT INTO prediction_secrets(prediction_id,key_id,sealed) SELECT id,$7,$8 FROM attempt`,
      [id,p.agent_id,version.id,p.market_id,p.revision,commitment,keyId,sealed]);
    return { id, revision: p.revision, commitment };
  } finally {
    salt.fill(0);
  }
}
