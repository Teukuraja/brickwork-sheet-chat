import { Router } from "express";
import { query, withTransaction, logActivity } from "../db/pool.js";
import { requireAuth, requireMember, requireRole } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);

router.get("/", requireMember, async (req, res, next) => {
  try {
    const projectId = req.query.projectId || req.query.project_id
      ? String(req.query.projectId ?? req.query.project_id)
      : null;
    const params = [];
    let whereClause = "";
    if (projectId) {
      params.push(projectId);
      whereClause = "WHERE b.project_id = $1";
    }

    const { rows } = await query(
      `WITH item_pending AS (
         SELECT pi.budget_item_id, COALESCE(SUM(pi.qty * pi.price), 0) AS pending
         FROM pr_items pi
         JOIN purchase_requests pr ON pr.id = pi.pr_id
         WHERE pi.budget_item_id IS NOT NULL
           AND pr.status IN ('Diajukan', 'Dicek')
         GROUP BY pi.budget_item_id
       ),
       item_open_used AS (
         SELECT pi.budget_item_id, COALESCE(SUM(pi.qty * pi.price), 0) AS used_open
         FROM pr_items pi
         JOIN purchase_requests pr ON pr.id = pi.pr_id
         WHERE pi.budget_item_id IS NOT NULL
           AND pr.status IN ('Disetujui', 'Ditransfer')
         GROUP BY pi.budget_item_id
       ),
       item_closed_used AS (
         SELECT ci.budget_item_id, COALESCE(SUM(ci.amount), 0) AS used_closed
         FROM pr_closing_items ci
         JOIN purchase_requests pr ON pr.id = ci.pr_id
         WHERE ci.budget_item_id IS NOT NULL
           AND pr.status = 'Closed'
         GROUP BY ci.budget_item_id
       )
       SELECT b.*,
              COALESCE(ou.used_open, 0) + COALESCE(cu.used_closed, 0) AS used,
              COALESCE(p.pending, 0) AS pending
       FROM budget_items b
       LEFT JOIN item_pending p ON p.budget_item_id = b.id
       LEFT JOIN item_open_used ou ON ou.budget_item_id = b.id
       LEFT JOIN item_closed_used cu ON cu.budget_item_id = b.id
       ${whereClause}
       ORDER BY b.sort ASC, b.created_at ASC`,
      params,
    );

    const formatted = rows.map((row) => {
      const computedTotal = Number(row.volume) * Number(row.unit_price);
      const total = Number(row.total_price) > 0 ? Number(row.total_price) : computedTotal;
      return {
        ...row,
        unit_amount: Number(row.unit_amount ?? 1),
        volume: Number(row.volume),
        unit_price: Number(row.unit_price),
        total_price: total,
        total,
        used: Number(row.used ?? 0),
        pending: Number(row.pending ?? 0),
      };
    });

    res.json(formatted);
  } catch (err) {
    next(err);
  }
});

router.get("/revisions", requireMember, async (req, res, next) => {
  try {
    const projectId = String(req.query.projectId ?? req.query.project_id ?? "").trim();
    if (!projectId) {
      return res.status(400).json({ error: "projectId wajib diisi" });
    }
    const { rows } = await query(
      `SELECT r.*,
              b.group_name,
              b.description AS item_description,
              u.full_name AS approved_by_name
       FROM budget_revisions r
       LEFT JOIN budget_items b ON b.id = r.budget_item_id
       LEFT JOIN users u ON u.id = r.approved_by
       WHERE r.project_id = $1
       ORDER BY r.created_at DESC`,
      [projectId],
    );
    return res.json(
      rows.map((r) => ({
        ...r,
        old_total: Number(r.old_total),
        new_total: Number(r.new_total),
        approved_by_name: r.approved_by_name || "—",
      })),
    );
  } catch (err) {
    return next(err);
  }
});

