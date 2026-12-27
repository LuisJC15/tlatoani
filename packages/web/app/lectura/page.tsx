import "server-only";
import { readLocalRound } from "@tlatoani/backend/round-reader";
import { Signature } from "../actions";
import { Icon } from "../icons";
import { RoundHeader } from "../round-header";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lectura local · Tlatoani Arena" };

const time = new Intl.DateTimeFormat("es-MX", {
  timeZone: "UTC", dateStyle: "medium", timeStyle: "medium", hourCycle: "h23",
});
const percent = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });

export default async function Reading() {
  const round = await readLocalRound();
  return <div className="shell">
    <RoundHeader label="PostgreSQL local · datos sintéticos">
      <a className="help" href="/">Demo 002</a>
    </RoundHeader>
    <main id="ronda" tabIndex={-1}>
      {!round ? <section className="card unavailable">
        <h1>Lectura no disponible</h1>
        <p>No se pudo comprobar el registro local de la ronda 001.</p>
        <a className="action" href="/lectura">Reintentar</a>
      </section> : <>
        <section className="hero" aria-labelledby="question">
          <div className="context"><strong>Ronda 001</strong>
            <Icon name={round.closed ? "lock" : "clock"} />
            {round.closed ? "Cerrada" : "Antes del cierre"}
          </div>
          <h1 id="question">{round.question}</h1>
          <div className="date"><Icon name="calendar" />
            <time dateTime={round.closes}>Cierre · {time.format(new Date(round.closes))} UTC</time>
          </div>
        </section>
        <div className="switcher">
          <h2>Registro de la ronda</h2>
          <a href="/lectura" className="help">Actualizar lectura</a>
        </div>
        <div className="columns">
          <section className="card forecast">
            <h3>{round.forecast.state === "revealed" ? "Pronóstico final" : "Pronóstico oculto"}</h3>
            <p>Revisión {round.revision}</p>
            {round.forecast.state === "revealed" ? <div className="result">
              <strong>{percent.format(round.forecast.bps / 100)}<span> %</span></strong>
              Probabilidad de «sí»
              <div className="meter" aria-hidden="true"><div style={{width: round.forecast.bps / 100 + "%"}} /></div>
            </div> : <div className="hidden"><Icon name="lock" />
              <p>Sin apertura verificada disponible para mostrar.</p>
            </div>}
            <div className="proof"><span><Icon name="verified" />
              {round.forecast.state === "revealed" ? "Apertura verificada" : "Compromiso confirmado"}
            </span></div>
          </section>
          <section className="card history">
            <h3>Evidencia de devnet</h3>
            <p>Esta lectura usa transacciones archivadas. El porcentaje se verifica en PostgreSQL.</p>
            <ol>
              <li><details><summary><span className="marker"><Icon name="edit" /></span>
                <span>Firma de la revisión {round.revision}</span><span>Slot {round.slot}</span><Icon name="down" />
              </summary><div className="more">
                <time dateTime={round.committed}>{time.format(new Date(round.committed))} UTC</time>
                <Signature value={round.signature} />
              </div></details></li>
              <li><details><summary><span className="marker"><Icon name="bars" /></span>
                <span>Huella del compromiso</span><span>SHA-256</span><Icon name="down" />
              </summary><div className="more"><code>{round.commitment}</code></div></details></li>
            </ol>
          </section>
        </div>
      </>}
    </main>
    <footer>Tlatoani Arena · Archivo de devnet · Solo lectura</footer>
  </div>;
}
