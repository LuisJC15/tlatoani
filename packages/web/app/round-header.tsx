import type { ReactNode } from "react";

export function RoundHeader({ label, children }: { label: string; children: ReactNode }) {
  return <>
    <a className="skip" href="#ronda">Saltar a la ronda</a>
    <header>
      <div className="brand">Tlatoani <span>Arena</span>
        <svg viewBox="0 0 54 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M0 18h9v-7h8V3h20v8h8v7h9M13 18v-3h8V7h12v8h8v3" />
        </svg>
      </div>
      <span className="demo">{label}</span>
      {children}
    </header>
  </>;
}
