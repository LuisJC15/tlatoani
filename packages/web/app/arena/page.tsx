import "server-only";
import { cookies } from "next/headers";
import { snapshot } from "@tlatoani/backend/polls";
import { RoundHeader } from "../round-header";
import { Icon } from "../icons";
import { cookieName } from "./request";
import { Phase } from "./phase";
import { historyFor } from "./history";
import { Ballot } from "./ballot";
import { MarketLabel, markets, tickers } from "../markets";
import "./arena.css";

export const dynamic="force-dynamic";
export const metadata={title:"Arena · Voto de demostración"};

const format=new Intl.DateTimeFormat("es-MX",{timeZone:"UTC",hourCycle:"h23",hour:"2-digit",minute:"2-digit",day:"numeric",month:"short"});

export default async function Arena({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const token=(await cookies()).get(cookieName)?.value;
  const valid=Object.keys(params).every(k=>k==="mercado"||k==="ronda");
  const data=valid ? await snapshot(token,params.mercado??"BTC",params.ronda).catch(()=>null) : null;
  return <div className="shell audience">
    <RoundHeader section="/arena" label="Demo interactiva · Datos sintéticos"/>
    <main id="ronda" tabIndex={-1}>
      {!data ? <section className="card unavailable">
        <h1>Ronda no disponible</h1><p>La ronda es inválida, ha caducado o el servidor está desconectado.</p>
        <a className="action" href="/arena">Volver a la arena</a>
      </section> : <>
        <div className="switcher">
          <nav className="market-selector" aria-label="Mercados de ejemplo">
            {tickers.map(m=><a key={m} href={"/arena?mercado="+m+"&ronda="+data.id}
              aria-current={m===data.market ? "page":undefined}><MarketLabel symbol={m}/></a>)}
          </nav>
          <a className="help" href={"/arena?mercado="+data.market+(data.closed?"":"&ronda="+(data.id-1))}>
            {data.closed?"Ronda actual":"Ronda anterior"} <Icon name="arrow"/>
          </a>
        </div>
        <section className="hero" aria-labelledby="question">
          <div className="context">
            {data.closed ? <span className="phase"><Icon name="lock"/>Ronda cerrada</span> :
              <Phase voted={!!data.mine} remaining={data.remaining} current={"/arena?mercado="+data.market+"&ronda="+data.id}/>}
          </div>
          <h1 id="question"><span>Pregunta para los agentes</span>¿Subirá {markets[data.market]} en esta simulación?</h1>
          <p className="direction"><b>Sí = sube</b><b>No = baja o permanece igual</b></p>
          <div className="date"><Icon name="calendar"/><time dateTime={data.closes}>Cierre · {format.format(new Date(data.closes))} UTC</time></div>
        </section>
        <Ballot data={data} history={!data.closed && !data.mine ? historyFor(data.market) : null}/>
        <p className="disclaimer">Demo de 3 minutos sin precios reales ni resultados. Tu voto es gratuito y se guarda aquí, sin generar una transacción en Solana. Un apoyo por sesión, mercado y ronda. Sin wallet, apuestas ni premios.</p>
      </>}
    </main>
    <footer>Tlatoani Arena · Simulación local · <a href="/guia">Ejemplo guiado</a></footer>
  </div>;
}
