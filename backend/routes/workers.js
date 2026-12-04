import { Router } from "express";
import { query, withTransaction, logActivity } from "../db/pool.js";
import { requireAuth, requireMember, requireRole } from "../middleware/auth.js";

const router = Router();
const VALID_PAYMENT_KINDS = ["uang_saku", "transport", "kasbon"];

router.use(requireAuth);

router.get("/", requireMember, async (req, res, next) => {
  try {
    const projectId = req.query.project_id ? String(req.query.project_id) : null;
    const params = [];
    let whereClause = "";
    if (projectId) {
      params.push(projectId);
      whereClause = "WHERE w.project_id = $1";
    }

    const { rows: workers } = await query(
      `SELECT w.*
       FROM workers w
       ${whereClause}
       ORDER BY w.kloter ASC, w.name ASC`,
      params,
    );

    if (workers.length === 0) {
      return res.json([]);
    }

    const workerIds = workers.map((w) => w.id);
    const { rows: payments } = await query(
      `SELECT *
       FROM worker_payments
       WHERE worker_id = ANY($1::uuid[])
       ORDER BY paid_at DESC`,
      [workerIds],
    );

    const paymentsByWorker = new Map();
    for (const p of payments) {
      const list = paymentsByWorker.get(p.worker_id) ?? [];
      list.push({ ...p, amount: Number(p.amount) });
      paymentsByWorker.set(p.worker_id, list);
    }

    const formatted = workers.map((w) => ({
      ...w,
      batch: w.kloter,
      daily_allowance: Number(w.daily_allowance ?? 0),
      worker_payments: paymentsByWorker.get(w.id) ?? [],
    }));

    return res.json(formatted);
  } catch (err) {
    return next(err);
  }
});

router.post("/", requireRole("admin"), async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const projectId = String(body.project_id ?? "").trim();
    const name = String(body.name ?? "").trim();
    const kloter = String(body.kloter ?? body.batch ?? "").trim();
    const origin = String(body.origin ?? "").trim();
    const notes = String(body.notes ?? "").trim();
    const position = String(body.position ?? "").trim();
    const dailyAllowance = Number(body.daily_allowance ?? 0) || 0;

    if (!projectId || !name) {
      return res.status(400).json({ error: "project_id dan name wajib diisi" });
    }

    const worker = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO workers (project_id, name, kloter, origin, notes, position, daily_allowance)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [projectId, name, kloter, origin, notes, position, dailyAllowance],
      );
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "workers",
        action: "INSERT",
        recordId: rows[0].id,
        detail: rows[0],
      });
      return { ...rows[0], batch: rows[0].kloter, worker_payments: [] };
    });

    return res.status(201).json(worker);
  } catch (err) {
    return next(err);
  }
});

router.patch("/:id", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};

    const updated = await withTransaction(async (client) => {
      const curRes = await client.query("SELECT * FROM workers WHERE id = $1 FOR UPDATE", [id]);
      if (curRes.rows.length === 0) {
        const err = new Error("Pekerja tidak ditemukan");
        err.status = 404;
        throw err;
      }
      const cur = curRes.rows[0];

      const name = body.name !== undefined ? String(body.name).trim() : cur.name;
      const kloter =
        body.kloter !== undefined
          ? String(body.kloter).trim()
          : body.batch !== undefined
            ? String(body.batch).trim()
            : cur.kloter;
      const origin = body.origin !== undefined ? String(body.origin).trim() : cur.origin;
      const notes = body.notes !== undefined ? String(body.notes).trim() : cur.notes;
      const position = body.position !== undefined ? String(body.position).trim() : cur.position;
      const dailyAllowance =
        body.daily_allowance !== undefined ? Number(body.daily_allowance) || 0 : cur.daily_allowance;

      const { rows } = await client.query(
        `UPDATE workers
         SET name = $1, kloter = $2, origin = $3, notes = $4, position = $5, daily_allowance = $6
         WHERE id = $7
         RETURNING *`,
        [name, kloter, origin, notes, position, dailyAllowance, id],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "workers",
        action: "UPDATE",
        recordId: id,
        detail: rows[0],
      });

      return { ...rows[0], batch: rows[0].kloter };
    });

    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

router.delete("/:id", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    await withTransaction(async (client) => {
      const { rows } = await client.query("DELETE FROM workers WHERE id = $1 RETURNING *", [id]);
      if (rows.length === 0) {
        const err = new Error("Pekerja tidak ditemukan");
        err.status = 404;
        throw err;
      }
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "workers",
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

router.post("/:id/payments", requireRole("keuangan", "admin"), async (req, res, next) => {
  try {
    const workerId = req.params.id;
    const body = req.body ?? {};
    const kind = String(body.kind ?? "").trim();
    const amount = Number(body.amount);
    const note = body.note ? String(body.note).trim() : null;
    const paidAt = body.paid_at || body.paid_on || null;

    if (!VALID_PAYMENT_KINDS.includes(kind)) {
      return res.status(400).json({ error: `Jenis pembayaran tidak valid: ${kind}` });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: "Jumlah pembayaran harus lebih besar dari 0" });
    }

    const payment = await withTransaction(async (client) => {
      const workerRes = await client.query("SELECT id, project_id FROM workers WHERE id = $1", [workerId]);
      if (workerRes.rows.length === 0) {
        const err = new Error("Pekerja tidak ditemukan");
        err.status = 404;
        throw err;
      }

      const projectId = body.project_id || workerRes.rows[0].project_id;
      const { rows } = await client.query(
        `INSERT INTO worker_payments (worker_id, project_id, kind, amount, paid_at, note, created_by)
         VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, now()), $6, $7)
         RETURNING *`,
        [workerId, projectId, kind, amount, paidAt, note, req.user.id],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "worker_payments",
        action: "INSERT",
        recordId: rows[0].id,
        detail: rows[0],
      });

      return rows[0];
    });

    return res.status(201).json(payment);
  } catch (err) {
    return next(err);
  }
});

router.delete("/payments/:paymentId", requireRole("keuangan", "admin"), async (req, res, next) => {
  try {
    const { paymentId } = req.params;
    await withTransaction(async (client) => {
      const { rows } = await client.query(
        "DELETE FROM worker_payments WHERE id = $1 RETURNING *",
        [paymentId],
      );
      if (rows.length === 0) {
        const err = new Error("Catatan pembayaran tidak ditemukan");
        err.status = 404;
        throw err;
      }
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "worker_payments",
        action: "DELETE",
        recordId: paymentId,
        detail: rows[0],
      });
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
