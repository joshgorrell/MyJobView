const store = 'https://bqtsuzvuvqvgidipbsis.supabase.co';
const cardEndpoint = store + '/functions/v1/business-card-pilot';
const security = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
};
const escape = (value = '') => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const vText = (value) => String(value ?? '').replace(/\\/g, '\\\\')
  .replace(/\r\n|[\r\n]/g, '\\n').replace(/([;,])/g, '\\$1');
const tel = (value) => String(value ?? '').trim().replace(/[^+0-9]/g, '');
function https(value) {
  if (!value) return '';
  try {
    const hostAndPath = value.trim().replace(/^https?:\/*/i, '');
    if (/^[a-z][a-z\d+.-]*:/i.test(hostAndPath)) return '';
    const url = new URL(`https://${hostAndPath}`);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export function fold(line) {
  const encoder = new TextEncoder();
  let result = '', bytes = 0;
  for (const char of line) {
    const count = encoder.encode(char).length;
    if (bytes + count > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += count;
  }
  return result;
}

export function vcard(card, url, photo) {
  const [given, ...rest] = card.name.trim().split(/\s+/);
  const office = card.offices?.find(item => item.address_line1);
  const address = office && [
    '', '', [office.address_line1, office.address_line2].filter(Boolean).join(' '),
    office.city, office.state, office.zip, '',
  ].map(vText).join(';');
  const lines = [
    'BEGIN:VCARD', 'VERSION:3.0',
    `FN:${vText(card.name)}`,
    `N:${vText(card.last || rest.join(' '))};${vText(card.first || given)};;;`,
    card.company && `ORG:${vText(card.company)}`,
    card.title && `TITLE:${vText(card.title)}`,
    tel(card.phone) && `TEL;TYPE=CELL:${tel(card.phone)}`,
    ...[...new Set((card.offices ?? []).map(item => tel(item.phone)))]
      .filter(number => number && number !== tel(card.phone))
      .map(number => `TEL;TYPE=WORK,VOICE:${number}`),
    card.email && `EMAIL;TYPE=INTERNET,WORK:${vText(card.email)}`,
    https(card.website) && `URL;TYPE=WORK:${vText(https(card.website))}`,
    `URL:${vText(url)}`,
    address && `ADR;TYPE=WORK:${address}`,
    photo && `PHOTO;ENCODING=b;TYPE=JPEG:${photo}`,
    'END:VCARD',
  ];
  return lines.filter(Boolean).map(fold).join('\r\n') + '\r\n';
}

function render(card, url, image, avatar, banner, isSharePage, theme, editAppearance) {
  const title = `${card.name} | ${card.company}`;
  const description = [card.title, card.company].filter(Boolean).join(' · ');
  const message = `Great meeting you! This is ${card.name} with ${card.company}. Here’s my contact information.\n\n${url}`;
  const actions = [
    [tel(card.phone) && `tel:${tel(card.phone)}`, 'Call'],
    [tel(card.phone) && `sms:${tel(card.phone)}`, 'Text'],
    [card.email && `mailto:${encodeURIComponent(card.email).replace('%40', '@')}`, 'Email'],
    [https(card.website), 'Website'], [https(card.linkedin), 'LinkedIn'],
  ].filter(([href]) => href).map(([href, label]) => `<a href="${escape(href)}">${label}</a>`).join('');
  const img = (src, alt, classname) => src ? `<img class="${classname}" src="${escape(src)}" alt="${escape(alt)}">` : '';
  const offices = (card.offices ?? []).map(office => {
    const city = [office.city, [office.state, office.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const address = [office.address_line1, office.address_line2, city].filter(Boolean);
    const phone = tel(office.phone);
    if (!address.length && !phone) return '';
    const lines = [office.office_name, ...address].filter(Boolean).map(escape);
    if (phone) lines.push(`<a href="tel:${phone}">${escape(office.phone)}</a>`);
    return `<address>${lines.join('<br>')}</address>`;
  }).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${escape(url)}">
${https(card.logo) ? `<link rel="icon" href="${escape(https(card.logo))}">` : ''}
<meta property="og:type" content="website">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:site_name" content="${escape(card.company)}">
<meta property="og:url" content="${escape(url)}">
${image ? `<meta property="og:image" content="${escape(image)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">` : ''}
<style>
*{box-sizing:border-box}body{margin:0;background:#edf1f6;color:#142337;font:16px/1.5 system-ui,sans-serif}
main{max-width:31rem;margin:clamp(0px,4vw,44px) auto;background:white;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px #13223812}
header,section{padding:16px 24px}details{margin:0 0 14px;padding:8px 0}header{background:#f6f8fb}.logo{width:min(215px,65%);height:auto;display:block}
.banner{width:100%;height:clamp(128px,32vw,176px);object-fit:cover;display:block}.avatar{width:96px;height:96px;object-fit:cover;border-radius:50%}
h1{font-size:1.9rem;line-height:1.15;margin:6px 0}p{margin:0 0 14px;overflow-wrap:anywhere}
a,button{color:#124878}.primary{display:block;text-align:center;background:#153f64;color:white;padding:12px;border-radius:9px;text-decoration:none;font-weight:650}
nav{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:10px}nav a{padding:6px 0}
address{font-style:normal;margin-top:12px}details{border-top:1px solid #e4e9ef}summary{cursor:pointer}
button,textarea{font:inherit;margin-top:8px}button{background:#f3f7fb;border:1px solid #a9bbcd;border-radius:6px;padding:8px}
output{display:block}textarea{width:100%}
header{position:relative}.send-icon{position:absolute;top:50%;right:20px;transform:translateY(-50%);width:44px;height:44px;margin:0;padding:0;border:0;background:transparent;cursor:pointer}
.send-icon svg{display:block;margin:auto}
body.dark{color-scheme:dark;background:#0b111b;color:#edf3fb}
.dark main{background:#151f30;box-shadow:0 8px 32px #0006}.dark header{background:#111a29}
.dark header .logo{background:#f6f8fb;padding:6px 10px;border-radius:8px}
.dark a,.dark button{color:#a5d7ff}.dark .primary{background:#91c8f4;color:#102237}
.dark details{border-color:#37475e}.dark button:not(.send-icon){background:#202e43;border-color:#536681}
.theme-picker{display:flex;gap:16px;align-items:center;margin:0 0 16px}
</style></head><body class="${theme}"><main>
<header>${img(https(card.logo), card.company, 'logo')}
${isSharePage ? `<button type="button" id="send-card" class="send-icon" aria-label="Text My Card" title="Text My Card" hidden>
<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 7 17m15-15-5 20-5-10-10-5 20-5Z"/></svg>
</button>` : ''}</header>
${img(banner, '', 'banner')}
<section>${img(avatar, card.name, 'avatar')}
<h1>${escape(card.name)}</h1><p>${escape(description)}</p>
${editAppearance ? `<nav class="theme-picker" aria-label="Card theme">
<a href="/share?edit=appearance" ${theme === 'light' ? 'aria-current="true"' : ''}>Light</a>
<a href="/share?edit=appearance&amp;theme=dark" ${theme === 'dark' ? 'aria-current="true"' : ''}>Dark</a>
</nav>` : ''}
${isSharePage ? `<div id="share-tools" data-message="${escape(message)}">
<output aria-live="polite"></output>
<textarea hidden readonly aria-label="Prepared message"></textarea>
</div><script type="module" src="/share.js"></script>` : ''}
${isSharePage ? '' : `<a class="primary" href="/contact.vcf">Add to Contacts</a>
<details><summary>Other ways to save</summary>
<a href="/contact.vcf?download=1" download="business-card.vcf">Download contact file</a>
<button id="share-contact" hidden>Share contact file</button>
<output id="contact-status" aria-live="polite"></output>
</details><script type="module" src="/contact.js"></script>`}
<nav aria-label="Contact links">${actions}</nav>
${card.bio ? `<p>${escape(card.bio)}</p>` : ''}${offices}</section>
</main></body></html>`;
}

export function makeWorker(artwork) {
  return {
    async fetch(request) {
      const requestUrl = new URL(request.url);
      const { pathname, origin } = requestUrl;
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: security });
      const theme = requestUrl.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
      const editAppearance = pathname === '/share' && requestUrl.searchParams.get('edit') === 'appearance';
      const previewRequest = [artwork.imagePath, artwork.darkImagePath].includes(pathname);
      if (!previewRequest && !['/', '/share', '/share.js', '/contact.js', '/contact.vcf'].includes(pathname)) {
        return new Response('Business card unavailable', { status: 404, headers: security });
      }
      const respond = (body, headers, status = 200) => new Response(request.method === 'HEAD' ? null : body, {
        status, headers: { ...security, ...headers },
      });
      if (pathname === '/share.js') return respond(artwork.script, { 'Content-Type': 'text/javascript; charset=utf-8' });

      if (pathname === '/contact.js') return respond(artwork.contactScript, { 'Content-Type': 'text/javascript; charset=utf-8' });

      let card;
      try {
        const lookup = await fetch(cardEndpoint, { signal: AbortSignal.timeout(7000) });
        if (lookup.status === 404) return respond('This business card is no longer available.', {}, 404);
        if (!lookup.ok) throw new Error('Lookup unavailable');
        card = await lookup.json();
      } catch {
        return respond('This business card is temporarily unavailable.', {}, 503);
      }

      const matchesPhoto = card.avatarVersion === artwork.avatarVersion;
      const matchesImage = matchesPhoto && card.logo === artwork.logoSource
        && card.name === artwork.name && card.title === artwork.title && card.company === artwork.company;
      const imageUrl = matchesImage ? origin + (theme === 'dark' ? artwork.darkImagePath : artwork.imagePath) : '';
      if (previewRequest) {
        const bytes = pathname === artwork.darkImagePath ? artwork.darkPreview : artwork.preview;
        return matchesImage
          ? respond(Uint8Array.from(atob(bytes), c => c.charCodeAt(0)), { 'Content-Type': 'image/jpeg' })
          : respond('Business card image unavailable', {}, 404);
      }
      if (pathname === '/contact.vcf') {
        const download = requestUrl.searchParams.get('download') === '1';
        return respond(vcard(card, origin + '/', matchesPhoto ? artwork.photo : ''), {
          'Content-Type': download ? 'application/octet-stream' : 'text/x-vcard',
          'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="business-card.vcf"`,
        });
      }
      return respond(render(card, origin + (theme === 'dark' ? '/?theme=dark' : '/'), imageUrl, matchesPhoto ? 'data:image/jpeg;base64,' + artwork.photo : '', https(card.banner) || artwork.banner, pathname === '/share', theme, editAppearance), { 'Content-Type': 'text/html; charset=utf-8' });
    },
  };
}
