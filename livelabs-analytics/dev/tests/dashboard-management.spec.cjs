const { test, expect } = require('@playwright/test');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const root = path.resolve(__dirname, '../..');
let service, runtime, baseURL;
const password = randomBytes(24).toString('hex');
const reportId = 'b'.repeat(64);

test.beforeAll(async () => {
  runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'analytics-admin-regression-'));
  // Exercise the actual pinned report renderer, without importing private run data.
  const reportDir = path.join(runtime, 'jenkins-reports', reportId);
  fs.mkdirSync(reportDir, {recursive:true});
  const summary = {runId:'admin-shell-fixture',runType:'regression',startedAt:'2026-11-08T08:00:00Z',
    status:'passed',durationMs:1000,counts:{total:1,passed:1,failed:0},failures:[],failureCategories:[],sections:[],
    catalogItems:[{key:'workshop:123',catalogItem:{id:'123',livelabsId:'123',type:'workshop',title:'Admin layout fixture'},
      status:'passed',counts:{total:1,passed:1},tests:[{title:'Preview content',status:'passed'}]}]};
  const source = path.join(runtime,'fixture.json');
  fs.writeFileSync(source, JSON.stringify(summary));
  execFileSync('node', ['dev/scripts/render-jenkins-report.mjs',source,reportDir], {cwd:root,windowsHide:true});
  fs.writeFileSync(path.join(reportDir,'manifest.json'), JSON.stringify({id:reportId,runId:summary.runId,
    startedAt:summary.startedAt,runType:'regression',items:1,counts:summary.counts,sourceFile:'fixture.json',renderer:'pinned fixture',sourceSha256:'fixture',groupedIdentities:[]}));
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
    cwd: root, windowsHide: true,
    env: { ...process.env, ANALYTICS_TEST_STATE: runtime, ANALYTICS_TEST_PASSWORD: password, LIVELABS_DASHBOARD_STATUS_STATE_FILE: path.join(runtime, 'dashboard-status-state.json') },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  baseURL = await new Promise((resolve, reject) => {
    let output = '', diagnostics = '';
    service.stderr.on('data', chunk => { diagnostics += chunk; });
    service.stdout.on('data', chunk => {
      output += chunk;
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (url) resolve(url[0]);
    });
    service.once('error', reject);
    service.once('exit', code => reject(new Error(`Isolated Admin service exited (${code}): ${diagnostics}`)));
  });
});

test('Admin tables and saved Jenkins reports load the shared table theme', async ({page},testInfo) => {
  const login=await page.request.post(`${baseURL}/api/admin/login`,{data:{username:'regression-reviewer',password},headers:{Origin:baseURL}});
  expect(login.ok()).toBe(true);
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:1000});
    for (const [route,selector] of [['inventory','#inventory-table thead th'],['status-settings','#definitions-panel .data-table thead th'],[`jenkins/report/${reportId}/summary.html`,'.result-table-head']]) {
      await page.goto(`${baseURL}/admin/${route}`,{waitUntil:'networkidle'});
      const header=page.locator(selector).first();
      const styles=await header.evaluate(el=>{const s=getComputedStyle(el);return {background:s.backgroundColor,color:s.color,font:s.fontSize,weight:s.fontWeight};});
      expect(styles).toEqual({background:'rgb(237, 243, 242)',color:'rgb(49, 86, 93)',font:'12px',weight:'600'});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      await page.screenshot({path:testInfo.outputPath(`shared-${route.split('/')[0]}-${width}.png`),animations:'disabled'});
    }
  }
});

