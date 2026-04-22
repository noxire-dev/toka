export function createNetAPI() {
  return {
    async fetch(
      url: string,
      options?: RequestInit,
    ): Promise<{ status: number; body: string; headers: Record<string, string> }> {
      const response = await globalThis.fetch(url, {
        ...options,
        signal: AbortSignal.timeout(30_000),
      });

      const body = await response.text();
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });

      return { status: response.status, body, headers };
    },
  };
}
