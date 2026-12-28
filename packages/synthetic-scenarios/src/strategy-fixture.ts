import { computeConfigHash } from "@tlatoani/protocol-types";
import type { Assignment } from "@tlatoani/agent-runtime";
import { example } from "./fixture.ts";

// Identidades ficticias exclusivas de este ejemplo local.
function assignment(model_id: "ocelote_v1" | "quetzal_v1", id: string, versionId: string): Assignment {
  const config = {
    template: "deterministic_v1", model_id, tools: [], max_llm_calls_per_prediction: 0,
  } satisfies Assignment["version"]["config"];
  return {
    agent: { id, status: "active", current_version: 1 },
    version: {
      id: versionId, agent_id: id, version: 1, created_at: example.opens_at,
      config, config_hash: computeConfigHash(config),
    },
    revision: 1,
  };
}

export const ocelote = assignment("ocelote_v1",
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1");
export const quetzal = assignment("quetzal_v1",
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2");
