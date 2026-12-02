"""Exercise the Windows rollout's HTTP checks against a real loopback server."""
import hashlib
import importlib.util
import io
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import runpy
import subprocess
import sys
import threading
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/windows/apply-reference-reels.py'
spec = importlib.util.spec_from_file_location('reel_updater', SCRIPT)
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


@contextmanager
def local_gateway(*responses):
    requests = []
    pending = iter(responses)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append((self.path, self.headers['Host']))
            status, body = next(pending)
            if status is None:
                self.wfile.write(body)
                return
            self.send_response(status)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    with HTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.05})
        thread.start()
        try:
            yield server.server_port, requests
        finally:
            server.shutdown()
            thread.join()


class GatewayTests(unittest.TestCase):
    def test_verifies_login_and_client_file(self):
        chunk = '/_next/static/chunks/reels.js'
        body = b'editor'
        proof = {'chunks': [{'path': chunk, 'sha256': hashlib.sha256(body).hexdigest()}]}
        with local_gateway((200, b'login'), (200, body)) as (port, requests):
            updater.gateway(port, proof)
        self.assertEqual(requests, [('/auth/login', f'localhost:{port}'), (chunk, f'localhost:{port}')])

    def test_rejects_a_different_client_file(self):
        proof = {'chunks': [{'path': '/_next/static/chunks/reels.js', 'sha256': '0' * 64}]}
        with local_gateway((200, b'login'), (200, b'other')) as (port, _):
            with self.assertRaisesRegex(RuntimeError, 'different client build'):
                updater.gateway(port, proof)

    def test_cli_retries_and_reports_the_original_protocol_error(self):
        inspected = [b'"app-id"', b'true', b'[]']
        docker_results = [subprocess.CompletedProcess([], 0, value, b'') for value in inspected]
        broken = (None, b'bad-status\r\n')
        output = io.StringIO()
        with local_gateway(broken, broken, broken) as (port, requests):
            arguments = [str(SCRIPT), '--app', 'test-studio', '--port', str(port), '--revision', 'a' * 40]
            with patch.object(sys, 'argv', arguments), patch('subprocess.run', side_effect=docker_results), \
                    patch('time.sleep'), redirect_stderr(output), redirect_stdout(io.StringIO()):
                with self.assertRaises(SystemExit) as stopped:
                    runpy.run_path(str(SCRIPT), run_name='__main__')
        self.assertEqual(stopped.exception.code, 1)
        self.assertEqual(len(requests), 3)
        self.assertIn('UPDATE RESULT:', output.getvalue())
        self.assertIn('bad-status', output.getvalue())


if __name__ == '__main__':
    unittest.main()
