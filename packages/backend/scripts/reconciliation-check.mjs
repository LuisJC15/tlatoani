import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

test("conciliación por ronda, reinicio, deduplicación y revocación sin red",()=>{
  const home=mkdtempSync(join(realpathSync(tmpdir()),"arena-sync-"));
  const proof=process.env.ARENA_ROUND_PROOF;
  function command(args,mode,ok=true) {
    const env={HOME:home,PATH:process.env.PATH};
    if (args[0]==="init" && proof) env.ARENA_ROUND_PROOF=proof;
    const flags=[];
    if (args[0]==="refresh") {
      flags.push("--import","./scripts/replay-history.mjs");
      env.TEST_RPC=mode;
    }
    const result=spawnSync(process.execPath,[...flags,"scripts/local-db.mjs",...args],{env,encoding:"utf8"});
    assert.equal(result.status,ok?0:1,result.stdout+result.stderr);
    return result.stdout;
  }
  const check = visible => assert.match(command(["check","reader"]),
    visible && proof ? /001: revealed/ : /001: hidden/);
  try {
    command(["init","origin"]);
    command(["backup","origin","copy"]);
    command(["sync-init","reader","copy"]);
    check(false);
    const refresh=["refresh","reader"];
    command(refresh,"valid");
    check(true);
    command(refresh,"valid");
    check(true);
    for (const failure of ["pending","cross"]) {
      assert.match(command(refresh,failure,false),/Finalizadas 002/);
      check(false);
      command(refresh,"retry");
      check(true);
    }
    for (const failure of ["offline","unknown"]) {
      command(refresh,failure,false);
      check(false);
      command(refresh,"valid");
      check(true);
    }
    command(["check","origin"]);
  } finally {
    rmSync(home,{recursive:true,force:true});
  }
});
