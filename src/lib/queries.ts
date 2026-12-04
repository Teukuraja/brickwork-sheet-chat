import { queryOptions, useQuery } from "@tanstack/react-query";
import { apiFetch, getAuthToken } from "@/lib/api";
import type { AppRole, PrStatus } from "@/lib/pr-rules";

export type MeUser = {
  id: string;
  email: string;
  name: string;
  full_name?: string;
  roles: AppRole[];
};

export type ProjectRow = {
  id: string;
  code: string;
  name: string;
  client: string;
  description: string;
  po_value: number;
  status: string;
  start_date: string | null;
  end_date: string | null;
  is_rap_locked?: boolean;
  baseline_rap_total?: number;
  total_rap?: number;
  total_used?: number;
  remaining_rap?: number;
  unclosed_pr_count?: number;
  created_at: string;
};

export type VendorRow = {
  id: string;
  name: string;
  bank_name: string;
  bank_account: string;
  account_holder: string;
  category: string;
  notes: string;
  created_at: string;
};

export type BudgetRevisionRow = {
  id: string;
  project_id: string;
  budget_item_id: string | null;
  group_name: string | null;
  item_description: string | null;
  old_total: number;
  new_total: number;
  reason: string;
  approved_by: string | null;
  approved_by_name: string;
  created_at: string;
};

export type BudgetRow = {
  id: string;
  project_id: string;
  group_name: string;
  description: string;
  unit_amount: number;
  volume: number;
  unit: string;
  unit_price: number;
  total_price: number;
  total: number;
  used: number;
  pending: number;
  sort: number;
  created_at: string;
};

export type PrItemRow = {
  id: string;
  pr_id: string;
  budget_item_id: string | null;
  budget_group_name?: string | null;
  budget_description?: string | null;
  description: string;
  qty: number;
  unit: string;
  price: number;
  vendor_name?: string;
  remarks?: string;
};

export type PrClosingSourceRow = {
  id: string;
  pr_id: string;
  source_date: string | null;
  source_name: string;
  received_by: string;
  payment_slip_no: string;
  amount: number;
};

export type PrClosingItemRow = {
  id: string;
  pr_id: string;
  budget_item_id: string | null;
  spend_date: string | null;
  description: string;
  payment_to: string;
  qty: number;
  unit_price: number;
  amount: number;
  remarks: string;
};

export type PrClosingRow = {
  id: string;
  pr_id: string;
  received: number;
  spent: number;
  settlement: string;
  settlement_ref: string;
  carry_to_pr: string;
  doc_checklist?: Record<string, unknown>;
  director_overbudget_note?: string | null;
  closed_by: string;
  closed_at: string;
};

export type PrRow = {
  id: string;
  number: string;
  project_id: string;
  budget_item_id: string | null;
  title: string;
  transaction_type?: string;
  vendor_name?: string;
  bank_name?: string;
  bank_account?: string;
  requested_by: string;
  requester: string;
  status: PrStatus;
  reject_reason: string | null;
  created_at: string;
  amount: number;
  budget_items: { group_name: string; description: string } | null;
  pr_items: PrItemRow[];
  pr_closings: PrClosingRow | null;
  closing_items?: PrClosingItemRow[];
};

export type PrApprovalRow = {
  id: string;
  pr_id: string;
  actor: string;
  actorName: string;
  role_label?: string;
  to_status: PrStatus;
  note: string | null;
  created_at: string;
};

export type PrAttachmentRow = {
  id: string;
  pr_id: string;
  kind: string;
  drive_file_id: string;
  drive_web_link: string;
  file_name: string;
  mime_type: string;
  uploaded_by: string;
  created_at: string;
};

export type WorkerPaymentRow = {
  id: string;
  worker_id: string;
  project_id: string;
  kind: string;
  amount: number;
  paid_at: string;
  note: string | null;
};

export type WorkerRow = {
  id: string;
  project_id: string;
  name: string;
  kloter: string;
  batch: string;
  origin: string;
  notes: string;
  position: string;
  daily_allowance: number;
  created_at: string;
  worker_payments: WorkerPaymentRow[];
};

export type UserRow = {
  id: string;
  full_name: string;
  email: string;
  created_at: string;
  roles: AppRole[];
};

export type ActivityRow = {
  id: string;
  actor_id: string | null;
  actorName: string;
  table_name: string;
  action: string;
  record_id: string | null;
  detail: Record<string, unknown>;
  data: Record<string, unknown>;
  created_at: string;
};

export type TrackerRow = {
  id: string;
  pr_id: string;
  pr_number: string;
  pr_status: PrStatus;
  transaction_type: string;
  date: string;
  kind: "TOP UP" | "BELANJA" | "PENGEMBALIAN";
  description: string;
  payment_to: string;
  category: string;
  reference: string;
  debit: number;
  credit: number;
  refund: number;
  pr_balance: number;
  cumulative_balance: number;
};

