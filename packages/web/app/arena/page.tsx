import "server-only";
import { cookies } from "next/headers";
import { snapshot } from "@tlatoani/backend/polls";
import { RoundHeader } from "../round-header";
import { Icon } from "../icons";
import { cookieName } from "./request";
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
          <div className="context"><strong>{data.market} · Ronda {data.id}</strong>
            <span className="phase"><Icon name={data.closed?"lock":"clock"}/>{data.closed?"Cerrada":"Votación abierta"}</span></div>
          <h1 id="question">¿Subirá {markets[data.market]} en esta simulación?</h1>
          <div className="date"><Icon name="calendar"/><time dateTime={data.closes}>Cierre · {format.format(new Date(data.closes))} UTC</time></div>
        </section>
        <Ballot data={data}/>
        <p className="disclaimer">Ejercicio de 3 minutos sin precios reales ni resolución. Voto gratuito, sin wallet, apuestas ni premios. Cada sesión admite un apoyo y un pronóstico independientes por mercado y ronda. Una persona puede tener varias sesiones.</p>
      </>}
    </main>
    <footer>Tlatoani Arena · Simulación local · <a href="/?vista=antes">Ejemplo guiado · Antes y después del cierre</a></footer>
  </div>;
}
