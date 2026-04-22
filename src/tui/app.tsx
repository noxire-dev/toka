import React, { useState, useEffect, useCallback, useRef } from "react";
import { Box, Text, Static, useApp, useInput } from "ink";
import TextInput from "ink-text-input";
import type { TokaAPI, EngineEvent } from "../types.js";
import type { PersonaManager } from "../core/personas.js";
import type { Engine } from "../core/engine.js";
import type { AuditLog } from "../core/audit.js";
import type { ApproveHandlerRef } from "../api/approve.js";
import { renderMarkdown } from "./markdown.js";
import {
  COMMANDS,
  parseSlashCommand,
  findCommand,
  type CommandContext,
} from "./commands.js";

interface Message {
  id: string;
  kind: "user" | "assistant" | "system" | "tool_call" | "error";
  content: string;
}

interface PendingApproval {
  id: string;
  message: string;
  detail?: string;
  resolve: (approved: boolean) => void;
}

interface AppProps {
  tokaAPI: TokaAPI;
  personas: PersonaManager;
  engine: Engine;
  audit: AuditLog;
  initialProjectSummary: string;
  sessionId: string;
  approveRef: ApproveHandlerRef;
}

let _msgCounter = 0;
const nextMsgId = () => `m_${Date.now()}_${_msgCounter++}`;

