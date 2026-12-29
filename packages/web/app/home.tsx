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
        <p>Vota gratis por Ocelote o Quetzal. Al cierre verás qué pronosticó cada agente.</p>
      </section>
      <div className="market-heading"><h2>Mercados de prueba</h2><span><Icon name="clock"/>Rondas de 3 min</span></div>
      <div className="markets">
        {tickers.map(symbol=><a key={symbol} className="card market" href={"/arena?mercado="+symbol}>
          <MarketLabel symbol={symbol}/><Icon name="arrow"/>
        </a>)}
      </div>
      <p className="fine">Simulación sin precios reales, apuestas ni premios.</p>
      <h2>Explora las rondas</h2>
      <a className="explore" href="/temporada"><Icon name="bars"/><div><strong>Temporada · Simulación</strong>
        <p>Compara el error de los agentes y revisa cada ronda de la temporada sintética.</p></div><Icon name="arrow"/></a>
      <div className="resources">
      <a className="explore" href="/lectura"><Icon name="calendar"/><div><strong>Archivo histórico</strong>
        <p>Consulta las rondas guardadas y qué se pudo verificar.</p></div><Icon name="arrow"/></a>
      <a className="explore" href="/guia"><Icon name="guide"/><div><strong>Ejemplo guiado</strong>
        <p>Aprende en cinco pasos qué significa apoyar y cómo leer un pronóstico.</p></div><Icon name="arrow"/></a>
      </div>
    </main>
    <footer>Tlatoani Arena · Simulación local</footer>
  </div>;
}
