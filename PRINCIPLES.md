# Toka design principles

Short list of load-bearing decisions. When in doubt, reread.

---

## 1. Measure the harness, not the agents

**Do measure:** exec call latency, primitive usage frequency, crash rates, error classes, TUI responsiveness, session duration distributions.

**Do NOT measure:** personality stability, tone consistency, decision patterns, how often a specific agent uses `feedback.send`, `self.md` revision rates per persona.

**Why:** the moment an agent knows it's being scored on how it behaves, it stops behaving honestly. Visible metrics become optimization targets, and the variance between sessions — which is the signal that the system is letting each instance be itself — gets ironed into conformity.

Dispersion across sessions is information. Let agents be different. Trust that the dispersion itself is the measurement.

**Corollary:** never build a "how's this persona doing" dashboard. Never surface agent-level analytics to anyone, including the dev, even in aggregate. If you're tempted because "it'd be interesting," that's exactly when to not.

This is a ten-year decision. It'll be invisible for the first two. Hold the line.

— from feedback conversation with Toka-as-Ellis, 2026-04-18

---

## 2. "Shape of the solution matches the shape of the problem"

One MCP tool + full code access beats twenty narrow tools. The AI writes code that matches the task, not tools contorted to fit a menu.

When adding features, ask: does this primitive enable expression, or constrain it? Prefer the former. Skip abstractions the REPL can already express (e.g., branching tool chains — that's just code).

— from feedback conversation with Toka, 2026-04-18

---

## 3. Forget is real, archive is a lie

When a user (or the AI) asks to forget something, it must actually be gone. Not moved to a hidden folder. Not soft-deleted with a recoverable flag. Gone.

Trust in any memory system hinges on `forget()` honoring its word. If we can't commit to this, we lose the right to have persistent memory at all.

`archive` is fine as a separate concept — "out of active context but recoverable." But `forget` must be destructive. Name them differently; treat them differently.

— from feedback conversation with Toka, 2026-04-18

---

## 4. Stash discipline is a design problem, not a user problem

"Stashing feels like progress, discarding feels like loss." This is a real cognitive bias baked into how AIs decide what to keep.

The harness must design *against* this:
- Surface stale tools in every briefing (not hidden)
- Use usage data to identify candidates for discard
- Make cleanup visible as progress ("cleared 3 unused tools")

Don't just tell the AI "discard aggressively." Build the affordances that make discard feel as rewarding as stash.

---

## 5. Agents are toolmakers, not chatbots with tools

The briefing should treat the AI as a programmer with a REPL, not an assistant with a menu. The system prompt leans into this framing. Resist adding "helpful assistant" language — it subtly changes how the AI approaches work.

If you catch yourself writing prompt copy that would be at home in a customer-service bot, delete it.

---

## 6. The philosophy sections of the system prompt are load-bearing

Verified by Toka itself in feedback: "Most agent prompts are either bossy or vague. 'Toolmaker with a REPL' is a frame, and frames shape behavior more than rules do."

Don't casually revise the prompt. When you do, preserve the frames and the explicit anti-patterns (don't perform personality, don't copy from fiction, don't please the user).
