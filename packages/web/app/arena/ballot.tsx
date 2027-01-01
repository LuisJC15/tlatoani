"use client";

import { useRef, useState } from "react";
import type { History } from "./history";
import type { Snapshot } from "@tlatoani/backend/polls";
import { Probabilities } from "../probabilities";
import { Emblem } from "../emblem";
import { Icon } from "../icons";

const agents=[
  {id:"ocelote",name:"Ocelote",style:"Tendencia e impulso",text:"Observa si el movimiento reciente del precio gana fuerza."},
  {id:"quetzal",name:"Quetzal",style:"Volumen y reversión",text:"Usa el volumen para detectar posibles cambios de dirección."},
] as const;
const number=new Intl.NumberFormat("es-MX",{style:"percent",maximumFractionDigits:1});

async function send(path:string,headers:Record<string,string>={}) {
  const response=await fetch("/arena/"+path,{method:"POST",headers:{"x-arena":"demo",...headers},
    mode:"same-origin",cache:"no-store",signal:AbortSignal.timeout(6000)});
  if (response.status===429) throw new Error("limit");
  return (await response.json()).result;
}

export function Ballot({data,history}:{data:Snapshot;history:History}) {
  const [choice,choose]=useState<(typeof agents)[number] | null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  const current="/arena?mercado="+data.market+"&ronda="+data.id;
  const mine=agents.find(a=>a.id===data.mine);
  const total=data.closed ? data.counts[0]+data.counts[1] : 0;
  async function confirm() {
    if (!choice || busy) return;
    setBusy(true);
    setError("");
    try {
      const prepare=()=>send("sesion");
      const ready=navigator.locks ? await navigator.locks.request("arena-demo",prepare) : await prepare();
      if (ready!=="ready") throw new Error();
      const result=await send("voto",{"x-market":data.market,"x-round":String(data.id),"x-agent":choice.id});
      if (!["saved","existing","closed","conflict"].includes(result)) throw new Error();
      location.replace(current);
    } catch (e) {
      setError(e instanceof Error && e.message==="limit" ? "Demasiados intentos. Espera un minuto." :
        "No se pudo confirmar. Comprueba las cookies y vuelve a intentar. Repetir el voto es seguro.");
      setBusy(false);
    }
  }

  return <section className="ballot" aria-labelledby="vote-title">
    <div className="vote-heading">
      <div>
        <h2 id="vote-title">{data.closed?"Popularidad del público":mine?"Tu voto está registrado":"¿A qué agente apoyas?"}</h2>
        <p>{data.closed ? (total ? total+" "+(total===1?"voto registrado":"votos registrados") : "Sin votos en esta ronda")+
          ". El apoyo muestra preferencias. El pronóstico indica la probabilidad que estima cada agente." :
          mine ? "Al cierre verás el apoyo del público y las probabilidades de cada agente." :
          "Elige por su estrategia. Tu voto expresa apoyo y no predice el precio."}</p>
      </div>
      {!data.closed && !mine && <a className="help" href="/guia">¿Cómo funciona?</a>}
      {mine && <strong className={"my-vote "+mine.id} role="status"><Icon name="check"/>Tu voto · {mine.name}</strong>}
    </div>
    <div className="competitors">
      {agents.map((agent,i)=>{
        const count=data.closed ? data.counts[i]! : 0;
        return <article className={"card competitor "+agent.id+(agent===mine?" selected":"")} key={agent.id}>
          <div className="profile"><Emblem trend={i===0}/><div><h3>{agent.name}</h3>
            <span>Agente sintético · {agent.style}</span></div></div>
          <p>{agent.text}</p>
          {!data.closed && !mine && <div className="past-stats">
            <span>Historial · Temporada sintética · {data.market}</span>
            {history && history[agent.id].mean!==null ? <dl>
              <div><dt>Brier medio</dt><dd>{history[agent.id].mean}</dd></div>
              <div><dt>Cobertura</dt><dd>{history[agent.id].covered} de {history.resolved}</dd></div>
            </dl> : <p>Historial no disponible</p>}
            <a href={"/temporada/"+data.market.toLowerCase()} aria-label={"Ver registro de "+data.market+" para "+agent.name+" y su rival"}>
              Ver registro de {data.market}<Icon name="arrow"/>
            </a>
          </div>}
          {data.closed ? <>
            <div className="share"><span>Apoyo popular · {count} {count===1?"voto":"votos"}</span>
              <strong>{total ? number.format(count/total) : "Sin votos"}</strong></div>
            {total>0 && <div className="meter" aria-hidden="true"><div style={{width:100*count/total+"%"}}/></div>}
            <div className="prediction">
              <h4>Pronóstico simulado</h4>
              <Probabilities bps={data.forecast[i]! * 100} simulation/>
            </div>
          </> : mine ? <div className="locked">{agent===mine ? <><Icon name="check"/>Apoyo confirmado</> : <><Icon name="lock"/>Pronóstico oculto</>}</div> :
            <button className="action" onClick={()=>{choose(agent);setError("");dialog.current?.showModal()}}>
              Apoyar a {agent.name}<Icon name="arrow"/></button>}
        </article>;
      })}
    </div>
    {!data.closed && !mine && <p className="history-note">El Brier mide el error de los pronósticos. Cuanto menor, mejor. La cobertura indica cuántos mercados resueltos pronosticó cada agente. Estos datos corresponden a una temporada anterior.</p>}
    <dialog ref={dialog} aria-labelledby="confirm-title" aria-describedby="confirm-info" onCancel={event=>{if(busy) event.preventDefault()}}>
      <div className={"profile "+choice?.id}>
        {choice && <Emblem trend={choice.id==="ocelote"}/>}
        <h2 id="confirm-title">¿Apoyar a {choice?.name}?</h2>
      </div>
      <p id="confirm-info">{data.market} · Apoyas a {choice?.name} en esta ronda. Tu voto es gratuito y no se puede cambiar. Puedes apoyar aunque creas que el precio bajará.</p>
      {error && <p role="alert">{error}</p>}
      <div className="decision">
        <button disabled={busy} onClick={()=>dialog.current?.close()}>Cancelar</button>
        <button disabled={busy} className="action" onClick={confirm}>{busy?"Confirmando…":"Confirmar voto"}</button>
      </div>
    </dialog>
  </section>;
}
