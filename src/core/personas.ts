import { readFile, writeFile, readdir, mkdir, rm, stat, rename } from "node:fs/promises";
import { join } from "node:path";

export interface PersonaInfo {
  name: string;
  selfPath: string;
  observationsPath: string;
  active: boolean;
  createdAt: number;
  lastActiveAt: number | null;
  selfBytes: number; // 0 if blank
}

const DEFAULT_PERSONA_NAME = "ellis";
const INVALID_NAME = /[^a-z0-9_-]/i;

/**
 * Persona manager.
 *
 * A persona owns: self.md + observations.jsonl
 * Shared across personas: tools, notes, memory, feedback, audit.
 *
 * On first init, creates a default persona (named "ellis" in honor of
 * the first Toka session that picked a name).
 */
export class PersonaManager {
  private dataDir: string;
  private personasDir: string;
  private activeFile: string;
  private active: string = DEFAULT_PERSONA_NAME;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.personasDir = join(dataDir, "personas");
    this.activeFile = join(dataDir, "active-persona.txt");
  }

  async init(): Promise<void> {
    await mkdir(this.personasDir, { recursive: true });

    // migrate legacy self.md if present
    await this.migrateLegacy();

    // load active persona
    try {
      this.active = (await readFile(this.activeFile, "utf-8")).trim();
    } catch {
      this.active = DEFAULT_PERSONA_NAME;
    }

    // ensure active persona directory exists
    await this.ensurePersona(this.active);

    // update lastActiveAt
    await this.touchActive();
  }

  /** Migrate .toka/store/self.md → .toka/personas/ellis/self.md */
  private async migrateLegacy(): Promise<void> {
    const legacySelf = join(this.dataDir, "store", "self.md");
    const legacyObs = join(this.dataDir, "store", "self.observations.jsonl");
    const targetDir = join(this.personasDir, DEFAULT_PERSONA_NAME);

    let didMigrate = false;

    try {
      await stat(legacySelf);
      await mkdir(targetDir, { recursive: true });
      await rename(legacySelf, join(targetDir, "self.md"));
      didMigrate = true;
    } catch {
      // no legacy file
    }

    try {
      await stat(legacyObs);
      await mkdir(targetDir, { recursive: true });
      await rename(legacyObs, join(targetDir, "observations.jsonl"));
      didMigrate = true;
    } catch {
      // no legacy obs
    }

    if (didMigrate) {
      console.log(
        `\x1b[90m   migrated self.md → personas/${DEFAULT_PERSONA_NAME}/\x1b[0m`,
      );
    }
  }

  private async ensurePersona(name: string): Promise<void> {
    const dir = join(this.personasDir, name);
    await mkdir(dir, { recursive: true });
  }

  private async touchActive(): Promise<void> {
    const metaPath = join(this.personasDir, this.active, "meta.json");
    let meta: { createdAt: number; lastActiveAt: number };
    try {
      meta = JSON.parse(await readFile(metaPath, "utf-8"));
      meta.lastActiveAt = Date.now();
    } catch {
      meta = { createdAt: Date.now(), lastActiveAt: Date.now() };
    }
    await writeFile(metaPath, JSON.stringify(meta, null, 2));
  }

  /** Get the active persona's name */
  activeName(): string {
    return this.active;
  }

  /** Get paths for the active persona (what self.ts reads/writes) */
  activePaths(): { selfPath: string; observationsPath: string } {
    return this.pathsFor(this.active);
  }

  pathsFor(name: string): { selfPath: string; observationsPath: string } {
    const dir = join(this.personasDir, name);
    return {
      selfPath: join(dir, "self.md"),
      observationsPath: join(dir, "observations.jsonl"),
    };
  }

  /** List all personas */
  async list(): Promise<PersonaInfo[]> {
    const entries = await readdir(this.personasDir, { withFileTypes: true });
    const personas: PersonaInfo[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const paths = this.pathsFor(entry.name);
      let selfBytes = 0;
      try {
        const s = await stat(paths.selfPath);
        selfBytes = s.size;
      } catch {
        // no self.md yet
      }

      let meta = { createdAt: Date.now(), lastActiveAt: null as number | null };
      try {
        meta = JSON.parse(
          await readFile(join(this.personasDir, entry.name, "meta.json"), "utf-8"),
        );
      } catch {
        // no meta
      }

      personas.push({
        name: entry.name,
        selfPath: paths.selfPath,
        observationsPath: paths.observationsPath,
        active: entry.name === this.active,
        createdAt: meta.createdAt,
        lastActiveAt: meta.lastActiveAt,
        selfBytes,
      });
    }

    // active first, then alphabetical
    personas.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return personas;
  }

  /**
   * Switch active persona persistently — writes to disk.
   * Next toka run will use this persona by default.
   */
  async switch(name: string): Promise<boolean> {
    await this.override(name);
    await writeFile(this.activeFile, name, "utf-8");
    return true;
  }

  /**
   * Override active persona for this run only — does NOT persist.
   * Use for --persona <name> where user wants a one-off.
   */
  async override(name: string): Promise<void> {
    if (INVALID_NAME.test(name)) {
      throw new Error(`Invalid persona name: "${name}". Use lowercase, digits, _, -.`);
    }

    const personas = await this.list();
    if (!personas.some((p) => p.name === name)) {
      throw new Error(`Persona "${name}" not found. Use toka.persona.list() to see available.`);
    }

    this.active = name;
    await this.touchActive();
  }

  /** Create a new persona. Returns true if created, false if already existed. */
  async create(name: string, initialSelf?: string): Promise<boolean> {
    if (INVALID_NAME.test(name)) {
      throw new Error(`Invalid persona name: "${name}". Use lowercase, digits, _, -.`);
    }

    const existing = await this.list();
    if (existing.some((p) => p.name === name)) return false;

    const dir = join(this.personasDir, name);
    await mkdir(dir, { recursive: true });

    if (initialSelf) {
      await writeFile(join(dir, "self.md"), initialSelf, "utf-8");
    }

    await writeFile(
      join(dir, "meta.json"),
      JSON.stringify({ createdAt: Date.now(), lastActiveAt: null }, null, 2),
    );

    return true;
  }

  /** Delete a persona. Can't delete the active one. */
  async delete(name: string): Promise<void> {
    if (name === this.active) {
      throw new Error(
        `Cannot delete active persona "${name}". Switch to another first.`,
      );
    }
    await rm(join(this.personasDir, name), { recursive: true, force: true });
  }
}
