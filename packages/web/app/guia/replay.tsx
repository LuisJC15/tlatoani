"use client";

import { useState, type ReactNode } from "react";

// Cuando se cierra el paso anterior, el elegido puede quedar detrás del encabezado.
export function Steps({children}:{children:ReactNode}) {
  return <ol role="list" onClick={event=>{
    if (!(event.target instanceof Element)) return;
    const title=event.target.closest("li > details > summary");
    if (!title) return;
    requestAnimationFrame(()=>{
      if (title.parentElement?.hasAttribute("open")) title.scrollIntoView({block:"nearest"});
    });
  }}>{children}</ol>;
}

export function Replay() {
  const [playing,setPlaying]=useState(false);
  return <div className="guide-replay">
    <img className="still" src="/guia/apoyo.png" alt="Botón Apoyar a Ocelote al pie de la tarjeta del agente." width="400" height="423" loading="lazy"/>
    {playing && <img className="sequence" src="/guia/voto.gif" width="440" height="466"
      alt="Apoyar a Ocelote, confirmar el voto y comprobar el mensaje de registro."/>}
    <button type="button" onClick={()=>setPlaying(!playing)}>
      {playing?"Volver a la captura":"Ver cómo votar · 5 s"}
    </button>
  </div>;
}
