import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CircleCheck, Clock3, Download, TrendingUp, Wallet } from 'lucide-react';
import { useState } from 'react';
import { PageHeading } from '@/components/app-shell';
import { ExportDialog } from '@/components/export-dialog';
import { NewRequestButton } from '@/components/new-request';
import { useProject } from '@/components/project-provider';
import { RequestTable } from '@/components/request-table';
import { Button } from '@/components/ui/button';
import { buildDashboardReportSheets, exportWorkbook } from '@/lib/export-reports';
import { rupiah } from '@/lib/format';
import { isNearLimit, isOpen, needsClosing, isStuck, STUCK_DAYS } from '@/lib/pr-rules';
import { bricksQuery, budgetQuery, prsQuery, workersQuery } from '@/lib/queries';

export const Route = createFileRoute('/_authenticated/')({
  head: () => ({ meta: [{ title: 'Ringkasan proyek · rapi' }, { name: 'description', content: 'Ringkasan anggaran RAP dan pengajuan PR proyek.' }] }),
  component: Dashboard,
});

function Dashboard() {
  const { project } = useProject();
  const queryClient = useQueryClient();
  const [exportOpen, setExportOpen] = useState(false);
  const id = project?.id ?? '';
  const { data: budget = [] } = useQuery({ ...budgetQuery(id), enabled: !!project });
  const { data: prs = [] } = useQuery({ ...prsQuery(id), enabled: !!project });
  const { data: bricksData } = useQuery({ ...bricksQuery(id), enabled: !!project });
  if (!project) return <div className="empty-state">Belum ada proyek.</div>;
  const total = budget.reduce((s, b) => s + b.total, 0);
  const spent = budget.reduce((s, b) => s + b.used, 0);
  const actualClosed = prs
    .filter((p) => p.status === 'Closed')
    .reduce((s, p) => s + Number(p.pr_closings?.spent ?? p.amount), 0);
  const committedUnclosed = prs
    .filter((p) => p.status === 'Disetujui' || p.status === 'Ditransfer')
    .reduce((s, p) => s + p.amount, 0);
  const pending = prs.filter((p) => isOpen(p.status));
  const percent = total ? Math.min(100, Math.round((spent / total) * 100)) : 0;
  const po = Number(project.po_value);
  const unclosed = prs.filter((p) => needsClosing(p.status));
  const stuck = pending.filter((p) => isStuck(p.status, p.created_at));
  const over = budget.filter((b) => b.used + b.pending > b.total);
  const near = budget.filter((b) => b.used + b.pending <= b.total && isNearLimit(b.total, b.used, b.pending));
  const hasBricks = !!bricksData && bricksData.summary.total_ring_actual > 0;
  const warnings = [
    over.length > 0 && `${over.length} pos anggaran melebihi sisa saldo`,
    near.length > 0 && `${near.length} pos anggaran sudah terpakai di atas 90%`,
    stuck.length > 0 && `${stuck.length} PR belum diproses lebih dari ${STUCK_DAYS} hari`,
  ].filter((w): w is string => !!w);
  return <>
    <PageHeading
      title="Ringkasan proyek"
      subtitle="Semua angka penting, dalam satu pandangan."
      action={<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setExportOpen(true)}><Download />Unduh Laporan</Button><NewRequestButton /></div>}
    />
    <div className="project-heading"><span className="project-code">{project.code}</span><div><h2>{project.name}</h2><p>{project.client}{project.description && <><span className="mx-2">·</span>{project.description}</>}</p></div></div>
    <section className="stats-grid" aria-label="Ringkasan anggaran">
      <div className="stat-item"><div className="stat-label">Total anggaran RAP<Wallet size={18} /></div><div className="stat-value">{rupiah(total)}</div><div className="stat-note">{budget.length} pos anggaran</div></div>
      <div className="stat-item"><div className="stat-label">Sudah keluar<CircleCheck size={18} /></div><div className="stat-value">{rupiah(spent)}</div><div className="stat-note"><span className="font-medium text-primary">{percent}%</span> · Aktual {rupiah(actualClosed)} · Komitmen {rupiah(committedUnclosed)}</div></div>
      <div className="stat-item stat-balance"><div className="stat-label">Sisa saldo<TrendingUp size={18} /></div><div className="stat-value">{rupiah(total - spent)}</div><div className="stat-note">{po > 0 ? <>Laba perkiraan {rupiah(po - total)}</> : 'Nilai PO belum diisi'}</div></div>
    </section>
    <section className="budget-overview"><div className="section-title-row"><h2>Penggunaan anggaran</h2><span>{hasBricks && <>Progres fisik <strong>{bricksData.summary.progress_percent}%</strong> vs Serapan RAP </>}<strong>{percent}%</strong>{!hasBricks && ' terpakai'}</span></div><div className="budget-track"><div className="budget-fill" style={{ width: `${percent}%` }} /></div></section>
    {pending.length > 0 && <div className="pending-notice"><span className="pending-icon"><Clock3 size={19} /></span><div><strong>{pending.length} pengajuan menunggu proses</strong><p>Total {rupiah(pending.reduce((s, p) => s + p.amount, 0))}</p></div><Button variant="ghost" asChild className="text-warning-foreground"><Link to="/pr" search={{ status: 'Proses' }}>Tinjau<ArrowRight /></Link></Button></div>}
    {unclosed.length > 0 && <div className="pending-notice"><span className="pending-icon"><Clock3 size={19} /></span><div><strong>{unclosed.length} PR belum closing</strong><p>Dana {rupiah(unclosed.reduce((s, p) => s + p.amount, 0))} belum dipertanggungjawabkan</p></div><Button variant="ghost" asChild className="text-warning-foreground"><Link to="/pr" search={{ status: 'Belum closing' }}>Lihat<ArrowRight /></Link></Button></div>}
    {warnings.length > 0 && <section className="mb-6 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm" aria-label="Peringatan"><div className="mb-1 flex items-center gap-2 font-medium"><AlertTriangle size={16} className="text-destructive" />Perlu perhatian</div><ul className="list-disc pl-6 text-muted-foreground">{warnings.map((w) => <li key={w}>{w}</li>)}</ul></section>}
    <section className="recent-section"><div className="section-title-row"><h2>Pengajuan terbaru</h2><Button variant="ghost" asChild className="text-muted-foreground"><Link to="/pr">Lihat semua<ArrowRight /></Link></Button></div><RequestTable requests={prs.slice(0, 5)} /></section>
    <ExportDialog
      open={exportOpen}
      onOpenChange={setExportOpen}
      title="Unduh Laporan Proyek"
      description="Ekspor laporan multi-sheet (Ringkasan, Kategori, Vendor, PR & Item, Closing, Pekerja) siap audit Finance."
      filePrefix={`Laporan-${project.code}`}
      onExport={async (period, fileName) => {
        const workers = await queryClient.ensureQueryData(workersQuery(id));
        await exportWorkbook(
          fileName,
          buildDashboardReportSheets({ project, budget, prs, workers, period }),
        );
      }}
    />
  </>;
}
