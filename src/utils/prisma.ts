/**
 * Reads the schema a Prisma driver adapter qualifies its queries with, as configured by
 * `new PrismaPg(config, { schema })`.
 *
 * Why the queue needs it: Prisma qualifies *model* queries with that schema but sends *raw* queries
 * as written, so the queue's hand-built SQL would name `"queue_jobs"` bare and resolve it against
 * the connection's `search_path` — a different table from the one `enqueue` writes through the
 * delegate. The adapter does not touch `search_path`, so the schema cannot be read back from the
 * connection; it exists only on the adapter instance the caller handed to `new PrismaClient(...)`.
 *
 * The read goes through client internals because the driver-adapter interface exposes no accessor
 * for it. `_engineConfig.adapter` is declared in Prisma's own runtime types (`EngineConfig`), and is
 * the same object on a plain client, an extended client and a transaction-scoped client; the
 * factory's `schema` is not part of `SqlDriverAdapterFactory`, so it is read structurally. Hence
 * this fails soft: any unrecognised shape yields `undefined` and the queue names its table
 * unqualified, exactly as it did before.
 */
type SchemaCarryingClient = {
  _engineConfig?: { adapter?: { options?: { schema?: unknown } } };
};

export const getClientSchema = (client: unknown): string | undefined => {
  const schema = (client as SchemaCarryingClient | null | undefined)?._engineConfig?.adapter?.options?.schema;
  return typeof schema === "string" && schema.length > 0 ? schema : undefined;
};
