import { recoveryInfo } from './api.js';
const form = document.querySelector('#recovery-form');
const status = document.querySelector('#recovery-status');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  try { status.textContent = (await recoveryInfo(document.querySelector('#email').value.trim())).message; }
  catch (error) { status.textContent = error.message; }
  finally { status.hidden = false; button.disabled = false; }
});
