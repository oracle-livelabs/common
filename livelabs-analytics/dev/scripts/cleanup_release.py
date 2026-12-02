"""Capture a reviewable cleanup projection and prepare it for Monday delivery."""

import argparse
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import urlopen
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


ROOT = Path(__file__).resolve().parents[2]
INVENTORY = ROOT / 'inventory/data/public_portfolio_inventory.json'
MIME_SECRETS = re.compile(
    r'-----BEGIN [^\r\n]*PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{30,}\b|'
    r'\bgithub_pat_[A-Za-z0-9_]{20,}\b|https?://[^\s"<>]*objectstorage[^\s"<>]*/p/[A-Za-z0-9_-]{12,}/',
    re.IGNORECASE,
)


def bucharest_date(timestamp):
    try:
        return timestamp.astimezone(ZoneInfo('Europe/Bucharest')).date()
    except ZoneInfoNotFoundError:
        # Windows Python can lack the IANA database. Use the current EU rules.
        utc = timestamp.astimezone(timezone.utc)

        def last_sunday(month):
            last = datetime(utc.year, month, 31, 1, tzinfo=timezone.utc)
            return last - timedelta(days=(last.weekday() + 1) % 7)

        return (utc + timedelta(hours=3 if last_sunday(3) <= utc < last_sunday(10) else 2)).date()


def monday_for(timestamp):
    release_day = bucharest_date(timestamp)
    if release_day.weekday() != 0:
        raise ValueError('Cleanup publication is available on Monday in Europe/Bucharest.')
    return release_day


def public_scope(inventory=INVENTORY):
    data = inventory.read_bytes()
    ids = {str(row['livelabsId']).strip() for row in json.loads(data)['records'] if row.get('livelabsId')}
    return ids, sha256(data).hexdigest()


def safe_text(value, field, limit):
    if not isinstance(value, str) or len(value) > limit or MIME_SECRETS.search(value):
        raise ValueError(f'Invalid or sensitive text in cleanup field {field}.')
    return value


def project_finding(source):
    if not isinstance(source, dict):
        raise ValueError('Cleanup findings must be objects.')
    projected = {
        field: safe_text(source.get(field, ''), field, limit)
        for field, limit in {'id': 128, 'title': 240, 'type': 120, 'priority': 2,
                             'status': 40, 'description': 6000, 'location': 400,
                             'duplicateJenkinsCode': 120}.items()
    }
    if not projected['id'] or not projected['title'] or projected['priority'] not in {'P1', 'P2', 'P3'}:
        raise ValueError('Cleanup finding lacks an identity, title, or supported priority.')
    if projected['status'] not in {'verification_required', 'open', 'resolved'}:
        raise ValueError('Unsupported cleanup finding state.')
    return {field: value for field, value in projected.items() if value}


def public_cleanup(source, ids):
    if not isinstance(source, dict) or set(source) - ids:
        raise ValueError('Cleanup snapshot contains records outside the exact-ID public cohort.')
    projection = {}
    for item_id, item in source.items():
        if not isinstance(item, dict):
            raise ValueError('Cleanup records must be objects.')
        status = item.get('status', '')
        retirement = item.get('retirementStatus', '')
        if status not in ('', 'todo', 'in_progress', 'reviewed', 'wms_updated') or retirement not in ('', 'retire_now', 'at_risk', 'retired'):
            raise ValueError('Unsupported cleanup review or retirement state.')
        findings = item.get('findings', [])
        if not isinstance(findings, list):
            raise ValueError('Cleanup findings must be a list.')
        projected_findings = [project_finding(finding) for finding in findings]
        if len({finding['id'] for finding in projected_findings}) != len(projected_findings):
            raise ValueError('Duplicate finding IDs in a cleanup record.')
        projection[item_id] = {
            'status': status, 'retirementStatus': retirement,
            'inReview': item.get('inReview') is True,
            'authorNote': safe_text(item.get('authorNote', ''), 'authorNote', 6000),
            'findings': projected_findings,
        }
    return projection


def loopback_state(service_url):
    endpoint = urlsplit(service_url)
    if endpoint.scheme != 'http' or endpoint.hostname not in ('127.0.0.1', 'localhost', '::1') or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment or endpoint.path.rstrip('/'):
        raise ValueError('Supply the shared dev service’s loopback origin on the release host.')
    url = service_url.rstrip('/') + '/api/dashboard-admin-state'
    with urlopen(url, timeout=30) as response:
        if response.geturl() != url:
            raise ValueError('Cleanup capture must come directly from the dev service.')
        state = json.load(response)
    if 'cleanupReview' not in state:
        raise ValueError('The dev service did not supply the cleanup projection.')
    return state['cleanupReview']


def capture(service_url, output):
    ids, inventory_hash = public_scope()
    capture_time = datetime.now(timezone.utc)
    snapshot = {'schemaVersion': 1, 'capturedAt': capture_time.isoformat(), 'inventorySha256': inventory_hash,
                'cleanupReview': public_cleanup(loopback_state(service_url), ids)}
    data = (json.dumps(snapshot, ensure_ascii=False, indent=2) + '\n').encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('xb') as stream:
        stream.write(data)
    return {'path': str(output), 'sha256': sha256(data).hexdigest(), 'items': len(snapshot['cleanupReview'])}


def prepare(snapshot_path, approved_hash, now=None, inventory=INVENTORY):
    now = now or datetime.now(timezone.utc)
    release_day = monday_for(now)
    snapshot_bytes = snapshot_path.read_bytes()
    snapshot_hash = sha256(snapshot_bytes).hexdigest()
    if snapshot_hash != approved_hash.lower():
        raise ValueError('Cleanup snapshot does not match the approved SHA-256.')
    snapshot = json.loads(snapshot_bytes)
    ids, inventory_hash = public_scope(inventory)
    if snapshot.get('schemaVersion') != 1 or snapshot.get('inventorySha256') != inventory_hash:
        raise ValueError('Cleanup snapshot does not match the current reviewed inventory.')
    captured = datetime.fromisoformat(snapshot['capturedAt'])
    if captured.tzinfo is None or captured > now or release_day - bucharest_date(captured) > timedelta(days=7):
        raise ValueError('Cleanup snapshot must be captured in the seven days before this Monday release.')
    cleanup = public_cleanup(snapshot.get('cleanupReview'), ids)
    if cleanup != snapshot.get('cleanupReview'):
        raise ValueError('Reviewed cleanup snapshot contains fields outside the public projection.')
    return {
        'cleanupReview': cleanup,
        'cleanupPublishedAt': now.isoformat(),
        'evidence': {'approvedSha256': snapshot_hash, 'capturedAt': captured.isoformat(),
                     'publicationDate': release_day.isoformat(), 'items': len(cleanup)},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    freeze = sub.add_parser('capture', help='Write a new public projection for Admin review.')
    freeze.add_argument('--service-url', default='http://127.0.0.1:4175')
    freeze.add_argument('--output', type=Path, required=True)
    publish = sub.add_parser('prepare', help='Validate the reviewed snapshot for a Monday release.')
    publish.add_argument('--snapshot', type=Path, required=True)
    publish.add_argument('--approved-sha256', required=True)
    args = parser.parse_args()
    result = capture(args.service_url, args.output) if args.command == 'capture' else prepare(args.snapshot, args.approved_sha256)
    print(json.dumps(result, ensure_ascii=True))


if __name__ == '__main__':
    main()
