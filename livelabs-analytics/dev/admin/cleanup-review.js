(() => {
  const statuses = {todo: 'To do', in_progress: 'In progress', reviewed: 'Reviewed', wms_updated: 'WMS updated'};
  const retirements = {retire_now: 'Retire now', at_risk: 'At risk of retirement', retired: 'Retired'};
  const findingStatuses = {open: 'Open', verification_required: 'Verification required', resolved: 'Resolved'};
  const keyFor = record => record.dashboardGovernance?.recordKey || '';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : '—';
  const options = (entries, first, selected = '') => {
    const values = first == null ? entries : [['', first], ...entries];
    return values.map(([key, label]) => `<option value="${escape(key)}"${String(selected) === String(key) ? ' selected' : ''}>${escape(label)}</option>`).join('');
  };
  const retirementFor = (record, item) => {
    if (item) return item.retirementStatus || '';
    if (record.review?.sourceRetirementConfirmed) return 'retired';
    if (record.retirementDecision?.state === 'approved_retirement') return 'retire_now';
    return ['lifecycle', 'retirement'].includes(record.review?.queue)
      || ['strict', 'broad', 'risk', 'watch'].includes(record.review?.demandTier) ? 'at_risk' : '';
  };

  async function read(path, init) {
    const response = await fetch(`/api/admin/${path}`, {cache:'no-store', credentials:'same-origin', ...init});
    if (response.status === 401) { location.replace('/admin'); throw new Error('Sign in again to continue.'); }
    const payload = await response.json();
    if (!response.ok) {
      const error = new Error(payload.error || `Unable to complete this request (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function recordLink(record) {
    try {
      const url = new URL(record.dashboardRecordUrl, location.origin);
      if (record.dashboardGovernance?.visible && url.origin === location.origin && /^\/search(?:\/index\.html)?\/?$/.test(url.pathname)
          && (url.searchParams.has('livelabs_id') || url.searchParams.has('content_key'))) {
        return `<a class="cleanup-action" href="${escape(url.pathname + url.search)}">Open dashboard details</a>`;
      }
    } catch {}
    return `<p class="cleanup-link-reason">${escape(record.dashboardLinkReason || 'Dashboard details unavailable for this record.')}</p>`;
  }

  function findingFields(finding = {}, index = 1, types = []) {
    const selectedCode = finding.typeCode || types.find(item => item.label === finding.type)?.code || '';
    const legacy = !selectedCode && finding.type ? `<option value="__legacy__" selected>Saved legacy type: ${escape(finding.type)}</option>` : '<option value="">Choose a finding type</option>';
    const priority = types.find(item => item.code === selectedCode)?.priority || finding.priority || 'P2';
    return `<fieldset class="cleanup-finding" data-finding-id="${escape(finding.id || '')}" data-legacy-type="${escape(selectedCode ? '' : finding.type || '')}" data-legacy-priority="${escape(selectedCode ? '' : finding.priority || '')}">
      <legend>Finding ${index}</legend>
      <div class="cleanup-fields">
        <label>Title<input name="title" value="${escape(finding.title)}" required maxlength="120"></label>
        <label>Finding type<select name="typeCode" required>${legacy}${types.map(item => `<option value="${escape(item.code)}"${item.code === selectedCode ? ' selected' : ''}>${escape(item.label)} (${escape(item.priority)})</option>`).join('')}</select></label>
        <label>Priority<span class="cleanup-priority-preview" data-finding-priority="${escape(priority)}">${escape(priority)}</span></label>
        <label>Finding status<select name="findingStatus">${options(Object.entries(findingStatuses), null, finding.status || 'open')}</select></label>
        <label>Location<input name="location" value="${escape(finding.location)}" placeholder="Lab, step, or heading" maxlength="240"></label>
        <label>Matching Jenkins issue code (optional)<input name="duplicateJenkinsCode" value="${escape(finding.duplicateJenkinsCode)}" maxlength="80"></label>
        <label class="cleanup-wide">Author-facing explanation and requested fix<textarea name="description" rows="3" maxlength="1000" required>${escape(finding.description)}</textarea></label>
      </div>
      <button type="button" data-remove-finding>Remove finding</button>
    </fieldset>`;
  }

  function mountEditor(host, record, state, onSaved) {
    const recordKey = keyFor(record);
    const item = state.items?.[recordKey] || {};
    const session = state.session || {};
    const currentRetirement = retirementFor(record, state.items?.[recordKey]);
    const protectedRetirement = currentRetirement === 'retired';
    const visibleRetirements = Object.entries(retirements).filter(([key]) =>
      key === currentRetirement || key === 'at_risk' || (key !== 'retired' || record.review?.sourceRetirementConfirmed));
    const last = item.updatedAt ? `Last saved ${date(item.updatedAt)} by ${item.updatedBy || 'Unknown'}` : '';
    const history = [...(item.history || [])].reverse();
    host.innerHTML = `<div class="cleanup-editor-head"><div><h3>Cleanup review</h3><p class="cleanup-note" data-cleanup-revision>${escape(last)}</p></div>${recordLink(record)}</div>
      <form class="cleanup-editor">
        <div class="cleanup-fields">
          <label>Review status<select name="status">${options(Object.entries(statuses), 'No status', item.status)}</select></label>
          <label>Retirement status<select name="retirementStatus"${protectedRetirement ? ' disabled' : ''}>${options(visibleRetirements, 'No retirement status', currentRetirement)}</select></label>
          <label class="cleanup-check"><input type="checkbox" name="inReview"${item.inReview ? ' checked' : ''}> In review</label>
        </div>

        <label>Author-facing review explanation<textarea name="authorNote" rows="3" maxlength="2000">${escape(item.authorNote)}</textarea></label>
        <section aria-label="Manual QA findings"><h4>Manual QA findings</h4>
          <p class="cleanup-note">Write instructions the author can act on. Keep credentials, sensitive screenshots, and private evidence out of these fields.</p>
          <div data-cleanup-findings>${(item.findings || []).map((finding, index) => findingFields(finding, index + 1, state.findingTypes || [])).join('')}</div>
          <button type="button" data-add-finding>Add finding</button>
        </section>
        <div class="cleanup-save"><button type="submit">Save cleanup review</button><button type="button" data-reload-review hidden>Reload latest review</button><p role="status" aria-live="polite"></p></div>
      </form>
      ${history.length ? `<details class="cleanup-history"><summary>Review history (${history.length})</summary><ol>${history.map(change =>
        `<li><strong>${escape(date(change.at))}</strong> · ${escape(change.actor || 'Unknown')}<br>
        ${escape(statuses[change.status] || (change.inReview ? 'In review' : 'No status'))}
        ${change.retirementStatus ? ` · ${escape(retirements[change.retirementStatus] || change.retirementStatus)}` : ''}
        · ${escape(change.findingCount ?? 0)} findings</li>`).join('')}</ol></details>` : ''}
    `;
    const form = host.querySelector('form');
    const findings = host.querySelector('[data-cleanup-findings]');
    const status = form.querySelector('[role="status"]');
    const submit = form.querySelector('[type=submit]');
    const reload = form.querySelector('[data-reload-review]');
    if (!recordKey || state.error || !session.role) {
      form.querySelectorAll('input, select, textarea, button').forEach(control => { control.disabled = true; });
      status.textContent = state.error || (!session.role ? 'Sign in to edit cleanup reviews.' : 'This item has no stable identity for cleanup review.');
      return;
    }
    reload.addEventListener('click', async () => {
      if (!confirm('Reload the latest review and discard your unsaved changes?')) return;
      reload.disabled = true;
      try {
        const latest = await read('cleanup-review');
        Object.assign(state, latest);
        onSaved?.(state.items[recordKey]);
        mountEditor(host, record, state, onSaved);
        (host.querySelector('select:not([disabled])') || host.querySelector('[role="status"]')).focus({preventScroll:true});
      } catch (error) {
        status.textContent = error.message;
        reload.disabled = false;
      }
    });
    form.addEventListener('click', event => {
      const add = event.target.closest('[data-add-finding]');
      if (add) {
        findings.insertAdjacentHTML('beforeend', findingFields({}, findings.children.length + 1, state.findingTypes || []));
        findings.lastElementChild.querySelector('input')?.focus();
      }
      const remove = event.target.closest('[data-remove-finding]');
      if (remove) {
        remove.closest('fieldset').remove();
        Array.from(findings.children).forEach((entry, index) => { entry.querySelector('legend').textContent = `Finding ${index + 1}`; });
        form.querySelector('[data-add-finding]').focus();
      }
    });
    form.addEventListener('change', event => {
      const select = event.target.closest('[name="typeCode"]');
      if (!select) return;
      const definition = (state.findingTypes || []).find(item => item.code === select.value);
      const preview = select.closest('fieldset')?.querySelector('[data-finding-priority]');
      if (preview && definition) { preview.dataset.findingPriority = definition.priority; preview.textContent = definition.priority; }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const formData = new FormData(form);
      const body = {
        recordKey, revision: item.revision ?? 0, inReview: formData.has('inReview'),
        status: formData.get('status'), retirementStatus: formData.get('retirementStatus'),
        authorNote: formData.get('authorNote').trim(),
        findings: Array.from(findings.children).map(entry => {
          const typeCode = entry.querySelector('[name=typeCode]').value;
          const legacy = typeCode === '__legacy__';
          return {
            id: entry.dataset.findingId, title: entry.querySelector('[name=title]').value.trim(),
            typeCode: legacy ? '' : typeCode, type: legacy ? entry.dataset.legacyType : '',
            priority: legacy ? entry.dataset.legacyPriority : '', status: entry.querySelector('[name=findingStatus]').value,
            location: entry.querySelector('[name=location]').value.trim(), description: entry.querySelector('[name=description]').value.trim(),
            duplicateJenkinsCode: entry.querySelector('[name=duplicateJenkinsCode]').value.trim(),
          };
        }),
      };
      submit.disabled = true;
      status.textContent = 'Saving…';
      try {
        const {csrf} = await read('session');
        const {item: saved} = await read('cleanup-review', {
          method:'POST', headers:{'Content-Type':'application/json', 'X-CSRF-Token':csrf}, body:JSON.stringify(body),
        });
        state.items[recordKey] = saved;
        onSaved?.(saved);
        mountEditor(host, record, state, onSaved);
        host.querySelector('button[type=submit]')?.focus({preventScroll:true});
        host.querySelector('[role="status"]').textContent = 'Cleanup review saved.';
      } catch (error) {
        status.textContent = error.message;
        reload.hidden = error.status !== 409;
        submit.disabled = error.status === 409;
      }
    });
  }

  window.LiveLabsCleanup = {statuses, retirements, keyFor, escape, date, options, retirementFor, read, mountEditor};
})();
