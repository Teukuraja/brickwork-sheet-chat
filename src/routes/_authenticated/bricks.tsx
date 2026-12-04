import { createFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BrickWall, CheckCircle2, Clock3, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { PageHeading } from '@/components/app-shell';
import { useProject } from '@/components/project-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiFetch } from '@/lib/api';
import { tanggal } from '@/lib/format';
import { bricksQuery, useMe } from '@/lib/queries';
import { downloadWorkbook } from '@/lib/rap-import';

export const Route = createFileRoute('/_authenticated/bricks')({
  head: () => ({ meta: [{ title: 'Progres Bricks · rapi' }, { name: 'description', content: 'Pencatatan progres pemasangan bata harian per zona, material, dan shift.' }] }),
  component: BricksPage,
});

type ZoneForm = {
  id?: string;
  area: string;
  material: string;
  brick_size_a: string;
  brick_size_b: string;
  meter_from: string;
  meter_to: string;
  ring_actual: string;
  position: 'BOTTOM' | 'UPPER';
};

const blankZone: ZoneForm = {
  area: '',
  material: '',
  brick_size_a: '',
  brick_size_b: '',
  meter_from: '0',
  meter_to: '0',
  ring_actual: '0',
  position: 'BOTTOM',
};

const fmtNum = (n: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(n);

function BricksPage() {
  const { project } = useProject();
  const { data: me } = useMe();
  const isAdmin = !!me?.roles.includes('admin');
  const { data, isLoading } = useQuery({ ...bricksQuery(project?.id ?? ''), enabled: !!project });
  const queryClient = useQueryClient();

  const [zoneDialog, setZoneDialog] = useState<ZoneForm | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [logZoneId, setLogZoneId] = useState('');
  const [logDate, setLogDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [logShift, setLogShift] = useState<'Day' | 'Night'>('Day');
  const [ringsDone, setRingsDone] = useState('');
  const [logNotes, setLogNotes] = useState('');

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['bricks'] });

  const saveZone = useMutation({
    mutationFn: async (form: ZoneForm) => {
      if (!project) throw new Error('Proyek belum dipilih');
      const payload = {
        project_id: project.id,
        area: form.area.trim(),
        material: form.material.trim(),
        brick_size_a: form.brick_size_a.trim(),
        brick_size_b: form.brick_size_b.trim(),
        meter_from: Number(form.meter_from) || 0,
        meter_to: Number(form.meter_to) || 0,
        ring_actual: Number(form.ring_actual) || 0,
        position: form.position,
      };
      if (form.id) {
        await apiFetch(`/api/bricks/zones/${encodeURIComponent(form.id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/api/bricks/zones', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
    },
    onSuccess: (_, form) => {
      toast.success(form.id ? 'Zona diperbarui' : 'Zona bricks ditambahkan');
      setZoneDialog(null);
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const deleteZone = useMutation({
    mutationFn: async (id: string) => {
      await apiFetch(`/api/bricks/zones/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      toast.success('Zona dihapus');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const saveLog = useMutation({
    mutationFn: async () => {
      await apiFetch('/api/bricks/logs', {
        method: 'POST',
        body: JSON.stringify({
          zone_id: logZoneId,
          log_date: logDate,
          shift: logShift,
          rings_done: Number(ringsDone) || 0,
          notes: logNotes.trim(),
        }),
      });
    },
    onSuccess: () => {
      toast.success('Progres shift tersimpan');
      setLogOpen(false);
      setRingsDone('');
      setLogNotes('');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const deleteLog = useMutation({
    mutationFn: async (id: string) => {
      await apiFetch(`/api/bricks/logs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      toast.success('Catatan harian dihapus');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  if (!project) return <div className="empty-state">Belum ada proyek.</div>;

  const zones = data?.zones ?? [];
  const logs = data?.logs ?? [];
  const summary = data?.summary ?? {
    total_ring_actual: 0,
    total_done: 0,
    ring_remaining: 0,
    progress_percent: 0,
    total_day: 0,
    total_night: 0,
  };
  const percentBar = Math.min(100, Math.max(0, Math.round(summary.progress_percent)));

  const openLogFor = (zoneId?: string) => {
    setLogZoneId(zoneId || zones[0]?.id || '');
    setLogDate(new Date().toISOString().slice(0, 10));
    setLogShift('Day');
    setRingsDone('');
    setLogNotes('');
    setLogOpen(true);
  };

  const selectedZone = zones.find((z) => z.id === logZoneId);
  const inputRings = Number(ringsDone) || 0;

  const formatSize = (a: string, b: string) => [a, b].filter(Boolean).join(' × ') || '—';

  const exportXlsx = () =>
    downloadWorkbook(`BRICKS-${project.code}.xlsx`, [
      {
        name: 'BRICKS',
        rows: zones.map((z) => ({
          Area: z.area,
          Material: z.material,
          'Size A': z.brick_size_a,
          'Size B': z.brick_size_b,
          'Meter From': z.meter_from,
          'Meter To': z.meter_to,
          Posisi: z.position,
          'Target Ring': z.ring_actual,
          'Shift Day': z.day_done,
          'Shift Night': z.night_done,
          Selesai: z.total_done,
          'Sisa Ring': z.ring_remaining,
          'Progres (%)': z.progress_percent,
        })),
      },
      {
        name: 'Log Harian',
        rows: logs.map((l) => ({
          Tanggal: String(l.log_date).slice(0, 10),
          Area: l.area ?? '',
          Posisi: l.position ?? '',
          Shift: l.shift,
          'Rings Selesai': l.rings_done,
          Catatan: l.notes,
          DicatatOleh: l.recorded_by_name,
        })),
      },
    ]);

  function submitZone(e: FormEvent) {
    e.preventDefault();
    if (zoneDialog) saveZone.mutate(zoneDialog);
  }

  return <>
    <PageHeading
      title="Progres Bricks"
      subtitle="Pemasangan bata per zona, material, ukuran, dan shift harian."
      action={<div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={zones.length === 0} onClick={exportXlsx}><Download size={16} />Unduh Excel Bricks</Button>
        <Button variant="outline" disabled={zones.length === 0} onClick={() => openLogFor()}><Plus />Input Harian (Day/Night Shift)</Button>
        {isAdmin && <Button onClick={() => setZoneDialog({ ...blankZone })}><Plus />Tambah zona</Button>}
      </div>}
    />

    <section className="stats-grid" aria-label="Ringkasan progres bricks">
      <div className="stat-item">
        <div className="stat-label">Total Target Ring<BrickWall size={18} /></div>
        <div className="stat-value">{fmtNum(summary.total_ring_actual)}</div>
        <div className="stat-note">{zones.length} zona pemasangan</div>
      </div>
      <div className="stat-item">
        <div className="stat-label">Ring Selesai<CheckCircle2 size={18} /></div>
        <div className="stat-value">{fmtNum(summary.total_done)}</div>
        <div className="stat-note">Day {fmtNum(summary.total_day)} · Night {fmtNum(summary.total_night)}</div>
      </div>
      <div className="stat-item stat-balance">
        <div className="stat-label">Sisa Ring<Clock3 size={18} /></div>
        <div className="stat-value">{fmtNum(summary.ring_remaining)}</div>
        <div className="stat-note">Progres fisik {summary.progress_percent}%</div>
      </div>
    </section>

    <section className="budget-overview">
      <div className="section-title-row"><h2>Persentase progres fisik</h2><span><strong>{summary.progress_percent}%</strong> selesai</span></div>
      <div className="budget-track"><div className="budget-fill" style={{ width: `${percentBar}%` }} /></div>
    </section>

    <section className="recent-section">
      <div className="section-title-row"><h2>Progres per zona</h2></div>
      {isLoading ? (
        <p className="text-muted-foreground">Memuat…</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Area</th>
                <th>Material</th>
                <th>Size</th>
                <th>Meter From–To</th>
                <th>Posisi</th>
                <th>Target Ring</th>
                <th>Selesai</th>
                <th>Sisa Ring</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.id}>
                  <td><strong>{z.area}</strong></td>
                  <td>{z.material || '—'}</td>
                  <td>{formatSize(z.brick_size_a, z.brick_size_b)}</td>
                  <td>{fmtNum(z.meter_from)} – {fmtNum(z.meter_to)} m</td>
                  <td><span className="team-label">{z.position}</span></td>
                  <td className="amount-cell">{fmtNum(z.ring_actual)}</td>
                  <td className="amount-cell">{fmtNum(z.total_done)}</td>
                  <td className={`amount-cell ${z.ring_remaining < 0 ? 'text-destructive' : 'text-primary'}`}>{fmtNum(z.ring_remaining)}</td>
                  <td className="whitespace-nowrap text-right">
                    <Button variant="ghost" size="sm" onClick={() => openLogFor(z.id)}>Input harian</Button>
                    {isAdmin && <>
                      <Button variant="ghost" size="icon" aria-label={`Ubah ${z.area}`} onClick={() => setZoneDialog({ id: z.id, area: z.area, material: z.material, brick_size_a: z.brick_size_a, brick_size_b: z.brick_size_b, meter_from: String(z.meter_from), meter_to: String(z.meter_to), ring_actual: String(z.ring_actual), position: z.position })}><Pencil size={15} /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Hapus ${z.area}`} onClick={() => { if (confirm(`Hapus zona "${z.area}" beserta seluruh catatan hariannya?`)) deleteZone.mutate(z.id); }}><Trash2 size={15} /></Button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {zones.length === 0 && <div className="empty-state">Belum ada zona pemasangan bata. {isAdmin && 'Klik Tambah zona untuk memulai.'}</div>}
        </div>
      )}
    </section>

    <section className="recent-section">
      <div className="section-title-row"><h2>Catatan harian Shift Day / Night</h2><span className="count-badge">{logs.length} entri</span></div>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Area</th>
              <th>Shift</th>
              <th>Rings Selesai</th>
              <th>Catatan</th>
              <th>Dicatat oleh</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <td>{tanggal(l.log_date)}</td>
                <td><strong>{l.area ?? '—'}</strong>{l.position && <div className="text-xs text-muted-foreground">{l.position}{l.material ? ` · ${l.material}` : ''}</div>}</td>
                <td><span className={`status-badge ${l.shift === 'Day' ? 'status-approved' : 'status-pending'}`}><span />{l.shift}</span></td>
                <td className="amount-cell text-primary">{fmtNum(l.rings_done)}</td>
                <td className="text-muted-foreground">{l.notes || '—'}</td>
                <td className="text-muted-foreground">{l.recorded_by_name}</td>
                <td className="text-right">
                  {(isAdmin || l.recorded_by === me?.id) && <Button variant="ghost" size="icon" aria-label="Hapus catatan" onClick={() => deleteLog.mutate(l.id)}><Trash2 size={15} /></Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {logs.length === 0 && <div className="empty-state">Belum ada input harian Shift Day / Night.</div>}
      </div>
    </section>

    <Dialog open={!!zoneDialog} onOpenChange={(o) => { if (!o) setZoneDialog(null); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
        <DialogHeader><DialogTitle>{zoneDialog?.id ? 'Ubah zona bricks' : 'Tambah zona bricks'}</DialogTitle><DialogDescription>{project.code} · {project.name}</DialogDescription></DialogHeader>
        {zoneDialog && <form className="space-y-3" onSubmit={submitZone}>
          <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
            <label className="space-y-1 text-sm">Area / Zona<Input required maxLength={120} placeholder="Contoh: Burning Zone" value={zoneDialog.area} onChange={(e) => setZoneDialog((c) => c ? { ...c, area: e.target.value } : c)} /></label>
            <div className="space-y-1 text-sm"><label id="zone-pos-label">Posisi</label>
              <Select value={zoneDialog.position} onValueChange={(v) => setZoneDialog((c) => c ? { ...c, position: v as 'BOTTOM' | 'UPPER' } : c)}>
                <SelectTrigger aria-labelledby="zone-pos-label"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="BOTTOM">BOTTOM</SelectItem>
                  <SelectItem value="UPPER">UPPER</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <label className="block space-y-1 text-sm">Material<Input maxLength={100} placeholder="Magnesia Spinel" value={zoneDialog.material} onChange={(e) => setZoneDialog((c) => c ? { ...c, material: e.target.value } : c)} /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-sm">Size A<Input maxLength={60} placeholder="Contoh: B622" value={zoneDialog.brick_size_a} onChange={(e) => setZoneDialog((c) => c ? { ...c, brick_size_a: e.target.value } : c)} /></label>
            <label className="space-y-1 text-sm">Size B<Input maxLength={60} placeholder="Contoh: B322" value={zoneDialog.brick_size_b} onChange={(e) => setZoneDialog((c) => c ? { ...c, brick_size_b: e.target.value } : c)} /></label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1 text-sm">Meter From<Input type="number" step="any" value={zoneDialog.meter_from} onChange={(e) => setZoneDialog((c) => c ? { ...c, meter_from: e.target.value } : c)} /></label>
            <label className="space-y-1 text-sm">Meter To<Input type="number" step="any" value={zoneDialog.meter_to} onChange={(e) => setZoneDialog((c) => c ? { ...c, meter_to: e.target.value } : c)} /></label>
            <label className="space-y-1 text-sm">Target Ring<Input type="number" min="0" step="any" required value={zoneDialog.ring_actual} onChange={(e) => setZoneDialog((c) => c ? { ...c, ring_actual: e.target.value } : c)} /></label>
          </div>
          <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setZoneDialog(null)}>Batal</Button><Button type="submit" disabled={saveZone.isPending}>Simpan</Button></div>
        </form>}
      </DialogContent>
    </Dialog>

    <Dialog open={logOpen} onOpenChange={setLogOpen}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
        <DialogHeader><DialogTitle>Input Harian (Day / Night Shift)</DialogTitle><DialogDescription>Otomatis memperbarui total selesai dan sisa ring zona.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (logZoneId && inputRings > 0) saveLog.mutate(); }}>
          <div className="space-y-2"><label id="brick-zone-label" className="text-sm font-medium">Zona</label>
            <Select value={logZoneId} onValueChange={setLogZoneId}>
              <SelectTrigger aria-labelledby="brick-zone-label"><SelectValue placeholder="Pilih zona" /></SelectTrigger>
              <SelectContent>{zones.map((z) => <SelectItem key={z.id} value={z.id}>{z.area} · {z.position} ({fmtNum(z.meter_from)}–{fmtNum(z.meter_to)} m)</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-sm">Tanggal<Input type="date" required value={logDate} onChange={(e) => setLogDate(e.target.value)} /></label>
            <div className="space-y-1 text-sm"><label id="shift-label">Shift</label>
              <Select value={logShift} onValueChange={(v) => setLogShift(v as 'Day' | 'Night')}>
                <SelectTrigger aria-labelledby="shift-label"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Day">Day</SelectItem>
                  <SelectItem value="Night">Night</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <label className="block space-y-1 text-sm">Jumlah ring selesai<Input type="number" min="0.1" step="any" required placeholder="0" value={ringsDone} onChange={(e) => setRingsDone(e.target.value)} /></label>
          {selectedZone && <div className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            <div className="flex justify-between"><span>Selesai saat ini</span><strong>{fmtNum(selectedZone.total_done)} / {fmtNum(selectedZone.ring_actual)} ring</strong></div>
            <div className="mt-1 flex justify-between"><span>Sisa ring setelah simpan</span><strong>{fmtNum(selectedZone.ring_remaining - inputRings)} ring</strong></div>
          </div>}
          <label className="block space-y-1 text-sm">Catatan lapangan<Input maxLength={200} placeholder="Opsional" value={logNotes} onChange={(e) => setLogNotes(e.target.value)} /></label>
          <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setLogOpen(false)}>Batal</Button><Button type="submit" disabled={!logZoneId || inputRings <= 0 || saveLog.isPending}>Simpan</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
