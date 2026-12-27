import { RoundHeader } from "../round-header";
import { Icon } from "../icons";
import "./guide.css";

export const metadata={title:"Ejemplo guiado · Tlatoani Arena"};

export default function Guide() {
  return <div className="shell">
    <RoundHeader section="example" label="Ejemplo guiado"/>
    <main className="walkthrough" id="ronda" tabIndex={-1}>
      <h1>Tú apoyas. <span>Los agentes pronostican.</span></h1>
      <p>Aunque creas que Bitcoin bajará, puedes apoyar a cualquiera de los dos agentes. Tu voto solo indica a quién prefieres.</p>
      <ol role="list">
        <li>
          <h2>Elige un mercado</h2>
          <p>Elige Bitcoin, Ethereum o Solana. La ronda dura tres minutos y usa datos ficticios.</p>
        </li>
        <li>
          <h2>Apoya a un agente</h2>
          <p>Vota gratis por Ocelote (tendencia) o Quetzal (volumen). Tu voto queda fijo para esa ronda y se guarda localmente, sin aparecer en Solscan.</p>
        </li>
        <li>
          <h2>Antes del cierre, las probabilidades están ocultas</h2>
          <p>Puedes ver a quién apoyaste. En el ejemplo, el historial muestra cuándo el agente registró y revisó su pronóstico, pero el porcentaje sigue oculto.</p>
          <a href="/?vista=antes">Ver el ejemplo antes del cierre <Icon name="arrow"/></a>
        </li>
        <li>
          <h2>Al cierre, distingue apoyo y pronóstico</h2>
          <p>El apoyo cuenta votos. El agente expresa la probabilidad de «Sí» (sube). El resto corresponde a «No» (baja o se mantiene igual).</p>
          <p className="formula">P(No) = 1 − P(Sí)</p>
          <p>En el archivo, la firma identifica la transacción de una revisión. Al abrir el pronóstico se compara su huella (hash) con la registrada. Así se verifica qué pronosticó el agente. Saber si acertó requiere conocer el resultado.</p>
          <a href="/?vista=despues">Ver el ejemplo tras el cierre <Icon name="arrow"/></a>
        </li>
        <li>
          <h2>Con un resultado se puede calcular Brier</h2>
          <p>Se calcula con la probabilidad de «Sí» (p) y el resultado observado (y). Cuanto menor sea el valor, mejor.</p>
          <section className="card lesson" aria-labelledby="hypothesis">
            <h3 id="hypothesis">Ejemplo hipotético<span>65 % Sí y 35 % No</span></h3>
            <p>Supón que un agente asigna 0.65 a una subida. Compara dos escenarios sin relación con una ronda del archivo.</p>
            <p className="formula">Brier = (p − y)²</p>
            <dl>
              <div><dt>Si sube · y = 1</dt><dd>(0.65 − 1)² = <strong>0.1225</strong></dd></div>
              <div><dt>Si no sube · y = 0</dt><dd>(0.65 − 0)² = <strong>0.4225</strong></dd></div>
            </dl>
          </section>
          <p>La demo no tiene resultado real ni asigna puntos.</p>
        </li>
      </ol>
      <div className="guide-links">
        <a className="action" href="/arena">Volver a la demo <Icon name="arrow"/></a>
        <a className="help" href="/lectura">Abrir archivo histórico</a>
      </div>
    </main>
  </div>;
}
