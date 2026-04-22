import { readFile, writeFile, readdir, access, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";

/**
 * toka.fs — filesystem operations on the real working directory.
 *
 * Paths are resolved relative to cwd. No sandbox jail.
 */
export function createFsAPI(cwd: string) {
  const resolvePath = (path: string) => resolve(cwd, path);

  return {
    async read(path: string): Promise<string> {
      return readFile(resolvePath(path), "utf-8");
    },

    async write(path: string, content: string): Promise<void> {
      const target = resolvePath(path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf-8");
    },

    async list(dir: string): Promise<string[]> {
      return readdir(resolvePath(dir));
    },

    async exists(path: string): Promise<boolean> {
      try {
        await access(resolvePath(path));
        return true;
      } catch {
        return false;
      }
    },
  };
}