test('every Admin page shares compact navigation, responsive layout and working report views', async ({page}, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const login = await page.request.post(`${baseURL}/api/admin/login`, {data:{username:'regression-reviewer',password},headers:{Origin:baseURL}});
  expect(login.ok()).toBe(true);
  const pages = [
    ['status-settings','Status settings'],['review-process','Review process'],['inventory','Portfolio inventory'],
    ['inventory/author-contributor-gaps','Missing contact'],['jenkins','Jenkins reports']
  ];
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:1000});
    for (const [route,title] of pages) {
      await page.goto(`${baseURL}/admin/${route}`);
      await expect(page.locator('html')).not.toHaveClass(/page-loading/);
      await expect(page.locator('h1')).toHaveText(title);
      await expect(page.locator('.analytics-nav a')).toHaveText(['Status settings','Review process','Portfolio inventory','Missing contact','Jenkins reports']);
      expect(await page.locator('.analytics-nav a').evaluateAll(links=>links.map(link=>link.getAttribute('href')))).toEqual([
        '/admin/status-settings','/admin/review-process','/admin/inventory','/admin/inventory/author-contributor-gaps','/admin/jenkins'
      ]);
      await expect(page.locator('.analytics-nav a[aria-current="page"]')).toHaveText(title);
      await expect(page.locator('.analytics-shell-layout a').filter({hasText:/^Back to dashboard$/})).toHaveCount(1);
      if (route === 'status-settings' || route === 'review-process') await expect(page.locator('main a[href^="/dashboard/"]')).toHaveText('Open Disable now');
      else await expect(page.locator('main a[href^="/dashboard/"]')).toHaveCount(0);
      if (route === 'inventory/author-contributor-gaps') {
        await expect(page.locator('#coverage-filter-disclosure')).toHaveCount(0);
        await expect(page.locator('.coverage-filter-group')).toHaveCount(4);
        await expect(page.locator('.coverage-filter-group legend')).toHaveText(['Search and contact','Catalog','Publishing','Ownership and source']);
        await expect(page.locator('#gap-type option').filter({hasText:/^unknown$/i})).toHaveCount(0);
        const alignment = await page.locator('.coverage-filter-group').evaluateAll(groups => groups.flatMap(group => [...group.querySelectorAll('label')].map(label => {
          const control = label.querySelector('input,select');
          const labelBox = label.getBoundingClientRect();
          const controlBox = control?.getBoundingClientRect();
          return {aligned:!!control && Math.abs(controlBox.left-labelBox.left)<1 && controlBox.right<=labelBox.right+1};
        })));
        expect(alignment.length).toBeGreaterThan(0);
        expect(alignment.every(item => item.aligned)).toBe(true);
      }
      if (route === 'inventory') {
        await expect(page.locator('#inventory-filter-disclosure')).toHaveCount(0);
        await expect(page.locator('.inventory-filter-group')).toHaveCount(3);
        await expect(page.locator('.inventory-filter-group legend')).toHaveText(['Find and review','Publishing','Ownership and cleanup']);
        const alignment = await page.locator('.inventory-filter-group').evaluateAll(groups => groups.flatMap(group => [...group.querySelectorAll('label')].map(label => {
          const control = label.querySelector('input,select');
          const labelBox = label.getBoundingClientRect();
          const controlBox = control?.getBoundingClientRect();
          return {aligned:!!control && Math.abs(controlBox.left-labelBox.left)<1 && controlBox.right<=labelBox.right+1};
        })));
        expect(alignment.length).toBeGreaterThan(0);
        expect(alignment.every(item => item.aligned)).toBe(true);
      }
      if (width < 950) {
        await expect(page.locator('.analytics-navigation')).not.toHaveAttribute('open','');
        await page.locator('.analytics-navigation > summary').click();
        await expect(page.getByRole('link',{name:'Back to dashboard',exact:true})).toBeVisible();
        await page.locator('.analytics-navigation > summary').click();
      }
      const header = page.locator('.admin-hero, .analytics-report-content > header');
      expect((await header.boundingBox()).height).toBeLessThan(width === 390 ? 320 : 225);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1), `${route} overflows at ${width}`).toBe(true);
      await expect(page.getByText('Unable to load this page',{exact:true})).not.toBeVisible();
      await page.screenshot({path:testInfo.outputPath(`${route}-${width}.png`),fullPage:true,animations:'disabled'});
      if (route === 'status-settings') {
        await page.getByRole('tab',{name:'Assigned items',exact:true}).click();
        await expect(page.getByRole('tab',{name:'Assigned items',exact:true})).toHaveAttribute('aria-selected','true');
        await expect(page.locator('#assignment-form')).toBeVisible();
        await page.getByRole('tab',{name:'Status definitions',exact:true}).click();
      }
      if (route === 'jenkins') {
        await expect(page.locator('[data-item-search]')).toBeVisible();
        await page.locator('[data-item-search]').fill('Admin layout fixture');
        await expect(page.locator('.result-row').first()).toBeVisible();
        await page.getByRole('link',{name:/Retest List/}).click();
        await expect(page.locator('h1')).toHaveText('Jenkins retest list');
        await expect(page.locator('.analytics-nav a[aria-current="page"]')).toHaveText('Jenkins reports');
        await page.screenshot({path:testInfo.outputPath(`jenkins-retest-${width}.png`),fullPage:true});
        await page.getByRole('link',{name:'All runs',exact:true}).click();
        await expect(page.locator('#report-version')).toBeEnabled();
        await expect(page.locator('#open-report')).toBeVisible();
        await page.screenshot({path:testInfo.outputPath(`jenkins-history-${width}.png`),fullPage:true});
      }
    }
  }
  // Optional local visual review of an existing run. Only immutable report files
  // are copied into the disposable test service; its real database is never used.
  if (process.env.ANALYTICS_UI_SAVED_REPORT_REVIEW === '1') {
    const archive = path.join(root,'.private/admin/jenkins-reports');
    const saved = fs.readdirSync(archive).find(name=>/^[a-f0-9]{64}$/.test(name));
    expect(saved).toBeTruthy();
    const target = path.join(runtime,'jenkins-reports',saved);
    fs.mkdirSync(target);
    for (const name of ['manifest.json','summary.html','retest-list.html','hub-ui.css']) {
      fs.copyFileSync(path.join(archive,saved,name),path.join(target,name));
    }
    for (const width of [1440,390]) {
      await page.setViewportSize({width,height:1000});
      await page.goto(`${baseURL}/admin/jenkins/report/${saved}/summary.html`);
      await expect(page.locator('.result-row').first()).toBeVisible();
      await page.locator('[data-item-filter]').selectOption('priority:P1');
      await page.locator('.result-row > summary').first().click();
      await expect(page.locator('.result-row[open]').first()).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({path:testInfo.outputPath(`jenkins-saved-run-${width}.png`),fullPage:true,animations:'disabled'});
    }
  }
  expect((await page.request.get(`${baseURL}/admin/user-settings`)).status()).toBe(404);
  expect((await page.request.get(`${baseURL}/admin-assets/user-settings.js`)).status()).toBe(404);
  expect((await page.request.get(`${baseURL}/api/admin/users`)).status()).toBe(404);
  await page.goto(`${baseURL}/admin/status-settings`);
  await page.locator('.analytics-navigation > summary').click();
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await expect(page).toHaveURL(`${baseURL}/admin`);
  expect((await page.request.get(`${baseURL}/api/admin/session`)).status()).toBe(401);
  expect(errors).toEqual([]);
});

