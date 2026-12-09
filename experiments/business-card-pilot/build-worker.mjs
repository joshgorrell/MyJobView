import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [directory, lookupPath, output, bannerPath] = process.argv.slice(2);
if (!directory || !lookupPath || !output || !bannerPath) {
  throw new Error('Provide generated artwork directory, approved card lookup JSON, Worker output directory, and the existing Electronic Life WebP banner.');
}
const worker = await readFile(new URL('./worker.mjs', import.meta.url), 'utf8');
const script = await readFile(new URL('./share.js', import.meta.url), 'utf8');
const contactScript = await readFile(new URL('./contact.js', import.meta.url), 'utf8');
const preview = await readFile(join(directory, 'business-card-light.jpg'));
const darkPreview = await readFile(join(directory, 'business-card.jpg'));
const contact = await readFile(join(directory, 'contact.jpg'));
const card = JSON.parse(await readFile(lookupPath, 'utf8'));
if (!card.avatar || !card.logo || card.name !== 'Josh Gorrell' || card.company !== 'Electronic Life') {
  throw new Error('Expected the approved active Electronic Life pilot card.');
}
const previewPath = bytes => `/preview-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.jpg`;
const banner = await readFile(bannerPath);
const artwork = {
  banner: `data:image/webp;base64,${banner.toString('base64')}`,
  imagePath: previewPath(preview),
  darkImagePath: previewPath(darkPreview),
  darkPreview: darkPreview.toString('base64'),
  preview: preview.toString('base64'),
  photo: contact.toString('base64'),
  avatarVersion: createHash('sha256').update(card.avatar).digest('hex'),
  logoSource: card.logo,
  name: card.name,
  title: card.title,
  company: card.company,
  script,
  contactScript,
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'index.js'), `${worker}\nexport default makeWorker(${JSON.stringify(artwork)});\n`);
