import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from bridge import native_host as host, bridge


class MultipleRoots(unittest.TestCase):
    def test_add_route_remove_and_restart(self):
        with tempfile.TemporaryDirectory() as td:
            base = Path(td).resolve()
            a, b = base/'a', base/'b'
            for root in [a, b]:
                root.mkdir()
                (root/'file').write_text(root.name)
            cfg = base/'config'
            cfg.write_text(str(a), encoding='utf-8')
            with patch.object(host, 'CONFIG_FILE', cfg), patch.object(host, 'pick_folder_dialog', return_value=str(b)):
                self.assertEqual(host.load_workspaces(), [a])
                state = dict(workspace=a)
                def invoke(action, **kwargs):
                    return host.handle_request(state, dict(action=action, **kwargs))
                invoke('pick_workspace')
                invoke('pick_workspace')
                self.assertEqual(host.load_workspaces(), [a, b])
                self.assertEqual(invoke('read_file', path='file', targetWorkspace=str(b))['content'], 'b')
                invoke('write_file', path='file', content='updated', targetWorkspace=str(b), confirmed=True)
                self.assertEqual((a/'file').read_text(), 'a')
                self.assertEqual((b/'file').read_text(), 'updated')
                with self.assertRaises(PermissionError):
                    invoke('read_file', path='../a/file', targetWorkspace=str(b))
                invoke('default_workspace', path=str(b))
                self.assertEqual(invoke('read_file', path='file')['content'], 'updated')
                invoke('remove_workspace', path=str(b))
                with self.assertRaises(PermissionError):
                    invoke('read_file', path='file', targetWorkspace=str(b))
                self.assertEqual(host.load_workspaces(),[a])
                self.assertTrue(b.is_dir())
                invoke('remove_workspace', path=str(a))
                self.assertEqual(host.load_workspaces(),[])
                self.assertFalse(invoke('pick_workspace', channel='tool')['ok'])

    def test_http_roots(self):
        with tempfile.TemporaryDirectory() as td:
            base = Path(td).resolve()
            a, b = base/'a', base/'b'
            a.mkdir()
            b.mkdir()
            (b/'file').write_text('target')
            handler = bridge.make_handler(a,'test',[b])
            req = object.__new__(handler)
            req.path = '/api/read_file'
            req._check_auth = lambda: True
            results = []
            req._send_json = lambda status,body: results.append((status,body))
            for root in [b, base]:
                req._read_json = lambda: dict(path='file',targetWorkspace=str(root))
                req.do_POST()
            self.assertEqual(results[0][1]['content'],'target')
            self.assertEqual(results[1][0],403)
