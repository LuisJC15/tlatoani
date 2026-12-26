// Solo se precarga en los subprocesos de test:restart. Sin RPC de respaldo ni envíos.
import assert from "node:assert/strict";
import fixture from "../../arena-client/src/devnet.test.json" with { type: "json" };

assert.match(process.env.PGHOST ?? "", /^\/tmp\/arena-[a-zA-Z0-9]+$/);
const slot = 536013000;
const clock = Buffer.alloc(40);
clock.writeBigUInt64LE(BigInt(slot));
clock.writeBigInt64LE(1797978229n,32); // reloj sintético posterior al cierre

function account(key) {
  const isClock = key === "SysvarC1ock11111111111111111111111111111111";
  const bytes = isClock ? clock.toString("base64") : fixture.accounts[key];
  if (!bytes) return null;
  return { executable:false, data:[bytes,"base64"], owner:isClock
    ? "Sysvar1111111111111111111111111111111111111" : "8PaMFQ3jFkVAmeB2cddw7TXxjB6oEk5e64A7xw31KCX9" };
}

globalThis.fetch = async (url, request) => {
  assert.equal(new URL(url).origin,"https://api.devnet.solana.com");
  const {id,method,params} = JSON.parse(request.body);
  let result;
  if (method === "getGenesisHash") result = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  else if (method === "getTransaction") {
    assert.equal(params[1].commitment ?? "finalized","finalized");
    const tx = fixture.transactions.find(t => t.signature === params[0]);
    result = tx ? {slot:tx.slot,blockTime:tx.blockTime,transaction:[tx.wire,"base64"],meta:{err:null}} : null;
  } else if (method === "getMultipleAccounts") {
    assert.equal(params[1].commitment ?? "finalized","finalized");
    result = {context:{slot},value:params[0].map(account)};
  } else throw new Error("Método fuera del archivo de prueba");
  return Response.json({id,jsonrpc:"2.0",result});
};
