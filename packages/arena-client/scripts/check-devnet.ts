import { createDevnetClient, ARENA_PROGRAM } from "@tlatoani/arena-client";

const client = await createDevnetClient();
const config = await client.getConfig();
if (!config) throw new Error("No existe ArenaConfig en devnet");
console.log({ program: ARENA_PROGRAM, ...config });
