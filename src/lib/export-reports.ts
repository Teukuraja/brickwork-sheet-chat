import type {
  BudgetRow,
  PrApprovalRow,
  PrClosingItemRow,
  PrClosingRow,
  PrClosingSourceRow,
  ProjectRow,
  PrRow,
  WorkerRow,
} from "@/lib/queries";
import { downloadWorkbook } from "@/lib/rap-import";

export type ExportMode = "month" | "range" | "all";

export type ExportPeriod =
  | { mode: "month"; year: number; month: number }
  | { mode: "range"; start: string; end: string }
  | { mode: "all" };

export type ExportSheet = { name: string; rows: Record<string, unknown>[] };

const MONTH_NAMES = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

/** Converts an ISO timestamp or YYYY-MM-DD date string to YYYY-MM-DD in Asia/Jakarta timezone. */
export function toJakartaDateKey(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);
}

export function matchesPeriod(value: string | null | undefined, period: ExportPeriod): boolean {
  if (period.mode === "all") return true;
  const dateKey = toJakartaDateKey(value);
  if (!dateKey) return false;
  if (period.mode === "month") {
    const prefix = `${period.year}-${String(period.month).padStart(2, "0")}`;
    return dateKey.startsWith(prefix);
  }
  if (period.start && dateKey < period.start) return false;
  if (period.end && dateKey > period.end) return false;
  return true;
}

export function periodFileSuffix(period: ExportPeriod): string {
  if (period.mode === "month") {
    return `${period.year}-${String(period.month).padStart(2, "0")}`;
  }
  if (period.mode === "range") {
    return `${period.start || "awal"}_sd_${period.end || "akhir"}`;
  }
  return "Semua";
}

export function periodLabel(period: ExportPeriod): string {
  if (period.mode === "month") {
    const name = MONTH_NAMES[period.month - 1] ?? String(period.month);
    return `${name} ${period.year}`;
  }
  if (period.mode === "range") {
    return `${period.start || "—"} s.d. ${period.end || "—"}`;
  }
  return "Semua Data Proyek";
}

function withEmptyFallback(
  rows: Record<string, unknown>[],
  emptyMessage = "Tidak ada data pada periode terpilih",
): Record<string, unknown>[] {
  return rows.length > 0 ? rows : [{ Keterangan: emptyMessage }];
}

const paymentKindLabels: Record<string, string> = {
  uang_saku: "Uang saku",
  transport: "Transport",
  kasbon: "Kasbon",
};

