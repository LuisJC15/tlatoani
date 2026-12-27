"use client";
import { useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "./icons";

export function Panel({ title, guide, children }: { title: string; guide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const label = useId();
  return <>
    <button className={guide ? "help" : "action"} onClick={() => ref.current?.showModal()}>
      {guide ? <><Icon name="guide" />Guía</> : <>Ver evidencia<Icon name="arrow" /></>}
    </button>
    <dialog aria-labelledby={label} ref={ref}>
      <div className="heading"><h2 id={label}>{title}</h2>
        <button aria-label="Cerrar" onClick={() => ref.current?.close()}><Icon name="close" /></button>
      </div>
      {children}
    </dialog>
  </>;
}

export function Signature({ value }: { value: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Firma copiada");
    } catch {
      setStatus("Selecciona y copia la firma manualmente.");
    }
  }
  return <div className="receipt">
    <code>{value}</code>
    <button onClick={copy}><Icon name="copy" />Copiar firma</button>
    <span role="status">{status}</span>
  </div>;
}
