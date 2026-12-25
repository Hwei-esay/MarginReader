"""WKWebView integration with two isolated CLI fixtures. No account or network needed."""
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

root = pathlib.Path(__file__).resolve().parents[1]
target = pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else root/'dist/MarginTest.app/Contents/MacOS/Margin'
assert os.environ.get('MARGIN_TEST_PDF')
with tempfile.TemporaryDirectory(dir='/private/tmp') as d:
    folder = pathlib.Path(d)
    (folder/'bin').mkdir()
    for provider in ['codex','agy']:
        shutil.copyfile(root/'tests/mock_cli.py', folder/'bin'/provider)
        (folder/'bin'/provider).chmod(0o700)
    f=folder/'chat.js'
    f.write_text("""
const $=s=>document.querySelector(s);
const call=(action,payload={})=>webkit.messageHandlers.local.postMessage({action,payload});
const wait=async predicate=>{for(let n=0;n<50;n++){if(predicate())return;await new Promise(r=>setTimeout(r,100))}
 throw Error('failed '+document.body.innerText.slice(-500))};
await wait(()=>window.command);
const p=await call('testImport',{value:fixture});
await receivePaper(p);
await wait(()=>$('.rd-text span')&&$('.as-mode')?.textContent==='Codex CLI');
for(const [i,provider] of ['codex','agy'].entries()){
  window.command('settings');
  await wait(()=>$('.as-settings'));
  if(i===0)await snapshot('cli-settings');
  $('.as-settings input[value='+provider+']').click();
  $('.as-save').click();
  await wait(()=>!$('.as-settings')&&$('.as-input'));
  if((await call('ai.config')).provider!==provider) throw Error('provider');
  const span=[...document.querySelectorAll('.rd-text span')].find(s=>s.textContent.includes('Attention Is All You Need'));
  const range=document.createRange();range.selectNodeContents(span);
  getSelection().removeAllRanges();getSelection().addRange(range);
  await wait(()=>$('.rd-selection:not([hidden])'));
  $('[data-rd=ask]').click();
  if($('.as-scope').value!=='selection'||!$('.as-input').value.includes('解释'))throw Error('selection');
  $('.as-send').click();
  await wait(()=>document.querySelectorAll('.as-answer .as-page').length===i+1);
  $('.as-page').click();
  getSelection().removeAllRanges();
  await new Promise(r=>setTimeout(r,180));
}
await snapshot('cli-answers');
return [...document.querySelectorAll('.as-answer')].map(el=>el.innerText);
""")
    subprocess.run([str(target),str(f),d],check=True,timeout=60)
    if directory := os.environ.get("MARGIN_QA_OUTPUT"):
        for name in ['cli-settings.png', 'cli-answers.png']:
            shutil.copyfile(folder/name, pathlib.Path(directory)/name)
