import {
  readFile,
  writeFile,
  appendFile,
  mkdir,
  readdir,
  stat,
  rm,
} from "node:fs/promises";
import { dirname, join, basename } from "node:path";
import type { PersonaManager } from "../core/personas.js";

export interface SelfObservation {
  id: string;
  timestamp: number;
  session: string;
  content: string;
  tags: string[];
}

export interface SelfVersion {
  version: number;
  content: string;
  savedAt: number;
  session: string;
  bytes: number;
}

const MAX_SELF_VERSIONS = 10;

/**
 * toka.self — persona-scoped self-document, now versioned.
 *
 * On write: creates a new version and advances the pointer.
 * The "current" document stays at personas/<name>/self.md (compat).
 * Versions live at personas/<name>/self-history/v{N}.md
 */
export function createSelfAPI(personas: PersonaManager, sessionId: string) {
  function paths() {
    const p = personas.activePaths();
    const selfDir = dirname(p.selfPath);
    return {
      ...p,
      historyDir: join(selfDir, "self-history"),
    };
  }

  async function nextVersion(historyDir: string): Promise<number> {
    try {
      const files = await readdir(historyDir);
      const versions = files
        .filter((f) => /^v\d+\.md$/.test(f))
        .map((f) => parseInt(f.slice(1, -3), 10));
      return versions.length === 0 ? 1 : Math.max(...versions) + 1;
    } catch {
      return 1;
    }
  }

  async function pruneOldVersions(historyDir: string): Promise<void> {
    try {
      const files = await readdir(historyDir);
      const versions = files
        .filter((f) => /^v\d+\.md$/.test(f))
        .map((f) => ({
          name: f,
          version: parseInt(f.slice(1, -3), 10),
        }))
        .sort((a, b) => a.version - b.version);
      if (versions.length <= MAX_SELF_VERSIONS) return;
      const toDelete = versions.slice(0, versions.length - MAX_SELF_VERSIONS);
      for (const v of toDelete) {
        await rm(join(historyDir, v.name));
      }
    } catch {
      // ignore
    }
  }

  return {
    async read(): Promise<string> {
      try {
        return await readFile(paths().selfPath, "utf-8");
      } catch {
        return "";
      }
    },

    async write(
      markdown: string,
    ): Promise<{ written: true; bytes: number; persona: string; version: number }> {
      const p = paths();
      await mkdir(dirname(p.selfPath), { recursive: true });
      await mkdir(p.historyDir, { recursive: true });

      const version = await nextVersion(p.historyDir);
      const record: SelfVersion = {
        version,
        content: markdown,
        savedAt: Date.now(),
        session: sessionId,
        bytes: markdown.length,
      };

      // write versioned file first so nothing is lost if the next step fails
      await writeFile(
        join(p.historyDir, `v${version}.md`),
        // embed metadata as YAML-like front-matter so files stay greppable
        `<!-- version: ${version} | session: ${sessionId} | savedAt: ${new Date(record.savedAt).toISOString()} -->\n${markdown}`,
        "utf-8",
      );
      await writeFile(p.selfPath, markdown, "utf-8");

      await pruneOldVersions(p.historyDir);

      return {
        written: true,
        bytes: markdown.length,
        persona: personas.activeName(),
        version,
      };
    },

    /**
     * List past versions of self.md for the active persona, newest first.
     * Useful when deciding whether a past write is worth restoring.
     */
    async history(): Promise<SelfVersion[]> {
      const p = paths();
      try {
        const files = await readdir(p.historyDir);
        const versionFiles = files.filter((f) => /^v\d+\.md$/.test(f));
        const versions: SelfVersion[] = [];
        for (const f of versionFiles) {
          try {
            const full = await readFile(join(p.historyDir, f), "utf-8");
            const version = parseInt(f.slice(1, -3), 10);
            const st = await stat(join(p.historyDir, f));
            // strip metadata comment if present
            const headerMatch = full.match(/^<!--\s*version:.*?-->\n/);
            const content = headerMatch ? full.slice(headerMatch[0].length) : full;
            // parse savedAt + session from header if present
            let savedAt = st.mtimeMs;
            let session = "unknown";
            if (headerMatch) {
              const sessionMatch = headerMatch[0].match(/session:\s*([^\s|]+)/);
              const savedAtMatch = headerMatch[0].match(/savedAt:\s*([^\s|]+)/);
              if (sessionMatch) session = sessionMatch[1];
              if (savedAtMatch) savedAt = new Date(savedAtMatch[1]).getTime();
            }
            versions.push({
              version,
              content,
              savedAt,
              session,
              bytes: content.length,
            });
          } catch {
            continue;
          }
        }
        versions.sort((a, b) => b.version - a.version);
        return versions;
      } catch {
        return [];
      }
    },

    /**
     * Revert self.md to a specific version. Creates a new version entry
     * so the rollback itself is tracked (you can roll back the rollback).
     */
    async rollback(
      version: number,
    ): Promise<{ name: string; rolledBackTo: number; newVersion: number }> {
      const p = paths();
      const versionPath = join(p.historyDir, `v${version}.md`);
      let raw: string;
      try {
        raw = await readFile(versionPath, "utf-8");
      } catch {
        throw new Error(`self.md version ${version} not found for persona "${personas.activeName()}"`);
      }
      // strip metadata header if present
      const headerMatch = raw.match(/^<!--\s*version:.*?-->\n/);
      const content = headerMatch ? raw.slice(headerMatch[0].length) : raw;

      const result = await this.write(content);
      return {
        name: personas.activeName(),
        rolledBackTo: version,
        newVersion: result.version,
      };
    },

    async observe(
      content: string,
      tags: string[] = [],
    ): Promise<{ id: string; persona: string }> {
      const p = paths();
      await mkdir(dirname(p.observationsPath), { recursive: true });
      const id = `o_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const entry: SelfObservation = {
        id,
        timestamp: Date.now(),
        session: sessionId,
        content,
        tags,
      };
      await appendFile(p.observationsPath, JSON.stringify(entry) + "\n", "utf-8");
      return { id, persona: personas.activeName() };
    },

    async observations(opts?: {
      tag?: string;
      limit?: number;
    }): Promise<SelfObservation[]> {
      const entries = await loadObservations(paths().observationsPath);
      let filtered = entries;
      if (opts?.tag) {
        const tag = opts.tag.toLowerCase();
        filtered = filtered.filter((e) =>
          e.tags.some((t) => t.toLowerCase() === tag),
        );
      }
      filtered.sort((a, b) => b.timestamp - a.timestamp);
      return filtered.slice(0, opts?.limit ?? 30);
    },

    async forget(id: string): Promise<{ forgotten: boolean; persona: string }> {
      const p = paths();
      const entries = await loadObservations(p.observationsPath);
      const filtered = entries.filter((e) => e.id !== id);
      if (filtered.length === entries.length) {
        return { forgotten: false, persona: personas.activeName() };
      }
      await saveObservations(p.observationsPath, filtered);
      return { forgotten: true, persona: personas.activeName() };
    },
  };
}

async function loadObservations(path: string): Promise<SelfObservation[]> {
  try {
    const content = await readFile(path, "utf-8");
    return content
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => {
        try {
          return JSON.parse(line) as SelfObservation;
        } catch {
          return null;
        }
      })
      .filter((e): e is SelfObservation => e !== null);
  } catch {
    return [];
  }
}

async function saveObservations(
  path: string,
  entries: SelfObservation[],
): Promise<void> {
  const content =
    entries.map((e) => JSON.stringify(e)).join("\n") +
    (entries.length > 0 ? "\n" : "");
  await writeFile(path, content, "utf-8");
}
