import { readFile, writeFile, readdir, mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Tool, ToolSchema } from "../types.js";

/**
 * Tool registry with versioning.
 *
 * On-disk layout:
 *   stashDir/
 *     <tool_name>/
 *       v1.json       ← first version
 *       v2.json       ← second version (updated)
 *       current.json  ← symlink-ish pointer to active version
 *       tests.json    ← optional: test cases
 *       meta.json     ← usage stats
 *
 * Legacy single-file layout (stashDir/<name>.json) is auto-migrated.
 */

export interface ToolVersion extends Tool {
  version: number;
  note?: string; // optional note about this version
}

export interface ToolMeta {
  runs: number;
  lastRunAt: number | null;
  lastTestedAt: number | null;
  lastTestPassed: boolean | null;
}

export interface ToolTestCase {
  name?: string;
  args: Record<string, unknown>;
  expect:
    | { contains: string }
    | { equals: unknown }
    | { throws: boolean }
    | { matches: string }; // regex
}

const MAX_VERSIONS = 10;

export class ToolRegistry {
  private tools = new Map<string, ToolVersion>();
  private testCases = new Map<string, ToolTestCase[]>();
  private meta = new Map<string, ToolMeta>();
  private stashDir: string;

  constructor(stashDir: string) {
    this.stashDir = stashDir;
  }

  async init(): Promise<void> {
    await mkdir(this.stashDir, { recursive: true });

    // migrate legacy single-file format if present
    await this.migrateLegacy();

    // load all tools
    const entries = await readdir(this.stashDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const toolDir = join(this.stashDir, entry.name);

      // load current version
      try {
        const currentPath = join(toolDir, "current.json");
        const data = JSON.parse(await readFile(currentPath, "utf-8"));
        this.tools.set(data.schema.name, { ...data, stashed: true });
      } catch {
        continue;
      }

      // load tests
      try {
        const testsPath = join(toolDir, "tests.json");
        const tests = JSON.parse(await readFile(testsPath, "utf-8"));
        this.testCases.set(entry.name, tests);
      } catch {
        // no tests
      }

      // load meta
      try {
        const metaPath = join(toolDir, "meta.json");
        const meta = JSON.parse(await readFile(metaPath, "utf-8"));
        this.meta.set(entry.name, meta);
      } catch {
        this.meta.set(entry.name, {
          runs: 0,
          lastRunAt: null,
          lastTestedAt: null,
          lastTestPassed: null,
        });
      }
    }
  }

  /** One-time migration from legacy stash/name.json format */
  private async migrateLegacy(): Promise<void> {
    try {
      const entries = await readdir(this.stashDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const filePath = join(this.stashDir, entry.name);
        try {
          const data = JSON.parse(await readFile(filePath, "utf-8"));
          if (!data.schema?.name) continue;

          const toolName = data.schema.name;
          const toolDir = join(this.stashDir, toolName);
          await mkdir(toolDir, { recursive: true });

          const versioned: ToolVersion = {
            ...data,
            version: 1,
            stashed: true,
          };

          await writeFile(
            join(toolDir, "v1.json"),
            JSON.stringify(versioned, null, 2),
          );
          await writeFile(
            join(toolDir, "current.json"),
            JSON.stringify(versioned, null, 2),
          );
          await rm(filePath);
        } catch {
          // skip
        }
      }
    } catch {
      // no stash yet
    }
  }

  /** Register a tool in memory (not persisted until stash()) */
  register(schema: ToolSchema, code: string): ToolVersion {
    const tool: ToolVersion = {
      schema,
      code,
      createdAt: Date.now(),
      stashed: false,
      version: 1,
    };
    this.tools.set(schema.name, tool);
    return tool;
  }

