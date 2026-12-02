import {accounts, labels, readAccess, rememberAccess, linkKey, loadPack, exactFile, medium, dispose, draftStore} from './reference-media.mjs';
import {applyCommand, createDraft, paint, resources} from './reference-draw.mjs';
import {renderMovie} from './reference-export.mjs';
const stylesheet=new URL('./reference.css',import.meta.url).href;
const make=(name,text)=>{const node=document.createElement(name);node.textContent=text||'';return node;};
const within=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
export function mountReference(host,options={}) {
  const shell=make('div');host.replaceChildren(shell);
  const root=shell.attachShadow({mode:'open'});
  root.innerHTML='<link rel="stylesheet" href="'+stylesheet+'">'+`
   <div class="choose"><label>参考アカウント<select id="account"></select></label><span id="format"></span></div>
   <div id="access" class="box" hidden><label>見本の編集用リンク<input type="text" id="privateLink" autocomplete="off" placeholder="このチャットの編集用リンクを貼り付け"></label>
   <button type="button" id="activate">見本を開く</button></div>
   <p id="notice" role="status" aria-live="polite"></p>
   <div class="layout" id="editor" hidden>
    <section class="viewer box"><div class="comparison" aria-label="プレビュー切替"><button id="edited" type="button" aria-pressed="true">編集版</button><button id="original" type="button" aria-pressed="false">元の見本</button></div>
     <canvas id="screen" aria-label="縦型リールのプレビュー"></canvas>
     <div class="transport"><button id="play" type="button">再生</button><input id="scrub" type="range" min="0" step="0.001" value="0" aria-label="再生位置"><output id="time"></output></div>
    </section>
    <section class="box controls"><fieldset id="controls">
     <h3>素材</h3><div id="slots" class="group"></div>
     <h3>画面に出す文章</h3><div id="texts" class="group"></div>
     <div class="modifiers"><label>文字サイズ<select id="scale"></select></label><label class="check"><input id="audio" type="checkbox">見本の音声を使う</label></div>
     <label>短い指示<input id="command" type="text" maxlength="340"></label>
     <div class="actions"><button id="apply" type="button">指示を反映</button><small id="example"></small></div>
    </fieldset></section>
    <section class="box output"><div class="actions"><button id="render" class="primary" type="button">MP4を作成</button><button id="cancel" type="button" hidden>作成を中止</button><progress id="progress" max="1" value="0" hidden></progress></div>
     <p id="status" role="status" aria-live="polite"></p>
     <div id="result" hidden><video controls playsinline preload="metadata" id="movie"></video><div class="actions"><a id="download" class="button primary">MP4を保存</a><button id="use" type="button" hidden>投稿画面で使う</button></div></div>
     <details><summary>見本のファイル</summary><button id="master" type="button">元の再現版を保存</button></details>
    </section>
   </div>`;
  const el=id=>root.getElementById(id), show=(id,visible)=>{el(id).hidden=!visible;};
  const stateKey=id=>[options.scope||'onetap','v2',id].join('.');
  const report=(msg='',bad=false,id='status')=>{el(id).textContent=msg;el(id).classList.toggle('error',bad);};
  const ctx=el('screen').getContext('2d',{alpha:false});
  let key=readAccess(),session=null,version=0,loading,controller,job=null,result=null,resultUrl=null;
  let saveChain=Promise.resolve(), gone=false, raf=0, playing=false, original=false, t=0;
  const choice=()=>accounts.find(a=>a.id===el('account').value);
  for (const a of accounts) el('account').add(new Option('@'+a.id+'　'+a.name,a.id));
  for (let i=65;i<=135;i+=5) el('scale').add(new Option(i+'%',String(i/100)));
  function persist(s=session) {
    if (!s) return;
    const value={...s.draft,texts:{...s.draft.texts},starts:{...s.draft.starts},media:{...s.draft.media}};
    saveChain=saveChain.then(()=>draftStore(stateKey(s.cfg.account),value)).catch(()=>{
      if (s===session && !gone) report('このブラウザでは下書きを保存できません。画面を開いたまま書き出してください。',true);
    });
  }
  function pause() {
    playing=false;cancelAnimationFrame(raf);
    if(session)for(const m of Object.values(session.media)) if(m.video)m.element.pause();
    el('movie').pause();el('play').textContent='再生';
  }
  function clearResult() {
    el('movie').pause();el('movie').removeAttribute('src');el('movie').load();show('result',false);
    if(resultUrl)URL.revokeObjectURL(resultUrl);resultUrl=null;result=null;
  }
  function release() {
    pause();clearResult();controller?.abort();job?.abort();
    if(session)Object.values(session.media).forEach(dispose);
    session=null;original=false;show('editor',false);
  }
  function frame() {
    const s=session;if(!s)return;
    const frames=Object.fromEntries(Object.entries(s.media).map(([k,m])=>[k,m.element]));
    paint(ctx,s.cfg,s.draft,frames,t,original);
    el('scrub').value=t;el('time').value=t.toFixed(2)+' / '+s.cfg.videoSeconds.toFixed(2)+' 秒';
  }
  function syncMedia(seek,play) {
    const s=session;if(!s)return;
    const used=new Set(resources(s.cfg,s.draft,original)); used.add('preview.mp4');
    for(const [name,m] of Object.entries(s.media)) {
      if(!m.video)continue;
      const v=m.element, offset=name.startsWith('user-')?s.draft.starts[name.slice(5)]||0:0;
      v.muted=name!=='preview.mp4' || (!s.draft.audio && !original);
      if(!used.has(name)) {v.pause();continue;}
      const target=Math.min(Math.max(0,v.duration-.0001),t+offset);
      if(seek && Math.abs(v.currentTime-target)>.002)v.currentTime=target;
      if(play && t+offset < v.duration-.001) {
        void v.play().catch(error=>{
          if(name==='preview.mp4' && s===session && playing && error.name!=='AbortError') {
            pause();report('再生を開始できません。もう一度「再生」を押してください。',true);
          }
        });
      }
    }
  }
  function followedFrame() {
    if(!playing || !session)return;
    const v=session.media['preview.mp4'].element;
    t=Math.min(v.currentTime,session.cfg.videoSeconds);
    // Keep independent media elements aligned with the reference audio clock.
    for (const name of resources(session.cfg,session.draft,original)) {
      const m=session.media[name];
      if (!m.video || name==='preview.mp4' || m.element.seeking) continue;
      const start=name.startsWith('user-')?session.draft.starts[name.slice(5)]||0:0;
      const target=Math.min(t+start,Math.max(0,m.element.duration-.0001));
      if (Math.abs(m.element.currentTime-target)>.13) m.element.currentTime=target;
    }
    frame();
    if(v.ended || t>=session.cfg.videoSeconds-.001) {
      // Some source audio extends beyond the final video frame.
      if(!v.ended && v.currentTime<v.duration-.025){raf=requestAnimationFrame(followedFrame);return;}
      pause();return;
    }
    raf=requestAnimationFrame(followedFrame);
  }
  function selected(originalView) {
    original=originalView;
    el('edited').setAttribute('aria-pressed',String(!original));
    el('original').setAttribute('aria-pressed',String(original));
    syncMedia(true,playing);frame();
  }
  const edited=()=>{clearResult();selected(false);persist();report();};
  function textControls(s) {
    const fields=el('texts');fields.replaceChildren();
    for (const [name,source] of Object.entries(s.cfg.texts)) {
      const wrap=make('div'),label=make('label',labels[name]),input=make('textarea'),reset=make('button','元の文章に戻す');
      input.rows=name==='caption'?2:1;input.maxLength=300;input.value=s.draft.texts[name];input.dataset.field=name;
      reset.type='button';reset.className='link';
      input.oninput=()=>{s.draft.texts[name]=input.value;edited();};
      reset.onclick=()=>{input.value=source;input.oninput();};
      label.append(input);wrap.append(label,reset);fields.append(wrap);
    }
    el('scale').value=String(s.draft.scale);el('audio').checked=s.draft.audio;
  }
  async function replace(file,slot,s) {
    if(!s || s!==session || !slot)return;
    const seq=++s.pick[slot];let m;
    try {
      m=await medium(file);
      if(gone || job || s!==session || seq!==s.pick[slot]) {dispose(m);return;}
      pause();dispose(s.media['user-'+slot]);
      s.media['user-'+slot]=m;s.draft.media[slot]=file;s.draft.starts[slot]=0;
      m.element.addEventListener('seeked',frame);
      slotControls(s);edited();
    } catch(e) {if(s===session && seq===s.pick[slot])report(e.message,true);}
  }
  function slotControls(s) {
    const box=el('slots');box.replaceChildren();
    for (const [slot,title] of Object.entries(s.account.slots)) {
      const group=make('div'),name=make('b',title),line=make('div'),pickLabel=make('label','写真・動画を選ぶ'),input=make('input');
      const current=s.draft.media[slot],saved=make('small',current?.name||'見本の素材');
      line.className='actions';pickLabel.className='button';input.type='file';input.accept='image/*,video/*';input.dataset.slot=slot;
      input.onchange=()=>{if(input.files[0])void replace(input.files[0],slot,s);};
      pickLabel.append(input);line.append(pickLabel);
      if(options.pickMedia) {
        const choose=make('button',options.pickLabel||'既存Mediaから選ぶ');choose.type='button';
        choose.onclick=()=>options.pickMedia(file=>replace(file,slot,s),message=>{if(s===session)report(message,true);});
        line.append(choose);
      }
      group.append(name,line,saved);
      if(current) {
        const reset=make('button','見本に戻す');reset.type='button';reset.className='link';
        reset.onclick=()=>{pause();s.pick[slot]++;dispose(s.media['user-'+slot]);delete s.media['user-'+slot];delete s.draft.media[slot];s.draft.starts[slot]=0;slotControls(s);edited();};
        group.append(reset);
        if(s.media['user-'+slot]?.video) {
          const label=make('label','この素材の開始（秒）'),start=make('input');
          start.type='number';start.min=0;start.step=.1;start.max=Math.max(0,s.media['user-'+slot].element.duration-.05);
          start.value=s.draft.starts[slot]||0;
          start.onchange=()=>{s.draft.starts[slot]=within(Number(start.value)||0,0,Number(start.max));start.value=s.draft.starts[slot];edited();};
          label.append(start);group.append(label);
        }
      }
      box.append(group);
    }
  }
  async function initialize() {
    const stamp=++version;release();job=null;
    const a=choice();el('format').textContent='';el('command').value='';report();report('',false,'notice');
    show('access',!key);if(!key){report('初回は、受け取った編集用リンクから見本を開いてください。',false,'notice');return;}
    const media={};controller=new AbortController();const signal=controller.signal;
    report('@'+a.id+' の見本を読み込み中…',false,'notice');
    try {
      await saveChain;
      const [pack,saved]=await Promise.all([loadPack(a.id,key,options.mediaBase,signal),draftStore(stateKey(a.id)).catch(()=>null)]);
      const {cfg,files}=pack,draft=createDraft(cfg);
      if(saved) {
        for (const name of Object.keys(cfg.texts))if(typeof saved.texts?.[name]==='string')draft.texts[name]=saved.texts[name];
        draft.scale=within(Number(saved.scale)||1,.65,1.35);draft.audio=saved.audio!==false;
        for(const slot of Object.keys(a.slots))if(saved.media?.[slot] instanceof Blob){draft.media[slot]=saved.media[slot];draft.starts[slot]=Math.max(0,Number(saved.starts?.[slot])||0);}
      }
      const entries=Object.entries(files).filter(([n])=>/\.(?:mp4|png)$/.test(n));
      for(const [k,f] of Object.entries(draft.media))entries.push(['user-'+k,f]);
      const settled=await Promise.allSettled(entries.map(async ([n,f])=>{media[n]=await medium(f);}));
      if(gone || stamp!==version) {Object.values(media).forEach(dispose);return;}
      const fail=settled.find(r=>r.status==='rejected');if(fail)throw fail.reason;
      session={cfg,account:a,draft,media,pick:{scene:0,inset:0}};
      for(const m of Object.values(media))if(m.video)m.element.addEventListener('seeked',frame);
      el('screen').width=cfg.width;el('screen').height=cfg.height;
      el('scrub').max=cfg.videoSeconds;el('format').textContent=cfg.videoSeconds.toFixed(2)+' 秒　'+parseFloat(cfg.fps)+' fps';
      el('example').textContent='例　'+a.example;el('command').placeholder=a.example;
      slotControls(session);textControls(session);t=0;selected(false);
      show('access',false);show('editor',true);report('',false,'notice');
      el('controls').disabled=false;el('render').disabled=false;el('master').disabled=false;show('progress',false);show('cancel',false);
    } catch(e) {
      Object.values(media).forEach(dispose);
      if(!gone && stamp===version) {show('access',true);report(e.message,true,'notice');}
    }
  }
  async function run(master=false) {
    const s=session;if(!s || job)return;
    pause();clearResult();report(master?'元の再現版を準備中…':'MP4を作成中…');
    const active=job=new AbortController();el('controls').disabled=true;el('render').disabled=true;el('master').disabled=true;
    show('progress',true);show('cancel',true);el('progress').value=0;
    const progress=value=>{if(job===active)el('progress').value=value;};
    try {
      let file;
      if(master) file=await exactFile(s.cfg,key,options.mediaBase,active.signal,progress);
      else {
        const b=await import(options.encoderUrl||new URL('../vendor/mediabunny.min.mjs',import.meta.url).href);
        file=await renderMovie(b,s.cfg,s.draft,s.media,active.signal,progress);
      }
      if(gone || job!==active || s!==session || active.signal.aborted)return;
      result=file;resultUrl=URL.createObjectURL(file);
      el('download').href=resultUrl;el('download').download=file.name;el('download').textContent=master?'元の再現版を保存':'MP4を保存';
      el('movie').hidden=master;if(!master)el('movie').src=resultUrl;
      show('use',!master && Boolean(options.useFile));show('result',true);report(master?'元の再現版を保存できます。':'MP4ができました。');
    } catch(e) {if(s===session && !gone)report(active.signal.aborted?'作成を中止しました。':e.message,!active.signal.aborted);}
    finally {if(job===active){job=null;el('controls').disabled=false;el('render').disabled=false;el('master').disabled=false;show('progress',false);show('cancel',false);}}
  }
  el('activate').onclick=()=>{const value=linkKey(el('privateLink').value);if(!value){report('編集用リンクを貼り付けてください。',true,'notice');return;}key=value;rememberAccess(key);el('privateLink').value='';loading=initialize();};
  el('account').onchange=()=>{loading=initialize();};
  el('edited').onclick=()=>selected(false);el('original').onclick=()=>selected(true);
  el('play').onclick=()=>{if(!session)return;if(playing){pause();return;}if(t>=session.cfg.videoSeconds-.05)t=0;playing=true;el('play').textContent='一時停止';syncMedia(true,true);raf=requestAnimationFrame(followedFrame);};
  el('scrub').oninput=()=>{pause();t=Number(el('scrub').value);syncMedia(true,false);frame();};
  el('audio').onchange=()=>{session.draft.audio=el('audio').checked;edited();};
  el('scale').onchange=()=>{session.draft.scale=Number(el('scale').value);edited();};
  el('apply').onclick=()=>{try{const msg=applyCommand(el('command').value,session.draft,session.cfg);textControls(session);edited();report(msg);}catch(e){report(e.message,true);}};
  el('command').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();el('apply').click();}};
  el('cancel').onclick=()=>job?.abort();el('render').onclick=()=>run();el('master').onclick=()=>run(true);
  el('use').onclick=async()=>{const s=session,file=result;if(!file)return;el('use').disabled=true;try{await options.useFile(file);}catch(e){if(s===session)report(e.message,true);}finally{if(!gone)el('use').disabled=false;}};
  loading=initialize();
  return {pause,setFile:async file=>{const stamp=version;await loading;if(stamp===version && session)await replace(file,session.account.id==='amnano01'?'inset':'scene',session);},
    destroy:()=>{gone=true;version++;release();shell.remove();}};
}