test('Review process assigns Admin-defined findings and publishes them to author details and Disable now', async ({page}) => {
  const login = await page.request.post(`${baseURL}/api/admin/login`, {data:{username:'regression-reviewer',password},headers:{Origin:baseURL}});
  expect(login.ok()).toBe(true);
  await page.goto(`${baseURL}/admin/review-process`, {waitUntil:'networkidle'});
  await expect(page.locator('h1')).toHaveText('Review process');
  await expect(page.locator('#finding-type-rows')).toContainText('Security information visible in an image');
  await expect(page.locator('#finding-type-rows')).toContainText('Outdated UI screenshot');
  await page.locator('#finding-type-label').fill('Missing alternative text');
  await page.locator('#finding-type-priority').selectOption('P2');
  await page.locator('#finding-type-description').fill('An informative image has no useful text alternative.');
  await page.getByRole('button', {name:'Create finding type', exact:true}).click();
  await expect(page.locator('#finding-type-rows')).toContainText('Missing alternative text');
  await page.getByRole('tab', {name:'Assigned findings', exact:true}).click();
  await page.locator('#finding-title').fill('Security information visible in screenshot');
  await page.locator('#finding-item-search').fill('4336');
  await page.locator('#finding-item-results [data-select-id="4336"]').click();
  await expect(page.locator('#finding-type-select')).toBeFocused();
  await expect(page.locator('#finding-title')).toHaveValue('Security information visible in screenshot');
  await page.locator('#finding-type-select').selectOption({label:'Security information visible in an image (P1)'});
  await page.locator('#finding-location').fill('Lab 1 screenshot');
  await page.locator('#finding-description').fill('Blur the visible account information and replace it with a synthetic value.');
  await page.getByRole('button', {name:'Save finding', exact:true}).click();
  await expect(page.locator('#finding-assignment-rows')).toContainText('Security information visible in screenshot');
  await page.goto(`${baseURL}/search/?livelabs_id=4336`, {waitUntil:'networkidle'});
  await expect(page.locator('[aria-label="Review updates"]')).toContainText('Security information visible in an image');
  await expect(page.locator('[aria-label="Review updates"]')).toContainText('Blur the visible account information');
  await page.goto(`${baseURL}/dashboard/?view=retirement`, {waitUntil:'networkidle'});
  await page.locator('[data-page-size-for="retirement-review-table"]').first().selectOption('100');
  const row = page.locator('#retirement-review-table tr[data-livelabs-id="4336"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-column-label="Errors Found"]')).toContainText('1 error');

  await page.goto(`${baseURL}/dashboard/?view=at-risk`, {waitUntil:'networkidle'});
  const p3Id = await page.locator('#at-risk-table').evaluate(table => {
    const disableIds = new Set([...document.querySelectorAll('#retirement-review-table tr[data-livelabs-id]')].map(item => item.dataset.livelabsId));
    return [...table.querySelectorAll('tr[data-livelabs-id]')].map(item => item.dataset.livelabsId).find(id => id && !disableIds.has(id));
  });
  expect(p3Id).toBeTruthy();
  await page.goto(`${baseURL}/admin/review-process`, {waitUntil:'networkidle'});
  await page.getByRole('tab', {name:'Assigned findings', exact:true}).click();
  await page.locator('#finding-item-search').fill(p3Id);
  await page.locator(`#finding-item-results [data-select-id="${p3Id}"]`).click();
  await page.locator('#finding-type-select').selectOption({label:'Outdated UI screenshot (P3)'});
  await page.locator('#finding-title').fill('Screenshot shows an outdated interface');
  await page.locator('#finding-location').fill('Lab screenshot');
  await page.locator('#finding-description').fill('Replace this image with a current screenshot.');
  await page.getByRole('button', {name:'Save finding', exact:true}).click();
  await page.goto(`${baseURL}/dashboard/?view=at-risk`, {waitUntil:'networkidle'});
  await page.locator('[data-page-size-for="at-risk-table"]').first().selectOption('100');
  const p3Row = page.locator(`#at-risk-table tr[data-livelabs-id="${p3Id}"]`);
  await expect(p3Row).toBeVisible();
  await expect(p3Row.locator('[data-column-label="Errors Found"]')).toContainText('P3 · Outdated UI screenshot');
  await expect(page.locator(`#retirement-review-table tr[data-livelabs-id="${p3Id}"]`)).toHaveCount(0);
  await page.goto(`${baseURL}/search/?livelabs_id=${p3Id}`, {waitUntil:'networkidle'});
  await expect(page.locator('[aria-label="Review updates"]')).toContainText('Replace this image with a current screenshot.');
});

