"use strict";

const {
  test,
  expect
} = require('@playwright/test');
const tables = [['retirement', 'retirement-review-table'], ['at-risk', 'at-risk-table'], ['performance', 'top-performers-table']];
const inventoryRecords = JSON.parse(require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../../inventory/data/public_portfolio_inventory.json'), 'utf8')).records;
const liveStackIds = inventoryRecords.filter(record => /\blive\s*stacks?\b/i.test(record.title || '') || [...(record.details || []), ...(record.values || [])].some(pair => Array.isArray(pair) && ['livestack industry', 'livestack content role', 'livestack repository', 'livestack repository path', 'livestack github url'].includes(String(pair[0] || '').trim().toLocaleLowerCase()) && String(pair[1] || '').trim())).map(record => String(record.livelabsId));
test('LiveStacks stay searchable and detailed while ranked tables and Views omit them', async ({
  page
}) => {
  expect(liveStackIds).toHaveLength(17);
  for (const [view, id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {
      waitUntil: 'networkidle'
    });
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({
      has: table
    });
    if (!(await panel.evaluate(el => el.open))) await panel.locator(':scope > summary').click();
    for (const stackId of liveStackIds) {
      await expect(table.locator(`tr[data-livelabs-id="${stackId}"]`)).toHaveCount(0);
    }
  }
  await page.goto('/views/', {
    waitUntil: 'networkidle'
  });
  await expect(page.locator('#views-table-count')).toContainText('of 872 records');
  const detailIds = await page.locator('#views-table-body a[href*="livelabs_id="]').evaluateAll(links => links.map(link => new URL(link.href).searchParams.get('livelabs_id')));
  expect(detailIds.some(id => liveStackIds.includes(id))).toBe(false);
  const target = inventoryRecords.find(record => String(record.livelabsId) === '4421');
  await page.goto('/dashboard/?q=4421', {
    waitUntil: 'networkidle'
  });
  const result = page.locator('.author-search-result').filter({
    hasText: target.title
  }).first();
  await expect(result).toBeVisible();
  await result.getByRole('link', {
    name: 'Open record',
    exact: true
  }).click();
  await expect(page.locator('.search-view-header h2')).toHaveText(target.title);
  await expect(page.locator('#search-workshop-view')).toContainText('oracle-livelabs/livestack');
});
test('all dashboard tables omit focus filters and keep search, type and sorting', async ({
  page
}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/dashboard/', {
    waitUntil: 'networkidle'
  });
  await expect(page.locator('[data-cleanup-weekly-schedule]')).toHaveText('Review recommendations are published every two weeks on Mondays after Admin approval.');
  for (const [view, id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {
      waitUntil: 'networkidle'
    });
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({
      has: table
    });
    if (!(await panel.evaluate(el => el.open))) await panel.locator(':scope > summary').click();
    await expect(page.locator(`[data-dashboard-tab="${view}"]`)).toContainText(view === 'retirement' ? 'Disable now' : view === 'at-risk' ? 'At risk of retirement' : 'Top Performers');
    await expect(table.locator('thead')).not.toContainText('Tags');
    const range = panel.locator(`[data-pagination-range-for="${id}"]`);
    await expect(range).toBeVisible();
    await expect(range).not.toBeEmpty();
    const updateHeaders = await table.locator('thead th').allTextContents();
    expect(updateHeaders.filter(label => /update/i.test(label))).toHaveLength(1);
    expect(updateHeaders.filter(label => /workshop file update/i.test(label))).toHaveLength(1);
    expect(await panel.locator('[data-filter-mode="review-focus"], .filter-disclosure, .review-focus-groups').count()).toBe(0);
    await expect(panel.getByRole('searchbox', {
      name: 'Search this table',
      exact: true
    })).toBeVisible();
    await expect(panel.getByRole('combobox', {
      name: 'Content type',
      exact: true
    })).toBeVisible();
    await expect(panel.getByRole('combobox', {
      name: 'Sort by',
      exact: true
    })).toHaveCount(0);
    await expect(panel.locator('.table-sort-direction')).toHaveCount(0);
    const bottom = panel.locator('[data-pagination-position="bottom"]');
    await expect(bottom).toHaveCount(1);
    await expect(bottom.locator('select')).toHaveCount(1);
    await expect(panel.locator('[data-pagination-position="top"] select')).toHaveValue('10');
    await expect(bottom.locator('select')).toHaveValue('10');
    await expect(bottom.getByRole('button', {
      name: 'Previous'
    })).toBeVisible();
    await expect(bottom.getByRole('button', {
      name: 'Next'
    })).toBeVisible();
    await expect(bottom.getByRole('button', {
      name: /Export|Clear filters/
    })).toHaveCount(0);
    const values = await table.locator('tbody tr[data-filter-row] td[data-column-label="Errors Found"]').allTextContents();
    expect(values.length).toBeGreaterThan(0);
    expect(values.filter(value => !/^(N\/A|No errors|None reported|[1-9]\d* errors?)$/.test(value))).toEqual([]);
  }
  expect(errors).toEqual([]);
});
test('Views sorts by clicking column headings and keeps the table controls in one toolbar', async ({
  page
}) => {
  await page.goto('/views/', {
    waitUntil: 'networkidle'
  });
  const table = page.locator('.views-table');
  await expect(page.locator('#views-sort, #views-sort-direction')).toHaveCount(0);
  const bottom = page.locator('.views-table-panel > .table-bottom-controls');
  await expect(bottom).toHaveCount(1);
  await expect(bottom.locator('select')).toHaveCount(1);
  await expect(bottom.getByRole('button', {
    name: 'Previous'
  })).toBeVisible();
  await expect(bottom.getByRole('button', {
    name: 'Next'
  })).toBeVisible();
  await expect(bottom.getByRole('button', {
    name: /Export|Clear filters/
  })).toHaveCount(0);
  await expect(page.locator('.views-table-controls')).toBeVisible();
  const viewsHeader = table.locator('button[data-views-sort="views"]');
  const headerCell = viewsHeader.locator('xpath=..');
  await expect(headerCell).toHaveAttribute('aria-sort', 'descending');
  await viewsHeader.click();
  await expect(headerCell).toHaveAttribute('aria-sort', 'ascending');
  const ascending = await table.locator('tbody tr').evaluateAll(rows => rows.map(row => Number(row.lastElementChild.textContent.replaceAll(',', ''))));
  expect(ascending).toEqual([...ascending].sort((a, b) => a - b));
  await viewsHeader.click();
  await expect(headerCell).toHaveAttribute('aria-sort', 'descending');
  const descending = await table.locator('tbody tr').evaluateAll(rows => rows.map(row => Number(row.lastElementChild.textContent.replaceAll(',', ''))));
  expect(descending).toEqual([...descending].sort((a, b) => b - a));
  await expect(page.locator('.views-table-controls [data-views-previous]')).toBeVisible();
  await expect(page.locator('.views-table-controls .table-export-dropdown > summary')).toBeVisible();
  await expect(page.locator('.views-table-controls #views-clear-filters')).toBeVisible();
});
test('dashboard page-size selectors keep the 10-row default when a filter returns a small result', async ({
  page
}) => {
  for (const [view, id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {
      waitUntil: 'networkidle'
    });
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({
      has: table
    });
    if (!(await panel.evaluate(el => el.open))) await panel.locator(':scope > summary').click();
    const firstRow = table.locator('tbody tr[data-filter-row="true"]').first();
    await expect(firstRow).toBeVisible();
    const recordId = await firstRow.getAttribute('data-livelabs-id');
    const search = panel.getByRole('searchbox', {
      name: 'Search this table',
      exact: true
    });
    await table.evaluate(node => {
      const rows = [...node.querySelectorAll('tbody tr[data-filter-row="true"]')];
      rows.slice(5).forEach(row => row.remove());
      delete node.closest('[data-filter-table]').dataset.pageSize;
    });
    await search.fill(recordId + ' ');
    const topSize = panel.locator('[data-pagination-position="top"] select');
    const bottomSize = panel.locator('[data-pagination-position="bottom"] select');
    await expect(topSize).toHaveValue('10');
    await expect(bottomSize).toHaveValue('10');
  }
});
test('P1 findings remain visible without Action or Tags columns on customer-facing pages', async ({
  page,
  request
}, testInfo) => {
  const state = await (await request.get('/api/dashboard-admin-state')).json();
  await page.route('**/api/dashboard-admin-state', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ...state,
      cleanupReview: {
        ...(state.cleanupReview || {}),
        '4336': {
          status: 'in_progress',
          retirementStatus: '',
          inReview: true,
          authorNote: 'Please remove account identifiers from the screenshots.',
          tags: ['Security review'],
          findings: [{
            id: 'manual-security-p1',
            title: 'Sensitive information visible in image',
            type: 'Image security',
            priority: 'P1',
            status: 'open',
            description: 'Screenshot shows an account identifier.',
            location: 'Step 2 screenshot',
            duplicateJenkinsCode: ''
          }]
        }
      }
    })
  }));
  await page.goto('/dashboard/?view=retirement', {
    waitUntil: 'networkidle'
  });
  const table = page.locator('#retirement-review-table');
  const panel = page.locator('.ranked-table-disclosure').filter({
    has: table
  });
  await panel.locator('[data-page-size-for="retirement-review-table"]').first().selectOption('100');
  const row = table.locator('tr[data-livelabs-id="4336"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-column-label="Action"],[data-column-label="Tags"]')).toHaveCount(0);
  await expect(row.locator('[data-column-label="Status"]')).toBeVisible();
  await expect(row.locator('[data-column-label="Errors Found"]')).toContainText('1 error');
  await expect(row.locator('[data-column-label="Title"]')).toContainText('The Private Agent Factory');
  await page.goto('/dashboard/?view=at-risk', {
    waitUntil: 'networkidle'
  });
  await expect(page.locator('#at-risk-table tr[data-livelabs-id="4336"]')).toHaveCount(0);
  await page.goto('/search/?livelabs_id=4336&score_context=risk', {
    waitUntil: 'networkidle'
  });
  const detailReview = page.locator('[aria-label="Review updates"]');
  await expect(detailReview).toContainText('Please remove account identifiers');
  await expect(detailReview).not.toContainText('Security review');
  await expect(detailReview).toContainText('Sensitive information visible in image');
  await page.goto('/dashboard/?view=retirement', {
    waitUntil: 'networkidle'
  });
  await panel.locator('[data-page-size-for="retirement-review-table"]').first().selectOption('100');
  await panel.getByRole('searchbox', {
    name: 'Search this table',
    exact: true
  }).fill('The Private Agent Factory');
  await expect(row).toBeVisible();
  const menu = panel.locator('.table-export-dropdown');
  await menu.locator('summary').click();
  const pending = page.waitForEvent('download');
  await menu.getByRole('button', {
    name: 'JSON (.json)',
    exact: true
  }).click();
  const download = await pending;
  const exported = JSON.parse(require('node:fs').readFileSync(await download.path(), 'utf8'));
  expect(exported.rows.find(item => String(item['LiveLabs ID']) === '4336')).not.toHaveProperty('Tags');
  await page.screenshot({
    path: testInfo.outputPath('retire-now-manual-p1.png')
  });
});
test('At risk and Top Performers show and count only their top 100 rows', async ({
  page
}) => {
  for (const [view, id] of [['at-risk', 'at-risk-table'], ['performance', 'top-performers-table']]) {
    await page.goto(`/dashboard/?view=${view}`, {
      waitUntil: 'networkidle'
    });
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({
      has: table
    });
    if (!(await panel.evaluate(el => el.open))) await panel.locator(':scope > summary').click();
    const range = panel.locator(`[data-pagination-range-for="${id}"]`);
    const pageSize = panel.locator(`[data-page-size-for="${id}"]`).first();
    await expect(range).toContainText('of 100');
    await pageSize.selectOption('100');
    await expect(range).toHaveText('1-100 of 100 rows');
    await expect(table.locator('tbody tr[data-filter-row="true"]:visible')).toHaveCount(100);
  }
});
test('customer-facing detail pages use one GitHub workshop file update date', async ({
  page
}) => {
  await page.goto('/search/?livelabs_id=4336&score_context=risk', {
    waitUntil: 'networkidle'
  });
  const visibleText = await page.locator('body').innerText();
  expect(visibleText.match(/Last workshop file update/gi)).toHaveLength(1);
  expect(visibleText).not.toMatch(/WMS last update|GitHub update evidence|Latest Workshop Commit Date/i);
});
test('public pages include the Resources menu links', async ({
  page
}) => {
  for (const route of ['/dashboard/', '/views/', '/search/']) {
    await page.goto(route, {
      waitUntil: 'networkidle'
    });
    const resources = page.locator('[data-resource-links]');
    await resources.locator('summary').click();
    await expect(resources.getByRole('link', {
      name: 'New Author Guide',
      exact: true
    })).toBeVisible();
    await expect(resources.getByRole('link', {
      name: 'NoDoc',
      exact: true
    })).toBeVisible();
    await expect(resources.getByRole('link', {
      name: 'LiveLabs',
      exact: true
    })).toBeVisible();
    await expect(resources.getByRole('link', {
      name: 'WMS',
      exact: true
    })).toBeVisible();
    await expect(resources.getByRole('link', {
      name: 'New Author Guide',
      exact: true
    })).toHaveAttribute('href', 'http://livelabs.oracle.com/author-guide');
  }
});
test('Errors Found remains N/A when the dashboard has no saved QA report', async ({
  page,
  request
}) => {
  const state = await (await request.get('/api/dashboard-admin-state')).json();
  await page.route('**/api/dashboard-admin-state', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ...state,
      qaReportMerge: null
    })
  }));
  for (const [view, id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {
      waitUntil: 'networkidle'
    });
    const values = await page.locator(`#${id} tbody tr[data-filter-row] td[data-column-label="Errors Found"]`).allTextContents();
    if (!values.length) {
      await expect(page.locator(`#${id} tbody [data-empty-state]`)).toBeVisible();
      continue;
    }
    expect(new Set(values)).toEqual(new Set(['N/A']));
  }
});
test('detail tooltips escape their card, fit the viewport and dismiss with Escape', async ({
  page
}, testInfo) => {
  await page.goto('/search/?livelabs_id=3416&score_context=risk', {
    waitUntil: 'networkidle'
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({
      width,
      height: 1000
    });
    for (const help of await page.locator('.term-help').all()) {
      await help.focus();
      const tip = page.getByRole('tooltip');
      await expect(tip).toBeVisible();
      const visibility = await tip.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const old = el.style.pointerEvents;
        el.style.pointerEvents = 'auto';
        const uncovered = [[rect.left + 2, rect.top + 2], [rect.right - 2, rect.bottom - 2]].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
        el.style.pointerEvents = old;
        return {
          uncovered,
          inViewport: rect.left >= 8 && rect.right <= innerWidth - 8 && rect.top >= 8 && rect.bottom <= innerHeight - 8
        };
      });
      expect(visibility).toEqual({
        uncovered: true,
        inViewport: true
      });
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
    }
    await page.getByRole('button', {
      name: 'Additional contact help',
      exact: true
    }).hover();
    await page.screenshot({
      path: testInfo.outputPath(`tooltip-${width}.png`)
    });
    await page.mouse.move(0, 0);
  }
});
//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJuYW1lcyI6WyJ0ZXN0IiwiZXhwZWN0IiwicmVxdWlyZSIsInRhYmxlcyIsImludmVudG9yeVJlY29yZHMiLCJKU09OIiwicGFyc2UiLCJyZWFkRmlsZVN5bmMiLCJyZXNvbHZlIiwiX19kaXJuYW1lIiwicmVjb3JkcyIsImxpdmVTdGFja0lkcyIsImZpbHRlciIsInJlY29yZCIsInRpdGxlIiwiZGV0YWlscyIsInZhbHVlcyIsInNvbWUiLCJwYWlyIiwiQXJyYXkiLCJpc0FycmF5IiwiaW5jbHVkZXMiLCJTdHJpbmciLCJ0cmltIiwidG9Mb2NhbGVMb3dlckNhc2UiLCJtYXAiLCJsaXZlbGFic0lkIiwicGFnZSIsInRvSGF2ZUxlbmd0aCIsInZpZXciLCJpZCIsImdvdG8iLCJ3YWl0VW50aWwiLCJ0YWJsZSIsImxvY2F0b3IiLCJwYW5lbCIsImhhcyIsImV2YWx1YXRlIiwiZWwiLCJvcGVuIiwiY2xpY2siLCJzdGFja0lkIiwidG9IYXZlQ291bnQiLCJ0b0NvbnRhaW5UZXh0IiwiZGV0YWlsSWRzIiwiZXZhbHVhdGVBbGwiLCJsaW5rcyIsImxpbmsiLCJVUkwiLCJocmVmIiwic2VhcmNoUGFyYW1zIiwiZ2V0IiwidG9CZSIsInRhcmdldCIsImZpbmQiLCJyZXN1bHQiLCJoYXNUZXh0IiwiZmlyc3QiLCJ0b0JlVmlzaWJsZSIsImdldEJ5Um9sZSIsIm5hbWUiLCJleGFjdCIsInRvSGF2ZVRleHQiLCJlcnJvcnMiLCJvbiIsImVycm9yIiwicHVzaCIsIm1lc3NhZ2UiLCJub3QiLCJyYW5nZSIsInRvQmVFbXB0eSIsInVwZGF0ZUhlYWRlcnMiLCJhbGxUZXh0Q29udGVudHMiLCJsYWJlbCIsImNvdW50IiwiYm90dG9tIiwidG9IYXZlVmFsdWUiLCJsZW5ndGgiLCJ0b0JlR3JlYXRlclRoYW4iLCJ2YWx1ZSIsInRvRXF1YWwiLCJ2aWV3c0hlYWRlciIsImhlYWRlckNlbGwiLCJ0b0hhdmVBdHRyaWJ1dGUiLCJhc2NlbmRpbmciLCJyb3dzIiwicm93IiwiTnVtYmVyIiwibGFzdEVsZW1lbnRDaGlsZCIsInRleHRDb250ZW50IiwicmVwbGFjZUFsbCIsInNvcnQiLCJhIiwiYiIsImRlc2NlbmRpbmciLCJmaXJzdFJvdyIsInJlY29yZElkIiwiZ2V0QXR0cmlidXRlIiwic2VhcmNoIiwibm9kZSIsInF1ZXJ5U2VsZWN0b3JBbGwiLCJzbGljZSIsImZvckVhY2giLCJyZW1vdmUiLCJjbG9zZXN0IiwiZGF0YXNldCIsInBhZ2VTaXplIiwiZmlsbCIsInRvcFNpemUiLCJib3R0b21TaXplIiwicmVxdWVzdCIsInRlc3RJbmZvIiwic3RhdGUiLCJqc29uIiwicm91dGUiLCJmdWxmaWxsIiwic3RhdHVzIiwiY29udGVudFR5cGUiLCJib2R5Iiwic3RyaW5naWZ5IiwiY2xlYW51cFJldmlldyIsInJldGlyZW1lbnRTdGF0dXMiLCJpblJldmlldyIsImF1dGhvck5vdGUiLCJ0YWdzIiwiZmluZGluZ3MiLCJ0eXBlIiwicHJpb3JpdHkiLCJkZXNjcmlwdGlvbiIsImxvY2F0aW9uIiwiZHVwbGljYXRlSmVua2luc0NvZGUiLCJzZWxlY3RPcHRpb24iLCJkZXRhaWxSZXZpZXciLCJtZW51IiwicGVuZGluZyIsIndhaXRGb3JFdmVudCIsImRvd25sb2FkIiwiZXhwb3J0ZWQiLCJwYXRoIiwiaXRlbSIsInRvSGF2ZVByb3BlcnR5Iiwic2NyZWVuc2hvdCIsIm91dHB1dFBhdGgiLCJ2aXNpYmxlVGV4dCIsImlubmVyVGV4dCIsIm1hdGNoIiwidG9NYXRjaCIsInJlc291cmNlcyIsInFhUmVwb3J0TWVyZ2UiLCJTZXQiLCJ3aWR0aCIsInNldFZpZXdwb3J0U2l6ZSIsImhlaWdodCIsImhlbHAiLCJhbGwiLCJmb2N1cyIsInRpcCIsInZpc2liaWxpdHkiLCJyZWN0IiwiZ2V0Qm91bmRpbmdDbGllbnRSZWN0Iiwib2xkIiwic3R5bGUiLCJwb2ludGVyRXZlbnRzIiwidW5jb3ZlcmVkIiwibGVmdCIsInRvcCIsInJpZ2h0IiwiZXZlcnkiLCJ4IiwieSIsImNvbnRhaW5zIiwiZG9jdW1lbnQiLCJlbGVtZW50RnJvbVBvaW50IiwiaW5WaWV3cG9ydCIsImlubmVyV2lkdGgiLCJpbm5lckhlaWdodCIsImtleWJvYXJkIiwicHJlc3MiLCJ0b0JlSGlkZGVuIiwiaG92ZXIiLCJtb3VzZSIsIm1vdmUiXSwic291cmNlcyI6WyJkYXNoYm9hcmQtdGFibGUtY2xlYW51cC5zcGVjLmNqcyJdLCJzb3VyY2VzQ29udGVudCI6WyJjb25zdCB7dGVzdCwgZXhwZWN0fSA9IHJlcXVpcmUoJ0BwbGF5d3JpZ2h0L3Rlc3QnKTtcclxuXHJcbmNvbnN0IHRhYmxlcyA9IFtcclxuICBbJ3JldGlyZW1lbnQnLCAncmV0aXJlbWVudC1yZXZpZXctdGFibGUnXSwgWydhdC1yaXNrJywgJ2F0LXJpc2stdGFibGUnXSxcclxuICBbJ3BlcmZvcm1hbmNlJywgJ3RvcC1wZXJmb3JtZXJzLXRhYmxlJ10sXHJcbl07XHJcblxyXG5jb25zdCBpbnZlbnRvcnlSZWNvcmRzID0gSlNPTi5wYXJzZShyZXF1aXJlKCdub2RlOmZzJykucmVhZEZpbGVTeW5jKHJlcXVpcmUoJ25vZGU6cGF0aCcpLnJlc29sdmUoX19kaXJuYW1lLCAnLi4vLi4vaW52ZW50b3J5L2RhdGEvcHVibGljX3BvcnRmb2xpb19pbnZlbnRvcnkuanNvbicpLCAndXRmOCcpKS5yZWNvcmRzO1xyXG5jb25zdCBsaXZlU3RhY2tJZHMgPSBpbnZlbnRvcnlSZWNvcmRzLmZpbHRlcihyZWNvcmQgPT4gL1xcYmxpdmVcXHMqc3RhY2tzP1xcYi9pLnRlc3QocmVjb3JkLnRpdGxlIHx8ICcnKVxyXG4gIHx8IFsuLi4ocmVjb3JkLmRldGFpbHMgfHwgW10pLCAuLi4ocmVjb3JkLnZhbHVlcyB8fCBbXSldLnNvbWUocGFpciA9PiBBcnJheS5pc0FycmF5KHBhaXIpXHJcbiAgICAmJiBbJ2xpdmVzdGFjayBpbmR1c3RyeScsJ2xpdmVzdGFjayBjb250ZW50IHJvbGUnLCdsaXZlc3RhY2sgcmVwb3NpdG9yeScsJ2xpdmVzdGFjayByZXBvc2l0b3J5IHBhdGgnLCdsaXZlc3RhY2sgZ2l0aHViIHVybCddLmluY2x1ZGVzKFN0cmluZyhwYWlyWzBdIHx8ICcnKS50cmltKCkudG9Mb2NhbGVMb3dlckNhc2UoKSlcclxuICAgICYmIFN0cmluZyhwYWlyWzFdIHx8ICcnKS50cmltKCkpKS5tYXAocmVjb3JkID0+IFN0cmluZyhyZWNvcmQubGl2ZWxhYnNJZCkpO1xyXG5cclxudGVzdCgnTGl2ZVN0YWNrcyBzdGF5IHNlYXJjaGFibGUgYW5kIGRldGFpbGVkIHdoaWxlIHJhbmtlZCB0YWJsZXMgYW5kIFZpZXdzIG9taXQgdGhlbScsIGFzeW5jICh7cGFnZX0pID0+IHtcclxuICBleHBlY3QobGl2ZVN0YWNrSWRzKS50b0hhdmVMZW5ndGgoMTcpO1xyXG4gIGZvciAoY29uc3QgW3ZpZXcsIGlkXSBvZiB0YWJsZXMpIHtcclxuICAgIGF3YWl0IHBhZ2UuZ290byhgL2Rhc2hib2FyZC8/dmlldz0ke3ZpZXd9YCwge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgICBjb25zdCB0YWJsZSA9IHBhZ2UubG9jYXRvcignIycgKyBpZCk7XHJcbiAgICBjb25zdCBwYW5lbCA9IHBhZ2UubG9jYXRvcignLnJhbmtlZC10YWJsZS1kaXNjbG9zdXJlJykuZmlsdGVyKHtoYXM6dGFibGV9KTtcclxuICAgIGlmICghYXdhaXQgcGFuZWwuZXZhbHVhdGUoZWwgPT4gZWwub3BlbikpIGF3YWl0IHBhbmVsLmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gICAgZm9yIChjb25zdCBzdGFja0lkIG9mIGxpdmVTdGFja0lkcykge1xyXG4gICAgICBhd2FpdCBleHBlY3QodGFibGUubG9jYXRvcihgdHJbZGF0YS1saXZlbGFicy1pZD1cIiR7c3RhY2tJZH1cIl1gKSkudG9IYXZlQ291bnQoMCk7XHJcbiAgICB9XHJcbiAgfVxyXG4gIGF3YWl0IHBhZ2UuZ290bygnL3ZpZXdzLycsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyN2aWV3cy10YWJsZS1jb3VudCcpKS50b0NvbnRhaW5UZXh0KCdvZiA4NzIgcmVjb3JkcycpO1xyXG4gIGNvbnN0IGRldGFpbElkcyA9IGF3YWl0IHBhZ2UubG9jYXRvcignI3ZpZXdzLXRhYmxlLWJvZHkgYVtocmVmKj1cImxpdmVsYWJzX2lkPVwiXScpLmV2YWx1YXRlQWxsKGxpbmtzID0+XHJcbiAgICBsaW5rcy5tYXAobGluayA9PiBuZXcgVVJMKGxpbmsuaHJlZikuc2VhcmNoUGFyYW1zLmdldCgnbGl2ZWxhYnNfaWQnKSkpO1xyXG4gIGV4cGVjdChkZXRhaWxJZHMuc29tZShpZCA9PiBsaXZlU3RhY2tJZHMuaW5jbHVkZXMoaWQpKSkudG9CZShmYWxzZSk7XHJcblxyXG4gIGNvbnN0IHRhcmdldCA9IGludmVudG9yeVJlY29yZHMuZmluZChyZWNvcmQgPT4gU3RyaW5nKHJlY29yZC5saXZlbGFic0lkKSA9PT0gJzQ0MjEnKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy9kYXNoYm9hcmQvP3E9NDQyMScsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGNvbnN0IHJlc3VsdCA9IHBhZ2UubG9jYXRvcignLmF1dGhvci1zZWFyY2gtcmVzdWx0JykuZmlsdGVyKHtoYXNUZXh0OnRhcmdldC50aXRsZX0pLmZpcnN0KCk7XHJcbiAgYXdhaXQgZXhwZWN0KHJlc3VsdCkudG9CZVZpc2libGUoKTtcclxuICBhd2FpdCByZXN1bHQuZ2V0QnlSb2xlKCdsaW5rJywge25hbWU6J09wZW4gcmVjb3JkJywgZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignLnNlYXJjaC12aWV3LWhlYWRlciBoMicpKS50b0hhdmVUZXh0KHRhcmdldC50aXRsZSk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI3NlYXJjaC13b3Jrc2hvcC12aWV3JykpLnRvQ29udGFpblRleHQoJ29yYWNsZS1saXZlbGFicy9saXZlc3RhY2snKTtcclxufSk7XHJcblxyXG50ZXN0KCdhbGwgZGFzaGJvYXJkIHRhYmxlcyBvbWl0IGZvY3VzIGZpbHRlcnMgYW5kIGtlZXAgc2VhcmNoLCB0eXBlIGFuZCBzb3J0aW5nJywgYXN5bmMgKHtwYWdlfSkgPT4ge1xyXG4gIGNvbnN0IGVycm9ycyA9IFtdO1xyXG4gIHBhZ2Uub24oJ3BhZ2VlcnJvcicsIGVycm9yID0+IGVycm9ycy5wdXNoKGVycm9yLm1lc3NhZ2UpKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy9kYXNoYm9hcmQvJywge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignW2RhdGEtY2xlYW51cC13ZWVrbHktc2NoZWR1bGVdJykpLnRvSGF2ZVRleHQoJ1JldmlldyByZWNvbW1lbmRhdGlvbnMgYXJlIHB1Ymxpc2hlZCBldmVyeSB0d28gd2Vla3Mgb24gTW9uZGF5cyBhZnRlciBBZG1pbiBhcHByb3ZhbC4nKTtcclxuICBmb3IgKGNvbnN0IFt2aWV3LCBpZF0gb2YgdGFibGVzKSB7XHJcbiAgICBhd2FpdCBwYWdlLmdvdG8oYC9kYXNoYm9hcmQvP3ZpZXc9JHt2aWV3fWAsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gICAgY29uc3QgdGFibGUgPSBwYWdlLmxvY2F0b3IoJyMnICsgaWQpO1xyXG4gICAgY29uc3QgcGFuZWwgPSBwYWdlLmxvY2F0b3IoJy5yYW5rZWQtdGFibGUtZGlzY2xvc3VyZScpLmZpbHRlcih7aGFzOnRhYmxlfSk7XHJcbiAgICBpZiAoIWF3YWl0IHBhbmVsLmV2YWx1YXRlKGVsID0+IGVsLm9wZW4pKSBhd2FpdCBwYW5lbC5sb2NhdG9yKCc6c2NvcGUgPiBzdW1tYXJ5JykuY2xpY2soKTtcclxuICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoYFtkYXRhLWRhc2hib2FyZC10YWI9XCIke3ZpZXd9XCJdYCkpLnRvQ29udGFpblRleHQodmlldyA9PT0gJ3JldGlyZW1lbnQnID8gJ0Rpc2FibGUgbm93JyA6IHZpZXcgPT09ICdhdC1yaXNrJyA/ICdBdCByaXNrIG9mIHJldGlyZW1lbnQnIDogJ1RvcCBQZXJmb3JtZXJzJyk7XHJcbiAgICBhd2FpdCBleHBlY3QodGFibGUubG9jYXRvcigndGhlYWQnKSkubm90LnRvQ29udGFpblRleHQoJ1RhZ3MnKTtcclxuICAgIGNvbnN0IHJhbmdlID0gcGFuZWwubG9jYXRvcihgW2RhdGEtcGFnaW5hdGlvbi1yYW5nZS1mb3I9XCIke2lkfVwiXWApO1xyXG4gICAgYXdhaXQgZXhwZWN0KHJhbmdlKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHJhbmdlKS5ub3QudG9CZUVtcHR5KCk7XHJcbiAgICBjb25zdCB1cGRhdGVIZWFkZXJzID0gYXdhaXQgdGFibGUubG9jYXRvcigndGhlYWQgdGgnKS5hbGxUZXh0Q29udGVudHMoKTtcclxuICAgIGV4cGVjdCh1cGRhdGVIZWFkZXJzLmZpbHRlcihsYWJlbCA9PiAvdXBkYXRlL2kudGVzdChsYWJlbCkpKS50b0hhdmVMZW5ndGgoMSk7XHJcbiAgICBleHBlY3QodXBkYXRlSGVhZGVycy5maWx0ZXIobGFiZWwgPT4gL3dvcmtzaG9wIGZpbGUgdXBkYXRlL2kudGVzdChsYWJlbCkpKS50b0hhdmVMZW5ndGgoMSk7XHJcbiAgICBleHBlY3QoYXdhaXQgcGFuZWwubG9jYXRvcignW2RhdGEtZmlsdGVyLW1vZGU9XCJyZXZpZXctZm9jdXNcIl0sIC5maWx0ZXItZGlzY2xvc3VyZSwgLnJldmlldy1mb2N1cy1ncm91cHMnKS5jb3VudCgpKS50b0JlKDApO1xyXG4gICAgYXdhaXQgZXhwZWN0KHBhbmVsLmdldEJ5Um9sZSgnc2VhcmNoYm94Jywge25hbWU6J1NlYXJjaCB0aGlzIHRhYmxlJywgZXhhY3Q6dHJ1ZX0pKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHBhbmVsLmdldEJ5Um9sZSgnY29tYm9ib3gnLCB7bmFtZTonQ29udGVudCB0eXBlJywgZXhhY3Q6dHJ1ZX0pKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHBhbmVsLmdldEJ5Um9sZSgnY29tYm9ib3gnLCB7bmFtZTonU29ydCBieScsIGV4YWN0OnRydWV9KSkudG9IYXZlQ291bnQoMCk7XHJcbiAgICBhd2FpdCBleHBlY3QocGFuZWwubG9jYXRvcignLnRhYmxlLXNvcnQtZGlyZWN0aW9uJykpLnRvSGF2ZUNvdW50KDApO1xyXG4gICAgY29uc3QgYm90dG9tID0gcGFuZWwubG9jYXRvcignW2RhdGEtcGFnaW5hdGlvbi1wb3NpdGlvbj1cImJvdHRvbVwiXScpO1xyXG4gICAgYXdhaXQgZXhwZWN0KGJvdHRvbSkudG9IYXZlQ291bnQoMSk7XHJcbiAgICBhd2FpdCBleHBlY3QoYm90dG9tLmxvY2F0b3IoJ3NlbGVjdCcpKS50b0hhdmVDb3VudCgxKTtcclxuICAgIGF3YWl0IGV4cGVjdChwYW5lbC5sb2NhdG9yKCdbZGF0YS1wYWdpbmF0aW9uLXBvc2l0aW9uPVwidG9wXCJdIHNlbGVjdCcpKS50b0hhdmVWYWx1ZSgnMTAnKTtcclxuICAgIGF3YWl0IGV4cGVjdChib3R0b20ubG9jYXRvcignc2VsZWN0JykpLnRvSGF2ZVZhbHVlKCcxMCcpO1xyXG4gICAgYXdhaXQgZXhwZWN0KGJvdHRvbS5nZXRCeVJvbGUoJ2J1dHRvbicsIHtuYW1lOidQcmV2aW91cyd9KSkudG9CZVZpc2libGUoKTtcclxuICAgIGF3YWl0IGV4cGVjdChib3R0b20uZ2V0QnlSb2xlKCdidXR0b24nLCB7bmFtZTonTmV4dCd9KSkudG9CZVZpc2libGUoKTtcclxuICAgIGF3YWl0IGV4cGVjdChib3R0b20uZ2V0QnlSb2xlKCdidXR0b24nLCB7bmFtZTovRXhwb3J0fENsZWFyIGZpbHRlcnMvfSkpLnRvSGF2ZUNvdW50KDApO1xyXG4gICAgY29uc3QgdmFsdWVzID0gYXdhaXQgdGFibGUubG9jYXRvcigndGJvZHkgdHJbZGF0YS1maWx0ZXItcm93XSB0ZFtkYXRhLWNvbHVtbi1sYWJlbD1cIkVycm9ycyBGb3VuZFwiXScpLmFsbFRleHRDb250ZW50cygpO1xyXG4gICAgZXhwZWN0KHZhbHVlcy5sZW5ndGgpLnRvQmVHcmVhdGVyVGhhbigwKTtcclxuICAgIGV4cGVjdCh2YWx1ZXMuZmlsdGVyKHZhbHVlID0+ICEvXihOXFwvQXxObyBlcnJvcnN8Tm9uZSByZXBvcnRlZHxbMS05XVxcZCogZXJyb3JzPykkLy50ZXN0KHZhbHVlKSkpLnRvRXF1YWwoW10pO1xyXG4gIH1cclxuICBleHBlY3QoZXJyb3JzKS50b0VxdWFsKFtdKTtcclxufSk7XHJcblxyXG50ZXN0KCdWaWV3cyBzb3J0cyBieSBjbGlja2luZyBjb2x1bW4gaGVhZGluZ3MgYW5kIGtlZXBzIHRoZSB0YWJsZSBjb250cm9scyBpbiBvbmUgdG9vbGJhcicsIGFzeW5jICh7cGFnZX0pID0+IHtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy92aWV3cy8nLCB7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBjb25zdCB0YWJsZSA9IHBhZ2UubG9jYXRvcignLnZpZXdzLXRhYmxlJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcignI3ZpZXdzLXNvcnQsICN2aWV3cy1zb3J0LWRpcmVjdGlvbicpKS50b0hhdmVDb3VudCgwKTtcclxuICBjb25zdCBib3R0b20gPSBwYWdlLmxvY2F0b3IoJy52aWV3cy10YWJsZS1wYW5lbCA+IC50YWJsZS1ib3R0b20tY29udHJvbHMnKTtcclxuICBhd2FpdCBleHBlY3QoYm90dG9tKS50b0hhdmVDb3VudCgxKTtcclxuICBhd2FpdCBleHBlY3QoYm90dG9tLmxvY2F0b3IoJ3NlbGVjdCcpKS50b0hhdmVDb3VudCgxKTtcclxuICBhd2FpdCBleHBlY3QoYm90dG9tLmdldEJ5Um9sZSgnYnV0dG9uJywge25hbWU6J1ByZXZpb3VzJ30pKS50b0JlVmlzaWJsZSgpO1xyXG4gIGF3YWl0IGV4cGVjdChib3R0b20uZ2V0QnlSb2xlKCdidXR0b24nLCB7bmFtZTonTmV4dCd9KSkudG9CZVZpc2libGUoKTtcclxuICBhd2FpdCBleHBlY3QoYm90dG9tLmdldEJ5Um9sZSgnYnV0dG9uJywge25hbWU6L0V4cG9ydHxDbGVhciBmaWx0ZXJzL30pKS50b0hhdmVDb3VudCgwKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcudmlld3MtdGFibGUtY29udHJvbHMnKSkudG9CZVZpc2libGUoKTtcclxuICBjb25zdCB2aWV3c0hlYWRlciA9IHRhYmxlLmxvY2F0b3IoJ2J1dHRvbltkYXRhLXZpZXdzLXNvcnQ9XCJ2aWV3c1wiXScpO1xyXG4gIGNvbnN0IGhlYWRlckNlbGwgPSB2aWV3c0hlYWRlci5sb2NhdG9yKCd4cGF0aD0uLicpO1xyXG4gIGF3YWl0IGV4cGVjdChoZWFkZXJDZWxsKS50b0hhdmVBdHRyaWJ1dGUoJ2FyaWEtc29ydCcsJ2Rlc2NlbmRpbmcnKTtcclxuICBhd2FpdCB2aWV3c0hlYWRlci5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdChoZWFkZXJDZWxsKS50b0hhdmVBdHRyaWJ1dGUoJ2FyaWEtc29ydCcsJ2FzY2VuZGluZycpO1xyXG4gIGNvbnN0IGFzY2VuZGluZyA9IGF3YWl0IHRhYmxlLmxvY2F0b3IoJ3Rib2R5IHRyJykuZXZhbHVhdGVBbGwocm93cyA9PiByb3dzLm1hcChyb3cgPT4gTnVtYmVyKHJvdy5sYXN0RWxlbWVudENoaWxkLnRleHRDb250ZW50LnJlcGxhY2VBbGwoJywnLCcnKSkpKTtcclxuICBleHBlY3QoYXNjZW5kaW5nKS50b0VxdWFsKFsuLi5hc2NlbmRpbmddLnNvcnQoKGEsYik9PmEtYikpO1xyXG4gIGF3YWl0IHZpZXdzSGVhZGVyLmNsaWNrKCk7XHJcbiAgYXdhaXQgZXhwZWN0KGhlYWRlckNlbGwpLnRvSGF2ZUF0dHJpYnV0ZSgnYXJpYS1zb3J0JywnZGVzY2VuZGluZycpO1xyXG4gIGNvbnN0IGRlc2NlbmRpbmcgPSBhd2FpdCB0YWJsZS5sb2NhdG9yKCd0Ym9keSB0cicpLmV2YWx1YXRlQWxsKHJvd3MgPT4gcm93cy5tYXAocm93ID0+IE51bWJlcihyb3cubGFzdEVsZW1lbnRDaGlsZC50ZXh0Q29udGVudC5yZXBsYWNlQWxsKCcsJywnJykpKSk7XHJcbiAgZXhwZWN0KGRlc2NlbmRpbmcpLnRvRXF1YWwoWy4uLmRlc2NlbmRpbmddLnNvcnQoKGEsYik9PmItYSkpO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJy52aWV3cy10YWJsZS1jb250cm9scyBbZGF0YS12aWV3cy1wcmV2aW91c10nKSkudG9CZVZpc2libGUoKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcudmlld3MtdGFibGUtY29udHJvbHMgLnRhYmxlLWV4cG9ydC1kcm9wZG93biA+IHN1bW1hcnknKSkudG9CZVZpc2libGUoKTtcclxuICBhd2FpdCBleHBlY3QocGFnZS5sb2NhdG9yKCcudmlld3MtdGFibGUtY29udHJvbHMgI3ZpZXdzLWNsZWFyLWZpbHRlcnMnKSkudG9CZVZpc2libGUoKTtcclxufSk7XHJcblxyXG50ZXN0KCdkYXNoYm9hcmQgcGFnZS1zaXplIHNlbGVjdG9ycyBrZWVwIHRoZSAxMC1yb3cgZGVmYXVsdCB3aGVuIGEgZmlsdGVyIHJldHVybnMgYSBzbWFsbCByZXN1bHQnLCBhc3luYyAoe3BhZ2V9KSA9PiB7XHJcbiAgZm9yIChjb25zdCBbdmlldyxpZF0gb2YgdGFibGVzKSB7XHJcbiAgICBhd2FpdCBwYWdlLmdvdG8oYC9kYXNoYm9hcmQvP3ZpZXc9JHt2aWV3fWAsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gICAgY29uc3QgdGFibGUgPSBwYWdlLmxvY2F0b3IoJyMnICsgaWQpO1xyXG4gICAgY29uc3QgcGFuZWwgPSBwYWdlLmxvY2F0b3IoJy5yYW5rZWQtdGFibGUtZGlzY2xvc3VyZScpLmZpbHRlcih7aGFzOnRhYmxlfSk7XHJcbiAgICBpZiAoIWF3YWl0IHBhbmVsLmV2YWx1YXRlKGVsID0+IGVsLm9wZW4pKSBhd2FpdCBwYW5lbC5sb2NhdG9yKCc6c2NvcGUgPiBzdW1tYXJ5JykuY2xpY2soKTtcclxuICAgIGNvbnN0IGZpcnN0Um93ID0gdGFibGUubG9jYXRvcigndGJvZHkgdHJbZGF0YS1maWx0ZXItcm93PVwidHJ1ZVwiXScpLmZpcnN0KCk7XHJcbiAgICBhd2FpdCBleHBlY3QoZmlyc3RSb3cpLnRvQmVWaXNpYmxlKCk7XHJcbiAgICBjb25zdCByZWNvcmRJZCA9IGF3YWl0IGZpcnN0Um93LmdldEF0dHJpYnV0ZSgnZGF0YS1saXZlbGFicy1pZCcpO1xyXG4gICAgY29uc3Qgc2VhcmNoID0gcGFuZWwuZ2V0QnlSb2xlKCdzZWFyY2hib3gnLCB7bmFtZTonU2VhcmNoIHRoaXMgdGFibGUnLCBleGFjdDp0cnVlfSk7XHJcbiAgICBhd2FpdCB0YWJsZS5ldmFsdWF0ZShub2RlID0+IHtcclxuICAgICAgY29uc3Qgcm93cyA9IFsuLi5ub2RlLnF1ZXJ5U2VsZWN0b3JBbGwoJ3Rib2R5IHRyW2RhdGEtZmlsdGVyLXJvdz1cInRydWVcIl0nKV07XHJcbiAgICAgIHJvd3Muc2xpY2UoNSkuZm9yRWFjaChyb3cgPT4gcm93LnJlbW92ZSgpKTtcclxuICAgICAgZGVsZXRlIG5vZGUuY2xvc2VzdCgnW2RhdGEtZmlsdGVyLXRhYmxlXScpLmRhdGFzZXQucGFnZVNpemU7XHJcbiAgICB9KTtcclxuICAgIGF3YWl0IHNlYXJjaC5maWxsKHJlY29yZElkICsgJyAnKTtcclxuICAgIGNvbnN0IHRvcFNpemUgPSBwYW5lbC5sb2NhdG9yKCdbZGF0YS1wYWdpbmF0aW9uLXBvc2l0aW9uPVwidG9wXCJdIHNlbGVjdCcpO1xyXG4gICAgY29uc3QgYm90dG9tU2l6ZSA9IHBhbmVsLmxvY2F0b3IoJ1tkYXRhLXBhZ2luYXRpb24tcG9zaXRpb249XCJib3R0b21cIl0gc2VsZWN0Jyk7XHJcbiAgICBhd2FpdCBleHBlY3QodG9wU2l6ZSkudG9IYXZlVmFsdWUoJzEwJyk7XHJcbiAgICBhd2FpdCBleHBlY3QoYm90dG9tU2l6ZSkudG9IYXZlVmFsdWUoJzEwJyk7XHJcbiAgfVxyXG59KTtcclxuXHJcbnRlc3QoJ1AxIGZpbmRpbmdzIHJlbWFpbiB2aXNpYmxlIHdpdGhvdXQgQWN0aW9uIG9yIFRhZ3MgY29sdW1ucyBvbiBjdXN0b21lci1mYWNpbmcgcGFnZXMnLCBhc3luYyAoe3BhZ2UsIHJlcXVlc3R9LCB0ZXN0SW5mbykgPT4ge1xyXG4gIGNvbnN0IHN0YXRlID0gYXdhaXQgKGF3YWl0IHJlcXVlc3QuZ2V0KCcvYXBpL2Rhc2hib2FyZC1hZG1pbi1zdGF0ZScpKS5qc29uKCk7XHJcbiAgYXdhaXQgcGFnZS5yb3V0ZSgnKiovYXBpL2Rhc2hib2FyZC1hZG1pbi1zdGF0ZScsIHJvdXRlID0+IHJvdXRlLmZ1bGZpbGwoe1xyXG4gICAgc3RhdHVzOjIwMCwgY29udGVudFR5cGU6J2FwcGxpY2F0aW9uL2pzb24nLCBib2R5OkpTT04uc3RyaW5naWZ5KHsuLi5zdGF0ZSwgY2xlYW51cFJldmlldzp7XHJcbiAgICAgIC4uLihzdGF0ZS5jbGVhbnVwUmV2aWV3IHx8IHt9KSxcclxuICAgICAgJzQzMzYnOntzdGF0dXM6J2luX3Byb2dyZXNzJyxyZXRpcmVtZW50U3RhdHVzOicnLGluUmV2aWV3OnRydWUsYXV0aG9yTm90ZTonUGxlYXNlIHJlbW92ZSBhY2NvdW50IGlkZW50aWZpZXJzIGZyb20gdGhlIHNjcmVlbnNob3RzLicsdGFnczpbJ1NlY3VyaXR5IHJldmlldyddLGZpbmRpbmdzOlt7XHJcbiAgICAgICAgaWQ6J21hbnVhbC1zZWN1cml0eS1wMScsdGl0bGU6J1NlbnNpdGl2ZSBpbmZvcm1hdGlvbiB2aXNpYmxlIGluIGltYWdlJyx0eXBlOidJbWFnZSBzZWN1cml0eScscHJpb3JpdHk6J1AxJyxzdGF0dXM6J29wZW4nLGRlc2NyaXB0aW9uOidTY3JlZW5zaG90IHNob3dzIGFuIGFjY291bnQgaWRlbnRpZmllci4nLGxvY2F0aW9uOidTdGVwIDIgc2NyZWVuc2hvdCcsZHVwbGljYXRlSmVua2luc0NvZGU6JydcclxuICAgICAgfV19XHJcbiAgICB9fSksXHJcbiAgfSkpO1xyXG4gIGF3YWl0IHBhZ2UuZ290bygnL2Rhc2hib2FyZC8/dmlldz1yZXRpcmVtZW50Jywge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgY29uc3QgdGFibGUgPSBwYWdlLmxvY2F0b3IoJyNyZXRpcmVtZW50LXJldmlldy10YWJsZScpO1xyXG4gIGNvbnN0IHBhbmVsID0gcGFnZS5sb2NhdG9yKCcucmFua2VkLXRhYmxlLWRpc2Nsb3N1cmUnKS5maWx0ZXIoe2hhczp0YWJsZX0pO1xyXG4gIGF3YWl0IHBhbmVsLmxvY2F0b3IoJ1tkYXRhLXBhZ2Utc2l6ZS1mb3I9XCJyZXRpcmVtZW50LXJldmlldy10YWJsZVwiXScpLmZpcnN0KCkuc2VsZWN0T3B0aW9uKCcxMDAnKTtcclxuICBjb25zdCByb3cgPSB0YWJsZS5sb2NhdG9yKCd0cltkYXRhLWxpdmVsYWJzLWlkPVwiNDMzNlwiXScpO1xyXG4gIGF3YWl0IGV4cGVjdChyb3cpLnRvQmVWaXNpYmxlKCk7XHJcbiAgYXdhaXQgZXhwZWN0KHJvdy5sb2NhdG9yKCdbZGF0YS1jb2x1bW4tbGFiZWw9XCJBY3Rpb25cIl0sW2RhdGEtY29sdW1uLWxhYmVsPVwiVGFnc1wiXScpKS50b0hhdmVDb3VudCgwKTtcclxuICBhd2FpdCBleHBlY3Qocm93LmxvY2F0b3IoJ1tkYXRhLWNvbHVtbi1sYWJlbD1cIlN0YXR1c1wiXScpKS50b0JlVmlzaWJsZSgpO1xyXG4gIGF3YWl0IGV4cGVjdChyb3cubG9jYXRvcignW2RhdGEtY29sdW1uLWxhYmVsPVwiRXJyb3JzIEZvdW5kXCJdJykpLnRvQ29udGFpblRleHQoJzEgZXJyb3InKTtcclxuICBhd2FpdCBleHBlY3Qocm93LmxvY2F0b3IoJ1tkYXRhLWNvbHVtbi1sYWJlbD1cIlRpdGxlXCJdJykpLnRvQ29udGFpblRleHQoJ1RoZSBQcml2YXRlIEFnZW50IEZhY3RvcnknKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy9kYXNoYm9hcmQvP3ZpZXc9YXQtcmlzaycsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoJyNhdC1yaXNrLXRhYmxlIHRyW2RhdGEtbGl2ZWxhYnMtaWQ9XCI0MzM2XCJdJykpLnRvSGF2ZUNvdW50KDApO1xyXG4gIGF3YWl0IHBhZ2UuZ290bygnL3NlYXJjaC8/bGl2ZWxhYnNfaWQ9NDMzNiZzY29yZV9jb250ZXh0PXJpc2snLCB7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBjb25zdCBkZXRhaWxSZXZpZXcgPSBwYWdlLmxvY2F0b3IoJ1thcmlhLWxhYmVsPVwiUmV2aWV3IHVwZGF0ZXNcIl0nKTtcclxuICBhd2FpdCBleHBlY3QoZGV0YWlsUmV2aWV3KS50b0NvbnRhaW5UZXh0KCdQbGVhc2UgcmVtb3ZlIGFjY291bnQgaWRlbnRpZmllcnMnKTtcclxuICBhd2FpdCBleHBlY3QoZGV0YWlsUmV2aWV3KS5ub3QudG9Db250YWluVGV4dCgnU2VjdXJpdHkgcmV2aWV3Jyk7XHJcbiAgYXdhaXQgZXhwZWN0KGRldGFpbFJldmlldykudG9Db250YWluVGV4dCgnU2Vuc2l0aXZlIGluZm9ybWF0aW9uIHZpc2libGUgaW4gaW1hZ2UnKTtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy9kYXNoYm9hcmQvP3ZpZXc9cmV0aXJlbWVudCcsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gIGF3YWl0IHBhbmVsLmxvY2F0b3IoJ1tkYXRhLXBhZ2Utc2l6ZS1mb3I9XCJyZXRpcmVtZW50LXJldmlldy10YWJsZVwiXScpLmZpcnN0KCkuc2VsZWN0T3B0aW9uKCcxMDAnKTtcclxuICBhd2FpdCBwYW5lbC5nZXRCeVJvbGUoJ3NlYXJjaGJveCcsIHtuYW1lOidTZWFyY2ggdGhpcyB0YWJsZScsIGV4YWN0OnRydWV9KS5maWxsKCdUaGUgUHJpdmF0ZSBBZ2VudCBGYWN0b3J5Jyk7XHJcbiAgYXdhaXQgZXhwZWN0KHJvdykudG9CZVZpc2libGUoKTtcclxuICBjb25zdCBtZW51ID0gcGFuZWwubG9jYXRvcignLnRhYmxlLWV4cG9ydC1kcm9wZG93bicpO1xyXG4gIGF3YWl0IG1lbnUubG9jYXRvcignc3VtbWFyeScpLmNsaWNrKCk7XHJcbiAgY29uc3QgcGVuZGluZyA9IHBhZ2Uud2FpdEZvckV2ZW50KCdkb3dubG9hZCcpO1xyXG4gIGF3YWl0IG1lbnUuZ2V0QnlSb2xlKCdidXR0b24nLCB7bmFtZTonSlNPTiAoLmpzb24pJywgZXhhY3Q6dHJ1ZX0pLmNsaWNrKCk7XHJcbiAgY29uc3QgZG93bmxvYWQgPSBhd2FpdCBwZW5kaW5nO1xyXG4gIGNvbnN0IGV4cG9ydGVkID0gSlNPTi5wYXJzZShyZXF1aXJlKCdub2RlOmZzJykucmVhZEZpbGVTeW5jKGF3YWl0IGRvd25sb2FkLnBhdGgoKSwgJ3V0ZjgnKSk7XHJcbiAgZXhwZWN0KGV4cG9ydGVkLnJvd3MuZmluZChpdGVtID0+IFN0cmluZyhpdGVtWydMaXZlTGFicyBJRCddKSA9PT0gJzQzMzYnKSkubm90LnRvSGF2ZVByb3BlcnR5KCdUYWdzJyk7XHJcbiAgYXdhaXQgcGFnZS5zY3JlZW5zaG90KHtwYXRoOnRlc3RJbmZvLm91dHB1dFBhdGgoJ3JldGlyZS1ub3ctbWFudWFsLXAxLnBuZycpfSk7XHJcbn0pO1xyXG5cclxudGVzdCgnQXQgcmlzayBhbmQgVG9wIFBlcmZvcm1lcnMgc2hvdyBhbmQgY291bnQgb25seSB0aGVpciB0b3AgMTAwIHJvd3MnLCBhc3luYyAoe3BhZ2V9KSA9PiB7XHJcbiAgZm9yIChjb25zdCBbdmlldyxpZF0gb2YgW1snYXQtcmlzaycsJ2F0LXJpc2stdGFibGUnXSxbJ3BlcmZvcm1hbmNlJywndG9wLXBlcmZvcm1lcnMtdGFibGUnXV0pIHtcclxuICAgIGF3YWl0IHBhZ2UuZ290byhgL2Rhc2hib2FyZC8/dmlldz0ke3ZpZXd9YCwge3dhaXRVbnRpbDonbmV0d29ya2lkbGUnfSk7XHJcbiAgICBjb25zdCB0YWJsZSA9IHBhZ2UubG9jYXRvcignIycgKyBpZCk7XHJcbiAgICBjb25zdCBwYW5lbCA9IHBhZ2UubG9jYXRvcignLnJhbmtlZC10YWJsZS1kaXNjbG9zdXJlJykuZmlsdGVyKHtoYXM6dGFibGV9KTtcclxuICAgIGlmICghYXdhaXQgcGFuZWwuZXZhbHVhdGUoZWwgPT4gZWwub3BlbikpIGF3YWl0IHBhbmVsLmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gICAgY29uc3QgcmFuZ2UgPSBwYW5lbC5sb2NhdG9yKGBbZGF0YS1wYWdpbmF0aW9uLXJhbmdlLWZvcj1cIiR7aWR9XCJdYCk7XHJcbiAgICBjb25zdCBwYWdlU2l6ZSA9IHBhbmVsLmxvY2F0b3IoYFtkYXRhLXBhZ2Utc2l6ZS1mb3I9XCIke2lkfVwiXWApLmZpcnN0KCk7XHJcbiAgICBhd2FpdCBleHBlY3QocmFuZ2UpLnRvQ29udGFpblRleHQoJ29mIDEwMCcpO1xyXG4gICAgYXdhaXQgcGFnZVNpemUuc2VsZWN0T3B0aW9uKCcxMDAnKTtcclxuICAgIGF3YWl0IGV4cGVjdChyYW5nZSkudG9IYXZlVGV4dCgnMS0xMDAgb2YgMTAwIHJvd3MnKTtcclxuICAgIGF3YWl0IGV4cGVjdCh0YWJsZS5sb2NhdG9yKCd0Ym9keSB0cltkYXRhLWZpbHRlci1yb3c9XCJ0cnVlXCJdOnZpc2libGUnKSkudG9IYXZlQ291bnQoMTAwKTtcclxuICB9XHJcbn0pO1xyXG5cclxudGVzdCgnY3VzdG9tZXItZmFjaW5nIGRldGFpbCBwYWdlcyB1c2Ugb25lIEdpdEh1YiB3b3Jrc2hvcCBmaWxlIHVwZGF0ZSBkYXRlJywgYXN5bmMgKHtwYWdlfSkgPT4ge1xyXG4gIGF3YWl0IHBhZ2UuZ290bygnL3NlYXJjaC8/bGl2ZWxhYnNfaWQ9NDMzNiZzY29yZV9jb250ZXh0PXJpc2snLCB7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBjb25zdCB2aXNpYmxlVGV4dCA9IGF3YWl0IHBhZ2UubG9jYXRvcignYm9keScpLmlubmVyVGV4dCgpO1xyXG4gIGV4cGVjdCh2aXNpYmxlVGV4dC5tYXRjaCgvTGFzdCB3b3Jrc2hvcCBmaWxlIHVwZGF0ZS9naSkpLnRvSGF2ZUxlbmd0aCgxKTtcclxuICBleHBlY3QodmlzaWJsZVRleHQpLm5vdC50b01hdGNoKC9XTVMgbGFzdCB1cGRhdGV8R2l0SHViIHVwZGF0ZSBldmlkZW5jZXxMYXRlc3QgV29ya3Nob3AgQ29tbWl0IERhdGUvaSk7XHJcbn0pO1xyXG5cclxudGVzdCgncHVibGljIHBhZ2VzIGluY2x1ZGUgdGhlIFJlc291cmNlcyBtZW51IGxpbmtzJywgYXN5bmMgKHtwYWdlfSkgPT4ge1xyXG4gIGZvciAoY29uc3Qgcm91dGUgb2YgWycvZGFzaGJvYXJkLycsJy92aWV3cy8nLCcvc2VhcmNoLyddKSB7XHJcbiAgICBhd2FpdCBwYWdlLmdvdG8ocm91dGUsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gICAgY29uc3QgcmVzb3VyY2VzID0gcGFnZS5sb2NhdG9yKCdbZGF0YS1yZXNvdXJjZS1saW5rc10nKTtcclxuICAgIGF3YWl0IHJlc291cmNlcy5sb2NhdG9yKCdzdW1tYXJ5JykuY2xpY2soKTtcclxuICAgIGF3YWl0IGV4cGVjdChyZXNvdXJjZXMuZ2V0QnlSb2xlKCdsaW5rJywge25hbWU6J05ldyBBdXRob3IgR3VpZGUnLCBleGFjdDp0cnVlfSkpLnRvQmVWaXNpYmxlKCk7XHJcbiAgICBhd2FpdCBleHBlY3QocmVzb3VyY2VzLmdldEJ5Um9sZSgnbGluaycsIHtuYW1lOidOb0RvYycsIGV4YWN0OnRydWV9KSkudG9CZVZpc2libGUoKTtcclxuICAgIGF3YWl0IGV4cGVjdChyZXNvdXJjZXMuZ2V0QnlSb2xlKCdsaW5rJywge25hbWU6J0xpdmVMYWJzJywgZXhhY3Q6dHJ1ZX0pKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHJlc291cmNlcy5nZXRCeVJvbGUoJ2xpbmsnLCB7bmFtZTonV01TJywgZXhhY3Q6dHJ1ZX0pKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHJlc291cmNlcy5nZXRCeVJvbGUoJ2xpbmsnLCB7bmFtZTonTmV3IEF1dGhvciBHdWlkZScsIGV4YWN0OnRydWV9KSkudG9IYXZlQXR0cmlidXRlKCdocmVmJywnaHR0cDovL2xpdmVsYWJzLm9yYWNsZS5jb20vYXV0aG9yLWd1aWRlJyk7XHJcbiAgfVxyXG59KTtcclxuXHJcbnRlc3QoJ0Vycm9ycyBGb3VuZCByZW1haW5zIE4vQSB3aGVuIHRoZSBkYXNoYm9hcmQgaGFzIG5vIHNhdmVkIFFBIHJlcG9ydCcsIGFzeW5jICh7cGFnZSwgcmVxdWVzdH0pID0+IHtcclxuICBjb25zdCBzdGF0ZSA9IGF3YWl0IChhd2FpdCByZXF1ZXN0LmdldCgnL2FwaS9kYXNoYm9hcmQtYWRtaW4tc3RhdGUnKSkuanNvbigpO1xyXG4gIGF3YWl0IHBhZ2Uucm91dGUoJyoqL2FwaS9kYXNoYm9hcmQtYWRtaW4tc3RhdGUnLCByb3V0ZSA9PiByb3V0ZS5mdWxmaWxsKHtcclxuICAgIHN0YXR1czoyMDAsIGNvbnRlbnRUeXBlOidhcHBsaWNhdGlvbi9qc29uJywgYm9keTpKU09OLnN0cmluZ2lmeSh7Li4uc3RhdGUsIHFhUmVwb3J0TWVyZ2U6bnVsbH0pLFxyXG4gIH0pKTtcclxuICBmb3IgKGNvbnN0IFt2aWV3LCBpZF0gb2YgdGFibGVzKSB7XHJcbiAgICBhd2FpdCBwYWdlLmdvdG8oYC9kYXNoYm9hcmQvP3ZpZXc9JHt2aWV3fWAsIHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gICAgY29uc3QgdmFsdWVzID0gYXdhaXQgcGFnZS5sb2NhdG9yKGAjJHtpZH0gdGJvZHkgdHJbZGF0YS1maWx0ZXItcm93XSB0ZFtkYXRhLWNvbHVtbi1sYWJlbD1cIkVycm9ycyBGb3VuZFwiXWApLmFsbFRleHRDb250ZW50cygpO1xyXG4gICAgaWYgKCF2YWx1ZXMubGVuZ3RoKSB7XHJcbiAgICAgIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoYCMke2lkfSB0Ym9keSBbZGF0YS1lbXB0eS1zdGF0ZV1gKSkudG9CZVZpc2libGUoKTtcclxuICAgICAgY29udGludWU7XHJcbiAgICB9XHJcbiAgICBleHBlY3QobmV3IFNldCh2YWx1ZXMpKS50b0VxdWFsKG5ldyBTZXQoWydOL0EnXSkpO1xyXG4gIH1cclxufSk7XHJcblxyXG50ZXN0KCdkZXRhaWwgdG9vbHRpcHMgZXNjYXBlIHRoZWlyIGNhcmQsIGZpdCB0aGUgdmlld3BvcnQgYW5kIGRpc21pc3Mgd2l0aCBFc2NhcGUnLCBhc3luYyAoe3BhZ2V9LCB0ZXN0SW5mbykgPT4ge1xyXG4gIGF3YWl0IHBhZ2UuZ290bygnL3NlYXJjaC8/bGl2ZWxhYnNfaWQ9MzQxNiZzY29yZV9jb250ZXh0PXJpc2snLCB7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBmb3IgKGNvbnN0IHdpZHRoIG9mIFsxNDQwLCAzOTBdKSB7XHJcbiAgICBhd2FpdCBwYWdlLnNldFZpZXdwb3J0U2l6ZSh7d2lkdGgsIGhlaWdodDoxMDAwfSk7XHJcbiAgICBmb3IgKGNvbnN0IGhlbHAgb2YgYXdhaXQgcGFnZS5sb2NhdG9yKCcudGVybS1oZWxwJykuYWxsKCkpIHtcclxuICAgICAgYXdhaXQgaGVscC5mb2N1cygpO1xyXG4gICAgICBjb25zdCB0aXAgPSBwYWdlLmdldEJ5Um9sZSgndG9vbHRpcCcpO1xyXG4gICAgICBhd2FpdCBleHBlY3QodGlwKS50b0JlVmlzaWJsZSgpO1xyXG4gICAgICBjb25zdCB2aXNpYmlsaXR5ID0gYXdhaXQgdGlwLmV2YWx1YXRlKGVsID0+IHtcclxuICAgICAgICBjb25zdCByZWN0ID0gZWwuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XHJcbiAgICAgICAgY29uc3Qgb2xkID0gZWwuc3R5bGUucG9pbnRlckV2ZW50cztcclxuICAgICAgICBlbC5zdHlsZS5wb2ludGVyRXZlbnRzID0gJ2F1dG8nO1xyXG4gICAgICAgIGNvbnN0IHVuY292ZXJlZCA9IFtbcmVjdC5sZWZ0ICsgMixyZWN0LnRvcCArIDJdLFtyZWN0LnJpZ2h0IC0gMixyZWN0LmJvdHRvbSAtIDJdXVxyXG4gICAgICAgICAgLmV2ZXJ5KChbeCx5XSkgPT4gZWwuY29udGFpbnMoZG9jdW1lbnQuZWxlbWVudEZyb21Qb2ludCh4LHkpKSk7XHJcbiAgICAgICAgZWwuc3R5bGUucG9pbnRlckV2ZW50cyA9IG9sZDtcclxuICAgICAgICByZXR1cm4ge3VuY292ZXJlZCwgaW5WaWV3cG9ydDpyZWN0LmxlZnQgPj0gOCAmJiByZWN0LnJpZ2h0IDw9IGlubmVyV2lkdGggLSA4ICYmIHJlY3QudG9wID49IDggJiYgcmVjdC5ib3R0b20gPD0gaW5uZXJIZWlnaHQgLSA4fTtcclxuICAgICAgfSk7XHJcbiAgICAgIGV4cGVjdCh2aXNpYmlsaXR5KS50b0VxdWFsKHt1bmNvdmVyZWQ6dHJ1ZSxpblZpZXdwb3J0OnRydWV9KTtcclxuICAgICAgYXdhaXQgcGFnZS5rZXlib2FyZC5wcmVzcygnRXNjYXBlJyk7XHJcbiAgICAgIGF3YWl0IGV4cGVjdCh0aXApLnRvQmVIaWRkZW4oKTtcclxuICAgIH1cclxuICAgIGF3YWl0IHBhZ2UuZ2V0QnlSb2xlKCdidXR0b24nLCB7bmFtZTonQWRkaXRpb25hbCBjb250YWN0IGhlbHAnLCBleGFjdDp0cnVlfSkuaG92ZXIoKTtcclxuICAgIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKGB0b29sdGlwLSR7d2lkdGh9LnBuZ2ApfSk7XHJcbiAgICBhd2FpdCBwYWdlLm1vdXNlLm1vdmUoMCwwKTtcclxuICB9XHJcbn0pO1xyXG4iXSwibWFwcGluZ3MiOiI7O0FBQUEsTUFBTTtFQUFDQSxJQUFJO0VBQUVDO0FBQU0sQ0FBQyxHQUFHQyxPQUFPLENBQUMsa0JBQWtCLENBQUM7QUFFbEQsTUFBTUMsTUFBTSxHQUFHLENBQ2IsQ0FBQyxZQUFZLEVBQUUseUJBQXlCLENBQUMsRUFBRSxDQUFDLFNBQVMsRUFBRSxlQUFlLENBQUMsRUFDdkUsQ0FBQyxhQUFhLEVBQUUsc0JBQXNCLENBQUMsQ0FDeEM7QUFFRCxNQUFNQyxnQkFBZ0IsR0FBR0MsSUFBSSxDQUFDQyxLQUFLLENBQUNKLE9BQU8sQ0FBQyxTQUFTLENBQUMsQ0FBQ0ssWUFBWSxDQUFDTCxPQUFPLENBQUMsV0FBVyxDQUFDLENBQUNNLE9BQU8sQ0FBQ0MsU0FBUyxFQUFFLHNEQUFzRCxDQUFDLEVBQUUsTUFBTSxDQUFDLENBQUMsQ0FBQ0MsT0FBTztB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