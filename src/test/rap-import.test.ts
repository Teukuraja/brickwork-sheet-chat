import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { parseRapRows, readRapWorkbook } from "@/lib/rap-import";

describe("RAP Excel import (Col B-G & workbook totals)", () => {
  it("parses exact Col B-G indices even when optional cells or zero-value rows exist", () => {
    const rows = [
      [null, "MOBILIZATION"],
      [null, "Description", "Unit Amount", "Unit", "Unit Price", "Quantity", "Total Price"],
      [null, "SITE OFFICE", 0, "CONT 20'", 7500000, 2, 0],
      [1, "SAFETY DEVICE", 2, "SET", 1500000, 3, 9000000],
      [2, "UTILITY EQUIPMENT", 1, "LS", 4250000, 1, 4250000],
      [null, "Total", null, null, null, null, 13250000],
      [null, "SUB-TOTAL PRODUCTION COST", null, null, null, null, 13250000],
      [null, "GENERAL EXPENSES"],
      [null, "Description", "Unit Amount", "Unit", "Unit Price", "Quantity", "Total Price"],
      [null, "SITE OVERHEAD", 1, "LS", 15000000, 1, 15000000],
    ];

    const parsed = parseRapRows(rows, "Demolition");
    expect(parsed).toEqual([
      {
        group_name: "Demolition · MOBILIZATION",
        description: "SAFETY DEVICE",
        unit_amount: 2,
        volume: 3,
        unit: "SET",
        unit_price: 1500000,
        total_price: 9000000,
      },
      {
        group_name: "Demolition · MOBILIZATION",
        description: "UTILITY EQUIPMENT",
        unit_amount: 1,
        volume: 1,
        unit: "LS",
        unit_price: 4250000,
        total_price: 4250000,
      },
    ]);
  });

  it("reads RAB - DEMOLISH - MHR & RAP - INSTALL - MHR sheets starting at Col B and totals Rp 219.246.098", async () => {
    const wb = XLSX.utils.book_new();

    // Sheet starting at B1 (Col A completely empty) to verify range alignment
    const demolishSheet = XLSX.utils.aoa_to_sheet([]);
    XLSX.utils.sheet_add_aoa(
      demolishSheet,
      [
        ["PREPARATION"],
        ["Description", "Unit Amount", "Unit", "Unit Price", "Quantity", "Total Price"],
        ["SITE OFFICE", 0, "CONT 20'", 7500000, 2, 0],
        ["MANPOWER & EQUIPMENT", 1, "LOT", 81733380, 1, 81733380],
        ["Total", null, null, null, null, 81733380],
        ["SUB-TOTAL PRODUCTION COST", null, null, null, null, 81733380],
        ["GENERAL EXPENSES"],
        ["Description", "Unit Amount", "Unit", "Unit Price", "Quantity", "Total Price"],
        ["MANAGEMENT FEE", 1, "LS", 15000000, 1, 15000000],
      ],
      { origin: "B1" },
    );
    XLSX.utils.book_append_sheet(wb, demolishSheet, "RAB - DEMOLISH - MHR");

    const installSheet = XLSX.utils.aoa_to_sheet([]);
    XLSX.utils.sheet_add_aoa(
      installSheet,
      [
        ["INSTALLATION"],
        ["Description", "Unit Amount", "Unit", "Unit Price", "Quantity", "Total Price"],
        ["REFRACTORY INSTALLATION", 10, "MHR", 13751271.8, 1, 137512718],
        ["Total", null, null, null, null, 137512718],
        ["SUB-TOTAL PRODUCTION COST", null, null, null, null, 137512718],
        ["GENERAL EXPENSES"],
        ["Description", "Unit Amount", "Unit", "Unit Price", "Quantity", "Total Price"],
        ["GENERAL EXPENSE", 1, "LS", 15000000, 1, 15000000],
      ],
      { origin: "B1" },
    );
    XLSX.utils.book_append_sheet(wb, installSheet, "RAP - INSTALL - MHR");

    const sumSheet = XLSX.utils.aoa_to_sheet([["TOTAL", 219246098]]);
    XLSX.utils.book_append_sheet(wb, sumSheet, "SUM");

    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const mockFile = {
      name: "RAP KSD P5 (1).xlsx",
      arrayBuffer: async () => bytes,
    } as unknown as File;

    const items = await readRapWorkbook(mockFile);
    const demolitionTotal = items
      .filter((i) => i.group_name.startsWith("Demolition"))
      .reduce((s, i) => s + i.total_price, 0);
    const installationTotal = items
      .filter((i) => i.group_name.startsWith("Installation"))
      .reduce((s, i) => s + i.total_price, 0);

    expect(demolitionTotal).toBe(81733380);
    expect(installationTotal).toBe(137512718);
    expect(demolitionTotal + installationTotal).toBe(219246098);
  });
});
