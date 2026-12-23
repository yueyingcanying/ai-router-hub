import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from bridge import native_host, bridge


class OperationLogTest(unittest.TestCase):
    def test_no_state_folder(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td).resolve()
            state = dict(workspace=root)
            for action in ['workspace_brief', 'append_log']:
                self.assertFalse(native_host.handle_request(state, dict(action=action))['ok'])
            for action in ['health', 'list_dir', 'write_file']:
                req = dict(action=action, path='test.txt' if action=='write_file' else '.', content='hello', confirmed=True)
                self.assertTrue(native_host.handle_request(state, req)['ok'])
            self.assertEqual([entry.name for entry in root.iterdir()], ['test.txt'])

    def test_http(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td).resolve()
            handler = bridge.make_handler(root, 'test')
            for action in ['workspace_brief', 'append_log', 'write_file']:
                req = object.__new__(handler)
                req.path = '/api/' + action
                req._check_auth = lambda: True
                req._read_json = lambda: dict(path='test.txt', content='test', confirmed=True)
                codes = []
                req._send_json = lambda code, body: codes.append(code)
                req.do_POST()
                self.assertEqual(codes, [200 if action == 'write_file' else 404])
            self.assertFalse((root/'.ai-router').exists())

    def test_staging_cleanup_requires_exact_match(self):
        with tempfile.TemporaryDirectory() as td, patch.object(native_host, '__file__', str(Path(td)/'native_host.py')):
            pending = Path(td)/'legacy-operations.local.json'
            rows = [dict(tool='edit_file')]
            pending.write_text(json.dumps(rows), encoding='utf-8')
            state = dict(workspace=None)
            action = dict(action='finish_log_import', verified=rows)
            self.assertFalse(native_host.handle_request(state, dict(action, channel='tool'))['ok'])
            self.assertFalse(native_host.handle_request(state, dict(action, verified=[]))['ok'])
            self.assertTrue(pending.exists())
            self.assertTrue(native_host.handle_request(state, action)['ok'])
            self.assertFalse(pending.exists())
