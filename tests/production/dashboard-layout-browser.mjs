import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const directory = await mkdtemp(join(tmpdir(), 'production-dashboard-'));
let browser;

try {
  await build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import { ProductionManagerDashboard } from './src/components/Production/ProductionManagerDashboard';
        createRoot(document.getElementById('root')).render(
          <main className="min-w-0 px-4"><ProductionManagerDashboard /></main>
        );
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    jsx: 'automatic',
    outfile: join(directory, 'app.js'),
    plugins: [{
      name: 'production-dashboard-fixture',
      setup(plugin) {
        plugin.onResolve({ filter: /^\.\/WorkOrderDetail$|lib\/supabase$|contexts\/AuthContext$/ }, () => ({
          path: 'fixture',
          namespace: 'production',
        }));
        plugin.onLoad({ filter: /.*/, namespace: 'production' }, () => ({
          contents: `
            export const WorkOrderDetail = () => null;
            export const useAuth = () => ({ profile: { id: 'manager' } });
            export const supabase = {
              from() {
                const query = new Proxy({}, {
                  get(_, key) {
                    if (key === 'then') return resolve => resolve({ data: [], count: 4 });
                    return () => query;
                  },
                });
                return query;
              },
            };
          `,
          loader: 'js',
        }));
      },
    }],
  });

  const cssFile = (await readdir('dist/assets')).find(file => /^index-.*\.css$/.test(file));
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage();
  await page.setContent('<!doctype html><div id="root"></div>');
  await page.addStyleTag({ content: await readFile(join('dist/assets', cssFile), 'utf8') });
  await page.addStyleTag({ content: await readFile(join(directory, 'app.css'), 'utf8') });
  await page.addScriptTag({ path: join(directory, 'app.js') });
  await page.getByRole('heading', { name: 'Production Dashboard' }).waitFor();

  for (const { width, sidebar, columns, stacked } of [
    { width: 320, sidebar: 0, columns: 2, stacked: true },
    { width: 390, sidebar: 0, columns: 2, stacked: true },
    { width: 768, sidebar: 0, columns: 4, stacked: true },
    { width: 1024, sidebar: 256, columns: 4, stacked: true },
    { width: 1194, sidebar: 0, columns: 4, stacked: false },
    { width: 1440, sidebar: 256, columns: 4, stacked: false },
    { width: 1440, sidebar: 0, columns: 8, stacked: false },
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('main').evaluate((main, inset) => { main.style.marginLeft = inset + 'px'; }, sidebar);
    const cards = await page.getByRole('region', { name: 'Production metrics' }).evaluate(grid =>
      [...grid.children].map(card => card.getBoundingClientRect().toJSON())
    );
    const label = width + 'px viewport, ' + sidebar + 'px sidebar';
    assert.equal(cards.length, 8, label);
    assert.equal(cards.filter(card => card.top === cards[0].top).length, columns, label);
    const jobs = await page.getByRole('heading', { name: 'Active Jobs', exact: true }).boundingBox();
    const top = await page.getByRole('heading', { name: 'Top Performers', exact: true }).boundingBox();
    assert.equal(top.y > jobs.y, stacked, label);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, label);
  }

  console.log('Production Dashboard fits iPhone, iPad and desktop widths with the sidebar open or closed.');
} finally {
  await browser?.close();
  await rm(directory, { recursive: true, force: true });
}
