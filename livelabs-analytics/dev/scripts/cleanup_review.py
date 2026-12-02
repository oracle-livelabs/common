"""Private, revisioned cleanup workflow and the author-facing projection."""

import json
import re
import secrets
from datetime import datetime, timezone

STATUSES = ('', 'todo', 'in_progress', 'reviewed', 'wms_updated')
RETIREMENT = ('', 'at_risk', 'retire_now', 'retired')
APPROVALS = ('retire_now', 'retired')
PUBLIC_STATUSES = {'todo': 'To do', 'in_progress': 'In progress', 'reviewed': 'Reviewed', 'wms_updated': 'WMS updated'}
FINDING_PRIORITIES = ('P1', 'P2', 'P3')
DEFAULT_FINDING_TYPES = [
    {'code':'security_info_visible_in_image', 'label':'Security information visible in an image', 'priority':'P1',
     'description':'A screenshot exposes credentials, account identifiers, or other sensitive information.'},
    {'code':'outdated_ui_screenshot', 'label':'Outdated UI screenshot', 'priority':'P3',
     'description':'A screenshot no longer matches the current interface and may need an update.'},
]
PRIVATE_TEXT = re.compile(r'/p/(?!\*{3}/)[^/\s]+/n/|-----BEGIN [^-]*PRIVATE KEY-----|(?:password|token|secret)\s*[:=]\s*\S+', re.I)


class ReviewConflict(ValueError):
    pass


def initialize_cleanup(conn):
    conn.execute('''CREATE TABLE IF NOT EXISTS cleanup_items (
        record_key TEXT PRIMARY KEY, reviewer_id TEXT, revision INTEGER NOT NULL, payload TEXT NOT NULL
    )''')
    conn.execute('''CREATE TABLE IF NOT EXISTS cleanup_history (
        id INTEGER PRIMARY KEY, record_key TEXT NOT NULL, reviewer_id TEXT, actor_id TEXT NOT NULL, payload TEXT NOT NULL
    )''')
    conn.execute('CREATE INDEX IF NOT EXISTS cleanup_history_record ON cleanup_history(record_key, id)')
    conn.execute('''CREATE TABLE IF NOT EXISTS cleanup_finding_type_state (
        id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    )''')
def history_for(conn, record_key):
    rows = conn.execute('SELECT payload FROM cleanup_history WHERE record_key=? ORDER BY id DESC LIMIT 30', (record_key,))
    return [{key: value for key, value in json.loads(row['payload']).items() if key not in ('previous', 'current')}
            for row in rows]


def review_workspace(conn):
    items = {row['record_key']: json.loads(row['payload']) for row in conn.execute('SELECT record_key,payload FROM cleanup_items')}
    for key, item in items.items():
        item.pop('tags', None)
        item.pop('reviewerId', None)
        item['history'] = [{field: value for field, value in row.items() if field not in ('tags', 'reviewerId', 'reviewerName')}
                           for row in history_for(conn, key)]
    return {'items': items}


def author_text(value, field, limit, *, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f'{field} must be {"1–" if required else "at most "}{limit} characters.')
    if PRIVATE_TEXT.search(value):
        raise ValueError(f'{field} contains a possible secret. Remove or mask it before saving.')
    return value.strip()


def finding_types_for(conn):
    row = conn.execute('SELECT payload FROM cleanup_finding_type_state WHERE id=1').fetchone()
    if not row:
        return json.loads(json.dumps(DEFAULT_FINDING_TYPES))
    values = json.loads(row['payload'])
    if not isinstance(values, list):
        raise ValueError('The saved review finding types are invalid.')
    return values


def finding_type_counts(conn):
    counts = {}
    for row in conn.execute('SELECT payload FROM cleanup_items'):
        item = json.loads(row['payload'])
        for finding in item.get('findings', []):
            code = finding.get('typeCode') if isinstance(finding, dict) else None
            if code:
                counts[code] = counts.get(code, 0) + 1
    return counts


def save_finding_types(conn, values, actor):
    if not isinstance(values, list) or len(values) > 100:
        raise ValueError('Enter up to 100 review finding types.')
    previous = {item['code']: item for item in finding_types_for(conn)}
    assigned = finding_type_counts(conn)
    clean, codes, labels = [], set(), set()
    for value in values:
        if not isinstance(value, dict):
            raise ValueError('Each review finding type must be an object.')
        code = str(value.get('code', '')).strip().lower()
        label = author_text(value.get('label'), 'Finding type name', 80, required=True)
        priority = str(value.get('priority', '')).strip().upper()
        description = author_text(value.get('description'), 'Finding type definition', 500, required=True)
        if not re.fullmatch(r'[a-z][a-z0-9_]{0,39}', code):
            raise ValueError('Each finding type needs a stable code made from letters, numbers, and underscores.')
        if priority not in FINDING_PRIORITIES:
            raise ValueError('Choose P1, P2, or P3 for each finding type.')
        if code in codes or label.casefold() in labels:
            raise ValueError('Finding type codes and names must be unique.')
        old = previous.get(code)
        if assigned.get(code) and old and (old.get('label') != label or old.get('priority') != priority):
            raise ValueError('Remove findings assigned to this type before changing its name or priority.')
        codes.add(code)
        labels.add(label.casefold())
        clean.append({'code':code, 'label':label, 'priority':priority, 'description':description})
    for code, count in assigned.items():
        if code not in codes:
            raise ValueError(f'Remove the {count} finding(s) assigned to {code} before deleting this type.')
    updated_at = datetime.now(timezone.utc).isoformat(timespec='seconds')
    updated_by = str(actor.get('name') or actor.get('username') or 'Admin')
    conn.execute('''INSERT INTO cleanup_finding_type_state(id,payload,updated_at,updated_by) VALUES(1,?,?,?)
        ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at,updated_by=excluded.updated_by''',
        (json.dumps(clean, ensure_ascii=False), updated_at, updated_by))
    return clean


