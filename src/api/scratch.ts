import { readFile, writeFile, readdir, access, mkdir, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { resolve, dirname } from "node:path";

/**
 * toka.scratch — session-local tmp workspace.
 *
 * Files live in .toka/scratch/<session_id>/ and are automatically
 * cleaned up when the session ends. Use for exploration, throwaway
 * scripts, and anything that would otherwise pollute the working directory.
 *
 * Paths are always relative to the scratch root — you can't escape it.
 */
export function createScratchAPI(scratchRoot: string) {
  let created = false;

  async function ensureRoot() {
    if (created) return;
    await mkdir(scratchRoot, { recursive: true });
    created = true;
  }

  function resolveSafe(path: string): string {
    const resolved = resolve(scratchRoot, path);
    if (!resolved.startsWith(resolve(scratchRoot))) {
      throw new Error(`Path escape detected: ${path}`);
    }
    return resolved;
  }

  // register cleanup for when the process exits
  const cleanup = async () => {
    try {
      await rm(scratchRoot, { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  process.once("exit", () => {
    // sync cleanup on exit — must be synchronous
    try {
      rmSync(scratchRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  process.once("SIGINT", async () => {
    await cleanup();
    process.exit(130);
  });
  process.once("SIGTERM", async () => {
    await cleanup();
    process.exit(143);
  });

  return {
    /** Write to scratch. Creates intermediate dirs as needed. */
    async write(path: string, content: string): Promise<{ path: string; bytes: number }> {
      await ensureRoot();
      const target = resolveSafe(path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf-8");
      return { path, bytes: content.length };
    },

    /** Read from scratch. */
    async read(path: string): Promise<string> {
      return readFile(resolveSafe(path), "utf-8");
    },

    /** List scratch contents. Omit dir for root. */
    async list(dir: string = "."): Promise<string[]> {
      await ensureRoot();
      try {
        return await readdir(resolveSafe(dir));
      } catch {
        return [];
      }
    },

    /** Check if a scratch path exists. */
    async exists(path: string): Promise<boolean> {
      try {
        await access(resolveSafe(path));
        return true;
      } catch {
        return false;
      }
    },

    /** Delete a file or directory in scratch. */
    async remove(path: string): Promise<{ removed: string }> {
      await rm(resolveSafe(path), { recursive: true, force: true });
      return { removed: path };
    },

    /**
     * Get the absolute path for a scratch file.
     * Useful when you need to pass a path to toka.exec.run.
     */
    path(name: string): string {
      return resolveSafe(name);
    },

    /** The scratch root itself — for tools that need the directory path. */
    root(): string {
      return scratchRoot;
    },

    /** Manually wipe scratch (normally auto-happens on session end). */
    async clear(): Promise<{ cleared: true }> {
      await rm(scratchRoot, { recursive: true, force: true });
      created = false;
      return { cleared: true };
    },
  };
}
