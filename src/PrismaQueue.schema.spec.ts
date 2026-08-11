import { PrismaPg } from "@prisma/adapter-pg";
import { createQueue } from "src/index";
import { waitForNextEvent, type EmailJobPayload, type EmailJobResult } from "test/utils";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../prisma/client/client.js";

// Prisma qualifies delegate queries with the driver adapter's schema (`new PrismaPg(config,
// { schema })`) but sends raw queries as written, where the table resolves through the connection's
// `search_path` instead. The `schema` option points the queue's raw SQL at the table the delegate
// actually uses.
const SCHEMA = "prisma_queue_schema_test";
const QUEUE_NAME = "schema-scoped";

const adapter = new PrismaPg({ connectionString: process.env["DATABASE_URL"] }, { schema: SCHEMA });
const prisma = new PrismaClient({ adapter });
type Client = typeof prisma;

describe("PrismaQueue with a schema option", () => {
  beforeAll(async () => {
    // Build the scoped schema with a client on the default schema, cloning the pushed
    // `public.queue_jobs` so the table cannot drift from the shipped model.
    const setupPrisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env["DATABASE_URL"] }),
    });
    await setupPrisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    await setupPrisma.$executeRawUnsafe(`CREATE SCHEMA "${SCHEMA}"`);
    await setupPrisma.$executeRawUnsafe(
      `CREATE TABLE "${SCHEMA}"."queue_jobs" (LIKE "public"."queue_jobs" INCLUDING ALL)`,
    );
    await setupPrisma.$disconnect();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  it("should properly process a job in a schema outside the search_path", async () => {
    const queue = createQueue<EmailJobPayload, EmailJobResult, Client>(
      { prisma, name: QUEUE_NAME, schema: SCHEMA, pollInterval: 100, transactional: true },
      async () => ({ code: "200" }),
    );
    const job = await queue.enqueue({ email: "foo@bar.com" });
    // Race success against "error" so a regression fails with the database error, not a timeout.
    const outcome = Promise.race([
      waitForNextEvent(queue, "success"),
      waitForNextEvent(queue, "error").then((error) => Promise.reject(error)),
    ]);
    void queue.start();
    await expect(outcome).resolves.toEqual({ code: "200" });
    await queue.stop();
    const record = (await job.fetch())!;
    expect(record.finishedAt).toBeInstanceOf(Date);
    // The row lives in the scoped schema — enqueue and dequeue addressed the same table.
    const [scoped] = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT COUNT(*) AS count FROM "${SCHEMA}"."queue_jobs" WHERE "queue" = $1`,
      QUEUE_NAME,
    );
    expect(Number(scoped?.count)).toBe(1);
    const [leaked] = await prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT COUNT(*) AS count FROM "public"."queue_jobs" WHERE "queue" = $1`,
      QUEUE_NAME,
    );
    expect(Number(leaked?.count)).toBe(0);
  });
  it("should escape the schema as a single identifier", async () => {
    // Schema and table are escaped separately, so a quote-bearing schema cannot break out into a
    // different identifier — it just names a schema that does not exist.
    const queue = createQueue<EmailJobPayload, void, Client>(
      { prisma, name: QUEUE_NAME, schema: 'no".such"schema' },
      async () => {},
    );
    await expect(queue.requeueStale({ olderThanMs: 0 })).rejects.toThrow(/no"\.such"schema/);
  });
});
