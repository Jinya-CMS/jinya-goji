document.querySelector('[data-copy-json]')?.addEventListener('click', async (event) => {
  const json = document.querySelector('[data-json]');
  if (!json || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(json.textContent);
    event.currentTarget.textContent = 'Copied';
  } catch {
    event.currentTarget.textContent = 'Copy failed';
  }
});