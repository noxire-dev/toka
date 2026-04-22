import { query } from "@anthropic-ai/claude-agent-sdk";
import type { TokaAPI, EngineEvent } from "../types.js";
import { buildTokaServer } from "./mcp-server.js";
import { buildBriefing } from "./briefing.js";
import type { AuditLog } from "./audit.js";
import type { Guardrails } from "./guardrails.js";

export class Engine {
  private tokaAPI: TokaAPI;
  private audit: AuditLog;
  private guardrails: Guardrails;
  private autoApprove: boolean;
  private basePrompt: string;
  private onEvent?: (event: EngineEvent) => void;
  private maxTurns: number;
  private sdkSessionId?: string;
  private briefingCache: string | null = null;

  constructor(opts: {
    tokaAPI: TokaAPI;
    audit: AuditLog;
    guardrails: Guardrails;
    systemPrompt: string;
    onEvent?: (event: EngineEvent) => void;
    maxTurns?: number;
    resumeSessionId?: string;
    autoApprove?: boolean;
  }) {
    this.tokaAPI = opts.tokaAPI;
    this.audit = opts.audit;
    this.guardrails = opts.guardrails;
    this.autoApprove = opts.autoApprove ?? false;
    this.basePrompt = opts.systemPrompt;
    this.onEvent = opts.onEvent;
    this.maxTurns = opts.maxTurns ?? 30;
    this.sdkSessionId = opts.resumeSessionId;
  }

  private emit(event: EngineEvent) {
    this.onEvent?.(event);
  }

  private async getSystemPrompt(): Promise<string> {
    if (!this.briefingCache) {
      try {
        const [project, notes, tools, self] = await Promise.all([
          this.tokaAPI.project.info(),
          this.tokaAPI.notes.list({ limit: 30 }),
          this.tokaAPI.tools.list(),
          this.tokaAPI.self.read(),
        ]);
        const persona = this.tokaAPI.persona.current();

        this.briefingCache = buildBriefing({ project, notes, tools, self, persona });
      } catch {
        this.briefingCache = "New project — no prior context.";
      }
    }

    return `${this.basePrompt}

## BRIEFING (auto-generated)

${this.briefingCache}`;
  }

  refreshBriefing() {
    this.briefingCache = null;
  }

  /**
   * The current source text used as the system prompt (base prompt + cached briefing).
   * Used by toka.session.info() for drift detection.
   */
  getPromptSource(): string {
    return `${this.basePrompt}\n\n## BRIEFING\n\n${this.briefingCache ?? ""}`;
  }

  async run(userMessage: string): Promise<string> {
    const tokaServer = buildTokaServer(
      this.tokaAPI,
      this.audit,
      this.guardrails,
      this.autoApprove,
    );
    const systemPrompt = await this.getSystemPrompt();

    const result = query({
      prompt: userMessage,
      options: {
        systemPrompt,
        maxTurns: this.maxTurns,
        mcpServers: { toka: tokaServer },
        allowedTools: ["mcp__toka__*"],
        permissionMode: "default",
        tools: [],
        ...(this.sdkSessionId ? { resume: this.sdkSessionId } : {}),
      },
    });

    let finalResult = "";

    for await (const message of result) {
      if (message.type === "assistant") {
        const content = message.message.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === "text" && block.text) {
              this.emit({ type: "thinking", content: block.text });
            }
            if (block.type === "tool_use") {
              const input = block.input as Record<string, unknown>;
              const code = (input.code as string) ?? "";
              const preview = code.length > 120 ? code.slice(0, 117) + "..." : code;
              this.emit({
                type: "tool_called",
                name: "toka",
                args: { code: preview },
              });
            }
          }
        }
      }

      if (message.type === "result") {
        this.sdkSessionId = message.session_id;
        if (message.subtype === "success") {
          finalResult = message.result;
          this.emit({ type: "response", content: message.result });
        } else {
          const errMsg = `Session ended: ${message.subtype}`;
          this.emit({ type: "error", message: errMsg });
          finalResult = errMsg;
        }
      }
    }

    return finalResult;
  }

  getSessionId(): string | undefined {
    return this.sdkSessionId;
  }

  /** Switch to a specific past session (resume it) */
  resumeSession(sdkSessionId: string): void {
    this.sdkSessionId = sdkSessionId;
  }

  /** Clear session ID — next run starts a fresh conversation */
  newSession(): void {
    this.sdkSessionId = undefined;
  }
}
