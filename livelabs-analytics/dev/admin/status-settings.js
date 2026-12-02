(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const priorities = {critical:'Critical', high:'High', standard:'Standard', low:'Low'};
  const colors = {critical:'red', high:'amber', standard:'blue', low:'green'};
  let csrf = '', timer = null, definitions = [], assignments = [], records = [], selected = null;
  const statusMessage = message => { $('status-message').textContent = message; };
  const normalized = value => String(value || '').trim().toLocaleLowerCase();
  const codeFor = label => {
    const base = String(label || '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40) || 'status';
    let code = base, suffix = 2;
    while (definitions.some(item => item.code === code)) code = base.slice(0, Math.max(1, 39 - String(suffix).length)) + '_' + suffix++;
    return code;
  };
  function selectTab(name, focus) {
    const tab = $(name === 'assignments' ? 'assignments-tab' : 'definitions-tab');
    document.querySelectorAll('[role="tab"][aria-controls]').forEach(button => {
      const active = button === tab;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      $(button.getAttribute('aria-controls')).hidden = !active;
    });
    if (focus) tab.focus();
  }
  const tabs = Array.from(document.querySelectorAll('[role="tab"][aria-controls]'));
  tabs.forEach((tab,index) => {
    tab.addEventListener('click', () => selectTab(tab.id === 'assignments-tab' ? 'assignments' : 'definitions'));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      let target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      selectTab(tabs[target].id === 'assignments-tab' ? 'assignments' : 'definitions', true);
    });
  });
  function setCodePreview() {
    const editing = $('status-edit-code').value;
    $('status-code-preview').textContent = editing || ($('status-label').value.trim() ? codeFor($('status-label').value) : 'Generated when saved');
    const priority = $('status-priority').value;
    const chip = $('status-color-preview');
    chip.className = 'status-priority-chip priority-' + priority;
    chip.textContent = priorities[priority] || 'Standard';
  }
  $('status-label').addEventListener('input', setCodePreview);
  $('status-priority').addEventListener('change', setCodePreview);
  async function api(path, payload) {
    const options = payload ? {method:'POST', headers:{'Content-Type':'application/json','X-CSRF-Token':csrf}, body:JSON.stringify(payload)} : {};
    const response = await fetch('/api/admin/' + path, Object.assign({credentials:'same-origin'}, options));
    const expires = Number(response.headers.get('X-Session-Expires'));
    if (Number.isFinite(expires) && expires > 0) {
      clearTimeout(timer); timer = setTimeout(() => location.replace('/admin'), Math.max(0, expires * 1000 - Date.now()));
    }
    if (response.status === 401) { location.replace('/admin'); throw new Error('Your Admin session expired. Sign in again.'); }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }
  function priorityChip(priority) {
    const key = Object.hasOwn(priorities, priority) ? priority : 'standard';
    return '<span class="status-priority-chip priority-' + key + '">' + esc(priorities[key]) + '</span>';
  }
  function assignedCount(code) { return assignments.filter(item => item.code === code).length; }
  function renderDefinitions() {
    $('definition-count').textContent = definitions.length + (definitions.length === 1 ? ' status' : ' statuses');
    const body = $('status-definition-rows');
    if (!definitions.length) { body.innerHTML = '<tr><td colspan="6">No statuses yet. Create the first cleanup status above.</td></tr>'; renderStatusOptions(); return; }
    body.innerHTML = definitions.map(item => '<tr><td><code>' + esc(item.code) + '</code></td><td><strong>' + esc(item.label) + '</strong></td><td>' + esc(item.description) + '</td><td>' + priorityChip(item.priority) + '</td><td>' + assignedCount(item.code) + '</td><td class="status-row-actions"><button type="button" data-edit-status="' + esc(item.code) + '">Edit</button><button type="button" data-delete-status="' + esc(item.code) + '"' + (assignedCount(item.code) ? ' disabled title="Remove this status from its items first."' : '') + '>Delete</button></td></tr>').join('');
    renderStatusOptions();
  }
  function renderStatusOptions() {
    const selectedCode = $('assignment-status').value;
    $('assignment-status').innerHTML = '<option value="">Choose a status</option>' + definitions.map(item => '<option value="' + esc(item.code) + '">' + esc(item.label) + '</option>').join('');
    if (definitions.some(item => item.code === selectedCode)) $('assignment-status').value = selectedCode;
    const filter = $('assignment-filter').value;
    $('assignment-filter').innerHTML = '<option value="">All statuses</option>' + definitions.map(item => '<option value="' + esc(item.code) + '">' + esc(item.label) + '</option>').join('');
    if (definitions.some(item => item.code === filter)) $('assignment-filter').value = filter;
  }
  function recordLink(record) {
    const params = new URLSearchParams();
    if (record.livelabsId != null && String(record.livelabsId)) params.set('livelabs_id', String(record.livelabsId));
    if (record.wmsId != null && String(record.wmsId)) params.set('wms_id', String(record.wmsId));
    return '/search/?' + params.toString();
  }
  function resultRows() {
    const query = normalized($('item-search').value);
    if (query.length < 2) return [];
    return records.filter(record => ['workshop','sprint'].includes(normalized(record.type))
      && [record.title,record.livelabsId,record.wmsId,record.owner,record.category].some(value => normalized(value).includes(query)))
      .slice(0,8);
  }
  function renderItemResults() {
    const matches = resultRows();
    const box = $('item-results');
    if (!normalized($('item-search').value)) { box.innerHTML = '<p>Start with an item in the Disable now table. Search its title or LiveLabs ID.</p>'; return; }
    if (!matches.length) { box.innerHTML = '<p>No published workshop or sprint matches that search.</p>'; return; }
    box.innerHTML = matches.map(record => '<button type="button" role="option" aria-selected="' + (selected && selected.livelabsId === record.livelabsId ? 'true' : 'false') + '" data-select-id="' + esc(record.livelabsId) + '"><strong>' + esc(record.title || 'Untitled') + '</strong><span>LiveLabs ' + esc(record.livelabsId || '—') + ' · ' + esc(record.type) + '</span></button>').join('');
  }
  function renderAssignments() {
    const query = normalized($('assignment-search').value), codeFilter = $('assignment-filter').value;
    const visible = assignments.map(item => {
      const record = records.find(value => String(value.livelabsId) === String(item.livelabsId));
      const definition = definitions.find(value => value.code === item.code);
      return {item:item, record:record, definition:definition};
    }).filter(row => row.record && row.definition && (!codeFilter || row.item.code === codeFilter)
      && (!query || [row.record.title,row.record.livelabsId,row.record.type,row.definition.label,row.definition.description].some(value => normalized(value).includes(query))))
      .sort((a,b) => String(a.record.title || '').localeCompare(String(b.record.title || ''),undefined,{sensitivity:'base'}));
    $('assignment-count').textContent = visible.length + (visible.length === 1 ? ' assigned item' : ' assigned items');
    const body = $('status-assignment-rows');
    if (!visible.length) { body.innerHTML = '<tr><td colspan="7">' + (assignments.length ? 'No assignments match these filters.' : 'No items have a status yet.') + '</td></tr>'; return; }
    body.innerHTML = visible.map(row => '<tr><td><strong>' + esc(row.record.title) + '</strong></td><td>' + esc(row.record.livelabsId) + '</td><td>' + esc(row.record.type) + '</td><td>' + priorityChip(row.definition.priority) + ' <span class="status-label">' + esc(row.definition.label) + '</span></td><td>' + esc(row.definition.description) + '</td><td><a href="' + esc(recordLink(row.record)) + '">Open details</a></td><td><button type="button" data-remove-assignment="' + esc(row.item.livelabsId) + '">Remove</button></td></tr>').join('');
  }
  function resetStatusForm() {
    $('status-edit-code').value = '';
    $('status-form').reset();
    $('status-priority').value = 'standard';
    $('status-save').textContent = 'Create status';
    $('status-cancel').hidden = true;
    setCodePreview();
  }
  function editStatus(code) {
    const item = definitions.find(value => value.code === code);
    if (!item) return;
    $('status-edit-code').value = item.code;
    $('status-label').value = item.label;
    $('status-description').value = item.description;
    $('status-priority').value = item.priority;
    $('status-save').textContent = 'Save changes';
    $('status-cancel').hidden = false;
    setCodePreview();
    $('status-label').focus();
  }
  async function saveState() {
    const saved = await api('status-state',{statusDefinitions:definitions,statusAssignments:assignments});
    statusMessage('Saved ' + saved.statusDefinitions + ' statuses and ' + saved.assignments + ' item assignments to ' + saved.sourceFile + '.');
  }
  $('status-form').addEventListener('submit', async event => {
    event.preventDefault();
    const label = $('status-label').value.trim(), description = $('status-description').value.trim(), priority = $('status-priority').value;
    const previousCode = $('status-edit-code').value;
    const code = previousCode || codeFor(label);
    if (!label || !description) return;
    const old = definitions.find(item => item.code === code);
    const next = {code:code,label:label,description:description,priority:priority,color:colors[priority]};
    if (old) definitions = definitions.map(item => item.code === code ? next : item); else definitions.push(next);
    try { await saveState(); renderDefinitions(); renderAssignments(); resetStatusForm(); }
    catch (error) { if (old) definitions = definitions.map(item => item.code === code ? old : item); else definitions = definitions.filter(item => item.code !== code); statusMessage('Could not save status: ' + error.message); }
  });
  $('status-cancel').addEventListener('click', resetStatusForm);
  $('status-definition-rows').addEventListener('click', async event => {
    const edit = event.target.closest('[data-edit-status]'), remove = event.target.closest('[data-delete-status]');
    if (edit) return editStatus(edit.dataset.editStatus);
    if (!remove) return;
    const code = remove.dataset.deleteStatus;
    if (assignedCount(code)) return;
    const previous = definitions;
    definitions = definitions.filter(item => item.code !== code);
    try { await saveState(); renderDefinitions(); renderAssignments(); statusMessage('Status deleted.'); }
    catch (error) { definitions = previous; renderDefinitions(); statusMessage('Could not delete status: ' + error.message); }
  });
  $('item-search').addEventListener('input', () => { selected = null; $('selected-item').hidden = true; $('assignment-save').disabled = true; renderItemResults(); });
  $('item-results').addEventListener('click', event => {
    const button = event.target.closest('[data-select-id]');
    if (!button) return;
    selected = records.find(record => String(record.livelabsId) === button.dataset.selectId) || null;
    if (!selected) return;
    $('selected-item').innerHTML = '<strong>' + esc(selected.title) + '</strong><span>LiveLabs ' + esc(selected.livelabsId) + ' · ' + esc(selected.type) + '</span>';
    $('selected-item').hidden = false;
    $('assignment-save').disabled = !definitions.length || !$('assignment-status').value;
    renderItemResults();
    $('assignment-status').focus();
  });
  $('assignment-status').addEventListener('change', () => { $('assignment-save').disabled = !selected || !$('assignment-status').value; });
  $('assignment-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!selected || !$('assignment-status').value) return;
    const previous = assignments;
    assignments = assignments.filter(item => String(item.livelabsId) !== String(selected.livelabsId));
    assignments.push({livelabsId:String(selected.livelabsId),code:$('assignment-status').value});
    try { await saveState(); renderDefinitions(); renderAssignments(); statusMessage('Status assigned to ' + selected.title + '.'); selected = null; $('selected-item').hidden = true; $('item-search').value = ''; $('assignment-save').disabled = true; renderItemResults(); }
    catch (error) { assignments = previous; statusMessage('Could not assign status: ' + error.message); }
  });
  $('assignment-search').addEventListener('input',renderAssignments);
  $('assignment-filter').addEventListener('change',renderAssignments);
  $('status-assignment-rows').addEventListener('click', async event => {
    const button = event.target.closest('[data-remove-assignment]');
    if (!button) return;
    const previous = assignments;
    assignments = assignments.filter(item => String(item.livelabsId) !== button.dataset.removeAssignment);
    try { await saveState(); renderDefinitions(); renderAssignments(); statusMessage('Status removed from item.'); }
    catch (error) { assignments = previous; renderAssignments(); statusMessage('Could not remove status: ' + error.message); }
  });
  async function load() {
    try {
      const session = await api('session');
      csrf = session.csrf || '';
      $('identity').textContent = 'Signed in as ' + session.username + ' · session expires ' + new Date(session.idleExpires * 1000).toLocaleString();
      const [saved, inventory] = await Promise.all([api('status-state'), fetch('/inventory/data/public_portfolio_inventory.json',{credentials:'same-origin'}).then(response => {if(!response.ok)throw new Error('Public inventory could not be loaded.');return response.json();})]);
      definitions = Array.isArray(saved.state && saved.state.statusDefinitions) ? saved.state.statusDefinitions : [];
      assignments = Array.isArray(saved.state && saved.state.statusAssignments) ? saved.state.statusAssignments : [];
      records = Array.isArray(inventory.records) ? inventory.records : [];
      renderDefinitions(); renderAssignments(); renderItemResults();
      statusMessage(saved.state ? 'Loaded saved status settings.' : 'Create a status before assigning it to an item.');
    } catch (error) { statusMessage(error.message); }
  }
  $('status-priority').value = 'standard';
  setCodePreview();
  load();
})();
