import { createFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Download, FolderPlus, History, Lock, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { PageHeading } from '@/components/app-shell';
import { useProject } from '@/components/project-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { rupiah, tanggal } from '@/lib/format';
import { budgetQuery, budgetRevisionsQuery, useMe, type BudgetRow } from '@/lib/queries';
import { downloadWorkbook, readRapWorkbook } from '@/lib/rap-import';

export const Route = createFileRoute('/_authenticated/rap')({
  head: () => ({ meta: [{ title: 'Anggaran RAP · rapi' }, { name: 'description', content: 'Rincian anggaran per pos pekerjaan.' }] }),
  component: RapPage,
});

function Field({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return <div className="space-y-2"><label htmlFor={id} className="text-sm font-medium">{label}</label><Input id={id} name={id} {...props} /></div>;
}

function RapPage() {
  const { project, setProjectId } = useProject();
  const { data: me } = useMe();
  const isAdmin = !!me?.roles.includes('admin');
  const { data: budget = [] } = useQuery({ ...budgetQuery(project?.id ?? ''), enabled: !!project });
  const isLocked = !!project?.is_rap_locked;
  const { data: revisions = [] } = useQuery({ ...budgetRevisionsQuery(project?.id ?? ''), enabled: !!project && isLocked });
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<null | 'item' | 'project' | 'po' | 'revisions'>(null);
  const [editingItem, setEditingItem] = useState<BudgetRow | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['budget'] });
    queryClient.invalidateQueries({ queryKey: ['budget-revisions'] });
    queryClient.invalidateQueries({ queryKey: ['projects'] });
  };
  const run = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { refresh(); setDialog(null); setEditingItem(null); },
    onError: (e) => toast.error(e.message),
  });

  if (!project) return null;
  const groups = budget.reduce<Record<string, BudgetRow[]>>((acc, b) => ((acc[b.group_name] ??= []).push(b), acc), {});
  const total = budget.reduce((s, b) => s + b.total, 0);

  async function importFile(file: File) {
    const rows = await readRapWorkbook(file);
    if (!rows.length) { toast.error('Tidak ada baris RAP berharga yang terbaca dari file ini.'); return; }
    let reason = '';
    if (isLocked) {
      const promptReason = window.prompt('Baseline RAP sudah dikunci. Masukkan alasan revisi impor Excel:');
      if (!promptReason || !promptReason.trim()) return;
      reason = promptReason.trim();
    }
    const start = budget.length;
    run.mutate(async () => {
      await apiFetch('/api/budget', {
        method: 'POST',
        body: JSON.stringify({
          project_id: project!.id,
          ...(reason ? { reason } : {}),
          items: rows.map((r, i) => ({ ...r, sort: start + i + 1 })),
        }),
      });
      toast.success(`${rows.length} baris RAP ditambahkan`);
    });
  }

  function lockRapBaseline() {
    if (!window.confirm(`Kunci baseline RAP sebesar ${rupiah(total)}? Setelah dikunci, setiap perubahan pos RAP wajib menyertakan alasan revisi.`)) return;
    run.mutate(async () => {
      await apiFetch(`/api/projects/${encodeURIComponent(project!.id)}/lock-rap`, { method: 'POST' });
      toast.success('Baseline RAP berhasil dikunci');
    });
  }

  const exportXlsx = () => downloadWorkbook(`RAP-${project.code}.xlsx`, [{ name: 'RAP', rows: budget.map((b) => ({ Kelompok: b.group_name, Uraian: b.description, Volume: Number(b.volume), Satuan: b.unit, 'Harga satuan': Number(b.unit_price), Total: b.total, Terpakai: b.used, Sisa: b.total - b.used })) }]);

  return <>
    <PageHeading title="Anggaran RAP" subtitle="Rencana biaya untuk setiap bagian pekerjaan." action={<div className="flex flex-wrap gap-2">
      <Button variant="outline" size="icon" aria-label="Unduh Excel" title="Unduh Excel" onClick={exportXlsx}><Download size={16} /></Button>
      {isLocked && <Button variant="outline" onClick={() => setDialog('revisions')}><History size={16} />Riwayat revisi</Button>}
      {isAdmin && !isLocked && budget.length > 0 && <Button variant="outline" onClick={lockRapBaseline}><Lock size={16} />Kunci Baseline RAP</Button>}
      {isAdmin && <><Button variant="outline" onClick={() => fileRef.current?.click()}><Upload />Impor Excel</Button><Button onClick={() => setDialog('item')}><Plus />Tambah pos</Button></>}
    </div>} />
    <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" aria-label="Pilih file Excel RAP" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />

    <div className="work-packages">
      <div><div><span>Total RAP {isLocked && `· Baseline terkunci (${rupiah(Number(project.baseline_rap_total ?? 0))})`}</span><strong>{rupiah(total)}</strong></div></div>
      <div><div><span>Nilai PO {isAdmin && <button type="button" className="ml-1 text-primary hover:underline" onClick={() => setDialog('po')}>ubah</button>}</span><strong>{Number(project.po_value) > 0 ? rupiah(Number(project.po_value)) : '—'}</strong></div></div>
    </div>

    <div className="section-title-row mb-5"><h2>Rincian per kelompok</h2>{isAdmin && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setDialog('project')}><FolderPlus />Proyek baru</Button>}</div>
    <div className="category-list">{Object.entries(groups).map(([name, rows], index) => {
      const gTotal = rows.reduce((s, r) => s + r.total, 0); const gUsed = rows.reduce((s, r) => s + r.used, 0);
      return <details key={name} className="category-row"><summary><span className="category-number">{String(index + 1).padStart(2, '0')}</span><div className="category-name"><strong>{name}</strong><span>{rupiah(gUsed)} terpakai · sisa {rupiah(gTotal - gUsed)}</span></div><div className="category-budget"><strong>{rupiah(gTotal)}</strong><span>Anggaran</span></div><ChevronDown size={17} className="category-chevron" /></summary>
        <div className="category-expanded"><div className="table-scroll"><table className="data-table"><thead><tr><th>Uraian</th><th>Volume</th><th>Harga satuan</th><th>Total</th><th>Sisa</th>{isAdmin && <th><span className="sr-only">Aksi</span></th>}</tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td>{r.description}</td><td>{Number(r.volume)} {r.unit}</td><td className="amount-cell">{rupiah(Number(r.unit_price))}</td><td className="amount-cell">{rupiah(r.total)}</td><td className="amount-cell text-primary">{rupiah(r.total - r.used)}</td>
            {isAdmin && <td className="whitespace-nowrap text-right">
              <Button variant="ghost" size="icon" aria-label={`Ubah ${r.description}`} onClick={() => setEditingItem(r)}><Pencil size={15} /></Button>
              <Button variant="ghost" size="icon" aria-label={`Hapus ${r.description}`} onClick={() => {
                let reason = '';
                if (isLocked) {
                  const promptReason = window.prompt(`Baseline RAP terkunci. Masukkan alasan penghapusan pos "${r.description}":`);
                  if (!promptReason || !promptReason.trim()) return;
                  reason = promptReason.trim();
                } else if (!confirm(`Hapus pos "${r.description}"?`)) {
                  return;
                }
                run.mutate(async () => {
                  await apiFetch(`/api/budget/${encodeURIComponent(r.id)}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`, { method: 'DELETE' });
                });
              }}><Trash2 size={15} /></Button>
            </td>}</tr>)}
        </tbody></table></div></div></details>;
    })}</div>
    {budget.length === 0 && <div className="empty-state">Belum ada pos anggaran. {isAdmin && 'Tambah pos atau impor dari Excel.'}</div>}

    <Dialog open={dialog === 'item'} onOpenChange={(o) => !o && setDialog(null)}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
      <DialogHeader><DialogTitle>Tambah pos anggaran</DialogTitle><DialogDescription>{project.code} · {project.name}</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); run.mutate(async () => { await apiFetch('/api/budget', { method: 'POST', body: JSON.stringify({ project_id: project.id, group_name: String(f.get('group')).trim(), description: String(f.get('desc')).trim(), volume: Number(f.get('volume')) || 1, unit: String(f.get('unit')).trim() || 'LS', unit_price: Number(f.get('price')) || 0, sort: budget.length + 1, ...(isLocked ? { reason: String(f.get('reason') ?? '').trim() } : {}) }) }); }); }}>
        <Field id="group" label="Kelompok" placeholder="Contoh: Persiapan" required list="groups" /><datalist id="groups">{Object.keys(groups).map((g) => <option key={g} value={g} />)}</datalist>
        <Field id="desc" label="Uraian" required />
        <div className="grid grid-cols-3 gap-3"><Field id="volume" label="Volume" type="number" step="any" defaultValue="1" /><Field id="unit" label="Satuan" defaultValue="LS" /><Field id="price" label="Harga satuan" type="number" min="0" required /></div>
        {isLocked && <Field id="reason" label="Alasan Revisi" placeholder="Wajib diisi karena baseline RAP terkunci" required maxLength={250} />}
        <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setDialog(null)}>Batal</Button><Button type="submit" disabled={run.isPending}>Simpan</Button></div>
      </form>
    </DialogContent></Dialog>

    <Dialog open={!!editingItem} onOpenChange={(o) => !o && setEditingItem(null)}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
      <DialogHeader><DialogTitle>Ubah pos anggaran</DialogTitle><DialogDescription>{editingItem?.group_name} · {editingItem?.description}</DialogDescription></DialogHeader>
      {editingItem && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); run.mutate(async () => { await apiFetch(`/api/budget/${encodeURIComponent(editingItem.id)}`, { method: 'PATCH', body: JSON.stringify({ group_name: String(f.get('group')).trim(), description: String(f.get('desc')).trim(), volume: Number(f.get('volume')) || 1, unit: String(f.get('unit')).trim() || 'LS', unit_price: Number(f.get('price')) || 0, ...(isLocked ? { reason: String(f.get('reason') ?? '').trim() } : {}) }) }); }); }}>
        <Field id="group" label="Kelompok" defaultValue={editingItem.group_name} required list="groups" />
        <Field id="desc" label="Uraian" defaultValue={editingItem.description} required />
        <div className="grid grid-cols-3 gap-3"><Field id="volume" label="Volume" type="number" step="any" defaultValue={String(editingItem.volume)} /><Field id="unit" label="Satuan" defaultValue={editingItem.unit} /><Field id="price" label="Harga satuan" type="number" min="0" defaultValue={String(editingItem.unit_price)} required /></div>
        {isLocked && <Field id="reason" label="Alasan Revisi" placeholder="Wajib diisi karena baseline RAP terkunci" required maxLength={250} />}
        <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setEditingItem(null)}>Batal</Button><Button type="submit" disabled={run.isPending}>Simpan</Button></div>
      </form>}
    </DialogContent></Dialog>

    <Dialog open={dialog === 'revisions'} onOpenChange={(o) => !o && setDialog(null)}><DialogContent className="max-h-[85vh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>Riwayat Revisi RAP</DialogTitle><DialogDescription>Baseline awal: {rupiah(Number(project.baseline_rap_total ?? 0))}</DialogDescription></DialogHeader>
      {revisions.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">Belum ada revisi setelah baseline dikunci.</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Tanggal</th><th>Pos RAP</th><th>Sebelum</th><th>Sesudah</th><th>Alasan</th><th>Oleh</th></tr></thead>
            <tbody>
              {revisions.map((rev) => (
                <tr key={rev.id}>
                  <td>{tanggal(rev.created_at)}</td>
                  <td>{rev.item_description ? `${rev.group_name} — ${rev.item_description}` : 'Pos dihapus'}</td>
                  <td className="amount-cell">{rupiah(rev.old_total)}</td>
                  <td className="amount-cell">{rupiah(rev.new_total)}</td>
                  <td>{rev.reason}</td>
                  <td className="text-muted-foreground">{rev.approved_by_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DialogContent></Dialog>

    <Dialog open={dialog === 'po'} onOpenChange={(o) => !o && setDialog(null)}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-sm">
      <DialogHeader><DialogTitle>Nilai PO</DialogTitle><DialogDescription>Dipakai untuk menghitung perkiraan laba.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const v = Number(new FormData(e.currentTarget).get('po')) || 0; run.mutate(async () => { await apiFetch(`/api/projects/${encodeURIComponent(project.id)}`, { method: 'PATCH', body: JSON.stringify({ po_value: v }) }); }); }}>
        <Field id="po" label="Nilai PO (Rp)" type="number" min="0" defaultValue={String(Number(project.po_value) || '')} required />
        <div className="flex justify-end gap-2"><Button type="submit" disabled={run.isPending}>Simpan</Button></div>
      </form>
    </DialogContent></Dialog>

    <Dialog open={dialog === 'project'} onOpenChange={(o) => !o && setDialog(null)}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
      <DialogHeader><DialogTitle>Proyek baru</DialogTitle><DialogDescription>Proyek baru dimulai dengan RAP kosong.</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); run.mutate(async () => { const p = await apiFetch<{ id: string }>('/api/projects', { method: 'POST', body: JSON.stringify({ code: String(f.get('code')).trim(), name: String(f.get('name')).trim(), client: String(f.get('client')).trim(), description: String(f.get('description')).trim() }) }); if (p) setProjectId(p.id); }); }}>
        <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3"><Field id="code" label="Kode" required maxLength={10} /><Field id="name" label="Nama pekerjaan" required /></div>
        <Field id="client" label="Klien / lokasi" /><Field id="description" label="Keterangan" />
        <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setDialog(null)}>Batal</Button><Button type="submit" disabled={run.isPending}>Buat proyek</Button></div>
      </form>
    </DialogContent></Dialog>
  </>;
}
