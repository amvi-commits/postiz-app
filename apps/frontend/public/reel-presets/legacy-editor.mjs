import {recipes,initialDraft,restoreDraft,makeCues,applyInstructions,clamp} from './recipes.mjs';
import {paintFrame} from './draw.mjs';
import {makeMP4} from './export.mjs';
const asset=path=>new URL(path,import.meta.url).href;
const number=value=>Number.isFinite(value)?value.toFixed(1):'0.0';
function readSaved(key){try{return JSON.parse(localStorage.getItem(key));}catch{return null;}}
function readImage(url){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('画像を読み込めません。JPEGまたはPNGをお試しください。'));img.src=url;});}
async function openFile(file, background=false){
  const url=URL.createObjectURL(file);
  try{
    if(file.type.startsWith('image/')||/\.(jpe?g|png|webp|avif|gif)$/i.test(file.name))return {kind:'image',element:await readImage(url),file,url};
    if(background)throw Error('背景には写真を選択してください。');
    const video=document.createElement('video');video.playsInline=true;video.preload='auto';
    await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=()=>reject(Error('動画を開けません。MP4または端末で再生できる動画を選択してください。'));video.src=url;});
    if(!Number.isFinite(video.duration)||video.duration<=0)throw Error('動画の長さを取得できませんでした。');
    return {kind:'video',element:video,file,url};
  }catch(e){URL.revokeObjectURL(url);throw e;}
}
function disposeMedium(item){if(item?.kind==='video'){item.element.pause();item.element.removeAttribute('src');item.element.load();}if(item?.url)URL.revokeObjectURL(item.url);}

