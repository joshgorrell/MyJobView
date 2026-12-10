const liveOrigin = 'https://elife.myjobview.com';
const pilotOrigin = 'https://mjv-el-card-pilot.josh463206.chatgpt.site';
const cardPath = '/josh';
const paths = new Set(['/', '/share', '/share.js', '/contact.js', '/contact.vcf']);
const scripts = {
  "/share.js": "const panel = document.querySelector('#share-tools');\nconst message = panel.dataset.message;\nconst status = panel.querySelector('output');\nconst button = document.querySelector('#send-card');\n\nbutton.hidden = false;\nbutton.addEventListener('click', async () => {\n  const data = { text: message };\n  if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {\n    try {\n      await navigator.share(data);\n      return;\n    } catch (error) {\n      if (error.name === 'AbortError') return;\n    }\n  }\n  try {\n    await navigator.clipboard.writeText(message);\n    status.textContent = 'Message copied. Open Messages and paste it into a new text.';\n  } catch {\n    const fallback = panel.querySelector('textarea');\n    fallback.hidden = false;\n    fallback.value = message;\n    fallback.select();\n  }\n});\n",
  "/contact.js": "const button = document.querySelector('#share-contact');\nif (navigator.share && navigator.canShare) {\n  fetch('/josh/contact.vcf?download=1').then(async response => {\n    if (!response.ok) return;\n    const file = new File([await response.arrayBuffer()], 'business-card.vcf', { type: 'text/x-vcard' });\n    const data = { files: [file] };\n    if (!navigator.canShare(data)) return;\n    button.hidden = false;\n    button.addEventListener('click', async () => {\n      try {\n        await navigator.share(data);\n      } catch (error) {\n        if (error.name !== 'AbortError') {\n          document.querySelector('#contact-status').textContent = 'Use Download contact file, or open this card in Safari.';\n        }\n      }\n    });\n  }).catch(() => {});\n}\n"
};
const responseHeaders = [
  'content-type', 'content-disposition', 'content-security-policy',
  'x-content-type-options', 'x-robots-tag', 'referrer-policy',
];

export const config = { path: ['/josh', '/josh/*'] };

function htmlForLiveCard(html) {
  return html
    .replaceAll(pilotOrigin + '/', liveOrigin + cardPath + '/')
    .replaceAll(liveOrigin + cardPath + '/?', liveOrigin + cardPath + '?')
    .replaceAll(liveOrigin + cardPath + '/"', liveOrigin + cardPath + '"')
    .replace(/\b(href|src)="\/(?=share(?:\?|\.js)|contact\.(?:js|vcf))/g, `$1="${cardPath}/`);
}

function unavailable() {
  return new Response('This business card is temporarily unavailable.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export default async function electronicLifeCard(request, context) {
  const url = new URL(request.url);
  const path = url.pathname.slice(cardPath.length) || '/';
  const preview = /^\/preview-[0-9a-f]{16}\.jpg$/.test(path);
  if (url.origin !== liveOrigin || !/^\/josh(?:\/|$)/.test(url.pathname) || (!paths.has(path) && !preview)) {
    return context.next();
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }

  if (Object.hasOwn(scripts, path)) {
    return new Response(request.method === 'HEAD' ? null : scripts[path], {
      headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }

  const upstream = new URL(pilotOrigin + path);
  for (const key of ['theme', 'edit', 'download']) {
    const value = url.searchParams.get(key);
    if (value !== null) upstream.searchParams.set(key, value);
  }

  try {
    // Start a fresh request so MJV cookies and authorization never reach the pilot host.
    const response = await fetch(upstream, {
      method: request.method, redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (response.status >= 500) return unavailable();

    const headers = new Headers({ 'Cache-Control': 'no-store' });
    for (const key of responseHeaders) {
      const value = response.headers.get(key);
      if (value) headers.set(key, value);
    }
    let body = request.method === 'HEAD' ? null : response.body;
    if (body && response.ok) {
      if (path === '/' || path === '/share') {
        const html = await response.text();
        if (!html.includes('property="og:url"') || !html.includes(pilotOrigin + '/')) return unavailable();
        const nonce = crypto.randomUUID();
        const script = path === '/share' ? '/share.js' : '/contact.js';
        headers.set('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src https: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
        body = htmlForLiveCard(html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ''))
          .replace('</body>', `<script type="module" nonce="${nonce}" src="${cardPath}${script}"></script></body>`);
      } else if (path === '/contact.vcf') {
        // Unfold only the web-card URL. Leave photo folding and the other fields intact.
        body = (await response.text()).replace(/^URL:[^\r\n]*(?:\r\n[ \t][^\r\n]*)*/gm, line => (
          line.replace(/\r\n[ \t]/g, '') === `URL:${pilotOrigin}/`
            ? `URL:${liveOrigin}${cardPath}`
            : line
        ));
      }
    }
    return new Response(body, { status: response.status, headers });
  } catch {
    return unavailable();
  }
}
