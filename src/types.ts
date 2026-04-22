// ─── Tool Schema ───
export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, ParameterDef>;
}

export interface ParameterDef {
  type: "string" | "number" | "boolean" | "object" | "array";
  description: string;
  required?: boolean;
  default?: unknown;
}

// ─── Tool (what AI creates and stashes) ───
export interface Tool {
  schema: ToolSchema;
  code: string;
  createdAt: number;
  stashed: boolean;
}

// ─── Note (AI's journal entry) ───
export type NoteRef =
  | { type: "file"; path: string; line?: number }
  | { type: "commit"; sha: string }
  | { type: "note"; id: string }
  | { type: "url"; url: string };

export interface Note {
  id: string;
  content: string;
  tags: string[];
  refs: NoteRef[];
  timestamp: number;
  session: string;
  /** ms from timestamp after which the briefing stops surfacing this by default */
  staleAfter?: number;
}

export interface NoteAddOpts {
  tags?: string[];
  refs?: NoteRef[];
  /** Accepts a duration string ("7d", "30d", "24h") or ms. */
  staleAfter?: string | number;
}

// ─── Project Context ───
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
  structure: string[];
  nodeVersion: string | null;
  description: string | null;
}

// ─── Provider Interface (for direct API fallback) ───
export interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
  toolCalls?: ToolCall[];
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ProviderConfig {
  provider: "claude" | "openai" | "custom";
  model: string;
  apiKey: string;
  baseUrl?: string;
}

export interface AIProvider {
  chat(messages: Message[], tools: ToolSchema[]): Promise<Message>;
}

