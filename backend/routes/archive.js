import { Router } from "express";
import { query } from "../db/pool.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  buildArchiveWorkbookBuffer,
  fetchAllArchiveSheets,
  previousJakartaMonthString,
  runDailyBackup,
  runMonthlyBackup,
} from "../jobs/dailyBackup.js";

const router = Router();

router.use(requireAuth, requireRole("admin"));

// Immutable audit log: read-only, no DELETE endpoint allowed.
router.get("/activity", async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT a.id, a.actor_id, a.table_name, a.action, a.record_id, a.detail, a.created_at,
              COALESCE(u.full_name, 'Sistem') AS "actorName"
       FROM activity_log a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT 100`,
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

router.get("/export", async (req, res, next) => {
  try {
    if (req.query.format === "xlsx") {
      const { buffer, fileName } = await buildArchiveWorkbookBuffer();
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      return res.send(buffer);
    }

    const sheets = await fetchAllArchiveSheets();
    return res.json(sheets);
  } catch (err) {
    return next(err);
  }
});

router.post("/backup-now", async (req, res, next) => {
  try {
    const result = await runDailyBackup(req.user.id);
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post("/backup-monthly", async (req, res, next) => {
  try {
    const requested = typeof req.body?.month === "string" ? req.body.month.trim() : "";
    const targetMonth = requested || previousJakartaMonthString();
    if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
      return res.status(400).json({ error: "Format bulan harus YYYY-MM" });
    }
    const result = await runMonthlyBackup(req.user.id, targetMonth);
    return res.json({ ok: true, ...result });
  } catch (err) {
    return next(err);
  }
});

export default router;