export function buildDashboardReportSheets({
  project,
  budget,
  prs,
  workers,
  period,
}: {
  project: ProjectRow;
  budget: BudgetRow[];
  prs: PrRow[];
  workers: WorkerRow[];
  period: ExportPeriod;
}): { name: string; rows: Record<string, unknown>[] }[] {
  const budgetById = new Map(budget.map((b) => [b.id, b]));
  const totalRap = budget.reduce((s, b) => s + b.total, 0);
  const cumulativeUsed = budget.reduce((s, b) => s + b.used, 0);

  const periodPrs = prs.filter((p) => matchesPeriod(p.created_at, period));
  const periodClosedPrs = prs.filter(
    (p) => p.status === "Closed" && matchesPeriod(p.pr_closings?.closed_at ?? p.created_at, period),
  );
  const periodCommittedPrs = periodPrs.filter(
    (p) => p.status === "Disetujui" || p.status === "Ditransfer",
  );

  const periodActualClosed = periodClosedPrs.reduce(
    (s, p) => s + Number(p.pr_closings?.spent ?? p.amount),
    0,
  );
  const periodCommitted = periodCommittedPrs.reduce((s, p) => s + p.amount, 0);
  const periodPrSpent = periodActualClosed + periodCommitted;

  const periodWorkerPayments = workers.flatMap((w) =>
    w.worker_payments
      .filter((wp) => matchesPeriod(wp.paid_at, period))
      .map((wp) => ({ worker: w, payment: wp })),
  );
  const periodWorkerTotal = periodWorkerPayments.reduce(
    (s, { payment }) => s + Number(payment.amount),
    0,
  );

  const poValue = Number(project.po_value) || 0;

  // Sheet 1: Ringkasan
  const ringkasanRows = [
    { Uraian: "Kode Proyek", Nilai: project.code },
    { Uraian: "Nama Proyek", Nilai: project.name },
    { Uraian: "Klien", Nilai: project.client || "—" },
    { Uraian: "Periode Laporan", Nilai: periodLabel(period) },
    { Uraian: "Nilai PO", Nilai: poValue },
    { Uraian: "Total RAP Proyek", Nilai: totalRap },
    { Uraian: "Pengeluaran PR Periode Ini (Aktual Closed)", Nilai: periodActualClosed },
    {
      Uraian: "Pengeluaran PR Periode Ini (Komitmen Disetujui/Ditransfer)",
      Nilai: periodCommitted,
    },
    { Uraian: "Total Pengeluaran PR Periode Ini", Nilai: periodPrSpent },
    { Uraian: "Pembayaran Pekerja Periode Ini", Nilai: periodWorkerTotal },
    {
      Uraian: "Total Pengeluaran Periode Ini (PR + Pekerja)",
      Nilai: periodPrSpent + periodWorkerTotal,
    },
    { Uraian: "Total Kumulatif Terpakai RAP", Nilai: cumulativeUsed },
    { Uraian: "Sisa Saldo RAP Kumulatif", Nilai: totalRap - cumulativeUsed },
    {
      Uraian: "Perkiraan Laba (Nilai PO - Total RAP)",
      Nilai: poValue > 0 ? poValue - totalRap : 0,
    },
  ];

  // Sheet 2: Rekap Kategori
  const periodUsedByBudget = new Map<string, number>();
  const periodPendingByBudget = new Map<string, number>();

  for (const pr of periodPrs) {
    if (pr.status === "Diajukan" || pr.status === "Dicek") {
      for (const item of pr.pr_items) {
        const bId = item.budget_item_id ?? pr.budget_item_id;
        if (!bId) continue;
        periodPendingByBudget.set(
          bId,
          (periodPendingByBudget.get(bId) ?? 0) + Number(item.qty) * Number(item.price),
        );
      }
    } else if (pr.status === "Disetujui" || pr.status === "Ditransfer") {
      for (const item of pr.pr_items) {
        const bId = item.budget_item_id ?? pr.budget_item_id;
        if (!bId) continue;
        periodUsedByBudget.set(
          bId,
          (periodUsedByBudget.get(bId) ?? 0) + Number(item.qty) * Number(item.price),
        );
      }
    }
  }

  for (const pr of periodClosedPrs) {
    if (pr.closing_items && pr.closing_items.length > 0) {
      for (const ci of pr.closing_items) {
        const bId = ci.budget_item_id ?? pr.budget_item_id;
        if (!bId) continue;
        periodUsedByBudget.set(bId, (periodUsedByBudget.get(bId) ?? 0) + Number(ci.amount));
      }
    } else {
      const bId = pr.pr_items[0]?.budget_item_id ?? pr.budget_item_id;
      if (bId) {
        periodUsedByBudget.set(
          bId,
          (periodUsedByBudget.get(bId) ?? 0) + Number(pr.pr_closings?.spent ?? pr.amount),
        );
      }
    }
  }

  const rekapKategoriRows = budget.map((b) => ({
    Kelompok: b.group_name,
    "Uraian Pos RAP": b.description,
    "Anggaran RAP": b.total,
    "Terpakai Periode Ini": periodUsedByBudget.get(b.id) ?? 0,
    "Pending Periode Ini": periodPendingByBudget.get(b.id) ?? 0,
    "Terpakai Kumulatif": b.used,
    "Sisa Saldo Kumulatif": b.total - b.used,
  }));

  // Sheet 3: Rekap Vendor
  const vendorMap = new Map<
    string,
    {
      vendor: string;
      bank: string;
      account: string;
      count: number;
      submitted: number;
      approved: number;
      closedSpent: number;
    }
  >();

  for (const pr of periodPrs) {
    const vendorName = pr.vendor_name?.trim() || pr.requester || "Tanpa Vendor";
    const key = `${vendorName}::${pr.bank_name ?? ""}::${pr.bank_account ?? ""}`;
    const entry = vendorMap.get(key) ?? {
      vendor: vendorName,
      bank: pr.bank_name || "—",
      account: pr.bank_account || "—",
      count: 0,
      submitted: 0,
      approved: 0,
      closedSpent: 0,
    };
    entry.count += 1;
    entry.submitted += pr.amount;
    if (pr.status === "Disetujui" || pr.status === "Ditransfer" || pr.status === "Closed") {
      entry.approved += pr.amount;
    }
    if (pr.status === "Closed") {
      entry.closedSpent += Number(pr.pr_closings?.spent ?? pr.amount);
    }
    vendorMap.set(key, entry);
  }

  const rekapVendorRows = [...vendorMap.values()].map((v) => ({
    "Vendor / Penerima": v.vendor,
    Bank: v.bank,
    "No. Rekening": v.account,
    "Jumlah PR": v.count,
    "Total Diajukan": v.submitted,
    "Disetujui / Ditransfer": v.approved,
    "Aktual Closed": v.closedSpent,
  }));

  // Sheet 4: Detail PR & Item
  const detailPrRows = periodPrs.flatMap((pr) => {
    if (pr.pr_items.length === 0) {
      return [
        {
          Tanggal: toJakartaDateKey(pr.created_at),
          "No. PR": pr.number,
          Tipe: pr.transaction_type || "Direct",
          Keperluan: pr.title,
          Vendor: pr.vendor_name || "—",
          "Pos RAP": pr.budget_items
            ? `${pr.budget_items.group_name} — ${pr.budget_items.description}`
            : "—",
          "Uraian Item": pr.title,
          Qty: 1,
          Satuan: "LS",
          "Harga Satuan": pr.amount,
          Subtotal: pr.amount,
          Pengaju: pr.requester,
          Status: pr.status,
        },
      ];
    }
    return pr.pr_items.map((item) => {
      const b = item.budget_item_id ? budgetById.get(item.budget_item_id) : undefined;
      const posLabel =
        item.budget_group_name && item.budget_description
          ? `${item.budget_group_name} — ${item.budget_description}`
          : b
            ? `${b.group_name} — ${b.description}`
            : "—";
      return {
        Tanggal: toJakartaDateKey(pr.created_at),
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
        Pengaju: pr.requester,
        Status: pr.status,
      };
    });
  });

  // Sheet 5: Closing PR
  const closingPrRows = periodClosedPrs.map((pr) => {
    const c = pr.pr_closings;
    const received = Number(c?.received ?? pr.amount);
    const spent = Number(c?.spent ?? pr.amount);
    return {
      "Tanggal Closing": toJakartaDateKey(c?.closed_at ?? pr.created_at),
      "No. PR": pr.number,
      Keperluan: pr.title,
      Pengaju: pr.requester,
      "Dana Diterima": received,
      "Belanja Nyata": spent,
      "Sisa Dana": received - spent,
      Penyelesaian: c?.settlement ?? "nihil",
      "Ref / Carry To PR": c?.carry_to_pr || c?.settlement_ref || "—",
      "Catatan Overbudget Direktur": c?.director_overbudget_note || "—",
    };
  });

  // Sheet 6: Pekerja & Pembayaran
  const workerPaymentRows = periodWorkerPayments.map(({ worker, payment }) => ({
    Tanggal: toJakartaDateKey(payment.paid_at),
    "Nama Pekerja": worker.name,
    Kloter: worker.kloter || worker.batch || "Tanpa kloter",
    Posisi: worker.position || "—",
    Jenis: paymentKindLabels[payment.kind] ?? payment.kind,
    Nominal: Number(payment.amount),
    Catatan: payment.note || "—",
  }));

  return [
    { name: "Ringkasan", rows: ringkasanRows },
    { name: "Rekap Kategori", rows: withEmptyFallback(rekapKategoriRows) },
    { name: "Rekap Vendor", rows: withEmptyFallback(rekapVendorRows) },
    { name: "Detail PR & Item", rows: withEmptyFallback(detailPrRows) },
    { name: "Closing PR", rows: withEmptyFallback(closingPrRows) },
    { name: "Pekerja & Pembayaran", rows: withEmptyFallback(workerPaymentRows) },
  ];
}

