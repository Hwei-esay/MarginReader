import {renderAnswer} from './markdown.js';
const paths = {
  spark:'M12 4c-1.4 6.2-2.7 7.5-9 9 6.3 1.5 7.6 2.8 9 9 1.4-6.2 2.7-7.5 9-9-6.3-1.5-7.6-2.8-9-9Z M19 2v6m-3-3h6',
  text:'M5 5h14M5 10h14M5 15h9M5 20h6',
  translate:'M2 6h12M8 3v3m3 0c-1 6-4 9-9 11m3-8c1 3 3 5 6 6m1 6 5-12 5 12m-8.5-4h7',
  focus:'M3 9V5q0-2 2-2h4m6 0h4q2 0 2 2v4m0 6v4q0 2-2 2h-4m-6 0H5q-2 0-2-2v-4M7 10h10M7 14h7',
  search:'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 5 5',
  send:'M12 20V4m-7 7 7-7 7 7',
  stop:'M6 6h12v12H6Z',
  close:'M5 5l14 14M5 19 19 5',
  copy:'M9 9h11v12H9ZM5 15H3V3h11v2',
  check:'m4 12 5 5L20 6',
  clear:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  settings:'M4 7h3m5 0h8M4 17h8m5 0h3M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  refresh:'M20 10a8 8 0 1 0-.8 6M20 4v6h-6',
  arrow:'M5 12h14m-5-5 5 5-5 5',
  draft:'M5 6h11a3 3 0 0 1 3 3v5H5m4-4-4 4 4 4',
};
const icon = (name) => '<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
const normalized = s => s.normalize('NFKC').toLowerCase();
const short = (s, n) => s.length > n ? s.slice(0,n) + '…' : s;
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}
function button(cls, name, label, fn, showLabel=false) {
  const b = el('button', cls);
  b.type='button';
  b.title=label;
  b.setAttribute('aria-label',label);
  b.innerHTML = icon(name);
  if (showLabel) b.append(label);
  b.addEventListener('click',fn);
  return b;
}

// PDF text streams don't always expose paragraphs. Use overlapping windows and
// retain the real PDF page number independently of the printed page number.
function windows(page, text) {
  const items = [];
  for (let start=0; start<text.length; start+=580) {
    let fragment = text.slice(start,start+740);
    if (start) fragment = fragment.replace(/^\S{1,24}\s/, '');
    if (start+740 < text.length) fragment = fragment.replace(/\s\S{1,24}$/, '');
    items.push({page, fragment});
    if (start+740 >= text.length) break;
  }
  return items;
}

const sections = [
  [/摘要|概括|概述|总结|\b(?:abstract|summary|summarize)\b/i, /摘要|\babstract\b/i],
  [/方法|实验|计算细节|\bmethods?\b/i, /方法|实验|计算细节|\b(?:methods?|methodology|experimental|computational details|materials and methods)\b/i],
  [/结论|讨论|\bconclusions?\b/i, /结论|讨论|\b(?:conclusions?|discussion|in summary|we conclude)\b/i],
  [/结果|\bresults?\b/i, /结果|\bresults?\b/i],
];
const common = new Set('this that these those with from paper what which how are the for and has have was were about find show does into used why where using'.split(' '));

function searchTerms(query) {
  const text = normalized(query).replace(/这篇论文|作者|什么|怎么|如何|研究|本文|文中|哪些|是否|请问|查找|提取|定位|查看|相关|段落|主要|指出|解释/g, ' ');
  const terms = [];
  for (const word of text.match(/\p{Script=Han}+|[\p{L}\d]+/gu) || []) {
    if (/\p{Script=Han}/u.test(word)) {
      if (word.length === 1) terms.push(word);
      for (let i=0; i<word.length-1; i++) terms.push(word.slice(i,i+2));
    } else if (!common.has(word) && word.length > 1) terms.push(word);
  }
  return [...new Set(terms)].slice(0,48);
}

