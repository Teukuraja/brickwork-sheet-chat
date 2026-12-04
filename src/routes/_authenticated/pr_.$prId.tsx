import { createFileRoute, Link } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Download, FileCheck2, FileText, Paperclip, Plus, Printer, Share2, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { PageHeading, StatusBadge } from '@/components/app-shell';
import { useProject } from '@/components/project-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch, clearAuthToken, getAuthToken } from '@/lib/api';
import { buildSinglePrSheets, exportWorkbook } from '@/lib/export-reports';
import { rupiah, tanggal } from '@/lib/format';
import { attachmentLabels, availableActions, closingError, needsTransferProof, settlementLabels, statusFlow, type AttachmentKind, type PrStatus, type Settlement } from '@/lib/pr-rules';
import { budgetQuery, prDetailQuery, prsQuery, useMe } from '@/lib/queries';

export const Route = createFileRoute('/_authenticated/pr_/$prId')({
  head: () => ({ meta: [{ title: 'Detail PR · rapi' }, { name: 'description', content: 'Rincian dan persetujuan pengajuan PR.' }] }),
  component: PrDetail,
});

type ClosingSourceForm = {
  source_date: string;
  source_name: string;
  received_by: string;
  payment_slip_no: string;
  amount: string;
};

type ClosingItemForm = {
  budget_item_id: string;
  spend_date: string;
  description: string;
  payment_to: string;
  qty: string;
  unit_price: string;
  remarks: string;
};

type DocChecklistForm = {
  pr_signed: boolean;
  bank_transfer_proof: boolean;
  receipts: boolean;
  receipts_count: string;
  refund_proof: boolean;
  no_receipt_statement: boolean;
};

const emptyChecklist = (): DocChecklistForm => ({
  pr_signed: false,
  bank_transfer_proof: false,
  receipts: false,
  receipts_count: '',
  refund_proof: false,
  no_receipt_statement: false,
});

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // fallback to standard filename=
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(header);
  if (quotedMatch?.[1]) return quotedMatch[1];
  const plainMatch = /filename=([^;]+)/i.exec(header);
  return plainMatch?.[1]?.trim() || null;
}