export function buildPrListSheets(prs: PrRow[], budget: BudgetRow[]): ExportSheet[] {
  const budgetById = new Map(budget.map((b) => [b.id, b]));
  const daftarPr = prs.map((p) => {
    const posList = [
      ...new Set(
        p.pr_items
          .map((i) => {
            if (i.budget_group_name && i.budget_description) {
              return `${i.budget_group_name} — ${i.budget_description}`;
            }
            const b = i.budget_item_id ? budgetById.get(i.budget_item_id) : undefined;
            return b ? `${b.group_name} — ${b.description}` : null;
          })
          .filter((x): x is string => !!x),
      ),
    ];
    return {
      "No. PR": p.number,
      Tanggal: toJakartaDateKey(p.created_at),
      Tipe: p.transaction_type || "Direct",
      Keperluan: p.title,
      Vendor: p.vendor_name || "—",
      Bank: p.bank_name || "—",
      "No. Rekening": p.bank_account || "—",
      "Pos RAP":
        posList.join(", ") ||
        (p.budget_items ? `${p.budget_items.group_name} — ${p.budget_items.description}` : "—"),
      Pengaju: p.requester,
      Jumlah: p.amount,
      Status: p.status,
    };
  });

  const rincianItem = prs.flatMap((p) =>
    p.pr_items.map((item) => {
      const b = item.budget_item_id ? budgetById.get(item.budget_item_id) : undefined;
      const posLabel =
        item.budget_group_name && item.budget_description
          ? `${item.budget_group_name} — ${item.budget_description}`
          : b
            ? `${b.group_name} — ${b.description}`
            : "—";
      return {
        "No. PR": p.number,
        Tanggal: toJakartaDateKey(p.created_at),
        Keperluan: p.title,
        "Pos RAP": posLabel,
        "Uraian Item": item.description,
        Qty: Number(item.qty),
        Satuan: item.unit,
        "Harga Satuan": Number(item.price),
        Subtotal: Number(item.qty) * Number(item.price),
        "Status PR": p.status,
      };
    }),
  );

  return [
    { name: "Daftar PR", rows: withEmptyFallback(daftarPr) },
    { name: "Rincian Item", rows: withEmptyFallback(rincianItem) },
  ];
}

