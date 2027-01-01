"use client";

// Un enlace directo o una pestaña nueva siempre tiene una salida dentro de la app.
export function Back() {
  return <a className="back" href="/" onClick={event=>{
    if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.button!==0) return;
    const previous=document.referrer && new URL(document.referrer);
    if (previous && previous.origin===location.origin && history.length>1 &&
        ["/","/lectura","/arena","/guia","/temporada","/temporada/btc","/temporada/eth","/temporada/sol","/temporada/metodologia"].includes(previous.pathname)) {
      event.preventDefault();
      history.back();
    }
  }}><span aria-hidden="true">←</span> Volver</a>;
}
