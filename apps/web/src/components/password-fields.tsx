'use client';

import { useState } from 'react';
import { Check, Eye, EyeOff, X } from 'lucide-react';

function rules(password: string, min: number) {
  return [
    { label: `${min}–128 karakter`, met: Array.from(password).length >= min && password.length <= 128 },
    { label: '1 huruf', met: /\p{L}/u.test(password) },
    { label: '1 angka', met: /[0-9]/.test(password) },
  ];
}

export function passwordProblem(password: string, confirmation: string, min = 8) {
  if (rules(password, min).some(rule => !rule.met)) return 'Lengkapi syarat kata sandi yang ditandai ×.';
  if (password !== confirmation) return 'Konfirmasi kata sandi belum sama.';
}

export function PasswordFields({ login = false, name = 'password', label = 'Kata sandi', min = 8 }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [visible, setVisible] = useState([false, false]);
  const mismatch = confirmation.length > 0 && confirmation !== password;
  const criteria = rules(password, min);
  return <>
    {(login ? [label] : [label, 'Konfirmasi kata sandi']).map((title, index) => {
      const id = index ? 'confirmation' : name;
      const invalid = !login && (index ? mismatch : !!password && criteria.some(rule => !rule.met));
      return <div key={id} className="min-w-0">
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{title}</label>
        <div className="relative">
          <input id={id} name={id} required type={visible[index] ? 'text' : 'password'} maxLength={128}
            autoComplete={login ? 'current-password' : 'new-password'} aria-invalid={invalid}
            aria-describedby={login ? undefined : index ? 'confirmation-result' : 'password-help'}
            value={index ? confirmation : password}
            onChange={event => (index ? setConfirmation : setPassword)(event.target.value)}
            className="w-full rounded-xl border border-slate-300 py-2.5 pl-3.5 pr-12 text-sm outline-none focus:border-[#1948c8] focus:ring-2 focus:ring-blue-100" />
          <button type="button" aria-label={`${visible[index] ? 'Sembunyikan' : 'Tampilkan'} ${title.toLowerCase()}`}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-600"
            onClick={() => setVisible(values => values.map((shown, i) => i === index ? !shown : shown))}>
            {visible[index] ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {!login && (index === 0 ?
          <ul id="password-help" aria-live="polite" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {criteria.map(({ label, met }) => <li key={label} className={`flex items-center gap-1 ${met ? 'zc-pass-ok' : password ? 'zc-pass-error' : 'text-slate-600'}`}>
              {met ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
              <span className="sr-only">{met ? 'Terpenuhi' : 'Belum terpenuhi'}</span>{label}
            </li>)}
          </ul> :
          <p id="confirmation-result" aria-live="polite" className={`mt-1 min-h-4 text-xs ${mismatch ? 'zc-pass-error' : 'zc-pass-ok'}`}>
            {confirmation && (mismatch ? 'Kata sandi belum sama.' : 'Kata sandi cocok.')}
          </p>)}
      </div>;
    })}
  </>;
}
