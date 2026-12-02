"""Export a public Jenkins projection from existing, read-only Data Merge snapshots."""
import argparse
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]


def active_merge_evidence(connection, analytics_id, qa_id, expected_overlay):
    row = connection.execute(
        'SELECT id, overlay, created FROM applied_merges WHERE analytics_id=? AND qa_id=? AND active=1',
        (analytics_id, qa_id),
    ).fetchone()
    if not row:
        return {'adminApplied': False, 'adminMergeId': None, 'adminMergeCreatedAt': None}
    stored_overlay = json.loads(row['overlay'])
    if stored_overlay != expected_overlay:
        raise ValueError('Active Admin merge differs from the exact-ID projection for the selected snapshots.')
    return {'adminApplied': True, 'adminMergeId': row['id'], 'adminMergeCreatedAt': row['created']}


def load_admin():
    scripts = ROOT / 'dev' / 'scripts'
    sys.path.insert(0, str(scripts))
    spec = importlib.util.spec_from_file_location('analytics_admin_server', scripts / 'admin-server.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def public_state(public_records):
    state_path = ROOT / 'dev' / 'config' / 'dashboard-status-state.json'
    saved = json.loads(state_path.read_text(encoding='utf-8')) if state_path.is_file() else {}
    state = saved.get('state', saved) if isinstance(saved, dict) else {}
    raw_definitions = state.get('statusDefinitions', []) if isinstance(state, dict) else []
    definitions = []
    for item in raw_definitions if isinstance(raw_definitions, list) else []:
        if not isinstance(item, dict):
            continue
        code = str(item.get('code', '')).strip()
        priority = str(item.get('priority', 'standard')).strip().lower()
        label = str(item.get('label', '')).strip()[:80]
        if not re.fullmatch(r'[a-z][a-z0-9_]{0,39}', code) or priority not in ('critical', 'high', 'standard', 'low') or not label:
            continue
        definitions.append({'code': code, 'label': label, 'description': str(item.get('description', ''))[:500],
                            'priority': priority})
    allowed_codes = {item['code'] for item in definitions}
    public_by_id = {str(item.get('livelabsId', '')).strip(): item for item in public_records
                    if str(item.get('livelabsId', '')).strip()}
    assignments = []
    raw_assignments = state.get('statusAssignments', []) if isinstance(state, dict) else []
    for item in raw_assignments if isinstance(raw_assignments, list) else []:
        if not isinstance(item, dict):
            continue
        item_id = str(item.get('livelabsId', '')).strip()
        code = str(item.get('code', '')).strip()
        record = public_by_id.get(item_id)
        content_type = str(record.get('type', '')).strip().lower() if record else ''
        if record and content_type in ('workshop', 'sprint') and code in allowed_codes:
            assignments.append({'livelabsId': item_id, 'code': code})
    return {'statusDefinitions': definitions, 'statusAssignments': assignments}


def build_payload(admin, merged, qa_summary, public_payload, public_bytes):
    records = public_payload.get('records') if isinstance(public_payload, dict) else None
    if not isinstance(records, list) or not records:
        raise ValueError('The public inventory projection is missing its records.')
    public_ids = {str(row.get('livelabsId', '')).strip() for row in records if str(row.get('livelabsId', '')).strip()}
    if not public_ids:
        raise ValueError('The public inventory projection has no LiveLabs IDs.')
    public_wms_ids = {str(row.get('wmsId', '')).strip() for row in records if str(row.get('wmsId', '')).strip()}
    public_titles = {' '.join(str(row.get('title', '')).split()).casefold() for row in records if str(row.get('title', '')).strip()}
    full_overlay = admin.build_qa_overlay_from_preview(merged, exact_ids_only=True)
    with admin.db() as connection:
        active_merge = active_merge_evidence(connection, merged['analyticsId'], merged['qaId'], full_overlay)
    overlay = {key: value for key, value in full_overlay.items() if key in public_ids}
    if not overlay:
        raise ValueError('No exact-ID Jenkins items match the public inventory.')
    if set(overlay) - public_ids:
        raise ValueError('A Jenkins overlay entry falls outside the public inventory.')
    if any(item.get('scoreValidityVersion') != 2 for item in overlay.values()):
        raise ValueError('Every projected Jenkins item needs current score validity version 2.')

    exported_at = datetime.now(timezone.utc).isoformat()
    source = merged.get('reportSummary') if isinstance(merged.get('reportSummary'), dict) else {}
    warnings = list(source.get('warnings', [])) if isinstance(source.get('warnings'), list) else []
    public_scope = {'eligibleItems': len(records), 'matchedItems': len(overlay),
                    'unmatchedItems': max(0, len(records) - len(overlay)),
                    'coveragePercent': round(100 * len(overlay) / len(records), 1)}
    report = {
        'format': source.get('format', ''),
        'runId': qa_summary.get('runId', ''),
        'runStatus': qa_summary.get('status', ''),
        'startedAt': qa_summary.get('startedAt', ''),
        'runCounts': merged.get('runCounts', {}),
        'catalogItemsInSource': source.get('catalogItemsInSource'),
        'catalogItemsInMerge': source.get('catalogItemsInMerged'),
        'excludedGroupedIdentityCount': source.get('excludedGroupedIdentityCount', 0),
        'adminApplied': active_merge['adminApplied'],
        'adminMergeId': active_merge['adminMergeId'],
        'warnings': warnings,
        'reconciliation': 'No same-run detailed findings CSV was supplied; projection uses embedded item issue summaries.',
    }
    public_merge = {
        'id': active_merge['adminMergeId'] or 'preview-' + hashlib.sha256(f"{merged['analyticsId']}:{merged['qaId']}".encode()).hexdigest()[:24],
        'generatedAt': exported_at,
        'projectionMode': ('active Admin exact-ID merge' if active_merge['adminApplied']
                           else 'reviewed exact-ID preview; no active Admin merge for these snapshots'),
        'analyticsId': merged['analyticsId'], 'qaId': merged['qaId'],
        'mapping': merged['mapping'],
        'summary': {'scorePolicy': admin.JENKINS_SCORE_POLICY, 'publicScope': public_scope, 'report': report},
        'overlay': overlay,
    }
    state = public_state(records)
    evidence = {
        'schemaVersion': 1, 'exportedAt': exported_at,
        'inventorySha256': hashlib.sha256(public_bytes).hexdigest(),
        'snapshotDate': public_payload.get('metadata', {}).get('snapshot_date'),
        'scoreValidityVersion': 2,
        'qaRunIds': [str(qa_summary.get('runId', ''))],
        'projectionMode': ('active Admin exact-ID merge' if active_merge['adminApplied'] else 'reviewed exact-ID preview'),
        **active_merge,
        'reportStatus': qa_summary.get('status', ''), 'newChecksExecuted': qa_summary.get('newChecksExecuted'),
        'sourceReportReconciled': False,
        'excludedGroupedIdentityCount': source.get('excludedGroupedIdentityCount', 0),
        'fullInventoryMatchedItems': merged.get('counts', {}).get('matchedAnalyticsRecords', 0),
        'publicMatchedItems': len(overlay),
        'publicEligibleItems': len(records),
        'unmatchedQaRows': merged.get('counts', {}).get('unmatchedQaRows', 0),
        'ambiguousQaRows': merged.get('counts', {}).get('ambiguousQaRows', 0),
        'warnings': warnings,
    }
    return {'configured': True, 'state': state, 'qaReportMerge': public_merge, 'releaseEvidence': evidence}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--analytics-snapshot', required=True)
    parser.add_argument('--qa-snapshot', required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    reports = (ROOT / 'dev' / 'reports').resolve()
    if not output.is_relative_to(reports):
        raise ValueError('Write the reviewed projection under dev/reports.')
    if output.exists():
        raise ValueError(f'Choose a new output filename; existing evidence is preserved: {output}')

    admin = load_admin()
    merged = admin.merge_sources(args.analytics_snapshot, args.qa_snapshot, 'livelabsId', 'livelabsId')
    if not merged.get('applyable') or merged.get('counts', {}).get('ambiguousQaRows', 0):
        raise ValueError('The selected snapshots do not produce a clean exact-ID preview.')
    inventory_path = ROOT / 'inventory' / 'data' / 'public_portfolio_inventory.json'
    public_bytes = inventory_path.read_bytes()
    public_payload = json.loads(public_bytes)
    canonical_payload = json.loads((ROOT / 'inventory' / 'data' / 'portfolio_inventory.json').read_text(encoding='utf-8'))
    if public_payload.get('metadata', {}).get('snapshot_date') != canonical_payload.get('metadata', {}).get('snapshot_date'):
        raise ValueError('The public projection and canonical inventory use different source snapshots.')
    if merged.get('counts', {}).get('analyticsRecords') != canonical_payload.get('metadata', {}).get('records'):
        raise ValueError('The selected Analytics snapshot does not match the current canonical inventory size.')
    qa_summary = admin.qa_snapshot_by_id(args.qa_snapshot)
    payload = build_payload(admin, merged, qa_summary, public_payload, public_bytes)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(output.name + f'.tmp-{__import__("os").getpid()}')
    if temporary.exists():
        raise ValueError(f'Preserving existing temporary file: {temporary}')
    temporary.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    temporary.replace(output)
    print(json.dumps({'output': str(output), 'publicOverlayItems': len(payload['qaReportMerge']['overlay']),
        'publicScope': payload['qaReportMerge']['summary']['publicScope'],
        'fullInventoryMatchedItems': payload['releaseEvidence']['fullInventoryMatchedItems'],
        'excludedGroupedIdentityCount': payload['releaseEvidence']['excludedGroupedIdentityCount'],
        'ambiguousQaRows': payload['releaseEvidence']['ambiguousQaRows'], 'adminApplied': False}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
