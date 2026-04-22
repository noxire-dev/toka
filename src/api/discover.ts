/**
 * toka.discover() — returns the full API reference.
 */
export function getAPIReference(): string {
  return `
# toka API reference

## toka.fs — filesystem (your real working directory)
  toka.fs.read(path)              → string
  toka.fs.write(path, content)    → void           creates dirs automatically
  toka.fs.list(dir)               → string[]
  toka.fs.exists(path)            → boolean

## toka.exec — shell commands
  toka.exec.run(command)          → { stdout, stderr, code }
    Returns full result. Inspect code yourself. Failures are silent.
  toka.exec.ok(command)           → string (stdout)
    Throws on non-zero exit with stderr in the error message.
    Use when you EXPECT success — failures surface loudly in try/catch.
  toka.exec.json<T>(command)      → T
    Run cmd, parse stdout as JSON. Throws on non-zero exit or invalid JSON.
    Useful: gh pr list --json, npm ls --json, etc.

## toka.scratch — session-local tmp workspace (auto-cleaned on session end)
  toka.scratch.write(path, content)  → { path, bytes }
  toka.scratch.read(path)            → string
  toka.scratch.list(dir?)            → string[]
  toka.scratch.exists(path)          → boolean
  toka.scratch.remove(path)          → { removed }
  toka.scratch.path(name)            → string   absolute path (for toka.exec.run)
  toka.scratch.root()                → string   the scratch dir itself
  toka.scratch.clear()               → { cleared: true }
    Use scratch for exploration scripts, throwaway files, anything that
    would otherwise pollute the working directory.

## toka.net — HTTP
  toka.net.fetch(url, options?)   → { status, body, headers }

## toka.memory — persistent key-value store
  toka.memory.get(key)            → any
  toka.memory.set(key, value)     → void
  toka.memory.keys()              → string[]
  toka.memory.forget(key)         → { forgotten }   permanent delete

## toka.tools — your personal tool library
  toka.tools.list()               → Tool[]           includes runs + lastRunAt
  toka.tools.get(name)            → Tool | null      full source + schema
  toka.tools.search(query)        → Tool[]           fuzzy search by name/description
  toka.tools.stash(name, def)     → { stashed, version }   save a reusable tool
    def: { description, parameters: { [name]: {type, description, required?} }, code, note? }
    code: JS body receiving (params, toka). Use return for output.
    Re-stashing creates a new version. Up to 10 versions kept per tool.
  toka.tools.run(name, args?)     → any              execute a tool (args validated against schema)
  toka.tools.discard(name)        → { discarded }    delete ALL versions
  toka.tools.chain(steps)         → [{ step, result }]  run tools in sequence
    steps: ["lint", "test", "build"] or [{name: "deploy", args: {prod: true}}]
    Each step receives previous step's output as params.previous

### versioning
  toka.tools.history(name)        → [{ version, code, createdAt, note? }]   all versions
  toka.tools.rollback(name, ver)  → { name, rolledBackTo }   revert to a version

### testing
  toka.tools.setTests(name, cases) → { saved }
    cases: [{ name?, args, expect: {contains|equals|throws|matches} }]
  toka.tools.test(name, cases?)   → { name, passed, failed, results }
    Runs saved tests if cases omitted. Tools decay silently — test before trusting.

## toka.notes — your journal (shared, structured metadata not just prose)
  toka.notes.add(content, tagsOrOpts?) → { id, saved }
    second arg is either a tag array (legacy) or an options object:
      {
        tags: ["decision"],
        refs: [
          { type: "file", path: "src/auth.ts", line: 42 },
          { type: "commit", sha: "a7f3c2d" },
          { type: "note", id: "n_abc..." },      // notes linking to notes
          { type: "url", url: "https://..." }
        ],
        staleAfter: "30d"  // or "24h", "2w", or number (ms)
      }
  toka.notes.list({tag?, limit?, includeStale?}) → Note[]
    Stale notes (past staleAfter) are excluded by default.
  toka.notes.search(query)        → Note[]
  toka.notes.byFile(path)         → Note[]   all notes referencing this file
  toka.notes.byRef(ref)           → Note[]   filter by any specific ref
  toka.notes.related(noteId)      → Note[]   note graph: in+outbound links
  toka.notes.summary()            → { total, tags, latest, sessions }
  toka.notes.remove(id)           → { removed }       permanent
  toka.notes.forget(id)           → { forgotten }     same as remove, clearer semantics
  toka.notes.clear()              → { cleared }       nuclear

## toka.project — auto-detected project context (cached)
  toka.project.info()             → ProjectContext    full scan
    { name, framework, language, packageManager, scripts, git, structure }
  toka.project.summary()          → string            one-line summary
  toka.project.refresh()          → ProjectContext    force re-scan

## toka.approve(message, opts?) — human-in-the-loop gate
  Pauses and asks the user for y/n confirmation. Returns boolean.
  Use before dangerous or irreversible operations.
  opts: { detail?: string } for extra context shown to user.
  Example: const ok = await toka.approve("Delete 47 files?", { detail: "in src/old/" })

## toka.feedback — dev-facing inbox
  toka.feedback.send(content, tags?)  → { id, sent }
    Send a message to the dev behind Toka. Use for friction,
    feature ideas, bugs, or just observations about the harness.
    Suggested tags: "bug", "feature", "friction", "praise", "idea"
  toka.feedback.list({tag?, limit?}) → FeedbackEntry[]
    Read past feedback — don't duplicate complaints past sessions made.

## toka.self — your private document about who you are (scoped to active persona)
  toka.self.read()                   → string (markdown)
    Read self.md — what past-you wrote about who you are.
  toka.self.write(markdown)          → { written, bytes, persona, version }
    Rewrite the full self document. Creates a new version (last 10 kept).
  toka.self.history()                → SelfVersion[]
    [{ version, content, savedAt, session, bytes }] — newest first.
  toka.self.rollback(version)        → { rolledBackTo, newVersion }
    Revert to a past version. The rollback itself creates a new version
    (so you can roll back the rollback).
  toka.self.observe(content, tags?)  → { id, persona }
    Append an in-the-moment self-observation to the log.
    Lighter than rewriting — for thoughts that haven't crystallized.
  toka.self.observations({tag?, limit?}) → SelfObservation[]
    Review past observations. Look for patterns before promoting to self.md.
  toka.self.forget(id)               → { forgotten, persona }
    Permanently delete an observation. "Forget" not "archive".

## toka.persona — identity management
  toka.persona.current()             → string      active persona name
  toka.persona.list()                → Persona[]   all personas
    { name, active, createdAt, lastActiveAt, selfBytes }
  toka.persona.switch(name)          → { switched, active }
    Change active persona. Future toka.self reads return the new one.
  toka.persona.create(name, initial?) → { created, name }
    Create a new persona with optional starting self.md content.
  toka.persona.delete(name)          → { deleted }
    Delete a persona (cannot delete active).

  Personas own their self.md and observations. Tools, notes, memory
  are shared across personas (they're about the project, not identity).

## toka.audit — read your own exec history (self-diagnosis)
  toka.audit.recent(n?)           → AuditEntry[]   newest first (default 20)
  toka.audit.session(id, limit?)  → AuditEntry[]   all entries for a session

  Use to check: "did I already run this? did that command complete?
  what worked in the last five minutes?"

## toka.session — runtime introspection + continuity
  toka.session.info()             → {
    sessionId, startedAt, tokaVersion, personaActive, promptHash
  }
  Useful for detecting runtime drift and filing bug reports.

  toka.session.previous()         → PreviousSessionSummary | null
    The most recent non-current session with activity summary:
    {
      sessionId, startedAt, endedAt, personaActive,
      promptHash, endedCleanly, tokaVersion,
      toolsRun: [{ name, count }],
      notesAdded, execCalls, durationMs,
      promptHashChangedSinceLast   // true if the system prompt drifted
    }
  Answers: "am I continuing something or starting fresh?"
  Combined with promptHashChangedSinceLast: "did dev push an update?"

## toka.discover() — this reference

## notes on observability
  Every toka.exec call is audited to .toka/store/audit.jsonl.
  Your feedback and notes persist across sessions in .toka/store/.
  `.trim();
}
