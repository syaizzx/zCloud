const form = document.querySelector('#auth-form');
const statusEl = document.querySelector('.form-status');
const submitBtn = document.querySelector('#auth-submit');

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.style.color = isError ? '#b42318' : '#0f7b53';
  statusEl.hidden = false;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const mode = form.dataset.mode;
  const plan = form.dataset.plan || '';
  const isRegister = mode === 'register';
  const originalLabel = submitBtn.textContent;
  const next = new URLSearchParams(window.location.search).get('next') || '';

  const payload = {
    email: document.querySelector('#email').value.trim(),
    password: document.querySelector('#password').value,
  };
  if (isRegister) {
    payload.name = document.querySelector('#name').value.trim();
    if (plan) payload.plan = plan;
  } else if (next) {
    payload.next = next;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = isRegister ? 'Membuat akun...' : 'Memeriksa...';
  statusEl.hidden = true;

  try {
    const response = await fetch(isRegister ? '/api/auth/register' : '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setStatus(data.error || 'Gagal memproses permintaan. Silakan coba lagi.', true);
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
      return;
    }
    setStatus(isRegister ? 'Akun berhasil dibuat. Mengalihkan...' : 'Berhasil masuk. Mengalihkan...', false);
    window.location.assign(data.redirectTo || '/dashboard');
  } catch {
    setStatus('Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.', true);
    submitBtn.disabled = false;
    submitBtn.textContent = originalLabel;
  }
});
