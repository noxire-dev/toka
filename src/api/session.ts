import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PersonaManager } from "../core/personas.js";
import type { AuditLog } from "../core/audit.js";
import type { Note } from "../types.js";

export interface SessionInfo {
  sessionId: string;
  startedAt: number;
  tokaVersion: string;
  personaActive: string;
  promptHash: string;
}

export interface SessionRecord {
  sessionId: string;
  startedAt: number;
  endedAt: number | null;
  personaActive: string;
  promptHash: string;
  tokaVersion: string;
  endedCleanly: boolean;
}

export interface PreviousSessionSummary {
  sessionId: string;
  startedAt: number;
  endedAt: number | null;
  personaActive: string;
  promptHash: string;
  endedCleanly: boolean;
  tokaVersion: string;
  toolsRun: Array<{ name: string; count: number }>;
  notesAdded: number;
  execCalls: number;
  durationMs: number | null;
  /** Drift info relative to current session */
  promptHashChangedSinceLast?: boolean;
}

/**
 * toka.session — runtime introspection + cross-session continuity.
 */
export function createSessionAPI(deps: {
  sessionId: string;
  startedAt: number;
  tokaVersion: string;
  personas: PersonaManager;
  getPromptSource: () => string;
  storePath: string;
  audit: AuditLog;
}) {
  const sessionsDir = join(deps.storePath, "sessions");
  const currentRecordPath = join(sessionsDir, `${deps.sessionId}.json`);
  let recorded = false;

  // Cached at start + refreshed per info() call. Safe to read from exit handler.
  let cachedPersona = deps.personas.activeName();
  let cachedPromptHash = "";

  function hashPrompt(): string {
    try {
      const src = deps.getPromptSource();
      return createHash("sha256").update(src).digest("hex").slice(0, 12);
    } catch {
      return cachedPromptHash || "unknown";
    }
  }

  function refreshCache(): void {
    cachedPersona = deps.personas.activeName();
    cachedPromptHash = hashPrompt();
  }

  async function recordStart(): Promise<void> {
    if (recorded) return;
    recorded = true;
    await mkdir(sessionsDir, { recursive: true });
    refreshCache();
    const rec: SessionRecord = {
      sessionId: deps.sessionId,
      startedAt: deps.startedAt,
      endedAt: null,
      personaActive: cachedPersona,
      promptHash: cachedPromptHash,
      tokaVersion: deps.tokaVersion,
      endedCleanly: false,
    };
    await writeFile(currentRecordPath, JSON.stringify(rec, null, 2));
  }

  // Sync write using cached values only — safe to call from exit handler
  // even if engine/persona internals are mid-teardown.
  function recordEndSync(): void {
    try {
      const rec: SessionRecord = {
        sessionId: deps.sessionId,
        startedAt: deps.startedAt,
        endedAt: Date.now(),
        personaActive: cachedPersona,
        promptHash: cachedPromptHash,
        tokaVersion: deps.tokaVersion,
        endedCleanly: true,
      };
      writeFileSync(currentRecordPath, JSON.stringify(rec, null, 2));
    } catch {
      // best-effort — nothing to do if disk is gone
    }
  }

  // Single exit handler, uses cached values only.
  process.once("exit", recordEndSync);

  // Kick off the start record (fire-and-forget; errors are non-fatal)
  recordStart().catch(() => {});

  async function loadRecord(path: string): Promise<SessionRecord | null> {
    try {
      return JSON.parse(await readFile(path, "utf-8")) as SessionRecord;
    } catch {
      return null;
    }
  }

  return {
    info(): SessionInfo {
      // refresh cache on every info() call — this is what the AI reads
      // right before critical operations, so it's a natural sync point
      refreshCache();
      return {
        sessionId: deps.sessionId,
        startedAt: deps.startedAt,
        tokaVersion: deps.tokaVersion,
        personaActive: cachedPersona,
        promptHash: cachedPromptHash,
      };
    },

    /**
     * Get metadata + summary for the most recent non-current session.
     *
     * Answers: "am I continuing something or starting fresh?"
     * Includes tools run, notes added, and whether promptHash has drifted.
     */
    async previous(): Promise<PreviousSessionSummary | null> {
      // list session records
      let files: string[];
      try {
        files = await readdir(sessionsDir);
      } catch {
        return null;
      }

      const records: SessionRecord[] = [];
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        const rec = await loadRecord(join(sessionsDir, f));
        if (rec && rec.sessionId !== deps.sessionId) records.push(rec);
      }

      if (records.length === 0) return null;

      // most recent by startedAt
      records.sort((a, b) => b.startedAt - a.startedAt);
      const prev = records[0];

      // compute tools run + exec count from audit for that session
      const auditEntries = await deps.audit.read({
        session: prev.sessionId,
        limit: 10_000,
      });
      const execCalls = auditEntries.length;
      const durationMs =
        prev.endedAt !== null ? prev.endedAt - prev.startedAt : null;

      // rough tools-run extraction: scan code for toka.tools.run("name"
      const toolCounts = new Map<string, number>();
      for (const entry of auditEntries) {
        const matches = entry.code.matchAll(
          /toka\.tools\.run\s*\(\s*["'`]([^"'`]+)["'`]/g,
        );
        for (const m of matches) {
          const name = m[1];
          toolCounts.set(name, (toolCounts.get(name) ?? 0) + 1);
        }
      }
      const toolsRun = [...toolCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);

      // count notes added in that session (from the shared notes.json)
      let notesAdded = 0;
      try {
        const notesPath = join(deps.storePath, "notes.json");
        const notes = JSON.parse(
          await readFile(notesPath, "utf-8"),
        ) as Note[];
        notesAdded = notes.filter((n) => n.session === prev.sessionId).length;
      } catch {
        // notes.json may not exist
      }

      return {
        sessionId: prev.sessionId,
        startedAt: prev.startedAt,
        endedAt: prev.endedAt,
        personaActive: prev.personaActive,
        promptHash: prev.promptHash,
        endedCleanly: prev.endedCleanly,
        tokaVersion: prev.tokaVersion,
        toolsRun,
        notesAdded,
        execCalls,
        durationMs,
        promptHashChangedSinceLast: prev.promptHash !== hashPrompt(),
      };
    },
  };
}