test('Missing contact and portfolio filters stay expanded, grouped and aligned', async ({page}) => {
  const login = await page.request.post(`${baseURL}/api/admin/login`, {data:{username:'regression-reviewer',password},headers:{Origin:baseURL}});
  expect(login.ok()).toBe(true);
  const pages = [
    {route:'inventory/author-contributor-gaps', groups:'.coverage-filter-group', legends:['Search and contact','Catalog','Publishing','Ownership and source'], type:'#gap-type'},
    {route:'inventory', groups:'.inventory-filter-group', legends:['Find and review','Publishing','Ownership and cleanup']}
  ];
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:1000});
    for (const item of pages) {
      await page.goto(`${baseURL}/admin/${item.route}`);
      await expect(page.locator(item.groups)).toHaveCount(item.legends.length);
      await expect(page.locator(`${item.groups} legend`)).toHaveText(item.legends);
      await expect(page.getByText('Additional filters',{exact:true})).toHaveCount(0);
      await expect(page.getByText('More filters',{exact:true})).toHaveCount(0);
      if (item.type) {
        await expect(page.locator(`${item.type} option`).first()).toHaveText('All types');
        await expect(page.locator(`${item.type} option`).filter({hasText:/^unknown$/i})).toHaveCount(0);
      }
      const aligned = await page.locator(item.groups).evaluateAll(groups => groups.flatMap(group => [...group.querySelectorAll('label')].map(label => {
        const control = label.querySelector('input,select');
        const labelBox = label.getBoundingClientRect();
        const controlBox = control?.getBoundingClientRect();
        const groupBox = group.getBoundingClientRect();
        return !!control && Math.abs(controlBox.left-labelBox.left)<1 && controlBox.right<=labelBox.right+1 && controlBox.right<=groupBox.right+1;
      })));
      expect(aligned.length).toBeGreaterThan(0);
      expect(aligned.every(Boolean)).toBe(true);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    }
  }
  const gapsHtml = fs.readFileSync(path.join(root,'dev/admin/author-contributor-gaps.html'),'utf8');
  expect(gapsHtml).not.toMatch(/class="coverage-results-toolbar\s+<div/);
  const inventoryHtml = fs.readFileSync(path.join(root,'dev/admin/inventory.html'),'utf8');
  expect(inventoryHtml).not.toMatch(/class="inventory-table-tools\s+<div/);
});

