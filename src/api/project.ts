import { readFile, readdir, access } from "node:fs/promises";
import { join } from "node:path";
import { exec as execCb } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(execCb);

export interface ProjectContext {
  name: string | null;
  framework: string | null;
  language: string | null;
  packageManager: string | null;
  scripts: Record<string, string>;
  git: {
    branch: string | null;
    dirty: boolean;
    remoteUrl: string | null;
  };
  structure: string[]; // top-level dirs/files
  nodeVersion: string | null;
  description: string | null;
}

/**
 * toka.project — auto-detected project context.
 *
 * Scans the working directory on first call, caches the result.
 * Subsequent calls return the cache unless refresh() is called.
 */
export function createProjectAPI(cwd: string) {
  let cached: ProjectContext | null = null;

  async function scan(): Promise<ProjectContext> {
    const [pkg, structure, git, nodeVersion] = await Promise.all([
      readPkg(cwd),
      readStructure(cwd),
      readGit(cwd),
      readNodeVersion(),
    ]);

    const framework = detectFramework(pkg, structure);
    const language = detectLanguage(structure);
    const packageManager = await detectPackageManager(cwd, structure);

    const ctx: ProjectContext = {
      name: pkg?.name ?? null,
      description: pkg?.description ?? null,
      framework,
      language,
      packageManager,
      scripts: pkg?.scripts ?? {},
      git,
      structure,
      nodeVersion,
    };

    cached = ctx;
    return ctx;
  }

  return {
    /** Get project context (auto-scans on first call, then cached) */
    async info(): Promise<ProjectContext> {
      if (cached) return cached;
      return scan();
    },

    /** Force re-scan of project context */
    async refresh(): Promise<ProjectContext> {
      cached = null;
      return scan();
    },

    /** Quick one-liner summary for briefings */
    async summary(): Promise<string> {
      const ctx = await this.info();
      const parts: string[] = [];

      if (ctx.name) parts.push(ctx.name);
      if (ctx.framework) parts.push(ctx.framework);
      if (ctx.language) parts.push(ctx.language);
      if (ctx.packageManager) parts.push(`(${ctx.packageManager})`);
      if (ctx.git.branch) parts.push(`on ${ctx.git.branch}`);
      if (ctx.git.dirty) parts.push("[dirty]");

      return parts.join(" · ") || "unknown project";
    },
  };
}

// ─── Helpers ───

async function readPkg(cwd: string): Promise<Record<string, any> | null> {
  try {
    return JSON.parse(await readFile(join(cwd, "package.json"), "utf-8"));
  } catch {
    return null;
  }
}

async function readStructure(cwd: string): Promise<string[]> {
  try {
    const entries = await readdir(cwd, { withFileTypes: true });
    return entries
      .filter((e) => !e.name.startsWith(".") || e.name === ".env.example")
      .map((e) => (e.isDirectory() ? e.name + "/" : e.name))
      .sort();
  } catch {
    return [];
  }
}

async function readGit(cwd: string): Promise<ProjectContext["git"]> {
  const run = async (cmd: string): Promise<string> => {
    try {
      const { stdout } = await execAsync(cmd, { cwd, timeout: 5000 });
      return stdout.trim();
    } catch {
      return "";
    }
  };

  const branch = (await run("git branch --show-current")) || null;
  const status = await run("git status --porcelain");
  const remoteUrl = (await run("git remote get-url origin")) || null;

  return {
    branch,
    dirty: status.length > 0,
    remoteUrl,
  };
}

async function readNodeVersion(): Promise<string | null> {
  try {
    const { stdout } = await execAsync("node --version", { timeout: 3000 });
    return stdout.trim();
  } catch {
    return null;
  }
}

function detectFramework(
  pkg: Record<string, any> | null,
  structure: string[],
): string | null {
  if (!pkg) return null;
  const deps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
  };

  // order matters — more specific first
  if (deps["next"]) return "Next.js";
  if (deps["nuxt"]) return "Nuxt";
  if (deps["@sveltejs/kit"]) return "SvelteKit";
  if (deps["@remix-run/node"] || deps["@remix-run/react"]) return "Remix";
  if (deps["astro"]) return "Astro";
  if (deps["vue"]) return "Vue";
  if (deps["svelte"]) return "Svelte";
  if (deps["react"]) return "React";
  if (deps["express"]) return "Express";
  if (deps["fastify"]) return "Fastify";
  if (deps["hono"]) return "Hono";
  if (deps["elysia"]) return "Elysia";
  if (structure.includes("angular.json")) return "Angular";

  // python
  if (structure.includes("requirements.txt") || structure.includes("pyproject.toml")) {
    if (deps["django"] || structure.includes("manage.py")) return "Django";
    if (deps["fastapi"] || deps["flask"]) return "FastAPI";
  }

  return null;
}

function detectLanguage(structure: string[]): string | null {
  if (structure.includes("tsconfig.json")) return "TypeScript";
  if (structure.includes("jsconfig.json")) return "JavaScript";
  if (structure.includes("pyproject.toml") || structure.includes("requirements.txt"))
    return "Python";
  if (structure.includes("Cargo.toml")) return "Rust";
  if (structure.includes("go.mod")) return "Go";
  if (structure.includes("pom.xml") || structure.includes("build.gradle")) return "Java";
  if (structure.includes("package.json")) return "JavaScript";
  return null;
}

async function detectPackageManager(
  cwd: string,
  structure: string[],
): Promise<string | null> {
  if (structure.includes("bun.lockb") || structure.includes("bun.lock")) return "bun";
  if (structure.includes("pnpm-lock.yaml")) return "pnpm";
  if (structure.includes("yarn.lock")) return "yarn";
  if (structure.includes("package-lock.json")) return "npm";
  if (structure.includes("package.json")) return "npm"; // fallback
  if (structure.includes("requirements.txt") || structure.includes("pyproject.toml"))
    return "pip";
  if (structure.includes("Cargo.toml")) return "cargo";
  if (structure.includes("go.mod")) return "go";
  return null;
}
