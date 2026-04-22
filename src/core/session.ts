import { randomBytes } from "node:crypto";

/**
 * Generate a unique session ID for this Toka run.
 * Format: "s_{timestamp}_{random}" — sortable, unique, human-readable.
 */
export function createSessionId(): string {
  const timestamp = Date.now().toString(36);
  const random = randomBytes(3).toString("hex");
  return `s_${timestamp}_${random}`;
}
