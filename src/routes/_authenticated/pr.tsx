import { createFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Download, Pencil, Plus, Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { PageHeading } from '@/components/app-shell';
import { NewRequestButton } from '@/components/new-request';
import { useProject } from '@/components/project-provider';
import { RequestTable } from '@/components/request-table';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiFetch } from '@/lib/api';
import { buildPrListSheets, exportWorkbook, toJakartaDateKey } from '@/lib/export-reports';
import { isOpen } from '@/lib/pr-rules';
import { budgetQuery, prsQuery, useMe, vendorsQuery, type VendorRow } from '@/lib/queries';

const tabs = ['Semua', 'Proses', 'Disetujui', 'Belum closing', 'Sudah closing', 'Ditolak', 'Dibatalkan'] as const;

export const Route = createFileRoute('/_authenticated/pr')({
  validateSearch: (search: Record<string, unknown>): { status?: string } => (typeof search['status'] === 'string' ? { status: search['status'] } : {}),
  head: () => ({ meta: [{ title: 'Pengajuan PR · rapi' }, { name: 'description', content: 'Daftar pengajuan PR dan status persetujuannya.' }] }),
  component: PrPage,
});

type VendorForm = {
  id?: string;
  name: string;
  bank_name: string;
  bank_account: string;
  account_holder: string;
  category: string;
  notes: string;
};

const blankVendor: VendorForm = {
  name: '',
  bank_name: '',
  bank_account: '',
  account_holder: '',
  category: '',
  notes: '',
};

