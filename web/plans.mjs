const plans = [
  { id: 'play', name: 'Play', price: 0, term: '3 hari', cpu: '0,25 vCPU', memory: '256 MiB RAM', use: 'Untuk mencoba pairing dan menjalankan bot ringan.' },
  { id: 'starter', name: 'Starter', price: 45000, term: 'bulan', cpu: '0,5 vCPU', memory: '512 MiB RAM', use: 'Untuk bot balasan otomatis dan kebutuhan harian.' },
  { id: 'medium', name: 'Medium', price: 89000, term: 'bulan', cpu: '1 vCPU', memory: '1 GiB RAM', use: 'Untuk bot dengan lebih banyak percakapan dan fitur.' },
  { id: 'high', name: 'High', price: 159000, term: 'bulan', cpu: '2 vCPU', memory: '2 GiB RAM', use: 'Untuk bot dengan beban lebih tinggi dan kebutuhan integrasi.' },
];

const rupiah = new Intl.NumberFormat('id-ID');
const price = plan => `Rp${rupiah.format(plan.price)}`;
const limits = plan => `<ul class="limits"><li>${plan.cpu}</li><li>${plan.memory}</li><li>1 sesi WhatsApp</li></ul>`;

export function renderPlans() {
  return plans.map(plan => `
    <article class="plan${plan.id === 'starter' ? ' plan-primary' : ''}">
      <h3>${plan.name}</h3>
      <p class="plan-use">${plan.use}</p>
      <p class="plan-price"><strong>${price(plan)}</strong><span> / ${plan.term}</span></p>
      ${limits(plan)}
      <a class="button ${plan.id === 'starter' ? 'button-light' : 'button-outline'}" href="/daftar?paket=${plan.id}">
        ${plan.id === 'play' ? 'Coba Play' : `Pilih ${plan.name}`} <span class="arrow-up" aria-hidden="true"></span>
      </a>
    </article>`).join('');
}

export function renderPlanSummary(id) {
  const plan = plans.find(item => item.id === id);
  if (!plan) return '';
  return `<aside class="plan-summary" aria-label="Paket dipilih">
    <div><strong>${plan.name}</strong><span>${price(plan)} / ${plan.term}</span></div>
    ${limits(plan)}
  </aside>`;
}
