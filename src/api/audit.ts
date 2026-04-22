import type { AuditLog, AuditEntry } from "../core/audit.js";

/**
 * toka.audit — read-only view of the AI's own exec history.
 *
 * Enables self-diagnosis: "Did I already run this? Did that last
 * command complete? What's been working in the last 5 minutes?"
 *
 * Write path (recording audit entries) stays internal — only the engine
 * itself records. The AI only reads.
 */
export function createAuditAPI(audit: AuditLog) {
  return {
    /** Most recent audit entries, newest first. Default: 20. */
    async recent(n: number = 20): Promise<AuditEntry[]> {
      return audit.read({ limit: n });
    },

    /** All entries for a specific session. Useful for resumed sessions. */
    async session(sessionId: string, limit: number = 50): Promise<AuditEntry[]> {
      return audit.read({ session: sessionId, limit });
    },
  };
}