// ─── Toka API (what AI sees inside code execution) ───
export interface TokaAPI {
  fs: {
    read(path: string): Promise<string>;
    write(path: string, content: string): Promise<void>;
    list(dir: string): Promise<string[]>;
    exists(path: string): Promise<boolean>;
  };
  exec: {
    run(command: string): Promise<{ stdout: string; stderr: string; code: number }>;
    json<T = unknown>(command: string): Promise<T>;
    /** Throws on non-zero exit with stderr in the message. Returns stdout. */
    ok(command: string): Promise<string>;
  };
  scratch: {
    write(path: string, content: string): Promise<{ path: string; bytes: number }>;
    read(path: string): Promise<string>;
    list(dir?: string): Promise<string[]>;
    exists(path: string): Promise<boolean>;
    remove(path: string): Promise<{ removed: string }>;
    path(name: string): string;
    root(): string;
    clear(): Promise<{ cleared: true }>;
  };
  net: {
    fetch(
      url: string,
      options?: RequestInit,
    ): Promise<{ status: number; body: string; headers: Record<string, string> }>;
  };
  memory: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    keys(): Promise<string[]>;
    /** Permanently delete a key. "Forget" not "archive". */
    forget(key: string): Promise<{ forgotten: boolean }>;
  };
  tools: {
    list(): Promise<
      Array<{
        name: string;
        description: string;
        stashed: boolean;
        parameters: Record<string, unknown>;
        runs?: number;
        lastRunAt?: number | null;
      }>
    >;
    get(name: string): Promise<{
      name: string;
      description: string;
      parameters: Record<string, unknown>;
      code: string;
      stashed: boolean;
    } | null>;
    search(query: string): Promise<
      Array<{ name: string; description: string; score: number; stashed: boolean }>
    >;
    stash(
      name: string,
      def: {
        description: string;
        parameters: Record<string, unknown>;
        code: string;
        note?: string;
      },
    ): Promise<{ stashed: string; version: number }>;
    discard(name: string): Promise<{ discarded: string }>;
    run(name: string, args?: Record<string, unknown>): Promise<unknown>;
    chain(
      steps: Array<string | { name: string; args?: Record<string, unknown> }>,
    ): Promise<Array<{ step: string; result: unknown }>>;
    history(name: string): Promise<
      Array<{ version: number; code: string; createdAt: number; note?: string }>
    >;
    rollback(name: string, version: number): Promise<{ name: string; rolledBackTo: number }>;
    setTests(
      name: string,
      tests: Array<{
        name?: string;
        args: Record<string, unknown>;
        expect:
          | { contains: string }
          | { equals: unknown }
          | { throws: boolean }
          | { matches: string };
      }>,
    ): Promise<{ saved: number }>;
    test(
      name: string,
      tests?: Array<{
        name?: string;
        args: Record<string, unknown>;
        expect:
          | { contains: string }
          | { equals: unknown }
          | { throws: boolean }
          | { matches: string };
      }>,
    ): Promise<{
      name: string;
      passed: number;
      failed: number;
      results: Array<{ caseName: string; ok: boolean; error?: string; actual?: unknown }>;
    }>;
  };
  notes: {
    add(
      content: string,
      tagsOrOpts?: string[] | NoteAddOpts,
    ): Promise<{ id: string; saved: true }>;
    list(opts?: {
      tag?: string;
      limit?: number;
      includeStale?: boolean;
    }): Promise<Note[]>;
    search(query: string): Promise<Note[]>;
    byFile(path: string): Promise<Note[]>;
    byRef(ref: NoteRef): Promise<Note[]>;
    related(noteId: string): Promise<Note[]>;
    summary(): Promise<{
      total: number;
      tags: string[];
      latest: string | null;
      sessions: number;
    }>;
    remove(id: string): Promise<{ removed: boolean }>;
    /** Alias for remove() — semantically signals "actually gone, not archived". */
    forget(id: string): Promise<{ forgotten: boolean }>;
    clear(): Promise<{ cleared: number }>;
  };
  project: {
    info(): Promise<ProjectContext>;
    refresh(): Promise<ProjectContext>;
    summary(): Promise<string>;
  };
  feedback: {
    send(content: string, tags?: string[]): Promise<{ id: string; sent: true }>;
    list(opts?: { tag?: string; limit?: number }): Promise<
      Array<{
        id: string;
        timestamp: number;
        session: string;
        content: string;
        tags: string[];
      }>
    >;
  };
  self: {
    read(): Promise<string>;
    write(
      markdown: string,
    ): Promise<{ written: true; bytes: number; persona: string; version: number }>;
    history(): Promise<
      Array<{
        version: number;
        content: string;
        savedAt: number;
        session: string;
        bytes: number;
      }>
    >;
    rollback(
      version: number,
    ): Promise<{ name: string; rolledBackTo: number; newVersion: number }>;
    observe(content: string, tags?: string[]): Promise<{ id: string; persona: string }>;
    observations(opts?: { tag?: string; limit?: number }): Promise<
      Array<{
        id: string;
        timestamp: number;
        session: string;
        content: string;
        tags: string[];
      }>
    >;
    forget(id: string): Promise<{ forgotten: boolean; persona: string }>;
  };
  persona: {
    current(): string;
    list(): Promise<
      Array<{
        name: string;
        active: boolean;
        createdAt: number;
        lastActiveAt: number | null;
        selfBytes: number;
      }>
    >;
    switch(name: string): Promise<{ switched: true; active: string }>;
    create(name: string, initialSelf?: string): Promise<{ created: boolean; name: string }>;
    delete(name: string): Promise<{ deleted: string }>;
  };
  audit: {
    recent(n?: number): Promise<
      Array<{
        id: string;
        timestamp: number;
        session: string;
        code: string;
        durationMs: number;
        success: boolean;
        resultPreview: string;
        error?: string;
      }>
    >;
    session(
      sessionId: string,
      limit?: number,
    ): Promise<
      Array<{
        id: string;
        timestamp: number;
        session: string;
        code: string;
        durationMs: number;
        success: boolean;
        resultPreview: string;
        error?: string;
      }>
    >;
  };
  session: {
    info(): {
      sessionId: string;
      startedAt: number;
      tokaVersion: string;
      personaActive: string;
      promptHash: string;
    };
    /**
     * The most recent non-current session with activity summary.
     * Use to answer "am I continuing something or starting fresh?"
     */
    previous(): Promise<{
      sessionId: string;
      startedAt: number;
      endedAt: number | null;
      personaActive: string;
      promptHash: string;
      endedCleanly: boolean;
      tokaVersion: string;
      toolsRun: Array<{ name: string; count: number }>;
      notesAdded: number;
      execCalls: number;
      durationMs: number | null;
      promptHashChangedSinceLast?: boolean;
    } | null>;
  };
  approve(message: string, opts?: { detail?: string }): Promise<boolean>;
  discover(): string;
}

// ─── Engine Events ───
export type EngineEvent =
  | { type: "thinking"; content: string }
  | { type: "tool_called"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; name: string; result: unknown }
  | { type: "response"; content: string }
  | { type: "error"; message: string };
