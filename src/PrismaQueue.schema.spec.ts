import { PrismaPg } from "@prisma/adapter-pg";
import { createQueue } from "src/index";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../prisma/client/client.js";

/**
 * A deployment can scope Prisma to a schema other than `public` by passing `{ schema }` to the
 * driver adapter — that is how per-branch preview environments isolate themselves inside a single
 * database. Prisma qualifies its *delegate* queries with that schema but sends *raw* queries as
 * written, and it leaves `search_path` alone, so the queue has to be told the schema too. Otherwise
 * `enqueue` (a delegate call) and `dequeue` (raw SQL) address two different tables: nothing is ever
 * picked up, and where no `public.queue_jobs` exists every dequeue fails with `42P01 relation
 * "queue_jobs" does not exist`.
 */
const SCHEMA = "prisma_queue_schema_test";
const QUEUE_NAME = "schema-scoped";

const adapter = new PrismaPg({ connectionString: process.env["DATABASE_URL"] }, { schema: SCHEMA });
const prisma = new PrismaClient({ adapter });
type Client = typeof prisma;

describe("PrismaQueue with the schema option", () => {
  beforeAll(async () => {
    // A client on the default schema, used only to build the test schema. The table is cloned from
    // the pushed `public.queue_jobs` so it cannot drift from the shipped model.
    const setupPrisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env["DATABASE_URL"] }),
    });
    await setupPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE;`);
    await setupPrisma.$executeRawUnsafe(`CREATE SCHEMA "${SCHEMA}";`);
    await setupPrisma.$executeRawUnsafe(
      `CREATE TABLE "${SCHEMA}"."queue_jobs" (LIKE "public"."queue_jobs" INCLUDING ALL);`,
    );
    await setupPrisma.$disconnect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("should process a job whose table lives outside the search_path", async () => {
    const queue = createQueue<{ email: string }, { code: string }, Client>(
      { prisma, name: QUEUE_NAME, schema: SCHEMA, pollInterval: 100, transactional: true },
      async () => ({ code: "200" }),
    );

    const job = await queue.enqueue({ email: "foo@bar.com" });
    expect(job.id).toBeDefined();

    // Settles on the first outcome either way, so an unqualified dequeue surfaces its `42P01`
    // instead of hanging until the test times out.
    const outcome = new Promise<unknown>((resolve, reject) => {
      queue.once("success", resolve);
      queue.once("error", reject);
    });
    void queue.start();
    await expect(outcome).resolves.toEqual({ code: "200" });
    await queue.stop();

    // Both halves of the queue addressed the scoped table, and none of it leaked into `public`.
    expect(await queue.size()).toBe(0);
    const [scoped] = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT COUNT(*) AS count FROM "${SCHEMA}"."queue_jobs" WHERE "queue" = $1;`,
      QUEUE_NAME,
    );
    expect(Number(scoped?.count)).toBe(1);
    const [public_] = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT COUNT(*) AS count FROM "public"."queue_jobs" WHERE "queue" = $1;`,
      QUEUE_NAME,
    );
    expect(Number(public_?.count)).toBe(0);
  });

  it("should escape the schema as its own identifier", async () => {
    // `tableName` is escaped as a single identifier, so it cannot carry a schema; the two are
    // escaped separately and joined. A schema that needs quoting must survive that intact.
    const queue = createQueue<{ email: string }, void, Client>(
      { prisma, name: QUEUE_NAME, schema: 'no".such"schema' },
      async () => {},
    );
    await expect(queue.requeueStale({ olderThanMs: 0 })).rejects.toThrow(/no"\.such"schema/);
  });
});
