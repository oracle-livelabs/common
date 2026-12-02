"""Loopback admin service. Private pages and APIs require a server-issued session.

Run --configure once to choose credentials, then run normally. No default password.
Cleanup review state remains in local SQLite; dashboard statuses are saved to a tracked
project JSON file for pull-request review. Production requires an approved HTTPS
gateway and identity-provider integration.
"""
import argparse
import getpass
import gzip
import hashlib
import hmac
import json
import math
import mimetypes
import os
import re
import secrets
import sqlite3
import threading
import time
from datetime import datetime, timezone, timedelta
from contextlib import contextmanager
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, parse_qs, urlencode
from admin_data import identity, provenance, validate_snapshot
from dashboard_policy import read_policy, eligible as dashboard_eligible, admin_inventory, save_decision, save_review_decision, record_key
from dashboard_audit import table_audit
from importlib.util import module_from_spec, spec_from_file_location
from author_reports import normalize_evidence, enrich_merge, load_evidence
from qa_validity import qa_validity
from jenkins_reports import reports as saved_jenkins_reports, report_directory, report_file, report_csp, apply_list_operations
from admin_shell import admin_page, report_page
from admin_accounts import initialize_accounts, password_digest, session_identity, sign_in_account
from cleanup_review import (ReviewConflict, author_projection, finding_type_counts,
                            finding_types_for, initialize_cleanup, review_workspace,
                            save_finding_types, save_item)

ROOT = Path(__file__).resolve().parents[2]
PRIVATE = ROOT / 'dev/admin'
STATE = Path(os.environ.get('LIVELABS_ADMIN_STATE_DIR') or ROOT / '.private/admin').resolve()
DATABASE = STATE / 'admin.sqlite3'
STATUS_STATE_FILE = Path(os.environ.get('LIVELABS_DASHBOARD_STATUS_STATE_FILE') or
                         ROOT / 'dev/config/dashboard-status-state.json').resolve()
JENKINS_ARCHIVE = STATE / 'jenkins-reports'
QA_REPORTS_ROOT = Path(os.environ.get('LIVELABS_ADMIN_QA_REPORTS_DIR', ROOT.parent / 'qa-automation' / 'reports')).resolve()
MAX_USERNAME_LENGTH = 200
MIN_PASSWORD_LENGTH = 14
SESSION_SECONDS = 2 * 60 * 60
REMEMBER_SESSION_SECONDS = 7 * 24 * 60 * 60
REMEMBER_IDLE_SECONDS = 8 * 60 * 60
MAX_BODY = 32 * 1024 * 1024
LOCK = threading.Lock()
ATTEMPTS = {}
SAFE_RUN_ID = re.compile(r'^[A-Za-z0-9._:-]{1,180}$')
STATUS_PRIORITY_COLORS = {'critical': 'red', 'high': 'amber', 'standard': 'blue', 'low': 'green'}
STATUS_PRIORITIES = frozenset(STATUS_PRIORITY_COLORS)
WEEKLY_UPDATE_STEPS = (
    {'key':'setup', 'group':'Setup', 'title':'Verify access and resume the current week', 'description':'Check the authenticated browser tabs, confirm this project checkout, and resume an unfinished run for this Bucharest week.'},
    {'key':'wms_published', 'group':'Collect source data', 'title':'WMS · All Published LiveLabs Workshops', 'description':'Export the complete report. Record its displayed total, retrieval date, filename and SHA-256.'},
    {'key':'wms_primary', 'group':'Collect source data', 'title':'WMS · Primary Report', 'description':'Export the complete all-status report. Preserve every source row and field.'},
    {'key':'wms_kitchen_sink', 'group':'Collect source data', 'title':'WMS · Kitchen Sink', 'description':'Export the complete all-status report. Keep it separate from Primary Report.'},
    {'key':'livelabs_views', 'group':'Collect source data', 'title':'LiveLabs dashboard · six view periods', 'description':'Copy each filter sequentially and unchanged. Record every period label, source date, row count and hash.'},
    {'key':'github_history', 'group':'Collect source data', 'title':'GitHub · repository and item-path history', 'description':'Capture repository heads, mapped item paths, changed files, authors and dates. Keep unresolved mappings explicit.'},
    {'key':'jenkins_evidence', 'group':'Collect source data', 'title':'Jenkins · select authorized report evidence', 'description':'Use a report from one run and revision. Keep historical dates visible; if live QA is unavailable or deferred, record that state.'},
    {'key':'assemble', 'group':'Preserve and process', 'title':'Assemble the source set and verify hashes', 'description':'Copy source files byte-for-byte. Record source dates, filenames, row counts, sizes and hashes in the run manifest.'},
    {'key':'processing_gates', 'group':'Preserve and process', 'title':'Resolve schema and evidence gates', 'description':'Validate WMS workbook support, header-based views parsing, classifications, required tags and Jenkins companion files. Never edit raw inputs.'},
    {'key':'candidate', 'group':'Prepare and review', 'title':'Build and review an isolated candidate', 'description':'Create derived working inputs and a candidate. Compare coverage, eligibility, scores, evidence dates and unresolved rows before promotion.'},
    {'key':'inventory_promotion', 'group':'Integrate locally', 'title':'Back up and promote the approved inventory', 'description':'Back up canonical inventory and Admin state. Promote only the specifically reviewed candidate, then rebuild public outputs.'},
    {'key':'jenkins_merge', 'group':'Integrate locally', 'title':'Review saved Jenkins evidence', 'description':'Review the saved run, exact-ID matches, findings and source locations. Jenkins reports are read-only in Admin.'},
    {'key':'qa_application', 'group':'Integrate locally', 'title':'Verify the reviewed Jenkins projection', 'description':'Check the exact-ID overlay included in the static release against its review evidence. Admin does not import or apply reports.'},
    {'key':'user_validation', 'group':'Validate and package', 'title':'Validate user-facing data and flows', 'description':'Check representative records, Workshop/Sprint counts, contacts, filters, tables, search detail, links, exports and navigation.'},
    {'key':'release_security', 'group':'Validate and package', 'title':'Run security checks and build the release', 'description':'Inspect the public diff and bundle for secrets/private data. Run project validation, release acceptance and storage preflight.'},
    {'key':'pull_request', 'group':'Review and hand off', 'title':'Prepare and review the GitHub pull request', 'description':'Push only the approved public files, inspect the exact diff, and rebuild the release from the merged commit.'},
    {'key':'tenancy_handoff', 'group':'Review and hand off', 'title':'Hand off the release for tenancy upload', 'description':'Give the user the exact artifact, hash, evidence and rollback reference. Upload and destination verification remain user actions.'},
)
WEEKLY_UPDATE_STEP_KEYS = frozenset(step['key'] for step in WEEKLY_UPDATE_STEPS)
WEEKLY_UPDATE_STATUSES = frozenset(('NOT_STARTED', 'IN_PROGRESS', 'COMPLETE', 'BLOCKED', 'DEFERRED'))
ISSUE_TAXONOMY = {
    'STALE_PAR_LINK': ('P1', 'P1 · learner blocker', 'author-facing', False),
    'BROKEN_VISIBLE_LINK': ('P1', 'P1 · learner blocker', 'author-facing', False),
    'BROKEN_VISIBLE_IMAGE': ('P1', 'P1 · learner blocker', 'author-facing', False),
    'SOURCE_SCAN_INCOMPLETE': ('P1', 'P1 candidate · verify first', 'verification-required', True),
    'INSTRUCTIONS_FLOW': ('P1', 'P1 · learner blocker', 'author-facing', False),
    'CONTENT_TEXT_DEFECT': ('P2', 'P2 · content review', 'author-facing', False),
    'MARKDOWN_FORMATTING': ('P2', 'P2 · content review', 'author-facing', False),
    'WRITING_GRAMMAR': ('P2', 'P2 · content review', 'author-facing', False),
    'POSSIBLE_TYPO': ('P2', 'P2 · content review', 'author-facing', False),
    'WORKSHOP_NOT_AVAILABLE': ('', 'Internal QA only', 'internal-qa', True),
    'PAR_SCAN_INCOMPLETE': ('', 'Internal QA only', 'internal-qa', True),
    'AUTHENTICATION_REQUIRED': ('', 'Internal QA only', 'internal-qa', True),
}
JENKINS_SCORE_POLICY = {
    'version': 'jenkins-hygiene-validity-v2',
    'weights': {'P2': 2, 'P3': 1},
    'referenceBurden': 20,
    'tableShare': 0.25,
}
@contextmanager
def db():
    connection = sqlite3.connect(DATABASE)
    connection.execute('PRAGMA temp_store=MEMORY')
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize():
    STATE.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        conn.executescript('''
            CREATE TABLE IF NOT EXISTS qa_retest_list (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL, salt TEXT NOT NULL, digest TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires REAL NOT NULL, remembered INTEGER NOT NULL DEFAULT 0, last_seen REAL NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, label TEXT NOT NULL, date TEXT NOT NULL, created TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS qa_snapshots (id TEXT PRIMARY KEY, label TEXT NOT NULL, run_id TEXT NOT NULL, created TEXT NOT NULL, parent_id TEXT, source TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS applied_merges (id TEXT PRIMARY KEY, analytics_id TEXT NOT NULL, qa_id TEXT NOT NULL, mapping TEXT NOT NULL, summary TEXT NOT NULL, overlay TEXT NOT NULL, created TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, record_key TEXT NOT NULL, snapshot_id TEXT NOT NULL, candidate_key TEXT, decision TEXT NOT NULL, reason TEXT NOT NULL, reviewer TEXT NOT NULL, created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS dashboard_admin_state (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, updated TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS weekly_update_runs (id TEXT PRIMARY KEY, week_start TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL);
        ''')
        columns = {row['name'] for row in conn.execute('PRAGMA table_info(sessions)')}
        if 'remembered' not in columns:
            conn.execute('ALTER TABLE sessions ADD COLUMN remembered INTEGER NOT NULL DEFAULT 0')
        if 'last_seen' not in columns:
            conn.execute('ALTER TABLE sessions ADD COLUMN last_seen REAL NOT NULL DEFAULT 0')
        initialize_cleanup(conn)
        initialize_accounts(conn)
        snapshot_columns = {row['name'] for row in conn.execute('PRAGMA table_info(snapshots)')}
        if 'parent_id' not in snapshot_columns:
            conn.execute('ALTER TABLE snapshots ADD COLUMN parent_id TEXT')
        if 'source' not in snapshot_columns:
            conn.execute("ALTER TABLE snapshots ADD COLUMN source TEXT NOT NULL DEFAULT 'capture'")


