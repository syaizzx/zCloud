'use client';

import { useState } from 'react';
import { Globe, Github, MessageCircle } from 'lucide-react';
import { panelRequest } from '@/lib/instances';

export type OAuthProvider = { id: 'google' | 'github' | 'discord'; label: string };
const icons = { google: Globe, github: Github, discord: MessageCircle };
const outcomes: Record<string, string> = {
  cancelled: 'Autorisasi dibatalkan.',
  failed: 'Gagal menyelesaikan autentikasi. Coba lagi.',
  unverified: 'Provider belum mengonfirmasi email akun Anda.',
  'link-required': 'Email ini sudah punya akun zCloud. Masuk dengan metode yang ada, lalu tautkan provider di halaman Akun.',
  'signup-required': 'Akun ini belum tertaut. Buka halaman Daftar untuk membuat akun baru.',
  'already-linked': 'Provider ini sudah ditautkan.',
  mismatch: 'Masuk ulang dan pilih akun provider dengan email yang sama.',
  closed: 'Pendaftaran akun sedang ditutup.',
  linked: 'Akun berhasil ditautkan.',
};

export function oauthMessage(result: string | null) {
  return result && Object.hasOwn(outcomes, result) ? outcomes[result] : '';
}

export function OAuthButtons({ providers, intent, plan }: {
  providers: OAuthProvider[];
  intent: 'login' | 'register' | 'link';
  plan?: string;
}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function start(provider: OAuthProvider) {
    setBusy(provider.id);
    setError('');
    try {
      const { url } = await panelRequest<{ url: string }>(`/api/auth/oauth/${provider.id}/start`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ intent, plan }),
      });
      window.location.assign(url);
    } catch (reason) {
      setError((reason as Error).message);
      setBusy('');
    }
  }

  if (!providers.length) return null;
  return <div className="space-y-2">
    {providers.map(provider => {
      const Icon = icons[provider.id];
      const label = intent === 'link' ? 'Tautkan' : intent === 'register' ? 'Daftar dengan' : 'Masuk dengan';
      return <button key={provider.id} type="button" className="zc-btn w-full" disabled={Boolean(busy)}
        onClick={() => void start(provider)}>
        <Icon size={16} aria-hidden="true" />{busy === provider.id ? 'Mengalihkan…' : `${label} ${provider.label}`}
      </button>;
    })}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
  </div>;
}
