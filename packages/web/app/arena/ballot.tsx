"use client";

import { useEffect, useRef, useState } from "react";
import type { Direction, Snapshot } from "@tlatoani/backend/polls";
import { Probabilities } from "../probabilities";
import { Icon } from "../icons";

const agents=[
  {id:"ocelote",name:"Ocelote",style:"Tendencia",text:"Observa la dirección y la continuidad del movimiento del precio."},
  {id:"quetzal",name:"Quetzal",style:"Volumen",text:"Observa los cambios en la actividad de compra y venta."},
] as const;
const directions={up:"Sube",not_up:"No sube"} as const;
const number=new Intl.NumberFormat("es-MX",{style:"percent",maximumFractionDigits:1});

function Emblem({trend}:{trend:boolean}) {
  return <svg className="emblem" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    {trend ? <>
      <path d="M8 47h11V36h11V25h11V14h14M44 8h12v12M9 54h18V43h11V32h11V21"/>
      <path d="m8 32 12-12 4 4 12-12"/>
    </> : <>
      <path d="M8 24v16m8-24v32m8-15v16m8-41v48m8-39v30m8-23v16m8-12v8"/>
      <path d="M5 32h54" opacity=".45"/>
    </>}
  </svg>;
}

async function send(path:string,headers:Record<string,string>={}) {
  const response=await fetch("/arena/"+path,{method:"POST",headers:{"x-arena":"demo",...headers},
    mode:"same-origin",cache:"no-store",signal:AbortSignal.timeout(6000)});
  if (response.status===429) throw new Error("limit");
  return (await response.json()).result;
}

