import type { TokaAPI } from "../types.js";
import { createFsAPI } from "./fs.js";
import { createExecAPI } from "./exec.js";
import { createNetAPI } from "./net.js";
import { createMemoryAPI } from "./memory.js";
import { createToolsAPI } from "./tools.js";
import { createNotesAPI } from "./notes.js";
import { createProjectAPI } from "./project.js";
import { ApproveHandlerRef } from "./approve.js";
import { createFeedbackAPI } from "./feedback.js";
import { createSelfAPI } from "./self.js";
import { createPersonaAPI } from "./persona.js";
import { createScratchAPI } from "./scratch.js";
import { createAuditAPI } from "./audit.js";
import { createSessionAPI } from "./session.js";
import { getAPIReference } from "./discover.js";
import { ToolRegistry } from "../toolbox/registry.js";
import type { PersonaManager } from "../core/personas.js";
import type { AuditLog } from "../core/audit.js";
import { join } from "node:path";

export const TOKA_VERSION = "0.0.6";

export function createTokaAPI(deps: {
  cwd: string;
  storePath: string;
  registry: ToolRegistry;
  personas: PersonaManager;
  sessionId: string;
  dataDir: string;
  approveRef: ApproveHandlerRef;
  audit: AuditLog;
  getPromptSource: () => string;
}): TokaAPI {
  let tokaAPI: TokaAPI;

  const scratchRoot = join(deps.dataDir, "scratch", deps.sessionId);
  const startedAt = Date.now();

  const api: TokaAPI = {
    fs: createFsAPI(deps.cwd),
    exec: createExecAPI(deps.cwd),
    net: createNetAPI(),
    memory: createMemoryAPI(deps.storePath),
    tools: createToolsAPI(deps.registry, () => tokaAPI),
    notes: createNotesAPI(deps.storePath, deps.sessionId),
    project: createProjectAPI(deps.cwd),
    feedback: createFeedbackAPI(deps.storePath, deps.sessionId),
    self: createSelfAPI(deps.personas, deps.sessionId),
    persona: createPersonaAPI(deps.personas),
    scratch: createScratchAPI(scratchRoot),
    audit: createAuditAPI(deps.audit),
    session: createSessionAPI({
      sessionId: deps.sessionId,
      startedAt,
      tokaVersion: TOKA_VERSION,
      personas: deps.personas,
      getPromptSource: deps.getPromptSource,
      storePath: deps.storePath,
      audit: deps.audit,
    }),
    approve: (message, opts) => deps.approveRef.call(message, opts),
    discover: () => getAPIReference(),
  };

  tokaAPI = api;
  return api;
}
