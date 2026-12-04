import { createFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Search, Wallet } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeading } from '@/components/app-shell';
import { ExportDialog } from '@/components/export-dialog';
import { useProject } from '@/components/project-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiFetch } from '@/lib/api';
import { buildWorkersReportSheets, exportWorkbook } from '@/lib/export-reports';
import { rupiah } from '@/lib/format';
import { useMe, workersQuery } from '@/lib/queries';

export const Route = createFileRoute('/_authenticated/pekerja')({
  head: () => ({ meta: [{ title: 'Pekerja proyek · rapi' }, { name: 'description', content: 'Pekerja per kloter, uang saku, transport, dan kasbon.' }] }),
  component: WorkersPage,
});

const kinds = { uang_saku: 'Uang saku', transport: 'Transport', kasbon: 'Kasbon' } as const;
type Kind = keyof typeof kinds;

function WorkersPage() {
  const { project } = useProject();
  const { data: me } = useMe();
  const isAdmin = !!me?.roles.includes('admin');
  const canPay = isAdmin || !!me?.roles.includes('keuangan');
  const { data: workers = [] } = useQuery({ ...workersQuery(project?.id ?? ''), enabled: !!project });
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [payFor, setPayFor] = useState<{ id: string; name: string } | null>(null);
  const [kind, setKind] = useState<Kind>('uang_saku');
  const run = useMutation({ mutationFn: async (fn: () => Promise<unknown>) => fn(), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['workers'] }); setAdding(false); setPayFor(null); toast.success('Tersimpan'); }, onError: (e) => toast.error(e.message) });

  const sum = (w: (typeof workers)[number], k: Kind) => w.worker_payments.filter((p) => p.kind === k).reduce((s, p) => s + Number(p.amount), 0);
  const filtered = workers.filter((w) => `${w.name} ${w.position} ${w.batch}`.toLowerCase().includes(query.toLowerCase()));
  const grandTotal = workers.reduce((s, w) => s + sum(w, 'uang_saku') + sum(w, 'transport'), 0);
  const kasbon = workers.reduce((s, w) => s + sum(w, 'kasbon'), 0);
  const batches = [...new Set(filtered.map((w) => w.batch || 'Tanpa kloter'))];

  return <>
    <PageHeading
      title="Pekerja proyek"
      subtitle="Tim per kloter dan pembayarannya."
      action={<div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setExportOpen(true)}><Download />Unduh Excel</Button>
        {isAdmin && <Button onClick={() => setAdding(true)}><Plus />Tambah pekerja</Button>}
      </div>}
    />
    <div className="work-packages"><div><div><span>Uang saku + transport</span><strong>{rupiah(grandTotal)}</strong></div></div><div><div><span>Kasbon berjalan</span><strong>{rupiah(kasbon)}</strong></div></div></div>
    <div className="section-title-row mb-5"><h2>{workers.length} pekerja</h2><div className="search-field"><Search size={17} /><Input aria-label="Cari pekerja" placeholder="Cari pekerja..." value={query} onChange={(e) => setQuery(e.target.value)} /></div></div>
    {batches.map((b) => <section key={b} className="mb-8"><h3 className="mb-3 text-sm font-semibold text-muted-foreground">Kloter {b}</h3>
      <div className="table-scroll"><table className="data-table workers-table"><thead><tr><th>Nama</th><th>Posisi</th><th>Uang saku</th><th>Transport</th><th>Kasbon</th>{canPay && <th><span className="sr-only">Catat</span></th>}</tr></thead><tbody>
        {filtered.filter((w) => (w.batch || 'Tanpa kloter') === b).map((w) => <tr key={w.id}><td><div className="flex items-center gap-3"><span className="worker-avatar">{w.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}</span><strong>{w.name}</strong></div></td><td>{w.position}</td><td className="amount-cell">{rupiah(sum(w, 'uang_saku'))}</td><td className="amount-cell">{rupiah(sum(w, 'transport'))}</td><td className="amount-cell">{rupiah(sum(w, 'kasbon'))}</td>
          {canPay && <td><Button variant="ghost" size="sm" onClick={() => setPayFor({ id: w.id, name: w.name })}><Wallet size={15} />Catat</Button></td>}</tr>)}
      </tbody></table></div></section>)}
    {filtered.length === 0 && <div className="empty-state">Pekerja tidak ditemukan.</div>}

    <Dialog open={adding} onOpenChange={setAdding}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
      <DialogHeader><DialogTitle>Tambah pekerja</DialogTitle><DialogDescription>{project?.code} · {project?.name}</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); run.mutate(async () => { await apiFetch('/api/workers', { method: 'POST', body: JSON.stringify({ project_id: project!.id, name: String(f.get('name')).trim(), position: String(f.get('position')).trim(), batch: String(f.get('batch')).trim() }) }); }); }}>
        <div className="space-y-2"><label htmlFor="name" className="text-sm font-medium">Nama</label><Input id="name" name="name" required /></div>
        <div className="grid grid-cols-2 gap-3"><div className="space-y-2"><label htmlFor="position" className="text-sm font-medium">Posisi</label><Input id="position" name="position" /></div><div className="space-y-2"><label htmlFor="batch" className="text-sm font-medium">Kloter</label><Input id="batch" name="batch" placeholder="Plered, Depok…" /></div></div>
        <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setAdding(false)}>Batal</Button><Button type="submit" disabled={run.isPending}>Simpan</Button></div>
      </form>
    </DialogContent></Dialog>

    <Dialog open={!!payFor} onOpenChange={(o) => !o && setPayFor(null)}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-sm">
      <DialogHeader><DialogTitle>Catat pembayaran</DialogTitle><DialogDescription>{payFor?.name}</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); run.mutate(async () => { await apiFetch(`/api/workers/${encodeURIComponent(payFor!.id)}/payments`, { method: 'POST', body: JSON.stringify({ kind, amount: Number(f.get('amount')), note: String(f.get('note') ?? '').trim() || null }) }); }); }}>
        <div className="space-y-2"><label id="kind-label" className="text-sm font-medium">Jenis</label><Select value={kind} onValueChange={(v) => setKind(v as Kind)}><SelectTrigger aria-labelledby="kind-label"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(kinds).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-2"><label htmlFor="amount" className="text-sm font-medium">Jumlah (Rp)</label><Input id="amount" name="amount" type="number" min="1" required /></div>
        <div className="space-y-2"><label htmlFor="note" className="text-sm font-medium">Catatan</label><Input id="note" name="note" /></div>
        <div className="flex justify-end gap-2"><Button type="submit" disabled={run.isPending}>Simpan</Button></div>
      </form>
    </DialogContent></Dialog>

    <ExportDialog
      open={exportOpen}
      onOpenChange={setExportOpen}
      title="Unduh Laporan Pekerja"
      description="Ekspor daftar pekerja per kloter beserta pembayaran Uang saku, Transport, dan Kasbon."
      filePrefix={`Pekerja-${project?.code ?? 'PROYEK'}`}
      onExport={(period, fileName) => exportWorkbook(fileName, buildWorkersReportSheets(workers, period))}
    />
  </>;
}
