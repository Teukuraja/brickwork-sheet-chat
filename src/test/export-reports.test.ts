import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  buildDashboardReportSheets,
  buildPrListSheets,
  buildSinglePrSheets,
  buildWorkersReportSheets,
  matchesPeriod,
  periodFileSuffix,
  toJakartaDateKey,
  type ExportPeriod,
} from "@/lib/export-reports";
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

const project: ProjectRow = {
  id: "proj-p5",
  code: "P5",
  name: "Kiln Refractory P5",
  client: "PT KSD",
  description: "Instalasi bata tahan api",
  po_value: 200_000_000,
  status: "aktif",
  start_date: "2026-11-01",
  end_date: "2026-12-31",
  is_rap_locked: true,
  baseline_rap_total: 150_000_000,
  created_at: "2026-11-01T00:00:00.000Z",
};

const budget: BudgetRow[] = [
  {
    id: "b-1",
    project_id: "proj-p5",
    group_name: "Demolition",
    description: "Sewa Jack Hammer",
    unit_amount: 1,
    volume: 10,
    unit: "Hari",
    unit_price: 5_000_000,
    total_price: 50_000_000,
    total: 50_000_000,
    used: 32_000_000,
    pending: 5_000_000,
    sort: 1,
    created_at: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "b-2",
    project_id: "proj-p5",
    group_name: "Installation",
    description: "Material Mortar",
    unit_amount: 1,
    volume: 100,
    unit: "Sak",
    unit_price: 1_000_000,
    total_price: 100_000_000,
    total: 100_000_000,
    used: 20_000_000,
    pending: 0,
    sort: 2,
    created_at: "2026-11-01T00:00:00.000Z",
  },
];

const novPr: PrRow = {
  id: "pr-nov",
  number: "PR-001",
  project_id: "proj-p5",
  budget_item_id: "b-1",
  title: "Pembelian BBM November",
  transaction_type: "Direct",
  vendor_name: "PT Energi",
  bank_name: "BCA",
  bank_account: "111222",
  requested_by: "u-1",
  requester: "Budi",
  status: "Closed",
  reject_reason: null,
  created_at: "2026-11-15T05:00:00.000Z",
  amount: 20_000_000,
  budget_items: { group_name: "Demolition", description: "Sewa Jack Hammer" },
  pr_items: [
    {
      id: "pi-1",
      pr_id: "pr-nov",
      budget_item_id: "b-1",
      budget_group_name: "Demolition",
      budget_description: "Sewa Jack Hammer",
      description: "Solar November",
      qty: 1,
      unit: "LS",
      price: 20_000_000,
      vendor_name: "PT Energi",
      remarks: "",
    },
  ],
  pr_closings: {
    id: "cl-nov",
    pr_id: "pr-nov",
    received: 20_000_000,
    spent: 20_000_000,
    settlement: "nihil",
    settlement_ref: "",
    carry_to_pr: "",
    doc_checklist: {},
    director_overbudget_note: null,
    closed_by: "u-1",
    closed_at: "2026-11-20T10:00:00.000Z",
  },
};

const decClosing: PrClosingRow = {
  id: "cl-dec",
  pr_id: "pr-dec-1",
  received: 15_000_000,
  spent: 12_000_000,
  settlement: "dikembalikan",
  settlement_ref: "TRF-099",
  carry_to_pr: "",
  doc_checklist: {
    pr_signed: true,
    bank_transfer_proof: true,
    receipts: true,
    receipts_count: 3,
    refund_proof: true,
    no_receipt_statement: false,
  },
  director_overbudget_note: null,
  closed_by: "u-1",
  closed_at: "2026-12-10T09:00:00.000Z",
};

const decClosingItems: PrClosingItemRow[] = [
  {
    id: "ci-1",
    pr_id: "pr-dec-1",
    budget_item_id: "b-1",
    spend_date: "2026-12-08",
    description: "Sewa unit Desember",
    payment_to: "CV Alat Jaya",
    qty: 1,
    unit_price: 12_000_000,
    amount: 12_000_000,
    remarks: "Nota #1",
  },
];

const decPrClosed: PrRow = {
  id: "pr-dec-1",
  number: "PR-002",
  project_id: "proj-p5",
  budget_item_id: "b-1",
  title: "Alat Demolition Desember",
  transaction_type: "Advance",
  vendor_name: "CV Alat Jaya",
  bank_name: "Mandiri",
  bank_account: "998877",
  requested_by: "u-1",
  requester: "Budi",
  status: "Closed",
  reject_reason: null,
  created_at: "2026-12-01T01:00:00.000Z",
  amount: 15_000_000,
  budget_items: { group_name: "Demolition", description: "Sewa Jack Hammer" },
  pr_items: [
    {
      id: "pi-2",
      pr_id: "pr-dec-1",
      budget_item_id: "b-1",
      budget_group_name: "Demolition",
      budget_description: "Sewa Jack Hammer",
      description: "Uang muka alat",
      qty: 1,
      unit: "LS",
      price: 15_000_000,
      vendor_name: "CV Alat Jaya",
      remarks: "",
    },
  ],
  pr_closings: decClosing,
  closing_items: decClosingItems,
};