export function buildWorkersReportSheets(
  workers: WorkerRow[],
  period: ExportPeriod,
): ExportSheet[] {
  const ordered = [...workers].sort((a, b) =>
    `${a.kloter || a.batch} ${a.name}`.localeCompare(`${b.kloter || b.batch} ${b.name}`),
  );

  const rekapRows = ordered.map((w) => {
    const payments = w.worker_payments.filter((p) => matchesPeriod(p.paid_at, period));
    const sumKind = (k: string) =>
      payments.filter((p) => p.kind === k).reduce((s, p) => s + Number(p.amount), 0);
    const uangSaku = sumKind("uang_saku");
    const transport = sumKind("transport");
    const kasbon = sumKind("kasbon");
    return {
      Kloter: w.kloter || w.batch || "Tanpa kloter",
      Nama: w.name,
      Posisi: w.position || "—",
      "Uang Saku": uangSaku,
      Transport: transport,
      "Total Upah (Saku + Transport)": uangSaku + transport,
      Kasbon: kasbon,
      "Total Dibayarkan": uangSaku + transport + kasbon,
    };
  });

  const paymentRows = ordered.flatMap((w) =>
    w.worker_payments
      .filter((p) => matchesPeriod(p.paid_at, period))
      .map((p) => ({
        Tanggal: toJakartaDateKey(p.paid_at),
        Kloter: w.kloter || w.batch || "Tanpa kloter",
        Nama: w.name,
        Jenis: paymentKindLabels[p.kind] ?? p.kind,
        Nominal: Number(p.amount),
        Catatan: p.note || "—",
      })),
  );

  return [
    { name: "Rekap Pekerja", rows: withEmptyFallback(rekapRows) },
    { name: "Rincian Pembayaran", rows: withEmptyFallback(paymentRows) },
  ];
}

