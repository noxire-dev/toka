import { parseArgs } from "node:util";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import type { TokaAPI, EngineEvent } from "./types.js";
import type { AuditLog } from "./core/audit.js";
import type { Engine } from "./core/engine.js";
import type { PersonaManager } from "./core/personas.js";

const HELP = `toka — AI sandbox that writes its own tools

Usage:
  toka                              Start interactive REPL
  toka -p "<prompt>"                One-shot prompt (headless)
  toka -p "<prompt>" --yes          Auto-approve everything
  toka -p "<prompt>" --json         Output result as JSON

Inspection commands:
  toka --tools                      List stashed tools
  toka --notes                      Show notes
  toka --self                       Show self.md
  toka --audit [--limit N]          Show recent audit log entries
  toka --feedback                   Show feedback inbox
  toka --sessions                   List past sessions

Session:
  toka -p "..." --session <id>      Resume a specific session

Personas:
  toka --personas                   List all personas (active marked)
  toka --persona <name>             Use a specific persona for this run
  toka --create-persona <name>      Create a new persona
  toka --delete-persona <name>      Delete a persona
  toka --switch-persona <name>      Change the default persona

Dangerous:
  toka --wipe                       Delete .toka/ (with confirmation)

Flags:
  -p, --prompt <text>               Prompt to run
  --yes                             Auto-approve (skip human gates)
  --json                            JSON output mode
  --session <id>                    Resume session by ID
  --limit <n>                       Limit items shown (default 20)
  -h, --help                        Show this help
`;

export interface CLIArgs {
  prompt?: string;
  yes: boolean;
  json: boolean;
  session?: string;
  limit: number;
  // persona controls
  persona?: string;
  personas: boolean;
  createPersona?: string;
  deletePersona?: string;
  switchPersona?: string;
  // modes
  help: boolean;
  tools: boolean;
  notes: boolean;
  self: boolean;
  audit: boolean;
  feedback: boolean;
  sessions: boolean;
  wipe: boolean;
}

export function parseCLI(argv: string[]): CLIArgs {
  const { values } = parseArgs({
    args: argv,
    options: {
      prompt: { type: "string", short: "p" },
      yes: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      session: { type: "string" },
      limit: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
      tools: { type: "boolean", default: false },
      notes: { type: "boolean", default: false },
      self: { type: "boolean", default: false },
      audit: { type: "boolean", default: false },
      feedback: { type: "boolean", default: false },
      sessions: { type: "boolean", default: false },
      wipe: { type: "boolean", default: false },
      persona: { type: "string" },
      personas: { type: "boolean", default: false },
      "create-persona": { type: "string" },
      "delete-persona": { type: "string" },
      "switch-persona": { type: "string" },
    },
    allowPositionals: true,
    strict: false,
  });

  return {
    prompt: values.prompt as string | undefined,
    yes: Boolean(values.yes),
    json: Boolean(values.json),
    session: values.session as string | undefined,
    limit: values.limit ? parseInt(values.limit as string, 10) : 20,
    help: Boolean(values.help),
    tools: Boolean(values.tools),
    notes: Boolean(values.notes),
    self: Boolean(values.self),
    audit: Boolean(values.audit),
    feedback: Boolean(values.feedback),
    sessions: Boolean(values.sessions),
    wipe: Boolean(values.wipe),
    persona: values.persona as string | undefined,
    personas: Boolean(values.personas),
    createPersona: values["create-persona"] as string | undefined,
    deletePersona: values["delete-persona"] as string | undefined,
    switchPersona: values["switch-persona"] as string | undefined,
  };
}

// ─── Inspection commands ───

export async function dumpTools(tokaAPI: TokaAPI, json: boolean) {
  const tools = await tokaAPI.tools.list();
  if (json) {
    console.log(JSON.stringify(tools, null, 2));
    return;
  }
  if (tools.length === 0) {
    console.log("(no tools stashed)");
    return;
  }
  console.log(`\x1b[1m${tools.length} tool${tools.length > 1 ? "s" : ""}\x1b[0m`);
  for (const t of tools) {
    const marker = t.stashed ? "📌" : "  ";
    console.log(`${marker} \x1b[1m${t.name}\x1b[0m`);
    console.log(`   \x1b[90m${t.description}\x1b[0m`);
  }
}

