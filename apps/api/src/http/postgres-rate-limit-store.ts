import type { PrismaClient } from '@prisma/client';
import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';

/** Rate-limit counters shared by every API instance using the same database. */
export class PostgresRateLimitStore implements Store {
  readonly prefix: string;
  private readonly db: PrismaClient;
  private windowMs = 60_000;

  constructor(db: PrismaClient, scope: 'network' | 'auth-failure' | 'identity') {
    this.db = db;
    this.prefix = `${scope}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const rateKey = this.prefix + key;
    const seconds = this.windowMs / 1000;
    const [counter] = await this.db.$queryRaw<Array<{ totalHits: number; resetTime: Date }>>`
      INSERT INTO "ApiRateLimit" ("key", "totalHits", "resetTime")
      VALUES (${rateKey}, 1, NOW() + (${seconds}::double precision * INTERVAL '1 second'))
      ON CONFLICT ("key") DO UPDATE SET
        "totalHits" = CASE WHEN "ApiRateLimit"."resetTime" <= NOW() THEN 1 ELSE "ApiRateLimit"."totalHits" + 1 END,
        "resetTime" = CASE WHEN "ApiRateLimit"."resetTime" <= NOW()
          THEN NOW() + (${seconds}::double precision * INTERVAL '1 second') ELSE "ApiRateLimit"."resetTime" END
      RETURNING "totalHits", "resetTime"`;
    if (!counter) throw new Error('Unable to update rate limit');

    // Serverless instances may not stay alive for timers. Occasional bounded
    // cleanup prevents expired keys accumulating without a background worker.
    if (Math.random() < 0.001) {
      await this.db.$executeRaw`
        WITH expired AS (
          SELECT "key" FROM "ApiRateLimit" WHERE "resetTime" <= NOW()
          ORDER BY "resetTime" LIMIT 100 FOR UPDATE SKIP LOCKED
        )
        DELETE FROM "ApiRateLimit" AS counters USING expired
        WHERE counters."key" = expired."key" AND counters."resetTime" <= NOW()`;
    }
    return counter;
  }

  async decrement(key: string): Promise<void> {
    await this.db.$executeRaw`
      UPDATE "ApiRateLimit" SET "totalHits" = GREATEST("totalHits" - 1, 0)
      WHERE "key" = ${this.prefix + key} AND "resetTime" > NOW()`;
  }

  async resetKey(key: string): Promise<void> {
    await this.db.$executeRaw`DELETE FROM "ApiRateLimit" WHERE "key" = ${this.prefix + key}`;
  }
}
