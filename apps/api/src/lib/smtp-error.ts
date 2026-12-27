// Never forward raw SMTP responses, addresses or credentials to logs or the browser.
export function smtpError(reason: unknown) {
  const { code, responseCode, command } = (reason ?? {}) as { code?: string; responseCode?: number; command?: string };
  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534)
    return 'Login SMTP ditolak. Periksa username dan sandi. Untuk Gmail, gunakan alamat lengkap dan Sandi Aplikasi Google.';
  if (['EDNS', 'ENOTFOUND', 'EAI_AGAIN'].includes(code ?? ''))
    return 'Host SMTP tidak ditemukan. Periksa nama host dan DNS VPS.';
  if (code === 'EPRIVATE') return 'Host SMTP harus mengarah ke alamat IP publik.';
  if (code === 'ETLS' || /CERT|TLS|SELF_SIGNED/.test(code ?? ''))
    return 'Verifikasi TLS gagal. Periksa sertifikat, nama host, dan pilihan enkripsi.';
  if (['ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENETUNREACH'].includes(code ?? ''))
    return 'Koneksi SMTP gagal. Periksa host, enkripsi, port, dan izin koneksi keluar VPS.';
  if (command === 'MAIL FROM') return 'Alamat pengirim ditolak. Gunakan alamat atau alias yang terverifikasi.';
  if (command === 'RCPT TO') return 'Alamat penerima ditolak oleh server SMTP.';
  if (responseCode && responseCode >= 400 && responseCode < 500) return 'Server SMTP sementara menolak pengiriman. Coba lagi nanti.';
  return 'Pengiriman gagal. Periksa batas pengiriman dan kebijakan penyedia SMTP.';
}
