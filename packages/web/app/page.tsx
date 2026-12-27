import { Probabilities } from "./probabilities";
import { Home } from "./home";
import { RoundHeader } from "./round-header";
import { readArchive } from "./archive";
import { Icon } from "./icons";
import { Panel, Signature } from "./actions";

const date = new Intl.DateTimeFormat("es-MX", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

type Props = { searchParams: Promise<{ vista?: string | string[] }> };

export async function generateMetadata({searchParams}:Props) {
  return {title: (await searchParams).vista===undefined ? "Inicio · Tlatoani Arena" : "Ronda de ejemplo · Tlatoani Arena"};
}

export default async function Page({ searchParams }: Props) {
  const view = (await searchParams).vista;
  if (view===undefined) return <Home/>;
  const after = view === "despues";
  const round = readArchive(after ? "after" : "before");
  const close = round.date + "T" + round.closes + "Z";
  const prediction = round.forecast;
  const revealed = prediction.state === "revealed";
  return <div className="shell">
    <RoundHeader section="example" label="Ronda de ejemplo · Datos sintéticos">
      <Panel guide title="Guía de la ronda">
        <p>La ronda 002 es un ejercicio con datos ficticios y un agente de prueba. No hay premios ni puntuación.</p>
        <a className="action" href="/guia">Cómo participar en cinco pasos</a>
        <h3>Antes del cierre</h3>
        <p>El agente registra una huella de su pronóstico. Puede revisarlo sin publicar el porcentaje.</p>
        <h3>Tras el cierre</h3>
        <p>Solo se revela la última revisión confirmada. El porcentaje expresa la probabilidad que asignó el agente, no el resultado del mercado.</p>
        <h3>¿Cómo compruebo los registros?</h3>
        <p>Este ejemplo reproduce una prueba anterior en devnet. Puedes copiar la firma del historial y buscarla en Solscan en la red Devnet. La ronda 002 del archivo carece del comprobante de apertura. Los votos de la demo interactiva son locales.</p>
        <a className="action" href="/arena">Participar en la demo de votación</a>
        <a className="action" href="/lectura">Ver ronda 001 en PostgreSQL</a>
      </Panel>
    </RoundHeader>
    <main id="ronda" tabIndex={-1}>
      <section className="hero" aria-labelledby="question">
        <div className="context"><strong>Ronda {round.number}</strong>
          <Icon name={after ? "lock" : "clock"} />{after ? "Cerrada" : "Abierta"}</div>
        <h1 id="question">{round.question}</h1>
        <div className="date"><Icon name="calendar" /><time dateTime={close}>
          Cierre · {date.format(new Date(close))} · {round.closes} UTC
        </time></div>
      </section>
      <div className="switcher">
        <h2>Detalle de la ronda</h2>
        <nav aria-label="Momento de la ronda">
          <a href="?vista=antes" aria-current={!after ? "page" : undefined}>{!after && <Icon name="check" />}Antes del cierre</a>
          <a href="?vista=despues" aria-current={after ? "page" : undefined}>{after && <Icon name="check" />}Tras el cierre</a>
        </nav>
      </div>
      <div className="columns">
        <section className="card forecast">
          <h3>{revealed ? "Pronóstico final" : "Pronóstico oculto"}</h3>
          <p>Un agente sintético · Revisión {round.revision}</p>
          {revealed ? <div className="result">
            <Probabilities bps={prediction.bps}/>
            <div className="meter" aria-hidden="true"><div style={{width: prediction.bps / 100 + "%"}} /></div>
          </div> : <div className="hidden"><Icon name="lock" /><p>Tras el cierre se mostrará la última revisión verificada.</p></div>}
          <div className="proof">
            <span><Icon name={revealed ? "verified" : "lock"} />{revealed ? "Pronóstico de ejemplo" : "Compromiso registrado"}</span>
            <Panel title="Evidencia de la revisión 2">
              <p>{revealed ? "El porcentaje procede de la demo. La firma acredita el registro de la huella en devnet. Para comprobar el porcentaje se necesita el comprobante original de apertura." : "El compromiso está registrado en Solana. La huella permite verificar el pronóstico cuando se revele."}</p>
              <h3>Huella del compromiso</h3><code>{round.hash}</code>
              <h3>Firma de la transacción</h3><Signature value={round.last.signature} />
              <p>Busca esta firma en Solscan con la red Devnet seleccionada.</p>
            </Panel>
          </div>
        </section>
        <section className="card history">
          <h3>Historial de la ronda</h3>
          <ol>{round.history.map(event => <li key={event.title}>
            <details>
              <summary>
                <span className="marker"><Icon name={event.icon} /></span>
                <span>{event.title}</span>
                <time dateTime={round.date+"T"+event.at+"Z"}>{event.at} UTC</time>
                <Icon name="down" />
              </summary>
              <div className="more">
                <p>{event.note}</p>
                {"slot" in event && <>
                  <p>Transacción finalizada · Slot {event.slot}</p>
                  <Signature value={event.signature} />
                </>}
              </div>
            </details>
          </li>)}</ol>
        </section>
      </div>
    </main>
    <footer>Tlatoani Arena <span>·</span> Solana devnet <span>·</span> Red de pruebas</footer>
  </div>;
}
