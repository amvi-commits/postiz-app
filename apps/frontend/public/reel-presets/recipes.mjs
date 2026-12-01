export const recipes = [
  {
    id: 'otonano._.asobi', title: '会話に合わせる字幕', layout: 'dialogue', seconds: 16.2,
    reel: 'DgU5OOVtrFn', sample: 'portrait', media: '会話している人物の縦動画',
    fields: [{key:'lines', label:'会話字幕', aliases:['会話字幕','字幕','セリフ'], value:'休みの日って、何してる？\n行ったことのないお店を探してる。\nじゃあ、次は一緒に行こう。'}]
  },
  {
    id: 'rinar_ina552', title: '手元のアップと短い一言', layout: 'closeup', seconds: 6.1,
    reel: 'DfpKuYcumW8', sample: 'detail', media: '手元や日用品を近くから撮った写真・動画',
    fields: [{key:'lines', label:'画面中央の一言', aliases:['中央の一言','一言','字幕'], value:'休みの日は、この一杯から。'}]
  },
  {
    id: 'amnano01', title: '横長の小窓と白帯見出し', layout: 'inset', seconds: 5.5,
    reel: 'DgBafUqz1BI', sample: 'portrait', media: '中央の小窓に入れる写真・動画。背景写真も指定できます。',
    fields: [{key:'title', label:'白帯の見出し', aliases:['白帯の見出し','見出し','白帯','一言','字幕'], value:'この瞬間、ちょっと好き'}]
  },
  {
    id: 'ayaya8462814', title: '自己紹介と質問カード', layout: 'question', seconds: 6.2,
    reel: 'DgZs_9-K-k8', sample: 'portrait', media: '人物が中央に写った縦の写真・動画',
    fields: [
      {key:'lead',label:'上の見出し',aliases:['上の見出し','見出し','タイトル'],value:'週末は、知らない街へ。'},
      {key:'intro',label:'自己紹介',aliases:['自己紹介','紹介文'],value:'喫茶店をめぐるのが好きです。'},
      {key:'label',label:'カードの見出し',aliases:['カードの見出し','質問ラベル'],value:'みんなに質問'},
      {key:'question',label:'質問',aliases:['質問','質問文'],value:'次はどこの街に行こう？'},
      {key:'ending',label:'最後の一言',aliases:['最後の一言','最後','締め','誘導'],value:'おすすめをコメントで教えてね。'}
    ]
  }
];

export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
export function initialDraft(recipe) {
  return {seconds:recipe.seconds, start:0, scale:1, audio:true,
    text:Object.fromEntries(recipe.fields.map(f=>[f.key,f.value]))};
}
export function restoreDraft(recipe, saved) {
  const draft=initialDraft(recipe);
  if (!saved || typeof saved !== 'object') return draft;
  for (const [key,min,max] of [['seconds',1,60],['scale',0.75,1.35],['start',0,86400]]) {
    if (Number.isFinite(saved[key])) draft[key]=clamp(saved[key],min,max);
  }
  if(typeof saved.audio==='boolean') draft.audio=saved.audio;
  for(const {key} of recipe.fields) if(typeof saved.text?.[key]==='string') draft.text[key]=saved.text[key].slice(0,1600);
  return draft;
}

// A timestamp is optional on every line. Explicit timestamps are relative to the exported clip.
export function makeCues(value,seconds) {
  const lines=value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if (!lines.length) return [];
  const stamped=lines.map(s=>s.match(/^\[(\d+(?:\.\d+)?)\]\s*(.+)$/));
  if (stamped.some(Boolean)) {
    if(stamped.some(x=>!x)) throw Error('時刻を指定するときは、各行を「[0] 字幕」の形式にしてください。');
    const cues=stamped.map(m=>({at:Number(m[1]), text:m[2]}));
    if(cues.some((v,i)=>v.at>=seconds || (i>0&&v.at<=cues[i-1].at))) throw Error('字幕の時刻は仕上がり尺より短く、行ごとに後の時刻にしてください。');
    return cues;
  }
  return lines.map((text,i)=>({at:i*seconds/lines.length,text}));
}
export function applyInstructions(recipe, original, input) {
  const draft=restoreDraft(recipe,original), changed=[], unknown=[];
  // Split only outside quotes so punctuation in replacement captions is preserved.
  const parts=input.match(/(?:「[^」]*」|『[^』]*』|"[^"]*"|[^、,;；。\n「『"])+/g)||[];
  for(const raw of parts) {
    const phrase=raw.trim().normalize('NFC'); if(!phrase) continue;
    const cmd=phrase.replace(/[０-９．]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0));
    let m=cmd.match(/^(?:開始(?:位置)?(?:を|は)?\s*)?(\d+(?:\.\d+)?)\s*秒(?:から|スタート|開始)$/);
    if(m && Number(m[1])<=86400){draft.start=Number(m[1]);changed.push('素材の開始位置');continue;}
    m=cmd.match(/^(?:(?:全体|尺|長さ)(?:を|は|=|＝)?\s*)?(\d+(?:\.\d+)?)\s*秒(?:に(?:して|する|変更)?|で(?:作成)?)?$/);
    if(m&&Number(m[1])>=1&&Number(m[1])<=60){draft.seconds=Number(m[1]);changed.push('尺');continue;}
    m=cmd.match(/^(?:(?:字幕|文字)(?:を|は)?)?(大きめ|大きく|小さめ|小さく|標準|普通)(?:にして|に)?$/);
    if(m){draft.scale=/大/.test(m[1])?1.22:/小/.test(m[1])?.84:1;changed.push('文字サイズ');continue;}
    if(/^(?:無音(?:にして|で)?|ミュート|(?:元音声|音声|音)(?:を|は)?(?:なし|オフ|消して))$/.test(cmd)){
      draft.audio=false;changed.push('元音声');continue;
    }
    if(/^(?:元音声|音声|音)(?:を|は)?(?:あり|オン|残す|残して)$/.test(cmd)){
      draft.audio=true;changed.push('元音声');continue;
    }
    m=phrase.match(/^(.+?)(?:を|は|=|＝|：|:)\s*[「『"]([\s\S]*?)[」』"](?:に(?:して|する|変更|差し替え)?|へ(?:変更)?)?$/);
    if(m) {
      const key=m[1].trim(), value=m[2];
      const f=recipe.fields.find(f=>f.aliases.includes(key));
      if(f){draft.text[f.key]=value;changed.push(f.label);continue;}
      if(key==='最後'||key==='締め'||key==='冒頭'||/^字幕[0-9０-９]+$/.test(key)){
        if(Object.hasOwn(draft.text,'lines')){
          const rows=draft.text.lines.split('\n');
          const index=key==='冒頭'?0:/^字幕/.test(key)?Number(key.slice(2).normalize('NFKC'))-1:rows.length-1;
          if(index>=0&&index<rows.length){
            const prefix=rows[index].match(/^\[\d+(?:\.\d+)?\]\s*/)?.[0]||'';
            rows[index]=prefix+value;draft.text.lines=rows.join('\n');changed.push(key);continue;
          }
        }
      }
    }
    unknown.push(phrase);
  }
  return {draft,changed:[...new Set(changed)],unknown};
}
