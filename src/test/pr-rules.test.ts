import { describe, expect, it } from 'vitest';
import { availableActions, closingError, exceedsBalance, isNearLimit, isSpent, isStuck, prTotal } from '@/lib/pr-rules';
import { parseRapRows } from '@/lib/rap-import';

describe('PR rules', () => {
  it('totals items as qty × price', () => {
    expect(prTotal([{ qty: 2, price: 1500000 }, { qty: 1, price: 250000 }])).toBe(3250000);
  });
  it('only approved or transferred PRs cut the balance', () => {
    expect(isSpent('Disetujui')).toBe(true);
    expect(isSpent('Ditransfer')).toBe(true);
    expect(isSpent('Diajukan')).toBe(false);
    expect(isSpent('Ditolak')).toBe(false);
  });
  it('warns when a PR exceeds what is left after spent and pending PRs', () => {
    expect(exceedsBalance(6, 10, 3, 2)).toBe(true);
    expect(exceedsBalance(5, 10, 3, 2)).toBe(false);
  });
  it('follows Diajukan → Dicek → Disetujui → Ditransfer by role', () => {
    expect(availableActions(['pemeriksa'], 'Diajukan').map((a) => a.to)).toEqual(['Dicek', 'Ditolak']);
    expect(availableActions(['pemeriksa'], 'Dicek')).toEqual([]);
    expect(availableActions(['penyetuju'], 'Dicek').map((a) => a.to)).toEqual(['Disetujui', 'Ditolak']);
    expect(availableActions(['keuangan'], 'Disetujui', { hasTransferProof: true }).map((a) => a.to)).toEqual(['Ditransfer']);
    expect(availableActions(['pengaju'], 'Diajukan')).toEqual([]);
    expect(availableActions(['admin'], 'Ditransfer').map((x) => x.to)).toEqual(['Closed']);
  });
  it('blocks Ditransfer until a proof of transfer is uploaded', () => {
    expect(availableActions(['keuangan'], 'Disetujui')).toEqual([]);
  });
  it('lets the requester or Admin cancel only while the PR is still open', () => {
    expect(availableActions(['pengaju'], 'Diajukan', { isOwner: true }).map((a) => a.to)).toEqual(['Dibatalkan']);
    expect(availableActions(['pengaju'], 'Dicek', { isOwner: false })).toEqual([]);
    expect(availableActions(['pengaju'], 'Disetujui', { isOwner: true })).toEqual([]);
    expect(availableActions(['admin'], 'Dicek').map((a) => a.to)).toContain('Dibatalkan');
  });
  it('flags PRs open for more than 3 days and lines above 90% used', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    expect(isStuck('Diajukan', '2026-12-06T00:00:00Z', now)).toBe(true);
    expect(isStuck('Diajukan', '2026-12-08T00:00:00Z', now)).toBe(false);
    expect(isStuck('Disetujui', '2026-12-01T00:00:00Z', now)).toBe(false);
    expect(isNearLimit(100, 80, 11)).toBe(true);
    expect(isNearLimit(100, 80, 10)).toBe(false);
  });
});

describe('RAP Excel import', () => {
  it('reads Col B-G strictly, skips zero total_price rows, and stops at SUB-TOTAL PRODUCTION COST', () => {
    const rows = [
      [null, 'PREPARATION'],
      [null, 'Description', 'Unit Amount', 'Unit', 'Unit Price', 'Quantity', 'Total Price'],
      [null, 'SITE OFFICE', 0, "CONT 20'", 7500000, 2, 0],
      [null, 'SAFETY DEVICE', 1, 'LOT', 3500000, 1, 3500000],
      [null, 'Total', null, null, null, null, 3500000],
      [null, 'SUB-TOTAL PRODUCTION COST', null, null, null, null, 3500000],
      [null, 'GENERAL EXPENSES'],
      [null, 'Description', 'Unit Amount', 'Unit', 'Unit Price', 'Quantity', 'Total Price'],
      [null, 'OVERHEAD', 1, 'LS', 15000000, 1, 15000000],
    ];
    expect(parseRapRows(rows, 'Demolition')).toEqual([
      {
        group_name: 'Demolition · PREPARATION',
        description: 'SAFETY DEVICE',
        unit_amount: 1,
        volume: 1,
        unit: 'LOT',
        unit_price: 3500000,
        total_price: 3500000,
      },
    ]);
  });
  it('lets only Keuangan or Admin close a transferred PR', () => {
    expect(availableActions(['keuangan'], 'Ditransfer').map((a) => a.to)).toEqual(['Closed']);
    expect(availableActions(['pengaju'], 'Ditransfer', { isOwner: true })).toEqual([]);
    expect(availableActions(['admin'], 'Closed')).toEqual([]);
    expect(isSpent('Closed')).toBe(true);
  });
  it('requires leftover money to be returned or carried over', () => {
    expect(closingError(2000000, 870000, 'nihil')).not.toBeNull();
    expect(closingError(2000000, 870000, 'dikembalikan')).toBeNull();
    expect(closingError(2000000, 870000, 'dibawa')).not.toBeNull();
    expect(closingError(2000000, 870000, 'dibawa', 'PR-014')).toBeNull();
    expect(closingError(1550000, 1550000, 'nihil')).toBeNull();
  });
});
