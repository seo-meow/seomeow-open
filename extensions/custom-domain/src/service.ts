/**
 * The custom-domain extension for one store of installations: the owner's actions (on, off,
 * domain, reset), the DNS check plus HTTPS probe, periodic re-checks, and the live domains the
 * edge may serve. The CLI, the HTTP service and the tests all go through this class.
 */
import { checkDns, type DnsCheck, type DnsResolver, expectedRecords } from "./dns.js"
import { channelHost, channelKey } from "./domain.js"
import { liveMappings, type Mapping } from "./edge.js"
import { probeDomain, type ProbeOptions, type ProbeResult } from "./probe.js"
import { type InstallationRecord, Registry, type Status, statusOf } from "./state.js"

export class ExtensionOffError extends Error {}
export class NoDomainError extends Error {}

export interface StatusView {
  channel: string
  target: string
  status: Status
  enabled: boolean
  domain: string | null
  records: { cname: string; txt: string } | null
  dns?: InstallationRecord["dns"]
  probe?: InstallationRecord["probe"]
  lostAt?: string
  /** What happens next, in one line. */
  next: string
}

export interface CheckReport {
  status: Status
  dns: DnsCheck
  probe?: ProbeResult
}

const NEXT: Record<Status, string> = {
  off: "turned off: nothing is checked and the edge does not serve the domain (npm run enable)",
  no_domain: "set the domain: npm run cli -- set domain blog.example.com",
  pending_dns: "add the DNS record shown under records, then: npm run check",
  dns_ok: "DNS is right; the edge may now issue the certificate and serve the domain (the team's edge config), then npm run check confirms over HTTPS",
  active: "the blog answers on the domain over HTTPS",
  lost: "the DNS record no longer points to the blog, so the domain was taken off the edge; fix the record and run npm run check",
}

export class CustomDomain {
  constructor(
    readonly registry: Registry,
    private readonly deps: { resolver: DnsResolver; probe?: ProbeOptions },
  ) {}

  /** `Alexandr_Palchikov`, `@x`, `https://x.seomeow.com` -> the installation key `alexandr-palchikov`. */
  static key(channel: string): string {
    return channelKey(channelHost(channel))
  }

  view(channel: string): StatusView {
    const r = this.registry.get(channel)
    const target = channelHost(channel)
    const status = statusOf(r)
    const domain = r?.settings.domain ?? null
    return {
      channel,
      target,
      status,
      enabled: r?.enabled ?? false,
      domain,
      records: domain && r ? expectedRecords(domain, target, r.token) : null,
      ...(r?.dns ? { dns: r.dns } : {}),
      ...(r?.probe ? { probe: r.probe } : {}),
      ...(r?.lostAt ? { lostAt: r.lostAt } : {}),
      next: NEXT[status],
    }
  }

  enable(channel: string): StatusView {
    this.registry.enable(channel)
    return this.view(channel)
  }

  disable(channel: string): StatusView {
    this.registry.disable(channel)
    return this.view(channel)
  }

  setDomain(channel: string, domain: unknown): StatusView {
    this.registry.setDomain(channel, domain)
    return this.view(channel)
  }

  removeDomain(channel: string): StatusView {
    this.registry.removeDomain(channel)
    return this.view(channel)
  }

  reset(channel: string): void {
    this.registry.reset(channel)
  }

  /** DNS check, then (when DNS passes and `probe` is not false) the HTTPS probe through the edge. */
  async check(channel: string, opts: { probe?: boolean } = {}): Promise<CheckReport> {
    const r = this.registry.get(channel)
    if (!r?.enabled) throw new ExtensionOffError(`custom-domain is turned off for ${channel}: nothing is checked. Turn it on: npm run enable`)
    const domain = r.settings.domain
    if (!domain) throw new NoDomainError("no domain set: npm run cli -- set domain blog.example.com")
    const target = channelHost(channel)
    const dns = await checkDns(domain, target, r.token, this.deps.resolver)
    this.registry.recordDns(channel, { ok: dns.ok, domain, ...(dns.method ? { method: dns.method } : {}), problems: dns.problems })
    let probe: ProbeResult | undefined
    if (dns.ok && opts.probe !== false) {
      probe = await probeDomain(domain, target, this.deps.probe)
      this.registry.recordProbe(channel, { outcome: probe.outcome, domain, detail: probe.detail })
    }
    return { status: statusOf(this.registry.get(channel)), dns, ...(probe ? { probe } : {}) }
  }

  /** Re-check every enabled installation with a domain; a failing live domain becomes `lost`. */
  async recheckAll(opts: { probe?: boolean } = {}): Promise<Record<string, CheckReport | { error: string }>> {
    const out: Record<string, CheckReport | { error: string }> = {}
    for (const [channel, r] of Object.entries(this.registry.all())) {
      if (!r.enabled || !r.settings.domain) continue
      try {
        out[channel] = await this.check(channel, opts)
      } catch (e) {
        out[channel] = { error: (e as Error).message }
      }
    }
    return out
  }

  mappings(): Mapping[] {
    return liveMappings(this.registry.all())
  }
}
