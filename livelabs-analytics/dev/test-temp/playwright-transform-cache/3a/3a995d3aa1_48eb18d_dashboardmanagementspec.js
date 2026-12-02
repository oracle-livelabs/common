"use strict";

const {
  test,
  expect
} = require('@playwright/test');
const {
  spawn,
  execFileSync
} = require('node:child_process');
const {
  once
} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  randomBytes
} = require('node:crypto');
const root = path.resolve(__dirname, '../..');
let service, runtime, baseURL;
const password = randomBytes(24).toString('hex');
const reportId = 'b'.repeat(64);
test.beforeAll(async () => {
  runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'analytics-admin-regression-'));
  // Exercise the actual pinned report renderer, without importing private run data.
  const reportDir = path.join(runtime, 'jenkins-reports', reportId);
  fs.mkdirSync(reportDir, {
    recursive: true
  });
  const summary = {
    runId: 'admin-shell-fixture',
    runType: 'regression',
    startedAt: '2026-11-08T08:00:00Z',
    status: 'passed',
    durationMs: 1000,
    counts: {
      total: 1,
      passed: 1,
      failed: 0
    },
    failures: [],
    failureCategories: [],
    sections: [],
    catalogItems: [{
      key: 'workshop:123',
      catalogItem: {
        id: '123',
        livelabsId: '123',
        type: 'workshop',
        title: 'Admin layout fixture'
      },
      status: 'passed',
      counts: {
        total: 1,
        passed: 1
      },
      tests: [{
        title: 'Preview content',
        status: 'passed'
      }]
    }]
  };
  const source = path.join(runtime, 'fixture.json');
  fs.writeFileSync(source, JSON.stringify(summary));
  execFileSync('node', ['dev/scripts/render-jenkins-report.mjs', source, reportDir], {
    cwd: root,
    windowsHide: true
  });
  fs.writeFileSync(path.join(reportDir, 'manifest.json'), JSON.stringify({
    id: reportId,
    runId: summary.runId,
    startedAt: summary.startedAt,
    runType: 'regression',
    items: 1,
    counts: summary.counts,
    sourceFile: 'fixture.json',
    renderer: 'pinned fixture',
    sourceSha256: 'fixture',
    groupedIdentities: []
  }));
  const script = `
import importlib.util, os, sys
from pathlib import Path
from http.server import ThreadingHTTPServer
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path('dev/scripts').resolve()))
spec = importlib.util.spec_from_file_location('admin_regression_server', 'dev/scripts/admin-server.py')
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)
app.STATE = Path(os.environ['ANALYTICS_TEST_STATE'])
app.DATABASE = app.STATE / 'admin.sqlite3'
app.JENKINS_ARCHIVE = app.STATE / 'jenkins-reports'
app.initialize()
app.configure('regression-reviewer', os.environ['ANALYTICS_TEST_PASSWORD'])
server = ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
port = server.server_address[1]
server.allowed_hosts = {f'127.0.0.1:{port}'}
server.public_origin = None
print(f'http://127.0.0.1:{port}', flush=True)
server.serve_forever()
`;
  service = spawn('python', ['-X', 'utf8', '-u', '-c', script], {
    cwd: root,
    windowsHide: true,
    env: {
      ...process.env,
      ANALYTICS_TEST_STATE: runtime,
      ANALYTICS_TEST_PASSWORD: password,
      LIVELABS_DASHBOARD_STATUS_STATE_FILE: path.join(runtime, 'dashboard-status-state.json')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  baseURL = await new Promise((resolve, reject) => {
    let output = '',
      diagnostics = '';
    service.stderr.on('data', chunk => {
      diagnostics += chunk;
    });
    service.stdout.on('data', chunk => {
      output += chunk;
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (url) resolve(url[0]);
    });
    service.once('error', reject);
    service.once('exit', code => reject(new Error(`Isolated Admin service exited (${code}): ${diagnostics}`)));
  });
});
test('Admin tables and saved Jenkins reports load the shared table theme', async ({
  page
}, testInfo) => {
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  for (const width of [1440, 390]) {
    await page.setViewportSize({
      width,
      height: 1000
    });
    for (const [route, selector] of [['inventory', '#inventory-table thead th'], ['status-settings', '#definitions-panel .data-table thead th'], [`jenkins/report/${reportId}/summary.html`, '.result-table-head']]) {
      await page.goto(`${baseURL}/admin/${route}`, {
        waitUntil: 'networkidle'
      });
      const header = page.locator(selector).first();
      const styles = await header.evaluate(el => {
        const s = getComputedStyle(el);
        return {
          background: s.backgroundColor,
          color: s.color,
          font: s.fontSize,
          weight: s.fontWeight
        };
      });
      expect(styles).toEqual({
        background: 'rgb(237, 243, 242)',
        color: 'rgb(49, 86, 93)',
        font: '12px',
        weight: '600'
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`shared-${route.split('/')[0]}-${width}.png`),
        animations: 'disabled'
      });
    }
  }
});
test('every Admin page shares compact navigation, responsive layout and working report views', async ({
  page
}, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  const pages = [['status-settings', 'Status settings'], ['review-process', 'Review process'], ['inventory', 'Portfolio inventory'], ['inventory/author-contributor-gaps', 'Missing contact'], ['jenkins', 'Jenkins reports']];
  for (const width of [1440, 390]) {
    await page.setViewportSize({
      width,
      height: 1000
    });
    for (const [route, title] of pages) {
      await page.goto(`${baseURL}/admin/${route}`);
      await expect(page.locator('html')).not.toHaveClass(/page-loading/);
      await expect(page.locator('h1')).toHaveText(title);
      await expect(page.locator('.analytics-nav a')).toHaveText(['Status settings', 'Review process', 'Portfolio inventory', 'Missing contact', 'Jenkins reports']);
      expect(await page.locator('.analytics-nav a').evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual(['/admin/status-settings', '/admin/review-process', '/admin/inventory', '/admin/inventory/author-contributor-gaps', '/admin/jenkins']);
      await expect(page.locator('.analytics-nav a[aria-current="page"]')).toHaveText(title);
      await expect(page.locator('.analytics-shell-layout a').filter({
        hasText: /^Back to dashboard$/
      })).toHaveCount(1);
      if (route === 'status-settings' || route === 'review-process') await expect(page.locator('main a[href^="/dashboard/"]')).toHaveText('Open Disable now');else await expect(page.locator('main a[href^="/dashboard/"]')).toHaveCount(0);
      if (route === 'inventory/author-contributor-gaps') {
        await expect(page.locator('#coverage-filter-disclosure')).toHaveCount(0);
        await expect(page.locator('.coverage-filter-group')).toHaveCount(4);
        await expect(page.locator('.coverage-filter-group legend')).toHaveText(['Search and contact', 'Catalog', 'Publishing', 'Ownership and source']);
        await expect(page.locator('#gap-type option').filter({
          hasText: /^unknown$/i
        })).toHaveCount(0);
        const alignment = await page.locator('.coverage-filter-group').evaluateAll(groups => groups.flatMap(group => [...group.querySelectorAll('label')].map(label => {
          const control = label.querySelector('input,select');
          const labelBox = label.getBoundingClientRect();
          const controlBox = control?.getBoundingClientRect();
          return {
            aligned: !!control && Math.abs(controlBox.left - labelBox.left) < 1 && controlBox.right <= labelBox.right + 1
          };
        })));
        expect(alignment.length).toBeGreaterThan(0);
        expect(alignment.every(item => item.aligned)).toBe(true);
      }
      if (route === 'inventory') {
        await expect(page.locator('#inventory-filter-disclosure')).toHaveCount(0);
        await expect(page.locator('.inventory-filter-group')).toHaveCount(3);
        await expect(page.locator('.inventory-filter-group legend')).toHaveText(['Find and review', 'Publishing', 'Ownership and cleanup']);
        const alignment = await page.locator('.inventory-filter-group').evaluateAll(groups => groups.flatMap(group => [...group.querySelectorAll('label')].map(label => {
          const control = label.querySelector('input,select');
          const labelBox = label.getBoundingClientRect();
          const controlBox = control?.getBoundingClientRect();
          return {
            aligned: !!control && Math.abs(controlBox.left - labelBox.left) < 1 && controlBox.right <= labelBox.right + 1
          };
        })));
        expect(alignment.length).toBeGreaterThan(0);
        expect(alignment.every(item => item.aligned)).toBe(true);
      }
      if (width < 950) {
        await expect(page.locator('.analytics-navigation')).not.toHaveAttribute('open', '');
        await page.locator('.analytics-navigation > summary').click();
        await expect(page.getByRole('link', {
          name: 'Back to dashboard',
          exact: true
        })).toBeVisible();
        await page.locator('.analytics-navigation > summary').click();
      }
      const header = page.locator('.admin-hero, .analytics-report-content > header');
      expect((await header.boundingBox()).height).toBeLessThan(width === 390 ? 320 : 225);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${route} overflows at ${width}`).toBe(true);
      await expect(page.getByText('Unable to load this page', {
        exact: true
      })).not.toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`${route}-${width}.png`),
        fullPage: true,
        animations: 'disabled'
      });
      if (route === 'status-settings') {
        await page.getByRole('tab', {
          name: 'Assigned items',
          exact: true
        }).click();
        await expect(page.getByRole('tab', {
          name: 'Assigned items',
          exact: true
        })).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#assignment-form')).toBeVisible();
        await page.getByRole('tab', {
          name: 'Status definitions',
          exact: true
        }).click();
      }
      if (route === 'jenkins') {
        await expect(page.locator('[data-item-search]')).toBeVisible();
        await page.locator('[data-item-search]').fill('Admin layout fixture');
        await expect(page.locator('.result-row').first()).toBeVisible();
        await page.getByRole('link', {
          name: /Retest List/
        }).click();
        await expect(page.locator('h1')).toHaveText('Jenkins retest list');
        await expect(page.locator('.analytics-nav a[aria-current="page"]')).toHaveText('Jenkins reports');
        await page.screenshot({
          path: testInfo.outputPath(`jenkins-retest-${width}.png`),
          fullPage: true
        });
        await page.getByRole('link', {
          name: 'All runs',
          exact: true
        }).click();
        await expect(page.locator('#report-version')).toBeEnabled();
        await expect(page.locator('#open-report')).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath(`jenkins-history-${width}.png`),
          fullPage: true
        });
      }
    }
  }
  // Optional local visual review of an existing run. Only immutable report files
  // are copied into the disposable test service; its real database is never used.
  if (process.env.ANALYTICS_UI_SAVED_REPORT_REVIEW === '1') {
    const archive = path.join(root, '.private/admin/jenkins-reports');
    const saved = fs.readdirSync(archive).find(name => /^[a-f0-9]{64}$/.test(name));
    expect(saved).toBeTruthy();
    const target = path.join(runtime, 'jenkins-reports', saved);
    fs.mkdirSync(target);
    for (const name of ['manifest.json', 'summary.html', 'retest-list.html', 'hub-ui.css']) {
      fs.copyFileSync(path.join(archive, saved, name), path.join(target, name));
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({
        width,
        height: 1000
      });
      await page.goto(`${baseURL}/admin/jenkins/report/${saved}/summary.html`);
      await expect(page.locator('.result-row').first()).toBeVisible();
      await page.locator('[data-item-filter]').selectOption('priority:P1');
      await page.locator('.result-row > summary').first().click();
      await expect(page.locator('.result-row[open]').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`jenkins-saved-run-${width}.png`),
        fullPage: true,
        animations: 'disabled'
      });
    }
  }
  expect((await page.request.get(`${baseURL}/admin/user-settings`)).status()).toBe(404);
  expect((await page.request.get(`${baseURL}/admin-assets/user-settings.js`)).status()).toBe(404);
  expect((await page.request.get(`${baseURL}/api/admin/users`)).status()).toBe(404);
  await page.goto(`${baseURL}/admin/status-settings`);
  await page.locator('.analytics-navigation > summary').click();
  await page.getByRole('button', {
    name: 'Sign out',
    exact: true
  }).click();
  await expect(page).toHaveURL(`${baseURL}/admin`);
  expect((await page.request.get(`${baseURL}/api/admin/session`)).status()).toBe(401);
  expect(errors).toEqual([]);
});
test('Review process assigns Admin-defined findings and publishes them to author details and Disable now', async ({
  page
}) => {
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  await page.goto(`${baseURL}/admin/review-process`, {
    waitUntil: 'networkidle'
  });
  await expect(page.locator('h1')).toHaveText('Review process');
  await expect(page.locator('#finding-type-rows')).toContainText('Security information visible in an image');
  await expect(page.locator('#finding-type-rows')).toContainText('Outdated UI screenshot');
  await page.locator('#finding-type-label').fill('Missing alternative text');
  await page.locator('#finding-type-priority').selectOption('P2');
  await page.locator('#finding-type-description').fill('An informative image has no useful text alternative.');
  await page.getByRole('button', {
    name: 'Create finding type',
    exact: true
  }).click();
  await expect(page.locator('#finding-type-rows')).toContainText('Missing alternative text');
  await page.getByRole('tab', {
    name: 'Assigned findings',
    exact: true
  }).click();
  await page.locator('#finding-item-search').fill('4336');
  await page.locator('#finding-item-results [data-select-id="4336"]').click();
  await page.locator('#finding-type-select').selectOption({
    label: 'Security information visible in an image (P1)'
  });
  await page.locator('#finding-title').fill('Security information visible in screenshot');
  await page.locator('#finding-location').fill('Lab 1 screenshot');
  await page.locator('#finding-description').fill('Blur the visible account information and replace it with a synthetic value.');
  await page.getByRole('button', {
    name: 'Save finding',
    exact: true
  }).click();
  await expect(page.locator('#finding-assignment-rows')).toContainText('Security information visible in screenshot');
  await page.goto(`${baseURL}/search/?livelabs_id=4336`, {
    waitUntil: 'networkidle'
  });
  await expect(page.locator('[aria-label="Review updates"]')).toContainText('Security information visible in an image');
  await expect(page.locator('[aria-label="Review updates"]')).toContainText('Blur the visible account information');
  await page.goto(`${baseURL}/dashboard/?view=retirement`, {
    waitUntil: 'networkidle'
  });
  await page.locator('[data-page-size-for="retirement-review-table"]').first().selectOption('100');
  const row = page.locator('#retirement-review-table tr[data-livelabs-id="4336"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-column-label="Errors Found"]')).toContainText('1 error');
  await page.goto(`${baseURL}/dashboard/?view=at-risk`, {
    waitUntil: 'networkidle'
  });
  const p3Id = await page.locator('#at-risk-table').evaluate(table => {
    const disableIds = new Set([...document.querySelectorAll('#retirement-review-table tr[data-livelabs-id]')].map(item => item.dataset.livelabsId));
    return [...table.querySelectorAll('tr[data-livelabs-id]')].map(item => item.dataset.livelabsId).find(id => id && !disableIds.has(id));
  });
  expect(p3Id).toBeTruthy();
  await page.goto(`${baseURL}/admin/review-process`, {
    waitUntil: 'networkidle'
  });
  await page.getByRole('tab', {
    name: 'Assigned findings',
    exact: true
  }).click();
  await page.locator('#finding-item-search').fill(p3Id);
  await page.locator(`#finding-item-results [data-select-id="${p3Id}"]`).click();
  await page.locator('#finding-type-select').selectOption({
    label: 'Outdated UI screenshot (P3)'
  });
  await page.locator('#finding-title').fill('Screenshot shows an outdated interface');
  await page.locator('#finding-location').fill('Lab screenshot');
  await page.locator('#finding-description').fill('Replace this image with a current screenshot.');
  await page.getByRole('button', {
    name: 'Save finding',
    exact: true
  }).click();
  await page.goto(`${baseURL}/dashboard/?view=at-risk`, {
    waitUntil: 'networkidle'
  });
  await page.locator('[data-page-size-for="at-risk-table"]').first().selectOption('100');
  const p3Row = page.locator(`#at-risk-table tr[data-livelabs-id="${p3Id}"]`);
  await expect(p3Row).toBeVisible();
  await expect(p3Row.locator('[data-column-label="Errors Found"]')).toContainText('P3 · Outdated UI screenshot');
  await expect(page.locator(`#retirement-review-table tr[data-livelabs-id="${p3Id}"]`)).toHaveCount(0);
  await page.goto(`${baseURL}/search/?livelabs_id=${p3Id}`, {
    waitUntil: 'networkidle'
  });
  await expect(page.locator('[aria-label="Review updates"]')).toContainText('Replace this image with a current screenshot.');
});
test('Missing contact and portfolio filters stay expanded, grouped and aligned', async ({
  page
}) => {
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  const pages = [{
    route: 'inventory/author-contributor-gaps',
    groups: '.coverage-filter-group',
    legends: ['Search and contact', 'Catalog', 'Publishing', 'Ownership and source'],
    type: '#gap-type'
  }, {
    route: 'inventory',
    groups: '.inventory-filter-group',
    legends: ['Find and review', 'Publishing', 'Ownership and cleanup']
  }];
  for (const width of [1440, 390]) {
    await page.setViewportSize({
      width,
      height: 1000
    });
    for (const item of pages) {
      await page.goto(`${baseURL}/admin/${item.route}`);
      await expect(page.locator(item.groups)).toHaveCount(item.legends.length);
      await expect(page.locator(`${item.groups} legend`)).toHaveText(item.legends);
      await expect(page.getByText('Additional filters', {
        exact: true
      })).toHaveCount(0);
      await expect(page.getByText('More filters', {
        exact: true
      })).toHaveCount(0);
      if (item.type) {
        await expect(page.locator(`${item.type} option`).first()).toHaveText('All types');
        await expect(page.locator(`${item.type} option`).filter({
          hasText: /^unknown$/i
        })).toHaveCount(0);
      }
      const aligned = await page.locator(item.groups).evaluateAll(groups => groups.flatMap(group => [...group.querySelectorAll('label')].map(label => {
        const control = label.querySelector('input,select');
        const labelBox = label.getBoundingClientRect();
        const controlBox = control?.getBoundingClientRect();
        const groupBox = group.getBoundingClientRect();
        return !!control && Math.abs(controlBox.left - labelBox.left) < 1 && controlBox.right <= labelBox.right + 1 && controlBox.right <= groupBox.right + 1;
      })));
      expect(aligned.length).toBeGreaterThan(0);
      expect(aligned.every(Boolean)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
  }
  const gapsHtml = fs.readFileSync(path.join(root, 'dev/admin/author-contributor-gaps.html'), 'utf8');
  expect(gapsHtml).not.toMatch(/class="coverage-results-toolbar\s+<div/);
  const inventoryHtml = fs.readFileSync(path.join(root, 'dev/admin/inventory.html'), 'utf8');
  expect(inventoryHtml).not.toMatch(/class="inventory-table-tools\s+<div/);
});
test('Admin inventory searches, filters types, pages and opens the correct record controls', async ({
  page
}) => {
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  const payload = await (await page.request.get(`${baseURL}/api/admin/inventory`)).json();
  await page.goto(`${baseURL}/admin/inventory`);
  await expect(page.locator('html')).not.toHaveClass(/page-loading/);
  await expect(page.locator('#inventory-count')).toHaveText(`${payload.records.length.toLocaleString()} records`);
  await expect(page.locator('#inventory-rows tr')).toHaveCount(10);
  const typeOptions = await page.locator('#inventory-type option').allTextContents();
  expect(typeOptions).not.toContain('Unknown');
  expect(typeOptions).toContain('LiveStacks only');
  const liveStackFields = new Set(['livestack industry', 'livestack content role', 'livestack repository', 'livestack repository path', 'livestack github url']);
  const isLiveStack = record => /\blive\s*stacks?\b/i.test(record.title || '') || [...(record.details || []), ...(record.values || [])].some(pair => Array.isArray(pair) && liveStackFields.has(String(pair[0] || '').trim().toLocaleLowerCase()) && String(pair[1] || '').trim());
  const liveStackRecords = payload.records.filter(isLiveStack);
  expect(liveStackRecords.length).toBe(28);
  await page.locator('#inventory-type').selectOption('__live_stacks__');
  await expect(page.locator('#inventory-count')).toHaveText('28 records');
  const visibleStackIds = await page.locator('#inventory-rows tr td:nth-child(2)').allTextContents();
  expect(visibleStackIds.every(id => liveStackRecords.some(record => String(record.livelabsId || '—') === id))).toBe(true);
  await page.locator('#inventory-type').selectOption('');
  await expect(page.locator('#inventory-table th').first()).toHaveText('#');
  await expect(page.locator('#inventory-sort, #inventory-sort-direction')).toHaveCount(0);
  expect(await page.locator('.inventory-table-tools').evaluate(node => Boolean(node.compareDocumentPosition(document.querySelector('#inventory-table')) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  for (const kind of ['Workshop', 'Sprint']) {
    await page.locator('#inventory-type').selectOption(kind);
    const expected = payload.records.filter(r => r.type === kind);
    await expect(page.locator('#inventory-count')).toHaveText(expected.length.toLocaleString() + ' records');
    expect(await page.locator('#inventory-rows tr').evaluateAll((rows, kind) => rows.every(row => row.cells[5].textContent === kind), kind)).toBe(true);
    const topPagination = page.locator('.inventory-table-tools');
    await topPagination.locator('[data-inventory-page-action="next"]').click();
    await expect(topPagination.locator('[data-inventory-page-label]')).toContainText('Page 2 of');
    await expect(page.locator('#inventory-rows tr').first().locator('td').first()).toHaveText('11');
    await topPagination.locator('[data-inventory-page-action="previous"]').click();
    await expect(topPagination.locator('[data-inventory-page-label]')).toContainText('Page 1 of');
  }
  await page.locator('#inventory-type').selectOption('');
  const titleSort = page.locator('#inventory-table th[data-inventory-sort-key="title"] button');
  await titleSort.click();
  await expect(titleSort.locator('xpath=..')).toHaveAttribute('aria-sort', 'ascending');
  await page.locator('[data-inventory-page-size]').first().selectOption('25');
  await page.locator('[data-inventory-page-action="next"]').first().click();
  const visibleIds = await page.locator('#inventory-rows tr td:nth-child(2)').allTextContents();
  await page.locator('.table-export-dropdown summary').click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', {
    name: 'JSON (.json)',
    exact: true
  }).click();
  const exported = JSON.parse(fs.readFileSync(await (await downloaded).path(), 'utf8'));
  expect(exported.pagination).toMatchObject({
    page: 2,
    pageSize: 25,
    exportedRows: 25
  });
  expect(exported.rows.map(row => String(row['LiveLabs ID']))).toEqual(visibleIds);
  expect(exported.rows.map(row => row['#'])).toEqual(Array.from({
    length: 25
  }, (_, index) => index + 26));
  await expect(page.locator('#inventory-export-status')).toContainText('25 visible page rows exported');
  await page.locator('[data-inventory-page-size]').first().selectOption('10');
  await expect(page.locator('#inventory-export-status')).toBeEmpty();
  const target = payload.records.find(r => r.livelabsId === '3570');
  for (const query of [target.title, target.owner]) {
    await page.locator('#inventory-search').fill(query);
    await expect(page.locator('#inventory-rows tr').filter({
      hasText: target.title
    }).first()).toBeVisible();
  }
  await page.locator('#inventory-search').fill(target.title);
  await page.locator('#inventory-rows tr').filter({
    hasText: target.title
  }).getByRole('button', {
    name: 'Manage',
    exact: true
  }).click();
  await expect(page.locator('#policy-editor')).toBeVisible();
  await expect(page.locator('#policy-record')).toContainText(target.title);
  await page.locator('#policy-cancel').click();
  await expect(page.locator('#policy-editor')).toBeHidden();
  await page.locator('#inventory-search').fill('zz-no-such-item');
  await expect(page.locator('#inventory-rows')).toContainText('No records match these filters');
});
test.afterAll(async () => {
  if (service && service.exitCode === null) {
    const stopped = once(service, 'exit');
    service.kill();
    await stopped;
  }
  if (runtime && path.dirname(runtime) === path.resolve(os.tmpdir()) && path.basename(runtime).startsWith('analytics-admin-regression-')) {
    fs.rmSync(runtime, {
      recursive: true,
      force: true
    });
  }
});
test('Status settings defines priorities and assigns a status to a public item', async ({
  page
}, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  const {
    csrf
  } = await (await page.request.get(`${baseURL}/api/admin/session`)).json();
  const inventory = await (await page.request.get(`${baseURL}/inventory/data/public_portfolio_inventory.json`)).json();
  await page.goto(`${baseURL}/dashboard/?view=retirement`);
  const firstDisableRow = page.locator('#retirement-review-table tbody tr[data-filter-row="true"][data-livelabs-id]').first();
  await expect(firstDisableRow).toBeVisible();
  const firstDisableId = await firstDisableRow.getAttribute('data-livelabs-id');
  const record = inventory.records.find(item => String(item.livelabsId) === firstDisableId && ['workshop', 'sprint'].includes(String(item.type).toLowerCase()));
  expect(record).toBeTruthy();
  await page.goto(`${baseURL}/admin/status-settings`);
  await expect(page.locator('#status-message')).toContainText('Loaded saved status settings');
  await expect(page.locator('.analytics-nav a')).toHaveText(['Status settings', 'Review process', 'Portfolio inventory', 'Missing contact', 'Jenkins reports']);
  await page.locator('#status-label').fill('Owner contacted');
  await page.locator('#status-description').fill('The content owner has been contacted about the next cleanup step.');
  await page.locator('#status-priority').selectOption('high');
  await expect(page.locator('#status-code-preview')).toHaveText('owner_contacted');
  await page.locator('#status-save').click();
  await expect(page.locator('#status-definition-rows')).toContainText('owner_contacted');
  await expect(page.locator('#status-definition-rows')).toContainText('High');
  await expect(page.locator('#status-definition-rows .priority-high')).toBeVisible();
  await page.getByRole('tab', {
    name: 'Assigned items',
    exact: true
  }).click();
  await page.locator('#item-search').fill(String(record.livelabsId));
  await expect(page.locator('#item-results')).toContainText(record.title);
  await page.locator(`[data-select-id="${record.livelabsId}"]`).click();
  await page.locator('#assignment-status').selectOption('owner_contacted');
  await page.locator('#assignment-save').click();
  const assignmentRow = page.locator('#status-assignment-rows tr').filter({
    hasText: record.title
  });
  await expect(assignmentRow).toContainText('Owner contacted');
  await expect(assignmentRow.getByRole('link', {
    name: 'Open details'
  })).toHaveAttribute('href', new RegExp(`livelabs_id=${record.livelabsId}`));
  const publicState = await (await page.request.get(`${baseURL}/api/dashboard-admin-state`)).json();
  expect(publicState.state.statusAssignments).toContainEqual({
    livelabsId: String(record.livelabsId),
    code: 'owner_contacted'
  });
  expect(JSON.stringify(publicState)).not.toContain('tagDefinitions');
  await page.goto(`${baseURL}/search/?livelabs_id=${encodeURIComponent(String(record.livelabsId))}`);
  const detailStatus = page.locator('#search-workshop-view [data-summary-key="status"]');
  await expect(detailStatus.locator('.dashboard-status-badge')).toHaveText('Owner contacted');
  await expect(page.locator('body > .term-tooltip').filter({
    hasText: 'The content owner has been contacted'
  })).toHaveCount(1);
  await page.screenshot({
    path: testInfo.outputPath('status-on-author-details.png'),
    fullPage: true
  });
  await page.goto(`${baseURL}/dashboard/?view=retirement`);
  const dashboardStatusCell = page.locator(`#retirement-review-table tbody tr[data-livelabs-id="${record.livelabsId}"] [data-column-label="Status"]`);
  await expect(dashboardStatusCell.locator('.dashboard-status-badge')).toHaveText('Owner contacted');
  await page.goto(`${baseURL}/admin/status-settings`);
  await page.setViewportSize({
    width: 390,
    height: 844
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  for (const route of ['/admin/dashboard-management', '/admin/review']) {
    const response = await page.request.get(`${baseURL}${route}`, {
      maxRedirects: 0
    });
    expect(response.status()).toBe(302);
    expect(response.headers().location).toBe('/admin/status-settings');
  }
  const cleared = await page.request.post(`${baseURL}/api/admin/status-state`, {
    headers: {
      Origin: baseURL,
      'X-CSRF-Token': csrf
    },
    data: {
      statusDefinitions: [],
      statusAssignments: []
    }
  });
  expect(cleared.ok()).toBe(true);
  expect(errors).toEqual([]);
});
test('removed Review tools are unavailable while inventory cleanup review remains', async ({
  page
}) => {
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  const {
    csrf
  } = await (await page.request.get(`${baseURL}/api/admin/session`)).json();
  for (const route of ['/admin/governance', '/admin/panel', '/admin-assets/panel.js']) {
    expect((await page.request.get(`${baseURL}${route}`)).status(), route).toBe(404);
  }
  for (const endpoint of ['/api/admin/snapshots', '/api/admin/compare', '/api/admin/quality', '/api/admin/snapshot']) {
    expect((await page.request.get(`${baseURL}${endpoint}`)).status(), endpoint).toBe(404);
  }
  const capture = await page.request.post(`${baseURL}/api/admin/snapshots`, {
    headers: {
      Origin: baseURL,
      'X-CSRF-Token': csrf
    },
    data: {
      action: 'capture'
    }
  });
  expect(capture.status()).toBe(404);
  expect((await page.request.get(`${baseURL}/api/admin/cleanup-review`)).ok()).toBe(true);
});
test('sign-in opens Status settings and protects the Admin inventory', async ({
  page
}, testInfo) => {
  const scriptErrors = [];
  page.on('pageerror', error => scriptErrors.push(error.message));
  expect((await page.request.get(`${baseURL}/api/admin/inventory`)).status()).toBe(401);
  await page.goto(`${baseURL}/admin?next=${encodeURIComponent('/admin/status-settings')}`);
  await expect(page.locator('html')).not.toHaveClass(/page-loading/);
  await expect(page.locator('.rail')).toHaveCount(0);
  await expect(page.getByRole('link', {
    name: 'Back to dashboard',
    exact: true
  })).toHaveCount(1);
  await page.screenshot({
    path: testInfo.outputPath('sign-in.png'),
    fullPage: true
  });
  await page.getByLabel('Username', {
    exact: true
  }).fill('regression-reviewer');
  await page.getByLabel('Password', {
    exact: true
  }).fill(password);
  await page.getByRole('button', {
    name: 'Sign in',
    exact: true
  }).click();
  await expect(page).toHaveURL(`${baseURL}/admin/status-settings`);
  await page.goto(`${baseURL}/admin/status-settings`);
  await expect(page.locator('#status-message')).toContainText('Loaded saved status settings');
  await expect(page.getByText('Unable to load this page', {
    exact: true
  })).not.toBeVisible();
  const inventoryResponse = await page.request.get(`${baseURL}/api/admin/inventory`);
  expect(inventoryResponse.ok()).toBe(true);
  const inventory = await inventoryResponse.json();
  const publicInventory = await (await page.request.get(`${baseURL}/inventory/data/public_portfolio_inventory.json`)).json();
  const record = publicInventory.records.find(item => item.livelabsId && item.title && ['workshop', 'sprint'].includes(String(item.type).toLowerCase()));
  expect(record).toBeTruthy();
  await page.getByRole('tab', {
    name: 'Assigned items',
    exact: true
  }).click();
  await page.locator('#item-search').fill(record.livelabsId);
  await expect(page.locator('#item-results')).toContainText(record.title);
  expect((await page.request.get(`${baseURL}/inventory/data/portfolio_inventory.json`)).status()).toBe(404);
  expect(scriptErrors).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath('status-settings.png'),
    fullPage: true
  });
  await page.goto(`${baseURL}/admin/inventory`);
  await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.length.toLocaleString()} records`);
  await expect(page.locator('#inventory-rows tr')).toHaveCount(10);
  await expect(page.locator('#inventory-table thead th').filter({
    hasText: /^(LiveLabs ID|WMS ID|Title|Author \/ owner)$/
  })).toHaveText(['LiveLabs ID', 'WMS ID', 'Title', 'Author / owner']);
  for (const kind of ['Workshop', 'Sprint']) {
    await page.locator('#inventory-type').selectOption(kind);
    await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.filter(r => r.type === kind).length.toLocaleString()} records`);
    const kinds = await page.locator('#inventory-rows tr td:nth-child(6)').allTextContents();
    expect(kinds.every(value => value === kind)).toBe(true);
  }
  await page.locator('#inventory-type').selectOption('');
  await expect(page.locator('#inventory-search')).toBeVisible();
  const contactRecord = inventory.records.find(record => (record.details || []).some(pair => Array.isArray(pair) && /support contact|workshop owner/i.test(String(pair[0])) && String(pair[1] || '').trim()));
  if (contactRecord) {
    const contactValue = contactRecord.details.find(pair => Array.isArray(pair) && /support contact|workshop owner/i.test(String(pair[0])) && String(pair[1] || '').trim())[1];
    await page.locator('#inventory-search').click();
    await page.locator('#inventory-search').pressSequentially(contactValue);
    const expectedMatches = inventory.records.filter(record => [record.title, record.livelabsId, record.wmsId, record.owner, record.searchable, ...(record.details || []).flatMap(pair => Array.isArray(pair) ? pair : [])].join(' ').toLocaleLowerCase().includes(String(contactValue).toLocaleLowerCase()));
    await expect(page.locator('#inventory-search')).toHaveValue(contactValue);
    await expect(page.locator('#inventory-count')).toHaveText(`${expectedMatches.length.toLocaleString()} records`);
    expect(expectedMatches.length).toBeLessThan(inventory.records.length);
    await page.locator('#inventory-search').fill('');
  }
  await expect(page.locator('.inventory-filter-disclosure')).toHaveCount(0);
  await expect(page.locator('.inventory-filter-group')).toHaveCount(3);
  await expect(page.locator('.inventory-filter-group legend')).toHaveText(['Find and review', 'Publishing', 'Ownership and cleanup']);
  await page.locator('#inventory-scope').selectOption('public');
  await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.filter(r => String(r.publishType || '').toLowerCase() === 'public' && String(r.publishStatus || '').toLowerCase() === 'published').length.toLocaleString()} records`);
  await page.locator('#inventory-scope').selectOption('all');
  await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.length.toLocaleString()} records`);
  await page.locator('#inventory-cleanup-queue').selectOption({
    label: 'Removal requests'
  });
  const requests = inventory.records.filter(r => r.cleanupQueues.includes('Removal requests'));
  await expect(page.locator('#inventory-count')).toHaveText(`${requests.length.toLocaleString()} records`);
  await page.locator('[data-manage-key]').first().click();
  await expect(page.locator('#review-current')).toContainText('Source retirement confirmed: no');
  expect(scriptErrors).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath('cleanup-inventory.png'),
    fullPage: true
  });
});
test('Admin missing-contact queue prioritizes the main author and groups secondary contacts', async ({
  page
}, testInfo) => {
  const unauthenticated = await page.request.get(`${baseURL}/admin/inventory/author-contributor-gaps`);
  expect(unauthenticated.ok()).toBe(true);
  expect(await unauthenticated.text()).toContain('Admin sign in');
  expect((await page.request.get(`${baseURL}/api/admin/inventory`)).status()).toBe(401);
  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {
      username: 'regression-reviewer',
      password
    },
    headers: {
      Origin: baseURL
    }
  });
  expect(login.ok()).toBe(true);
  const records = [{
    livelabsId: 'gap-1',
    wmsId: 'family-1',
    title: 'Main author and additional contact missing',
    type: 'Workshop',
    category: 'OCI',
    owner: 'Platform Team',
    publishType: 'Public',
    publishStatus: 'Published',
    status: 'Quarterly QA',
    details: [['Owner Group', 'Platform Team'], ['WMS Last Update', '2026-11-07T01:22:34Z']]
  }, {
    livelabsId: 'gap-2',
    wmsId: 'family-2',
    title: 'Main author missing, support contact available',
    type: 'Sprint',
    category: 'Database',
    owner: 'alex.author@example.com',
    publishType: 'Public',
    publishStatus: 'Published',
    status: 'Quarterly QA',
    details: [['Support Contact Email', 'support@example.com'], ['Acknowledgement Contributors', 'Taylor Contributor']]
  }, {
    livelabsId: 'gap-3',
    wmsId: 'family-3',
    title: 'Author present, no additional contact',
    type: 'Workshop',
    category: 'OCI',
    owner: 'casey.author@example.com',
    publishType: 'Private',
    publishStatus: 'Draft',
    status: 'In progress',
    details: [['Owner Email', 'casey.author@example.com'], ['Owner Group', 'DB Product Management']]
  }, {
    livelabsId: 'gap-4',
    wmsId: 'family-4',
    title: 'Second author present, no additional contact',
    type: 'Workshop',
    category: 'Database',
    owner: 'jordan.author@example.com',
    publishType: 'Public',
    publishStatus: 'Published',
    status: 'Quarterly QA',
    details: [['Owner Email', 'jordan.author@example.com']]
  }, {
    livelabsId: 'gap-5',
    wmsId: 'family-5',
    title: 'Technical contact available',
    type: 'Workshop',
    category: 'OCI',
    owner: 'casey.author@example.com',
    publishType: 'Public',
    publishStatus: 'Published',
    status: 'Quarterly QA',
    details: [['Owner Email', 'casey.author@example.com'], ['Tech Contact Email', 'tech@example.com']]
  }, {
    livelabsId: 'covered-6',
    wmsId: 'family-6',
    title: 'Both additional contacts available',
    type: 'Workshop',
    category: 'OCI',
    owner: 'casey.author@example.com',
    publishType: 'Public',
    publishStatus: 'Published',
    status: 'Quarterly QA',
    details: [['Owner Email', 'casey.author@example.com'], ['Support Contact Email', 'support@example.com'], ['Tech Contact Email', 'tech@example.com']]
  }];
  for (let index = 7; index <= 15; index++) records.push({
    livelabsId: `gap-${index}`,
    wmsId: `family-${index}`,
    title: `Unassigned author ${index}`,
    type: 'Sprint',
    category: 'Database',
    owner: 'Platform Team',
    publishType: 'Public',
    publishStatus: 'Published',
    status: 'Quarterly QA',
    details: [['Owner Group', 'Platform Team']]
  });
  await page.route('**/api/admin/inventory', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      records,
      metadata: {
        snapshot_date: '2026-11-12'
      }
    })
  }));
  await page.goto(`${baseURL}/admin/inventory`);
  await page.getByRole('link', {
    name: 'Missing contact'
  }).click();
  await expect(page).toHaveURL(/\/admin\/inventory\/author-contributor-gaps$/);
  await expect(page.locator('#coverage-source-note')).toHaveCount(0);
  await expect(page.locator('.coverage-summary')).toHaveCount(0);
  await expect(page.locator('#author-status')).toHaveValue('missing');
  await expect(page.locator('#additional-contact-status')).toHaveValue('any');
  await expect(page.locator('#author-contributor-count')).toHaveText('11 records');
  await expect(page.locator('#author-contributor-rows tr')).toHaveCount(10);
  await expect(page.locator('#author-contributor-rows')).toContainText('Main author missing');
  await expect(page.locator('#author-contributor-rows')).toContainText('N/A');
  await expect(page.locator('#author-contributor-rows')).toContainText('support@example.com');
  await expect(page.locator('#author-contributor-rows tr').first().locator('[data-column-label="WMS update"]')).toHaveText('2026-11-07');
  await expect(page.locator('#author-contributor-table thead')).not.toContainText('GitHub contributors');
  await expect(page.locator('#support-contact-status')).toHaveCount(0);
  await expect(page.locator('#tech-contact-status')).toHaveCount(0);
  await expect(page.locator('#contributor-status')).toHaveCount(0);
  await expect(page.locator('#author-contributor-page-size')).toHaveValue('10');
  await expect(page.locator('[data-coverage-page-size]')).toHaveCount(0);
  await expect(page.getByLabel('Main author email').locator('option[value="any"]')).toHaveText('All records');
  await expect(page.getByLabel('Main author email').locator('option[value="missing"]')).toHaveText('Missing email');
  await expect(page.getByLabel('Main author email').locator('option[value="present"]')).toHaveText('Email present');
  await expect(page.getByLabel('Additional contact email').locator('option[value="any"]')).toHaveText('All records');
  await expect(page.getByLabel('Additional contact email').locator('option[value="missing"]')).toHaveText('No additional email');
  await expect(page.getByLabel('Additional contact email').locator('option[value="present"]')).toHaveText('Email available');
  await expect(page.locator('#coverage-filter-disclosure')).toHaveCount(0);
  await expect(page.locator('#gap-type option').filter({
    hasText: /^unknown$/i
  })).toHaveCount(0);
  const gapsHtml = fs.readFileSync(path.join(root, 'dev/admin/author-contributor-gaps.html'), 'utf8');
  expect(gapsHtml).not.toMatch(/class="coverage-results-toolbar\s+<div/);
  const inventoryHtml = fs.readFileSync(path.join(root, 'dev/admin/inventory.html'), 'utf8');
  expect(inventoryHtml).not.toMatch(/class="inventory-table-tools\s+<div/);
  await expect(page.locator('.coverage-results-toolbar')).toBeVisible();
  await expect(page.locator('#author-contributor-sort, #author-contributor-sort-direction')).toHaveCount(0);
  const coverageTitle = page.locator('#author-contributor-table th[data-coverage-sort-key="title"] button');
  await coverageTitle.click();
  await expect(coverageTitle.locator('xpath=..')).toHaveAttribute('aria-sort', 'descending');
  await coverageTitle.click();
  await expect(coverageTitle.locator('xpath=..')).toHaveAttribute('aria-sort', 'ascending');
  await page.locator('#additional-contact-status').selectOption('present');
  await expect(page.locator('#author-contributor-count')).toHaveText('1 record');
  await expect(page.locator('#author-contributor-rows')).toContainText('support@example.com');
  await page.locator('#additional-contact-status').selectOption('missing');
  await expect(page.locator('#author-contributor-count')).toHaveText('10 records');
  await expect(page.locator('#author-contributor-rows')).toContainText('Additional contact missing');
  await page.locator('#additional-contact-status').selectOption('any');
  await page.locator('#author-status').selectOption('any');
  await page.locator('#additional-contact-status').selectOption('missing');
  await expect(page.locator('#author-contributor-count')).toHaveText('12 records');
  await page.locator('#author-status').selectOption('present');
  await expect(page.locator('#author-contributor-count')).toHaveText('2 records');
  await expect(page.locator('#author-contributor-rows')).toContainText('Author present, no additional contact');
  await expect(page.locator('#author-contributor-rows')).toContainText('Second author present, no additional contact');
  await page.locator('#author-contributor-clear').click();
  await expect(page.locator('#author-status')).toHaveValue('missing');
  await expect(page.locator('#additional-contact-status')).toHaveValue('any');
  await expect(page.locator('#author-contributor-count')).toHaveText('11 records');
  await page.locator('#gap-search').fill('support@example.com');
  await expect(page.locator('#author-contributor-count')).toHaveText('1 record');
  await expect(page.locator('#author-contributor-rows')).toContainText('support@example.com');
  await page.locator('#author-contributor-clear').click();
  await expect(page.locator('#author-contributor-page-label')).toHaveText('Page 1 of 2');
  await page.locator('[data-author-contributor-page="next"]').first().click();
  await expect(page.locator('#author-contributor-page-label')).toHaveText('Page 2 of 2');
  await expect(page.locator('#author-contributor-rows tr')).toHaveCount(1);
  await page.locator('[data-author-contributor-page="previous"]').last().click();
  await expect(page.locator('#author-contributor-page-label')).toHaveText('Page 1 of 2');
  const downloadPromise = page.waitForEvent('download');
  await page.getByText('Export visible rows', {
    exact: true
  }).click();
  await page.getByRole('button', {
    name: 'CSV (.csv)'
  }).click();
  const download = await downloadPromise;
  await expect(page.locator('.coverage-table-tools .table-export-dropdown')).not.toHaveAttribute('open');
  expect(download.suggestedFilename()).toMatch(/missing-contact-11-rows\.csv$/);
  const outputPath = await download.path();
  const csv = fs.readFileSync(outputPath, 'utf8');
  expect(csv).toContain('Main author missing');
  expect(csv).toContain('Additional contact emails');
  expect(csv).not.toContain('Acknowledgement contributors');
  await page.locator('#author-contributor-clear').click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({
      width,
      height: 1000
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `page overflows at ${width}`).toBe(true);
    const toolbarBox = await page.locator('.coverage-results-toolbar').evaluate(element => ({
      height: element.getBoundingClientRect().height,
      children: [...element.children].map(child => ({
        className: child.className,
        height: child.getBoundingClientRect().height,
        scrollWidth: child.scrollWidth,
        clientWidth: child.clientWidth
      }))
    }));
    expect(toolbarBox.height, `table controls should stay compact at ${width}: ${JSON.stringify(toolbarBox)}`).toBeLessThan(width < 700 ? 260 : 90);
    if (width >= 1100) expect(await page.locator('.coverage-table-wrap').evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'table should fit the desktop content width').toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`author-contributor-gaps-${width}.png`),
      fullPage: true,
      animations: 'disabled'
    });
  }
});
//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJuYW1lcyI6WyJ0ZXN0IiwiZXhwZWN0IiwicmVxdWlyZSIsInNwYXduIiwiZXhlY0ZpbGVTeW5jIiwib25jZSIsImZzIiwib3MiLCJwYXRoIiwicmFuZG9tQnl0ZXMiLCJyb290IiwicmVzb2x2ZSIsIl9fZGlybmFtZSIsInNlcnZpY2UiLCJydW50aW1lIiwiYmFzZVVSTCIsInBhc3N3b3JkIiwidG9TdHJpbmciLCJyZXBvcnRJZCIsInJlcGVhdCIsImJlZm9yZUFsbCIsIm1rZHRlbXBTeW5jIiwiam9pbiIsInRtcGRpciIsInJlcG9ydERpciIsIm1rZGlyU3luYyIsInJlY3Vyc2l2ZSIsInN1bW1hcnkiLCJydW5JZCIsInJ1blR5cGUiLCJzdGFydGVkQXQiLCJzdGF0dXMiLCJkdXJhdGlvbk1zIiwiY291bnRzIiwidG90YWwiLCJwYXNzZWQiLCJmYWlsZWQiLCJmYWlsdXJlcyIsImZhaWx1cmVDYXRlZ29yaWVzIiwic2VjdGlvbnMiLCJjYXRhbG9nSXRlbXMiLCJrZXkiLCJjYXRhbG9nSXRlbSIsImlkIiwibGl2ZWxhYnNJZCIsInR5cGUiLCJ0aXRsZSIsInRlc3RzIiwic291cmNlIiwid3JpdGVGaWxlU3luYyIsIkpTT04iLCJzdHJpbmdpZnkiLCJjd2QiLCJ3aW5kb3dzSGlkZSIsIml0ZW1zIiwic291cmNlRmlsZSIsInJlbmRlcmVyIiwic291cmNlU2hhMjU2IiwiZ3JvdXBlZElkZW50aXRpZXMiLCJzY3JpcHQiLCJlbnYiLCJwcm9jZXNzIiwiQU5BTFlUSUNTX1RFU1RfU1RBVEUiLCJBTkFMWVRJQ1NfVEVTVF9QQVNTV09SRCIsIkxJVkVMQUJTX0RBU0hCT0FSRF9TVEFUVVNfU1RBVEVfRklMRSIsInN0ZGlvIiwiUHJvbWlzZSIsInJlamVjdCIsIm91dHB1dCIsImRpYWdub3N0aWNzIiwic3RkZXJyIiwib24iLCJjaHVuayIsInN0ZG91dCIsInVybCIsIm1hdGNoIiwiY29kZSIsIkVycm9yIiwicGFnZSIsInRlc3RJbmZvIiwibG9naW4iLCJyZXF1ZXN0IiwicG9zdCIsImRhdGEiLCJ1c2VybmFtZSIsImhlYWRlcnMiLCJPcmlnaW4iLCJvayIsInRvQmUiLCJ3aWR0aCIsInNldFZpZXdwb3J0U2l6ZSIsImhlaWdodCIsInJvdXRlIiwic2VsZWN0b3IiLCJnb3RvIiwid2FpdFVudGlsIiwiaGVhZGVyIiwibG9jYXRvciIsImZpcnN0Iiwic3R5bGVzIiwiZXZhbHVhdGUiLCJlbCIsInMiLCJnZXRDb21wdXRlZFN0eWxlIiwiYmFja2dyb3VuZCIsImJhY2tncm91bmRDb2xvciIsImNvbG9yIiwiZm9udCIsImZvbnRTaXplIiwid2VpZ2h0IiwiZm9udFdlaWdodCIsInRvRXF1YWwiLCJkb2N1bWVudCIsImRvY3VtZW50RWxlbWVudCIsInNjcm9sbFdpZHRoIiwiaW5uZXJXaWR0aCIsInNjcmVlbnNob3QiLCJvdXRwdXRQYXRoIiwic3BsaXQiLCJhbmltYXRpb25zIiwiZXJyb3JzIiwiZXJyb3IiLCJwdXNoIiwibWVzc2FnZSIsInBhZ2VzIiwibm90IiwidG9IYXZlQ2xhc3MiLCJ0b0hhdmVUZXh0IiwiZXZhbHVhdGVBbGwiLCJsaW5rcyIsIm1hcCIsImxpbmsiLCJnZXRBdHRyaWJ1dGUiLCJmaWx0ZXIiLCJoYXNUZXh0IiwidG9IYXZlQ291bnQiLCJhbGlnbm1lbnQiLCJncm91cHMiLCJmbGF0TWFwIiwiZ3JvdXAiLCJxdWVyeVNlbGVjdG9yQWxsIiwibGFiZWwiLCJjb250cm9sIiwicXVlcnlTZWxlY3RvciIsImxhYmVsQm94IiwiZ2V0Qm91bmRpbmdDbGllbnRSZWN0IiwiY29udHJvbEJveCIsImFsaWduZWQiLCJNYXRoIiwiYWJzIiwibGVmdCIsInJpZ2h0IiwibGVuZ3RoIiwidG9CZUdyZWF0ZXJUaGFuIiwiZXZlcnkiLCJpdGVtIiwidG9IYXZlQXR0cmlidXRlIiwiY2xpY2siLCJnZXRCeVJvbGUiLCJuYW1lIiwiZXhhY3QiLCJ0b0JlVmlzaWJsZSIsImJvdW5kaW5nQm94IiwidG9CZUxlc3NUaGFuIiwid2FpdEZvckxvYWRTdGF0ZSIsImdldEJ5VGV4dCIsImZ1bGxQYWdlIiwiZmlsbCIsInRvQmVFbmFibGVkIiwiQU5BTFlUSUNTX1VJX1NBVkVEX1JFUE9SVF9SRVZJRVciLCJhcmNoaXZlIiwic2F2ZWQiLCJyZWFkZGlyU3luYyIsImZpbmQiLCJ0b0JlVHJ1dGh5IiwidGFyZ2V0IiwiY29weUZpbGVTeW5jIiwic2VsZWN0T3B0aW9uIiwiZ2V0IiwidG9IYXZlVVJMIiwidG9Db250YWluVGV4dCIsInJvdyIsInAzSWQiLCJ0YWJsZSIsImRpc2FibGVJZHMiLCJTZXQiLCJkYXRhc2V0IiwiaGFzIiwicDNSb3ciLCJsZWdlbmRzIiwiZ3JvdXBCb3giLCJCb29sZWFuIiwiZ2Fwc0h0bWwiLCJyZWFkRmlsZVN5bmMiLCJ0b01hdGNoIiwiaW52ZW50b3J5SHRtbCIsInBheWxvYWQiLCJqc29uIiwicmVjb3JkcyIsInRvTG9jYWxlU3RyaW5nIiwidHlwZU9wdGlvbnMiLCJhbGxUZXh0Q29udGVudHMiLCJ0b0NvbnRhaW4iLCJsaXZlU3RhY2tGaWVsZHMiLCJpc0xpdmVTdGFjayIsInJlY29yZCIsImRldGFpbHMiLCJ2YWx1ZXMiLCJzb21lIiwicGFpciIsIkFycmF5IiwiaXNBcnJheSIsIlN0cmluZyIsInRyaW0iLCJ0b0xvY2FsZUxvd2VyQ2FzZSIsImxpdmVTdGFja1JlY29yZHMiLCJ2aXNpYmxlU3RhY2tJZHMiLCJub2RlIiwiY29tcGFyZURvY3VtZW50UG9zaXRpb24iLCJOb2RlIiwiRE9DVU1FTlRfUE9TSVRJT05fRk9MTE9XSU5HIiwia2luZCIsImV4cGVjdGVkIiwiciIsInJvd3MiLCJjZWxscyIsInRleHRDb250ZW50IiwidG9wUGFnaW5hdGlvbiIsInRpdGxlU29ydCIsInZpc2libGVJZHMiLCJkb3dubG9hZGVkIiwid2FpdEZvckV2ZW50IiwiZXhwb3J0ZWQiLCJwYXJzZSIsInBhZ2luYXRpb24iLCJ0b01hdGNoT2JqZWN0IiwicGFnZVNpemUiLCJleHBvcnRlZFJvd3MiLCJmcm9tIiwiXyIsImluZGV4IiwidG9CZUVtcHR5IiwicXVlcnkiLCJvd25lciIsInRvQmVIaWRkZW4iLCJhZnRlckFsbCIsImV4aXRDb2RlIiwic3RvcHBlZCIsImtpbGwiLCJkaXJuYW1lIiwiYmFzZW5hbWUiLCJzdGFydHNXaXRoIiwicm1TeW5jIiwiZm9yY2UiLCJjc3JmIiwiaW52ZW50b3J5IiwiZmlyc3REaXNhYmxlUm93IiwiZmlyc3REaXNhYmxlSWQiLCJpbmNsdWRlcyIsInRvTG93ZXJDYXNlIiwiYXNzaWdubWVudFJvdyIsIlJlZ0V4cCIsInB1YmxpY1N0YXRlIiwic3RhdGUiLCJzdGF0dXNBc3NpZ25tZW50cyIsInRvQ29udGFpbkVxdWFsIiwiZW5jb2RlVVJJQ29tcG9uZW50IiwiZGV0YWlsU3RhdHVzIiwiZGFzaGJvYXJkU3RhdHVzQ2VsbCIsInJlc3BvbnNlIiwibWF4UmVkaXJlY3RzIiwibG9jYXRpb24iLCJjbGVhcmVkIiwic3RhdHVzRGVmaW5pdGlvbnMiLCJlbmRwb2ludCIsImNhcHR1cmUiLCJhY3Rpb24iLCJzY3JpcHRFcnJvcnMiLCJnZXRCeUxhYmVsIiwiaW52ZW50b3J5UmVzcG9uc2UiLCJwdWJsaWNJbnZlbnRvcnkiLCJraW5kcyIsInZhbHVlIiwiY29udGFjdFJlY29yZCIsImNvbnRhY3RWYWx1ZSIsInByZXNzU2VxdWVudGlhbGx5IiwiZXhwZWN0ZWRNYXRjaGVzIiwid21zSWQiLCJzZWFyY2hhYmxlIiwidG9IYXZlVmFsdWUiLCJwdWJsaXNoVHlwZSIsInB1Ymxpc2hTdGF0dXMiLCJyZXF1ZXN0cyIsImNsZWFudXBRdWV1ZXMiLCJ1bmF1dGhlbnRpY2F0ZWQiLCJ0ZXh0IiwiY2F0ZWdvcnkiLCJmdWxmaWxsIiwiY29udGVudFR5cGUiLCJib2R5IiwibWV0YWRhdGEiLCJzbmFwc2hvdF9kYXRlIiwiY292ZXJhZ2VUaXRsZSIsImxhc3QiLCJkb3dubG9hZFByb21pc2UiLCJkb3dubG9hZCIsInN1Z2dlc3RlZEZpbGVuYW1lIiwiY3N2IiwidG9vbGJhckJveCIsImVsZW1lbnQiLCJjaGlsZHJlbiIsImNoaWxkIiwiY2xhc3NOYW1lIiwiY2xpZW50V2lkdGgiXSwic291cmNlcyI6WyJkYXNoYm9hcmQtbWFuYWdlbWVudC5zcGVjLmNqcyJdLCJzb3VyY2VzQ29udGVudCI6WyJjb25zdCB7IHRlc3QsIGV4cGVjdCB9ID0gcmVxdWlyZSgnQHBsYXl3cmlnaHQvdGVzdCcpO1xyXG5jb25zdCB7IHNwYXduLCBleGVjRmlsZVN5bmMgfSA9IHJlcXVpcmUoJ25vZGU6Y2hpbGRfcHJvY2VzcycpO1xyXG5jb25zdCB7IG9uY2UgfSA9IHJlcXVpcmUoJ25vZGU6ZXZlbnRzJyk7XHJcbmNvbnN0IGZzID0gcmVxdWlyZSgnbm9kZTpmcycpO1xyXG5jb25zdCBvcyA9IHJlcXVpcmUoJ25vZGU6b3MnKTtcclxuY29uc3QgcGF0aCA9IHJlcXVpcmUoJ25vZGU6cGF0aCcpO1xyXG5jb25zdCB7IHJhbmRvbUJ5dGVzIH0gPSByZXF1aXJlKCdub2RlOmNyeXB0bycpO1xyXG5cclxuY29uc3Qgcm9vdCA9IHBhdGgucmVzb2x2ZShfX2Rpcm5hbWUsICcuLi8uLicpO1xyXG5sZXQgc2VydmljZSwgcnVudGltZSwgYmFzZVVSTDtcclxuY29uc3QgcGFzc3dvcmQgPSByYW5kb21CeXRlcygyNCkudG9TdHJpbmcoJ2hleCcpO1xyXG5jb25zdCByZXBvcnRJZCA9ICdiJy5yZXBlYXQoNjQpO1xyXG5cclxudGVzdC5iZWZvcmVBbGwoYXN5bmMgKCkgPT4ge1xyXG4gIHJ1bnRpbWUgPSBmcy5ta2R0ZW1wU3luYyhwYXRoLmpvaW4ob3MudG1wZGlyKCksICdhbmFseXRpY3MtYWRtaW4tcmVncmVzc2lvbi0nKSk7XHJcbiAgLy8gRXhlcmNpc2UgdGhlIGFjdHVhbCBwaW5uZWQgcmVwb3J0IHJlbmRlcmVyLCB3aXRob3V0IGltcG9ydGluZyBwcml2YXRlIHJ1biBkYXRhLlxyXG4gIGNvbnN0IHJlcG9ydERpciA9IHBhdGguam9pbihydW50aW1lLCAnamVua2lucy1yZXBvcnRzJywgcmVwb3J0SWQpO1xyXG4gIGZzLm1rZGlyU3luYyhyZXBvcnREaXIsIHtyZWN1cnNpdmU6dHJ1ZX0pO1xyXG4gIGNvbnN0IHN1bW1hcnkgPSB7cnVuSWQ6J2FkbWluLXNoZWxsLWZpeHR1cmUnLHJ1blR5cGU6J3JlZ3Jlc3Npb24nLHN0YXJ0ZWRBdDonMjAyNi0xMS0wOFQwODowMDowMFonLFxyXG4gICAgc3RhdHVzOidwYXNzZWQnLGR1cmF0aW9uTXM6MTAwMCxjb3VudHM6e3RvdGFsOjEscGFzc2VkOjEsZmFpbGVkOjB9LGZhaWx1cmVzOltdLGZhaWx1cmVDYXRlZ29yaWVzOltdLHNlY3Rpb25zOltdLFxyXG4gICAgY2F0YWxvZ0l0ZW1zOlt7a2V5Oid3b3Jrc2hvcDoxMjMnLGNhdGFsb2dJdGVtOntpZDonMTIzJyxsaXZlbGFic0lkOicxMjMnLHR5cGU6J3dvcmtzaG9wJyx0aXRsZTonQWRtaW4gbGF5b3V0IGZpeHR1cmUnfSxcclxuICAgICAgc3RhdHVzOidwYXNzZWQnLGNvdW50czp7dG90YWw6MSxwYXNzZWQ6MX0sdGVzdHM6W3t0aXRsZTonUHJldmlldyBjb250ZW50JyxzdGF0dXM6J3Bhc3NlZCd9XX1dfTtcclxuICBjb25zdCBzb3VyY2UgPSBwYXRoLmpvaW4ocnVudGltZSwnZml4dHVyZS5qc29uJyk7XHJcbiAgZnMud3JpdGVGaWxlU3luYyhzb3VyY2UsIEpTT04uc3RyaW5naWZ5KHN1bW1hcnkpKTtcclxuICBleGVjRmlsZVN5bmMoJ25vZGUnLCBbJ2Rldi9zY3JpcHRzL3JlbmRlci1qZW5raW5zLXJlcG9ydC5tanMnLHNvdXJjZSxyZXBvcnREaXJdLCB7Y3dkOnJvb3Qsd2luZG93c0hpZGU6dHJ1ZX0pO1xyXG4gIGZzLndyaXRlRmlsZVN5bmMocGF0aC5qb2luKHJlcG9ydERpciwnbWFuaWZlc3QuanNvbicpLCBKU09OLnN0cmluZ2lmeSh7aWQ6cmVwb3J0SWQscnVuSWQ6c3VtbWFyeS5ydW5JZCxcclxuICAgIHN0YXJ0ZWRBdDpzdW1tYXJ5LnN0YXJ0ZWRBdCxydW5UeXBlOidyZWdyZXNzaW9uJyxpdGVtczoxLGNvdW50czpzdW1tYXJ5LmNvdW50cyxzb3VyY2VGaWxlOidmaXh0dXJlLmpzb24nLHJlbmRlcmVyOidwaW5uZWQgZml4dHVyZScsc291cmNlU2hhMjU2OidmaXh0dXJlJyxncm91cGVkSWRlbnRpdGllczpbXX0pKTtcclxuICBjb25zdCBzY3JpcHQgPSBgXHJcbmltcG9ydCBpbXBvcnRsaWIudXRpbCwgb3MsIHN5c1xyXG5mcm9tIHBhdGhsaWIgaW1wb3J0IFBhdGhcclxuZnJvbSBodHRwLnNlcnZlciBpbXBvcnQgVGhyZWFkaW5nSFRUUFNlcnZlclxyXG5zeXMuZG9udF93cml0ZV9ieXRlY29kZSA9IFRydWVcclxuc3lzLnBhdGguaW5zZXJ0KDAsIHN0cihQYXRoKCdkZXYvc2NyaXB0cycpLnJlc29sdmUoKSkpXHJcbnNwZWMgPSBpbXBvcnRsaWIudXRpbC5zcGVjX2Zyb21fZmlsZV9sb2NhdGlvbignYWRtaW5fcmVncmVzc2lvbl9zZXJ2ZXInLCAnZGV2L3NjcmlwdHMvYWRtaW4tc2VydmVyLnB5JylcclxuYXBwID0gaW1wb3J0bGliLnV0aWwubW9kdWxlX2Zyb21fc3BlYyhzcGVjKVxyXG5zcGVjLmxvYWRlci5leGVjX21vZHVsZShhcHApXHJcbmFwcC5TVEFURSA9IFBhdGgob3MuZW52aXJvblsnQU5BTFlUSUNTX1RFU1RfU1RBVEUnXSlcclxuYXBwLkRBVEFCQVNFID0gYXBwLlNUQVRFIC8gJ2FkbWluLnNxbGl0ZTMnXHJcbmFwcC5KRU5LSU5TX0FSQ0hJVkUgPSBhcHAuU1RBVEUgLyAnamVua2lucy1yZXBvcnRzJ1xyXG5hcHAuaW5pdGlhbGl6ZSgpXHJcbmFwcC5jb25maWd1cmUoJ3JlZ3Jlc3Npb24tcmV2aWV3ZXInLCBvcy5lbnZpcm9uWydBTkFMWVRJQ1NfVEVTVF9QQVNTV09SRCddKVxyXG5zZXJ2ZXIgPSBUaHJlYWRpbmdIVFRQU2VydmVyKCgnMTI3LjAuMC4xJywgMCksIGFwcC5IYW5kbGVyKVxyXG5wb3J0ID0gc2VydmVyLnNlcnZlcl9hZGRyZXNzWzFdXHJcbnNlcnZlci5hbGxvd2VkX2hvc3RzID0ge2YnMTI3LjAuMC4xOntwb3J0fSd9XHJcbnNlcnZlci5wdWJsaWNfb3JpZ2luID0gTm9uZVxyXG5wcmludChmJ2h0dHA6Ly8xMjcuMC4wLjE6e3BvcnR9JywgZmx1c2g9VHJ1ZSlcclxuc2VydmVyLnNlcnZlX2ZvcmV2ZXIoKVxyXG5gO1xyXG4gIHNlcnZpY2UgPSBzcGF3bigncHl0aG9uJywgWyctWCcsICd1dGY4JywgJy11JywgJy1jJywgc2NyaXB0XSwge1xyXG4gICAgY3dkOiByb290LCB3aW5kb3dzSGlkZTogdHJ1ZSxcclxuICAgIGVudjogeyAuLi5wcm9jZXNzLmVudiwgQU5BTFlUSUNTX1RFU1RfU1RBVEU6IHJ1bnRpbWUsIEFOQUxZVElDU19URVNUX1BBU1NXT1JEOiBwYXNzd29yZCwgTElWRUxBQlNfREFTSEJPQVJEX1NUQVRVU19TVEFURV9GSUxFOiBwYXRoLmpvaW4ocnVudGltZSwgJ2Rhc2hib2FyZC1zdGF0dXMtc3RhdGUuanNvbicpIH0sXHJcbiAgICBzdGRpbzogWydpZ25vcmUnLCAncGlwZScsICdwaXBlJ11cclxuICB9KTtcclxuICBiYXNlVVJMID0gYXdhaXQgbmV3IFByb21pc2UoKHJlc29sdmUsIHJlamVjdCkgPT4ge1xyXG4gICAgbGV0IG91dHB1dCA9ICcnLCBkaWFnbm9zdGljcyA9ICcnO1xyXG4gICAgc2VydmljZS5zdGRlcnIub24oJ2RhdGEnLCBjaHVuayA9PiB7IGRpYWdub3N0aWNzICs9IGNodW5rOyB9KTtcclxuICAgIHNlcnZpY2Uuc3Rkb3V0Lm9uKCdkYXRhJywgY2h1bmsgPT4ge1xyXG4gICAgICBvdXRwdXQgKz0gY2h1bms7XHJcbiAgICAgIGNvbnN0IHVybCA9IG91dHB1dC5tYXRjaCgvaHR0cDpcXC9cXC8xMjdcXC4wXFwuMFxcLjE6XFxkKy8pO1xyXG4gICAgICBpZiAodXJsKSByZXNvbHZlKHVybFswXSk7XHJcbiAgICB9KTtcclxuICAgIHNlcnZpY2Uub25jZSgnZXJyb3InLCByZWplY3QpO1xyXG4gICAgc2VydmljZS5vbmNlKCdleGl0JywgY29kZSA9PiByZWplY3QobmV3IEVycm9yKGBJc29sYXRlZCBBZG1pbiBzZXJ2aWNlIGV4aXRlZCAoJHtjb2RlfSk6ICR7ZGlhZ25vc3RpY3N9YCkpKTtcclxuICB9KTtcclxufSk7XHJcblxyXG50ZXN0KCdBZG1pbiB0YWJsZXMgYW5kIHNhdmVkIEplbmtpbnMgcmVwb3J0cyBsb2FkIHRoZSBzaGFyZWQgdGFibGUgdGhlbWUnLCBhc3luYyAoe3BhZ2V9LHRlc3RJbmZvKSA9PiB7XHJcbiAgY29uc3QgbG9naW49YXdhaXQgcGFnZS5yZXF1ZXN0LnBvc3QoYCR7YmFzZVVSTH0vYXBpL2FkbWluL2xvZ2luYCx7ZGF0YTp7dXNlcm5hbWU6J3JlZ3Jlc3Npb24tcmV2aWV3ZXInLHBhc3N3b3JkfSxoZWFkZXJzOntPcmlnaW46YmFzZVVSTH19KTtcclxuICBleHBlY3QobG9naW4ub2soKSkudG9CZSh0cnVlKTtcclxuICBmb3IgKGNvbnN0IHdpZHRoIG9mIFsxNDQwLDM5MF0pIHtcclxuICAgIGF3YWl0IHBhZ2Uuc2V0Vmlld3BvcnRTaXplKHt3aWR0aCxoZWlnaHQ6MTAwMH0pO1xyXG4gICAgZm9yIChjb25zdCBbcm91dGUsc2VsZWN0b3JdIG9mIFtbJ2ludmVudG9yeScsJyNpbnZlbnRvcnktdGFibGUgdGhlYWQgdGgnXSxbJ3N0YXR1cy1zZXR0aW5ncycsJyNkZWZpbml0aW9ucy1wYW5lbCAuZGF0YS10YWJsZSB0aGVhZCB0aCddLFtgamVua2lucy9yZXBvcnQvJHtyZXBvcnRJZH0vc3VtbWFyeS5odG1sYCwnLnJlc3VsdC10YWJsZS1oZWFkJ11dKSB7XHJcbiAgICAgIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi8ke3JvdXRlfWAse3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgICAgIGNvbnN0IGhlYWRlcj1wYWdlLmxvY2F0b3Ioc2VsZWN0b3IpLmZpcnN0KCk7XHJcbiAgICAgIGNvbnN0IHN0eWxlcz1hd2FpdCBoZWFkZXIuZXZhbHVhdGUoZWw9Pntjb25zdCBzPWdldENvbXB1dGVkU3R5bGUoZWwpO3JldHVybiB7YmFja2dyb3VuZDpzLmJhY2tncm91bmRDb2xvcixjb2xvcjpzLmNvbG9yLGZvbnQ6cy5mb250U2l6ZSx3ZWlnaHQ6cy5mb250V2VpZ2h0fTt9KTtcclxuICAgICAgZXhwZWN0KHN0eWxlcykudG9FcXVhbCh7YmFja2dyb3VuZDoncmdiKDIzNywgMjQzLCAyNDIpJyxjb2xvcjoncmdiKDQ5LCA4NiwgOTMpJyxmb250OicxMnB4Jyx3ZWlnaHQ6JzYwMCd9KTtcclxuICAgICAgZXhwZWN0KGF3YWl0IHBhZ2UuZXZhbHVhdGUoKCk9PmRvY3VtZW50LmRvY3VtZW50RWxlbWVudC5zY3JvbGxXaWR0aDw9aW5uZXJXaWR0aCsxKSkudG9CZSh0cnVlKTtcclxuICAgICAgYXdhaXQgcGFnZS5zY3JlZW5zaG90KHtwYXRoOnRlc3RJbmZvLm91dHB1dFBhdGgoYHNoYXJlZC0ke3JvdXRlLnNwbGl0KCcvJylbMF19LSR7d2lkdGh9LnBuZ2ApLGFuaW1hdGlvbnM6J2Rpc2FibGVkJ30pO1xyXG4gICAgfVxyXG4gIH1cclxufSk7XHJcblxyXG50ZXN0KCdldmVyeSBBZG1pbiBwYWdlIHNoYXJlcyBjb21wYWN0IG5hdmlnYXRpb24sIHJlc3BvbnNpdmUgbGF5b3V0IGFuZCB3b3JraW5nIHJlcG9ydCB2aWV3cycsIGFzeW5jICh7cGFnZX0sIHRlc3RJbmZvKSA9PiB7XHJcbiAgY29uc3QgZXJyb3JzID0gW107XHJcbiAgcGFnZS5vbigncGFnZWVycm9yJywgZXJyb3IgPT4gZXJyb3JzLnB1c2goZXJyb3IubWVzc2FnZSkpO1xyXG4gIGNvbnN0IGxvZ2luID0gYXdhaXQgcGFnZS5yZXF1ZXN0LnBvc3QoYCR7YmFzZVVSTH0vYXBpL2FkbWluL2xvZ2luYCwge2RhdGE6e3VzZXJuYW1lOidyZWdyZXNzaW9uLXJldmlld2VyJyxwYXNzd29yZH0saGVhZGVyczp7T3JpZ2luOmJhc2VVUkx9fSk7XHJcbiAgZXhwZWN0KGxvZ2luLm9rKCkpLnRvQmUodHJ1ZSk7XHJcbiAgY29uc3QgcGFnZXMgPSBbXHJcbiAgICBbJ3N0YXR1cy1zZXR0aW5ncycsJ1N0YXR1cyBzZXR0aW5ncyddLFsncmV2aWV3LXByb2Nlc3MnLCdSZXZpZXcgcHJvY2VzcyddLFsnaW52ZW50b3J5JywnUG9ydGZvbGlvIGludmVudG9yeSddLFxyXG4gICAgWydpbnZlbnRvcnkvYXV0aG9yLWNvbnRyaWJ1dG9yLWdhcHMnLCdNaXNzaW5nIGNvbnRhY3QnXSxbJ2plbmtpbnMnLCdKZW5raW5zIHJlcG9ydHMnXVxyXG4gIF07XHJcbiAgZm9yIChjb25zdCB3aWR0aCBvZiBbMTQ0MCwzOTBdKSB7XHJcbiAgICBhd2FpdCBwYWdlLnNldFZpZXdwb3J0U2l6ZSh7d2lkdGgsaGVpZ2h0OjEwMDB9KTtcclxuICAgIGZvciAoY29uc3QgW3JvdXRlLHRpdGxlXSBvZiBwYWdlcykge1xyXG4gICAgICBhd2FpdCBwYWdlLmdvdG8oYCR7YmFzZVVSTH0vYWRtaW4vJHtyb3V0ZX1gKTtcclxuICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignaHRtbCcpKS5ub3QudG9IYXZlQ2xhc3MoL3BhZ2UtbG9hZGluZy8pO1xyXG4gICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCdoMScpKS50b0hhdmVUZXh0KHRpdGxlKTtcclxuICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLmFuYWx5dGljcy1uYXYgYScpKS50b0hhdmVUZXh0KFsnU3RhdHVzIHNldHRpbmdzJywnUmV2aWV3IHByb2Nlc3MnLCdQb3J0Zm9saW8gaW52ZW50b3J5JywnTWlzc2luZyBjb250YWN0JywnSmVua2lucyByZXBvcnRzJ10pO1xyXG4gICAgICBleHBlY3QoYXdhaXQgcGFnZS5sb2NhdG9yKCcuYW5hbHl0aWNzLW5hdiBhJykuZXZhbHVhdGVBbGwobGlua3M9PmxpbmtzLm1hcChsaW5rPT5saW5rLmdldEF0dHJpYnV0ZSgnaHJlZicpKSkpLnRvRXF1YWwoW1xyXG4gICAgICAgICcvYWRtaW4vc3RhdHVzLXNldHRpbmdzJywnL2FkbWluL3Jldmlldy1wcm9jZXNzJywnL2FkbWluL2ludmVudG9yeScsJy9hZG1pbi9pbnZlbnRvcnkvYXV0aG9yLWNvbnRyaWJ1dG9yLWdhcHMnLCcvYWRtaW4vamVua2lucydcclxuICAgICAgXSk7XHJcbiAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJy5hbmFseXRpY3MtbmF2IGFbYXJpYS1jdXJyZW50PVwicGFnZVwiXScpKS50b0hhdmVUZXh0KHRpdGxlKTtcclxuICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLmFuYWx5dGljcy1zaGVsbC1sYXlvdXQgYScpLmZpbHRlcih7aGFzVGV4dDovXkJhY2sgdG8gZGFzaGJvYXJkJC99KSkudG9IYXZlQ291bnQoMSk7XHJcbiAgICAgIGlmIChyb3V0ZSA9PT0gJ3N0YXR1cy1zZXR0aW5ncycgfHwgcm91dGUgPT09ICdyZXZpZXctcHJvY2VzcycpIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJ21haW4gYVtocmVmXj1cIi9kYXNoYm9hcmQvXCJdJykpLnRvSGF2ZVRleHQoJ09wZW4gRGlzYWJsZSBub3cnKTtcclxuICAgICAgZWxzZSBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCdtYWluIGFbaHJlZl49XCIvZGFzaGJvYXJkL1wiXScpKS50b0hhdmVDb3VudCgwKTtcclxuICAgICAgaWYgKHJvdXRlID09PSAnaW52ZW50b3J5L2F1dGhvci1jb250cmlidXRvci1nYXBzJykge1xyXG4gICAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNjb3ZlcmFnZS1maWx0ZXItZGlzY2xvc3VyZScpKS50b0hhdmVDb3VudCgwKTtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcuY292ZXJhZ2UtZmlsdGVyLWdyb3VwJykpLnRvSGF2ZUNvdW50KDQpO1xyXG4gICAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJy5jb3ZlcmFnZS1maWx0ZXItZ3JvdXAgbGVnZW5kJykpLnRvSGF2ZVRleHQoWydTZWFyY2ggYW5kIGNvbnRhY3QnLCdDYXRhbG9nJywnUHVibGlzaGluZycsJ093bmVyc2hpcCBhbmQgc291cmNlJ10pO1xyXG4gICAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNnYXAtdHlwZSBvcHRpb24nKS5maWx0ZXIoe2hhc1RleHQ6L151bmtub3duJC9pfSkpLnRvSGF2ZUNvdW50KDApO1xyXG4gICAgICAgIGNvbnN0IGFsaWdubWVudCA9IGF3YWl0IHBhZ2UubG9jYXRvcignLmNvdmVyYWdlLWZpbHRlci1ncm91cCcpLmV2YWx1YXRlQWxsKGdyb3VwcyA9PiBncm91cHMuZmxhdE1hcChncm91cCA9PiBbLi4uZ3JvdXAucXVlcnlTZWxlY3RvckFsbCgnbGFiZWwnKV0ubWFwKGxhYmVsID0+IHtcclxuICAgICAgICAgIGNvbnN0IGNvbnRyb2wgPSBsYWJlbC5xdWVyeVNlbGVjdG9yKCdpbnB1dCxzZWxlY3QnKTtcclxuICAgICAgICAgIGNvbnN0IGxhYmVsQm94ID0gbGFiZWwuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XHJcbiAgICAgICAgICBjb25zdCBjb250cm9sQm94ID0gY29udHJvbD8uZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XHJcbiAgICAgICAgICByZXR1cm4ge2FsaWduZWQ6ISFjb250cm9sICYmIE1hdGguYWJzKGNvbnRyb2xCb3gubGVmdC1sYWJlbEJveC5sZWZ0KTwxICYmIGNvbnRyb2xCb3gucmlnaHQ8PWxhYmVsQm94LnJpZ2h0KzF9O1xyXG4gICAgICAgIH0pKSk7XHJcbiAgICAgICAgZXhwZWN0KGFsaWdubWVudC5sZW5ndGgpLnRvQmVHcmVhdGVyVGhhbigwKTtcclxuICAgICAgICBleHBlY3QoYWxpZ25tZW50LmV2ZXJ5KGl0ZW0gPT4gaXRlbS5hbGlnbmVkKSkudG9CZSh0cnVlKTtcclxuICAgICAgfVxyXG4gICAgICBpZiAocm91dGUgPT09ICdpbnZlbnRvcnknKSB7XHJcbiAgICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1maWx0ZXItZGlzY2xvc3VyZScpKS50b0hhdmVDb3VudCgwKTtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcuaW52ZW50b3J5LWZpbHRlci1ncm91cCcpKS50b0hhdmVDb3VudCgzKTtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcuaW52ZW50b3J5LWZpbHRlci1ncm91cCBsZWdlbmQnKSkudG9IYXZlVGV4dChbJ0ZpbmQgYW5kIHJldmlldycsJ1B1Ymxpc2hpbmcnLCdPd25lcnNoaXAgYW5kIGNsZWFudXAnXSk7XHJcbiAgICAgICAgY29uc3QgYWxpZ25tZW50ID0gYXdhaXQgcGFnZS5sb2NhdG9yKCcuaW52ZW50b3J5LWZpbHRlci1ncm91cCcpLmV2YWx1YXRlQWxsKGdyb3VwcyA9PiBncm91cHMuZmxhdE1hcChncm91cCA9PiBbLi4uZ3JvdXAucXVlcnlTZWxlY3RvckFsbCgnbGFiZWwnKV0ubWFwKGxhYmVsID0+IHtcclxuICAgICAgICAgIGNvbnN0IGNvbnRyb2wgPSBsYWJlbC5xdWVyeVNlbGVjdG9yKCdpbnB1dCxzZWxlY3QnKTtcclxuICAgICAgICAgIGNvbnN0IGxhYmVsQm94ID0gbGFiZWwuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XHJcbiAgICAgICAgICBjb25zdCBjb250cm9sQm94ID0gY29udHJvbD8uZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XHJcbiAgICAgICAgICByZXR1cm4ge2FsaWduZWQ6ISFjb250cm9sICYmIE1hdGguYWJzKGNvbnRyb2xCb3gubGVmdC1sYWJlbEJveC5sZWZ0KTwxICYmIGNvbnRyb2xCb3gucmlnaHQ8PWxhYmVsQm94LnJpZ2h0KzF9O1xyXG4gICAgICAgIH0pKSk7XHJcbiAgICAgICAgZXhwZWN0KGFsaWdubWVudC5sZW5ndGgpLnRvQmVHcmVhdGVyVGhhbigwKTtcclxuICAgICAgICBleHBlY3QoYWxpZ25tZW50LmV2ZXJ5KGl0ZW0gPT4gaXRlbS5hbGlnbmVkKSkudG9CZSh0cnVlKTtcclxuICAgICAgfVxyXG4gICAgICBpZiAod2lkdGggPCA5NTApIHtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcuYW5hbHl0aWNzLW5hdmlnYXRpb24nKSkubm90LnRvSGF2ZUF0dHJpYnV0ZSgnb3BlbicsJycpO1xyXG4gICAgICAgIGF3YWl0IHBhZ2UubG9jYXRvcignLmFuYWx5dGljcy1uYXZpZ2F0aW9uID4gc3VtbWFyeScpLmNsaWNrKCk7XHJcbiAgICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UuZ2V0QnlSb2xlKCdsaW5rJyx7bmFtZTonQmFjayB0byBkYXNoYm9hcmQnLGV4YWN0OnRydWV9KSkudG9CZVZpc2libGUoKTtcclxuICAgICAgICBhd2FpdCBwYWdlLmxvY2F0b3IoJy5hbmFseXRpY3MtbmF2aWdhdGlvbiA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gICAgICB9XHJcbiAgICAgIGNvbnN0IGhlYWRlciA9IHBhZ2UubG9jYXRvcignLmFkbWluLWhlcm8sIC5hbmFseXRpY3MtcmVwb3J0LWNvbnRlbnQgPiBoZWFkZXInKTtcclxuICAgICAgZXhwZWN0KChhd2FpdCBoZWFkZXIuYm91bmRpbmdCb3goKSkuaGVpZ2h0KS50b0JlTGVzc1RoYW4od2lkdGggPT09IDM5MCA/IDMyMCA6IDIyNSk7XHJcbiAgICAgIGF3YWl0IHBhZ2Uud2FpdEZvckxvYWRTdGF0ZSgnbmV0d29ya2lkbGUnKTtcclxuICAgICAgZXhwZWN0KGF3YWl0IHBhZ2UuZXZhbHVhdGUoKCk9PmRvY3VtZW50LmRvY3VtZW50RWxlbWVudC5zY3JvbGxXaWR0aCA8PSBpbm5lcldpZHRoICsgMSksIGAke3JvdXRlfSBvdmVyZmxvd3MgYXQgJHt3aWR0aH1gKS50b0JlKHRydWUpO1xyXG4gICAgICBhd2FpdCBleHBlY3QocGFnZS5nZXRCeVRleHQoJ1VuYWJsZSB0byBsb2FkIHRoaXMgcGFnZScse2V4YWN0OnRydWV9KSkubm90LnRvQmVWaXNpYmxlKCk7XHJcbiAgICAgIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKGAke3JvdXRlfS0ke3dpZHRofS5wbmdgKSxmdWxsUGFnZTp0cnVlLGFuaW1hdGlvbnM6J2Rpc2FibGVkJ30pO1xyXG4gICAgICBpZiAocm91dGUgPT09ICdzdGF0dXMtc2V0dGluZ3MnKSB7XHJcbiAgICAgICAgYXdhaXQgcGFnZS5nZXRCeVJvbGUoJ3RhYicse25hbWU6J0Fzc2lnbmVkIGl0ZW1zJyxleGFjdDp0cnVlfSkuY2xpY2soKTtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5nZXRCeVJvbGUoJ3RhYicse25hbWU6J0Fzc2lnbmVkIGl0ZW1zJyxleGFjdDp0cnVlfSkpLnRvSGF2ZUF0dHJpYnV0ZSgnYXJpYS1zZWxlY3RlZCcsJ3RydWUnKTtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXNzaWdubWVudC1mb3JtJykpLnRvQmVWaXNpYmxlKCk7XHJcbiAgICAgICAgYXdhaXQgcGFnZS5nZXRCeVJvbGUoJ3RhYicse25hbWU6J1N0YXR1cyBkZWZpbml0aW9ucycsZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgICAgIH1cclxuICAgICAgaWYgKHJvdXRlID09PSAnamVua2lucycpIHtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCdbZGF0YS1pdGVtLXNlYXJjaF0nKSkudG9CZVZpc2libGUoKTtcclxuICAgICAgICBhd2FpdCBwYWdlLmxvY2F0b3IoJ1tkYXRhLWl0ZW0tc2VhcmNoXScpLmZpbGwoJ0FkbWluIGxheW91dCBmaXh0dXJlJyk7XHJcbiAgICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLnJlc3VsdC1yb3cnKS5maXJzdCgpKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgICAgIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCdsaW5rJyx7bmFtZTovUmV0ZXN0IExpc3QvfSkuY2xpY2soKTtcclxuICAgICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCdoMScpKS50b0hhdmVUZXh0KCdKZW5raW5zIHJldGVzdCBsaXN0Jyk7XHJcbiAgICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLmFuYWx5dGljcy1uYXYgYVthcmlhLWN1cnJlbnQ9XCJwYWdlXCJdJykpLnRvSGF2ZVRleHQoJ0plbmtpbnMgcmVwb3J0cycpO1xyXG4gICAgICAgIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKGBqZW5raW5zLXJldGVzdC0ke3dpZHRofS5wbmdgKSxmdWxsUGFnZTp0cnVlfSk7XHJcbiAgICAgICAgYXdhaXQgcGFnZS5nZXRCeVJvbGUoJ2xpbmsnLHtuYW1lOidBbGwgcnVucycsZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI3JlcG9ydC12ZXJzaW9uJykpLnRvQmVFbmFibGVkKCk7XHJcbiAgICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI29wZW4tcmVwb3J0JykpLnRvQmVWaXNpYmxlKCk7XHJcbiAgICAgICAgYXdhaXQgcGFnZS5zY3JlZW5zaG90KHtwYXRoOnRlc3RJbmZvLm91dHB1dFBhdGgoYGplbmtpbnMtaGlzdG9yeS0ke3dpZHRofS5wbmdgKSxmdWxsUGFnZTp0cnVlfSk7XHJcbiAgICAgIH1cclxuICAgIH1cclxuICB9XHJcbiAgLy8gT3B0aW9uYWwgbG9jYWwgdmlzdWFsIHJldmlldyBvZiBhbiBleGlzdGluZyBydW4uIE9ubHkgaW1tdXRhYmxlIHJlcG9ydCBmaWxlc1xyXG4gIC8vIGFyZSBjb3BpZWQgaW50byB0aGUgZGlzcG9zYWJsZSB0ZXN0IHNlcnZpY2U7IGl0cyByZWFsIGRhdGFiYXNlIGlzIG5ldmVyIHVzZWQuXHJcbiAgaWYgKHByb2Nlc3MuZW52LkFOQUxZVElDU19VSV9TQVZFRF9SRVBPUlRfUkVWSUVXID09PSAnMScpIHtcclxuICAgIGNvbnN0IGFyY2hpdmUgPSBwYXRoLmpvaW4ocm9vdCwnLnByaXZhdGUvYWRtaW4vamVua2lucy1yZXBvcnRzJyk7XHJcbiAgICBjb25zdCBzYXZlZCA9IGZzLnJlYWRkaXJTeW5jKGFyY2hpdmUpLmZpbmQobmFtZT0+L15bYS1mMC05XXs2NH0kLy50ZXN0KG5hbWUpKTtcclxuICAgIGV4cGVjdChzYXZlZCkudG9CZVRydXRoeSgpO1xyXG4gICAgY29uc3QgdGFyZ2V0ID0gcGF0aC5qb2luKHJ1bnRpbWUsJ2plbmtpbnMtcmVwb3J0cycsc2F2ZWQpO1xyXG4gICAgZnMubWtkaXJTeW5jKHRhcmdldCk7XHJcbiAgICBmb3IgKGNvbnN0IG5hbWUgb2YgWydtYW5pZmVzdC5qc29uJywnc3VtbWFyeS5odG1sJywncmV0ZXN0LWxpc3QuaHRtbCcsJ2h1Yi11aS5jc3MnXSkge1xyXG4gICAgICBmcy5jb3B5RmlsZVN5bmMocGF0aC5qb2luKGFyY2hpdmUsc2F2ZWQsbmFtZSkscGF0aC5qb2luKHRhcmdldCxuYW1lKSk7XHJcbiAgICB9XHJcbiAgICBmb3IgKGNvbnN0IHdpZHRoIG9mIFsxNDQwLDM5MF0pIHtcclxuICAgICAgYXdhaXQgcGFnZS5zZXRWaWV3cG9ydFNpemUoe3dpZHRoLGhlaWdodDoxMDAwfSk7XHJcbiAgICAgIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi9qZW5raW5zL3JlcG9ydC8ke3NhdmVkfS9zdW1tYXJ5Lmh0bWxgKTtcclxuICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLnJlc3VsdC1yb3cnKS5maXJzdCgpKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgICBhd2FpdCBwYWdlLmxvY2F0b3IoJ1tkYXRhLWl0ZW0tZmlsdGVyXScpLnNlbGVjdE9wdGlvbigncHJpb3JpdHk6UDEnKTtcclxuICAgICAgYXdhaXQgcGFnZS5sb2NhdG9yKCcucmVzdWx0LXJvdyA+IHN1bW1hcnknKS5maXJzdCgpLmNsaWNrKCk7XHJcbiAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJy5yZXN1bHQtcm93W29wZW5dJykuZmlyc3QoKSkudG9CZVZpc2libGUoKTtcclxuICAgICAgZXhwZWN0KGF3YWl0IHBhZ2UuZXZhbHVhdGUoKCk9PmRvY3VtZW50LmRvY3VtZW50RWxlbWVudC5zY3JvbGxXaWR0aCA8PSBpbm5lcldpZHRoICsgMSkpLnRvQmUodHJ1ZSk7XHJcbiAgICAgIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKGBqZW5raW5zLXNhdmVkLXJ1bi0ke3dpZHRofS5wbmdgKSxmdWxsUGFnZTp0cnVlLGFuaW1hdGlvbnM6J2Rpc2FibGVkJ30pO1xyXG4gICAgfVxyXG4gIH1cclxuICBleHBlY3QoKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0vYWRtaW4vdXNlci1zZXR0aW5nc2ApKS5zdGF0dXMoKSkudG9CZSg0MDQpO1xyXG4gIGV4cGVjdCgoYXdhaXQgcGFnZS5yZXF1ZXN0LmdldChgJHtiYXNlVVJMfS9hZG1pbi1hc3NldHMvdXNlci1zZXR0aW5ncy5qc2ApKS5zdGF0dXMoKSkudG9CZSg0MDQpO1xyXG4gIGV4cGVjdCgoYXdhaXQgcGFnZS5yZXF1ZXN0LmdldChgJHtiYXNlVVJMfS9hcGkvYWRtaW4vdXNlcnNgKSkuc3RhdHVzKCkpLnRvQmUoNDA0KTtcclxuICBhd2FpdCBwYWdlLmdvdG8oYCR7YmFzZVVSTH0vYWRtaW4vc3RhdHVzLXNldHRpbmdzYCk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcuYW5hbHl0aWNzLW5hdmlnYXRpb24gPiBzdW1tYXJ5JykuY2xpY2soKTtcclxuICBhd2FpdCBwYWdlLmdldEJ5Um9sZSgnYnV0dG9uJyx7bmFtZTonU2lnbiBvdXQnLGV4YWN0OnRydWV9KS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlKS50b0hhdmVVUkwoYCR7YmFzZVVSTH0vYWRtaW5gKTtcclxuICBleHBlY3QoKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0vYXBpL2FkbWluL3Nlc3Npb25gKSkuc3RhdHVzKCkpLnRvQmUoNDAxKTtcclxuICBleHBlY3QoZXJyb3JzKS50b0VxdWFsKFtdKTtcclxufSk7XHJcblxyXG50ZXN0KCdSZXZpZXcgcHJvY2VzcyBhc3NpZ25zIEFkbWluLWRlZmluZWQgZmluZGluZ3MgYW5kIHB1Ymxpc2hlcyB0aGVtIHRvIGF1dGhvciBkZXRhaWxzIGFuZCBEaXNhYmxlIG5vdycsIGFzeW5jICh7cGFnZX0pID0+IHtcclxuICBjb25zdCBsb2dpbiA9IGF3YWl0IHBhZ2UucmVxdWVzdC5wb3N0KGAke2Jhc2VVUkx9L2FwaS9hZG1pbi9sb2dpbmAsIHtkYXRhOnt1c2VybmFtZToncmVncmVzc2lvbi1yZXZpZXdlcicscGFzc3dvcmR9LGhlYWRlcnM6e09yaWdpbjpiYXNlVVJMfX0pO1xyXG4gIGV4cGVjdChsb2dpbi5vaygpKS50b0JlKHRydWUpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi9yZXZpZXctcHJvY2Vzc2AsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJ2gxJykpLnRvSGF2ZVRleHQoJ1JldmlldyBwcm9jZXNzJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ZpbmRpbmctdHlwZS1yb3dzJykpLnRvQ29udGFpblRleHQoJ1NlY3VyaXR5IGluZm9ybWF0aW9uIHZpc2libGUgaW4gYW4gaW1hZ2UnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjZmluZGluZy10eXBlLXJvd3MnKSkudG9Db250YWluVGV4dCgnT3V0ZGF0ZWQgVUkgc2NyZWVuc2hvdCcpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctdHlwZS1sYWJlbCcpLmZpbGwoJ01pc3NpbmcgYWx0ZXJuYXRpdmUgdGV4dCcpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctdHlwZS1wcmlvcml0eScpLnNlbGVjdE9wdGlvbignUDInKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNmaW5kaW5nLXR5cGUtZGVzY3JpcHRpb24nKS5maWxsKCdBbiBpbmZvcm1hdGl2ZSBpbWFnZSBoYXMgbm8gdXNlZnVsIHRleHQgYWx0ZXJuYXRpdmUuJyk7XHJcbiAgYXdhaXQgcGFnZS5nZXRCeVJvbGUoJ2J1dHRvbicsIHtuYW1lOidDcmVhdGUgZmluZGluZyB0eXBlJywgZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ZpbmRpbmctdHlwZS1yb3dzJykpLnRvQ29udGFpblRleHQoJ01pc3NpbmcgYWx0ZXJuYXRpdmUgdGV4dCcpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCd0YWInLCB7bmFtZTonQXNzaWduZWQgZmluZGluZ3MnLCBleGFjdDp0cnVlfSkuY2xpY2soKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNmaW5kaW5nLWl0ZW0tc2VhcmNoJykuZmlsbCgnNDMzNicpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctaXRlbS1yZXN1bHRzIFtkYXRhLXNlbGVjdC1pZD1cIjQzMzZcIl0nKS5jbGljaygpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctdHlwZS1zZWxlY3QnKS5zZWxlY3RPcHRpb24oe2xhYmVsOidTZWN1cml0eSBpbmZvcm1hdGlvbiB2aXNpYmxlIGluIGFuIGltYWdlIChQMSknfSk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjZmluZGluZy10aXRsZScpLmZpbGwoJ1NlY3VyaXR5IGluZm9ybWF0aW9uIHZpc2libGUgaW4gc2NyZWVuc2hvdCcpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctbG9jYXRpb24nKS5maWxsKCdMYWIgMSBzY3JlZW5zaG90Jyk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjZmluZGluZy1kZXNjcmlwdGlvbicpLmZpbGwoJ0JsdXIgdGhlIHZpc2libGUgYWNjb3VudCBpbmZvcm1hdGlvbiBhbmQgcmVwbGFjZSBpdCB3aXRoIGEgc3ludGhldGljIHZhbHVlLicpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCdidXR0b24nLCB7bmFtZTonU2F2ZSBmaW5kaW5nJywgZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ZpbmRpbmctYXNzaWdubWVudC1yb3dzJykpLnRvQ29udGFpblRleHQoJ1NlY3VyaXR5IGluZm9ybWF0aW9uIHZpc2libGUgaW4gc2NyZWVuc2hvdCcpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9zZWFyY2gvP2xpdmVsYWJzX2lkPTQzMzZgLCB7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCdbYXJpYS1sYWJlbD1cIlJldmlldyB1cGRhdGVzXCJdJykpLnRvQ29udGFpblRleHQoJ1NlY3VyaXR5IGluZm9ybWF0aW9uIHZpc2libGUgaW4gYW4gaW1hZ2UnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCdbYXJpYS1sYWJlbD1cIlJldmlldyB1cGRhdGVzXCJdJykpLnRvQ29udGFpblRleHQoJ0JsdXIgdGhlIHZpc2libGUgYWNjb3VudCBpbmZvcm1hdGlvbicpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9kYXNoYm9hcmQvP3ZpZXc9cmV0aXJlbWVudGAsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignW2RhdGEtcGFnZS1zaXplLWZvcj1cInJldGlyZW1lbnQtcmV2aWV3LXRhYmxlXCJdJykuZmlyc3QoKS5zZWxlY3RPcHRpb24oJzEwMCcpO1xyXG4gIGNvbnN0IHJvdyA9IHBhZ2UubG9jYXRvcignI3JldGlyZW1lbnQtcmV2aWV3LXRhYmxlIHRyW2RhdGEtbGl2ZWxhYnMtaWQ9XCI0MzM2XCJdJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHJvdykudG9CZVZpc2libGUoKTtcclxuICBhd2FpdCBleHBlY3Qocm93LmxvY2F0b3IoJ1tkYXRhLWNvbHVtbi1sYWJlbD1cIkVycm9ycyBGb3VuZFwiXScpKS50b0NvbnRhaW5UZXh0KCcxIGVycm9yJyk7XHJcblxyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9kYXNoYm9hcmQvP3ZpZXc9YXQtcmlza2AsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGNvbnN0IHAzSWQgPSBhd2FpdCBwYWdlLmxvY2F0b3IoJyNhdC1yaXNrLXRhYmxlJykuZXZhbHVhdGUodGFibGUgPT4ge1xyXG4gICAgY29uc3QgZGlzYWJsZUlkcyA9IG5ldyBTZXQoWy4uLmRvY3VtZW50LnF1ZXJ5U2VsZWN0b3JBbGwoJyNyZXRpcmVtZW50LXJldmlldy10YWJsZSB0cltkYXRhLWxpdmVsYWJzLWlkXScpXS5tYXAoaXRlbSA9PiBpdGVtLmRhdGFzZXQubGl2ZWxhYnNJZCkpO1xyXG4gICAgcmV0dXJuIFsuLi50YWJsZS5xdWVyeVNlbGVjdG9yQWxsKCd0cltkYXRhLWxpdmVsYWJzLWlkXScpXS5tYXAoaXRlbSA9PiBpdGVtLmRhdGFzZXQubGl2ZWxhYnNJZCkuZmluZChpZCA9PiBpZCAmJiAhZGlzYWJsZUlkcy5oYXMoaWQpKTtcclxuICB9KTtcclxuICBleHBlY3QocDNJZCkudG9CZVRydXRoeSgpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi9yZXZpZXctcHJvY2Vzc2AsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCd0YWInLCB7bmFtZTonQXNzaWduZWQgZmluZGluZ3MnLCBleGFjdDp0cnVlfSkuY2xpY2soKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNmaW5kaW5nLWl0ZW0tc2VhcmNoJykuZmlsbChwM0lkKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoYCNmaW5kaW5nLWl0ZW0tcmVzdWx0cyBbZGF0YS1zZWxlY3QtaWQ9XCIke3AzSWR9XCJdYCkuY2xpY2soKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNmaW5kaW5nLXR5cGUtc2VsZWN0Jykuc2VsZWN0T3B0aW9uKHtsYWJlbDonT3V0ZGF0ZWQgVUkgc2NyZWVuc2hvdCAoUDMpJ30pO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctdGl0bGUnKS5maWxsKCdTY3JlZW5zaG90IHNob3dzIGFuIG91dGRhdGVkIGludGVyZmFjZScpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctbG9jYXRpb24nKS5maWxsKCdMYWIgc2NyZWVuc2hvdCcpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ZpbmRpbmctZGVzY3JpcHRpb24nKS5maWxsKCdSZXBsYWNlIHRoaXMgaW1hZ2Ugd2l0aCBhIGN1cnJlbnQgc2NyZWVuc2hvdC4nKTtcclxuICBhd2FpdCBwYWdlLmdldEJ5Um9sZSgnYnV0dG9uJywge25hbWU6J1NhdmUgZmluZGluZycsIGV4YWN0OnRydWV9KS5jbGljaygpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9kYXNoYm9hcmQvP3ZpZXc9YXQtcmlza2AsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignW2RhdGEtcGFnZS1zaXplLWZvcj1cImF0LXJpc2stdGFibGVcIl0nKS5maXJzdCgpLnNlbGVjdE9wdGlvbignMTAwJyk7XHJcbiAgY29uc3QgcDNSb3cgPSBwYWdlLmxvY2F0b3IoYCNhdC1yaXNrLXRhYmxlIHRyW2RhdGEtbGl2ZWxhYnMtaWQ9XCIke3AzSWR9XCJdYCk7XHJcbiAgYXdhaXQgZXhwZWN0KHAzUm93KS50b0JlVmlzaWJsZSgpO1xyXG4gIGF3YWl0IGV4cGVjdChwM1Jvdy5sb2NhdG9yKCdbZGF0YS1jb2x1bW4tbGFiZWw9XCJFcnJvcnMgRm91bmRcIl0nKSkudG9Db250YWluVGV4dCgnUDMgwrcgT3V0ZGF0ZWQgVUkgc2NyZWVuc2hvdCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoYCNyZXRpcmVtZW50LXJldmlldy10YWJsZSB0cltkYXRhLWxpdmVsYWJzLWlkPVwiJHtwM0lkfVwiXWApKS50b0hhdmVDb3VudCgwKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oYCR7YmFzZVVSTH0vc2VhcmNoLz9saXZlbGFic19pZD0ke3AzSWR9YCwge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignW2FyaWEtbGFiZWw9XCJSZXZpZXcgdXBkYXRlc1wiXScpKS50b0NvbnRhaW5UZXh0KCdSZXBsYWNlIHRoaXMgaW1hZ2Ugd2l0aCBhIGN1cnJlbnQgc2NyZWVuc2hvdC4nKTtcclxufSk7XHJcblxyXG50ZXN0KCdNaXNzaW5nIGNvbnRhY3QgYW5kIHBvcnRmb2xpbyBmaWx0ZXJzIHN0YXkgZXhwYW5kZWQsIGdyb3VwZWQgYW5kIGFsaWduZWQnLCBhc3luYyAoe3BhZ2V9KSA9PiB7XHJcbiAgY29uc3QgbG9naW4gPSBhd2FpdCBwYWdlLnJlcXVlc3QucG9zdChgJHtiYXNlVVJMfS9hcGkvYWRtaW4vbG9naW5gLCB7ZGF0YTp7dXNlcm5hbWU6J3JlZ3Jlc3Npb24tcmV2aWV3ZXInLHBhc3N3b3JkfSxoZWFkZXJzOntPcmlnaW46YmFzZVVSTH19KTtcclxuICBleHBlY3QobG9naW4ub2soKSkudG9CZSh0cnVlKTtcclxuICBjb25zdCBwYWdlcyA9IFtcclxuICAgIHtyb3V0ZTonaW52ZW50b3J5L2F1dGhvci1jb250cmlidXRvci1nYXBzJywgZ3JvdXBzOicuY292ZXJhZ2UtZmlsdGVyLWdyb3VwJywgbGVnZW5kczpbJ1NlYXJjaCBhbmQgY29udGFjdCcsJ0NhdGFsb2cnLCdQdWJsaXNoaW5nJywnT3duZXJzaGlwIGFuZCBzb3VyY2UnXSwgdHlwZTonI2dhcC10eXBlJ30sXHJcbiAgICB7cm91dGU6J2ludmVudG9yeScsIGdyb3VwczonLmludmVudG9yeS1maWx0ZXItZ3JvdXAnLCBsZWdlbmRzOlsnRmluZCBhbmQgcmV2aWV3JywnUHVibGlzaGluZycsJ093bmVyc2hpcCBhbmQgY2xlYW51cCddfVxyXG4gIF07XHJcbiAgZm9yIChjb25zdCB3aWR0aCBvZiBbMTQ0MCwzOTBdKSB7XHJcbiAgICBhd2FpdCBwYWdlLnNldFZpZXdwb3J0U2l6ZSh7d2lkdGgsaGVpZ2h0OjEwMDB9KTtcclxuICAgIGZvciAoY29uc3QgaXRlbSBvZiBwYWdlcykge1xyXG4gICAgICBhd2FpdCBwYWdlLmdvdG8oYCR7YmFzZVVSTH0vYWRtaW4vJHtpdGVtLnJvdXRlfWApO1xyXG4gICAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKGl0ZW0uZ3JvdXBzKSkudG9IYXZlQ291bnQoaXRlbS5sZWdlbmRzLmxlbmd0aCk7XHJcbiAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoYCR7aXRlbS5ncm91cHN9IGxlZ2VuZGApKS50b0hhdmVUZXh0KGl0ZW0ubGVnZW5kcyk7XHJcbiAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmdldEJ5VGV4dCgnQWRkaXRpb25hbCBmaWx0ZXJzJyx7ZXhhY3Q6dHJ1ZX0pKS50b0hhdmVDb3VudCgwKTtcclxuICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UuZ2V0QnlUZXh0KCdNb3JlIGZpbHRlcnMnLHtleGFjdDp0cnVlfSkpLnRvSGF2ZUNvdW50KDApO1xyXG4gICAgICBpZiAoaXRlbS50eXBlKSB7XHJcbiAgICAgICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcihgJHtpdGVtLnR5cGV9IG9wdGlvbmApLmZpcnN0KCkpLnRvSGF2ZVRleHQoJ0FsbCB0eXBlcycpO1xyXG4gICAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoYCR7aXRlbS50eXBlfSBvcHRpb25gKS5maWx0ZXIoe2hhc1RleHQ6L151bmtub3duJC9pfSkpLnRvSGF2ZUNvdW50KDApO1xyXG4gICAgICB9XHJcbiAgICAgIGNvbnN0IGFsaWduZWQgPSBhd2FpdCBwYWdlLmxvY2F0b3IoaXRlbS5ncm91cHMpLmV2YWx1YXRlQWxsKGdyb3VwcyA9PiBncm91cHMuZmxhdE1hcChncm91cCA9PiBbLi4uZ3JvdXAucXVlcnlTZWxlY3RvckFsbCgnbGFiZWwnKV0ubWFwKGxhYmVsID0+IHtcclxuICAgICAgICBjb25zdCBjb250cm9sID0gbGFiZWwucXVlcnlTZWxlY3RvcignaW5wdXQsc2VsZWN0Jyk7XHJcbiAgICAgICAgY29uc3QgbGFiZWxCb3ggPSBsYWJlbC5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcclxuICAgICAgICBjb25zdCBjb250cm9sQm94ID0gY29udHJvbD8uZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XHJcbiAgICAgICAgY29uc3QgZ3JvdXBCb3ggPSBncm91cC5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcclxuICAgICAgICByZXR1cm4gISFjb250cm9sICYmIE1hdGguYWJzKGNvbnRyb2xCb3gubGVmdC1sYWJlbEJveC5sZWZ0KTwxICYmIGNvbnRyb2xCb3gucmlnaHQ8PWxhYmVsQm94LnJpZ2h0KzEgJiYgY29udHJvbEJveC5yaWdodDw9Z3JvdXBCb3gucmlnaHQrMTtcclxuICAgICAgfSkpKTtcclxuICAgICAgZXhwZWN0KGFsaWduZWQubGVuZ3RoKS50b0JlR3JlYXRlclRoYW4oMCk7XHJcbiAgICAgIGV4cGVjdChhbGlnbmVkLmV2ZXJ5KEJvb2xlYW4pKS50b0JlKHRydWUpO1xyXG4gICAgICBleHBlY3QoYXdhaXQgcGFnZS5ldmFsdWF0ZSgoKT0+ZG9jdW1lbnQuZG9jdW1lbnRFbGVtZW50LnNjcm9sbFdpZHRoPD1pbm5lcldpZHRoKzEpKS50b0JlKHRydWUpO1xyXG4gICAgfVxyXG4gIH1cclxuICBjb25zdCBnYXBzSHRtbCA9IGZzLnJlYWRGaWxlU3luYyhwYXRoLmpvaW4ocm9vdCwnZGV2L2FkbWluL2F1dGhvci1jb250cmlidXRvci1nYXBzLmh0bWwnKSwndXRmOCcpO1xyXG4gIGV4cGVjdChnYXBzSHRtbCkubm90LnRvTWF0Y2goL2NsYXNzPVwiY292ZXJhZ2UtcmVzdWx0cy10b29sYmFyXFxzKzxkaXYvKTtcclxuICBjb25zdCBpbnZlbnRvcnlIdG1sID0gZnMucmVhZEZpbGVTeW5jKHBhdGguam9pbihyb290LCdkZXYvYWRtaW4vaW52ZW50b3J5Lmh0bWwnKSwndXRmOCcpO1xyXG4gIGV4cGVjdChpbnZlbnRvcnlIdG1sKS5ub3QudG9NYXRjaCgvY2xhc3M9XCJpbnZlbnRvcnktdGFibGUtdG9vbHNcXHMrPGRpdi8pO1xyXG59KTtcclxuXHJcbnRlc3QoJ0FkbWluIGludmVudG9yeSBzZWFyY2hlcywgZmlsdGVycyB0eXBlcywgcGFnZXMgYW5kIG9wZW5zIHRoZSBjb3JyZWN0IHJlY29yZCBjb250cm9scycsIGFzeW5jICh7cGFnZX0pPT57XHJcbiAgY29uc3QgbG9naW49YXdhaXQgcGFnZS5yZXF1ZXN0LnBvc3QoYCR7YmFzZVVSTH0vYXBpL2FkbWluL2xvZ2luYCx7ZGF0YTp7dXNlcm5hbWU6J3JlZ3Jlc3Npb24tcmV2aWV3ZXInLHBhc3N3b3JkfSxoZWFkZXJzOntPcmlnaW46YmFzZVVSTH19KTtcclxuICBleHBlY3QobG9naW4ub2soKSkudG9CZSh0cnVlKTtcclxuICBjb25zdCBwYXlsb2FkPWF3YWl0IChhd2FpdCBwYWdlLnJlcXVlc3QuZ2V0KGAke2Jhc2VVUkx9L2FwaS9hZG1pbi9pbnZlbnRvcnlgKSkuanNvbigpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi9pbnZlbnRvcnlgKTthd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCdodG1sJykpLm5vdC50b0hhdmVDbGFzcygvcGFnZS1sb2FkaW5nLyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1jb3VudCcpKS50b0hhdmVUZXh0KGAke3BheWxvYWQucmVjb3Jkcy5sZW5ndGgudG9Mb2NhbGVTdHJpbmcoKX0gcmVjb3Jkc2ApO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktcm93cyB0cicpKS50b0hhdmVDb3VudCgxMCk7XHJcbiAgY29uc3QgdHlwZU9wdGlvbnMgPSBhd2FpdCBwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktdHlwZSBvcHRpb24nKS5hbGxUZXh0Q29udGVudHMoKTtcclxuICBleHBlY3QodHlwZU9wdGlvbnMpLm5vdC50b0NvbnRhaW4oJ1Vua25vd24nKTtcclxuICBleHBlY3QodHlwZU9wdGlvbnMpLnRvQ29udGFpbignTGl2ZVN0YWNrcyBvbmx5Jyk7XHJcbiAgY29uc3QgbGl2ZVN0YWNrRmllbGRzID0gbmV3IFNldChbJ2xpdmVzdGFjayBpbmR1c3RyeScsJ2xpdmVzdGFjayBjb250ZW50IHJvbGUnLCdsaXZlc3RhY2sgcmVwb3NpdG9yeScsJ2xpdmVzdGFjayByZXBvc2l0b3J5IHBhdGgnLCdsaXZlc3RhY2sgZ2l0aHViIHVybCddKTtcclxuICBjb25zdCBpc0xpdmVTdGFjayA9IHJlY29yZCA9PiAvXFxibGl2ZVxccypzdGFja3M/XFxiL2kudGVzdChyZWNvcmQudGl0bGUgfHwgJycpXHJcbiAgICB8fCBbLi4uKHJlY29yZC5kZXRhaWxzIHx8IFtdKSwgLi4uKHJlY29yZC52YWx1ZXMgfHwgW10pXS5zb21lKHBhaXIgPT4gQXJyYXkuaXNBcnJheShwYWlyKVxyXG4gICAgICAmJiBsaXZlU3RhY2tGaWVsZHMuaGFzKFN0cmluZyhwYWlyWzBdIHx8ICcnKS50cmltKCkudG9Mb2NhbGVMb3dlckNhc2UoKSkgJiYgU3RyaW5nKHBhaXJbMV0gfHwgJycpLnRyaW0oKSk7XHJcbiAgY29uc3QgbGl2ZVN0YWNrUmVjb3JkcyA9IHBheWxvYWQucmVjb3Jkcy5maWx0ZXIoaXNMaXZlU3RhY2spO1xyXG4gIGV4cGVjdChsaXZlU3RhY2tSZWNvcmRzLmxlbmd0aCkudG9CZSgyOCk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXR5cGUnKS5zZWxlY3RPcHRpb24oJ19fbGl2ZV9zdGFja3NfXycpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktY291bnQnKSkudG9IYXZlVGV4dCgnMjggcmVjb3JkcycpO1xyXG4gIGNvbnN0IHZpc2libGVTdGFja0lkcyA9IGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1yb3dzIHRyIHRkOm50aC1jaGlsZCgyKScpLmFsbFRleHRDb250ZW50cygpO1xyXG4gIGV4cGVjdCh2aXNpYmxlU3RhY2tJZHMuZXZlcnkoaWQgPT4gbGl2ZVN0YWNrUmVjb3Jkcy5zb21lKHJlY29yZCA9PiBTdHJpbmcocmVjb3JkLmxpdmVsYWJzSWQgfHwgJ+KAlCcpID09PSBpZCkpKS50b0JlKHRydWUpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS10eXBlJykuc2VsZWN0T3B0aW9uKCcnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXRhYmxlIHRoJykuZmlyc3QoKSkudG9IYXZlVGV4dCgnIycpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktc29ydCwgI2ludmVudG9yeS1zb3J0LWRpcmVjdGlvbicpKS50b0hhdmVDb3VudCgwKTtcclxuICBleHBlY3QoYXdhaXQgcGFnZS5sb2NhdG9yKCcuaW52ZW50b3J5LXRhYmxlLXRvb2xzJykuZXZhbHVhdGUobm9kZSA9PiBCb29sZWFuKG5vZGUuY29tcGFyZURvY3VtZW50UG9zaXRpb24oZG9jdW1lbnQucXVlcnlTZWxlY3RvcignI2ludmVudG9yeS10YWJsZScpKSAmIE5vZGUuRE9DVU1FTlRfUE9TSVRJT05fRk9MTE9XSU5HKSkpLnRvQmUodHJ1ZSk7XHJcbiAgZm9yKGNvbnN0IGtpbmQgb2YgWydXb3Jrc2hvcCcsJ1NwcmludCddKXtcclxuICAgIGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS10eXBlJykuc2VsZWN0T3B0aW9uKGtpbmQpO1xyXG4gICAgY29uc3QgZXhwZWN0ZWQ9cGF5bG9hZC5yZWNvcmRzLmZpbHRlcihyPT5yLnR5cGU9PT1raW5kKTtcclxuICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktY291bnQnKSkudG9IYXZlVGV4dChleHBlY3RlZC5sZW5ndGgudG9Mb2NhbGVTdHJpbmcoKSsnIHJlY29yZHMnKTtcclxuICAgIGV4cGVjdChhd2FpdCBwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktcm93cyB0cicpLmV2YWx1YXRlQWxsKChyb3dzLGtpbmQpPT5yb3dzLmV2ZXJ5KHJvdz0+cm93LmNlbGxzWzVdLnRleHRDb250ZW50PT09a2luZCksa2luZCkpLnRvQmUodHJ1ZSk7XHJcbiAgICBjb25zdCB0b3BQYWdpbmF0aW9uPXBhZ2UubG9jYXRvcignLmludmVudG9yeS10YWJsZS10b29scycpO1xyXG4gICAgYXdhaXQgdG9wUGFnaW5hdGlvbi5sb2NhdG9yKCdbZGF0YS1pbnZlbnRvcnktcGFnZS1hY3Rpb249XCJuZXh0XCJdJykuY2xpY2soKTtcclxuICAgIGF3YWl0IGV4cGVjdCh0b3BQYWdpbmF0aW9uLmxvY2F0b3IoJ1tkYXRhLWludmVudG9yeS1wYWdlLWxhYmVsXScpKS50b0NvbnRhaW5UZXh0KCdQYWdlIDIgb2YnKTtcclxuICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktcm93cyB0cicpLmZpcnN0KCkubG9jYXRvcigndGQnKS5maXJzdCgpKS50b0hhdmVUZXh0KCcxMScpO1xyXG4gICAgYXdhaXQgdG9wUGFnaW5hdGlvbi5sb2NhdG9yKCdbZGF0YS1pbnZlbnRvcnktcGFnZS1hY3Rpb249XCJwcmV2aW91c1wiXScpLmNsaWNrKCk7XHJcbiAgICBhd2FpdCBleHBlY3QodG9wUGFnaW5hdGlvbi5sb2NhdG9yKCdbZGF0YS1pbnZlbnRvcnktcGFnZS1sYWJlbF0nKSkudG9Db250YWluVGV4dCgnUGFnZSAxIG9mJyk7XHJcbiAgfVxyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS10eXBlJykuc2VsZWN0T3B0aW9uKCcnKTtcclxuICBjb25zdCB0aXRsZVNvcnQgPSBwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktdGFibGUgdGhbZGF0YS1pbnZlbnRvcnktc29ydC1rZXk9XCJ0aXRsZVwiXSBidXR0b24nKTtcclxuICBhd2FpdCB0aXRsZVNvcnQuY2xpY2soKTtcclxuICBhd2FpdCBleHBlY3QodGl0bGVTb3J0LmxvY2F0b3IoJ3hwYXRoPS4uJykpLnRvSGF2ZUF0dHJpYnV0ZSgnYXJpYS1zb3J0JywnYXNjZW5kaW5nJyk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCdbZGF0YS1pbnZlbnRvcnktcGFnZS1zaXplXScpLmZpcnN0KCkuc2VsZWN0T3B0aW9uKCcyNScpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignW2RhdGEtaW52ZW50b3J5LXBhZ2UtYWN0aW9uPVwibmV4dFwiXScpLmZpcnN0KCkuY2xpY2soKTtcclxuICBjb25zdCB2aXNpYmxlSWRzID0gYXdhaXQgcGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXJvd3MgdHIgdGQ6bnRoLWNoaWxkKDIpJykuYWxsVGV4dENvbnRlbnRzKCk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcudGFibGUtZXhwb3J0LWRyb3Bkb3duIHN1bW1hcnknKS5jbGljaygpO1xyXG4gIGNvbnN0IGRvd25sb2FkZWQgPSBwYWdlLndhaXRGb3JFdmVudCgnZG93bmxvYWQnKTtcclxuICBhd2FpdCBwYWdlLmdldEJ5Um9sZSgnYnV0dG9uJywge25hbWU6J0pTT04gKC5qc29uKScsIGV4YWN0OnRydWV9KS5jbGljaygpO1xyXG4gIGNvbnN0IGV4cG9ydGVkID0gSlNPTi5wYXJzZShmcy5yZWFkRmlsZVN5bmMoYXdhaXQgKGF3YWl0IGRvd25sb2FkZWQpLnBhdGgoKSwgJ3V0ZjgnKSk7XHJcbiAgZXhwZWN0KGV4cG9ydGVkLnBhZ2luYXRpb24pLnRvTWF0Y2hPYmplY3Qoe3BhZ2U6MiwgcGFnZVNpemU6MjUsIGV4cG9ydGVkUm93czoyNX0pO1xyXG4gIGV4cGVjdChleHBvcnRlZC5yb3dzLm1hcChyb3cgPT4gU3RyaW5nKHJvd1snTGl2ZUxhYnMgSUQnXSkpKS50b0VxdWFsKHZpc2libGVJZHMpO1xyXG4gIGV4cGVjdChleHBvcnRlZC5yb3dzLm1hcChyb3cgPT4gcm93WycjJ10pKS50b0VxdWFsKEFycmF5LmZyb20oe2xlbmd0aDoyNX0sIChfLCBpbmRleCkgPT4gaW5kZXggKyAyNikpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktZXhwb3J0LXN0YXR1cycpKS50b0NvbnRhaW5UZXh0KCcyNSB2aXNpYmxlIHBhZ2Ugcm93cyBleHBvcnRlZCcpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignW2RhdGEtaW52ZW50b3J5LXBhZ2Utc2l6ZV0nKS5maXJzdCgpLnNlbGVjdE9wdGlvbignMTAnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LWV4cG9ydC1zdGF0dXMnKSkudG9CZUVtcHR5KCk7XHJcbiAgY29uc3QgdGFyZ2V0PXBheWxvYWQucmVjb3Jkcy5maW5kKHI9PnIubGl2ZWxhYnNJZD09PSczNTcwJyk7XHJcbiAgZm9yKGNvbnN0IHF1ZXJ5IG9mIFt0YXJnZXQudGl0bGUsdGFyZ2V0Lm93bmVyXSl7XHJcbiAgICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktc2VhcmNoJykuZmlsbChxdWVyeSk7XHJcbiAgICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXJvd3MgdHInKS5maWx0ZXIoe2hhc1RleHQ6dGFyZ2V0LnRpdGxlfSkuZmlyc3QoKSkudG9CZVZpc2libGUoKTtcclxuICB9XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXNlYXJjaCcpLmZpbGwodGFyZ2V0LnRpdGxlKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktcm93cyB0cicpLmZpbHRlcih7aGFzVGV4dDp0YXJnZXQudGl0bGV9KS5nZXRCeVJvbGUoJ2J1dHRvbicse25hbWU6J01hbmFnZScsZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI3BvbGljeS1lZGl0b3InKSkudG9CZVZpc2libGUoKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjcG9saWN5LXJlY29yZCcpKS50b0NvbnRhaW5UZXh0KHRhcmdldC50aXRsZSk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjcG9saWN5LWNhbmNlbCcpLmNsaWNrKCk7YXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI3BvbGljeS1lZGl0b3InKSkudG9CZUhpZGRlbigpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1zZWFyY2gnKS5maWxsKCd6ei1uby1zdWNoLWl0ZW0nKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXJvd3MnKSkudG9Db250YWluVGV4dCgnTm8gcmVjb3JkcyBtYXRjaCB0aGVzZSBmaWx0ZXJzJyk7XHJcbn0pO1xyXG5cclxudGVzdC5hZnRlckFsbChhc3luYyAoKSA9PiB7XHJcbiAgaWYgKHNlcnZpY2UgJiYgc2VydmljZS5leGl0Q29kZSA9PT0gbnVsbCkge1xyXG4gICAgY29uc3Qgc3RvcHBlZCA9IG9uY2Uoc2VydmljZSwgJ2V4aXQnKTtcclxuICAgIHNlcnZpY2Uua2lsbCgpO1xyXG4gICAgYXdhaXQgc3RvcHBlZDtcclxuICB9XHJcbiAgaWYgKHJ1bnRpbWUgJiYgcGF0aC5kaXJuYW1lKHJ1bnRpbWUpID09PSBwYXRoLnJlc29sdmUob3MudG1wZGlyKCkpICYmIHBhdGguYmFzZW5hbWUocnVudGltZSkuc3RhcnRzV2l0aCgnYW5hbHl0aWNzLWFkbWluLXJlZ3Jlc3Npb24tJykpIHtcclxuICAgIGZzLnJtU3luYyhydW50aW1lLCB7IHJlY3Vyc2l2ZTogdHJ1ZSwgZm9yY2U6IHRydWUgfSk7XHJcbiAgfVxyXG59KTtcclxuXHJcbnRlc3QoJ1N0YXR1cyBzZXR0aW5ncyBkZWZpbmVzIHByaW9yaXRpZXMgYW5kIGFzc2lnbnMgYSBzdGF0dXMgdG8gYSBwdWJsaWMgaXRlbScsIGFzeW5jICh7cGFnZX0sIHRlc3RJbmZvKSA9PiB7XHJcbiAgY29uc3QgZXJyb3JzPVtdOyBwYWdlLm9uKCdwYWdlZXJyb3InLGVycm9yPT5lcnJvcnMucHVzaChlcnJvci5tZXNzYWdlKSk7XHJcbiAgY29uc3QgbG9naW49YXdhaXQgcGFnZS5yZXF1ZXN0LnBvc3QoYCR7YmFzZVVSTH0vYXBpL2FkbWluL2xvZ2luYCx7ZGF0YTp7dXNlcm5hbWU6J3JlZ3Jlc3Npb24tcmV2aWV3ZXInLHBhc3N3b3JkfSxoZWFkZXJzOntPcmlnaW46YmFzZVVSTH19KTtcclxuICBleHBlY3QobG9naW4ub2soKSkudG9CZSh0cnVlKTtcclxuICBjb25zdCB7Y3NyZn09YXdhaXQgKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0vYXBpL2FkbWluL3Nlc3Npb25gKSkuanNvbigpO1xyXG4gIGNvbnN0IGludmVudG9yeT1hd2FpdCAoYXdhaXQgcGFnZS5yZXF1ZXN0LmdldChgJHtiYXNlVVJMfS9pbnZlbnRvcnkvZGF0YS9wdWJsaWNfcG9ydGZvbGlvX2ludmVudG9yeS5qc29uYCkpLmpzb24oKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oYCR7YmFzZVVSTH0vZGFzaGJvYXJkLz92aWV3PXJldGlyZW1lbnRgKTtcclxuICBjb25zdCBmaXJzdERpc2FibGVSb3c9cGFnZS5sb2NhdG9yKCcjcmV0aXJlbWVudC1yZXZpZXctdGFibGUgdGJvZHkgdHJbZGF0YS1maWx0ZXItcm93PVwidHJ1ZVwiXVtkYXRhLWxpdmVsYWJzLWlkXScpLmZpcnN0KCk7XHJcbiAgYXdhaXQgZXhwZWN0KGZpcnN0RGlzYWJsZVJvdykudG9CZVZpc2libGUoKTtcclxuICBjb25zdCBmaXJzdERpc2FibGVJZD1hd2FpdCBmaXJzdERpc2FibGVSb3cuZ2V0QXR0cmlidXRlKCdkYXRhLWxpdmVsYWJzLWlkJyk7XHJcbiAgY29uc3QgcmVjb3JkPWludmVudG9yeS5yZWNvcmRzLmZpbmQoaXRlbT0+U3RyaW5nKGl0ZW0ubGl2ZWxhYnNJZCk9PT1maXJzdERpc2FibGVJZCYmWyd3b3Jrc2hvcCcsJ3NwcmludCddLmluY2x1ZGVzKFN0cmluZyhpdGVtLnR5cGUpLnRvTG93ZXJDYXNlKCkpKTtcclxuICBleHBlY3QocmVjb3JkKS50b0JlVHJ1dGh5KCk7XHJcbiAgYXdhaXQgcGFnZS5nb3RvKGAke2Jhc2VVUkx9L2FkbWluL3N0YXR1cy1zZXR0aW5nc2ApO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNzdGF0dXMtbWVzc2FnZScpKS50b0NvbnRhaW5UZXh0KCdMb2FkZWQgc2F2ZWQgc3RhdHVzIHNldHRpbmdzJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLmFuYWx5dGljcy1uYXYgYScpKS50b0hhdmVUZXh0KFsnU3RhdHVzIHNldHRpbmdzJywnUmV2aWV3IHByb2Nlc3MnLCdQb3J0Zm9saW8gaW52ZW50b3J5JywnTWlzc2luZyBjb250YWN0JywnSmVua2lucyByZXBvcnRzJ10pO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI3N0YXR1cy1sYWJlbCcpLmZpbGwoJ093bmVyIGNvbnRhY3RlZCcpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI3N0YXR1cy1kZXNjcmlwdGlvbicpLmZpbGwoJ1RoZSBjb250ZW50IG93bmVyIGhhcyBiZWVuIGNvbnRhY3RlZCBhYm91dCB0aGUgbmV4dCBjbGVhbnVwIHN0ZXAuJyk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjc3RhdHVzLXByaW9yaXR5Jykuc2VsZWN0T3B0aW9uKCdoaWdoJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI3N0YXR1cy1jb2RlLXByZXZpZXcnKSkudG9IYXZlVGV4dCgnb3duZXJfY29udGFjdGVkJyk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjc3RhdHVzLXNhdmUnKS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNzdGF0dXMtZGVmaW5pdGlvbi1yb3dzJykpLnRvQ29udGFpblRleHQoJ293bmVyX2NvbnRhY3RlZCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNzdGF0dXMtZGVmaW5pdGlvbi1yb3dzJykpLnRvQ29udGFpblRleHQoJ0hpZ2gnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjc3RhdHVzLWRlZmluaXRpb24tcm93cyAucHJpb3JpdHktaGlnaCcpKS50b0JlVmlzaWJsZSgpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCd0YWInLHtuYW1lOidBc3NpZ25lZCBpdGVtcycsZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjaXRlbS1zZWFyY2gnKS5maWxsKFN0cmluZyhyZWNvcmQubGl2ZWxhYnNJZCkpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpdGVtLXJlc3VsdHMnKSkudG9Db250YWluVGV4dChyZWNvcmQudGl0bGUpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcihgW2RhdGEtc2VsZWN0LWlkPVwiJHtyZWNvcmQubGl2ZWxhYnNJZH1cIl1gKS5jbGljaygpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2Fzc2lnbm1lbnQtc3RhdHVzJykuc2VsZWN0T3B0aW9uKCdvd25lcl9jb250YWN0ZWQnKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNhc3NpZ25tZW50LXNhdmUnKS5jbGljaygpO1xyXG4gIGNvbnN0IGFzc2lnbm1lbnRSb3c9cGFnZS5sb2NhdG9yKCcjc3RhdHVzLWFzc2lnbm1lbnQtcm93cyB0cicpLmZpbHRlcih7aGFzVGV4dDpyZWNvcmQudGl0bGV9KTtcclxuICBhd2FpdCBleHBlY3QoYXNzaWdubWVudFJvdykudG9Db250YWluVGV4dCgnT3duZXIgY29udGFjdGVkJyk7XHJcbiAgYXdhaXQgZXhwZWN0KGFzc2lnbm1lbnRSb3cuZ2V0QnlSb2xlKCdsaW5rJyx7bmFtZTonT3BlbiBkZXRhaWxzJ30pKS50b0hhdmVBdHRyaWJ1dGUoJ2hyZWYnLG5ldyBSZWdFeHAoYGxpdmVsYWJzX2lkPSR7cmVjb3JkLmxpdmVsYWJzSWR9YCkpO1xyXG4gIGNvbnN0IHB1YmxpY1N0YXRlPWF3YWl0IChhd2FpdCBwYWdlLnJlcXVlc3QuZ2V0KGAke2Jhc2VVUkx9L2FwaS9kYXNoYm9hcmQtYWRtaW4tc3RhdGVgKSkuanNvbigpO1xyXG4gIGV4cGVjdChwdWJsaWNTdGF0ZS5zdGF0ZS5zdGF0dXNBc3NpZ25tZW50cykudG9Db250YWluRXF1YWwoe2xpdmVsYWJzSWQ6U3RyaW5nKHJlY29yZC5saXZlbGFic0lkKSxjb2RlOidvd25lcl9jb250YWN0ZWQnfSk7XHJcbiAgZXhwZWN0KEpTT04uc3RyaW5naWZ5KHB1YmxpY1N0YXRlKSkubm90LnRvQ29udGFpbigndGFnRGVmaW5pdGlvbnMnKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oYCR7YmFzZVVSTH0vc2VhcmNoLz9saXZlbGFic19pZD0ke2VuY29kZVVSSUNvbXBvbmVudChTdHJpbmcocmVjb3JkLmxpdmVsYWJzSWQpKX1gKTtcclxuICBjb25zdCBkZXRhaWxTdGF0dXM9cGFnZS5sb2NhdG9yKCcjc2VhcmNoLXdvcmtzaG9wLXZpZXcgW2RhdGEtc3VtbWFyeS1rZXk9XCJzdGF0dXNcIl0nKTtcclxuICBhd2FpdCBleHBlY3QoZGV0YWlsU3RhdHVzLmxvY2F0b3IoJy5kYXNoYm9hcmQtc3RhdHVzLWJhZGdlJykpLnRvSGF2ZVRleHQoJ093bmVyIGNvbnRhY3RlZCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJ2JvZHkgPiAudGVybS10b29sdGlwJykuZmlsdGVyKHtoYXNUZXh0OidUaGUgY29udGVudCBvd25lciBoYXMgYmVlbiBjb250YWN0ZWQnfSkpLnRvSGF2ZUNvdW50KDEpO1xyXG4gIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKCdzdGF0dXMtb24tYXV0aG9yLWRldGFpbHMucG5nJyksZnVsbFBhZ2U6dHJ1ZX0pO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9kYXNoYm9hcmQvP3ZpZXc9cmV0aXJlbWVudGApO1xyXG4gIGNvbnN0IGRhc2hib2FyZFN0YXR1c0NlbGw9cGFnZS5sb2NhdG9yKGAjcmV0aXJlbWVudC1yZXZpZXctdGFibGUgdGJvZHkgdHJbZGF0YS1saXZlbGFicy1pZD1cIiR7cmVjb3JkLmxpdmVsYWJzSWR9XCJdIFtkYXRhLWNvbHVtbi1sYWJlbD1cIlN0YXR1c1wiXWApO1xyXG4gIGF3YWl0IGV4cGVjdChkYXNoYm9hcmRTdGF0dXNDZWxsLmxvY2F0b3IoJy5kYXNoYm9hcmQtc3RhdHVzLWJhZGdlJykpLnRvSGF2ZVRleHQoJ093bmVyIGNvbnRhY3RlZCcpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi9zdGF0dXMtc2V0dGluZ3NgKTtcclxuICBhd2FpdCBwYWdlLnNldFZpZXdwb3J0U2l6ZSh7d2lkdGg6MzkwLGhlaWdodDo4NDR9KTtcclxuICBleHBlY3QoYXdhaXQgcGFnZS5ldmFsdWF0ZSgoKT0+ZG9jdW1lbnQuZG9jdW1lbnRFbGVtZW50LnNjcm9sbFdpZHRoPD1pbm5lcldpZHRoKzEpKS50b0JlKHRydWUpO1xyXG4gIGZvciAoY29uc3Qgcm91dGUgb2YgWycvYWRtaW4vZGFzaGJvYXJkLW1hbmFnZW1lbnQnLCcvYWRtaW4vcmV2aWV3J10pIHtcclxuICAgIGNvbnN0IHJlc3BvbnNlPWF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0ke3JvdXRlfWAse21heFJlZGlyZWN0czowfSk7XHJcbiAgICBleHBlY3QocmVzcG9uc2Uuc3RhdHVzKCkpLnRvQmUoMzAyKTtcclxuICAgIGV4cGVjdChyZXNwb25zZS5oZWFkZXJzKCkubG9jYXRpb24pLnRvQmUoJy9hZG1pbi9zdGF0dXMtc2V0dGluZ3MnKTtcclxuICB9XHJcbiAgY29uc3QgY2xlYXJlZD1hd2FpdCBwYWdlLnJlcXVlc3QucG9zdChgJHtiYXNlVVJMfS9hcGkvYWRtaW4vc3RhdHVzLXN0YXRlYCx7aGVhZGVyczp7T3JpZ2luOmJhc2VVUkwsJ1gtQ1NSRi1Ub2tlbic6Y3NyZn0sZGF0YTp7c3RhdHVzRGVmaW5pdGlvbnM6W10sc3RhdHVzQXNzaWdubWVudHM6W119fSk7XHJcbiAgZXhwZWN0KGNsZWFyZWQub2soKSkudG9CZSh0cnVlKTtcclxuICBleHBlY3QoZXJyb3JzKS50b0VxdWFsKFtdKTtcclxufSk7XHJcblxyXG50ZXN0KCdyZW1vdmVkIFJldmlldyB0b29scyBhcmUgdW5hdmFpbGFibGUgd2hpbGUgaW52ZW50b3J5IGNsZWFudXAgcmV2aWV3IHJlbWFpbnMnLCBhc3luYyAoe3BhZ2V9KSA9PiB7XHJcbiAgY29uc3QgbG9naW49YXdhaXQgcGFnZS5yZXF1ZXN0LnBvc3QoYCR7YmFzZVVSTH0vYXBpL2FkbWluL2xvZ2luYCx7ZGF0YTp7dXNlcm5hbWU6J3JlZ3Jlc3Npb24tcmV2aWV3ZXInLHBhc3N3b3JkfSxoZWFkZXJzOntPcmlnaW46YmFzZVVSTH19KTtcclxuICBleHBlY3QobG9naW4ub2soKSkudG9CZSh0cnVlKTtcclxuICBjb25zdCB7Y3NyZn09YXdhaXQgKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0vYXBpL2FkbWluL3Nlc3Npb25gKSkuanNvbigpO1xyXG4gIGZvciAoY29uc3Qgcm91dGUgb2YgWycvYWRtaW4vZ292ZXJuYW5jZScsJy9hZG1pbi9wYW5lbCcsJy9hZG1pbi1hc3NldHMvcGFuZWwuanMnXSkge1xyXG4gICAgZXhwZWN0KChhd2FpdCBwYWdlLnJlcXVlc3QuZ2V0KGAke2Jhc2VVUkx9JHtyb3V0ZX1gKSkuc3RhdHVzKCkscm91dGUpLnRvQmUoNDA0KTtcclxuICB9XHJcbiAgZm9yIChjb25zdCBlbmRwb2ludCBvZiBbJy9hcGkvYWRtaW4vc25hcHNob3RzJywnL2FwaS9hZG1pbi9jb21wYXJlJywnL2FwaS9hZG1pbi9xdWFsaXR5JywnL2FwaS9hZG1pbi9zbmFwc2hvdCddKSB7XHJcbiAgICBleHBlY3QoKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0ke2VuZHBvaW50fWApKS5zdGF0dXMoKSxlbmRwb2ludCkudG9CZSg0MDQpO1xyXG4gIH1cclxuICBjb25zdCBjYXB0dXJlPWF3YWl0IHBhZ2UucmVxdWVzdC5wb3N0KGAke2Jhc2VVUkx9L2FwaS9hZG1pbi9zbmFwc2hvdHNgLHtoZWFkZXJzOntPcmlnaW46YmFzZVVSTCwnWC1DU1JGLVRva2VuJzpjc3JmfSxkYXRhOnthY3Rpb246J2NhcHR1cmUnfX0pO1xyXG4gIGV4cGVjdChjYXB0dXJlLnN0YXR1cygpKS50b0JlKDQwNCk7XHJcbiAgZXhwZWN0KChhd2FpdCBwYWdlLnJlcXVlc3QuZ2V0KGAke2Jhc2VVUkx9L2FwaS9hZG1pbi9jbGVhbnVwLXJldmlld2ApKS5vaygpKS50b0JlKHRydWUpO1xyXG59KTtcclxuXHJcbnRlc3QoJ3NpZ24taW4gb3BlbnMgU3RhdHVzIHNldHRpbmdzIGFuZCBwcm90ZWN0cyB0aGUgQWRtaW4gaW52ZW50b3J5JywgYXN5bmMgKHsgcGFnZSB9LCB0ZXN0SW5mbykgPT4ge1xyXG4gIGNvbnN0IHNjcmlwdEVycm9ycyA9IFtdO1xyXG4gIHBhZ2Uub24oJ3BhZ2VlcnJvcicsIGVycm9yID0+IHNjcmlwdEVycm9ycy5wdXNoKGVycm9yLm1lc3NhZ2UpKTtcclxuICBleHBlY3QoKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0vYXBpL2FkbWluL2ludmVudG9yeWApKS5zdGF0dXMoKSkudG9CZSg0MDEpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbj9uZXh0PSR7ZW5jb2RlVVJJQ29tcG9uZW50KCcvYWRtaW4vc3RhdHVzLXNldHRpbmdzJyl9YCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignaHRtbCcpKS5ub3QudG9IYXZlQ2xhc3MoL3BhZ2UtbG9hZGluZy8pO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJy5yYWlsJykpLnRvSGF2ZUNvdW50KDApO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmdldEJ5Um9sZSgnbGluaycsIHtuYW1lOidCYWNrIHRvIGRhc2hib2FyZCcsZXhhY3Q6dHJ1ZX0pKS50b0hhdmVDb3VudCgxKTtcclxuICBhd2FpdCBwYWdlLnNjcmVlbnNob3Qoe3BhdGg6dGVzdEluZm8ub3V0cHV0UGF0aCgnc2lnbi1pbi5wbmcnKSxmdWxsUGFnZTp0cnVlfSk7XHJcbiAgYXdhaXQgcGFnZS5nZXRCeUxhYmVsKCdVc2VybmFtZScsIHsgZXhhY3Q6IHRydWUgfSkuZmlsbCgncmVncmVzc2lvbi1yZXZpZXdlcicpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlMYWJlbCgnUGFzc3dvcmQnLCB7IGV4YWN0OiB0cnVlIH0pLmZpbGwocGFzc3dvcmQpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCdidXR0b24nLCB7IG5hbWU6ICdTaWduIGluJywgZXhhY3Q6IHRydWUgfSkuY2xpY2soKTtcclxuICBhd2FpdCBleHBlY3QocGFnZSkudG9IYXZlVVJMKGAke2Jhc2VVUkx9L2FkbWluL3N0YXR1cy1zZXR0aW5nc2ApO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi9zdGF0dXMtc2V0dGluZ3NgKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjc3RhdHVzLW1lc3NhZ2UnKSkudG9Db250YWluVGV4dCgnTG9hZGVkIHNhdmVkIHN0YXR1cyBzZXR0aW5ncycpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmdldEJ5VGV4dCgnVW5hYmxlIHRvIGxvYWQgdGhpcyBwYWdlJywgeyBleGFjdDogdHJ1ZSB9KSkubm90LnRvQmVWaXNpYmxlKCk7XHJcbiAgY29uc3QgaW52ZW50b3J5UmVzcG9uc2UgPSBhd2FpdCBwYWdlLnJlcXVlc3QuZ2V0KGAke2Jhc2VVUkx9L2FwaS9hZG1pbi9pbnZlbnRvcnlgKTtcclxuICBleHBlY3QoaW52ZW50b3J5UmVzcG9uc2Uub2soKSkudG9CZSh0cnVlKTtcclxuICBjb25zdCBpbnZlbnRvcnkgPSBhd2FpdCBpbnZlbnRvcnlSZXNwb25zZS5qc29uKCk7XHJcbiAgY29uc3QgcHVibGljSW52ZW50b3J5ID0gYXdhaXQgKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0vaW52ZW50b3J5L2RhdGEvcHVibGljX3BvcnRmb2xpb19pbnZlbnRvcnkuanNvbmApKS5qc29uKCk7XHJcbiAgY29uc3QgcmVjb3JkID0gcHVibGljSW52ZW50b3J5LnJlY29yZHMuZmluZChpdGVtID0+IGl0ZW0ubGl2ZWxhYnNJZCAmJiBpdGVtLnRpdGxlICYmIFsnd29ya3Nob3AnLCdzcHJpbnQnXS5pbmNsdWRlcyhTdHJpbmcoaXRlbS50eXBlKS50b0xvd2VyQ2FzZSgpKSk7XHJcbiAgZXhwZWN0KHJlY29yZCkudG9CZVRydXRoeSgpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCd0YWInLHtuYW1lOidBc3NpZ25lZCBpdGVtcycsZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjaXRlbS1zZWFyY2gnKS5maWxsKHJlY29yZC5saXZlbGFic0lkKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjaXRlbS1yZXN1bHRzJykpLnRvQ29udGFpblRleHQocmVjb3JkLnRpdGxlKTtcclxuICBleHBlY3QoKGF3YWl0IHBhZ2UucmVxdWVzdC5nZXQoYCR7YmFzZVVSTH0vaW52ZW50b3J5L2RhdGEvcG9ydGZvbGlvX2ludmVudG9yeS5qc29uYCkpLnN0YXR1cygpKS50b0JlKDQwNCk7XHJcbiAgZXhwZWN0KHNjcmlwdEVycm9ycykudG9FcXVhbChbXSk7XHJcbiAgYXdhaXQgcGFnZS5zY3JlZW5zaG90KHsgcGF0aDogdGVzdEluZm8ub3V0cHV0UGF0aCgnc3RhdHVzLXNldHRpbmdzLnBuZycpLCBmdWxsUGFnZTogdHJ1ZSB9KTtcclxuICBhd2FpdCBwYWdlLmdvdG8oYCR7YmFzZVVSTH0vYWRtaW4vaW52ZW50b3J5YCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1jb3VudCcpKS50b0hhdmVUZXh0KGAke2ludmVudG9yeS5yZWNvcmRzLmxlbmd0aC50b0xvY2FsZVN0cmluZygpfSByZWNvcmRzYCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1yb3dzIHRyJykpLnRvSGF2ZUNvdW50KDEwKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXRhYmxlIHRoZWFkIHRoJykuZmlsdGVyKHtoYXNUZXh0Oi9eKExpdmVMYWJzIElEfFdNUyBJRHxUaXRsZXxBdXRob3IgXFwvIG93bmVyKSQvfSkpLnRvSGF2ZVRleHQoWydMaXZlTGFicyBJRCcsJ1dNUyBJRCcsJ1RpdGxlJywnQXV0aG9yIC8gb3duZXInXSk7XHJcbiAgZm9yKGNvbnN0IGtpbmQgb2YgWydXb3Jrc2hvcCcsJ1NwcmludCddKSB7XHJcbiAgICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktdHlwZScpLnNlbGVjdE9wdGlvbihraW5kKTtcclxuICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktY291bnQnKSkudG9IYXZlVGV4dChgJHtpbnZlbnRvcnkucmVjb3Jkcy5maWx0ZXIocj0+ci50eXBlPT09a2luZCkubGVuZ3RoLnRvTG9jYWxlU3RyaW5nKCl9IHJlY29yZHNgKTtcclxuICAgIGNvbnN0IGtpbmRzPWF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1yb3dzIHRyIHRkOm50aC1jaGlsZCg2KScpLmFsbFRleHRDb250ZW50cygpO1xyXG4gICAgZXhwZWN0KGtpbmRzLmV2ZXJ5KHZhbHVlPT52YWx1ZT09PWtpbmQpKS50b0JlKHRydWUpO1xyXG4gIH1cclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktdHlwZScpLnNlbGVjdE9wdGlvbignJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1zZWFyY2gnKSkudG9CZVZpc2libGUoKTtcclxuICBjb25zdCBjb250YWN0UmVjb3JkPWludmVudG9yeS5yZWNvcmRzLmZpbmQocmVjb3JkPT4ocmVjb3JkLmRldGFpbHN8fFtdKS5zb21lKHBhaXI9PkFycmF5LmlzQXJyYXkocGFpcikmJi9zdXBwb3J0IGNvbnRhY3R8d29ya3Nob3Agb3duZXIvaS50ZXN0KFN0cmluZyhwYWlyWzBdKSkmJlN0cmluZyhwYWlyWzFdfHwnJykudHJpbSgpKSk7XHJcbiAgaWYoY29udGFjdFJlY29yZCkge1xyXG4gICAgY29uc3QgY29udGFjdFZhbHVlPWNvbnRhY3RSZWNvcmQuZGV0YWlscy5maW5kKHBhaXI9PkFycmF5LmlzQXJyYXkocGFpcikmJi9zdXBwb3J0IGNvbnRhY3R8d29ya3Nob3Agb3duZXIvaS50ZXN0KFN0cmluZyhwYWlyWzBdKSkmJlN0cmluZyhwYWlyWzFdfHwnJykudHJpbSgpKVsxXTtcclxuICAgIGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1zZWFyY2gnKS5jbGljaygpO1xyXG4gICAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXNlYXJjaCcpLnByZXNzU2VxdWVudGlhbGx5KGNvbnRhY3RWYWx1ZSk7XHJcbiAgICBjb25zdCBleHBlY3RlZE1hdGNoZXM9aW52ZW50b3J5LnJlY29yZHMuZmlsdGVyKHJlY29yZD0+W3JlY29yZC50aXRsZSxyZWNvcmQubGl2ZWxhYnNJZCxyZWNvcmQud21zSWQscmVjb3JkLm93bmVyLHJlY29yZC5zZWFyY2hhYmxlLC4uLihyZWNvcmQuZGV0YWlsc3x8W10pLmZsYXRNYXAocGFpcj0+QXJyYXkuaXNBcnJheShwYWlyKT9wYWlyOltdKV0uam9pbignICcpLnRvTG9jYWxlTG93ZXJDYXNlKCkuaW5jbHVkZXMoU3RyaW5nKGNvbnRhY3RWYWx1ZSkudG9Mb2NhbGVMb3dlckNhc2UoKSkpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1zZWFyY2gnKSkudG9IYXZlVmFsdWUoY29udGFjdFZhbHVlKTtcclxuICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNpbnZlbnRvcnktY291bnQnKSkudG9IYXZlVGV4dChgJHtleHBlY3RlZE1hdGNoZXMubGVuZ3RoLnRvTG9jYWxlU3RyaW5nKCl9IHJlY29yZHNgKTtcclxuICAgIGV4cGVjdChleHBlY3RlZE1hdGNoZXMubGVuZ3RoKS50b0JlTGVzc1RoYW4oaW52ZW50b3J5LnJlY29yZHMubGVuZ3RoKTtcclxuICAgIGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1zZWFyY2gnKS5maWxsKCcnKTtcclxuICB9XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLmludmVudG9yeS1maWx0ZXItZGlzY2xvc3VyZScpKS50b0hhdmVDb3VudCgwKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcuaW52ZW50b3J5LWZpbHRlci1ncm91cCcpKS50b0hhdmVDb3VudCgzKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcuaW52ZW50b3J5LWZpbHRlci1ncm91cCBsZWdlbmQnKSkudG9IYXZlVGV4dChbJ0ZpbmQgYW5kIHJldmlldycsJ1B1Ymxpc2hpbmcnLCdPd25lcnNoaXAgYW5kIGNsZWFudXAnXSk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LXNjb3BlJykuc2VsZWN0T3B0aW9uKCdwdWJsaWMnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LWNvdW50JykpLnRvSGF2ZVRleHQoYCR7aW52ZW50b3J5LnJlY29yZHMuZmlsdGVyKHI9PlN0cmluZyhyLnB1Ymxpc2hUeXBlfHwnJykudG9Mb3dlckNhc2UoKT09PSdwdWJsaWMnJiZTdHJpbmcoci5wdWJsaXNoU3RhdHVzfHwnJykudG9Mb3dlckNhc2UoKT09PSdwdWJsaXNoZWQnKS5sZW5ndGgudG9Mb2NhbGVTdHJpbmcoKX0gcmVjb3Jkc2ApO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1zY29wZScpLnNlbGVjdE9wdGlvbignYWxsJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1jb3VudCcpKS50b0hhdmVUZXh0KGAke2ludmVudG9yeS5yZWNvcmRzLmxlbmd0aC50b0xvY2FsZVN0cmluZygpfSByZWNvcmRzYCk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjaW52ZW50b3J5LWNsZWFudXAtcXVldWUnKS5zZWxlY3RPcHRpb24oe2xhYmVsOidSZW1vdmFsIHJlcXVlc3RzJ30pO1xyXG4gIGNvbnN0IHJlcXVlc3RzPWludmVudG9yeS5yZWNvcmRzLmZpbHRlcihyPT5yLmNsZWFudXBRdWV1ZXMuaW5jbHVkZXMoJ1JlbW92YWwgcmVxdWVzdHMnKSk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2ludmVudG9yeS1jb3VudCcpKS50b0hhdmVUZXh0KGAke3JlcXVlc3RzLmxlbmd0aC50b0xvY2FsZVN0cmluZygpfSByZWNvcmRzYCk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCdbZGF0YS1tYW5hZ2Uta2V5XScpLmZpcnN0KCkuY2xpY2soKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjcmV2aWV3LWN1cnJlbnQnKSkudG9Db250YWluVGV4dCgnU291cmNlIHJldGlyZW1lbnQgY29uZmlybWVkOiBubycpO1xyXG4gIGV4cGVjdChzY3JpcHRFcnJvcnMpLnRvRXF1YWwoW10pO1xyXG4gIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKCdjbGVhbnVwLWludmVudG9yeS5wbmcnKSxmdWxsUGFnZTp0cnVlfSk7XHJcbn0pO1xyXG5cclxudGVzdCgnQWRtaW4gbWlzc2luZy1jb250YWN0IHF1ZXVlIHByaW9yaXRpemVzIHRoZSBtYWluIGF1dGhvciBhbmQgZ3JvdXBzIHNlY29uZGFyeSBjb250YWN0cycsIGFzeW5jICh7cGFnZX0sIHRlc3RJbmZvKSA9PiB7XHJcbiAgY29uc3QgdW5hdXRoZW50aWNhdGVkID0gYXdhaXQgcGFnZS5yZXF1ZXN0LmdldChgJHtiYXNlVVJMfS9hZG1pbi9pbnZlbnRvcnkvYXV0aG9yLWNvbnRyaWJ1dG9yLWdhcHNgKTtcclxuICBleHBlY3QodW5hdXRoZW50aWNhdGVkLm9rKCkpLnRvQmUodHJ1ZSk7XHJcbiAgZXhwZWN0KGF3YWl0IHVuYXV0aGVudGljYXRlZC50ZXh0KCkpLnRvQ29udGFpbignQWRtaW4gc2lnbiBpbicpO1xyXG4gIGV4cGVjdCgoYXdhaXQgcGFnZS5yZXF1ZXN0LmdldChgJHtiYXNlVVJMfS9hcGkvYWRtaW4vaW52ZW50b3J5YCkpLnN0YXR1cygpKS50b0JlKDQwMSk7XHJcblxyXG4gIGNvbnN0IGxvZ2luID0gYXdhaXQgcGFnZS5yZXF1ZXN0LnBvc3QoYCR7YmFzZVVSTH0vYXBpL2FkbWluL2xvZ2luYCwge1xyXG4gICAgZGF0YToge3VzZXJuYW1lOidyZWdyZXNzaW9uLXJldmlld2VyJyxwYXNzd29yZH0sIGhlYWRlcnM6IHtPcmlnaW46YmFzZVVSTH1cclxuICB9KTtcclxuICBleHBlY3QobG9naW4ub2soKSkudG9CZSh0cnVlKTtcclxuICBjb25zdCByZWNvcmRzID0gW1xyXG4gICAge2xpdmVsYWJzSWQ6J2dhcC0xJyx3bXNJZDonZmFtaWx5LTEnLHRpdGxlOidNYWluIGF1dGhvciBhbmQgYWRkaXRpb25hbCBjb250YWN0IG1pc3NpbmcnLHR5cGU6J1dvcmtzaG9wJyxjYXRlZ29yeTonT0NJJyxvd25lcjonUGxhdGZvcm0gVGVhbScscHVibGlzaFR5cGU6J1B1YmxpYycscHVibGlzaFN0YXR1czonUHVibGlzaGVkJyxzdGF0dXM6J1F1YXJ0ZXJseSBRQScsZGV0YWlsczpbWydPd25lciBHcm91cCcsJ1BsYXRmb3JtIFRlYW0nXSxbJ1dNUyBMYXN0IFVwZGF0ZScsJzIwMjYtMTEtMDdUMDE6MjI6MzRaJ11dfSxcclxuICAgIHtsaXZlbGFic0lkOidnYXAtMicsd21zSWQ6J2ZhbWlseS0yJyx0aXRsZTonTWFpbiBhdXRob3IgbWlzc2luZywgc3VwcG9ydCBjb250YWN0IGF2YWlsYWJsZScsdHlwZTonU3ByaW50JyxjYXRlZ29yeTonRGF0YWJhc2UnLG93bmVyOidhbGV4LmF1dGhvckBleGFtcGxlLmNvbScscHVibGlzaFR5cGU6J1B1YmxpYycscHVibGlzaFN0YXR1czonUHVibGlzaGVkJyxzdGF0dXM6J1F1YXJ0ZXJseSBRQScsZGV0YWlsczpbWydTdXBwb3J0IENvbnRhY3QgRW1haWwnLCdzdXBwb3J0QGV4YW1wbGUuY29tJ10sWydBY2tub3dsZWRnZW1lbnQgQ29udHJpYnV0b3JzJywnVGF5bG9yIENvbnRyaWJ1dG9yJ11dfSxcclxuICAgIHtsaXZlbGFic0lkOidnYXAtMycsd21zSWQ6J2ZhbWlseS0zJyx0aXRsZTonQXV0aG9yIHByZXNlbnQsIG5vIGFkZGl0aW9uYWwgY29udGFjdCcsdHlwZTonV29ya3Nob3AnLGNhdGVnb3J5OidPQ0knLG93bmVyOidjYXNleS5hdXRob3JAZXhhbXBsZS5jb20nLHB1Ymxpc2hUeXBlOidQcml2YXRlJyxwdWJsaXNoU3RhdHVzOidEcmFmdCcsc3RhdHVzOidJbiBwcm9ncmVzcycsZGV0YWlsczpbWydPd25lciBFbWFpbCcsJ2Nhc2V5LmF1dGhvckBleGFtcGxlLmNvbSddLFsnT3duZXIgR3JvdXAnLCdEQiBQcm9kdWN0IE1hbmFnZW1lbnQnXV19LFxyXG4gICAge2xpdmVsYWJzSWQ6J2dhcC00Jyx3bXNJZDonZmFtaWx5LTQnLHRpdGxlOidTZWNvbmQgYXV0aG9yIHByZXNlbnQsIG5vIGFkZGl0aW9uYWwgY29udGFjdCcsdHlwZTonV29ya3Nob3AnLGNhdGVnb3J5OidEYXRhYmFzZScsb3duZXI6J2pvcmRhbi5hdXRob3JAZXhhbXBsZS5jb20nLHB1Ymxpc2hUeXBlOidQdWJsaWMnLHB1Ymxpc2hTdGF0dXM6J1B1Ymxpc2hlZCcsc3RhdHVzOidRdWFydGVybHkgUUEnLGRldGFpbHM6W1snT3duZXIgRW1haWwnLCdqb3JkYW4uYXV0aG9yQGV4YW1wbGUuY29tJ11dfSxcclxuICAgIHtsaXZlbGFic0lkOidnYXAtNScsd21zSWQ6J2ZhbWlseS01Jyx0aXRsZTonVGVjaG5pY2FsIGNvbnRhY3QgYXZhaWxhYmxlJyx0eXBlOidXb3Jrc2hvcCcsY2F0ZWdvcnk6J09DSScsb3duZXI6J2Nhc2V5LmF1dGhvckBleGFtcGxlLmNvbScscHVibGlzaFR5cGU6J1B1YmxpYycscHVibGlzaFN0YXR1czonUHVibGlzaGVkJyxzdGF0dXM6J1F1YXJ0ZXJseSBRQScsZGV0YWlsczpbWydPd25lciBFbWFpbCcsJ2Nhc2V5LmF1dGhvckBleGFtcGxlLmNvbSddLFsnVGVjaCBDb250YWN0IEVtYWlsJywndGVjaEBleGFtcGxlLmNvbSddXX0sXHJcbiAgICB7bGl2ZWxhYnNJZDonY292ZXJlZC02Jyx3bXNJZDonZmFtaWx5LTYnLHRpdGxlOidCb3RoIGFkZGl0aW9uYWwgY29udGFjdHMgYXZhaWxhYmxlJyx0eXBlOidXb3Jrc2hvcCcsY2F0ZWdvcnk6J09DSScsb3duZXI6J2Nhc2V5LmF1dGhvckBleGFtcGxlLmNvbScscHVibGlzaFR5cGU6J1B1YmxpYycscHVibGlzaFN0YXR1czonUHVibGlzaGVkJyxzdGF0dXM6J1F1YXJ0ZXJseSBRQScsZGV0YWlsczpbWydPd25lciBFbWFpbCcsJ2Nhc2V5LmF1dGhvckBleGFtcGxlLmNvbSddLFsnU3VwcG9ydCBDb250YWN0IEVtYWlsJywnc3VwcG9ydEBleGFtcGxlLmNvbSddLFsnVGVjaCBDb250YWN0IEVtYWlsJywndGVjaEBleGFtcGxlLmNvbSddXX1cclxuICBdO1xyXG4gIGZvciAobGV0IGluZGV4PTc7aW5kZXg8PTE1O2luZGV4KyspIHJlY29yZHMucHVzaCh7XHJcbiAgICBsaXZlbGFic0lkOmBnYXAtJHtpbmRleH1gLHdtc0lkOmBmYW1pbHktJHtpbmRleH1gLHRpdGxlOmBVbmFzc2lnbmVkIGF1dGhvciAke2luZGV4fWAsdHlwZTonU3ByaW50JyxjYXRlZ29yeTonRGF0YWJhc2UnLG93bmVyOidQbGF0Zm9ybSBUZWFtJyxwdWJsaXNoVHlwZTonUHVibGljJyxwdWJsaXNoU3RhdHVzOidQdWJsaXNoZWQnLHN0YXR1czonUXVhcnRlcmx5IFFBJyxkZXRhaWxzOltbJ093bmVyIEdyb3VwJywnUGxhdGZvcm0gVGVhbSddXVxyXG4gIH0pO1xyXG4gIGF3YWl0IHBhZ2Uucm91dGUoJyoqL2FwaS9hZG1pbi9pbnZlbnRvcnknLCByb3V0ZSA9PiByb3V0ZS5mdWxmaWxsKHtcclxuICAgIHN0YXR1czoyMDAsY29udGVudFR5cGU6J2FwcGxpY2F0aW9uL2pzb24nLGJvZHk6SlNPTi5zdHJpbmdpZnkoe3JlY29yZHMsbWV0YWRhdGE6e3NuYXBzaG90X2RhdGU6JzIwMjYtMTEtMTInfX0pXHJcbiAgfSkpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhgJHtiYXNlVVJMfS9hZG1pbi9pbnZlbnRvcnlgKTtcclxuICBhd2FpdCBwYWdlLmdldEJ5Um9sZSgnbGluaycse25hbWU6J01pc3NpbmcgY29udGFjdCd9KS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlKS50b0hhdmVVUkwoL1xcL2FkbWluXFwvaW52ZW50b3J5XFwvYXV0aG9yLWNvbnRyaWJ1dG9yLWdhcHMkLyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2NvdmVyYWdlLXNvdXJjZS1ub3RlJykpLnRvSGF2ZUNvdW50KDApO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJy5jb3ZlcmFnZS1zdW1tYXJ5JykpLnRvSGF2ZUNvdW50KDApO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3Itc3RhdHVzJykpLnRvSGF2ZVZhbHVlKCdtaXNzaW5nJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2FkZGl0aW9uYWwtY29udGFjdC1zdGF0dXMnKSkudG9IYXZlVmFsdWUoJ2FueScpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItY291bnQnKSkudG9IYXZlVGV4dCgnMTEgcmVjb3JkcycpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3Itcm93cyB0cicpKS50b0hhdmVDb3VudCgxMCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1yb3dzJykpLnRvQ29udGFpblRleHQoJ01haW4gYXV0aG9yIG1pc3NpbmcnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXV0aG9yLWNvbnRyaWJ1dG9yLXJvd3MnKSkudG9Db250YWluVGV4dCgnTi9BJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1yb3dzJykpLnRvQ29udGFpblRleHQoJ3N1cHBvcnRAZXhhbXBsZS5jb20nKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXV0aG9yLWNvbnRyaWJ1dG9yLXJvd3MgdHInKS5maXJzdCgpLmxvY2F0b3IoJ1tkYXRhLWNvbHVtbi1sYWJlbD1cIldNUyB1cGRhdGVcIl0nKSkudG9IYXZlVGV4dCgnMjAyNi0xMS0wNycpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItdGFibGUgdGhlYWQnKSkubm90LnRvQ29udGFpblRleHQoJ0dpdEh1YiBjb250cmlidXRvcnMnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjc3VwcG9ydC1jb250YWN0LXN0YXR1cycpKS50b0hhdmVDb3VudCgwKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjdGVjaC1jb250YWN0LXN0YXR1cycpKS50b0hhdmVDb3VudCgwKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjY29udHJpYnV0b3Itc3RhdHVzJykpLnRvSGF2ZUNvdW50KDApO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItcGFnZS1zaXplJykpLnRvSGF2ZVZhbHVlKCcxMCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJ1tkYXRhLWNvdmVyYWdlLXBhZ2Utc2l6ZV0nKSkudG9IYXZlQ291bnQoMCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UuZ2V0QnlMYWJlbCgnTWFpbiBhdXRob3IgZW1haWwnKS5sb2NhdG9yKCdvcHRpb25bdmFsdWU9XCJhbnlcIl0nKSkudG9IYXZlVGV4dCgnQWxsIHJlY29yZHMnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5nZXRCeUxhYmVsKCdNYWluIGF1dGhvciBlbWFpbCcpLmxvY2F0b3IoJ29wdGlvblt2YWx1ZT1cIm1pc3NpbmdcIl0nKSkudG9IYXZlVGV4dCgnTWlzc2luZyBlbWFpbCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmdldEJ5TGFiZWwoJ01haW4gYXV0aG9yIGVtYWlsJykubG9jYXRvcignb3B0aW9uW3ZhbHVlPVwicHJlc2VudFwiXScpKS50b0hhdmVUZXh0KCdFbWFpbCBwcmVzZW50Jyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UuZ2V0QnlMYWJlbCgnQWRkaXRpb25hbCBjb250YWN0IGVtYWlsJykubG9jYXRvcignb3B0aW9uW3ZhbHVlPVwiYW55XCJdJykpLnRvSGF2ZVRleHQoJ0FsbCByZWNvcmRzJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UuZ2V0QnlMYWJlbCgnQWRkaXRpb25hbCBjb250YWN0IGVtYWlsJykubG9jYXRvcignb3B0aW9uW3ZhbHVlPVwibWlzc2luZ1wiXScpKS50b0hhdmVUZXh0KCdObyBhZGRpdGlvbmFsIGVtYWlsJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UuZ2V0QnlMYWJlbCgnQWRkaXRpb25hbCBjb250YWN0IGVtYWlsJykubG9jYXRvcignb3B0aW9uW3ZhbHVlPVwicHJlc2VudFwiXScpKS50b0hhdmVUZXh0KCdFbWFpbCBhdmFpbGFibGUnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjY292ZXJhZ2UtZmlsdGVyLWRpc2Nsb3N1cmUnKSkudG9IYXZlQ291bnQoMCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2dhcC10eXBlIG9wdGlvbicpLmZpbHRlcih7aGFzVGV4dDovXnVua25vd24kL2l9KSkudG9IYXZlQ291bnQoMCk7XHJcbiAgY29uc3QgZ2Fwc0h0bWwgPSBmcy5yZWFkRmlsZVN5bmMocGF0aC5qb2luKHJvb3QsJ2Rldi9hZG1pbi9hdXRob3ItY29udHJpYnV0b3ItZ2Fwcy5odG1sJyksJ3V0ZjgnKTtcclxuICBleHBlY3QoZ2Fwc0h0bWwpLm5vdC50b01hdGNoKC9jbGFzcz1cImNvdmVyYWdlLXJlc3VsdHMtdG9vbGJhclxccys8ZGl2Lyk7XHJcbiAgY29uc3QgaW52ZW50b3J5SHRtbCA9IGZzLnJlYWRGaWxlU3luYyhwYXRoLmpvaW4ocm9vdCwnZGV2L2FkbWluL2ludmVudG9yeS5odG1sJyksJ3V0ZjgnKTtcclxuICBleHBlY3QoaW52ZW50b3J5SHRtbCkubm90LnRvTWF0Y2goL2NsYXNzPVwiaW52ZW50b3J5LXRhYmxlLXRvb2xzXFxzKzxkaXYvKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcuY292ZXJhZ2UtcmVzdWx0cy10b29sYmFyJykpLnRvQmVWaXNpYmxlKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1zb3J0LCAjYXV0aG9yLWNvbnRyaWJ1dG9yLXNvcnQtZGlyZWN0aW9uJykpLnRvSGF2ZUNvdW50KDApO1xyXG4gIGNvbnN0IGNvdmVyYWdlVGl0bGUgPSBwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItdGFibGUgdGhbZGF0YS1jb3ZlcmFnZS1zb3J0LWtleT1cInRpdGxlXCJdIGJ1dHRvbicpO1xyXG4gIGF3YWl0IGNvdmVyYWdlVGl0bGUuY2xpY2soKTtcclxuICBhd2FpdCBleHBlY3QoY292ZXJhZ2VUaXRsZS5sb2NhdG9yKCd4cGF0aD0uLicpKS50b0hhdmVBdHRyaWJ1dGUoJ2FyaWEtc29ydCcsJ2Rlc2NlbmRpbmcnKTtcclxuICBhd2FpdCBjb3ZlcmFnZVRpdGxlLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KGNvdmVyYWdlVGl0bGUubG9jYXRvcigneHBhdGg9Li4nKSkudG9IYXZlQXR0cmlidXRlKCdhcmlhLXNvcnQnLCdhc2NlbmRpbmcnKTtcclxuXHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjYWRkaXRpb25hbC1jb250YWN0LXN0YXR1cycpLnNlbGVjdE9wdGlvbigncHJlc2VudCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItY291bnQnKSkudG9IYXZlVGV4dCgnMSByZWNvcmQnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXV0aG9yLWNvbnRyaWJ1dG9yLXJvd3MnKSkudG9Db250YWluVGV4dCgnc3VwcG9ydEBleGFtcGxlLmNvbScpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2FkZGl0aW9uYWwtY29udGFjdC1zdGF0dXMnKS5zZWxlY3RPcHRpb24oJ21pc3NpbmcnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXV0aG9yLWNvbnRyaWJ1dG9yLWNvdW50JykpLnRvSGF2ZVRleHQoJzEwIHJlY29yZHMnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXV0aG9yLWNvbnRyaWJ1dG9yLXJvd3MnKSkudG9Db250YWluVGV4dCgnQWRkaXRpb25hbCBjb250YWN0IG1pc3NpbmcnKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNhZGRpdGlvbmFsLWNvbnRhY3Qtc3RhdHVzJykuc2VsZWN0T3B0aW9uKCdhbnknKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNhdXRob3Itc3RhdHVzJykuc2VsZWN0T3B0aW9uKCdhbnknKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNhZGRpdGlvbmFsLWNvbnRhY3Qtc3RhdHVzJykuc2VsZWN0T3B0aW9uKCdtaXNzaW5nJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1jb3VudCcpKS50b0hhdmVUZXh0KCcxMiByZWNvcmRzJyk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjYXV0aG9yLXN0YXR1cycpLnNlbGVjdE9wdGlvbigncHJlc2VudCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItY291bnQnKSkudG9IYXZlVGV4dCgnMiByZWNvcmRzJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1yb3dzJykpLnRvQ29udGFpblRleHQoJ0F1dGhvciBwcmVzZW50LCBubyBhZGRpdGlvbmFsIGNvbnRhY3QnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXV0aG9yLWNvbnRyaWJ1dG9yLXJvd3MnKSkudG9Db250YWluVGV4dCgnU2Vjb25kIGF1dGhvciBwcmVzZW50LCBubyBhZGRpdGlvbmFsIGNvbnRhY3QnKTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItY2xlYXInKS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3Itc3RhdHVzJykpLnRvSGF2ZVZhbHVlKCdtaXNzaW5nJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2FkZGl0aW9uYWwtY29udGFjdC1zdGF0dXMnKSkudG9IYXZlVmFsdWUoJ2FueScpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItY291bnQnKSkudG9IYXZlVGV4dCgnMTEgcmVjb3JkcycpO1xyXG5cclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyNnYXAtc2VhcmNoJykuZmlsbCgnc3VwcG9ydEBleGFtcGxlLmNvbScpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItY291bnQnKSkudG9IYXZlVGV4dCgnMSByZWNvcmQnKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcjYXV0aG9yLWNvbnRyaWJ1dG9yLXJvd3MnKSkudG9Db250YWluVGV4dCgnc3VwcG9ydEBleGFtcGxlLmNvbScpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1jbGVhcicpLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1wYWdlLWxhYmVsJykpLnRvSGF2ZVRleHQoJ1BhZ2UgMSBvZiAyJyk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCdbZGF0YS1hdXRob3ItY29udHJpYnV0b3ItcGFnZT1cIm5leHRcIl0nKS5maXJzdCgpLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1wYWdlLWxhYmVsJykpLnRvSGF2ZVRleHQoJ1BhZ2UgMiBvZiAyJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1yb3dzIHRyJykpLnRvSGF2ZUNvdW50KDEpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignW2RhdGEtYXV0aG9yLWNvbnRyaWJ1dG9yLXBhZ2U9XCJwcmV2aW91c1wiXScpLmxhc3QoKS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdXRob3ItY29udHJpYnV0b3ItcGFnZS1sYWJlbCcpKS50b0hhdmVUZXh0KCdQYWdlIDEgb2YgMicpO1xyXG5cclxuICBjb25zdCBkb3dubG9hZFByb21pc2UgPSBwYWdlLndhaXRGb3JFdmVudCgnZG93bmxvYWQnKTtcclxuICBhd2FpdCBwYWdlLmdldEJ5VGV4dCgnRXhwb3J0IHZpc2libGUgcm93cycse2V4YWN0OnRydWV9KS5jbGljaygpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCdidXR0b24nLHtuYW1lOidDU1YgKC5jc3YpJ30pLmNsaWNrKCk7XHJcbiAgY29uc3QgZG93bmxvYWQgPSBhd2FpdCBkb3dubG9hZFByb21pc2U7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLmNvdmVyYWdlLXRhYmxlLXRvb2xzIC50YWJsZS1leHBvcnQtZHJvcGRvd24nKSkubm90LnRvSGF2ZUF0dHJpYnV0ZSgnb3BlbicpO1xyXG4gIGV4cGVjdChkb3dubG9hZC5zdWdnZXN0ZWRGaWxlbmFtZSgpKS50b01hdGNoKC9taXNzaW5nLWNvbnRhY3QtMTEtcm93c1xcLmNzdiQvKTtcclxuICBjb25zdCBvdXRwdXRQYXRoID0gYXdhaXQgZG93bmxvYWQucGF0aCgpO1xyXG4gIGNvbnN0IGNzdiA9IGZzLnJlYWRGaWxlU3luYyhvdXRwdXRQYXRoLCd1dGY4Jyk7XHJcbiAgZXhwZWN0KGNzdikudG9Db250YWluKCdNYWluIGF1dGhvciBtaXNzaW5nJyk7XHJcbiAgZXhwZWN0KGNzdikudG9Db250YWluKCdBZGRpdGlvbmFsIGNvbnRhY3QgZW1haWxzJyk7XHJcbiAgZXhwZWN0KGNzdikubm90LnRvQ29udGFpbignQWNrbm93bGVkZ2VtZW50IGNvbnRyaWJ1dG9ycycpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2F1dGhvci1jb250cmlidXRvci1jbGVhcicpLmNsaWNrKCk7XHJcblxyXG4gIGZvciAoY29uc3Qgd2lkdGggb2YgWzE0NDAsMzkwXSkge1xyXG4gICAgYXdhaXQgcGFnZS5zZXRWaWV3cG9ydFNpemUoe3dpZHRoLGhlaWdodDoxMDAwfSk7XHJcbiAgICBleHBlY3QoYXdhaXQgcGFnZS5ldmFsdWF0ZSgoKT0+ZG9jdW1lbnQuZG9jdW1lbnRFbGVtZW50LnNjcm9sbFdpZHRoPD1pbm5lcldpZHRoKzEpLGBwYWdlIG92ZXJmbG93cyBhdCAke3dpZHRofWApLnRvQmUodHJ1ZSk7XHJcbiAgICBjb25zdCB0b29sYmFyQm94PWF3YWl0IHBhZ2UubG9jYXRvcignLmNvdmVyYWdlLXJlc3VsdHMtdG9vbGJhcicpLmV2YWx1YXRlKGVsZW1lbnQ9Pih7aGVpZ2h0OmVsZW1lbnQuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCkuaGVpZ2h0LGNoaWxkcmVuOlsuLi5lbGVtZW50LmNoaWxkcmVuXS5tYXAoY2hpbGQ9Pih7Y2xhc3NOYW1lOmNoaWxkLmNsYXNzTmFtZSxoZWlnaHQ6Y2hpbGQuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCkuaGVpZ2h0LHNjcm9sbFdpZHRoOmNoaWxkLnNjcm9sbFdpZHRoLGNsaWVudFdpZHRoOmNoaWxkLmNsaWVudFdpZHRofSkpfSkpO1xyXG4gICAgZXhwZWN0KHRvb2xiYXJCb3guaGVpZ2h0LGB0YWJsZSBjb250cm9scyBzaG91bGQgc3RheSBjb21wYWN0IGF0ICR7d2lkdGh9OiAke0pTT04uc3RyaW5naWZ5KHRvb2xiYXJCb3gpfWApLnRvQmVMZXNzVGhhbih3aWR0aCA8IDcwMCA/IDI2MCA6IDkwKTtcclxuICAgIGlmICh3aWR0aCA+PSAxMTAwKSBleHBlY3QoYXdhaXQgcGFnZS5sb2NhdG9yKCcuY292ZXJhZ2UtdGFibGUtd3JhcCcpLmV2YWx1YXRlKGVsZW1lbnQ9PmVsZW1lbnQuc2Nyb2xsV2lkdGg8PWVsZW1lbnQuY2xpZW50V2lkdGgrMSksJ3RhYmxlIHNob3VsZCBmaXQgdGhlIGRlc2t0b3AgY29udGVudCB3aWR0aCcpLnRvQmUodHJ1ZSk7XHJcbiAgICBhd2FpdCBwYWdlLnNjcmVlbnNob3Qoe3BhdGg6dGVzdEluZm8ub3V0cHV0UGF0aChgYXV0aG9yLWNvbnRyaWJ1dG9yLWdhcHMtJHt3aWR0aH0ucG5nYCksZnVsbFBhZ2U6dHJ1ZSxhbmltYXRpb25zOidkaXNhYmxlZCd9KTtcclxuICB9XHJcbn0pO1xyXG4iXSwibWFwcGluZ3MiOiI7O0FBQUEsTUFBTTtFQUFFQSxJQUFJO0VBQUVDO0FBQU8sQ0FBQyxHQUFHQyxPQUFPLENBQUMsa0JBQWtCLENBQUM7QUFDcEQsTUFBTTtFQUFFQyxLQUFLO0VBQUVDO0FBQWEsQ0FBQyxHQUFHRixPQUFPLENBQUMsb0JBQW9CLENBQUM7QUFDN0QsTUFBTTtFQUFFRztBQUFLLENBQUMsR0FBR0gsT0FBTyxDQUFDLGFBQWEsQ0FBQztBQUN2QyxNQUFNSSxFQUFFLEdBQUdKLE9BQU8sQ0FBQyxTQUFTLENBQUM7QUFDN0IsTUFBTUssRUFBRSxHQUFHTCxPQUFPLENBQUMsU0FBUyxDQUFDO0FBQzdCLE1BQU1NLElBQUksR0FBR04sT0FBTyxDQUFDLFdBQVcsQ0FBQztBQUNqQyxNQUFNO0VBQUVPO0FBQVksQ0FBQyxHQUFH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