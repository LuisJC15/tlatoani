const percent = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });

// Solo se monta con un pronóstico publicado. Calcular en puntos básicos evita
// redondear el porcentaje antes de obtener su complemento.
export function Probabilities({ bps, simulation=false }: { bps: number; simulation?: boolean }) {
  return <div className="probabilities">
    <div>
      <span>{simulation ? "Sí · Sube" : "Probabilidad de «sí»"}</span>
      <strong>{percent.format(bps / 100)}<span> %</span></strong>
    </div>
    <div>
      <span>{simulation ? "No · No sube" : "Probabilidad de «no»"}</span>
      <b>{percent.format((10000 - bps) / 100)}<span> %</span></b>
    </div>
  </div>;
}
