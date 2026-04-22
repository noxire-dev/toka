#!/usr/bin/env node
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import { ToolRegistry } from "./toolbox/registry.js";
import { createTokaAPI } from "./api/index.js";
import { Engine } from "./core/engine.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { createSessionId } from "./core/session.js";
import { createAuditLog } from "./core/audit.js";
import { Guardrails } from "./core/guardrails.js";
import { PersonaManager } from "./core/personas.js";
import {
  ApproveHandlerRef,
  autoApproveHandler,
  cliApproveHandler,
} from "./api/approve.js";
import { startTUI } from "./tui/index.js";
import {
  parseCLI,
  HELP,
  dumpTools,
  dumpNotes,
  dumpSelf,
  dumpAudit,
  dumpFeedback,
  dumpPersonas,
  wipeData,
  runHeadless,
} from "./cli.js";
import type { EngineEvent } from "./types.js";

// ─── Event display for interactive mode ───
function interactiveEvent(event: EngineEvent) {
  switch (event.type) {
    case "tool_called":
      console.log(`\x1b[33m›  ${event.args.code}\x1b[0m`);
      break;
    case "tool_result": {
      const preview = JSON.stringify(event.result)?.slice(0, 200);
      console.log(`\x1b[32m‹  ${preview}\x1b[0m`);
      break;
    }
    case "error":
      console.log(`\x1b[31m✗  ${event.message}\x1b[0m`);
      break;
    case "thinking": {
      const firstLine = event.content.split("\n")[0]?.slice(0, 120);
      if (firstLine) console.log(`\x1b[90m   ${firstLine}\x1b[0m`);
      break;
    }
  }
}

// ─── Silent event handler for headless JSON mode ───
function silentEvent(_event: EngineEvent) {}

// ─── Setup ───
async function setup(opts: { autoApprove?: boolean; forcePersona?: string } = {}) {
  const cwd = process.cwd();
  const dataDir = resolve(cwd, ".toka");
  const stashDir = resolve(dataDir, "stash");
  const storeDir = resolve(dataDir, "store");

  await mkdir(stashDir, { recursive: true });
  await mkdir(storeDir, { recursive: true });

  const sessionId = createSessionId();

  const personas = new PersonaManager(dataDir);
  await personas.init();

  if (opts.forcePersona) {
    await personas.override(opts.forcePersona);
  }

  const registry = new ToolRegistry(stashDir);
  await registry.init();

  // approve strategy is pluggable. TUI swaps this at render time.
  const approveRef = new ApproveHandlerRef(
    opts.autoApprove ? autoApproveHandler : cliApproveHandler,
  );

  const audit = createAuditLog(storeDir, sessionId);

  // prompt source is bound later once the engine exists
  let getPromptSource = () => SYSTEM_PROMPT;

  const tokaAPI = createTokaAPI({
    cwd,
    storePath: storeDir,
    registry,
    personas,
    sessionId,
    dataDir,
    approveRef,
    audit,
    getPromptSource: () => getPromptSource(),
  });

  const guardrails = new Guardrails(dataDir);
  await guardrails.init();

  return {
    cwd,
    dataDir,
    storeDir,
    sessionId,
    registry,
    tokaAPI,
    audit,
    guardrails,
    personas,
    approveRef,
    bindPromptSource: (fn: () => string) => {
      getPromptSource = fn;
    },
  };
}

// ─── Main ───
async function main() {
  const args = parseCLI(process.argv.slice(2));

  if (args.help) {
    console.log(HELP);
    return;
  }

  const ctx = await setup({
    autoApprove: args.yes,
    forcePersona: args.persona,
  });

  // ─── Persona management (no engine needed) ───
  if (args.personas) return dumpPersonas(ctx.personas, args.json);
  if (args.createPersona) {
    const r = await ctx.personas.create(args.createPersona);
    console.log(
      r
        ? `\x1b[32mcreated persona: ${args.createPersona}\x1b[0m`
        : `\x1b[33mpersona "${args.createPersona}" already exists\x1b[0m`,
    );
    return;
  }
  if (args.deletePersona) {
    await ctx.personas.delete(args.deletePersona);
    console.log(`\x1b[32mdeleted persona: ${args.deletePersona}\x1b[0m`);
    return;
  }
  if (args.switchPersona) {
    await ctx.personas.switch(args.switchPersona);
    console.log(`\x1b[32mactive persona: ${args.switchPersona}\x1b[0m`);
    return;
  }

  // ─── Inspection commands ───
  if (args.tools) return dumpTools(ctx.tokaAPI, args.json);
  if (args.notes) return dumpNotes(ctx.tokaAPI, args.json, args.limit);
  if (args.self) return dumpSelf(ctx.tokaAPI, args.json);
  if (args.audit) return dumpAudit(ctx.audit, args.json, args.limit);
  if (args.feedback) return dumpFeedback(ctx.tokaAPI, args.json, args.limit);
  if (args.wipe) return wipeData(ctx.dataDir, args.yes);

  // ─── Build engine ───
  const onEvent = args.json ? silentEvent : interactiveEvent;
  const engine = new Engine({
    tokaAPI: ctx.tokaAPI,
    audit: ctx.audit,
    guardrails: ctx.guardrails,
    systemPrompt: SYSTEM_PROMPT,
    onEvent,
    resumeSessionId: args.session,
    autoApprove: args.yes,
  });

  // bind the engine's prompt source to the API so session.info() reflects reality
  ctx.bindPromptSource(() => engine.getPromptSource());

  // ─── Headless mode ───
  if (args.prompt) {
    return runHeadless(engine, args.prompt, { json: args.json, onEvent });
  }

  // ─── Interactive TUI ───
  await startTUI({
    tokaAPI: ctx.tokaAPI,
    personas: ctx.personas,
    engine,
    audit: ctx.audit,
    sessionId: ctx.sessionId,
    approveRef: ctx.approveRef,
  });
}

main().catch((err) => {
  console.error(`\x1b[31mfatal: ${err.message ?? err}\x1b[0m`);
  process.exit(1);
});