export async function dumpNotes(
  tokaAPI: TokaAPI,
  json: boolean,
  limit: number,
) {
  const notes = await tokaAPI.notes.list({ limit });
  if (json) {
    console.log(JSON.stringify(notes, null, 2));
    return;
  }
  if (notes.length === 0) {
    console.log("(no notes)");
    return;
  }
  console.log(`\x1b[1m${notes.length} note${notes.length > 1 ? "s" : ""}\x1b[0m`);
  for (const n of notes) {
    const date = new Date(n.timestamp).toISOString().slice(0, 16);
    const tags = n.tags.length > 0 ? ` [${n.tags.join(",")}]` : "";
    console.log(`\x1b[90m${date}${tags}\x1b[0m ${n.content}`);
  }
}

export async function dumpSelf(tokaAPI: TokaAPI, json: boolean) {
  const content = await tokaAPI.self.read();
  if (json) {
    console.log(JSON.stringify({ self: content }, null, 2));
    return;
  }
  if (!content.trim()) {
    console.log("(self.md is empty)");
    return;
  }
  console.log(content);
}

export async function dumpAudit(
  audit: AuditLog,
  json: boolean,
  limit: number,
) {
  const entries = await audit.read({ limit });
  if (json) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }
  if (entries.length === 0) {
    console.log("(no audit entries)");
    return;
  }
  console.log(`\x1b[1m${entries.length} audit entr${entries.length > 1 ? "ies" : "y"}\x1b[0m`);
  for (const e of entries) {
    const date = new Date(e.timestamp).toISOString().slice(0, 16);
    const status = e.success ? "\x1b[32m✓\x1b[0m" : "\x1b[31m✗\x1b[0m";
    const codePreview = e.code.slice(0, 80).replace(/\n/g, " ");
    console.log(`${status} \x1b[90m${date} ${e.durationMs}ms\x1b[0m ${codePreview}`);
  }
}

export async function dumpFeedback(
  tokaAPI: TokaAPI,
  json: boolean,
  limit: number,
) {
  const entries = await tokaAPI.feedback.list({ limit });
  if (json) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }
  if (entries.length === 0) {
    console.log("(no feedback)");
    return;
  }
  console.log(`\x1b[1m${entries.length} feedback entr${entries.length > 1 ? "ies" : "y"}\x1b[0m`);
  for (const e of entries) {
    const date = new Date(e.timestamp).toISOString().slice(0, 16);
    const tags = e.tags.length > 0 ? ` [${e.tags.join(",")}]` : "";
    console.log(`\x1b[90m${date}${tags}\x1b[0m ${e.content}`);
  }
}

export async function dumpPersonas(personas: PersonaManager, json: boolean) {
  const all = await personas.list();
  if (json) {
    console.log(JSON.stringify(all, null, 2));
    return;
  }
  if (all.length === 0) {
    console.log("(no personas)");
    return;
  }
  console.log(`\x1b[1m${all.length} persona${all.length > 1 ? "s" : ""}\x1b[0m`);
  for (const p of all) {
    const marker = p.active ? "\x1b[32m●\x1b[0m" : "○";
    const lastActive = p.lastActiveAt
      ? new Date(p.lastActiveAt).toISOString().slice(0, 10)
      : "never";
    const hasIdentity = p.selfBytes > 0 ? `${p.selfBytes}B self.md` : "blank";
    console.log(`${marker} \x1b[1m${p.name}\x1b[0m \x1b[90m· ${hasIdentity} · last active ${lastActive}\x1b[0m`);
  }
}

export async function wipeData(dataDir: string, yes: boolean): Promise<void> {
  if (!yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(
      `\x1b[31mThis will delete ALL Toka data in ${dataDir}. Type "wipe" to confirm: \x1b[0m`,
    );
    rl.close();
    if (answer.trim() !== "wipe") {
      console.log("Aborted.");
      return;
    }
  }
  await rm(dataDir, { recursive: true, force: true });
  console.log(`\x1b[32mDeleted ${dataDir}\x1b[0m`);
}

// ─── Headless prompt mode ───

export async function runHeadless(
  engine: Engine,
  prompt: string,
  opts: { json: boolean; onEvent: (e: EngineEvent) => void },
): Promise<void> {
  let result: string;

  try {
    result = await engine.run(prompt);
  } catch (err: any) {
    if (opts.json) {
      console.log(
        JSON.stringify({ ok: false, error: err.message ?? String(err) }),
      );
    } else {
      console.error(`\x1b[31merror: ${err.message ?? err}\x1b[0m`);
    }
    process.exit(1);
  }

  if (opts.json) {
    console.log(
      JSON.stringify({
        ok: true,
        result,
        sessionId: engine.getSessionId(),
      }),
    );
  } else {
    console.log(result);
  }
}

export { HELP };
