import { readSeason } from "@tlatoani/backend/season-reader";
import type { Market } from "@tlatoani/backend/polls";

// Proyectar solo las métricas históricas de la temporada completa y cerrada.
// No se aceptan muestras, días ni identificadores de ronda de la demo.
export function historyFor(market:Market) {
  const view=readSeason({mercado:market});
  if (view?.kind!=="overview" || view.query.profile!==market || view.query.gaps) return null;
  const {stats}=view;
  function metrics(agent:"ocelote"|"quetzal") {
    const {mean,n}=stats[agent];
    return {mean:mean===null ? null : Number(mean).toFixed(4),covered:n};
  }
  return {resolved:stats.yes+stats.no,ocelote:metrics("ocelote"),quetzal:metrics("quetzal")};
}
export type History = ReturnType<typeof historyFor>;
