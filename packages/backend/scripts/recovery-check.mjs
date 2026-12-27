import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "pg";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, chmodSync, lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("clúster privado, copia y restauración por procesos independientes sin comprobante", async () => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), "arena-home-"));
  const root = join(home, ".local/share/tlatoani-labs");
  function command(ok, ...args) {
    const result = spawnSync(process.execPath,["scripts/local-db.mjs",...args], {
      env:{PATH:process.env.PATH,HOME:home},encoding:"utf8",
    });
    assert.equal(result.status,ok ? 0 : 1,args[0]+" "+result.stderr);
    if (ok) assert.match(result.stdout,/001: hidden/);
  }
  try {
    command(false,"init","../fuera");
    command(true,"init","origen");
    command(false,"init","origen");
    command(true,"check","origen");
    command(true,"backup","origen","copia");
    command(false,"backup","origen","copia");
    const dump=join(root,"copia/arena.dump");
    assert.equal(lstatSync(dump).mode & 0o777,0o600);
    assert.equal(lstatSync(join(root,"origen/data")).mode & 0o777,0o700);
    command(true,"restore","destino","copia");
    command(false,"restore","origen","copia");
    command(true,"check","destino");
    // Copia de prueba estructuralmente válida con el cierre todavía en el futuro.
    // El destino ya verificado pertenece solo a este HOME temporal.
    const data=join(root,"destino/data");
    const host=mkdtempSync("/tmp/arena-");
    const pg=(bin,args)=>execFileSync(bin,args,{env:{PATH:process.env.PATH},stdio:"pipe"});
    const db=new Client({host,port:55432,user:"postgres",database:"postgres",ssl:false});
    pg("pg_ctl",["-D",data,"-l",join(home,"pg.log"),"-o","-h '' -k "+host+" -p 55432","-w","start"]);
    try {
      await db.connect();
      await db.query("UPDATE reader_fixture SET locks_at=now()+interval '1 day' WHERE revision=2");
      const { rows } = await db.query("SELECT closed,bps FROM round_reader WHERE code='local'");
      assert.deepEqual(rows,[{closed:false,bps:null}]);
      pg("pg_dump",["-h",host,"-p","55432","-U","postgres","-d","postgres","-Fc","-f",dump]);
    } finally {
      await db.end();
      pg("pg_ctl",["-D",data,"-m","fast","-w","stop"]);
      rmSync(host,{recursive:true});
    }
    const meta=join(root,"copia/backup.json");
    const manifest=JSON.parse(readFileSync(meta,"utf8"));
    manifest.sha256=createHash("sha256").update(readFileSync(dump)).digest("hex");
    writeFileSync(meta,JSON.stringify(manifest));
    command(false,"restore","futuro","copia");
    assert.ok(existsSync(join(root,"futuro/data/PG_VERSION")));
    assert.ok(!existsSync(join(root,"futuro/cluster.json")));
    command(false,"preview","futuro");
    chmodSync(dump,0o644);
    command(false,"restore","inseguro","copia");
    assert.ok(!existsSync(join(root,"inseguro")));
    chmodSync(dump,0o600);
    writeFileSync(dump,"corrupto");
    command(false,"restore","invalido","copia");
    assert.ok(!existsSync(join(root,"invalido")));
    command(true,"check","origen");
  } finally {
    rmSync(home,{recursive:true,force:true});
  }
});