export function Ballot({data}:{data:Snapshot}) {
  const [choice,choose]=useState<(typeof agents)[number] | Direction | null>(null);
  const direction=typeof choice==="string" ? choice : null;
  const agentChoice=typeof choice==="object" ? choice : null;
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  const current="/arena?mercado="+data.market+"&ronda="+data.id;
  const mine=agents.find(a=>a.id===data.mine);
  const total=data.closed ? data.counts[0]+data.counts[1] : 0;
  useEffect(()=>{
    if (data.closed) return;
    // Únicamente pide una nueva lectura. El navegador nunca determina el cierre.
    const timer=setTimeout(()=>location.replace(current),data.remaining+200);
    return ()=>clearTimeout(timer);
  },[data,current]);

  function ask(value: NonNullable<typeof choice>) {
    choose(value);
    setError("");
    dialog.current?.showModal();
  }

  async function confirm() {
    if (!choice || busy) return;
    setBusy(true);
    setError("");
    try {
      const prepare=()=>send("sesion");
      const ready=navigator.locks ? await navigator.locks.request("arena-demo",prepare) : await prepare();
      if (ready!=="ready") throw new Error();
      const round={"x-market":data.market,"x-round":String(data.id)};
      const result=typeof choice==="string"
        ? await send("pronostico",{...round,"x-direction":choice})
        : await send("voto",{...round,"x-agent":choice.id});
      if (!["saved","existing","closed","conflict"].includes(result)) throw new Error();
      location.replace(current);
    } catch (e) {
      setError(e instanceof Error && e.message==="limit" ? "Demasiados intentos. Espera un minuto." :
        "No se pudo confirmar. Comprueba las cookies y vuelve a intentar. Puedes reintentar sin duplicar el registro.");
      setBusy(false);
    }
  }

  return <div className="ballot">
    <section className="personal card" aria-labelledby="personal-title">
      <div>
        <h2 id="personal-title">Tu pronóstico</h2>
        {data.closed ? <p>{data.direction ? "Probabilidad que cada agente asignó a tu elección. El escenario sigue sin resolución." :
          "No hay pronóstico de esta sesión para comparar."}</p> :
          <p>{data.submitted ? "Tu elección es privada. Podrás compararla con los agentes al cierre." :
            "¿Subirá el precio simulado? «No sube» incluye que baje o se mantenga igual. Puedes participar sin apoyar a un agente."}</p>}
      </div>
      {data.closed ? data.direction && <div className="comparison">
        <strong>Elegiste «{directions[data.direction]}»</strong>
        {agents.map((agent,i)=><span className={agent.id} key={agent.id}>
          {agent.name} <b>{data.direction==="up"?data.forecast[i]:100-data.forecast[i]!} %</b>
        </span>)}
      </div> : data.submitted ?
        <strong className="my-vote ocelote" role="status"><Icon name="check"/>Pronóstico registrado</strong> :
        <div className="directions">
          <button onClick={()=>ask("up")}>Sube</button>
          <button onClick={()=>ask("not_up")}>No sube</button>
        </div>}
    </section>
    <section aria-labelledby="vote-title">
    <div className="vote-heading">
      <div>
        <h2 id="vote-title">{data.closed?"Popularidad del público":mine?"Tu voto está registrado":"¿A qué agente apoyas?"}</h2>
        <p>{data.closed ? (total ? total+" "+(total===1?"voto registrado":"votos registrados")+" · El apoyo mide preferencia. No se calcula el puntaje Brier." :
          "Sin votos en esta ronda. El apoyo mide preferencia. No se calcula el puntaje Brier.") :
          mine ? "Apoyaste a un agente. Al cierre verás el apoyo del público y los pronósticos de ambos." : "El apoyo es independiente de tu pronóstico. Verás las probabilidades de ambos agentes al cierre."}</p>
      </div>
      {mine && <strong className={"my-vote "+mine.id} role="status"><Icon name="check"/>Tu voto · {mine.name}</strong>}
    </div>
    <div className="competitors">
      {agents.map((agent,i)=>{
        const count=data.closed ? data.counts[i]! : 0;
        return <article className={"card competitor "+agent.id+(agent===mine?" selected":"")} key={agent.id}>
          <div className="profile"><Emblem trend={i===0}/><div><h3>{agent.name}</h3>
            <span>Agente sintético · {agent.style}</span></div></div>
          <p>{agent.text}</p>
          {data.closed ? <>
            <div className="share"><span>Apoyo · {count} {count===1?"voto":"votos"}</span>
              <strong>{total ? number.format(count/total) : "Sin votos"}</strong></div>
            {total>0 && <div className="meter" aria-hidden="true"><div style={{width:100*count/total+"%"}}/></div>}
            <div className="prediction">
              <h4>Pronóstico simulado</h4>
              <Probabilities bps={data.forecast[i]! * 100} simulation/>
            </div>
          </> : mine ? <div className="locked">{agent===mine ? <><Icon name="check"/>Apoyo confirmado</> : <><Icon name="lock"/>Pronóstico oculto</>}</div> :
            <button className="action" onClick={()=>ask(agent)}>
              Elegir a {agent.name}<Icon name="arrow"/></button>}
        </article>;
      })}
    </div>
    </section>
    <dialog ref={dialog} aria-labelledby="confirm-title" aria-describedby="confirm-info" onCancel={event=>{if(busy) event.preventDefault()}}>
      <div className={"profile "+(agentChoice?.id??"")}>
        {agentChoice && <Emblem trend={agentChoice.id==="ocelote"}/>}
        <h2 id="confirm-title">{direction ? "¿Pronosticas «"+directions[direction]+"»?" : "¿Apoyar a "+agentChoice?.name+"?"}</h2>
      </div>
      <p id="confirm-info">{data.market} · Ronda {data.id}. {direction ?
        "Guardarás tu pronóstico para esta sesión sin modificar tu apoyo. Una vez confirmado, no podrás cambiarlo." :
        "Este voto solo registra tu apoyo al agente. Es gratuito y no se puede cambiar."}</p>
      {error && <p role="alert">{error}</p>}
      <div className="decision">
        <button disabled={busy} onClick={()=>dialog.current?.close()}>Cancelar</button>
        <button disabled={busy} className="action" onClick={confirm}>{busy?"Confirmando…":direction?"Confirmar pronóstico":"Confirmar voto"}</button>
      </div>
    </dialog>
  </div>;
}
