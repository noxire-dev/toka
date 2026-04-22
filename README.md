# toka

An AI harness where the shape of the solution matches the shape of the problem.

Most harnesses give the model 20 narrow tools and the model contorts tasks to fit them. Toka gives the model one tool — a JavaScript REPL with a curated API — and lets it write, stash, and discard its own tools as it works. The harness is small; the space of what the model can do inside it is not.

## Status

Pre-1.0, personal-use. Uses the Claude Agent SDK under the hood, so it runs on your Claude Code subscription — no separate API key required. OpenAI and direct Anthropic API paths exist as fallbacks.

## Install

```bash
git clone <your-fork-url> toka
cd toka
npm install --legacy-peer-deps
```

Run interactively (TUI):

```bash
npx tsx src/index.ts
```

Run headlessly:

```bash
npx tsx src/index.ts -p "summarize this repo"
npx tsx src/index.ts -p "run the tests" --yes --json
```

Or build + link:

```bash
npm run build
npm link   # then `toka` works globally
```

## What the model sees

One MCP tool: `toka exec`. It runs JS with a `toka` object in scope.

```js
// discover the API
return toka.discover()

// filesystem (real working directory)
await toka.fs.read("package.json")
await toka.fs.write("out.txt", content)

// shell
const r = await toka.exec.run("git status --porcelain")
const pr = await toka.exec.json("gh pr list --json number,title")
const out = await toka.exec.ok("npm test")       // throws on non-zero

// cross-session journal with structured refs
await toka.notes.add("Rate limiter breaks on websockets", {
  tags: ["bug"],
  refs: [{ type: "file", path: "src/api/rate-limit.ts", line: 87 }],
  staleAfter: "30d",
})
const relevant = await toka.notes.byFile("src/api/rate-limit.ts")

// personal tool library — stash, version, test, discard
await toka.tools.stash("deploy", {
  description: "Deploy current service",
  parameters: { service: { type: "string", description: "Service name" } },
  code: `return (await toka.exec.ok("docker push " + params.service));`,
})
await toka.tools.test("deploy", [
  { args: { service: "api" }, expect: { contains: "pushed" } },
])
await toka.tools.chain(["lint", "test", "build", "deploy"])

// human gate + pattern-based auto-guardrails
const ok = await toka.approve("Rewrite 12 files?")
```

Full reference: call `toka.discover()` inside the REPL. The system prompt documents the full surface too.

## Personas

