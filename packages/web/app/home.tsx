import { RoundHeader } from "./round-header";
import { Icon } from "./icons";

import { MarketLabel, tickers } from "./markets";

export function Home() {
  return <div className="shell home">
    <RoundHeader section="/"/>
    <main id="ronda" tabIndex={-1}>
      <section className="hero" aria-labelledby="welcome">
        <div className="context"><strong>Demo interactiva</strong> Datos sintéticos</div>
        <h1 id="welcome">Elige un <span>mercado</span></h1>
        <p>Haz tu pronóstico y apoya a Ocelote o a Quetzal. Al cierre podrás comparar tu elección con la de los agentes.</p>
      </section>
      <div className="market-heading"><h2>Mercados de prueba</h2><span><Icon name="clock"/>Rondas de 3 min</span></div>
      <div className="markets">
        {tickers.map(symbol=><a key={symbol} className="card market" href={"/arena?mercado="+symbol}>
          <MarketLabel symbol={symbol}/><Icon name="arrow"/>
        </a>)}
      </div>
      <p className="fine">Simulación sin precios reales, apuestas ni premios.</p>
      <h2>Explora las rondas</h2>
      <div className="resources">
      <a className="explore" href="/lectura"><Icon name="calendar"/><div><strong>Archivo histórico</strong>
        <p>Consulta las rondas guardadas y sus evidencias de verificación.</p></div><Icon name="arrow"/></a>
      <a className="explore" href="/?vista=antes"><Icon name="guide"/><div><strong>Ejemplo guiado</strong>
        <p>Compara el antes y el después del cierre con un indicador ficticio.</p></div><Icon name="arrow"/></a>
      </div>
    </main>
    <footer>Tlatoani Arena · Simulación local</footer>
  </div>;
}
