// Optional Chromium regression check. Only use disposable QA storage states.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const sizes = [[360, 800], [390, 844], [412, 915], [768, 1024], [1366, 768], [1920, 1080]];

async function check(browser, origin, role, width, height, colorScheme) {
  const admin = role === 'admin';
  const context = await browser.newContext({
    viewport: { width, height }, colorScheme, reducedMotion: 'reduce',
    storageState: path.join(process.env.ZCLOUD_QA_BROWSER_DIR, role + '.json'),
    serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin || ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'].includes(url.origin)
        ? route.continue() : route.abort();
    });
    await context.addInitScript({ path: require.resolve('axe-core/axe.min.js') });
    const page = await context.newPage();
    await page.goto(origin + (admin ? '/panel' : '/billing'));
    await page.locator('main table tbody tr td').first().waitFor();
    await page.getByRole('heading', { name: admin ? 'Instance pelanggan' : 'Riwayat Invoice' }).waitFor();
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, colorScheme);
    const issues = await page.evaluate(async () => {
      await document.fonts.ready;
      const problems = [];
      if (document.documentElement.scrollWidth > innerWidth) problems.push('viewport overflow');
      for (const table of document.querySelectorAll('main table')) {
        const pane = table.parentElement;
        if (pane.scrollWidth > pane.clientWidth + 1) problems.push('table overflow');
      }
      const result = await window.axe.run(document.querySelector('main'), {
        runOnly: { type: 'rule', values: ['color-contrast'] },
      });
      for (const rule of result.violations) problems.push(rule.id);
      return problems;
    });
    const label = [role, width, height, colorScheme].join(' ');
    assert.deepEqual(issues, [], label);
    console.log('PASS', label);
  } finally {
    await context.close();
  }
}

async function main() {
  const origin = process.env.ZCLOUD_QA_ORIGIN;
  const url = new URL(origin);
  assert.ok(url.origin === origin && url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port,
    'Use a loopback QA origin with an explicit port');
  const browser = await chromium.launch();
  try {
    for (const [width, height] of sizes) {
      for (const theme of ['light', 'dark']) {
        for (const role of ['buyer', 'admin']) await check(browser, origin, role, width, height, theme);
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error.name, error.message.split('\n')[0]);
  process.exitCode = 1;
});