function rank(items, query, n, local) {
  const terms = searchTerms(query);
  const targets = sections.filter(([test]) => test.test(query));
  const exact = normalized(query).trim();
  const scored = items.map(item => {
    const t = normalized(item.fragment);
    let score = 0;
    let pos = -1;
    for (const section of targets) {
      const i = t.search(section[1]);
      if (i < 0) continue;
      if (pos < 0) pos = i;
      score += 4;
      if (section === sections[0] && item.page === 1) score += 4;
    }
    if (t.includes(exact)) { score += 8; pos = t.indexOf(exact); }
    for (const term of terms) {
      const i = t.indexOf(term);
      if (i >= 0) {
        score += 1;
        if (pos < 0) pos = i;
      }
    }
    return {...item, score, pos};
  });
  const positive = scored.filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
  const selected = [], pages = new Set();
  // Broad summaries should cover each requested section, even in long papers.
  if (!local && targets.length > 1) {
    for (const [,matcher] of targets) {
      const x = positive.find(x=>matcher.test(x.fragment));
      if (!x || selected.includes(x)) continue;
      selected.push(x);
      pages.add(x.page);
    }
  }
  for (const x of positive) {
    if (pages.has(x.page)) continue;
    pages.add(x.page);
    selected.push(x);
    if (selected.length === n) return selected;
  }
  if (!local) {
    for (const x of [...positive, ...scored]) {
      if (!selected.includes(x)) selected.push(x);
      if (selected.length === n) break;
    }
  }
  return selected;
}

function excerpt({page,fragment,pos}) {
  const first = Math.max(0,pos-60);
  const start = first > 0 ? Math.max(first-12,fragment.lastIndexOf(' ',first)+1) : 0;
  return '[p.'+page+'] '+ (start ? '…' : '') + short(fragment.slice(start),320);
}

const providers = {codex:'Codex CLI',agy:'Antigravity CLI',local:'本机检索',api:'兼容 API'};
const hostOf = value => {try{return new URL(value).host} catch{return ''}};

function apiFields(saved={}) {
  const box=el('div','as-api');
  box.innerHTML=
    '<div class="as-presets"><button type="button">OpenAI</button><button type="button">Ollama</button><button type="button">自定义</button></div>'+
    '<label>服务地址<input name="base" type="text" spellcheck="false" required placeholder="http://localhost:60018/v1"></label>'+
    '<label>模型名称<input name="model" type="text" spellcheck="false" required maxlength="256" placeholder="服务中的模型 ID"></label>'+
    '<label>API 密钥<input name="key" type="password" autocomplete="off" placeholder="可留空 · 保存到系统钥匙串"></label>'+
    '<label class="as-remove"><input name="removeKey" type="checkbox">删除已保存的密钥</label>';
  const [base,model,key,remove]=box.querySelectorAll('input');
  base.value=saved.base||'';
  model.value=saved.model||'';
  remove.parentElement.hidden=!saved.hasKey;
  if(saved.hasKey)key.placeholder='已保存 · 留空保留';
  remove.onchange=()=>{key.value='';key.disabled=remove.checked};
  const presets=['https://api.openai.com/v1','http://localhost:11434/v1',''];
  box.querySelectorAll('button').forEach((b,i)=>{
    b.onclick=()=>{
      if(base.value!==presets[i]){
        base.value=presets[i];
        key.value='';
        model.value='';
        remove.checked=false;
        key.disabled=false;
      }
      (base.value?model:base).focus();
    };
  });
  return box;
}

export class Assistant {
  get usesModel() { return this.cfg.provider!=='local' }
  get unavailable() { return ['codex','agy'].includes(this.cfg.provider) && !this.cfg.tools[this.cfg.provider] }
  get providerLabel() { return this.cfg.provider==='api' ? this.cfg.api.model : providers[this.cfg.provider] }

  constructor(root, api) {
    this.api=api;
    this.root=root;
    this.cfg={provider:'local',tools:{}};
    this.loading=true;
    this.messages=[];
    this.cache=new Map();
    this.answers=new WeakMap();
    this.setting=false;
    root.classList.add('assistant');
    this.main=el('section','as-main');
    this.head=el('div','as-head');
    this.thread=el('div','as-thread');
    this.thread.setAttribute('aria-live','polite');
    this.notice=el('div','as-notice');
    this.notice.setAttribute('role','alert');
    this.quoteBar=el('div','as-quote');
    this.entry=el('div','as-entry');
    this.input=el('textarea','as-input');
    this.input.rows=2;
    this.input.maxLength=8000;
    this.input.setAttribute('aria-label','输入问题或检索词');
    this.input.addEventListener('keydown',e=>{
      if (e.key==='Enter' && !e.shiftKey && !e.isComposing && e.keyCode!==229) {
        e.preventDefault();
        if (!this.job) this.send();
      }
    });
    this.input.addEventListener('input',()=>{
      this.input.rows = Math.min(6,Math.max(2,this.input.value.split('\n').reduce((n,s)=>n+1+Math.floor(s.length/28),0)));
      this.updateButton();
    });
    this.scope=el('select','as-scope');
    this.scope.setAttribute('aria-label','参考范围');
    this.scope.append(new Option('全文','all'),new Option('本页','page'));
    this.scope.addEventListener('change',()=>this.updateQuote());
    this.configButton=button('as-mode','settings','助手设置',()=>this.settings());
    this.modeLabel=el('span');
    this.configButton.append(this.modeLabel);
    this.sendButton=button('as-send','send','发送',()=>this.job ? this.stop() : this.send());
    const actions=el('div','as-controls');
    actions.append(this.configButton,this.scope,this.sendButton);
    this.privacy=el('div','as-privacy');
    this.entry.append(this.quoteBar,this.input,actions);
    this.main.append(this.head,this.thread,this.notice,this.entry,this.privacy);
    root.replaceChildren(this.main);
    this.ready=api.call('ai.config',{}).then(cfg=>this.configure(cfg))
      .catch(e=>{this.notice.textContent=e.message || String(e)})
      .finally(()=>{
        this.loading=false;
        this.render();
      });
    this.open(null);
  }

