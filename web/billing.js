const rupiah = new Intl.NumberFormat('id-ID');
const fmtIDR = amount => `Rp${rupiah.format(Number(amount) || 0)}`;
const fmtDate = value => value ? new Date(value).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const statusBadgeClass = status => {
  if (status === 'ACTIVE' || status === 'PAID') return 'b-ok';
  if (status === 'PENDING') return 'b-warn';
  if (status === 'EXPIRED' || status === 'REFUNDED' || status === 'CANCELLED' || status === 'SUSPENDED') return 'b-err';
  return 'b-mute';
};

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showNotice(message, isError = false) {
  const el = document.querySelector('#notice');
  el.textContent = message;
  el.classList.toggle('err', isError);
  el.hidden = false;
}

async function createOrder(slug, button) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Memproses...';
  try {
    const response = await fetch('/api/billing/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: slug, idempotencyKey: crypto.randomUUID() }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      showNotice(data.error || 'Gagal membuat pesanan.', true);
      button.disabled = false;
      button.textContent = original;
      return;
    }
    if (data.type === 'trial') {
      showNotice('Trial Play 3 hari berhasil diaktifkan! Lihat di Dashboard.');
    } else {
      showNotice(`Invoice ${data.invoice?.number || ''} berhasil dibuat (${fmtIDR(data.invoice?.amountIDR)}).`);
    }
    await loadBilling();
  } catch {
    showNotice('Tidak dapat terhubung ke server.', true);
    button.disabled = false;
    button.textContent = original;
  }
}

async function loadBilling() {
  const [plansRes, overviewRes] = await Promise.all([
    fetch('/api/plans', { credentials: 'same-origin' }),
    fetch('/api/billing/overview', { credentials: 'same-origin' }),
  ]);

  if (overviewRes.status === 401) {
    window.location.assign('/masuk?next=/billing');
    return;
  }

  const plansData = await plansRes.json().catch(() => ({ plans: [] }));
  const overview = await overviewRes.json().catch(() => ({}));
  if (!overviewRes.ok) {
    showNotice(overview.error || 'Gagal memuat data billing.', true);
    return;
  }

  const { user, invoices = [] } = overview;
  document.querySelector('#userName').textContent = user?.name || 'Customer';
  document.querySelector('#userEmail').textContent = user?.email || '';

  const trialClaimed = Boolean(user?.trialClaim);
  const grid = document.querySelector('#planGrid');
  grid.innerHTML = (plansData.plans || []).map(plan => {
    const cpu = (plan.cpuMilli / 1000).toLocaleString('id-ID');
    const ram = plan.memoryMiB >= 1024 ? `${plan.memoryMiB / 1024} GiB` : `${plan.memoryMiB} MiB`;
    const term = plan.isTrial ? `${plan.durationDays} hari` : '30 hari';
    const disabled = plan.isTrial && trialClaimed;
    const btnLabel = plan.isTrial
      ? (trialClaimed ? 'Sudah diklaim' : 'Aktifkan Trial Play')
      : `Buat Invoice ${plan.name}`;
    return `
      <article class="pcard${plan.isFeatured ? ' feat' : ''}">
        <h3>${escapeHtml(plan.name)}</h3>
        <p>${escapeHtml(plan.description)}</p>
        <div class="price">${fmtIDR(plan.priceIDR)} <span>/ ${term}</span></div>
        <ul>
          <li>${cpu} vCPU</li>
          <li>${ram} RAM</li>
          <li>${plan.maxSessions} sesi WhatsApp</li>
        </ul>
        <button type="button" class="btn ${plan.isFeatured ? 'btn-primary' : 'btn-ghost'} btn-sm" data-plan="${escapeHtml(plan.slug)}" ${disabled ? 'disabled' : ''}>
          ${btnLabel}
        </button>
      </article>`;
  }).join('');

  grid.querySelectorAll('[data-plan]').forEach(btn => {
    btn.addEventListener('click', () => createOrder(btn.dataset.plan, btn));
  });

  const invList = document.querySelector('#invList');
  if (!invoices.length) {
    invList.innerHTML = '<tr><td colspan="5" class="empty">Belum ada invoice. Pilih paket di atas untuk membuat tagihan pertama.</td></tr>';
  } else {
    invList.innerHTML = invoices.map(inv => `
      <tr>
        <td class="mono">${escapeHtml(inv.number)}</td>
        <td>${escapeHtml(inv.order?.plan?.name || 'Paket')}</td>
        <td>${fmtIDR(inv.amountIDR)}</td>
        <td><span class="badge ${statusBadgeClass(inv.status)}">${escapeHtml(inv.status)}</span></td>
        <td>${fmtDate(inv.dueAt)}</td>
      </tr>`).join('');
  }
}

document.querySelector('#btnLogout').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.assign('/masuk');
});

loadBilling();
