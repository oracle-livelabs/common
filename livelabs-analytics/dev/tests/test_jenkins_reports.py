import copy
import gzip
import gc
import http.client
import importlib.util
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
from jenkins_reports import normalize_report, report_file, reports, apply_list_operations
EXPORT_SPEC = importlib.util.spec_from_file_location(
    'reviewed_jenkins_export', SCRIPTS / 'export-reviewed-jenkins-preview.py'
)
reviewed_export = importlib.util.module_from_spec(EXPORT_SPEC)
EXPORT_SPEC.loader.exec_module(reviewed_export)


class ReportTests(unittest.TestCase):
    def setUp(self):
        self.export = {'schemaVersion': 2, 'run': {'id': 'run-1', 'counts': {'total': 1}}, 'items': [
            {'livelabsId': '123', 'type': 'workshop', 'catalog': {'ids': ['123']},
             'checks': [{'title': 'Preview', 'file': 'check.spec.ts'}],
             'issues': [{'code': 'BROKEN_VISIBLE_LINK', 'priority': 'P1', 'details': [{'href': 'https://example.com/doc'}]}]}]}

    def test_preserves_checks_and_evidence_without_mutating_source(self):
        original = copy.deepcopy(self.export)
        result = normalize_report(self.export, for_merge=True)
        self.assertEqual(result['catalogItems'][0]['tests'], self.export['items'][0]['checks'])
        self.assertEqual(result['catalogItems'][0]['issues'], self.export['items'][0]['issues'])
        self.assertEqual(self.export, original)

    def test_static_projection_reports_applied_merge_only_when_stored_overlay_matches(self):
        connection = sqlite3.connect(':memory:')
        connection.row_factory = sqlite3.Row
        connection.execute('CREATE TABLE applied_merges (id TEXT, analytics_id TEXT, qa_id TEXT, overlay TEXT, created TEXT, active INTEGER)')
        expected = {'123': {'scoreState': 'scored'}}
        self.assertEqual(
            reviewed_export.active_merge_evidence(connection, 'analytics', 'qa', expected),
            {'adminApplied': False, 'adminMergeId': None, 'adminMergeCreatedAt': None},
        )
        connection.execute('INSERT INTO applied_merges VALUES(?,?,?,?,?,1)',
                           ('merge-1', 'analytics', 'qa', json.dumps(expected), '2026-11-19T19:17:57Z'))
        self.assertEqual(
            reviewed_export.active_merge_evidence(connection, 'analytics', 'qa', expected),
            {'adminApplied': True, 'adminMergeId': 'merge-1', 'adminMergeCreatedAt': '2026-11-19T19:17:57Z'},
        )
        with self.assertRaisesRegex(ValueError, 'differs from the exact-ID projection'):
            reviewed_export.active_merge_evidence(connection, 'analytics', 'qa', {'123': {'scoreState': 'invalid'}})
        connection.close()

    def test_grouped_ids_are_excluded_from_partial_merge_with_warning(self):
        self.export['items'][0]['catalog']['ids'].append('456')
        self.assertEqual(len(normalize_report(self.export)['sourceReport']['groupedIdentities']), 1)
        self.export['items'].append({'livelabsId': '789', 'type': 'workshop', 'catalog': {'ids': ['789']},
                                     'checks': [{'title': 'Exact item check'}], 'issues': []})
        result = normalize_report(self.export, for_merge=True)
        self.assertEqual([item['catalogItem']['livelabsId'] for item in result['catalogItems']], ['789'])
        self.assertEqual(result['sourceReport']['excludedGroupedIdentityCount'], 1)
        self.assertIn('excluded from the merge', result['sourceReport']['warnings'][0])
        self.assertEqual(result['counts']['total'], 1, 'Run-level source counts remain unchanged by the partial item merge.')

    def test_normalized_grouped_items_are_filtered_before_merge_validation(self):
        payload = {'runId': 'run-1', 'catalogItems': [
            {'key': 'workshop:123', 'catalogItem': {'livelabsId': '123', 'ids': ['123', '456']}, 'tests': [], 'issues': []},
            {'key': 'workshop:789', 'catalogItem': {'livelabsId': '789', 'ids': ['789']}, 'tests': [], 'issues': []}],
            'failures': [{'catalogItem': {'livelabsId': '123'}}, {'catalogItem': {'livelabsId': '789'}}],
            'sourceReport': {'format': 'catalog-results-v2'}}
        result = normalize_report(payload, for_merge=True)
        self.assertEqual([item['catalogItem']['livelabsId'] for item in result['catalogItems']], ['789'])
        self.assertEqual([item['catalogItem']['livelabsId'] for item in result['failures']], ['789'])
        self.assertEqual(result['sourceReport']['catalogItemsInSource'], 2)
        self.assertEqual(result['sourceReport']['catalogItemsInMerged'], 1)

    def test_recorded_diagnostics_preserved_without_dead_attachment_links(self):
        self.export['items'][0]['evidence'] = [{'errors':['HTTP 404'], 'failedStep':{'title':'Open link'},
            'steps':[{'title':'Click documentation'}], 'bugSummary':'Broken documentation URL',
            'attachments':[{'name':'screenshot','path':'missing.png'}]}]
        result = normalize_report(self.export)
        failure = result['failures'][0]
        self.assertEqual(failure['catalogItem']['id'], '123')
        for field in ('errors','failedStep','steps','bugSummary'):
            self.assertEqual(failure[field], self.export['items'][0]['evidence'][0][field])
        self.assertEqual(failure['attachments'], [])

    def test_same_title_is_not_identity(self):
        second = copy.deepcopy(self.export['items'][0]); second.update(livelabsId='456', catalog={'ids':['456']})
        self.export['items'].append(second)
        for item in self.export['items']: item['title'] = 'Same title'
        self.assertEqual(len(normalize_report(self.export, for_merge=True)['catalogItems']), 2)

    def test_duplicate_id_rejected(self):
        self.export['items'].append(copy.deepcopy(self.export['items'][0]))
        with self.assertRaisesRegex(ValueError, 'unique'):
            normalize_report(self.export)

    def test_inline_script_injection_in_run_id_rejected_in_both_formats(self):
        for run_id in ['probe</script><script>alert(1)</script>', '..', '', None]:
            self.export['run']['id'] = run_id
            for payload in (self.export, {'runId':run_id, 'catalogItems':[]}):
                with self.assertRaisesRegex(ValueError, 'run ID'):
                    normalize_report(payload)

    def test_review_list_identity_and_removal(self):
        entry = {'testId':'run-1:workshop:123','executionId':'run-1','itemId':'123'}
        saved = apply_list_operations({}, [{'id':entry['testId'],'entry':entry}])
        self.assertEqual(len(saved), 1)
        self.assertEqual(apply_list_operations(saved, [{'id':entry['testId'],'remove':True}]), {})
        with self.assertRaises(ValueError): apply_list_operations({}, [{'id':'wrong','entry':entry}])


class ProtectedReportHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('jenkins_admin_under_test', SCRIPTS / 'admin-server.py')
        cls.app = importlib.util.module_from_spec(spec); spec.loader.exec_module(cls.app)
        cls.temp = tempfile.TemporaryDirectory()
        cls.app.STATE = Path(cls.temp.name)
        cls.app.DATABASE = cls.app.STATE / 'test.sqlite3'
        cls.app.JENKINS_ARCHIVE = cls.app.STATE / 'reports'
        cls.report_id = 'a' * 64
        directory = cls.app.JENKINS_ARCHIVE / cls.report_id; directory.mkdir(parents=True)
        normalized = {'runId':'saved-run', 'status':'failed', 'counts':{'total':2,'failed':1},
            'catalogItems':[{'key':'workshop:123','catalogItem':{'livelabsId':'123','ids':['123','456']},'tests':[],'issues':[]},
                            {'key':'workshop:789','catalogItem':{'livelabsId':'789','ids':['789']},'tests':[],'issues':[]}],
            'failures':[{'catalogItem':{'livelabsId':'123'}},{'catalogItem':{'livelabsId':'789'}}],
            'sourceReport':{'format':'catalog-results-v2'}}
        (directory / 'source-normalized.json').write_text(json.dumps(normalized), encoding='utf-8')
        html = b'<html><head></head><body><script>const ok = true;</script>Saved report</body></html>'
        (directory / 'manifest.json').write_text(json.dumps({'id':cls.report_id, 'runId':'saved-run', 'startedAt':'2026-10-15'}))
        (directory / 'summary.html').write_bytes(html)
        (directory / 'summary.html.gz').write_bytes(gzip.compress(html))
        cls.app.initialize(); cls.app.configure('fixture-reviewer', 'fixture-password-not-a-real-account')
        cls.server = cls.app.ThreadingHTTPServer(('127.0.0.1', 0), cls.app.Handler)
        cls.port = cls.server.server_address[1]
        cls.server.public_origin = None
        cls.server.allowed_hosts = {f'127.0.0.1:{cls.port}'}
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True);cls.thread.start()
        status, headers, _ = cls.request('POST', '/api/admin/login', {'username':'fixture-reviewer','password':'fixture-password-not-a-real-account'})
        assert status == 200
        cls.cookie = headers['Set-Cookie'].split(';')[0]
        _, _, body = cls.request('GET', '/api/admin/session', cookie=cls.cookie)
        cls.csrf = json.loads(body)['csrf']

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown();cls.server.server_close();cls.thread.join();gc.collect();cls.temp.cleanup()

    @classmethod
    def request(cls, method, path, payload=None, cookie='', csrf='', extra=None):
        conn = http.client.HTTPConnection('127.0.0.1', cls.port)
        headers = {'Origin':f'http://127.0.0.1:{cls.port}', 'Content-Type':'application/json'}
        if cookie: headers['Cookie'] = cookie
        if csrf: headers['X-CSRF-Token'] = csrf
        headers.update(extra or {})
        conn.request(method, path, body=json.dumps(payload) if payload is not None else None, headers=headers)
        response = conn.getresponse(); result = response.status, dict(response.getheaders()), response.read();conn.close();return result

    def test_private_routes_require_sign_in(self):
        for path in ['/api/admin/jenkins/reports','/api/admin/jenkins/list', f'/admin/jenkins/report/{self.report_id}/summary.html','/admin-assets/jenkins-report-bridge.js']:
            self.assertEqual(self.request('GET', path)[0], 401, path)

    def test_supplemental_contacts_are_public_item_scoped_and_remote_authenticated(self):
        source = self.app.STATE / 'views-contacts.json'
        source.write_text(json.dumps({'items': {'4336': {'email':'contact@example.test','type':'Technical'},
                                               'not-public': {'email':'private@example.test','type':'Manager'}}}))
        try:
            status, headers, body = self.request('GET', '/api/dashboard-contacts')
            self.assertEqual(status, 200)
            self.assertEqual(headers['Cache-Control'], 'no-store')
            self.assertEqual(list(json.loads(body)['items']), ['4336'])
            self.server.public_origin = 'https://analytics.example.test'
            self.assertEqual(self.request('GET', '/api/dashboard-contacts')[0], 401)
            self.assertEqual(self.request('GET', '/api/dashboard-contacts', cookie=self.cookie)[0], 200)
            self.assertEqual(self.request('GET', '/.private/admin/views-contacts.json')[0], 404)
        finally:
            self.server.public_origin = None
            source.unlink()

    def test_authenticated_gzip_and_script_hash_policy(self):
        status, headers, body = self.request('GET', f'/admin/jenkins/report/{self.report_id}/summary.html', cookie=self.cookie, extra={'Accept-Encoding':'gzip'})
        self.assertEqual(status, 200);self.assertIn(b'Saved report', gzip.decompress(body))
        self.assertIn("'sha256-", headers['Content-Security-Policy'])
        self.assertNotIn("script-src 'self' 'unsafe-inline'", headers['Content-Security-Policy'])
        rendered = gzip.decompress(body)
        self.assertIn(b'analytics-shell-layout', rendered)
        self.assertEqual(rendered.count(b'Back to dashboard'), 1)
        self.assertIn(b'href="/admin/jenkins" aria-current="page"', rendered)
        original = (self.app.JENKINS_ARCHIVE / self.report_id / 'summary.html').read_bytes()
        self.assertNotIn(b'analytics-shell-layout', original)
        self.assertEqual(gzip.decompress((self.app.JENKINS_ARCHIVE / self.report_id / 'summary.html.gz').read_bytes()), original)

    def test_admin_navigation_has_no_user_settings_page_or_user_management_api(self):
        for route in ('status-settings', 'inventory', 'inventory/author-contributor-gaps', 'jenkins/history'):
            status, _, body = self.request('GET', '/admin/' + route, cookie=self.cookie)
            self.assertEqual(status, 200)
            self.assertEqual(body.count(b'Back to dashboard'), 1, route)
            self.assertNotIn(b'User settings', body, route)
            self.assertIn(b'/admin/status-settings', body, route)
            self.assertIn(b'Status settings', body, route)
            self.assertIn(b'/admin-assets/admin-shell.js', body, route)
        for route in ('/admin/user-settings', '/admin-assets/user-settings.js', '/api/admin/users'):
            self.assertEqual(self.request('GET', route, cookie=self.cookie)[0], 404, route)

    def test_admin_data_merge_page_and_endpoints_are_removed(self):
        status, _, _ = self.request('GET', '/admin/data-merge', cookie=self.cookie)
        self.assertEqual(status, 404)
        status, _, body = self.request('GET', '/admin/status-settings', cookie=self.cookie)
        self.assertEqual(status, 200)
        self.assertIn(b'Status settings', body)
        self.assertNotIn(b'Dashboard tags', body)
        self.assertNotIn(b'/admin/data-merge', body)
        for route in (
            '/admin-assets/data-merge.js',
            '/api/admin/parse-xlsx',
            '/api/admin/qa-snapshots',
            '/api/admin/qa-snapshot?snapshot=missing',
            '/api/admin/merges',
            '/api/admin/merge-preview?analytics_id=missing&qa_id=missing',
            '/api/admin/merge.csv?analytics_id=missing&qa_id=missing',
        ):
            with self.subTest(route=route):
                self.assertEqual(self.request('GET', route, cookie=self.cookie)[0], 404)
        for route in ('/api/admin/parse-xlsx', '/api/admin/qa-snapshots', '/api/admin/merges'):
            with self.subTest(post_route=route):
                self.assertEqual(self.request('POST', route, {}, cookie=self.cookie, csrf=self.csrf)[0], 404)

    def test_weekly_update_runs_are_authenticated_csrf_protected_and_persisted(self):
        self.assertEqual(self.request('GET', '/api/admin/weekly-runs')[0], 401)
        self.assertEqual(self.request('POST', '/api/admin/weekly-runs', {'action':'start'}, cookie=self.cookie)[0], 403)
        status, _, body = self.request('POST', '/api/admin/weekly-runs', {'action':'start'}, cookie=self.cookie, csrf=self.csrf)
        self.assertIn(status, (200, 201))  # Reuse an unfinished run for the current week.
        run = json.loads(body)['run']
        self.assertRegex(run['runId'], r'^update-\d{8}-[a-f0-9]{8}$')
        self.assertEqual(run['status'], 'IN_PROGRESS')
        self.assertTrue(run['steps'])
        step = run['steps'][0]
        step['status'] = 'COMPLETE'
        step['evidence'] = 'verified local source bundle'
        status, _, saved_body = self.request('POST', '/api/admin/weekly-runs',
            {'action':'save', 'runId':run['runId'], 'steps':run['steps']}, cookie=self.cookie, csrf=self.csrf)
        self.assertEqual(status, 200)
        saved = json.loads(saved_body)['run']
        self.assertEqual(saved['steps'][0]['status'], 'COMPLETE')
        self.assertEqual(saved['steps'][0]['evidence'], 'verified local source bundle')
        listed = json.loads(self.request('GET', '/api/admin/weekly-runs', cookie=self.cookie)[2])
        self.assertEqual(listed['runs'][0]['runId'], run['runId'])
        self.assertEqual(listed['runs'][0]['steps'][0]['status'], 'COMPLETE')

    def test_weekly_update_rejects_unknown_steps_and_invalid_status(self):
        status, _, body = self.request('POST', '/api/admin/weekly-runs', {'action':'start'}, cookie=self.cookie, csrf=self.csrf)
        run = json.loads(body)['run']
        invalid = [dict(step) for step in run['steps']]
        invalid[0]['key'] = 'not-a-step'
        status, _, body = self.request('POST', '/api/admin/weekly-runs',
            {'action':'save', 'runId':run['runId'], 'steps':invalid}, cookie=self.cookie, csrf=self.csrf)
        self.assertEqual(status, 400)
        self.assertIn(b'Unknown workflow step', body)

    def test_admin_entry_opens_full_report_and_history_remains_available(self):
        status, headers, _ = self.request('GET', '/admin/jenkins', cookie=self.cookie)
        self.assertEqual(status, 302)
        self.assertEqual(headers['Location'], f'/admin/jenkins/report/{self.report_id}/summary.html')
        self.assertEqual(self.request('GET', '/admin/jenkins/history', cookie=self.cookie)[0], 200)

    def test_path_traversal_and_private_source_files_denied(self):
        for suffix in ['../summary.html', 'source-normalized.json', 'manifest.json', '%2e%2e%2fadmin.sqlite3']:
            self.assertEqual(self.request('GET', f'/admin/jenkins/report/{self.report_id}/{suffix}', cookie=self.cookie)[0],404)

    def test_list_requires_csrf_and_persists(self):
        key = 'run-1:workshop:123'
        payload = {'operations':[{'id':key,'entry':{'testId':key,'executionId':'run-1','itemId':'123'}}]}
        self.assertEqual(self.request('POST','/api/admin/jenkins/list',payload,cookie=self.cookie)[0],403)
        self.assertEqual(self.request('POST','/api/admin/jenkins/list',payload,cookie=self.cookie,csrf=self.csrf)[0],200)
        self.assertIn(key,json.loads(self.request('GET','/api/admin/jenkins/list',cookie=self.cookie)[2])['retest'])

    def test_no_fake_live_retest(self):
        self.assertEqual(self.request('POST','/api/admin/jenkins/retest',{},cookie=self.cookie,csrf=self.csrf)[0],503)

    def test_reviewed_exact_id_overlay_preserves_invalid_score_state(self):
        inventory = {'records':[{'key':'livelabs:1','livelabsId':'1'}]}
        for counts, tests in [({'passed':1,'total':0}, []), ({'passed':1,'other':1}, []),
                              ({'passed':-1,'failed':2}, []), ({}, [{'title':'Scan','status':'interrupted'}])]:
            report = {'runId':'fixture','sourceReport':{},'catalogItems':[{'catalogItem':{'livelabsId':'1'},
                'status':'failed','counts':counts,'tests':tests,'issues':[{'code':'POSSIBLE_TYPO','count':2}]}]}
            with patch.object(self.app, 'snapshot_by_id', return_value=inventory), patch.object(self.app, 'qa_snapshot_by_id', return_value=report):
                preview = self.app.merge_sources('fixture-inventory', 'fixture-qa')
                overlay = self.app.build_qa_overlay_from_preview(preview)
            item = overlay['1']
            self.assertIsNone(item['jenkinsErrorScore'], (counts, tests))
            self.assertEqual(item['scoreState'], preview['rows'][0]['qaJenkinsScoreState'])

    def test_public_jenkins_projection_is_exact_id_scoped(self):
        merged = {
            'applyable': True,
            'mapping': {'analyticsField': 'livelabsId', 'qaField': 'livelabsId'},
            'counts': {'ambiguousQaRows': 0},
            'rows': [
                {'matchStatus': 'matched', 'analyticsRecordKey': 'livelabs:1', 'livelabsId': '1',
                 'qaRunId': 'run-public', 'qaRunStatus': 'failed', 'qaStartedAt': '2026-11-17T10:57:42Z',
                 'qaItemTitle': 'Public record', 'qaItemStatus': 'failed', 'qaReportPairing': '',
                 'qaTestCounts': {'passed': 1, 'failed': 1, 'skipped': 0, 'other': 0},
                 'qaIssueDetails': [{'code': 'POSSIBLE_TYPO', 'priority': 'P2', 'count': 2},
                                    {'code': 'BROKEN_VISIBLE_LINK', 'priority': 'P1', 'count': 1}]},
                {'matchStatus': 'matched', 'analyticsRecordKey': 'livelabs:2', 'livelabsId': '2',
                 'qaRunId': 'run-public', 'qaRunStatus': 'failed', 'qaStartedAt': '2026-11-17T10:57:42Z',
                 'qaItemTitle': 'Private record', 'qaItemStatus': 'failed', 'qaReportPairing': '',
                 'qaTestCounts': {'passed': 0, 'failed': 1, 'skipped': 0, 'other': 0},
                 'qaIssueDetails': [{'code': 'POSSIBLE_TYPO', 'priority': 'P2', 'count': 1}]},
                {'matchStatus': 'unmatched', 'analyticsRecordKey': '', 'livelabsId': '3',
                 'qaIssueDetails': [{'code': 'POSSIBLE_TYPO', 'priority': 'P2', 'count': 8}]},
            ],
        }
        builder = getattr(self.app, 'build_qa_overlay_from_preview', None)
        self.assertTrue(callable(builder), 'The static release exporter requires the exact-ID overlay builder.')
        overlay = builder(merged, eligible_ids={'1'}, exact_ids_only=True)
        self.assertEqual(set(overlay), {'1'})
        self.assertEqual(overlay['1']['priorityCounts']['p1'], 1)
        self.assertEqual(overlay['1']['priorityCounts']['p2Occurrences'], 2)
        self.assertEqual(overlay['1']['runStatus'], 'failed')

        merged['mapping']['analyticsField'] = 'wmsId'
        with self.assertRaisesRegex(ValueError, 'LiveLabs ID'):
            builder(merged, eligible_ids={'1'}, exact_ids_only=True)


if __name__ == '__main__': unittest.main()

