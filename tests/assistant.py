"""Run Swift tests with temporary CLI fixtures and a loopback HTTP server."""
import http.server
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time

class MockAPI(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        assert self.path == '/v1/chat/completions'
        assert 'Authorization' not in self.headers
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert body['model'] == 'test'
        assert body['stream'] is False
        messages = body['messages']
        assert messages[0]['role'] == 'system'
        assert [turn['content'] for turn in messages[1:-1]] == ['turn %s' % i for i in range(1,7)]
        assert '[p.2] passage' in messages[-1]['content']
        q = messages[-1]['content'].splitlines()[-1]
        if q == 'wait':
            time.sleep(4)
            return
        self.send_response({'redirect':307,'denied':401,'quota':429}.get(q,200))
        if q == 'redirect':
            self.send_header('Location','/should-not-follow')
        elif q == 'long':
            self.send_header('Content-Length',str(4 * 1024 * 1024 + 1))
        self.send_header('Content-Type','application/json')
        self.end_headers()
        if q != 'long':
            answer = {} if q == 'invalid' else {'choices':[{'message':{'content':'参考 [p.2]'}}]}
            self.wfile.write(json.dumps(answer).encode())

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as d:
    tmp = Path(d)
    binary = tmp / 'assistant-test'
    subprocess.run(['swiftc','-swift-version','5',root/'native/Assistant.swift',root/'native/AssistantAPI.swift',
                    root/'native/AssistantProcess.swift',root/'tests/assistantNative.swift',
                    '-module-cache-path','/private/tmp/margin-swift','-o',binary], check=True)
    if len(sys.argv) == 1:
        for provider in ['codex','agy']:
            shutil.copyfile(root/'tests/mock_cli.py', tmp/provider)
            (tmp/provider).chmod(0o700)
        with http.server.ThreadingHTTPServer(('127.0.0.1',0),MockAPI) as server:
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                test = subprocess.run([binary,tmp,'http://localhost:%d/v1/' % server.server_port],timeout=25)
            finally:
                server.shutdown()
            sys.exit(test.returncode)
    elif len(sys.argv) == 3 and sys.argv[1] == '--live' and sys.argv[2] in ('codex','agy'):
        run = [binary, '--live', sys.argv[2]]
    else:
        sys.exit('usage: python3 tests/assistant.py [--live codex|agy]')
    sys.exit(subprocess.run(run,timeout=195).returncode)