def configure(username=None, password=None):
    username = (username or input('Admin username: ')).strip()
    password = password or getpass.getpass('Admin password (at least 14 characters): ')
    if not username or len(username) > MAX_USERNAME_LENGTH or len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f'A username of 1–{MAX_USERNAME_LENGTH} characters and a password of at least {MIN_PASSWORD_LENGTH} characters are required.')
    salt = secrets.token_hex(16)
    digest = password_digest(password, salt)
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE')
        conn.execute('INSERT OR REPLACE INTO account VALUES(1,?,?,?)', (username, salt, digest))
        conn.execute('DELETE FROM sessions')
    (STATE / 'initial-credentials.txt').unlink(missing_ok=True)


def now():
    return datetime.now(timezone.utc).isoformat()


def bucharest_now():
    """Return Europe/Bucharest time without relying on optional Windows tzdata."""
    utc_now = datetime.now(timezone.utc)
    year = utc_now.year
    def last_sunday(month):
        next_month = datetime(year + (month == 12), 1 if month == 12 else month + 1, 1, tzinfo=timezone.utc)
        last_day = next_month - timedelta(days=1)
        return last_day - timedelta(days=(last_day.weekday() + 1) % 7)
    daylight_start = last_sunday(3).replace(hour=1)
    daylight_end = last_sunday(10).replace(hour=1)
    offset = timedelta(hours=3 if daylight_start <= utc_now < daylight_end else 2)
    return utc_now.astimezone(timezone(offset))


def valid_timestamp(value):
    if not isinstance(value, str) or len(value) > 40:
        return ''
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    except ValueError:
        return ''
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat()


def current_snapshot():
    spec = spec_from_file_location('capture_snapshot', ROOT / 'dev/scripts/capture-snapshot.py')
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.capture()


def store_snapshot(payload, label, parent_id=None, source='capture'):
    validate_snapshot(payload)
    info = provenance(payload)
    with db() as conn:
        conn.execute('INSERT OR IGNORE INTO snapshots(id,label,date,created,payload,parent_id,source) VALUES(?,?,?,?,?,?,?)',
                     (info['snapshotId'], label[:100], info['snapshotDate'], now(), json.dumps(payload, ensure_ascii=False), parent_id, source))
    return info


def snapshot_by_id(snapshot_id):
    with db() as conn:
        row = conn.execute('SELECT payload FROM snapshots WHERE id=?', (snapshot_id,)).fetchone()
    if not row:
        raise ValueError('Snapshot not found.')
    return json.loads(row['payload'])


def classify_qa_issue(issue):
    if not isinstance(issue, dict):
        return {}
    code = str(issue.get('code', '')).strip().upper()[:120]
    priority, priority_label, group, verification_required = ISSUE_TAXONOMY.get(
        code, ('', 'Unmapped · review required', 'unmapped', True))
    reported_priority = str(issue.get('priority', issue.get('taxonomyPriority', ''))).strip().upper()
    if reported_priority in {'P1', 'P2', 'P3'}:
        priority = reported_priority
        verification_required = issue.get('verificationRequired') is True
        group = 'verification-required' if verification_required else 'author-facing'
        priority_label = str(issue.get('priorityLabel') or f'{reported_priority} · reported by Jenkins')
    raw_count = issue.get('count', issue.get('findingCount', 1))
    try:
        issue_count = max(0, int(raw_count))
    except (TypeError, ValueError, OverflowError):
        issue_count = 1
    return {
        'code': code,
        'label': str(issue.get('label', code or 'Unclassified'))[:300],
        'severity': str(issue.get('severity', ''))[:80],
        'priority': priority,
        'priorityLabel': priority_label,
        'group': group,
        'verificationRequired': verification_required,
        'evidenceStatus': (
            'Verify before treating as a confirmed author issue' if group == 'verification-required'
            else 'QA evidence only; not an author priority' if group == 'internal-qa'
            else 'Reported by QA; manual review required' if group == 'author-facing'
            else 'Unmapped; review before classification'
        ),
        'count': issue_count,
        'message': str(issue.get('message', issue.get('summary', issue.get('problem', ''))))[:2000],
        'section': str(issue.get('section', ''))[:200],
        'file': str(issue.get('file', ''))[:500],
        'line': str(issue.get('line', ''))[:80],
        'sourceItemPriority': str(issue.get('sourceItemPriority', issue.get('itemPriority', '')))[:20],
        'catalogUrl': str(issue.get('catalogUrl', ''))[:2000],
        'finalUrl': str(issue.get('finalUrl', ''))[:2000],
        'authorEvidence': normalize_evidence(issue),
    }


def summarize_qa_issues(issues):
    counts = {'p1': 0, 'p1Verify': 0, 'p2': 0, 'p3': 0, 'internal': 0, 'unmapped': 0}
    occurrences = 0
    normalized = []
    codes = []
    previews = []
    for issue in issues if isinstance(issues, list) else []:
        item = classify_qa_issue(issue)
        if not item:
            continue
        normalized.append(item)
        occurrences += item['count']
        if item['group'] == 'verification-required' and item['priority'] == 'P1':
            counts['p1Verify'] += 1
        elif item['priority'] == 'P1':
            counts['p1'] += 1
        elif item['priority'] == 'P2':
            counts['p2'] += 1
        elif item['priority'] == 'P3':
            counts['p3'] += 1
        elif item['group'] == 'internal-qa':
            counts['internal'] += 1
        else:
            counts['unmapped'] += 1
        if item['code'] and item['code'] not in codes:
            codes.append(item['code'])
        if len(previews) < 3:
            preview = f"{item['priorityLabel']} · {item['label']}"
            if item['message']:
                preview += f": {item['message']}"
            previews.append(preview)
    labels = []
    if counts['p1']:
        labels.append(f"P1 {counts['p1']}")
    if counts['p1Verify']:
        labels.append(f"P1 verify {counts['p1Verify']}")
    if counts['p2']:
        labels.append(f"P2 {counts['p2']}")
    if counts['p3']:
        labels.append(f"P3 {counts['p3']}")
    if counts['internal']:
        labels.append(f"Internal QA {counts['internal']}")
    if counts['unmapped']:
        labels.append(f"Unmapped {counts['unmapped']}")
    return {
        'details': normalized,
        'rows': len(normalized),
        'occurrences': occurrences,
        'counts': counts,
        'codes': codes,
        'prioritySummary': ' · '.join(labels) if labels else 'No categorized findings',
        'preview': ' | '.join(previews),
    }


def qa_snapshot_by_id(snapshot_id):
    with db() as conn:
        row = conn.execute('SELECT payload FROM qa_snapshots WHERE id=?', (snapshot_id,)).fetchone()
    if not row:
        raise ValueError('QA snapshot not found.')
    return json.loads(row['payload'])


MERGE_FIELDS = {'livelabsId', 'wmsId', 'title'}


def match_value(value):
    return ' '.join(str(value or '').split()).casefold()


