# Toka Improvement Plan

Synthesized from two feedback conversations with Toka (Claude running inside the harness) and dev-side analysis.

## Guiding principles (from Toka's own words)

1. **"The shape of the solution matches the shape of the problem."** Don't add tool surface that reshapes how the AI thinks. Sharpen primitives instead.
2. **"Quality of the toka API surface IS the quality of the harness."** Every rough edge in the API is friction the AI hits constantly.
3. **"Tools decay silently; I'd like them to fail loudly."** Silent decay is the enemy. Build mechanisms that surface rot.
4. **"Stashing feels like progress, discarding feels like loss."** Design against this asymmetry.

---

## Phase 1 — Close the feedback loop (do this first)

The goal: establish channels so Toka and the audit trail keep improving the plan itself.

### 1.1 `toka.feedback(msg, tags?)` 🔴
Dev-facing inbox. Toka dumps observations during use to `.toka/feedback.jsonl`.

```js
await toka.feedback("toka.exec.run timeout is too short for npm installs", ["bug"])
await toka.feedback("wish I could await user input mid-tool", ["feature"])
```

- **Why:** Toka asked for this directly. Creates a continuous improvement loop.
- **Effort:** 1 file, ~30 lines.
- **Format:** append-only JSONL with timestamp, session, content, tags.
- **Access:** dev reads `.toka/feedback.jsonl` when they want signal.

### 1.2 Audit log 🔴
Structured log of every `toka exec` call: code run, result, duration, tools created/used.

- Writes to `.toka/audit.jsonl` (append-only).
- Entry: `{ timestamp, session, code, result_preview, tools_touched, duration_ms, error? }`.
- **Why:** Observability. "What did Toka do while I wasn't looking?" Also unlocks session replay later.
- **Effort:** add wrapper in `mcp-server.ts`, ~40 lines.

---

## Phase 2 — Reliability (the "trust" layer)

The goal: make Toka safe enough to use on production code daily.

### 2.1 Schema validation on `tool.run()` 🔴
Currently schemas exist but aren't enforced at runtime. Validate args against tool's parameter schema before executing.

- Restores the "structured affordance" Toka said it missed.
- Fail fast with clear error: `Tool "deploy" missing required param: service (string)`.
- **Effort:** ~30 lines in `api/tools.ts`.

### 2.2 Tool versioning + rollback 🔴
When a tool is updated, keep old versions. `toka.tools.history(name)` lists versions, `toka.tools.rollback(name, v)` reverts.

- Storage: `.toka/stash/<name>.json` becomes `.toka/stash/<name>/v1.json, v2.json, current.json`.
- Keeps last 10 versions.
- **Why:** safety net. Tools evolve, things break. Recovery should be trivial.
- **Effort:** rewrite `toolbox/registry.ts`, ~120 lines.

### 2.3 `toka.tools.test(name, cases)` 🔴
Attach test cases to stashed tools. Run on stash, run before first use in a new session.

```js
await toka.tools.test("deploy", [
  { args: { service: "api" }, expect: { contains: "pushed" } },
  { args: { service: "" }, expect: { throws: true } },
])
// only stashes if tests pass
```

- Test results cached with tool definition.
- Stale test warning if tool hasn't been tested in N sessions.
- **Why:** "Tools decay silently; I'd like them to fail loudly." Directly addresses tool rot.
- **Effort:** ~80 lines + registry schema update.

### 2.4 Auto-guardrails 🔴
Pattern-based approval triggers. Even if Toka doesn't call `toka.approve()`, dangerous commands get auto-gated.

Built-in patterns (user-configurable):
- `rm -rf`, `rm -r`
- `DROP TABLE`, `TRUNCATE`, `DELETE FROM` (without WHERE)
- `git push --force`, `git push -f`
- `git reset --hard` to non-HEAD
- Writes to `.env*`
- Any network command to production domains (user-configured)

When triggered: prompts user y/n, same UX as `toka.approve()`.

- Config: `.toka/guardrails.json` (user-editable).
- **Why:** Trust. `toka.approve()` is reactive; guardrails are proactive.
- **Effort:** ~100 lines + config loader.

---

## Phase 3 — Ergonomics (the "nice to use" layer)

The goal: sand down the friction Toka hits constantly.

