'use client';

import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

const key = 'zcloud-theme';

export function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(key);
    const selected = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = selected ? 'dark' : 'light';
    setDark(selected);
  }, []);

  function toggle() {
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem(key, next);
    setDark(!dark);
  }

  return <button type="button" className="zc-theme" aria-label={dark ? 'Gunakan tema terang' : 'Gunakan tema gelap'} onClick={toggle}>
    {dark ? <Sun size={17} /> : <Moon size={17} />}
  </button>;
}
