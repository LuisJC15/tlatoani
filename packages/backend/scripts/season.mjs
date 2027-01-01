import "./offline.mjs";
import { createInterface } from "node:readline";
import { simulateSeason } from "./season-model.ts";
import { ledger, remaining, summarize } from "./season-summary.ts";

const args = process.argv.slice(2);
const options = new Set(args);
const seeds = args.filter(a => /^--seed=(0|[1-9][0-9]{0,9})$/.test(a));
if (options.size!==args.length || seeds.length>1 ||
    args.some(a => !["--gaps","--audit","--resume",...seeds].includes(a)) ||
    (options.has("--resume") && options.has("--audit"))) {
  throw new Error("Uso: season [--seed=17] [--gaps] [--audit | --resume]");
}

const season = simulateSeason(Number(seeds[0]?.slice(7) ?? 17),options.has("--gaps"));
if (options.has("--audit") || options.has("--resume")) {
  const lines = ledger(season);
  const prefix = [];
  if (options.has("--resume")) {
    for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
      if (prefix.length>=lines.length) throw new Error("Demasiados registros");
      prefix.push(line);
    }
  }
  for (const line of remaining(lines,prefix)) console.log(line);
} else {
  console.log(JSON.stringify(summarize(season),null,2));
}