def qa_merge_rows(summary):
    run = {key: summary.get(key) for key in ('runId', 'runType', 'status', 'startedAt', 'endedAt')}
    rows = []
    items = summary.get('catalogItems') if isinstance(summary.get('catalogItems'), list) else []
    for item in items:
        if not isinstance(item, dict):
            continue
        catalog = item.get('catalogItem') if isinstance(item.get('catalogItem'), dict) else {}
        tests = item.get('tests') if isinstance(item.get('tests'), list) else []
        issues = item.get('issues') if isinstance(item.get('issues'), list) else []
        issue_summary = summarize_qa_issues(issues)
        common = {
            **run, 'itemKey': item.get('key', ''), 'itemTitle': catalog.get('title', ''),
            'livelabsId': catalog.get('livelabsId', ''), 'wmsId': catalog.get('wmsId', ''),
            'itemStatus': item.get('status', ''), 'itemIssues': issue_summary['details'],
            'issueDetails': issue_summary['details'], 'issueCodes': issue_summary['codes'],
            'issueCount': issue_summary['rows'], 'issueOccurrences': issue_summary['occurrences'],
            'prioritySummary': issue_summary['prioritySummary'], 'issueSummary': issue_summary['preview'],
            'testCounts': item.get('counts', {}) if isinstance(summary.get('sourceReport'), dict) else {},
            'reportPairing': str(item.get('reportPairingStatus', ''))[:200],
        }
        if not tests:
            rows.append({**common, 'recordType': 'catalog-item', 'testTitle': '', 'section': '',
                         'testStatus': '', 'expectedStatus': '', 'classification': issue_summary['prioritySummary']})
            continue
        unassigned = [issue for issue in issues if isinstance(issue, dict) and sum(isinstance(t, dict) and t.get('title') == issue.get('testTitle') for t in tests) != 1]
        if unassigned:
            unmatched = summarize_qa_issues(unassigned)
            rows.append({**common, 'recordType':'item-findings', 'testTitle':'', 'section':'', 'testStatus':'', 'expectedStatus':'', 'classification':'',
                'issueDetails':unmatched['details'], 'issueCodes':unmatched['codes'], 'issueCount':unmatched['rows'],
                'issueOccurrences':unmatched['occurrences'], 'prioritySummary':unmatched['prioritySummary'], 'issueSummary':unmatched['preview']})
        for test in tests:
            if not isinstance(test, dict):
                continue
            related = [issue for issue in issues if isinstance(issue, dict) and issue not in unassigned and issue.get('testTitle') == test.get('title')]
            related_summary = summarize_qa_issues(related)
            rows.append({**common, 'recordType': 'test', 'testTitle': test.get('title', ''),
                         'section': test.get('section', ''), 'testStatus': test.get('status', ''),
                         'expectedStatus': test.get('expectedStatus', ''), 'classification': test.get('classification', ''),
                         'issueDetails': related_summary['details'], 'issueCodes': related_summary['codes'],
                         'issueCount': related_summary['rows'], 'issueOccurrences': related_summary['occurrences'],
                         'prioritySummary': related_summary['prioritySummary'], 'issueSummary': related_summary['preview']})
    if not rows and isinstance(summary.get('failures'), list):
        for failure in summary['failures']:
            if not isinstance(failure, dict):
                continue
            catalog = failure.get('catalogItem') if isinstance(failure.get('catalogItem'), dict) else {}
            rows.append({**run, 'recordType': 'failure', 'itemKey': '', 'itemTitle': catalog.get('title', ''),
                         'livelabsId': catalog.get('livelabsId', ''), 'wmsId': catalog.get('wmsId', ''),
                         'itemStatus': '', 'itemIssues': [], 'testTitle': failure.get('title', ''),
                         'section': failure.get('section', ''), 'testStatus': failure.get('status', ''),
                         'expectedStatus': failure.get('expectedStatus', ''), 'classification': failure.get('classification', ''),
                         'issueCodes': [], 'issueDetails': [], 'issueCount': 0, 'issueOccurrences': 0,
                         'prioritySummary': 'No categorized findings', 'issueSummary': '', 'testCounts': {}, 'reportPairing': ''})
    if not rows and isinstance(summary.get('tests'), list):
        for test in summary['tests']:
            if not isinstance(test, dict):
                continue
            catalog = test.get('catalogItem') if isinstance(test.get('catalogItem'), dict) else {}
            rows.append({**run, 'recordType': 'test', 'itemKey': test.get('itemKey', ''),
                         'itemTitle': catalog.get('title', test.get('itemTitle', '')),
                         'livelabsId': catalog.get('livelabsId', test.get('livelabsId', '')),
                         'wmsId': catalog.get('wmsId', test.get('wmsId', '')), 'itemStatus': '',
                         'itemIssues': [], 'testTitle': test.get('title', ''), 'section': test.get('section', ''),
                         'testStatus': test.get('status', ''), 'expectedStatus': test.get('expectedStatus', ''),
                         'classification': test.get('classification', ''), 'issueCodes': [], 'issueDetails': [],
                         'issueCount': 0, 'issueOccurrences': 0, 'prioritySummary': 'No categorized findings',
                         'issueSummary': '', 'testCounts': {}, 'reportPairing': ''})
    if not rows:
        counts = summary.get('counts') if isinstance(summary.get('counts'), dict) else {}
        rows.append({**run, 'recordType': 'run-summary', 'itemKey': '', 'itemTitle': '', 'livelabsId': '',
                     'wmsId': '', 'itemStatus': summary.get('status', ''), 'itemIssues': [],
                     'testTitle': f"{counts.get('total', 0)} total; {counts.get('passed', 0)} passed; {counts.get('unexpected', counts.get('failed', 0))} failed; {counts.get('skipped', 0)} skipped",
                     'section': '', 'testStatus': '', 'expectedStatus': '', 'classification': '', 'issueCodes': [],
                     'issueDetails': [], 'issueCount': 0, 'issueOccurrences': 0, 'prioritySummary': 'No categorized findings',
                     'issueSummary': '', 'testCounts': {}, 'reportPairing': ''})
    return rows


def merge_sources(analytics_id, qa_id, analytics_field='livelabsId', qa_field='livelabsId'):
    if analytics_field not in MERGE_FIELDS or qa_field not in MERGE_FIELDS:
        raise ValueError('Choose LiveLabs ID, WMS ID, or title as the match field for each source.')
    analytics = snapshot_by_id(analytics_id)
    summary = qa_snapshot_by_id(qa_id)
    report_summary = dict(summary.get('sourceReport', {})) if isinstance(summary.get('sourceReport'), dict) else {}
    report_warnings = list(report_summary.get('warnings', [])) if isinstance(report_summary.get('warnings'), list) else []
    metadata = analytics.get('metadata', {}) if isinstance(analytics.get('metadata'), dict) else {}
    analytics_date = str(metadata.get('snapshot_date') or metadata.get('snapshotDate') or '')
    qa_started_at = str(summary.get('startedAt') or '')
    if analytics_date and qa_started_at and analytics_date[:10] < qa_started_at[:10]:
        report_warnings.append(f"Analytics source snapshot is dated {analytics_date[:10]}, before the Jenkins run started on {qa_started_at[:10]}.")
    if report_summary:
        report_summary['warnings'] = report_warnings
        report_summary['analyticsSnapshotDate'] = analytics_date
    inventory = analytics['records']
    qa_rows = qa_merge_rows(summary)
    index = {}
    for position, record in enumerate(inventory):
        value = match_value(record.get(analytics_field))
        if value:
            index.setdefault(value, []).append(position)
    matched_inventory = set()
    output = []
    matched_rows = unmatched_qa = ambiguous_qa = 0
    for qa_row in qa_rows:
        key = match_value(qa_row.get(qa_field) if qa_field != 'title' else qa_row.get('itemTitle'))
        candidates = index.get(key, []) if key else []
        status = 'matched' if len(candidates) == 1 else 'unmatched' if not candidates else 'ambiguous'
        record = inventory[candidates[0]] if len(candidates) == 1 else None
        if record:
            matched_inventory.add(candidates[0])
            matched_rows += 1
        elif status == 'ambiguous':
            ambiguous_qa += 1
        else:
            unmatched_qa += 1
        output.append({
            'matchStatus': status,
            'analyticsRecordKey': record.get('key', '') if record else '',
            'livelabsId': record.get('livelabsId', '') if record else qa_row.get('livelabsId', ''),
            'wmsId': record.get('wmsId', '') if record else qa_row.get('wmsId', ''),
            'analyticsTitle': record.get('title', '') if record else '',
            'analyticsPublishStatus': record.get('publishStatus', '') if record else '',
            'qaRunId': qa_row.get('runId', ''), 'qaRunStatus': qa_row.get('status', ''),
            'qaStartedAt': qa_row.get('startedAt', ''), 'qaItemTitle': qa_row.get('itemTitle', ''),
            'qaItemStatus': qa_row.get('itemStatus', ''), 'qaTestTitle': qa_row.get('testTitle', ''),
            'qaTestStatus': qa_row.get('testStatus', ''), 'qaExpectedStatus': qa_row.get('expectedStatus', ''),
            'qaSection': qa_row.get('section', ''), 'qaClassification': qa_row.get('classification', ''),
            'qaIssueCodes': '; '.join(qa_row.get('issueCodes', [])) if isinstance(qa_row.get('issueCodes'), list) else str(qa_row.get('issueCodes', '')),
            'qaPrioritySummary': qa_row.get('prioritySummary', ''), 'qaIssueCount': qa_row.get('issueCount', 0),
            'qaIssueOccurrences': qa_row.get('issueOccurrences', 0), 'qaIssueSummary': qa_row.get('issueSummary', ''),
            'qaIssueDetails': qa_row.get('issueDetails', []), 'qaTestCounts': qa_row.get('testCounts', {}),
            'qaReportPairing': qa_row.get('reportPairing', ''), 'candidateCount': len(candidates),
        })
    for position, record in enumerate(inventory):
        if position in matched_inventory:
            continue
        output.append({
            'matchStatus': 'analytics-only', 'analyticsRecordKey': record.get('key', ''),
            'livelabsId': record.get('livelabsId', ''), 'wmsId': record.get('wmsId', ''),
            'analyticsTitle': record.get('title', ''), 'analyticsPublishStatus': record.get('publishStatus', ''),
            'qaRunId': '', 'qaRunStatus': '', 'qaStartedAt': '', 'qaItemTitle': '', 'qaItemStatus': '',
            'qaTestTitle': '', 'qaTestStatus': '', 'qaExpectedStatus': '', 'qaSection': '',
            'qaClassification': '', 'qaIssueCodes': '', 'qaPrioritySummary': '', 'qaIssueCount': 0,
            'qaIssueOccurrences': 0, 'qaIssueSummary': '', 'qaIssueDetails': [], 'qaTestCounts': {},
            'qaReportPairing': '', 'candidateCount': 0,
        })
    score_rollups = {}
    for row in output:
        if row['matchStatus'] != 'matched' or not row['analyticsRecordKey']:
            continue
        rollup = score_rollups.setdefault(row['analyticsRecordKey'], {
            'p1': 0, 'p1Verification': 0, 'p2': 0, 'p3': 0,
            'p2Occurrences': 0, 'p3Occurrences': 0, 'unmapped': 0,
        })
        for issue in row.get('qaIssueDetails', []) if isinstance(row.get('qaIssueDetails'), list) else []:
            normalized = classify_qa_issue(issue)
            priority = normalized.get('priority')
            group = normalized.get('group')
            count = max(0, int(normalized.get('count', 0) or 0))
            if group == 'author-facing' and priority == 'P1':
                rollup['p1'] += 1
            elif group == 'verification-required' and priority == 'P1':
                rollup['p1Verification'] += 1
            elif group == 'author-facing' and priority == 'P2':
                rollup['p2'] += 1
                rollup['p2Occurrences'] += count
            elif group == 'author-facing' and priority == 'P3':
                rollup['p3'] += 1
                rollup['p3Occurrences'] += count
            elif group != 'internal-qa':
                rollup['unmapped'] += 1
    score_by_record = {}
    validity_by_record = {}
    for record_key in score_rollups:
        rows = [r for r in output if r.get('analyticsRecordKey') == record_key and r['matchStatus'] == 'matched']
        aggregate = next((r['qaTestCounts'] for r in rows if r.get('qaTestCounts')), None)
        counts = dict(aggregate) if aggregate else {'passed': 0, 'failed': 0, 'skipped': 0, 'other': 0}
        if aggregate is None:
            for r in rows:
                status = str(r.get('qaTestStatus', '')).lower()
                if not status and not r.get('qaTestTitle'): continue
                key = 'passed' if status in ('passed','pass') else 'failed' if status in ('failed','fail','unexpected') else 'skipped' if status == 'skipped' else 'other'
                counts[key] += 1
        scored = enrich_dashboard_qa_overlay({'testCounts': counts, 'itemStatus': rows[0].get('qaItemStatus'),
            'findings': [issue for r in rows for issue in r.get('qaIssueDetails', [])]})
        score_by_record[record_key] = scored['jenkinsErrorScore']
        validity_by_record[record_key] = scored['scoreState']
    for row in output:
        rollup = score_rollups.get(row.get('analyticsRecordKey'))
        if row['matchStatus'] == 'matched' and rollup:
            row['qaPriorityCounts'] = dict(rollup)
            row['qaPriorityP1'] = rollup['p1'] + rollup['p1Verification']
            row['qaPriorityP2Occurrences'] = rollup['p2Occurrences']
            row['qaPriorityP3Occurrences'] = rollup['p3Occurrences']
            row['qaJenkinsErrorScore'] = score_by_record.get(row['analyticsRecordKey'])
            row['qaJenkinsScoreState'] = validity_by_record[row['analyticsRecordKey']]
        else:
            row['qaPriorityCounts'] = {'p1': 0, 'p1Verification': 0, 'p2': 0, 'p3': 0, 'p2Occurrences': 0, 'p3Occurrences': 0, 'unmapped': 0}
            row['qaPriorityP1'] = 0
            row['qaPriorityP2Occurrences'] = 0
            row['qaPriorityP3Occurrences'] = 0
            row['qaJenkinsErrorScore'] = None
            row['qaJenkinsScoreState'] = 'no-report'
    scores = [score for score in score_by_record.values() if score is not None]
    counts = {'analyticsRecords': len(inventory), 'qaRows': len(qa_rows), 'matchedRows': matched_rows,
              'matchedAnalyticsRecords': len(matched_inventory), 'unmatchedAnalyticsRecords': len(inventory) - len(matched_inventory),
              'unmatchedQaRows': unmatched_qa, 'ambiguousQaRows': ambiguous_qa, 'totalRows': len(output),
              'scoreableAnalyticsRecords': len(scores), 'averageJenkinsErrorScore': round(sum(scores) / len(scores), 2) if scores else None,
              'p1Findings': sum(value['p1'] + value['p1Verification'] for value in score_rollups.values())}
    return {
        'analyticsId': analytics_id, 'qaId': qa_id,
        'mapping': {'analyticsField': analytics_field, 'qaField': qa_field, 'comparison': 'trimmed, case-insensitive exact match'},
        'reportSummary': report_summary,
        'runCounts': summary.get('counts', {}) if isinstance(summary.get('counts'), dict) else {},
        'counts': counts,
        'rows': output,
        'applyable': bool(matched_inventory),
    }


