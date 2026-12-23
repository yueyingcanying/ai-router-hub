import json
from pathlib import Path
import struct
import subprocess
import sys
import unittest
from bridge import native_host as host


class VaultTest(unittest.TestCase):
    def test_model_cannot_use_vault(self):
        for action in ['protect_notion_token','restore_notion_token']:
            result = host.handle_request({'workspace':None}, dict(action=action, channel='tool'))
            self.assertFalse(result['ok'])
            self.assertIn('工具通道', result['error'])

    def test_generic_errors(self):
        for action in ['protect_notion_token','restore_notion_token']:
            result = host.handle_request({'workspace':None}, dict(action=action, token='dummy value',sealed='dummy value'))
            self.assertFalse(result['ok'])
            self.assertNotIn('dummy', str(result))

    @unittest.skipUnless(sys.platform == 'win32', 'Windows DPAPI')
    def test_native_restart(self):
        def invoke(**args):
            data = json.dumps(dict(id='vault-test',**args)).encode()
            raw = subprocess.check_output([sys.executable,str(Path(host.__file__).resolve())],
                input=struct.pack('<I',len(data))+data, timeout=12)
            self.assertEqual(struct.unpack('<I',raw[:4])[0],len(raw)-4)
            return json.loads(raw[4:])
        dummy = 'ntn_example_for_vault_test'
        saved = invoke(action='protect_notion_token',token=dummy)
        self.assertTrue(saved['ok'])
        self.assertNotIn(dummy, str(saved))
        loaded = invoke(action='restore_notion_token',sealed=saved['sealed'])
        self.assertEqual(loaded.get('token'),dummy)
