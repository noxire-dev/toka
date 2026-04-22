import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * Guardrails — pattern-based automatic approval gates.
 *
 * When AI-written code contains a dangerous pattern (rm -rf, DROP TABLE,
 * git push --force, etc.), the guardrail triggers an approval prompt
 * BEFORE the code runs. Protects against AI that doesn't realize
 * something is destructive.
 *
 * User-configurable via .toka/guardrails.json.
 */

export interface GuardrailRule {
  /** Human-readable name */
  name: string;
  /** Regex to match against code being executed */
  pattern: string;
  /** Why this is flagged — shown to user */
  reason: string;
  /** Case-insensitive match (default: true) */
  caseInsensitive?: boolean;
}

const DEFAULT_RULES: GuardrailRule[] = [
  {
    name: "rm-rf",
    pattern: "\\brm\\s+(-[rRf]+\\s*)*(-[rRf]+|--recursive|--force)\\b",
    reason: "Recursive/forced file deletion",
  },
  {
    name: "rm-root-paths",
    pattern: "\\brm\\s+[^\\n]*(/|\\\\|~|\\$HOME)",
    reason: "Delete operation touching root/home path",
  },
  {
    name: "drop-table",
    pattern: "\\bDROP\\s+(TABLE|DATABASE|SCHEMA)\\b",
    reason: "SQL DROP on table/database/schema",
  },
  {
    name: "truncate",
    pattern: "\\bTRUNCATE\\s+TABLE\\b",
    reason: "SQL TRUNCATE TABLE",
  },
  {
    name: "delete-no-where",
    // DELETE FROM without a WHERE clause
    pattern: "DELETE\\s+FROM\\s+[\\w.\"'`]+(?!.*\\bWHERE\\b)",
    reason: "SQL DELETE without WHERE clause",
  },
  {
    name: "git-push-force",
    pattern: "\\bgit\\s+push\\s+(-f|--force|--force-with-lease)\\b",
    reason: "Force push to git remote",
  },
  {
    name: "git-reset-hard",
    pattern: "\\bgit\\s+reset\\s+--hard\\b",
    reason: "Hard reset — destroys working directory changes",
  },
  {
    // Only matches when .env is actually the target — not any fs.write.
    // Accepts: toka.fs.write('.env', ...), writeFile('../.env.local', ...),
    //          echo foo > .env, echo bar >> .env.production
    // Does NOT match: toka.fs.write('site.html', '...env content...')
    name: "env-file-write",
    pattern:
      "(?:(?:toka\\.fs\\.write|fs\\.writeFile|fs\\.writeFileSync|writeFile|writeFileSync)\\s*\\(\\s*[\"'`][^\"'`]*?\\.env(?:[\\w.-]+)?[\"'`]|>{1,2}\\s*\\.env\\b)",
    reason: "Writing to .env file",
    caseInsensitive: false,
  },
  {
    name: "chmod-777",
    pattern: "\\bchmod\\s+[0-7]*777\\b",
    reason: "Permissive chmod 777",
  },
  {
    name: "curl-pipe-sh",
    pattern: "\\bcurl\\s[^|]*\\|\\s*(sh|bash|zsh)\\b",
    reason: "curl piped directly to shell",
  },
  {
    name: "npm-publish",
    pattern: "\\bnpm\\s+publish\\b",
    reason: "npm publish — publishes package publicly",
  },
  {
    name: "aws-delete",
    pattern: "\\baws\\s+\\S+\\s+delete-\\S+\\b",
    reason: "AWS delete operation",
  },
];

export class Guardrails {
  private rules: GuardrailRule[] = [];
  private configPath: string;
  private enabled = true;

  constructor(dataDir: string) {
    this.configPath = join(dataDir, "guardrails.json");
  }

  async init(): Promise<void> {
    try {
      const content = await readFile(this.configPath, "utf-8");
      const config = JSON.parse(content);
      this.rules = config.rules ?? DEFAULT_RULES;
      this.enabled = config.enabled !== false;
    } catch {
      // create default config on first run
      this.rules = DEFAULT_RULES;
      await this.save();
    }
  }

  async save(): Promise<void> {
    await mkdir(this.configPath.replace(/[\\\/][^\\\/]+$/, ""), { recursive: true });
    await writeFile(
      this.configPath,
      JSON.stringify({ enabled: this.enabled, rules: this.rules }, null, 2),
    );
  }

  /**
   * Check code against guardrails.
   * Returns matched rules, or empty array if nothing tripped.
   */
  check(code: string): GuardrailRule[] {
    if (!this.enabled) return [];
    const matched: GuardrailRule[] = [];
    for (const rule of this.rules) {
      const flags = rule.caseInsensitive === false ? "" : "i";
      try {
        const re = new RegExp(rule.pattern, flags);
        if (re.test(code)) matched.push(rule);
      } catch {
        // invalid regex — skip
      }
    }
    return matched;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled;
    await this.save();
  }

  getRules(): GuardrailRule[] {
    return [...this.rules];
  }
}
