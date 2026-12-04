import "../env.js";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { getPool, withTransaction } from "./pool.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function seedIfEmpty(client) {
  const { rows } = await client.query("SELECT COUNT(*)::int AS count FROM projects");
  if (rows[0].count > 0) {
    console.log("[DB Init] Tabel projects sudah berisi data, seed awal dilewati.");
    return;
  }

  const projectId = "11111111-1111-1111-1111-111111111111";
  await client.query(
    `INSERT INTO projects (id, code, name, client, description, po_value)
     VALUES ($1, 'P5', 'Relining Refractory Bricks', 'PT Indocement · Plant 5', 'Demolition & installation · 30 meter', 0)
     ON CONFLICT (id) DO NOTHING`,
    [projectId],
  );

  const budgetSeed = [
    ["Persiapan", "Site office, tenda, dan persiapan area", 1, "LS", 22500000, 1],
    ["Mobilisasi", "Transportasi tim dan peralatan", 1, "LS", 15000000, 2],
    ["Tenaga kerja", "Supervisor, tukang, helper, dan lembur", 1, "LS", 104500000, 3],
    ["Material", "Bata refractory dan material pendukung", 1, "LS", 48246098, 4],
    ["Peralatan", "Sewa alat demolition dan installation", 1, "LS", 29000000, 5],
  ];

  for (const [groupName, description, volume, unit, unitPrice, sort] of budgetSeed) {
    await client.query(
      `INSERT INTO budget_items (project_id, group_name, description, unit_amount, volume, unit, unit_price, total_price, sort)
       VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8)`,
      [projectId, groupName, description, volume, unit, unitPrice, volume * unitPrice, sort],
    );
  }

  const workerSeed = [
    ["Ahmad Fauzi", "Plered", "", "", "Supervisor", 35000],
    ["Budi Santoso", "Plered", "", "", "Supervisor", 35000],
    ["Rizki Pratama", "Jakarta", "", "", "Administrasi", 25000],
    ["Dedi Kurniawan", "Depok", "", "", "Tukang refractory", 28000],
    ["Agus Setiawan", "Depok", "", "", "Helper", 18000],
  ];

  for (const [name, kloter, origin, notes, position, dailyAllowance] of workerSeed) {
    await client.query(
      `INSERT INTO workers (project_id, name, kloter, origin, notes, position, daily_allowance)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [projectId, name, kloter, origin, notes, position, dailyAllowance],
    );
  }

  console.log("[DB Init] Data proyek awal (P5), RAP, dan pekerja berhasil dimasukkan.");
}

async function seedAdminIfEmpty(client) {
  const { rows } = await client.query("SELECT COUNT(*)::int AS count FROM users");
  if (rows[0].count > 0) {
    console.log("[DB Init] Tabel users sudah berisi data, akun Admin bawaan dilewati.");
    return;
  }

  const email = "admin@rapi.id";
  const passwordHash = await bcrypt.hash("123456", 10);
  const { rows: inserted } = await client.query(
    `INSERT INTO users (full_name, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id`,
    ["Administrator", email, passwordHash],
  );

  await client.query(
    `INSERT INTO user_roles (user_id, role)
     VALUES ($1, 'admin')
     ON CONFLICT (user_id, role) DO NOTHING`,
    [inserted[0].id],
  );

  console.log(`[DB Init] Akun Admin bawaan berhasil dibuat (${email}).`);
}

async function init() {
  const schemaPath = path.resolve(__dirname, "schema.sql");
  const schemaSql = await fs.readFile(schemaPath, "utf8");

  await withTransaction(async (client) => {
    await client.query(schemaSql);
    console.log("[DB Init] Skema tabel PostgreSQL berhasil diterapkan.");
    await seedIfEmpty(client);
    await seedAdminIfEmpty(client);
  });

  await getPool().end();
  console.log("[DB Init] Selesai.");
}

init().catch(async (err) => {
  console.error("[DB Init] Gagal menginisialisasi database:", err);
  try {
    await getPool().end();
  } catch {
    // ignore pool shutdown error
  }
  process.exit(1);
});
