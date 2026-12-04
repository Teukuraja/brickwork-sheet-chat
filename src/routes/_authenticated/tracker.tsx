import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Download, Search, Users, Wallet } from 'lucide-react';
import { useState } from 'react';
import { PageHeading } from '@/components/app-shell';
import { useProject } from '@/components/project-provider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { rupiah, tanggal } from '@/lib/format';
import { trackerQuery, type TrackerRow } from '@/lib/queries';
import { downloadWorkbook } from '@/lib/rap-import';

export const Route = createFileRoute('/_authenticated/tracker')({
  head: () => ({ meta: [{ title: 'Tracker Kas · rapi' }, { name: 'description', content: 'Buku mutasi kas proyek dan saldo custodian.' }] }),
  component: TrackerPage,
});

const tabs = ['Semua', 'TOP UP', 'BELANJA', 'PENGEMBALIAN'] as const;
type Tab = (typeof tabs)[number];

function kindBadge(kind: TrackerRow['kind']) {
  const tone = kind === 'TOP UP' ? 'status-approved' : kind === 'BELANJA' ? 'status-pending' : 'status-rejected';
  return <span className={`status-badge ${tone}`}><span />{kind}</span>;
}

function TrackerPage() {
  const { project } = useProject();
  const { data, isLoading } = useQuery({ ...trackerQuery(project?.id ?? ''), enabled: !!project });
  const [tab, setTab] = useState<Tab>('Semua');
  const [query, setQuery] = useState('');

  if (!project) return <div className="empty-state">Belum ada proyek.</div>;

  const rows = data?.rows ?? [];
  const custodians = data?.custodian_balances ?? [];
  const summary = data?.summary ?? { total_debit: 0, total_credit_spent: 0, total_credit_refund: 0, cumulative_balance: 0 };

  const filtered = rows.filter((r) => {
    const matchTab = tab === 'Semua' || r.kind === tab;
    const matchQuery = `${r.pr_number} ${r.description} ${r.payment_to} ${r.category} ${r.reference}`
      .toLowerCase()
      .includes(query.toLowerCase());
    return matchTab && matchQuery;
  });

  const exportXlsx = () =>
    downloadWorkbook(`Tracker-Kas-${project.code}.xlsx`, [
      {
        name: 'Tracker',
        rows: rows.map((r) => ({
          Tanggal: String(r.date).slice(0, 10),
          'Nomor PR': r.pr_number,
          'Nama Barang/Keterangan': r.description,
          'Payment To': r.payment_to,
          Kategori: r.category,
          Debit: r.debit,
          Credit: r.credit,
          Pengembalian: r.refund,
          'PR Balance': r.pr_balance,
          Cumulative: r.cumulative_balance,
        })),
      },
    ]);

  return <>
    <PageHeading
      title="Tracker Kas"
      subtitle="Buku mutasi kas berjalan per proyek dari PR ditransfer hingga closing."
      action={<Button variant="outline" disabled={rows.length === 0} onClick={exportXlsx}><Download size={16} />Unduh Excel Tracker</Button>}
    />

    <section className="stats-grid" aria-label="Ringkasan kas proyek">
      <div className="stat-item">
        <div className="stat-label">Total Top Up (Debit)<ArrowDownLeft size={18} /></div>
        <div className="stat-value">{rupiah(summary.total_debit)}</div>
        <div className="stat-note">Dari PR Ditransfer &amp; sumber dana</div>
      </div>
      <div className="stat-item">
        <div className="stat-label">Total Belanja (Credit)<ArrowUpRight size={18} /></div>
        <div className="stat-value">{rupiah(summary.total_credit_spent)}</div>
        <div className="stat-note">Pengembalian: {rupiah(summary.total_credit_refund)}</div>
      </div>
      <div className="stat-item stat-balance">
        <div className="stat-label">Cumulative Balance<Wallet size={18} /></div>
        <div className="stat-value">{rupiah(summary.cumulative_balance)}</div>
        <div className="stat-note">{rows.length} mutasi tercatat</div>
      </div>
    </section>

    <section className="mt-6 rounded-md border bg-card p-4" aria-label="Dana Advance Belum Closing">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold"><Users size={16} className="text-primary" />Dana Advance Belum Closing per Staff / Custodian</div>
        <span className="count-badge">{custodians.length} custodian</span>
      </div>
      {custodians.length === 0 ? (
        <p className="text-sm text-muted-foreground">Tidak ada PR Advance berstatus Ditransfer yang menunggu closing.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {custodians.map((c) => (
            <div key={c.custodian_id} className="rounded-md border p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <strong>{c.custodian_name}</strong>
                <strong className="amount-cell text-primary">{rupiah(c.total_amount)}</strong>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {c.pr_count} PR: {c.prs.map((p) => p.number).join(', ')}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>

    <div className="request-toolbar mt-6">
      <div className="filter-tabs" role="group" aria-label="Filter jenis mutasi">
        {tabs.map((t) => <Button variant="ghost" key={t} aria-pressed={tab === t} className={tab === t ? 'filter-active' : ''} onClick={() => setTab(t)}>{t}<span>{t === 'Semua' ? rows.length : rows.filter((r) => r.kind === t).length}</span></Button>)}
      </div>
      <div className="search-field">
        <Search size={17} />
        <Input aria-label="Cari mutasi kas" placeholder="Cari mutasi / no. PR..." value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
    </div>

    {isLoading ? (
      <p className="text-muted-foreground">Memuat…</p>
    ) : (
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Nomor PR</th>
              <th>Nama Barang / Keterangan</th>
              <th>Payment To</th>
              <th>Kategori</th>
              <th>Debit</th>
              <th>Credit</th>
              <th>Pengembalian</th>
              <th>PR Balance</th>
              <th>Cumulative</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id}>
                <td>{tanggal(r.date)}</td>
                <td><Link to="/pr/$prId" params={{ prId: r.pr_id }} className="font-medium text-primary hover:underline">{r.pr_number}</Link></td>
                <td>
                  <div className="flex items-center gap-2">{kindBadge(r.kind)}<strong>{r.description}</strong></div>
                  {r.reference && <div className="mt-1 text-xs text-muted-foreground">{r.reference}</div>}
                </td>
                <td>{r.payment_to || '—'}</td>
                <td className="text-muted-foreground">{r.category}</td>
                <td className="amount-cell">{r.debit > 0 ? rupiah(r.debit) : '—'}</td>
                <td className="amount-cell">{r.credit > 0 ? rupiah(r.credit) : '—'}</td>
                <td className="amount-cell">{r.refund > 0 ? rupiah(r.refund) : '—'}</td>
                <td className="amount-cell">{rupiah(r.pr_balance)}</td>
                <td className="amount-cell text-primary">{rupiah(r.cumulative_balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && <div className="empty-state">Belum ada mutasi kas untuk proyek ini.</div>}
      </div>
    )}
  </>;
}
