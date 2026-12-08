import { Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { randomUUID } from 'node:crypto';
import { RedisService } from './redis.module';

const THROTTLE_LUA = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttlMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockDurationMs = tonumber(ARGV[3])

local blockedTtl = redis.call('PTTL', blockKey)
if blockedTtl > 0 then
  local curHits = tonumber(redis.call('GET', hitsKey) or limit)
  local hitsTtl = redis.call('PTTL', hitsKey)
  return {curHits, math.max(0, hitsTtl), 1, blockedTtl}
end

local totalHits = redis.call('INCR', hitsKey)
if totalHits == 1 then
  redis.call('PEXPIRE', hitsKey, ttlMs)
end
local timeToExpire = math.max(0, redis.call('PTTL', hitsKey))

if totalHits > limit then
  local effectiveBlockMs = blockDurationMs > 0 and blockDurationMs or timeToExpire
  if effectiveBlockMs > 0 then
    redis.call('SET', blockKey, '1', 'PX', effectiveBlockMs)
  end
  return {totalHits, timeToExpire, 1, effectiveBlockMs}
end

return {totalHits, timeToExpire, 0, 0}
`;

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly fallback = new Map<
    string,
    { hits: number; expiresAt: number; blockedUntil: number }
  >();
  private readonly namespacePrefix =
    process.env.NODE_ENV === 'test' ? `sp:rl:test-${randomUUID().slice(0, 8)}` : 'sp:rl';

  constructor(private readonly redisService: RedisService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const client = this.redisService.getClient();
    const namespaced = `${this.namespacePrefix}:${throttlerName}:${key}`;

    if (client.status === 'ready') {
      try {
        const res = (await client.eval(
          THROTTLE_LUA,
          2,
          `${namespaced}:hits`,
          `${namespaced}:block`,
          String(Math.max(1000, ttl)),
          String(limit),
          String(Math.max(0, blockDuration)),
        )) as [number, number, number, number];

        return {
          totalHits: Number(res[0] ?? 1),
          timeToExpire: Math.ceil(Number(res[1] ?? ttl) / 1000),
          isBlocked: Number(res[2] ?? 0) === 1,
          timeToBlockExpire: Math.ceil(Number(res[3] ?? 0) / 1000),
        };
      } catch {
        // Fall through to in-memory backup only if Redis eval transiently fails
      }
    }

    const now = Date.now();
    const ttlMs = Math.max(1000, ttl);
    let rec = this.fallback.get(namespaced);
    if (!rec || rec.expiresAt <= now) {
      rec = { hits: 0, expiresAt: now + ttlMs, blockedUntil: 0 };
    }
    if (rec.blockedUntil > now) {
      return {
        totalHits: rec.hits,
        timeToExpire: Math.ceil((rec.expiresAt - now) / 1000),
        isBlocked: true,
        timeToBlockExpire: Math.ceil((rec.blockedUntil - now) / 1000),
      };
    }
    rec.hits += 1;
    let isBlocked = false;
    let timeToBlockExpire = 0;
    if (rec.hits > limit) {
      const effectiveBlockMs =
        blockDuration > 0 ? blockDuration : Math.max(1000, rec.expiresAt - now);
      rec.blockedUntil = now + effectiveBlockMs;
      isBlocked = true;
      timeToBlockExpire = Math.ceil(effectiveBlockMs / 1000);
    }
    this.fallback.set(namespaced, rec);
    return {
      totalHits: rec.hits,
      timeToExpire: Math.ceil(Math.max(0, rec.expiresAt - now) / 1000),
      isBlocked,
      timeToBlockExpire,
    };
  }
}
