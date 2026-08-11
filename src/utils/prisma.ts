/**
 * Reads the schema a Prisma driver adapter was configured with (`new PrismaPg(config, { schema })`).
 *
 * Prisma qualifies delegate queries with that schema but sends raw queries as written and leaves the
 * connection's `search_path` alone, so the queue's hand-built SQL must carry the schema itself. The
 * driver-adapter interface exposes no accessor for it, hence the structural read through
 * `_engineConfig.adapter` — declared in Prisma's own `EngineConfig` runtime type, and the same object
 * on a plain, extended or transaction-scoped client. Fails soft: an unrecognised shape yields
 * `undefined` and the table name stays unqualified, exactly as before.
 */
type SchemaCarryingClient = {
  _engineConfig?: { adapter?: { options?: { schema?: unknown } } };
};

export const getClientSchema = (client: unknown): string | undefined => {
  const schema = (client as SchemaCarryingClient | null | undefined)?._engineConfig?.adapter?.options?.schema;
  return typeof schema === "string" && schema.length > 0 ? schema : undefined;
};