const decPrCommitted: PrRow = {
  id: "pr-dec-2",
  number: "PR-003",
  project_id: "proj-p5",
  budget_item_id: "b-2",
  title: "Mortar Tahap 1",
  transaction_type: "Direct",
  vendor_name: "PT Mortar Indo",
  bank_name: "BRI",
  bank_account: "554433",
  requested_by: "u-2",
  requester: "Siti",
  status: "Ditransfer",
  reject_reason: null,
  created_at: "2026-11-30T17:30:00.000Z", // 2026-12-01 00:30 WIB
  amount: 20_000_000,
  budget_items: { group_name: "Installation", description: "Material Mortar" },
  pr_items: [
    {
      id: "pi-3",
      pr_id: "pr-dec-2",
      budget_item_id: "b-2",
      budget_group_name: "Installation",
      budget_description: "Material Mortar",
      description: "Mortar Tahan Api",
      qty: 20,
      unit: "Sak",
      price: 1_000_000,
      vendor_name: "PT Mortar Indo",
      remarks: "",
    },
  ],
  pr_closings: null,
};

const workers: WorkerRow[] = [
  {
    id: "w-1",
    project_id: "proj-p5",
    name: "Agus",
    kloter: "Plered",
    batch: "Plered",
    origin: "Purwakarta",
    position: "Tukang Bata",
    daily_allowance: 150_000,
    notes: "",
    created_at: "2026-11-01T00:00:00.000Z",
    worker_payments: [
      {
        id: "wp-nov",
        worker_id: "w-1",
        project_id: "proj-p5",
        kind: "uang_saku",
        amount: 500_000,
        paid_at: "2026-11-25T10:00:00.000Z",
        note: "Nov",
      },
      {
        id: "wp-dec-1",
        worker_id: "w-1",
        project_id: "proj-p5",
        kind: "uang_saku",
        amount: 750_000,
        paid_at: "2026-12-05T10:00:00.000Z",
        note: "Minggu 1",
      },
      {
        id: "wp-dec-2",
        worker_id: "w-1",
        project_id: "proj-p5",
        kind: "transport",
        amount: 250_000,
        paid_at: "2026-12-06T10:00:00.000Z",
        note: "PP",
      },
      {
        id: "wp-dec-3",
        worker_id: "w-1",
        project_id: "proj-p5",
        kind: "kasbon",
        amount: 300_000,
        paid_at: "2026-12-07T10:00:00.000Z",
        note: "Kasbon",
      },
    ],
  },
];

