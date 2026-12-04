import { Router } from "express";
import { query, withTransaction, logActivity } from "../db/pool.js";
import { requireAuth, requireMember, requireRole } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);

router.get("/", requireMember, async (_req, res, next) => {
  try {
    const { rows } = await query("SELECT * FROM vendors ORDER BY name ASC, created_at ASC");
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

router.post("/", requireRole("keuangan", "admin"), async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const name = String(body.name ?? "").trim();
    const bankName = String(body.bank_name ?? "").trim();
    const bankAccount = String(body.bank_account ?? "").trim();
    const accountHolder = String(body.account_holder ?? "").trim();
    const category = String(body.category ?? "").trim();
    const notes = String(body.notes ?? "").trim();

    if (!name) {
      return res.status(400).json({ error: "Nama vendor wajib diisi" });
    }

    const vendor = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO vendors (name, bank_name, bank_account, account_holder, category, notes)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [name, bankName, bankAccount, accountHolder, category, notes],
      );
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "vendors",
        action: "INSERT",
        recordId: rows[0].id,
        detail: rows[0],
      });
      return rows[0];
    });

    return res.status(201).json(vendor);
  } catch (err) {
    return next(err);
  }
});

async function updateVendor(req, res, next) {
  try {
    const { id } = req.params;
    const body = req.body ?? {};

    const updated = await withTransaction(async (client) => {
      const curRes = await client.query("SELECT * FROM vendors WHERE id = $1 FOR UPDATE", [id]);
      if (curRes.rows.length === 0) {
        const err = new Error("Vendor tidak ditemukan");
        err.status = 404;
        throw err;
      }
      const cur = curRes.rows[0];

      const name = body.name !== undefined ? String(body.name).trim() : cur.name;
      const bankName = body.bank_name !== undefined ? String(body.bank_name).trim() : cur.bank_name;
      const bankAccount =
        body.bank_account !== undefined ? String(body.bank_account).trim() : cur.bank_account;
      const accountHolder =
        body.account_holder !== undefined ? String(body.account_holder).trim() : cur.account_holder;
      const category = body.category !== undefined ? String(body.category).trim() : cur.category;
      const notes = body.notes !== undefined ? String(body.notes).trim() : cur.notes;

      if (!name) {
        const err = new Error("Nama vendor wajib diisi");
        err.status = 400;
        throw err;
      }

      const { rows } = await client.query(
        `UPDATE vendors
         SET name = $1, bank_name = $2, bank_account = $3, account_holder = $4, category = $5, notes = $6
         WHERE id = $7
         RETURNING *`,
        [name, bankName, bankAccount, accountHolder, category, notes, id],
      );
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "vendors",
        action: "UPDATE",
        recordId: id,
        detail: rows[0],
      });
      return rows[0];
    });

    return res.json(updated);
  } catch (err) {
    return next(err);
  }
}

router.put("/:id", requireRole("keuangan", "admin"), updateVendor);
router.patch("/:id", requireRole("keuangan", "admin"), updateVendor);

router.delete("/:id", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    await withTransaction(async (client) => {
      const { rows } = await client.query("DELETE FROM vendors WHERE id = $1 RETURNING *", [id]);
      if (rows.length === 0) {
        const err = new Error("Vendor tidak ditemukan");
        err.status = 404;
        throw err;
      }
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "vendors",
        action: "DELETE",
        recordId: id,
        detail: rows[0],
      });
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