  configure(cfg) {
    if (!cfg.tools || !Object.hasOwn(providers,cfg.provider)) throw Error('未能检测助手，请重新检测。');
    if (this.pinned && this.quote) {
      if (!this.usesModel && cfg.provider!=='local' && this.input.value==='查找相似段落') this.input.value='请解释这段话。';
      if (this.usesModel && cfg.provider==='local' && this.input.value==='请解释这段话。') this.input.value='查找相似段落';
    }
    this.cfg=cfg;
  }

  open(paper) {
    this.stop();
    this.paper=paper;
    this.messages=paper?.history?.slice() || [];
    this.cache.clear();
    this.input.value='';
    this.input.rows=2;
    this.notice.textContent='';
    this.quote=null;
    this.select(null);
    this.scope.value='all';
    this.confirmClear=false;
    if (this.setting) this.closeSettings();
    this.render();
  }

  select(part) {
    if (part && !clean(part.quote)) part=null;
    if (!part && this.quote && (this.pinned || this.root.contains(document.activeElement) || this.input.value)) return;
    this.quote=part ? {quote:clean(part.quote),page:part.page} : null;
    this.pinned=false;
    this.scope.options.length=2;
    if (this.quote) {
      this.scope.append(new Option('选段','selection'));
      this.scope.value='selection';
    }
    this.updateQuote();
    if (!this.messages.length && !this.job) this.welcome();
  }

  ask(part) {
    if (this.setting) this.closeSettings();
    this.select(part);
    this.pinned=true;
    if (!this.input.value.trim()) this.draft(this.usesModel ? '请解释这段话。' : '查找相似段落','selection');
    this.input.focus();
    this.input.select();
  }

  draft(prompt,scope) {
    this.input.value=prompt;
    this.scope.value=scope;
    this.pinned=!!this.quote;
    this.notice.textContent='';
    this.updateQuote();
    this.input.dispatchEvent(new Event('input'));
    this.input.focus();
  }

  updateQuote() {
    this.quoteBar.replaceChildren();
    if (this.quote && this.scope.value==='selection') {
      const ref=el('button','as-quoted','第 '+this.quote.page+' 页 · '+short(this.quote.quote,100));
      ref.type='button';
      ref.title=short(this.quote.quote,500);
      ref.onclick=()=>this.api.go(this.quote.page);
      this.quoteBar.append(ref,button('as-icon','close','移除选段',()=>{
        this.quote=null;
        this.select(null);
      }));
    }
    const detail = {all:'题录与相关片段',page:'标题与当前页',selection:'标题与选段'};
    this.privacy.textContent=this.loading ? '正在检测本机助手…'
      : this.unavailable ? '未找到 '+this.providerLabel+'，请在设置中重新检测。'
      : this.cfg.provider==='api' ? detail[this.scope.value]+'、问题及近期对话 → '+hostOf(this.cfg.api.base)
      : this.usesModel ? detail[this.scope.value]+'、问题及近期对话 · 可能联网'
      : '仅检索本机原文 · 不联网';
    this.privacy.title=this.privacy.textContent;
    this.updateButton();
  }

  updateButton() {
    this.sendButton.disabled=!this.job && (this.loading || this.unavailable || !this.paper || !this.input.value.trim());
    this.sendButton.innerHTML=icon(this.job?'stop':this.usesModel?'send':'search');
    const label=this.job?'停止':this.usesModel?'发送给 '+this.providerLabel:'检索原文';
    this.sendButton.title=label;
    this.sendButton.setAttribute('aria-label',label);
  }

