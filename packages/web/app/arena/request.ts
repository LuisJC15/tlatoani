import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { predict, session, vote } from "@tlatoani/backend/polls";

export const cookieName="arena_demo";
function reply(status:number, result:string) {
  return NextResponse.json({result},{status,headers:{"Cache-Control":"private, no-store"}});
}

// Este laboratorio solo escucha en el origen local fijo. No derivar confianza de X-Forwarded-*.
export async function submit(req:NextRequest, action:"session"|"vote"|"prediction") {
  const h=req.headers;
  if (h.get("host")!=="127.0.0.1:3131" || h.get("origin")!=="http://127.0.0.1:3131" ||
      h.get("x-arena")!=="demo" || (h.has("sec-fetch-site") && h.get("sec-fetch-site")!=="same-origin"))
    return reply(403,"forbidden");
  if (req.nextUrl.search || h.has("transfer-encoding") || (h.get("content-length")??"0")!=="0")
    return reply(400,"invalid");
  const token=req.cookies.get(cookieName)?.value;
  try {
    if (action==="session") {
      const {status,cookie}=await session(token);
      if (status==="limited") return reply(429,status);
      const res=reply(200,"ready");
      if (cookie) res.cookies.set(cookieName,cookie,{
        httpOnly:true,sameSite:"strict",path:"/arena",secure:req.nextUrl.protocol==="https:",
      });
      return res;
    }
    if (h.has(action==="vote" ? "x-direction" : "x-agent")) return reply(400,"invalid");
    const status=action==="vote"
      ? await vote(token,h.get("x-market"),h.get("x-round"),h.get("x-agent"))
      : await predict(token,h.get("x-market"),h.get("x-round"),h.get("x-direction"));
    switch(status) {
      case "saved": case "existing": return reply(200,status);
      case "conflict": case "closed": return reply(409,status);
      case "expired": return reply(401,status);
      case "limited": return reply(429,status);
      case "invalid": return reply(400,status);
    }
  } catch { /* La respuesta pública nunca incluye errores SQL. */ }
  return reply(503,"unavailable");
}
