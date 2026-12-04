import cron from "node-cron";
import * as XLSX from "xlsx";
import { query, logActivity, getPool } from "../db/pool.js";
import {
  sanitizeStorageSegment,
  saveMasterBackup,
  saveProjectBackup,
} from "../services/storage.js";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function jakartaDateString(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function jakartaDateKey(value) {
  if (!value) return "";
  if (value instanceof Date) return jakartaDateString(value);
  const trimmed = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10);
  return jakartaDateString(parsed);
}

export function isFirstDayOfMonthJakarta(date = new Date()) {
  return jakartaDateString(date).endsWith("-01");
}

export function previousJakartaMonthString(date = new Date()) {
  const [yearStr, monthStr] = jakartaDateString(date).split("-");
  let year = Number(yearStr);
  let month = Number(monthStr) - 1;
  if (month <= 0) {
    month = 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, "0")}`;
}

function withEmptyFallback(rows, message = "Tidak ada data pada periode ini") {
  return rows.length > 0 ? rows : [{ Keterangan: message }];
}

function normalizeRowForExcel(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (value instanceof Date) {
      out[key] = value.toISOString();
    } else if (value !== null && typeof value === "object") {
      out[key] = JSON.stringify(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export async function fetchAllArchiveSheets() {
  const queries = [
    ["projects", "SELECT * FROM projects ORDER BY created_at ASC"],
    ["budget_items", "SELECT * FROM budget_items ORDER BY project_id ASC, sort ASC, created_at ASC"],
    ["purchase_requests", "SELECT * FROM purchase_requests ORDER BY created_at ASC"],
    ["pr_items", "SELECT * FROM pr_items ORDER BY pr_id ASC, id ASC"],
    ["pr_approvals", "SELECT * FROM pr_approvals ORDER BY created_at ASC"],
    ["pr_closings", "SELECT * FROM pr_closings ORDER BY closed_at ASC"],
    ["pr_closing_sources", "SELECT * FROM pr_closing_sources ORDER BY pr_id ASC, id ASC"],
    ["pr_closing_items", "SELECT * FROM pr_closing_items ORDER BY pr_id ASC, id ASC"],
    ["pr_attachments", "SELECT * FROM pr_attachments ORDER BY created_at ASC"],
    ["workers", "SELECT * FROM workers ORDER BY project_id ASC, kloter ASC, name ASC"],
    ["worker_payments", "SELECT * FROM worker_payments ORDER BY paid_at ASC"],
    ["vendors", "SELECT * FROM vendors ORDER BY name ASC"],
    ["budget_revisions", "SELECT * FROM budget_revisions ORDER BY created_at DESC"],
    ["brick_zones", "SELECT * FROM brick_zones ORDER BY project_id ASC, created_at ASC"],
    ["brick_logs", "SELECT * FROM brick_logs ORDER BY log_date ASC, created_at ASC"],
    ["activity_log", "SELECT * FROM activity_log ORDER BY created_at DESC"],
    ["users", "SELECT id, full_name, email, created_at FROM users ORDER BY created_at ASC"],
  ];

  const results = await Promise.all(queries.map(([, sql]) => query(sql)));
  return queries.map(([name], index) => ({
    name,
    rows: results[index].rows.map(normalizeRowForExcel),
  }));
}

function workbookToBuffer(sheets) {
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const worksheet = XLSX.utils.json_to_sheet(sheet.rows);
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name.slice(0, 31));
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

export function buildProjectArchiveSheets(allSheets, projectId) {
  const byName = new Map(allSheets.map((s) => [s.name, s.rows]));
  const projectRows = (byName.get("projects") ?? []).filter((r) => r.id === projectId);
  const projectPrRows = (byName.get("purchase_requests") ?? []).filter(
    (r) => r.project_id === projectId,
  );
  const prIds = new Set(projectPrRows.map((r) => r.id));
  const projectZones = (byName.get("brick_zones") ?? []).filter((r) => r.project_id === projectId);
  const zoneIds = new Set(projectZones.map((r) => r.id));

  const projectSheets = [
    ["projects", projectRows],
    ["budget_items", (byName.get("budget_items") ?? []).filter((r) => r.project_id === projectId)],
    ["purchase_requests", projectPrRows],
    ["pr_items", (byName.get("pr_items") ?? []).filter((r) => prIds.has(r.pr_id))],
    ["pr_approvals", (byName.get("pr_approvals") ?? []).filter((r) => prIds.has(r.pr_id))],
    ["pr_closings", (byName.get("pr_closings") ?? []).filter((r) => prIds.has(r.pr_id))],
    ["pr_closing_sources", (byName.get("pr_closing_sources") ?? []).filter((r) => prIds.has(r.pr_id))],
    ["pr_closing_items", (byName.get("pr_closing_items") ?? []).filter((r) => prIds.has(r.pr_id))],
    ["pr_attachments", (byName.get("pr_attachments") ?? []).filter((r) => prIds.has(r.pr_id))],
    ["workers", (byName.get("workers") ?? []).filter((r) => r.project_id === projectId)],
    ["worker_payments", (byName.get("worker_payments") ?? []).filter((r) => r.project_id === projectId)],
    ["budget_revisions", (byName.get("budget_revisions") ?? []).filter((r) => r.project_id === projectId)],
    ["brick_zones", projectZones],
    ["brick_logs", (byName.get("brick_logs") ?? []).filter((r) => zoneIds.has(r.zone_id))],
  ];

  return projectSheets.map(([name, rows]) => ({ name, rows }));
}

export async function buildArchiveWorkbookBuffer(dateStr = jakartaDateString()) {
  const sheets = await fetchAllArchiveSheets();
  const buffer = workbookToBuffer(sheets);
  const fileName = `Backup_RAP_PR_${dateStr}.xlsx`;
  return { buffer, fileName, dateStr, sheets };
}

export async function runDailyBackup(actorId = null) {
  const { buffer, fileName, dateStr, sheets } = await buildArchiveWorkbookBuffer();
  const masterSaved = await saveMasterBackup({
    buffer,
    fileName,
    mimeType: XLSX_MIME,
  });

  const projectRows = sheets.find((s) => s.name === "projects")?.rows ?? [];
  const projectBackups = [];
  for (const project of projectRows) {
    const projectCode = sanitizeStorageSegment(project.code, "PROYEK");
    const projectSheets = buildProjectArchiveSheets(sheets, project.id);
    const projectBuffer = workbookToBuffer(projectSheets);
    const projectFileName = `Backup_${projectCode}_${dateStr}.xlsx`;
    const saved = await saveProjectBackup({
      projectCode,
      buffer: projectBuffer,
      fileName: projectFileName,
      mimeType: XLSX_MIME,
    });
    projectBackups.push({
      projectId: project.id,
      projectCode: project.code,
      fileName: saved.fileName,
      storageMode: saved.mode,
      relativePath: saved.relativePath,
      driveFileId: saved.driveFileId,
    });
  }

  await logActivity(getPool(), {
    actorId,
    tableName: "archive",
    action: "BACKUP",
    recordId: null,
    detail: {
      date: dateStr,
      storage_mode: masterSaved.mode,
      file_name: masterSaved.fileName,
      relative_path: masterSaved.relativePath,
      drive_file_id: masterSaved.driveFileId,
      drive_web_link: masterSaved.webViewLink,
      project_backups: projectBackups.map((p) => ({
        code: p.projectCode,
        file_name: p.fileName,
        relative_path: p.relativePath,
      })),
    },
  });

  return {
    date: dateStr,
    storageMode: masterSaved.mode,
    fileName: masterSaved.fileName,
    relativePath: masterSaved.relativePath,
    driveFileId: masterSaved.driveFileId,
    webViewLink: masterSaved.webViewLink,
    projectBackups,
  };
}

const PAYMENT_KIND_LABELS = {
  uang_saku: "Uang saku",
  transport: "Transport",
  kasbon: "Kasbon",
};

export function buildMonthlyReportSheets({
  projects,
  budgets,
  prs,
  prItems,
  closings,
  closingItems,
  workerPayments,
  monthStr,
}) {
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const budgetById = new Map(budgets.map((b) => [b.id, b]));
  const itemsByPrId = new Map();
  for (const item of prItems) {
    const arr = itemsByPrId.get(item.pr_id) ?? [];
    arr.push(item);
    itemsByPrId.set(item.pr_id, arr);
  }
  const closingByPrId = new Map(closings.map((c) => [c.pr_id, c]));
  const closingItemsByPrId = new Map();
  for (const ci of closingItems) {
    const arr = closingItemsByPrId.get(ci.pr_id) ?? [];
    arr.push(ci);
    closingItemsByPrId.set(ci.pr_id, arr);
  }

  const prAmount = (pr) =>
    (itemsByPrId.get(pr.id) ?? []).reduce(
      (sum, item) => sum + Number(item.qty) * Number(item.price),
      0,
    );

  const periodPrs = prs.filter((p) => jakartaDateKey(p.created_at).startsWith(monthStr));
  const periodClosedPrs = prs.filter((p) => {
    if (p.status !== "Closed") return false;
    const c = closingByPrId.get(p.id);
    return jakartaDateKey(c?.closed_at ?? p.created_at).startsWith(monthStr);
  });
  const periodWorkerPayments = workerPayments.filter((wp) =>
    jakartaDateKey(wp.paid_at).startsWith(monthStr),
  );

  const activeProjectIds = new Set([
    ...projects.filter((p) => p.status === "aktif").map((p) => p.id),
    ...periodPrs.map((p) => p.project_id),
    ...periodClosedPrs.map((p) => p.project_id),
    ...periodWorkerPayments.map((wp) => wp.project_id),
  ]);

  // 1. Ringkasan per proyek aktif / beraktivitas di bulan target
  const ringkasanRows = projects
    .filter((p) => activeProjectIds.has(p.id))
    .map((project) => {
      const projBudgets = budgets.filter((b) => b.project_id === project.id);
      const totalRap = projBudgets.reduce((s, b) => s + Number(b.total_price), 0);
      const cumulativeUsed = projBudgets.reduce((s, b) => s + Number(b.used), 0);
      const projPeriodClosed = periodClosedPrs
        .filter((p) => p.project_id === project.id)
        .reduce((s, p) => s + Number(closingByPrId.get(p.id)?.spent ?? prAmount(p)), 0);
      const projPeriodCommitted = periodPrs
        .filter(
          (p) =>
            p.project_id === project.id &&
            (p.status === "Disetujui" || p.status === "Ditransfer"),
        )
        .reduce((s, p) => s + prAmount(p), 0);
      const projWorkerTotal = periodWorkerPayments
        .filter((wp) => wp.project_id === project.id)
        .reduce((s, wp) => s + Number(wp.amount), 0);

      return {
        "Kode Proyek": project.code,
        "Nama Proyek": project.name,
        Klien: project.client || "—",
        Status: project.status,
        Periode: monthStr,
        "Total Anggaran RAP": totalRap,
        "Terpakai Periode (Aktual Closed)": projPeriodClosed,
        "Komitmen Periode (Disetujui/Ditransfer)": projPeriodCommitted,
        "Total Beban PR Periode": projPeriodClosed + projPeriodCommitted,
        "Pembayaran Pekerja Periode": projWorkerTotal,
        "Total Terpakai Kumulatif": cumulativeUsed,
        "Sisa Saldo RAP": totalRap - cumulativeUsed,
        "Serapan Kumulatif (%)":
          totalRap > 0 ? Math.round((cumulativeUsed / totalRap) * 1000) / 10 : 0,
      };
    });

  // Hitung serapan periode per budget_item_id
  const periodByBudget = new Map();
  for (const pr of periodPrs) {
    if (pr.status !== "Disetujui" && pr.status !== "Ditransfer") continue;
    const items = itemsByPrId.get(pr.id) ?? [];
    if (items.length === 0 && pr.budget_item_id) {
      periodByBudget.set(
        pr.budget_item_id,
        (periodByBudget.get(pr.budget_item_id) ?? 0) + prAmount(pr),
      );
    } else {
      for (const item of items) {
        const bId = item.budget_item_id ?? pr.budget_item_id;
        if (!bId) continue;
        periodByBudget.set(
          bId,
          (periodByBudget.get(bId) ?? 0) + Number(item.qty) * Number(item.price),
        );
      }
    }
  }
  for (const pr of periodClosedPrs) {
    const cItems = closingItemsByPrId.get(pr.id) ?? [];
    if (cItems.length > 0) {
      for (const ci of cItems) {
        const bId = ci.budget_item_id ?? pr.budget_item_id;
        if (!bId) continue;
        periodByBudget.set(bId, (periodByBudget.get(bId) ?? 0) + Number(ci.amount));
      }
    } else {
      const items = itemsByPrId.get(pr.id) ?? [];
      const bId = pr.budget_item_id ?? items[0]?.budget_item_id;
      if (bId) {
        const c = closingByPrId.get(pr.id);
        periodByBudget.set(
          bId,
          (periodByBudget.get(bId) ?? 0) + Number(c?.spent ?? prAmount(pr)),
        );
      }
    }
  }

  // 2. Rekap Kategori / Pos RAP
  const rekapKategoriRows = budgets
    .filter((b) => activeProjectIds.has(b.project_id))
    .map((b) => {
      const proj = projectById.get(b.project_id);
      const total = Number(b.total_price);
      const used = Number(b.used);
      const pending = Number(b.pending);
      return {
        Proyek: proj ? `${proj.code} · ${proj.name}` : "—",
        Kategori: b.group_name,
        "Pos RAP": b.description,
        "Total RAP": total,
        "Terpakai Periode Ini": periodByBudget.get(b.id) ?? 0,
        "Total Terpakai Kumulatif": used,
        "Menunggu Approval": pending,
        "Sisa Saldo Pos": total - used,
      };
    });

  // 3. Rekap Vendor
  const vendorMap = new Map();
  for (const pr of periodPrs) {
    const proj = projectById.get(pr.project_id);
    const vendor = (pr.vendor_name || pr.requester || "Tanpa Vendor").trim();
    const bank = pr.bank_name || "";
    const account = pr.bank_account || "";
    const key = `${pr.project_id}__${vendor}__${bank}__${account}`;
    const entry = vendorMap.get(key) ?? {
      projectLabel: proj ? `${proj.code} · ${proj.name}` : "—",
      vendor,
      bank: bank || "—",
      account: account || "—",
      count: 0,
      submitted: 0,
      approved: 0,
      closedSpent: 0,
    };
    const amt = prAmount(pr);
    entry.count += 1;
    entry.submitted += amt;
    if (pr.status === "Disetujui" || pr.status === "Ditransfer" || pr.status === "Closed") {
      entry.approved += amt;
    }
    if (pr.status === "Closed") {
      const c = closingByPrId.get(pr.id);
      entry.closedSpent += Number(c?.spent ?? amt);
    }
    vendorMap.set(key, entry);
  }
  const rekapVendorRows = [...vendorMap.values()].map((v) => ({
    Proyek: v.projectLabel,
    "Vendor / Penerima": v.vendor,
    Bank: v.bank,
    "No. Rekening": v.account,
    "Jumlah PR": v.count,
    "Total Diajukan": v.submitted,
    "Disetujui / Ditransfer": v.approved,
    "Aktual Closed": v.closedSpent,
  }));

  // 4. Detail PR & Item
  const detailPrRows = periodPrs.flatMap((pr) => {
    const proj = projectById.get(pr.project_id);
    const projLabel = proj ? `${proj.code} · ${proj.name}` : "—";
    const items = itemsByPrId.get(pr.id) ?? [];
    if (items.length === 0) {
      const fallbackBudget = pr.budget_item_id ? budgetById.get(pr.budget_item_id) : null;
      return [
        {
          Proyek: projLabel,
          Tanggal: jakartaDateKey(pr.created_at),
          "No. PR": pr.number,
          Tipe: pr.transaction_type || "Direct",
          Keperluan: pr.title,
          Vendor: pr.vendor_name || "—",
          "Pos RAP": fallbackBudget
            ? `${fallbackBudget.group_name} — ${fallbackBudget.description}`
            : "—",
          "Uraian Item": pr.title,
          Qty: 1,
          Satuan: "LS",
          "Harga Satuan": 0,
          Subtotal: 0,
          Pengaju: pr.requester || "—",
          Status: pr.status,
        },
      ];
    }
    return items.map((item) => {
      const posLabel =
        item.budget_group_name && item.budget_description
          ? `${item.budget_group_name} — ${item.budget_description}`
          : "—";
      return {
        Proyek: projLabel,
        Tanggal: jakartaDateKey(pr.created_at),
        "No. PR": pr.number,
        Tipe: pr.transaction_type || "Direct",
        Keperluan: pr.title,
        Vendor: item.vendor_name || pr.vendor_name || "—",
        "Pos RAP": posLabel,
        "Uraian Item": item.description,
        Qty: Number(item.qty),
        Satuan: item.unit,
        "Harga Satuan": Number(item.price),
        Subtotal: Number(item.qty) * Number(item.price),
        Pengaju: pr.requester || "—",
        Status: pr.status,
      };
    });
  });

  // 5. Closing PR
  const closingPrRows = periodClosedPrs.map((pr) => {
    const proj = projectById.get(pr.project_id);
    const c = closingByPrId.get(pr.id);
    const amt = prAmount(pr);
    const received = Number(c?.received ?? amt);
    const spent = Number(c?.spent ?? amt);
    return {
      Proyek: proj ? `${proj.code} · ${proj.name}` : "—",
      "Tanggal Closing": jakartaDateKey(c?.closed_at ?? pr.created_at),
      "No. PR": pr.number,
      Keperluan: pr.title,
      Pengaju: pr.requester || "—",
      "Dana Diterima": received,
      "Belanja Nyata": spent,
      "Sisa Dana": received - spent,
      Penyelesaian: c?.settlement ?? "nihil",
      "Ref / Carry To PR": c?.carry_to_pr || c?.settlement_ref || "—",
      "Catatan Overbudget Direktur": c?.director_overbudget_note || "—",
    };
  });

  // 6. Pekerja & Pembayaran
  const workerPaymentRows = periodWorkerPayments.map((wp) => {
    const proj = projectById.get(wp.project_id);
    return {
      Proyek: proj ? `${proj.code} · ${proj.name}` : "—",
      Tanggal: jakartaDateKey(wp.paid_at),
      "Nama Pekerja": wp.worker_name,
      Kloter: wp.kloter || "Tanpa kloter",
      Posisi: wp.position || "—",
      Jenis: PAYMENT_KIND_LABELS[wp.kind] ?? wp.kind,
      Nominal: Number(wp.amount),
      Catatan: wp.note || "—",
    };
  });

  return [
    { name: "Ringkasan", rows: withEmptyFallback(ringkasanRows) },
    { name: "Rekap Kategori", rows: withEmptyFallback(rekapKategoriRows) },
    { name: "Rekap Vendor", rows: withEmptyFallback(rekapVendorRows) },
    { name: "Detail PR & Item", rows: withEmptyFallback(detailPrRows) },
    { name: "Closing PR", rows: withEmptyFallback(closingPrRows) },
    { name: "Pekerja & Pembayaran", rows: withEmptyFallback(workerPaymentRows) },
  ];
}

export async function buildMonthlyReportWorkbookBuffer(monthStr = previousJakartaMonthString()) {
  if (!/^\d{4}-\d{2}$/.test(monthStr)) {
    throw new Error("Format bulan laporan harus YYYY-MM");
  }

  const [projectsRes, budgetRes, prsRes, prItemsRes, closingsRes, closingItemsRes, workerPaymentsRes] =
    await Promise.all([
      query("SELECT * FROM projects ORDER BY created_at ASC"),
      query(`WITH item_pending AS (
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
             ORDER BY b.project_id ASC, b.sort ASC, b.created_at ASC`),
      query(
        `SELECT pr.*, u.full_name AS requester
         FROM purchase_requests pr
         LEFT JOIN users u ON u.id = pr.requested_by
         ORDER BY pr.created_at ASC`,
      ),
      query(
        `SELECT pi.*, b.group_name AS budget_group_name, b.description AS budget_description
         FROM pr_items pi
         LEFT JOIN budget_items b ON b.id = pi.budget_item_id
         ORDER BY pi.pr_id ASC, pi.id ASC`,
      ),
      query("SELECT * FROM pr_closings"),
      query(
        `SELECT ci.*, b.group_name AS budget_group_name, b.description AS budget_description
         FROM pr_closing_items ci
         LEFT JOIN budget_items b ON b.id = ci.budget_item_id`,
      ),
      query(
        `SELECT wp.*, w.name AS worker_name, w.kloter, w.position
         FROM worker_payments wp
         JOIN workers w ON w.id = wp.worker_id
         ORDER BY wp.paid_at ASC`,
      ),
    ]);

  const sourceData = {
    projects: projectsRes.rows,
    budgets: budgetRes.rows,
    prs: prsRes.rows,
    prItems: prItemsRes.rows,
    closings: closingsRes.rows,
    closingItems: closingItemsRes.rows,
    workerPayments: workerPaymentsRes.rows,
  };

  const sheets = buildMonthlyReportSheets({ ...sourceData, monthStr });
  const buffer = workbookToBuffer(sheets);
  const fileName = `Laporan_${monthStr}.xlsx`;
  return { buffer, fileName, monthStr, sourceData };
}

export async function runMonthlyBackup(actorId = null, targetMonth = previousJakartaMonthString()) {
  const { buffer, fileName, monthStr, sourceData } =
    await buildMonthlyReportWorkbookBuffer(targetMonth);
  const masterSaved = await saveMasterBackup({
    buffer,
    fileName,
    mimeType: XLSX_MIME,
  });

  const projectBackups = [];
  for (const project of sourceData.projects) {
    const projectCode = sanitizeStorageSegment(project.code, "PROYEK");
    const projectPrs = sourceData.prs.filter((p) => p.project_id === project.id);
    const projectPrIds = new Set(projectPrs.map((p) => p.id));
    const projectSheets = buildMonthlyReportSheets({
      projects: [project],
      budgets: sourceData.budgets.filter((b) => b.project_id === project.id),
      prs: projectPrs,
      prItems: sourceData.prItems.filter((it) => projectPrIds.has(it.pr_id)),
      closings: sourceData.closings.filter((c) => projectPrIds.has(c.pr_id)),
      closingItems: sourceData.closingItems.filter((ci) => projectPrIds.has(ci.pr_id)),
      workerPayments: sourceData.workerPayments.filter((wp) => wp.project_id === project.id),
      monthStr,
    });
    const projectBuffer = workbookToBuffer(projectSheets);
    const projectFileName = `Laporan_${projectCode}_${monthStr}.xlsx`;
    const saved = await saveProjectBackup({
      projectCode,
      buffer: projectBuffer,
      fileName: projectFileName,
      mimeType: XLSX_MIME,
    });
    projectBackups.push({
      projectId: project.id,
      projectCode: project.code,
      fileName: saved.fileName,
      storageMode: saved.mode,
      relativePath: saved.relativePath,
      driveFileId: saved.driveFileId,
    });
  }

  await logActivity(getPool(), {
    actorId,
    tableName: "archive",
    action: "BACKUP_MONTHLY",
    recordId: null,
    detail: {
      month: monthStr,
      storage_mode: masterSaved.mode,
      file_name: masterSaved.fileName,
      relative_path: masterSaved.relativePath,
      drive_file_id: masterSaved.driveFileId,
      drive_web_link: masterSaved.webViewLink,
      project_backups: projectBackups.map((p) => ({
        code: p.projectCode,
        file_name: p.fileName,
        relative_path: p.relativePath,
      })),
    },
  });

  return {
    month: monthStr,
    storageMode: masterSaved.mode,
    fileName: masterSaved.fileName,
    relativePath: masterSaved.relativePath,
    driveFileId: masterSaved.driveFileId,
    webViewLink: masterSaved.webViewLink,
    projectBackups,
  };
}

let scheduledTask = null;

export function startDailyBackupJob() {
  if (scheduledTask) return scheduledTask;

  scheduledTask = cron.schedule(
    "59 23 * * *",
    async () => {
      console.log("[Backup Harian] Memulai backup otomatis...");
      try {
        const res = await runDailyBackup(null);
        console.log(
          `[Backup Harian] Berhasil (${res.storageMode}): ${res.fileName} (${res.relativePath})`,
        );
      } catch (err) {
        console.error("[Backup Harian] Gagal:", err.message || err);
      }

      if (isFirstDayOfMonthJakarta()) {
        const prevMonth = previousJakartaMonthString();
        console.log(`[Backup Bulanan] Tanggal 1 terdeteksi, membuat laporan ${prevMonth}...`);
        try {
          const monthly = await runMonthlyBackup(null, prevMonth);
          console.log(
            `[Backup Bulanan] Berhasil (${monthly.storageMode}): ${monthly.fileName} (${monthly.relativePath})`,
          );
        } catch (monthlyErr) {
          console.error("[Backup Bulanan] Gagal:", monthlyErr.message || monthlyErr);
        }
      }
    },
    { timezone: "Asia/Jakarta" },
  );

  return scheduledTask;
}