function PrPage() {
  const { project } = useProject();
  const { data: me } = useMe();
  const { data: prs = [] } = useQuery({ ...prsQuery(project?.id ?? ''), enabled: !!project });
  const { data: budget = [] } = useQuery({ ...budgetQuery(project?.id ?? ''), enabled: !!project });
  const canManageVendors = !!me?.roles.some((r) => r === 'admin' || r === 'keuangan');
  const { data: vendors = [] } = useQuery({ ...vendorsQuery, enabled: canManageVendors });
  const queryClient = useQueryClient();
  const { status: s } = Route.useSearch();
  const status = tabs.find((t) => t === s) ?? 'Semua';
  const navigate = Route.useNavigate();
  const [query, setQuery] = useState('');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [vendorDialogOpen, setVendorDialogOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<VendorForm | null>(null);

  const saveVendor = useMutation({
    mutationFn: async (v: VendorForm) => {
      const payload = {
        name: v.name.trim(),
        bank_name: v.bank_name.trim(),
        bank_account: v.bank_account.trim(),
        account_holder: v.account_holder.trim(),
        category: v.category.trim(),
        notes: v.notes.trim(),
      };
      await apiFetch(v.id ? `/api/vendors/${encodeURIComponent(v.id)}` : '/api/vendors', {
        method: v.id ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (_, v) => {
      toast.success(v.id ? 'Vendor diperbarui' : 'Vendor ditambahkan');
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      setEditingVendor(null);
    },
    onError: (e) => toast.error(e.message),
  });

  const currentMonth = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
  const monthOptions = [
    ...new Set([
      currentMonth,
      ...prs.map((p) => toJakartaDateKey(p.created_at).slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)),
    ]),
  ].sort((a, b) => b.localeCompare(a));
  const formatMonthOption = (ym: string) => {
    const [y, m] = ym.split('-');
    const names = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    return `${names[Math.max(0, Number(m) - 1)] ?? m} ${y}`;
  };

  const match = (st: string, t: string) => t === 'Semua' || (t === 'Proses' ? isOpen(st as never) : t === 'Belum closing' ? st === 'Ditransfer' : t === 'Sudah closing' ? st === 'Closed' : st === t);
  const matchesMonth = (createdAt: string) => monthFilter === 'all' || toJakartaDateKey(createdAt).slice(0, 7) === monthFilter;
  const filtered = prs.filter((p) => match(p.status, status) && matchesMonth(p.created_at) && `${p.title} ${p.number} ${p.requester}`.toLowerCase().includes(query.toLowerCase()));
  const exportXlsx = async () => {
    const suffix = monthFilter === 'all' ? 'Semua' : monthFilter;
    const fileName = `PR-${project?.code ?? 'PROYEK'}-${suffix}.xlsx`;
    try {
      await exportWorkbook(fileName, buildPrListSheets(filtered, budget));
      toast.success(`Berhasil mengunduh ${fileName}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gagal membuat file Excel');
    }
  };

  function startEditVendor(v: VendorRow) {
    setEditingVendor({
      id: v.id,
      name: v.name,
      bank_name: v.bank_name,
      bank_account: v.bank_account,
      account_holder: v.account_holder,
      category: v.category,
      notes: v.notes,
    });
  }

  function submitVendor(e: FormEvent) {
    e.preventDefault();
    if (editingVendor) saveVendor.mutate(editingVendor);
  }

  return <>
    <PageHeading
      title="Pengajuan PR"
      subtitle="Kebutuhan proyek, tercatat dan terpantau."
      action={<div className="flex flex-wrap gap-2">
        {canManageVendors && <Button variant="outline" onClick={() => setVendorDialogOpen(true)}><Building2 size={16} />Master vendor</Button>}
        <NewRequestButton />
      </div>}
    />
    <div className="request-toolbar">
      <div className="filter-tabs" role="group" aria-label="Filter status">{tabs.map((t) => <Button variant="ghost" key={t} aria-pressed={status === t} className={status === t ? 'filter-active' : ''} onClick={() => navigate({ search: t === 'Semua' ? {} : { status: t } })}>{t}<span>{prs.filter((p) => match(p.status, t) && matchesMonth(p.created_at)).length}</span></Button>)}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={monthFilter} onValueChange={setMonthFilter}>
          <SelectTrigger className="w-[160px]" aria-label="Filter bulan">
            <SelectValue placeholder="Semua bulan" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua bulan</SelectItem>
            {monthOptions.map((ym) => <SelectItem key={ym} value={ym}>{formatMonthOption(ym)}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="search-field"><Search size={17} /><Input aria-label="Cari pengajuan" placeholder="Cari pengajuan..." value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <Button variant="outline" size="icon" aria-label="Unduh Excel" title="Unduh Excel" onClick={() => { void exportXlsx(); }}><Download size={16} /></Button>
      </div>
    </div>
    <RequestTable requests={filtered} />

    <Dialog open={vendorDialogOpen} onOpenChange={(o) => { setVendorDialogOpen(o); if (!o) setEditingVendor(null); }}>
      <DialogContent className="max-h-[90vh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Master Vendor &amp; Rekening</DialogTitle>
          <DialogDescription>Daftar vendor dan rekening tersimpan untuk pengisian otomatis saat membuat PR.</DialogDescription>
        </DialogHeader>
        {!editingVendor ? (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setEditingVendor({ ...blankVendor })}><Plus />Tambah vendor</Button>
            </div>
            {vendors.length === 0 ? (
              <div className="empty-state">Belum ada vendor tersimpan.</div>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead><tr><th>Vendor</th><th>Bank &amp; Rekening</th><th>Kategori</th><th /></tr></thead>
                  <tbody>
                    {vendors.map((v) => (
                      <tr key={v.id}>
                        <td><strong>{v.name}</strong>{v.account_holder && <div className="text-xs text-muted-foreground">a.n. {v.account_holder}</div>}</td>
                        <td>{[v.bank_name, v.bank_account].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="text-muted-foreground">{v.category || '—'}</td>
                        <td className="text-right"><Button variant="ghost" size="icon" aria-label={`Ubah ${v.name}`} onClick={() => startEditVendor(v)}><Pencil size={15} /></Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <form className="space-y-3" onSubmit={submitVendor}>
            <label className="block space-y-1 text-sm">Nama vendor<Input required maxLength={120} value={editingVendor.name} onChange={(e) => setEditingVendor((c) => c ? { ...c, name: e.target.value } : c)} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-sm">Nama bank<Input maxLength={80} value={editingVendor.bank_name} onChange={(e) => setEditingVendor((c) => c ? { ...c, bank_name: e.target.value } : c)} /></label>
              <label className="space-y-1 text-sm">No. rekening<Input maxLength={60} value={editingVendor.bank_account} onChange={(e) => setEditingVendor((c) => c ? { ...c, bank_account: e.target.value } : c)} /></label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-sm">Atas nama rekening<Input maxLength={120} value={editingVendor.account_holder} onChange={(e) => setEditingVendor((c) => c ? { ...c, account_holder: e.target.value } : c)} /></label>
              <label className="space-y-1 text-sm">Kategori<Input maxLength={80} placeholder="Material, Jasa, Alat..." value={editingVendor.category} onChange={(e) => setEditingVendor((c) => c ? { ...c, category: e.target.value } : c)} /></label>
            </div>
            <label className="block space-y-1 text-sm">Catatan<Input maxLength={200} value={editingVendor.notes} onChange={(e) => setEditingVendor((c) => c ? { ...c, notes: e.target.value } : c)} /></label>
            <div className="flex justify-end gap-2 border-t pt-3">
              <Button type="button" variant="outline" onClick={() => setEditingVendor(null)}>Batal</Button>
              <Button type="submit" disabled={saveVendor.isPending}>Simpan</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  </>;
}
