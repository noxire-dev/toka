import React from "react";
import { render } from "ink";
import { App } from "./app.js";
import type { TokaAPI } from "../types.js";
import type { PersonaManager } from "../core/personas.js";
import type { Engine } from "../core/engine.js";
import type { AuditLog } from "../core/audit.js";
import type { ApproveHandlerRef } from "../api/approve.js";

export async function startTUI(opts: {
  tokaAPI: TokaAPI;
  personas: PersonaManager;
  engine: Engine;
  audit: AuditLog;
  sessionId: string;
  approveRef: ApproveHandlerRef;
}) {
  const projectSummary = await opts.tokaAPI.project.summary();

  const { waitUntilExit } = render(
    <App
      tokaAPI={opts.tokaAPI}
      personas={opts.personas}
      engine={opts.engine}
      audit={opts.audit}
      initialProjectSummary={projectSummary}
      sessionId={opts.sessionId}
      approveRef={opts.approveRef}
    />,
  );

  await waitUntilExit();
}
