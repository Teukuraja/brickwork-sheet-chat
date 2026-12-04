import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Layers3 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiFetch, setAuthToken } from '@/lib/api';

export const Route = createFileRoute('/auth')({
  head: () => ({ meta: [{ title: 'Masuk · rapi' }, { name: 'description', content: 'Masuk ke workspace anggaran proyek.' }] }),
  component: AuthPage,
});

function authErrorText(e: unknown) {
  if (e instanceof Error && e.message) return e.message;
  return 'Terjadi kesalahan. Coba lagi.';
}

function AuthPage() {
  const [mode, setMode] = useState<'masuk' | 'daftar' | 'lupa'>('masuk');
  const [message, setMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  async function submit(form: FormData) {
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    setBusy(true); setMessage(null);
    try {
      if (mode === 'masuk') {
        const res = await apiFetch<{ token: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
          skipAuthRedirect: true,
        });
        setAuthToken(res.token);
        await queryClient.invalidateQueries();
        navigate({ to: '/', replace: true });
      } else if (mode === 'daftar') {
        const res = await apiFetch<{ token: string }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ full_name: String(form.get('name') ?? '').trim(), email, password }),
          skipAuthRedirect: true,
        });
        setAuthToken(res.token);
        await queryClient.invalidateQueries();
        navigate({ to: '/', replace: true });
      } else {
        setMessage({ tone: 'err', text: 'Hubungi Admin untuk mengatur ulang kata sandi Anda.' });
      }
    } catch (e) {
      setMessage({ tone: 'err', text: authErrorText(e) });
    } finally { setBusy(false); }
  }
  const titles = { masuk: 'Masuk', daftar: 'Buat akun', lupa: 'Lupa kata sandi' };
  return <div className="flex min-h-screen items-center justify-center bg-background px-4">
    <div className="w-full max-w-sm">
      <div className="mb-8 flex items-center gap-2 text-2xl font-semibold"><span className="brand-mark"><Layers3 size={22} strokeWidth={1.7} /></span>rapi<span className="text-primary">.</span></div>
      <h1 className="text-xl font-semibold">{titles[mode]}</h1>
      <p className="mt-1 text-sm text-muted-foreground">Anggaran RAP & pengajuan PR proyek.</p>
      <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); submit(new FormData(e.currentTarget)); }}>
        {mode === 'daftar' && <div className="space-y-2"><label htmlFor="name" className="text-sm font-medium">Nama</label><Input id="name" name="name" required maxLength={80} /></div>}
        <div className="space-y-2"><label htmlFor="email" className="text-sm font-medium">Email</label><Input id="email" name="email" type="email" required autoComplete="email" /></div>
        {mode !== 'lupa' && <div className="space-y-2"><label htmlFor="password" className="text-sm font-medium">Kata sandi</label><Input id="password" name="password" type="password" required minLength={4} autoComplete={mode === 'masuk' ? 'current-password' : 'new-password'} /></div>}
        {message && <p role="status" className={`text-sm ${message.tone === 'err' ? 'text-destructive' : 'text-primary'}`}>{message.text}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{mode === 'masuk' ? 'Masuk' : mode === 'daftar' ? 'Daftar' : 'Kirim tautan'}</Button>
      </form>
      <div className="mt-6 flex justify-between text-sm">
        {mode === 'masuk' ? <><button type="button" className="text-primary hover:underline" onClick={() => setMode('daftar')}>Buat akun</button><button type="button" className="text-muted-foreground hover:underline" onClick={() => setMode('lupa')}>Lupa kata sandi?</button></> : <button type="button" className="text-primary hover:underline" onClick={() => setMode('masuk')}>Kembali ke masuk</button>}
      </div>
    </div>
  </div>;
}
