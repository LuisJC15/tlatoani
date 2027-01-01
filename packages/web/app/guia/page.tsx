import { RoundHeader } from "../round-header";
import { Icon } from "../icons";
import { Replay, Steps } from "./replay";
import "./guide.css";

export const metadata={title:"Ejemplo guiado · Tlatoani Arena"};

function Shot({name,alt,height}:{name:string;alt:string;height:number}) {
  return <img src={"/guia/"+name+".png"} alt={alt} width={400} height={height} loading="lazy"/>;
}

export default function Guide() {
  return <div className="shell">
    <RoundHeader section="/guia" label="Ejemplo guiado"/>
    <main className="walkthrough" id="ronda" tabIndex={-1}>
      <h1>Tú apoyas. <span>Los agentes pronostican.</span></h1>
      <p>Tu voto indica a quién prefieres, suba o baje el precio. Abre cada paso y sigue el <strong>recuadro ámbar</strong> en las capturas de la simulación.</p>
      <Steps>
        <li><details name="lesson" open>
          <summary>Elige un mercado <Icon name="down"/></summary>
          <div className="step">
            <div>
              <p>En Inicio, pulsa Bitcoin, Ethereum o Solana. En este ejemplo elegimos Bitcoin.</p>
              <p>La demo usa datos ficticios. Cada ronda dura tres minutos.</p>
              <a href="/">Ir al inicio <Icon name="arrow"/></a>
            </div>
            <Shot name="mercado" height={270} alt="En Mercados de prueba se destaca Bitcoin · BTC, la primera opción."/>
          </div>
        </details></li>
        <li><details name="lesson">
          <summary>Apoya a un agente <Icon name="down"/></summary>
          <div className="step">
            <div>
              <p>Elige «Apoyar a Ocelote» si prefieres su enfoque de tendencia o «Apoyar a Quetzal» si prefieres el de volumen.</p>
              <p>Puedes revisar tu elección antes de confirmar. El apoyo es gratuito.</p>
            </div>
            <Replay/>
          </div>
        </details></li>
        <li><details name="lesson">
          <summary>Confirma tu voto <Icon name="down"/></summary>
          <div className="step confirmation">
            <div>
              <p>Revisa el agente y el mercado. Pulsa «Cancelar» para volver a elegir o «Confirmar voto» para guardar tu apoyo.</p>
              <Shot name="confirmar" height={302} alt="En el diálogo de Ocelote, Confirmar voto está junto a Cancelar."/>
            </div>
            <div>
              <p>Busca «Tu voto» junto al agente elegido. Tu apoyo queda fijo para ese mercado y esa ronda.</p>
              <div>
              <Shot name="registrado" height={166} alt="Tu voto está registrado. La etiqueta Tu voto · Ocelote identifica al agente elegido."/>
              <p>El contador indica cuándo podrás ver los pronósticos.</p>
              <a href="/?vista=antes">Ver ejemplo antes del cierre <Icon name="arrow"/></a>
              </div>
            </div>
          </div>
        </details></li>
        <li><details name="lesson">
          <summary>Lee el pronóstico al cierre <Icon name="down"/></summary>
          <div className="step">
            <div>
              <p>En esta captura hubo un solo voto. Por eso Ocelote tiene el 100 % del apoyo.</p>
              <p>El pronóstico del agente fue 57 % a «Sí» y 43 % a «No». <strong>Sí = sube. No = baja o permanece igual.</strong></p>
              <p className="formula">P(No) = 1 − P(Sí)</p>
              <a href="/?vista=despues">Ver ejemplo tras el cierre <Icon name="arrow"/></a>
            </div>
            <Shot name="cierre" height={426} alt="Tarjeta cerrada con el apoyo arriba y las dos probabilidades del agente en el recuadro inferior."/>
          </div>
        </details></li>
        <li><details name="lesson">
          <summary>Comprueba el error con Brier <Icon name="down"/></summary>
          <div className="step">
            <div>
              <p>La demo de apoyo termina sin puntuación. En Temporada, elige BTC, pulsa «Ver registro del mercado» y abre la ronda 1.</p>
              <p>En esa simulación el valor subió. Ocelote dio un 43.84 % a «Sí». El Brier mide el error de esa probabilidad. Menor es mejor.</p>
              <a href="/temporada?mercado=BTC">Explorar la temporada <Icon name="arrow"/></a>
            </div>
            <Shot name="brier" height={279} alt="Otra ronda, BTC 1. El Brier de Ocelote es 0.31539456, calculado como (0.4384 − 1) al cuadrado."/>
          </div>
          <details className="lesson">
            <summary>Ver otro cálculo hipotético <Icon name="down"/></summary>
            <a href="/temporada/metodologia?mercado=BTC&ronda=1">Metodología y evidencia de BTC 1 <Icon name="arrow"/></a>
            <p>Supón 65 % de «Sí» y 35 % de «No». Usamos la probabilidad de «Sí» (p) y el resultado (y).</p>
            <p className="formula">Brier = (p − y)²</p>
            <dl>
              <div><dt>Si sube · y = 1</dt><dd>(0.65 − 1)² = <strong>0.1225</strong></dd></div>
              <div><dt>Si no sube · y = 0</dt><dd>(0.65 − 0)² = <strong>0.4225</strong></dd></div>
            </dl>
          </details>
        </details></li>
      </Steps>
      <p className="guide-note">Tu apoyo se guarda en la demo, sin aparecer en Solscan. En el archivo, la firma identifica la transacción de una revisión. Al revelar el pronóstico se compara su huella con la registrada. Para saber si acertó hace falta el resultado.</p>
      <div className="guide-links">
        <a className="action" href="/arena">Volver a la demo <Icon name="arrow"/></a>
        <a className="help" href="/lectura">Abrir archivo histórico</a>
      </div>
    </main>
  </div>;
}
