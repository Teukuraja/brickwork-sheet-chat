import { Link } from '@tanstack/react-router';
import { ArrowUpRight, FileText } from 'lucide-react';
import { StatusBadge } from '@/components/app-shell';
import { rupiah, tanggal } from '@/lib/format';
import type { PrRow } from '@/lib/queries';

export function RequestTable({ requests }: { requests: PrRow[] }) {
  return <div className="table-scroll"><table className="data-table"><thead><tr><th>Pengajuan</th><th>Pengaju</th><th>Jumlah</th><th>Status</th><th><span className="sr-only">Detail</span></th></tr></thead><tbody>
    {requests.map((item) => <tr key={item.id}>
      <td><div className="request-name"><span className="file-icon"><FileText size={18} strokeWidth={1.6} /></span><div><strong>{item.title}</strong><span>{item.number}<span className="mx-2">·</span>{tanggal(item.created_at)}</span></div></div></td>
      <td className="text-muted-foreground">{item.requester}</td>
      <td className="amount-cell">{rupiah(item.amount)}</td>
      <td><StatusBadge status={item.status} /></td>
      <td><Link to="/pr/$prId" params={{ prId: item.id }} aria-label={`Lihat ${item.number}`} title="Lihat detail" className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent"><ArrowUpRight size={17} className="text-muted-foreground" /></Link></td>
    </tr>)}
  </tbody></table>{requests.length === 0 && <div className="empty-state">Belum ada pengajuan.</div>}</div>;
}
