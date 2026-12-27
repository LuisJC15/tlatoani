import { RoundHeader } from "./round-header";
import { Icon } from "./icons";

const options=[
  ["BTC","Bitcoin","₿"],
  ["ETH","Ethereum","Ξ"],
  ["SOL","Solana","S"],
] as const;

export function Home() {
  return <div className="shell home">
    <RoundHeader section="/"/>
    <main id="ronda" tabIndex={-1}>
      <section className="hero" aria-labelledby="welcome">
        <div className="context"><strong>Demo interactiva</strong> Datos sintéticos</div>
        <h1 id="welcome">Elige un <span>mercado</span></h1>
        <p>Apoya a Ocelote o a Quetzal con tu voto gratuito. Descubre sus pronósticos al cierre.</p>
      </section>
      <div className="market-heading"><h2>Mercados de prueba</h2><span><Icon name="clock"/>Rondas de 3 min</span></div>
      <div className="markets">
        {options.map(([symbol,name,mark])=><a key={symbol} className="card market" href={"/arena?mercado="+symbol}>
          <span aria-hidden="true">{mark}</span>
          <div><strong>{name}</strong><small>{symbol}</small></div><Icon name="arrow"/>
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
