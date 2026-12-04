import { Router } from "express";
import { query } from "../db/pool.js";
import { requireAuth, requireMember } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth, requireMember);

function sortKey(dateStr, prNumber, kindOrder, idx) {
  const ts = dateStr ? new Date(dateStr).getTime() : 0;
  const safeTs = Number.isFinite(ts) ? ts : 0;
  return `${String(safeTs).padStart(16, "0")}_${prNumber}_${kindOrder}_${String(idx).padStart(5, "0")}`;
}

router.get("/", async (req, res, next) => {
  try {
    const projectId = String(req.query.projectId ?? req.query.project_id ?? "").trim();
    if (!projectId) {
      return res.status(400).json({ error: "projectId wajib diisi" });
    }

    const { rows: prs } = await query(
      `SELECT pr.id, pr.number, pr.title, pr.status, pr.transaction_type, pr.vendor_name,
              pr.requested_by, pr.created_at,
              u.full_name AS requester,
              COALESCE((SELECT SUM(pi.qty * pi.price) FROM pr_items pi WHERE pi.pr_id = pr.id), 0) AS pr_amount,
              (SELECT MAX(pa.created_at) FROM pr_approvals pa WHERE pa.pr_id = pr.id AND pa.to_status = 'Ditransfer') AS transferred_at
       FROM purchase_requests pr
       LEFT JOIN users u ON u.id = pr.requested_by
       WHERE pr.project_id = $1
         AND pr.status IN ('Ditransfer', 'Closed')
       ORDER BY pr.created_at ASC`,
      [projectId],
    );

    if (prs.length === 0) {
      return res.json({
        rows: [],
        custodian_balances: [],
        summary: {
          total_debit: 0,
          total_credit_spent: 0,
          total_credit_refund: 0,
          cumulative_balance: 0,
        },
      });
    }

    const prIds = prs.map((p) => p.id);
    const [prItemsRes, closingsRes, sourcesRes, closingItemsRes] = await Promise.all([
      query(
        `SELECT pi.*, b.group_name, b.description AS budget_description
         FROM pr_items pi
         LEFT JOIN budget_items b ON b.id = pi.budget_item_id
         WHERE pi.pr_id = ANY($1::uuid[])
         ORDER BY pi.id ASC`,
        [prIds],
      ),
      query("SELECT * FROM pr_closings WHERE pr_id = ANY($1::uuid[])", [prIds]),
      query(
        "SELECT * FROM pr_closing_sources WHERE pr_id = ANY($1::uuid[]) ORDER BY source_date ASC NULLS LAST, id ASC",
        [prIds],
      ),
      query(
        `SELECT ci.*, b.group_name, b.description AS budget_description
         FROM pr_closing_items ci
         LEFT JOIN budget_items b ON b.id = ci.budget_item_id
         WHERE ci.pr_id = ANY($1::uuid[])
         ORDER BY ci.spend_date ASC NULLS LAST, ci.id ASC`,
        [prIds],
      ),
    ]);

    const prItemsByPr = new Map();
    for (const pi of prItemsRes.rows) {
      const list = prItemsByPr.get(pi.pr_id) ?? [];
      list.push(pi);
      prItemsByPr.set(pi.pr_id, list);
    }

    const closingByPr = new Map(closingsRes.rows.map((c) => [c.pr_id, c]));
    const sourcesByPr = new Map();
    for (const s of sourcesRes.rows) {
      const list = sourcesByPr.get(s.pr_id) ?? [];
      list.push(s);
      sourcesByPr.set(s.pr_id, list);
    }
    const closingItemsByPr = new Map();
    for (const it of closingItemsRes.rows) {
      const list = closingItemsByPr.get(it.pr_id) ?? [];
      list.push(it);
      closingItemsByPr.set(it.pr_id, list);
    }

    const rawEntries = [];
    const custodianMap = new Map();

    for (const pr of prs) {
      const transferDate = pr.transferred_at || pr.created_at;
      const closing = closingByPr.get(pr.id);
      const sources = sourcesByPr.get(pr.id) ?? [];
      const closingItems = closingItemsByPr.get(pr.id) ?? [];
      const prItems = prItemsByPr.get(pr.id) ?? [];

      // Custodian balances: staff still holding unclosed Advance PRs
      if (pr.status === "Ditransfer" && pr.transaction_type === "Advance") {
        const key = pr.requested_by;
        const entry = custodianMap.get(key) ?? {
          custodian_id: pr.requested_by,
          custodian_name: pr.requester || "—",
          pr_count: 0,
          total_amount: 0,
          prs: [],
        };
        const amt = Number(pr.pr_amount);
        entry.pr_count += 1;
        entry.total_amount += amt;
        entry.prs.push({
          id: pr.id,
          number: pr.number,
          title: pr.title,
          amount: amt,
          transferred_at: transferDate,
        });
        custodianMap.set(key, entry);
      }

      // 1. TOP UP (Debit)
      if (sources.length > 0) {
        sources.forEach((src, idx) => {
          const d = src.source_date || transferDate;
          rawEntries.push({
            id: `src-${src.id}`,
            pr_id: pr.id,
            pr_number: pr.number,
            pr_status: pr.status,
            transaction_type: pr.transaction_type || "Direct",
            date: d,
            kind: "TOP UP",
            description: src.source_name || pr.title,
            payment_to: src.received_by || pr.requester || "",
            category: "Sumber dana",
            reference: src.payment_slip_no || "",
            debit: Number(src.amount),
            credit: 0,
            refund: 0,
            _sort: sortKey(d, pr.number, 1, idx),
          });
        });
      } else {
        rawEntries.push({
          id: `pr-topup-${pr.id}`,
          pr_id: pr.id,
          pr_number: pr.number,
          pr_status: pr.status,
          transaction_type: pr.transaction_type || "Direct",
          date: transferDate,
          kind: "TOP UP",
          description: pr.title,
          payment_to: pr.transaction_type === "Advance" ? pr.requester || "" : pr.vendor_name || pr.requester || "",
          category: "Transfer PR",
          reference: pr.vendor_name || "",
          debit: Number(pr.pr_amount),
          credit: 0,
          refund: 0,
          _sort: sortKey(transferDate, pr.number, 1, 0),
        });
      }

      // 2. Credit (Pengeluaran): pr_closing_items when Closed, or pr_items when Direct & Ditransfer
      if (pr.status === "Closed" && closing) {
        if (closingItems.length > 0) {
          closingItems.forEach((ci, idx) => {
            const d = ci.spend_date || closing.closed_at;
            const cat = ci.group_name
              ? `${ci.group_name} — ${ci.budget_description}`
              : "Belanja closing";
            rawEntries.push({
              id: `ci-${ci.id}`,
              pr_id: pr.id,
              pr_number: pr.number,
              pr_status: pr.status,
              transaction_type: pr.transaction_type || "Direct",
              date: d,
              kind: "BELANJA",
              description: ci.description || pr.title,
              payment_to: ci.payment_to || pr.vendor_name || "",
              category: cat,
              reference: ci.remarks || "",
              debit: 0,
              credit: Number(ci.amount),
              refund: 0,
              _sort: sortKey(d, pr.number, 2, idx),
            });
          });
        } else if (Number(closing.spent) > 0) {
          rawEntries.push({
            id: `closing-spent-${closing.id}`,
            pr_id: pr.id,
            pr_number: pr.number,
            pr_status: pr.status,
            transaction_type: pr.transaction_type || "Direct",
            date: closing.closed_at,
            kind: "BELANJA",
            description: pr.title,
            payment_to: pr.vendor_name || "",
            category: "Belanja closing",
            reference: "",
            debit: 0,
            credit: Number(closing.spent),
            refund: 0,
            _sort: sortKey(closing.closed_at, pr.number, 2, 0),
          });
        }

        // 3. Pengembalian sisa
        const leftover = Number(closing.received) - Number(closing.spent);
        if (closing.settlement === "dikembalikan" && leftover > 0) {
          rawEntries.push({
            id: `refund-${closing.id}`,
            pr_id: pr.id,
            pr_number: pr.number,
            pr_status: pr.status,
            transaction_type: pr.transaction_type || "Direct",
            date: closing.closed_at,
            kind: "PENGEMBALIAN",
            description: `Pengembalian sisa ${pr.number}`,
            payment_to: "Rekening perusahaan",
            category: "Pengembalian sisa",
            reference: closing.settlement_ref || "",
            debit: 0,
            credit: 0,
            refund: leftover,
            _sort: sortKey(closing.closed_at, pr.number, 3, 0),
          });
        }
      } else if (pr.status === "Ditransfer" && pr.transaction_type !== "Advance") {
        // Direct PR transferred directly to vendor
        prItems.forEach((pi, idx) => {
          const cat = pi.group_name
            ? `${pi.group_name} — ${pi.budget_description}`
            : "Belanja PR Direct";
          rawEntries.push({
            id: `pi-${pi.id}`,
            pr_id: pr.id,
            pr_number: pr.number,
            pr_status: pr.status,
            transaction_type: pr.transaction_type || "Direct",
            date: transferDate,
            kind: "BELANJA",
            description: pi.description || pr.title,
            payment_to: pi.vendor_name || pr.vendor_name || "",
            category: cat,
            reference: pi.remarks || "",
            debit: 0,
            credit: Number(pi.qty) * Number(pi.price),
            refund: 0,
            _sort: sortKey(transferDate, pr.number, 2, idx),
          });
        });
      }
    }

    rawEntries.sort((a, b) => a._sort.localeCompare(b._sort));

    let cumulativeBalance = 0;
    const prRunningBalance = new Map();
    let totalDebit = 0;
    let totalCreditSpent = 0;
    let totalCreditRefund = 0;

    const rows = rawEntries.map(({ _sort, ...entry }) => {
      const outflow = entry.credit + entry.refund;
      const nextPrBal = (prRunningBalance.get(entry.pr_id) ?? 0) + entry.debit - outflow;
      prRunningBalance.set(entry.pr_id, nextPrBal);
      cumulativeBalance += entry.debit - outflow;

      totalDebit += entry.debit;
      totalCreditSpent += entry.credit;
      totalCreditRefund += entry.refund;

      return {
        ...entry,
        pr_balance: nextPrBal,
        cumulative_balance: cumulativeBalance,
      };
    });

    const custodianBalances = [...custodianMap.values()].sort(
      (a, b) => b.total_amount - a.total_amount,
    );

    return res.json({
      rows,
      custodian_balances: custodianBalances,
      summary: {
        total_debit: totalDebit,
        total_credit_spent: totalCreditSpent,
        total_credit_refund: totalCreditRefund,
        cumulative_balance: cumulativeBalance,
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
