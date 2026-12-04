export type AppRole = 'admin' | 'pengaju' | 'pemeriksa' | 'penyetuju' | 'keuangan' | 'direktur';
export type PrStatus = 'Diajukan' | 'Dicek' | 'Disetujui' | 'Ditransfer' | 'Ditolak' | 'Dibatalkan' | 'Closed';

export const roleLabels: Record<AppRole, string> = { admin: 'Admin', pengaju: 'Pengaju', pemeriksa: 'Pemeriksa', penyetuju: 'Penyetuju', keuangan: 'Keuangan', direktur: 'Direktur' };
export const statusFlow: PrStatus[] = ['Diajukan', 'Dicek', 'Disetujui', 'Ditransfer', 'Closed'];

export type PrItemLike = { qty: number; price: number };
export const prTotal = (items: PrItemLike[]) => items.reduce((sum, item) => sum + Number(item.qty) * Number(item.price), 0);

/** Status that counts as money spent from the RAP balance. */
export const isSpent = (status: PrStatus) => status === 'Disetujui' || status === 'Ditransfer' || status === 'Closed';
/** Transferred but the spending report (PRP closing) is not done yet. */
export const needsClosing = (status: PrStatus) => status === 'Ditransfer';
export type Settlement = 'dikembalikan' | 'dibawa' | 'nihil';
export const settlementLabels: Record<Settlement, string> = { dikembalikan: 'Dikembalikan ke rekening', dibawa: 'Dibawa ke PR lain', nihil: 'Nihil' };
/** Mirrors close_pr: a leftover must be returned or carried over, never marked nihil. */
export const closingError = (received: number, spent: number, settlement: Settlement, carryTo = '') =>
  spent < 0 ? 'Total belanja tidak valid' : received - spent !== 0 && settlement === 'nihil' ? 'Masih ada sisa dana, pilih dikembalikan atau dibawa ke PR lain' : settlement === 'dibawa' && !carryTo.trim() ? 'Isi nomor PR tujuan' : null;
export const isOpen = (status: PrStatus) => status === 'Diajukan' || status === 'Dicek';

export type PrAction = { to: PrStatus; label: string };
export type PrContext = { isOwner?: boolean; hasTransferProof?: boolean };
/** Mirrors public.advance_pr in the database: which next steps a user may take. */
export function availableActions(roles: AppRole[], status: PrStatus, ctx: PrContext = {}): PrAction[] {
  const admin = roles.includes('admin');
  const actions: PrAction[] = [];
  if (status === 'Diajukan' && (admin || roles.includes('pemeriksa'))) actions.push({ to: 'Dicek', label: 'Tandai sudah dicek' }, { to: 'Ditolak', label: 'Tolak' });
  if (status === 'Dicek' && (admin || roles.includes('penyetuju'))) actions.push({ to: 'Disetujui', label: 'Setujui' }, { to: 'Ditolak', label: 'Tolak' });
  if (status === 'Disetujui' && (admin || roles.includes('keuangan')) && ctx.hasTransferProof) actions.push({ to: 'Ditransfer', label: 'Tandai sudah ditransfer' });
  if (status === 'Ditransfer' && (admin || roles.includes('keuangan') || roles.includes('direktur'))) actions.push({ to: 'Closed', label: 'Closing PR' });
  if (isOpen(status) && (admin || ctx.isOwner)) actions.push({ to: 'Dibatalkan', label: 'Batalkan PR' });
  return actions;
}

/** True when the transfer step is waiting only for a proof-of-transfer upload. */
export const needsTransferProof = (roles: AppRole[], status: PrStatus, hasTransferProof: boolean) =>
  status === 'Disetujui' && !hasTransferProof && (roles.includes('admin') || roles.includes('keuangan'));

export type AttachmentKind = 'nota' | 'dokumen_ttd' | 'bukti_transfer' | 'bukti_pengembalian' | 'surat_tanpa_nota';
export const attachmentLabels: Record<AttachmentKind, string> = {
  nota: 'Nota',
  dokumen_ttd: 'Dokumen bertanda tangan',
  bukti_transfer: 'Bukti transfer',
  bukti_pengembalian: 'Bukti pengembalian',
  surat_tanpa_nota: 'Surat tanpa nota',
};

/** Days a PR may sit in Diajukan/Dicek before the dashboard flags it as stuck. */
export const STUCK_DAYS = 3;
export const isStuck = (status: PrStatus, createdAt: string, now = new Date()) =>
  isOpen(status) && now.getTime() - new Date(createdAt).getTime() > STUCK_DAYS * 86_400_000;
/** A budget line is near its limit once spent + pending passes 90% of it. */
export const isNearLimit = (total: number, used: number, pending: number) => total > 0 && (used + pending) / total > 0.9;

/** Remaining balance of a budget line after spent PRs. */
export const remaining = (budget: number, used: number) => budget - used;
export const exceedsBalance = (amount: number, budget: number, used: number, pending: number) => amount > budget - used - pending;
