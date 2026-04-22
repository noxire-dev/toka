import type { Note } from "../types.js";

interface BriefingInput {
  project: {
    name: string | null;
    framework: string | null;
    language: string | null;
    packageManager: string | null;
    scripts: Record<string, string>;
    git: { branch: string | null; dirty: boolean; remoteUrl: string | null };
    structure: string[];
  };
  notes: Note[];
  tools: Array<{
    name: string;
    description: string;
    stashed: boolean;
    runs?: number;
    lastRunAt?: number | null;
  }>;
  self?: string;
  persona?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FRESH_NOTE_DAYS = 7;
const OLD_NOTE_DAYS = 90;
const STALE_TOOL_DAYS = 30;

/**
 * Builds a project briefing that gets injected into the system prompt.
 *
 * Refinements:
 *   - Notes are recency-weighted: fresh first, old notes marked [old]
 *   - Stashed tools show usage (runs + last-used age)
 *   - Unused tools get surfaced to nudge cleanup (stash/discard asymmetry)
 */
export function buildBriefing(input: BriefingInput): string {
  const sections: string[] = [];

  // ─── Self ───
  if (input.self && input.self.trim().length > 0) {
    sections.push("## You (from self.md)");
    if (input.persona) {
      sections.push(`*persona: ${input.persona}*`);
      sections.push("");
    }
    sections.push(input.self.trim());
    sections.push("");
    sections.push("---");
    sections.push("");
  }

  // ─── Project ───
  const p = input.project;
  const projectParts: string[] = [];
  if (p.name) projectParts.push(`**${p.name}**`);
  if (p.framework) projectParts.push(p.framework);
  if (p.language) projectParts.push(p.language);
  if (p.packageManager) projectParts.push(`(${p.packageManager})`);

  if (projectParts.length > 0) {
    let projectLine = `Project: ${projectParts.join(" · ")}`;
    if (p.git.branch) projectLine += ` on \`${p.git.branch}\``;
    if (p.git.dirty) projectLine += ` [uncommitted changes]`;
    sections.push(projectLine);
  }

  const scripts = Object.keys(p.scripts);
  if (scripts.length > 0) {
    const important = scripts.filter((s) =>
      ["dev", "build", "test", "lint", "start", "deploy", "typecheck", "check"].includes(s),
    );
    if (important.length > 0) {
      sections.push(`Scripts: ${important.map((s) => `\`${s}\``).join(", ")}`);
    }
  }

  if (p.structure.length > 0) {
    const dirs = p.structure.filter((s) => s.endsWith("/")).slice(0, 12);
    if (dirs.length > 0) {
      sections.push(`Dirs: ${dirs.map((d) => `\`${d}\``).join(", ")}`);
    }
  }

  // ─── Stashed tools (with usage) ───
  const now = Date.now();
  const stashed = input.tools.filter((t) => t.stashed);
  const freshTools = stashed.filter((t) => {
    if (!t.lastRunAt) return false;
    return now - t.lastRunAt < STALE_TOOL_DAYS * DAY_MS;
  });
  const staleTools = stashed.filter((t) => {
    // never run OR not run in N days
    if (!t.lastRunAt) return true;
    return now - t.lastRunAt >= STALE_TOOL_DAYS * DAY_MS;
  });

  if (freshTools.length > 0) {
    sections.push("");
    sections.push(`**Active tools** (used recently):`);
    for (const t of freshTools.slice(0, 12)) {
      const used = t.lastRunAt ? formatAge(t.lastRunAt) : "never";
      const runs = t.runs ?? 0;
      sections.push(
        `  • \`${t.name}\` — ${t.description} \x1b[90m(${runs} runs, last ${used})\x1b[0m`.replace(/\x1b\[\d+m/g, ""),
      );
    }
  }

