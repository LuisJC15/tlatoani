import { Probabilities } from "../probabilities";
import "server-only";
import { readLocalRound } from "@tlatoani/backend/round-reader";
import { Signature } from "../actions";
import { Icon } from "../icons";
import { RoundHeader } from "../round-header";

export const dynamic = "force-dynamic";
export const metadata = { title: "Archivo histórico · Tlatoani Arena" };

const time = new Intl.DateTimeFormat("es-MX", {
  timeZone: "UTC", dateStyle: "medium", timeStyle: "medium", hourCycle: "h23",
});

export default async function Reading({ searchParams }: {
  searchParams: Promise<{ ronda?: string | string[] }>;
}) {
  const code = (await searchParams).ronda;
  const round = await readLocalRound(code);
  const current = round ? "/lectura?ronda=" + round.code : "/lectura";
  return <div className="shell">
    <RoundHeader section="/lectura" label="Archivo histórico · Solo lectura"/>
    <main id="ronda" tabIndex={-1}>
      {round && <nav className="rounds" aria-label="Rondas disponibles">
        {round.catalog.map(id => <a key={id} href={"/lectura?ronda=" + id}
          aria-current={round.code === id ? "page" : undefined}>
          {round.code === id && <Icon name="check" />}
          {id === "local" ? "Prueba local" : "Ronda " + id}
        </a>)}
      </nav>}
      {round?.network !== undefined && <p className="demo" style={{marginTop: "var(--space-4)"}}>
        {round.network ? <>Devnet · Transacciones históricas verificadas el{" "}
          <time dateTime={round.network.checked}>{time.format(new Date(round.network.checked))} UTC</time>
          {" · "}Último slot {round.network.slot}</> : "Sin verificación de devnet disponible para esta consulta."}
      </p>}
      {!round ? <section className="card unavailable">
        <h1>Lectura no disponible</h1>
        <p>La ronda no existe o su registro no se pudo comprobar.</p>
        <a className="action" href="/lectura">Volver a la ronda 001</a>
      </section> : round.source === "unverified" ? <section className="card unavailable">
        <div className="context"><strong>Ronda {round.code}</strong><Icon name="lock" />No revelada</div>
        <h1>Falta el comprobante de apertura</h1>
        <p>Falta la información necesaria para comprobar el porcentaje. La firma por sí sola no lo revela.</p>
      </section> : <>
        <section className="hero" aria-labelledby="question">
          <div className="context"><strong>{round.source === "fixture" ? "Prueba local" : "Ronda " + round.code}</strong>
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
          <a href={current} className="help">Actualizar lectura</a>
        </div>
        <div className="columns">
          <section className="card forecast">
            <h3>{round.forecast.state === "revealed" ? "Pronóstico final" : "Pronóstico oculto"}</h3>
            <p>{round.source === "archive" && round.code === "001" && round.revision === 2
              ? <>Participó <strong>un solo agente sintético</strong>. «Revisión 2» es la segunda versión de su pronóstico.</>
              : <>Revisión {round.revision}</>}</p>
            {round.forecast.state === "revealed" ? <div className="result">
              <Probabilities bps={round.forecast.bps}/>
              <div className="meter" aria-hidden="true"><div style={{width: round.forecast.bps / 100 + "%"}} /></div>
            </div> : <div className="hidden"><Icon name="lock" />
              <p>Sin apertura verificada disponible para mostrar.</p>
            </div>}
            <div className="proof"><span><Icon name="verified" />
              {round.forecast.state === "revealed" ? "Apertura verificada" : round.source === "fixture" ? "Prueba sintética" : round.network === null ? "Verificación pendiente" : "Compromiso confirmado"}
            </span></div>
          </section>
          <section className="card history">
            {round.source === "archive" ? <>
              <h3>Evidencia de devnet</h3>
              <p>La firma identifica la transacción que registró esta revisión. Para verificar el porcentaje se comprueba la huella al abrir el pronóstico. La firma no demuestra que el agente acertara.</p>
            </> : <>
              <h3>Prueba sintética local</h3>
              <p>La verificación se hace en la base local. Este ejemplo no genera transacciones en Solana.</p>
            </>}
            <ol>
              {round.source === "archive" && <li><details><summary><span className="marker"><Icon name="edit" /></span>
                <span>Firma de la revisión {round.revision}</span><span>Slot {round.slot}</span><Icon name="down" />
              </summary><div className="more">
                <time dateTime={round.committed}>{time.format(new Date(round.committed))} UTC</time>
                <Signature value={round.signature} />
              </div></details></li>}
              <li><details><summary><span className="marker"><Icon name="bars" /></span>
                <span>Huella del compromiso</span><span>SHA-256</span><Icon name="down" />
              </summary><div className="more"><code>{round.commitment}</code></div></details></li>
            </ol>
          </section>
        </div>
      </>}
    </main>
    <footer>Tlatoani Arena · PostgreSQL local · Solo lectura</footer>
  </div>;
}