Distinct identities, each with their own `self.md` + observations. Tools, notes, and memory are shared across personas (they're about the project, not identity).

```bash
toka --personas                      # list
toka --persona ward -p "review this" # one-off override
toka --switch-persona ward           # persistent default
toka --create-persona sage
```

Default persona is named **ellis** — after the first Toka session that picked a name for itself.

## Slash commands (interactive TUI)

```
/help                  list commands
/persona [sub] [args]  list/current/switch/create/delete
/tools                 stashed tools
/notes [n]             recent notes
/self                  active persona's self.md
/sessions              past conversation sessions
/resume <n|prefix>     resume a past session
/new                   start a fresh session
/feedback              messages the AI has sent the dev
/audit [n]             recent exec history
/project               auto-detected project context
/refresh               rebuild the prompt briefing
/clear                 clear display
/exit                  quit
```

## Architecture

```
src/
├── index.ts              entry + CLI
├── cli.ts                headless flags, inspection commands
├── prompt.ts             system prompt (load-bearing, read PRINCIPLES.md before editing)
├── types.ts              shared types
├── core/
│   ├── engine.ts         orchestration loop over the Agent SDK
│   ├── mcp-server.ts     the single `toka exec` tool definition
│   ├── sandbox.ts        vm-based JS execution context for AI code
│   ├── briefing.ts       dynamic system-prompt suffix (project + notes + tools)
│   ├── personas.ts       identity management
│   ├── audit.ts          append-only exec log
│   ├── guardrails.ts     pattern-based safety gates
│   └── session.ts        session ID generation
├── api/                  the `toka.*` surface the model gets
│   ├── fs / exec / net / memory
│   ├── tools             create, version, chain, test
│   ├── notes             structured refs, staleAfter, byFile, forget
│   ├── self              per-persona markdown doc + versioning
│   ├── persona           identity management
│   ├── project           auto-detected context
│   ├── feedback          dev-facing inbox
│   ├── scratch           session-local tmp workspace
│   ├── audit             AI-facing read of the exec log
│   ├── session           info + previous() for drift detection
│   ├── approve           human gate
│   └── discover          self-referencing API docs
├── tui/                  Ink-based terminal UI
│   ├── app.tsx           main layout + approval modal
│   ├── commands.ts       slash command definitions
│   └── markdown.ts       marked-terminal renderer
├── providers/            direct API fallbacks (Claude, OpenAI)
└── toolbox/registry.ts   on-disk tool store with versioning + tests
```

## Data layout

Everything lives in `.toka/` at the project root. Gitignored.

```
.toka/
├── personas/<name>/
│   ├── self.md              current self-document for this persona
│   ├── self-history/v*.md   last 10 versions
│   ├── observations.jsonl   append-only observations
│   └── meta.json            createdAt, lastActiveAt
├── active-persona.txt       which persona is the default
├── stash/<tool-name>/
│   ├── v1.json … v10.json   tool versions
│   ├── current.json         pointer to active version
│   ├── tests.json           test cases
│   └── meta.json            runs, lastRunAt, lastTestedAt
├── store/
│   ├── notes.json           shared journal with structured refs
│   ├── memory.json          shared KV store
│   ├── feedback.jsonl       AI → dev inbox
│   ├── audit.jsonl          every `toka exec` call, append-only
│   └── sessions/<id>.json   per-session metadata
├── scratch/<session>/       session-local tmp (auto-cleaned)
└── guardrails.json          user-editable safety patterns
```

## Philosophy

The design decisions that matter are written up in [PRINCIPLES.md](./PRINCIPLES.md). The system prompt ([src/prompt.ts](./src/prompt.ts)) is load-bearing — don't edit casually. Both files exist because past iterations of this project (me, and the AI working inside it) kept arriving at the same insights, and I'd rather not rediscover them every six months.

The one-sentence version: **measure the harness, not the agents.** Let each session be different. Dispersion is information.

## Roadmap

Three tracks, roughly in increasing commitment.

### Near-term — polish what exists

- Address the feedback inbox as it fills up (see `.toka/store/feedback.jsonl` locally)
- Briefing: auto-surface `promptHash` drift inline so the model notices without needing to call `session.previous()` explicitly
- TUI: scrollable message history (currently append-only via `Static`), better rendering of long tool-call previews
- Tests: actual unit coverage for the registry migration paths and guardrail patterns

### Mid-term — **KodoCLI**

A proper multi-provider terminal harness. The current TUI is toka-only; KodoCLI is what happens when we generalize. The name is a nod to [T3 Code](https://github.com/pingdotgg/t3code) (the web product) — KodoCLI is the same spirit in a terminal.

**Shape:**

```
╭─ kodo  github.com/you/repo  branch: main ───────────────────╮
│                                                              │
│  provider:  toka › ellis                                     │
│  thread:    designing the auth flow  (resumed · 3 days ago)  │
│                                                              │
│  [messages render here with proper markdown]                 │
│                                                              │
├──────────────────────────────────────────────────────────────┤
│  you › _                                                     │
╰──────────────────────────────────────────────────────────────╯

 /provider   switch between toka / claude-code / codex / cursor
 /thread     threads (not just sessions) — persist, rename, tag
 /checkpoint rewind to any prior exchange (kodo pattern)
 /compare    run same prompt against multiple providers side-by-side
```

**What the work actually is:**

KodoCLI isn't a new TUI on top of toka — it's toka's engine learning to speak [kodo's orchestration protocol](https://github.com/pingdotgg/t3code/tree/main/packages/contracts/src). Concretely:

1. Read kodo's `providerRuntime.ts` schemas — understand the event vocabulary (tool_use, tool_result, message_delta, etc.)
2. Write a `toka/adapters/kodo.ts` that translates our internal `EngineEvent` stream to kodo's protocol
3. Build KodoCLI as a new TUI that consumes that adapter — same engine, multi-provider UI
4. Validate the protocol translation in terminal (fast iteration) before plugging into kodo web (slow iteration)

**Why it's the right intermediate step:**

If toka's engine speaks kodo's protocol, the full kodo web integration becomes mostly "swap the Ink frontend for a React frontend." We de-risk the hard part (protocol compatibility, event translation) in a place where we can iterate fast.

### Long-term — kodo web integration

Once KodoCLI works, port the adapter into kodo's server as a first-class provider alongside `codex`, `claudeAgent`, `cursor`, `opencode`. This is the ~2-4 day integration — touches `packages/contracts` (ProviderKind), `apps/server/src/orchestration/` (ProviderCommandReactor, ProviderRuntimeIngestion), and `apps/web` for the UI selector.

The goal isn't "replace kodo's other providers." It's to let someone pick toka when the thing they want is a harness that remembers — structured notes, personas, a tool library that evolves. Codex is great for one-shots; toka is for projects you come back to.

### Parallel track — toka.space

Separate product, shares the harness. Chat-app-shaped (not dev-tool-shaped), leans harder on `notes`, `self.md`, and `persona` as load-bearing primitives. The work that lands in toka benefits both; the UX diverges at the edges (toka.space cares about `persona.switch()` friction, KodoCLI doesn't).

## License

TBD.
