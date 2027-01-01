import "server-only";
import { readSeason, type SeasonView } from "@tlatoani/backend/season-reader";
import { RoundHeader } from "../../round-header";
import { summary, record } from "../links";
import "../season.css";

export const dynamic="force-dynamic";
export const metadata={title:"Metodología y evidencia · Simulación · Tlatoani Arena"};

function Evidence({view}:{view:SeasonView}) {
  const {season:s,query:q} = view;
  return <section className="card methodology">
    <h2>Origen y verificación de la simulación</h2>
    <p>Simulación local reproducible con semilla pública {s.seed}. Las huellas sirven para comparar ejecuciones. No acreditan transacciones en Solana.</p>
    <p>En cada intervalo, los agentes ven las mismas 13 observaciones. Las cuatro siguientes quedan reservadas para comprobar el resultado.</p>
    <p>{s.version} · Generador v{s.generator} · {s.resolver}</p>
    <p>{s.models.join(" · ")}. El apoyo del público queda fuera del cálculo.</p>
    <p>Para reproducir estos datos desde el proyecto</p>
    <code>pnpm --filter @tlatoani/backend season{q.gaps?" --gaps":""}</code>
    <p>Huella de temporada</p><code>{s.digest}</code>
    {view.kind==="overview" ? <>
      <p>Media comparable exacta · Ocelote {view.stats.paired.ocelote} · Quetzal {view.stats.paired.quetzal}</p>
      <a className="back" href={summary(!q.gaps,q.profile)}>{q.gaps?"Volver a la temporada completa":"Explorar el control de faltantes y rondas sin resolver"} →</a>
    </> : <>
      <p>Para comprobar esta ronda, añade <b>--audit</b> al comando y busca este identificador de mercado.</p><code>{view.detail.market}</code>
      <p>Huella del corte común</p><code>{view.detail.snapshot}</code>
      {view.detail.result && <><p>Huella de la regla</p><code>{view.detail.result.spec}</code>
        <p>SHA-256 de la observación</p><code>{view.detail.result.hash}</code></>}
    </>}
  </section>;
}

type Query = Parameters<typeof readSeason>[0];

export default async function Method({searchParams}:{searchParams:Promise<Query>}) {
  const params=await searchParams;
  const view=readSeason(params);
  const q=view?.query;
  const back=q?.profile && (q.round || params.dia!==undefined)
    ? record(q.profile,q.gaps,q.day,q.round??undefined) : summary(!!q?.gaps,q?.profile);
  return <div className="shell season">
    <RoundHeader section="/temporada" label="Solo lectura"
      returnLink={<a className="back" href={back}>← Volver a {q?.round?"la ronda":params.dia && q?.profile?"las rondas":"la temporada"}</a>}/>
    <main id="ronda" tabIndex={-1}>
      {!view ? <h1>Vista no disponible</h1> : <>
        <h1>Metodología y evidencia</h1>
        <p>Temporada sintética · {q?.profile??"Todos los mercados"}{q?.round?" · Ronda "+q.round:""}{q?.gaps?" · Control de faltantes":""}</p>
        <section className="card methodology">
          <h2>Cómo se calcula el Brier</h2>
          <p>Usamos la probabilidad de «Sí» (p) y el resultado (y). En esta simulación, y vale 1 si el valor sube y 0 si baja o permanece igual.</p>
          <p><strong>Brier = (p − y)²</strong>. Un pronóstico del 50 % da un error de 0.25 en ambos casos.</p>
          {view.kind==="detail" && (view.detail.result ?
            (["ocelote","quetzal"] as const).map(agent=>{
              const entry=view.detail[agent];
              return <p key={agent}><strong>{agent==="ocelote"?"Ocelote":"Quetzal"}</strong>{" · "}
                {entry.state==="shown" ? <>({(entry.bps/10000).toFixed(4)} − {view.detail.result?.yes?1:0})² = {entry.brier}</> : "Sin pronóstico"}</p>;
            }) : <p>Sin resolver. Los pronósticos permanecen ocultos.</p>)}
          <p>La media comparable incluye solo mercados resueltos con pronóstico de ambos agentes. La cobertura se mide sobre los mercados resueltos. La mitad de los intervalos tiene tendencia persistente y puede favorecer a Ocelote.</p>
          <a href="/guia" className="back">Ver el ejemplo guiado →</a>
        </section>
        <Evidence view={view}/>
      </>}
    </main>
  </div>;
}
