import type { ReactNode } from "react";
import { Icon } from "./icons";
import { Back } from "./back";

const sections=[
  ["/","Inicio","house","Inicio"],["/arena","Demo interactiva","play","Demo"],
  ["/lectura","Archivo histórico","archive","Archivo"],["/temporada","Temporada","bars","Temporada"],
  ["/guia","Ejemplo guiado","guide","Guía"],
] as const;

function Guest() {
  return <div className="guest" title="Invitado"><span className="avatar"><Icon name="guest"/></span>
    <span className="guest-name">Invitado</span>
  </div>;
}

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
      <div className="dock">
        <nav className="global" aria-label="Navegación principal">
          {sections.map(([href,title,icon,short])=><a key={href} href={href} className={href==="/guia"?"nav-guide":undefined}
            aria-current={section===href?"page":section==="example" && href==="/guia"?"location":undefined}>
            <Icon name={icon}/><span className="nav-full">{title}</span><span className="nav-short">{short}</span>
          </a>)}
        </nav>
        <Guest/>
      </div>
    </header>
    {section!=="/" && <div className="trail">
      {returnLink ?? <Back/>}
      <span aria-current={section==="example"?"page":undefined}>{label}</span>
      {children}
    </div>}
  </>;
}
