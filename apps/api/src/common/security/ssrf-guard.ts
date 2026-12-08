import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { isIP } from 'node:net';

const BLOCKED_INFRA_PORTS = new Set([3000, 3002, 4000, 5432, 5433, 6379]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = ip.split('.').map((part) => Number.parseInt(part, 10));
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = octets as [number, number, number, number];

  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 deprecated 6to4 relay
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function parseIpv6Hextets(ipInput: string): number[] | null {
  const zoneIdx = ipInput.indexOf('%');
  const raw = zoneIdx >= 0 ? ipInput.slice(0, zoneIdx) : ipInput;
  const halves = raw.split('::');
  if (halves.length > 2) return null;

  const expandHalf = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || isIP(tok) !== 4) return null;
        const [a, b, c, d] = tok.split('.').map((n) => Number.parseInt(n, 10)) as [number, number, number, number];
        out.push(((a << 8) | b) & 0xffff, ((c << 8) | d) & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = expandHalf(halves[0] ?? '');
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = expandHalf(halves[1] ?? '');
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function isPrivateOrReservedIp(ipInput: string): boolean {
  const ip = ipInput.trim().toLowerCase();
  const version = isIP(ip);
  if (version === 4) {
    return isPrivateOrReservedIpv4(ip);
  }

  if (version === 6) {
    const h = parseIpv6Hextets(ip);
    if (!h) return true;

    // Check IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) against IPv4 rules
    const isIpv4Mapped =
      h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
    const isIpv4Compatible =
      h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && (h[6] !== 0 || h[7]! > 1);
    if (isIpv4Mapped || isIpv4Compatible) {
      const v4 = `${(h[6]! >> 8) & 0xff}.${h[6]! & 0xff}.${(h[7]! >> 8) & 0xff}.${h[7]! & 0xff}`;
      return isPrivateOrReservedIpv4(v4);
    }

    // Only allow global unicast 2000::/3, excluding special-purpose prefixes
    if (h[0]! < 0x2000 || h[0]! > 0x3fff) return true;
    if (h[0] === 0x2002) return true; // 6to4
    if (h[0] === 0x2001 && h[1] === 0x0000) return true; // Teredo 2001::/32
    if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0x0000) return true; // Benchmarking 2001:2::/48
    if (h[0] === 0x2001 && h[1]! >= 0x0010 && h[1]! <= 0x002f) return true; // ORCHID / ORCHIDv2 2001:10::/28 & 2001:20::/28
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // Documentation 2001:db8::/32
    if (h[0] === 0x3fff && h[1]! <= 0x0fff) return true; // Documentation 3fff::/20
    return false;
  }

  return true;
}

export interface SsrfValidationOptions {
  readonly requireHttps: boolean;
  readonly allowEphemeralLoopbackForTest?: boolean;
  readonly skipDnsResolution?: boolean;
}

export async function assertSafeWebhookUrl(
  rawUrl: string,
  options: SsrfValidationOptions,
): Promise<URL> {
  return (await resolveSafeWebhookTarget(rawUrl, options)).url;
}

export async function resolveSafeWebhookTarget(
  rawUrl: string,
  options: SsrfValidationOptions,
): Promise<{ url: URL; addresses: LookupAddress[] }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new BadRequestException({
      success: false,
      error: {
        code: 'INVALID_WEBHOOK_URL',
        message: 'Webhook URL is malformed',
      },
    });
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException({
      success: false,
      error: {
        code: 'SSRF_TARGET_BLOCKED',
        message: 'Webhook URL must not contain embedded credentials',
      },
    });
  }

  if (options.requireHttps && parsed.protocol !== 'https:') {
    throw new BadRequestException({
      success: false,
      error: {
        code: 'INSECURE_WEBHOOK_PROTOCOL',
        message: 'Webhook URLs must use https:// in production',
      },
    });
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new BadRequestException({
      success: false,
      error: {
        code: 'SSRF_TARGET_BLOCKED',
        message: 'Only HTTPS/HTTP webhook protocols are supported',
      },
    });
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const portNum = parsed.port ? Number.parseInt(parsed.port, 10) : null;

  if (portNum !== null && BLOCKED_INFRA_PORTS.has(portNum)) {
    throw new BadRequestException({
      success: false,
      error: {
        code: 'SSRF_TARGET_BLOCKED',
        message: 'Webhook port targets a restricted infrastructure port',
      },
    });
  }

  // Test-only allowance strictly for 127.0.0.1 ephemeral ports (> 10000) while still blocking localhost, 10.x, 169.254.x, etc.
  if (
    options.allowEphemeralLoopbackForTest &&
    host === '127.0.0.1' &&
    portNum !== null &&
    portNum >= 10000 &&
    !BLOCKED_INFRA_PORTS.has(portNum)
  ) {
    return { url: parsed, addresses: [{ address: host, family: 4 }] };
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    throw new BadRequestException({
      success: false,
      error: {
        code: 'SSRF_TARGET_BLOCKED',
        message: 'Internal or localhost webhook hostnames are forbidden',
      },
    });
  }

  const literalFamily = isIP(host);
  if (literalFamily !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new BadRequestException({
        success: false,
        error: {
          code: 'SSRF_TARGET_BLOCKED',
          message:
            'Private, loopback, link-local, and metadata IP addresses are forbidden',
        },
      });
    }
    return { url: parsed, addresses: [{ address: host, family: literalFamily }] };
  }

  if (!options.skipDnsResolution) {
    let records: LookupAddress[];
    try {
      records = await lookup(host, { all: true });
    } catch {
      throw new BadRequestException({
        success: false,
        error: {
          code: 'WEBHOOK_DNS_UNRESOLVABLE',
          message: `Unable to resolve webhook hostname "${host}"`,
        },
      });
    }

    if (records.length === 0) {
      throw new BadRequestException({
        success: false,
        error: {
          code: 'WEBHOOK_DNS_UNRESOLVABLE',
          message: `No DNS records found for webhook hostname "${host}"`,
        },
      });
    }

    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new BadRequestException({
          success: false,
          error: {
            code: 'SSRF_TARGET_BLOCKED',
            message:
              'Webhook hostname resolved to a forbidden private or metadata IP address',
          },
        });
      }
    }
    return { url: parsed, addresses: records };
  }

  return { url: parsed, addresses: [] };
}
