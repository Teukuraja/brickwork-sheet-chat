import { Router } from "express";
import bcrypt from "bcryptjs";
import { withTransaction, query, logActivity } from "../db/pool.js";
import { requireAuth, signToken } from "../middleware/auth.js";

const router = Router();

router.post("/register", async (req, res, next) => {
  try {
    const fullName = String(req.body?.full_name ?? req.body?.name ?? "").trim();
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");

    if (!email || !email.includes("@")) {
      return res.status(400).json({ error: "Email tidak valid" });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: "Kata sandi minimal 4 karakter" });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const created = await withTransaction(async (client) => {
      // Serialize first-admin check across concurrent registrations
      await client.query("SELECT pg_advisory_xact_lock(948271)");

      const existing = await client.query("SELECT id FROM users WHERE email = $1", [email]);
      if (existing.rows.length > 0) {
        const err = new Error("Email ini sudah terdaftar. Silakan masuk.");
        err.status = 409;
        throw err;
      }

      const displayName = fullName || email.split("@")[0];
      const { rows: userRows } = await client.query(
        `INSERT INTO users (full_name, email, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, full_name, email, created_at`,
        [displayName, email, passwordHash],
      );
      const user = userRows[0];

      const { rows: adminCheck } = await client.query(
        "SELECT EXISTS (SELECT 1 FROM user_roles WHERE role = 'admin') AS has_admin",
      );

      const roles = [];
      if (!adminCheck[0].has_admin) {
        await client.query(
          "INSERT INTO user_roles (user_id, role) VALUES ($1, 'admin')",
          [user.id],
        );
        roles.push("admin");
      }

      await logActivity(client, {
        actorId: user.id,
        tableName: "users",
        action: "INSERT",
        recordId: user.id,
        detail: { full_name: user.full_name, email: user.email, roles },
      });

      return { ...user, roles };
    });

    const token = signToken(created);
    return res.status(201).json({
      token,
      user: {
        id: created.id,
        full_name: created.full_name,
        email: created.email,
        name: created.full_name || created.email,
        roles: created.roles,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");

    if (!email || !password) {
      return res.status(400).json({ error: "Email dan kata sandi wajib diisi" });
    }

    const { rows } = await query(
      `SELECT u.id, u.full_name, u.email, u.password_hash,
              COALESCE(array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL), '{}') AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       WHERE u.email = $1
       GROUP BY u.id`,
      [email],
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: "Email atau kata sandi salah." });
    }

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Email atau kata sandi salah." });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        name: user.full_name || user.email,
        roles: user.roles,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/me", requireAuth, (req, res) => {
  const { id, full_name, email, roles } = req.user;
  res.json({
    id,
    full_name,
    email,
    name: full_name || email,
    roles,
  });
});

export default router;