export function buildSinglePrSheets({
  project,
  pr,
  budget,
  approvals,
  closing,
  closingSources,
  closingItems,
}: {
  project: ProjectRow;
  pr: PrRow;
  budget: BudgetRow[];
  approvals: PrApprovalRow[];
  closing: PrClosingRow | null;
  closingSources: PrClosingSourceRow[];
  closingItems: PrClosingItemRow[];
}): ExportSheet[] {
  const budgetById = new Map(budget.map((b) => [b.id, b]));
  const infoPr = [
    { Field: "No. PR", Nilai: pr.number },
    { Field: "Proyek", Nilai: `${project.code} · ${project.name}` },
    { Field: "Tanggal Pengajuan", Nilai: toJakartaDateKey(pr.created_at) },
    { Field: "Tipe Transaksi", Nilai: pr.transaction_type || "Direct" },
    { Field: "Keperluan", Nilai: pr.title },
    { Field: "Pengaju", Nilai: pr.requester },
    { Field: "Vendor / Penerima", Nilai: pr.vendor_name || "—" },
    { Field: "Bank", Nilai: pr.bank_name || "—" },
    { Field: "No. Rekening", Nilai: pr.bank_account || "—" },
    { Field: "Total Pengajuan", Nilai: pr.amount },
    { Field: "Status", Nilai: pr.status },
    ...(pr.reject_reason ? [{ Field: "Alasan Penolakan", Nilai: pr.reject_reason }] : []),
  ];

  const rincianItem = pr.pr_items.map((item) => {
    const b = item.budget_item_id ? budgetById.get(item.budget_item_id) : undefined;
    const posLabel =
      item.budget_group_name && item.budget_description
        ? `${item.budget_group_name} — ${item.budget_description}`
        : b
          ? `${b.group_name} — ${b.description}`
          : "—";
    return {
      "Pos RAP": posLabel,
      Uraian: item.description,
      Qty: Number(item.qty),
      Satuan: item.unit,
      "Harga Satuan": Number(item.price),
      Subtotal: Number(item.qty) * Number(item.price),
      Vendor: item.vendor_name || pr.vendor_name || "—",
      Keterangan: item.remarks || "—",
    };
  });

  const checklist = (closing?.doc_checklist ?? {}) as Record<string, unknown>;
  const formClosing = closing
    ? [
        { Field: "Dana Diterima (A)", Nilai: Number(closing.received) },
        { Field: "Total Belanja (B)", Nilai: Number(closing.spent) },
        { Field: "Sisa Dana (A - B)", Nilai: Number(closing.received) - Number(closing.spent) },
        { Field: "Penyelesaian Sisa", Nilai: closing.settlement },
        {
          Field: "Ref Pengembalian / Carry To PR",
          Nilai: closing.carry_to_pr || closing.settlement_ref || "—",
        },
        { Field: "Catatan Overbudget Direktur", Nilai: closing.director_overbudget_note || "—" },
        { Field: "Tanggal Closing", Nilai: toJakartaDateKey(closing.closed_at) },
        { Field: "PR Ditandatangani", Nilai: checklist["pr_signed"] ? "Ya" : "Tidak" },
        { Field: "Bukti Transfer Bank", Nilai: checklist["bank_transfer_proof"] ? "Ya" : "Tidak" },
        {
          Field: "Nota / Invoice Lengkap",
          Nilai: `${checklist["receipts"] ? "Ya" : "Tidak"} (${Number(checklist["receipts_count"] ?? 0)} lembar)`,
        },
        { Field: "Bukti Pengembalian Sisa", Nilai: checklist["refund_proof"] ? "Ya" : "Tidak" },
        {
          Field: "Surat Pernyataan Tanpa Nota",
          Nilai: checklist["no_receipt_statement"] ? "Ya" : "Tidak",
        },
      ]
    : [{ Field: "Status Closing", Nilai: "Belum dilakukan closing" }];

  const sumberDana = closingSources.map((s) => ({
    Tanggal: toJakartaDateKey(s.source_date),
    Sumber: s.source_name,
    "Diterima Oleh": s.received_by,
    "No. Slip Transfer": s.payment_slip_no,
    Nominal: Number(s.amount),
  }));

  const belanjaNyata = closingItems.map((ci) => {
    const b = ci.budget_item_id ? budgetById.get(ci.budget_item_id) : undefined;
    return {
      Tanggal: toJakartaDateKey(ci.spend_date),
      "Pos RAP": b ? `${b.group_name} — ${b.description}` : "—",
      Uraian: ci.description,
      "Dibayar Ke": ci.payment_to,
      Qty: Number(ci.qty),
      "Harga Satuan": Number(ci.unit_price),
      Jumlah: Number(ci.amount),
      Keterangan: ci.remarks || "—",
    };
  });

  const riwayat = [
    {
      Tanggal: toJakartaDateKey(pr.created_at),
      Status: "Diajukan",
      Oleh: pr.requester,
      Peran: "Pengaju",
      Catatan: "",
    },
    ...approvals.map((a) => ({
      Tanggal: toJakartaDateKey(a.created_at),
      Status: a.to_status,
      Oleh: a.actorName,
      Peran: a.role_label || "—",
      Catatan: a.note || "",
    })),
  ];

  return [
    { name: "Info PR", rows: infoPr },
    { name: "Rincian Item", rows: withEmptyFallback(rincianItem) },
    { name: "Form Closing", rows: formClosing },
    {
      name: "Sumber Dana Closing",
      rows: withEmptyFallback(sumberDana, "Belum ada sumber dana closing"),
    },
    {
      name: "Belanja Nyata Closing",
      rows: withEmptyFallback(belanjaNyata, "Belum ada rincian belanja closing"),
    },
    { name: "Riwayat Persetujuan", rows: riwayat },
  ];
}

export async function exportWorkbook(
  fileName: string,
  sheets: { name: string; rows: Record<string, unknown>[] }[],
) {
  await downloadWorkbook(fileName, sheets);
}
