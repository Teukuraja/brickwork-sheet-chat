import PDFDocument from "pdfkit";
import { PDFDocument as PdfLibDocument, StandardFonts, rgb } from "pdf-lib";
import { readStoredFileBuffer } from "./storage.js";

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 42;
const CONTENT_WIDTH = A4_WIDTH - PAGE_MARGIN * 2;

const KIND_LABELS = {
  dokumen_ttd: "Dokumen Bertanda Tangan",
  nota: "Nota / Invoice",
  bukti_transfer: "Bukti Transfer",
  bukti_pengembalian: "Bukti Pengembalian",
  surat_tanpa_nota: "Surat Tanpa Nota",
};

const SETTLEMENT_LABELS = {
  dikembalikan: "Dikembalikan ke rekening",
  dibawa: "Dibawa ke PR lain",
  nihil: "Nihil",
};

const MERGE_KIND_ORDER = new Map([
  ["dokumen_ttd", 0],
  ["nota", 1],
  ["bukti_transfer", 2],
  ["bukti_pengembalian", 3],
]);

export function sanitizePdfFileName(name, fallback = "dokumen.pdf") {
  const cleaned = String(name || "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

export function formatDateDots(value) {
  if (!value) return "-";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(d);
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  return `${day}.${month}.${year}`;
}

export function getPengajuanPdfFilename(pr, project) {
  const num = String(pr?.number || "PR").trim();
  const code = String(project?.code || "PROYEK").trim();
  const dateStr = formatDateDots(pr?.created_at || new Date());
  return sanitizePdfFileName(`${num} - Project ${code} - ${dateStr}.pdf`);
}

export function getClosingPdfFilename(pr, project) {
  const num = String(pr?.number || "PR").trim();
  const code = String(project?.code || "PROYEK").trim();
  return sanitizePdfFileName(`PRP Closing ${num} - Project - ${code}.pdf`);
}

function rupiah(value) {
  const amount = Math.round(Number(value) || 0);
  const abs = Math.abs(amount).toLocaleString("id-ID");
  return amount < 0 ? `-Rp ${abs}` : `Rp ${abs}`;
}

function formatQty(qty, unit) {
  const num = Number(qty) || 0;
  const formatted = Number.isInteger(num) ? String(num) : num.toLocaleString("id-ID");
  return unit ? `${formatted} ${unit}` : formatted;
}

function toWinAnsiSafe(text) {
  return String(text || "")
    .replace(/[\u2014\u2013]/g, "-")
    .replace(/[^\x20-\xFF]/g, " ");
}

function pdfKitToBuffer(buildFn) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: PAGE_MARGIN,
      info: { Producer: "rapi", Creator: "rapi" },
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      buildFn(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function drawDocumentHeader(doc, { heading, subheading, badgeText }) {
  const startY = PAGE_MARGIN;
  doc
    .font("Helvetica-Bold")
    .fontSize(10)
    .fillColor("#14532D")
    .text("rapi · Manajemen Anggaran & PR Proyek", PAGE_MARGIN, startY, {
      width: CONTENT_WIDTH - 160,
    });

  doc
    .font("Helvetica-Bold")
    .fontSize(11)
    .fillColor("#111827")
    .text(badgeText, PAGE_MARGIN, startY, {
      width: CONTENT_WIDTH,
      align: "right",
    });

  doc.moveDown(0.5);
  doc
    .font("Helvetica-Bold")
    .fontSize(15)
    .fillColor("#111827")
    .text(heading, PAGE_MARGIN, doc.y, { width: CONTENT_WIDTH });

  if (subheading) {
    doc
      .font("Helvetica")
      .fontSize(9.5)
      .fillColor("#4B5563")
      .text(subheading, PAGE_MARGIN, doc.y + 2, { width: CONTENT_WIDTH });
  }

  const lineY = doc.y + 8;
  doc
    .strokeColor("#D1D5DB")
    .lineWidth(1)
    .moveTo(PAGE_MARGIN, lineY)
    .lineTo(A4_WIDTH - PAGE_MARGIN, lineY)
    .stroke();

  doc.y = lineY + 12;
}

function drawMetadataGrid(doc, rows) {
  const colWidth = (CONTENT_WIDTH - 16) / 2;
  const labelWidth = 92;
  const valueWidth = colWidth - labelWidth;

  for (let i = 0; i < rows.length; i += 2) {
    const left = rows[i];
    const right = rows[i + 1];

    doc.font("Helvetica").fontSize(9);
    const leftH = Math.max(
      14,
      doc.heightOfString(String(left.value || "-"), { width: valueWidth }),
    );
    const rightH = right
      ? Math.max(14, doc.heightOfString(String(right.value || "-"), { width: valueWidth }))
      : 14;
    const rowH = Math.max(leftH, rightH) + 4;

    if (doc.y + rowH > A4_HEIGHT - 80) {
      doc.addPage();
    }

    const rowY = doc.y;
    const drawCell = (item, x) => {
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor("#6B7280")
        .text(item.label, x, rowY, { width: labelWidth - 4 });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor("#111827")
        .text(String(item.value || "-"), x + labelWidth, rowY, { width: valueWidth });
    };

    drawCell(left, PAGE_MARGIN);
    if (right) {
      drawCell(right, PAGE_MARGIN + colWidth + 16);
    }
    doc.y = rowY + rowH;
  }

  doc.moveDown(0.6);
}

function drawSectionTitle(doc, title) {
  if (doc.y + 40 > A4_HEIGHT - 60) {
    doc.addPage();
  }
  doc
    .font("Helvetica-Bold")
    .fontSize(10.5)
    .fillColor("#111827")
    .text(title, PAGE_MARGIN, doc.y, { width: CONTENT_WIDTH });
  doc.y += 6;
}

function drawTable(doc, columns, rows, summaryRow = null) {
  const drawHeader = () => {
    const headerH = 22;
    const headerY = doc.y;
    doc.rect(PAGE_MARGIN, headerY, CONTENT_WIDTH, headerH).fill("#F3F4F6");
    let x = PAGE_MARGIN;
    for (const col of columns) {
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor("#111827")
        .text(col.label, x + 5, headerY + 6, {
          width: col.width - 10,
          align: col.align || "left",
        });
      x += col.width;
    }
    doc
      .strokeColor("#D1D5DB")
      .lineWidth(0.75)
      .rect(PAGE_MARGIN, headerY, CONTENT_WIDTH, headerH)
      .stroke();
    doc.y = headerY + headerH;
  };

  drawHeader();

  for (const row of rows) {
    doc.font("Helvetica").fontSize(8.5);
    let maxH = 20;
    for (const col of columns) {
      const val = String(row[col.key] ?? "-");
      const h = doc.heightOfString(val, { width: col.width - 10 }) + 10;
      if (h > maxH) maxH = h;
    }

    if (doc.y + maxH > A4_HEIGHT - 70) {
      doc.addPage();
      drawHeader();
    }

    const rowY = doc.y;
    let x = PAGE_MARGIN;
    for (const col of columns) {
      const val = String(row[col.key] ?? "-");
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor("#111827")
        .text(val, x + 5, rowY + 5, {
          width: col.width - 10,
          align: col.align || "left",
        });
      x += col.width;
    }

    doc
      .strokeColor("#E5E7EB")
      .lineWidth(0.5)
      .moveTo(PAGE_MARGIN, rowY + maxH)
      .lineTo(A4_WIDTH - PAGE_MARGIN, rowY + maxH)
      .stroke();

    doc.y = rowY + maxH;
  }

  if (summaryRow) {
    const sumH = 24;
    if (doc.y + sumH > A4_HEIGHT - 60) {
      doc.addPage();
    }
    const sumY = doc.y;
    doc.rect(PAGE_MARGIN, sumY, CONTENT_WIDTH, sumH).fill("#F9FAFB");
    doc
      .font("Helvetica-Bold")
      .fontSize(9.5)
      .fillColor("#111827")
      .text(summaryRow.label, PAGE_MARGIN + 6, sumY + 6, {
        width: CONTENT_WIDTH - 160,
      });
    doc
      .font("Helvetica-Bold")
      .fontSize(9.5)
      .fillColor("#111827")
      .text(summaryRow.value, PAGE_MARGIN, sumY + 6, {
        width: CONTENT_WIDTH - 6,
        align: "right",
      });
    doc
      .strokeColor("#D1D5DB")
      .lineWidth(0.75)
      .rect(PAGE_MARGIN, sumY, CONTENT_WIDTH, sumH)
      .stroke();
    doc.y = sumY + sumH;
  }

  doc.moveDown(1);
}

function drawSignatureRow(doc, signers) {
  const blockH = 96;
  if (doc.y + blockH > A4_HEIGHT - PAGE_MARGIN) {
    doc.addPage();
  }

  const gap = 10;
  const colW = (CONTENT_WIDTH - gap * (signers.length - 1)) / signers.length;
  const baseY = doc.y + 6;

  signers.forEach((sig, index) => {
    const x = PAGE_MARGIN + index * (colW + gap);
    doc
      .strokeColor("#D1D5DB")
      .lineWidth(0.6)
      .rect(x, baseY, colW, 82)
      .stroke();

    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor("#111827")
      .text(sig.label, x + 4, baseY + 7, { width: colW - 8, align: "center" });

    doc
      .strokeColor("#9CA3AF")
      .lineWidth(0.5)
      .moveTo(x + 10, baseY + 54)
      .lineTo(x + colW - 10, baseY + 54)
      .stroke();

    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor("#111827")
      .text(sig.name || "........................", x + 4, baseY + 58, {
        width: colW - 8,
        align: "center",
      });

    doc
      .font("Helvetica")
      .fontSize(7.5)
      .fillColor("#6B7280")
      .text(sig.date ? `Tgl: ${formatDateDots(sig.date)}` : "Tgl: ..............", x + 4, baseY + 70, {
        width: colW - 8,
        align: "center",
      });
  });

  doc.y = baseY + 90;
}

function findApproval(approvals, toStatus, preferredRoleLabel = null) {
  const matches = approvals.filter(
    (a) => a.to_status === toStatus && (!preferredRoleLabel || a.role_label === preferredRoleLabel),
  );
  return matches.at(-1) ?? null;
}

function uniquePosLabels(pr, items) {
  const labels = [
    ...new Set(
      items
        .map((it) =>
          it.budget_group_name && it.budget_description
            ? `${it.budget_group_name} - ${it.budget_description}`
            : null,
        )
        .filter(Boolean),
    ),
  ];
  if (labels.length > 0) return labels.join(", ");
  if (pr.budget_group_name && pr.budget_description) {
    return `${pr.budget_group_name} - ${pr.budget_description}`;
  }
  return "-";
}

/**
 * Generates an A4 Purchase Request (PR / PRP) PDF buffer with item table and 4 signature boxes.
 */
export async function generatePengajuanPdf(pr, project, items = [], approvals = []) {
  const fileName = getPengajuanPdfFilename(pr, project);
  const totalAmount = items.reduce(
    (sum, item) => sum + (Number(item.qty) || 0) * (Number(item.price) || 0),
    0,
  );

  const checker = findApproval(approvals, "Dicek");
  const approver = findApproval(approvals, "Disetujui");
  const finance = findApproval(approvals, "Ditransfer");

  const buffer = await pdfKitToBuffer((doc) => {
    drawDocumentHeader(doc, {
      heading: "PENGAJUAN PURCHASE REQUEST (PRP)",
      subheading: `${project.code} - ${project.name}${project.client ? ` · ${project.client}` : ""}`,
      badgeText: pr.number,
    });

    const bankInfo = [pr.bank_name, pr.bank_account].filter(Boolean).join(" · ");
    drawMetadataGrid(doc, [
      { label: "Nomor PR", value: pr.number },
      { label: "Tanggal Pengajuan", value: formatDateDots(pr.created_at) },
      { label: "Proyek", value: `${project.code} - ${project.name}` },
      { label: "Status Saat Ini", value: pr.status },
      { label: "Keperluan", value: pr.title },
      { label: "Diajukan Oleh", value: pr.requester || "-" },
      { label: "Tipe Transaksi", value: pr.transaction_type || "Direct" },
      { label: "Pos Anggaran RAP", value: uniquePosLabels(pr, items) },
      { label: "Vendor / Penerima", value: pr.vendor_name || "-" },
      { label: "Rekening Tujuan", value: bankInfo || "-" },
    ]);

    drawSectionTitle(doc, "Rincian Pengajuan Barang / Jasa");
    const columns = [
      { key: "no", label: "No", width: 28, align: "center" },
      { key: "description", label: "Uraian", width: 175 },
      { key: "pos", label: "Pos RAP", width: 112 },
      { key: "qty", label: "Qty", width: 58, align: "right" },
      { key: "price", label: "Harga Satuan", width: 68, align: "right" },
      { key: "subtotal", label: "Subtotal", width: CONTENT_WIDTH - 441, align: "right" },
    ];

    const tableRows =
      items.length > 0
        ? items.map((item, idx) => {
            const qty = Number(item.qty) || 0;
            const price = Number(item.price) || 0;
            const posText =
              item.budget_group_name && item.budget_description
                ? `${item.budget_group_name} - ${item.budget_description}`
                : "-";
            return {
              no: String(idx + 1),
              description: item.description || "-",
              pos: posText,
              qty: formatQty(qty, item.unit),
              price: rupiah(price),
              subtotal: rupiah(qty * price),
            };
          })
        : [
            {
              no: "1",
              description: pr.title || "-",
              pos: uniquePosLabels(pr, items),
              qty: "1 LS",
              price: rupiah(totalAmount),
              subtotal: rupiah(totalAmount),
            },
          ];

    drawTable(doc, columns, tableRows, {
      label: "TOTAL PENGAJUAN",
      value: rupiah(totalAmount),
    });

    drawSectionTitle(doc, "Kolom Persetujuan & Tanda Tangan");
    drawSignatureRow(doc, [
      { label: "Diajukan", name: pr.requester || "-", date: pr.created_at },
      { label: "Diperiksa", name: checker?.actorName, date: checker?.created_at },
      { label: "Disetujui", name: approver?.actorName, date: approver?.created_at },
      { label: "Keuangan", name: finance?.actorName, date: finance?.created_at },
    ]);

    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor("#6B7280")
      .text(
        `Dokumen pengajuan ${pr.number} · Dihasilkan otomatis dari aplikasi rapi pada ${formatDateDots(new Date())}.`,
        PAGE_MARGIN,
        doc.y + 4,
        { width: CONTENT_WIDTH },
      );
  });

  return { buffer, fileName };
}

function sortAttachmentsForMerge(attachments) {
  return [...attachments].sort((a, b) => {
    const rankA = MERGE_KIND_ORDER.get(a.kind) ?? 4;
    const rankB = MERGE_KIND_ORDER.get(b.kind) ?? 4;
    if (rankA !== rankB) return rankA - rankB;
    return String(a.created_at || "").localeCompare(String(b.created_at || ""));
  });
}

function isPdfAttachment(att) {
  const mime = String(att.mime_type || "").toLowerCase();
  const name = String(att.file_name || "").toLowerCase();
  return mime === "application/pdf" || name.endsWith(".pdf");
}

function isImageAttachment(att) {
  const mime = String(att.mime_type || "").toLowerCase();
  const name = String(att.file_name || "").toLowerCase();
  return (
    mime === "image/jpeg" ||
    mime === "image/jpg" ||
    mime === "image/png" ||
    name.endsWith(".jpg") ||
    name.endsWith(".jpeg") ||
    name.endsWith(".png")
  );
}

async function embedImageWithFallback(pdfDoc, fileBuffer, att) {
  const mime = String(att.mime_type || "").toLowerCase();
  const name = String(att.file_name || "").toLowerCase();
  const preferPng = mime.includes("png") || name.endsWith(".png");
  if (preferPng) {
    try {
      return await pdfDoc.embedPng(fileBuffer);
    } catch {
      return await pdfDoc.embedJpg(fileBuffer);
    }
  }
  try {
    return await pdfDoc.embedJpg(fileBuffer);
  } catch {
    return await pdfDoc.embedPng(fileBuffer);
  }
}

/**
 * Generates an A4 Closing PRP summary PDF and auto-merges all PDF & JPG/PNG attachments with pdf-lib.
 */
export async function generateClosingMergedPdf(
  pr,
  project,
  items = [],
  closing = null,
  approvals = [],
  attachments = [],
  extra = {},
) {
  const fileName = getClosingPdfFilename(pr, project);
  const closingSources = Array.isArray(extra.closingSources) ? extra.closingSources : [];
  const closingItems = Array.isArray(extra.closingItems) ? extra.closingItems : [];

  const plannedTotal = items.reduce(
    (sum, item) => sum + (Number(item.qty) || 0) * (Number(item.price) || 0),
    0,
  );
  const received = Number(closing?.received ?? plannedTotal);
  const spent = Number(
    closing?.spent ??
      (closingItems.length > 0
        ? closingItems.reduce((s, it) => s + (Number(it.amount) || 0), 0)
        : plannedTotal),
  );
  const leftover = received - spent;
  const settlementCode = closing?.settlement || "nihil";
  const settlementText = SETTLEMENT_LABELS[settlementCode] ?? settlementCode;
  const settlementExtra = closing?.carry_to_pr
    ? ` → ${closing.carry_to_pr}`
    : closing?.settlement_ref
      ? ` (${closing.settlement_ref})`
      : "";

  const finance = findApproval(approvals, "Ditransfer");
  const manager = findApproval(approvals, "Dicek");
  const directorClosed = findApproval(approvals, "Closed", "Direktur");
  const directorApproved = findApproval(approvals, "Disetujui");
  const directorSigner = directorClosed ?? directorApproved ?? findApproval(approvals, "Closed");

  const summaryBuffer = await pdfKitToBuffer((doc) => {
    drawDocumentHeader(doc, {
      heading: "FORM PERTANGGUNGJAWABAN / CLOSING PRP",
      subheading: `${project.code} - ${project.name}${project.client ? ` · ${project.client}` : ""}`,
      badgeText: pr.number,
    });

    drawMetadataGrid(doc, [
      { label: "Nomor PR", value: pr.number },
      { label: "Tanggal Closing", value: formatDateDots(closing?.closed_at || pr.created_at) },
      { label: "Proyek", value: `${project.code} - ${project.name}` },
      { label: "Pengaju / Custodian", value: pr.requester || "-" },
      { label: "Keperluan", value: pr.title },
      { label: "Vendor / Penerima", value: pr.vendor_name || "-" },
      { label: "Dana Diterima (A)", value: rupiah(received) },
      { label: "Total Belanja Nyata (B)", value: rupiah(spent) },
      { label: "Sisa Dana (A - B)", value: rupiah(leftover) },
      { label: "Penyelesaian Sisa", value: `${settlementText}${settlementExtra}` },
    ]);

    if (closing?.director_overbudget_note) {
      drawMetadataGrid(doc, [
        { label: "Catatan Overbudget", value: closing.director_overbudget_note },
      ]);
    }

    if (closingSources.length > 0) {
      drawSectionTitle(doc, "Bagian A · Sumber Dana");
      const srcCols = [
        { key: "date", label: "Tanggal", width: 72 },
        { key: "source", label: "Sumber / Transfer", width: 155 },
        { key: "receiver", label: "Diterima Oleh", width: 112 },
        { key: "slip", label: "No. Slip", width: 82 },
        { key: "amount", label: "Nominal", width: CONTENT_WIDTH - 421, align: "right" },
      ];
      drawTable(
        doc,
        srcCols,
        closingSources.map((s) => ({
          date: formatDateDots(s.source_date),
          source: s.source_name || "-",
          receiver: s.received_by || "-",
          slip: s.payment_slip_no || "-",
          amount: rupiah(s.amount),
        })),
        { label: "TOTAL SUMBER DANA (A)", value: rupiah(received) },
      );
    }

    drawSectionTitle(doc, "Bagian B · Rincian Pengeluaran Nyata");
    const detailCols = [
      { key: "no", label: "No", width: 26, align: "center" },
      { key: "date", label: "Tanggal", width: 64 },
      { key: "description", label: "Uraian Belanja", width: 168 },
      { key: "payTo", label: "Dibayar Ke / Pos", width: 120 },
      { key: "qty", label: "Qty", width: 45, align: "right" },
      { key: "amount", label: "Jumlah", width: CONTENT_WIDTH - 423, align: "right" },
    ];

    const detailRows =
      closingItems.length > 0
        ? closingItems.map((ci, idx) => ({
            no: String(idx + 1),
            date: formatDateDots(ci.spend_date),
            description: ci.description || "-",
            payTo: ci.payment_to || (ci.budget_description ? `${ci.budget_group_name} - ${ci.budget_description}` : "-"),
            qty: Number(ci.qty) || 1,
            amount: rupiah(ci.amount),
          }))
        : items.map((it, idx) => ({
            no: String(idx + 1),
            date: formatDateDots(pr.created_at),
            description: it.description || "-",
            payTo: it.vendor_name || pr.vendor_name || "-",
            qty: formatQty(it.qty, it.unit),
            amount: rupiah((Number(it.qty) || 0) * (Number(it.price) || 0)),
          }));

    drawTable(doc, detailCols, detailRows, {
      label: "TOTAL BELANJA NYATA (B)",
      value: rupiah(spent),
    });

    const checklist = closing?.doc_checklist && typeof closing.doc_checklist === "object"
      ? closing.doc_checklist
      : {};
    drawSectionTitle(doc, "Kelengkapan Dokumen & Lampiran");
    drawMetadataGrid(doc, [
      { label: "PR Bertanda Tangan", value: checklist.pr_signed ? "Lengkap" : "Belum dicentang" },
      { label: "Bukti Transfer Bank", value: checklist.bank_transfer_proof ? "Lengkap" : "Belum dicentang" },
      {
        label: "Nota / Invoice",
        value: `${checklist.receipts ? "Lengkap" : "Belum"} (${Number(checklist.receipts_count || 0)} lembar)`,
      },
      { label: "Bukti Pengembalian", value: checklist.refund_proof ? "Lengkap" : "Tidak ada / belum" },
      { label: "Jumlah Lampiran Digabung", value: `${attachments.length} file` },
    ]);

    drawSectionTitle(doc, "Kolom Pengesahan & Tanda Tangan Closing");
    drawSignatureRow(doc, [
      { label: "Custodian", name: pr.requester || "-", date: pr.created_at },
      { label: "Finance", name: finance?.actorName, date: finance?.created_at },
      { label: "Manager", name: manager?.actorName, date: manager?.created_at },
      { label: "Direktur", name: directorSigner?.actorName, date: directorSigner?.created_at },
    ]);
  });

  const mergedPdf = await PdfLibDocument.load(summaryBuffer);
  const fontRegular = await mergedPdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await mergedPdf.embedFont(StandardFonts.HelveticaBold);

  const orderedAttachments = sortAttachmentsForMerge(attachments);

  for (const att of orderedAttachments) {
    try {
      const fileBuffer = att.buffer
        ? Buffer.from(att.buffer)
        : await readStoredFileBuffer(att.drive_file_id);

      if (isPdfAttachment(att)) {
        const srcPdf = await PdfLibDocument.load(fileBuffer, { ignoreEncryption: true });
        const pages = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
        for (const page of pages) {
          mergedPdf.addPage(page);
        }
      } else if (isImageAttachment(att)) {
        const embeddedImage = await embedImageWithFallback(mergedPdf, fileBuffer, att);
        const page = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
        const kindLabel = KIND_LABELS[att.kind] || att.kind || "Lampiran";
        const caption = toWinAnsiSafe(`Lampiran: ${kindLabel} - ${att.file_name || "gambar"}`);

        page.drawText(caption, {
          x: PAGE_MARGIN,
          y: A4_HEIGHT - PAGE_MARGIN - 4,
          size: 10,
          font: fontBold,
          color: rgb(0.12, 0.16, 0.22),
          maxWidth: CONTENT_WIDTH,
        });

        const headerReserve = 28;
        const maxWidth = CONTENT_WIDTH;
        const maxHeight = A4_HEIGHT - PAGE_MARGIN * 2 - headerReserve;
        const scale = Math.min(maxWidth / embeddedImage.width, maxHeight / embeddedImage.height);
        const drawWidth = embeddedImage.width * scale;
        const drawHeight = embeddedImage.height * scale;
        const x = (A4_WIDTH - drawWidth) / 2;
        const y = A4_HEIGHT - PAGE_MARGIN - headerReserve - drawHeight;

        page.drawImage(embeddedImage, {
          x,
          y,
          width: drawWidth,
          height: drawHeight,
        });
      } else {
        const page = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
        page.drawText(
          toWinAnsiSafe(`Lampiran tidak bertipe PDF/Gambar: ${att.file_name || "file"}`),
          {
            x: PAGE_MARGIN,
            y: A4_HEIGHT - PAGE_MARGIN - 20,
            size: 11,
            font: fontRegular,
            color: rgb(0.3, 0.3, 0.3),
            maxWidth: CONTENT_WIDTH,
          },
        );
      }
    } catch (err) {
      const page = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
      page.drawText(
        toWinAnsiSafe(`Gagal menggabungkan lampiran "${att.file_name || "file"}": ${err?.message || "format tidak didukung"}`),
        {
          x: PAGE_MARGIN,
          y: A4_HEIGHT - PAGE_MARGIN - 20,
          size: 10,
          font: fontRegular,
          color: rgb(0.7, 0.15, 0.15),
          maxWidth: CONTENT_WIDTH,
        },
      );
    }
  }

  const finalBytes = await mergedPdf.save();
  return { buffer: Buffer.from(finalBytes), fileName };
}
