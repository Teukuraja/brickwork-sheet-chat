import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useProject } from '@/components/project-provider';
import { apiFetch } from '@/lib/api';
import { rupiah } from '@/lib/format';
import { exceedsBalance, prTotal } from '@/lib/pr-rules';
import { budgetQuery, useMe, vendorsQuery } from '@/lib/queries';

type TransactionType = 'Direct' | 'Advance';
type Line = { budget_item_id: string; description: string; qty: string; unit: string; price: string };
const emptyLine = (budgetItemId = ''): Line => ({
  budget_item_id: budgetItemId,
  description: '',
  qty: '1',
  unit: 'pcs',
  price: '',
});

export function NewRequestButton() {
  const [open, setOpen] = useState(false);
  const { project } = useProject();
  const { data: me } = useMe();
  const { data: budget = [] } = useQuery({ ...budgetQuery(project?.id ?? ''), enabled: !!project });
  const { data: vendors = [] } = useQuery({ ...vendorsQuery, enabled: open });
  const [title, setTitle] = useState('');
  const [transactionType, setTransactionType] = useState<TransactionType>('Direct');
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [saveNewVendor, setSaveNewVendor] = useState(false);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const queryClient = useQueryClient();

  const canManageVendors = !!me?.roles.some((r) => r === 'admin' || r === 'keuangan');
  const numeric = lines.map((l) => ({ qty: Number(l.qty) || 0, price: Number(l.price) || 0 }));
  const total = prTotal(numeric);
  const budgetById = new Map(budget.map((b) => [b.id, b]));

  const requestedByBudget = new Map<string, number>();
  for (const l of lines) {
    if (!l.budget_item_id) continue;
    const sub = (Number(l.qty) || 0) * (Number(l.price) || 0);
    requestedByBudget.set(l.budget_item_id, (requestedByBudget.get(l.budget_item_id) ?? 0) + sub);
  }

  const overBudgets = [...requestedByBudget.entries()]
    .map(([id, requested]) => {
      const b = budgetById.get(id);
      if (!b) return null;
      const left = b.total - b.used - b.pending;
      if (!exceedsBalance(requested, b.total, b.used, b.pending)) return null;
      return { id, label: `${b.group_name} — ${b.description}`, excess: requested - left };
    })
    .filter((x): x is { id: string; label: string; excess: number } => x !== null);

  const filledLines = lines.filter((l) => l.description.trim());

  const save = useMutation({
    mutationFn: async () => {
      if (!project || !me || filledLines.length === 0) throw new Error('Lengkapi data');
      const pr = await apiFetch<{ id: string; number: string }>('/api/prs', {
        method: 'POST',
        body: JSON.stringify({
          project_id: project.id,
          title: title.trim(),
          transaction_type: transactionType,
          vendor_name: vendorName.trim(),
          bank_name: bankName.trim(),
          bank_account: bankAccount.trim(),
          items: filledLines.map((l) => ({
            budget_item_id: l.budget_item_id,
            description: l.description.trim(),
            qty: Number(l.qty) || 1,
            unit: l.unit || 'pcs',
            price: Number(l.price) || 0,
          })),
        }),
      });

      if (saveNewVendor && canManageVendors && vendorName.trim() && !selectedVendorId) {
        await apiFetch('/api/vendors', {
          method: 'POST',
          body: JSON.stringify({
            name: vendorName.trim(),
            bank_name: bankName.trim(),
            bank_account: bankAccount.trim(),
          }),
        });
        queryClient.invalidateQueries({ queryKey: ['vendors'] });
      }
      return pr;
    },
    onSuccess: (pr) => {
      toast.success(`${pr.number} berhasil diajukan`);
      queryClient.invalidateQueries({ queryKey: ['prs'] });
      queryClient.invalidateQueries({ queryKey: ['budget'] });
      setOpen(false);
      setTitle('');
      setTransactionType('Direct');
      setSelectedVendorId('');
      setVendorName('');
      setBankName('');
      setBankAccount('');
      setSaveNewVendor(false);
      setLines([emptyLine()]);
    },
    onError: (e) => toast.error(e.message),
  });

  const valid =
    !!title.trim() &&
    total > 0 &&
    filledLines.length > 0 &&
    filledLines.every((l) => !!l.budget_item_id && (Number(l.qty) || 0) > 0);

  const update = (i: number, patch: Partial<Line>) =>
    setLines((cur) => cur.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  function pickSavedVendor(id: string) {
    if (id === '__manual__') {
      setSelectedVendorId('');
      return;
    }
    setSelectedVendorId(id);
    const v = vendors.find((item) => item.id === id);
    if (v) {
      setVendorName(v.name);
      setBankName(v.bank_name);
      setBankAccount(v.bank_account);
      setSaveNewVendor(false);
    }
  }

  return <>
    <Button className="h-10 px-4" disabled={project?.status === 'ditutup'} title={project?.status === 'ditutup' ? 'Proyek sudah ditutup' : undefined} onClick={() => setOpen(true)}><Plus />Buat pengajuan</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90vh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Pengajuan PR baru</DialogTitle><DialogDescription>{project?.code} · {project?.name}</DialogDescription></DialogHeader>
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(); }}>
          <div className="space-y-2"><label htmlFor="request-title" className="text-sm font-medium">Keperluan</label><Input id="request-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Contoh: Pembelian material" required maxLength={120} /></div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2"><label id="tx-type-label" className="text-sm font-medium">Tipe transaksi</label>
              <Select value={transactionType} onValueChange={(v) => setTransactionType(v as TransactionType)}>
                <SelectTrigger aria-labelledby="tx-type-label"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Direct">Direct</SelectItem>
                  <SelectItem value="Advance">Advance</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><label id="saved-vendor-label" className="text-sm font-medium">Pilih Vendor Tersimpan (opsional)</label>
              <Select value={selectedVendorId || '__manual__'} onValueChange={pickSavedVendor}>
                <SelectTrigger aria-labelledby="saved-vendor-label"><SelectValue placeholder="Isi manual atau pilih vendor" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__manual__">Isi manual</SelectItem>
                  {vendors.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}{v.bank_name ? ` (${v.bank_name})` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-2"><label htmlFor="vendor-name" className="text-sm font-medium">Nama vendor / penerima</label><Input id="vendor-name" value={vendorName} onChange={(e) => { setVendorName(e.target.value); setSelectedVendorId(''); }} placeholder="Nama vendor atau PIC" maxLength={120} /></div>
            <div className="space-y-2"><label htmlFor="bank-name" className="text-sm font-medium">Nama bank</label><Input id="bank-name" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="Contoh: BCA, Mandiri" maxLength={80} /></div>
            <div className="space-y-2"><label htmlFor="bank-account" className="text-sm font-medium">No. rekening</label><Input id="bank-account" value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} placeholder="Nomor rekening tujuan" maxLength={60} /></div>
          </div>

          {canManageVendors && vendorName.trim() && !selectedVendorId && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={saveNewVendor} onCheckedChange={(v) => setSaveNewVendor(v === true)} />
              <span>Simpan ke Master Vendor</span>
            </label>
          )}

          <div className="space-y-3"><span className="text-sm font-medium">Rincian barang / jasa</span>
            {lines.map((l, i) => {
              const selectedBudget = budgetById.get(l.budget_item_id);
              const left = selectedBudget ? selectedBudget.total - selectedBudget.used - selectedBudget.pending : 0;
              return <div key={i} className="space-y-2 rounded-md border p-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Select value={l.budget_item_id} onValueChange={(v) => update(i, { budget_item_id: v })}>
                      <SelectTrigger aria-label={`Pos anggaran RAP baris ${i + 1}`}><SelectValue placeholder="Pilih pos anggaran RAP" /></SelectTrigger>
                      <SelectContent>{budget.map((b) => <SelectItem key={b.id} value={b.id}>{b.group_name} — {b.description}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Hapus baris ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((cur) => cur.filter((_, idx) => idx !== i))}><Trash2 size={16} /></Button>
                </div>
                {selectedBudget && <p className="text-xs text-muted-foreground">Sisa saldo pos: <strong className={left < 0 ? 'text-destructive' : 'text-foreground'}>{rupiah(left)}</strong></p>}
                <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_5rem_8rem]">
                  <Input aria-label={`Uraian ${i + 1}`} placeholder="Uraian" value={l.description} onChange={(e) => update(i, { description: e.target.value })} />
                  <div className="grid grid-cols-3 gap-2 sm:contents">
                    <Input aria-label={`Jumlah ${i + 1}`} type="number" min="0" step="any" value={l.qty} onChange={(e) => update(i, { qty: e.target.value })} />
                    <Input aria-label={`Satuan ${i + 1}`} value={l.unit} onChange={(e) => update(i, { unit: e.target.value })} />
                    <Input aria-label={`Harga satuan ${i + 1}`} type="number" min="0" step="1" placeholder="Harga" value={l.price} onChange={(e) => update(i, { price: e.target.value })} />
                  </div>
                </div>
              </div>;
            })}
            <Button type="button" variant="outline" size="sm" onClick={() => setLines((cur) => [...cur, emptyLine(lines.at(-1)?.budget_item_id ?? '')])}><Plus />Tambah baris</Button>
          </div>

          <div className="flex items-center justify-between rounded-md bg-muted px-4 py-3"><span className="text-sm text-muted-foreground">Total pengajuan</span><strong>{rupiah(total)}</strong></div>
          {overBudgets.length > 0 && <div role="alert" className="space-y-1">{overBudgets.map((o) => <p key={o.id} className="text-sm font-medium text-destructive">Pos &quot;{o.label}&quot; melebihi sisa anggaran sebesar {rupiah(o.excess)}.</p>)}</div>}
          <div className="flex justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button><Button type="submit" disabled={!valid || save.isPending}>Ajukan PR<ArrowUpRight /></Button></div>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