  if (staleTools.length > 0) {
    sections.push("");
    sections.push(
      `**Stale tools** (unused ${STALE_TOOL_DAYS}+ days — consider discard):`,
    );
    for (const t of staleTools.slice(0, 8)) {
      const used = t.lastRunAt ? formatAge(t.lastRunAt) : "never run";
      sections.push(`  • \`${t.name}\` — ${t.description} (${used})`);
    }
    if (staleTools.length > 8) {
      sections.push(`  … and ${staleTools.length - 8} more stale`);
    }
  }

  // ─── File hotspots (notes anchored to specific files) ───
  const fileRefCounts = new Map<string, number>();
  for (const note of input.notes) {
    for (const ref of note.refs ?? []) {
      if (ref.type === "file") {
        fileRefCounts.set(ref.path, (fileRefCounts.get(ref.path) ?? 0) + 1);
      }
    }
  }
  if (fileRefCounts.size > 0) {
    sections.push("");
    const top = [...fileRefCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    sections.push(`**File hotspots** (notes anchor here):`);
    for (const [path, count] of top) {
      sections.push(`  ${count}× \`${path}\``);
    }
  }

  // ─── Notes (recency-weighted) ───
  if (input.notes.length > 0) {
    sections.push("");
    const sessionCount = new Set(input.notes.map((n) => n.session)).size;

    const fresh = input.notes.filter((n) => now - n.timestamp < FRESH_NOTE_DAYS * DAY_MS);
    const mid = input.notes.filter(
      (n) =>
        now - n.timestamp >= FRESH_NOTE_DAYS * DAY_MS &&
        now - n.timestamp < OLD_NOTE_DAYS * DAY_MS,
    );
    const old = input.notes.filter((n) => now - n.timestamp >= OLD_NOTE_DAYS * DAY_MS);

    sections.push(
      `Notes from ${sessionCount} past session${sessionCount > 1 ? "s" : ""} (${fresh.length} fresh, ${mid.length} recent, ${old.length} old):`,
    );

    // show fresh notes first, all of them up to 10
    if (fresh.length > 0) {
      sections.push("");
      sections.push(`_fresh — past ${FRESH_NOTE_DAYS} days:_`);
      for (const n of fresh.sort((a, b) => b.timestamp - a.timestamp).slice(0, 10)) {
        const tags = n.tags.length > 0 ? `[${n.tags[0]}]` : "[—]";
        sections.push(`  ${tags} ${n.content} (${formatAge(n.timestamp)})`);
      }
    }

    // show mid-age notes grouped by tag, top per tag
    if (mid.length > 0) {
      sections.push("");
      sections.push(`_recent:_`);
      const byTag = groupByTag(mid);
      const tagOrder = ["architecture", "decision", "learned", "todo", "bug", "pattern"];
      const orderedTags = [
        ...tagOrder.filter((t) => byTag.has(t)),
        ...[...byTag.keys()].filter((t) => !tagOrder.includes(t)),
      ];
      let shown = 0;
      for (const tag of orderedTags) {
        if (shown >= 8) break;
        const top = byTag.get(tag)!.sort((a, b) => b.timestamp - a.timestamp)[0];
        sections.push(`  [${tag}] ${top.content} (${formatAge(top.timestamp)})`);
        shown++;
      }
    }

    // old notes — just a count + prompt to review
    if (old.length > 0) {
      sections.push("");
      sections.push(
        `_${old.length} old note${old.length > 1 ? "s" : ""} (${OLD_NOTE_DAYS}+ days) — use toka.notes.search() if relevant_`,
      );
    }
  }

  if (sections.length === 0) {
    return "New project — no prior context. Explore and leave notes for next time.";
  }

  return sections.join("\n");
}

function groupByTag(notes: Note[]): Map<string, Note[]> {
  const byTag = new Map<string, Note[]>();
  for (const note of notes) {
    for (const tag of note.tags.length > 0 ? note.tags : ["untagged"]) {
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag)!.push(note);
    }
  }
  return byTag;
}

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
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}
