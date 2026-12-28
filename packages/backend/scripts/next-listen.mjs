// Precarga exclusiva del hijo de Next. El canal IPC pertenece a este proceso.
import { tracingChannel } from "node:diagnostics_channel";
import { Server } from "node:http";

tracingChannel("net.server.listen").asyncStart.subscribe(({server})=>{
  if (!(server instanceof Server)) return;
  server.once("listening",()=>{
    const address=server.address();
    if (address?.address==="127.0.0.1") process.send({arenaPort:address.port});
  });
});
