const panel = document.querySelector('#share-tools');
const message = panel.dataset.message;
const status = panel.querySelector('output');
const button = document.querySelector('#send-card');

button.hidden = false;
button.addEventListener('click', async () => {
  const data = { text: message };
  if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
    try {
      await navigator.share(data);
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(message);
    status.textContent = 'Message copied. Open Messages and paste it into a new text.';
  } catch {
    const fallback = panel.querySelector('textarea');
    fallback.hidden = false;
    fallback.value = message;
    fallback.select();
  }
});
