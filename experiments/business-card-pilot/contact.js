const button = document.querySelector('#share-contact');
if (navigator.share && navigator.canShare) {
  fetch('/contact.vcf?download=1').then(async response => {
    if (!response.ok) return;
    const file = new File([await response.arrayBuffer()], 'business-card.vcf', { type: 'text/x-vcard' });
    const data = { files: [file] };
    if (!navigator.canShare(data)) return;
    button.hidden = false;
    button.addEventListener('click', async () => {
      try {
        await navigator.share(data);
      } catch (error) {
        if (error.name !== 'AbortError') {
          document.querySelector('#contact-status').textContent = 'Use Download contact file, or open this card in Safari.';
        }
      }
    });
  }).catch(() => {});
}