def clean_findings(findings, finding_types=None, previous_findings=None):
    if not isinstance(findings, list) or len(findings) > 50:
        raise ValueError('Enter up to 50 findings per item.')
    type_by_code = {item['code']: item for item in finding_types or [] if isinstance(item, dict) and item.get('code')}
    previous_by_id = {item.get('id'): item for item in previous_findings or [] if isinstance(item, dict) and item.get('id')}
    clean, seen = [], set()
    for finding in findings:
        if not isinstance(finding, dict):
            raise ValueError('Each finding must be an object.')
        key = finding.get('id') or secrets.token_hex(16)
        if not isinstance(key, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', key) or key in seen:
            raise ValueError('Each finding needs a distinct valid ID.')
        seen.add(key)
        if finding.get('status') not in ('open', 'verification_required', 'resolved'):
            raise ValueError('Choose a priority and status for each finding.')
        previous = previous_by_id.get(key, {})
        code = finding.get('typeCode') or previous.get('typeCode')
        definition = type_by_code.get(code)
        if definition:
            type_code, type_label, priority = definition['code'], definition['label'], definition['priority']
        elif previous and finding.get('type') == previous.get('type') and finding.get('priority') == previous.get('priority'):
            # Preserve older free-text findings during unrelated cleanup edits.
            type_code, type_label, priority = previous.get('typeCode'), previous.get('type', ''), previous.get('priority')
        else:
            raise ValueError('Choose a saved review finding type. Its priority is set by Admin.')
        if priority not in FINDING_PRIORITIES:
            raise ValueError('Choose a finding type with a valid priority.')
        item = {'id': key, 'typeCode':type_code, 'title': author_text(finding.get('title'), 'Finding title', 120, required=True),
                'type': type_label, 'priority':priority, 'status': finding['status'],
                'description': author_text(finding.get('description'), 'Author explanation', 1000, required=True),
                'location': author_text(finding.get('location', ''), 'Finding location', 240)}
        duplicate = finding.get('duplicateJenkinsCode') or ''
        if duplicate:
            if not isinstance(duplicate, str) or not re.fullmatch(r'[A-Z][A-Z0-9_]{0,79}', duplicate):
                raise ValueError('Use the exact Jenkins finding code to link a duplicate.')
            item['duplicateJenkinsCode'] = duplicate
        clean.append(item)
    return clean


def save_item(conn, data, actor, legacy_retirement='', finding_types=None):
    key, revision = data['recordKey'], data.get('revision')
    if type(revision) is not int or revision < 0:
        raise ValueError('A current item revision is required.')
    conn.execute('BEGIN IMMEDIATE')
    previous = conn.execute('SELECT * FROM cleanup_items WHERE record_key=?', (key,)).fetchone()
    if (previous['revision'] if previous else 0) != revision:
        raise ReviewConflict('This item changed while you were reviewing it. Reload the record and try again.')
    old = json.loads(previous['payload']) if previous else {}
    status, retirement, in_review = data.get('status'), data.get('retirementStatus'), data.get('inReview')
    if status not in STATUSES or retirement not in RETIREMENT or type(in_review) is not bool:
        raise ValueError('Choose valid review and retirement statuses.')
    old_retirement = old.get('retirementStatus', legacy_retirement)
    if retirement == 'retired' and legacy_retirement != 'retired':
        raise ValueError('The current WMS inventory must confirm retirement before an item can be marked Retired.')
    note = author_text(data.get('authorNote', ''), 'Author note', 1500,
                       required=retirement == 'retire_now' and retirement != old_retirement)
    findings = clean_findings(data.get('findings', []), finding_types, old.get('findings', []))
    now = datetime.now(timezone.utc).isoformat(timespec='seconds')
    reviewer_id = None
    item = {'revision': revision + 1, 'inReview': in_review, 'status': status,
            'retirementStatus': retirement, 'findings': findings,
            'authorNote': note, 'updatedAt': now, 'updatedBy': actor['name']}
    event = {'at': now, 'actor': actor['name'], 'actorId': actor['userId'], 'inReview': in_review, 'status': status,
             'retirementStatus': retirement, 'findingCount': len(findings),
             'revision': item['revision'], 'previous': old, 'current': item}
    conn.execute('''INSERT INTO cleanup_items(record_key,reviewer_id,revision,payload) VALUES(?,?,?,?)
        ON CONFLICT(record_key) DO UPDATE SET reviewer_id=excluded.reviewer_id,revision=excluded.revision,payload=excluded.payload''',
        (key, reviewer_id, item['revision'], json.dumps(item, ensure_ascii=False)))
    conn.execute('INSERT INTO cleanup_history(record_key,reviewer_id,actor_id,payload) VALUES(?,?,?,?)',
                 (key, reviewer_id, actor['userId'], json.dumps(event, ensure_ascii=False)))
    return {**item, 'history': history_for(conn, key)}


def author_projection(conn, public_ids):
    result = {}
    for row in conn.execute('SELECT record_key,payload FROM cleanup_items'):
        key = row['record_key']
        if not key.startswith('livelabs:') or key[9:] not in public_ids:
            continue
        item = json.loads(row['payload'])
        if not any(item.get(field) for field in ('findings', 'status', 'authorNote', 'retirementStatus', 'inReview')):
            continue
        result[key[9:]] = {field: item[field] for field in ('status', 'retirementStatus', 'findings', 'authorNote', 'inReview')}
    return result
