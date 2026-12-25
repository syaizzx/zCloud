const form = document.querySelector('form');
const status = document.querySelector('.form-status');

form.addEventListener('submit', event => {
  event.preventDefault();
  status.textContent = 'Akses akun belum tersedia. Data pada formulir ini tidak dikirim.';
  status.hidden = false;
});
