import "server-only";
import { readSeason, type SeasonView } from "@tlatoani/backend/season-reader";
import { RoundHeader } from "../round-header";
import { Icon } from "../icons";
import { Emblem } from "../emblem";
import { Probabilities } from "../probabilities";
import { markets, tickers } from "../markets";
import "./season.css";


type Overview = Extract<SeasonView,{kind:"overview"}>;
type Detail = Extract<SeasonView,{kind:"detail"}>;
type Profile = (typeof tickers)[number];
const agents = [
  {id:"ocelote",name:"Ocelote",style:"Tendencia e impulso"},
  {id:"quetzal",name:"Quetzal",style:"Volumen y reversión"},
] as const;
const count = new Intl.NumberFormat("es-MX");
const date = new Intl.DateTimeFormat("es-MX",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const hour = (s:string) => s.slice(11,16);
const score = (s:string|null) => s ? Number(s).toFixed(4) : "—";

function summary(gaps:boolean,market?:Profile) {
  const p = new URLSearchParams();
  if (market) p.set("mercado",market);
  if (gaps) p.set("muestra","faltantes");
  return "/temporada"+(p.size?"?"+p:"");
}

function record(market:Profile,gaps:boolean,day=1,round?:number) {
  const p = new URLSearchParams();
  if (round) p.set("ronda",String(round));
  else if (day>1) p.set("dia",String(day));
  if (gaps) p.set("muestra","faltantes");
  return "/temporada/"+market.toLowerCase()+(p.size?"?"+p:"");
}

function RegisterLink({view}:{view:Overview}) {
  const {profile,gaps,day} = view.query;
  return profile
    ? <a className="register-link" href={record(profile,gaps,day)}>Ver registro del mercado <Icon name="arrow"/></a>
    : <details className="register-picker">
        <summary className="register-link">Ver registro del mercado <Icon name="down"/></summary>
        <nav aria-label="Elegir registro de mercado">
          {tickers.map(m=><a href={record(m,gaps,day)} key={m}>{markets[m]} · {m}<Icon name="arrow"/></a>)}
        </nav>
      </details>;
}

function Heading({view}:{view:SeasonView}) {
  const {season:s,query:q} = view;
  return <section className="season-hero">
    <div className="context"><strong>{view.kind==="overview" ? "Temporada cerrada" : "Ronda cerrada"}</strong>
      {q.gaps?"Control de faltantes":view.kind==="overview"
        ? date.formatRange(new Date(s.start),new Date(s.end)) : "Datos sintéticos"}</div>
    {view.kind==="overview" ? <>
      <h1>Temporada <span>sintética</span></h1>
      <p>{s.days} días · {s.markets} mercados · {count.format(s.forecasts)} pronósticos</p>
    </> : <>
      <h1>{markets[view.profile]} <span>· {view.profile}</span></h1>
      <p>Ronda {view.round} de {s.intervals} · {date.format(new Date(view.detail.closed))}</p>
    </>}
    <p className="season-note">Datos ficticios. Sin precios reales ni competencia oficial.</p>
  </section>;
}

function Filters({view}:{view:Overview}) {
  const {profile,gaps} = view.query;
  return <nav className="season-filter" aria-label="Filtrar resultados por mercado">
    <a href={summary(gaps)} aria-current={!profile?"page":undefined}>Todos</a>
    {tickers.map(m=><a href={summary(gaps,m)} key={m} aria-current={m===profile?"page":undefined}>
      <img alt="" width="22" height="22" src={"/markets/"+m.toLowerCase()+".svg"}/>{m}
    </a>)}
  </nav>;
}

function AgentLabel({agent}:{agent:typeof agents[number]}) {
  return <div className="season-label"><Emblem trend={agent.id==="ocelote"}/>
    <div><h3>{agent.name}</h3><span>{agent.style}</span></div></div>;
}

function Scores({view}:{view:Overview}) {
  const {stats,daily,query} = view;
  const scale = Math.max(0.01,...daily.flatMap(d=>agents.map(a=>Math.abs(Number(d[a.id])-.25))));
  return <section className="season-scores">
    <div className="season-line">
      <h2>Brier medio{query.profile?" · "+markets[query.profile]:""}</h2>
      <Filters view={view}/>
    </div>
    <p>Menor Brier significa menos error. Se comparan {stats.paired.n} mercados con pronósticos de ambos agentes.</p>
    <div className="season-grid">
      {agents.map(agent=>{
        const metric=stats[agent.id];
        const values=daily.map(d=>d[agent.id]);
        const points=values.map((v,i)=>[i*400/(daily.length-1),40-(Number(v)-.25)*35/scale].join(",")).join(" ");
        return <article key={agent.id} className={"card season-agent "+agent.id}>
          <AgentLabel agent={agent}/>
          <div className="season-metric">
            <strong>{score(stats.paired[agent.id])}</strong>
            {values.every(Boolean) && <svg className="season-trend" viewBox="0 0 400 80" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0 40H400" stroke="currentColor" strokeDasharray="4 5" opacity=".65" vectorEffect="non-scaling-stroke"/>
              <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
            </svg>}
          </div>
          <p>Cobertura · {metric.n} de {stats.yes+stats.no} resueltos</p>
          {metric.missing>0 && <p>{metric.missing} sin pronóstico · Media individual {score(metric.mean)}</p>}
        </article>;
      })}
    </div>
    <div className="season-line">
      <div><p className="season-key"><span aria-hidden="true"/>Referencia del 50 % · Brier de {Number(stats.paired.baseline)}.</p>
        <p className="season-note">Las líneas muestran el error diario. En la mitad de los intervalos, la tendencia puede favorecer a Ocelote.</p></div>
      <RegisterLink view={view}/>
    </div>
    {query.gaps && <p className="season-warning">{stats.unresolved} sin resolver en esta selección. Los faltantes no reciben puntos ni penalización.</p>}
  </section>;
}

function Rounds({view}:{view:Overview}) {
  const {rounds,query:{gaps,profile,day},season,daily} = view;
  if (!profile) return null;
  const link = (i:number) => record(profile,gaps,i)+"#rondas";
  return <section id="rondas" tabIndex={-1} className="season-rounds">
    <div className="season-line">
      <div><h2>Rondas del día {day}</h2><p>{date.format(new Date(rounds[0]!.opens))} · Inicio en UTC</p></div>
      <div className="season-pager">
        {day>1 && <a href={link(day-1)}>← Día anterior</a>}
        {day<season.days && <a href={link(day+1)}>Día siguiente →</a>}
      </div>
    </div>
    <p>Abre una ronda para ver los pronósticos y el cálculo. «Sí» indica que el valor final superó el del corte.</p>
    <div className="season-list">
      {rounds.map(r=><div className="season-row" key={r.number}>
        <div><strong>Ronda {r.number}</strong> <time dateTime={r.opens}>{hour(r.opens)}</time></div>
        {r.markets.map(m=><a key={m.profile} href={record(profile,gaps,day,r.number)}
          aria-label={"Ronda "+r.number+" · "+m.profile+" · "+markets[m.profile]+" · "+(m.yes===null?"Sin resolver":m.yes?"Sí":"No")+(m.missing?" · Faltante":"")}>
          <img alt="" width="22" height="22" src={"/markets/"+m.profile.toLowerCase()+".svg"}/>
          <b>{m.profile}</b><span>{m.yes===null?"Sin resolver":m.yes?"Sí":"No"}{m.missing?" · Faltante":""}</span>
          <Icon name="arrow"/>
        </a>)}
      </div>)}
    </div>
    <details className="season-fold">
      <summary>Ver los {season.days} días y su Brier <Icon name="down"/></summary>
      <table><caption>Brier por día en mercados comparables</caption>
        <thead><tr><th>Día</th><th>Ocelote</th><th>Quetzal</th><th>Pares</th></tr></thead>
        <tbody>{daily.map((d,i)=><tr key={i}>
          <th scope="row"><a href={link(i+1)} aria-label={"Ver día "+(i+1)}>{i+1}</a></th>
          <td>{score(d.ocelote)}</td><td>{score(d.quetzal)}</td><td>{d.n}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </section>;
}

function Round({view}:{view:Detail}) {
  const {round,profile,query:q,detail:d} = view;
  const link = (n:number) => record(profile,q.gaps,q.day,n);
  return <section className="season-detail">
    <h2>¿Superó el valor final las {d.threshold} unidades del corte?</h2>
    <p>Corte <time dateTime={d.cutoff}>{hour(d.cutoff)}</time> · Cierre <time dateTime={d.closed}>{hour(d.closed)}</time>
      {" · "}Observación <time dateTime={d.observed}>{hour(d.observed)}
        {d.observed.slice(0,10)!==d.closed.slice(0,10)?" del día siguiente":""}</time> UTC</p>
    <div className="season-result">
      <strong>{d.result ? "Resultado · "+(d.result.yes?"Sí":"No") : "Sin resolver"}</strong>
      {d.result ? <span>{d.result.units} unidades finales. La igualdad cuenta como «No».</span> :
        <span>Los pronósticos permanecen ocultos. Sin Brier.</span>}
    </div>
    <div className="season-grid">
      {agents.map(agent=>{
        const forecast=d[agent.id];
        return <article key={agent.id} className={"card season-agent "+agent.id}>
          <AgentLabel agent={agent}/>
          {forecast.state==="shown" ? <>
            <Probabilities bps={forecast.bps}/>
            <p className="season-exact">Brier <strong>{forecast.brier}</strong></p>
            <p>({(forecast.bps/10000).toFixed(4)} − {d.result?.yes?1:0})²</p>
          </> : <p>{forecast.state==="missing"?"Sin pronóstico para esta ronda.":"Pronóstico oculto."} Sin puntuación.</p>}
        </article>;
      })}
    </div>
    <p>El Brier mide el error de la probabilidad de «Sí». Usamos 1 para «Sí» y 0 para «No». Menor es mejor.</p>
    <div className="season-pager">
      {round>1 && <a href={link(round-1)}>← Ronda anterior</a>}
      {round<view.season.intervals && <a href={link(round+1)}>Ronda siguiente →</a>}
    </div>
  </section>;
}

function Evidence({view}:{view:SeasonView}) {
  const {season:s,query:q} = view;
  return <details className="season-fold">
    <summary>Origen y verificación de la simulación <Icon name="down"/></summary>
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
  </details>;
}

type Query = Parameters<typeof readSeason>[0];

export function SeasonScreen({params,slug}:{params:Query;slug?:string}) {
  const market = tickers.find(m=>m.toLowerCase()===slug);
  // El segmento y la consulta no pueden seleccionar mercados distintos.
  const view = slug===undefined ? readSeason(params)
    : market && !("mercado" in params) ? readSeason({...params,mercado:market}) : null;
  const profile = view?.query.profile;
  const register = view?.kind==="overview" && profile && (slug!==undefined || params.dia!==undefined);
  const returnLink = view?.kind==="detail"
    ? <a className="back" href={record(view.profile,view.query.gaps,view.query.day)+"#rondas"}>← Volver a las rondas del día {view.query.day}</a>
    : register ? <a className="back" href={summary(view.query.gaps,profile)}>← Volver al resumen de {profile}</a> : null;
  return <div className="shell season">
    <RoundHeader section="/temporada" label="Solo lectura" returnLink={returnLink}/>
    <main id="ronda" tabIndex={-1}>
      {!view ? <section className="card unavailable"><div className="context"><strong>Simulación</strong></div>
        <h1>Vista no disponible</h1><p>No se pudo validar la temporada o la ronda solicitada.</p>
        <a className="action" href="/temporada">Volver a la temporada</a></section> :
        <>
          {register && profile ? <>
            <section className="season-hero">
              <div className="context"><strong>Registro del mercado</strong>{view.query.gaps?"Control de faltantes":"Datos sintéticos"}</div>
              <h1>{markets[profile]} <span>· {profile}</span></h1>
              <p>{view.season.days} días · {view.season.intervals} rondas de 4 horas</p>
            </section>
            <Rounds view={view}/>
          </> : <>
            <Heading view={view}/>
            {view.query.gaps && <a className="back" href={summary(false,profile)}>Volver a la temporada completa →</a>}
            {view.kind==="overview" ? <Scores view={view}/> : <Round view={view}/>}
          </>}
          <Evidence view={view}/>
        </>}
    </main>
    <footer>Tlatoani Arena · Simulación de solo lectura</footer>
  </div>;
}
