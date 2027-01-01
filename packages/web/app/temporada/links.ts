import type { Market as Profile } from "@tlatoani/backend/polls";

export function summary(gaps:boolean,market?:Profile) {
  const p = new URLSearchParams();
  if (market) p.set("mercado",market);
  if (gaps) p.set("muestra","faltantes");
  return "/temporada"+(p.size?"?"+p:"");
}

export function record(market:Profile,gaps:boolean,day=1,round?:number) {
  const p = new URLSearchParams();
  if (round) p.set("ronda",String(round));
  else if (day>1) p.set("dia",String(day));
  if (gaps) p.set("muestra","faltantes");
  return "/temporada/"+market.toLowerCase()+(p.size?"?"+p:"");
}