export function App({
  tokaAPI,
  personas,
  engine,
  audit,
  initialProjectSummary,
  sessionId,
  approveRef,
}: AppProps) {
  const { exit } = useApp();
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [activePersona, setActivePersona] = useState(personas.activeName());
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const approvalRef = useRef<PendingApproval | null>(null);
  approvalRef.current = approval;

  const addMessage = useCallback((kind: Message["kind"], content: string) => {
    setMessages((prev) => [...prev, { id: nextMsgId(), kind, content }]);
  }, []);

  // ─── Wire the TUI approve handler once ───
  useEffect(() => {
    approveRef.set((message, opts) => {
      return new Promise<boolean>((resolve) => {
        setApproval({
          id: nextMsgId(),
          message,
          detail: opts?.detail,
          resolve,
        });
      });
    });
  }, [approveRef]);

  // ─── Greeting on mount ───
  useEffect(() => {
    addMessage(
      "system",
      `**toka v0.0.4** — ${initialProjectSummary}\n_active: **${activePersona}** · session: \`${sessionId}\`_\n\ntype \`/help\` for commands, or just say something.`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Live tool-call events ───
  useEffect(() => {
    const original = (engine as any).onEvent;
    (engine as any).onEvent = (e: EngineEvent) => {
      if (e.type === "tool_called") {
        const code = (e.args.code as string) ?? "";
        addMessage("tool_call", code);
      } else if (e.type === "error") {
        addMessage("error", e.message);
      }
      original?.(e);
    };
    return () => {
      (engine as any).onEvent = original;
    };
  }, [engine, addMessage]);

  const commandCtx: CommandContext = {
    tokaAPI,
    personas,
    engine,
    audit,
    onClear: () => setMessages([]),
    onExit: () => exit(),
    onRefreshBriefing: () => {
      engine.refreshBriefing();
      setActivePersona(personas.activeName());
    },
  };

  const handleSubmit = useCallback(
    async (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) return;
      if (busy) return;
      if (approvalRef.current) return; // block submit during approval

      setInput("");

      // slash command
      const slash = parseSlashCommand(trimmed);
      if (slash) {
        const cmd = findCommand(slash.name);
        if (!cmd) {
          addMessage("error", `Unknown command: /${slash.name}. Try /help.`);
          return;
        }
        addMessage(
          "user",
          `/${slash.name}${slash.args.length ? " " + slash.args.join(" ") : ""}`,
        );
        try {
          const result = await cmd.run(slash.args, commandCtx);
          if (result.output) addMessage("system", result.output);
          setActivePersona(personas.activeName());
        } catch (err: any) {
          addMessage("error", err.message ?? String(err));
        }
        return;
      }

      // regular message → engine
      addMessage("user", trimmed);
      setBusy(true);
      try {
        const response = await engine.run(trimmed);
        if (response) addMessage("assistant", response);
      } catch (err: any) {
        addMessage("error", err.message ?? String(err));
      } finally {
        // always release busy — even if engine throws
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, addMessage, engine, personas, commandCtx],
  );

  // ─── Global keyboard: approval y/n + Ctrl+C ───
  useInput(
    (char, key) => {
      if (key.ctrl && char === "c") {
        // if there's a pending approval, deny it before exit
        const a = approvalRef.current;
        if (a) {
          a.resolve(false);
          setApproval(null);
        }
        exit();
        return;
      }

      // approval modal handling — consumes keys BEFORE TextInput sees them
      const a = approvalRef.current;
      if (a) {
        const c = char.toLowerCase();
        if (c === "y" || (key.return && false)) {
          a.resolve(true);
          setApproval(null);
        } else if (c === "n" || key.escape) {
          a.resolve(false);
          setApproval(null);
        }
      }
    },
    { isActive: true },
  );

  return (
    <Box flexDirection="column">
      <Static items={messages}>
        {(msg) => <MessageView key={msg.id} msg={msg} />}
      </Static>

      {/* Approval modal — big, unambiguous, in-flow */}
      {approval && <ApprovalModal approval={approval} />}

      {/* Busy indicator */}
      {busy && !approval && (
        <Box paddingX={1} marginTop={1}>
          <Text color="cyan">
            <Spinner /> thinking…
          </Text>
        </Box>
      )}

      {/* Input bar */}
      {!approval && (
        <>
          <Box
            borderStyle="round"
            borderColor={busy ? "gray" : "cyan"}
            paddingX={1}
            marginTop={1}
          >
            <Box marginRight={1}>
              <Text bold color={busy ? "gray" : "cyan"}>
                {activePersona} ›
              </Text>
            </Box>
            <Box flexGrow={1}>
              <TextInput
                value={input}
                onChange={setInput}
                onSubmit={handleSubmit}
                placeholder={busy ? "…" : "message, or /command"}
                focus={!busy}
              />
            </Box>
          </Box>
          {input.startsWith("/") && !input.includes(" ") && !busy && (
            <CommandHint filter={input.slice(1)} />
          )}
        </>
      )}
    </Box>
  );
}

// ─── Components ───

function MessageView({ msg }: { msg: Message }) {
  switch (msg.kind) {
    case "user":
      return (
        <Box paddingX={1} marginTop={1}>
          <Box marginRight={1}>
            <Text bold color="cyan">
              you
            </Text>
          </Box>
          <Text>{msg.content}</Text>
        </Box>
      );
    case "assistant":
      return (
        <Box paddingX={1} marginTop={1} flexDirection="column">
          <Text bold color="magenta">
            toka
          </Text>
          <Text>{renderMarkdown(msg.content)}</Text>
        </Box>
      );
    case "system":
      return (
        <Box paddingX={1} marginTop={1}>
          <Text>{renderMarkdown(msg.content)}</Text>
        </Box>
      );
    case "tool_call":
      return (
        <Box paddingX={1}>
          <Text color="yellow">› </Text>
          <Text>{msg.content}</Text>
        </Box>
      );
    case "error":
      return (
        <Box paddingX={1} marginTop={1}>
          <Text color="red">✗ {msg.content}</Text>
        </Box>
      );
    default:
      return null;
  }
}

function ApprovalModal({ approval }: { approval: PendingApproval }) {
  return (
    <Box
      flexDirection="column"
      borderStyle="double"
      borderColor="yellow"
      paddingX={2}
      paddingY={1}
      marginTop={1}
    >
      <Box marginBottom={1}>
        <Text bold color="yellow">
          ⚠  APPROVAL NEEDED
        </Text>
      </Box>
      <Box marginBottom={1}>
        <Text bold>{approval.message}</Text>
      </Box>
      {approval.detail && (
        <Box marginBottom={1} flexDirection="column">
          {approval.detail.split("\n").map((line, i) => (
            <Text key={i} color="gray">
              {line}
            </Text>
          ))}
        </Box>
      )}
      <Box marginTop={1}>
        <Text>press </Text>
        <Text bold color="green">
          y
        </Text>
        <Text> to approve, </Text>
        <Text bold color="red">
          n
        </Text>
        <Text> or </Text>
        <Text bold color="red">
          esc
        </Text>
        <Text> to deny</Text>
      </Box>
    </Box>
  );
}

function CommandHint({ filter }: { filter: string }) {
  const matching = COMMANDS.filter((c) =>
    c.name.toLowerCase().startsWith(filter.toLowerCase()),
  ).slice(0, 6);

  if (matching.length === 0) return null;

  return (
    <Box flexDirection="column" paddingX={2}>
      {matching.map((c) => (
        <Box key={c.name}>
          <Text color="cyan">/{c.name}</Text>
          <Text> — </Text>
          <Text color="white">{c.description}</Text>
        </Box>
      ))}
    </Box>
  );
}

function Spinner() {
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % frames.length), 80);
    return () => clearInterval(t);
  }, []);
  return <Text color="cyan">{frames[i]}</Text>;
}
