const panel = document.querySelector('#share-tools');
const message = panel.dataset.message;
const imageUrl = panel.dataset.image;
const status = panel.querySelector('output');

panel.hidden = false;
async function handoff(data) {
  if (!navigator.share || (navigator.canShare && !navigator.canShare(data))) {
    status.textContent = 'Use Copy message, then paste it into Messages.';
    return;
  }
  try {
    await navigator.share(data);
  } catch (error) {
    if (error.name !== 'AbortError') {
      status.textContent = 'Use Copy message, then paste it into Messages.';
    }
  }
}

panel.querySelector('#share-link').addEventListener('click', () => handoff({ text: message }));
panel.querySelector('#copy-message').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(message);
    status.textContent = 'Message copied. Paste it into Messages.';
  } catch {
    const fallback = panel.querySelector('textarea');
    fallback.hidden = false;
    fallback.value = message;
    fallback.select();
  }
});

// Prepare the attachment before the tap to preserve transient user activation.
if (imageUrl && navigator.canShare) {
  fetch(imageUrl).then(async (response) => {
    if (!response.ok) return;
    const files = [new File([await response.blob()], 'Electronic-Life-business-card.jpg', { type: 'image/jpeg' })];
    const data = { files, text: message };
    if (!navigator.canShare({ files }) || !navigator.canShare(data)) return;
    const button = panel.querySelector('#share-image');
    button.hidden = false;
    button.addEventListener('click', () => handoff(data));
  }).catch(() => {});
}