router.post("/", requireRole("admin"), async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const items = Array.isArray(body.items)
      ? body.items
      : Array.isArray(body)
        ? body
        : [body];

    if (items.length === 0) {
      return res.status(400).json({ error: "Data pos anggaran tidak boleh kosong" });
    }

    const defaultProjectId = body.project_id ? String(body.project_id) : null;
    const reason = String(body.reason ?? "").trim();

    const inserted = await withTransaction(async (client) => {
      const results = [];
      const lockCache = new Map();

      for (const item of items) {
        const projectId = String(item.project_id ?? defaultProjectId ?? "").trim();
        const groupName = String(item.group_name ?? "").trim();
        const description = String(item.description ?? "").trim();
        const unitAmount = Number(item.unit_amount ?? 1) || 1;
        const volume = Number(item.volume ?? 1);
        const unit = String(item.unit ?? "LS").trim() || "LS";
        const unitPrice = Number(item.unit_price ?? 0);
        const totalPrice =
          item.total_price !== undefined ? Number(item.total_price) : volume * unitPrice;
        const sort = Number.isFinite(Number(item.sort)) ? Number(item.sort) : 0;
        const itemReason = String(item.reason ?? reason).trim();

        if (!projectId || !groupName || !description) {
          const err = new Error("project_id, group_name, dan description wajib diisi");
          err.status = 400;
          throw err;
        }

        if (!lockCache.has(projectId)) {
          const projRes = await client.query(
            "SELECT is_rap_locked FROM projects WHERE id = $1",
            [projectId],
          );
          if (projRes.rows.length === 0) {
            const err = new Error("Proyek tidak ditemukan");
            err.status = 404;
            throw err;
          }
          lockCache.set(projectId, !!projRes.rows[0].is_rap_locked);
        }

        const isLocked = lockCache.get(projectId);
        if (isLocked && !itemReason) {
          const err = new Error(
            "Baseline RAP sudah dikunci. Alasan revisi (reason) wajib diisi.",
          );
          err.status = 400;
          throw err;
        }

        const { rows } = await client.query(
          `INSERT INTO budget_items (project_id, group_name, description, unit_amount, volume, unit, unit_price, total_price, sort)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [projectId, groupName, description, unitAmount, volume, unit, unitPrice, totalPrice, sort],
        );
        const row = rows[0];
        results.push(row);

        if (isLocked) {
          await client.query(
            `INSERT INTO budget_revisions (project_id, budget_item_id, old_total, new_total, reason, approved_by)
             VALUES ($1, $2, 0, $3, $4, $5)`,
            [projectId, row.id, totalPrice, itemReason, req.user.id],
          );
        }

        await logActivity(client, {
          actorId: req.user.id,
          tableName: "budget_items",
          action: "INSERT",
          recordId: row.id,
          detail: isLocked ? { ...row, reason: itemReason } : row,
        });
      }
      return results;
    });

    res.status(201).json(Array.isArray(body.items) || Array.isArray(body) ? inserted : inserted[0]);
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};
    const reason = String(body.reason ?? "").trim();

    const updated = await withTransaction(async (client) => {
      const curRes = await client.query(
        `SELECT b.*, p.is_rap_locked
         FROM budget_items b
         JOIN projects p ON p.id = b.project_id
         WHERE b.id = $1 FOR UPDATE`,
        [id],
      );
      if (curRes.rows.length === 0) {
        const err = new Error("Pos anggaran tidak ditemukan");
        err.status = 404;
        throw err;
      }
      const cur = curRes.rows[0];
      if (cur.is_rap_locked && !reason) {
        const err = new Error("Baseline RAP sudah dikunci. Alasan revisi (reason) wajib diisi.");
        err.status = 400;
        throw err;
      }

      const oldTotal =
        Number(cur.total_price) > 0
          ? Number(cur.total_price)
          : Number(cur.volume) * Number(cur.unit_price);

      const groupName = body.group_name !== undefined ? String(body.group_name).trim() : cur.group_name;
      const description = body.description !== undefined ? String(body.description).trim() : cur.description;
      const unitAmount = body.unit_amount !== undefined ? Number(body.unit_amount) : Number(cur.unit_amount);
      const volume = body.volume !== undefined ? Number(body.volume) : Number(cur.volume);
      const unit = body.unit !== undefined ? String(body.unit).trim() : cur.unit;
      const unitPrice = body.unit_price !== undefined ? Number(body.unit_price) : Number(cur.unit_price);
      const totalPrice =
        body.total_price !== undefined ? Number(body.total_price) : volume * unitPrice;
      const sort = body.sort !== undefined ? Number(body.sort) : cur.sort;

      const { rows } = await client.query(
        `UPDATE budget_items
         SET group_name = $1, description = $2, unit_amount = $3, volume = $4, unit = $5, unit_price = $6, total_price = $7, sort = $8
         WHERE id = $9
         RETURNING *`,
        [groupName, description, unitAmount, volume, unit, unitPrice, totalPrice, sort, id],
      );

      if (cur.is_rap_locked) {
        await client.query(
          `INSERT INTO budget_revisions (project_id, budget_item_id, old_total, new_total, reason, approved_by)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [cur.project_id, id, oldTotal, totalPrice, reason, req.user.id],
        );
      }

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "budget_items",
        action: "UPDATE",
        recordId: id,
        detail: cur.is_rap_locked ? { ...rows[0], reason } : rows[0],
      });
      return rows[0];
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const reason = String(req.body?.reason ?? req.query.reason ?? "").trim();

    await withTransaction(async (client) => {
      const curRes = await client.query(
        `SELECT b.*, p.is_rap_locked
         FROM budget_items b
         JOIN projects p ON p.id = b.project_id
         WHERE b.id = $1 FOR UPDATE`,
        [id],
      );
      if (curRes.rows.length === 0) {
        const err = new Error("Pos anggaran tidak ditemukan");
        err.status = 404;
        throw err;
      }
      const cur = curRes.rows[0];
      if (cur.is_rap_locked && !reason) {
        const err = new Error("Baseline RAP sudah dikunci. Alasan revisi (reason) wajib diisi.");
        err.status = 400;
        throw err;
      }

      const oldTotal =
        Number(cur.total_price) > 0
          ? Number(cur.total_price)
          : Number(cur.volume) * Number(cur.unit_price);

      if (cur.is_rap_locked) {
        await client.query(
          `INSERT INTO budget_revisions (project_id, budget_item_id, old_total, new_total, reason, approved_by)
           VALUES ($1, NULL, $2, 0, $3, $4)`,
          [cur.project_id, oldTotal, `${cur.group_name} — ${cur.description}: ${reason}`, req.user.id],
        );
      }

      await client.query("DELETE FROM budget_items WHERE id = $1", [id]);

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "budget_items",
        action: "DELETE",
        recordId: id,
        detail: cur.is_rap_locked ? { ...cur, reason } : cur,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === "23503") {
      return res.status(409).json({ error: "Pos ini sudah dipakai PR, tidak bisa dihapus." });
    }
    return next(err);
  }
});

export default router;