test('Admin inventory searches, filters types, pages and opens the correct record controls', async ({page})=>{
  const login=await page.request.post(`${baseURL}/api/admin/login`,{data:{username:'regression-reviewer',password},headers:{Origin:baseURL}});
  expect(login.ok()).toBe(true);
  const payload=await (await page.request.get(`${baseURL}/api/admin/inventory`)).json();
  await page.goto(`${baseURL}/admin/inventory`);await expect(page.locator('html')).not.toHaveClass(/page-loading/);
  await expect(page.locator('#inventory-count')).toHaveText(`${payload.records.length.toLocaleString()} records`);
  await expect(page.locator('#inventory-rows tr')).toHaveCount(10);
  const typeOptions = await page.locator('#inventory-type option').allTextContents();
  expect(typeOptions).not.toContain('Unknown');
  expect(typeOptions).toContain('LiveStacks only');
  const liveStackFields = new Set(['livestack industry','livestack content role','livestack repository','livestack repository path','livestack github url']);
  const isLiveStack = record => /\blive\s*stacks?\b/i.test(record.title || '')
    || [...(record.details || []), ...(record.values || [])].some(pair => Array.isArray(pair)
      && liveStackFields.has(String(pair[0] || '').trim().toLocaleLowerCase()) && String(pair[1] || '').trim());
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
  for(const kind of ['Workshop','Sprint']){
    await page.locator('#inventory-type').selectOption(kind);
    const expected=payload.records.filter(r=>r.type===kind);
    await expect(page.locator('#inventory-count')).toHaveText(expected.length.toLocaleString()+' records');
    expect(await page.locator('#inventory-rows tr').evaluateAll((rows,kind)=>rows.every(row=>row.cells[5].textContent===kind),kind)).toBe(true);
    const topPagination=page.locator('.inventory-table-tools');
    await topPagination.locator('[data-inventory-page-action="next"]').click();
    await expect(topPagination.locator('[data-inventory-page-label]')).toContainText('Page 2 of');
    await expect(page.locator('#inventory-rows tr').first().locator('td').first()).toHaveText('11');
    await topPagination.locator('[data-inventory-page-action="previous"]').click();
    await expect(topPagination.locator('[data-inventory-page-label]')).toContainText('Page 1 of');
  }
  await page.locator('#inventory-type').selectOption('');
  const titleSort = page.locator('#inventory-table th[data-inventory-sort-key="title"] button');
  await titleSort.click();
  await expect(titleSort.locator('xpath=..')).toHaveAttribute('aria-sort','ascending');
  await page.locator('[data-inventory-page-size]').first().selectOption('25');
  await page.locator('[data-inventory-page-action="next"]').first().click();
  const visibleIds = await page.locator('#inventory-rows tr td:nth-child(2)').allTextContents();
  await page.locator('.table-export-dropdown summary').click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', {name:'JSON (.json)', exact:true}).click();
  const exported = JSON.parse(fs.readFileSync(await (await downloaded).path(), 'utf8'));
  expect(exported.pagination).toMatchObject({page:2, pageSize:25, exportedRows:25});
  expect(exported.rows.map(row => String(row['LiveLabs ID']))).toEqual(visibleIds);
  expect(exported.rows.map(row => row['#'])).toEqual(Array.from({length:25}, (_, index) => index + 26));
  await expect(page.locator('#inventory-export-status')).toContainText('25 visible page rows exported');
  await page.locator('[data-inventory-page-size]').first().selectOption('10');
  await expect(page.locator('#inventory-export-status')).toBeEmpty();
  const target=payload.records.find(r=>r.livelabsId==='3570');
  for(const query of [target.title,target.owner]){
    await page.locator('#inventory-search').fill(query);
    await expect(page.locator('#inventory-rows tr').filter({hasText:target.title}).first()).toBeVisible();
  }
  await page.locator('#inventory-search').fill(target.title);
  await page.locator('#inventory-rows tr').filter({hasText:target.title}).getByRole('button',{name:'Manage',exact:true}).click();
  await expect(page.locator('#policy-editor')).toBeVisible();
  await expect(page.locator('#policy-record')).toContainText(target.title);
  await page.locator('#policy-cancel').click();await expect(page.locator('#policy-editor')).toBeHidden();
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
    fs.rmSync(runtime, { recursive: true, force: true });
  }
});

test('Status settings defines priorities and assigns a status to a public item', async ({page}, testInfo) => {
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  const login=await page.request.post(`${baseURL}/api/admin/login`,{data:{username:'regression-reviewer',password},headers:{Origin:baseURL}});
  expect(login.ok()).toBe(true);
  const {csrf}=await (await page.request.get(`${baseURL}/api/admin/session`)).json();
  const inventory=await (await page.request.get(`${baseURL}/inventory/data/public_portfolio_inventory.json`)).json();
  await page.goto(`${baseURL}/dashboard/?view=retirement`);
  const firstDisableRow=page.locator('#retirement-review-table tbody tr[data-filter-row="true"][data-livelabs-id]').first();
  await expect(firstDisableRow).toBeVisible();
  const firstDisableId=await firstDisableRow.getAttribute('data-livelabs-id');
  const record=inventory.records.find(item=>String(item.livelabsId)===firstDisableId&&['workshop','sprint'].includes(String(item.type).toLowerCase()));
  expect(record).toBeTruthy();
  await page.goto(`${baseURL}/admin/status-settings`);
  await expect(page.locator('#status-message')).toContainText('Loaded saved status settings');
  await expect(page.locator('.analytics-nav a')).toHaveText(['Status settings','Review process','Portfolio inventory','Missing contact','Jenkins reports']);
  await page.locator('#status-label').fill('Owner contacted');
  await page.locator('#status-description').fill('The content owner has been contacted about the next cleanup step.');
  await page.locator('#status-priority').selectOption('high');
  await expect(page.locator('#status-code-preview')).toHaveText('owner_contacted');
  await page.locator('#status-save').click();
  await expect(page.locator('#status-definition-rows')).toContainText('owner_contacted');
  await expect(page.locator('#status-definition-rows')).toContainText('High');
  await expect(page.locator('#status-definition-rows .priority-high')).toBeVisible();
  await page.getByRole('tab',{name:'Assigned items',exact:true}).click();
  await page.locator('#item-search').fill(String(record.livelabsId));
  await expect(page.locator('#item-results')).toContainText(record.title);
  await page.locator(`[data-select-id="${record.livelabsId}"]`).click();
  await expect(page.locator('#assignment-status')).toBeFocused();
  await page.locator('#assignment-status').selectOption('owner_contacted');
  await page.locator('#assignment-save').click();
  const assignmentRow=page.locator('#status-assignment-rows tr').filter({hasText:record.title});
  await expect(assignmentRow).toContainText('Owner contacted');
  await expect(assignmentRow.getByRole('link',{name:'Open details'})).toHaveAttribute('href',new RegExp(`livelabs_id=${record.livelabsId}`));
  const publicState=await (await page.request.get(`${baseURL}/api/dashboard-admin-state`)).json();
  expect(publicState.state.statusAssignments).toContainEqual({livelabsId:String(record.livelabsId),code:'owner_contacted'});
  expect(JSON.stringify(publicState)).not.toContain('tagDefinitions');
  await page.goto(`${baseURL}/search/?livelabs_id=${encodeURIComponent(String(record.livelabsId))}`);
  const detailStatus=page.locator('#search-workshop-view [data-summary-key="status"]');
  await expect(detailStatus.locator('.dashboard-status-badge')).toHaveText('Owner contacted');
  await expect(page.locator('body > .term-tooltip').filter({hasText:'The content owner has been contacted'})).toHaveCount(1);
  await page.screenshot({path:testInfo.outputPath('status-on-author-details.png'),fullPage:true});
  await page.goto(`${baseURL}/dashboard/?view=retirement`);
  const dashboardStatusCell=page.locator(`#retirement-review-table tbody tr[data-livelabs-id="${record.livelabsId}"] [data-column-label="Status"]`);
  await expect(dashboardStatusCell.locator('.dashboard-status-badge')).toHaveText('Owner contacted');
  await page.goto(`${baseURL}/admin/status-settings`);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  for (const route of ['/admin/dashboard-management','/admin/review']) {
    const response=await page.request.get(`${baseURL}${route}`,{maxRedirects:0});
    expect(response.status()).toBe(302);
    expect(response.headers().location).toBe('/admin/status-settings');
  }
  const cleared=await page.request.post(`${baseURL}/api/admin/status-state`,{headers:{Origin:baseURL,'X-CSRF-Token':csrf},data:{statusDefinitions:[],statusAssignments:[]}});
  expect(cleared.ok()).toBe(true);
  expect(errors).toEqual([]);
});