export type CustodianBalanceRow = {
  custodian_id: string;
  custodian_name: string;
  pr_count: number;
  total_amount: number;
  prs: {
    id: string;
    number: string;
    title: string;
    amount: number;
    transferred_at: string;
  }[];
};

export type TrackerResponse = {
  rows: TrackerRow[];
  custodian_balances: CustodianBalanceRow[];
  summary: {
    total_debit: number;
    total_credit_spent: number;
    total_credit_refund: number;
    cumulative_balance: number;
  };
};

export type BrickLogRow = {
  id: string;
  zone_id: string;
  area?: string;
  material?: string;
  position?: "BOTTOM" | "UPPER";
  log_date: string;
  shift: "Day" | "Night";
  rings_done: number;
  notes: string;
  recorded_by: string | null;
  recorded_by_name: string;
  created_at: string;
};

export type BrickZoneRow = {
  id: string;
  project_id: string;
  area: string;
  material: string;
  brick_size_a: string;
  brick_size_b: string;
  meter_from: number;
  meter_to: number;
  ring_actual: number;
  position: "BOTTOM" | "UPPER";
  day_done: number;
  night_done: number;
  total_done: number;
  ring_remaining: number;
  progress_percent: number;
  created_at: string;
  logs: BrickLogRow[];
};

export type BricksResponse = {
  zones: BrickZoneRow[];
  logs: BrickLogRow[];
  summary: {
    total_ring_actual: number;
    total_done: number;
    ring_remaining: number;
    progress_percent: number;
    total_day: number;
    total_night: number;
  };
};

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async () => {
    if (!getAuthToken()) return null;
    return apiFetch<MeUser>("/api/auth/me");
  },
});
export const useMe = () => useQuery(meQuery);

export const projectsQuery = queryOptions({
  queryKey: ["projects"],
  queryFn: () => apiFetch<ProjectRow[]>("/api/projects"),
});

export const budgetQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["budget", projectId],
    queryFn: () => apiFetch<BudgetRow[]>(`/api/budget?project_id=${encodeURIComponent(projectId)}`),
  });

export const prsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["prs", projectId],
    queryFn: () => apiFetch<PrRow[]>(`/api/prs?project_id=${encodeURIComponent(projectId)}`),
  });

export const prDetailQuery = (prId: string) =>
  queryOptions({
    queryKey: ["pr", prId],
    queryFn: async () => {
      const data = await apiFetch<{
        approvals: PrApprovalRow[];
        attachments: PrAttachmentRow[];
        pr_closings?: PrClosingRow | null;
        closing_sources?: PrClosingSourceRow[];
        closing_items?: PrClosingItemRow[];
      }>(`/api/prs/${encodeURIComponent(prId)}`);
      return {
        approvals: data.approvals ?? [],
        attachments: data.attachments ?? [],
        pr_closings: data.pr_closings ?? null,
        closing_sources: data.closing_sources ?? [],
        closing_items: data.closing_items ?? [],
      };
    },
  });

export const workersQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["workers", projectId],
    queryFn: () =>
      apiFetch<WorkerRow[]>(`/api/workers?project_id=${encodeURIComponent(projectId)}`),
  });

export const usersQuery = queryOptions({
  queryKey: ["users"],
  queryFn: () => apiFetch<UserRow[]>("/api/users"),
});

export const activityQuery = queryOptions({
  queryKey: ["activity"],
  queryFn: async () => {
    const log = await apiFetch<
      Array<
        Omit<ActivityRow, "data"> & {
          detail?: Record<string, unknown>;
          data?: Record<string, unknown>;
        }
      >
    >("/api/archive/activity");
    return log.map((a) => ({
      ...a,
      detail: a.detail ?? {},
      data: (a.detail ?? a.data ?? {}) as Record<string, unknown>,
      actorName: a.actorName || "Sistem",
    }));
  },
});

export const vendorsQuery = queryOptions({
  queryKey: ["vendors"],
  queryFn: () => apiFetch<VendorRow[]>("/api/vendors"),
});

export const budgetRevisionsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["budget-revisions", projectId],
    queryFn: () =>
      apiFetch<BudgetRevisionRow[]>(
        `/api/budget/revisions?projectId=${encodeURIComponent(projectId)}`,
      ),
  });

export const trackerQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["tracker", projectId],
    queryFn: () =>
      apiFetch<TrackerResponse>(`/api/tracker?projectId=${encodeURIComponent(projectId)}`),
  });

export const bricksQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["bricks", projectId],
    queryFn: () =>
      apiFetch<BricksResponse>(`/api/bricks?projectId=${encodeURIComponent(projectId)}`),
  });

/** Every table the company would need to rebuild its records, one sheet each. */
export async function fetchArchive() {
  return apiFetch<{ name: string; rows: Record<string, unknown>[] }[]>("/api/archive/export");
}
