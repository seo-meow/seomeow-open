import assert from "node:assert/strict"
import { test } from "node:test"
import { devFetch, guardedLookup, nodeGuardedFetch } from "../dev/node-transport.js"
import { SafeFetchError, checkUrl, isPrivateAddress, safeFetch } from "../src/lib/safe-fetch.js"
import { channelOrigin } from "../src/lib/seomeow-api.js"

const blocked = (fn, code) => assert.throws(fn, (e) => e instanceof SafeFetchError && (!code || e.code === code))

test("checkUrl allows https channel blogs only", () => {
  assert.equal(checkUrl("https://alexandr-palchikov.seomeow.com/api/v1/channel").hostname, "alexandr-palchikov.seomeow.com")
  blocked(() => checkUrl("http://alexandr-palchikov.seomeow.com/api/v1/channel"))
  blocked(() => checkUrl("https://user:pass@a.seomeow.com/"))
  blocked(() => checkUrl("https://a.seomeow.com:8443/"))
  blocked(() => checkUrl("https://seomeow.com.evil.example/"))
  blocked(() => checkUrl("https://evil.example/"))
  blocked(() => checkUrl("https://evilseomeow.com/"))
  blocked(() => checkUrl("not a url"), "invalid")
  blocked(() => checkUrl("file:///etc/passwd"))
})

test("checkUrl refuses private, loopback, link-local, CGNAT and metadata addresses in every spelling", () => {
  for (const host of ["127.0.0.1", "2130706433", "0x7f000001", "0177.0.0.1", "127.1", "10.0.0.1", "172.16.5.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "[::1]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]", "[fd00:ec2::254]", "[fe80::1]", "[64:ff9b::a9fe:a9fe]", "[2002:7f00:1::]"]) {
    blocked(() => checkUrl(`https://${host}/`, { allowHosts: [host.replace(/^\[|\]$/g, "")] }))
  }
})

test("checkUrl refuses local names even when a suffix would match", () => {
  blocked(() => checkUrl("https://localhost/"))
  blocked(() => checkUrl("https://metadata.google.internal/", { allowSuffixes: [".internal"] }))
  blocked(() => checkUrl("https://intranet/"))
})

test("custom hosts work only when the operator lists them", () => {
  blocked(() => checkUrl("https://blog.example.com/"))
  assert.ok(checkUrl("https://blog.example.com/", { allowHosts: ["blog.example.com"] }))
})

test("isPrivateAddress table", () => {
  const priv = ["10.1.2.3", "100.127.255.255", "127.0.0.53", "169.254.0.1", "172.31.255.255", "192.168.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fe80::abcd", "ff02::1", "::ffff:10.0.0.1", "2001:db8::1", "garbage"]
  const pub = ["8.8.8.8", "1.1.1.1", "100.128.0.1", "172.32.0.1", "2a00:1450:4001:80b::200e", "2606:4700::1111"]
  for (const ip of priv) assert.equal(isPrivateAddress(ip), true, ip)
  for (const ip of pub) assert.equal(isPrivateAddress(ip), false, ip)
})

function fakeFetch(routes) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, init })
    const route = routes[url]
    if (!route) throw new Error(`unexpected ${url}`)
    return typeof route === "function" ? route(init) : route()
  }
  impl.calls = calls
  return impl
}

test("safeFetch reads JSON from an allowed host without following redirects automatically", async () => {
  const f = fakeFetch({ "https://a.seomeow.com/api/v1/channel": () => new Response('{"ok":true}', { status: 200 }) })
  const res = await safeFetch("https://a.seomeow.com/api/v1/channel", { fetch: f })
  assert.equal(res.status, 200)
  assert.equal(JSON.parse(res.text).ok, true)
  assert.equal(f.calls[0].init.redirect, "manual")
})

