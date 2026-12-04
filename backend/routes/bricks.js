import { Router } from "express";
import { query, withTransaction, logActivity } from "../db/pool.js";
import { requireAuth, requireMember, requireRole } from "../middleware/auth.js";

const router = Router();
const VALID_POSITIONS = ["BOTTOM", "UPPER"];
const VALID_SHIFTS = ["Day", "Night"];

router.use(requireAuth);

router.get("/", requireMember, async (req, res, next) => {
  try {
    const projectId = String(req.query.projectId ?? req.query.project_id ?? "").trim();
    if (!projectId) {
      return res.status(400).json({ error: "projectId wajib diisi" });
    }

    const { rows: zones } = await query(
      `SELECT * FROM brick_zones
       WHERE project_id = $1
       ORDER BY position ASC, meter_from ASC, created_at ASC`,
      [projectId],
    );

    if (zones.length === 0) {
      return res.json({
        zones: [],
        logs: [],
        summary: {
          total_ring_actual: 0,
          total_done: 0,
          ring_remaining: 0,
          progress_percent: 0,
          total_day: 0,
          total_night: 0,
        },
      });
    }

    const zoneIds = zones.map((z) => z.id);
    const { rows: logsRaw } = await query(
      `SELECT l.*, z.area, z.material, z.position, u.full_name AS recorded_by_name
       FROM brick_logs l
       JOIN brick_zones z ON z.id = l.zone_id
       LEFT JOIN users u ON u.id = l.recorded_by
       WHERE l.zone_id = ANY($1::uuid[])
       ORDER BY l.log_date DESC, l.created_at DESC`,
      [zoneIds],
    );

    const logsByZone = new Map();
    const formattedLogs = logsRaw.map((l) => {
      const ringsDone = Number(l.rings_done);
      const item = {
        ...l,
        rings_done: ringsDone,
        recorded_by_name: l.recorded_by_name || "—",
      };
      const list = logsByZone.get(l.zone_id) ?? [];
      list.push(item);
      logsByZone.set(l.zone_id, list);
      return item;
    });

    let totalTarget = 0;
    let totalDoneAll = 0;
    let totalDay = 0;
    let totalNight = 0;

    const formattedZones = zones.map((z) => {
      const zLogs = logsByZone.get(z.id) ?? [];
      const dayDone = zLogs
        .filter((l) => l.shift === "Day")
        .reduce((s, l) => s + l.rings_done, 0);
      const nightDone = zLogs
        .filter((l) => l.shift === "Night")
        .reduce((s, l) => s + l.rings_done, 0);
      const totalDone = dayDone + nightDone;
      const ringActual = Number(z.ring_actual);
      const ringRemaining = ringActual - totalDone;
      const progressPercent =
        ringActual > 0 ? Number(((totalDone / ringActual) * 100).toFixed(1)) : 0;

      totalTarget += ringActual;
      totalDoneAll += totalDone;
      totalDay += dayDone;
      totalNight += nightDone;

      return {
        ...z,
        meter_from: Number(z.meter_from),
        meter_to: Number(z.meter_to),
        ring_actual: ringActual,
        day_done: dayDone,
        night_done: nightDone,
        total_done: totalDone,
        ring_remaining: ringRemaining,
        progress_percent: progressPercent,
        logs: zLogs,
      };
    });

    const overallPercent =
      totalTarget > 0 ? Number(((totalDoneAll / totalTarget) * 100).toFixed(1)) : 0;

    return res.json({
      zones: formattedZones,
      logs: formattedLogs,
      summary: {
        total_ring_actual: totalTarget,
        total_done: totalDoneAll,
        ring_remaining: totalTarget - totalDoneAll,
        progress_percent: overallPercent,
        total_day: totalDay,
        total_night: totalNight,
      },
    });
  } catch (err) {
    return next(err);
  }
});

async function createZone(req, res, next) {
  try {
    const body = req.body ?? {};
    const projectId = String(body.project_id ?? "").trim();
    const area = String(body.area ?? "").trim();
    const material = String(body.material ?? "").trim();
    const brickSizeA = String(body.brick_size_a ?? "").trim();
    const brickSizeB = String(body.brick_size_b ?? "").trim();
    const meterFrom = Number(body.meter_from ?? 0) || 0;
    const meterTo = Number(body.meter_to ?? 0) || 0;
    const ringActual = Number(body.ring_actual ?? 0) || 0;
    const position = String(body.position ?? "BOTTOM").trim().toUpperCase();

    if (!projectId || !area) {
      return res.status(400).json({ error: "project_id dan area wajib diisi" });
    }
    if (!VALID_POSITIONS.includes(position)) {
      return res.status(400).json({ error: "Posisi harus BOTTOM atau UPPER" });
    }
    if (ringActual < 0) {
      return res.status(400).json({ error: "Target ring tidak boleh negatif" });
    }

    const zone = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO brick_zones (project_id, area, material, brick_size_a, brick_size_b, meter_from, meter_to, ring_actual, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [projectId, area, material, brickSizeA, brickSizeB, meterFrom, meterTo, ringActual, position],
      );
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "brick_zones",
        action: "INSERT",
        recordId: rows[0].id,
        detail: rows[0],
      });
      return rows[0];
    });

    return res.status(201).json(zone);
  } catch (err) {
    return next(err);
  }
}