test('removed Review tools are unavailable while inventory cleanup review remains', async ({page}) => {
  const login=await page.request.post(`${baseURL}/api/admin/login`,{data:{username:'regression-reviewer',password},headers:{Origin:baseURL}});
  expect(login.ok()).toBe(true);
  const {csrf}=await (await page.request.get(`${baseURL}/api/admin/session`)).json();
  for (const route of ['/admin/governance','/admin/panel','/admin-assets/panel.js']) {
    expect((await page.request.get(`${baseURL}${route}`)).status(),route).toBe(404);
  }
  for (const endpoint of ['/api/admin/snapshots','/api/admin/compare','/api/admin/quality','/api/admin/snapshot']) {
    expect((await page.request.get(`${baseURL}${endpoint}`)).status(),endpoint).toBe(404);
  }
  const capture=await page.request.post(`${baseURL}/api/admin/snapshots`,{headers:{Origin:baseURL,'X-CSRF-Token':csrf},data:{action:'capture'}});
  expect(capture.status()).toBe(404);
  expect((await page.request.get(`${baseURL}/api/admin/cleanup-review`)).ok()).toBe(true);
});

test('sign-in opens Status settings and protects the Admin inventory', async ({ page }, testInfo) => {
  const scriptErrors = [];
  page.on('pageerror', error => scriptErrors.push(error.message));
  expect((await page.request.get(`${baseURL}/api/admin/inventory`)).status()).toBe(401);
  await page.goto(`${baseURL}/admin?next=${encodeURIComponent('/admin/status-settings')}`);
  await expect(page.locator('html')).not.toHaveClass(/page-loading/);
  await expect(page.locator('.rail')).toHaveCount(0);
  await expect(page.getByRole('link', {name:'Back to dashboard',exact:true})).toHaveCount(1);
  await page.screenshot({path:testInfo.outputPath('sign-in.png'),fullPage:true});
  await page.getByLabel('Username', { exact: true }).fill('regression-reviewer');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${baseURL}/admin/status-settings`);
  await page.goto(`${baseURL}/admin/status-settings`);
  await expect(page.locator('#status-message')).toContainText('Loaded saved status settings');
  await expect(page.getByText('Unable to load this page', { exact: true })).not.toBeVisible();
  const inventoryResponse = await page.request.get(`${baseURL}/api/admin/inventory`);
  expect(inventoryResponse.ok()).toBe(true);
  const inventory = await inventoryResponse.json();
  const publicInventory = await (await page.request.get(`${baseURL}/inventory/data/public_portfolio_inventory.json`)).json();
  const record = publicInventory.records.find(item => item.livelabsId && item.title && ['workshop','sprint'].includes(String(item.type).toLowerCase()));
  expect(record).toBeTruthy();
  await page.getByRole('tab',{name:'Assigned items',exact:true}).click();
  await page.locator('#item-search').fill(record.livelabsId);
  await expect(page.locator('#item-results')).toContainText(record.title);
  expect((await page.request.get(`${baseURL}/inventory/data/portfolio_inventory.json`)).status()).toBe(404);
  expect(scriptErrors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('status-settings.png'), fullPage: true });
  await page.goto(`${baseURL}/admin/inventory`);
  await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.length.toLocaleString()} records`);
  await expect(page.locator('#inventory-rows tr')).toHaveCount(10);
  await expect(page.locator('#inventory-table thead th').filter({hasText:/^(LiveLabs ID|WMS ID|Title|Author \/ owner)$/})).toHaveText(['LiveLabs ID','WMS ID','Title','Author / owner']);
  for(const kind of ['Workshop','Sprint']) {
    await page.locator('#inventory-type').selectOption(kind);
    await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.filter(r=>r.type===kind).length.toLocaleString()} records`);
    const kinds=await page.locator('#inventory-rows tr td:nth-child(6)').allTextContents();
    expect(kinds.every(value=>value===kind)).toBe(true);
  }
  await page.locator('#inventory-type').selectOption('');
  await expect(page.locator('#inventory-search')).toBeVisible();
  const contactRecord=inventory.records.find(record=>(record.details||[]).some(pair=>Array.isArray(pair)&&/support contact|workshop owner/i.test(String(pair[0]))&&String(pair[1]||'').trim()));
  if(contactRecord) {
    const contactValue=contactRecord.details.find(pair=>Array.isArray(pair)&&/support contact|workshop owner/i.test(String(pair[0]))&&String(pair[1]||'').trim())[1];
    await page.locator('#inventory-search').click();
    await page.locator('#inventory-search').pressSequentially(contactValue);
    const expectedMatches=inventory.records.filter(record=>[record.title,record.livelabsId,record.wmsId,record.owner,record.searchable,...(record.details||[]).flatMap(pair=>Array.isArray(pair)?pair:[])].join(' ').toLocaleLowerCase().includes(String(contactValue).toLocaleLowerCase()));
    await expect(page.locator('#inventory-search')).toHaveValue(contactValue);
    await expect(page.locator('#inventory-count')).toHaveText(`${expectedMatches.length.toLocaleString()} records`);
    expect(expectedMatches.length).toBeLessThan(inventory.records.length);
    await page.locator('#inventory-search').fill('');
  }
  await expect(page.locator('.inventory-filter-disclosure')).toHaveCount(0);
  await expect(page.locator('.inventory-filter-group')).toHaveCount(3);
  await expect(page.locator('.inventory-filter-group legend')).toHaveText(['Find and review','Publishing','Ownership and cleanup']);
  await page.locator('#inventory-scope').selectOption('public');
  await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.filter(r=>String(r.publishType||'').toLowerCase()==='public'&&String(r.publishStatus||'').toLowerCase()==='published').length.toLocaleString()} records`);
  await page.locator('#inventory-scope').selectOption('all');
  await expect(page.locator('#inventory-count')).toHaveText(`${inventory.records.length.toLocaleString()} records`);
  await page.locator('#inventory-cleanup-queue').selectOption({label:'Removal requests'});
  const requests=inventory.records.filter(r=>r.cleanupQueues.includes('Removal requests'));
  await expect(page.locator('#inventory-count')).toHaveText(`${requests.length.toLocaleString()} records`);
  await page.locator('[data-manage-key]').first().click();
  await expect(page.locator('#review-current')).toContainText('Source retirement confirmed: no');
  expect(scriptErrors).toEqual([]);
  await page.screenshot({path:testInfo.outputPath('cleanup-inventory.png'),fullPage:true});
});

