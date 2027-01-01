import { SeasonScreen } from "../screen";

export const dynamic = "force-dynamic";
export const metadata = {title:"Registro del mercado · Simulación · Tlatoani Arena"};

export default async function MarketPage({params,searchParams}:{
  params:Promise<{mercado:string}>;
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  return <SeasonScreen slug={(await params).mercado} params={await searchParams}/>;
}
