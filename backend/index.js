import "./env.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import multer from "multer";

import { query } from "./db/pool.js";
import authRouter from "./routes/auth.js";
import usersRouter from "./routes/users.js";
import projectsRouter from "./routes/projects.js";
import budgetRouter from "./routes/budget.js";
import prsRouter, { attachmentsRouter } from "./routes/prs.js";
import workersRouter from "./routes/workers.js";
import archiveRouter from "./routes/archive.js";
import trackerRouter from "./routes/tracker.js";
import bricksRouter from "./routes/bricks.js";
import vendorsRouter from "./routes/vendors.js";
import { startDailyBackupJob } from "./jobs/dailyBackup.js";

const app = express();

app.use(cors({ exposedHeaders: ["Content-Disposition"] }));
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", async (_req, res) => {
  try {
    await query("SELECT 1");
    res.json({ ok: true, db: "connected" });
  } catch (err) {
    res.status(503).json({ ok: false, error: err.message });
  }
});

app.use("/api/auth", authRouter);
app.use("/api/users", usersRouter);
app.use("/api/projects", projectsRouter);
app.use("/api/budget", budgetRouter);
app.use("/api/prs", prsRouter);
app.use("/api/attachments", attachmentsRouter);
app.use("/api/workers", workersRouter);
app.use("/api/archive", archiveRouter);
app.use("/api/tracker", trackerRouter);
app.use("/api/bricks", bricksRouter);
app.use("/api/vendors", vendorsRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Endpoint API tidak ditemukan" });
});

// Global error handler
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ error: "Ukuran file maksimal 15 MB" });
    }
    return res.status(400).json({ error: err.message });
  }

  const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
  if (status >= 500) {
    console.error("[Server Error]", err);
  }
  return res.status(status).json({
    error: err?.message || "Terjadi kesalahan pada server",
  });
});

const port = Number(process.env.PORT || 4000);
const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startDailyBackupJob();
  app.listen(port, () => {
    console.log(`[rapi-backend] Server berjalan di http://localhost:${port}`);
    console.log("[rapi-backend] Cron auto-backup harian aktif (23:59 WIB)");
  });
}

export default app;
