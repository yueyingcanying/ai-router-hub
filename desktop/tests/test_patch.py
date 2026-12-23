import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from bridge import native_host as host


class PatchTest(unittest.TestCase):
    def test_patch(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td).resolve()
            a, b = root/'a', root/'b'
            a.write_bytes(b'old\r\n')
            b.write_bytes(b'old')
            edits = [dict(path=p, target='old', replacement='new') for p in ('a', 'b')]
            def execute(changes):
                return host.handle_request(dict(workspace=root), dict(action='apply_patch', channel='tool',
                                           confirmed=True, changes=changes))
            for invalid in [dict(path='b',content=''),dict(path='b',target='old',replacement=''),
                            dict(path='../outside',content='x'),dict(path='.ai-router/LOG.md',content='x')]:
                with self.assertRaises((ValueError,PermissionError)):
                    execute([edits[0],invalid])
                self.assertEqual(a.read_bytes(),b'old\r\n')
            replace = os.replace
            def fail_second(src, dst):
                if dst == b:
                    raise OSError('simulated failure')
                replace(src,dst)
            with patch('os.replace',fail_second), self.assertRaises(OSError):
                execute(edits)
            self.assertEqual(a.read_bytes(),b'old\r\n')
            self.assertEqual(b.read_bytes(),b'old')
            execute(edits+[dict(path='sub/c',content='created')])
            self.assertEqual(a.read_bytes(),b'new\r\n')
            self.assertEqual((root/'sub/c').read_text(),'created')