export function mountReelEditor(host, options={}){
  const shell=document.createElement('div');host.replaceChildren(shell);const root=shell.attachShadow({mode:'open'});
  root.innerHTML=`<link rel="stylesheet" href="${asset('editor.css')}">
    <div class="bar"><h2>アカウント別リール</h2><a id="reference" target="_blank" rel="noopener noreferrer">参考リールを開く</a></div>
    <div class="workspace"><div class="panel"><fieldset id="controls" class="controls">
      <div class="section"><label>参考アカウント<select id="account"></select></label><p class="description" id="description"></p></div>
      <div class="section"><h3>素材</h3><p class="hint" id="media-hint"></p><div class="actions">
      <label class="pick">写真・動画を選ぶ<input id="primary" type="file" accept="image/*,video/*"></label>
      <button id="existing" type="button" hidden></button></div><p id="name" class="filename"></p>
      <div id="background" hidden><div class="actions"><label class="pick">背景写真を選ぶ<input id="back" type="file" accept="image/*"></label><button id="reset-back" type="button" hidden>見本の背景に戻す</button></div><p id="back-name" class="filename"></p></div></div>
      <div class="section"><h3>画面に出す文章</h3><p id="cue-help" class="hint" hidden>1行ずつ順番に切り替わります。「[0] 最初の字幕」「[2.5] 次の字幕」のように、各行の頭に秒数も指定できます。</p><div id="fields" class="fields"></div></div>
      <div><div class="row"><label>仕上がり尺（秒）<input type="number" id="seconds" min="1" max="60" step=".1"></label>
      <label id="start-box">素材の開始（秒）<input type="number" id="start" min="0" max="86400" step=".1"></label>
      <label>文字サイズ<select id="scale"><option value=".84">小さめ</option><option value="1">標準</option><option value="1.22">大きめ</option></select></label></div>
      <label id="audio-box" class="check"><input id="audio" type="checkbox">元動画の音声を使う</label></div>
      <div class="directions"><label>短い指示<textarea id="command" rows="2"></textarea></label><p id="example" class="examples"></p><div class="actions"><button id="apply" type="button">指示を反映</button></div><p id="change" class="status" role="status"></p></div>
    </fieldset></div>
    <div class="panel preview"><h3>仕上がりプレビュー</h3><canvas id="canvas" class="screen" width="405" height="720" aria-label="リールのプレビュー"></canvas>
    <div class="play"><button type="button" id="play">再生</button><input id="scrub" aria-label="リールの再生位置" type="range" min="0" step=".01" value="0"></div><p id="time" class="time"></p>
    <div class="outputs"><button id="render" type="button" class="primary">MP4を作成</button><button id="cancel" type="button" hidden>作成を中止</button><progress id="progress" value="0" max="1" hidden></progress>
    <p id="status" class="status" role="status"></p><div id="result" hidden><video class="result-video" id="movie" playsinline controls preload="metadata"></video><div class="result-actions"><a class="download" id="save">MP4を保存</a><button id="use" type="button" hidden>投稿画面で使う</button></div></div></div></div></div>`;
  const el=id=>root.getElementById(id), ctx=el('canvas').getContext('2d',{alpha:false});
  const storageKey=id=>'account-reels.v1.'+(options.scope||'onetap')+'.'+id;
  const sessions=new Map(recipes.map(recipe=>[recipe.id,{recipe,draft:restoreDraft(recipe,readSaved(storageKey(recipe.id))),time:0,slots:{},seq:{primary:0,back:0},pending:{},result:null}]));
  let session=sessions.get(recipes[0].id), images={},playing=false,frame=0,anchor=0,job=null,disposed=false,sending=false;
  const show=(id,visible)=>{el(id).hidden=!visible;};
  const report=(message='',error=false,id='status')=>{el(id).textContent=message;el(id).classList.toggle('error',error);};
  const primary=(s=session)=>s.slots.primary||{kind:'image',element:images[s.recipe.sample]};
  const background=(s=session)=>s.slots.back?.element||images.street;
  function duration(s=session){
    const src=primary(s);if(!Number.isFinite(s.draft.seconds)||(src.kind==='video'&&!Number.isFinite(s.draft.start)))return 0;
    return src.kind==='video'?Math.max(0,Math.min(s.draft.seconds,src.element.duration-s.draft.start)):s.draft.seconds;
  }
  function clearResult(s){
    if(s.result){URL.revokeObjectURL(s.result.url);s.result=null;}
    if(s===session){el('movie').pause();el('movie').removeAttribute('src');el('movie').load();show('result',false);}
  }
  function stop(){
    playing=false;cancelAnimationFrame(frame);const src=primary();if(src.kind==='video')src.element.pause();el('play').textContent='再生';
  }
  function stateError(){
    if(!Number.isFinite(session.draft.seconds)||session.draft.seconds<1||session.draft.seconds>60)return '仕上がり尺は1〜60秒で入力してください。';
    if(primary().kind==='video'&&(!(session.draft.start>=0)||duration()<=0))return '開始位置は元動画の長さより短い秒数を指定してください。';
    try{makeCues(session.draft.text.lines||'',duration());}catch(e){return e.message;}
    return '';
  }
  function draw(){
    if(disposed)return;const src=primary(),len=duration();let cues=[];
    try{cues=makeCues(session.draft.text.lines||'',len);}catch{}
    paintFrame(ctx,session.recipe,session.draft,src.element,background(),session.time,cues);
    el('scrub').max=String(len||0);el('scrub').value=String(session.time);
    el('time').textContent=number(session.time)+' / '+number(len)+' 秒　·　9:16';
  }
  function syncControls(){
    const src=primary(), invalid=stateError(),pending=Object.values(session.pending).some(Boolean);
    el('controls').disabled=Boolean(job||sending);el('render').disabled=Boolean(job||sending||pending||!src.element||invalid);
    el('play').disabled=el('scrub').disabled=Boolean(job||sending||pending||!src.element||invalid);
    el('use').disabled=sending;show('progress',Boolean(job));show('cancel',Boolean(job));
    show('audio-box',src.kind==='video');show('start-box',src.kind==='video');show('background',session.recipe.layout==='inset');
    if(invalid)report(invalid,true);
    else if(src.kind==='video' && lenShort())report('素材の残り時間に合わせて '+number(duration())+' 秒で作成します。');
    function lenShort(){return duration()+.03<session.draft.seconds;}
  }
  function seek(t){
    session.time=clamp(Number(t)||0,0,duration());const src=primary();
    if(src.kind==='video'&&Number.isFinite(session.draft.start)){const vid=src.element;vid.onseeked=()=>{if(primary().element===vid)draw();};vid.currentTime=clamp(session.draft.start+session.time,0,Math.max(0,vid.duration-.001));}
    draw();
  }
  function edited(){
    stop();clearResult(session);report();try{localStorage.setItem(storageKey(session.recipe.id),JSON.stringify(session.draft));}catch{}
    syncControls();if(!stateError())seek(Math.min(session.time,duration()));else draw();
  }
  function hydrate(){
    const {recipe,draft}=session, src=primary();el('account').value=recipe.id;
    el('description').textContent=recipe.title+'　·　参考の尺 '+number(recipe.seconds)+'秒';
    el('media-hint').textContent=recipe.media;el('reference').href='https://www.instagram.com/'+recipe.id+'/reel/'+recipe.reel+'/';
    el('name').textContent=src.file?.name||'見本の写真を使用中';el('back-name').textContent=session.slots.back?.file.name||'見本の街並みを使用中';
    show('reset-back',Boolean(session.slots.back));show('cue-help',Object.hasOwn(draft.text,'lines'));
    el('fields').replaceChildren();
    for(const f of recipe.fields){const label=document.createElement('label');label.textContent=f.label;const input=document.createElement('textarea');
      input.rows=f.key==='lines'?3:1;input.maxLength=1600;input.value=draft.text[f.key];input.dataset.key=f.key;
      input.oninput=()=>{draft.text[f.key]=input.value;edited();};label.append(input);el('fields').append(label);}
    el('seconds').value=draft.seconds;el('start').value=draft.start;el('scale').selectedIndex=draft.scale<.95?0:draft.scale>1.08?2:1;el('audio').checked=draft.audio;
    const ex=recipe.layout==='question'?'6秒、質問を「次はどこに行こう？」に変更':recipe.layout==='inset'?'7秒、見出しを「散歩の帰り道」に変更':'8秒、字幕大きめ、最後は「また明日」';
    el('command').placeholder=ex;el('example').textContent='例　'+ex;el('command').value=session.command||'';
    el('existing').textContent=options.pickLabel||'既存Mediaから選ぶ';show('existing',Boolean(options.pickMedia));show('use',Boolean(options.useFile));
    show('result',Boolean(session.result));el('movie').pause();if(session.result){el('movie').src=session.result.url;el('save').href=session.result.url;el('save').download=session.result.file.name;}else{el('movie').removeAttribute('src');el('movie').load();}
    syncControls();seek(session.time);
  }
  async function setFile(file,slot='primary',target=session){
    if(!file||disposed||job||sending)return;
    const n=++target.seq[slot];target.pending[slot]=true;if(target===session){stop();syncControls();report('素材を読み込み中…');}
    try{const medium=await openFile(file,slot==='back');
      if(disposed||target.seq[slot]!==n){disposeMedium(medium);return;}
      disposeMedium(target.slots[slot]);target.slots[slot]=medium;target.time=0;
      if(slot==='primary')target.draft.start=0;clearResult(target);
      if(target===session){hydrate();report();}
    }catch(error){if(!disposed&&target===session&&target.seq[slot]===n)report(error.message,true);}
    finally{if(!disposed&&n===target.seq[slot]){target.pending[slot]=false;if(target===session)syncControls();}}
  }
  for(const recipe of recipes)el('account').add(new Option('@'+recipe.id+'　｜　'+recipe.title,recipe.id));
  el('account').onchange=()=>{stop();el('movie').pause();session=sessions.get(el('account').value);report();report('',false,'change');hydrate();};
  for(const [id,slot] of [['primary','primary'],['back','back']])el(id).onchange=e=>{const file=e.target.files[0];e.target.value='';void setFile(file,slot);};
  el('existing').onclick=()=>{const target=session;options.pickMedia(file=>setFile(file,'primary',target),message=>{if(!disposed&&target===session)report(message,true);});};
  el('reset-back').onclick=()=>{++session.seq.back;session.pending.back=false;disposeMedium(session.slots.back);delete session.slots.back;edited();hydrate();};
  for(const key of ['seconds','start','scale','audio'])el(key).onchange=()=>{session.draft[key]=key==='audio'?el(key).checked:el(key).value===''?NaN:Number(el(key).value);edited();};
  el('command').oninput=()=>{session.command=el('command').value;};
  el('apply').onclick=()=>{const {draft,changed,unknown}=applyInstructions(session.recipe,session.draft,el('command').value);
    if(changed.length){session.draft=draft;edited();hydrate();}
    report([changed.length?'反映　'+changed.join('・'):'',unknown.length?'未対応の指示　'+unknown.join('、'):'',!changed.length&&!unknown.length?'指示を入力してください。':''].filter(Boolean).join(' ／ '),!!unknown.length,'change');
  };
  el('scrub').oninput=()=>{stop();seek(el('scrub').value);};
  el('play').onclick=async()=>{
    if(playing){stop();return;}if(session.time>=duration()-.025)seek(0);
    const src=primary(),target=session;playing=true;el('play').textContent='一時停止';anchor=performance.now()-session.time*1000;
    try{if(src.kind==='video'){src.element.muted=!session.draft.audio;await src.element.play();}
      const tick=()=>{if(!playing||target!==session||disposed)return;
        session.time=clamp(src.kind==='video'?src.element.currentTime-session.draft.start:(performance.now()-anchor)/1000,0,duration());
        draw();if(session.time>=duration()-.012||src.element?.ended){stop();return;}frame=requestAnimationFrame(tick);};tick();
    }catch(error){stop();report(error.message,true);}
  };
  el('render').onclick=async()=>{
    if(job||sending||stateError()||!primary().element)return;stop();clearResult(session);
    const control=new AbortController();job=control;const target=session;syncControls();el('progress').value=0;report('MP4を作成中です。');
    try{const b=await import(options.encoderUrl||asset('../vendor/mediabunny.min.mjs'));const seconds=duration();
      const file=await makeMP4({b,recipe:session.recipe,draft:session.draft,source:primary(),backdrop:background(),seconds,
        cues:makeCues(session.draft.text.lines||'',seconds),signal:control.signal,onProgress:p=>{if(!disposed)el('progress').value=p;}});
      if(disposed||control.signal.aborted)return;
      const url=URL.createObjectURL(file);target.result={file,url};hydrate();report('MP4ができました。');
    }catch(error){if(!disposed)report(control.signal.aborted?'作成を中止しました。':error.message||'書き出しに失敗しました。',!control.signal.aborted);}
    finally{job=null;if(!disposed)syncControls();}
  };
  el('cancel').onclick=()=>job?.abort();
  el('save').onclick=async e=>{const f=session.result?.file;if(!f)return;
    if(navigator.canShare?.({files:[f]})){e.preventDefault();try{await navigator.share({files:[f]});}catch(err){if(err.name!=='AbortError'){const a=document.createElement('a');a.href=session.result.url;a.download=f.name;a.click();}}}
  };
  el('use').onclick=async()=>{const item=session.result;if(!item||sending||job)return;sending=true;syncControls();
    try{await options.useFile(item.file);if(!disposed)report('投稿画面に引き継ぎました。');}
    catch(error){if(!disposed)report(error.message||'投稿画面への取り込みに失敗しました。',true);}
    finally{sending=false;if(!disposed)syncControls();}
  };
  hydrate();
  Promise.all(['portrait','detail','street'].map(async name=>[name,await readImage(asset('sample/'+name+'.jpg'))])).then(pairs=>{
    if(disposed)return;images=Object.fromEntries(pairs);syncControls();draw();
  }).catch(()=>{if(!disposed)report('見本画像を読み込めませんでした。端末の素材を選択できます。',true);});
  return {
    setFile:file=>setFile(file), pause:stop,
    destroy(){disposed=true;stop();job?.abort();for(const s of sessions.values()){for(const medium of Object.values(s.slots))disposeMedium(medium);if(s.result)URL.revokeObjectURL(s.result.url);}el('movie').pause();shell.remove();}
  };
}
