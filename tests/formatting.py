"""Real WKWebView, PDF text layer, loopback Chat Completions and persisted Markdown."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json, os, shutil, subprocess, sys, tempfile, threading

root = Path(__file__).resolve().parents[1]
binary = Path(sys.argv[1]) if len(sys.argv)>1 else root/'dist/MarginTest.app/Contents/MacOS/Margin'
assert os.getenv('MARGIN_TEST_PDF')
answer = (root/'tests/answer.md').read_text()

class Mock(BaseHTTPRequestHandler):
    requests = 0
    def do_POST(self):
        Mock.requests += 1
        assert self.path == '/v1/chat/completions'
        assert 'Authorization' not in self.headers
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert body['model'] == 'test-reader'
        assert '选段：[p.1] Attention\n' in body['messages'][-1]['content']
        data = json.dumps({'choices':[{'message':{'content':answer}}]}).encode()
        self.send_response(200)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

helpers = """
const $=q=>document.querySelector(q);
const call=(action,payload={})=>webkit.messageHandlers.local.postMessage({action,payload});
const wait=async(fn,msg)=>{for(let i=0;i<80;i++){
  if(fn()) return;
  await new Promise(r=>setTimeout(r,100))
} throw Error(msg+' '+document.body.innerText.slice(-370))};
await wait(()=>window.command,'boot');
"""
flow = """
const p=await call('testImport',{value:fixture});
await receivePaper(p);
await wait(()=>$('.rd-text span'),'PDF');
window.command('settings');
await wait(()=>$('.as-settings'),'settings');
$('.as-settings input[value=api]').click();
const form=$('.as-settings');
form.elements.base.value=base;
form.elements.model.value='test-reader';
await snapshot('api');
form.requestSubmit();
await wait(()=>$('.as-mode')?.textContent==='test-reader','save');
const span=[...document.querySelectorAll('.rd-text span')].find(n=>n.textContent.includes('Attention Is All You Need'));
const node=span.firstChild, offset=node.data.indexOf('Attention');
for (const [a,b] of [[2,6],[6,2]]) {
  span.dispatchEvent(new PointerEvent('pointerdown',{button:0,bubbles:true}));
  getSelection().setBaseAndExtent(node,offset+a,node,offset+b);
  span.dispatchEvent(new PointerEvent('pointerup',{button:0,bubbles:true}));
  await wait(()=>$('.rd-selection:not([hidden])'),'selection');
  const selected=getSelection().getRangeAt(0).toString();
  if(selected!=='Attention') throw Error('word: '+selected);
}
await snapshot('word');
$('[data-rd=ask]').click();
if($('.as-scope').value!=='selection'||!$('.as-quoted').textContent.endsWith('· Attention'))throw Error('ask');
$('.as-send').click();
"""
verify = """
await wait(()=>$('.as-answer .as-page'),'answer');
if(document.querySelectorAll('.as-body h2').length!==3 ||
    document.querySelectorAll('.as-body tbody tr').length!==3 ||
    !$('.katex-display .katex-html') || $('.as-math-source') ||
    document.querySelectorAll('.as-body .as-inline .katex').length!==2 ||
    !$('.as-body hr') || !$('.as-body pre code'))throw Error('formatting');
await document.fonts.ready;
const thread=$('.as-thread');
const display=$('.as-display');
if(thread.scrollWidth>thread.clientWidth+1)throw Error('overflow');
if(!document.fonts.check('14px KaTeX_Main'))throw Error('math font');
$('.as-body h2').scrollIntoView({block:'start'});
await new Promise(r=>setTimeout(r,120));
await snapshot('markdown');
display.scrollIntoView({block:'center'});
await new Promise(r=>setTimeout(r,120));
await snapshot('equation');
$('.as-page').click();
return {rows:document.querySelectorAll('tbody tr').length,width:thread.clientWidth,mathWidth:display.scrollWidth};
"""
with tempfile.TemporaryDirectory(dir='/private/tmp') as d,ThreadingHTTPServer(('127.0.0.1',0),Mock) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    r=Path(d)
    def run(test):
        f=r/'check.js'
        f.write_text(helpers+test+verify)
        subprocess.run([binary,f,r],check=True,timeout=70)
    run("const base='http://127.0.0.1:%d/v1';\n"%server.server_port+flow)
    assert Mock.requests == 1
    idx=r/'library.json'
    state=json.loads(idx.read_text())
    chat=state['papers'][0]['history']
    assert chat[-1]['text']==answer and chat[0]['quote']=='Attention'
    for msg in chat: del msg['provider']  # same schema as version 1.0
    idx.write_text(json.dumps(state))
    run('')
    assert Mock.requests == 1
    if dest:=os.environ.get("MARGIN_QA_OUTPUT"):
        for name in ['api.png','word.png','markdown.png','equation.png']:
            shutil.copyfile(r/name,Path(dest)/name)
    server.shutdown()
