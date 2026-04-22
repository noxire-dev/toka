import vm from "node:vm";
import type { TokaAPI } from "../types.js";

export interface SandboxResult {
  success: boolean;
  value: unknown;
  error?: string;
}

/**
 * Executes AI-written code in a vm context.
 *
 * The code has access to:
 *   - `toka` — the full toka API
 *   - `params` — arguments (when running stashed tools)
 *   - Standard JS globals (JSON, Math, Date, etc.)
 */
export async function executeTool(
  code: string,
  params: Record<string, unknown>,
  toka: TokaAPI,
  timeoutMs = 30_000,
): Promise<SandboxResult> {
  try {
    // wrap in async IIFE — code can use `return` and `await`
    const wrapped = `
      (async (params, toka) => {
        ${code}
      })
    `;

    const context = vm.createContext({
      // toka API available as global too (not just function param)
      toka,
      // standard globals
      console: {
        log: (...args: unknown[]) => console.log("[toka]", ...args),
        error: (...args: unknown[]) => console.error("[toka]", ...args),
        warn: (...args: unknown[]) => console.warn("[toka]", ...args),
      },
      JSON,
      Math,
      Date,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Map,
      Set,
      RegExp,
      Error,
      TypeError,
      RangeError,
      Promise,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      encodeURIComponent,
      decodeURIComponent,
      encodeURI,
      decodeURI,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      URL,
      URLSearchParams,
      Buffer,
      TextEncoder,
      TextDecoder,
      structuredClone,
    });

    const script = new vm.Script(wrapped);
    const fn = script.runInContext(context, { timeout: timeoutMs });
    const value = await fn(params, toka);

    return { success: true, value };
  } catch (err: any) {
    return {
      success: false,
      value: null,
      error: err.message ?? String(err),
    };
  }
}
