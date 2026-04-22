import { listSessions } from "@anthropic-ai/claude-agent-sdk";
import type { TokaAPI } from "../types.js";
import type { PersonaManager } from "../core/personas.js";
import type { Engine } from "../core/engine.js";
import type { AuditLog } from "../core/audit.js";

export interface CommandContext {
  tokaAPI: TokaAPI;
  personas: PersonaManager;
  engine: Engine;
  audit: AuditLog;
  onClear: () => void;
  onExit: () => void;
  onRefreshBriefing: () => void;
}

export interface CommandResult {
  output?: string;
  handled: true;
}

export interface Command {
  name: string;
  description: string;
  usage?: string;
  run(args: string[], ctx: CommandContext): Promise<CommandResult>;
}

export const COMMANDS: Command[] = [
  {
    name: "help",
    description: "Show all slash commands",
    async run(_args, _ctx) {
      const lines = COMMANDS.map(
        (c) => `  **/${c.name}** — ${c.description}${c.usage ? `\n    \`${c.usage}\`` : ""}`,
      );
      return { output: "## slash commands\n\n" + lines.join("\n"), handled: true };
    },
  },
  {
    name: "clear",
    description: "Clear the message history display",
    async run(_args, ctx) {
      ctx.onClear();
      return { handled: true };
    },
  },
  {
    name: "exit",
    description: "Quit",
    async run(_args, ctx) {
      ctx.onExit();
      return { handled: true };
    },
  },
  {
    name: "refresh",
    description: "Rebuild the system-prompt briefing",
    async run(_args, ctx) {
      ctx.onRefreshBriefing();
      return { output: "_briefing refreshed_", handled: true };
    },
  },
  {
    name: "persona",
    description: "Manage personas",
    usage: "/persona [list|switch <name>|create <name>|delete <name>|current]",
    async run(args, ctx) {
      const sub = args[0] ?? "list";
      if (sub === "list" || args.length === 0) {
        const list = await ctx.personas.list();
        const lines = list.map((p) => {
          const marker = p.active ? "●" : "○";
          const hasSelf = p.selfBytes > 0 ? `${p.selfBytes}B self.md` : "blank";
          return `  ${marker} **${p.name}** — ${hasSelf}`;
        });
        return { output: `## personas\n\n${lines.join("\n")}`, handled: true };
      }
      if (sub === "current") {
        return { output: `active: **${ctx.personas.activeName()}**`, handled: true };
      }
      if (sub === "switch" && args[1]) {
        await ctx.personas.switch(args[1]);
        ctx.onRefreshBriefing();
        return { output: `_switched to **${args[1]}**_`, handled: true };
      }
      if (sub === "create" && args[1]) {
        const r = await ctx.personas.create(args[1]);
        return {
          output: r ? `_created **${args[1]}**_` : `_**${args[1]}** already exists_`,
          handled: true,
        };
      }
      if (sub === "delete" && args[1]) {
        await ctx.personas.delete(args[1]);
        return { output: `_deleted **${args[1]}**_`, handled: true };
      }
      return {
        output:
          "usage: `/persona [list|current|switch <name>|create <name>|delete <name>]`",
        handled: true,
      };
    },
  },
  {
    name: "tools",
    description: "List stashed tools",
    async run(args, ctx) {
      const tools = await ctx.tokaAPI.tools.list();
      if (tools.length === 0) return { output: "_no tools stashed_", handled: true };
      const stashed = tools.filter((t) => t.stashed);
      const lines = stashed.map((t) => {
        const runs = t.runs ?? 0;
        return `  • **${t.name}** — ${t.description} _(${runs} runs)_`;
      });
      return {
        output: `## tools (${stashed.length} stashed)\n\n${lines.join("\n")}`,
        handled: true,
      };
    },
  },
  {
    name: "notes",
    description: "Show recent notes",
    usage: "/notes [limit]",
    async run(args, ctx) {
      const limit = args[0] ? parseInt(args[0], 10) : 10;
      const notes = await ctx.tokaAPI.notes.list({ limit });
      if (notes.length === 0) return { output: "_no notes yet_", handled: true };
      const lines = notes.map((n) => {
        const tags = n.tags.length > 0 ? `[${n.tags.join(",")}]` : "[—]";
        return `  ${tags} ${n.content}`;
      });
      return { output: `## notes (${notes.length})\n\n${lines.join("\n")}`, handled: true };
    },
  },
  {
    name: "self",
    description: "Show the active persona's self.md",
    async run(_args, ctx) {
      const content = await ctx.tokaAPI.self.read();
      if (!content.trim()) {
        return {
          output: `_**${ctx.personas.activeName()}** has no self.md yet_`,
          handled: true,
        };
      }
      return { output: content, handled: true };
    },
  },
  {
    name: "feedback",
    description: "Show feedback inbox",
    async run(_args, ctx) {
      const entries = await ctx.tokaAPI.feedback.list({ limit: 20 });
      if (entries.length === 0) return { output: "_inbox empty_", handled: true };
      const lines = entries.map((e) => {
        const tags = e.tags.length > 0 ? `[${e.tags.join(",")}]` : "[—]";
        return `  ${tags} ${e.content}`;
      });
      return {
        output: `## feedback (${entries.length})\n\n${lines.join("\n")}`,
        handled: true,
      };
    },
  },
  {
    name: "audit",
    description: "Show recent tool execution log",
    async run(args, ctx) {
      const limit = args[0] ? parseInt(args[0], 10) : 10;
      const entries = await ctx.audit.read({ limit });
      if (entries.length === 0) return { output: "_no audit entries_", handled: true };
      const lines = entries.map((e) => {
        const status = e.success ? "✓" : "✗";
        const preview = e.code.slice(0, 80).replace(/\n/g, " ");
        return `  ${status} \`${preview}\` _(${e.durationMs}ms)_`;
      });
      return {
        output: `## audit (${entries.length} entries)\n\n${lines.join("\n")}`,
        handled: true,
      };
    },
  },
  {
    name: "project",
    description: "Show project context",
    async run(_args, ctx) {
      const info = await ctx.tokaAPI.project.info();
      return {
        output: "## project\n\n```json\n" + JSON.stringify(info, null, 2) + "\n```",
        handled: true,
      };
    },
  },
  {
    name: "sessions",
    description: "List past conversation sessions",
    usage: "/sessions [limit]",
    async run(args, _ctx) {
      const limit = args[0] ? parseInt(args[0], 10) : 15;
      try {
        const sessions = await listSessions({ dir: process.cwd(), limit });
        if (sessions.length === 0) {
          return { output: "_no past sessions in this project_", handled: true };
        }
        const lines = sessions.map((s, i) => {
          const age = formatAge(s.lastModified);
          const summary = s.summary.length > 70
            ? s.summary.slice(0, 67) + "..."
            : s.summary;
          const idShort = s.sessionId.slice(0, 8);
          return `  **${i + 1}.** \`${idShort}\` _(${age})_ — ${summary}`;
        });
        return {
          output: `## sessions (${sessions.length})\n\n${lines.join("\n")}\n\n_resume with_ \`/resume <number>\` _or_ \`/resume <id-prefix>\``,
          handled: true,
        };
      } catch (err: any) {
        return {
          output: `_could not list sessions: ${err.message}_`,
          handled: true,
        };
      }
    },
  },
  {
    name: "resume",
    description: "Resume a past session by number or ID prefix",
    usage: "/resume <number|id-prefix>",
    async run(args, ctx) {
      if (!args[0]) {
        return {
          output: "usage: `/resume <number>` or `/resume <id-prefix>` — use `/sessions` to list",
          handled: true,
        };
      }

      try {
        const sessions = await listSessions({ dir: process.cwd(), limit: 50 });
        let target = undefined;

        // try number first
        const asNum = parseInt(args[0], 10);
        if (!isNaN(asNum) && asNum >= 1 && asNum <= sessions.length) {
          target = sessions[asNum - 1];
        } else {
          // match by id prefix
          target = sessions.find((s) =>
            s.sessionId.toLowerCase().startsWith(args[0].toLowerCase()),
          );
        }

        if (!target) {
          return {
            output: `_no session matches_ \`${args[0]}\`. _use_ \`/sessions\` _to list._`,
            handled: true,
          };
        }

        ctx.engine.resumeSession(target.sessionId);
        ctx.onClear();
        return {
          output: `_resumed session_ \`${target.sessionId.slice(0, 8)}\`\n\n**${target.summary}**`,
          handled: true,
        };
      } catch (err: any) {
        return {
          output: `_could not resume: ${err.message}_`,
          handled: true,
        };
      }
    },
  },
  {
    name: "new",
    description: "Start a fresh conversation (abandon current session)",
    async run(_args, ctx) {
      ctx.engine.newSession();
      ctx.onClear();
      return { output: "_started a fresh conversation_", handled: true };
    },
  },
];

function formatAge(timestamp: number): string {
  const ms = Date.now() - timestamp;
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

export function findCommand(name: string): Command | undefined {
  return COMMANDS.find((c) => c.name === name);
}

/** Returns null if input isn't a slash command. */
export function parseSlashCommand(
  input: string,
): { name: string; args: string[] } | null {
  if (!input.startsWith("/")) return null;
  const parts = input.slice(1).trim().split(/\s+/);
  const name = parts[0];
  if (!name) return null;
  return { name, args: parts.slice(1) };
}
