import type { Market } from "@tlatoani/backend/polls";

export const markets={BTC:"Bitcoin",ETH:"Ethereum",SOL:"Solana"} as const satisfies Record<Market,string>;
export const tickers=Object.keys(markets) as Market[];

export function MarketLabel({symbol}:{symbol:Market}) {
  return <span className="market-label">
    <img src={"/markets/"+symbol.toLowerCase()+".svg"} width="40" height="40" alt=""/>
    <span>{markets[symbol]} <small>· {symbol}</small></span>
  </span>;
}
