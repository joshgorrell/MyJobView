import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const directory = await mkdtemp(join(tmpdir(), 'stage-layout-'));
let browser;

try {
  await build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import { PipelineStageOverview } from './src/components/Sales/PipelineStageOverview';
        import ContractOnboarding from './src/components/Finance/ContractOnboarding';
        const noop = () => {};
        createRoot(document.getElementById('root')).render(
          <main className="min-w-0 px-5">
            <PipelineStageOverview canViewLeads canViewProposals canViewSalesOrders
              prospectRefresh={0} onOpenRecord={noop} onOpenLeads={noop} onOpenProposals={noop}
              onOpenSalesOrders={noop} onOpenProspect={noop} onAddProspect={noop} />
            <ContractOnboarding />
          </main>
        );
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    jsx: 'automatic',
    outfile: join(directory, 'app.js'),
    plugins: [{
      name: 'stage-layout-fixtures',
      setup(plugin) {
        plugin.onResolve({ filter: /^\.\/supabase$|lib\/supabase$|contexts\/AuthContext$/ }, () => ({
          path: 'fixture',
          namespace: 'stage-layout',
        }));
        plugin.onLoad({ filter: /.*/, namespace: 'stage-layout' }, () => ({
          contents: `
            export const useAuth = () => ({ profile: { role: 'admin' } });
            export const supabase = {
              from: () => ({ select() { return this; }, in() { return this; }, async order() { return { data: [] }; } }),
              channel: () => ({ on() { return this; }, subscribe() { return this; } }),
              removeChannel() {},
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
  await page.addScriptTag({ path: join(directory, 'app.js') });

  const boards = ['Sales pipeline stages', 'Contract status stages'].map(name => page.getByRole('region', { name }));
  for (const width of [390, 768, 820, 1024, 1194, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const board of boards) {
      await board.locator(':scope > :nth-child(4)').waitFor();
      const layout = await board.evaluate(el => ({
        x: [...el.children].map(card => card.getBoundingClientRect().left),
        y: [...el.children].map(card => card.getBoundingClientRect().top),
        overflows: el.scrollWidth > el.clientWidth,
      }));
      assert.equal(layout.x.length, 4);
      if (width < 640) {
        assert.ok(layout.y.every((y, i) => i === 0 || y > layout.y[i - 1]));
      } else {
        assert.ok(layout.x.every((x, i) => i === 0 || x > layout.x[i - 1]));
        assert.ok(layout.y.every(y => y === layout.y[0]));
      }
      assert.equal(layout.overflows, width >= 640 && width < 900, `Board scrolling at ${width}px`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }

  const [pipeline] = boards;
  await page.getByRole('button', { name: 'Choose visible pipeline stages' }).click();
  await page.getByRole('checkbox', { name: 'Leads' }).uncheck();
  assert.equal(await pipeline.locator(':scope > section').count(), 3);
  await pipeline.getByRole('button', { name: /^Prospects/ }).click();
  assert.equal(await pipeline.locator(':scope > section').count(), 1);
  await pipeline.getByRole('button', { name: /^Back to Pipeline/ }).click();
  assert.equal(await pipeline.locator(':scope > section').count(), 3);
  console.log('PASS: both stage boards at phone, iPad portrait and landscape, and desktop widths.');
} finally {
  await browser?.close();
  await rm(directory, { recursive: true, force: true });
}
