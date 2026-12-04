import { Router } from "express";
import multer from "multer";
import { query, withTransaction, logActivity } from "../db/pool.js";
import { requireAuth, requireMember, requireRole, ROLE_LABELS } from "../middleware/auth.js";
import {
  savePrAttachment,
  streamStoredFile,
} from "../services/storage.js";
import {
  generateClosingMergedPdf,
  generatePengajuanPdf,
} from "../services/prPdf.js";

const router = Router();
export const attachmentsRouter = Router();

const VALID_ATTACHMENT_KINDS = [
  "nota",
  "dokumen_ttd",
  "bukti_transfer",
  "bukti_pengembalian",
  "surat_tanpa_nota",
];

const VALID_SETTLEMENTS = ["dikembalikan", "dibawa", "nihil"];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

function pickRoleLabel(userRoles, preferredRoles) {
  for (const r of preferredRoles) {
    if (userRoles.includes(r)) return ROLE_LABELS[r] || r;
  }
  if (userRoles.includes("admin")) return ROLE_LABELS.admin;
  return ROLE_LABELS[userRoles[0]] || userRoles[0] || "";
}

router.use(requireAuth, requireMember);

router.get("/", async (req, res, next) => {
  try {
    const projectId = req.query.project_id ? String(req.query.project_id) : null;
    const params = [];
    let whereClause = "";
    if (projectId) {
      params.push(projectId);
      whereClause = "WHERE pr.project_id = $1";
    }

    const { rows: prs } = await query(
      `SELECT pr.*,
              u.full_name AS requester,
              b.group_name AS budget_group_name,
              b.description AS budget_description,
              COALESCE((SELECT SUM(pi.qty * pi.price) FROM pr_items pi WHERE pi.pr_id = pr.id), 0) AS amount,
              (SELECT row_to_json(c) FROM pr_closings c WHERE c.pr_id = pr.id) AS pr_closings
       FROM purchase_requests pr
       LEFT JOIN users u ON u.id = pr.requested_by
       LEFT JOIN budget_items b ON b.id = pr.budget_item_id
       ${whereClause}
       ORDER BY pr.created_at DESC`,
      params,
    );

    if (prs.length === 0) {
      return res.json([]);
    }

    const prIds = prs.map((p) => p.id);
    const [{ rows: items }, { rows: closingItems }] = await Promise.all([
      query(
        `SELECT pi.*, b.group_name AS budget_group_name, b.description AS budget_description
         FROM pr_items pi
         LEFT JOIN budget_items b ON b.id = pi.budget_item_id
         WHERE pi.pr_id = ANY($1::uuid[])`,
        [prIds],
      ),
      query(
        `SELECT * FROM pr_closing_items WHERE pr_id = ANY($1::uuid[]) ORDER BY spend_date ASC NULLS LAST, id ASC`,
        [prIds],
      ),
    ]);

    const itemsByPr = new Map();
    for (const item of items) {
      const list = itemsByPr.get(item.pr_id) ?? [];
      list.push({
        ...item,
        qty: Number(item.qty),
        price: Number(item.price),
      });
      itemsByPr.set(item.pr_id, list);
    }

    const closingItemsByPr = new Map();
    for (const ci of closingItems) {
      const list = closingItemsByPr.get(ci.pr_id) ?? [];
      list.push({
        ...ci,
        qty: Number(ci.qty),
        unit_price: Number(ci.unit_price),
        amount: Number(ci.amount),
      });
      closingItemsByPr.set(ci.pr_id, list);
    }

    const formatted = prs.map((pr) => {
      const prItems = itemsByPr.get(pr.id) ?? [];
      const firstBudget = prItems.find((i) => i.budget_group_name);
      return {
        ...pr,
        requester: pr.requester || "—",
        amount: Number(pr.amount),
        budget_items: pr.budget_group_name
          ? { group_name: pr.budget_group_name, description: pr.budget_description }
          : firstBudget
            ? { group_name: firstBudget.budget_group_name, description: firstBudget.budget_description }
            : null,
        pr_items: prItems,
        closing_items: closingItemsByPr.get(pr.id) ?? [],
      };
    });

    return res.json(formatted);
  } catch (err) {
    return next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rows: prRows } = await query(
      `SELECT pr.*, u.full_name AS requester
       FROM purchase_requests pr
       LEFT JOIN users u ON u.id = pr.requested_by
       WHERE pr.id = $1`,
      [id],
    );
    if (prRows.length === 0) {
      return res.status(404).json({ error: "PR tidak ditemukan" });
    }

    const [itemsRes, approvalsRes, attachmentsRes, closingRes, sourcesRes, closingItemsRes] =
      await Promise.all([
        query(
          `SELECT pi.*, b.group_name AS budget_group_name, b.description AS budget_description
           FROM pr_items pi
           LEFT JOIN budget_items b ON b.id = pi.budget_item_id
           WHERE pi.pr_id = $1`,
          [id],
        ),
        query(
          `SELECT a.*, u.full_name AS "actorName"
           FROM pr_approvals a
           LEFT JOIN users u ON u.id = a.actor
           WHERE a.pr_id = $1
           ORDER BY a.created_at ASC`,
          [id],
        ),
        query(
          `SELECT att.*, u.full_name AS uploaded_by_name
           FROM pr_attachments att
           LEFT JOIN users u ON u.id = att.uploaded_by
           WHERE att.pr_id = $1
           ORDER BY att.created_at ASC`,
          [id],
        ),
        query("SELECT * FROM pr_closings WHERE pr_id = $1", [id]),
        query("SELECT * FROM pr_closing_sources WHERE pr_id = $1 ORDER BY source_date ASC NULLS LAST", [id]),
        query("SELECT * FROM pr_closing_items WHERE pr_id = $1 ORDER BY spend_date ASC NULLS LAST", [id]),
      ]);

    const pr = prRows[0];
    const items = itemsRes.rows.map((i) => ({ ...i, qty: Number(i.qty), price: Number(i.price) }));
    const amount = items.reduce((s, i) => s + i.qty * i.price, 0);

    return res.json({
      ...pr,
      requester: pr.requester || "—",
      amount,
      pr_items: items,
      approvals: approvalsRes.rows.map((a) => ({ ...a, actorName: a.actorName || "—" })),
      attachments: attachmentsRes.rows,
      pr_closings: closingRes.rows[0] ?? null,
      closing_sources: sourcesRes.rows,
      closing_items: closingItemsRes.rows,
    });
  } catch (err) {
    return next(err);
  }
});