test('Admin missing-contact queue prioritizes the main author and groups secondary contacts', async ({page}, testInfo) => {
  const unauthenticated = await page.request.get(`${baseURL}/admin/inventory/author-contributor-gaps`);
  expect(unauthenticated.ok()).toBe(true);
  expect(await unauthenticated.text()).toContain('Admin sign in');
  expect((await page.request.get(`${baseURL}/api/admin/inventory`)).status()).toBe(401);

  const login = await page.request.post(`${baseURL}/api/admin/login`, {
    data: {username:'regression-reviewer',password}, headers: {Origin:baseURL}
  });
  expect(login.ok()).toBe(true);
  const records = [
    {livelabsId:'gap-1',wmsId:'family-1',title:'Main author and additional contact missing',type:'Workshop',category:'OCI',owner:'Platform Team',publishType:'Public',publishStatus:'Published',status:'Quarterly QA',details:[['Owner Group','Platform Team'],['WMS Last Update','2026-11-07T01:22:34Z']]},
    {livelabsId:'gap-2',wmsId:'family-2',title:'Main author missing, support contact available',type:'Sprint',category:'Database',owner:'alex.author@example.com',publishType:'Public',publishStatus:'Published',status:'Quarterly QA',details:[['Support Contact Email','support@example.com'],['Acknowledgement Contributors','Taylor Contributor']]},
    {livelabsId:'gap-3',wmsId:'family-3',title:'Author present, no additional contact',type:'Workshop',category:'OCI',owner:'casey.author@example.com',publishType:'Private',publishStatus:'Draft',status:'In progress',details:[['Owner Email','casey.author@example.com'],['Owner Group','DB Product Management']]},
    {livelabsId:'gap-4',wmsId:'family-4',title:'Second author present, no additional contact',type:'Workshop',category:'Database',owner:'jordan.author@example.com',publishType:'Public',publishStatus:'Published',status:'Quarterly QA',details:[['Owner Email','jordan.author@example.com']]},
    {livelabsId:'gap-5',wmsId:'family-5',title:'Technical contact available',type:'Workshop',category:'OCI',owner:'casey.author@example.com',publishType:'Public',publishStatus:'Published',status:'Quarterly QA',details:[['Owner Email','casey.author@example.com'],['Tech Contact Email','tech@example.com']]},
    {livelabsId:'covered-6',wmsId:'family-6',title:'Both additional contacts available',type:'Workshop',category:'OCI',owner:'casey.author@example.com',publishType:'Public',publishStatus:'Published',status:'Quarterly QA',details:[['Owner Email','casey.author@example.com'],['Support Contact Email','support@example.com'],['Tech Contact Email','tech@example.com']]}
  ];
  for (let index=7;index<=15;index++) records.push({
    livelabsId:`gap-${index}`,wmsId:`family-${index}`,title:`Unassigned author ${index}`,type:'Sprint',category:'Database',owner:'Platform Team',publishType:'Public',publishStatus:'Published',status:'Quarterly QA',details:[['Owner Group','Platform Team']]
  });
  await page.route('**/api/admin/inventory', route => route.fulfill({
    status:200,contentType:'application/json',body:JSON.stringify({records,metadata:{snapshot_date:'2026-11-12'}})
  }));
  await page.goto(`${baseURL}/admin/inventory`);
  await page.getByRole('link',{name:'Missing contact'}).click();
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
  await expect(page.locator('#gap-type option').filter({hasText:/^unknown$/i})).toHaveCount(0);
  const gapsHtml = fs.readFileSync(path.join(root,'dev/admin/author-contributor-gaps.html'),'utf8');
  expect(gapsHtml).not.toMatch(/class="coverage-results-toolbar\s+<div/);
  const inventoryHtml = fs.readFileSync(path.join(root,'dev/admin/inventory.html'),'utf8');
  expect(inventoryHtml).not.toMatch(/class="inventory-table-tools\s+<div/);
  await expect(page.locator('.coverage-results-toolbar')).toBeVisible();
  await expect(page.locator('#author-contributor-sort, #author-contributor-sort-direction')).toHaveCount(0);
  const coverageTitle = page.locator('#author-contributor-table th[data-coverage-sort-key="title"] button');
  await coverageTitle.click();
  await expect(coverageTitle.locator('xpath=..')).toHaveAttribute('aria-sort','descending');
  await coverageTitle.click();
  await expect(coverageTitle.locator('xpath=..')).toHaveAttribute('aria-sort','ascending');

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
  await page.getByText('Export visible rows',{exact:true}).click();
  await page.getByRole('button',{name:'CSV (.csv)'}).click();
  const download = await downloadPromise;
  await expect(page.locator('.coverage-table-tools .table-export-dropdown')).not.toHaveAttribute('open');
  expect(download.suggestedFilename()).toMatch(/missing-contact-11-rows\.csv$/);
  const outputPath = await download.path();
  const csv = fs.readFileSync(outputPath,'utf8');
  expect(csv).toContain('Main author missing');
  expect(csv).toContain('Additional contact emails');
  expect(csv).not.toContain('Acknowledgement contributors');
  await page.locator('#author-contributor-clear').click();

  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:1000});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`page overflows at ${width}`).toBe(true);
    const toolbarBox=await page.locator('.coverage-results-toolbar').evaluate(element=>({height:element.getBoundingClientRect().height,children:[...element.children].map(child=>({className:child.className,height:child.getBoundingClientRect().height,scrollWidth:child.scrollWidth,clientWidth:child.clientWidth}))}));
    expect(toolbarBox.height,`table controls should stay compact at ${width}: ${JSON.stringify(toolbarBox)}`).toBeLessThan(width < 700 ? 260 : 90);
    if (width >= 1100) expect(await page.locator('.coverage-table-wrap').evaluate(element=>element.scrollWidth<=element.clientWidth+1),'table should fit the desktop content width').toBe(true);
    await page.screenshot({path:testInfo.outputPath(`author-contributor-gaps-${width}.png`),fullPage:true,animations:'disabled'});
  }
});
