import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export const Route = createFileRoute('/reset-password')({
  head: () => ({ meta: [{ title: 'Atur ulang kata sandi · rapi' }, { name: 'description', content: 'Buat kata sandi baru.' }] }),
  component: ResetPage,
});

function ResetPage() {
  const [error, setError] = useState('');
  return <div className="flex min-h-screen items-center justify-center bg-background px-4">
    <form className="w-full max-w-sm space-y-4" onSubmit={(e) => {
      e.preventDefault();
      setError('Hubungi Admin untuk mengatur ulang kata sandi Anda.');
    }}>
      <h1 className="text-xl font-semibold">Kata sandi baru</h1>
      <div className="space-y-2"><label htmlFor="password" className="text-sm font-medium">Kata sandi</label><Input id="password" name="password" type="password" required minLength={6} autoComplete="new-password" /></div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full">Simpan</Button>
    </form>
  </div>;
}
