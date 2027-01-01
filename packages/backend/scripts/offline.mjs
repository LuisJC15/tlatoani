// Exclusivo del proceso test:agents. Incluso si se omite el doble RPC, no hay salida TCP.
import { Socket } from "node:net";

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const arg = Array.isArray(args[0]) ? args[0][0] : args[0];
  const path = typeof arg === "string" ? arg : arg?.path;
  if (typeof path !== "string" || !/^\/tmp\/arena-pair-[\w-]+\/\.s\.PGSQL\.55432$/.test(path)) {
    throw new Error("El laboratorio solo admite el socket privado de PostgreSQL");
  }
  return connect.apply(this, args);
};
globalThis.fetch = async () => { throw new Error("RPC externo deshabilitado"); };
