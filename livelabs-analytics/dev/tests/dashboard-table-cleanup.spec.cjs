const {test, expect} = require('@playwright/test');

const tables = [
  ['retirement', 'retirement-review-table'], ['at-risk', 'at-risk-table'],
  ['performance', 'top-performers-table'],
];

const inventoryRecords = JSON.parse(require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../../inventory/data/public_portfolio_inventory.json'), 'utf8')).records;
const liveStackIds = inventoryRecords.filter(record => /\blive\s*stacks?\b/i.test(record.title || '')
  || [...(record.details || []), ...(record.values || [])].some(pair => Array.isArray(pair)
    && ['livestack industry','livestack content role','livestack repository','livestack repository path','livestack github url'].includes(String(pair[0] || '').trim().toLocaleLowerCase())
    && String(pair[1] || '').trim())).map(record => String(record.livelabsId));

test('LiveStacks stay searchable and detailed while ranked tables and Views omit them', async ({page}) => {
  expect(liveStackIds).toHaveLength(17);
  for (const [view, id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {waitUntil:'networkidle'});
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({has:table});
    if (!await panel.evaluate(el => el.open)) await panel.locator(':scope > summary').click();
    for (const stackId of liveStackIds) {
      await expect(table.locator(`tr[data-livelabs-id="${stackId}"]`)).toHaveCount(0);
    }
  }
  await page.goto('/views/', {waitUntil:'networkidle'});
  await expect(page.locator('#views-table-count')).toContainText('of 872 records');
  const detailIds = await page.locator('#views-table-body a[href*="livelabs_id="]').evaluateAll(links =>
    links.map(link => new URL(link.href).searchParams.get('livelabs_id')));
  expect(detailIds.some(id => liveStackIds.includes(id))).toBe(false);

  const target = inventoryRecords.find(record => String(record.livelabsId) === '4421');
  await page.goto('/dashboard/?q=4421', {waitUntil:'networkidle'});
  const result = page.locator('.author-search-result').filter({hasText:target.title}).first();
  await expect(result).toBeVisible();
  await result.getByRole('link', {name:'Open record', exact:true}).click();
  await expect(page.locator('.search-view-header h2')).toHaveText(target.title);
  await expect(page.locator('#search-workshop-view')).toContainText('oracle-livelabs/livestack');
});

test('all dashboard tables omit focus filters and keep search, type and sorting', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/dashboard/', {waitUntil:'networkidle'});
  await expect(page.locator('#portfolio-stats')).toHaveCount(0);
  await expect(page.locator('[data-cleanup-weekly-schedule]')).toHaveText('Review recommendations are published every two weeks on Mondays after Admin approval.');
  for (const [view, id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {waitUntil:'networkidle'});
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({has:table});
    if (!await panel.evaluate(el => el.open)) await panel.locator(':scope > summary').click();
    await expect(page.locator(`[data-dashboard-tab="${view}"]`)).toContainText(view === 'retirement' ? 'Disable now' : view === 'at-risk' ? 'At risk of disablement' : 'Top Performers');
    const guidance = {
      retirement: 'Fix the P1 issue or review the proposed retirement.',
      'at-risk': 'Update this item or confirm it should stay available.',
      performance: 'Keep these popular items current and use them as examples.',
    };
    await expect(page.locator('[role="tabpanel"]:visible .section-head p')).toHaveText(guidance[view]);
    await expect(table.locator('thead')).not.toContainText('Tags');
    const range = panel.locator(`[data-pagination-range-for="${id}"]`);
    await expect(range).toBeVisible();
    await expect(range).not.toBeEmpty();
    const updateHeaders = await table.locator('thead .sort-button').allTextContents();
    expect(updateHeaders.filter(label => /update/i.test(label))).toHaveLength(1);
    expect(updateHeaders.filter(label => /^last update$/i.test(label))).toHaveLength(1);
    expect(await panel.locator('[data-filter-mode="review-focus"], .filter-disclosure, .review-focus-groups').count()).toBe(0);
    await expect(panel.getByRole('searchbox', {name:'Search this table', exact:true})).toBeVisible();
    await expect(panel.getByRole('combobox', {name:'Content type', exact:true})).toBeVisible();
    await expect(panel.getByRole('combobox', {name:'Sort by', exact:true})).toHaveCount(0);
    await expect(panel.locator('.table-sort-direction')).toHaveCount(0);
    const bottom = panel.locator('[data-pagination-position="bottom"]');
    await expect(bottom).toHaveCount(1);
    await expect(bottom.locator('select')).toHaveCount(1);
    await expect(panel.locator('[data-pagination-position="top"] select')).toHaveValue('10');
    await expect(bottom.locator('select')).toHaveValue('10');
    await expect(bottom.getByRole('button', {name:'Previous'})).toBeVisible();
    await expect(bottom.getByRole('button', {name:'Next'})).toBeVisible();
    await expect(bottom.getByRole('button', {name:/Export|Clear filters/})).toHaveCount(0);
    const values = await table.locator('tbody tr[data-filter-row] td[data-column-label="Errors Found"]').allTextContents();
    expect(values.length).toBeGreaterThan(0);
    expect(values.filter(value => !/^(N\/A|0 errors|[1-9]\d* errors?)$/.test(value))).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test('Views sorts by clicking column headings and keeps the table controls in one toolbar', async ({page}) => {
  await page.goto('/views/', {waitUntil:'networkidle'});
  const table = page.locator('.views-table');
  await expect(page.locator('#views-sort, #views-sort-direction')).toHaveCount(0);
  const bottom = page.locator('.views-table-panel > .table-bottom-controls');
  await expect(bottom).toHaveCount(1);
  await expect(bottom.locator('select')).toHaveCount(1);
  await expect(bottom.getByRole('button', {name:'Previous'})).toBeVisible();
  await expect(bottom.getByRole('button', {name:'Next'})).toBeVisible();
  await expect(bottom.getByRole('button', {name:/Export|Clear filters/})).toHaveCount(0);
  await expect(page.locator('.views-table-controls')).toBeVisible();
  const viewsHeader = table.locator('button[data-views-sort="views"]');
  const headerCell = table.locator('#views-count-heading');
  await expect(headerCell).toHaveAttribute('aria-sort','descending');
  await viewsHeader.click();
  await expect(headerCell).toHaveAttribute('aria-sort','ascending');
  const ascending = await table.locator('tbody tr').evaluateAll(rows => rows.map(row => Number(row.lastElementChild.textContent.replaceAll(',',''))));
  expect(ascending).toEqual([...ascending].sort((a,b)=>a-b));
  await viewsHeader.click();
  await expect(headerCell).toHaveAttribute('aria-sort','descending');
  const descending = await table.locator('tbody tr').evaluateAll(rows => rows.map(row => Number(row.lastElementChild.textContent.replaceAll(',',''))));
  expect(descending).toEqual([...descending].sort((a,b)=>b-a));
  await expect(page.locator('.views-table-controls [data-views-previous]')).toBeVisible();
  await expect(page.locator('.views-table-controls .table-export-dropdown > summary')).toBeVisible();
  await expect(page.locator('.views-table-controls #views-clear-filters')).toBeVisible();
});

test('dashboard page-size selectors keep the 10-row default when a filter returns a small result', async ({page}) => {
  for (const [view,id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {waitUntil:'networkidle'});
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({has:table});
    if (!await panel.evaluate(el => el.open)) await panel.locator(':scope > summary').click();
    const firstRow = table.locator('tbody tr[data-filter-row="true"]').first();
    await expect(firstRow).toBeVisible();
    const recordId = await firstRow.getAttribute('data-livelabs-id');
    const search = panel.getByRole('searchbox', {name:'Search this table', exact:true});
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

test('P1 findings remain visible without Action or Tags columns on customer-facing pages', async ({page, request}, testInfo) => {
  const state = await (await request.get('/api/dashboard-admin-state')).json();
  await page.route('**/api/dashboard-admin-state', route => route.fulfill({
    status:200, contentType:'application/json', body:JSON.stringify({...state, cleanupReview:{
      ...(state.cleanupReview || {}),
      '4336':{status:'in_progress',retirementStatus:'',inReview:true,authorNote:'Please remove account identifiers from the screenshots.',tags:['Security review'],findings:[{
        id:'manual-security-p1',title:'Sensitive information visible in image',type:'Image security',priority:'P1',status:'open',description:'Screenshot shows an account identifier.',location:'Step 2 screenshot',duplicateJenkinsCode:''
      }]}
    }}),
  }));
  await page.goto('/dashboard/?view=retirement', {waitUntil:'networkidle'});
  const table = page.locator('#retirement-review-table');
  const panel = page.locator('.ranked-table-disclosure').filter({has:table});
  await panel.locator('[data-page-size-for="retirement-review-table"]').first().selectOption('100');
  const row = table.locator('tr[data-livelabs-id="4336"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-column-label="Action"],[data-column-label="Tags"]')).toHaveCount(0);
  await expect(row.locator('[data-column-label="Status"]')).toBeVisible();
  await expect(row.locator('[data-column-label="Errors Found"]')).toContainText('1 error');
  await expect(row.locator('[data-column-label="Title"]')).toContainText('The Private Agent Factory');
  await page.goto('/dashboard/?view=at-risk', {waitUntil:'networkidle'});
  await expect(page.locator('#at-risk-table tr[data-livelabs-id="4336"]')).toHaveCount(0);
  await page.goto('/search/?livelabs_id=4336&score_context=risk', {waitUntil:'networkidle'});
  const detailReview = page.locator('[aria-label="Review updates"]');
  await expect(detailReview).toContainText('Please remove account identifiers');
  await expect(detailReview).not.toContainText('Security review');
  await expect(detailReview).toContainText('Sensitive information visible in image');
  await page.goto('/dashboard/?view=retirement', {waitUntil:'networkidle'});
  await panel.locator('[data-page-size-for="retirement-review-table"]').first().selectOption('100');
  await panel.getByRole('searchbox', {name:'Search this table', exact:true}).fill('The Private Agent Factory');
  await expect(row).toBeVisible();
  const menu = panel.locator('.table-export-dropdown');
  await menu.locator('summary').click();
  const pending = page.waitForEvent('download');
  await menu.getByRole('button', {name:'JSON (.json)', exact:true}).click();
  const download = await pending;
  const exported = JSON.parse(require('node:fs').readFileSync(await download.path(), 'utf8'));
  expect(exported.rows.find(item => String(item['LiveLabs ID']) === '4336')).not.toHaveProperty('Tags');
  await page.screenshot({path:testInfo.outputPath('retire-now-manual-p1.png')});
});

test('At risk and Top Performers show and count only their top 100 rows', async ({page}) => {
  for (const [view,id] of [['at-risk','at-risk-table'],['performance','top-performers-table']]) {
    await page.goto(`/dashboard/?view=${view}`, {waitUntil:'networkidle'});
    const table = page.locator('#' + id);
    const panel = page.locator('.ranked-table-disclosure').filter({has:table});
    if (!await panel.evaluate(el => el.open)) await panel.locator(':scope > summary').click();
    const range = panel.locator(`[data-pagination-range-for="${id}"]`);
    const pageSize = panel.locator(`[data-page-size-for="${id}"]`).first();
    await expect(range).toContainText('of 100');
    await pageSize.selectOption('100');
    await expect(range).toHaveText('1-100 of 100 rows');
    await expect(table.locator('tbody tr[data-filter-row="true"]:visible')).toHaveCount(100);
  }
});

test('customer-facing detail pages use one GitHub workshop file update date', async ({page}) => {
  await page.goto('/search/?livelabs_id=4336&score_context=risk', {waitUntil:'networkidle'});
  const visibleText = await page.locator('body').innerText();
  expect(visibleText.match(/Last update/gi)).toHaveLength(1);
  expect(visibleText).not.toMatch(/WMS last update|GitHub update evidence|Latest Workshop Commit Date/i);
});

test('public pages include the Navigate to menu links', async ({page}) => {
  for (const route of ['/dashboard/','/views/','/search/']) {
    await page.goto(route, {waitUntil:'networkidle'});
    const resources = page.getByRole('navigation', {name:'Navigate to'});
    await expect(resources.getByRole('link', {name:'Author Guide', exact:true})).toBeVisible();
    await expect(resources.getByRole('link', {name:'NoDoc', exact:true})).toBeVisible();
    await expect(resources.getByRole('link', {name:'LiveLabs', exact:true})).toBeVisible();
    await expect(resources.getByRole('link', {name:'WMS', exact:true})).toBeVisible();
    await expect(resources.getByRole('link', {name:'Author Guide', exact:true})).toHaveAttribute('href','http://livelabs.oracle.com/author-guide');
  }
});

test('Errors Found remains N/A when the dashboard has no saved QA report', async ({page, request}) => {
  const state = await (await request.get('/api/dashboard-admin-state')).json();
  await page.route('**/api/dashboard-admin-state', route => route.fulfill({
    status:200, contentType:'application/json', body:JSON.stringify({...state, qaReportMerge:null}),
  }));
  for (const [view, id] of tables) {
    await page.goto(`/dashboard/?view=${view}`, {waitUntil:'networkidle'});
    const values = await page.locator(`#${id} tbody tr[data-filter-row] td[data-column-label="Errors Found"]`).allTextContents();
    if (!values.length) {
      await expect(page.locator(`#${id} tbody [data-empty-state]`)).toBeVisible();
      continue;
    }
    expect(new Set(values)).toEqual(new Set(['N/A']));
  }
});

test('detail tooltips escape their card, fit the viewport and dismiss with Escape', async ({page}, testInfo) => {
  await page.goto('/search/?livelabs_id=3416&score_context=risk', {waitUntil:'networkidle'});
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:1000});
    for (const help of await page.locator('.term-help').all()) {
      await help.focus();
      const tip = page.getByRole('tooltip');
      await expect(tip).toBeVisible();
      const visibility = await tip.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const old = el.style.pointerEvents;
        el.style.pointerEvents = 'auto';
        const uncovered = [[rect.left + 2,rect.top + 2],[rect.right - 2,rect.bottom - 2]]
          .every(([x,y]) => el.contains(document.elementFromPoint(x,y)));
        el.style.pointerEvents = old;
        return {uncovered, inViewport:rect.left >= 8 && rect.right <= innerWidth - 8 && rect.top >= 8 && rect.bottom <= innerHeight - 8};
      });
      expect(visibility).toEqual({uncovered:true,inViewport:true});
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
    }
    await page.getByRole('button', {name:'Additional contact help', exact:true}).hover();
    await page.screenshot({path:testInfo.outputPath(`tooltip-${width}.png`)});
    await page.mouse.move(0,0);
  }
});
