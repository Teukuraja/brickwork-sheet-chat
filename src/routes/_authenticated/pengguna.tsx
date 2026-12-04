import { createFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeading } from '@/components/app-shell';
import { Checkbox } from '@/components/ui/checkbox';
import { apiFetch } from '@/lib/api';
import { roleLabels, type AppRole } from '@/lib/pr-rules';
import { useMe, usersQuery } from '@/lib/queries';

export const Route = createFileRoute('/_authenticated/pengguna')({
  head: () => ({ meta: [{ title: 'Pengguna · rapi' }, { name: 'description', content: 'Atur peran pengguna.' }] }),
  component: UsersPage,
});

const roles = Object.keys(roleLabels) as AppRole[];

function UsersPage() {
  const { data: me } = useMe();
  const { data: users = [] } = useQuery({ ...usersQuery, enabled: !!me?.roles.includes('admin') });
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async ({ userId, role, on }: { userId: string; role: AppRole; on: boolean }) => {
      if (on) {
        await apiFetch(`/api/users/${encodeURIComponent(userId)}/roles`, {
          method: 'POST',
          body: JSON.stringify({ role }),
        });
      } else {
        await apiFetch(`/api/users/${encodeURIComponent(userId)}/roles/${encodeURIComponent(role)}`, {
          method: 'DELETE',
        });
      }
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['users'] }); queryClient.invalidateQueries({ queryKey: ['me'] }); },
    onError: (e) => toast.error(e.message),
  });
  if (me && !me.roles.includes('admin')) return <div className="empty-state">Halaman ini hanya untuk Admin.</div>;
  return <>
    <PageHeading title="Pengguna" subtitle="Orang baru mendaftar sendiri lewat halaman masuk, lalu Admin memberi perannya di sini." />
    <div className="table-scroll"><table className="data-table"><thead><tr><th>Nama</th>{roles.map((r) => <th key={r}>{roleLabels[r]}</th>)}</tr></thead><tbody>
      {users.map((u) => <tr key={u.id}><td><strong>{u.full_name || '—'}</strong><div className="text-xs text-muted-foreground">{u.email}</div></td>
        {roles.map((r) => <td key={r}><Checkbox aria-label={`${roleLabels[r]} untuk ${u.full_name || u.email}`} checked={u.roles.includes(r)} disabled={toggle.isPending || (u.id === me?.id && r === 'admin')} onCheckedChange={(v) => toggle.mutate({ userId: u.id, role: r, on: v === true })} /></td>)}</tr>)}
    </tbody></table></div>
  </>;
}
