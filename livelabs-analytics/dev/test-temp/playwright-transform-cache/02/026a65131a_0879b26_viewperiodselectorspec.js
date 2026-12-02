"use strict";

const {
  test,
  expect
} = require('@playwright/test');
const tables = [['performance', 'top-performers-table'], ['urgent', 'jenkins-p1-action-table'], ['at-risk', 'at-risk-table'], ['retirement', 'retirement-review-table']];
const periods = ['Last 7 Days', 'Last 14 Days', 'Last 30 Days', 'Last 90 Days', 'Last 180 Days', 'Last 12 Months'];
const metric = (record, key) => {
  const values = new Map([...(record.details || []), ...(record.values || [])]);
  const value = String(values.get(key) ?? '').replaceAll(',', '').trim();
  const status = values.get('Dashboard Metric Status');
  const available = status === 'available_unique_title_scope' || status === 'matched_by_livelabs_id' && values.get('Dashboard Metric Scope') === 'exact_livelabs_id';
  return available && /^\d+$/.test(value) ? Number(value) : null;
};
for (const [view, id] of tables) test(`${view}: one views column switches all six periods without changing scores`, async ({
  page,
  request
}, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const payload = await (await request.get('/inventory/data/public_portfolio_inventory.json')).json();
  const records = new Map(payload.records.map(record => [String(record.livelabsId), record]));
  await page.goto(`/dashboard/?view=${view}`, {
    waitUntil: 'networkidle'
  });
  const table = page.locator('#' + id),
    panel = page.locator('.ranked-table-disclosure').filter({
      has: table
    });
  await panel.locator(':scope > summary').click();
  const select = panel.getByRole('combobox', {
    name: 'View period',
    exact: true
  });
  await expect(select.locator('option')).toHaveText(periods);
  const scores = () => table.locator('tbody tr[data-filter-row]').evaluateAll(rows => Object.fromEntries(rows.map(row => [row.dataset.livelabsId, row.querySelector('[data-column-label="Score"]')?.textContent || ''])));
  const original = await scores();
  for (const period of periods) {
    await select.selectOption('Views - ' + period);
    await expect(table.locator('thead [data-views-period-column]')).toHaveCount(1);
    expect((await table.locator('thead th').allTextContents()).filter(label => /^Views/.test(label))).toEqual(['Views']);
    const observed = await table.locator('tbody tr[data-filter-row]').evaluateAll(rows => rows.map(row => ({
      id: row.dataset.livelabsId,
      text: row.querySelector('[data-views-period-column]').textContent,
      columnCount: row.cells.length,
      headerCount: row.closest('table').tHead.rows[0].cells.length
    })));
    for (const item of observed) {
      const expected = metric(records.get(item.id), 'Views - ' + period);
      expect(item.text).toBe(expected === null ? 'N/A' : expected.toLocaleString());
      expect(item.columnCount).toBe(item.headerCount);
    }
    expect(await scores()).toEqual(original);
  }
  await select.selectOption('Views - Last 90 Days');
  await table.getByRole('button', {
    name: 'Views',
    exact: true
  }).click();
  let values = await table.locator('tbody tr[data-filter-row]:visible [data-views-period-column]').evaluateAll(cells => cells.map(cell => cell.dataset.sortValue).filter(value => value !== '').map(Number));
  expect(values).toEqual([...values].sort((a, b) => b - a));
  await select.selectOption('Views - Last 7 Days');
  values = await table.locator('tbody tr[data-filter-row]:visible [data-views-period-column]').evaluateAll(cells => cells.map(cell => cell.dataset.sortValue).filter(value => value !== '').map(Number));
  expect(values).toEqual([...values].sort((a, b) => b - a));
  await table.getByRole('button', {
    name: 'Views',
    exact: true
  }).click();
  await expect(table.locator('thead [data-views-period-column]')).toHaveAttribute('aria-sort', 'ascending');
  values = await table.locator('tbody tr[data-filter-row]:visible [data-views-period-column]').evaluateAll(cells => cells.map(cell => cell.dataset.sortValue).filter(value => value !== '').map(Number));
  expect(values).toEqual([...values].sort((a, b) => a - b));
  const menu = panel.locator('.table-export-dropdown');
  await menu.locator('summary').click();
  const pending = page.waitForEvent('download');
  await menu.getByRole('button', {
    name: 'JSON (.json)',
    exact: true
  }).click();
  const download = await pending,
    report = JSON.parse(require('node:fs').readFileSync(await download.path(), 'utf8'));
  expect(report.viewPeriod).toBe('Views - Last 7 Days');
  expect(report.columns.filter(column => column.startsWith('Views'))).toEqual(['Views · Last 7 Days']);
  for (const row of report.rows) {
    const expected = metric(records.get(String(row['LiveLabs ID'])), 'Views - Last 7 Days');
    expect(row['Views · Last 7 Days']).toBe(expected === null ? 'N/A' : expected.toLocaleString());
  }
  await panel.getByRole('button', {
    name: 'Clear filters',
    exact: true
  }).click();
  await expect(select).toHaveValue('Views - Last 12 Months');
  await panel.locator('.table-quick-filters').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath(`${view}-1440.png`),
    animations: 'disabled'
  });
  for (const width of [1200, 1100, 1024, 720]) {
    await page.setViewportSize({
      width,
      height: 1000
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${view} at ${width}: page overflow`).toBe(true);
    expect(await panel.locator('.table-quick-filters').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await page.setViewportSize({
    width: 390,
    height: 1000
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(select).toBeVisible();
  await select.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath(`${view}-390.png`),
    animations: 'disabled'
  });
  expect(errors).toEqual([]);
});
test('Views uses the same periods and search result actions use teal', async ({
  page,
  request
}, testInfo) => {
  const payload = await (await request.get('/inventory/data/public_portfolio_inventory.json')).json();
  const records = new Map(payload.records.map(record => [String(record.livelabsId), record]));
  await page.goto('/views/', {
    waitUntil: 'networkidle'
  });
  await expect(page.getByRole('combobox', {
    name: 'View period',
    exact: true
  }).locator('option')).toHaveText(periods);
  for (const period of periods) {
    await page.locator('#views-period').selectOption('Views - ' + period);
    await expect(page.locator('#views-count-heading')).toHaveText('Views · ' + period);
    const rows = await page.locator('#views-table-body tr[data-details-url]').evaluateAll(rows => rows.map(row => ({
      id: new URL(row.dataset.detailsUrl).searchParams.get('livelabs_id'),
      rank: row.cells[0].textContent,
      text: row.lastElementChild.textContent
    })));
    expect(rows).toHaveLength(10);
    for (const row of rows) {
      const record = records.get(row.id),
        expected = metric(record, 'Views - ' + period);
      expect(row.text).toBe(expected === null ? 'N/A' : expected.toLocaleString());
      const details = new Map(record.details || []),
        rank = String(details.get('Views - ' + period + ' Rank') ?? '').trim();
      expect(row.rank).toBe(expected === null || !/^\d+$/.test(rank) ? 'N/A' : Number(rank).toLocaleString());
    }
  }
  await page.goto('/dashboard/', {
    waitUntil: 'networkidle'
  });
  await page.locator('#global-workshop-search').fill('adb');
  const result = page.locator('.author-search-result').first();
  await expect(result).toBeVisible();
  const primary = result.getByRole('link', {
      name: 'Open record',
      exact: true
    }),
    secondary = result.locator('.author-search-actions .author-button').last();
  expect(await primary.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(37, 94, 99)');
  expect(await secondary.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
  await page.screenshot({
    path: testInfo.outputPath('search-actions-teal.png'),
    animations: 'disabled'
  });
  await primary.focus();
  await expect(primary).toBeFocused();
  expect(await primary.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('solid');
  await primary.click();
  await expect(page.locator('.search-item-banner')).toBeVisible();
});
test('Dashboard and Views fall back to the exact WMS contact when the private contact API is unavailable', async ({
  page
}) => {
  await page.route('**/api/dashboard-contacts', route => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: '{"error":"unavailable"}'
  }));
  await page.goto('/views/', {
    waitUntil: 'networkidle'
  });
  const viewsRow = page.locator('#views-table-body tr[data-details-url*="livelabs_id=901"]');
  await expect(viewsRow).toHaveCount(1);
  await expect(viewsRow.locator('td').nth(6)).toContainText('mike.matthews@oracle.com');
  await page.goto('/dashboard/?view=performance', {
    waitUntil: 'networkidle'
  });
  const panel = page.locator('.ranked-table-disclosure').filter({
    has: page.locator('#top-performers-table')
  });
  await panel.locator(':scope > summary').click();
  const dashboardRow = page.locator('#top-performers-table tbody tr[data-livelabs-id="901"]');
  await expect(dashboardRow.locator('[data-additional-contact-column]')).toContainText('mike.matthews@oracle.com');
});
test('Exact LiveLabs ID view counts stay visible in Dashboard and Views without API support', async ({
  page
}) => {
  await page.goto('/dashboard/?view=performance', {
    waitUntil: 'networkidle'
  });
  const panel = page.locator('.ranked-table-disclosure').filter({
    has: page.locator('#top-performers-table')
  });
  await panel.locator(':scope > summary').click();
  await panel.getByRole('combobox', {
    name: 'View period',
    exact: true
  }).selectOption('Views - Last 12 Months');
  const dashboardRow = page.locator('#top-performers-table tbody tr[data-livelabs-id="901"]');
  await expect(dashboardRow.locator('[data-views-period-column]')).toHaveText('317,986');
  await expect(dashboardRow.locator('[data-additional-contact-column]')).toContainText('mike.matthews@oracle.com');
  await page.goto('/views/', {
    waitUntil: 'networkidle'
  });
  await page.locator('#views-search').fill('901');
  const viewsRow = page.locator('#views-table-body tr[data-details-url*="livelabs_id=901"]');
  await expect(viewsRow).toHaveCount(1);
  await expect(viewsRow.locator('td').nth(6)).toContainText('mike.matthews@oracle.com');
  await expect(viewsRow.locator('td').last()).toHaveText('317,986');
});
test('periods stay independent across dashboard tabs and an empty urgent table spans every column', async ({
  page,
  request
}) => {
  await page.goto('/dashboard/?view=performance', {
    waitUntil: 'networkidle'
  });
  const top = page.locator('.ranked-table-disclosure').filter({
    has: page.locator('#top-performers-table')
  });
  await top.locator(':scope > summary').click();
  await top.getByRole('combobox', {
    name: 'View period',
    exact: true
  }).selectOption('Views - Last 14 Days');
  await page.getByRole('tab', {
    name: 'P1 urgent action',
    exact: true
  }).click();
  const urgent = page.locator('.ranked-table-disclosure').filter({
    has: page.locator('#jenkins-p1-action-table')
  });
  await urgent.locator(':scope > summary').click();
  await expect(urgent.getByRole('combobox', {
    name: 'View period',
    exact: true
  })).toHaveValue('Views - Last 12 Months');
  await page.getByRole('tab', {
    name: 'Top Performers',
    exact: true
  }).click();
  await expect(top.getByRole('combobox', {
    name: 'View period',
    exact: true
  })).toHaveValue('Views - Last 14 Days');
  const state = await (await request.get('/api/dashboard-admin-state')).json();
  await page.route('**/api/dashboard-admin-state', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ...state,
      qaReportMerge: {
        ...state.qaReportMerge,
        id: 'empty-urgent-test',
        overlay: {}
      }
    })
  }));
  await page.goto('/dashboard/?view=urgent', {
    waitUntil: 'networkidle'
  });
  const table = page.locator('#jenkins-p1-action-table');
  expect(await table.locator('tbody td[colspan]').getAttribute('colspan')).toBe(String(await table.locator('thead th').count()));
});
//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJuYW1lcyI6WyJ0ZXN0IiwiZXhwZWN0IiwicmVxdWlyZSIsInRhYmxlcyIsInBlcmlvZHMiLCJtZXRyaWMiLCJyZWNvcmQiLCJrZXkiLCJ2YWx1ZXMiLCJNYXAiLCJkZXRhaWxzIiwidmFsdWUiLCJTdHJpbmciLCJnZXQiLCJyZXBsYWNlQWxsIiwidHJpbSIsInN0YXR1cyIsImF2YWlsYWJsZSIsIk51bWJlciIsInZpZXciLCJpZCIsInBhZ2UiLCJyZXF1ZXN0IiwidGVzdEluZm8iLCJlcnJvcnMiLCJvbiIsImVycm9yIiwicHVzaCIsIm1lc3NhZ2UiLCJwYXlsb2FkIiwianNvbiIsInJlY29yZHMiLCJtYXAiLCJsaXZlbGFic0lkIiwiZ290byIsIndhaXRVbnRpbCIsInRhYmxlIiwibG9jYXRvciIsInBhbmVsIiwiZmlsdGVyIiwiaGFzIiwiY2xpY2siLCJzZWxlY3QiLCJnZXRCeVJvbGUiLCJuYW1lIiwiZXhhY3QiLCJ0b0hhdmVUZXh0Iiwic2NvcmVzIiwiZXZhbHVhdGVBbGwiLCJyb3dzIiwiT2JqZWN0IiwiZnJvbUVudHJpZXMiLCJyb3ciLCJkYXRhc2V0IiwicXVlcnlTZWxlY3RvciIsInRleHRDb250ZW50Iiwib3JpZ2luYWwiLCJwZXJpb2QiLCJzZWxlY3RPcHRpb24iLCJ0b0hhdmVDb3VudCIsImFsbFRleHRDb250ZW50cyIsImxhYmVsIiwidG9FcXVhbCIsIm9ic2VydmVkIiwidGV4dCIsImNvbHVtbkNvdW50IiwiY2VsbHMiLCJsZW5ndGgiLCJoZWFkZXJDb3VudCIsImNsb3Nlc3QiLCJ0SGVhZCIsIml0ZW0iLCJleHBlY3RlZCIsInRvQmUiLCJ0b0xvY2FsZVN0cmluZyIsImNlbGwiLCJzb3J0VmFsdWUiLCJzb3J0IiwiYSIsImIiLCJ0b0hhdmVBdHRyaWJ1dGUiLCJtZW51IiwicGVuZGluZyIsIndhaXRGb3JFdmVudCIsImRvd25sb2FkIiwicmVwb3J0IiwiSlNPTiIsInBhcnNlIiwicmVhZEZpbGVTeW5jIiwicGF0aCIsInZpZXdQZXJpb2QiLCJjb2x1bW5zIiwiY29sdW1uIiwic3RhcnRzV2l0aCIsInRvSGF2ZVZhbHVlIiwic2Nyb2xsSW50b1ZpZXdJZk5lZWRlZCIsInNjcmVlbnNob3QiLCJvdXRwdXRQYXRoIiwiYW5pbWF0aW9ucyIsIndpZHRoIiwic2V0Vmlld3BvcnRTaXplIiwiaGVpZ2h0IiwiZXZhbHVhdGUiLCJkb2N1bWVudCIsImRvY3VtZW50RWxlbWVudCIsInNjcm9sbFdpZHRoIiwiaW5uZXJXaWR0aCIsImVsIiwiY2xpZW50V2lkdGgiLCJ0b0JlVmlzaWJsZSIsIlVSTCIsImRldGFpbHNVcmwiLCJzZWFyY2hQYXJhbXMiLCJyYW5rIiwibGFzdEVsZW1lbnRDaGlsZCIsInRvSGF2ZUxlbmd0aCIsImZpbGwiLCJyZXN1bHQiLCJmaXJzdCIsInByaW1hcnkiLCJzZWNvbmRhcnkiLCJsYXN0IiwiZ2V0Q29tcHV0ZWRTdHlsZSIsImJhY2tncm91bmRDb2xvciIsImZvY3VzIiwidG9CZUZvY3VzZWQiLCJvdXRsaW5lU3R5bGUiLCJyb3V0ZSIsImZ1bGZpbGwiLCJjb250ZW50VHlwZSIsImJvZHkiLCJ2aWV3c1JvdyIsIm50aCIsInRvQ29udGFpblRleHQiLCJkYXNoYm9hcmRSb3ciLCJ0b3AiLCJ1cmdlbnQiLCJzdGF0ZSIsInN0cmluZ2lmeSIsInFhUmVwb3J0TWVyZ2UiLCJvdmVybGF5IiwiZ2V0QXR0cmlidXRlIiwiY291bnQiXSwic291cmNlcyI6WyJ2aWV3LXBlcmlvZC1zZWxlY3Rvci5zcGVjLmNqcyJdLCJzb3VyY2VzQ29udGVudCI6WyJjb25zdCB7dGVzdCxleHBlY3R9PXJlcXVpcmUoJ0BwbGF5d3JpZ2h0L3Rlc3QnKTtcclxuXHJcbmNvbnN0IHRhYmxlcz1bWydwZXJmb3JtYW5jZScsJ3RvcC1wZXJmb3JtZXJzLXRhYmxlJ10sWyd1cmdlbnQnLCdqZW5raW5zLXAxLWFjdGlvbi10YWJsZSddLFsnYXQtcmlzaycsJ2F0LXJpc2stdGFibGUnXSxbJ3JldGlyZW1lbnQnLCdyZXRpcmVtZW50LXJldmlldy10YWJsZSddXTtcclxuY29uc3QgcGVyaW9kcz1bJ0xhc3QgNyBEYXlzJywnTGFzdCAxNCBEYXlzJywnTGFzdCAzMCBEYXlzJywnTGFzdCA5MCBEYXlzJywnTGFzdCAxODAgRGF5cycsJ0xhc3QgMTIgTW9udGhzJ107XHJcbmNvbnN0IG1ldHJpYz0ocmVjb3JkLGtleSk9PntcclxuICBjb25zdCB2YWx1ZXM9bmV3IE1hcChbLi4uKHJlY29yZC5kZXRhaWxzfHxbXSksLi4uKHJlY29yZC52YWx1ZXN8fFtdKV0pO1xyXG4gIGNvbnN0IHZhbHVlPVN0cmluZyh2YWx1ZXMuZ2V0KGtleSk/PycnKS5yZXBsYWNlQWxsKCcsJywnJykudHJpbSgpO1xyXG4gIGNvbnN0IHN0YXR1cz12YWx1ZXMuZ2V0KCdEYXNoYm9hcmQgTWV0cmljIFN0YXR1cycpO1xyXG4gIGNvbnN0IGF2YWlsYWJsZT1zdGF0dXM9PT0nYXZhaWxhYmxlX3VuaXF1ZV90aXRsZV9zY29wZSdcclxuICAgIHx8IHN0YXR1cz09PSdtYXRjaGVkX2J5X2xpdmVsYWJzX2lkJyYmdmFsdWVzLmdldCgnRGFzaGJvYXJkIE1ldHJpYyBTY29wZScpPT09J2V4YWN0X2xpdmVsYWJzX2lkJztcclxuICByZXR1cm4gYXZhaWxhYmxlICYmIC9eXFxkKyQvLnRlc3QodmFsdWUpP051bWJlcih2YWx1ZSk6bnVsbDtcclxufTtcclxuXHJcbmZvcihjb25zdCBbdmlldyxpZF0gb2YgdGFibGVzKXRlc3QoYCR7dmlld306IG9uZSB2aWV3cyBjb2x1bW4gc3dpdGNoZXMgYWxsIHNpeCBwZXJpb2RzIHdpdGhvdXQgY2hhbmdpbmcgc2NvcmVzYCxhc3luYyh7cGFnZSxyZXF1ZXN0fSx0ZXN0SW5mbyk9PntcclxuICBjb25zdCBlcnJvcnM9W107cGFnZS5vbigncGFnZWVycm9yJyxlcnJvcj0+ZXJyb3JzLnB1c2goZXJyb3IubWVzc2FnZSkpO1xyXG4gIGNvbnN0IHBheWxvYWQ9YXdhaXQoYXdhaXQgcmVxdWVzdC5nZXQoJy9pbnZlbnRvcnkvZGF0YS9wdWJsaWNfcG9ydGZvbGlvX2ludmVudG9yeS5qc29uJykpLmpzb24oKTtcclxuICBjb25zdCByZWNvcmRzPW5ldyBNYXAocGF5bG9hZC5yZWNvcmRzLm1hcChyZWNvcmQ9PltTdHJpbmcocmVjb3JkLmxpdmVsYWJzSWQpLHJlY29yZF0pKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oYC9kYXNoYm9hcmQvP3ZpZXc9JHt2aWV3fWAse3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgY29uc3QgdGFibGU9cGFnZS5sb2NhdG9yKCcjJytpZCkscGFuZWw9cGFnZS5sb2NhdG9yKCcucmFua2VkLXRhYmxlLWRpc2Nsb3N1cmUnKS5maWx0ZXIoe2hhczp0YWJsZX0pO1xyXG4gIGF3YWl0IHBhbmVsLmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gIGNvbnN0IHNlbGVjdD1wYW5lbC5nZXRCeVJvbGUoJ2NvbWJvYm94Jyx7bmFtZTonVmlldyBwZXJpb2QnLGV4YWN0OnRydWV9KTtcclxuICBhd2FpdCBleHBlY3Qoc2VsZWN0LmxvY2F0b3IoJ29wdGlvbicpKS50b0hhdmVUZXh0KHBlcmlvZHMpO1xyXG4gIGNvbnN0IHNjb3Jlcz0oKT0+dGFibGUubG9jYXRvcigndGJvZHkgdHJbZGF0YS1maWx0ZXItcm93XScpLmV2YWx1YXRlQWxsKHJvd3M9Pk9iamVjdC5mcm9tRW50cmllcyhyb3dzLm1hcChyb3c9Pltyb3cuZGF0YXNldC5saXZlbGFic0lkLHJvdy5xdWVyeVNlbGVjdG9yKCdbZGF0YS1jb2x1bW4tbGFiZWw9XCJTY29yZVwiXScpPy50ZXh0Q29udGVudHx8JyddKSkpO1xyXG4gIGNvbnN0IG9yaWdpbmFsPWF3YWl0IHNjb3JlcygpO1xyXG4gIGZvcihjb25zdCBwZXJpb2Qgb2YgcGVyaW9kcyl7XHJcbiAgICBhd2FpdCBzZWxlY3Quc2VsZWN0T3B0aW9uKCdWaWV3cyAtICcrcGVyaW9kKTtcclxuICAgIGF3YWl0IGV4cGVjdCh0YWJsZS5sb2NhdG9yKCd0aGVhZCBbZGF0YS12aWV3cy1wZXJpb2QtY29sdW1uXScpKS50b0hhdmVDb3VudCgxKTtcclxuICAgIGV4cGVjdCgoYXdhaXQgdGFibGUubG9jYXRvcigndGhlYWQgdGgnKS5hbGxUZXh0Q29udGVudHMoKSkuZmlsdGVyKGxhYmVsPT4vXlZpZXdzLy50ZXN0KGxhYmVsKSkpLnRvRXF1YWwoWydWaWV3cyddKTtcclxuICAgIGNvbnN0IG9ic2VydmVkPWF3YWl0IHRhYmxlLmxvY2F0b3IoJ3Rib2R5IHRyW2RhdGEtZmlsdGVyLXJvd10nKS5ldmFsdWF0ZUFsbChyb3dzPT5yb3dzLm1hcChyb3c9Pih7aWQ6cm93LmRhdGFzZXQubGl2ZWxhYnNJZCx0ZXh0OnJvdy5xdWVyeVNlbGVjdG9yKCdbZGF0YS12aWV3cy1wZXJpb2QtY29sdW1uXScpLnRleHRDb250ZW50LGNvbHVtbkNvdW50OnJvdy5jZWxscy5sZW5ndGgsaGVhZGVyQ291bnQ6cm93LmNsb3Nlc3QoJ3RhYmxlJykudEhlYWQucm93c1swXS5jZWxscy5sZW5ndGh9KSkpO1xyXG4gICAgZm9yKGNvbnN0IGl0ZW0gb2Ygb2JzZXJ2ZWQpe1xyXG4gICAgICBjb25zdCBleHBlY3RlZD1tZXRyaWMocmVjb3Jkcy5nZXQoaXRlbS5pZCksJ1ZpZXdzIC0gJytwZXJpb2QpO1xyXG4gICAgICBleHBlY3QoaXRlbS50ZXh0KS50b0JlKGV4cGVjdGVkPT09bnVsbD8nTi9BJzpleHBlY3RlZC50b0xvY2FsZVN0cmluZygpKTtcclxuICAgICAgZXhwZWN0KGl0ZW0uY29sdW1uQ291bnQpLnRvQmUoaXRlbS5oZWFkZXJDb3VudCk7XHJcbiAgICB9XHJcbiAgICBleHBlY3QoYXdhaXQgc2NvcmVzKCkpLnRvRXF1YWwob3JpZ2luYWwpO1xyXG4gIH1cclxuICBhd2FpdCBzZWxlY3Quc2VsZWN0T3B0aW9uKCdWaWV3cyAtIExhc3QgOTAgRGF5cycpO1xyXG4gIGF3YWl0IHRhYmxlLmdldEJ5Um9sZSgnYnV0dG9uJyx7bmFtZTonVmlld3MnLGV4YWN0OnRydWV9KS5jbGljaygpO1xyXG4gIGxldCB2YWx1ZXM9YXdhaXQgdGFibGUubG9jYXRvcigndGJvZHkgdHJbZGF0YS1maWx0ZXItcm93XTp2aXNpYmxlIFtkYXRhLXZpZXdzLXBlcmlvZC1jb2x1bW5dJykuZXZhbHVhdGVBbGwoY2VsbHM9PmNlbGxzLm1hcChjZWxsPT5jZWxsLmRhdGFzZXQuc29ydFZhbHVlKS5maWx0ZXIodmFsdWU9PnZhbHVlIT09JycpLm1hcChOdW1iZXIpKTtcclxuICBleHBlY3QodmFsdWVzKS50b0VxdWFsKFsuLi52YWx1ZXNdLnNvcnQoKGEsYik9PmItYSkpO1xyXG4gIGF3YWl0IHNlbGVjdC5zZWxlY3RPcHRpb24oJ1ZpZXdzIC0gTGFzdCA3IERheXMnKTtcclxuICB2YWx1ZXM9YXdhaXQgdGFibGUubG9jYXRvcigndGJvZHkgdHJbZGF0YS1maWx0ZXItcm93XTp2aXNpYmxlIFtkYXRhLXZpZXdzLXBlcmlvZC1jb2x1bW5dJykuZXZhbHVhdGVBbGwoY2VsbHM9PmNlbGxzLm1hcChjZWxsPT5jZWxsLmRhdGFzZXQuc29ydFZhbHVlKS5maWx0ZXIodmFsdWU9PnZhbHVlIT09JycpLm1hcChOdW1iZXIpKTtcclxuICBleHBlY3QodmFsdWVzKS50b0VxdWFsKFsuLi52YWx1ZXNdLnNvcnQoKGEsYik9PmItYSkpO1xyXG4gIGF3YWl0IHRhYmxlLmdldEJ5Um9sZSgnYnV0dG9uJyx7bmFtZTonVmlld3MnLGV4YWN0OnRydWV9KS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdCh0YWJsZS5sb2NhdG9yKCd0aGVhZCBbZGF0YS12aWV3cy1wZXJpb2QtY29sdW1uXScpKS50b0hhdmVBdHRyaWJ1dGUoJ2FyaWEtc29ydCcsJ2FzY2VuZGluZycpO1xyXG4gIHZhbHVlcz1hd2FpdCB0YWJsZS5sb2NhdG9yKCd0Ym9keSB0cltkYXRhLWZpbHRlci1yb3ddOnZpc2libGUgW2RhdGEtdmlld3MtcGVyaW9kLWNvbHVtbl0nKS5ldmFsdWF0ZUFsbChjZWxscz0+Y2VsbHMubWFwKGNlbGw9PmNlbGwuZGF0YXNldC5zb3J0VmFsdWUpLmZpbHRlcih2YWx1ZT0+dmFsdWUhPT0nJykubWFwKE51bWJlcikpO1xyXG4gIGV4cGVjdCh2YWx1ZXMpLnRvRXF1YWwoWy4uLnZhbHVlc10uc29ydCgoYSxiKT0+YS1iKSk7XHJcbiAgY29uc3QgbWVudT1wYW5lbC5sb2NhdG9yKCcudGFibGUtZXhwb3J0LWRyb3Bkb3duJyk7YXdhaXQgbWVudS5sb2NhdG9yKCdzdW1tYXJ5JykuY2xpY2soKTtcclxuICBjb25zdCBwZW5kaW5nPXBhZ2Uud2FpdEZvckV2ZW50KCdkb3dubG9hZCcpO2F3YWl0IG1lbnUuZ2V0QnlSb2xlKCdidXR0b24nLHtuYW1lOidKU09OICguanNvbiknLGV4YWN0OnRydWV9KS5jbGljaygpO1xyXG4gIGNvbnN0IGRvd25sb2FkPWF3YWl0IHBlbmRpbmcscmVwb3J0PUpTT04ucGFyc2UocmVxdWlyZSgnbm9kZTpmcycpLnJlYWRGaWxlU3luYyhhd2FpdCBkb3dubG9hZC5wYXRoKCksJ3V0ZjgnKSk7XHJcbiAgZXhwZWN0KHJlcG9ydC52aWV3UGVyaW9kKS50b0JlKCdWaWV3cyAtIExhc3QgNyBEYXlzJyk7XHJcbiAgZXhwZWN0KHJlcG9ydC5jb2x1bW5zLmZpbHRlcihjb2x1bW49PmNvbHVtbi5zdGFydHNXaXRoKCdWaWV3cycpKSkudG9FcXVhbChbJ1ZpZXdzIMK3IExhc3QgNyBEYXlzJ10pO1xyXG4gIGZvcihjb25zdCByb3cgb2YgcmVwb3J0LnJvd3Mpe2NvbnN0IGV4cGVjdGVkPW1ldHJpYyhyZWNvcmRzLmdldChTdHJpbmcocm93WydMaXZlTGFicyBJRCddKSksJ1ZpZXdzIC0gTGFzdCA3IERheXMnKTtleHBlY3Qocm93WydWaWV3cyDCtyBMYXN0IDcgRGF5cyddKS50b0JlKGV4cGVjdGVkPT09bnVsbD8nTi9BJzpleHBlY3RlZC50b0xvY2FsZVN0cmluZygpKTt9XHJcbiAgYXdhaXQgcGFuZWwuZ2V0QnlSb2xlKCdidXR0b24nLHtuYW1lOidDbGVhciBmaWx0ZXJzJyxleGFjdDp0cnVlfSkuY2xpY2soKTthd2FpdCBleHBlY3Qoc2VsZWN0KS50b0hhdmVWYWx1ZSgnVmlld3MgLSBMYXN0IDEyIE1vbnRocycpO1xyXG4gIGF3YWl0IHBhbmVsLmxvY2F0b3IoJy50YWJsZS1xdWljay1maWx0ZXJzJykuc2Nyb2xsSW50b1ZpZXdJZk5lZWRlZCgpO1xyXG4gIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKGAke3ZpZXd9LTE0NDAucG5nYCksYW5pbWF0aW9uczonZGlzYWJsZWQnfSk7XHJcbiAgZm9yKGNvbnN0IHdpZHRoIG9mIFsxMjAwLDExMDAsMTAyNCw3MjBdKXtcclxuICAgIGF3YWl0IHBhZ2Uuc2V0Vmlld3BvcnRTaXplKHt3aWR0aCxoZWlnaHQ6MTAwMH0pO1xyXG4gICAgZXhwZWN0KGF3YWl0IHBhZ2UuZXZhbHVhdGUoKCk9PmRvY3VtZW50LmRvY3VtZW50RWxlbWVudC5zY3JvbGxXaWR0aDw9aW5uZXJXaWR0aCsxKSxgJHt2aWV3fSBhdCAke3dpZHRofTogcGFnZSBvdmVyZmxvd2ApLnRvQmUodHJ1ZSk7XHJcbiAgICBleHBlY3QoYXdhaXQgcGFuZWwubG9jYXRvcignLnRhYmxlLXF1aWNrLWZpbHRlcnMnKS5ldmFsdWF0ZShlbD0+ZWwuc2Nyb2xsV2lkdGg8PWVsLmNsaWVudFdpZHRoKzEpKS50b0JlKHRydWUpO1xyXG4gIH1cclxuICBhd2FpdCBwYWdlLnNldFZpZXdwb3J0U2l6ZSh7d2lkdGg6MzkwLGhlaWdodDoxMDAwfSk7XHJcbiAgZXhwZWN0KGF3YWl0IHBhZ2UuZXZhbHVhdGUoKCk9PmRvY3VtZW50LmRvY3VtZW50RWxlbWVudC5zY3JvbGxXaWR0aDw9aW5uZXJXaWR0aCsxKSkudG9CZSh0cnVlKTtcclxuICBhd2FpdCBleHBlY3Qoc2VsZWN0KS50b0JlVmlzaWJsZSgpO1xyXG4gIGF3YWl0IHNlbGVjdC5zY3JvbGxJbnRvVmlld0lmTmVlZGVkKCk7XHJcbiAgYXdhaXQgcGFnZS5zY3JlZW5zaG90KHtwYXRoOnRlc3RJbmZvLm91dHB1dFBhdGgoYCR7dmlld30tMzkwLnBuZ2ApLGFuaW1hdGlvbnM6J2Rpc2FibGVkJ30pO1xyXG4gIGV4cGVjdChlcnJvcnMpLnRvRXF1YWwoW10pO1xyXG59KTtcclxuXHJcbnRlc3QoJ1ZpZXdzIHVzZXMgdGhlIHNhbWUgcGVyaW9kcyBhbmQgc2VhcmNoIHJlc3VsdCBhY3Rpb25zIHVzZSB0ZWFsJyxhc3luYyh7cGFnZSxyZXF1ZXN0fSx0ZXN0SW5mbyk9PntcclxuICBjb25zdCBwYXlsb2FkPWF3YWl0KGF3YWl0IHJlcXVlc3QuZ2V0KCcvaW52ZW50b3J5L2RhdGEvcHVibGljX3BvcnRmb2xpb19pbnZlbnRvcnkuanNvbicpKS5qc29uKCk7XHJcbiAgY29uc3QgcmVjb3Jkcz1uZXcgTWFwKHBheWxvYWQucmVjb3Jkcy5tYXAocmVjb3JkPT5bU3RyaW5nKHJlY29yZC5saXZlbGFic0lkKSxyZWNvcmRdKSk7XHJcbiAgYXdhaXQgcGFnZS5nb3RvKCcvdmlld3MvJyx7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5nZXRCeVJvbGUoJ2NvbWJvYm94Jyx7bmFtZTonVmlldyBwZXJpb2QnLGV4YWN0OnRydWV9KS5sb2NhdG9yKCdvcHRpb24nKSkudG9IYXZlVGV4dChwZXJpb2RzKTtcclxuICBmb3IoY29uc3QgcGVyaW9kIG9mIHBlcmlvZHMpe1xyXG4gICAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjdmlld3MtcGVyaW9kJykuc2VsZWN0T3B0aW9uKCdWaWV3cyAtICcrcGVyaW9kKTtcclxuICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyN2aWV3cy1jb3VudC1oZWFkaW5nJykpLnRvSGF2ZVRleHQoJ1ZpZXdzIMK3ICcrcGVyaW9kKTtcclxuICAgIGNvbnN0IHJvd3M9YXdhaXQgcGFnZS5sb2NhdG9yKCcjdmlld3MtdGFibGUtYm9keSB0cltkYXRhLWRldGFpbHMtdXJsXScpLmV2YWx1YXRlQWxsKHJvd3M9PnJvd3MubWFwKHJvdz0+KHtpZDpuZXcgVVJMKHJvdy5kYXRhc2V0LmRldGFpbHNVcmwpLnNlYXJjaFBhcmFtcy5nZXQoJ2xpdmVsYWJzX2lkJykscmFuazpyb3cuY2VsbHNbMF0udGV4dENvbnRlbnQsdGV4dDpyb3cubGFzdEVsZW1lbnRDaGlsZC50ZXh0Q29udGVudH0pKSk7XHJcbiAgICBleHBlY3Qocm93cykudG9IYXZlTGVuZ3RoKDEwKTtcclxuICAgIGZvcihjb25zdCByb3cgb2Ygcm93cyl7XHJcbiAgICAgIGNvbnN0IHJlY29yZD1yZWNvcmRzLmdldChyb3cuaWQpLCBleHBlY3RlZD1tZXRyaWMocmVjb3JkLCdWaWV3cyAtICcrcGVyaW9kKTtcclxuICAgICAgZXhwZWN0KHJvdy50ZXh0KS50b0JlKGV4cGVjdGVkPT09bnVsbD8nTi9BJzpleHBlY3RlZC50b0xvY2FsZVN0cmluZygpKTtcclxuICAgICAgY29uc3QgZGV0YWlscz1uZXcgTWFwKHJlY29yZC5kZXRhaWxzfHxbXSksIHJhbms9U3RyaW5nKGRldGFpbHMuZ2V0KCdWaWV3cyAtICcrcGVyaW9kKycgUmFuaycpPz8nJykudHJpbSgpO1xyXG4gICAgICBleHBlY3Qocm93LnJhbmspLnRvQmUoZXhwZWN0ZWQ9PT1udWxsfHwhL15cXGQrJC8udGVzdChyYW5rKT8nTi9BJzpOdW1iZXIocmFuaykudG9Mb2NhbGVTdHJpbmcoKSk7XHJcbiAgICB9XHJcbiAgfVxyXG4gIGF3YWl0IHBhZ2UuZ290bygnL2Rhc2hib2FyZC8nLHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcignI2dsb2JhbC13b3Jrc2hvcC1zZWFyY2gnKS5maWxsKCdhZGInKTtcclxuICBjb25zdCByZXN1bHQ9cGFnZS5sb2NhdG9yKCcuYXV0aG9yLXNlYXJjaC1yZXN1bHQnKS5maXJzdCgpO2F3YWl0IGV4cGVjdChyZXN1bHQpLnRvQmVWaXNpYmxlKCk7XHJcbiAgY29uc3QgcHJpbWFyeT1yZXN1bHQuZ2V0QnlSb2xlKCdsaW5rJyx7bmFtZTonT3BlbiByZWNvcmQnLGV4YWN0OnRydWV9KSxzZWNvbmRhcnk9cmVzdWx0LmxvY2F0b3IoJy5hdXRob3Itc2VhcmNoLWFjdGlvbnMgLmF1dGhvci1idXR0b24nKS5sYXN0KCk7XHJcbiAgZXhwZWN0KGF3YWl0IHByaW1hcnkuZXZhbHVhdGUoZWw9PmdldENvbXB1dGVkU3R5bGUoZWwpLmJhY2tncm91bmRDb2xvcikpLnRvQmUoJ3JnYigzNywgOTQsIDk5KScpO1xyXG4gIGV4cGVjdChhd2FpdCBzZWNvbmRhcnkuZXZhbHVhdGUoZWw9PmdldENvbXB1dGVkU3R5bGUoZWwpLmJhY2tncm91bmRDb2xvcikpLnRvQmUoJ3JnYigyNTUsIDI1NSwgMjU1KScpO1xyXG4gIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKCdzZWFyY2gtYWN0aW9ucy10ZWFsLnBuZycpLGFuaW1hdGlvbnM6J2Rpc2FibGVkJ30pO1xyXG4gIGF3YWl0IHByaW1hcnkuZm9jdXMoKTthd2FpdCBleHBlY3QocHJpbWFyeSkudG9CZUZvY3VzZWQoKTtcclxuICBleHBlY3QoYXdhaXQgcHJpbWFyeS5ldmFsdWF0ZShlbD0+Z2V0Q29tcHV0ZWRTdHlsZShlbCkub3V0bGluZVN0eWxlKSkudG9CZSgnc29saWQnKTtcclxuICBhd2FpdCBwcmltYXJ5LmNsaWNrKCk7YXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLnNlYXJjaC1pdGVtLWJhbm5lcicpKS50b0JlVmlzaWJsZSgpO1xyXG59KTtcclxuXHJcbnRlc3QoJ0Rhc2hib2FyZCBhbmQgVmlld3MgZmFsbCBiYWNrIHRvIHRoZSBleGFjdCBXTVMgY29udGFjdCB3aGVuIHRoZSBwcml2YXRlIGNvbnRhY3QgQVBJIGlzIHVuYXZhaWxhYmxlJywgYXN5bmMgKHtwYWdlfSkgPT4ge1xyXG4gIGF3YWl0IHBhZ2Uucm91dGUoJyoqL2FwaS9kYXNoYm9hcmQtY29udGFjdHMnLCByb3V0ZSA9PiByb3V0ZS5mdWxmaWxsKHtzdGF0dXM6NTAzLCBjb250ZW50VHlwZTonYXBwbGljYXRpb24vanNvbicsIGJvZHk6J3tcImVycm9yXCI6XCJ1bmF2YWlsYWJsZVwifSd9KSk7XHJcbiAgYXdhaXQgcGFnZS5nb3RvKCcvdmlld3MvJywge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgY29uc3Qgdmlld3NSb3c9cGFnZS5sb2NhdG9yKCcjdmlld3MtdGFibGUtYm9keSB0cltkYXRhLWRldGFpbHMtdXJsKj1cImxpdmVsYWJzX2lkPTkwMVwiXScpO1xyXG4gIGF3YWl0IGV4cGVjdCh2aWV3c1JvdykudG9IYXZlQ291bnQoMSk7XHJcbiAgYXdhaXQgZXhwZWN0KHZpZXdzUm93LmxvY2F0b3IoJ3RkJykubnRoKDYpKS50b0NvbnRhaW5UZXh0KCdtaWtlLm1hdHRoZXdzQG9yYWNsZS5jb20nKTtcclxuXHJcbiAgYXdhaXQgcGFnZS5nb3RvKCcvZGFzaGJvYXJkLz92aWV3PXBlcmZvcm1hbmNlJywge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgY29uc3QgcGFuZWw9cGFnZS5sb2NhdG9yKCcucmFua2VkLXRhYmxlLWRpc2Nsb3N1cmUnKS5maWx0ZXIoe2hhczpwYWdlLmxvY2F0b3IoJyN0b3AtcGVyZm9ybWVycy10YWJsZScpfSk7XHJcbiAgYXdhaXQgcGFuZWwubG9jYXRvcignOnNjb3BlID4gc3VtbWFyeScpLmNsaWNrKCk7XHJcbiAgY29uc3QgZGFzaGJvYXJkUm93PXBhZ2UubG9jYXRvcignI3RvcC1wZXJmb3JtZXJzLXRhYmxlIHRib2R5IHRyW2RhdGEtbGl2ZWxhYnMtaWQ9XCI5MDFcIl0nKTtcclxuICBhd2FpdCBleHBlY3QoZGFzaGJvYXJkUm93LmxvY2F0b3IoJ1tkYXRhLWFkZGl0aW9uYWwtY29udGFjdC1jb2x1bW5dJykpLnRvQ29udGFpblRleHQoJ21pa2UubWF0dGhld3NAb3JhY2xlLmNvbScpO1xyXG59KTtcclxuXHJcbnRlc3QoJ0V4YWN0IExpdmVMYWJzIElEIHZpZXcgY291bnRzIHN0YXkgdmlzaWJsZSBpbiBEYXNoYm9hcmQgYW5kIFZpZXdzIHdpdGhvdXQgQVBJIHN1cHBvcnQnLCBhc3luYyAoe3BhZ2V9KSA9PiB7XHJcbiAgYXdhaXQgcGFnZS5nb3RvKCcvZGFzaGJvYXJkLz92aWV3PXBlcmZvcm1hbmNlJywge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgY29uc3QgcGFuZWw9cGFnZS5sb2NhdG9yKCcucmFua2VkLXRhYmxlLWRpc2Nsb3N1cmUnKS5maWx0ZXIoe2hhczpwYWdlLmxvY2F0b3IoJyN0b3AtcGVyZm9ybWVycy10YWJsZScpfSk7XHJcbiAgYXdhaXQgcGFuZWwubG9jYXRvcignOnNjb3BlID4gc3VtbWFyeScpLmNsaWNrKCk7XHJcbiAgYXdhaXQgcGFuZWwuZ2V0QnlSb2xlKCdjb21ib2JveCcse25hbWU6J1ZpZXcgcGVyaW9kJyxleGFjdDp0cnVlfSkuc2VsZWN0T3B0aW9uKCdWaWV3cyAtIExhc3QgMTIgTW9udGhzJyk7XHJcbiAgY29uc3QgZGFzaGJvYXJkUm93PXBhZ2UubG9jYXRvcignI3RvcC1wZXJmb3JtZXJzLXRhYmxlIHRib2R5IHRyW2RhdGEtbGl2ZWxhYnMtaWQ9XCI5MDFcIl0nKTtcclxuICBhd2FpdCBleHBlY3QoZGFzaGJvYXJkUm93LmxvY2F0b3IoJ1tkYXRhLXZpZXdzLXBlcmlvZC1jb2x1bW5dJykpLnRvSGF2ZVRleHQoJzMxNyw5ODYnKTtcclxuICBhd2FpdCBleHBlY3QoZGFzaGJvYXJkUm93LmxvY2F0b3IoJ1tkYXRhLWFkZGl0aW9uYWwtY29udGFjdC1jb2x1bW5dJykpLnRvQ29udGFpblRleHQoJ21pa2UubWF0dGhld3NAb3JhY2xlLmNvbScpO1xyXG5cclxuICBhd2FpdCBwYWdlLmdvdG8oJy92aWV3cy8nLCB7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBhd2FpdCBwYWdlLmxvY2F0b3IoJyN2aWV3cy1zZWFyY2gnKS5maWxsKCc5MDEnKTtcclxuICBjb25zdCB2aWV3c1Jvdz1wYWdlLmxvY2F0b3IoJyN2aWV3cy10YWJsZS1ib2R5IHRyW2RhdGEtZGV0YWlscy11cmwqPVwibGl2ZWxhYnNfaWQ9OTAxXCJdJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHZpZXdzUm93KS50b0hhdmVDb3VudCgxKTtcclxuICBhd2FpdCBleHBlY3Qodmlld3NSb3cubG9jYXRvcigndGQnKS5udGgoNikpLnRvQ29udGFpblRleHQoJ21pa2UubWF0dGhld3NAb3JhY2xlLmNvbScpO1xyXG4gIGF3YWl0IGV4cGVjdCh2aWV3c1Jvdy5sb2NhdG9yKCd0ZCcpLmxhc3QoKSkudG9IYXZlVGV4dCgnMzE3LDk4NicpO1xyXG59KTtcclxuXHJcbnRlc3QoJ3BlcmlvZHMgc3RheSBpbmRlcGVuZGVudCBhY3Jvc3MgZGFzaGJvYXJkIHRhYnMgYW5kIGFuIGVtcHR5IHVyZ2VudCB0YWJsZSBzcGFucyBldmVyeSBjb2x1bW4nLGFzeW5jKHtwYWdlLHJlcXVlc3R9KT0+e1xyXG4gIGF3YWl0IHBhZ2UuZ290bygnL2Rhc2hib2FyZC8/dmlldz1wZXJmb3JtYW5jZScse3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgY29uc3QgdG9wPXBhZ2UubG9jYXRvcignLnJhbmtlZC10YWJsZS1kaXNjbG9zdXJlJykuZmlsdGVyKHtoYXM6cGFnZS5sb2NhdG9yKCcjdG9wLXBlcmZvcm1lcnMtdGFibGUnKX0pO1xyXG4gIGF3YWl0IHRvcC5sb2NhdG9yKCc6c2NvcGUgPiBzdW1tYXJ5JykuY2xpY2soKTtcclxuICBhd2FpdCB0b3AuZ2V0QnlSb2xlKCdjb21ib2JveCcse25hbWU6J1ZpZXcgcGVyaW9kJyxleGFjdDp0cnVlfSkuc2VsZWN0T3B0aW9uKCdWaWV3cyAtIExhc3QgMTQgRGF5cycpO1xyXG4gIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCd0YWInLHtuYW1lOidQMSB1cmdlbnQgYWN0aW9uJyxleGFjdDp0cnVlfSkuY2xpY2soKTtcclxuICBjb25zdCB1cmdlbnQ9cGFnZS5sb2NhdG9yKCcucmFua2VkLXRhYmxlLWRpc2Nsb3N1cmUnKS5maWx0ZXIoe2hhczpwYWdlLmxvY2F0b3IoJyNqZW5raW5zLXAxLWFjdGlvbi10YWJsZScpfSk7XHJcbiAgYXdhaXQgdXJnZW50LmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdCh1cmdlbnQuZ2V0QnlSb2xlKCdjb21ib2JveCcse25hbWU6J1ZpZXcgcGVyaW9kJyxleGFjdDp0cnVlfSkpLnRvSGF2ZVZhbHVlKCdWaWV3cyAtIExhc3QgMTIgTW9udGhzJyk7XHJcbiAgYXdhaXQgcGFnZS5nZXRCeVJvbGUoJ3RhYicse25hbWU6J1RvcCBQZXJmb3JtZXJzJyxleGFjdDp0cnVlfSkuY2xpY2soKTtcclxuICBhd2FpdCBleHBlY3QodG9wLmdldEJ5Um9sZSgnY29tYm9ib3gnLHtuYW1lOidWaWV3IHBlcmlvZCcsZXhhY3Q6dHJ1ZX0pKS50b0hhdmVWYWx1ZSgnVmlld3MgLSBMYXN0IDE0IERheXMnKTtcclxuICBjb25zdCBzdGF0ZT1hd2FpdChhd2FpdCByZXF1ZXN0LmdldCgnL2FwaS9kYXNoYm9hcmQtYWRtaW4tc3RhdGUnKSkuanNvbigpO1xyXG4gIGF3YWl0IHBhZ2Uucm91dGUoJyoqL2FwaS9kYXNoYm9hcmQtYWRtaW4tc3RhdGUnLHJvdXRlPT5yb3V0ZS5mdWxmaWxsKHtzdGF0dXM6MjAwLGNvbnRlbnRUeXBlOidhcHBsaWNhdGlvbi9qc29uJyxib2R5OkpTT04uc3RyaW5naWZ5KHsuLi5zdGF0ZSxxYVJlcG9ydE1lcmdlOnsuLi5zdGF0ZS5xYVJlcG9ydE1lcmdlLGlkOidlbXB0eS11cmdlbnQtdGVzdCcsb3ZlcmxheTp7fX19KX0pKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy9kYXNoYm9hcmQvP3ZpZXc9dXJnZW50Jyx7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBjb25zdCB0YWJsZT1wYWdlLmxvY2F0b3IoJyNqZW5raW5zLXAxLWFjdGlvbi10YWJsZScpO1xyXG4gIGV4cGVjdChhd2FpdCB0YWJsZS5sb2NhdG9yKCd0Ym9keSB0ZFtjb2xzcGFuXScpLmdldEF0dHJpYnV0ZSgnY29sc3BhbicpKS50b0JlKFN0cmluZyhhd2FpdCB0YWJsZS5sb2NhdG9yKCd0aGVhZCB0aCcpLmNvdW50KCkpKTtcclxufSk7XHJcbiJdLCJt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