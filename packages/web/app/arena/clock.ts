// El tiempo restante procede de la consulta SQL. Solo sirve para presentar el contador.
export function countdown(remainingMs:number, elapsedMs:number) {
  const seconds=Math.max(0,Math.ceil((remainingMs-Math.max(0,elapsedMs))/1000));
  const two=(n:number)=>String(n).padStart(2,"0");
  return {seconds,label:two(Math.floor(seconds/60))+":"+two(seconds%60)};
}