  render() {
    this.input.disabled=!this.paper || !!this.job;
    this.configButton.disabled=this.scope.disabled=!!this.job;
    this.input.placeholder=!this.paper?'请先打开一篇文献':this.usesModel?'询问这篇论文…':'输入原文关键词…';
    this.modeLabel.textContent=this.loading?'检测中…':this.providerLabel;
    this.configButton.title='切换助手 · '+this.providerLabel;
    this.updateQuote();
    this.head.replaceChildren();
    this.thread.replaceChildren();
    if (!this.job && !this.messages.length) return this.welcome();
    if (this.messages.length && !this.job) {
      if (this.confirmClear) {
        const cancel=el('button','as-link','取消');
        cancel.onclick=()=>{this.confirmClear=false; this.render()};
        const clear=el('button','as-link as-danger','确认清空');
        clear.onclick=()=>{
          this.messages=[];
          this.api.history([]);
          this.confirmClear=false;
          this.render();
        };
        this.head.append(el('span','','清空本篇对话？'),cancel,clear);
      } else {
        this.head.append(el('span','','本篇对话'),button('as-icon','clear','清空对话',()=>{
          this.confirmClear=true;
          this.render();
        }));
      }
    }
    for (const message of this.messages) this.appendMessage(message);
    if (this.job) {
      this.appendMessage(this.job.user);
      this.status=el('div','as-status','读取原文…');
      this.thread.append(this.status);
    }
    this.thread.scrollTop=this.thread.scrollHeight;
  }

  welcome() {
    const box=el('div','as-welcome');
    const online=this.usesModel, selected=!!this.quote;
    const glyph=el('div','as-glyph');
    glyph.innerHTML=icon(online?'spark':'search');
    box.append(glyph,el('h3','',!this.paper?'阅读助手':online?'与论文对话':'在原文中检索'));
    if (!this.paper) box.append(el('p','','打开论文后，可查找段落或提问。'));
    else {
      const options=online?[
        ['text','概括全文','概括论文的研究问题、方法和主要结论。','all'],
        ['focus',selected?'解释选段':'解释当前页',selected?'请解释这段话。':'请解释当前页的重点和推理。',selected?'selection':'page'],
        ['translate',selected?'翻译选段':'翻译当前页',selected?'将选段翻译成中文。':'将当前页翻译成中文。',selected?'selection':'page'],
      ]:[
        ['text','提取摘要','摘要','all'],
        ['focus','查找研究方法','研究方法','all'],
        ['search','定位主要结论','结论','all']
      ];
      for (const [name,label,prompt,scope] of options) {
        const row=button('as-suggest',name,label,()=>this.draft(prompt,scope),true);
        row.insertAdjacentHTML('beforeend',icon('draft'));
        box.append(row);
      }
    }
    if (!online || this.unavailable) {
      const setup=button('as-setup','spark','选择 AI 助手',()=>this.settings(),true);
      setup.insertAdjacentHTML('beforeend',icon('arrow'));
      box.append(setup);
    }
    this.thread.replaceChildren(box);
  }

  appendMessage(msg) {
    const user=msg.role==='user';
    const row=el('div',user?'as-user':'as-answer');
    if (user) {
      if (msg.quote) row.append(el('div','as-ref','第 '+msg.page+' 页 · '+short(msg.quote,90)));
      else if (msg.page) row.append(el('div','as-ref','第 '+msg.page+' 页'));
      row.append(document.createTextNode(msg.text));
    } else {
      const bar=el('div','as-byline');
      const copy=button('as-icon','copy','复制回复',async()=>{
        try {
          await this.api.call('ai.copy',{text:msg.text});
          copy.innerHTML=icon('check');
          setTimeout(()=>copy.innerHTML=icon('copy'),1300);
        } catch (e) { this.notice.textContent=e.message || String(e) }
      });
      const byline=msg.model || (msg.provider!=='local' && providers[msg.provider]);
      bar.append(el('span','',byline||'原文片段'),copy);
      let body=this.answers.get(msg);
      if (!body) {
        body=el('div','as-body');
        renderAnswer(body,msg,n=>this.api.go(n));
        this.answers.set(msg,body);
      }
      row.append(bar,body);
    }
    this.thread.append(row);
  }

  stop() {
    if (!this.job) return;
    const {id,calling}=this.job;
    this.job=null;
    if (calling) this.api.call('ai.cancel',{id}).catch(()=>{});
    this.render();
  }

