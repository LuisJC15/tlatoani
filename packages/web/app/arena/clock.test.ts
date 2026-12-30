import { it, expect } from "vitest";
import { countdown } from "./clock";

it.each([
  [180000,0,"03:00"],[61000,999,"01:01"],[61000,1000,"01:00"],
  [1501,1500,"00:01"],[1501,1501,"00:00"],[1501,99000,"00:00"],
  [17200,-1000,"00:18"],
] as const)("tiempo del servidor %i ms tras %i ms", (remaining,elapsed,label)=>{
  expect(countdown(remaining,elapsed).label).toBe(label);
});
