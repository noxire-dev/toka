import { createInterface } from "node:readline";

export type ApproveHandler = (
  message: string,
  opts?: { detail?: string },
) => Promise<boolean>;

/**
 * toka.approve() — human-in-the-loop gate.
 *
 * The actual UX is pluggable: CLI mode uses readline, TUI mode uses
 * an in-app modal, --yes auto-approves. The engine doesn't know which
 * is active; it just awaits the handler.
 */
export function createApproveAPI(handler: ApproveHandler): ApproveHandler {
  return handler;
}

/** Auto-approve everything — for --yes / CI mode */
export const autoApproveHandler: ApproveHandler = async (message) => {
  console.log(`\x1b[32m⚠  auto-approved: ${message}\x1b[0m`);
  return true;
};

/**
 * Readline-based approval — for CLI/headless mode (no TUI).
 * Owns stdin directly. Don't use inside Ink.
 */
export const cliApproveHandler: ApproveHandler = (message, opts) => {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log("");
    console.log(`\x1b[33m⚠  APPROVAL NEEDED\x1b[0m`);
    console.log(`\x1b[1m   ${message}\x1b[0m`);
    if (opts?.detail) {
      console.log(
        `\x1b[90m${opts.detail
          .split("\n")
          .map((l) => "   " + l)
          .join("\n")}\x1b[0m`,
      );
    }
    console.log("");
    rl.question(`\x1b[33m   approve? (y/n) \x1b[0m`, (answer) => {
      rl.close();
      const approved = answer.trim().toLowerCase().startsWith("y");
      console.log(
        approved ? `\x1b[32m   ✓ approved\x1b[0m\n` : `\x1b[31m   ✗ denied\x1b[0m\n`,
      );
      resolve(approved);
    });
  });
};

/**
 * Mutable handler reference — lets the TUI swap the approve strategy
 * at runtime without rebuilding the entire API.
 */
export class ApproveHandlerRef {
  private handler: ApproveHandler;

  constructor(initial: ApproveHandler) {
    this.handler = initial;
  }

  set(handler: ApproveHandler): void {
    this.handler = handler;
  }

  async call(message: string, opts?: { detail?: string }): Promise<boolean> {
    return this.handler(message, opts);
  }
}
