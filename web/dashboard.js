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

async function loadDashboard() {
  const response = await fetch('/api/billing/overview', { credentials: 'same-origin' });
  if (response.status === 401) {
    window.location.assign('/masuk?next=/dashboard');
    return;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const notice = document.querySelector('#notice');
    notice.textContent = data.error || 'Gagal memuat data dashboard.';
    notice.classList.add('err');
    notice.hidden = false;
    return;
  }

  const { user, subscriptions = [], invoices = [] } = data;
  document.querySelector('#userName').textContent = user?.name || 'Customer';
  document.querySelector('#userEmail').textContent = user?.email || '';

  const activeSubs = subscriptions.filter(s => s.status === 'ACTIVE').length;
  const pendingInvoices = invoices.filter(i => i.status === 'PENDING');
  const pendingTotal = pendingInvoices.reduce((sum, i) => sum + (Number(i.amountIDR) || 0), 0);

  document.querySelector('#kpiSubs').textContent = String(activeSubs);
  document.querySelector('#kpiPending').textContent = String(pendingInvoices.length);
  document.querySelector('#kpiPendingAmt').textContent = fmtIDR(pendingTotal);

  if (user?.trialClaim) {
    document.querySelector('#kpiTrial').textContent = user.trialClaim.status === 'ACTIVE' ? 'Aktif' : user.trialClaim.status;
    document.querySelector('#kpiTrialSub').textContent = `Berakhir ${fmtDate(user.trialClaim.expiresAt)}`;
  }

  const subList = document.querySelector('#subList');
  if (!subscriptions.length) {
    subList.innerHTML = '<p class="empty">Belum ada langganan. Pilih paket atau aktifkan trial Play 3 hari di halaman <a href="/billing" style="color:#1948c8;text-decoration:underline">Billing &amp; Paket</a>.</p>';
  } else {
    subList.innerHTML = subscriptions.map(sub => {
      const cpu = (sub.plan.cpuMilli / 1000).toLocaleString('id-ID');
      const ram = sub.plan.memoryMiB >= 1024 ? `${sub.plan.memoryMiB / 1024} GiB` : `${sub.plan.memoryMiB} MiB`;
      return `
        <article class="sub-item">
          <div class="sub-top">
            <div>
              <h3>${escapeHtml(sub.label || sub.plan.name)}</h3>
              <p class="sub-meta">${escapeHtml(sub.plan.slug)} · ${cpu} vCPU · ${ram} RAM · Berakhir ${fmtDate(sub.expiresAt)}</p>
            </div>
            <div class="status-row">
              <span class="status-group">Langganan <span class="badge ${statusBadgeClass(sub.status)}">${escapeHtml(sub.status)}</span></span>
              <span class="status-group">Container <span class="badge b-mute">Menunggu agent</span></span>
              <span class="status-group">WhatsApp <span class="badge b-warn">Unpaired</span></span>
            </div>
          </div>
        </article>`;
    }).join('');
  }

  const invList = document.querySelector('#invList');
  if (!invoices.length) {
    invList.innerHTML = '<tr><td colspan="5" class="empty">Belum ada invoice.</td></tr>';
  } else {
    invList.innerHTML = invoices.slice(0, 5).map(inv => `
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

loadDashboard();
