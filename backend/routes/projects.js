import { Router } from "express";
import { query, withTransaction, logActivity } from "../db/pool.js";
import { requireAuth, requireMember, requireRole } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);

const PROJECT_SUMMARY_CTE = `
  WITH rap_totals AS (
    SELECT project_id,
           COALESCE(SUM(CASE WHEN COALESCE(total_price, 0) > 0 THEN total_price ELSE volume * unit_price END), 0) AS total_rap
    FROM budget_items
    GROUP BY project_id
  ),
  open_used AS (
    SELECT b.project_id, COALESCE(SUM(pi.qty * pi.price), 0) AS used_open
    FROM pr_items pi
    JOIN purchase_requests pr ON pr.id = pi.pr_id
    JOIN budget_items b ON b.id = pi.budget_item_id
    WHERE pi.budget_item_id IS NOT NULL
      AND pr.status IN ('Disetujui', 'Ditransfer')
    GROUP BY b.project_id
  ),
  closed_used AS (
    SELECT b.project_id, COALESCE(SUM(ci.amount), 0) AS used_closed
    FROM pr_closing_items ci
    JOIN purchase_requests pr ON pr.id = ci.pr_id
    JOIN budget_items b ON b.id = ci.budget_item_id
    WHERE ci.budget_item_id IS NOT NULL
      AND pr.status = 'Closed'
    GROUP BY b.project_id
  ),
  unclosed_prs AS (
    SELECT project_id, COUNT(*)::int AS unclosed_pr_count
    FROM purchase_requests
    WHERE status = 'Ditransfer'
    GROUP BY project_id
  )
  SELECT p.*,
         COALESCE(rt.total_rap, 0) AS total_rap,
         COALESCE(ou.used_open, 0) + COALESCE(cu.used_closed, 0) AS total_used,
         COALESCE(rt.total_rap, 0) - (COALESCE(ou.used_open, 0) + COALESCE(cu.used_closed, 0)) AS remaining_rap,
         COALESCE(up.unclosed_pr_count, 0) AS unclosed_pr_count
  FROM projects p
  LEFT JOIN rap_totals rt ON rt.project_id = p.id
  LEFT JOIN open_used ou ON ou.project_id = p.id
  LEFT JOIN closed_used cu ON cu.project_id = p.id
  LEFT JOIN unclosed_prs up ON up.project_id = p.id
`;

function formatProjectRow(row) {
  return {
    ...row,
    total_rap: Number(row.total_rap ?? 0),
    total_used: Number(row.total_used ?? 0),
    remaining_rap: Number(row.remaining_rap ?? 0),
    unclosed_pr_count: Number(row.unclosed_pr_count ?? 0),
  };
}

router.get("/", requireMember, async (_req, res, next) => {
  try {
    const { rows } = await query(`${PROJECT_SUMMARY_CTE} ORDER BY p.created_at ASC`);
    res.json(rows.map(formatProjectRow));
  } catch (err) {
    next(err);
  }
});

router.get("/:id", requireMember, async (req, res, next) => {
  try {
    const { rows } = await query(`${PROJECT_SUMMARY_CTE} WHERE p.id = $1`, [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: "Proyek tidak ditemukan" });
    }
    return res.json(formatProjectRow(rows[0]));
  } catch (err) {
    return next(err);
  }
});

router.post("/", requireRole("admin"), async (req, res, next) => {
  try {
    const code = String(req.body?.code ?? "").trim();
    const name = String(req.body?.name ?? "").trim();
    const clientName = String(req.body?.client ?? "").trim();
    const description = String(req.body?.description ?? "").trim();
    const poValue = Number(req.body?.po_value ?? 0);
    const status = req.body?.status === "ditutup" ? "ditutup" : "aktif";
    const startDate = req.body?.start_date || null;
    const endDate = req.body?.end_date || null;

    if (!code || !name) {
      return res.status(400).json({ error: "Kode dan nama proyek wajib diisi" });
    }

    const project = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO projects (code, name, client, description, po_value, status, start_date, end_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [code, name, clientName, description, Number.isFinite(poValue) ? poValue : 0, status, startDate, endDate],
      );
      const row = rows[0];
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "projects",
        action: "INSERT",
        recordId: row.id,
        detail: row,
      });
      return row;
    });

    res.status(201).json(project);
  } catch (err) {
    next(err);
  }
});

async function updateProject(req, res, next) {
  try {
    const { id } = req.params;
    const body = req.body ?? {};

    if (body.status !== undefined && body.status !== "aktif" && body.status !== "ditutup") {
      return res.status(400).json({ error: "Status proyek harus 'aktif' atau 'ditutup'" });
    }

    const updated = await withTransaction(async (client) => {
      const currentRes = await client.query("SELECT * FROM projects WHERE id = $1 FOR UPDATE", [id]);
      if (currentRes.rows.length === 0) {
        const err = new Error("Proyek tidak ditemukan");
        err.status = 404;
        throw err;
      }
      const cur = currentRes.rows[0];

      const code = body.code !== undefined ? String(body.code).trim() : cur.code;
      const name = body.name !== undefined ? String(body.name).trim() : cur.name;
      const clientName = body.client !== undefined ? String(body.client).trim() : cur.client;
      const description = body.description !== undefined ? String(body.description).trim() : cur.description;
      const poValue = body.po_value !== undefined ? Number(body.po_value) || 0 : cur.po_value;
      const status = body.status !== undefined ? body.status : cur.status;
      const startDate = body.start_date !== undefined ? body.start_date || null : cur.start_date;
      const endDate = body.end_date !== undefined ? body.end_date || null : cur.end_date;

      if (!code || !name) {
        const err = new Error("Kode dan nama proyek wajib diisi");
        err.status = 400;
        throw err;
      }

      const { rows } = await client.query(
        `UPDATE projects
         SET code = $1, name = $2, client = $3, description = $4, po_value = $5, status = $6, start_date = $7, end_date = $8
         WHERE id = $9
         RETURNING *`,
        [code, name, clientName, description, poValue, status, startDate, endDate, id],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "projects",
        action: "UPDATE",
        recordId: id,
        detail: rows[0],
      });

      return rows[0];
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

router.patch("/:id", requireRole("admin"), updateProject);
router.put("/:id", requireRole("admin"), updateProject);

router.post("/:id/lock-rap", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;

    const locked = await withTransaction(async (client) => {
      const projRes = await client.query("SELECT * FROM projects WHERE id = $1 FOR UPDATE", [id]);
      if (projRes.rows.length === 0) {
        const err = new Error("Proyek tidak ditemukan");
        err.status = 404;
        throw err;
      }

      const { rows: sumRows } = await client.query(
        `SELECT COALESCE(SUM(CASE WHEN total_price > 0 THEN total_price ELSE volume * unit_price END), 0) AS baseline_total
         FROM budget_items
         WHERE project_id = $1`,
        [id],
      );
      const baselineTotal = Number(sumRows[0].baseline_total ?? 0);

      const { rows } = await client.query(
        `UPDATE projects
         SET is_rap_locked = true, baseline_rap_total = $1
         WHERE id = $2
         RETURNING *`,
        [baselineTotal, id],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "projects",
        action: "LOCK_RAP",
        recordId: id,
        detail: { is_rap_locked: true, baseline_rap_total: baselineTotal },
      });

      return rows[0];
    });

    return res.json(locked);
  } catch (err) {
    return next(err);
  }
});

export default router;
