import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Pencil, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { PageHeading } from '@/components/app-shell';
import { useProject } from '@/components/project-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api';
import { rupiah, tanggal } from '@/lib/format';
import { useMe } from '@/lib/queries';

export const Route = createFileRoute('/_authenticated/proyek')({
  head: () => ({ meta: [{ title: 'Kelola proyek · rapi' }, { name: 'description', content: 'Tambah, ubah dan tutup proyek.' }] }),
  component: ProjectsPage,
});

type Editing = { id?: string; code: string; name: string; client: string; description: string; po_value: number; start_date: string | null; end_date: string | null } | null;
const blank: NonNullable<Editing> = { code: '', name: '', client: '', description: '', po_value: 0, start_date: null, end_date: null };

function ProjectsPage() {
  const { data: me } = useMe();
  const { projects, setProjectId } = useProject();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Editing>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['projects'] });
  const save = useMutation({
    mutationFn: async (p: NonNullable<Editing>) => {
      const row = { code: p.code.trim(), name: p.name.trim(), client: p.client.trim(), description: p.description.trim(), po_value: p.po_value, start_date: p.start_date || null, end_date: p.end_date || null };
      const data = await apiFetch<{ id: string }>(p.id ? `/api/projects/${encodeURIComponent(p.id)}` : '/api/projects', {
        method: p.id ? 'PATCH' : 'POST',
        body: JSON.stringify(row),
      });
      return data.id;
    },
    onSuccess: (id, p) => { toast.success(p.id ? 'Proyek diperbarui' : 'Proyek ditambahkan'); if (!p.id) setProjectId(id); setEditing(null); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'aktif' | 'ditutup' }) => {
      await apiFetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
    },
    onSuccess: (_, v) => { toast.success(v.status === 'ditutup' ? 'Proyek ditutup' : 'Proyek dibuka lagi'); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  if (me && !me.roles.includes('admin')) return <div className="empty-state">Halaman ini hanya untuk Admin.</div>;
  function submit(e: FormEvent) { e.preventDefault(); if (editing) save.mutate(editing); }
  const set = (patch: Partial<NonNullable<Editing>>) => setEditing((cur) => (cur ? { ...cur, ...patch } : cur));

  return <>
    <PageHeading title="Kelola proyek" subtitle="Proyek yang ditutup tetap bisa dilihat, tapi tidak menerima PR baru." action={<Button className="h-10 px-4" onClick={() => setEditing(blank)}><Plus />Proyek baru</Button>} />
    <div className="table-scroll"><table className="data-table"><thead><tr><th>Proyek</th><th>Klien</th><th>Nilai PO</th><th>Ringkasan RAP</th><th>Periode</th><th>Status</th><th /></tr></thead><tbody>
      {projects.map((p) => <tr key={p.id}>
        <td><strong>{p.code}</strong><div className="text-xs text-muted-foreground">{p.name}</div></td>
        <td>{p.client || '—'}</td>
        <td className="amount-cell">{rupiah(Number(p.po_value))}</td>
        <td className="text-sm">
          <div>Total RAP <strong>{rupiah(Number(p.total_rap ?? 0))}</strong></div>
          <div className="text-xs text-muted-foreground">Terpakai {rupiah(Number(p.total_used ?? 0))} · Sisa {rupiah(Number(p.remaining_rap ?? 0))}</div>
          <div className="text-xs text-muted-foreground">{Number(p.unclosed_pr_count ?? 0)} PR belum closing</div>
        </td>
        <td className="text-sm">{p.start_date ? tanggal(p.start_date) : '—'}{p.end_date ? ` – ${tanggal(p.end_date)}` : ''}</td>
        <td>{p.status === 'ditutup' ? <span className="text-muted-foreground">Ditutup</span> : <span className="text-primary">Aktif</span>}</td>
        <td className="whitespace-nowrap text-right">
          <div className="inline-flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => { setProjectId(p.id); navigate({ to: '/' }); }}><ArrowUpRight size={14} />Buka proyek</Button>
            <Button variant="ghost" size="icon" aria-label={`Ubah ${p.code}`} onClick={() => setEditing({ id: p.id, code: p.code, name: p.name, client: p.client, description: p.description, po_value: Number(p.po_value), start_date: p.start_date, end_date: p.end_date })}><Pencil size={15} /></Button>
            <Button variant="ghost" size="sm" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: p.id, status: p.status === 'ditutup' ? 'aktif' : 'ditutup' })}>{p.status === 'ditutup' ? 'Buka lagi' : 'Tutup'}</Button>
          </div>
        </td>
      </tr>)}
    </tbody></table></div>

    <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}><DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
      <DialogHeader><DialogTitle>{editing?.id ? 'Ubah proyek' : 'Proyek baru'}</DialogTitle><DialogDescription>Isi data utama proyek. RAP bisa diimpor dari Excel di halaman Anggaran RAP.</DialogDescription></DialogHeader>
      {editing && <form className="space-y-3" onSubmit={submit}>
        <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3">
          <label className="space-y-1 text-sm">Kode<Input required maxLength={20} value={editing.code} onChange={(e) => set({ code: e.target.value })} /></label>
          <label className="space-y-1 text-sm">Nama proyek<Input required maxLength={120} value={editing.name} onChange={(e) => set({ name: e.target.value })} /></label>
        </div>
        <label className="block space-y-1 text-sm">Klien<Input maxLength={120} value={editing.client} onChange={(e) => set({ client: e.target.value })} /></label>
        <label className="block space-y-1 text-sm">Keterangan<Input maxLength={200} value={editing.description} onChange={(e) => set({ description: e.target.value })} /></label>
        <label className="block space-y-1 text-sm">Nilai PO (Rp)<Input type="number" min={0} value={editing.po_value || ''} onChange={(e) => set({ po_value: Number(e.target.value) || 0 })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-sm">Mulai<Input type="date" value={editing.start_date ?? ''} onChange={(e) => set({ start_date: e.target.value || null })} /></label>
          <label className="space-y-1 text-sm">Selesai<Input type="date" value={editing.end_date ?? ''} onChange={(e) => set({ end_date: e.target.value || null })} /></label>
        </div>
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="outline" onClick={() => setEditing(null)}>Batal</Button><Button type="submit" disabled={save.isPending}>Simpan</Button></div>
      </form>}
    </DialogContent></Dialog>
  </>;
}