  async read(job,page) {
    if (this.cache.has(page)) return this.cache.get(page);
    const text=clean(await this.api.text(page));
    if (this.job!==job) return '';
    if (this.cache.size>=300) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(page,text);
    return text;
  }

  async gather(job) {
    const {paper,scope,user,online}=job;
    const page=user.page;
    const title='标题：'+short(clean(paper.title),400);
    const citation=n=>'[p.'+n+'] ';
    if (scope==='selection' && online) {
      return {pages:[page],context:title+'\n选段：'+citation(page)+short(user.quote,16000)};
    }
    if (scope==='page' && online) {
      const text=await this.read(job,page);
      if (!text) throw Error('本页没有可读取的文字，请先做 OCR。');
      return {pages:[page],context:title+'\n'+citation(page)+short(text,16000)};
    }
    const items=[];
    const first=scope==='page'?page:1;
    const last=scope==='page'?page:paper.pages;
    for (let i=first;i<=last;i++) {
      if (this.job!==job) return;
      this.status.textContent='读取原文 · '+i+' / '+paper.pages;
      items.push(...windows(i,await this.read(job,i)));
      if (i%16===0) await new Promise(resolve=>setTimeout(resolve,0));
    }
    const query=user.quote ? user.quote+' '+user.text : user.text;
    const candidates=user.quote ? items.filter(x=>x.page!==page || !x.fragment.includes(user.quote)) : items;
    const hits=rank(candidates,query,online?12:4,!online);
    const pages=[...new Set(hits.map(hit=>hit.page))];
    if (!online) {
      if (scope==='all' && /^(?:摘要|abstract)$/i.test(user.text) && paper.abstract) {
        const source=hits.find(x=>normalized(x.fragment).includes(normalized(clean(paper.abstract).slice(0,50))));
        return {pages:source?[source.page]:[], text:(source?citation(source.page):'题录摘要\n')+paper.abstract};
      }
      return {pages, text:hits.length ? hits.map(excerpt).join('\n\n') :
        items.length ? '未找到相关段落。试试原文中的关键词，或切换到 AI 问答。':'没有可读取的文字，请先做 OCR。'};
    }
    if (!items.length && !paper.abstract) throw Error('未能读取论文正文或摘要，请先做 OCR。');
    const context=[title,'作者：'+short(clean(paper.authors),500),'摘要：'+short(clean(paper.abstract),2500),
      ...hits.map(x=>citation(x.page)+x.fragment)].join('\n');
    return {pages,context};
  }

  async send() {
    if (this.loading || this.unavailable) return;
    const question=this.input.value.trim();
    if (!question || !this.paper || this.job || this.setting) return;
    const {provider}=this.cfg;
    const online=this.usesModel;
    const scope=this.scope.value;
    const user={role:'user',text:question,provider};
    if (scope==='selection' && this.quote) {
      user.page=this.quote.page;
      user.quote=this.quote.quote.slice(0,16000);
    } else if (scope==='page') user.page=this.api.page();
    const job={id:crypto.randomUUID?.() || String(Date.now()),paper:this.paper,user,scope,online};
    this.job=job;
    this.notice.textContent='';
    this.confirmClear=false;
    this.render();
    try {
      const result=await this.gather(job);
      if (this.job!==job) return;
      const answer={role:'assistant',pages:result.pages,provider};
      if (online) {
        this.status.textContent='等待 '+this.providerLabel+' 回复…';
        const target={};
        if (provider==='api') {
          const {base,model}=this.cfg.api;
          Object.assign(target,{base,model});
          user.base=base;
          Object.assign(answer,target);
        }
        // Version 1.0 stored the API base but no provider. Don't mix services.
        const same=m=>provider==='api' ? (!m.provider||m.provider==='api') && m.base===target.base
                                       : m.provider===provider;
        const history=this.messages.filter(same).slice(-6).map(m=>({role:m.role,text:m.text}));
        job.calling=true;
        const response=await this.api.call('ai.chat',{id:job.id,provider,...target,question,context:result.context,history});
        if (this.job!==job) return;
        answer.text=response.text;
      } else answer.text=result.text;
      this.messages=[...this.messages,user,answer];
      this.api.history(this.messages);
      this.input.value='';
      this.input.rows=2;
      this.pinned=false;
    } catch(e) {
      if (this.job===job) this.notice.textContent=e.message || String(e);
    } finally {
      if (this.job===job) {
        this.job=null;
        this.render();
        this.input.focus();
      }
    }
  }