def dashboard_qa_merge():
    with db() as conn:
        row = conn.execute('SELECT id,analytics_id,qa_id,mapping,summary,overlay,created FROM applied_merges WHERE active=1 ORDER BY created DESC LIMIT 1').fetchone()
    if not row:
        return None
    return {'id': row['id'], 'analyticsId': row['analytics_id'], 'qaId': row['qa_id'],
            'mapping': json.loads(row['mapping']), 'summary': json.loads(row['summary']),
            'overlay': json.loads(row['overlay']), 'appliedAt': row['created']}


def dashboard_admin_state():
    if STATUS_STATE_FILE.is_file():
        saved = json.loads(STATUS_STATE_FILE.read_text(encoding='utf-8'))
        state = saved.get('state') if isinstance(saved, dict) else None
        if not isinstance(state, dict):
            raise ValueError('The saved status settings file is invalid.')
        return {'state': state, 'updated': saved.get('updated')}
    return None


def save_dashboard_status_state(state):
    STATUS_STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    saved = {'schemaVersion': 1, 'updated': now(), 'state': state}
    temporary = STATUS_STATE_FILE.with_name(f'.{STATUS_STATE_FILE.name}.{threading.get_ident()}.tmp')
    try:
        temporary.write_text(json.dumps(saved, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        os.replace(temporary, STATUS_STATE_FILE)
    finally:
        temporary.unlink(missing_ok=True)
    return saved


def canonical_inventory_payload():
    payload = json.loads((ROOT / 'inventory/data/portfolio_inventory.json').read_text(encoding='utf-8'))
    if not isinstance(payload.get('records'), list):
        raise ValueError('The canonical inventory does not contain a records list.')
    return payload


def public_inventory_scope():
    payload = canonical_inventory_payload()
    policy = read_policy()
    records = [record for record in payload['records'] if dashboard_eligible(record, policy)]
    ids = {str(record.get('livelabsId', '')).strip() for record in records if str(record.get('livelabsId', '')).strip()}
    wms_ids = {str(record.get('wmsId', '')).strip() for record in records if str(record.get('wmsId', '')).strip()}
    titles = {' '.join(str(record.get('title', '')).split()).casefold() for record in records if str(record.get('title', '')).strip()}
    return payload, records, ids, wms_ids, titles


def author_dashboard_links(inventory):
    """A governed record may still be absent from the current dashboard payload."""
    published_path = ROOT / 'inventory/data/public_portfolio_inventory.json'
    public = json.loads(published_path.read_text(encoding='utf-8')) if published_path.is_file() else {}
    counts = {}
    for record in public.get('records', []):
        item_id = str(record.get('livelabsId') or '').strip()
        if item_id:
            counts[item_id] = counts.get(item_id, 0) + 1
    for record in inventory['records']:
        item_id = str(record.get('livelabsId') or '').strip()
        if not record['dashboardGovernance']['visible']:
            governance = record['dashboardGovernance']['classification']
            exclusion = {'test_content': 'test content', 'internal_training': 'internal training'}.get(governance)
            if not exclusion:
                publication = str(record.get('publishStatus') or '').strip()
                visibility = str(record.get('publishType') or '').strip()
                exclusion = ' · '.join(value for value in (visibility, publication) if value) or 'publication status unavailable'
            reason = 'Admin only · ' + exclusion
        elif counts.get(item_id) != 1:
            reason = 'Dashboard details unavailable · no unique matching published record.'
        else:
            reason = ''
        record['dashboardLinkReason'] = reason
        record['dashboardRecordUrl'] = '' if reason else '/search/?' + urlencode({'livelabs_id': item_id})
    return inventory


def legacy_retirement_status(record, policy):
    if any(str(record.get(field, '')).strip().lower() in ('retired', 'deleted') for field in ('status', 'publishStatus')):
        return 'retired'
    if policy.get('reviewDecisions', {}).get(record_key(record), {}).get('state') == 'approved_retirement':
        return 'retire_now'
    return ''


def enrich_dashboard_qa_overlay(item, policy=None):
    """Derive public Jenkins scores from the normalized finding rows at read time."""
    findings = item.get('findings') if isinstance(item.get('findings'), list) else []
    counts = {'p1': 0, 'p1Verification': 0, 'p2': 0, 'p3': 0,
              'p2Occurrences': 0, 'p3Occurrences': 0, 'internalQa': 0, 'unmapped': 0}
    normalized_findings = [classify_qa_issue(finding) for finding in findings]
    for normalized in normalized_findings:
        priority = normalized.get('priority')
        group = normalized.get('group')
        occurrence_count = max(0, int(normalized.get('count', 0) or 0))
        if group == 'author-facing' and priority == 'P1':
            counts['p1'] += 1
        elif group == 'verification-required' and priority == 'P1':
            counts['p1Verification'] += 1
        elif group == 'author-facing' and priority == 'P2':
            counts['p2'] += 1
            counts['p2Occurrences'] += occurrence_count
        elif group == 'author-facing' and priority == 'P3':
            counts['p3'] += 1
            counts['p3Occurrences'] += occurrence_count
        elif group == 'internal-qa':
            counts['internalQa'] += 1
        else:
            counts['unmapped'] += 1

    score_policy = policy if isinstance(policy, dict) else JENKINS_SCORE_POLICY
    weights = score_policy.get('weights') if isinstance(score_policy.get('weights'), dict) else JENKINS_SCORE_POLICY['weights']
    reference_burden = max(0.0, float(score_policy.get('referenceBurden', JENKINS_SCORE_POLICY['referenceBurden'])))
    burden = (float(weights.get('P2', 2)) * counts['p2Occurrences']
              + float(weights.get('P3', 1)) * counts['p3Occurrences'])
    validity = qa_validity({**item, 'findings': normalized_findings})
    if counts['unmapped'] and validity == 'scored':
        validity = 'unmapped-priority'
    score = round(100 * burden / (burden + reference_burden), 2) if validity == 'scored' and burden + reference_burden > 0 else None
    item['priorityCounts'] = counts
    item['p2Occurrences'] = counts['p2Occurrences']
    item['p3Occurrences'] = counts['p3Occurrences']
    item['jenkinsErrorScore'] = score
    item['scorePolicy'] = score_policy
    item['scoreState'] = validity
    item['scoreValidityVersion'] = 2
    item['scoreScope'] = 'Reported P2/P3 content hygiene; coverage and content length can affect comparisons.'
    return item


def build_qa_overlay_from_preview(merged, *, eligible_ids=None, exact_ids_only=False):
    """Build the dashboard overlay from the same reviewed rows used by Admin apply."""
    mapping = merged.get('mapping') if isinstance(merged.get('mapping'), dict) else {}
    if exact_ids_only and (mapping.get('analyticsField') != 'livelabsId' or mapping.get('qaField') != 'livelabsId'):
        raise ValueError('Static Jenkins projections require exact LiveLabs ID mapping on both sources.')
    counts = merged.get('counts') if isinstance(merged.get('counts'), dict) else {}
    if exact_ids_only and int(counts.get('ambiguousQaRows', 0) or 0):
        raise ValueError('Static Jenkins projections cannot include ambiguous QA rows.')
    allowed = {str(value).strip() for value in eligible_ids} if eligible_ids is not None else None
    overlay = {}
    for row in merged.get('rows', []):
        if row.get('matchStatus') != 'matched' or not row.get('analyticsRecordKey') or not row.get('livelabsId'):
            continue
        key = str(row['livelabsId']).strip()
        if not key or (allowed is not None and key not in allowed):
            continue
        item = overlay.setdefault(key, {
            'runId': row.get('qaRunId', ''), 'runStatus': row.get('qaRunStatus', ''),
            'startedAt': row.get('qaStartedAt', ''), 'itemTitle': row.get('qaItemTitle', ''),
            'itemStatus': row.get('qaItemStatus', ''), 'tests': [],
            'testCounts': {'passed': 0, 'failed': 0, 'skipped': 0, 'other': 0},
            'priorityCounts': {'p1': 0, 'p1Verification': 0, 'p2': 0, 'p3': 0,
                'p2Occurrences': 0, 'p3Occurrences': 0, 'internalQa': 0, 'unmapped': 0},
            'findingRows': 0, 'findingOccurrences': 0, 'findings': [],
            'reportPairing': row.get('qaReportPairing', ''),
        })
        source_test_counts = row.get('qaTestCounts')
        if isinstance(source_test_counts, dict) and source_test_counts:
            item['testCounts'] = dict(source_test_counts)
        issue_details = row.get('qaIssueDetails') if isinstance(row.get('qaIssueDetails'), list) else []
        for issue in issue_details:
            normalized = classify_qa_issue(issue)
            bucket = normalized.get('group')
            priority = normalized.get('priority')
            if bucket == 'author-facing' and priority == 'P1':
                item['priorityCounts']['p1'] += 1
            elif bucket == 'verification-required' and priority == 'P1':
                item['priorityCounts']['p1Verification'] += 1
            elif bucket == 'author-facing' and priority == 'P2':
                item['priorityCounts']['p2'] += 1
                item['priorityCounts']['p2Occurrences'] += normalized.get('count', 0)
            elif bucket == 'author-facing' and priority == 'P3':
                item['priorityCounts']['p3'] += 1
                item['priorityCounts']['p3Occurrences'] += normalized.get('count', 0)
            elif bucket == 'internal-qa':
                item['priorityCounts']['internalQa'] += 1
            else:
                item['priorityCounts']['unmapped'] += 1
            item['findingRows'] += 1
            item['findingOccurrences'] += normalized.get('count', 0)
            if len(item['findings']) < 5000:
                item['findings'].append(normalized)
        status = str(row.get('qaTestStatus') or '').casefold()
        if (row.get('qaTestTitle') or status) and not source_test_counts:
            if status in ('passed', 'pass'):
                item['testCounts']['passed'] += 1
            elif status in ('failed', 'fail', 'unexpected'):
                item['testCounts']['failed'] += 1
            elif status == 'skipped':
                item['testCounts']['skipped'] += 1
            else:
                item['testCounts']['other'] += 1
            if len(item['tests']) < 50:
                item['tests'].append({'title': str(row.get('qaTestTitle', ''))[:500],
                    'section': str(row.get('qaSection', ''))[:200],
                    'status': str(row.get('qaTestStatus', ''))[:80],
                    'expectedStatus': str(row.get('qaExpectedStatus', ''))[:80],
                    'classification': str(row.get('qaClassification', ''))[:160],
                    'issueCodes': str(row.get('qaIssueCodes', ''))[:1000]})
    for item in overlay.values():
        enrich_dashboard_qa_overlay(item)
    return overlay


def qa_report_runs():
    runs_root = QA_REPORTS_ROOT / 'runs'
    runs = []
    if runs_root.is_dir():
        for directory in runs_root.iterdir():
            if not directory.is_dir() or not SAFE_RUN_ID.fullmatch(directory.name):
                continue
            try:
                summary = json.loads((directory / 'summary.json').read_text(encoding='utf-8'))
            except (OSError, ValueError):
                continue
            if summary.get('runId') != directory.name:
                continue
            counts = summary.get('counts') if isinstance(summary.get('counts'), dict) else {}
            runs.append({
                'runId': directory.name,
                'runType': summary.get('runType', 'regression'),
                'status': summary.get('status', 'unknown'),
                'startedAt': summary.get('startedAt', ''),
                'endedAt': summary.get('endedAt', ''),
                'durationMs': summary.get('durationMs', 0),
                'total': counts.get('total', 0),
                'passed': counts.get('passed', 0),
                'failed': counts.get('unexpected', counts.get('failed', 0)),
                'skipped': counts.get('skipped', 0),
                'href': f'runs/{directory.name}/summary.html' if (directory / 'summary.html').is_file() else '',
                'source': 'local-archive'
            })
    if not runs:
        try:
            summary = json.loads((QA_REPORTS_ROOT / 'latest' / 'summary.json').read_text(encoding='utf-8'))
            run_id = str(summary.get('runId', ''))
            if SAFE_RUN_ID.fullmatch(run_id):
                counts = summary.get('counts') if isinstance(summary.get('counts'), dict) else {}
                runs.append({
                    'runId': run_id, 'runType': summary.get('runType', 'regression'),
                    'status': summary.get('status', 'unknown'), 'startedAt': summary.get('startedAt', ''),
                    'endedAt': summary.get('endedAt', ''), 'durationMs': summary.get('durationMs', 0),
                    'total': counts.get('total', 0), 'passed': counts.get('passed', 0),
                    'failed': counts.get('unexpected', counts.get('failed', 0)), 'skipped': counts.get('skipped', 0),
                    'href': f'runs/{run_id}/summary.html', 'source': 'local-archive'
                })
        except (OSError, ValueError):
            pass
    runs.sort(key=lambda run: (str(run.get('startedAt', '')), run['runId']), reverse=True)
    return runs


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Login requests and tokens are never logged.
        pass

    def send(self, status, body=b'', content_type='application/json', cookie=None, csp=None, disposition=None, content_encoding=None):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        if content_encoding:
            self.send_header('Content-Encoding', content_encoding)
            self.send_header('Vary', 'Accept-Encoding')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', csp or "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
        session_expiry = getattr(self, 'session_idle_expires', None)
        if session_expiry is not None:
            self.send_header('X-Session-Expires', str(session_expiry))
        if cookie:
            self.send_header('Set-Cookie', cookie)
        if disposition:
            self.send_header('Content-Disposition', disposition)
        self.end_headers()
        self.wfile.write(body)

    def redirect(self):
        self.send_response(303)
        self.send_header('Location', '/admin')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def session(self):
        try:
            cookies = SimpleCookie(self.headers.get('Cookie', ''))
            raw = cookies.get('ll_admin')
            token = hashlib.sha256(raw.value.encode()).hexdigest() if raw else ''
        except Exception:
            return None
        now_ts = time.time()
        with db() as conn:
            conn.execute('DELETE FROM sessions WHERE expires <= ? OR (remembered=1 AND last_seen>0 AND last_seen<=?)',
                          (now_ts, now_ts - REMEMBER_IDLE_SECONDS))
            row = conn.execute('SELECT * FROM sessions WHERE token=? AND expires>?', (token, now_ts)).fetchone()
            if not row:
                return None
            session = dict(row)
            identity = session_identity(conn)
            if not identity:
                conn.execute('DELETE FROM sessions WHERE token=?', (token,))
                return None
            session.update(identity)
            remembered = bool(session['remembered'])
            idle_seconds = REMEMBER_IDLE_SECONDS if remembered else SESSION_SECONDS
            last_seen = session['last_seen'] or now_ts
            if now_ts - last_seen >= idle_seconds:
                conn.execute('DELETE FROM sessions WHERE token=?', (token,))
                return None
            conn.execute('UPDATE sessions SET last_seen=? WHERE token=?', (now_ts, token))
        session['remembered'] = remembered
        session['idle_expires'] = min(session['expires'], now_ts + idle_seconds)
        self.session_idle_expires = session['idle_expires']
        return session

    def file(self, path):
        if not path.is_file():
            return self.send(404, {'error': 'Not found.'})
        mime = mimetypes.guess_type(str(path))[0] or 'application/octet-stream'
        self.send(200, path.read_bytes(), mime + (';charset=utf-8' if mime.startswith('text/') else ''))

    def do_GET(self):
        if self.headers.get('Host') not in self.server.allowed_hosts:
            return self.send(403, {'error': 'Local host required.'})
        url = urlsplit(self.path)
        path = url.path
        entry_paths = ('/', '/index.html', '/dashboard', '/dashboard/', '/dashboard/index.html',
                       '/search', '/search/', '/search/index.html', '/views', '/views/', '/views/index.html',
                       '/inventory', '/inventory/', '/inventory/index.html')
        if path in entry_paths:
            query = parse_qs(url.query)
            if path in ('/views', '/views/', '/views/index.html'):
                if path != '/views/':
                    self.send_response(302)
                    self.send_header('Location', '/views/' + ('?' + url.query if url.query else ''))
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return
                return self.file(ROOT / 'views/index.html')
            has_value = lambda key: bool(query.get(key, [''])[0].strip())
            inventory_list = path in ('/inventory', '/inventory/', '/inventory/index.html') or query.get('view') == ['inventory']
            if inventory_list:
                self.send_response(302)
                self.send_header('Location', '/admin/inventory' + ('?' + url.query if url.query else ''))
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            record_requested = has_value('livelabs_id') or has_value('content_key') or (has_value('wms_id') and not inventory_list)
            destination = '/search/' if record_requested else '/dashboard/'
            if path != destination:
                self.send_response(302)
                self.send_header('Location', destination + ('?' + url.query if url.query else ''))
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            entry = destination.strip('/') + '/index.html'
            return self.file(ROOT / entry)
        if path == '/api/dashboard-contacts':
            # Supplemental WMS contacts stay in private runtime storage. A remote
            # deployment must authenticate; only a loopback-bound preview is open.
            local_preview = (not self.server.public_origin
                             and self.server.server_address[0] in ('127.0.0.1', '::1')
                             and self.client_address[0] in ('127.0.0.1', '::1'))
            if not local_preview and not self.session():
                return self.send(401, {'error': 'Sign in required.'})
            source = STATE / 'views-contacts.json'
            if not source.is_file():
                return self.send(200, {'configured': False, 'items': {}})
            try:
                contacts = json.loads(source.read_text(encoding='utf-8'))
                _, _, public_ids, _, _ = public_inventory_scope()
                items = {str(key): {'email': value['email'], 'type': value.get('type', 'Other')}
                         for key, value in contacts.get('items', {}).items()
                         if str(key) in public_ids and isinstance(value, dict)
                         and isinstance(value.get('email'), str) and '@' in value['email']}
                return self.send(200, {'configured': True, 'items': items})
            except (ValueError, TypeError, AttributeError):
                return self.send(503, {'error': 'Contact data could not be loaded.'})
        if path == '/api/dashboard-admin-state':
            saved = dashboard_admin_state()
            applied = dashboard_qa_merge()
            _, public_records, public_ids, _public_wms_ids, _public_titles = public_inventory_scope()
            cleanup = {}
            request_host = self.headers.get('Host')
            gateway_host = urlsplit(self.server.public_origin).netloc if self.server.public_origin else None
            local_capture = self.client_address[0] in ('127.0.0.1', '::1') and request_host in (
                f'127.0.0.1:{self.server.server_port}', f'localhost:{self.server.server_port}')
            if not gateway_host or local_capture or self.session():
                with db() as conn:
                    cleanup = author_projection(conn, public_ids)
            state = saved['state'] if saved else {'statusDefinitions': [], 'statusAssignments': []}
            raw_definitions = state.get('statusDefinitions') if isinstance(state, dict) else []
            definitions = []
            for item in (raw_definitions if isinstance(raw_definitions, list) else []):
                if not isinstance(item, dict):
                    continue
                code = str(item.get('code', '')).strip()
                priority = str(item.get('priority', 'standard')).strip().lower()
                if not re.fullmatch(r'[a-z][a-z0-9_]{0,39}', code) or priority not in STATUS_PRIORITIES:
                    continue
                definitions.append({'code': code, 'label': str(item.get('label', ''))[:80],
                    'description': str(item.get('description', ''))[:500], 'priority': priority,
                    'color': STATUS_PRIORITY_COLORS[priority]})
            allowed_codes = {item['code'] for item in definitions}
            public_by_id = {str(item.get('livelabsId', '')).strip(): item for item in public_records
                            if str(item.get('livelabsId', '')).strip()}
            assignments = []
            raw_assignments = state.get('statusAssignments', []) if isinstance(state, dict) else []
            for item in (raw_assignments if isinstance(raw_assignments, list) else []):
                if not isinstance(item, dict):
                    continue
                item_id = str(item.get('livelabsId', '')).strip()
                code = str(item.get('code', '')).strip()
                record = public_by_id.get(item_id)
                content_type = str(record.get('type', '')).strip().lower() if record else ''
                if item_id in public_ids and content_type in ('workshop', 'sprint') and code in allowed_codes:
                    assignments.append({'livelabsId': item_id, 'code': code})
            public_merge = None
            if applied:
                source_summary = applied.get('summary') if isinstance(applied.get('summary'), dict) else {}
                score_policy = source_summary.get('scorePolicy') or JENKINS_SCORE_POLICY
                public_overlay = {}
                for item_id, raw_item in applied.get('overlay', {}).items():
                    public_id = str(item_id).strip()
                    if public_id not in public_ids or not isinstance(raw_item, dict):
                        continue
                    public_overlay[public_id] = enrich_dashboard_qa_overlay(dict(raw_item), score_policy)
                public_merge = {
                    'id': applied['id'], 'appliedAt': applied['appliedAt'],
                    'analyticsId': applied['analyticsId'], 'qaId': applied['qaId'],
                    'mapping': applied['mapping'],
                    'summary': {
                        'scorePolicy': source_summary.get('scorePolicy') or JENKINS_SCORE_POLICY,
                        'publicScope': {
                            'eligibleItems': len(public_records),
                            'matchedItems': len(public_overlay),
                            'unmatchedItems': max(0, len(public_records) - len(public_overlay)),
                            'coveragePercent': round(100 * len(public_overlay) / len(public_records), 1) if public_records else 0,
                        },
                    },
                    'overlay': public_overlay,
                }
                public_merge = enrich_merge(public_merge, load_evidence(STATE / 'author-evidence.json'), public_ids)
            return self.send(200, {'configured': True, 'state': {'statusDefinitions': definitions, 'statusAssignments': assignments},
                                   'qaReportMerge': public_merge, 'cleanupReview': cleanup})
        if path == '/admin':
            session = self.session()
            if not session:
                return self.file(PRIVATE / 'login.html')
            self.send_response(302)
            self.send_header('Location', '/admin/status-settings')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if path == '/admin/':
            self.send_response(302)
            self.send_header('Location', '/admin')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if path in ('/admin/dashboard-management', '/admin/review'):
            self.send_response(302)
            self.send_header('Location', '/admin/status-settings')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if path.startswith('/admin/jenkins/report/'):
            session = self.session()
            if not session:
                return self.send(401, {'error': 'Sign in required.'})
            parts = path.split('/')
            if len(parts) != 6:
                return self.send(404, {'error': 'Report file not found.'})
            try:
                target = report_file(JENKINS_ARCHIVE, parts[4], parts[5])
                mime = mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
                if target.suffix == '.html':
                    html = report_page(target.read_text(encoding='utf-8'), role=session['role'])
                    body = html.encode('utf-8')
                    if 'gzip' in self.headers.get('Accept-Encoding', ''):
                        return self.send(200, gzip.compress(body), mime + ';charset=utf-8', csp=report_csp(html), content_encoding='gzip')
                    return self.send(200, body, mime + ';charset=utf-8', csp=report_csp(html))
                csp = None
                compressed = target.with_name(target.name + '.gz')
                if 'gzip' in self.headers.get('Accept-Encoding', '') and compressed.is_file() and compressed.resolve().parent == target.parent:
                    return self.send(200, compressed.read_bytes(), mime, csp=csp, content_encoding='gzip')
                return self.send(200, target.read_bytes(), mime + (';charset=utf-8' if mime.startswith('text/') else ''), csp=csp)
            except (OSError, ValueError):
                return self.send(404, {'error': 'Report file not found.'})
        if path.rstrip('/') == '/admin/jenkins' and self.session():
            available = saved_jenkins_reports(JENKINS_ARCHIVE)
            if available:
                self.send_response(302)
                self.send_header('Location', f"/admin/jenkins/report/{available[0]['id']}/summary.html")
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
        admin_pages = {
            '/admin/status-settings': 'status-settings.html',
            '/admin/review-process': 'review-process.html',
            '/admin/jenkins': 'jenkins.html',
            '/admin/jenkins/history': 'jenkins.html',
            '/admin/inventory': 'inventory.html',
            '/admin/inventory/author-contributor-gaps': 'author-contributor-gaps.html',
        }
        page_path = path.rstrip('/') if path.startswith('/admin/') else path
        if page_path in admin_pages:
            session = self.session()
            if not session:
                return self.file(PRIVATE / 'login.html')
            html = admin_page((PRIVATE / admin_pages[page_path]).read_text(encoding='utf-8'), page_path, role=session['role'])
            return self.send(200, html.encode('utf-8'), 'text/html;charset=utf-8')
        if path in ('/admin-panel-login', '/admin-panel-login/', '/admin-panel', '/login.html', '/admin.html'):
            return self.redirect()
        if path.startswith('/api/admin/'):
            session = self.session()
            if not session:
                return self.send(401, {'error': 'Sign in required.'})
            try:
                if path == '/api/admin/session':
                    return self.send(200, {'username': session['username'], 'name': session['name'],
                                           'role': session['role'], 'userId': session['userId'], 'csrf': session['csrf'],
                                           'expires': session['expires'], 'idleExpires': session['idle_expires'],
                                           'remembered': session['remembered']})
                if path == '/api/admin/inventory':
                    return self.send(200, author_dashboard_links(admin_inventory(canonical_inventory_payload())))
                if path == '/api/admin/status-state':
                    saved = dashboard_admin_state()
                    return self.send(200, saved or {'state': {'statusDefinitions': [], 'statusAssignments': []}, 'updated': None})
                if path == '/api/admin/cleanup-review':
                    with db() as conn:
                        return self.send(200, {**review_workspace(conn), 'findingTypes':finding_types_for(conn)})
                if path == '/api/admin/review-types':
                    with db() as conn:
                        return self.send(200, {'types':finding_types_for(conn), 'assignmentCounts':finding_type_counts(conn)})
                if path == '/api/admin/weekly-runs':
                    with db() as conn:
                        rows = conn.execute('SELECT payload FROM weekly_update_runs ORDER BY created DESC LIMIT 30').fetchall()
                    return self.send(200, {'steps':list(WEEKLY_UPDATE_STEPS), 'runs':[json.loads(row['payload']) for row in rows]})
                if path == '/api/admin/qa-overlay':
                    applied = dashboard_qa_merge() or {}
                    policy = applied.get('summary', {}).get('scorePolicy') or JENKINS_SCORE_POLICY
                    applied = enrich_merge(applied, load_evidence(STATE / 'author-evidence.json'), set(applied.get('overlay', {})))
                    return self.send(200, {'scorePolicy':policy, 'overlay': {key: enrich_dashboard_qa_overlay(dict(item), policy)
                        for key, item in applied.get('overlay', {}).items() if isinstance(item, dict)}})
                if path == '/api/admin/dashboard-audit':
                    query = parse_qs(url.query)
                    maximum = float(query['max_views'][0]) if query.get('max_views') else None
                    months = int(query['months'][0]) if query.get('months') else None
                    return self.send(200, table_audit(canonical_inventory_payload(), maximum, months))
                if path == '/api/admin/jenkins/reports':
                    return self.send(200, {'reports': saved_jenkins_reports(JENKINS_ARCHIVE), 'liveJenkinsConfigured': False})
                if path == '/api/admin/jenkins/list':
                    with db() as conn:
                        saved = conn.execute('SELECT payload FROM qa_retest_list WHERE id=1').fetchone()
                    return self.send(200, {'retest': json.loads(saved['payload']) if saved else {}})
                if path == '/api/admin/jenkins/runs':
                    return self.send(200, {'source': 'local-archive', 'runs': qa_report_runs()})
                if path == '/api/admin/jenkins/run':
                    run_id = parse_qs(url.query).get('run_id', [''])[0]
                    if run_id == 'latest':
                        runs = qa_report_runs()
                        run_id = runs[0]['runId'] if runs else ''
                    if not SAFE_RUN_ID.fullmatch(run_id) or run_id in ('.', '..'):
                        return self.send(400, {'error': 'Choose a valid saved report run.'})
                    run_dir = (QA_REPORTS_ROOT / 'runs' / run_id).resolve()
                    target = (run_dir / 'summary.json').resolve()
                    if not target.is_relative_to(run_dir) or not target.is_file():
                        latest = (QA_REPORTS_ROOT / 'latest' / 'summary.json').resolve()
                        if not latest.is_relative_to((QA_REPORTS_ROOT / 'latest').resolve()) or not latest.is_file():
                            return self.send(404, {'error': 'Saved report run not found.'})
                        target = latest
                    summary = json.loads(target.read_text(encoding='utf-8'))
                    if summary.get('runId') != run_id:
                        return self.send(404, {'error': 'Saved report run not found.'})
                    return self.send(200, summary)
                return self.send(404, {'error': 'Unknown endpoint.'})
            except (ValueError, KeyError) as error:
                return self.send(400, {'error': str(error)})
        if path.startswith('/admin-assets/'):
            session = self.session()
            if not session:
                return self.send(401, {'error': 'Sign in required.'})
            name = path.removeprefix('/admin-assets/')
            if name not in ('jenkins.js', 'jenkins.css', 'jenkins-report-theme.css', 'jenkins-report-bridge.js', 'admin.css', 'admin-shell.css', 'admin-shell.js', 'status-settings.js', 'review-process.js', 'review-process.css', 'inventory.js', 'inventory.css', 'author-contributor-gaps.js', 'author-contributor-gaps.css', 'cleanup-review.js', 'cleanup-review.css'):
                return self.send(404, {'error': 'Not found.'})
            return self.file(PRIVATE / name)
        if path in ('/assets/admin-login.js', '/assets/admin-login.css'):
            return self.file(PRIVATE / ('login.js' if path.endswith('.js') else 'admin.css'))
        # Explicit public roots: never serve dev, git, runtime state or secrets.
        relative = 'index.html' if path == '/' else path.lstrip('/')
        target = (ROOT / relative).resolve()
        allowed = relative in ('index.html', 'views/index.html') or relative.startswith('assets/') or relative in ('inventory/data/public_portfolio_inventory.json', 'inventory/data/portfolio_inventory.file.js')
        if not allowed or not target.is_relative_to(ROOT) or any(part.startswith('.') for part in Path(relative).parts):
            return self.send(404, {'error': 'Not found.'})
        return self.file(target)

    def do_POST(self):
        if self.headers.get('Host') not in self.server.allowed_hosts:
            return self.send(403, {'error': 'Local host required.'})
        path = urlsplit(self.path).path
        expected_origin = self.server.public_origin or 'http://' + self.headers.get('Host', '')
        if self.headers.get('Origin') != expected_origin:
            return self.send(403, {'error': 'Same-origin request required.'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
            limit = 4096 if path == '/api/admin/login' else MAX_BODY
            if not 0 < length <= limit:
                return self.send(413, {'error': 'Request size exceeds limit.'})
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError('Expected a JSON object.')
        except (ValueError, UnicodeError):
            return self.send(400, {'error': 'Invalid JSON request.'})
        if path == '/api/admin/login':
            peer = self.client_address[0]
            with LOCK:
                attempts = [t for t in ATTEMPTS.get(peer, []) if t > time.time() - 300]
                if len(attempts) >= 5:
                    return self.send(429, {'error': 'Too many attempts. Try again in five minutes.'})
                ATTEMPTS[peer] = attempts + [time.time()]
            password = payload.get('password', '')
            username = payload.get('username')
            if not isinstance(username, str) or not isinstance(password, str):
                return self.send(400, {'error': 'Enter a username and password.'})
            username = username.strip()
            if not username or len(username) > MAX_USERNAME_LENGTH:
                return self.send(400, {'error': f'Username must contain 1–{MAX_USERNAME_LENGTH} characters.'})
            if len(password) < MIN_PASSWORD_LENGTH:
                return self.send(400, {'error': f'Password must contain at least {MIN_PASSWORD_LENGTH} characters.'})
            with db() as conn:
                if not conn.execute('SELECT 1 FROM account WHERE id=1').fetchone():
                    return self.send(503, {'error': 'Admin credentials have not been configured. Run admin-server.py --configure.'})
                account = sign_in_account(conn, username)
            digest = password_digest(password, account['salt'] if account else '00' * 16)
            if not account or not hmac.compare_digest(digest, account['digest']):
                return self.send(401, {'error': 'Invalid username or password.'})
            token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            remembered = payload.get('remember') is True
            session_seconds = REMEMBER_SESSION_SECONDS if remembered else SESSION_SECONDS
            created = time.time()
            with db() as conn:
                conn.execute('BEGIN IMMEDIATE')
                if sign_in_account(conn, username) != account:
                    return self.send(401, {'error': 'Account changed. Sign in again with the current credentials.'})
                values = (hashlib.sha256(token.encode()).hexdigest(), csrf, created + session_seconds, int(remembered), created)
                conn.execute('INSERT INTO sessions(token,csrf,expires,remembered,last_seen) VALUES(?,?,?,?,?)', values)
            with LOCK:
                ATTEMPTS.pop(peer, None)
            secure = '; Secure' if self.server.public_origin else ''
            persistence = f'; Max-Age={session_seconds}' if remembered else ''
            return self.send(200, {'ok': True, 'role': 'admin'},
                             cookie=f'll_admin={token}; Path=/; HttpOnly; SameSite=Strict{persistence}{secure}')
        session = self.session()
        if not session:
            return self.send(401, {'error': 'Sign in required.'})
        if not hmac.compare_digest(self.headers.get('X-CSRF-Token', ''), session['csrf']):
            return self.send(403, {'error': 'Session request token required.'})
        try:
            if path == '/api/admin/review-types':
                with db() as conn:
                    types = save_finding_types(conn, payload.get('types'), session)
                return self.send(200, {'types':types})
            if path == '/api/admin/cleanup-review':
                target = payload.get('recordKey')
                if not isinstance(target, str) or not target:
                    raise ValueError('Choose a valid individual record.')
                records = [record for record in canonical_inventory_payload()['records'] if record_key(record) == target]
                if len(records) != 1:
                    raise ValueError('Choose an existing individual record with a unique identity.')
                policy = read_policy()
                with db() as conn:
                    updated = save_item(conn, payload, session, legacy_retirement_status(records[0], policy), finding_types_for(conn))
                return self.send(200, {'item': updated})
            if path == '/api/admin/jenkins/list':
                with LOCK, db() as conn:
                    saved = conn.execute('SELECT payload FROM qa_retest_list WHERE id=1').fetchone()
                    updated = apply_list_operations(json.loads(saved['payload']) if saved else {}, payload.get('operations'))
                    conn.execute('INSERT OR REPLACE INTO qa_retest_list(id,payload) VALUES(1,?)', (json.dumps(updated),))
                return self.send(200, {'retest': updated})
            if path == '/api/admin/weekly-runs':
                action = payload.get('action')
                if action == 'start':
                    local_now = bucharest_now()
                    week_start = (local_now.date() - timedelta(days=local_now.weekday())).isoformat()
                    with db() as conn:
                        existing = conn.execute("SELECT payload FROM weekly_update_runs WHERE week_start=? AND status!='READY_FOR_REVIEW' ORDER BY created DESC LIMIT 1", (week_start,)).fetchone()
                        if existing:
                            return self.send(200, {'run':json.loads(existing['payload']), 'resumed':True})
                        created = local_now.isoformat(timespec='seconds')
                        run_id = f"update-{local_now.strftime('%Y%m%d')}-{secrets.token_hex(4)}"
                        run = {'runId':run_id, 'weekStart':week_start, 'startedAt':created, 'updatedAt':created,
                               'status':'IN_PROGRESS', 'steps':[{'key':step['key'], 'status':'NOT_STARTED', 'evidence':''} for step in WEEKLY_UPDATE_STEPS]}
                        conn.execute('INSERT INTO weekly_update_runs(id,week_start,created,updated,status,payload) VALUES(?,?,?,?,?,?)',
                                     (run_id, week_start, created, created, run['status'], json.dumps(run, ensure_ascii=False)))
                    return self.send(201, {'run':run, 'resumed':False})
                if action == 'save':
                    run_id = str(payload.get('runId', '')).strip()
                    if not re.fullmatch(r'update-\d{8}-[a-f0-9]{8}', run_id):
                        raise ValueError('Choose a valid weekly update run.')
                    steps = payload.get('steps')
                    if not isinstance(steps, list) or len(steps) != len(WEEKLY_UPDATE_STEPS):
                        raise ValueError('Include every workflow step exactly once.')
                    clean_steps = []
                    seen = set()
                    for item in steps:
                        if not isinstance(item, dict):
                            raise ValueError('Each workflow step must be an object.')
                        key = str(item.get('key', '')).strip()
                        if key not in WEEKLY_UPDATE_STEP_KEYS:
                            raise ValueError(f'Unknown workflow step: {key or "(empty)"}.')
                        if key in seen:
                            raise ValueError('Each workflow step can appear only once.')
                        seen.add(key)
                        status = str(item.get('status', '')).strip().upper()
                        if status not in WEEKLY_UPDATE_STATUSES:
                            raise ValueError(f'Invalid status for workflow step {key}.')
                        evidence = item.get('evidence', '')
                        if not isinstance(evidence, str) or len(evidence) > 2000:
                            raise ValueError(f'Evidence for workflow step {key} must be 2,000 characters or fewer.')
                        clean_steps.append({'key':key, 'status':status, 'evidence':evidence.strip()})
                    if seen != WEEKLY_UPDATE_STEP_KEYS:
                        raise ValueError('Include every workflow step exactly once.')
                    local_now = bucharest_now().isoformat(timespec='seconds')
                    if any(step['status'] == 'BLOCKED' for step in clean_steps):
                        status = 'BLOCKED'
                    elif all(step['status'] == 'COMPLETE' for step in clean_steps):
                        status = 'READY_FOR_REVIEW'
                    else:
                        status = 'IN_PROGRESS'
                    with db() as conn:
                        row = conn.execute('SELECT payload FROM weekly_update_runs WHERE id=?', (run_id,)).fetchone()
                        if not row:
                            raise ValueError('Weekly update run not found.')
                        run = json.loads(row['payload'])
                        run.update({'steps':clean_steps, 'updatedAt':local_now, 'status':status})
                        conn.execute('UPDATE weekly_update_runs SET updated=?,status=?,payload=? WHERE id=?',
                                     (local_now, status, json.dumps(run, ensure_ascii=False), run_id))
                    return self.send(200, {'run':run})
                raise ValueError('Choose start or save for a weekly update run.')
            if path in ('/api/admin/jenkins/retest', '/api/admin/jenkins/par-link/resolve'):
                return self.send(503, {'error': 'Live Jenkins services are not connected. Use the saved evidence and exported retest payload.'})
            if path == '/api/admin/content-visibility':
                return self.send(200, save_decision(payload, canonical_inventory_payload(), session['username']))
            if path == '/api/admin/retirement-review':
                return self.send(200, save_review_decision(payload, canonical_inventory_payload(), session['username']))
            if path == '/api/admin/logout':
                with db() as conn:
                    conn.execute('DELETE FROM sessions WHERE token=?', (session['token'],))
                return self.send(200, {'ok': True}, cookie='ll_admin=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
            if path == '/api/admin/status-state':
                definitions = payload.get('statusDefinitions')
                assignments = payload.get('statusAssignments')
                if not isinstance(definitions, list) or len(definitions) > 200 or not isinstance(assignments, list) or len(assignments) > 10000:
                    raise ValueError('Provide at most 200 status definitions and 10,000 item assignments.')
                previous = dashboard_admin_state()
                previous_state = previous.get('state', {}) if previous else {}
                previous_definitions = previous_state.get('statusDefinitions', []) if isinstance(previous_state, dict) else []
                previous_by_code = {str(item.get('code', '')): item for item in previous_definitions if isinstance(item, dict)} if isinstance(previous_definitions, list) else {}
                _, public_records, public_ids, _public_wms_ids, _public_titles = public_inventory_scope()
                public_by_id = {str(item.get('livelabsId', '')).strip(): item for item in public_records
                                if str(item.get('livelabsId', '')).strip()}
                clean_definitions = []
                seen_codes = set()
                for definition in definitions:
                    if not isinstance(definition, dict):
                        continue
                    code = str(definition.get('code', '')).strip().lower()
                    label = str(definition.get('label', '')).strip()[:80]
                    description = str(definition.get('description', '')).strip()[:500]
                    priority = str(definition.get('priority', 'standard')).strip().lower()
                    if not re.fullmatch(r'[a-z][a-z0-9_]{0,39}', code):
                        raise ValueError('Each status needs a valid stable code.')
                    if not label or not description:
                        raise ValueError('Each status needs a name and definition.')
                    if priority not in STATUS_PRIORITIES:
                        raise ValueError('Choose a valid status priority.')
                    if code in seen_codes:
                        raise ValueError('Status codes must be unique.')
                    seen_codes.add(code)
                    if code in previous_by_code and str(previous_by_code[code].get('code', '')) != code:
                        raise ValueError('A status code cannot be changed after it is created.')
                    clean_definitions.append({'code': code, 'label': label, 'description': description,
                                              'priority': priority, 'color': STATUS_PRIORITY_COLORS[priority]})
                valid_codes = {item['code'] for item in clean_definitions}
                clean_assignments = []
                seen_ids = set()
                for assignment in assignments:
                    if not isinstance(assignment, dict):
                        continue
                    item_id = str(assignment.get('livelabsId', '')).strip()
                    code = str(assignment.get('code', '')).strip()
                    record = public_by_id.get(item_id)
                    content_type = str(record.get('type', '')).strip().lower() if record else ''
                    if not item_id or item_id not in public_ids or content_type not in ('workshop', 'sprint'):
                        raise ValueError('Statuses can only be assigned to a public workshop or sprint with a LiveLabs ID.')
                    if code not in valid_codes:
                        raise ValueError('Choose a status that is still defined.')
                    if item_id in seen_ids:
                        raise ValueError('Assign one status per LiveLabs item.')
                    seen_ids.add(item_id)
                    clean_assignments.append({'livelabsId': item_id, 'code': code})
                state = {'statusDefinitions': clean_definitions, 'statusAssignments': clean_assignments}
                with LOCK:
                    saved_state = save_dashboard_status_state(state)
                try:
                    source_file = STATUS_STATE_FILE.relative_to(ROOT).as_posix()
                except ValueError:
                    source_file = 'configured Dashboard status state file'
                return self.send(200, {'ok': True, 'statusDefinitions': len(clean_definitions),
                                       'assignments': len(clean_assignments), 'sourceFile': source_file,
                                       'updated': saved_state['updated']})
            return self.send(404, {'error': 'Unknown endpoint.'})
        except ReviewConflict as error:
            return self.send(409, {'error': str(error)})
        except (ValueError, TypeError, KeyError) as error:
            return self.send(400, {'error': str(error)})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4176)
    parser.add_argument('--host', default='127.0.0.1', help='Bind address; remote binding requires --public-origin behind an HTTPS gateway')
    parser.add_argument('--public-origin', default=os.environ.get('LIVELABS_ADMIN_PUBLIC_ORIGIN'), help='Exact HTTPS origin presented by the trusted gateway, e.g. https://analytics.example.com')
    parser.add_argument('--configure', action='store_true')
    parser.add_argument('--initialize-local-account', action='store_true', help='Create a random initial password only when no account exists.')
    args = parser.parse_args()
    if args.public_origin:
        origin = urlsplit(args.public_origin)
        if origin.scheme != 'https' or not origin.netloc or origin.path or origin.query or origin.fragment or origin.username:
            raise ValueError('--public-origin must be an HTTPS origin without a path, query or credentials.')
    if args.host not in ('127.0.0.1', 'localhost') and not args.public_origin:
        raise ValueError('Remote binding requires an HTTPS public origin and a trusted gateway.')
    initialize()
    if args.initialize_local_account:
        with db() as conn:
            exists = conn.execute('SELECT 1 FROM account').fetchone()
        if exists:
            raise ValueError('An account already exists. Use --configure to change it.')
        password = secrets.token_urlsafe(24)
        configure('admin', password)
        credentials = STATE / 'initial-credentials.txt'
        credentials.write_text('Local LiveLabs Analytics admin\nUsername: admin\nPassword: ' + password + '\n\nChange this password with: python dev/scripts/admin-server.py --configure\n', encoding='utf-8')
        print('Local account created. Initial credentials file: ' + str(credentials))
        return
    if args.configure:
        configure()
        print('Credentials configured; existing main admin sessions revoked.')
        return
    with db() as conn:
        has_snapshots = conn.execute('SELECT 1 FROM snapshots LIMIT 1').fetchone() is not None
    if not has_snapshots:
        store_snapshot(current_snapshot(), 'Initial / current inventory capture')
    print(f'Local dashboard: http://127.0.0.1:{args.port}/', flush=True)
    print(f'Admin entry: http://127.0.0.1:{args.port}/admin', flush=True)
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.public_origin = args.public_origin
    server.allowed_hosts = {f'127.0.0.1:{args.port}', f'localhost:{args.port}'}
    if args.public_origin:
        server.allowed_hosts.add(urlsplit(args.public_origin).netloc)
    server.serve_forever()


if __name__ == '__main__':
    main()