describe("export-reports multi-sheet generators & period filters", () => {
  it("matches WIB calendar dates and builds period suffixes cleanly", () => {
    const decPeriod: ExportPeriod = { mode: "month", year: 2026, month: 12 };
    const rangePeriod: ExportPeriod = { mode: "range", start: "2026-12-01", end: "2026-12-15" };
    const allPeriod: ExportPeriod = { mode: "all" };

    expect(toJakartaDateKey("2026-11-30T17:30:00.000Z")).toBe("2026-12-01");
    expect(matchesPeriod("2026-11-30T17:30:00.000Z", decPeriod)).toBe(true);
    expect(matchesPeriod("2026-11-30T16:30:00.000Z", decPeriod)).toBe(false);
    expect(matchesPeriod("2026-12-10T00:00:00.000Z", rangePeriod)).toBe(true);
    expect(matchesPeriod("2026-12-20T00:00:00.000Z", rangePeriod)).toBe(false);
    expect(matchesPeriod("2025-01-01T00:00:00.000Z", allPeriod)).toBe(true);

    expect(periodFileSuffix(decPeriod)).toBe("2026-12");
    expect(periodFileSuffix(rangePeriod)).toBe("2026-12-01_sd_2026-12-15");
    expect(periodFileSuffix(allPeriod)).toBe("Semua");
  });

  it("builds all 6 Dashboard sheets with period-filtered spend alongside cumulative RAP", () => {
    const sheets = buildDashboardReportSheets({
      project,
      budget,
      prs: [novPr, decPrClosed, decPrCommitted],
      workers,
      period: { mode: "month", year: 2026, month: 12 },
    });

    expect(sheets.map((s) => s.name)).toEqual([
      "Ringkasan",
      "Rekap Kategori",
      "Rekap Vendor",
      "Detail PR & Item",
      "Closing PR",
      "Pekerja & Pembayaran",
    ]);

    const ringkasan = Object.fromEntries(
      sheets[0]!.rows.map((r) => [String(r["Uraian"]), r["Nilai"]]),
    );
    expect(ringkasan["Total RAP Proyek"]).toBe(150_000_000);
    expect(ringkasan["Pengeluaran PR Periode Ini (Aktual Closed)"]).toBe(12_000_000);
    expect(ringkasan["Pengeluaran PR Periode Ini (Komitmen Disetujui/Ditransfer)"]).toBe(
      20_000_000,
    );
    expect(ringkasan["Total Pengeluaran PR Periode Ini"]).toBe(32_000_000);
    expect(ringkasan["Pembayaran Pekerja Periode Ini"]).toBe(1_300_000);
    expect(ringkasan["Total Kumulatif Terpakai RAP"]).toBe(52_000_000);
    expect(ringkasan["Sisa Saldo RAP Kumulatif"]).toBe(98_000_000);

    const kategoriRows = sheets[1]!.rows;
    expect(kategoriRows[0]!["Terpakai Periode Ini"]).toBe(12_000_000);
    expect(kategoriRows[0]!["Terpakai Kumulatif"]).toBe(32_000_000);
    expect(kategoriRows[1]!["Terpakai Periode Ini"]).toBe(20_000_000);

    expect(sheets[2]!.rows).toHaveLength(2);
    expect(sheets[3]!.rows).toHaveLength(2);
    expect(sheets[4]!.rows).toHaveLength(1);
    expect(sheets[4]!.rows[0]!["No. PR"]).toBe("PR-002");
    expect(sheets[5]!.rows).toHaveLength(3);

    // Ensure SheetJS can serialize all 6 sheets into a valid XLSX workbook
    const wb = XLSX.utils.book_new();
    for (const s of sheets) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s.rows), s.name.slice(0, 31));
    }
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    expect(buf.byteLength).toBeGreaterThan(1000);
  });

  it("builds 2 PR sheets matching active filter and item breakdown", () => {
    const sheets = buildPrListSheets([decPrClosed, decPrCommitted], budget);
    expect(sheets.map((s) => s.name)).toEqual(["Daftar PR", "Rincian Item"]);
    expect(sheets[0]!.rows).toHaveLength(2);
    expect(sheets[1]!.rows).toHaveLength(2);
    expect(sheets[1]!.rows[1]!["Pos RAP"]).toBe("Installation — Material Mortar");
  });

  it("builds Workers report sheets filtered by period", () => {
    const sheets = buildWorkersReportSheets(workers, {
      mode: "month",
      year: 2026,
      month: 12,
    });
    expect(sheets.map((s) => s.name)).toEqual(["Rekap Pekerja", "Rincian Pembayaran"]);
    expect(sheets[0]!.rows[0]!["Uang Saku"]).toBe(750_000);
    expect(sheets[0]!.rows[0]!["Transport"]).toBe(250_000);
    expect(sheets[0]!.rows[0]!["Kasbon"]).toBe(300_000);
    expect(sheets[1]!.rows).toHaveLength(3);
  });

  it("builds Single PR + Closing multi-sheet workbook", () => {
    const approvals: PrApprovalRow[] = [
      {
        id: "app-1",
        pr_id: "pr-dec-1",
        actor: "u-2",
        actorName: "Pak Direktur",
        role_label: "Direktur",
        to_status: "Disetujui",
        note: "ACC",
        created_at: "2026-12-02T08:00:00.000Z",
      },
    ];
    const sources: PrClosingSourceRow[] = [
      {
        id: "src-1",
        pr_id: "pr-dec-1",
        source_date: "2026-12-03",
        source_name: "Transfer Bank",
        received_by: "Budi",
        payment_slip_no: "SLIP-1",
        amount: 15_000_000,
      },
    ];

    const sheets = buildSinglePrSheets({
      project,
      pr: decPrClosed,
      budget,
      approvals,
      closing: decClosing,
      closingSources: sources,
      closingItems: decClosingItems,
    });

    expect(sheets.map((s) => s.name)).toEqual([
      "Info PR",
      "Rincian Item",
      "Form Closing",
      "Sumber Dana Closing",
      "Belanja Nyata Closing",
      "Riwayat Persetujuan",
    ]);
    expect(sheets[2]!.rows.find((r) => r["Field"] === "Nota / Invoice Lengkap")?.["Nilai"]).toBe(
      "Ya (3 lembar)",
    );
    expect(sheets[4]!.rows[0]!["Jumlah"]).toBe(12_000_000);
    expect(sheets[5]!.rows).toHaveLength(2);
  });
});