  closeSettings() {
    this.setting=false;
    this.root.replaceChildren(this.main);
    this.render();
  }

  async settings() {
    await this.ready;
    if (this.job || this.setting) return;
    this.setting=true;
    const form=el('form','as-settings');
    const heading=el('div','as-title');
    const close=button('as-icon','close','关闭设置',()=>this.closeSettings());
    const refresh=button('as-refresh','refresh','重新检测',()=>sync(false),true);
    heading.append(el('strong','','助手设置'),refresh,close);
    const choices=el('fieldset','as-choices');
    choices.setAttribute('aria-label','选择助手');
    form.autocomplete='off';
    const info=el('p');
    const warning=el('div','as-notice');
    warning.setAttribute('role','alert');
    const save=el('button','as-save','保存设置');
    save.type='submit';
    form.append(heading,choices,info,warning,save);
    let selected=this.cfg.provider;
    const fields=apiFields(this.cfg.api);
    const showProvider=()=>{
      const remote=selected==='api';
      if(remote) {
        info.before(fields);
        info.textContent='支持 Chat Completions。填写 /v1 地址或完整接口地址。发送时提供问题、所选文本与本篇同一地址最近 3 轮对话。';
      } else {
        fields.remove();
        fields.querySelector('[name=key]').value='';
        info.textContent=selected==='local'?'':'使用本机 CLI 的登录状态和默认模型。发送时，CLI 可能联网处理问题、所选范围的文本及本篇最近 3 轮同一助手的对话。';
      }
      info.hidden=selected==='local';
      save.disabled=selected!=='local' && !remote && !this.cfg.tools[selected];
    };
    const renderOptions=()=>{
      choices.replaceChildren();
      for (const [id,label] of Object.entries(providers)) {
        const local=id==='local', remote=id==='api', path=this.cfg.tools[id];
        const option=el('label','as-option');
        const radio=el('input');
        radio.type='radio';
        radio.name='provider';
        radio.value=id;
        radio.checked=selected===id;
        radio.disabled=!local && !remote && !path;
        radio.onchange=()=>{
          selected=id;
          warning.textContent='';
          showProvider();
          if(remote) fields.scrollIntoView({block:'nearest'});
        };
        const title=el('span','as-option-name',label);
        const status=el('span','as-state',local?'离线':remote?(this.cfg.api?.model?'已配置':'可配置'):path?'已检测到':'未找到');
        const detail=el('span','as-path',local?'只查找原文片段，不调用模型。':
          remote?(hostOf(this.cfg.api?.base)||'OpenAI、Ollama 或自定义地址'):
          path||'安装 '+id+' 并登录后，点击「重新检测」。');
        option.append(radio,title,status,detail);
        choices.append(option);
      }
      showProvider();
    };
    const sync=async saving=>{
      if (refresh.disabled || (saving && save.disabled)) return;
      choices.disabled=refresh.disabled=close.disabled=save.disabled=true;
      warning.textContent='';
      if (!saving) refresh.lastChild.textContent='检测中…';
      try {
        if (saving) {
          const data={provider:selected};
          if(selected==='api'){
            const {base,model,key,removeKey}=form.elements;
            Object.assign(data,{base:base.value.trim(),model:model.value.trim(),key:key.value.trim(),removeKey:removeKey.checked});
          }
          const cfg=await this.api.call('ai.save',data);
          if (cfg.provider!==selected) throw Error('未能选择此助手，请重新检测。');
          this.configure(cfg);
          this.notice.textContent='';
          if (this.root.contains(form)) this.closeSettings();
          else this.render();
        } else {
          const cfg=await this.api.call('ai.config',{});
          if (!this.root.contains(form)) return;
          // Refresh detected paths only; never silently change the selected tool.
          this.configure({...this.cfg,tools:cfg.tools});
        }
      } catch(e) {
        warning.textContent=e.message || String(e);
        warning.scrollIntoView({block:'nearest'});
      } finally {
        if (this.root.contains(form)) {
          choices.disabled=refresh.disabled=close.disabled=false;
          refresh.lastChild.textContent='重新检测';
          renderOptions();
        }
      }
    };
    form.onsubmit=e=>{e.preventDefault();sync(true)};
    form.onkeydown=e=>{
      if (e.key==='Escape' && !e.isComposing && !close.disabled) {e.stopPropagation();this.closeSettings()}
    };
    renderOptions();
    this.root.replaceChildren(form);
  }
}
