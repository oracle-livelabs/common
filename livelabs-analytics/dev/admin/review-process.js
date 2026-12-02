(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const normalized = value => String(value || '').trim().toLocaleLowerCase();
  const priorityLabels = {P1:'P1 · urgent',P2:'P2 · fix next',P3:'P3 · minor'};
  let csrf = '', timer = null, definitions = [], records = [], selected = null, cleanupState = {items:{}};

  function message(text) { $('review-message').textContent = text; }
  function findingMessage(text) { $('finding-form-message').textContent = text; }
  function codeFor(label) {
    const base = String(label || '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40) || 'finding';
    let code = base, suffix = 2;
    while (definitions.some(item => item.code === code)) code = base.slice(0, Math.max(1, 39 - String(suffix).length)) + '_' + suffix++;
    return code;
  }
  function tabs() {
    const all = [...document.querySelectorAll('[role="tab"][aria-controls]')];
    const activate = (tab, focus = false) => {
      all.forEach(item => {
        const active = item === tab;
        item.setAttribute('aria-selected', String(active));
        item.tabIndex = active ? 0 : -1;
        $(item.getAttribute('aria-controls')).hidden = !active;
      });
      if (focus) tab.focus();
    };
    all.forEach((tab,index) => {
      tab.addEventListener('click', () => activate(tab));
      tab.addEventListener('keydown', event => {
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length;
        activate(all[next], true);
      });
    });
  }
  async function api(path, payload) {
    const options = payload ? {method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(payload)} : {};
    const response = await fetch('/api/admin/' + path, Object.assign({credentials:'same-origin'}, options));
    const expires = Number(response.headers.get('X-Session-Expires'));
    if (Number.isFinite(expires) && expires > 0) {
      clearTimeout(timer); timer = setTimeout(() => location.replace('/admin'), Math.max(0, expires * 1000 - Date.now()));
    }
    if (response.status === 401) { location.replace('/admin'); throw new Error('Your Admin session expired. Sign in again.'); }
    const data = await response.json();
    if (!response.ok) { const error = new Error(data.error || 'Request failed.'); error.status = response.status; throw error; }
    return data;
  }
  const typeCounts = () => {
    const counts = {};
    Object.values(cleanupState.items || {}).forEach(item => (item.findings || []).forEach(finding => {
      if (finding.typeCode) counts[finding.typeCode] = (counts[finding.typeCode] || 0) + 1;
    }));
    return counts;
  };
  function priorityChip(priority) {
    const key = Object.hasOwn(priorityLabels, priority) ? priority : 'P2';
    return `<span class="review-priority-chip" data-priority="${key}">${esc(priorityLabels[key])}</span>`;
  }
  function renderTypeOptions() {
    const select = $('finding-type-select'), current = select.value;
    select.innerHTML = '<option value="">Choose a finding type</option>' + definitions.map(item => `<option value="${esc(item.code)}">${esc(item.label)} (${esc(item.priority)})</option>`).join('');
    if (definitions.some(item => item.code === current)) select.value = current;
    updateFindingPriority();
  }
  function renderTypes() {
    const counts = typeCounts(), body = $('finding-type-rows');
    $('finding-type-count').textContent = `${definitions.length} ${definitions.length === 1 ? 'type' : 'types'}`;
    if (!definitions.length) body.innerHTML = '<tr><td colspan="6">No finding types yet. Create the first one above.</td></tr>';
    else body.innerHTML = definitions.map(item => {
      const count = counts[item.code] || 0;
      const locked = count > 0 ? ' disabled title="Remove assigned findings before changing this type name or priority."' : '';
      return `<tr><td><code>${esc(item.code)}</code></td><td><strong>${esc(item.label)}</strong>${count ? '<div class="review-type-locked">Name and priority are locked while assigned.</div>' : ''}</td><td>${priorityChip(item.priority)}</td><td>${esc(item.description)}</td><td>${count}</td><td><button type="button" data-edit-type="${esc(item.code)}">Edit</button><button type="button" data-delete-type="${esc(item.code)}"${count ? ' disabled title="Remove assigned findings first."' : ''}>Delete</button></td></tr>`;
    }).join('');
    renderTypeOptions();
  }
  function recordKey(record) { return record?.dashboardGovernance?.recordKey || ''; }
  function recordType(record) { return normalized(record?.type); }
  function itemFor(record) { return cleanupState.items?.[recordKey(record)] || {}; }
  function recordDetailsUrl(record) {
    const params = new URLSearchParams();
    if (record?.livelabsId != null && String(record.livelabsId)) params.set('livelabs_id', String(record.livelabsId));
    if (record?.wmsId != null && String(record.wmsId)) params.set('wms_id', String(record.wmsId));
    return '/search/?' + params.toString();
  }
  function resultRows() {
    const query = normalized($('finding-item-search').value);
    if (query.length < 2) return [];
    return records.filter(record => ['workshop','sprint'].includes(recordType(record))
      && [record.title,record.livelabsId,record.wmsId,record.owner,record.category].some(value => normalized(value).includes(query)))
      .slice(0,8);
  }
  function renderItemResults() {
    const box = $('finding-item-results'), query = normalized($('finding-item-search').value), matches = resultRows();
    if (!query) { box.innerHTML = '<p>Search by title or LiveLabs ID.</p>'; return; }
    if (query.length < 2) { box.innerHTML = '<p>Enter at least two characters.</p>'; return; }
    if (!matches.length) { box.innerHTML = '<p>No published workshop or sprint matches that search.</p>'; return; }
    box.innerHTML = matches.map(record => `<button type="button" role="option" aria-selected="${selected && String(selected.livelabsId) === String(record.livelabsId) ? 'true' : 'false'}" data-select-id="${esc(record.livelabsId)}"><strong>${esc(record.title || 'Untitled')}</strong><span>LiveLabs ${esc(record.livelabsId || '—')} · ${esc(record.type || 'Item')}</span></button>`).join('');
  }
  function showSelected(record) {
    selected = record || null;
    const host = $('finding-selected-item');
    if (!selected) { host.hidden = true; $('finding-save').disabled = true; renderItemResults(); return; }
    host.innerHTML = `<strong>${esc(selected.title || 'Untitled')}</strong><span>LiveLabs ${esc(selected.livelabsId || '—')} · ${esc(selected.type || 'Item')}</span>`;
    host.hidden = false;
    $('finding-save').disabled = !definitions.length || !$('finding-type-select').value;
    renderItemResults();
  }
  function updateFindingPriority() {
    const definition = definitions.find(item => item.code === $('finding-type-select').value);
    const chip = $('finding-priority-preview');
    chip.dataset.priority = definition?.priority || 'P1';
    chip.textContent = definition ? priorityLabels[definition.priority] : 'Choose a type';
    $('finding-save').disabled = !selected || !definition;
  }
  function flattenedFindings() {
    return Object.entries(cleanupState.items || {}).flatMap(([key,item]) => {
      const record = records.find(value => recordKey(value) === key);
      if (!record) return [];
      return (item.findings || []).map(finding => ({record,item,finding}));
    });
  }
  function renderAssignments() {
    const query = normalized($('finding-assignment-search').value), priority = $('finding-priority-filter').value;
    const rows = flattenedFindings().filter(row => (!priority || row.finding.priority === priority)
      && (!query || [row.record.title,row.record.livelabsId,row.finding.type,row.finding.title,row.finding.location,row.finding.description].some(value => normalized(value).includes(query))))
      .sort((a,b) => String(a.record.title || '').localeCompare(String(b.record.title || ''),undefined,{sensitivity:'base'})
        || String(a.finding.type || '').localeCompare(String(b.finding.type || ''),undefined,{sensitivity:'base'}));
    $('assigned-finding-count').textContent = `${rows.length} ${rows.length === 1 ? 'finding' : 'findings'}`;
    const body = $('finding-assignment-rows');
    if (!rows.length) { body.innerHTML = `<tr><td colspan="8">${flattenedFindings().length ? 'No findings match these filters.' : 'No manual findings have been assigned.'}</td></tr>`; return; }
    body.innerHTML = rows.map(({record,finding}) => `<tr data-livelabs-id="${esc(record.livelabsId)}"><td><strong>${esc(record.title || 'Untitled')}</strong></td><td>${esc(record.livelabsId || '—')}</td><td>${esc(finding.type || 'Legacy finding')}</td><td>${priorityChip(finding.priority)} <span>${esc(finding.title)}</span></td><td>${esc(({open:'Open',verification_required:'Verification required',resolved:'Resolved'})[finding.status] || finding.status || 'Open')}</td><td>${esc(finding.location || '—')}</td><td><a href="${esc(recordDetailsUrl(record))}">Open details</a></td><td><button type="button" data-edit-finding="${esc(finding.id)}" data-livelabs-id="${esc(record.livelabsId)}">Edit</button><button type="button" data-remove-finding="${esc(finding.id)}" data-livelabs-id="${esc(record.livelabsId)}">Remove</button></td></tr>`).join('');
  }
  function resetTypeForm() {
    $('finding-type-form').reset();
    $('finding-type-edit-code').value = '';
    $('finding-type-label').disabled = false;
    $('finding-type-priority').disabled = false;
    $('finding-type-priority').value = 'P2';
    $('finding-type-save').textContent = 'Create finding type';
    $('finding-type-cancel').hidden = true;
    updateTypePriorityPreview();
  }
  function updateTypePriorityPreview() {
    const priority = $('finding-type-priority').value || 'P2', chip = $('finding-type-priority-preview');
    chip.dataset.priority = priority;
    chip.textContent = priorityLabels[priority];
  }
  function editType(code) {
    const definition = definitions.find(item => item.code === code);
    if (!definition) return;
    const assigned = typeCounts()[code] || 0;
    $('finding-type-edit-code').value = code;
    $('finding-type-label').value = definition.label;
    $('finding-type-label').disabled = assigned > 0;
    $('finding-type-priority').value = definition.priority;
    $('finding-type-priority').disabled = assigned > 0;
    $('finding-type-description').value = definition.description;
    $('finding-type-save').textContent = 'Save changes';
    $('finding-type-cancel').hidden = false;
    updateTypePriorityPreview();
    $('finding-type-label').focus();
  }
  async function persistTypes(next) {
    const saved = await api('review-types', {types:next});
    definitions = Array.isArray(saved.types) ? saved.types : [];
    renderTypes(); renderAssignments();
    return definitions;
  }
  $('finding-type-label').addEventListener('input', updateTypePriorityPreview);
  $('finding-type-priority').addEventListener('change', updateTypePriorityPreview);
  $('finding-type-cancel').addEventListener('click', resetTypeForm);
  $('finding-type-form').addEventListener('submit', async event => {
    event.preventDefault();
    const label = $('finding-type-label').value.trim(), description = $('finding-type-description').value.trim();
    const editedCode = $('finding-type-edit-code').value;
    const code = editedCode || codeFor(label);
    const previous = definitions;
    const next = editedCode
      ? definitions.map(item => item.code === code ? {...item,label,priority:$('finding-type-priority').value,description} : item)
      : [...definitions,{code,label,priority:$('finding-type-priority').value,description}];
    try {
      await persistTypes(next); resetTypeForm(); message('Finding types saved.');
    } catch (error) { definitions = previous; renderTypes(); message('Could not save finding type: ' + error.message); }
  });
  $('finding-type-rows').addEventListener('click', async event => {
    const edit = event.target.closest('[data-edit-type]'), remove = event.target.closest('[data-delete-type]');
    if (edit) return editType(edit.dataset.editType);
    if (!remove || remove.disabled) return;
    const previous = definitions, code = remove.dataset.deleteType;
    try { await persistTypes(definitions.filter(item => item.code !== code)); resetTypeForm(); message('Finding type deleted.'); }
    catch (error) { definitions = previous; renderTypes(); message('Could not delete finding type: ' + error.message); }
  });
  $('finding-item-search').addEventListener('input', () => {
    const query = $('finding-item-search').value;
    if ($('finding-edit-id').value) resetFindingForm(false);
    $('finding-item-search').value = query;
    showSelected(null);
  });
  $('finding-item-results').addEventListener('click', event => {
    const button = event.target.closest('[data-select-id]');
    if (!button) return;
    showSelected(records.find(record => String(record.livelabsId) === button.dataset.selectId));
    if (selected) $('finding-type-select').focus();
  });
  $('finding-type-select').addEventListener('change', updateFindingPriority);
  $('finding-assignment-search').addEventListener('input', renderAssignments);
  $('finding-priority-filter').addEventListener('change', renderAssignments);
  $('finding-cancel').addEventListener('click', () => resetFindingForm(false));
  function resetFindingForm(clearSelected = false) {
    $('finding-assignment-form').reset();
    $('finding-edit-id').value = '';
    $('finding-status').value = 'open';
    $('finding-save').textContent = 'Save finding';
    $('finding-cancel').hidden = true;
    findingMessage('');
    if (clearSelected) showSelected(null); else updateFindingPriority();
  }
  function editFinding(livelabsId, findingId) {
    const record = records.find(value => String(value.livelabsId) === String(livelabsId));
    const item = record ? itemFor(record) : {};
    const finding = (item.findings || []).find(value => value.id === findingId);
    if (!record || !finding) return;
    showSelected(record);
    $('finding-item-search').value = record.title || String(record.livelabsId || '');
    $('finding-edit-id').value = finding.id;
    $('finding-type-select').value = finding.typeCode || definitions.find(value => value.label === finding.type)?.code || '';
    $('finding-title').value = finding.title || '';
    $('finding-status').value = finding.status || 'open';
    $('finding-location').value = finding.location || '';
    $('finding-description').value = finding.description || '';
    $('finding-duplicate-code').value = finding.duplicateJenkinsCode || '';
    $('finding-save').textContent = 'Update finding';
    $('finding-cancel').hidden = false;
    updateFindingPriority();
    $('assigned-findings-tab').click();
    $('finding-title').focus();
  }
  $('finding-assignment-rows').addEventListener('click', async event => {
    const edit = event.target.closest('[data-edit-finding]'), remove = event.target.closest('[data-remove-finding]');
    if (edit) return editFinding(edit.dataset.livelabsId, edit.dataset.editFinding);
    if (!remove || remove.disabled) return;
    if (!confirm('Remove this manual finding from the item?')) return;
    const record = records.find(value => String(value.livelabsId) === remove.dataset.livelabsId);
    if (!record) return;
    remove.disabled = true;
    try { await saveFinding(record, remove.dataset.findingId, null); findingMessage('Finding removed.'); }
    catch (error) { findingMessage('Could not remove finding: ' + error.message); remove.disabled = false; }
  });
  async function saveFinding(record, findingId, replacement) {
    const key = recordKey(record);
    if (!key) throw new Error('This item has no stable identity for review.');
    const item = itemFor(record);
    const findings = [...(item.findings || [])];
    const index = findings.findIndex(value => value.id === findingId);
    if (replacement) {
      if (index < 0) findings.push(replacement); else findings[index] = replacement;
    } else if (index >= 0) findings.splice(index, 1);
    const payload = {
      recordKey:key, revision:item.revision ?? 0, inReview:Boolean(item.inReview), status:item.status || '',
      retirementStatus:item.retirementStatus ?? window.LiveLabsCleanup.retirementFor(record,item),
      authorNote:item.authorNote || '', findings,
    };
    const {item:saved} = await api('cleanup-review',payload);
    cleanupState.items[key] = saved;
    renderTypes(); renderAssignments();
    return saved;
  }
  $('finding-assignment-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!selected) return;
    const definition = definitions.find(value => value.code === $('finding-type-select').value);
    if (!definition) { findingMessage('Choose a finding type.'); return; }
    const oldId = $('finding-edit-id').value;
    const finding = {
      id:oldId || (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `manual-${Date.now()}-${Math.random().toString(36).slice(2)}`),
      typeCode:definition.code, type:definition.label, priority:definition.priority, status:$('finding-status').value,
      title:$('finding-title').value.trim(), location:$('finding-location').value.trim(),
      description:$('finding-description').value.trim(), duplicateJenkinsCode:$('finding-duplicate-code').value.trim(),
    };
    const submit = $('finding-save'); submit.disabled = true; findingMessage('Saving…');
    try {
      const savedRecord = selected;
      await saveFinding(savedRecord,oldId,finding);
      resetFindingForm(false);
      $('finding-item-search').value = savedRecord.title || String(savedRecord.livelabsId || '');
      renderItemResults();
      findingMessage('Finding saved. Authors can see it on the item detail page.');
    } catch (error) { findingMessage('Could not save finding: ' + error.message); }
    finally { updateFindingPriority(); }
  });

  async function load() {
    try {
      const session = await api('session');
      csrf = session.csrf || '';
      $('identity').textContent = `Signed in as ${session.username} · session expires ${new Date(session.idleExpires * 1000).toLocaleString()}`;
      const [inventoryResponse, workspace] = await Promise.all([
        fetch('/api/admin/inventory',{credentials:'same-origin',cache:'no-store'}).then(response => {if(!response.ok)throw new Error('Inventory could not be loaded.');return response.json();}),
        api('cleanup-review'),
      ]);
      records = Array.isArray(inventoryResponse.records) ? inventoryResponse.records : [];
      cleanupState = workspace && typeof workspace === 'object' ? workspace : {items:{}};
      definitions = Array.isArray(workspace.findingTypes) ? workspace.findingTypes : [];
      renderTypes(); renderAssignments(); renderItemResults();
      message('Loaded saved finding types and manual review findings.');
    } catch (error) { message(error.message); }
  }
  tabs();
  renderTypes(); renderAssignments(); renderItemResults();
  updateTypePriorityPreview();
  load();
})();
