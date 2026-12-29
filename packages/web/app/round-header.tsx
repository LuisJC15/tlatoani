import type { ReactNode } from "react";
import { Back } from "./back";

const sections=[
  ["/","Inicio"],["/arena","Demo interactiva"],["/lectura","Archivo histórico"],["/temporada","Temporada"],
] as const;

export function RoundHeader({ section, label, children, returnLink }: {
  section: (typeof sections)[number][0] | "example"; label?:string; children?: ReactNode; returnLink?: ReactNode;
}) {
  return <>
    <a className="skip" href="#ronda">Saltar al contenido</a>
    <header className="topbar">
      <a className="brand" href="/" aria-label={section==="/temporada" ? "Tlatoani Arena · Simulación · Ir al inicio" : "Tlatoani Arena · Ir al inicio"}>Tlatoani <span>Arena</span>
        {section==="/temporada" ? <span className="season-tag">Simulación</span> : <svg viewBox="0 0 54 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M0 18h9v-7h8V3h20v8h8v7h9M13 18v-3h8V7h12v8h8v3" />
        </svg>}
      </a>
      <nav className="global" aria-label="Navegación principal">
        {sections.map(([href,title])=><a key={href} href={href}
          aria-current={section===href?"page":undefined}>{title}</a>)}
      </nav>
    </header>
    {section!=="/" && <div className="trail">
      {returnLink ?? <Back/>}
      <span aria-current={section==="example"?"page":undefined}>{label}</span>
      {children}
    </div>}
  </>;
}
