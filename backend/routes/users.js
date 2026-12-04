import { Router } from "express";
import { query, withTransaction, logActivity } from "../db/pool.js";
import { requireAuth, requireMember, requireRole, VALID_ROLES } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);

router.get("/", requireMember, async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT u.id, u.full_name, u.email, u.created_at,
              COALESCE(array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL), '{}') AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at ASC`,
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/roles", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const role = String(req.body?.role ?? "").trim();

    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Peran tidak valid: ${role}` });
    }

    await withTransaction(async (client) => {
      const target = await client.query("SELECT id FROM users WHERE id = $1", [id]);
      if (target.rows.length === 0) {
        const err = new Error("Pengguna tidak ditemukan");
        err.status = 404;
        throw err;
      }

      await client.query(
        "INSERT INTO user_roles (user_id, role) VALUES ($1, $2) ON CONFLICT (user_id, role) DO NOTHING",
        [id, role],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "user_roles",
        action: "INSERT",
        recordId: id,
        detail: { user_id: id, role },
      });
    });

    const { rows } = await query("SELECT role FROM user_roles WHERE user_id = $1", [id]);
    res.status(201).json({ user_id: id, roles: rows.map((r) => r.role) });
  } catch (err) {
    next(err);
  }
});

router.put("/:id/roles", requireRole("admin"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const rawRoles = Array.isArray(req.body?.roles) ? req.body.roles : [];
    const roles = [...new Set(rawRoles.map((r) => String(r).trim()))];

    const invalid = roles.filter((r) => !VALID_ROLES.includes(r));
    if (invalid.length > 0) {
      return res.status(400).json({ error: `Peran tidak valid: ${invalid.join(", ")}` });
    }

    if (id === req.user.id && !roles.includes("admin")) {
      return res.status(400).json({ error: "Tidak dapat mencabut peran admin milik sendiri" });
    }

    await withTransaction(async (client) => {
      const target = await client.query("SELECT id FROM users WHERE id = $1", [id]);
      if (target.rows.length === 0) {
        const err = new Error("Pengguna tidak ditemukan");
        err.status = 404;
        throw err;
      }

      await client.query("DELETE FROM user_roles WHERE user_id = $1", [id]);
      for (const role of roles) {
        await client.query("INSERT INTO user_roles (user_id, role) VALUES ($1, $2)", [id, role]);
      }

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "user_roles",
        action: "UPDATE",
        recordId: id,
        detail: { user_id: id, roles },
      });
    });

    res.json({ user_id: id, roles });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id/roles/:role", requireRole("admin"), async (req, res, next) => {
  try {
    const { id, role } = req.params;

    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Peran tidak valid: ${role}` });
    }

    if (id === req.user.id && role === "admin") {
      return res.status(400).json({ error: "Tidak dapat mencabut peran admin milik sendiri" });
    }

    await withTransaction(async (client) => {
      await client.query("DELETE FROM user_roles WHERE user_id = $1 AND role = $2", [id, role]);

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "user_roles",
        action: "DELETE",
        recordId: id,
        detail: { user_id: id, role },
      });
    });

    const { rows } = await query("SELECT role FROM user_roles WHERE user_id = $1", [id]);
    res.json({ user_id: id, roles: rows.map((r) => r.role) });
  } catch (err) {
    next(err);
  }
});

export default router;
