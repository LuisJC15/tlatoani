import { SeasonScreen } from "./screen";

export const dynamic = "force-dynamic";
export const metadata = {title:"Temporada · Simulación · Tlatoani Arena",
  description:"Resultados de una temporada sintética de Ocelote y Quetzal."};

export default async function SeasonPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  return <SeasonScreen params={await searchParams}/>;
}