function sendPdfResponse(res, buffer, fileName) {
  const asciiName = String(fileName).replace(/[^\x20-\x7E]|["\\]/g, "_");
  const encodedName = encodeURIComponent(fileName);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
  );
  res.send(buffer);
}

async function loadPrPdfContext(id, includeClosing = false) {
  const { rows: prRows } = await query(
    `SELECT pr.*,
            u.full_name AS requester,
            p.code AS project_code,
            p.name AS project_name,
            p.client AS project_client,
            b.group_name AS budget_group_name,
            b.description AS budget_description
     FROM purchase_requests pr
     LEFT JOIN users u ON u.id = pr.requested_by
     JOIN projects p ON p.id = pr.project_id
     LEFT JOIN budget_items b ON b.id = pr.budget_item_id
     WHERE pr.id = $1`,
    [id],
  );
  if (prRows.length === 0) return null;

  const row = prRows[0];
  const project = {
    id: row.project_id,
    code: row.project_code,
    name: row.project_name,
    client: row.project_client,
  };
  const pr = {
    ...row,
    requester: row.requester || "—",
  };

  const queries = [
    query(
      `SELECT pi.*, b.group_name AS budget_group_name, b.description AS budget_description
       FROM pr_items pi
       LEFT JOIN budget_items b ON b.id = pi.budget_item_id
       WHERE pi.pr_id = $1
       ORDER BY pi.id ASC`,
      [id],
    ),
    query(
      `SELECT a.*, u.full_name AS "actorName"
       FROM pr_approvals a
       LEFT JOIN users u ON u.id = a.actor
       WHERE a.pr_id = $1
       ORDER BY a.created_at ASC`,
      [id],
    ),
  ];

  if (includeClosing) {
    queries.push(
      query("SELECT * FROM pr_closings WHERE pr_id = $1", [id]),
      query("SELECT * FROM pr_closing_sources WHERE pr_id = $1 ORDER BY source_date ASC NULLS LAST", [id]),
      query(
        `SELECT ci.*, b.group_name AS budget_group_name, b.description AS budget_description
         FROM pr_closing_items ci
         LEFT JOIN budget_items b ON b.id = ci.budget_item_id
         WHERE ci.pr_id = $1
         ORDER BY ci.spend_date ASC NULLS LAST, ci.id ASC`,
        [id],
      ),
      query("SELECT * FROM pr_attachments WHERE pr_id = $1 ORDER BY created_at ASC", [id]),
    );
  }

  const results = await Promise.all(queries);
  const items = results[0].rows.map((i) => ({ ...i, qty: Number(i.qty), price: Number(i.price) }));
  const approvals = results[1].rows.map((a) => ({ ...a, actorName: a.actorName || "—" }));

  if (!includeClosing) {
    return { pr, project, items, approvals };
  }

  return {
    pr,
    project,
    items,
    approvals,
    closing: results[2].rows[0] ?? null,
    closingSources: results[3].rows,
    closingItems: results[4].rows,
    attachments: results[5].rows,
  };
}

router.get("/:id/pdf/pengajuan", async (req, res, next) => {
  try {
    const ctx = await loadPrPdfContext(req.params.id, false);
    if (!ctx) {
      return res.status(404).json({ error: "PR tidak ditemukan" });
    }
    const { buffer, fileName } = await generatePengajuanPdf(
      ctx.pr,
      ctx.project,
      ctx.items,
      ctx.approvals,
    );
    sendPdfResponse(res, buffer, fileName);
    return undefined;
  } catch (err) {
    return next(err);
  }
});

router.get("/:id/pdf/closing", async (req, res, next) => {
  try {
    const ctx = await loadPrPdfContext(req.params.id, true);
    if (!ctx) {
      return res.status(404).json({ error: "PR tidak ditemukan" });
    }
    if (ctx.pr.status !== "Closed" || !ctx.closing) {
      return res.status(400).json({ error: "Selesaikan closing dulu sebelum mengunduh PDF Closing" });
    }
    const { buffer, fileName } = await generateClosingMergedPdf(
      ctx.pr,
      ctx.project,
      ctx.items,
      ctx.closing,
      ctx.approvals,
      ctx.attachments,
      {
        closingSources: ctx.closingSources,
        closingItems: ctx.closingItems,
      },
    );
    sendPdfResponse(res, buffer, fileName);
    return undefined;
  } catch (err) {
    return next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const projectId = String(body.project_id ?? "").trim();
    const title = String(body.title ?? "").trim();
    const transactionType = body.transaction_type === "Advance" ? "Advance" : "Direct";
    const vendorName = String(body.vendor_name ?? "").trim();
    const bankName = String(body.bank_name ?? "").trim();
    const bankAccount = String(body.bank_account ?? "").trim();
    const defaultBudgetItemId = body.budget_item_id ? String(body.budget_item_id).trim() : null;
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!projectId || !title) {
      return res.status(400).json({ error: "project_id dan title wajib diisi" });
    }

    const items = rawItems
      .map((item) => ({
        budget_item_id: item.budget_item_id ? String(item.budget_item_id).trim() : defaultBudgetItemId,
        description: String(item.description ?? "").trim(),
        qty: Number(item.qty ?? 1),
        unit: String(item.unit ?? "pcs").trim() || "pcs",
        price: Number(item.price ?? 0),
        vendor_name: String(item.vendor_name ?? "").trim(),
        remarks: String(item.remarks ?? "").trim(),
      }))
      .filter((item) => item.description.length > 0);

    if (items.length === 0) {
      return res.status(400).json({ error: "Minimal harus ada 1 rincian barang/jasa" });
    }

    for (const item of items) {
      if (!item.budget_item_id) {
        return res.status(400).json({ error: "Setiap item PR harus terhubung ke pos anggaran RAP" });
      }
      if (!Number.isFinite(item.qty) || item.qty <= 0 || !Number.isFinite(item.price) || item.price < 0) {
        return res.status(400).json({ error: "Jumlah dan harga item PR tidak valid" });
      }
    }

    const pr = await withTransaction(async (client) => {
      const projRes = await client.query("SELECT id, status FROM projects WHERE id = $1", [projectId]);
      if (projRes.rows.length === 0) {
        const err = new Error("Proyek tidak ditemukan");
        err.status = 404;
        throw err;
      }
      if (projRes.rows[0].status === "ditutup") {
        const err = new Error("Proyek sudah ditutup, tidak bisa membuat PR baru");
        err.status = 400;
        throw err;
      }

      const isAdmin = req.user.roles.includes("admin");
      if (!isAdmin) {
        const unclosedRes = await client.query(
          "SELECT number FROM purchase_requests WHERE requested_by = $1 AND status = 'Ditransfer' LIMIT 1",
          [req.user.id],
        );
        if (unclosedRes.rows.length > 0) {
          const err = new Error(
            `Masih ada PR Anda (${unclosedRes.rows[0].number}) yang belum closing. Selesaikan closing dulu sebelum mengajukan PR baru.`,
          );
          err.status = 400;
          throw err;
        }
      }

      const uniqueBudgetIds = [...new Set(items.map((i) => i.budget_item_id))];
      const budgetCheck = await client.query(
        "SELECT id FROM budget_items WHERE project_id = $1 AND id = ANY($2::uuid[])",
        [projectId, uniqueBudgetIds],
      );
      if (budgetCheck.rows.length !== uniqueBudgetIds.length) {
        const err = new Error("Pos anggaran RAP tidak valid atau bukan milik proyek ini");
        err.status = 400;
        throw err;
      }

      const prBudgetId = defaultBudgetItemId || items[0].budget_item_id;
      const { rows: prRows } = await client.query(
        `INSERT INTO purchase_requests (
           project_id, budget_item_id, title, transaction_type, vendor_name, bank_name, bank_account, requested_by, status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Diajukan')
         RETURNING *`,
        [projectId, prBudgetId, title, transactionType, vendorName, bankName, bankAccount, req.user.id],
      );
      const createdPr = prRows[0];

      const insertedItems = [];
      for (const item of items) {
        const { rows: itemRows } = await client.query(
          `INSERT INTO pr_items (pr_id, budget_item_id, description, qty, unit, price, vendor_name, remarks)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            createdPr.id,
            item.budget_item_id,
            item.description,
            item.qty,
            item.unit,
            item.price,
            item.vendor_name,
            item.remarks,
          ],
        );
        insertedItems.push(itemRows[0]);
      }

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "purchase_requests",
        action: "INSERT",
        recordId: createdPr.id,
        detail: { ...createdPr, items: insertedItems },
      });

      return { ...createdPr, pr_items: insertedItems };
    });

    return res.status(201).json(pr);
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/advance", async (req, res, next) => {
  try {
    const { id } = req.params;
    const to = String(req.body?.to ?? "").trim();
    const note = req.body?.note !== undefined && req.body?.note !== null ? String(req.body.note).trim() : null;

    const validTargets = ["Dicek", "Disetujui", "Ditransfer", "Ditolak", "Dibatalkan"];
    if (!validTargets.includes(to)) {
      return res.status(400).json({ error: `Status tujuan tidak valid: ${to}` });
    }

    const updated = await withTransaction(async (client) => {
      const prRes = await client.query(
        "SELECT * FROM purchase_requests WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (prRes.rows.length === 0) {
        const err = new Error("PR tidak ditemukan");
        err.status = 404;
        throw err;
      }

      const pr = prRes.rows[0];
      const roles = req.user.roles;
      const isAdmin = roles.includes("admin");
      const cur = pr.status;

      let allowed = false;
      let roleLabel = "";

      if (to === "Dibatalkan") {
        allowed = (cur === "Diajukan" || cur === "Dicek") && (isAdmin || pr.requested_by === req.user.id);
        roleLabel = isAdmin ? ROLE_LABELS.admin : ROLE_LABELS.pengaju;
      } else if (cur === "Diajukan" && (to === "Dicek" || to === "Ditolak")) {
        allowed = isAdmin || roles.includes("pemeriksa");
        roleLabel = pickRoleLabel(roles, ["pemeriksa", "admin"]);
      } else if (cur === "Dicek" && (to === "Disetujui" || to === "Ditolak")) {
        allowed = isAdmin || roles.includes("penyetuju");
        roleLabel = pickRoleLabel(roles, ["penyetuju", "admin"]);
      } else if (cur === "Disetujui" && to === "Ditransfer") {
        allowed = isAdmin || roles.includes("keuangan");
        roleLabel = pickRoleLabel(roles, ["keuangan", "admin"]);
      }

      if (!allowed) {
        const err = new Error("Tidak berwenang mengubah status ini");
        err.status = 403;
        throw err;
      }

      if (to === "Ditolak" && !note) {
        const err = new Error("Alasan penolakan wajib diisi");
        err.status = 400;
        throw err;
      }

      if (to === "Ditransfer") {
        const proofRes = await client.query(
          "SELECT 1 FROM pr_attachments WHERE pr_id = $1 AND kind = 'bukti_transfer' LIMIT 1",
          [id],
        );
        if (proofRes.rows.length === 0) {
          const err = new Error("Unggah bukti transfer dulu");
          err.status = 400;
          throw err;
        }
      }

      const { rows: updatedRows } = await client.query(
        `UPDATE purchase_requests
         SET status = $1,
             reject_reason = CASE WHEN $1 = 'Ditolak' THEN $2 ELSE reject_reason END
         WHERE id = $3
         RETURNING *`,
        [to, note, id],
      );

      await client.query(
        `INSERT INTO pr_approvals (pr_id, actor, role_label, to_status, note)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, req.user.id, roleLabel, to, note],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "purchase_requests",
        action: "UPDATE",
        recordId: id,
        detail: { number: pr.number, from: cur, to, note },
      });

      return updatedRows[0];
    });

    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

function parseJsonMaybe(val, fallback) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val;
}

router.post(
  "/:id/close",
  requireRole("keuangan", "direktur", "admin"),
  upload.single("file"),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const body = req.body ?? {};
      const settlement = String(body.settlement ?? "nihil").trim();
      const settlementRef = String(body.settlement_ref ?? "").trim();
      const carryToPr = String(body.carry_to_pr ?? "").trim();
      const rawChecklist = parseJsonMaybe(body.doc_checklist, {});
      const docChecklist =
        rawChecklist && typeof rawChecklist === "object" ? rawChecklist : {};
      const directorOverbudgetNote =
        body.director_overbudget_note !== undefined && body.director_overbudget_note !== null
          ? String(body.director_overbudget_note).trim()
          : null;
      const parsedSources = parseJsonMaybe(body.sources, []);
      const parsedItems = parseJsonMaybe(body.items, []);
      const rawSources = Array.isArray(parsedSources) ? parsedSources : [];
      const rawItems = Array.isArray(parsedItems) ? parsedItems : [];

      if (!VALID_SETTLEMENTS.includes(settlement)) {
        return res.status(400).json({ error: "Pilih penyelesaian sisa (dikembalikan, dibawa, atau nihil)" });
      }

      const closingRecord = await withTransaction(async (client) => {
        const prRes = await client.query(
          `SELECT pr.*, p.code AS project_code
           FROM purchase_requests pr
           JOIN projects p ON p.id = pr.project_id
           WHERE pr.id = $1
           FOR UPDATE OF pr`,
          [id],
        );
        if (prRes.rows.length === 0) {
          const err = new Error("PR tidak ditemukan");
          err.status = 404;
          throw err;
        }

        const pr = prRes.rows[0];
        if (pr.status !== "Ditransfer") {
          const err = new Error("Hanya PR yang sudah ditransfer yang bisa di-closing");
          err.status = 400;
          throw err;
        }

        const { rows: prItems } = await client.query(
          "SELECT * FROM pr_items WHERE pr_id = $1",
          [id],
        );
        const prItemsTotal = prItems.reduce((s, i) => s + Number(i.qty) * Number(i.price), 0);

        const sources = rawSources.map((src) => ({
          source_date: src.source_date || null,
          source_name: String(src.source_name ?? "").trim(),
          received_by: String(src.received_by ?? "").trim(),
          payment_slip_no: String(src.payment_slip_no ?? "").trim(),
          amount: Number(src.amount ?? 0),
        }));
        const sourcesTotal = sources.reduce((s, src) => s + src.amount, 0);
        const received = sources.length > 0 && sourcesTotal > 0 ? sourcesTotal : prItemsTotal;

        let closingItems = rawItems.map((it) => {
          const qty = Number(it.qty ?? 1);
          const unitPrice = Number(it.unit_price ?? 0);
          const amount = it.amount !== undefined ? Number(it.amount) : qty * unitPrice;
          return {
            budget_item_id: it.budget_item_id ? String(it.budget_item_id).trim() : pr.budget_item_id,
            spend_date: it.spend_date || null,
            description: String(it.description ?? "").trim(),
            payment_to: String(it.payment_to ?? "").trim(),
            qty,
            unit_price: unitPrice,
            amount,
            remarks: String(it.remarks ?? "").trim(),
          };
        });

        const spent =
          closingItems.length > 0
            ? closingItems.reduce((s, it) => s + it.amount, 0)
            : Number(body.spent);

        if (!Number.isFinite(spent) || spent < 0) {
          const err = new Error("Total belanja tidak valid");
          err.status = 400;
          throw err;
        }

        if (received - spent !== 0 && settlement === "nihil") {
          const err = new Error("Masih ada sisa dana, pilih dikembalikan atau dibawa ke PR lain");
          err.status = 400;
          throw err;
        }

        if (settlement === "dibawa" && !carryToPr) {
          const err = new Error("Isi nomor PR tujuan");
          err.status = 400;
          throw err;
        }

        if (received - spent > 0 && settlement === "dikembalikan") {
          const refundRes = await client.query(
            "SELECT id FROM pr_attachments WHERE pr_id = $1 AND kind = 'bukti_pengembalian' LIMIT 1",
            [id],
          );
          if (refundRes.rows.length === 0 && !req.file) {
            const err = new Error("Unggah foto bukti transfer pengembalian dana terlebih dahulu");
            err.status = 400;
            throw err;
          }
          if (!settlementRef) {
            const err = new Error("Isi tanggal / referensi pengembalian dana terlebih dahulu");
            err.status = 400;
            throw err;
          }
        }

      // If caller used summary closing without detailed `items`, apportion `spent` across PR's budget items
      // so `pr_closing_items` always reflects actual spent per `budget_item_id`.
      if (closingItems.length === 0 && prItems.length > 0) {
        const grouped = new Map();
        for (const pi of prItems) {
          const bId = pi.budget_item_id || pr.budget_item_id;
          if (!bId) continue;
          grouped.set(bId, (grouped.get(bId) ?? 0) + Number(pi.qty) * Number(pi.price));
        }

        const entries = [...grouped.entries()];
        if (entries.length === 1) {
          closingItems = [
            {
              budget_item_id: entries[0][0],
              spend_date: null,
              description: pr.title,
              payment_to: pr.vendor_name || "",
              qty: 1,
              unit_price: spent,
              amount: spent,
              remarks: "",
            },
          ];
        } else if (entries.length > 1) {
          let remainingToAllocate = spent;
          closingItems = entries.map(([bId, planned], idx) => {
            const allocated =
              idx === entries.length - 1
                ? remainingToAllocate
                : prItemsTotal > 0
                  ? Math.round((spent * planned) / prItemsTotal)
                  : 0;
            remainingToAllocate -= allocated;
            return {
              budget_item_id: bId,
              spend_date: null,
              description: pr.title,
              payment_to: pr.vendor_name || "",
              qty: 1,
              unit_price: allocated,
              amount: allocated,
              remarks: "",
            };
          });
        }
      }

      // Validate all referenced budget_item_id belong to this project and check RAP negative balance
      const spendByBudget = new Map();
      for (const item of closingItems) {
        if (!item.budget_item_id) continue;
        spendByBudget.set(
          item.budget_item_id,
          (spendByBudget.get(item.budget_item_id) ?? 0) + Number(item.amount),
        );
      }

      if (spendByBudget.size > 0) {
        const budgetIds = [...spendByBudget.keys()];
        const budgetRes = await client.query(
          `SELECT id, project_id, description, volume, unit_price, total_price
           FROM budget_items
           WHERE id = ANY($1::uuid[])`,
          [budgetIds],
        );
        if (budgetRes.rows.length !== budgetIds.length || budgetRes.rows.some((b) => b.project_id !== pr.project_id)) {
          const err = new Error("Pos anggaran RAP pada item closing tidak valid");
          err.status = 400;
          throw err;
        }

        const otherUsageRes = await client.query(
          `SELECT b.id AS budget_item_id,
             COALESCE((
               SELECT SUM(pi.qty * pi.price)
               FROM pr_items pi
               JOIN purchase_requests p ON p.id = pi.pr_id
               WHERE pi.budget_item_id = b.id AND p.id <> $2 AND p.status IN ('Disetujui', 'Ditransfer')
             ), 0) +
             COALESCE((
               SELECT SUM(ci.amount)
               FROM pr_closing_items ci
               JOIN purchase_requests p ON p.id = ci.pr_id
               WHERE ci.budget_item_id = b.id AND p.id <> $2 AND p.status = 'Closed'
             ), 0) AS other_used
           FROM budget_items b
           WHERE b.id = ANY($1::uuid[])`,
          [budgetIds, id],
        );
        const otherByBudget = new Map(
          otherUsageRes.rows.map((r) => [r.budget_item_id, Number(r.other_used)]),
        );

        const overbudgetItems = [];
        for (const b of budgetRes.rows) {
          const cap =
            Number(b.total_price) > 0
              ? Number(b.total_price)
              : Number(b.volume) * Number(b.unit_price);
          const projectedUsed = (otherByBudget.get(b.id) ?? 0) + (spendByBudget.get(b.id) ?? 0);
          if (projectedUsed > cap) {
            overbudgetItems.push(b.description);
          }
        }

        if (overbudgetItems.length > 0) {
          const isDirectorOrAdmin =
            req.user.roles.includes("direktur") || req.user.roles.includes("admin");
          if (!isDirectorOrAdmin) {
            const err = new Error(
              `Pengeluaran membuat saldo RAP negatif pada pos: ${overbudgetItems.join(", ")}. Wajib peran Direktur atau Admin beserta catatan overbudget.`,
            );
            err.status = 403;
            throw err;
          }
          if (!directorOverbudgetNote) {
            const err = new Error(
              `Pengeluaran membuat saldo RAP negatif (${overbudgetItems.join(", ")}). Catatan overbudget Direktur (director_overbudget_note) wajib diisi.`,
            );
            err.status = 400;
            throw err;
          }
        }
      }

      let refundSaved = null;
      if (req.file) {
        const stored = await savePrAttachment({
          projectCode: pr.project_code,
          prNumber: pr.number,
          kind: "bukti_pengembalian",
          buffer: req.file.buffer,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
        });
        const { rows: attRows } = await client.query(
          `INSERT INTO pr_attachments (pr_id, kind, drive_file_id, drive_web_link, file_name, mime_type, uploaded_by)
           VALUES ($1, 'bukti_pengembalian', $2, $3, $4, $5, $6)
           RETURNING *`,
          [
            id,
            stored.driveFileId,
            stored.webViewLink,
            req.file.originalname,
            req.file.mimetype || "application/octet-stream",
            req.user.id,
          ],
        );
        refundSaved = attRows[0];
        await logActivity(client, {
          actorId: req.user.id,
          tableName: "pr_attachments",
          action: "INSERT",
          recordId: refundSaved.id,
          detail: {
            pr_id: id,
            number: pr.number,
            kind: "bukti_pengembalian",
            file_name: req.file.originalname,
            storage_mode: stored.mode,
            drive_file_id: stored.driveFileId,
          },
        });
      }

      const finalChecklist =
        received - spent > 0 && settlement === "dikembalikan"
          ? { ...docChecklist, refund_proof: true }
          : docChecklist;

      const { rows: closingRows } = await client.query(
        `INSERT INTO pr_closings (
           pr_id, received, spent, settlement, settlement_ref, carry_to_pr, doc_checklist, director_overbudget_note, closed_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
         RETURNING *`,
        [
          id,
          received,
          spent,
          settlement,
          settlementRef,
          carryToPr,
          JSON.stringify(finalChecklist),
          directorOverbudgetNote,
          req.user.id,
        ],
      );

      for (const src of sources) {
        await client.query(
          `INSERT INTO pr_closing_sources (pr_id, source_date, source_name, received_by, payment_slip_no, amount)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, src.source_date, src.source_name, src.received_by, src.payment_slip_no, src.amount],
        );
      }

      for (const item of closingItems) {
        await client.query(
          `INSERT INTO pr_closing_items (pr_id, budget_item_id, spend_date, description, payment_to, qty, unit_price, amount, remarks)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            id,
            item.budget_item_id,
            item.spend_date,
            item.description,
            item.payment_to,
            item.qty,
            item.unit_price,
            item.amount,
            item.remarks,
          ],
        );
      }

      await client.query("UPDATE purchase_requests SET status = 'Closed' WHERE id = $1", [id]);

      const roleLabel = pickRoleLabel(req.user.roles, ["direktur", "keuangan", "admin"]);
      await client.query(
        `INSERT INTO pr_approvals (pr_id, actor, role_label, to_status, note)
         VALUES ($1, $2, $3, 'Closed', $4)`,
        [id, req.user.id, roleLabel, `Belanja ${spent}`],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "pr_closings",
        action: "INSERT",
        recordId: closingRows[0].id,
        detail: { pr_id: id, number: pr.number, received, spent, settlement, director_overbudget_note: directorOverbudgetNote },
      });

      return closingRows[0];
    });

    return res.status(201).json(closingRecord);
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/attachments", upload.single("file"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const kind = String(req.body?.kind ?? "nota").trim();

    if (!VALID_ATTACHMENT_KINDS.includes(kind)) {
      return res.status(400).json({ error: `Jenis lampiran tidak valid: ${kind}` });
    }
    if (!req.file) {
      return res.status(400).json({ error: "File lampiran wajib diunggah" });
    }

    const { rows: prRows } = await query(
      `SELECT pr.id, pr.number, p.code AS project_code
       FROM purchase_requests pr
       JOIN projects p ON p.id = pr.project_id
       WHERE pr.id = $1`,
      [id],
    );
    if (prRows.length === 0) {
      return res.status(404).json({ error: "PR tidak ditemukan" });
    }
    const pr = prRows[0];

    const stored = await savePrAttachment({
      projectCode: pr.project_code,
      prNumber: pr.number,
      kind,
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
    });

    const attachment = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO pr_attachments (pr_id, kind, drive_file_id, drive_web_link, file_name, mime_type, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          id,
          kind,
          stored.driveFileId,
          stored.webViewLink,
          req.file.originalname,
          req.file.mimetype || "application/octet-stream",
          req.user.id,
        ],
      );

      await logActivity(client, {
        actorId: req.user.id,
        tableName: "pr_attachments",
        action: "INSERT",
        recordId: rows[0].id,
        detail: {
          pr_id: id,
          number: pr.number,
          kind,
          file_name: req.file.originalname,
          storage_mode: stored.mode,
          drive_file_id: stored.driveFileId,
        },
      });

      return rows[0];
    });

    return res.status(201).json(attachment);
  } catch (err) {
    return next(err);
  }
});

// Secure proxy stream for private local or Google Drive files
attachmentsRouter.use(requireAuth, requireMember);
attachmentsRouter.get("/:id", async (req, res, next) => {
  try {
    const { rows } = await query("SELECT * FROM pr_attachments WHERE id = $1", [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: "Lampiran tidak ditemukan" });
    }
    const att = rows[0];
    await streamStoredFile(att.drive_file_id, res, {
      fileName: att.file_name,
      mimeType: att.mime_type,
      download: req.query.download === "1",
    });
    return undefined;
  } catch (err) {
    if (!res.headersSent) {
      return next(err);
    }
    return undefined;
  }
});

export default router;
