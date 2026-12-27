import { describe, expect, test } from "bun:test";
import { resolveClientIp } from "../src/server/lib/client-ip";

const PROXY = "172.18.0.5";
const CLOUDFLARE = "172.68.10.20";
const VISITOR = "203.0.113.9";
const ATTACKER = "198.51.100.7";
const ip = (peer: string | null, headers: Record<string, string>, trust = true) =>
  resolveClientIp(peer, new Headers(headers), trust);

describe("client IP", () => {
  test("comes from Cloudflare when the proxy was reached through it", () => {
    expect(ip(PROXY, { "x-forwarded-for": CLOUDFLARE, "cf-connecting-ip": VISITOR })).toBe(VISITOR);
    expect(ip(`::ffff:${PROXY}`, { "x-forwarded-for": "2606:4700::1", "cf-connecting-ip": "2001:db8::1" })).toBe("2001:db8::1");
  });

  test("cannot be faked by going around Cloudflare", () => {
    for (const fake of [VISITOR, "10.0.0.1", "172.18.0.5", "127.0.0.1", "::1"]) {
      expect(ip(PROXY, { "x-forwarded-for": ATTACKER, "cf-connecting-ip": fake })).toBe(ATTACKER);
      expect(ip(PROXY, { "x-real-ip": fake, "x-forwarded-for": `${fake}, ${ATTACKER}`, "cf-connecting-ip": fake })).toBe(ATTACKER);
    }
  });

  test("cannot be faked through Cloudflare either", () => {
    const chain = `10.0.0.1, ${VISITOR}, ${CLOUDFLARE}`;
    expect(ip(PROXY, { "x-real-ip": "10.0.0.1", "x-forwarded-for": chain, "cf-connecting-ip": VISITOR })).toBe(VISITOR);
  });

  test("cannot be faked through a private hop", () => {
    expect(ip(PROXY, { "x-forwarded-for": "172.18.0.1", "cf-connecting-ip": VISITOR })).toBe("172.18.0.1");
  });

  test("ignores headers without a proxy", () => {
    const fake = { "x-real-ip": VISITOR, "x-forwarded-for": VISITOR, "cf-connecting-ip": VISITOR };
    expect(ip(ATTACKER, fake)).toBe(ATTACKER);
    expect(ip(`::ffff:${ATTACKER}`, fake)).toBe(ATTACKER);
    expect(ip(PROXY, fake, false)).toBe(PROXY);
  });

  test("ignores X-Real-IP and values that are not an address", () => {
    expect(ip(PROXY, { "x-real-ip": VISITOR })).toBe(PROXY);
    expect(ip(PROXY, { "x-forwarded-for": CLOUDFLARE, "cf-connecting-ip": "unknown" })).toBe(CLOUDFLARE);
    expect(ip(null, {})).toBe("unknown");
  });
});
