import { exec as execCb } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(execCb);

export function createExecAPI(cwd: string, timeoutMs = 30_000) {
  async function run(command: string): Promise<{
    stdout: string;
    stderr: string;
    code: number;
  }> {
    try {
      const { stdout, stderr } = await execAsync(command, {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
      });
      return { stdout, stderr, code: 0 };
    } catch (err: any) {
      return {
        stdout: err.stdout ?? "",
        stderr: err.stderr ?? err.message,
        code: err.code ?? 1,
      };
    }
  }

  /**
   * Run a command and parse stdout as JSON.
   * Throws if the command fails or output isn't valid JSON.
   */
  async function json<T = unknown>(command: string): Promise<T> {
    const { stdout, stderr, code } = await run(command);
    if (code !== 0) {
      throw new Error(`Command failed (${code}): ${stderr.slice(0, 500)}`);
    }
    try {
      return JSON.parse(stdout) as T;
    } catch {
      const preview = stdout.slice(0, 200).replace(/\n/g, "\\n");
      throw new Error(
        `Command output is not valid JSON: ${preview}${stdout.length > 200 ? "..." : ""}`,
      );
    }
  }

  /**
   * Run a command that's expected to succeed. Throws on non-zero exit
   * with stderr included in the error message. Returns stdout directly.
   *
   * Use this when failure is an error condition you'd want to handle
   * via try/catch. Use run() when you want to inspect exit code yourself.
   *
   *   // instead of this (easy to miss failures):
   *   const r = await toka.exec.run("git log -20");
   *   return r.stdout;  // empty string if git failed
   *
   *   // do this (failures throw loudly):
   *   return await toka.exec.ok("git log -20");
   */
  async function ok(command: string): Promise<string> {
    const { stdout, stderr, code } = await run(command);
    if (code !== 0) {
      const err = stderr.trim().slice(0, 500) || "(no stderr)";
      throw new Error(`\`${command}\` failed (exit ${code}): ${err}`);
    }
    return stdout;
  }

  return { run, json, ok };
}
