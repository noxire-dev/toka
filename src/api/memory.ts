import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export function createMemoryAPI(storePath: string) {
  const cache = new Map<string, unknown>();
  const file = join(storePath, "memory.json");

  async function load(): Promise<void> {
    try {
      const data = JSON.parse(await readFile(file, "utf-8"));
      for (const [k, v] of Object.entries(data)) cache.set(k, v);
    } catch {
      // fresh start
    }
  }

  async function persist(): Promise<void> {
    await mkdir(storePath, { recursive: true });
    const obj = Object.fromEntries(cache.entries());
    await writeFile(file, JSON.stringify(obj, null, 2), "utf-8");
  }

  const ready = load();

  return {
    async get(key: string): Promise<unknown> {
      await ready;
      return cache.get(key) ?? null;
    },

    async set(key: string, value: unknown): Promise<void> {
      await ready;
      cache.set(key, value);
      await persist();
    },

    async keys(): Promise<string[]> {
      await ready;
      return [...cache.keys()];
    },

    /**
     * Permanently delete a memory key. "Forget" not "archive".
     * Use when users ask to forget, or when privacy requires actual deletion.
     */
    async forget(key: string): Promise<{ forgotten: boolean }> {
      await ready;
      const had = cache.has(key);
      cache.delete(key);
      await persist();
      return { forgotten: had };
    },
  };
}
