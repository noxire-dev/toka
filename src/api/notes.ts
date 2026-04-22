import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Note, NoteRef, NoteAddOpts } from "../types.js";

/**
 * Parse a duration string like "7d", "30d", "24h", "90m" into ms.
 * Accepts numbers as-is (already ms).
 */
function parseDuration(input: string | number): number {
  if (typeof input === "number") return input;
  const match = input.match(/^(\d+)\s*(ms|s|m|h|d|w)$/i);
  if (!match) throw new Error(`Invalid duration: "${input}". Use e.g. "30d", "24h".`);
  const n = parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  const mult: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
  };
  return n * mult[unit];
}

/**
 * toka.notes — the AI's journal.
 *
 * Notes are structured metadata, not just prose:
 *   - tags for categorization
 *   - refs for anchoring to files, commits, other notes (note graph)
 *   - staleAfter for self-demoting entropy management
 *
 * Shared across sessions and personas (notes are about the project).
 */
export function createNotesAPI(storePath: string, sessionId?: string) {
  const file = join(storePath, "notes.json");
  const sid = sessionId ?? `s_${Date.now()}`;

  async function loadNotes(): Promise<Note[]> {
    try {
      const raw = JSON.parse(await readFile(file, "utf-8"));
      // migrate: old notes have no `refs` field
      return raw.map((n: any) => ({
        ...n,
        refs: n.refs ?? [],
      })) as Note[];
    } catch {
      return [];
    }
  }

  async function saveNotes(notes: Note[]): Promise<void> {
    await mkdir(storePath, { recursive: true });
    await writeFile(file, JSON.stringify(notes, null, 2), "utf-8");
  }

  function refsMatch(a: NoteRef, b: NoteRef): boolean {
    if (a.type !== b.type) return false;
    if (a.type === "file" && b.type === "file") {
      if (a.path !== b.path) return false;
      // if either specifies a line, require match; otherwise match file-level
      if (a.line !== undefined && b.line !== undefined) return a.line === b.line;
      return true;
    }
    if (a.type === "commit" && b.type === "commit") return a.sha === b.sha;
    if (a.type === "note" && b.type === "note") return a.id === b.id;
    if (a.type === "url" && b.type === "url") return a.url === b.url;
    return false;
  }

  function isStale(note: Note): boolean {
    if (!note.staleAfter) return false;
    return Date.now() - note.timestamp >= note.staleAfter;
  }

  return {
    /**
     * Leave a note. Second arg can be a tag array (legacy) or full options.
     *
     * Examples:
     *   notes.add("text", ["bug", "auth"])
     *   notes.add("text", {
     *     tags: ["decision"],
     *     refs: [{ type: "file", path: "src/auth.ts", line: 42 }],
     *     staleAfter: "30d",
     *   })
     */
    async add(
      content: string,
      tagsOrOpts?: string[] | NoteAddOpts,
    ): Promise<{ id: string; saved: true }> {
      const notes = await loadNotes();
      const id = `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      let tags: string[] = [];
      let refs: NoteRef[] = [];
      let staleAfter: number | undefined;

      if (Array.isArray(tagsOrOpts)) {
        tags = tagsOrOpts;
      } else if (tagsOrOpts) {
        tags = tagsOrOpts.tags ?? [];
        refs = tagsOrOpts.refs ?? [];
        if (tagsOrOpts.staleAfter !== undefined) {
          staleAfter = parseDuration(tagsOrOpts.staleAfter);
        }
      }

      const note: Note = {
        id,
        content,
        tags,
        refs,
        timestamp: Date.now(),
        session: sid,
        ...(staleAfter !== undefined ? { staleAfter } : {}),
      };

      notes.push(note);
      await saveNotes(notes);
      return { id, saved: true };
    },

    /**
     * List notes, newest first. Stale notes are excluded by default.
     */
    async list(opts?: {
      tag?: string;
      limit?: number;
      includeStale?: boolean;
    }): Promise<Note[]> {
      const notes = await loadNotes();
      let filtered = notes;

      if (opts?.tag) {
        const tag = opts.tag.toLowerCase();
        filtered = filtered.filter((n) =>
          n.tags.some((t) => t.toLowerCase() === tag),
        );
      }

      if (!opts?.includeStale) {
        filtered = filtered.filter((n) => !isStale(n));
      }

      filtered.sort((a, b) => b.timestamp - a.timestamp);
      return filtered.slice(0, opts?.limit ?? 20);
    },

    async search(query: string): Promise<Note[]> {
      const notes = await loadNotes();
      const q = query.toLowerCase();

      const scored = notes
        .map((n) => {
          let score = 0;
          const content = n.content.toLowerCase();
          const tags = n.tags.join(" ").toLowerCase();

          if (content.includes(q)) score += 10;
          for (const word of q.split(/\s+/)) {
            if (content.includes(word)) score += 3;
            if (tags.includes(word)) score += 5;
          }
          if (Date.now() - n.timestamp < 3600_000) score += 2;

          return { note: n, score };
        })
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score);

      return scored.map((s) => s.note);
    },

    /** Find notes referencing a file (any line or specific line). */
    async byFile(path: string): Promise<Note[]> {
      const notes = await loadNotes();
      return notes
        .filter((n) =>
          n.refs.some((r) => r.type === "file" && r.path === path),
        )
        .sort((a, b) => b.timestamp - a.timestamp);
    },

    /** Find notes with a specific ref. */
    async byRef(ref: NoteRef): Promise<Note[]> {
      const notes = await loadNotes();
      return notes
        .filter((n) => n.refs.some((r) => refsMatch(r, ref)))
        .sort((a, b) => b.timestamp - a.timestamp);
    },

    /** Find notes that reference the given note, OR that this note references. */
    async related(noteId: string): Promise<Note[]> {
      const notes = await loadNotes();
      const target = notes.find((n) => n.id === noteId);
      if (!target) return [];

      // notes that point TO this note
      const inbound = notes.filter((n) =>
        n.refs.some((r) => r.type === "note" && r.id === noteId),
      );

      // notes this note points AT
      const outboundIds = new Set(
        target.refs.filter((r) => r.type === "note").map((r) => (r as any).id),
      );
      const outbound = notes.filter((n) => outboundIds.has(n.id));

      // dedupe
      const byId = new Map<string, Note>();
      for (const n of [...inbound, ...outbound]) byId.set(n.id, n);
      return [...byId.values()].sort((a, b) => b.timestamp - a.timestamp);
    },

    async summary(): Promise<{
      total: number;
      tags: string[];
      latest: string | null;
      sessions: number;
    }> {
      const notes = await loadNotes();
      const allTags = [...new Set(notes.flatMap((n) => n.tags))];
      const sessions = [...new Set(notes.map((n) => n.session))];
      const latest =
        notes.length > 0
          ? new Date(Math.max(...notes.map((n) => n.timestamp))).toISOString()
          : null;
      return { total: notes.length, tags: allTags, latest, sessions: sessions.length };
    },

    /**
     * Remove a note. This is permanent — the note is gone.
     * Use this when something shouldn't exist anymore.
     */
    async remove(id: string): Promise<{ removed: boolean }> {
      const notes = await loadNotes();
      const before = notes.length;
      const filtered = notes.filter((n) => n.id !== id);
      await saveNotes(filtered);
      return { removed: filtered.length < before };
    },

    /**
     * Alias for remove() with clearer semantics: "actually gone, not archived."
     * Use when a user asks to be forgotten, or when privacy matters.
     */
    async forget(id: string): Promise<{ forgotten: boolean }> {
      const notes = await loadNotes();
      const before = notes.length;
      const filtered = notes.filter((n) => n.id !== id);
      await saveNotes(filtered);
      return { forgotten: filtered.length < before };
    },

    async clear(): Promise<{ cleared: number }> {
      const notes = await loadNotes();
      await saveNotes([]);
      return { cleared: notes.length };
    },
  };
}
