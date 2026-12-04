import { createFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Download } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { activityQuery, fetchArchive, useMe } from '@/lib/queries';
import { downloadWorkbook } from '@/lib/rap-import';

export const Route = createFileRoute('/_authenticated/arsip')({
  head: () => ({ meta: [{ title: 'Arsip & aktivitas · rapi' }, { name: 'description', content: 'Unduh arsip lengkap dan lihat catatan perubahan.' }] }),
  component: ArchivePage,
});

const tableLabels: Record<string, string> = { projects: 'Proyek', budget_items: 'Pos RAP', purchase_requests: 'PR', workers: 'Pekerja', worker_payments: 'Pembayaran' };
const actionLabels: Record<string, string> = { INSERT: 'menambah', UPDATE: 'mengubah', DELETE: 'menghapus' };
const waktu = (iso: string) => new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

function describe(data: Record<string, unknown>) {
  const pick = ['number', 'code', 'title', 'name', 'description', 'status'].map((k) => data[k]).filter((v) => typeof v === 'string' && v);
  return pick.slice(0, 2).join(' · ');
}

function ArchivePage() {
  const { data: me } = useMe();
  const isAdmin = !!me?.roles.includes('admin');
  const queryClient = useQueryClient();
  const { data: activity = [] } = useQuery({ ...activityQuery, enabled: isAdmin });
  const download = useMutation({
    mutationFn: async () => {
      const sheets = await fetchArchive();
      await downloadWorkbook(`arsip-rapi-${new Date().toISOString().slice(0, 10)}.xlsx`, sheets);
    },
    onSuccess: () => toast.success('Arsip diunduh. Simpan juga di Google Drive perusahaan.'),
    onError: (e) => toast.error(e.message),
  });
  const monthlyBackup = useMutation({
    mutationFn: async () =>
      apiFetch<{ ok: boolean; month: string; fileName: string }>('/api/archive/backup-monthly', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (res) => {
      toast.success(`Backup bulanan berhasil diunggah: ${res.fileName}`);
      queryClient.invalidateQueries({ queryKey: ['activity'] });
    },
    onError: (e) => toast.error(e.message),
  });
  if (me && !isAdmin) return <div className="empty-state">Halaman ini hanya untuk Admin.</div>;
  return <>
    <PageHeading
      title="Arsip & aktivitas"
      subtitle="Data dicadangkan otomatis setiap hari. Unduh arsip mingguan sebagai salinan milik perusahaan."
      action={<div className="flex flex-wrap gap-2">
        <Button variant="outline" className="h-10 px-4" disabled={monthlyBackup.isPending} onClick={() => monthlyBackup.mutate()}>
          <CalendarCheck />
          {monthlyBackup.isPending ? 'Mengunggah…' : 'Backup Bulanan'}
        </Button>
        <Button className="h-10 px-4" disabled={download.isPending} onClick={() => download.mutate()}>
          <Download />
          {download.isPending ? 'Menyiapkan…' : 'Unduh arsip lengkap'}
        </Button>
      </div>}
    />
    <h2 className="mb-3 font-semibold">Aktivitas terbaru</h2>
    {activity.length === 0 ? <div className="empty-state">Belum ada aktivitas.</div> : <ul className="divide-y rounded-md border text-sm">
      {activity.map((a) => <li key={a.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-4 py-2.5">
        <span className="min-w-0 truncate"><strong>{a.actorName}</strong> {actionLabels[a.action] ?? a.action} {tableLabels[a.table_name] ?? a.table_name}<span className="text-muted-foreground"> {describe(a.data)}</span></span>
        <span className="shrink-0 text-muted-foreground">{waktu(a.created_at)}</span>
      </li>)}
    </ul>}
  </>;
}
