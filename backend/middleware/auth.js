import jwt from "jsonwebtoken";
import { query } from "../db/pool.js";

export const VALID_ROLES = [
  "admin",
  "pengaju",
  "pemeriksa",
  "penyetuju",
  "keuangan",
  "direktur",
];

export const ROLE_LABELS = {
  admin: "Admin",
  pengaju: "Pengaju",
  pemeriksa: "Pemeriksa",
  penyetuju: "Penyetuju",
  keuangan: "Keuangan",
  direktur: "Direktur",
};

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET belum diatur di backend/.env");
  }
  return secret;
}

export function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, getJwtSecret(), {
    expiresIn: "7d",
  });
}

function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  if (req.method === "GET" && typeof req.query.token === "string" && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

export async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ error: "Autentikasi diperlukan" });
    }

    let payload;
    try {
      payload = jwt.verify(token, getJwtSecret());
    } catch {
      return res.status(401).json({ error: "Sesi tidak valid atau sudah kedaluwarsa" });
    }

    const userId = payload?.sub;
    if (!userId) {
      return res.status(401).json({ error: "Token tidak valid" });
    }

    const { rows } = await query(
      `SELECT u.id, u.full_name, u.email,
              COALESCE(array_agg(ur.role) FILTER (WHERE ur.role IS NOT NULL), '{}') AS roles
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       WHERE u.id = $1
       GROUP BY u.id`,
      [userId],
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: "Akun tidak ditemukan" });
    }

    req.user = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

/** Rejects users who have registered but have not yet been assigned any role by Admin. */
export function requireMember(req, res, next) {
  if (!req.user || !Array.isArray(req.user.roles) || req.user.roles.length === 0) {
    return res.status(403).json({
      error: "Akun Anda belum diberi peran. Minta Admin mengaktifkan akun Anda.",
    });
  }
  return next();
}

/** Allows Admin or any user possessing at least one of `allowedRoles`. */
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    const roles = req.user?.roles ?? [];
    if (roles.includes("admin") || allowedRoles.some((r) => roles.includes(r))) {
      return next();
    }
    return res.status(403).json({ error: "Anda tidak memiliki izin untuk tindakan ini" });
  };
}
