export function passwordError(password: string, admin = false) {
  const min = admin ? 12 : 8;
  if (Array.from(password).length < min || password.length > 128) return `Gunakan ${min}–128 karakter.`;
  if (!/\p{L}/u.test(password) || !/[0-9]/.test(password)) return 'Sertakan minimal satu huruf dan satu angka (0–9).';
  return null;
}