  /** Persist a tool. If tool exists, create a new version. */
  async stash(name: string, note?: string): Promise<number> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Tool not found: ${name}`);

    const toolDir = join(this.stashDir, name);
    await mkdir(toolDir, { recursive: true });

    // find highest existing version
    let nextVersion = 1;
    try {
      const files = await readdir(toolDir);
      const versions = files
        .filter((f) => /^v\d+\.json$/.test(f))
        .map((f) => parseInt(f.slice(1, -5), 10));
      if (versions.length > 0) {
        nextVersion = Math.max(...versions) + 1;
      }
    } catch {
      // fresh tool
    }

    const versioned: ToolVersion = {
      ...tool,
      version: nextVersion,
      stashed: true,
      ...(note ? { note } : {}),
    };

    // write version file + update current
    await writeFile(
      join(toolDir, `v${nextVersion}.json`),
      JSON.stringify(versioned, null, 2),
    );
    await writeFile(
      join(toolDir, "current.json"),
      JSON.stringify(versioned, null, 2),
    );

    // prune old versions beyond MAX_VERSIONS
    await this.pruneOldVersions(name);

    // initialize meta if first time
    if (!this.meta.has(name)) {
      this.meta.set(name, {
        runs: 0,
        lastRunAt: null,
        lastTestedAt: null,
        lastTestPassed: null,
      });
      await this.saveMeta(name);
    }

    this.tools.set(name, versioned);
    return nextVersion;
  }

  /** Discard a tool completely (all versions) */
  async discard(name: string): Promise<void> {
    this.tools.delete(name);
    this.testCases.delete(name);
    this.meta.delete(name);
    try {
      await rm(join(this.stashDir, name), { recursive: true, force: true });
    } catch {
      // not persisted
    }
  }

  /** List all versions of a tool, newest first */
  async history(name: string): Promise<ToolVersion[]> {
    const toolDir = join(this.stashDir, name);
    try {
      const files = await readdir(toolDir);
      const versionFiles = files.filter((f) => /^v\d+\.json$/.test(f));
      const versions: ToolVersion[] = [];
      for (const f of versionFiles) {
        try {
          const data = JSON.parse(await readFile(join(toolDir, f), "utf-8"));
          versions.push(data);
        } catch {
          continue;
        }
      }
      versions.sort((a, b) => b.version - a.version);
      return versions;
    } catch {
      return [];
    }
  }

  /** Roll back to a specific version. Makes that version "current". */
  async rollback(name: string, version: number): Promise<ToolVersion> {
    const toolDir = join(this.stashDir, name);
    const versionPath = join(toolDir, `v${version}.json`);

    let data: ToolVersion;
    try {
      data = JSON.parse(await readFile(versionPath, "utf-8"));
    } catch {
      throw new Error(`Version ${version} not found for tool "${name}"`);
    }

    await writeFile(
      join(toolDir, "current.json"),
      JSON.stringify(data, null, 2),
    );
    this.tools.set(name, data);
    return data;
  }

  private async pruneOldVersions(name: string): Promise<void> {
    const toolDir = join(this.stashDir, name);
    try {
      const files = await readdir(toolDir);
      const versionFiles = files
        .filter((f) => /^v\d+\.json$/.test(f))
        .map((f) => ({
          name: f,
          version: parseInt(f.slice(1, -5), 10),
        }))
        .sort((a, b) => a.version - b.version);

      if (versionFiles.length <= MAX_VERSIONS) return;

      const toDelete = versionFiles.slice(0, versionFiles.length - MAX_VERSIONS);
      for (const f of toDelete) {
        await rm(join(toolDir, f.name));
      }
    } catch {
      // ignore
    }
  }

  // ─── Test cases ───

  async setTests(name: string, tests: ToolTestCase[]): Promise<void> {
    if (!this.tools.has(name)) throw new Error(`Tool not found: ${name}`);
    this.testCases.set(name, tests);
    const toolDir = join(this.stashDir, name);
    await mkdir(toolDir, { recursive: true });
    await writeFile(join(toolDir, "tests.json"), JSON.stringify(tests, null, 2));
  }

  getTests(name: string): ToolTestCase[] {
    return this.testCases.get(name) ?? [];
  }

  // ─── Meta / usage tracking ───

  async recordRun(name: string): Promise<void> {
    const meta = this.meta.get(name);
    if (!meta) return;
    meta.runs++;
    meta.lastRunAt = Date.now();
    await this.saveMeta(name);
  }

  async recordTest(name: string, passed: boolean): Promise<void> {
    const meta = this.meta.get(name);
    if (!meta) return;
    meta.lastTestedAt = Date.now();
    meta.lastTestPassed = passed;
    await this.saveMeta(name);
  }

  getMeta(name: string): ToolMeta | undefined {
    return this.meta.get(name);
  }

  private async saveMeta(name: string): Promise<void> {
    const meta = this.meta.get(name);
    if (!meta) return;
    const toolDir = join(this.stashDir, name);
    await mkdir(toolDir, { recursive: true });
    await writeFile(join(toolDir, "meta.json"), JSON.stringify(meta, null, 2));
  }

  // ─── Accessors ───

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): Tool[] {
    return [...this.tools.values()];
  }

  schemas(): ToolSchema[] {
    return this.list().map((t) => t.schema);
  }

  pruneEphemeral(): void {
    for (const [name, tool] of this.tools) {
      if (!tool.stashed) this.tools.delete(name);
    }
  }
}
