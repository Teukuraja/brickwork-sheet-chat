import pg from "pg";

const { Pool } = pg;

function createPoolConfig() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL belum diatur di backend/.env");
  }

  const isLocal =
    connectionString.includes("localhost") || connectionString.includes("127.0.0.1");
  const sslDisabled = process.env.PGSSLMODE === "disable";

  return {
    connectionString,
    ssl: sslDisabled || (isLocal && !connectionString.includes("sslmode=require"))
      ? false
      : { rejectUnauthorized: false },
  };
}

let _pool;

export function getPool() {
  if (!_pool) {
    _pool = new Pool(createPoolConfig());
    _pool.on("error", (err) => {
      console.error("[DB] Unexpected idle client error:", err);
    });
  }
  return _pool;
}

export async function query(text, params) {
  return getPool().query(text, params);
}

/** Runs `fn(client)` inside a PostgreSQL transaction with automatic commit/rollback. */
export async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Appends an immutable audit entry to `activity_log`. */
export async function logActivity(executor, { actorId = null, tableName, action, recordId = null, detail = {} }) {
  await executor.query(
    `INSERT INTO activity_log (actor_id, table_name, action, record_id, detail)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [actorId, tableName, action, recordId, JSON.stringify(detail)],
  );
}
