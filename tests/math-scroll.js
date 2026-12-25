// Run inside MarginTest's WKWebView. No PDF, network or user library required.
const {renderAnswer}=await import('./markdown.js');
const host=document.createElement('div');
host.className='assistant';
host.style.cssText='position:fixed;inset:0;z-index:1000;padding:24px;align-items:flex-start';
host.innerHTML='<div class="as-thread"><div class="as-answer"><div class="as-body"></div></div></div>';
document.body.append(host);
const thread=host.firstChild, body=host.querySelector('.as-body');
const long=Array(16).fill('x_i').join('+');
renderAnswer(body,{provider:'api',text:[
  '声子寿命 $\\tau_\\lambda$，非平衡模式布居 $\\delta f_\\lambda$。',
  '$$\\frac{\\partial f_\\lambda}{\\partial T} = \\frac{x^2}{k_BT}$$',
  '$'+long+'$', // Wraps at plus signs.
  '$\\mathrm{'+'W'.repeat(28)+'}$',
  '$$'+long+'$$'
].join('\n\n')},()=>{});
const boxes=[...body.querySelectorAll('.as-inline,.as-display')];
if(boxes.length!==6 || body.querySelector('.as-math-source'))throw Error('KaTeX rendering');
for(const width of [388,840,300]) {
  thread.style.width=width+'px';
  void thread.offsetWidth;
  await document.fonts.ready;
  // Give the layout observer and deferred style change time to settle.
  for(let i=0;i<3;i++)await new Promise(requestAnimationFrame);
  boxes.forEach((box,i)=>{
    const wide=width<840 && i>=4;
    box.scrollLeft=15;
    if(getComputedStyle(box).overflowX!==(wide?'auto':'visible') || (box.scrollLeft>0)!==wide)
      throw Error('Formula '+i+' at '+width+' px: unexpected horizontal scrolling');
  });
  if(thread.scrollWidth>thread.clientWidth+1)throw Error('Reply overflows at '+width+' px');
  await snapshot('math-'+width);
}
return {formulas:boxes.length,widths:[388,840,300]};