router.post("/", requireRole("admin"), createZone);
router.post("/zones", requireRole("admin"), createZone);

router.patch("/zones/:id", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};

    const updated = await withTransaction(async (client) => {
      const curRes = await client.query("SELECT * FROM brick_zones WHERE id = $1 FOR UPDATE", [id]);
      if (curRes.rows.length === 0) {
        const err = new Error("Zona bricks tidak ditemukan");
        err.status = 404;
        throw err;
      }
      const cur = curRes.rows[0];

      const area = body.area !== undefined ? String(body.area).trim() : cur.area;
      const material = body.material !== undefined ? String(body.material).trim() : cur.material;
      const brickSizeA =
        body.brick_size_a !== undefined ? String(body.brick_size_a).trim() : cur.brick_size_a;
      const brickSizeB =
        body.brick_size_b !== undefined ? String(body.brick_size_b).trim() : cur.brick_size_b;
      const meterFrom =
        body.meter_from !== undefined ? Number(body.meter_from) || 0 : cur.meter_from;
      const meterTo = body.meter_to !== undefined ? Number(body.meter_to) || 0 : cur.meter_to;
      const ringActual =
        body.ring_actual !== undefined ? Number(body.ring_actual) || 0 : cur.ring_actual;
      const position =
        body.position !== undefined ? String(body.position).trim().toUpperCase() : cur.position;

      if (!VALID_POSITIONS.includes(position)) {
        const err = new Error("Posisi harus BOTTOM atau UPPER");
        err.status = 400;
        throw err;
      }

      const { rows } = await client.query(
        `UPDATE brick_zones
         SET area = $1, material = $2, brick_size_a = $3, brick_size_b = $4, meter_from = $5, meter_to = $6, ring_actual = $7, position = $8
         WHERE id = $9
         RETURNING *`,
        [area, material, brickSizeA, brickSizeB, meterFrom, meterTo, ringActual, position, id],
      );
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "brick_zones",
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
});

router.delete("/zones/:id", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    await withTransaction(async (client) => {
      const { rows } = await client.query("DELETE FROM brick_zones WHERE id = $1 RETURNING *", [id]);
      if (rows.length === 0) {
        const err = new Error("Zona bricks tidak ditemukan");
        err.status = 404;
        throw err;
      }
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "brick_zones",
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

router.post("/logs", requireMember, async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const zoneId = String(body.zone_id ?? "").trim();
    const logDate = body.log_date || null;
    const shift = String(body.shift ?? "Day").trim();
    const ringsDone = Number(body.rings_done ?? 0);
    const notes = String(body.notes ?? "").trim();

    if (!zoneId) {
      return res.status(400).json({ error: "zone_id wajib diisi" });
    }
    if (!VALID_SHIFTS.includes(shift)) {
      return res.status(400).json({ error: "Shift harus Day atau Night" });
    }
    if (!Number.isFinite(ringsDone) || ringsDone <= 0) {
      return res.status(400).json({ error: "Jumlah ring selesai harus lebih dari 0" });
    }

    const logRow = await withTransaction(async (client) => {
      const zoneRes = await client.query("SELECT id FROM brick_zones WHERE id = $1", [zoneId]);
      if (zoneRes.rows.length === 0) {
        const err = new Error("Zona bricks tidak ditemukan");
        err.status = 404;
        throw err;
      }

      const { rows } = await client.query(
        `INSERT INTO brick_logs (zone_id, log_date, shift, rings_done, notes, recorded_by)
         VALUES ($1, COALESCE($2::date, current_date), $3, $4, $5, $6)
         RETURNING *`,
        [zoneId, logDate, shift, ringsDone, notes, req.user.id],
      );
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "brick_logs",
        action: "INSERT",
        recordId: rows[0].id,
        detail: rows[0],
      });
      return rows[0];
    });

    return res.status(201).json(logRow);
  } catch (err) {
    return next(err);
  }
});

router.delete("/logs/:id", requireMember, async (req, res, next) => {
  try {
    const { id } = req.params;
    await withTransaction(async (client) => {
      const curRes = await client.query("SELECT * FROM brick_logs WHERE id = $1", [id]);
      if (curRes.rows.length === 0) {
        const err = new Error("Catatan progres tidak ditemukan");
        err.status = 404;
        throw err;
      }
      const cur = curRes.rows[0];
      if (!req.user.roles.includes("admin") && cur.recorded_by !== req.user.id) {
        const err = new Error("Tidak berwenang menghapus catatan ini");
        err.status = 403;
        throw err;
      }
      await client.query("DELETE FROM brick_logs WHERE id = $1", [id]);
      await logActivity(client, {
        actorId: req.user.id,
        tableName: "brick_logs",
        action: "DELETE",
        recordId: id,
        detail: cur,
      });
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
