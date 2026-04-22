import { appendFile, readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export interface FeedbackEntry {
  id: string;
  timestamp: number;
  session: string;
  content: string;
  tags: string[];
}

/**
 * toka.feedback — dev-facing inbox.
 *
 * The AI dumps observations here during use: friction points,
 * feature requests, bugs it hits. The dev reads this when they
 * want signal about how to improve the harness.
 *
 * Stored append-only in .toka/feedback.jsonl.
 */
export function createFeedbackAPI(storePath: string, sessionId: string) {
  const file = join(storePath, "feedback.jsonl");

  return {
    /**
     * Send feedback to the dev. Use this when you notice friction
     * or have a wish for how the harness could work better.
     *
     * Suggested tags: "bug", "feature", "friction", "praise", "idea"
     */
    async send(
      content: string,
      tags: string[] = [],
    ): Promise<{ id: string; sent: true }> {
      await mkdir(storePath, { recursive: true });
      const id = `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const entry: FeedbackEntry = {
        id,
        timestamp: Date.now(),
        session: sessionId,
        content,
        tags,
      };
      await appendFile(file, JSON.stringify(entry) + "\n", "utf-8");
      return { id, sent: true };
    },

    /**
     * Read past feedback. Useful for seeing what prior sessions
     * have already flagged — don't duplicate your own complaints.
     */
    async list(opts?: { tag?: string; limit?: number }): Promise<FeedbackEntry[]> {
      let content: string;
      try {
        content = await readFile(file, "utf-8");
      } catch {
        return [];
      }

      const entries: FeedbackEntry[] = content
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => {
          try {
            return JSON.parse(line) as FeedbackEntry;
          } catch {
            return null;
          }
        })
        .filter((e): e is FeedbackEntry => e !== null);

      let filtered = entries;
      if (opts?.tag) {
        const tag = opts.tag.toLowerCase();
        filtered = filtered.filter((e) =>
          e.tags.some((t) => t.toLowerCase() === tag),
        );
      }

      // newest first
      filtered.sort((a, b) => b.timestamp - a.timestamp);
      return filtered.slice(0, opts?.limit ?? 50);
    },
  };
}
