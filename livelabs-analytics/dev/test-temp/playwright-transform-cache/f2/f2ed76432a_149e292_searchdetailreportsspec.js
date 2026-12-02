"use strict";

const {
  test,
  expect
} = require("@playwright/test");
const fs = require("node:fs/promises");

// Parse downloaded CSV independently, including quoted commas and embedded newlines.
function parseCsv(csv) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  csv = csv.replace(/^\uFEFF/, "");
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (char === '"') {
      if (quoted && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\n")) {
      row.push(cell.replace(/\r$/, ""));
      cell = "";
      if (char === "\n") {
        rows.push(row);
        row = [];
      }
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}
async function downloadReport(page) {
  const menu = page.locator("#search-workshop-view .report-export-dropdown");
  if (await menu.count()) {
    const open = await menu.evaluate(element => element.hasAttribute("open"));
    if (!open) await menu.locator(":scope > summary").click();
  }
  const pending = page.waitForEvent("download");
  await page.locator("#search-workshop-view [data-export-search-csv]").click();
  const download = await pending;
  const csv = await fs.readFile(await download.path(), "utf8");
  expect(csv.startsWith("\uFEFF")).toBe(true);
  const rows = parseCsv(csv);
  expect(rows[0]).toEqual(["Section", "Row", "Field", "Value"]);
  expect(rows.every(row => row.length === 4)).toBe(true);
  return {
    rows,
    filename: download.suggestedFilename()
  };
}
test("Jenkins evidence retains exact lab locations, source excerpts, and PAR diagnostics", async ({
  page,
  context
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/search/?livelabs_id=4021', {
    waitUntil: 'networkidle'
  });
  const report = page.locator('[data-qa-report-overlay]');
  await expect(report).toBeVisible();
  const par = report.locator('.author-finding-group').filter({
    has: page.locator(':scope > summary strong', {
      hasText: 'Stale PAR link'
    })
  });
  await par.locator(':scope > summary').click();
  const model = par.locator('.author-target').filter({
    has: page.locator(':scope > strong', {
      hasText: 'all-MiniLM-L6-v2.onnx'
    })
  });
  await expect(model).toHaveCount(1);
  await expect(model.locator('.author-source-location')).toHaveCount(2);
  await expect(model).toContainText('Markdown line 308');
  await expect(model).toContainText('Task 6: Download ONNX embedding models');
  await expect(model.getByRole('link', {
    name: 'Open exact lab'
  }).first()).toHaveAttribute('href', /[?&]lab=download/);
  await expect(model.getByRole('link', {
    name: 'Open source'
  })).toHaveAttribute('href', /\/download\/download\.md$/);
  await model.locator('.author-target-technical > summary').click();
  for (const value of ['HTTP 401', 'huggingface-models', 'oraclepartnersas', 'us-phoenix-1', '3415fce1e6c92535']) {
    await expect(model).toContainText(value);
  }
  const copy = model.getByRole('button', {
    name: 'Copy masked URL',
    exact: true
  });
  const masked = await copy.getAttribute('data-copy-value');
  expect(masked).toContain('/p/***/n/');
  await copy.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(masked);
  const sourceCopy = model.getByRole('button', {
    name: 'Copy source text',
    exact: true
  });
  await sourceCopy.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await sourceCopy.getAttribute('data-copy-value'));
  await expect(par.locator('.author-target').filter({
    has: page.locator(':scope > strong', {
      hasText: 'tinybert.onnx'
    })
  })).toContainText('Markdown line 311');
  const typo = report.locator('.author-finding-group').filter({
    has: page.locator(':scope > summary strong', {
      hasText: 'Possible typo'
    })
  });
  await typo.locator(':scope > summary').click();
  await expect(typo).toContainText('Markdown line 85');
  await expect(typo.locator('mark', {
    hasText: 'alsow'
  })).toHaveCount(1);
  const {
    rows
  } = await downloadReport(page);
  expect(rows.some(row => row[3].includes('Markdown line 308'))).toBe(true);
  expect(rows.some(row => row[3].includes('/download/download.md'))).toBe(true);
  expect(rows.some(row => row[3].includes('HTTP 401'))).toBe(true);
  expect(await report.locator('a[href*="/p/"]').count()).toBe(0);
  await model.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath('jenkins-evidence-desktop.png')
  });
  await page.setViewportSize({
    width: 390,
    height: 844
  });
  await model.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await model.screenshot({
    path: testInfo.outputPath('jenkins-evidence-mobile-detail.png')
  });
  expect(errors).toEqual([]);
});
test('opening an error leads with the exact content location before generic QA details', async ({
  page
}, testInfo) => {
  await page.goto('/search/?livelabs_id=3570', {
    waitUntil: 'networkidle'
  });
  const report = page.locator('[data-qa-report-overlay]');
  const par = report.locator('.author-finding-group').filter({
    has: page.locator(':scope > summary strong', {
      hasText: 'Stale PAR link'
    })
  });
  await par.locator(':scope > summary').click();
  const check = par.locator('.author-check').first();
  const primary = check.locator('.author-first-check').first();
  await expect(primary).toBeVisible();
  await expect(primary).toContainText('Check here first');
  await expect(primary).toContainText('Lab 2: Load JSON tweets');
  await expect(primary.locator(':scope > strong')).toHaveText('Lab 2: Load JSON tweets');
  await expect(primary).toContainText('Task 1: Upload JSON tweets into Object Storage');
  await expect(primary).toContainText('Markdown line 29');
  await expect(primary.locator('mark')).toHaveText('labfiles/JSON_Full_tweets.jsonn');
  await expect(primary.getByRole('link', {
    name: 'Open exact lab'
  })).toHaveAttribute('href', /[?&]lab=json/);
  await expect(primary.getByRole('link', {
    name: 'Open source'
  })).toHaveAttribute('href', /\/json\/json\.md$/);
  expect(await check.evaluate(el => el.firstElementChild.matches('.author-target'))).toBe(true);
  for (const selector of ['.author-check-guidance', '.author-check-metadata', '.author-target-technical', '.author-other-locations']) {
    await expect(check.locator(selector)).not.toHaveAttribute('open', '');
  }
  const alternate = check.locator('.author-other-locations');
  await alternate.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(alternate.locator('.author-source-location')).toBeVisible();
  await expect(alternate).toContainText('Rendered lab');
  await alternate.locator('summary').click();
  const {
    rows
  } = await downloadReport(page);
  expect(rows.some(row => row[3].includes('Markdown line 29'))).toBe(true);
  expect(rows.some(row => row[3].includes('Rendered lab'))).toBe(true);
  expect(rows.some(row => row[2] === 'Suggested action')).toBe(true);
  await par.locator(':scope > summary').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath('jenkins-location-first-desktop.png')
  });
  await page.setViewportSize({
    width: 390,
    height: 844
  });
  await primary.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await primary.screenshot({
    path: testInfo.outputPath('jenkins-location-first-mobile.png')
  });
});
test('record details prioritize ownership and keep errors and score tables compact', async ({
  page
}, testInfo) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({
      width,
      height: 1000
    });
    await page.goto('/search/?livelabs_id=3570', {
      waitUntil: 'networkidle'
    });
    const view = page.locator('#search-workshop-view');
    const overview = view.locator('.search-overview-panel');
    await expect(overview.getByRole('heading', {
      name: 'Ownership, publishing & performance'
    })).toBeVisible();
    await expect(overview.locator('[data-summary-key="owner"] dd')).toContainText('javier.x.de.la.torre@oracle.com');
    await expect(overview.locator('[data-summary-key="publishing"] dd')).toContainText('Published · Public');
    const report = view.locator('[data-qa-report-overlay]');
    await expect(report).toContainText('15 Oct 2026');
    const loading = report.locator('.author-finding-group').filter({
      has: page.locator(':scope > summary strong', {
        hasText: 'Full instructions not loading'
      })
    });
    await expect(loading.locator(':scope > summary')).toContainText('2 checks · 6 occurrences');
    await loading.locator(':scope > summary').click();
    await expect(loading.locator('.author-check-facts')).toHaveCount(2);
    await expect(loading).not.toContainText('Steps were not supplied');
    await expect(loading).not.toContainText('No suggested change was supplied');
    for (const check of await loading.locator('.author-check').all()) expect((await check.boundingBox()).height).toBeLessThan(220);
    const score = view.locator('.search-score-panel');
    await score.locator(':scope > summary').click();
    await expect(score.locator('.score-summary')).toContainText('Final 45.73');
    await expect(score).not.toContainText('Recorded activity only');
    await expect(score).not.toContainText('Retirement readiness');
    await expect(score).not.toContainText('Shared-title demand');
    const table = score.locator('table');
    await expect(table.locator('thead th')).toHaveCount(4);
    expect((await table.boundingBox()).height).toBeLessThan(width > 700 ? 240 : 320);
    expect((await table.locator('thead th').last().boundingBox()).width).toBeGreaterThan(50);
    expect(await table.locator('th, td').evaluateAll(cells => cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const {
      rows
    } = await downloadReport(page);
    expect(rows).toContainEqual(['Score and evidence', '1', 'Annual demand / Final weight', '33.75%']);
    expect(rows.some(row => row[2] === 'Report date' && row[3] === '15 Oct 2026')).toBe(true);
    await table.screenshot({
      path: testInfo.outputPath(`compact-record-score-${width}.png`)
    });
    await view.locator('h2').click();
    await page.screenshot({
      path: testInfo.outputPath(`compact-record-page-${width}.png`),
      fullPage: true
    });
  }
});
test("public workshop and sprint details copy and export their displayed content", async ({
  page,
  context,
  request
}, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const {
    records
  } = await (await request.get("/inventory/data/public_portfolio_inventory.json")).json();
  const samples = [records.find(record => record.type === "Workshop" && record.family?.total > 1 && record.livelabsId), records.find(record => record.type === "Sprint" && record.livelabsId)];
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  for (const record of samples) {
    const params = new URLSearchParams(record.livelabsId ? {
      livelabs_id: record.livelabsId
    } : {
      wms_id: record.wmsId
    });
    await page.goto(`/search/?${params}`, {
      waitUntil: "networkidle"
    });
    const view = page.locator("#search-workshop-view");
    await expect(view).toBeVisible();
    const actions = view.locator(".search-view-actions > button");
    await expect(actions).toHaveText(["Copy link"]);
    await expect(view.locator('.search-view-actions [data-back-dashboard]')).toHaveCount(0);
    await expect(view.locator(".search-view-header [data-copy-value]")).toHaveCount(0);
    const latest = view.locator('.search-result-card[data-summary-key="github"]');
    const latestButton = latest.getByRole("button", {
      name: "Copy Last workshop file update",
      exact: true
    });
    await expect(latestButton).toHaveCSS("opacity", "0");
    await latest.locator('dd').hover();
    await expect(latestButton).toHaveCSS("opacity", "1");
    const expectedLatest = await latestButton.getAttribute("data-copy-value");
    await latestButton.click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expectedLatest);
    const governance = view.locator('.search-overview-panel');
    for (const field of await governance.locator("dd").all()) {
      const button = field.getByRole("button");
      await field.hover();
      await expect(button).toHaveCSS("opacity", "1");
      const value = await button.getAttribute("data-copy-value");
      await button.click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(value);
    }
    const {
      rows,
      filename
    } = await downloadReport(page);
    expect(filename).toMatch(/-report\.csv$/);
    expect(rows).toContainEqual(["Page Overview", "N/A", "Title", record.title]);
    expect(rows).toContainEqual(["Summary", "N/A", "Last workshop file update", expectedLatest]);
    expect(rows.some(row => row[0] === 'Source details')).toBe(true);
    expect(rows.some(row => row[0] === 'Score and evidence' && row[2].includes('Baseline weight'))).toBe(true);
    const displayed = await view.locator('[data-copy-value]').evaluateAll(buttons => buttons.map(button => button.dataset.copyValue));
    for (const value of displayed) expect(rows.some(row => row[3] === value || row[3] === `'${value}`)).toBe(true);
  }
  expect(errors).toEqual([]);
});
test("WMS-reported ownership is preserved separately from support contacts", async ({
  page,
  request
}) => {
  const {
    records
  } = await (await request.get("/inventory/data/public_portfolio_inventory.json")).json();
  const record = records.find(item => item.livelabsId === "4074");
  expect(record.owner).toBe("vasile-lucian.brinzei@oracle.com");
  expect(record.ownership).toBeUndefined();
  await page.goto("/search/?livelabs_id=4074&wms_id=11763", {
    waitUntil: "networkidle"
  });
  const view = page.locator("#search-workshop-view");
  await expect(view).toBeVisible();
  const overview = view.locator('.search-overview-panel');
  await expect(overview.locator('[data-summary-key="owner"] dd')).toContainText("vasile-lucian.brinzei@oracle.com");
  await expect(view.locator(".search-view-subtitle")).not.toContainText("Ownership needs review");
  const copy = overview.locator('[data-summary-key="owner"] button[data-copy-value]');
  await expect(copy).toHaveAttribute("data-copy-value", "vasile-lucian.brinzei@oracle.com");
  await expect(copy).toHaveCSS("opacity", "0");
  await copy.focus();
  await expect(copy).toHaveCSS("opacity", "1");
  const {
    rows
  } = await downloadReport(page);
  expect(rows).toContainEqual(["Summary", "N/A", "Owner / author", "vasile-lucian.brinzei@oracle.com"]);
  expect(rows.some(row => row[2] === "WMS Reported Owner Email (disputed)")).toBe(false);
  expect(rows).toContainEqual(["Source details", "N/A", "Support Contact Email", "marco.antonio.luchian@oracle.com"]);
});
test("CSV preserves file detail, Unicode, quotes, newlines, and safe spreadsheet text", async ({
  page
}, testInfo) => {
  await page.goto("/search/?livelabs_id=598", {
    waitUntil: "networkidle"
  });
  await expect(page.locator("#search-workshop-view")).toBeVisible();
  await page.evaluate(() => {
    // Exercise the exporter with hostile-looking text as inert displayed values.
    const section = document.createElement('section');
    section.className = 'search-detail-panel';
    const heading = document.createElement('h3');
    heading.textContent = 'CSV fixture';
    section.append(heading);
    const table = document.createElement('table'),
      body = document.createElement('tbody');
    table.className = 'search-detail-table';
    table.append(body);
    section.append(table);
    for (const [key, value] of [['Unicode and quotes', 'CSV fixture: "quoted", café\nSecond line'], ['Formula', '=HYPERLINK("https://example.invalid")'], ['File', 'Intro, "first".md\nlabs/café/intro.md']]) {
      const row = document.createElement('tr'),
        label = document.createElement('th'),
        cell = document.createElement('td');
      label.textContent = key;
      cell.textContent = value;
      row.append(label, cell);
      body.append(row);
    }
    document.querySelector('#search-workshop-view').append(section);
  });
  const {
    rows
  } = await downloadReport(page);
  expect(rows).toContainEqual(['CSV fixture', 'N/A', 'Unicode and quotes', 'CSV fixture: "quoted", café\nSecond line']);
  expect(rows).toContainEqual(['CSV fixture', 'N/A', 'Formula', "'=HYPERLINK(\"https://example.invalid\")"]);
  expect(rows).toContainEqual(['CSV fixture', 'N/A', 'File', 'Intro, "first".md\nlabs/café/intro.md']);
  expect(rows.some(row => row.some(value => value === "Copy" || value === "Copied"))).toBe(false);
  await page.locator('#search-workshop-view .report-export-dropdown > summary').click();
  const link = await page.locator("[data-copy-search-link]").boundingBox();
  const exportButton = await page.locator("[data-export-search-csv]").boundingBox();
  expect(exportButton.y).toBeGreaterThanOrEqual(link.y + link.height);
  await page.screenshot({
    path: testInfo.outputPath("search-detail-desktop.png"),
    fullPage: true
  });
  await page.setViewportSize({
    width: 390,
    height: 844
  });
  const exportMenu = page.locator("#search-workshop-view .report-export-dropdown");
  if (!(await exportMenu.evaluate(element => element.hasAttribute("open")))) {
    await exportMenu.locator(":scope > summary").click();
  }
  await expect(page.locator("[data-export-search-csv]")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("search-detail-mobile.png"),
    fullPage: true
  });
});
test('search result page exports a full JSON record with its item identity and detail sections', async ({
  page
}) => {
  await page.goto('/search/?livelabs_id=598', {
    waitUntil: 'networkidle'
  });
  const view = page.locator('#search-workshop-view');
  await expect(view).toBeVisible();
  const menu = view.locator('.report-export-dropdown');
  await menu.locator(':scope > summary').click();
  const pending = page.waitForEvent('download');
  await menu.getByRole('button', {
    name: 'JSON (.json)'
  }).click();
  const download = await pending;
  const report = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
  expect(report.source).toBe('LiveLabs Analytics search detail');
  expect(report.item).toMatchObject({
    livelabsId: '598',
    type: 'Workshop'
  });
  expect(report.rowCount).toBe(report.rows.length);
  expect(report.rows).toEqual(expect.arrayContaining([expect.objectContaining({
    Section: 'Page Overview',
    Field: 'Title',
    Value: 'Get Started with Oracle Data Safe Fundamentals'
  }), expect.objectContaining({
    Section: 'Summary',
    Field: 'Owner / author',
    Value: 'jody.glover@oracle.com'
  }), expect.objectContaining({
    Section: 'Summary',
    Field: 'Publishing',
    Value: 'Published · Public'
  }), expect.objectContaining({
    Section: 'Source details',
    Field: 'Publish Status',
    Value: 'Published'
  })]));
  expect(report.rows.some(row => row.Section === 'Summary' && row.Field === 'Performance score')).toBe(true);
  expect(report.rows.some(row => /Ranks this item|P1 findings remain/.test(row.Field))).toBe(false);
});
//# sourceMappingURL=data:application/json;charset=utf-8;base64,eyJ2ZXJzaW9uIjozLCJuYW1lcyI6WyJ0ZXN0IiwiZXhwZWN0IiwicmVxdWlyZSIsImZzIiwicGFyc2VDc3YiLCJjc3YiLCJyb3dzIiwicm93IiwiY2VsbCIsInF1b3RlZCIsInJlcGxhY2UiLCJpIiwibGVuZ3RoIiwiY2hhciIsInB1c2giLCJkb3dubG9hZFJlcG9ydCIsInBhZ2UiLCJtZW51IiwibG9jYXRvciIsImNvdW50Iiwib3BlbiIsImV2YWx1YXRlIiwiZWxlbWVudCIsImhhc0F0dHJpYnV0ZSIsImNsaWNrIiwicGVuZGluZyIsIndhaXRGb3JFdmVudCIsImRvd25sb2FkIiwicmVhZEZpbGUiLCJwYXRoIiwic3RhcnRzV2l0aCIsInRvQmUiLCJ0b0VxdWFsIiwiZXZlcnkiLCJmaWxlbmFtZSIsInN1Z2dlc3RlZEZpbGVuYW1lIiwiY29udGV4dCIsInRlc3RJbmZvIiwiZ3JhbnRQZXJtaXNzaW9ucyIsImVycm9ycyIsIm9uIiwiZXJyb3IiLCJtZXNzYWdlIiwiZ290byIsIndhaXRVbnRpbCIsInJlcG9ydCIsInRvQmVWaXNpYmxlIiwicGFyIiwiZmlsdGVyIiwiaGFzIiwiaGFzVGV4dCIsIm1vZGVsIiwidG9IYXZlQ291bnQiLCJ0b0NvbnRhaW5UZXh0IiwiZ2V0QnlSb2xlIiwibmFtZSIsImZpcnN0IiwidG9IYXZlQXR0cmlidXRlIiwidmFsdWUiLCJjb3B5IiwiZXhhY3QiLCJtYXNrZWQiLCJnZXRBdHRyaWJ1dGUiLCJ0b0NvbnRhaW4iLCJwb2xsIiwibmF2aWdhdG9yIiwiY2xpcGJvYXJkIiwicmVhZFRleHQiLCJzb3VyY2VDb3B5IiwidHlwbyIsInNvbWUiLCJpbmNsdWRlcyIsInNjcm9sbEludG9WaWV3SWZOZWVkZWQiLCJzY3JlZW5zaG90Iiwib3V0cHV0UGF0aCIsInNldFZpZXdwb3J0U2l6ZSIsIndpZHRoIiwiaGVpZ2h0IiwiZG9jdW1lbnQiLCJkb2N1bWVudEVsZW1lbnQiLCJzY3JvbGxXaWR0aCIsImlubmVyV2lkdGgiLCJjaGVjayIsInByaW1hcnkiLCJ0b0hhdmVUZXh0IiwiZWwiLCJmaXJzdEVsZW1lbnRDaGlsZCIsIm1hdGNoZXMiLCJzZWxlY3RvciIsIm5vdCIsImFsdGVybmF0ZSIsImZvY3VzIiwia2V5Ym9hcmQiLCJwcmVzcyIsInZpZXciLCJvdmVydmlldyIsImxvYWRpbmciLCJhbGwiLCJib3VuZGluZ0JveCIsInRvQmVMZXNzVGhhbiIsInNjb3JlIiwidGFibGUiLCJsYXN0IiwidG9CZUdyZWF0ZXJUaGFuIiwiZXZhbHVhdGVBbGwiLCJjZWxscyIsImNsaWVudFdpZHRoIiwidG9Db250YWluRXF1YWwiLCJmdWxsUGFnZSIsInJlcXVlc3QiLCJyZWNvcmRzIiwiZ2V0IiwianNvbiIsInNhbXBsZXMiLCJmaW5kIiwicmVjb3JkIiwidHlwZSIsImZhbWlseSIsInRvdGFsIiwibGl2ZWxhYnNJZCIsInBhcmFtcyIsIlVSTFNlYXJjaFBhcmFtcyIsImxpdmVsYWJzX2lkIiwid21zX2lkIiwid21zSWQiLCJhY3Rpb25zIiwibGF0ZXN0IiwibGF0ZXN0QnV0dG9uIiwidG9IYXZlQ1NTIiwiaG92ZXIiLCJleHBlY3RlZExhdGVzdCIsImdvdmVybmFuY2UiLCJmaWVsZCIsImJ1dHRvbiIsInRvTWF0Y2giLCJ0aXRsZSIsImRpc3BsYXllZCIsImJ1dHRvbnMiLCJtYXAiLCJkYXRhc2V0IiwiY29weVZhbHVlIiwiaXRlbSIsIm93bmVyIiwib3duZXJzaGlwIiwidG9CZVVuZGVmaW5lZCIsInNlY3Rpb24iLCJjcmVhdGVFbGVtZW50IiwiY2xhc3NOYW1lIiwiaGVhZGluZyIsInRleHRDb250ZW50IiwiYXBwZW5kIiwiYm9keSIsImtleSIsImxhYmVsIiwicXVlcnlTZWxlY3RvciIsImxpbmsiLCJleHBvcnRCdXR0b24iLCJ5IiwidG9CZUdyZWF0ZXJUaGFuT3JFcXVhbCIsImV4cG9ydE1lbnUiLCJ3aW5kb3ciLCJKU09OIiwicGFyc2UiLCJzb3VyY2UiLCJ0b01hdGNoT2JqZWN0Iiwicm93Q291bnQiLCJhcnJheUNvbnRhaW5pbmciLCJvYmplY3RDb250YWluaW5nIiwiU2VjdGlvbiIsIkZpZWxkIiwiVmFsdWUiXSwic291cmNlcyI6WyJzZWFyY2gtZGV0YWlsLXJlcG9ydHMuc3BlYy5janMiXSwic291cmNlc0NvbnRlbnQiOlsiY29uc3QgeyB0ZXN0LCBleHBlY3QgfSA9IHJlcXVpcmUoXCJAcGxheXdyaWdodC90ZXN0XCIpO1xyXG5jb25zdCBmcyA9IHJlcXVpcmUoXCJub2RlOmZzL3Byb21pc2VzXCIpO1xyXG5cclxuLy8gUGFyc2UgZG93bmxvYWRlZCBDU1YgaW5kZXBlbmRlbnRseSwgaW5jbHVkaW5nIHF1b3RlZCBjb21tYXMgYW5kIGVtYmVkZGVkIG5ld2xpbmVzLlxyXG5mdW5jdGlvbiBwYXJzZUNzdihjc3YpIHtcclxuICBjb25zdCByb3dzID0gW107XHJcbiAgbGV0IHJvdyA9IFtdLCBjZWxsID0gXCJcIiwgcXVvdGVkID0gZmFsc2U7XHJcbiAgY3N2ID0gY3N2LnJlcGxhY2UoL15cXHVGRUZGLywgXCJcIik7XHJcbiAgZm9yIChsZXQgaSA9IDA7IGkgPCBjc3YubGVuZ3RoOyBpKyspIHtcclxuICAgIGNvbnN0IGNoYXIgPSBjc3ZbaV07XHJcbiAgICBpZiAoY2hhciA9PT0gJ1wiJykge1xyXG4gICAgICBpZiAocXVvdGVkICYmIGNzdltpICsgMV0gPT09ICdcIicpIHsgY2VsbCArPSAnXCInOyBpKys7IH1cclxuICAgICAgZWxzZSBxdW90ZWQgPSAhcXVvdGVkO1xyXG4gICAgfSBlbHNlIGlmICghcXVvdGVkICYmIChjaGFyID09PSBcIixcIiB8fCBjaGFyID09PSBcIlxcblwiKSkge1xyXG4gICAgICByb3cucHVzaChjZWxsLnJlcGxhY2UoL1xcciQvLCBcIlwiKSk7IGNlbGwgPSBcIlwiO1xyXG4gICAgICBpZiAoY2hhciA9PT0gXCJcXG5cIikgeyByb3dzLnB1c2gocm93KTsgcm93ID0gW107IH1cclxuICAgIH0gZWxzZSBjZWxsICs9IGNoYXI7XHJcbiAgfVxyXG4gIGlmIChjZWxsIHx8IHJvdy5sZW5ndGgpIHJvd3MucHVzaChbLi4ucm93LCBjZWxsXSk7XHJcbiAgcmV0dXJuIHJvd3M7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGRvd25sb2FkUmVwb3J0KHBhZ2UpIHtcclxuICBjb25zdCBtZW51ID0gcGFnZS5sb2NhdG9yKFwiI3NlYXJjaC13b3Jrc2hvcC12aWV3IC5yZXBvcnQtZXhwb3J0LWRyb3Bkb3duXCIpO1xyXG4gIGlmIChhd2FpdCBtZW51LmNvdW50KCkpIHtcclxuICAgIGNvbnN0IG9wZW4gPSBhd2FpdCBtZW51LmV2YWx1YXRlKChlbGVtZW50KSA9PiBlbGVtZW50Lmhhc0F0dHJpYnV0ZShcIm9wZW5cIikpO1xyXG4gICAgaWYgKCFvcGVuKSBhd2FpdCBtZW51LmxvY2F0b3IoXCI6c2NvcGUgPiBzdW1tYXJ5XCIpLmNsaWNrKCk7XHJcbiAgfVxyXG4gIGNvbnN0IHBlbmRpbmcgPSBwYWdlLndhaXRGb3JFdmVudChcImRvd25sb2FkXCIpO1xyXG4gIGF3YWl0IHBhZ2UubG9jYXRvcihcIiNzZWFyY2gtd29ya3Nob3AtdmlldyBbZGF0YS1leHBvcnQtc2VhcmNoLWNzdl1cIikuY2xpY2soKTtcclxuICBjb25zdCBkb3dubG9hZCA9IGF3YWl0IHBlbmRpbmc7XHJcbiAgY29uc3QgY3N2ID0gYXdhaXQgZnMucmVhZEZpbGUoYXdhaXQgZG93bmxvYWQucGF0aCgpLCBcInV0ZjhcIik7XHJcbiAgZXhwZWN0KGNzdi5zdGFydHNXaXRoKFwiXFx1RkVGRlwiKSkudG9CZSh0cnVlKTtcclxuICBjb25zdCByb3dzID0gcGFyc2VDc3YoY3N2KTtcclxuICBleHBlY3Qocm93c1swXSkudG9FcXVhbChbXCJTZWN0aW9uXCIsIFwiUm93XCIsIFwiRmllbGRcIiwgXCJWYWx1ZVwiXSk7XHJcbiAgZXhwZWN0KHJvd3MuZXZlcnkoKHJvdykgPT4gcm93Lmxlbmd0aCA9PT0gNCkpLnRvQmUodHJ1ZSk7XHJcbiAgcmV0dXJuIHsgcm93cywgZmlsZW5hbWU6IGRvd25sb2FkLnN1Z2dlc3RlZEZpbGVuYW1lKCkgfTtcclxufVxyXG5cclxudGVzdChcIkplbmtpbnMgZXZpZGVuY2UgcmV0YWlucyBleGFjdCBsYWIgbG9jYXRpb25zLCBzb3VyY2UgZXhjZXJwdHMsIGFuZCBQQVIgZGlhZ25vc3RpY3NcIiwgYXN5bmMgKHsgcGFnZSwgY29udGV4dCB9LCB0ZXN0SW5mbykgPT4ge1xyXG4gIGF3YWl0IGNvbnRleHQuZ3JhbnRQZXJtaXNzaW9ucyhbXCJjbGlwYm9hcmQtcmVhZFwiLCBcImNsaXBib2FyZC13cml0ZVwiXSk7XHJcbiAgY29uc3QgZXJyb3JzID0gW107XHJcbiAgcGFnZS5vbigncGFnZWVycm9yJywgZXJyb3IgPT4gZXJyb3JzLnB1c2goZXJyb3IubWVzc2FnZSkpO1xyXG4gIGF3YWl0IHBhZ2UuZ290bygnL3NlYXJjaC8/bGl2ZWxhYnNfaWQ9NDAyMScsIHsgd2FpdFVudGlsOiAnbmV0d29ya2lkbGUnIH0pO1xyXG4gIGNvbnN0IHJlcG9ydCA9IHBhZ2UubG9jYXRvcignW2RhdGEtcWEtcmVwb3J0LW92ZXJsYXldJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHJlcG9ydCkudG9CZVZpc2libGUoKTtcclxuICBjb25zdCBwYXIgPSByZXBvcnQubG9jYXRvcignLmF1dGhvci1maW5kaW5nLWdyb3VwJykuZmlsdGVyKHsgaGFzOiBwYWdlLmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnkgc3Ryb25nJywgeyBoYXNUZXh0OiAnU3RhbGUgUEFSIGxpbmsnIH0pIH0pO1xyXG4gIGF3YWl0IHBhci5sb2NhdG9yKCc6c2NvcGUgPiBzdW1tYXJ5JykuY2xpY2soKTtcclxuICBjb25zdCBtb2RlbCA9IHBhci5sb2NhdG9yKCcuYXV0aG9yLXRhcmdldCcpLmZpbHRlcih7IGhhczogcGFnZS5sb2NhdG9yKCc6c2NvcGUgPiBzdHJvbmcnLCB7IGhhc1RleHQ6ICdhbGwtTWluaUxNLUw2LXYyLm9ubngnIH0pIH0pO1xyXG4gIGF3YWl0IGV4cGVjdChtb2RlbCkudG9IYXZlQ291bnQoMSk7XHJcbiAgYXdhaXQgZXhwZWN0KG1vZGVsLmxvY2F0b3IoJy5hdXRob3Itc291cmNlLWxvY2F0aW9uJykpLnRvSGF2ZUNvdW50KDIpO1xyXG4gIGF3YWl0IGV4cGVjdChtb2RlbCkudG9Db250YWluVGV4dCgnTWFya2Rvd24gbGluZSAzMDgnKTtcclxuICBhd2FpdCBleHBlY3QobW9kZWwpLnRvQ29udGFpblRleHQoJ1Rhc2sgNjogRG93bmxvYWQgT05OWCBlbWJlZGRpbmcgbW9kZWxzJyk7XHJcbiAgYXdhaXQgZXhwZWN0KG1vZGVsLmdldEJ5Um9sZSgnbGluaycsIHsgbmFtZTogJ09wZW4gZXhhY3QgbGFiJyB9KS5maXJzdCgpKS50b0hhdmVBdHRyaWJ1dGUoJ2hyZWYnLCAvWz8mXWxhYj1kb3dubG9hZC8pO1xyXG4gIGF3YWl0IGV4cGVjdChtb2RlbC5nZXRCeVJvbGUoJ2xpbmsnLCB7IG5hbWU6ICdPcGVuIHNvdXJjZScgfSkpLnRvSGF2ZUF0dHJpYnV0ZSgnaHJlZicsIC9cXC9kb3dubG9hZFxcL2Rvd25sb2FkXFwubWQkLyk7XHJcbiAgYXdhaXQgbW9kZWwubG9jYXRvcignLmF1dGhvci10YXJnZXQtdGVjaG5pY2FsID4gc3VtbWFyeScpLmNsaWNrKCk7XHJcbiAgZm9yIChjb25zdCB2YWx1ZSBvZiBbJ0hUVFAgNDAxJywgJ2h1Z2dpbmdmYWNlLW1vZGVscycsICdvcmFjbGVwYXJ0bmVyc2FzJywgJ3VzLXBob2VuaXgtMScsICczNDE1ZmNlMWU2YzkyNTM1J10pIHtcclxuICAgIGF3YWl0IGV4cGVjdChtb2RlbCkudG9Db250YWluVGV4dCh2YWx1ZSk7XHJcbiAgfVxyXG4gIGNvbnN0IGNvcHkgPSBtb2RlbC5nZXRCeVJvbGUoJ2J1dHRvbicsIHsgbmFtZTogJ0NvcHkgbWFza2VkIFVSTCcsIGV4YWN0OiB0cnVlIH0pO1xyXG4gIGNvbnN0IG1hc2tlZCA9IGF3YWl0IGNvcHkuZ2V0QXR0cmlidXRlKCdkYXRhLWNvcHktdmFsdWUnKTtcclxuICBleHBlY3QobWFza2VkKS50b0NvbnRhaW4oJy9wLyoqKi9uLycpO1xyXG4gIGF3YWl0IGNvcHkuY2xpY2soKTtcclxuICBhd2FpdCBleHBlY3QucG9sbCgoKSA9PiBwYWdlLmV2YWx1YXRlKCgpID0+IG5hdmlnYXRvci5jbGlwYm9hcmQucmVhZFRleHQoKSkpLnRvQmUobWFza2VkKTtcclxuICBjb25zdCBzb3VyY2VDb3B5ID0gbW9kZWwuZ2V0QnlSb2xlKCdidXR0b24nLCB7IG5hbWU6ICdDb3B5IHNvdXJjZSB0ZXh0JywgZXhhY3Q6IHRydWUgfSk7XHJcbiAgYXdhaXQgc291cmNlQ29weS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdC5wb2xsKCgpID0+IHBhZ2UuZXZhbHVhdGUoKCkgPT4gbmF2aWdhdG9yLmNsaXBib2FyZC5yZWFkVGV4dCgpKSkudG9CZShhd2FpdCBzb3VyY2VDb3B5LmdldEF0dHJpYnV0ZSgnZGF0YS1jb3B5LXZhbHVlJykpO1xyXG4gIGF3YWl0IGV4cGVjdChwYXIubG9jYXRvcignLmF1dGhvci10YXJnZXQnKS5maWx0ZXIoeyBoYXM6IHBhZ2UubG9jYXRvcignOnNjb3BlID4gc3Ryb25nJywgeyBoYXNUZXh0OiAndGlueWJlcnQub25ueCcgfSkgfSkpLnRvQ29udGFpblRleHQoJ01hcmtkb3duIGxpbmUgMzExJyk7XHJcbiAgY29uc3QgdHlwbyA9IHJlcG9ydC5sb2NhdG9yKCcuYXV0aG9yLWZpbmRpbmctZ3JvdXAnKS5maWx0ZXIoeyBoYXM6IHBhZ2UubG9jYXRvcignOnNjb3BlID4gc3VtbWFyeSBzdHJvbmcnLCB7IGhhc1RleHQ6ICdQb3NzaWJsZSB0eXBvJyB9KSB9KTtcclxuICBhd2FpdCB0eXBvLmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gIGF3YWl0IGV4cGVjdCh0eXBvKS50b0NvbnRhaW5UZXh0KCdNYXJrZG93biBsaW5lIDg1Jyk7XHJcbiAgYXdhaXQgZXhwZWN0KHR5cG8ubG9jYXRvcignbWFyaycsIHsgaGFzVGV4dDogJ2Fsc293JyB9KSkudG9IYXZlQ291bnQoMSk7XHJcbiAgY29uc3QgeyByb3dzIH0gPSBhd2FpdCBkb3dubG9hZFJlcG9ydChwYWdlKTtcclxuICBleHBlY3Qocm93cy5zb21lKHJvdyA9PiByb3dbM10uaW5jbHVkZXMoJ01hcmtkb3duIGxpbmUgMzA4JykpKS50b0JlKHRydWUpO1xyXG4gIGV4cGVjdChyb3dzLnNvbWUocm93ID0+IHJvd1szXS5pbmNsdWRlcygnL2Rvd25sb2FkL2Rvd25sb2FkLm1kJykpKS50b0JlKHRydWUpO1xyXG4gIGV4cGVjdChyb3dzLnNvbWUocm93ID0+IHJvd1szXS5pbmNsdWRlcygnSFRUUCA0MDEnKSkpLnRvQmUodHJ1ZSk7XHJcbiAgZXhwZWN0KGF3YWl0IHJlcG9ydC5sb2NhdG9yKCdhW2hyZWYqPVwiL3AvXCJdJykuY291bnQoKSkudG9CZSgwKTtcclxuICBhd2FpdCBtb2RlbC5zY3JvbGxJbnRvVmlld0lmTmVlZGVkKCk7XHJcbiAgYXdhaXQgcGFnZS5zY3JlZW5zaG90KHsgcGF0aDogdGVzdEluZm8ub3V0cHV0UGF0aCgnamVua2lucy1ldmlkZW5jZS1kZXNrdG9wLnBuZycpIH0pO1xyXG4gIGF3YWl0IHBhZ2Uuc2V0Vmlld3BvcnRTaXplKHsgd2lkdGg6IDM5MCwgaGVpZ2h0OiA4NDQgfSk7XHJcbiAgYXdhaXQgbW9kZWwuc2Nyb2xsSW50b1ZpZXdJZk5lZWRlZCgpO1xyXG4gIGV4cGVjdChhd2FpdCBwYWdlLmV2YWx1YXRlKCgpID0+IGRvY3VtZW50LmRvY3VtZW50RWxlbWVudC5zY3JvbGxXaWR0aCA8PSBpbm5lcldpZHRoKSkudG9CZSh0cnVlKTtcclxuICBhd2FpdCBtb2RlbC5zY3JlZW5zaG90KHsgcGF0aDogdGVzdEluZm8ub3V0cHV0UGF0aCgnamVua2lucy1ldmlkZW5jZS1tb2JpbGUtZGV0YWlsLnBuZycpIH0pO1xyXG4gIGV4cGVjdChlcnJvcnMpLnRvRXF1YWwoW10pO1xyXG59KTtcclxuXHJcbnRlc3QoJ29wZW5pbmcgYW4gZXJyb3IgbGVhZHMgd2l0aCB0aGUgZXhhY3QgY29udGVudCBsb2NhdGlvbiBiZWZvcmUgZ2VuZXJpYyBRQSBkZXRhaWxzJywgYXN5bmMgKHtwYWdlfSwgdGVzdEluZm8pID0+IHtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy9zZWFyY2gvP2xpdmVsYWJzX2lkPTM1NzAnLCB7d2FpdFVudGlsOiduZXR3b3JraWRsZSd9KTtcclxuICBjb25zdCByZXBvcnQ9cGFnZS5sb2NhdG9yKCdbZGF0YS1xYS1yZXBvcnQtb3ZlcmxheV0nKTtcclxuICBjb25zdCBwYXI9cmVwb3J0LmxvY2F0b3IoJy5hdXRob3ItZmluZGluZy1ncm91cCcpLmZpbHRlcih7aGFzOnBhZ2UubG9jYXRvcignOnNjb3BlID4gc3VtbWFyeSBzdHJvbmcnLHtoYXNUZXh0OidTdGFsZSBQQVIgbGluayd9KX0pO1xyXG4gIGF3YWl0IHBhci5sb2NhdG9yKCc6c2NvcGUgPiBzdW1tYXJ5JykuY2xpY2soKTtcclxuICBjb25zdCBjaGVjaz1wYXIubG9jYXRvcignLmF1dGhvci1jaGVjaycpLmZpcnN0KCk7XHJcbiAgY29uc3QgcHJpbWFyeT1jaGVjay5sb2NhdG9yKCcuYXV0aG9yLWZpcnN0LWNoZWNrJykuZmlyc3QoKTtcclxuICBhd2FpdCBleHBlY3QocHJpbWFyeSkudG9CZVZpc2libGUoKTtcclxuICBhd2FpdCBleHBlY3QocHJpbWFyeSkudG9Db250YWluVGV4dCgnQ2hlY2sgaGVyZSBmaXJzdCcpO1xyXG4gIGF3YWl0IGV4cGVjdChwcmltYXJ5KS50b0NvbnRhaW5UZXh0KCdMYWIgMjogTG9hZCBKU09OIHR3ZWV0cycpO1xyXG4gIGF3YWl0IGV4cGVjdChwcmltYXJ5LmxvY2F0b3IoJzpzY29wZSA+IHN0cm9uZycpKS50b0hhdmVUZXh0KCdMYWIgMjogTG9hZCBKU09OIHR3ZWV0cycpO1xyXG4gIGF3YWl0IGV4cGVjdChwcmltYXJ5KS50b0NvbnRhaW5UZXh0KCdUYXNrIDE6IFVwbG9hZCBKU09OIHR3ZWV0cyBpbnRvIE9iamVjdCBTdG9yYWdlJyk7XHJcbiAgYXdhaXQgZXhwZWN0KHByaW1hcnkpLnRvQ29udGFpblRleHQoJ01hcmtkb3duIGxpbmUgMjknKTtcclxuICBhd2FpdCBleHBlY3QocHJpbWFyeS5sb2NhdG9yKCdtYXJrJykpLnRvSGF2ZVRleHQoJ2xhYmZpbGVzL0pTT05fRnVsbF90d2VldHMuanNvbm4nKTtcclxuICBhd2FpdCBleHBlY3QocHJpbWFyeS5nZXRCeVJvbGUoJ2xpbmsnLHtuYW1lOidPcGVuIGV4YWN0IGxhYid9KSkudG9IYXZlQXR0cmlidXRlKCdocmVmJywvWz8mXWxhYj1qc29uLyk7XHJcbiAgYXdhaXQgZXhwZWN0KHByaW1hcnkuZ2V0QnlSb2xlKCdsaW5rJyx7bmFtZTonT3BlbiBzb3VyY2UnfSkpLnRvSGF2ZUF0dHJpYnV0ZSgnaHJlZicsL1xcL2pzb25cXC9qc29uXFwubWQkLyk7XHJcbiAgZXhwZWN0KGF3YWl0IGNoZWNrLmV2YWx1YXRlKGVsPT5lbC5maXJzdEVsZW1lbnRDaGlsZC5tYXRjaGVzKCcuYXV0aG9yLXRhcmdldCcpKSkudG9CZSh0cnVlKTtcclxuICBmb3IgKGNvbnN0IHNlbGVjdG9yIG9mIFsnLmF1dGhvci1jaGVjay1ndWlkYW5jZScsJy5hdXRob3ItY2hlY2stbWV0YWRhdGEnLCcuYXV0aG9yLXRhcmdldC10ZWNobmljYWwnLCcuYXV0aG9yLW90aGVyLWxvY2F0aW9ucyddKSB7XHJcbiAgICBhd2FpdCBleHBlY3QoY2hlY2subG9jYXRvcihzZWxlY3RvcikpLm5vdC50b0hhdmVBdHRyaWJ1dGUoJ29wZW4nLCcnKTtcclxuICB9XHJcbiAgY29uc3QgYWx0ZXJuYXRlPWNoZWNrLmxvY2F0b3IoJy5hdXRob3Itb3RoZXItbG9jYXRpb25zJyk7XHJcbiAgYXdhaXQgYWx0ZXJuYXRlLmxvY2F0b3IoJ3N1bW1hcnknKS5mb2N1cygpO1xyXG4gIGF3YWl0IHBhZ2Uua2V5Ym9hcmQucHJlc3MoJ0VudGVyJyk7XHJcbiAgYXdhaXQgZXhwZWN0KGFsdGVybmF0ZS5sb2NhdG9yKCcuYXV0aG9yLXNvdXJjZS1sb2NhdGlvbicpKS50b0JlVmlzaWJsZSgpO1xyXG4gIGF3YWl0IGV4cGVjdChhbHRlcm5hdGUpLnRvQ29udGFpblRleHQoJ1JlbmRlcmVkIGxhYicpO1xyXG4gIGF3YWl0IGFsdGVybmF0ZS5sb2NhdG9yKCdzdW1tYXJ5JykuY2xpY2soKTtcclxuICBjb25zdCB7cm93c309YXdhaXQgZG93bmxvYWRSZXBvcnQocGFnZSk7XHJcbiAgZXhwZWN0KHJvd3Muc29tZShyb3c9PnJvd1szXS5pbmNsdWRlcygnTWFya2Rvd24gbGluZSAyOScpKSkudG9CZSh0cnVlKTtcclxuICBleHBlY3Qocm93cy5zb21lKHJvdz0+cm93WzNdLmluY2x1ZGVzKCdSZW5kZXJlZCBsYWInKSkpLnRvQmUodHJ1ZSk7XHJcbiAgZXhwZWN0KHJvd3Muc29tZShyb3c9PnJvd1syXT09PSdTdWdnZXN0ZWQgYWN0aW9uJykpLnRvQmUodHJ1ZSk7XHJcbiAgYXdhaXQgcGFyLmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5zY3JvbGxJbnRvVmlld0lmTmVlZGVkKCk7XHJcbiAgYXdhaXQgcGFnZS5zY3JlZW5zaG90KHtwYXRoOnRlc3RJbmZvLm91dHB1dFBhdGgoJ2plbmtpbnMtbG9jYXRpb24tZmlyc3QtZGVza3RvcC5wbmcnKX0pO1xyXG4gIGF3YWl0IHBhZ2Uuc2V0Vmlld3BvcnRTaXplKHt3aWR0aDozOTAsaGVpZ2h0Ojg0NH0pO1xyXG4gIGF3YWl0IHByaW1hcnkuc2Nyb2xsSW50b1ZpZXdJZk5lZWRlZCgpO1xyXG4gIGV4cGVjdChhd2FpdCBwYWdlLmV2YWx1YXRlKCgpPT5kb2N1bWVudC5kb2N1bWVudEVsZW1lbnQuc2Nyb2xsV2lkdGg8PWlubmVyV2lkdGgpKS50b0JlKHRydWUpO1xyXG4gIGF3YWl0IHByaW1hcnkuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKCdqZW5raW5zLWxvY2F0aW9uLWZpcnN0LW1vYmlsZS5wbmcnKX0pO1xyXG59KTtcclxuXHJcbnRlc3QoJ3JlY29yZCBkZXRhaWxzIHByaW9yaXRpemUgb3duZXJzaGlwIGFuZCBrZWVwIGVycm9ycyBhbmQgc2NvcmUgdGFibGVzIGNvbXBhY3QnLCBhc3luYyAoe3BhZ2V9LCB0ZXN0SW5mbykgPT4ge1xyXG4gIGZvciAoY29uc3Qgd2lkdGggb2YgWzE0NDAsMzkwXSkge1xyXG4gICAgYXdhaXQgcGFnZS5zZXRWaWV3cG9ydFNpemUoe3dpZHRoLGhlaWdodDoxMDAwfSk7XHJcbiAgICBhd2FpdCBwYWdlLmdvdG8oJy9zZWFyY2gvP2xpdmVsYWJzX2lkPTM1NzAnLHt3YWl0VW50aWw6J25ldHdvcmtpZGxlJ30pO1xyXG4gICAgY29uc3Qgdmlldz1wYWdlLmxvY2F0b3IoJyNzZWFyY2gtd29ya3Nob3AtdmlldycpO1xyXG4gICAgY29uc3Qgb3ZlcnZpZXc9dmlldy5sb2NhdG9yKCcuc2VhcmNoLW92ZXJ2aWV3LXBhbmVsJyk7XHJcbiAgICBhd2FpdCBleHBlY3Qob3ZlcnZpZXcuZ2V0QnlSb2xlKCdoZWFkaW5nJyx7bmFtZTonT3duZXJzaGlwLCBwdWJsaXNoaW5nICYgcGVyZm9ybWFuY2UnfSkpLnRvQmVWaXNpYmxlKCk7XHJcbiAgICBhd2FpdCBleHBlY3Qob3ZlcnZpZXcubG9jYXRvcignW2RhdGEtc3VtbWFyeS1rZXk9XCJvd25lclwiXSBkZCcpKS50b0NvbnRhaW5UZXh0KCdqYXZpZXIueC5kZS5sYS50b3JyZUBvcmFjbGUuY29tJyk7XHJcbiAgICBhd2FpdCBleHBlY3Qob3ZlcnZpZXcubG9jYXRvcignW2RhdGEtc3VtbWFyeS1rZXk9XCJwdWJsaXNoaW5nXCJdIGRkJykpLnRvQ29udGFpblRleHQoJ1B1Ymxpc2hlZCDCtyBQdWJsaWMnKTtcclxuICAgIGNvbnN0IHJlcG9ydD12aWV3LmxvY2F0b3IoJ1tkYXRhLXFhLXJlcG9ydC1vdmVybGF5XScpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHJlcG9ydCkudG9Db250YWluVGV4dCgnMTUgT2N0IDIwMjYnKTtcclxuICAgIGNvbnN0IGxvYWRpbmc9cmVwb3J0LmxvY2F0b3IoJy5hdXRob3ItZmluZGluZy1ncm91cCcpLmZpbHRlcih7aGFzOnBhZ2UubG9jYXRvcignOnNjb3BlID4gc3VtbWFyeSBzdHJvbmcnLHtoYXNUZXh0OidGdWxsIGluc3RydWN0aW9ucyBub3QgbG9hZGluZyd9KX0pO1xyXG4gICAgYXdhaXQgZXhwZWN0KGxvYWRpbmcubG9jYXRvcignOnNjb3BlID4gc3VtbWFyeScpKS50b0NvbnRhaW5UZXh0KCcyIGNoZWNrcyDCtyA2IG9jY3VycmVuY2VzJyk7XHJcbiAgICBhd2FpdCBsb2FkaW5nLmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gICAgYXdhaXQgZXhwZWN0KGxvYWRpbmcubG9jYXRvcignLmF1dGhvci1jaGVjay1mYWN0cycpKS50b0hhdmVDb3VudCgyKTtcclxuICAgIGF3YWl0IGV4cGVjdChsb2FkaW5nKS5ub3QudG9Db250YWluVGV4dCgnU3RlcHMgd2VyZSBub3Qgc3VwcGxpZWQnKTtcclxuICAgIGF3YWl0IGV4cGVjdChsb2FkaW5nKS5ub3QudG9Db250YWluVGV4dCgnTm8gc3VnZ2VzdGVkIGNoYW5nZSB3YXMgc3VwcGxpZWQnKTtcclxuICAgIGZvciAoY29uc3QgY2hlY2sgb2YgYXdhaXQgbG9hZGluZy5sb2NhdG9yKCcuYXV0aG9yLWNoZWNrJykuYWxsKCkpIGV4cGVjdCgoYXdhaXQgY2hlY2suYm91bmRpbmdCb3goKSkuaGVpZ2h0KS50b0JlTGVzc1RoYW4oMjIwKTtcclxuICAgIGNvbnN0IHNjb3JlPXZpZXcubG9jYXRvcignLnNlYXJjaC1zY29yZS1wYW5lbCcpO1xyXG4gICAgYXdhaXQgc2NvcmUubG9jYXRvcignOnNjb3BlID4gc3VtbWFyeScpLmNsaWNrKCk7XHJcbiAgICBhd2FpdCBleHBlY3Qoc2NvcmUubG9jYXRvcignLnNjb3JlLXN1bW1hcnknKSkudG9Db250YWluVGV4dCgnRmluYWwgNDUuNzMnKTtcclxuICAgIGF3YWl0IGV4cGVjdChzY29yZSkubm90LnRvQ29udGFpblRleHQoJ1JlY29yZGVkIGFjdGl2aXR5IG9ubHknKTtcclxuICAgIGF3YWl0IGV4cGVjdChzY29yZSkubm90LnRvQ29udGFpblRleHQoJ1JldGlyZW1lbnQgcmVhZGluZXNzJyk7XHJcbiAgICBhd2FpdCBleHBlY3Qoc2NvcmUpLm5vdC50b0NvbnRhaW5UZXh0KCdTaGFyZWQtdGl0bGUgZGVtYW5kJyk7XHJcbiAgICBjb25zdCB0YWJsZT1zY29yZS5sb2NhdG9yKCd0YWJsZScpO1xyXG4gICAgYXdhaXQgZXhwZWN0KHRhYmxlLmxvY2F0b3IoJ3RoZWFkIHRoJykpLnRvSGF2ZUNvdW50KDQpO1xyXG4gICAgZXhwZWN0KChhd2FpdCB0YWJsZS5ib3VuZGluZ0JveCgpKS5oZWlnaHQpLnRvQmVMZXNzVGhhbih3aWR0aD43MDA/MjQwOjMyMCk7XHJcbiAgICBleHBlY3QoKGF3YWl0IHRhYmxlLmxvY2F0b3IoJ3RoZWFkIHRoJykubGFzdCgpLmJvdW5kaW5nQm94KCkpLndpZHRoKS50b0JlR3JlYXRlclRoYW4oNTApO1xyXG4gICAgZXhwZWN0KGF3YWl0IHRhYmxlLmxvY2F0b3IoJ3RoLCB0ZCcpLmV2YWx1YXRlQWxsKGNlbGxzPT5jZWxscy5ldmVyeShjZWxsPT5jZWxsLnNjcm9sbFdpZHRoPD1jZWxsLmNsaWVudFdpZHRoKzEpKSkudG9CZSh0cnVlKTtcclxuICAgIGV4cGVjdChhd2FpdCBwYWdlLmV2YWx1YXRlKCgpPT5kb2N1bWVudC5kb2N1bWVudEVsZW1lbnQuc2Nyb2xsV2lkdGg8PWlubmVyV2lkdGgpKS50b0JlKHRydWUpO1xyXG4gICAgY29uc3Qge3Jvd3N9PWF3YWl0IGRvd25sb2FkUmVwb3J0KHBhZ2UpO1xyXG4gICAgZXhwZWN0KHJvd3MpLnRvQ29udGFpbkVxdWFsKFsnU2NvcmUgYW5kIGV2aWRlbmNlJywnMScsJ0FubnVhbCBkZW1hbmQgLyBGaW5hbCB3ZWlnaHQnLCczMy43NSUnXSk7XHJcbiAgICBleHBlY3Qocm93cy5zb21lKHJvdz0+cm93WzJdPT09J1JlcG9ydCBkYXRlJyYmcm93WzNdPT09JzE1IE9jdCAyMDI2JykpLnRvQmUodHJ1ZSk7XHJcbiAgICBhd2FpdCB0YWJsZS5zY3JlZW5zaG90KHtwYXRoOnRlc3RJbmZvLm91dHB1dFBhdGgoYGNvbXBhY3QtcmVjb3JkLXNjb3JlLSR7d2lkdGh9LnBuZ2ApfSk7XHJcbiAgICBhd2FpdCB2aWV3LmxvY2F0b3IoJ2gyJykuY2xpY2soKTtcclxuICAgIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7cGF0aDp0ZXN0SW5mby5vdXRwdXRQYXRoKGBjb21wYWN0LXJlY29yZC1wYWdlLSR7d2lkdGh9LnBuZ2ApLGZ1bGxQYWdlOnRydWV9KTtcclxuICB9XHJcbn0pO1xyXG5cclxudGVzdChcInB1YmxpYyB3b3Jrc2hvcCBhbmQgc3ByaW50IGRldGFpbHMgY29weSBhbmQgZXhwb3J0IHRoZWlyIGRpc3BsYXllZCBjb250ZW50XCIsIGFzeW5jICh7IHBhZ2UsIGNvbnRleHQsIHJlcXVlc3QgfSwgdGVzdEluZm8pID0+IHtcclxuICBhd2FpdCBjb250ZXh0LmdyYW50UGVybWlzc2lvbnMoW1wiY2xpcGJvYXJkLXJlYWRcIiwgXCJjbGlwYm9hcmQtd3JpdGVcIl0pO1xyXG4gIGNvbnN0IHsgcmVjb3JkcyB9ID0gYXdhaXQgKGF3YWl0IHJlcXVlc3QuZ2V0KFwiL2ludmVudG9yeS9kYXRhL3B1YmxpY19wb3J0Zm9saW9faW52ZW50b3J5Lmpzb25cIikpLmpzb24oKTtcclxuICBjb25zdCBzYW1wbGVzID0gW1xyXG4gICAgcmVjb3Jkcy5maW5kKChyZWNvcmQpID0+IHJlY29yZC50eXBlID09PSBcIldvcmtzaG9wXCIgJiYgcmVjb3JkLmZhbWlseT8udG90YWwgPiAxICYmIHJlY29yZC5saXZlbGFic0lkKSxcclxuICAgIHJlY29yZHMuZmluZCgocmVjb3JkKSA9PiByZWNvcmQudHlwZSA9PT0gXCJTcHJpbnRcIiAmJiByZWNvcmQubGl2ZWxhYnNJZClcclxuICBdO1xyXG4gIGNvbnN0IGVycm9ycyA9IFtdO1xyXG4gIHBhZ2Uub24oXCJwYWdlZXJyb3JcIiwgKGVycm9yKSA9PiBlcnJvcnMucHVzaChlcnJvci5tZXNzYWdlKSk7XHJcbiAgZm9yIChjb25zdCByZWNvcmQgb2Ygc2FtcGxlcykge1xyXG4gICAgY29uc3QgcGFyYW1zID0gbmV3IFVSTFNlYXJjaFBhcmFtcyhyZWNvcmQubGl2ZWxhYnNJZCA/IHsgbGl2ZWxhYnNfaWQ6IHJlY29yZC5saXZlbGFic0lkIH0gOiB7IHdtc19pZDogcmVjb3JkLndtc0lkIH0pO1xyXG4gICAgYXdhaXQgcGFnZS5nb3RvKGAvc2VhcmNoLz8ke3BhcmFtc31gLCB7IHdhaXRVbnRpbDogXCJuZXR3b3JraWRsZVwiIH0pO1xyXG4gICAgY29uc3QgdmlldyA9IHBhZ2UubG9jYXRvcihcIiNzZWFyY2gtd29ya3Nob3Atdmlld1wiKTtcclxuICAgIGF3YWl0IGV4cGVjdCh2aWV3KS50b0JlVmlzaWJsZSgpO1xyXG4gICAgY29uc3QgYWN0aW9ucyA9IHZpZXcubG9jYXRvcihcIi5zZWFyY2gtdmlldy1hY3Rpb25zID4gYnV0dG9uXCIpO1xyXG4gICAgYXdhaXQgZXhwZWN0KGFjdGlvbnMpLnRvSGF2ZVRleHQoW1wiQ29weSBsaW5rXCJdKTtcclxuICAgIGF3YWl0IGV4cGVjdCh2aWV3LmxvY2F0b3IoJy5zZWFyY2gtdmlldy1hY3Rpb25zIFtkYXRhLWJhY2stZGFzaGJvYXJkXScpKS50b0hhdmVDb3VudCgwKTtcclxuICAgIGF3YWl0IGV4cGVjdCh2aWV3LmxvY2F0b3IoXCIuc2VhcmNoLXZpZXctaGVhZGVyIFtkYXRhLWNvcHktdmFsdWVdXCIpKS50b0hhdmVDb3VudCgwKTtcclxuICAgIGNvbnN0IGxhdGVzdCA9IHZpZXcubG9jYXRvcignLnNlYXJjaC1yZXN1bHQtY2FyZFtkYXRhLXN1bW1hcnkta2V5PVwiZ2l0aHViXCJdJyk7XHJcbiAgICBjb25zdCBsYXRlc3RCdXR0b24gPSBsYXRlc3QuZ2V0QnlSb2xlKFwiYnV0dG9uXCIsIHsgbmFtZTogXCJDb3B5IExhc3Qgd29ya3Nob3AgZmlsZSB1cGRhdGVcIiwgZXhhY3Q6IHRydWUgfSk7XHJcbiAgICBhd2FpdCBleHBlY3QobGF0ZXN0QnV0dG9uKS50b0hhdmVDU1MoXCJvcGFjaXR5XCIsIFwiMFwiKTtcclxuICAgIGF3YWl0IGxhdGVzdC5sb2NhdG9yKCdkZCcpLmhvdmVyKCk7XHJcbiAgICBhd2FpdCBleHBlY3QobGF0ZXN0QnV0dG9uKS50b0hhdmVDU1MoXCJvcGFjaXR5XCIsIFwiMVwiKTtcclxuICAgIGNvbnN0IGV4cGVjdGVkTGF0ZXN0ID0gYXdhaXQgbGF0ZXN0QnV0dG9uLmdldEF0dHJpYnV0ZShcImRhdGEtY29weS12YWx1ZVwiKTtcclxuICAgIGF3YWl0IGxhdGVzdEJ1dHRvbi5jbGljaygpO1xyXG4gICAgYXdhaXQgZXhwZWN0LnBvbGwoKCkgPT4gcGFnZS5ldmFsdWF0ZSgoKSA9PiBuYXZpZ2F0b3IuY2xpcGJvYXJkLnJlYWRUZXh0KCkpKS50b0JlKGV4cGVjdGVkTGF0ZXN0KTtcclxuXHJcbiAgICBjb25zdCBnb3Zlcm5hbmNlID0gdmlldy5sb2NhdG9yKCcuc2VhcmNoLW92ZXJ2aWV3LXBhbmVsJyk7XHJcbiAgICBmb3IgKGNvbnN0IGZpZWxkIG9mIGF3YWl0IGdvdmVybmFuY2UubG9jYXRvcihcImRkXCIpLmFsbCgpKSB7XHJcbiAgICAgIGNvbnN0IGJ1dHRvbiA9IGZpZWxkLmdldEJ5Um9sZShcImJ1dHRvblwiKTtcclxuICAgICAgYXdhaXQgZmllbGQuaG92ZXIoKTtcclxuICAgICAgYXdhaXQgZXhwZWN0KGJ1dHRvbikudG9IYXZlQ1NTKFwib3BhY2l0eVwiLCBcIjFcIik7XHJcbiAgICAgIGNvbnN0IHZhbHVlID0gYXdhaXQgYnV0dG9uLmdldEF0dHJpYnV0ZShcImRhdGEtY29weS12YWx1ZVwiKTtcclxuICAgICAgYXdhaXQgYnV0dG9uLmNsaWNrKCk7XHJcbiAgICAgIGF3YWl0IGV4cGVjdC5wb2xsKCgpID0+IHBhZ2UuZXZhbHVhdGUoKCkgPT4gbmF2aWdhdG9yLmNsaXBib2FyZC5yZWFkVGV4dCgpKSkudG9CZSh2YWx1ZSk7XHJcbiAgICB9XHJcbiAgICBjb25zdCB7IHJvd3MsIGZpbGVuYW1lIH0gPSBhd2FpdCBkb3dubG9hZFJlcG9ydChwYWdlKTtcclxuICAgIGV4cGVjdChmaWxlbmFtZSkudG9NYXRjaCgvLXJlcG9ydFxcLmNzdiQvKTtcclxuICAgIGV4cGVjdChyb3dzKS50b0NvbnRhaW5FcXVhbChbXCJQYWdlIE92ZXJ2aWV3XCIsIFwiTi9BXCIsIFwiVGl0bGVcIiwgcmVjb3JkLnRpdGxlXSk7XHJcbiAgICBleHBlY3Qocm93cykudG9Db250YWluRXF1YWwoW1wiU3VtbWFyeVwiLCBcIk4vQVwiLCBcIkxhc3Qgd29ya3Nob3AgZmlsZSB1cGRhdGVcIiwgZXhwZWN0ZWRMYXRlc3RdKTtcclxuICAgIGV4cGVjdChyb3dzLnNvbWUocm93ID0+IHJvd1swXSA9PT0gJ1NvdXJjZSBkZXRhaWxzJykpLnRvQmUodHJ1ZSk7XHJcbiAgICBleHBlY3Qocm93cy5zb21lKHJvdyA9PiByb3dbMF0gPT09ICdTY29yZSBhbmQgZXZpZGVuY2UnICYmIHJvd1syXS5pbmNsdWRlcygnQmFzZWxpbmUgd2VpZ2h0JykpKS50b0JlKHRydWUpO1xyXG4gICAgY29uc3QgZGlzcGxheWVkID0gYXdhaXQgdmlldy5sb2NhdG9yKCdbZGF0YS1jb3B5LXZhbHVlXScpLmV2YWx1YXRlQWxsKGJ1dHRvbnM9PmJ1dHRvbnMubWFwKGJ1dHRvbj0+YnV0dG9uLmRhdGFzZXQuY29weVZhbHVlKSk7XHJcbiAgICBmb3IgKGNvbnN0IHZhbHVlIG9mIGRpc3BsYXllZCkgZXhwZWN0KHJvd3Muc29tZShyb3cgPT4gcm93WzNdID09PSB2YWx1ZSB8fCByb3dbM10gPT09IGAnJHt2YWx1ZX1gKSkudG9CZSh0cnVlKTtcclxuICB9XHJcbiAgZXhwZWN0KGVycm9ycykudG9FcXVhbChbXSk7XHJcbn0pO1xyXG5cclxudGVzdChcIldNUy1yZXBvcnRlZCBvd25lcnNoaXAgaXMgcHJlc2VydmVkIHNlcGFyYXRlbHkgZnJvbSBzdXBwb3J0IGNvbnRhY3RzXCIsIGFzeW5jICh7IHBhZ2UsIHJlcXVlc3QgfSkgPT4ge1xyXG4gIGNvbnN0IHsgcmVjb3JkcyB9ID0gYXdhaXQgKGF3YWl0IHJlcXVlc3QuZ2V0KFwiL2ludmVudG9yeS9kYXRhL3B1YmxpY19wb3J0Zm9saW9faW52ZW50b3J5Lmpzb25cIikpLmpzb24oKTtcclxuICBjb25zdCByZWNvcmQgPSByZWNvcmRzLmZpbmQoKGl0ZW0pID0+IGl0ZW0ubGl2ZWxhYnNJZCA9PT0gXCI0MDc0XCIpO1xyXG4gIGV4cGVjdChyZWNvcmQub3duZXIpLnRvQmUoXCJ2YXNpbGUtbHVjaWFuLmJyaW56ZWlAb3JhY2xlLmNvbVwiKTtcclxuICBleHBlY3QocmVjb3JkLm93bmVyc2hpcCkudG9CZVVuZGVmaW5lZCgpO1xyXG4gIGF3YWl0IHBhZ2UuZ290byhcIi9zZWFyY2gvP2xpdmVsYWJzX2lkPTQwNzQmd21zX2lkPTExNzYzXCIsIHsgd2FpdFVudGlsOiBcIm5ldHdvcmtpZGxlXCIgfSk7XHJcbiAgY29uc3QgdmlldyA9IHBhZ2UubG9jYXRvcihcIiNzZWFyY2gtd29ya3Nob3Atdmlld1wiKTtcclxuICBhd2FpdCBleHBlY3QodmlldykudG9CZVZpc2libGUoKTtcclxuICBjb25zdCBvdmVydmlldyA9IHZpZXcubG9jYXRvcignLnNlYXJjaC1vdmVydmlldy1wYW5lbCcpO1xyXG4gIGF3YWl0IGV4cGVjdChvdmVydmlldy5sb2NhdG9yKCdbZGF0YS1zdW1tYXJ5LWtleT1cIm93bmVyXCJdIGRkJykpLnRvQ29udGFpblRleHQoXCJ2YXNpbGUtbHVjaWFuLmJyaW56ZWlAb3JhY2xlLmNvbVwiKTtcclxuICBhd2FpdCBleHBlY3Qodmlldy5sb2NhdG9yKFwiLnNlYXJjaC12aWV3LXN1YnRpdGxlXCIpKS5ub3QudG9Db250YWluVGV4dChcIk93bmVyc2hpcCBuZWVkcyByZXZpZXdcIik7XHJcbiAgY29uc3QgY29weSA9IG92ZXJ2aWV3LmxvY2F0b3IoJ1tkYXRhLXN1bW1hcnkta2V5PVwib3duZXJcIl0gYnV0dG9uW2RhdGEtY29weS12YWx1ZV0nKTtcclxuICBhd2FpdCBleHBlY3QoY29weSkudG9IYXZlQXR0cmlidXRlKFwiZGF0YS1jb3B5LXZhbHVlXCIsIFwidmFzaWxlLWx1Y2lhbi5icmluemVpQG9yYWNsZS5jb21cIik7XHJcbiAgYXdhaXQgZXhwZWN0KGNvcHkpLnRvSGF2ZUNTUyhcIm9wYWNpdHlcIiwgXCIwXCIpO1xyXG4gIGF3YWl0IGNvcHkuZm9jdXMoKTtcclxuICBhd2FpdCBleHBlY3QoY29weSkudG9IYXZlQ1NTKFwib3BhY2l0eVwiLCBcIjFcIik7XHJcbiAgY29uc3QgeyByb3dzIH0gPSBhd2FpdCBkb3dubG9hZFJlcG9ydChwYWdlKTtcclxuICBleHBlY3Qocm93cykudG9Db250YWluRXF1YWwoW1wiU3VtbWFyeVwiLCBcIk4vQVwiLCBcIk93bmVyIC8gYXV0aG9yXCIsIFwidmFzaWxlLWx1Y2lhbi5icmluemVpQG9yYWNsZS5jb21cIl0pO1xyXG4gIGV4cGVjdChyb3dzLnNvbWUoKHJvdykgPT4gcm93WzJdID09PSBcIldNUyBSZXBvcnRlZCBPd25lciBFbWFpbCAoZGlzcHV0ZWQpXCIpKS50b0JlKGZhbHNlKTtcclxuICBleHBlY3Qocm93cykudG9Db250YWluRXF1YWwoW1wiU291cmNlIGRldGFpbHNcIiwgXCJOL0FcIiwgXCJTdXBwb3J0IENvbnRhY3QgRW1haWxcIiwgXCJtYXJjby5hbnRvbmlvLmx1Y2hpYW5Ab3JhY2xlLmNvbVwiXSk7XHJcbn0pO1xyXG5cclxudGVzdChcIkNTViBwcmVzZXJ2ZXMgZmlsZSBkZXRhaWwsIFVuaWNvZGUsIHF1b3RlcywgbmV3bGluZXMsIGFuZCBzYWZlIHNwcmVhZHNoZWV0IHRleHRcIiwgYXN5bmMgKHsgcGFnZSB9LCB0ZXN0SW5mbykgPT4ge1xyXG4gIGF3YWl0IHBhZ2UuZ290byhcIi9zZWFyY2gvP2xpdmVsYWJzX2lkPTU5OFwiLCB7IHdhaXRVbnRpbDogXCJuZXR3b3JraWRsZVwiIH0pO1xyXG4gIGF3YWl0IGV4cGVjdChwYWdlLmxvY2F0b3IoXCIjc2VhcmNoLXdvcmtzaG9wLXZpZXdcIikpLnRvQmVWaXNpYmxlKCk7XHJcbiAgYXdhaXQgcGFnZS5ldmFsdWF0ZSgoKSA9PiB7XHJcbiAgICAvLyBFeGVyY2lzZSB0aGUgZXhwb3J0ZXIgd2l0aCBob3N0aWxlLWxvb2tpbmcgdGV4dCBhcyBpbmVydCBkaXNwbGF5ZWQgdmFsdWVzLlxyXG4gICAgY29uc3Qgc2VjdGlvbiA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3NlY3Rpb24nKTsgc2VjdGlvbi5jbGFzc05hbWU9J3NlYXJjaC1kZXRhaWwtcGFuZWwnO1xyXG4gICAgY29uc3QgaGVhZGluZz1kb2N1bWVudC5jcmVhdGVFbGVtZW50KCdoMycpO2hlYWRpbmcudGV4dENvbnRlbnQ9J0NTViBmaXh0dXJlJztzZWN0aW9uLmFwcGVuZChoZWFkaW5nKTtcclxuICAgIGNvbnN0IHRhYmxlPWRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3RhYmxlJyksIGJvZHk9ZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgndGJvZHknKTt0YWJsZS5jbGFzc05hbWU9J3NlYXJjaC1kZXRhaWwtdGFibGUnO3RhYmxlLmFwcGVuZChib2R5KTtzZWN0aW9uLmFwcGVuZCh0YWJsZSk7XHJcbiAgICBmb3IgKGNvbnN0IFtrZXksIHZhbHVlXSBvZiBbXHJcbiAgICAgIFsnVW5pY29kZSBhbmQgcXVvdGVzJywgJ0NTViBmaXh0dXJlOiBcInF1b3RlZFwiLCBjYWbDqVxcblNlY29uZCBsaW5lJ10sXHJcbiAgICAgIFsnRm9ybXVsYScsICc9SFlQRVJMSU5LKFwiaHR0cHM6Ly9leGFtcGxlLmludmFsaWRcIiknXSxcclxuICAgICAgWydGaWxlJywgJ0ludHJvLCBcImZpcnN0XCIubWRcXG5sYWJzL2NhZsOpL2ludHJvLm1kJ11cclxuICAgIF0pIHtcclxuICAgICAgY29uc3Qgcm93PWRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3RyJyksbGFiZWw9ZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgndGgnKSxjZWxsPWRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3RkJyk7bGFiZWwudGV4dENvbnRlbnQ9a2V5O2NlbGwudGV4dENvbnRlbnQ9dmFsdWU7cm93LmFwcGVuZChsYWJlbCxjZWxsKTtib2R5LmFwcGVuZChyb3cpO1xyXG4gICAgfVxyXG4gICAgZG9jdW1lbnQucXVlcnlTZWxlY3RvcignI3NlYXJjaC13b3Jrc2hvcC12aWV3JykuYXBwZW5kKHNlY3Rpb24pO1xyXG4gIH0pO1xyXG4gIGNvbnN0IHsgcm93cyB9ID0gYXdhaXQgZG93bmxvYWRSZXBvcnQocGFnZSk7XHJcbiAgZXhwZWN0KHJvd3MpLnRvQ29udGFpbkVxdWFsKFsnQ1NWIGZpeHR1cmUnLCdOL0EnLCdVbmljb2RlIGFuZCBxdW90ZXMnLCdDU1YgZml4dHVyZTogXCJxdW90ZWRcIiwgY2Fmw6lcXG5TZWNvbmQgbGluZSddKTtcclxuICBleHBlY3Qocm93cykudG9Db250YWluRXF1YWwoWydDU1YgZml4dHVyZScsJ04vQScsJ0Zvcm11bGEnLFwiJz1IWVBFUkxJTksoXFxcImh0dHBzOi8vZXhhbXBsZS5pbnZhbGlkXFxcIilcIl0pO1xyXG4gIGV4cGVjdChyb3dzKS50b0NvbnRhaW5FcXVhbChbJ0NTViBmaXh0dXJlJywnTi9BJywnRmlsZScsJ0ludHJvLCBcImZpcnN0XCIubWRcXG5sYWJzL2NhZsOpL2ludHJvLm1kJ10pO1xyXG4gIGV4cGVjdChyb3dzLnNvbWUoKHJvdykgPT4gcm93LnNvbWUoKHZhbHVlKSA9PiB2YWx1ZSA9PT0gXCJDb3B5XCIgfHwgdmFsdWUgPT09IFwiQ29waWVkXCIpKSkudG9CZShmYWxzZSk7XHJcbiAgYXdhaXQgcGFnZS5sb2NhdG9yKCcjc2VhcmNoLXdvcmtzaG9wLXZpZXcgLnJlcG9ydC1leHBvcnQtZHJvcGRvd24gPiBzdW1tYXJ5JykuY2xpY2soKTtcclxuICBjb25zdCBsaW5rID0gYXdhaXQgcGFnZS5sb2NhdG9yKFwiW2RhdGEtY29weS1zZWFyY2gtbGlua11cIikuYm91bmRpbmdCb3goKTtcclxuICBjb25zdCBleHBvcnRCdXR0b24gPSBhd2FpdCBwYWdlLmxvY2F0b3IoXCJbZGF0YS1leHBvcnQtc2VhcmNoLWNzdl1cIikuYm91bmRpbmdCb3goKTtcclxuICBleHBlY3QoZXhwb3J0QnV0dG9uLnkpLnRvQmVHcmVhdGVyVGhhbk9yRXF1YWwobGluay55ICsgbGluay5oZWlnaHQpO1xyXG4gIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7IHBhdGg6IHRlc3RJbmZvLm91dHB1dFBhdGgoXCJzZWFyY2gtZGV0YWlsLWRlc2t0b3AucG5nXCIpLCBmdWxsUGFnZTogdHJ1ZSB9KTtcclxuICBhd2FpdCBwYWdlLnNldFZpZXdwb3J0U2l6ZSh7IHdpZHRoOiAzOTAsIGhlaWdodDogODQ0IH0pO1xyXG4gIGNvbnN0IGV4cG9ydE1lbnUgPSBwYWdlLmxvY2F0b3IoXCIjc2VhcmNoLXdvcmtzaG9wLXZpZXcgLnJlcG9ydC1leHBvcnQtZHJvcGRvd25cIik7XHJcbiAgaWYgKCEoYXdhaXQgZXhwb3J0TWVudS5ldmFsdWF0ZSgoZWxlbWVudCkgPT4gZWxlbWVudC5oYXNBdHRyaWJ1dGUoXCJvcGVuXCIpKSkpIHtcclxuICAgIGF3YWl0IGV4cG9ydE1lbnUubG9jYXRvcihcIjpzY29wZSA+IHN1bW1hcnlcIikuY2xpY2soKTtcclxuICB9XHJcbiAgYXdhaXQgZXhwZWN0KHBhZ2UubG9jYXRvcihcIltkYXRhLWV4cG9ydC1zZWFyY2gtY3N2XVwiKSkudG9CZVZpc2libGUoKTtcclxuICBleHBlY3QoYXdhaXQgcGFnZS5ldmFsdWF0ZSgoKSA9PiBkb2N1bWVudC5kb2N1bWVudEVsZW1lbnQuc2Nyb2xsV2lkdGggPD0gd2luZG93LmlubmVyV2lkdGgpKS50b0JlKHRydWUpO1xyXG4gIGF3YWl0IHBhZ2Uuc2NyZWVuc2hvdCh7IHBhdGg6IHRlc3RJbmZvLm91dHB1dFBhdGgoXCJzZWFyY2gtZGV0YWlsLW1vYmlsZS5wbmdcIiksIGZ1bGxQYWdlOiB0cnVlIH0pO1xyXG59KTtcclxuXHJcbnRlc3QoJ3NlYXJjaCByZXN1bHQgcGFnZSBleHBvcnRzIGEgZnVsbCBKU09OIHJlY29yZCB3aXRoIGl0cyBpdGVtIGlkZW50aXR5IGFuZCBkZXRhaWwgc2VjdGlvbnMnLCBhc3luYyAoeyBwYWdlIH0pID0+IHtcclxuICBhd2FpdCBwYWdlLmdvdG8oJy9zZWFyY2gvP2xpdmVsYWJzX2lkPTU5OCcsIHsgd2FpdFVudGlsOiAnbmV0d29ya2lkbGUnIH0pO1xyXG4gIGNvbnN0IHZpZXc9cGFnZS5sb2NhdG9yKCcjc2VhcmNoLXdvcmtzaG9wLXZpZXcnKTtcclxuICBhd2FpdCBleHBlY3QodmlldykudG9CZVZpc2libGUoKTtcclxuICBjb25zdCBtZW51PXZpZXcubG9jYXRvcignLnJlcG9ydC1leHBvcnQtZHJvcGRvd24nKTtcclxuICBhd2FpdCBtZW51LmxvY2F0b3IoJzpzY29wZSA+IHN1bW1hcnknKS5jbGljaygpO1xyXG4gIGNvbnN0IHBlbmRpbmc9cGFnZS53YWl0Rm9yRXZlbnQoJ2Rvd25sb2FkJyk7XHJcbiAgYXdhaXQgbWVudS5nZXRCeVJvbGUoJ2J1dHRvbicse25hbWU6J0pTT04gKC5qc29uKSd9KS5jbGljaygpO1xyXG4gIGNvbnN0IGRvd25sb2FkPWF3YWl0IHBlbmRpbmc7XHJcbiAgY29uc3QgcmVwb3J0PUpTT04ucGFyc2UoYXdhaXQgZnMucmVhZEZpbGUoYXdhaXQgZG93bmxvYWQucGF0aCgpLCd1dGY4JykpO1xyXG4gIGV4cGVjdChyZXBvcnQuc291cmNlKS50b0JlKCdMaXZlTGFicyBBbmFseXRpY3Mgc2VhcmNoIGRldGFpbCcpO1xyXG4gIGV4cGVjdChyZXBvcnQuaXRlbSkudG9NYXRjaE9iamVjdCh7bGl2ZWxhYnNJZDonNTk4Jyx0eXBlOidXb3Jrc2hvcCd9KTtcclxuICBleHBlY3QocmVwb3J0LnJvd0NvdW50KS50b0JlKHJlcG9ydC5yb3dzLmxlbmd0aCk7XHJcbiAgZXhwZWN0KHJlcG9ydC5yb3dzKS50b0VxdWFsKGV4cGVjdC5hcnJheUNvbnRhaW5pbmcoW1xyXG4gICAgZXhwZWN0Lm9iamVjdENvbnRhaW5pbmcoe1NlY3Rpb246J1BhZ2UgT3ZlcnZpZXcnLEZpZWxkOidUaXRsZScsVmFsdWU6J0dldCBTdGFydGVkIHdpdGggT3JhY2xlIERhdGEgU2FmZSBGdW5kYW1lbnRhbHMnfSksXHJcbiAgICBleHBlY3Qub2JqZWN0Q29udGFpbmluZyh7U2VjdGlvbjonU3VtbWFyeScsRmllbGQ6J093bmVyIC8gYXV0aG9yJyxWYWx1ZTonam9keS5nbG92ZXJAb3JhY2xlLmNvbSd9KSxcclxuICAgIGV4cGVjdC5vYmplY3RDb250YWluaW5nKHtTZWN0aW9uOidTdW1tYXJ5JyxGaWVsZDonUHVibGlzaGluZycsVmFsdWU6J1B1Ymxpc2hlZCDCtyBQdWJsaWMnfSksXHJcbiAgICBleHBlY3Qub2JqZWN0Q29udGFpbmluZyh7U2VjdGlvbjonU291cmNlIGRldGFpbHMnLEZpZWxkOidQdWJsaXNoIFN0YXR1cycsVmFsdWU6J1B1Ymxpc2hlZCd9KVxyXG4gIF0pKTtcclxuICBleHBlY3QocmVwb3J0LnJvd3Muc29tZShyb3c9PnJvdy5TZWN0aW9uPT09J1N1bW1hcnknJiZyb3cuRmllbGQ9PT0nUGVyZm9ybWFuY2Ugc2NvcmUnKSkudG9CZSh0cnVlKTtcclxuICBleHBlY3QocmVwb3J0LnJvd3Muc29tZShyb3c9Pi9SYW5rcyB0aGlzIGl0ZW18UDEgZmluZGluZ3MgcmVtYWluLy50ZXN0KHJvdy5GaWVsZCkpKS50b0JlKGZhbHNlKTtcclxufSk7XHJcbiJdLCJtYXBwaW5ncyI6Ijs7QUFBQSxNQUFNO0VBQUVBLElBQUk7RUFBRUM7QUFBTyxDQUFDLEdBQUdDLE9BQU8sQ0FBQyxrQkFBa0IsQ0FBQztBQUNwRCxNQUFNQyxFQUFFLEdBQUdELE9BQU8sQ0FBQyxrQkFBa0IsQ0FBQzs7QUFFdEM7QUFDQSxTQUFTRSxRQUFRQSxDQUFDQyxHQUFHLEVBQUU7RUFDckIsTUFBTUMsSUFBSSxHQUFHLEVBQUU7RUFDZixJQUFJQyxHQUFHLEdBQUcsRUFBRTtJQUFFQyxJQUFJLEdBQUcsRUFBRTtJQUFFQyxNQUFNLEdBQUcsS0FBSztFQUN2Q0osR0FBRyxHQUFHQSxHQUFHLENBQUNLLE9BQU8sQ0FBQyxTQUFTLEVBQUUsRUFBRSxDQUFDO0VBQ2hDLEtBQUssSUFBSUMsQ0FBQyxHQUFHLENBQUMsRUFBRUEsQ0FBQyxHQUFHTixHQUFHLENBQUNPLE1BQU0sRUFBRUQsQ0FBQyxFQUFFLEVBQUU7SUFDbkMsTUFBTUUsSUFBSSxHQUFHUixHQUFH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