import { ToolRegistry, type ToolTestCase } from "../toolbox/registry.js";
import type { TokaAPI } from "../types.js";
import { executeTool } from "../core/sandbox.js";

/**
 * toka.tools — the AI's personal tool library.
 */
export function createToolsAPI(registry: ToolRegistry, getTokaAPI: () => TokaAPI) {
  // ─── Schema validation ───
  function validateArgs(
    toolName: string,
    parameters: Record<string, any>,
    args: Record<string, unknown>,
  ): void {
    for (const [paramName, def] of Object.entries(parameters)) {
      const required = def.required !== false; // default: required
      const provided = paramName in args;

      if (required && !provided) {
        throw new Error(
          `Tool "${toolName}" missing required param: ${paramName} (${def.type ?? "any"})`,
        );
      }

      if (provided && def.type) {
        const actualType = typeof args[paramName];
        const expectedType = def.type;
        const isArrayMismatch = expectedType === "array" && !Array.isArray(args[paramName]);
        const isObjectMismatch =
          expectedType === "object" &&
          (typeof args[paramName] !== "object" ||
            args[paramName] === null ||
            Array.isArray(args[paramName]));
        const isPrimitiveMismatch =
          ["string", "number", "boolean"].includes(expectedType) &&
          actualType !== expectedType;

        if (isArrayMismatch || isObjectMismatch || isPrimitiveMismatch) {
          throw new Error(
            `Tool "${toolName}" param "${paramName}" expected ${expectedType}, got ${actualType}`,
          );
        }
      }
    }
  }

  return {
    async list(): Promise<
      Array<{
        name: string;
        description: string;
        stashed: boolean;
        parameters: Record<string, unknown>;
        runs?: number;
        lastRunAt?: number | null;
      }>
    > {
      return registry.list().map((t) => {
        const meta = registry.getMeta(t.schema.name);
        return {
          name: t.schema.name,
          description: t.schema.description,
          stashed: t.stashed,
          parameters: t.schema.parameters,
          runs: meta?.runs ?? 0,
          lastRunAt: meta?.lastRunAt ?? null,
        };
      });
    },

    async get(name: string): Promise<{
      name: string;
      description: string;
      parameters: Record<string, unknown>;
      code: string;
      stashed: boolean;
    } | null> {
      const tool = registry.get(name);
      if (!tool) return null;
      return {
        name: tool.schema.name,
        description: tool.schema.description,
        parameters: tool.schema.parameters,
        code: tool.code,
        stashed: tool.stashed,
      };
    },

    async stash(
      name: string,
      def: {
        description: string;
        parameters: Record<string, unknown>;
        code: string;
        note?: string;
      },
    ): Promise<{ stashed: string; version: number }> {
      const schema = {
        name,
        description: def.description,
        parameters: def.parameters as Record<string, any>,
      };
      registry.register(schema, def.code);
      const version = await registry.stash(name, def.note);
      return { stashed: name, version };
    },

    async discard(name: string): Promise<{ discarded: string }> {
      await registry.discard(name);
      return { discarded: name };
    },

    async search(
      query: string,
    ): Promise<Array<{ name: string; description: string; score: number; stashed: boolean }>> {
      const q = query.toLowerCase();
      const tools = registry.list();

      return tools
        .map((t) => {
          let score = 0;
          const name = t.schema.name.toLowerCase();
          const desc = t.schema.description.toLowerCase();

          if (name === q) score += 20;
          if (name.includes(q)) score += 10;
          if (desc.includes(q)) score += 5;
          for (const word of q.split(/[\s_-]+/)) {
            if (name.includes(word)) score += 3;
            if (desc.includes(word)) score += 2;
          }

          return {
            name: t.schema.name,
            description: t.schema.description,
            score,
            stashed: t.stashed,
          };
        })
        .filter((t) => t.score > 0)
        .sort((a, b) => b.score - a.score);
    },

    async run(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
      const tool = registry.get(name);
      if (!tool)
        throw new Error(
          `Tool not found: "${name}". Use toka.tools.list() to see available tools.`,
        );

      // validate args against schema — fail fast with clear message
      validateArgs(name, tool.schema.parameters, args);

      const result = await executeTool(tool.code, args, getTokaAPI());
      if (!result.success) throw new Error(`Tool "${name}" failed: ${result.error}`);

      await registry.recordRun(name);
      return result.value;
    },

    async chain(
      steps: Array<string | { name: string; args?: Record<string, unknown> }>,
    ): Promise<Array<{ step: string; result: unknown }>> {
      const results: Array<{ step: string; result: unknown }> = [];
      let previous: unknown = null;

      for (const step of steps) {
        const name = typeof step === "string" ? step : step.name;
        const baseArgs = typeof step === "string" ? {} : (step.args ?? {});
        const args = { ...baseArgs, previous };

        const tool = registry.get(name);
        if (!tool)
          throw new Error(
            `Chain failed at step "${name}": tool not found. ` +
              `Completed: [${results.map((r) => r.step).join(", ")}]`,
          );

        validateArgs(name, tool.schema.parameters, args);

        const result = await executeTool(tool.code, args, getTokaAPI());
        if (!result.success) {
          throw new Error(
            `Chain failed at step "${name}": ${result.error}. ` +
              `Completed: [${results.map((r) => r.step).join(", ")}]`,
          );
        }

        await registry.recordRun(name);
        previous = result.value;
        results.push({ step: name, result: result.value });
      }

      return results;
    },

    // ─── Versioning ───

    async history(name: string): Promise<
      Array<{ version: number; code: string; createdAt: number; note?: string }>
    > {
      const versions = await registry.history(name);
      return versions.map((v) => ({
        version: v.version,
        code: v.code,
        createdAt: v.createdAt,
        ...(v.note ? { note: v.note } : {}),
      }));
    },

    async rollback(
      name: string,
      version: number,
    ): Promise<{ name: string; rolledBackTo: number }> {
      await registry.rollback(name, version);
      return { name, rolledBackTo: version };
    },

    // ─── Testing ───

    /**
     * Define test cases for a stashed tool. Tests are saved alongside the tool.
     *
     * Test case shape:
     *   { args: {...}, expect: { contains: "..." } }
     *   { args: {...}, expect: { equals: ... } }
     *   { args: {...}, expect: { throws: true } }
     *   { args: {...}, expect: { matches: "regex" } }
     */
    async setTests(name: string, tests: ToolTestCase[]): Promise<{ saved: number }> {
      await registry.setTests(name, tests);
      return { saved: tests.length };
    },

    /**
     * Run test cases for a tool. Returns pass/fail + details.
     * If no cases provided, uses saved tests.
     */
    async test(
      name: string,
      tests?: ToolTestCase[],
    ): Promise<{
      name: string;
      passed: number;
      failed: number;
      results: Array<{ caseName: string; ok: boolean; error?: string; actual?: unknown }>;
    }> {
      const tool = registry.get(name);
      if (!tool) throw new Error(`Tool not found: ${name}`);

      const cases = tests ?? registry.getTests(name);
      if (cases.length === 0) {
        throw new Error(
          `No tests for "${name}". Provide cases or use toka.tools.setTests() first.`,
        );
      }

      const results: Array<{
        caseName: string;
        ok: boolean;
        error?: string;
        actual?: unknown;
      }> = [];

      for (let i = 0; i < cases.length; i++) {
        const c = cases[i];
        const caseName = c.name ?? `case_${i + 1}`;

        let actual: unknown;
        let threw = false;
        let errMsg: string | undefined;

        try {
          validateArgs(name, tool.schema.parameters, c.args);
          const r = await executeTool(tool.code, c.args, getTokaAPI());
          if (!r.success) {
            threw = true;
            errMsg = r.error;
          } else {
            actual = r.value;
          }
        } catch (err: any) {
          threw = true;
          errMsg = err.message ?? String(err);
        }

        // check expectation
        let ok = false;
        if ("throws" in c.expect) {
          ok = Boolean(c.expect.throws) === threw;
        } else if (threw) {
          ok = false;
        } else if ("contains" in c.expect) {
          const s = typeof actual === "string" ? actual : JSON.stringify(actual);
          ok = s.includes(c.expect.contains);
        } else if ("equals" in c.expect) {
          ok = JSON.stringify(actual) === JSON.stringify(c.expect.equals);
        } else if ("matches" in c.expect) {
          const s = typeof actual === "string" ? actual : JSON.stringify(actual);
          ok = new RegExp(c.expect.matches).test(s);
        }

        results.push({
          caseName,
          ok,
          ...(ok ? {} : { error: errMsg, actual }),
        });
      }

      const passed = results.filter((r) => r.ok).length;
      const failed = results.length - passed;

      await registry.recordTest(name, failed === 0);

      return { name, passed, failed, results };
    },
  };
}
