// Exclusivo de reconciliation-check.mjs. Sin salida de red ni acceso a laboratorios persistentes.
import assert from "node:assert/strict";
import prior from "../../arena-client/src/devnet.test.json" with {type:"json"};
import extra from "../../arena-client/src/history.test.json" with {type:"json"};

assert.match(process.env.HOME??"",/\/arena-sync-[a-zA-Z0-9]{6}$/);
assert.equal(process.argv[2],"refresh");
const mode=process.env.TEST_RPC;
const txs=[...prior.transactions,...extra.transactions];
const accounts={...prior.accounts,...extra.accounts};
const slot=537537187;
const clock=Buffer.alloc(40);
clock.writeBigUInt64LE(BigInt(slot));
clock.writeBigInt64LE(1798318762n,32);
let retry=false;

globalThis.fetch=async (url,request)=>{
  assert.equal(String(url).replace(/\/$/,""),"https://api.devnet.solana.com");
  const {id,method,params}=JSON.parse(request.body);
  if (mode==="offline") throw new Error("RPC fuera de servicio");
  if (mode==="retry" && !retry) {
    retry=true;
    return new Response("",{status:429});
  }
  let result;
  if (method==="getGenesisHash") result="EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  else if (method==="getSignatureStatuses") {
    assert.equal(params[1].searchTransactionHistory,true);
    result={context:{slot},value:params[0].map(sig=>{
      const tx=txs.find(t=>t.signature===sig);
      return tx && {slot:tx.slot,err:null,confirmations:null,status:{Ok:null},
        confirmationStatus:mode==="pending" && tx===prior.transactions[1] ? "confirmed":"finalized"};
    })};
  } else if (method==="getTransaction") {
    assert.equal(params[1].commitment ?? "finalized","finalized");
    const tx=mode==="cross" && params[0]===prior.transactions[1].signature
      ? extra.transactions.at(-1) : txs.find(t=>t.signature===params[0]);
    result=(!tx || mode==="unknown") ? null :
      {slot:tx.slot,blockTime:tx.blockTime,transaction:[tx.wire,"base64"],meta:{err:null}};
  } else if (method==="getMultipleAccounts") {
    assert.equal(params[1].commitment ?? "finalized","finalized");
    result={context:{slot},value:params[0].map(key=>{
      const sysvar=key==="SysvarC1ock11111111111111111111111111111111";
      return {executable:false,data:[sysvar?clock.toString("base64"):accounts[key],"base64"],
        owner:sysvar?"Sysvar1111111111111111111111111111111111111":"8PaMFQ3jFkVAmeB2cddw7TXxjB6oEk5e64A7xw31KCX9"};
    })};
  } else throw new Error("Método no permitido");
  return Response.json({jsonrpc:"2.0",id,result});
};
