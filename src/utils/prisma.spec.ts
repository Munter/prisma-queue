import { PrismaPg } from "@prisma/adapter-pg";
import { getClientSchema } from "src/utils";
import { describe, expect, it } from "vitest";

import { PrismaClient } from "../../prisma/client/client.js";

const connectionString = "postgres://user:pass@localhost:5432/db";

describe("getClientSchema", () => {
  it("should read the schema a driver adapter was configured with", () => {
    const adapter = new PrismaPg({ connectionString }, { schema: "tenant_1" });
    expect(getClientSchema(new PrismaClient({ adapter }))).toBe("tenant_1");
  });
  it("should read it through an extended client", () => {
    const adapter = new PrismaPg({ connectionString }, { schema: "tenant_1" });
    const prisma = new PrismaClient({ adapter }).$extends({ name: "noop" });
    expect(getClientSchema(prisma)).toBe("tenant_1");
  });
  it("should return undefined when no schema is configured", () => {
    const adapter = new PrismaPg({ connectionString });
    expect(getClientSchema(new PrismaClient({ adapter }))).toBeUndefined();
  });
  it("should return undefined rather than throw on a client it does not recognise", () => {
    // The read is structural, so an unfamiliar client (or a future Prisma internal layout) has to
    // degrade to the unqualified table name instead of failing at construction.
    expect(getClientSchema(undefined)).toBeUndefined();
    expect(getClientSchema({})).toBeUndefined();
    expect(getClientSchema({ _engineConfig: {} })).toBeUndefined();
    expect(getClientSchema({ _engineConfig: { adapter: {} } })).toBeUndefined();
    expect(getClientSchema({ _engineConfig: { adapter: { options: { schema: 42 } } } })).toBeUndefined();
    expect(getClientSchema({ _engineConfig: { adapter: { options: { schema: "" } } } })).toBeUndefined();
  });
});
