import { appendFile, readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export interface AuditEntry {
  id: string;
  timestamp: number;
  session: string;
  code: string;
  durationMs: number;
  success: boolean;
  resultPreview: string; // first 500 chars of result
  error?: string;
}

/**
 * Audit log — structured record of every toka exec call.
 *
 * Append-only JSONL in .toka/audit.jsonl.
 * Captures what code was run, how long it took, whether it succeeded,
 * and a preview of the result.
 */
export function createAuditLog(storePath: string, sessionId: string) {
  const file = join(storePath, "audit.jsonl");
  let initialized = false;

  async function ensureDir() {
    if (initialized) return;
    await mkdir(storePath, { recursive: true });
    initialized = true;
  }

  return {
    async record(entry: {
      code: string;
      durationMs: number;
      success: boolean;
      result: unknown;
      error?: string;
    }): Promise<void> {
      await ensureDir();

      const preview =
        entry.result === undefined
          ? ""
          : typeof entry.result === "string"
            ? entry.result.slice(0, 500)
            : JSON.stringify(entry.result).slice(0, 500);

      const auditEntry: AuditEntry = {
        id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        session: sessionId,
        code: entry.code,
        durationMs: entry.durationMs,
        success: entry.success,
        resultPreview: preview,
        ...(entry.error ? { error: entry.error } : {}),
      };

      await appendFile(file, JSON.stringify(auditEntry) + "\n", "utf-8");
    },

    /** Read audit history (for debugging / session replay) */
    async read(opts?: { session?: string; limit?: number }): Promise<AuditEntry[]> {
      let content: string;
      try {
        content = await readFile(file, "utf-8");
      } catch {
        return [];
      }

      const entries: AuditEntry[] = content
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => {
          try {
            return JSON.parse(line) as AuditEntry;
          } catch {
            return null;
          }
        })
        .filter((e): e is AuditEntry => e !== null);

      let filtered = entries;
      if (opts?.session) {
        filtered = filtered.filter((e) => e.session === opts.session);
      }

      filtered.sort((a, b) => b.timestamp - a.timestamp);
      return filtered.slice(0, opts?.limit ?? 100);
    },
  };
}

export type AuditLog = ReturnType<typeof createAuditLog>;
