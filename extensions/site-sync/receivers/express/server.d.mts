export function verifySignature(rawBody: Buffer | string, header: string | null | undefined, secret: string, nowSec?: number): boolean
export function saveToDir(dir: string, publicBase?: string): (data: { action: string; slug: string; publish_mode: string }) => Promise<string | null>
export function seomeowWebhook(opts: { secret: string | undefined; save: (data: never) => Promise<string | null>; seen?: Map<string, string | null> }): (
  req: { body: unknown; get(name: string): string | undefined },
  res: { status(code: number): { json(body: unknown): unknown } },
) => Promise<unknown>
