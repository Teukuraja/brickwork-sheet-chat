export type ImportedBudgetItem = {
  group_name: string;
  description: string;
  unit_amount: number;
  volume: number;
  unit: string;
  unit_price: number;
  total_price: number;
};

function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const parsed = Number(trimmed.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function isProductionSubtotalRow(row: unknown[]): boolean {
  return row.some(
    (cell) => typeof cell === "string" && /sub-?total\s+production\s+cost/i.test(cell),
  );
}

/**
 * Reads RAP rows from a workbook shaped like `RAP KSD P5 (1).xlsx`:
 * - Stops immediately upon encountering `SUB-TOTAL PRODUCTION COST`.
 * - Detects table headers strictly at Col B (index 1) = `Description` and Col E (index 4) = `Unit Price`.
 * - Reads Col B..G by exact column index, skipping empty, `Total`, and `total_price <= 0` rows.
 */
export function parseRapRows(rows: unknown[][], sheetLabel: string): ImportedBudgetItem[] {
  const items: ImportedBudgetItem[] = [];
  let section = "";
  let inTable = false;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];

    if (isProductionSubtotalRow(row)) {
      break;
    }

    const colA = String(row[0] ?? "").trim();
    const colB = String(row[1] ?? "").trim();
    const colE = String(row[4] ?? "").trim();

    if (/^description$/i.test(colB) && /^unit\s*price$/i.test(colE)) {
      inTable = true;
      for (let back = i - 1; back >= 0; back--) {
        const prev = (rows[back] ?? []).filter(
          (cell) => cell != null && String(cell).trim() !== "",
        );
        if (prev.length === 1 && typeof prev[0] === "string") {
          section = prev[0].trim();
          break;
        }
        if (prev.length > 1) break;
      }
      continue;
    }

    if (!inTable) continue;

    const isBlankRow = row.every((cell) => cell == null || String(cell).trim() === "");
    if (isBlankRow || /^total\b/i.test(colA) || /^total\b/i.test(colB)) {
      inTable = false;
      continue;
    }

    if (!colB) continue;

    const unitAmount = toNumber(row[2]);
    const unit = String(row[3] ?? "LS").trim() || "LS";
    const unitPrice = toNumber(row[4]);
    const quantity = toNumber(row[5]);
    const totalPrice = toNumber(row[6]);

    if (totalPrice <= 0) continue;

    items.push({
      group_name: `${sheetLabel} · ${section || "Lainnya"}`,
      description: colB,
      unit_amount: unitAmount,
      volume: quantity || 1,
      unit,
      unit_price: unitPrice,
      total_price: totalPrice,
    });
  }

  return items;
}

export async function readRapWorkbook(file: File): Promise<ImportedBudgetItem[]> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });

  return workbook.SheetNames.filter((name) => /RA[PB]/i.test(name)).flatMap((name) => {
    const sheet = workbook.Sheets[name];
    if (!sheet) return [];
    const ref = sheet["!ref"];
    const decoded = ref ? XLSX.utils.decode_range(ref) : null;
    const range = decoded ? { s: { r: 0, c: 0 }, e: decoded.e } : undefined;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: null,
      ...(range ? { range } : {}),
    });
    const label = /DEMOL/i.test(name) ? "Demolition" : /INSTAL/i.test(name) ? "Installation" : name;
    return parseRapRows(rows, label);
  });
}

export async function downloadWorkbook(
  fileName: string,
  sheets: { name: string; rows: Record<string, unknown>[] }[],
) {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(sheet.rows), sheet.name);
  }
  XLSX.writeFile(workbook, fileName);
}
