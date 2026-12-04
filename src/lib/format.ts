export const rupiah = (value: number) => 'Rp ' + new Intl.NumberFormat('id-ID').format(Math.round(value));
export const tanggal = (value: string) => new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));
