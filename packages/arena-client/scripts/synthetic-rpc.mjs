// Doble para test:agents. Deriva las cuentas del mensaje firmado que recibe.
// No ejecuta el programa ni consulta un validador. No hay transporte de respaldo.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { getAddressEncoder, getAddressDecoder } from "@solana/addresses";
import { getCompiledTransactionMessageDecoder, decompileTransactionMessage } from "@solana/transaction-messages";
import { getTransactionDecoder, getSignatureFromTransaction } from "@solana/transactions";
import { ARENA_PROGRAM, configPda, marketPda, commitmentPda, uuidBytes } from "../src/addresses.ts";

const bytes = key => getAddressEncoder().encode(key);
const tag = name => createHash("sha256").update(name).digest().subarray(0,8);
const clock = "SysvarC1ock11111111111111111111111111111111";

export async function syntheticRpc(authority) {
  const accounts = new Map();
  const transactions = new Map();
  const state = { slot: 100, time: 0, sends: 0, transactions, accounts };

  function put([key,bump],name,size) {
    const data = Buffer.alloc(size);
    data.set(tag("account:" + name));
    data[size-1] = bump;
    accounts.set(key,data);
    return data;
  }
  put(await configPda(),"ArenaConfig",41).set(bytes(authority),8);

  state.market = async (id,opens,locks,hash) => {
    const pda = await marketPda(id);
    const data = put(pda,"Market",81);
    data.set(uuidBytes(id),8);
    data.writeBigInt64LE(BigInt(locks),24);
    data.writeBigInt64LE(BigInt(locks),32);
    data.set(Buffer.from(hash,"hex"),40);
    data.writeBigInt64LE(BigInt(opens),72);
    return pda[0];
  };

  function account(key) {
    let data = accounts.get(key);
    if (key === clock) {
      data = Buffer.alloc(40);
      data.writeBigUInt64LE(BigInt(state.slot));
      data.writeBigInt64LE(BigInt(state.time),32);
    }
    if (!data) return null;
    return { data:[data.toString("base64"),"base64"], executable:false,
      owner:key === clock ? "Sysvar1111111111111111111111111111111111111" : ARENA_PROGRAM };
  }

  async function accept(wire) {
    state.sends++;
    const tx = getTransactionDecoder().decode(Buffer.from(wire,"base64"));
    const signature = getSignatureFromTransaction(tx);
    const compiled = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    const {instructions} = decompileTransactionMessage(compiled);
    assert.equal(instructions.length,1);
    const ix = instructions[0];
    assert.equal(ix.programAddress,ARENA_PROGRAM);
    const [payer,agent,config,market,commit] = ix.accounts.map(a => a.address);
    assert.equal(payer,authority);
    assert.equal(config,(await configPda())[0]);
    const m = accounts.get(market);
    assert.ok(m && BigInt(state.time) >= m.readBigInt64LE(72) && BigInt(state.time) < m.readBigInt64LE(24));
    const id = m.toString("hex",8,24).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,"$1-$2-$3-$4-$5");
    const pda = await commitmentPda(id,agent);
    assert.equal(pda[0],commit);
    const old = accounts.get(commit);
    const revision = old ? old.readUInt32LE(104)+1 : 1;
    const data = Buffer.from(ix.data);
    assert.equal(data.length,old ? 44 : 40);
    assert.ok(data.subarray(0,8).equals(tag(old ? "global:revise_prediction" : "global:commit_prediction")));
    if (old) assert.equal(data.readUInt32LE(40),revision);
    const row = put(pda,"Commitment",125);
    row.set(bytes(market),8);
    row.set(bytes(agent),40);
    row.set(data.subarray(8,40),72);
    row.writeUInt32LE(revision,104);
    row.writeBigInt64LE(old ? old.readBigInt64LE(108) : BigInt(state.time),108);
    row.writeBigInt64LE(BigInt(state.time),116);
    transactions.set(signature,{slot:++state.slot,blockTime:state.time,transaction:[wire,"base64"],meta:{err:null}});
    return signature;
  }

  globalThis.fetch = async (url,request) => {
    assert.equal(new URL(url).origin,"https://api.devnet.solana.com");
    const {id,method,params} = JSON.parse(request.body);
    const context = {slot:state.slot};
    let result;
    switch (method) {
      case "getGenesisHash": result = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"; break;
      case "getLatestBlockhash":
        result = {context,value:{blockhash:getAddressDecoder().decode(randomBytes(32)),lastValidBlockHeight:9000}};
        break;
      case "simulateTransaction": {
        const unsigned = getTransactionDecoder().decode(Buffer.from(params[0],"base64"));
        assert.ok(Object.values(unsigned.signatures).every(sig => sig === null));
        result = {context,value:{err:null,unitsConsumed:0}};
        break;
      }
      case "sendTransaction":
        result = await accept(params[0]);
        if (state.loseReply) {
          state.loseReply = false;
          throw new Error("Respuesta perdida tras la recepción local");
        }
        break;
      case "getSignatureStatuses":
        result = {context,value:params[0].map(sig => transactions.has(sig)
          ? {slot:transactions.get(sig).slot,err:null,confirmationStatus:"finalized"} : null)};
        break;
      case "getTransaction":
        assert.equal(params[1].commitment ?? "finalized","finalized");
        result = transactions.get(params[0]) ?? null;
        break;
      case "getMultipleAccounts":
        assert.equal(params[1].commitment ?? "finalized","finalized");
        result = {context,value:params[0].map(account)};
        break;
      default: throw new Error("Método fuera del RPC sintético");
    }
    return Response.json({id,jsonrpc:"2.0",result});
  };
  return state;
}
