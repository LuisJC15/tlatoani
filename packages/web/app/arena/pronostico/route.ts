import type { NextRequest } from "next/server";
import { submit } from "../request";

export function POST(request: NextRequest) {
  return submit(request, "prediction");
}
