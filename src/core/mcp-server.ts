import { tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { TokaAPI } from "../types.js";
import { executeTool } from "./sandbox.js";
import type { AuditLog } from "./audit.js";
import type { Guardrails } from "./guardrails.js";

/**
 * Builds an in-process MCP server with ONE tool: toka exec.
 *
 * Every call is audited. Dangerous patterns trigger auto-approval
 * via guardrails before execution.
 */
export function buildTokaServer(
  tokaAPI: TokaAPI,
  audit: AuditLog,
  guardrails: Guardrails,
  autoApprove = false,
) {
  const execTool = tool(
    "exec",
    `Execute JavaScript code with the toka API in scope.

The \`toka\` object is available globally:
  toka.fs.read/write/list/exists — filesystem (real working directory)
  toka.exec.run(cmd)             — shell commands
  toka.net.fetch(url, opts?)     — HTTP requests
  toka.memory.get/set/keys       — persistent key-value store
  toka.tools.list/get/search/stash/run/chain/discard/history/rollback/test/setTests
                                 — your tool library
  toka.notes.add/list/search/summary — cross-session journal
  toka.project.info/summary      — auto-detected project context
  toka.feedback.send(msg, tags?) — direct channel to the harness dev
  toka.self.read/write/observe   — your private self-document
  toka.approve(msg, opts?)       — ask user for y/n before dangerous ops
  toka.discover()                — full API reference

Use \`return\` to produce output. Code is async — use \`await\` freely.

Note: guardrails auto-gate dangerous patterns (rm -rf, DROP TABLE, git push -f, etc.)
even if you don't call toka.approve() explicitly.`,
    {
      code: z
        .string()
        .describe(
          "JavaScript code to execute. Has `toka` in scope. Use `return` for output, `await` for async ops.",
        ),
    },
    async (args) => {
      const startedAt = Date.now();

      // ─── Guardrail check ───
      const tripped = guardrails.check(args.code);
      if (tripped.length > 0 && !autoApprove) {
        const reasons = tripped.map((r) => `  • ${r.name}: ${r.reason}`).join("\n");
        const approved = await tokaAPI.approve(
          `Guardrail triggered — ${tripped.length} rule${tripped.length > 1 ? "s" : ""} matched`,
          { detail: reasons },
        );
        if (!approved) {
          const durationMs = Date.now() - startedAt;
          await audit.record({
            code: args.code,
            durationMs,
            success: false,
            result: null,
            error: `Blocked by guardrail: ${tripped.map((r) => r.name).join(", ")}`,
          });
          return {
            content: [
              {
                type: "text" as const,
                text: `Blocked by guardrail (user denied): ${tripped.map((r) => r.name).join(", ")}`,
              },
            ],
            isError: true,
          };
        }
      }

      const result = await executeTool(args.code, {}, tokaAPI);
      const durationMs = Date.now() - startedAt;

      await audit.record({
        code: args.code,
        durationMs,
        success: result.success,
        result: result.value,
        error: result.error,
      });

      if (!result.success) {
        return {
          content: [{ type: "text" as const, text: `Error: ${result.error}` }],
          isError: true,
        };
      }

      const output =
        result.value === undefined
          ? "(no return value)"
          : typeof result.value === "string"
            ? result.value
            : JSON.stringify(result.value, null, 2);

      return {
        content: [{ type: "text" as const, text: output }],
      };
    },
  );

  return createSdkMcpServer({
    name: "toka",
    version: "0.0.3",
    tools: [execTool],
  });
}
