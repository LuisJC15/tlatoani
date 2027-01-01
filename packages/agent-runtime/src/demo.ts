import { canonicalize } from "@tlatoani/protocol-types";
import { runSyntheticForecast } from "@tlatoani/agent-runtime";
import { assignment, snapshot } from "./fixture.ts";

console.log(canonicalize(runSyntheticForecast(snapshot, assignment)));
