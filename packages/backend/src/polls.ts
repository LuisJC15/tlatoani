import { createHash, randomBytes } from "node:crypto";
import { Client } from "pg";

export type Direction = "up" | "not_up";
type Agent = "ocelote" | "quetzal";
export type Market = "BTC" | "ETH" | "SOL";
export type Snapshot = {
  market: Market; id: number; current: number; closes: string; remaining: number;
  mine: Agent | null; submitted: boolean;
} & ({ closed: false } | { closed: true; direction: Direction | null; forecast: [number,number]; counts: [number,number] });

export function market(value:unknown): value is Market {
  return value==="BTC" || value==="ETH" || value==="SOL";
}

export function roundId(value:unknown): value is string {
  return typeof value==="string" && /^[1-9][0-9]{0,8}$/.test(value);
}

function digest(token?:string) {
  return token && /^[a-f0-9]{64}$/.test(token)
    ? createHash("sha256").update(token).digest("hex") : null;
}

async function call<T>(sql:string, params:unknown[]):Promise<T> {
  const host=process.env.ARENA_POLL_SOCKET;
  if (!host || !/^\/tmp\/poll-[a-zA-Z0-9]{6}$/.test(host)) throw new Error("Demo inactiva");
  const db=new Client({host,port:55433,user:"spectator",database:"postgres",
    ssl:false,connectionTimeoutMillis:1500,query_timeout:2500});
  db.on("error",()=>{});
  try {
    await db.connect();
    return (await db.query(sql,params)).rows[0].result;
  } finally { await db.end().catch(()=>{}); }
}

export async function snapshot(token:string|undefined,m:unknown,r:unknown):Promise<Snapshot|null> {
  if (!market(m) || (r!==undefined && !roundId(r))) return null;
  return call("SELECT demo.participation($1,$2,$3) AS result",[digest(token),m,r??null]);
}

export async function session(token?:string) {
  const fresh=randomBytes(32).toString("hex");
  const status=await call<string>("SELECT demo.start_session($1,$2) AS result",[digest(token),digest(fresh)]);
  return {status, cookie:status==="created" ? fresh : undefined};
}

export async function vote(token:string|undefined,m:unknown,r:unknown,a:unknown) {
  if (!market(m) || !roundId(r) || (a!=="ocelote" && a!=="quetzal")) return "invalid";
  const hash=digest(token);
  if (!hash) return "expired";
  return call<string>("SELECT demo.vote($1,$2,$3,$4) AS result",[hash,m,r,a]);
}

export async function predict(token:string|undefined,m:unknown,r:unknown,d:unknown) {
  if (!market(m) || !roundId(r) || (d!=="up" && d!=="not_up")) return "invalid";
  const hash=digest(token);
  if (!hash) return "expired";
  return call<string>("SELECT demo.predict($1,$2,$3,$4) AS result",[hash,m,r,d]);
}
