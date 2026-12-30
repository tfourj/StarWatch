import { BlockList, isIP } from "node:net";
import type { Context } from "hono";
import { getConnInfo } from "@hono/bun";
import { getConfig } from "../config";

function rangesOf(ranges: string[]): BlockList {
  const list = new BlockList();
  for (const range of ranges) {
    const [address, prefix] = range.split("/");
    list.addSubnet(address, Number(prefix), address.includes(":") ? "ipv6" : "ipv4");
  }
  return list;
}

const PRIVATE = rangesOf([
  "127.0.0.0/8",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "169.254.0.0/16",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
]);

/** https://www.cloudflare.com/ips */
const CLOUDFLARE = rangesOf([
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
]);

const isIn = (list: BlockList, ip: string) => list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");

export const isPrivateIp = (ip: string) => isIP(ip) !== 0 && isIn(PRIVATE, ip);

/** A single valid address, IPv4 without its IPv6 prefix, or null. */
function parseIp(value: string | null | undefined): string | null {
  const ip = value?.trim().replace(/^::ffff:(?=\d+\.)/i, "") ?? "";
  return isIP(ip) ? ip : null;
}

/**
 * Finds the client from the connection inwards, and only believes a header if the hop before it is known to set it:
 * the proxy must connect from a private address, and `CF-Connecting-IP` only counts if the proxy was reached from
 * Cloudflare. Anyone who finds the server's own address can send that header.
 */
export function resolveClientIp(peer: string | null, headers: Headers, trustProxy: boolean): string {
  const direct = parseIp(peer);
  if (!trustProxy || (direct && !isPrivateIp(direct))) return direct ?? "unknown";
  // Proxies append to X-Forwarded-For, so its last entry is their own and the ones before may be made up. X-Real-IP is
  // not used: Traefik passes on the one a visitor sent when it trusts Cloudflare.
  const reported = parseIp(headers.get("x-forwarded-for")?.split(",").at(-1));
  if (!reported) return direct ?? "unknown";
  return (isIn(CLOUDFLARE, reported) && parseIp(headers.get("cf-connecting-ip"))) || reported;
}

function peerOf(c: Context): string | null {
  try {
    return getConnInfo(c).remote.address ?? null;
  } catch {
    return null;
  }
}

/** Header Better Auth reads the client IP from. Set only by withClientIp, any incoming copy is replaced. */
export const CLIENT_IP_HEADER = "x-starwatch-client-ip";

/** Client IP for rate limiting, sessions, login alerts and logs. */
export function clientIp(c: Context): string | null {
  const ip = resolveClientIp(peerOf(c), c.req.raw.headers, getConfig().trustProxy);
  return ip === "unknown" ? null : ip;
}

/** Copy of the request with a single trusted client IP header for Better Auth. */
export function withClientIp(c: Context): Request {
  const headers = new Headers(c.req.raw.headers);
  headers.set(CLIENT_IP_HEADER, clientIp(c) ?? "unknown");
  return new Request(c.req.raw, { headers });
}
