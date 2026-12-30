"use client";

import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { countdown } from "./clock";

export function Phase({remaining,current,voted}:{remaining:number;current:string;voted:boolean}) {
  const [time,setTime]=useState(()=>countdown(remaining,0));
  useEffect(()=>{
    // Resta la hidratación y el tiempo transcurrido incluso si la pestaña se ralentiza.
    const navigation=performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming|undefined;
    const start=navigation?.responseStart || performance.now();
    let timer:number;
    function update() {
      window.clearTimeout(timer);
      const elapsed=performance.now()-start;
      const next=countdown(remaining,elapsed);
      setTime(next);
      if (!next.seconds) {
        // El servidor vuelve a comprobar la ronda solicitada. No inferir el resultado aquí.
        location.replace(current);
        return;
      }
      timer=window.setTimeout(update,Math.max(1,Math.ceil(remaining-elapsed-(next.seconds-1)*1000)));
    }
    function restore(event:PageTransitionEvent) {
      if (event.persisted) location.replace(current);
    }
    update();
    document.addEventListener("visibilitychange",update);
    window.addEventListener("pageshow",restore);
    return ()=>{
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange",update);
      window.removeEventListener("pageshow",restore);
    };
  },[remaining,current]);

  return <span className="phase">
    <Icon name={voted?"check":"clock"}/>
    <span>{voted?"Apoyo registrado · Pronósticos disponibles en":"Votación abierta · Cierra en"}</span>
    <time role="timer" aria-live="off" dateTime={"PT"+time.seconds+"S"}>{time.label}</time>
  </span>;
}