function PrDetail() {
  const { prId } = Route.useParams();
  const { project } = useProject();
  const { data: me } = useMe();
  const { data: prs, isLoading } = useQuery({ ...prsQuery(project?.id ?? ''), enabled: !!project });
  const { data: budget = [] } = useQuery({ ...budgetQuery(project?.id ?? ''), enabled: !!project });
  const { data: detail } = useQuery(prDetailQuery(prId));
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<AttachmentKind>('nota');
  const [closing, setClosing] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState<'pengajuan' | 'closing' | null>(null);
  const [sources, setSources] = useState<ClosingSourceForm[]>([]);
  const [closingItems, setClosingItems] = useState<ClosingItemForm[]>([]);
  const [settlement, setSettlement] = useState<Settlement>('nihil');
  const [ref, setRef] = useState('');
  const [carryTo, setCarryTo] = useState('');
  const [directorNote, setDirectorNote] = useState('');
  const [docChecklist, setDocChecklist] = useState<DocChecklistForm>(emptyChecklist);
  const pr = prs?.find((p) => p.id === prId);

  const totalReceived = sources.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const totalSpent = closingItems.reduce(
    (s, it) => s + (Number(it.qty) || 0) * (Number(it.unit_price) || 0),
    0,
  );
  const leftover = totalReceived - totalSpent;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['prs'] });
    queryClient.invalidateQueries({ queryKey: ['budget'] });
    queryClient.invalidateQueries({ queryKey: ['pr', prId] });
  };

  const advance = useMutation({
    mutationFn: async ({ to, note }: { to: PrStatus; note?: string }) => {
      await apiFetch(`/api/prs/${encodeURIComponent(prId)}/advance`, {
        method: 'POST',
        body: JSON.stringify(note ? { to, note } : { to }),
      });
    },
    onSuccess: (_, v) => {
      toast.success(`Status diubah ke ${v.to}`);
      setRejecting(false);
      setReason('');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const close = useMutation({
    mutationFn: async () => {
      if (!pr) throw new Error('PR tidak ditemukan');
      await apiFetch(`/api/prs/${encodeURIComponent(prId)}/close`, {
        method: 'POST',
        body: JSON.stringify({
          spent: totalSpent,
          settlement,
          settlement_ref: ref.trim(),
          carry_to_pr: carryTo.trim(),
          director_overbudget_note: directorNote.trim() || null,
          doc_checklist: {
            pr_signed: docChecklist.pr_signed,
            bank_transfer_proof: docChecklist.bank_transfer_proof,
            receipts: docChecklist.receipts,
            receipts_count: Number(docChecklist.receipts_count) || 0,
            refund_proof: docChecklist.refund_proof,
            no_receipt_statement: docChecklist.no_receipt_statement,
          },
          sources: sources.map((s) => ({
            source_date: s.source_date || null,
            source_name: s.source_name.trim(),
            received_by: s.received_by.trim(),
            payment_slip_no: s.payment_slip_no.trim(),
            amount: Number(s.amount) || 0,
          })),
          items: closingItems
            .filter((it) => it.description.trim())
            .map((it) => ({
              budget_item_id: it.budget_item_id || pr.budget_item_id,
              spend_date: it.spend_date || null,
              description: it.description.trim(),
              payment_to: it.payment_to.trim(),
              qty: Number(it.qty) || 1,
              unit_price: Number(it.unit_price) || 0,
              amount: (Number(it.qty) || 0) * (Number(it.unit_price) || 0),
              remarks: it.remarks.trim(),
            })),
        }),
      });
    },
    onSuccess: () => {
      toast.success('PR sudah closing');
      setClosing(false);
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const upload = useMutation({
    mutationFn: async ({ file, kind }: { file: File; kind: AttachmentKind }) => {
      if (!me) throw new Error('Harus masuk');
      const formData = new FormData();
      formData.append('kind', kind);
      formData.append('file', file);
      await apiFetch(`/api/prs/${encodeURIComponent(prId)}/attachments`, {
        method: 'POST',
        body: formData,
      });
    },
    onSuccess: (_data, vars) => {
      if (vars.kind === 'bukti_pengembalian') {
        setDocChecklist((c) => ({ ...c, refund_proof: true }));
      }
      toast.success('Lampiran diunggah');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  async function openFile(attachmentId: string) {
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/attachments/${encodeURIComponent(attachmentId)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.status === 401 || res.status === 403) {
        clearAuthToken();
        toast.error('Sesi berakhir, silakan masuk kembali');
        window.location.replace('/auth');
        return;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || 'Gagal membuka lampiran');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal membuka lampiran');
    }
  }

  if (isLoading || !project) return <p className="text-muted-foreground">Memuat…</p>;
  if (!pr) return <div className="empty-state">PR tidak ditemukan di proyek ini. <Link to="/pr" className="text-primary">Kembali</Link></div>;

  const budgetById = new Map(budget.map((b) => [b.id, b]));
  const itemBudgetIds = [...new Set(pr.pr_items.map((i) => i.budget_item_id ?? pr.budget_item_id).filter((x): x is string => !!x))];
  const uniqueBudgetLabels = [
    ...new Set(
      pr.pr_items
        .map((i) => {
          if (i.budget_group_name && i.budget_description) return `${i.budget_group_name} — ${i.budget_description}`;
          const b = i.budget_item_id ? budgetById.get(i.budget_item_id) : undefined;
          return b ? `${b.group_name} — ${b.description}` : null;
        })
        .filter((x): x is string => !!x),
    ),
  ];

  const hasTransferProof = !!detail?.attachments.some((a) => a.kind === 'bukti_transfer');
  const refundAttachments = detail?.attachments.filter((a) => a.kind === 'bukti_pengembalian') ?? [];
  const hasRefundProof = refundAttachments.length > 0;
  const roles = me?.roles ?? [];
  const actions = availableActions(roles, pr.status, { isOwner: pr.requested_by === me?.id, hasTransferProof });
  const waitingProof = needsTransferProof(roles, pr.status, hasTransferProof);
  const pick = (k: AttachmentKind) => { setKind(k); fileRef.current?.click(); };
  const signer = (to: PrStatus) => detail?.approvals.filter((a) => a.to_status === to).at(-1);
  const directorClosedApproval = detail?.approvals.filter((a) => a.to_status === 'Closed' && a.role_label === 'Direktur').at(-1);
  const stepIndex = statusFlow.indexOf(pr.status);
  const closed = detail?.pr_closings ?? pr.pr_closings;

  const openClosingDialog = () => {
    const today = new Date().toISOString().slice(0, 10);
    const transferDate = signer('Ditransfer')?.created_at.slice(0, 10) || today;
    setSources([
      {
        source_date: transferDate,
        source_name: 'Transfer Keuangan',
        received_by: pr.requester,
        payment_slip_no: '',
        amount: String(pr.amount),
      },
    ]);
    setClosingItems(
      pr.pr_items.length > 0
        ? pr.pr_items.map((item) => ({
            budget_item_id: item.budget_item_id ?? pr.budget_item_id ?? '',
            spend_date: today,
            description: item.description,
            payment_to: item.vendor_name || pr.vendor_name || '',
            qty: String(item.qty),
            unit_price: String(item.price),
            remarks: item.remarks || '',
          }))
        : [
            {
              budget_item_id: pr.budget_item_id ?? '',
              spend_date: today,
              description: '',
              payment_to: pr.vendor_name || '',
              qty: '1',
              unit_price: '0',
              remarks: '',
            },
          ],
    );
    setSettlement('nihil');
    setRef('');
    setCarryTo('');
    setDirectorNote('');
    setDocChecklist({ ...emptyChecklist(), refund_proof: hasRefundProof });
    setClosing(true);
  };

  // Real-time overbudget check across closing items
  const plannedByBudget = new Map<string, number>();
  for (const pi of pr.pr_items) {
    const bId = pi.budget_item_id ?? pr.budget_item_id;
    if (!bId) continue;
    plannedByBudget.set(bId, (plannedByBudget.get(bId) ?? 0) + Number(pi.qty) * Number(pi.price));
  }
  const closingSpendByBudget = new Map<string, number>();
  for (const ci of closingItems) {
    if (!ci.budget_item_id) continue;
    closingSpendByBudget.set(
      ci.budget_item_id,
      (closingSpendByBudget.get(ci.budget_item_id) ?? 0) + (Number(ci.qty) || 0) * (Number(ci.unit_price) || 0),
    );
  }
  const overbudgetLines = [...closingSpendByBudget.entries()]
    .map(([bId, spend]) => {
      const b = budgetById.get(bId);
      if (!b) return null;
      const projectedUsed = b.used - (plannedByBudget.get(bId) ?? 0) + spend;
      return projectedUsed > b.total ? `${b.group_name} — ${b.description}` : null;
    })
    .filter((x): x is string => !!x);

  const isDirectorOrAdmin = roles.includes('direktur') || roles.includes('admin');
  const hasClosingItem = closingItems.some((it) => it.description.trim());
  const baseCloseErr = !hasClosingItem
    ? 'Isi minimal 1 rincian pengeluaran nyata'
    : closingError(totalReceived, totalSpent, settlement, carryTo);
  const refundErr =
    leftover > 0 && settlement === 'dikembalikan'
      ? !hasRefundProof
        ? 'Unggah foto bukti transfer pengembalian dana terlebih dahulu'
        : !ref.trim()
          ? 'Isi tanggal / referensi pengembalian dana terlebih dahulu'
          : null
      : null;
  const overbudgetErr =
    overbudgetLines.length > 0 && !isDirectorOrAdmin
      ? 'Pengeluaran membuat saldo RAP negatif. Wajib diselesaikan oleh Direktur atau Admin.'
      : overbudgetLines.length > 0 && !directorNote.trim()
        ? 'Catatan overbudget Direktur wajib diisi karena saldo RAP menjadi negatif.'
        : null;
  const closeErr = baseCloseErr ?? refundErr ?? overbudgetErr;

  const updateSource = (i: number, patch: Partial<ClosingSourceForm>) =>
    setSources((cur) => cur.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  const updateClosingItem = (i: number, patch: Partial<ClosingItemForm>) =>
    setClosingItems((cur) => cur.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));

  const waText = [
    `*Pengajuan PR ${pr.number}*`,
    `Proyek: ${project.code} · ${project.name}`,
    `Keperluan: ${pr.title}`,
    `Total: ${rupiah(pr.amount)}`,
    `Status: ${pr.status}`,
    ...(typeof window !== 'undefined' ? [`Link: ${window.location.href}`] : []),
  ].join('\n');
  const waHref = `https://wa.me/?text=${encodeURIComponent(waText)}`;
  const exportSinglePr = async () => {
    try {
      await exportWorkbook(
        `${pr.number}-${project.code}.xlsx`,
        buildSinglePrSheets({
          project,
          pr,
          budget,
          approvals: detail?.approvals ?? [],
          closing: closed ?? null,
          closingSources: detail?.closing_sources ?? [],
          closingItems: detail?.closing_items ?? [],
        }),
      );
      toast.success('Detail PR berhasil diekspor ke Excel');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal mengekspor PR');
    }
  };

  const downloadPrPdf = async (pdfKind: 'pengajuan' | 'closing') => {
    setDownloadingPdf(pdfKind);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/prs/${encodeURIComponent(prId)}/pdf/${pdfKind}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.status === 401 || res.status === 403) {
        clearAuthToken();
        toast.error('Sesi berakhir, silakan masuk kembali');
        window.location.replace('/auth');
        return;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || 'Gagal mengunduh PDF');
      }
      const blob = await res.blob();
      const fallbackName =
        pdfKind === 'pengajuan'
          ? `${pr.number} - Project ${project.code}.pdf`
          : `PRP Closing ${pr.number} - Project - ${project.code}.pdf`;
      const fileName =
        parseContentDispositionFilename(res.headers.get('Content-Disposition')) || fallbackName;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success(`Berhasil mengunduh ${fileName}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal membuat PDF');
    } finally {
      setDownloadingPdf(null);
    }
  };

  return <div className="print-area">
    <Link to="/pr" className="no-print mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={15} />Semua pengajuan</Link>
    <PageHeading
      title={pr.title}
      subtitle={`${pr.number} · ${tanggal(pr.created_at)} · ${pr.requester}`}
      action={
        <div className="no-print flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <a href={waHref} target="_blank" rel="noopener noreferrer"><Share2 />Bagikan ke WA</a>
          </Button>
          <Button variant="outline" disabled={downloadingPdf !== null} onClick={() => { void downloadPrPdf('pengajuan'); }}>
            <FileText />
            {downloadingPdf === 'pengajuan' ? 'Menyiapkan PDF…' : 'PDF Pengajuan'}
          </Button>
          <span title={pr.status === 'Closed' ? undefined : 'Selesaikan closing dulu'}>
            <Button variant="outline" disabled={pr.status !== 'Closed' || downloadingPdf !== null} onClick={() => { void downloadPrPdf('closing'); }}>
              <FileCheck2 />
              {downloadingPdf === 'closing' ? 'Menggabungkan PDF…' : 'PDF Closing + Lampiran'}
            </Button>
          </span>
          <Button variant="outline" onClick={() => { void exportSinglePr(); }}><Download />Unduh Excel PR</Button>
          <Button variant="outline" onClick={() => window.print()}><Printer />Cetak</Button>
        </div>
      }
    />

    <ol className="mb-8 grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Alur persetujuan">
      {statusFlow.map((s, i) => { const done = stepIndex >= 0 && i <= stepIndex; return <li key={s} className={`rounded-md border px-3 py-2 text-sm ${done ? 'border-primary bg-primary/5 text-foreground' : 'text-muted-foreground'}`}><span className="flex items-center gap-1.5">{done && <Check size={14} className="text-primary" />}{s}</span></li>; })}
    </ol>
    {pr.status === 'Dibatalkan' && <p className="mb-6 rounded-md border px-4 py-3 text-sm text-muted-foreground">PR ini sudah dibatalkan dan tidak memotong saldo.</p>}
    {pr.status === 'Ditolak' && <p className="mb-6 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"><strong>Ditolak:</strong> {pr.reject_reason}</p>}

    {waitingProof && <p className="no-print mb-4 text-sm text-muted-foreground">Unggah bukti transfer untuk menandai PR ini sudah ditransfer. <button type="button" className="text-primary hover:underline" onClick={() => pick('bukti_transfer')}>Unggah sekarang</button></p>}
    {actions.length > 0 && <div className="no-print mb-8 flex flex-wrap gap-2">{actions.map((a) => a.to === 'Ditolak'
      ? <Button key={a.to} variant="outline" onClick={() => setRejecting(true)}>{a.label}</Button>
      : a.to === 'Closed'
      ? <Button key={a.to} onClick={openClosingDialog}>{a.label}</Button>
      : a.to === 'Dibatalkan'
      ? <Button key={a.to} variant="ghost" className="text-muted-foreground" disabled={advance.isPending} onClick={() => { if (window.confirm('Batalkan PR ini? Data tetap tersimpan sebagai arsip.')) advance.mutate({ to: 'Dibatalkan' }); }}>{a.label}</Button>
      : <Button key={a.to} disabled={advance.isPending} onClick={() => advance.mutate({ to: a.to })}>{a.label}</Button>)}</div>}

    <dl className="request-detail mb-8">
      <div><dt>Status</dt><dd><StatusBadge status={pr.status} /></dd></div>
      {pr.transaction_type && <div><dt>Tipe transaksi</dt><dd>{pr.transaction_type}</dd></div>}
      {pr.vendor_name && <div><dt>Vendor / penerima</dt><dd>{pr.vendor_name}</dd></div>}
      {(pr.bank_name || pr.bank_account) && <div><dt>Rekening tujuan</dt><dd>{[pr.bank_name, pr.bank_account].filter(Boolean).join(' · ')}</dd></div>}
      <div><dt>Pos anggaran</dt><dd>{uniqueBudgetLabels.length > 0 ? uniqueBudgetLabels.join(', ') : pr.budget_items ? `${pr.budget_items.group_name} — ${pr.budget_items.description}` : '—'}</dd></div>
      {closed && <div><dt>Closing</dt><dd>Belanja {rupiah(Number(closed.spent))} dari {rupiah(Number(closed.received))} · Sisa {rupiah(Number(closed.received) - Number(closed.spent))} · {settlementLabels[closed.settlement as Settlement] ?? closed.settlement}{closed.settlement_ref ? ` (${closed.settlement_ref})` : ''}{closed.carry_to_pr ? ` → ${closed.carry_to_pr}` : ''}</dd></div>}
      {closed?.director_overbudget_note && <div><dt>Catatan overbudget</dt><dd>{closed.director_overbudget_note}</dd></div>}
      {pr.status === 'Ditransfer' && <div><dt>Closing</dt><dd className="text-muted-foreground">Belum closing</dd></div>}
      {itemBudgetIds.length === 1 && budgetById.get(itemBudgetIds[0]!) && <div><dt>Sisa saldo pos</dt><dd>{rupiah(budgetById.get(itemBudgetIds[0]!)!.total - budgetById.get(itemBudgetIds[0]!)!.used)}</dd></div>}
    </dl>

    <div className="table-scroll mb-8"><table className="data-table"><thead><tr><th>Uraian</th><th>Jumlah</th><th>Harga satuan</th><th>Subtotal</th></tr></thead><tbody>
      {pr.pr_items.map((i) => {
        const b = i.budget_item_id ? budgetById.get(i.budget_item_id) : undefined;
        const posLabel = i.budget_group_name && i.budget_description ? `${i.budget_group_name} — ${i.budget_description}` : b ? `${b.group_name} — ${b.description}` : '';
        return <tr key={i.id}><td>{i.description}{posLabel && <div className="text-xs text-muted-foreground">{posLabel}</div>}</td><td>{Number(i.qty)} {i.unit}</td><td className="amount-cell">{rupiah(Number(i.price))}</td><td className="amount-cell">{rupiah(Number(i.qty) * Number(i.price))}</td></tr>;
      })}
      <tr><td colSpan={3}><strong>Total</strong></td><td className="amount-cell"><strong>{rupiah(pr.amount)}</strong></td></tr>
    </tbody></table></div>

    <div className="grid gap-8 md:grid-cols-2">
      <section><h2 className="mb-3 font-semibold">Riwayat</h2><ul className="space-y-2 text-sm">
        <li className="text-muted-foreground">{tanggal(pr.created_at)} · Diajukan oleh {pr.requester}</li>
        {detail?.approvals.map((a) => <li key={a.id} className="text-muted-foreground">{tanggal(a.created_at)} · <span className="text-foreground">{a.to_status}</span> oleh {a.actorName}{a.note ? ` — ${a.note}` : ''}</li>)}
      </ul></section>
      <section className="no-print"><h2 className="mb-3 font-semibold">Dokumen</h2>
        <div className="mb-3 flex flex-wrap gap-2">{(Object.keys(attachmentLabels) as AttachmentKind[]).map((k) => <Button key={k} variant="outline" size="sm" disabled={upload.isPending} onClick={() => pick(k)}><Paperclip />{attachmentLabels[k]}</Button>)}</div>
        <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" aria-label="Pilih file lampiran" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate({ file: f, kind }); e.target.value = ''; }} />
        {detail?.attachments.length ? <ul className="space-y-1 text-sm">{detail.attachments.map((a) => <li key={a.id}><span className="text-muted-foreground">{attachmentLabels[a.kind as AttachmentKind] ?? 'Lampiran'} · </span><button type="button" className="text-primary hover:underline" onClick={() => openFile(a.id)}>{a.file_name}</button></li>)}</ul> : <p className="text-sm text-muted-foreground">Belum ada dokumen.</p>}
      </section>
    </div>

    <section className="print-only mt-10" aria-label="Tanda tangan">
      <div className="grid grid-cols-4 gap-4 text-center text-sm">
        {([
          ['Custodian', { actorName: pr.requester, created_at: pr.created_at }],
          ['Finance', signer('Ditransfer')],
          ['Manager', signer('Dicek')],
          ['Direktur', directorClosedApproval ?? signer('Disetujui')],
        ] as const).map(([label, who]) => <div key={label}>
          <div>{label}</div><div className="h-20" /><div className="border-t pt-1 font-medium">{who?.actorName ?? '………………'}</div><div className="text-xs">{who ? `Tgl: ${tanggal(who.created_at)}` : 'Tgl: ………………'}</div>
        </div>)}
      </div>
      <p className="mt-6 text-xs">Dicetak dari aplikasi rapi · {pr.number}. Setelah ditandatangani, unggah scan sebagai &quot;Dokumen bertanda tangan&quot;.</p>
    </section>

    <Dialog open={closing} onOpenChange={setClosing}><DialogContent className="max-h-[90vh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-3xl">
      <DialogHeader><DialogTitle>Closing {pr.number}</DialogTitle><DialogDescription>Lengkapi pertanggungjawaban dana (PRP) sesuai bukti transaksi.</DialogDescription></DialogHeader>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!closeErr) close.mutate(); }}>
        <section className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Bagian A · Sumber Dana</h3><Button type="button" variant="outline" size="sm" onClick={() => setSources((cur) => [...cur, { source_date: new Date().toISOString().slice(0, 10), source_name: '', received_by: pr.requester, payment_slip_no: '', amount: '' }])}><Plus />Tambah sumber</Button></div>
          {sources.map((s, i) => <div key={i} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[8.5rem_minmax(0,1fr)_minmax(0,1fr)_8rem_8rem_auto]">
            <Input aria-label={`Tanggal sumber ${i + 1}`} type="date" value={s.source_date} onChange={(e) => updateSource(i, { source_date: e.target.value })} />
            <Input aria-label={`Sumber dana ${i + 1}`} placeholder="Sumber / top up / carryover" value={s.source_name} onChange={(e) => updateSource(i, { source_name: e.target.value })} />
            <Input aria-label={`Penerima dana ${i + 1}`} placeholder="Diterima oleh" value={s.received_by} onChange={(e) => updateSource(i, { received_by: e.target.value })} />
            <Input aria-label={`No slip transfer ${i + 1}`} placeholder="No. slip" value={s.payment_slip_no} onChange={(e) => updateSource(i, { payment_slip_no: e.target.value })} />
            <Input aria-label={`Nominal sumber ${i + 1}`} type="number" min="0" placeholder="Nominal" value={s.amount} onChange={(e) => updateSource(i, { amount: e.target.value })} />
            <Button type="button" variant="ghost" size="icon" aria-label={`Hapus sumber ${i + 1}`} disabled={sources.length === 1} onClick={() => setSources((cur) => cur.filter((_, idx) => idx !== i))}><Trash2 size={16} /></Button>
          </div>)}
          <div className="flex justify-between rounded-md bg-muted px-3 py-2 text-sm"><span>Total Sumber Dana (A)</span><strong>{rupiah(totalReceived)}</strong></div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Bagian B · Rincian Pengeluaran Nyata</h3><Button type="button" variant="outline" size="sm" onClick={() => setClosingItems((cur) => [...cur, { budget_item_id: cur.at(-1)?.budget_item_id ?? pr.budget_item_id ?? '', spend_date: new Date().toISOString().slice(0, 10), description: '', payment_to: pr.vendor_name ?? '', qty: '1', unit_price: '', remarks: '' }])}><Plus />Tambah item</Button></div>
          {closingItems.map((it, i) => {
            const sub = (Number(it.qty) || 0) * (Number(it.unit_price) || 0);
            return <div key={i} className="space-y-2 rounded-md border p-3">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Select value={it.budget_item_id} onValueChange={(v) => updateClosingItem(i, { budget_item_id: v })}>
                    <SelectTrigger aria-label={`Pos RAP closing ${i + 1}`}><SelectValue placeholder="Pilih pos RAP" /></SelectTrigger>
                    <SelectContent>{budget.map((b) => <SelectItem key={b.id} value={b.id}>{b.group_name} — {b.description}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <Input aria-label={`Tanggal pengeluaran ${i + 1}`} type="date" className="w-36" value={it.spend_date} onChange={(e) => updateClosingItem(i, { spend_date: e.target.value })} />
                <Button type="button" variant="ghost" size="icon" aria-label={`Hapus item closing ${i + 1}`} disabled={closingItems.length === 1} onClick={() => setClosingItems((cur) => cur.filter((_, idx) => idx !== i))}><Trash2 size={16} /></Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_4.5rem_7.5rem_7rem]">
                <Input aria-label={`Uraian pengeluaran ${i + 1}`} placeholder="Uraian pengeluaran" value={it.description} onChange={(e) => updateClosingItem(i, { description: e.target.value })} />
                <Input aria-label={`Dibayar ke ${i + 1}`} placeholder="Dibayar ke" value={it.payment_to} onChange={(e) => updateClosingItem(i, { payment_to: e.target.value })} />
                <Input aria-label={`Qty pengeluaran ${i + 1}`} type="number" min="0" step="any" value={it.qty} onChange={(e) => updateClosingItem(i, { qty: e.target.value })} />
                <Input aria-label={`Harga satuan pengeluaran ${i + 1}`} type="number" min="0" step="1" placeholder="Harga" value={it.unit_price} onChange={(e) => updateClosingItem(i, { unit_price: e.target.value })} />
                <div className="flex items-center justify-end text-sm font-medium">{rupiah(sub)}</div>
              </div>
            </div>;
          })}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm">
            <span>Total Pengeluaran (B): <strong>{rupiah(totalSpent)}</strong></span>
            <span>Sisa Saldo (A - B): <strong className={leftover < 0 ? 'text-destructive' : ''}>{rupiah(leftover)}</strong></span>
          </div>
          {overbudgetLines.length > 0 && <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p className="font-medium text-destructive">Saldo RAP menjadi negatif pada: {overbudgetLines.join(', ')}</p>
            {isDirectorOrAdmin && <label className="block space-y-1">Catatan persetujuan overbudget Direktur<Input maxLength={250} placeholder="Alasan persetujuan overbudget" value={directorNote} onChange={(e) => setDirectorNote(e.target.value)} /></label>}
          </div>}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Bagian C · Penyelesaian Sisa</h3>
          <fieldset className="space-y-1 text-sm"><legend className="sr-only">Penyelesaian sisa</legend>{(Object.keys(settlementLabels) as Settlement[]).map((k) => <label key={k} className="flex items-center gap-2"><input type="radio" name="settlement" checked={settlement === k} onChange={() => setSettlement(k)} />{settlementLabels[k]}</label>)}</fieldset>
          {settlement === 'dikembalikan' && (
            <div className="space-y-3 rounded-md border p-3 text-sm">
              <label className="block space-y-1 text-sm">
                Tanggal / ref pengembalian
                <Input maxLength={120} placeholder="Contoh: 2026-12-04 · TRF-001" value={ref} onChange={(e) => setRef(e.target.value)} />
              </label>
              {leftover > 0 && (
                <div className="space-y-1.5">
                  <label htmlFor="closing-refund-file" className="block text-sm font-medium">
                    Foto/PDF Bukti Pengembalian Dana <span className="text-destructive">*</span>
                  </label>
                  <Input
                    id="closing-refund-file"
                    type="file"
                    accept="image/*,application/pdf"
                    disabled={upload.isPending}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) upload.mutate({ file: f, kind: 'bukti_pengembalian' });
                      e.target.value = '';
                    }}
                  />
                  {upload.isPending && <p className="text-xs text-muted-foreground">Mengunggah bukti pengembalian…</p>}
                  {hasRefundProof ? (
                    <p className="text-xs text-primary">
                      Bukti terunggah: {refundAttachments.map((a) => a.file_name).join(', ')}
                    </p>
                  ) : (
                    <p className="text-xs text-destructive">Wajib unggah bukti transfer pengembalian dana.</p>
                  )}
                </div>
              )}
            </div>
          )}
          {settlement === 'dibawa' && <label className="block space-y-1 text-sm">Dibawa ke PR no.<Input maxLength={40} value={carryTo} onChange={(e) => setCarryTo(e.target.value)} /></label>}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Bagian D · Checklist Kelengkapan Dokumen</h3>
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <label className="flex items-center gap-2"><Checkbox checked={docChecklist.pr_signed} onCheckedChange={(v) => setDocChecklist((c) => ({ ...c, pr_signed: v === true }))} /><span>PR sudah ditandatangani</span></label>
            <label className="flex items-center gap-2"><Checkbox checked={docChecklist.bank_transfer_proof} onCheckedChange={(v) => setDocChecklist((c) => ({ ...c, bank_transfer_proof: v === true }))} /><span>Bukti transfer bank</span></label>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2"><Checkbox checked={docChecklist.receipts} onCheckedChange={(v) => setDocChecklist((c) => ({ ...c, receipts: v === true }))} /><span>Semua nota / invoice</span></label>
              <Input aria-label="Jumlah lembar nota" type="number" min="0" className="h-8 w-28" placeholder="Jml lembar" value={docChecklist.receipts_count} onChange={(e) => setDocChecklist((c) => ({ ...c, receipts_count: e.target.value }))} />
            </div>
            <label className="flex items-center gap-2"><Checkbox checked={docChecklist.refund_proof} onCheckedChange={(v) => setDocChecklist((c) => ({ ...c, refund_proof: v === true }))} /><span>Bukti pengembalian sisa</span></label>
            <label className="flex items-center gap-2"><Checkbox checked={docChecklist.no_receipt_statement} onCheckedChange={(v) => setDocChecklist((c) => ({ ...c, no_receipt_statement: v === true }))} /><span>Surat pernyataan pengeluaran tanpa nota</span></label>
          </div>
        </section>

        {closeErr && <p className="text-sm text-destructive">{closeErr}</p>}
        <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setClosing(false)}>Batal</Button><Button type="submit" disabled={!!closeErr || close.isPending || upload.isPending}>Simpan closing</Button></div>
      </form>
    </DialogContent></Dialog>

    <Dialog open={rejecting} onOpenChange={setRejecting}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
      <DialogHeader><DialogTitle>Tolak {pr.number}</DialogTitle><DialogDescription>Tuliskan alasan agar pengaju tahu apa yang perlu diperbaiki.</DialogDescription></DialogHeader>
      <Textarea aria-label="Alasan penolakan" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setRejecting(false)}>Batal</Button><Button variant="destructive" disabled={!reason.trim() || advance.isPending} onClick={() => advance.mutate({ to: 'Ditolak', note: reason.trim() })}>Tolak PR</Button></div>
    </DialogContent></Dialog>
  </div>;
}