test("safeFetch refuses a redirect to a private address or a foreign host", async () => {
  const toMeta = fakeFetch({ "https://a.seomeow.com/x": () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest/meta-data/" } }) })
  await assert.rejects(safeFetch("https://a.seomeow.com/x", { fetch: toMeta }), SafeFetchError)
  const toHttp = fakeFetch({ "https://a.seomeow.com/x": () => new Response(null, { status: 301, headers: { location: "http://a.seomeow.com/y" } }) })
  await assert.rejects(safeFetch("https://a.seomeow.com/x", { fetch: toHttp }), SafeFetchError)
  const toForeign = fakeFetch({ "https://a.seomeow.com/x": () => new Response(null, { status: 307, headers: { location: "https://evil.example/" } }) })
  await assert.rejects(safeFetch("https://a.seomeow.com/x", { fetch: toForeign }), SafeFetchError)
})

test("safeFetch follows at most 3 redirects within the allowlist", async () => {
  const hop = (to) => () => new Response(null, { status: 302, headers: { location: to } })
  const ok = fakeFetch({ "https://a.seomeow.com/1": hop("/2"), "https://a.seomeow.com/2": () => new Response("{}", { status: 200 }) })
  assert.equal((await safeFetch("https://a.seomeow.com/1", { fetch: ok })).url, "https://a.seomeow.com/2")
  const loop = fakeFetch({ "https://a.seomeow.com/1": hop("/1") })
  await assert.rejects(safeFetch("https://a.seomeow.com/1", { fetch: loop }), (e) => e.code === "redirect")
})

test("safeFetch enforces the size limit, declared or streamed", async () => {
  const declared = fakeFetch({ "https://a.seomeow.com/big": () => new Response("x", { headers: { "content-length": "999999999" } }) })
  await assert.rejects(safeFetch("https://a.seomeow.com/big", { fetch: declared, maxBytes: 1000 }), (e) => e.code === "too_large")
  const streamed = fakeFetch({ "https://a.seomeow.com/big": () => new Response("y".repeat(5000)) })
  await assert.rejects(safeFetch("https://a.seomeow.com/big", { fetch: streamed, maxBytes: 1000 }), (e) => e.code === "too_large")
})

test("safeFetch enforces the time limit", async () => {
  const slow = (url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))
  await assert.rejects(safeFetch("https://a.seomeow.com/slow", { fetch: slow, timeoutMs: 50 }), (e) => e.code === "timeout")
})

test("channelOrigin never turns visitor input into an arbitrary address", () => {
  assert.equal(channelOrigin("Alexandr_Palchikov"), "https://alexandr-palchikov.seomeow.com")
  assert.equal(channelOrigin("@Alexandr_Palchikov"), "https://alexandr-palchikov.seomeow.com")
  assert.equal(channelOrigin("https://t.me/Alexandr_Palchikov"), "https://alexandr-palchikov.seomeow.com")
  assert.equal(channelOrigin("https://alexandr-palchikov.seomeow.com/post/x"), "https://alexandr-palchikov.seomeow.com")
  for (const bad of ["http://169.254.169.254", "127.0.0.1", "evil.example", "https://evil.example/", "a b", "", "x".repeat(300), "../../etc"]) {
    assert.throws(() => channelOrigin(bad), bad)
  }
  assert.equal(channelOrigin("blog.example.com", ["blog.example.com"]), "https://blog.example.com")
})

test("guardedLookup pins DNS: refuses a name that resolves to a private address", async () => {
  const lookup = (answers) => (_h, _o, cb) => cb(null, answers)
  const run = (answers, options = {}) =>
    new Promise((resolve) => guardedLookup(lookup(answers))("a.seomeow.com", options, (err, addr) => resolve({ err, addr })))
  assert.equal((await run([{ address: "93.184.216.34", family: 4 }])).addr, "93.184.216.34")
  assert.ok((await run([{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }])).err instanceof SafeFetchError)
  assert.ok((await run([{ address: "::1", family: 6 }])).err instanceof SafeFetchError)
  assert.ok((await run([])).err instanceof SafeFetchError)
})

test("nodeGuardedFetch refuses to connect when DNS answers with a loopback address", async () => {
  const f = nodeGuardedFetch({ lookupImpl: (_h, _o, cb) => cb(null, [{ address: "127.0.0.1", family: 4 }]) })
  await assert.rejects(f("https://rebind.seomeow.com/api/v1/channel"), /private address/)
})

test("devFetch falls back to global fetch only when raw https is unsupported, never after a guard refusal", async () => {
  const ok = async () => new Response("fallback")
  const unsupported = devFetch({ guarded: async () => { throw Object.assign(new Error("dns.lookup is not implemented"), { code: "ENOSYS" }) }, fallback: ok, webcontainer: false })
  assert.equal(await (await unsupported("https://a.seomeow.com/")).text(), "fallback")
  const refused = devFetch({ guarded: async () => { throw new SafeFetchError("a.seomeow.com resolves to a private address") }, fallback: ok, webcontainer: false })
  await assert.rejects(refused("https://a.seomeow.com/"), SafeFetchError)
  const offline = devFetch({ guarded: async () => { throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) }, fallback: ok, webcontainer: false })
  await assert.rejects(offline("https://a.seomeow.com/"), /ENOTFOUND/)
  assert.equal(devFetch({ fallback: ok, webcontainer: true }), ok)
})