### 3.1 `toka.exec.json(cmd)` 🟡
Auto-parses JSON stdout. Throws on non-JSON. Saves boilerplate.

```js
const status = await toka.exec.json("gh pr list --json number,title")
```

- **Effort:** 10 lines in `api/exec.ts`.

### 3.2 `toka.scratch.*` 🟡
Session-local tmp directory for exploration. Auto-cleans on session end.

```js
await toka.scratch.write("exploration.js", code)
const all = await toka.scratch.list()
// wiped when session ends
```

- Lives in `.toka/scratch/<session_id>/`.
- Keeps repo clean during exploration.
- **Why:** "I don't want to pollute the user's working directory or git status."
- **Effort:** ~40 lines.

### 3.3 Briefing refinements 🟡
Two changes to address the stash/discard asymmetry and note staleness:

**a) Recency-weighted notes.** Recent notes bold, old ones dim. Notes >90 days old get labeled `[old]`.

**b) Stale tools surfacing.** Briefing shows "Unused in last 10 sessions: [tool_a, tool_b]". Makes cleanup feel like progress, not loss.

- Requires usage tracking on tools (timestamp last-used).
- **Why:** "Stashing feels like progress, discarding feels like loss." Design against it.
- **Effort:** ~60 lines in `core/briefing.ts` + usage tracking in registry.

---

## Phase 4 — Longevity (long-session viability)

The goal: Toka stays useful for hours-long sessions and grows gracefully across months.

### 4.1 `toka.context.warn(text)` 🟢
Rough token estimate (length / 4) with honest framing. Warns before large file reads.

```js
const { estimatedTokens, warning } = toka.context.warn(bigFile)
if (warning) { /* maybe summarize first */ }
```

- Honest: "estimated ~12000 tokens, may be inaccurate".
- **Why:** "I can't tell when I'm burning context." Toka wastes money silently.
- **Effort:** 20 lines.

### 4.2 Global stash `~/.toka/global/` 🟢
Tools stashed here are available in every project.

- `toka.tools.stash("format_json", { ..., global: true })`
- Briefing shows global + project tools separately.
- **Why:** Some tools are universal (format_json, git_commit_msg, etc.).
- **Effort:** ~50 lines + registry changes.

### 4.3 Usage-based stash management 🟢
Auto-promotion and auto-demotion:

- **Promotion:** inline code written 3+ times → suggest stashing.
- **Demotion:** stashed tool unused for 30 days → briefing flags for discard.
- Requires tracking: per-tool usage counter + last-used timestamp.

- **Why:** "I don't always know what future-me will want." Let observed behavior decide.
- **Effort:** ~80 lines. Builds on Phase 3.3 usage tracking.

---

## Explicitly skipped (with reasoning)

### Branching chains ❌
Toka asked for `tools.chain` with branching logic. **Skip.**

Branching chains reinvent control flow. If you need `A → B or C → D`, that's code — write it in the REPL or stash a tool whose body does the branching. Linear chains are pipelines (good abstraction). Branching chains are programs (bad abstraction).

Principle: don't add surface that the AI can already express via code.

---

## Positioning notes (from Toka's insights)

- **Tagline candidate:** "The shape of the solution matches the shape of the problem." (from Toka verbatim)
- **Core pitch:** Not "AI writes its own tools" (mechanism) but "programming, not filling out forms" (value).
- **Target user framing:** Developers who want an AI that gets better at their project over time, not another chatbot.

---

## Phase order rationale

1. **Phase 1 first** because the feedback channel makes every subsequent decision better-informed.
2. **Phase 2** before 3/4 because reliability is the gate to real use. Nobody adopts an unreliable harness.
3. **Phase 3** next because ergonomics compound — every friction removed multiplies over time.
4. **Phase 4** last because these are "v1.0" features, not "MVP" features.

---

## Rough effort estimate

| Phase | Items | Rough LoC | Risk |
|-------|-------|-----------|------|
| 1     | 2     | ~70       | low  |
| 2     | 4     | ~330      | medium (registry rewrite for versioning) |
| 3     | 3     | ~110      | low  |
| 4     | 3     | ~150      | low-medium |

Total: ~660 LoC on top of ~1800 existing. Manageable.
