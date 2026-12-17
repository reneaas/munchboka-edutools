/* Livequiz proof of concept: same-origin PHP API, non-overlapping polling. */
(() => {
  'use strict';
  const app = document.querySelector('#app'), notice = document.querySelector('#notice');
  const params = new URLSearchParams(location.search);
  let isAdmin=false, canSetPassword=false, accountSetup=params.has('setup');
  let csrf = '', uid = 0, pending = false, dirty = false, uploads = 0;
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  function ruleList(items) {
    const list=el('ul',undefined,'hint mode-rules');
    for(const [highlight,description] of items){const item=el('li');item.append(el('strong',highlight+' '),document.createTextNode(description));list.append(item);}
    return list;
  }
  function error(e) { const target = document.querySelector('.question-modal .modal-notice') || notice; target.textContent = e.message || String(e); target.hidden = false; }
  function clearError() { notice.hidden = true; const target = document.querySelector('.question-modal .modal-notice'); if (target) target.hidden = true; }
  function button(label, fn, cls = '') {
    const b = el('button', label, cls); b.type = 'button';
    b.onclick = async () => { b.disabled = true; clearError(); try { await fn(); } catch (e) { error(e); } finally { b.disabled = false; } }; return b;
  }
  function link(text, href) { const a = el('a', text, 'button secondary'); a.href = href; return a; }
  function field(label, value, update, type = 'text') {
    const wrap = el('label', label), input = el(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') input.type = type;
    input.value = value; input.addEventListener('input', () => update(input.value)); wrap.append(input); return wrap;
  }
  function group(...children) { const n = el('div', undefined, 'actions'); n.append(...children); return n; }
  async function api(action, data, query = {}, token = '', binary = false) {
    const url = new URL('index.php', location.href); url.search = new URLSearchParams({api: action, ...query});
    const headers = {};
    if(params.has('host')){const key=sessionStorage.getItem('lq-host-'+params.get('host'));if(key)headers['X-Host-Token']=key;}
    if(params.has('cohost'))headers['X-Cohost-Token']=sessionStorage.getItem('lq-cohost-'+params.get('cohost'))||'';
    if(action==='shared')headers['X-Quiz-Share']=new URLSearchParams(location.hash.slice(1)).get('key')||'';
    if (token) headers['X-Player-Token'] = token;
    if (data !== undefined && (params.has('edit') || params.has('new'))) headers['X-Editor-Owner'] = String(uid);
    if (data !== undefined) { headers['X-CSRF-Token'] = csrf; if (!(data instanceof FormData)) headers['Content-Type'] = 'application/json'; }
    const response = await fetch(url, {method: data === undefined ? 'GET' : 'POST', headers, body: data === undefined ? undefined : data instanceof FormData ? data : JSON.stringify(data), credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10000)});
    if (binary && response.ok) return response.blob();
    let result; try { result = await response.json(); } catch (_) { throw Object.assign(new Error('Serveren svarte ikke som forventet. Prøv igjen.'), {retryable:true}); }
    if (!response.ok) throw Object.assign(new Error(result.error || 'Forespørselen mislyktes.'), {status:response.status, retryable:response.status>=500 || [401,403,429].includes(response.status)}); return result;
  }
  function rich(text) { const n = el('div', text, 'rich'); window.renderMathInElement(n); return n; }
  function optionOrder(n, seed) {
    let a = 1779033703 ^ seed.length;
    for (let i = 0; i < seed.length; i++) { a = Math.imul(a ^ seed.charCodeAt(i), 3432918353); a = a << 13 | a >>> 19; }
    a >>>= 0;
    const rand = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const order = Array.from({length: n}, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    return order;
  }
  function optionCards(q, order, revealed, answer = [], correctOnly = false) {
    const grid = el('div', undefined, 'option-grid'+(q.type==='sort'?' sorting-options':''));
    if(q.type==='sort'&&revealed)order=q.correct;
    order.forEach((orig, pos) => {
      if(correctOnly&&!q.correct.includes(orig))return;
      const card = el('div', undefined, 'option-card' + (revealed ? (q.correct.includes(orig) ? ' correct' : ' wrong') : ''));
      card.append(el('span', String(pos + 1), 'option-badge'), rich(q.options[orig]));
      if (revealed && q.type!=='sort') {
        const labels=[];
        if(answer.includes(orig))labels.push('Ditt valg');
        if(q.correct.includes(orig))labels.push('Riktig svar');
        if(labels.length)card.append(el('span',labels.join(' · '),'correct-label'));
      }
      grid.append(card);
    });
    return grid;
  }
  function answerChart(s, order) {
    const q = s.question, d = s.distribution || {counts: [], correct: 0, answered: 0}, wrap = el('div'), text = ['text','sort'].includes(q.type);
    const rows = text
      ? [{label: 'Riktig', count: d.correct, ok: true}, {label: 'Feil', count: d.answered - d.correct}, {label: 'Ikke svart', count: Math.max(0, s.players - d.answered)}]
      : order.map((orig, pos) => ({label: q.options[orig], badge: pos + 1, count: d.counts[orig] || 0, ok: q.correct.includes(orig)}));
    const base = Math.max(1, text ? s.players : d.answered), chart = el('div', undefined, 'chart');
    if (q.type==='text') wrap.append(el('p', 'Riktig svar: ' + q.accepted.join(' · '), 'hint'));
    if (q.type==='sort') wrap.append(el('h3', 'Riktig rekkefølge'), optionCards(q, q.correct, true));
    for (const r of rows) {
      const row = el('div', undefined, 'chart-row' + (r.ok ? ' correct' : '')), label = el('div', undefined, 'chart-label');
      if (r.badge) label.append(el('span', String(r.badge), 'option-badge'), rich(r.label)); else label.append(el('span', r.label));
      const track = el('div', undefined, 'chart-track'), bar = el('div', undefined, 'chart-bar'); bar.style.width = '0'; track.append(bar);
      row.append(label, track, el('span', String(r.count), 'chart-count')); chart.append(row);
      const pct = r.count > 0 ? Math.max(3, Math.round(100 * r.count / base)) : 0;
      requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = pct + '%'; }));
    }
    wrap.append(chart, el('p', `${d.answered} av ${s.players} svarte · ${d.correct} riktige`, 'hint'));
    return wrap;
  }
  function leaderboardList(rows) {
    if (!rows.length) return el('p', 'Ingen deltakere ennå.', 'hint');
    const list = el('ol', undefined, 'board');
    rows.forEach((p, i) => {
      const li = el('li'), name = el('span', p.name || p.nickname, 'name');
      if (p.members) name.append(el('small', p.members.map(member => member.nickname).join(' · '), 'team-members'));
      if ('count' in p) name.append(el('small',`${p.count} ${p.count===1?'elev':'elever'}`,'team-members'));
      li.append(el('span', String('rank' in p ? (p.rank ?? '–') : i + 1), 'rank'), name, el('strong', (p.score===null?'Ikke rangert':(p.members||'count' in p?new Intl.NumberFormat('nb-NO',{maximumFractionDigits:0}).format(p.score):p.score)+' poeng'))); list.append(li);
    });
    return list;
  }
  async function content(q, target, context = {}, promptTarget = target) {
    promptTarget.append(rich(q.prompt));
    if (q.code) { const holder = el('div', undefined, 'code-display'); target.append(holder); renderCodeBlock(holder, q.code); }
    if (q.image && context.showImages !== false) {
      const img = el('img', undefined, 'question-image'); img.alt = q.image.alt || 'Bilde til spørsmålet'; target.append(img);
      try { const blob = await api('media', undefined, {...context.query, image: q.image.id}, context.token || '', true); const url = URL.createObjectURL(blob); img.onload = () => URL.revokeObjectURL(url); img.src = url; }
      catch (_) { img.replaceWith(el('p', 'Bildet kunne ikke lastes.')); }
    }
    if (q.youtube && context.showVideo !== false) void window.quizYouTube(target, q.youtube, context.autoplay !== false,q.youtube_start ?? 0);
  }

  function home() {
    app.replaceChildren(el('p', 'LÆR SAMMEN', 'eyebrow'), el('h1', 'Klar for neste spørsmål?'), el('p', 'Bli med i lærerens quiz. Du trenger bare spillkoden og et kallenavn.', 'intro'));
    const form = el('form', undefined, 'card join'); let pin = params.get('pin') || '', name = '';
    const pinField = field('Spillkode', pin, v => pin = v); const inp = pinField.querySelector('input'); inp.inputMode = 'numeric'; inp.pattern = '([0-9]{6}|[0-9]{8})'; inp.maxLength = 8; inp.required = true; inp.autocomplete = 'off';
    const nameField = field('Kallenavn', '', v => name = v); nameField.querySelector('input').maxLength = 40; nameField.querySelector('input').required = true;
    const join = el('button', 'Bli med'); join.type = 'submit'; form.append(pinField, nameField, join);
    form.onsubmit = async e => {
      e.preventDefault(); join.disabled = true; clearError();
      try {
        pin = pin.trim(); const key = 'lq-pin-' + pin;
        let token = sessionStorage.getItem(key);
        if (!token) { token = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,'0')).join(''); sessionStorage.setItem(key, token); }
        const r = await api('join', {pin, name}, {}, token); sessionStorage.setItem('lq-room-' + r.room, token); location.href = '?room=' + r.room;
      } catch (err) { error(err); join.disabled = false; }
    };
    app.append(form, el('p', 'Læreren styrer tempoet. Læreren velger faste poeng eller poeng for raske riktige svar.', 'hint'));
  }
  function copyDestination(){
    try{const source=JSON.parse(sessionStorage.getItem('lq-copy-source'));if(!source||! /^[a-f0-9]{32}$/.test(source.id))return null;
      if(source.source==='public')return '?public='+source.id;
      if(source.source==='shared'&&/^[a-f0-9]{64}$/.test(source.key))return '?share='+source.id+'#key='+source.key;
    }catch(_){}return null;
  }
  function login(mode='code') {
    if(pending&&accountSetup)mode='verify-email';
    app.replaceChildren(el('p','DIN QUIZKONTO','eyebrow'),el('h1',uid&&mode!=='verify-email'?'Min konto':accountSetup?'Opprett konto eller sett nytt passord':'Logg inn'));
    const startSetup=()=>{accountSetup=true;pending=false;history.replaceState(null,'','?login=1&setup=1');login('verify-email');};
    if(uid&&mode!=='verify-email'){
      if(params.has('saved'))app.append(el('p','Passordet er lagret. Andre innlogginger er avsluttet.','result'));
      app.append(group(link('Mine quizer','?teacher=1'),button('Logg ut',async()=>{await api('logout',{});location.href='./';},'quiet')));
      if(!canSetPassword){app.append(el('p','Du kan bruke engangskode eller passord for den samme kontoen. Bekreft e-posten med en ny kode for å opprette eller endre passord.','intro'),button('Opprett eller endre passord',startSetup));return;}
      app.append(el('p','Velg et passord på minst 15 tegn. Du kan fortsatt logge inn med engangskode.','intro'));
      const form=el('form',undefined,'card join');let password='',confirmation='';
      for(const [label,update] of [['Nytt passord',v=>password=v],['Gjenta passord',v=>confirmation=v]]){const f=field(label,'',update,'password'),i=f.querySelector('input');i.required=true;i.minLength=15;i.autocomplete='new-password';form.append(f);}
      const save=el('button','Lagre passord');save.type='submit';form.append(save);
      form.onsubmit=async e=>{e.preventDefault();clearError();if(password!==confirmation){error(new Error('Passordene er ikke like.'));return;}save.disabled=true;try{await api('set-password',{password});location.href=copyDestination()||'?login=1&saved=1';}catch(err){error(err);save.disabled=false;}};
      app.append(form);return;
    }
    app.append(el('p','Bruk din @osloskolen.no-adresse. Engangskode og passord gir tilgang til de samme quizene.','intro'));
    if(!pending&&!accountSetup)app.append(group(button('Engangskode på e-post',()=>login('code'),'secondary'),button('Logg inn med passord',()=>login('password'),'secondary')));
    if(accountSetup)app.append(el('p','Bekreft e-posten med en engangskode. Deretter velger du passord. Dette gjelder også hvis du har glemt passordet.','hint'));
    const form=el('form',undefined,'card join');let value='',password='';
    const label=field(pending?'Engangskode':'E-post i Osloskolen','',v=>value=v,pending?'text':'email'),input=label.querySelector('input');input.required=true;
    if(pending){input.inputMode='numeric';input.pattern='[0-9]{8}';input.maxLength=8;input.autocomplete='one-time-code';}
    else{input.maxLength=254;input.autocomplete=mode==='password'?'username':'email';}
    form.append(label);
    if(mode==='password'&&!pending){const f=field('Passord','',v=>password=v,'password');f.querySelector('input').required=true;f.querySelector('input').autocomplete='current-password';form.append(f);}
    const submit=el('button',pending||mode==='password'?'Logg inn':'Send kode');submit.type='submit';form.append(submit);
    form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;clearError();try{
      if(pending){await api('verify',{code:value});location.href=accountSetup?'?login=1':copyDestination()||'?teacher=1';}
      else if(mode==='password'){await api('password-login',{email:value,password});location.href=copyDestination()||'?teacher=1';}
      else{await api('send',{email:value});pending=true;login(uid?'verify-email':'code');}
    }catch(err){error(err);submit.disabled=false;}};
    app.append(form);
    if(pending)app.append(el('p','Koden gjelder i ti minutter. Sjekk også søppelpost.','hint'),button('Be om en ny kode',()=>{pending=false;login(uid?'verify-email':'code');},'quiet'));
    app.append(group(button('Opprett konto med passord',startSetup,'quiet'),button('Glemt passord?',startSetup,'quiet'),link('Tilbake til innlogging','?login=1')));
  }
  function organizationDialog(title,fields,save) {
    const dialog=el('dialog',undefined,'organization-dialog'),form=el('form'),message=el('p','','modal-notice');message.setAttribute('role','alert');
    const submit=el('button','Lagre');submit.type='submit';
    const close=()=>{dialog.close();dialog.remove();};
    form.append(el('h2',title),...fields,message,group(submit,button('Avbryt',close,'quiet')));dialog.append(form);document.body.append(dialog);
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    form.onsubmit=async event=>{event.preventDefault();submit.disabled=true;message.textContent='';try{await save();close();await library();}catch(e){message.textContent=e.message;}finally{submit.disabled=false;}};
    dialog.showModal();form.querySelector('input,select')?.focus();
  }
  async function library() {
    app.replaceChildren(el('p', 'DITT KLASSEROM', 'eyebrow'), el('h1', 'Mine quizer'));
    if (!uid) { app.append(el('p', 'Logg inn med Osloskolen-kontoen din for å lage og lagre quizer.'), link('Logg inn', '?login=1')); return; }
    const data=await api('library'),folders=new Map(data.folders.map(folder=>[folder.id,folder]));
    const current=folders.get(params.get('folder'))||null,currentId=current?.id||null;
    const libraryUrl=id=>'?teacher=1'+(id?'&folder='+id:'');
    const folderPath=id=>{const names=[];for(let f=folders.get(id);f;f=folders.get(f.parent))names.unshift(f.name);return names.join(' / ');};
    const sorted=[...folders.values()].sort((a,b)=>folderPath(a.id).localeCompare(folderPath(b.id),'nb'));
    function destination(value,excluded=null){
      const label=el('label','Mappe'),select=el('select');select.setAttribute('aria-label','Mappe');
      select.append(Object.assign(el('option','Mine quizer (øverste nivå)'),{value:''}));
      for(const folder of sorted){
        let forbidden=false;for(let f=folder;f;f=folders.get(f.parent))if(f.id===excluded)forbidden=true;
        if(!forbidden)select.append(Object.assign(el('option',folderPath(folder.id)),{value:folder.id}));
      }
      select.value=value||'';label.append(select);return {label,value:()=>select.value||null};
    }
    function nameDialog(title,command,folder=null){
      let name=folder?.name||'';const input=field('Mappenavn',name,value=>name=value);input.querySelector('input').required=true;input.querySelector('input').maxLength=120;
      organizationDialog(title,[input],()=>api('organize',{command,id:folder?.id,name,parent:currentId}));
    }
    const breadcrumbs=el('div',undefined,'folder-breadcrumbs');breadcrumbs.setAttribute('aria-label','Mappesti');breadcrumbs.append(link('Mine quizer',libraryUrl(null)));
    const ancestors=[];for(let f=current;f;f=folders.get(f.parent))ancestors.unshift(f);
    for(const folder of ancestors)breadcrumbs.append(el('span','/'),link(folder.name,libraryUrl(folder.id)));
    app.append(breadcrumbs,group(link('＋ Lag en quiz','?new=1'+(currentId?'&folder='+currentId:'')),button('Ny mappe',()=>nameDialog('Ny mappe','create-folder'),'secondary')));
    if(current){
      app.append(el('h2',current.name),group(button('Gi mappen nytt navn',()=>nameDialog('Gi mappen nytt navn','rename-folder',current),'quiet'),
        button('Flytt mappe',()=>{const target=destination(current.parent,current.id);organizationDialog('Flytt «'+current.name+'»',[target.label],()=>api('organize',{command:'move-folder',id:current.id,parent:target.value()}));},'quiet'),
        button('Slett mappe',async()=>{if(!confirm('Slette mappen «'+current.name+'»? Quizer og undermapper flyttes ett nivå opp. Ingen quizer slettes.'))return;await api('organize',{command:'delete-folder',id:current.id});location.href=libraryUrl(current.parent);},'quiet')));
    }
    const children=sorted.filter(folder=>folder.parent===currentId),quizzes=data.quizzes.filter(quiz=>quiz.folder===currentId);
    if(children.length){const list=el('div',undefined,'folder-list');for(const folder of children)list.append(link('📁 '+folder.name,libraryUrl(folder.id)));app.append(list);}
    if(!children.length&&!quizzes.length)app.append(el('p',current?'Denne mappen er tom. Lag en quiz eller flytt en quiz hit.':'Lag en quiz eller en mappe for å komme i gang.','hint'));
    const grid=el('div',undefined,'library');
    for(const q of quizzes){
      const card=el('article',undefined,'card');card.append(el('h2',q.title),el('p',q.private?'Privat':'Offentlig'),group(link('Rediger','?edit='+q.id+(currentId?'&folder='+currentId:'')),
        button('Start spill',async()=>{const r=await api('create',{id:q.id});location.href='?host='+r.room;}),button('Forhåndsvis',async()=>{const quiz=await api('quiz',undefined,{id:q.id});previewQuiz(quiz.content);},'secondary'),button('Del quiz',()=>shareQuiz(q,card),'secondary'),
        button('Flytt',()=>{const target=destination(q.folder);organizationDialog('Flytt «'+q.title+'»',[target.label],()=>api('organize',{command:'move-quiz',id:q.id,parent:target.value()}));},'quiet'),
        button('Slett',async()=>{if(!confirm('Slette «'+q.title+'»? Dette kan ikke angres.'))return;await api('delete',{id:q.id});await library();},'quiet')));grid.append(card);
    }
    app.append(grid);
    if(data.rooms.length){app.append(el('h2','Siste spill · tilgjengelig i seks timer'));for(const r of data.rooms)app.append(link('Spill '+r.pin+(r.phase==='finished'?' · avsluttet':' · åpne'),'?host='+r.id));}
  }
  async function adminQuizzes(search='',page=0) {
    app.replaceChildren(el('h1','Administrer quizer'));
    if(!isAdmin){app.append(el('p','Bare administratorer har tilgang.'),link('Logg inn','?login=1'));return;}
    const data=await api('admin-quizzes',undefined,{q:search,page});
    const form=el('form'),input=field('Søk etter tittel eller e-post',search,()=>{}),submit=el('button','Søk');submit.type='submit';
    input.querySelector('input').maxLength=180;
    form.append(input,submit);form.onsubmit=async event=>{event.preventDefault();try{await adminQuizzes(input.querySelector('input').value);}catch(e){error(e);}};
    app.append(el('p','Sletting er permanent. Delingslenker slutter å virke. Spill som allerede er startet, beholdes.','hint'),form,el('p',data.total+' quizer'));
    const grid=el('div',undefined,'library');
    for(const q of data.quizzes){
      const card=el('article',undefined,'card');
      card.append(el('h2',q.title),el('p','Eier: '+q.owner_email),el('p','Sist endret: '+q.updated_at),button('Slett quiz',async()=>{
        if(!confirm('Slette «'+q.title+'» som tilhører '+q.owner_email+'? Dette kan ikke angres.'))return;
        await api('admin-delete',{id:q.id,revision:q.revision});
        await adminQuizzes(search,data.quizzes.length===1&&page>0?page-1:page);
      },'quiet'));grid.append(card);
    }
    app.append(grid);
    if(!data.quizzes.length)app.append(el('p','Ingen quizer funnet.'));
    const navigation=group();
    if(page>0)navigation.append(button('Forrige',()=>adminQuizzes(search,page-1),'secondary'));
    if((page+1)*50<data.total)navigation.append(button('Neste',()=>adminQuizzes(search,page+1),'secondary'));
    app.append(navigation);
  }
  async function shareQuiz(q,card) {
    const data=await api('share',{id:q.id,enabled:true});
    card.querySelector('.share-panel')?.remove();
    const panel=el('section',undefined,'share-panel');
    const url=new URL('./',location.href);url.searchParams.set('share',q.id);url.hash=new URLSearchParams({key:data.key});
    const label=field('Delingslenke',url.href,()=>{}),input=label.querySelector('input');input.readOnly=true;input.onclick=()=>input.select();
    const status=el('p','','hint');status.setAttribute('role','status');
    panel.append(el('p','Alle med lenken kan starte et eget spill uten konto. De kan lage en redigerbar kopi når de logger inn. Originalen din blir ikke endret. Lenken bruker quizen slik den sist ble lagret.','hint'),label,
      group(button('Kopier lenke',async()=>{try{await navigator.clipboard.writeText(url.href);status.textContent='Lenken er kopiert.';}catch(_){input.focus();input.select();status.textContent='Kopier den markerte lenken.';}}),
        button('Slå av deling',async()=>{await api('share',{id:q.id,enabled:false});panel.replaceChildren(el('p','Deling er slått av. Gamle lenker kan ikke starte nye spill. Spill som allerede er startet, fortsetter.','hint'));},'quiet')),status);
    card.append(panel);input.focus();input.select();
  }
  function questionCount(total) {
    const count=el('p',undefined,'quiz-question-count');
    count.append(el('strong',String(total)),document.createTextNode(' spørsmål'));
    return count;
  }
  async function discover() {
    const search=params.get('q')||'',page=Math.max(0,Number(params.get('page'))||0);
    app.replaceChildren(el('p','OFFENTLIGE QUIZER','eyebrow'),el('h1','Finn en quiz'),el('p','Søk og start et spill for klassen din. Du trenger ingen konto.','intro'));
    const form=el('form'),label=field('Søk etter tittel',search,()=>{}),input=label.querySelector('input'),submit=el('button','Søk');input.maxLength=180;submit.type='submit';form.append(label,submit);
    form.onsubmit=e=>{e.preventDefault();location.href='?search=1&q='+encodeURIComponent(input.value);};app.append(form);
    const data=await api('discover',undefined,{q:search,page});
    const grid=el('div',undefined,'library');
    for(const quiz of data.quizzes){const card=el('article',undefined,'card');card.append(el('h2',quiz.title),questionCount(quiz.total),link('Åpne quiz','?public='+quiz.id));grid.append(card);}
    app.append(grid);if(!data.quizzes.length)app.append(el('p','Ingen offentlige quizer funnet.','hint'));
    const pages=group();if(page)pages.append(link('Forrige','?search=1&q='+encodeURIComponent(search)+'&page='+(page-1)));if(data.more)pages.append(link('Neste','?search=1&q='+encodeURIComponent(search)+'&page='+(page+1)));app.append(pages);
  }
  async function sharedQuiz(publicQuiz=false) {
    const id=params.get(publicQuiz?'public':'share'),key=new URLSearchParams(location.hash.slice(1)).get('key')||'';
    if(uid)sessionStorage.removeItem('lq-copy-source');
    const quiz=await api(publicQuiz?'public-quiz':'shared',undefined,{id});
    app.replaceChildren(el('p',publicQuiz?'OFFENTLIG QUIZ':'DELT QUIZ','eyebrow'),el('h1',quiz.title),questionCount(quiz.total),el('p','Du trenger ingen konto.','intro'),
      el('p','Start et eget spill for klassen din. Du styrer spørsmålene og får en egen spillkode til elevene. Hold denne fanen åpen; den gir deg tilgang til å styre spillet.'),
      button('Start spill for min klasse',async()=>{
        const hostToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
        // Verify storage works before creating a room whose controls depend on it.
        sessionStorage.setItem('lq-storage-check','1');sessionStorage.removeItem('lq-storage-check');
        const room=await api(publicQuiz?'public-start':'shared-start',{id,key,host_token:hostToken});
        sessionStorage.setItem('lq-host-'+room.room,hostToken);location.href='?host='+room.room;
      }));
    if(publicQuiz)app.append(button('Forhåndsvis',async()=>previewQuiz(await api('public-preview',undefined,{id}),{public_quiz:id}),'secondary'));
    app.append(el('p','Lag din egen kopi for å endre spørsmål og svar. Originalen blir ikke endret. Du må være logget inn for å lagre kopien.','hint'),
      button(uid?'Lag en redigerbar kopi':'Logg inn for å lage en kopi',async()=>{
        const source={id,source:publicQuiz?'public':'shared',key};
        if(!uid){sessionStorage.setItem('lq-copy-source',JSON.stringify(source));location.href='?login=1';return;}
        const copy=await api('copy',source);location.href='?edit='+copy.id;
      },'secondary'));
  }
  function questionReady(q) {
    try { window.quizVideoStart(q.youtube_start ?? 0); } catch (_) { return false; }
    const video = (q.youtube || '').trim();
    if (video && !/^[a-zA-Z0-9_-]{11}$/.test(video)) {
      try {
        const url = new URL(video);
        if (!['http:', 'https:'].includes(url.protocol)) return false;
        let id = '';
        if (url.hostname === 'youtu.be') id = url.pathname.replace(/^\/+|\/+$/g, '');
        if (['youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname)) {
          id = url.pathname.match(/^\/(?:embed|shorts)\/([a-zA-Z0-9_-]{11})\/?$/)?.[1] || url.searchParams.get('v') || '';
        }
        if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return false;
      } catch (_) { return false; }
    }
    if (!(q.prompt || '').trim() && !(q.code || '').trim() && !q.image && !video) return false;
    const seconds = q.seconds === undefined ? 30 : q.seconds;
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 600) return false;
    if (q.type === 'text') return q.accepted.length > 0 && q.accepted.every(a => a.trim());
    if (q.options.length < 2 || q.options.some(o => !o.trim()) || !q.correct.length) return false;
    if (q.correct.some(i => !Number.isInteger(i) || i < 0 || i >= q.options.length)) return false;
    if (q.type === 'sort') return q.correct.length === q.options.length && new Set(q.correct).size === q.options.length;
    if (q.type === 'single') return new Set(q.correct).size === 1;
    return q.type === 'multi';
  }
  function previewAnswers(q,index,revealed){
    return q.type==='text'?el('p',revealed?'Godkjente svar: '+q.accepted.join(' · '):'Deltakerne skriver inn svaret.','qcard-note'):
      optionCards(q,q.type==='sort'?optionOrder(q.options.length,'preview:'+index):q.options.map((_,i)=>i),revealed);
  }
  function previewMedia(question,media,header,mediaQuery={}){
    const q={...question};
    if(q.youtube){try{const u=new URL(q.youtube);q.youtube=u.hostname==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v')||u.pathname.split('/').pop();}catch(_){}}
    void content(q,media,{showVideo:false,query:mediaQuery},header).then(()=>{
      if(!media.isConnected||!q.youtube)return;
      if(/^[\w-]{11}$/.test(q.youtube))void window.quizYouTube(media,q.youtube,false,q.youtube_start ?? 0);
      else media.append(el('p','Kontroller YouTube-lenken i redigeringen.','hint'));
    });
  }
  function previewQuiz(contentModel,mediaQuery={}){
    const quiz=JSON.parse(JSON.stringify(contentModel));
    const allQuestions=quiz.questions;
    quiz.questions = quiz.questions.filter(questionReady);
    if(!quiz.questions.length)throw new Error('Quizen har ingen ferdige spørsmål ennå. Fullfør minst ett spørsmål for å forhåndsvise spillet.');
    const opener=document.activeElement,dialog=el('dialog',undefined,'question-modal teacher-modal active-question-modal quiz-preview-modal');
    const header=el('div',undefined,'modal-header'),body=el('div',undefined,'modal-body'),footer=el('div',undefined,'question-modal-footer');
    const previous=el('button','Forrige','secondary'),next=el('button','Neste','secondary'),jumpLabel=el('label','Gå til spørsmål'),jump=el('select');
    const revealLabel=el('label'),reveal=el('input');reveal.type='checkbox';revealLabel.append(reveal,document.createTextNode(' Vis fasit'));
    let index=0,overviewAnswers=null;
    let overviewMode=false;
    const viewToggle=el('div',undefined,'preview-view-toggle');
    viewToggle.setAttribute('role','group');viewToggle.setAttribute('aria-label','Forhåndsvisning');
    const viewButtons=[];
    for(const isOverview of [false,true]){
      const label=isOverview?'Vis alle spørsmål i rutenett':'Vis ett spørsmål om gangen';
      const control=button('',()=>{if(overviewMode!==isOverview){overviewMode=isOverview;render();}},'secondary');
      control.setAttribute('aria-label',label);control.title=label;
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('width','24');svg.setAttribute('height','24');
      svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
      for(const [x,y,width,height] of isOverview?[[3,3,7,7],[14,3,7,7],[3,14,7,7],[14,14,7,7]]:[[4,4,16,16]]){
        const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');
        for(const [name,value] of Object.entries({x,y,width,height,rx:1.5,fill:'none',stroke:'currentColor','stroke-width':1.8}))rect.setAttribute(name,String(value));
        svg.append(rect);
      }
      control.append(svg);viewToggle.append(control);viewButtons.push(control);
    }
    function updateViewToggle(){
      viewButtons.forEach((control,i)=>control.setAttribute('aria-pressed',String(overviewMode===(i===1))));
    }
    for(let i=0;i<quiz.questions.length;i++){const option=el('option','Spørsmål '+(i+1));option.value=String(i);jump.append(option);}jumpLabel.append(jump);
    const answers=el('div',undefined,'preview-answers');
    function renderAnswers(){
      if(overviewMode){overviewAnswers?.();return;}
      answers.replaceChildren(previewAnswers(quiz.questions[index],index,reveal.checked));
    }
    function render(){
      const overview=overviewMode;updateViewToggle();
      navigation.style.display=overview?'none':'';
      dialog.className=overview?'quiz-overview-modal quiz-preview-modal':'question-modal teacher-modal active-question-modal quiz-preview-modal';
      body.classList.toggle('overview-preview-body',overview);
      if(overview){
        const title=el('h2',quiz.title||'Quizoversikt','modal-title');title.id='quiz-preview-title';header.replaceChildren(title);dialog.setAttribute('aria-labelledby',title.id);
        body.classList.remove('media-question-body');
        const result=previewQuizOverview(allQuestions,reveal,mediaQuery);
        overviewAnswers=result.renderAnswers;body.replaceChildren(result.grid);
        dialog.querySelectorAll('.CodeMirror').forEach(node=>node.CodeMirror?.refresh());
        body.scrollTop=0;return;
      }
      overviewAnswers=null;
      const q={...quiz.questions[index]},media=el('div',undefined,'question-media'),title=el('h2','Spørsmål '+(index+1)+' av '+quiz.questions.length,'modal-title');
      title.id='quiz-preview-title';header.replaceChildren(title);dialog.setAttribute('aria-labelledby',title.id);
      body.classList.toggle('media-question-body',!!(q.image||q.youtube));body.replaceChildren(media,answers);renderAnswers();
      previous.disabled=index===0;next.disabled=index===quiz.questions.length-1;jump.value=String(index);
      previewMedia(q,media,header,mediaQuery);
      body.scrollTop=0;header.scrollTop=0;
    }
    previous.onclick=()=>{if(index>0){index--;render();}};next.onclick=()=>{if(index<quiz.questions.length-1){index++;render();}};
    jump.onchange=()=>{index=Number(jump.value);render();};reveal.onchange=renderAnswers;
    previous.setAttribute('aria-keyshortcuts','ArrowLeft');next.setAttribute('aria-keyshortcuts','ArrowRight');
    previous.title='Forrige spørsmål (←)';next.title='Neste spørsmål (→)';
    const navigate=event=>{
      if(overviewMode||!dialog.open||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.isComposing)return;
      if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
      event.preventDefault();(event.key==='ArrowLeft'?previous:next).click();
    };
    document.addEventListener('keydown',navigate);

    const fit=()=>dialog.style.setProperty('--teacher-scale',String(Math.max(1,Math.min((innerWidth-32)/900,(innerHeight-32)/700))));
    const navigation=group(previous,jumpLabel,next);
    footer.append(el('p','Forhåndsvisning · '+(quiz.title||'Uten tittel'),'hint'),group(viewToggle,revealLabel,button('Lukk forhåndsvisning',()=>dialog.close(),'quiet')),navigation);
    dialog.append(header,body,footer);document.body.append(dialog);fit();dialog.showModal();render();
    window.addEventListener('resize',fit);
    dialog.addEventListener('close',()=>{document.removeEventListener('keydown',navigate);window.removeEventListener('resize',fit);dialog.remove();opener?.focus();},{once:true});
  }
  function previewQuizOverview(questions,reveal,mediaQuery){
    const grid=el('div',undefined,'quiz-overview-grid');
    const answerViews=[];
    questions.forEach((q,index)=>{
      const card=el('article',undefined,'question-modal quiz-overview-card');
      const header=el('div',undefined,'modal-header'),body=el('div',undefined,'modal-body');
      const media=el('div',undefined,'question-media'),answers=el('div',undefined,'preview-answers');
      header.append(el('h3','Spørsmål '+(index+1),'modal-title'));
      if(!questionReady(q))header.append(el('p','Uferdig · hoppes over i spillet','hint'));
      body.append(media,answers);card.append(header,body);
      previewMedia(q,media,header,mediaQuery);
      const renderAnswers=()=>answers.replaceChildren(previewAnswers(q,index,reveal.checked));
      answerViews.push(renderAnswers);renderAnswers();grid.append(card);
    });
    return {grid,renderAnswers:()=>answerViews.forEach(render=>render())};
  }
  const blankQuestion = () => ({type:'single', prompt:'', code:'', youtube:'', youtube_start:0, image:null, seconds:30, options:['','','',''], correct:[0], accepted:[]});
  async function editor() {
    if (!uid) return library();
    let saved = params.has('edit') ? await api('quiz', undefined, {id:params.get('edit')}) : {id:'',revision:0,content:{title:'',questions:[blankQuestion()]}};
    saved.content.scoring = 'speed';saved.content.private ??= false;
    let model = saved.content, baseline = JSON.stringify(model), saving = false;
    let pendingSave = null, retryTimer, retryDelay = 2000, storageFailed = false;
    let autosaveTimer, autosaveBlocked = false, retryWaiting = false;
    let folder = params.get('folder');
    const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,'0')).join('');
    const draftPrefix = 'livequiz-draft:' + uid + ':';
    const draftSuffix = randomId();
    let draftKey = draftPrefix + (saved.id || 'new') + ':' + draftSuffix;
    const status = el('p', '', 'hint'); status.setAttribute('role','status');
    const readiness = el('p', '', 'hint'); readiness.setAttribute('role','status');
    function persistDraft() {
      try {
        if (JSON.stringify(model) === baseline && !pendingSave) localStorage.removeItem(draftKey);
        else localStorage.setItem(draftKey, JSON.stringify({model, baseline, id:saved.id, revision:saved.revision, folder, pendingSave}));
        storageFailed = false;
      } catch (_) { storageFailed = true; }
    }
    function changed(persist = true) {
      dirty = !!pendingSave || JSON.stringify(model) !== baseline;
      if (persist) {
        persistDraft(); autosaveBlocked = false;
        clearTimeout(autosaveTimer);
        if (dirty) autosaveTimer = setTimeout(autosave, 1500);
      }
      const ready = model.questions.filter(questionReady).length;
      readiness.textContent = `${ready} av ${model.questions.length} spørsmål er klare til spill. Uferdige spørsmål lagres, men hoppes over når quizen spilles.`;
      list.querySelectorAll('.question-draft-status').forEach((label, index) => {
        label.textContent = model.questions[index] && questionReady(model.questions[index]) ? 'Klar til spill' : 'Uferdig · hoppes over i spillet';
      });
      status.textContent = uploads ? 'Laster opp bilde …' : saving ? 'Lagrer …' : dirty ? (autosaveBlocked ? 'Ikke lagret på nett · kontroller feilen og prøv igjen' : retryWaiting ? 'Venter på ny lagring · utkast beholdes på denne enheten' : model.title.trim() ? 'Ulagrede endringer · lagres automatisk' : 'Skriv en tittel for å lagre automatisk') : saved.revision ? 'Lagret på nett' : 'Ikke lagret ennå';
      if (dirty && storageFailed) status.textContent = 'Ulagrede endringer · lokal sikkerhetskopi er utilgjengelig; behold fanen åpen';
    }
    async function refreshSession() {
      const session = await api('bootstrap');
      if (!session.uid || session.uid !== uid) {
        throw Object.assign(new Error('Logg inn med samme konto i en ny fane, og kom tilbake hit. Utkastet beholdes.'), {retryable:!session.uid});
      }
      csrf = session.csrf;
    }
    async function editorRequest(action, data) {
      await refreshSession();
      return api(action, data);
    }
    function autosave() {
      if (!autosaveBlocked && !retryWaiting && !saving && !uploads &&
          (pendingSave || (model.title.trim() && JSON.stringify(model) !== baseline))) void saveQuiz();
    }
    setInterval(autosave, 15000);
    async function saveQuiz() {
      if (saving) return;
      if (uploads) { error(new Error('Vent til bildet er lastet opp.')); return; }
      if (!pendingSave && saved.revision && JSON.stringify(model) === baseline) return;
      clearTimeout(retryTimer); clearTimeout(autosaveTimer);
      retryWaiting = false; autosaveBlocked = false; clearError(); saving = true;
      if (!saved.id) saved.id = randomId();
      pendingSave ??= {id:saved.id, revision:saved.revision, content:JSON.parse(JSON.stringify(model)),
        ...(saved.revision===0 && folder ? {folder} : {})};
      const snapshot = JSON.stringify(pendingSave.content);
      persistDraft(); changed(false);
      try {
        const r = await editorRequest('save', pendingSave);
        if (r.id !== pendingSave.id || !Number.isInteger(r.revision) || r.revision < 1) throw Object.assign(new Error('Lagring er ikke bekreftet. Prøver igjen.'), {retryable:true});
        saved = {...saved,...r}; baseline = snapshot; pendingSave = null; retryDelay = 2000;
        const oldKey = draftKey; draftKey = draftPrefix + saved.id + ':' + draftSuffix;
        persistDraft();
        if (!storageFailed && oldKey !== draftKey) { try { localStorage.removeItem(oldKey); } catch (_) {} }
        history.replaceState(null,'','?edit='+r.id);
      } catch (e) {
        const retryable = e.retryable || ['TypeError','TimeoutError','AbortError'].includes(e.name);
        if (retryable) {
          error(new Error(e.message + ' Lagring prøves igjen automatisk.'));
          retryWaiting = true;
          retryTimer = setTimeout(() => { retryWaiting = false; void saveQuiz(); }, retryDelay); retryDelay = Math.min(retryDelay * 2, 60000);
        } else { pendingSave = null; autosaveBlocked = true; error(e); }
      } finally {
        saving = false; persistDraft(); changed(false);
        if (dirty && !autosaveBlocked && !retryWaiting) {
          clearTimeout(autosaveTimer); autosaveTimer = setTimeout(autosave, 1500);
        }
      }
    }
    const save = button('Lagre quiz', saveQuiz);
    setInterval(() => { if (document.visibilityState === 'visible') void refreshSession().catch(() => {}); }, 300000);
    const resumeSave = () => { if (pendingSave) void saveQuiz(); else autosave(); };
    window.addEventListener('online', resumeSave);
    window.addEventListener('focus', resumeSave);
    const start = button('Start spill', async () => {
      if (dirty || !saved.id || uploads || saving) throw new Error('Lagre quizen før du starter et spill.');
      const r = await editorRequest('create', {id:saved.id}); location.href = '?host=' + r.room;
    }, 'secondary');
    const privacyLabel=el('label'),privacy=el('input');privacy.type='checkbox';privacy.checked=model.private;privacy.onchange=()=>{model.private=privacy.checked;changed();};privacyLabel.append(privacy,document.createTextNode(' Privat – bare jeg kan starte nye spill'));
    const list = el('div');
    let collapseQuestionViews=[];
    const collapseAll=button('Skjul alle spørsmål',()=>{collapseQuestionViews.forEach(collapse=>collapse());},'secondary');
    const titleField = field('Quizens tittel', model.title, v => {model.title=v; changed();});
    app.replaceChildren(el('p', 'QUIZVERKSTED', 'eyebrow'), el('h1', 'Et spørsmål om gangen'), group(save, start, collapseAll, button('Forhåndsvis hele quizen',()=>{if(uploads)throw new Error('Vent til bildet er lastet opp.');previewQuiz(model);},'secondary'), link('Mine quizer','?teacher=1'+(params.get('folder')?'&folder='+params.get('folder'):''))), status, readiness,
      titleField, privacyLabel, el('p','Offentlige quizer kan finnes og spilles av alle uten konto. Privat skjuler quizen fra søk og slår av delingslenker når du lagrer. Allerede startet spill fortsetter.','hint'), el('p', 'Raske riktige svar: 1000 ved start, 500 halvveis, ned mot 0 ved fristen. YouTube-spørsmål gir full poengsum de første fire sekundene. Feil svar gir alltid 0.', 'hint'), el('p', 'Bruk $...$ eller $$...$$ for matematikk. Kode vises som tekst og kjøres ikke.', 'hint'), list);
    const selectedQuestions=new WeakSet();
    const selectionStatus=el('p','','hint');selectionStatus.setAttribute('role','status');
    const copyStatus=el('p','','hint');copyStatus.setAttribute('role','status');
    const selected=()=>model.questions.filter(q=>selectedQuestions.has(q));
    const copySelected=button('Kopier valgte spørsmål',async()=>{
      if(uploads)throw new Error('Vent til bildet er lastet opp.');
      const questions=JSON.parse(JSON.stringify(selected()));
      if(!questions.length)throw new Error('Velg minst ett spørsmål.');
      const data=await api('library'),targets=data.quizzes.filter(q=>q.id!==saved.id);
      if(!targets.length)throw new Error('Opprett en annen quiz på kontoen din først.');
      const dialog=el('dialog',undefined,'organization-dialog'),form=el('form');
      const label=el('label','Kopier til quiz'),destination=el('select');destination.required=true;destination.setAttribute('aria-label','Kopier til quiz');
      destination.append(Object.assign(el('option','Velg quiz'),{value:''}));
      const folders=new Map(data.folders.map(f=>[f.id,f]));
      for(const q of targets){
        const path=[];for(let f=folders.get(q.folder);f;f=folders.get(f.parent))path.unshift(f.name);
        destination.append(Object.assign(el('option',[...path,q.title].join(' / ')),{value:q.id}));
      }
      label.append(destination);
      const message=el('p','','modal-notice');message.setAttribute('role','alert');
      const submit=el('button','Kopier spørsmål');submit.type='submit';
      let request=null,busy=false;
      const cancel=button('Avbryt',()=>dialog.close(),'quiet');
      dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
      dialog.addEventListener('close',()=>{dialog.remove();copySelected.focus();},{once:true});
      form.append(el('h2','Kopier valgte spørsmål'),el('p',`${questions.length} spørsmål legges til på slutten av quizen i samme rekkefølge som her.`),label,message,group(submit,cancel));
      form.onsubmit=async event=>{
        event.preventDefault();if(busy)return;
        busy=true;submit.disabled=true;destination.disabled=true;cancel.disabled=true;message.textContent='';
        try{
          if(!request){
            const target=await api('quiz',undefined,{id:destination.value});
            if(target.content.questions.length+questions.length>50)throw new Error('Målquizen kan ha maks 50 spørsmål. Velg en annen quiz eller færre spørsmål.');
            request={id:target.id,revision:target.revision,content:{...target.content,questions:[...target.content.questions,...questions]}};
          }
          // Keep the exact request after uncertain failures: save retries are idempotent.
          await editorRequest('save',request);
          copyStatus.replaceChildren(document.createTextNode(`${questions.length} spørsmål er kopiert. `),link('Åpne målquizen','?edit='+request.id));
          dialog.close();
        }catch(e){
          const uncertain=e.retryable||['TypeError','TimeoutError','AbortError'].includes(e.name);
          if(!uncertain)request=null;
          message.textContent=e.message+(uncertain?' Prøv igjen for å bekrefte kopieringen.':'');
          submit.textContent=uncertain?'Prøv igjen':'Kopier spørsmål';
        }finally{busy=false;submit.disabled=false;destination.disabled=!!request;cancel.disabled=false;}
      };
      dialog.append(form);document.body.append(dialog);dialog.showModal();destination.focus();
    },'secondary');
    function updateSelection(){selectionStatus.textContent=`${selected().length} av ${model.questions.length} spørsmål valgt`;}
    const selectionTools=el('section',undefined,'card');
    selectionTools.append(group(button('Velg alle spørsmål',()=>{model.questions.forEach(q=>selectedQuestions.add(q));renderQuestions();},'quiet'),button('Fjern alle valg',()=>{model.questions.forEach(q=>selectedQuestions.delete(q));renderQuestions();},'quiet'),copySelected),selectionStatus,copyStatus);
    list.before(selectionTools);
    const collapsedQuestions=new WeakSet(saved.revision ? model.questions : []);
    function renderQuestions() {
      collapseQuestionViews=[];
      updateSelection();
      list.replaceChildren();
      model.questions.forEach((q,index) => {
        const section=el('section',undefined,'card question-editor'),card=el('div',undefined,'question-editor-body');
        const summary=el('div',undefined,'question-editor-summary'),heading=el('div',undefined,'question-editor-heading');
        const questionType=el('p',({single:'Flervalg · ett riktig svar',multi:'Flervalg · flere riktige svar',text:'Skriv inn svaret',sort:'Sorter alternativene'})[q.type],'hint question-type-label');
        card.id='question-editor-body-'+index;
        const toggle=button('',()=>{
          if(collapsedQuestions.has(q))collapsedQuestions.delete(q);else collapsedQuestions.add(q);
          updateCollapsed();
          if(!card.hidden)card.querySelectorAll('.CodeMirror').forEach(node=>node.CodeMirror?.refresh());
        },'secondary');
        toggle.setAttribute('aria-controls',card.id);
        function updateCollapsed(){
          const collapsed=collapsedQuestions.has(q);card.hidden=collapsed;summary.hidden=!collapsed;questionType.hidden=!collapsed;
          toggle.textContent=collapsed?'Utvid':'Skjul detaljer';
          toggle.setAttribute('aria-label',(collapsed?'Utvid spørsmål ':'Skjul detaljer for spørsmål ')+(index+1));
          toggle.setAttribute('aria-expanded',String(!collapsed));
          if(collapsed)summary.replaceChildren(rich(q.prompt||'Uten spørsmålstekst'));
        }
        collapseQuestionViews.push(()=>{collapsedQuestions.add(q);updateCollapsed();});
        const selectionLabel=el('label','Velg spørsmål '+(index+1)),selection=el('input');selection.type='checkbox';selection.checked=selectedQuestions.has(q);
        selection.onchange=()=>{if(selection.checked)selectedQuestions.add(q);else selectedQuestions.delete(q);updateSelection();};selectionLabel.prepend(selection);heading.append(selectionLabel);
        heading.append(el('h2','Spørsmål '+(index+1)),questionType,el('p',questionReady(q)?'Klar til spill':'Uferdig · hoppes over i spillet','hint question-draft-status'),toggle);section.append(heading,summary,card);updateCollapsed();
        const positionLabel=el('label','Flytt til plass'),position=el('select');position.setAttribute('aria-label','Flytt til plass');
        for(let i=0;i<model.questions.length;i++){const option=el('option',String(i+1));option.value=String(i);position.append(option);}
        position.value=String(index);position.disabled=model.questions.length<2;positionLabel.append(position);
        const move=button('Flytt spørsmål',()=>{
          const destination=Number(position.value);
          if(destination===index)return;
          model.questions.splice(index,1);model.questions.splice(destination,0,q);
          changed();renderQuestions();
          const moved=list.children[destination];moved.querySelector('.question-order select').focus({preventScroll:true});moved.scrollIntoView({block:'start'});
        },'secondary');
        move.disabled=model.questions.length<2;
        const ordering=group(positionLabel,move);ordering.classList.add('question-order');card.append(ordering);

        const typeLabel = el('label','Svartype'), select = el('select');
        for (const [value,label] of [['single','Ett riktig alternativ'],['multi','Flere riktige alternativer'],['text','Skriv svaret'],['sort','Sorter alternativene']]) { const o = el('option',label); o.value=value; select.append(o); }
        select.value=q.type; select.onchange=()=>{q.type=select.value; if(q.type==='single') q.correct=[q.correct[0] ?? 0]; if(q.type==='sort'){while(q.options.length<2)q.options.push('');q.correct=q.options.map((_,i)=>i);} changed(); renderQuestions();}; typeLabel.append(select);
        const codeField = field('Kode (valgfritt)',q.code,v=>{q.code=v;changed();},'textarea');
        const startValue=q.youtube_start ?? 0;
        const videoStart = field('Start ved (min:sek eller sekunder)',typeof startValue==='number'?Math.floor(startValue/60)+':'+String(startValue%60).padStart(2,'0'):startValue,v=>{q.youtube_start=v;changed();});
        videoStart.querySelector('input').placeholder='1:30';
        const videoFields=el('div',undefined,'video-editor-fields');
        videoFields.append(field('YouTube-lenke eller video-ID (valgfritt)',q.youtube,v=>{
          q.youtube=v;
          const start=window.quizVideoLinkStart(v);
          if(start!==null){q.youtube_start=start;videoStart.querySelector('input').value=Math.floor(start/60)+':'+String(start%60).padStart(2,'0');}
          changed();
        }), videoStart);
        card.append(typeLabel, field('Spørsmål',q.prompt,v=>{q.prompt=v;changed();},'textarea'), codeField, videoFields, field('Svartid i sekunder (5–600)',q.seconds,v=>{q.seconds=Number(v);changed();},'number'));
        const imageLabel=el('label','Bilde (PNG, JPEG eller WebP, maks 2 MiB)'), upload=el('input'); upload.type='file'; upload.accept='image/png,image/jpeg,image/webp';
        // The native filename field resets on render, even when the image is saved.
        upload.style.display='none';imageLabel.append(upload);
        const imageStatus=el('p',q.image?'✓ Bilde er lastet opp og lagt til spørsmålet.':'Ingen bilde lagt til.','image-upload-status');
        imageStatus.setAttribute('role','status');
        const chooseImage=button(q.image?'Bytt bilde':'Velg bilde',()=>upload.click(),'secondary');
        upload.onchange=async()=>{
          const file=upload.files[0];if(!file)return;
          uploads++;changed();upload.disabled=true;chooseImage.disabled=true;imageStatus.textContent='Laster opp bilde …';
          try{
            if(file.size>2097152)throw new Error('Bildet er større enn 2 MiB.');
            const data=new FormData();data.set('image',file);const r=await editorRequest('upload',data);
            q.image={...r.image,alt:''};renderQuestions();
          }catch(e){
            error(e);imageStatus.textContent=q.image?'Det nye bildet ble ikke lastet opp. Det forrige bildet er fortsatt lagt til.':'Bildet ble ikke lastet opp. Prøv igjen.';
          }finally{uploads--;upload.disabled=false;chooseImage.disabled=false;upload.value='';changed();}
        };
        card.append(imageLabel,imageStatus,chooseImage);
        if(q.image)card.append(button('Fjern bilde',()=>{q.image=null;changed();renderQuestions();},'quiet'));
        if(q.type==='text') card.append(field('Godkjente svar – ett per linje',q.accepted.join('\n'),v=>{q.accepted=v.split('\n').filter(x=>x.trim());changed();},'textarea'),el('p','Store/små bokstaver og alle mellomrom ignoreres. Desimaltall godtas med både komma og punktum (0,25 = 0.25). Ingen algebraisk eller numerisk tilnærming.','hint'));
        else if(q.type==='sort'){
          card.append(el('p','Legg alternativene i riktig rekkefølge, fra øverst til nederst. Deltakerne får dem i tilfeldig rekkefølge. Hele rekkefølgen må være riktig.','hint'));
          q.correct.forEach((original,position)=>{
            const row=el('div',undefined,'sorting-editor-row');
            const move=delta=>{const other=position+delta;[q.correct[position],q.correct[other]]=[q.correct[other],q.correct[position]];changed();renderQuestions();const row=list.children[index].querySelectorAll('.sorting-editor-row')[other];const buttons=row.querySelectorAll('button');(buttons[delta<0?0:1].disabled?buttons[delta<0?1:0]:buttons[delta<0?0:1]).focus();};
            const up=button('↑',()=>move(-1),'secondary'),down=button('↓',()=>move(1),'secondary');
            up.setAttribute('aria-label','Flytt alternativ '+(position+1)+' opp');down.setAttribute('aria-label','Flytt alternativ '+(position+1)+' ned');up.disabled=position===0;down.disabled=position===q.correct.length-1;
            row.append(field('Plass '+(position+1),q.options[original],v=>{q.options[original]=v;changed();}),group(up,down));card.append(row);
          });
          card.append(group(button('＋ Alternativ',()=>{if(q.options.length<6){q.correct.push(q.options.length);q.options.push('');changed();renderQuestions();}},'quiet'),button('Fjern siste alternativ',()=>{if(q.options.length>2){const removed=q.correct.pop();q.options.splice(removed,1);q.correct=q.correct.map(i=>i>removed?i-1:i);changed();renderQuestions();}},'quiet')));
        }
        else {
          card.append(el('p','Marker riktig(e) alternativ(er). Flere riktige krever hele det riktige settet.','hint'));
          q.options.forEach((value,i)=>{
            const row=el('div',undefined,'option-editor'),label=el('label','Riktig '+(i+1)),check=el('input');check.type=q.type==='single'?'radio':'checkbox';check.name='correct-'+index;check.checked=q.correct.includes(i);
            check.onchange=()=>{q.correct=q.type==='single'?[i]:check.checked?[...q.correct,i]:q.correct.filter(x=>x!==i);changed();};label.prepend(check);
            row.append(label,field('Alternativ '+(i+1),value,v=>{q.options[i]=v;changed();}));card.append(row);
          });
          card.append(group(button('＋ Alternativ',()=>{if(q.options.length<6){q.options.push('');changed();renderQuestions();}},'quiet'),button('Fjern siste alternativ',()=>{if(q.options.length>2){q.options.pop();q.correct=q.correct.filter(i=>i<q.options.length);changed();renderQuestions();}},'quiet')));
        }
        const preview=el('div',undefined,'preview');
        card.append(group(button('Forhåndsvis',()=>{preview.replaceChildren();let normalized=q.youtube; if(normalized){try{const u=new URL(normalized);normalized=u.hostname==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v')||u.pathname.split('/').pop();}catch(_){}if(!/^[\w-]{11}$/.test(normalized))throw new Error('Kontroller YouTube-lenken.');}void content({...q,youtube:normalized},preview);q.options.forEach((o,i)=>preview.append(rich((i+1)+'. '+o)));},'secondary'),button('Fjern spørsmål',()=>{if(model.questions.length===1)throw new Error('Quizen trenger minst ett spørsmål.');model.questions.splice(index,1);changed();renderQuestions();},'quiet')),preview);
        list.append(section);
        makeCodeEditor(codeField.querySelector('textarea'));
      });
    }
    app.append(button('＋ Legg til spørsmål',()=>{if(model.questions.length>=50)throw new Error('Maks 50 spørsmål.');model.questions.push(blankQuestion());changed();renderQuestions();}));renderQuestions();changed(false);
    try {
      for (const key of Object.keys(localStorage).filter(key => key.startsWith(draftPrefix + (saved.id || 'new') + ':'))) {
        const draft = JSON.parse(localStorage.getItem(key));
        if (!draft?.model || typeof draft.baseline !== 'string') continue;
        const recovery = el('section', undefined, 'card');
        recovery.append(el('p', 'Et lokalt utkast med ulagrede endringer finnes på denne enheten.'),
          button('Gjenopprett utkast', () => {
            if ((dirty || saving) && !confirm('Erstatte endringene i denne fanen med utkastet?')) return;
            if (saving) return;
            clearTimeout(retryTimer); retryWaiting = false; draftKey = key; model = draft.model; model.scoring = 'speed'; baseline = draft.baseline;
            saved = {...saved, id:draft.id, revision:draft.revision}; pendingSave = draft.pendingSave; folder = draft.folder;
            titleField.querySelector('input').value = model.title; privacy.checked = model.private;
            renderQuestions(); changed(); recovery.remove();
          }, 'secondary'), button('Forkast lokalt utkast', () => { localStorage.removeItem(key); recovery.remove(); }, 'quiet'));
        app.prepend(recovery);
      }
    } catch (_) { storageFailed = true; }
  }
  async function joinClassHost() {
    const room=params.get('class-invite'),key=new URLSearchParams(location.hash.slice(1)).get('invite')||'';
    const open=async(name,resumeOnly=false)=>{
      const result=await api('battle-join',{room,key,name,resume_only:resumeOnly});
      if(result.needs_name)return;
      sessionStorage.setItem('lq-cohost-'+result.room,key);location.href='?cohost='+result.room;
    };
    app.replaceChildren(el('p','CLASS BATTLE','eyebrow'),el('h1','Bli med som medvert'),el('p','Elevene dine får en egen spillkode. Hovedverten styrer spørsmålene for alle klasser.'));
    const form=el('form',undefined,'card');let name='';
    const input=field('Klassenavn',name,v=>name=v);input.querySelector('input').required=true;input.querySelector('input').maxLength=80;
    const submit=el('button','Bli med som medvert');submit.type='submit';form.append(input,submit);app.append(form);
    form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;clearError();try{await open(name);}catch(err){error(err);}finally{submit.disabled=false;}};
    await open('',true);
  }
  async function room(host) {
    const cohost=params.has('cohost'),canControl=host&&!cohost;
    const id=params.get(cohost?'cohost':host?'host':'room'), token=host?'':sessionStorage.getItem('lq-room-'+id)||'';
    if(!host&&!token){app.replaceChildren(el('h1','Bli med på nytt'),el('p','Denne fanen har ingen deltakerøkt. Åpne den opprinnelige fanen eller bli med med spillkoden.'),link('Til spillkoden','./'));return;}
    if(cohost&&!sessionStorage.getItem('lq-cohost-'+id))throw new Error('Åpne medvertinvitasjonen på nytt for å koble til klassen.');
    const query={room:id,...(host?{host:'1'}:{})};
    const heading=el('h1','Henter spill …'),connection=el('p','Kobler til …','hint'),meta=el('p',undefined,'hint'),timer=el('p',undefined,'timer'),stage=el('section',undefined,'card stage'),controls=el('div',undefined,'actions'),results=el('section');
    app.replaceChildren(el('p',host?'LÆRERSKJERM':'DU ER MED','eyebrow'),heading,connection,meta,timer,stage,controls,results);timer.hidden=true;
    const joinCode=host?el('div',undefined,'host-join-code'):null,joinPin=host?el('strong','','host-join-pin'):null;
    const joinQr=host?el('img',undefined,'qr'):null;
    const lobbyCount=host?el('div',undefined,'lobby-player-count'):null;
    const lobbyCountValue=host?el('strong','0'):null,lobbyCountLabel=host?el('span','deltakere har blitt med'):null;
    if(lobbyCount){lobbyCount.setAttribute('role','status');lobbyCount.setAttribute('aria-atomic','true');lobbyCount.append(lobbyCountValue,lobbyCountLabel);}
    if(joinCode){
      const website=link('quiz.munchboka.no','https://quiz.munchboka.no/');website.className='host-join-site';website.target='_blank';website.rel='noopener';
      const address=el('div'),code=el('div');address.append(el('span','Gå til ','host-join-label'),website);code.append(el('span','Spillkode ','host-join-label'),joinPin);
      const codeGroup=el('div',undefined,'host-join-code-group');joinQr.alt='QR-kode for å bli med i spillet';codeGroup.append(code,joinQr);
      joinCode.append(address,codeGroup);timer.before(joinCode);
    }
    const battleLive=el('details',undefined,'battle-live'),battleTitle=el('summary','Class Battle'),battleScores=el('div');battleLive.append(battleTitle,battleScores);battleLive.hidden=true;app.append(battleLive);
    let battleRendered='';
    const classNameDrafts=new Map();
    let classCodesDialog=null,classCodesRendered='';
    let state=null, rendered='', failures=0, online=false, offset=0, lastPoll=0, submit=null, ack=null, selection=null, submitting=false, hostClock=null, countdown=null;
    let polling=false, pollAgain=false, pollTimer=null, controlling=false, modeDirty=false, readModeSettings=null;
    let modeSaveTimer=null, modeSavePromise=null, modeRevision=0, removed=false, rosterRendered=null;
    const music=host?window.quizMusic():null,lobbyMusic=host?window.quizMusic({lobby:true}):null;
    const battleAction=async(command,extra={})=>{const result=await api('battle-manage',{room:id,run:state.run,command,...extra});requestPoll();return result;};
    const control=(command, extra={})=>async()=>{
      if(!canControl)throw new Error('Bare hovedverten kan styre spillet.');
      if(command==='next'){lobbyMusic?.update(false);music?.unlock();}
      if(command!=='kick')clearTimeout(modeSaveTimer);
      if(modeSavePromise)await modeSavePromise;
      if(command==='next'&&state.state==='LOBBY'&&modeDirty)extra={...extra,settings:readModeSettings()};
      if(controlling)return;controlling=true;
      try{const reply=await api('control',{room:id,run:state.run,version:state.version,command,...extra});if(['configure','next','switch-quiz'].includes(command))modeDirty=false;if(reply.state){render(reply.state);renderResults(reply.state);}}
      finally{controlling=false;requestPoll();}
    };
    async function chooseNextQuiz(){
      const run=state.run,data=await api('library');
      const dialog=el('dialog',undefined,'organization-dialog'),title=el('h2','Bytt quiz, behold lobbyen'),form=el('form');
      title.id='switch-quiz-title';dialog.setAttribute('aria-labelledby',title.id);
      const label=el('label','Velg neste quiz'),select=el('select');select.required=true;select.setAttribute('aria-label','Velg neste quiz');
      const placeholder=el('option','Velg en quiz …');placeholder.value='';select.append(placeholder);
      const folders=new Map(data.folders.map(folder=>[folder.id,folder]));
      for(const quiz of data.quizzes){const folder=folders.get(quiz.folder);const option=el('option',quiz.title+(folder?' — '+folder.name:''));option.value=quiz.id;select.append(option);}label.append(select);
      const message=el('p','','modal-notice');message.setAttribute('role','alert');
      const change=el('button','Bytt quiz');change.type='submit';change.disabled=!data.quizzes.length;
      form.append(el('p',state.battle?'Spillerne, klassene og klassekodene beholdes. Alle kommer tilbake til lobbyen, og poengene nullstilles.':'Spillerne og spillkoden beholdes. Alle kommer tilbake til lobbyen. Poeng og spillinnstillinger nullstilles.'),label);
      const keepTeams=el('input');keepTeams.type='checkbox';keepTeams.checked=!!(state.teams?.length||state.has_retained_teams);
      if(keepTeams.checked){const keepLabel=el('label','Behold eksisterende lag');keepLabel.prepend(keepTeams);form.append(keepLabel,el('p','Beholder lagnavn og medlemmer. Du kan velge spilltype i lobbyen etterpå.','hint'));}
      if(!data.quizzes.length)form.append(el('p','Du har ingen lagrede quizer å velge mellom.','hint'));
      form.append(message,group(change,button('Avbryt',()=>dialog.close(),'secondary')));
      form.onsubmit=async event=>{
        event.preventDefault();change.disabled=true;message.textContent='';
        try{if(controlling)throw new Error('Vent til forrige endring er ferdig.');await control('switch-quiz',{quiz:select.value,run,keep_teams:keepTeams.checked})();dialog.close();}
        catch(e){message.textContent=e.message;}
        finally{change.disabled=!data.quizzes.length;}
      };
      dialog.append(title,form);document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();select.focus();
    }
    function modeSettings(s) {
      modeDirty=false;
      const gameLabel=el('label','Spilltype'),gameSelect=el('select');gameSelect.setAttribute('aria-label','Spilltype');
      for(const [value,title] of [['regular','Vanlig quiz'],['race','Quiz Race'],['quizlet','Quizlet-like'],['classbattle','Class Battle']]){const option=el('option',title);option.value=value;gameSelect.append(option);}
      gameSelect.value=s.game||'regular';gameLabel.append(gameSelect);
      const form=el('form',undefined,'mode-settings'), modes=el('fieldset'), legend=el('legend','Spillmodus');modes.append(legend);
      let selected=s.mode||'individual';
      const keepLabel=el('label','Behold eksisterende lag'),keepToggle=el('input');keepToggle.type='checkbox';keepToggle.checked=!!s.keep_teams;keepLabel.prepend(keepToggle);
      keepLabel.hidden=!(s.teams?.length||s.has_retained_teams);
      const maximum=field('Maks antall spillere per lag',s.max_team_size||3,()=>{modeDirty=true;},'number'), input=maximum.querySelector('input');
      input.min=2;input.max=60;input.step=1;input.required=true;
      maximum.hidden=selected!=='teams';input.disabled=selected!=='teams';
      for(const [value,title] of [['individual','Individuelt spill'],['teams','Tilfeldige lag']]){
        const label=el('label',title), radio=el('input');radio.type='radio';radio.name='game-mode';radio.value=value;radio.checked=selected===value;
        radio.onchange=()=>{selected=value;maximum.hidden=value!=='teams';input.disabled=value!=='teams';modeDirty=true;};label.prepend(radio);modes.append(label);
      }
      const lightningLabel=el('label','Aktiver lynrunde'),lightningToggle=el('input');lightningToggle.type='checkbox';lightningToggle.checked=s.lightning?.enabled||false;lightningLabel.prepend(lightningToggle);
      const lightningDuration=field('Varighet på lynrunde (sekunder)',s.lightning?.seconds||60,()=>{modeDirty=true;},'number'),durationInput=lightningDuration.querySelector('input');durationInput.min=5;durationInput.max=600;durationInput.step=1;durationInput.required=true;
      const showLightningDuration=()=>{const race=gameSelect.value!=='regular';lightningLabel.hidden=race;lightningToggle.disabled=race;lightningDuration.hidden=race||!lightningToggle.checked;durationInput.disabled=race||!lightningToggle.checked;};showLightningDuration();lightningToggle.onchange=()=>{modeDirty=true;showLightningDuration();};
      const saveStatus=el('p','Innstillingene lagres automatisk.','hint mode-save-status');saveStatus.setAttribute('role','status');
      const lightningRules=ruleList([
        ['Tilfeldig rekkefølge:', 'Lynrunden gjentar spørsmålene i ulik rekkefølge for hver deltaker.'],
        ['Poeng i lynrunden:', '1000 for riktig svar, 0 for feil svar.']
      ]);
      const teamRules=ruleList([
        ['Behold eksisterende lag:', 'Lagnavn og medlemmer beholdes. Nye spillere fyller ledige plasser uten at andre flyttes. Ellers fordeles lagene tilfeldig.'],
        ['Alle svarer individuelt:', 'Lagets poeng er gjennomsnittet av alle medlemmenes poeng, også de som ikke svarer.'],
        ['Nye deltakere:', 'Etter lagfordelingen venter nye deltakere i lobbyen til neste spill.']
      ]);
      form.append(gameLabel,modes,maximum,keepLabel,lightningLabel,lightningDuration,lightningRules,teamRules,saveStatus);
      const rules=el('div');form.insertBefore(rules,saveStatus);
      const updateRules=()=>{
        const battle=gameSelect.value==='classbattle',quizlet=gameSelect.value==='quizlet',racing=gameSelect.value!=='regular';
        if(battle){selected='individual';keepToggle.checked=false;lightningToggle.checked=false;}
        modes.hidden=battle;keepLabel.hidden=battle||!(s.teams?.length||s.has_retained_teams);
        if(quizlet)selected='teams';
        for(const radio of modes.querySelectorAll('input')){radio.checked=radio.value===selected;radio.disabled=quizlet;}
        input.max=60;
        maximum.hidden=selected!=='teams';input.disabled=selected!=='teams';
        showLightningDuration();lightningRules.hidden=racing;teamRules.hidden=racing;
        rules.hidden=!racing;
        rules.replaceChildren(ruleList(battle?[
          ['Class Battle:', 'Flere klasser spiller samme quiz. Elevene svarer individuelt; klassens poeng er gjennomsnittet av de samlede poengene til elevene som har svart minst én gang.'],
          ['Medverter:', 'Inviter andre lærere fra lobbyen. Hver klasse får sin egen spillkode. Bare hovedverten styrer spillet.'],
          ['Låste klasselister:', 'Klasser og nye elever må bli med før start. Eksisterende elever kan koble til igjen.']
        ]:quizlet?[
          ['Samarbeid i lag:', 'Alle ser samme spørsmål, men svaralternativene fordeles tilfeldig mellom dere. På spørsmål med få alternativer kan noen hjelpe laget uten å ha et eget alternativ.'],
          ['Send inn riktig svar:', 'Den som har riktig alternativ, sender det inn. Ved flere riktige svar må alle sendes inn før laget går videre.'],
          ['Tekstspørsmål:', 'Alle kan skrive. Første riktige svar tar laget videre.'],
          ['Feil svar:', 'Lagets fremdrift nullstilles.'],
          ['Slik vinner dere:', 'Første lag gjennom alle spørsmål uten feil vinner.'],
          ['Nye deltakere:', 'Venter til neste spill.']
        ]:[
          ['Målet:', 'Svar riktig på alle spørsmål uten feil.'],
          ['Feil svar:', 'Starter et nytt forsøk.'],
          ['Lagspill:', 'Dere spiller på tur. Første spiller byttes etter hvert mislykkede forsøk.'],
          ['Slik vinner du:', 'Første deltaker eller lag i mål vinner.'],
          ['Eget tempo:', 'Ingen poeng eller tidsfrist.']
        ]));
      };
      gameSelect.onchange=()=>{modeDirty=true;updateRules();};updateRules();
      readModeSettings=()=>{
        if(gameSelect.value==='quizlet'&&!s.quizlet_max_team_size)throw new Error('Quizen inneholder en spørsmålstype som ikke støttes.');
        if(!form.reportValidity())throw new Error('Kontroller spillinnstillingene før du starter.');
        return {game:gameSelect.value,mode:selected,keep_teams:keepToggle.checked,max_team_size:selected==='teams'?Number(input.value):s.max_team_size||3,lightning:{enabled:lightningToggle.checked,seconds:durationInput.disabled?(s.lightning?.seconds||60):Number(durationInput.value)}};
      };
      const saveAutomatically=async()=>{
        if(!form.isConnected||state.state!=='LOBBY'||!modeDirty)return;
        if(modeSavePromise||controlling){modeSaveTimer=setTimeout(saveAutomatically,150);return;}
        if(!form.checkValidity()){saveStatus.textContent='Kontroller spillinnstillingene.';form.dataset.saveState='invalid';return;}
        const revision=modeRevision;
        saveStatus.textContent='Lagrer …';form.dataset.saveState='saving';clearError();
        modeSavePromise=(async()=>{
          try{
            const settings=readModeSettings();
            const reply=await api('control',{room:id,run:state.run,version:state.version,command:'configure',...settings});
            if(revision===modeRevision)modeDirty=false;
            if(reply.state){render(reply.state);renderResults(reply.state);}
            saveStatus.textContent=modeDirty?'Lagrer …':'Lagret';form.dataset.saveState=modeDirty?'saving':'saved';
          }catch(e){saveStatus.textContent='Kunne ikke lagre. Endre innstillingen for å prøve igjen, eller start spillet.';form.dataset.saveState='error';error(e);}
        })();
        await modeSavePromise;modeSavePromise=null;requestPoll();
        if(modeDirty&&revision!==modeRevision)modeSaveTimer=setTimeout(saveAutomatically,0);
      };
      const scheduleSave=()=>{
        modeDirty=true;modeRevision++;clearTimeout(modeSaveTimer);
        saveStatus.textContent='Lagrer …';form.dataset.saveState='saving';
        const start=controls.querySelector('[data-start-game]');
        if(start)start.textContent=selected==='teams'?(keepToggle.checked?'Start med samme lag':'Fordel lag og start'):gameSelect.value==='race'?'Start Quiz Race':'Start første spørsmål';
        modeSaveTimer=setTimeout(saveAutomatically,300);
      };
      form.addEventListener('input',scheduleSave);form.addEventListener('change',scheduleSave);
      form.onsubmit=event=>{event.preventDefault();clearTimeout(modeSaveTimer);void saveAutomatically();};
      return form;
    }
    function classLobby(s) {
      const box=el('section',undefined,'class-battle-lobby');
      box.append(el('h2','Class Battle · '+s.battle.class_name),el('p',cohost?'Venter på hovedverten. Vis denne koden til din klasse.':'Inviter andre klasser. Du bestemmer når spillet starter.','intro'));
      box.append(button('Vis alle klassekoder',showClassCodes,'secondary'));
      const name=field('Klassenavn',s.battle.class_name,()=>{});name.querySelector('input').maxLength=80;
      box.append(group(name,button('Lagre klassenavn',()=>battleAction('rename',{name:name.querySelector('input').value}),'secondary')));
      const peers=s.battle.classes.filter(c=>c.id!=='main');
      box.append(el('p',peers.filter(c=>c.ready).length+' av '+peers.length+' medverter klare','battle-ready-summary'));
      const readiness=el('ul',undefined,'battle-readiness');
      for(const cls of s.battle.classes){
        const row=el('li',cls.name+' · '+(cls.id==='main'?'Hovedvert':cls.ready?'Klar ✓':'Ikke klar'));
        row.className=cls.ready?'is-ready':'';readiness.append(row);
      }
      box.append(readiness);
      if(canControl){
        const newName=field('Navn på ny klasse',classNameDrafts.get('new')||'',value=>classNameDrafts.set('new',value));newName.querySelector('input').maxLength=80;
        box.append(group(newName,button('Opprett klasse',async()=>{await battleAction('invite',{name:newName.querySelector('input').value});classNameDrafts.delete('new');})),el('p','Opprett klasser her når dere er i samme rom. Hver klasse får en spillkode og en medvertlenke som kan deles senere.','hint'));
        box.append(button('Inviter medvert',()=>battleAction('invite')));
        const invitations=el('div',undefined,'battle-invitations');
        for(const invitation of s.battle.invitations||[]){
          const url=new URL('./',location.href);url.searchParams.set('class-invite',id);url.hash='invite='+invitation.key;
          const row=el('section',undefined,'battle-invitation');
          row.append(el('h3','Invitasjon '+invitation.number),el('p',invitation.accepted?'Godtatt · '+invitation.class_name:'Venter på medvert'));
          const label=el('label','Invitasjonslenke til medvert '+invitation.number),input=el('input');input.value=url.href;input.readOnly=true;label.append(input);
          const copyStatus=el('p','','hint');copyStatus.setAttribute('role','status');
          let copyTimer;
          const copyButton=button('Kopier invitasjonslenke',async()=>{
            clearTimeout(copyTimer);copyStatus.textContent='';
            try{
              await navigator.clipboard.writeText(url.href);
              copyButton.textContent='Kopiert ✓';
              copyStatus.textContent='Invitasjonslenken er kopiert.';
              copyTimer=setTimeout(()=>{copyButton.textContent='Kopier invitasjonslenke';copyStatus.textContent='';},2500);
            }catch(_){
              input.focus();input.select();copyButton.textContent='Kopier invitasjonslenke';
              copyStatus.textContent='Kunne ikke kopiere automatisk. Lenken er markert – kopier den med Ctrl+C eller ⌘C.';
            }
          },'secondary');
          row.append(label,copyButton,copyStatus);
          const className=field('Klassenavn for invitasjon '+invitation.number,classNameDrafts.get(invitation.key)??invitation.class_name??'',value=>classNameDrafts.set(invitation.key,value));className.querySelector('input').maxLength=80;
          row.append(group(className,button(invitation.accepted?'Lagre klassenavn':'Opprett klasse',async()=>{
            const name=className.querySelector('input').value;
            await battleAction(invitation.accepted?'rename':'create-class',invitation.accepted?{class_id:invitation.class_id,name}:{key:invitation.key,name});
            classNameDrafts.delete(invitation.key);
          },'secondary')));
          if(!invitation.accepted)row.append(button('Trekk tilbake',()=>battleAction('revoke',{key:invitation.key}),'quiet'));
          invitations.append(row);
        }
        box.append(invitations,el('p','Del lenkene bare med lærerne. Elevene bruker klassens spillkode. Du kan starte selv om medvertene ikke er klare.','hint'));
      }else{
        const ready=s.battle.classes.find(c=>c.id===s.battle.class_id)?.ready;
        const toggle=button(ready?'Klar ✓ — angre':'Klar',()=>battleAction('ready',{ready:!ready}),ready?'secondary':'');
        toggle.setAttribute('aria-pressed',String(!!ready));box.append(toggle);
        box.append(button('Forlat Class Battle',async()=>{if(confirm('Fjerne klassen og elevene fra lobbyen?')){await battleAction('leave');sessionStorage.removeItem('lq-cohost-'+id);location.href='./';}},'quiet'));
      }
      return box;
    }
    function showReconnectCodes(){
      if(classCodesDialog||!host||!state?.battle?.join_codes)return;
      const opener=document.activeElement,dialog=el('dialog',undefined,'organization-dialog class-reconnect-codes');
      const title=el('h2','Klassekoder');title.id='class-reconnect-title';dialog.setAttribute('aria-labelledby',title.id);
      const list=el('dl',undefined,'class-reconnect-list');
      for(const entry of state.battle.join_codes)list.append(el('dt',entry.name),el('dd',entry.pin));
      dialog.append(title,list,button('Lukk',()=>dialog.close(),'quiet'));
      classCodesDialog=dialog;document.body.append(dialog);dialog.showModal();
      dialog.addEventListener('close',()=>{dialog.remove();if(classCodesDialog===dialog)classCodesDialog=null;if(opener?.isConnected)opener.focus();},{once:true});
    }
    function showClassCodes(){
      if(classCodesDialog||!state?.battle||state.state!=='LOBBY')return;
      const opener=document.activeElement,dialog=el('dialog',undefined,'class-codes-dialog');
      const header=el('div',undefined,'class-codes-header'),title=el('h2','Velg din klasse');title.id='class-codes-title';
      dialog.setAttribute('aria-labelledby',title.id);
      header.append(title,button('Tilbake til lobbyen',()=>dialog.close(),'secondary'));
      const instructions=el('div',undefined,'class-codes-instructions'),website=link('quiz.munchboka.no','https://quiz.munchboka.no/');
      website.className='class-codes-site';website.target='_blank';website.rel='noopener';
      instructions.append(el('span','Bli med på'),website,el('span','Bruk koden til din klasse.'));
      dialog.append(header,instructions,el('div',undefined,'class-codes-grid'));
      classCodesDialog=dialog;classCodesRendered='';document.body.append(dialog);updateClassCodes(state);dialog.showModal();
      dialog.addEventListener('close',()=>{dialog.remove();classCodesDialog=null;classCodesRendered='';if(opener?.isConnected)opener.focus();else stage.querySelector('button')?.focus();},{once:true});
    }
    function updateClassCodes(s){
      if(!classCodesDialog||classCodesDialog.classList.contains('class-reconnect-codes'))return;
      if(!s.battle||s.state!=='LOBBY'){classCodesDialog.close();return;}
      const entries=s.battle.join_codes||[],key=JSON.stringify(entries);if(key===classCodesRendered)return;classCodesRendered=key;
      const grid=classCodesDialog.querySelector('.class-codes-grid');grid.replaceChildren();
      for(const entry of entries){
        const tile=el('section',undefined,'class-code-tile');tile.dataset.classId=entry.id;
        tile.append(el('h3',entry.name),el('span','Spillkode','class-code-label'),el('strong',entry.pin,'class-code-pin'),el('p',`${entry.count} ${entry.count===1?'deltaker':'deltakere'} har blitt med`,'hint'));
        grid.append(tile);
      }
    }
    function updateBattle(s) {
      updateClassCodes(s);
      battleLive.hidden=!s.battle;if(!s.battle)return;
      const key=s.state+JSON.stringify(s.battle);if(key===battleRendered)return;battleRendered=key;
      const expanded=new Set([...battleScores.querySelectorAll('details[open]')].map(d=>d.dataset.className));
      battleTitle.textContent='Class Battle · '+s.battle.class_name;
      battleScores.replaceChildren(el('p','Klassepoeng = gjennomsnittet av de samlede poengene til elevene som har svart minst én gang.','hint'),leaderboardList(s.battle.classes));
      for(const result of s.battle.results||[]){const details=el('details');details.dataset.className=result.name;details.open=expanded.has(result.name);details.append(el('summary',result.name+' · individuelle resultater'),leaderboardList(result.players));battleScores.append(details);}

    }
    const myTeamName=s=>s.teams?.find(team=>team.id===s.my_team)?.name||`Lag ${s.my_team}`;
    function showTeams(s) {
      popup((header,body)=>{
        header.append(el('h2','Lagene er klare','modal-title'));
        body.append(el('p',host?(s.game==='race'?'Finn laget ditt. Listen viser turrekkefølgen. Start løpet når alle er klare.':'Finn laget ditt. Start første spørsmål når alle er klare.'):`Du er på ${myTeamName(s)}. Vent på læreren.`,'intro'));
        const cards=el('div',undefined,'team-grid');
        for(const team of s.teams){
          if(!host&&team.id!==s.my_team)continue;
          const card=el('section',undefined,'team-card');card.append(el('h3',team.name),el('p',`${team.members.length} deltakere`,'hint'));
          const members=el('ul');for(const member of team.members)members.append(el('li',member.nickname));card.append(members);cards.append(card);
        }
        body.append(cards);
      },'teams-modal');
    }
    function updateClock(){
      if(!state)return;
      const now=Date.now()/1000+offset,racing=state.state==='RACE_ACTIVE',left=racing?Infinity:Math.max(0,state.deadline-now),active=['QUESTION_ACTIVE','LIGHTNING_ACTIVE','RACE_ACTIVE'].includes(state.state);
      lobbyMusic?.update(state.state==='LOBBY'&&online&&Date.now()-lastPoll<=5000,0,state.battle?.music,now);
      music?.update(active&&left>0&&online&&Date.now()-lastPoll<=5000&&!state.question?.youtube,`${state.run}:`+(racing?'race':state.state==='LIGHTNING_ACTIVE'?'lightning':state.index),state.battle?.music,now);
      const txt=racing?`${state.progress??0} / ${state.total} riktige`:active?(left>0?Math.ceil(left)+' sekunder':'Tiden er ute'):'';
      if(hostClock)hostClock.textContent=txt;
      if(countdown){const remaining=Math.max(0,Math.ceil(state.countdown_end-now));const text=remaining?String(Math.min(3,remaining)):'Venter …';if(countdown.textContent!==text)countdown.textContent=text;}
      if(submit)submit.disabled=submitting||!active||!online||Date.now()-lastPoll>5000||left<=0||state.submitted||(racing&&!state.can_answer)||(state.game==='quizlet'&&state.question&&['single','multi'].includes(state.question.type)&&(state.confirmed||[]).length===state.question.options.length);
      overlay?.querySelectorAll('.sorting-list li').forEach(row=>row.setAttribute('aria-disabled',String(!!submit?.disabled)));
    }
    setInterval(updateClock,250);
    let overlay=null;
    // Enlarge question canvases uniformly, constrained by both axes.
    // Keep the existing responsive layout on smaller screens.
    function fitQuestion(){
      if(!overlay)return;
      const scale=Math.max(1,Math.min((window.innerWidth-32)/900,(window.innerHeight-32)/700));
      overlay.style.setProperty('--teacher-scale',String(scale));
    }
    window.addEventListener('resize',fitQuestion);
    const closePopup=()=>{if(overlay){timer.before(connection,meta);if(joinCode)timer.before(joinCode);if(state?.battle)results.before(battleLive);results.before(controls);overlay.close();overlay.remove();overlay=null;}};
    function popup(build,cls=''){
      closePopup();overlay=el('dialog',undefined,'question-modal '+cls+(host?' teacher-modal':' participant-modal'));
      const header=el('div',undefined,'modal-header'),body=el('div',undefined,'modal-body');
      overlay.append(header,body);build(header,body);
      const title=overlay.querySelector('h2,.qcard-head')||overlay.querySelector('[role=status]'),footer=el('div',undefined,'question-modal-footer'),message=el('p',undefined,'modal-notice');
      title.id='quiz-modal-title';title.tabIndex=-1;overlay.setAttribute('aria-labelledby',title.id);message.hidden=true;message.setAttribute('role','alert');
      overlay.addEventListener('cancel',event=>event.preventDefault());
      if(joinCode)footer.append(joinCode);
      if(state?.battle)footer.append(battleLive);
      footer.append(window.quizThemeButton(),meta,connection,message,controls);overlay.append(footer);document.body.append(overlay);fitQuestion();overlay.showModal();title.focus();
    }
    function showAnswer(s,order){
      popup((header,body)=>{
        header.append(el('h2',host?'Svarfordeling':'Ditt resultat','modal-title'));
        if(host){body.append(answerChart(s,order));return;}
        const analysis=el('section',undefined,'results-analysis');
        const feedback=el('div',undefined,'personal-answer-result'+(s.submitted?(s.answer_correct?' correct':' wrong'):''));
        feedback.append(el('p',s.submitted?(s.answer_correct?'Riktig svar!':'Feil svar'):'Ikke svart','result'));
        if(s.submitted){
          feedback.append(el('strong',s.question.type==='sort'?'Din rekkefølge:':'Ditt svar:'));
          if(s.question.type==='text')feedback.append(el('p',s.answer));
          else{
            const answers=el(s.question.type==='sort'?'ol':'ul');
            for(const index of s.answer){const item=el('li');item.append(rich(s.question.options[index]));answers.append(item);}
            feedback.append(answers);
          }
        }
        feedback.append(el('p',s.submitted?`Du fikk ${s.points} poeng.`:'Du fikk 0 poeng. Du svarte ikke på dette spørsmålet.','hint'));
        analysis.append(feedback);
        body.classList.add('participant-results-body');
        body.append(analysis);
      },'results-modal');
    }
    function personalLightningResult(s){
      const result=s.lightning_result,card=el('section',undefined,'lightning-personal-result');
      card.append(el('h3','Ditt resultat i lynrunden'),el('p',`Du fikk ${result.correct} av ${result.total} riktige.`,'result'),el('p',`${result.wrong} feil · ${result.unanswered} ubesvart`,'hint'),el('p','Dette resultatet vises bare til deg.','hint'));
      return card;
    }
    function showBoard(s){popup((header,body)=>{const entries=el('div',undefined,'leaderboard-entries');entries.append(leaderboardList(s.leaderboard||[]));header.append(el('h2',s.battle?'Klasseresultater':s.mode==='teams'?'Lagresultater':'Leaderboard','modal-title'));if(!host&&s.lightning_result)body.append(personalLightningResult(s));body.append(entries);},'leaderboard-modal');}
    function showCountdown(){
      popup((header,body)=>{countdown=el('div','','countdown');countdown.setAttribute('role','status');countdown.setAttribute('aria-live','assertive');body.append(countdown);},'countdown-modal');
    }
    function questionCard(s,order,header,body){
      const q=s.question,head=el('div',undefined,'qcard-head'),media=el('div',undefined,'question-media');
      if((q.image||(host&&q.youtube))&&(host||s.state!=='QUESTION_RESULTS'))body.classList.add('media-question-body');
      hostClock=el('span',undefined,'qcard-timer');head.append(el('span',s.state==='RACE_ACTIVE'?`${s.game==='quizlet'?'Quizlet-like':'Quiz Race'} · Forsøk ${s.race.attempt+1}`:s.state==='LIGHTNING_ACTIVE'?`LYNRUNDE · ${s.progress+1} av ${s.total}`:`Spørsmål ${s.index+1} av ${s.total}`),hostClock);
      header.append(head);body.append(media);void content(q,media,{query,token,showVideo:host,showImages:true,autoplay:s.state==='QUESTION_ACTIVE'},header);
      if(!host&&s.game==='quizlet'&&q.type!=='multi')header.append(el('p',['text','sort'].includes(q.type)?'Alle på laget kan svare. Første riktige svar tar laget videre. Feil svar nullstiller laget.':'Snakk med laget. Send bare inn hvis du har riktig svar.','multiple-answer-notice'));
      if(!host&&['QUESTION_ACTIVE','LIGHTNING_ACTIVE','RACE_ACTIVE'].includes(s.state)){
        if(q.type==='multi'){
          const notice=el('p',s.game==='quizlet'?'Flere riktige svar – samarbeid! Alle riktige svar må sendes inn av dem som har dem.':'Flere riktige svar – velg alle som passer.','multiple-answer-notice multiple-answer-warning');
          notice.setAttribute('role','note');header.append(notice);
        }
        body.append(answerForm(s,order));
      }
      else if(q.type==='text'){if(s.state==='QUESTION_ACTIVE')body.append(el('p','Elevene skriver svaret sitt.','qcard-note'));}
      else body.append(optionCards(q,order,s.state==='QUESTION_RESULTS',!host&&Array.isArray(s.answer)?s.answer:[],!host&&s.state==='QUESTION_RESULTS'));
    }
    function answerForm(s,order){
      const form=el('form',undefined,'question-answer-form');selection=s.answer??(s.question.type==='text'?'':[]);
      if(s.question.type==='text')form.append(field('Ditt svar',selection,value=>selection=value));
      else if(s.question.type==='sort'){
        selection=s.answer?[...s.answer]:[...order];
        form.append(el('p','Sorter alternativene fra øverst til nederst. Dra alternativene til riktig plass. Trykk Send svar når rekkefølgen er riktig.','hint'));
        const list=el('ol',undefined,'sorting-list');list.setAttribute('aria-label','Din rekkefølge');
        const renderOrder=()=>{
          list.replaceChildren();
          selection.forEach((original,position)=>{
            const row=el('li');row.dataset.option=String(original);row.tabIndex=-1;row.setAttribute('aria-disabled',String(!!s.submitted));row.append(el('span',String(position+1),'option-badge'),rich(s.question.options[original]));
            list.append(row);
          });
        };
        let drag=null,dragFrame=null;
        const canDrag=()=>list.isConnected&&!submitting&&!state.submitted&&submit&&!submit.disabled;
        const reducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
        const finishDrag=commit=>{
          if(!drag)return;
          const current=drag;drag=null;cancelAnimationFrame(dragFrame);current.ghost?.remove();
          if(list.hasPointerCapture(current.pointer))list.releasePointerCapture(current.pointer);
          const accepted=commit&&current.ghost&&canDrag()&&current.inside;
          if(accepted){
            const remaining=selection.filter(i=>i!==current.original);remaining.splice(current.target,0,current.original);selection=remaining;
          }
          if(current.ghost){
            renderOrder();const placed=list.children[selection.indexOf(current.original)];placed.focus({preventScroll:true});
            if(accepted){placed.classList.add('sorting-placed');setTimeout(()=>placed.classList.remove('sorting-placed'),600);}
          }
        };
        const placeDrag=()=>{
          if(!drag?.ghost)return;
          const bounds=list.getBoundingClientRect(),scale=bounds.width/list.offsetWidth;
          drag.inside=drag.x>=bounds.left-24&&drag.x<=bounds.right+24&&drag.y>=bounds.top-48&&drag.y<=bounds.bottom+48;
          drag.ghost.style.top=(drag.y-drag.offset)+'px';
          const rows=[...list.children].filter(row=>row!==drag.row);
          // Use layout positions, not animated transforms, to keep the target stable.
          const target=rows.filter(row=>drag.y>bounds.top+(row.offsetTop+row.offsetHeight/2)*scale).length;
          drag.row.classList.toggle('sorting-drop-invalid',!drag.inside);
          if(!drag.inside){drag.row.textContent='Flytt tilbake til listen';drag.ghost.querySelector('.sorting-drag-label').textContent='Flytt tilbake til listen';return;}
          drag.row.textContent='Slipp her · plass '+(target+1);
          drag.ghost.querySelector('.sorting-drag-label').textContent='Slipp på plass '+(target+1);
          drag.ghost.querySelector('.option-badge').textContent=String(target+1);
          if(target===drag.target)return;
          drag.target=target;
          const before=new Map(rows.map(row=>[row,row.getBoundingClientRect().top]));
          list.insertBefore(drag.row,rows[target]||null);
          [...list.children].forEach((row,index)=>{const badge=row.querySelector('.option-badge');if(badge)badge.textContent=String(index+1);});
          for(const row of rows){
            row.getAnimations().forEach(animation=>animation.cancel());
            const delta=(before.get(row)-row.getBoundingClientRect().top)/scale;
            if(delta&&!reducedMotion())row.animate([{transform:`translateY(${delta}px)`},{transform:'translateY(0)'}],{duration:180,easing:'ease-out'});
          }
        };
        const scrollDrag=()=>{
          if(!drag)return;
          if(!canDrag()){finishDrag(false);return;}
          const scroller=drag.scroller,box=scroller.getBoundingClientRect();
          if(drag.y<box.top+48)scroller.scrollTop-=10;
          else if(drag.y>box.bottom-48)scroller.scrollTop+=10;
          placeDrag();dragFrame=requestAnimationFrame(scrollDrag);
        };
        list.addEventListener('pointerdown',event=>{
          const row=event.target.closest('li');
          if(!row||drag||!event.isPrimary||event.button!==0||!canDrag())return;
          event.preventDefault();row.focus({preventScroll:true});const bounds=row.getBoundingClientRect();
          let scroller=list.parentElement;
          while(scroller.parentElement&&!(scroller.scrollHeight>scroller.clientHeight&&/auto|scroll/.test(getComputedStyle(scroller).overflowY)))scroller=scroller.parentElement;
          drag={row,original:Number(row.dataset.option),pointer:event.pointerId,x:event.clientX,y:event.clientY,startY:event.clientY,offset:event.clientY-bounds.top,scroller};
          list.setPointerCapture(event.pointerId);
        });
        list.addEventListener('pointermove',event=>{
          if(!drag||event.pointerId!==drag.pointer)return;
          if(!canDrag()){finishDrag(false);return;}
          drag.x=event.clientX;drag.y=event.clientY;
          if(!drag.ghost&&Math.abs(drag.y-drag.startY)>=5){
            const bounds=drag.row.getBoundingClientRect();drag.ghost=drag.row.cloneNode(true);drag.ghost.className='sorting-ghost';drag.ghost.setAttribute('aria-hidden','true');drag.ghost.inert=true;
            drag.ghost.append(el('span','','sorting-drag-label'));
            drag.ghost.style.width=bounds.width+'px';drag.ghost.style.left=bounds.left+'px';
            // Keep the clone inside the modal's top layer and inherited theme.
            list.closest('dialog').append(drag.ghost);
            drag.row.style.height=drag.row.offsetHeight+'px';drag.row.classList.add('sorting-placeholder');drag.row.setAttribute('aria-hidden','true');drag.row.replaceChildren();
            // Dialog zoom also applies to fixed children; compensate for its coordinate scale.
            const zoom=Number.parseFloat(getComputedStyle(list.closest('dialog')).zoom)||1;
            drag.ghost.style.zoom=String(1/zoom);
            scrollDrag();
          }
          placeDrag();
        });
        list.addEventListener('pointerup',event=>{if(drag?.pointer===event.pointerId)finishDrag(true);});
        list.addEventListener('pointercancel',()=>finishDrag(false));
        list.addEventListener('lostpointercapture',()=>finishDrag(false));
        list.addEventListener('keydown',event=>{if(event.key==='Escape'&&drag){event.preventDefault();finishDrag(false);}});
        renderOrder();form.append(list);
      }
      else{
        const grid=el('div',undefined,'option-grid');
        order.forEach((original,position)=>{
          const label=el('label',undefined,'answer-option option-card'),input=el('input');input.type=s.question.type==='single'?'radio':'checkbox';input.name='answer';input.checked=selection.includes(original);
          if(s.game==='quizlet'&&(s.confirmed||[]).includes(original)){input.dataset.confirmed='true';input.disabled=true;input.checked=true;label.append(el('span','Sendt ✓','hint'));}
          input.onchange=()=>{selection=s.question.type==='single'?[original]:input.checked?[...selection,original]:selection.filter(value=>value!==original);};
          label.append(input,el('span',String(position+1),'option-badge'),rich(s.question.options[original]));grid.append(label);
        });
        form.append(grid);
      }
      submit=el('button','Send svar');submit.type='submit';ack=el('p',s.game==='quizlet'&&s.confirmed?.length?'Riktig! Svaret er registrert. Laget må sende inn resten av de riktige svarene.':s.submitted?'Svaret er mottatt. Vent på læreren.':'','hint');ack.setAttribute('role','status');form.append(submit,ack);
      const acknowledgement=ack,submitButton=submit;
      form.onsubmit=async event=>{
        event.preventDefault();if(submitButton.disabled)return;submitButton.disabled=true;submitting=true;clearError();form.querySelectorAll('input').forEach(input=>input.disabled=true);
        try{
          const lightning=s.state==='LIGHTNING_ACTIVE',race=s.state==='RACE_ACTIVE';
          const reply=await api(race?'race-answer':lightning?'lightning-answer':'answer',{room:id,run:s.run,index:s.index,answer:selection,...(race?{attempt:s.race.attempt,race_revision:s.race.revision}:{})},{},token);
          if(lightning||race){lastPoll=Date.now();online=true;render(reply.state);renderResults(reply.state);}
          else {if(state.run===s.run&&state.index===s.index)state.submitted=true;acknowledgement.textContent='Svaret er mottatt. Vent på læreren.';}
        }
        catch(err){error(err);if(state.index===s.index&&!state.submitted)form.querySelectorAll('input').forEach(input=>input.disabled=input.dataset.confirmed==='true');}
        finally{submitting=false;updateClock();requestPoll();}
      };
      if(s.submitted)form.querySelectorAll('input').forEach(input=>input.disabled=true);
      return form;
    }
    function render(s){
      if(state&&s.version<state.version)return;
      if(state&&s.version===state.version&&s.state==='LIGHTNING_ACTIVE'&&(s.progress??0)<(state.progress??0))return;
      if(state&&s.version===state.version&&!['LIGHTNING_ACTIVE','RACE_ACTIVE'].includes(s.state)&&state.submitted)s.submitted=true;
      if(lobbyCount){const classCount=s.battle?s.battle.classes.find(c=>c.id===s.battle.class_id)?.count||0:s.players;const count=String(classCount),label=classCount===1?'deltaker har blitt med':'deltakere har blitt med';if(lobbyCountValue.textContent!==count)lobbyCountValue.textContent=count;if(lobbyCountLabel.textContent!==label)lobbyCountLabel.textContent=label;}
      if(state?.state!==s.state&&classCodesDialog?.classList.contains('class-reconnect-codes'))classCodesDialog.close();
      const previousState=state?.state;state=s;updateBattle(s);if(s.battle&&previousState!==s.state)battleLive.open=['LOBBY','QUIZ_FINISHED'].includes(s.state);if(joinPin&&joinPin.textContent!==s.pin){joinPin.textContent=s.pin;const url=new URL('./',location.href);url.searchParams.set('pin',s.pin);const qr=qrcode(0,'M');qr.addData(url.href);qr.make();joinQr.src=qr.createDataURL(6,24);}heading.textContent=s.title;meta.textContent=(s.my_team?`${myTeamName(s)} · `:'')+`${s.players} deltakere · ${s.answers} svar`+(s.index>=0&&!host?` · Spørsmål ${Math.min(s.index+1,s.total)} av ${s.total}`:'');
      if(!host&&s.state==='QUESTION_RESULTS')meta.textContent=(s.my_team?`${myTeamName(s)} · `:'')+`Spørsmål ${s.index+1} av ${s.total}`;
      if(['race','quizlet'].includes(s.game))meta.textContent=(s.my_team?`${myTeamName(s)} · `:'')+(s.game==='quizlet'?'Quizlet-like':'Quiz Race');
      if(s.state.startsWith('LIGHTNING_'))meta.textContent=(s.my_team?`${myTeamName(s)} · `:'')+(host?`${s.players} deltakere`:'Lynrunde');
      if(host&&s.waiting_count)meta.textContent+=` · ${s.waiting_count} venter på neste spill`;
      if(ack&&s.submitted){ack.textContent='Svaret er mottatt. Vent på læreren.';overlay?.querySelectorAll('form input').forEach(input=>input.disabled=true);}
      const renderKey=s.state==='RACE_ACTIVE'?(host?`race:${s.run}:host`:`race:${s.run}:${s.race.revision}:${(s.confirmed||[]).join(',')}`):String(s.version)+(s.state==='LIGHTNING_ACTIVE'?':'+(s.progress??'host'):'');
      // Keep in-progress lobby edits and focus intact while autosave updates the version.
      if(!s.battle&&host&&s.state==='LOBBY'&&stage.querySelector('.mode-settings')&&(modeDirty||modeSavePromise)){rendered=renderKey;updateClock();return;}
      if(rendered===renderKey){if(host&&s.state==='RACE_ACTIVE')overlay.querySelector('.race-board').replaceWith(raceBoard(s));if(['LEADERBOARD','LIGHTNING_FINISHED'].includes(s.state))overlay.querySelector('.leaderboard-entries').replaceChildren(leaderboardList(s.leaderboard||[]));updateClock();return;}rendered=renderKey;closePopup();stage.replaceChildren();stage.classList.remove('stage-flush');controls.replaceChildren();results.replaceChildren();submit=null;ack=null;hostClock=null;countdown=null;
      app.dataset.state=s.state;
      if(canControl&&s.can_switch_quiz&&['LOBBY','QUIZ_FINISHED','RACE_FINISHED','LIGHTNING_FINISHED'].includes(s.state))controls.append(button('Bytt quiz, behold lobbyen',chooseNextQuiz,'secondary'));
      if(canControl&&['QUIZ_FINISHED','RACE_FINISHED','LIGHTNING_FINISHED'].includes(s.state))controls.append(button('Spill igjen med samme spillere',control('restart'),'secondary'));
      if(canControl&&(s.teams?.length||s.has_retained_teams)&&['QUIZ_FINISHED','RACE_FINISHED','LIGHTNING_FINISHED'].includes(s.state))controls.append(button('Spill igjen med samme lag',control('restart',{keep_teams:true}),'secondary'));
      if(canControl&&s.state!=='QUIZ_FINISHED')controls.append(button('Avslutt spillet',control('finish'),'quiet'));
      if(host&&s.battle&&s.state!=='LOBBY')controls.append(button('Klassekoder',showReconnectCodes,'quiet'));
      if(s.state==='WAITING_LOBBY'){stage.append(el('h2','Du er i lobbyen'),el('p','Spillet er i gang eller avsluttet. Du blir med automatisk når læreren starter neste spill.'));}
      else if(s.state==='LOBBY'){
        stage.append(ruleList(s.game==='quizlet'?[
          ['Quizlet-like:', 'Samarbeid om svarene.'],
          ['Målet:', 'Første lag til alle riktige uten feil vinner.']
        ]:s.game==='race'?[
          ['Quiz Race:', 'Først til alle riktige uten feil vinner.']
        ]:s.scoring==='speed'?[
          ['Raske riktige svar:', '0–1000 poeng. Jo raskere du svarer riktig, desto flere poeng.'],
          ['YouTube-spørsmål:', 'Full poengsum de første fire sekundene.'],
          ['Feil svar:', '0 poeng.']
        ]:[
          ['Riktig svar:', '1000 poeng.'],
          ['Feil svar:', '0 poeng.']
        ]));
        stage.append(el('h2',host?'Samle klassen':'Du er med!'),el('p',host?'Gå til quiz.munchboka.no og skriv spillkoden, eller skann QR-koden.':'Vent på at læreren starter første spørsmål.'));
        if(host){const codeSummary=el('div',undefined,'lobby-code-summary');codeSummary.append(el('div',s.pin,'pin'),lobbyCount);stage.append(codeSummary,s.battle?classLobby(s):modeSettings(s));if(canControl)controls.append(button(s.mode==='teams'?(s.keep_teams?'Start med samme lag':'Fordel lag og start'):s.game==='quizlet'?'Start Quizlet-like':s.game==='race'?'Start Quiz Race':'Start første spørsmål',control('next')));}
      } else if(s.state==='QUIZ_FINISHED'){const winners=s.battle?.classes.filter(c=>c.rank===1).map(c=>c.name);stage.append(el('h2',winners?(winners.length?(winners.length>1?'Delt seier: ':'Vinner: ')+winners.join(' · '):'Ingen rangerte klasser'):'Det var det!'));if(!host&&s.lightning_result)stage.append(personalLightningResult(s));}
      else if(s.state==='LEADERBOARD'){
        if(canControl)controls.prepend(button(s.index+1>=s.total?(s.lightning?.enabled?'Start lynrunde':'Vis sluttresultat'):'Neste spørsmål',control('next')));
        showBoard(s);
      }
      else if(s.state==='TEAM_OVERVIEW'){
        if(canControl)controls.prepend(button(s.game==='quizlet'?'Start Quizlet-like':s.game==='race'?'Start Quiz Race':'Start første spørsmål',control('next')));
        showTeams(s);
      }
      else if(['COUNTDOWN','LIGHTNING_COUNTDOWN','RACE_COUNTDOWN'].includes(s.state))showCountdown();
      else if(s.state==='RACE_ACTIVE'){
        if(host){popup((header,body)=>{header.append(el('h2',s.game==='quizlet'?'Quizlet-like':'Quiz Race','modal-title'));body.append(el('p','Først til alle riktige uten feil vinner.','intro'),raceBoard(s));},'race-modal');}
        else{
          popup((header,body)=>{
            if(s.race.reset_at && s.now-s.race.reset_at<6){
              const reset=el('p',s.game==='quizlet'?'Feil svar! Laget starter på nytt med nye svaralternativer.':s.mode==='teams'?`Feil svar! Laget må starte på nytt. Neste forsøk starter med ${s.race.starting.nickname}.`:'Feil svar! Start på nytt.','race-reset');reset.setAttribute('role','status');header.append(reset);setTimeout(()=>reset.remove(),Math.max(0,(6-(s.now-s.race.reset_at))*1000));
            }
            if(s.can_answer){if(s.game==='quizlet'&&['single','multi'].includes(s.question.type)&&!s.question.options.length)body.append(el('p','Du har ingen svaralternativer på dette spørsmålet. Hjelp laget med å finne riktig svar. En lagkamerat sender det inn.','hint'));const order=s.question.options.length?optionOrder(s.question.options.length,id+':race:'+s.index):[];questionCard(s,order,header,body);}
            else{header.append(el('h2','Quiz Race','modal-title'));body.append(el('p',`Det er ${s.race.active.nickname} sin tur.`,'intro'),el('p',`${s.progress} av ${s.total} riktige · Forsøk ${s.race.attempt+1}`),el('p','Vent på lagkameraten din. Du får spørsmålet automatisk når det er din tur.','hint'));}
          },s.can_answer?'active-question-modal lightning-question-modal':'race-modal');
        }
      }
      else if(s.state==='RACE_FINISHED'){
        if(canControl)controls.prepend(button('Vis sluttresultat',control('next')));
        popup((header,body)=>{header.append(el('h2','Vi har en vinner!','modal-title'));body.append(raceBoard(s));},'race-modal');
      }
      else if(s.state==='LIGHTNING_INTRO'){
        if(canControl)controls.prepend(button('Start lynrunde',control('next')));
        popup((header,body)=>{header.append(el('h2','LYNRUNDE','modal-title'));body.append(el('p','Svar på så mange spørsmål du klarer innen tiden er ute!','intro'),el('p',`${s.lightning.seconds} sekunder`,'lightning-timer'),el('p',host?'Start når alle er klare.':'Vent på læreren.','hint'));},'lightning-modal');
      }
      else if(s.state==='LIGHTNING_ACTIVE'){
        if(host||s.completed){
          popup((header,body)=>{header.append(el('h2','LYNRUNDE','modal-title'));hostClock=el('p','','lightning-timer');body.append(hostClock,el('p',host?'Runden er i gang!': 'Du har svart på alle spørsmålene!','intro'));if(!host)body.append(el('p','Vent til lynrunden er ferdig.','hint'));},'lightning-modal');
        }else{
          const order=s.question.options.length?optionOrder(s.question.options.length,id+':lightning:'+s.index):[];
          popup((header,body)=>questionCard(s,order,header,body),'active-question-modal lightning-question-modal');
        }
      }
      else if(s.state==='LIGHTNING_FINISHED'){
        if(canControl)controls.prepend(button('Vis sluttresultat',control('next')));
        showBoard(s);
      }
      else {
        const order=s.question.options.length?optionOrder(s.question.options.length,id+':'+s.index):[];
        stage.classList.add('stage-flush');
        if(s.state==='QUESTION_ACTIVE'){
          if(canControl)controls.prepend(button('Vis fasit nå',control('reveal'),'secondary'));
          popup((header,body)=>questionCard(s,order,header,body),'active-question-modal');
        }else if(s.state==='QUESTION_RESULTS'){
          if(canControl)controls.prepend(button('Vis leaderboard',control('leaderboard')));
          showAnswer(s,order);
        }
      }
      if(host&&s.state==='LOBBY'){const start=[...controls.querySelectorAll('button')].find(b=>/^(Start|Fordel lag)/.test(b.textContent));if(start)start.dataset.startGame='';}
      if(s.battle)results.before(battleLive);
      if(overlay&&s.battle)overlay.querySelector('.question-modal-footer').prepend(battleLive);
      if(lobbyMusic&&s.state==='LOBBY')controls.append(lobbyMusic.controls);
      if(music)controls.append(music.controls);
      updateClock();
    }
    function raceBoard(s){
      const board=el('div',undefined,'race-board');
      for(const row of s.race_board||[]){
        const item=el('section',undefined,'race-row');item.append(el('h3',row.name+(row.id===s.winner?' · Vinner!':'')),el('p',`${row.progress} av ${s.total} riktige · Forsøk ${row.attempt+1}`));
        const bar=el('progress');bar.max=s.total;bar.value=row.progress;bar.setAttribute('aria-label',row.name+': fremdrift');item.append(bar);board.append(item);
      }return board;
    }
    function renderResults(s){
      if(state&&s.version<state.version)return;
      const rosterKey=host&&s.lobby_players?JSON.stringify(s.lobby_players):null;
      if(rosterKey!==null&&rosterKey===rosterRendered&&results.querySelector('.lobby-player-grid'))return;
      rosterRendered=rosterKey;results.replaceChildren();
      if(host&&s.lobby_players){
        results.append(el('h2','I lobbyen'));
        const grid=el('div',undefined,'lobby-player-grid');
        for(const player of s.lobby_players){
          const card=button('',async()=>{if(confirm('Fjerne «'+player.nickname+'» fra lobbyen?')){if(s.battle)await battleAction('kick',{player:player.id});else await control('kick',{player:player.id,run:s.run})();}},'lobby-player-card secondary');
          card.setAttribute('aria-label','Fjern '+player.nickname+' fra lobbyen');card.append(el('strong',player.nickname),el('span','Klikk for å fjerne','hint'));grid.append(card);
        }
        if(!s.lobby_players.length)grid.append(el('p','Venter på første deltaker …','hint'));
        results.append(grid);
      }
      if(s.state==='QUIZ_FINISHED'&&host&&s.battle){
        const section=el('section',undefined,'battle-mvps');section.append(el('h2','MVPs'));
        const podium=el('ol',undefined,'mvp-podium');
        for(const mvp of s.battle.mvps||[]){
          const card=el('li',undefined,'mvp-card mvp-rank-'+mvp.rank);
          card.append(el('h3',['🥇','🥈','🥉'][mvp.rank-1]+' MVP #'+mvp.rank),el('strong',mvp.name),el('p',mvp.class_name),el('p',mvp.score+' poeng'));podium.append(card);
        }
        section.append(podium);results.append(section);
      }
      if(s.state==='QUIZ_FINISHED'&&!s.battle)results.append(el('h2','Resultater'),['race','quizlet'].includes(s.game)?raceBoard(s):leaderboardList(s.leaderboard||[]));
    }
    function requestPoll(){clearTimeout(pollTimer);if(polling)pollAgain=true;else void poll();}
    async function poll(){
      if(polling)return;polling=true;
      try{const started=Date.now(),s=await api('state',undefined,query,token);if(!host&&s.state==='REMOVED'){removed=true;state=null;online=false;closePopup();app.replaceChildren(el('h1','Du er fjernet fra spillet'),el('p','Læreren har fjernet deg fra lobbyen.'),link('Til forsiden','./'));return;}online=true;failures=0;lastPoll=Date.now();offset=s.now-(started+lastPoll)/2000;connection.textContent='Tilkoblet';render(s);renderResults(s);}
      catch(e){online=false;failures++;connection.textContent='Mistet kontakt: '+e.message+' Kobler til igjen …';updateClock();}
      finally{polling=false;const interval=['COUNTDOWN','LIGHTNING_COUNTDOWN','RACE_COUNTDOWN'].includes(state?.state)?200:1000;if(!removed)pollTimer=setTimeout(poll,pollAgain?0:Math.min(10000,interval*2**Math.min(failures,3)));pollAgain=false;}
    }
    await poll();
  }
  window.addEventListener('beforeunload',e=>{if(dirty||uploads){e.preventDefault();e.returnValue='';}});
  (async()=>{const init=await api('bootstrap');csrf=init.csrf;uid=init.uid;isAdmin=init.is_admin===true;if(isAdmin)document.querySelector("header nav").append(link("Administrer quizer","?admin=1"));pending=init.pending;canSetPassword=init.can_set_password;document.querySelector('#account-link').textContent=uid?'Min konto':'Logg inn';if(params.has('admin'))await adminQuizzes();else if(params.has('search'))await discover();else if(params.has('public'))await sharedQuiz(true);else if(params.has('share'))await sharedQuiz();else if(params.has('login'))login();else if(params.has('class-invite'))await joinClassHost();else if(params.has('cohost'))await room(true);else if(params.has('host'))await room(true);else if(params.has('room'))await room(false);else if(params.has('edit')||params.has('new'))await editor();else if(params.has('teacher'))await library();else home();})().catch(error);
})();
