/** Lead stores. Leads are personal data: short retention, no export from here, no third parties. */

export const LEAD_TTL_SECONDS = 90 * 24 * 3600

/** Cloudflare KV namespace (binding LEADS). Keys: lead:<channel host>:<time>:<random>. */
export function kvLeadStore(kv) {
  return {
    async add(record) {
      const host = new URL(record.channel).hostname
      const key = `lead:${host}:${Date.now()}:${crypto.randomUUID()}`
      await kv.put(key, JSON.stringify(record), { expirationTtl: LEAD_TTL_SECONDS })
      return "ok"
    },
  }
}

/** In-memory store for tests. */
export function memoryLeadStore() {
  const items = []
  return {
    items,
    async add(record) {
      items.push(record)
      return "ok"
    },
  }
}
