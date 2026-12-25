const $=s=>document.querySelector(s);
for(let n=0;n<25 && !$('.rd-text span');n++)await new Promise(r=>setTimeout(r,50));
if($('.rd-number')?.value!=='2'||!$('.as-answer')||!$('.pill'))throw Error(document.body.innerText.slice(0,400));
$('[data-act=notes]').click();
$('.note-body').click();
await new Promise(r=>setTimeout(r,700));
if(!$('.rd-has-note')||$('.rd-number').value!=='1')throw Error('mark');
await snapshot('reopened');
return {page:$('.rd-number').value,tags:$('.pill').textContent,note:$('.note-body p').textContent};
