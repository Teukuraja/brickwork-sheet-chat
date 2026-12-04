import { Download } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { periodFileSuffix, type ExportMode, type ExportPeriod } from "@/lib/export-reports";

const MONTHS = [
  { value: "1", label: "Januari" },
  { value: "2", label: "Februari" },
  { value: "3", label: "Maret" },
  { value: "4", label: "April" },
  { value: "5", label: "Mei" },
  { value: "6", label: "Juni" },
  { value: "7", label: "Juli" },
  { value: "8", label: "Agustus" },
  { value: "9", label: "September" },
  { value: "10", label: "Oktober" },
  { value: "11", label: "November" },
  { value: "12", label: "Desember" },
];

type ExportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  filePrefix: string;
  onExport: (period: ExportPeriod, fileName: string) => Promise<void> | void;
};

export function ExportDialog({
  open,
  onOpenChange,
  title,
  description = "Pilih periode data yang ingin diekspor ke Excel.",
  filePrefix,
  onExport,
}: ExportDialogProps) {
  const now = new Date();
  const [mode, setMode] = useState<ExportMode>("month");
  const [month, setMonth] = useState(String(now.getMonth() + 1));
  const [year, setYear] = useState(String(now.getFullYear()));
  const [startDate, setStartDate] = useState(
    () => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`,
  );
  const [endDate, setEndDate] = useState(() => now.toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);

  const period: ExportPeriod =
    mode === "month"
      ? {
          mode: "month",
          year: Number(year) || now.getFullYear(),
          month: Number(month) || now.getMonth() + 1,
        }
      : mode === "range"
        ? { mode: "range", start: startDate, end: endDate }
        : { mode: "all" };

  const invalidRange =
    mode === "range" && (!!startDate && !!endDate ? startDate > endDate : !startDate || !endDate);
  const fileName = `${filePrefix}-${periodFileSuffix(period)}.xlsx`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (invalidRange) return;
    setBusy(true);
    try {
      await onExport(period, fileName);
      toast.success(`Berhasil mengunduh ${fileName}`);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membuat file Excel");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-2">
            <label id="export-mode-label" className="text-sm font-medium">
              Periode
            </label>
            <Select value={mode} onValueChange={(v) => setMode(v as ExportMode)}>
              <SelectTrigger aria-labelledby="export-mode-label">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="month">Per Bulan</SelectItem>
                <SelectItem value="range">Rentang Tanggal</SelectItem>
                <SelectItem value="all">Semua Data Proyek</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {mode === "month" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <label id="export-month-label" className="text-sm font-medium">
                  Bulan
                </label>
                <Select value={month} onValueChange={setMonth}>
                  <SelectTrigger aria-labelledby="export-month-label">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTHS.map((m) => (
                      <SelectItem key={m.value} value={m.value}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label htmlFor="export-year" className="text-sm font-medium">
                  Tahun
                </label>
                <Input
                  id="export-year"
                  type="number"
                  min={2020}
                  max={2100}
                  required
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                />
              </div>
            </div>
          )}

          {mode === "range" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <label htmlFor="export-start" className="text-sm font-medium">
                  Tanggal Mulai
                </label>
                <Input
                  id="export-start"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="export-end" className="text-sm font-medium">
                  Tanggal Selesai
                </label>
                <Input
                  id="export-end"
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            </div>
          )}

          {invalidRange && (
            <p className="text-sm text-destructive">
              Tanggal mulai harus lebih awal atau sama dengan tanggal selesai.
            </p>
          )}

          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            Nama file: <strong className="text-foreground">{fileName}</strong>
          </p>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button type="submit" disabled={busy || invalidRange}>
              <Download size={16} />
              {busy ? "Menyiapkan…" : "Unduh Excel"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
