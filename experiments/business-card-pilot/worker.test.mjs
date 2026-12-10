import assert from 'node:assert/strict';
import test from 'node:test';
import { fold, makeWorker, vcard } from './worker.mjs';

const card = {
  name: 'José O’Brien', first: 'José', last: 'O’Brien', company: 'A & B',
  title: 'Title\r\nINJECT:ignored', email: 'name@example.com', phone: '+1 (555) 012-3456',
  website: 'http:www.example.com', avatarVersion: 'avatar-version',
  logo: 'https://example.com/logo.png',
  offices: [{ office_name: 'Office', address_line1: '1, Main', city: 'Topeka', state: 'KS', zip: '66601' }, { office_name: 'Kansas City', phone: '(913) 227-4122' }],
};
const origin = 'https://pilot.example';
const photo = Buffer.alloc(500, 65).toString('base64');

test('contact file folds UTF-8 and embeds a JPEG by value', () => {
  const long = 'é'.repeat(80);
  const lines = fold(long).split('\r\n');
  assert(lines.every(line => Buffer.byteLength(line) <= 75));
  assert.equal(lines.join('').replaceAll(' ', ''), long);
  const contact = vcard(card, origin + '/', photo);
  assert(contact.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const unfolded = contact.replaceAll('\r\n ', '');
  assert(unfolded.includes('N:O’Brien;José;;;\r\n'));
  assert(unfolded.includes('TEL;TYPE=WORK,VOICE:9132274122'));
  assert(unfolded.includes('TEL;TYPE=CELL:+15550123456\r\n'));
  assert(unfolded.includes('URL;TYPE=WORK:https://www.example.com/\r\n'));
  assert(unfolded.includes(`PHOTO;ENCODING=b;TYPE=JPEG:${photo}\r\n`));
  assert(unfolded.includes('ADR;TYPE=WORK:;;1\\, Main;Topeka;KS;66601;\r\n'));
  assert(!unfolded.includes('\r\nINJECT:'));
  assert(!vcard({ name: 'Single' }, origin, '').includes('TEL;'));
});

test('public routes render initial metadata and recheck availability for assets', async (t) => {
  const imagePath = '/preview-version.jpg';
  const worker = makeWorker({
    imagePath, preview: 'QQ==', darkImagePath: '/preview-dark.jpg', darkPreview: 'Qg==', photo, name: card.name, title: card.title, company: card.company,
    avatarVersion: card.avatarVersion, logoSource: card.logo, banner: 'data:image/webp;base64,YQ==', script: '',
  });
  let active = true;
  let record = card;
  t.mock.method(globalThis, 'fetch', () => active ? Response.json(record) : new Response(null, { status: 404 }));
  const get = (path) => worker.fetch(new Request(origin + path));
  const page = await get('/');
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  assert(html.includes('A &amp; B'));
  assert(html.includes('Kansas City<br><a href="tel:9132274122">'));
  assert(html.includes(`property="og:image" content="${origin}${imagePath}"`));
  assert(!html.includes('id="share-tools"'));
  assert(html.includes('src="data:image/webp;base64,YQ=="'));
  record = { ...card, banner: 'https://example.com/custom.webp' };
  assert((await (await get('/')).text()).includes('src="https://example.com/custom.webp"'));
  const dark = await (await get('/?theme=dark')).text();
  assert(dark.includes('<body class="dark">'));
  assert(dark.includes(`content="${origin}/preview-dark.jpg"`));
  assert.equal(await (await get('/preview-dark.jpg')).text(), 'B');
  const darkShare = await (await get('/share?theme=dark&edit=appearance')).text();
  assert(darkShare.includes('aria-label="Card theme"'));
  assert(darkShare.includes(`${origin}/?theme=dark`));
  const share = await (await get('/share')).text();
  assert(share.includes('aria-label="Text My Card"'));
  assert(!html.includes('id="send-card"'));
  assert(html.includes('Add to Contacts'));
  assert(!share.includes('Add to Contacts'));
  assert(!share.includes('Other ways to save'));
  assert(!share.includes('Share image and link'));
  assert(share.includes('Contact links'));
  assert(share.includes(`rel="canonical" href="${origin}/"`));
  assert.equal((await get(imagePath)).headers.get('content-type'), 'image/jpeg');
  const inline = await get('/contact.vcf');
  assert.equal(inline.headers.get('content-type'), 'text/x-vcard');
  assert.match(inline.headers.get('content-disposition'), /^inline/);
  const download = await get('/contact.vcf?download=1');
  assert.equal(download.headers.get('content-type'), 'application/octet-stream');
  assert.match(download.headers.get('content-disposition'), /^attachment/);
  assert.equal(await inline.text(), await download.text());
  record = { ...card, avatarVersion: 'updated-avatar-version' };
  assert.equal((await get(imagePath)).status, 404);
  assert(!(await (await get('/contact.vcf')).text()).includes('PHOTO;'));
  active = false;
  for (const path of ['/', '/share', imagePath, '/contact.vcf']) {
    assert.equal((await get(path)).status, 404);
  }
});
