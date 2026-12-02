import {labels} from './reference-media.mjs';
export function createDraft(cfg) {
  return {texts:{...cfg.texts}, scale:1, audio:true, starts:{scene:0,inset:0}, media:{}};
}
export function applyCommand(value, draft, cfg) {
  const primary=Object.keys(cfg.texts).at(-1);
  const aliases={'字幕':'caption','見出し':'headline','上段':'header','カード上段':'header','ヘッダー':'header','質問':'question','質問文':'question','本文':primary,'文字':primary};
  const text=value.trim().match(/^(字幕|見出し|カード上段|上段|ヘッダー|質問文?|本文|文字)(?:を|は|[：:])?\s*[「『]([\s\S]*)[」』]\s*(?:に(?:する|して|変更|替えて|変えて|差し替え)?|へ(?:変更)?|と表示)?[。！!]?$/);
  if (text) {
    const slot=aliases[text[1]];
    if (!(slot in cfg.texts)) throw Error('この型に指定の文章欄がありません。');
    draft.texts[slot]=text[2].replace(/\\n/g,'\n').slice(0,300);
    return labels[slot]+'を更新しました。';
  }
  if (/^(?:文字|字幕|テキスト)(?:サイズ)?を?(少し|少々|ちょっと)?(大きく|大きめ|小さく|小さめ|標準に)(?:して|する|戻して)?[。！!]?$/.test(value.trim())) {
    draft.scale=/標準/.test(value)?1:Math.max(.65,Math.min(1.35,Math.round((draft.scale+(/大き/.test(value)?.1:-.1))*100)/100));
    return '文字サイズを'+Math.round(draft.scale*100)+'%にしました。';
  }
  if (/^(無音(?:にして|にする)?|ミュート(?:にして)?|音(?:声)?を消して)$/.test(value.trim())) {draft.audio=false;return '音声をオフにしました。';}
  if (/^(元の)?音(?:声)?を(?:戻して|戻す|つけて|オンにして)$/.test(value.trim())) {draft.audio=true;return '見本の音声をオンにしました。';}
  throw Error('例と同じ形式で指定してください。文章は「 」で囲めます。');
}
export function resources(cfg, draft, original=false) {
  if (original) return ['preview.mp4'];
  const changedMedia=!!(draft.media.scene || draft.media.inset);
  const window=cfg.account==='amnano01';
  const names=new Set();
  if (!changedMedia) names.add('preview.mp4');
  else {
    names.add(draft.media.scene?'user-scene':'scene.mp4');
    if (window) names.add(draft.media.inset?'user-inset':'window.mp4');
    if (cfg.account==='sakina97614') names.add('card.png');
  }
  for (const [slot,text] of Object.entries(cfg.texts)) {
    const changed=draft.texts[slot]!==text || draft.scale!==1;
    if (changed && !changedMedia) names.add(slot+'-clean.mp4');
    if (!changed && changedMedia) names.add(slot+'.png');
  }
  return [...names];
}
function cover(ctx, img, [x,y,X,Y]) {
  const iw=img.videoWidth||img.naturalWidth||img.width, ih=img.videoHeight||img.naturalHeight||img.height;
  if (!iw || !ih) return;
  const w=X-x,h=Y-y,scale=Math.max(w/iw,h/ih),sw=w/scale,sh=h/scale;
  ctx.drawImage(img,(iw-sw)/2,(ih-sh)/2,sw,sh,x,y,w,h);
}
function drawText(ctx, slot, value, scale) {
  if (!value) return;
  const [x,y,X,Y]=slot.textBox, w=X-x,h=Y-y;
  const padding=slot.stroke||0;
  let size=Math.round(slot.fontSize*scale),rows=[],lineHeight;
  const maxW=w-2*padding;
  do {
    ctx.font='700 '+size+'px "Hiragino Kaku Gothic ProN","Yu Gothic","Noto Sans CJK JP","Noto Sans JP",Meiryo,sans-serif';
    rows=[];
    for (const paragraph of value.split('\n')) {
      let line='';
      for (const glyph of Array.from(paragraph)) {
        if (line && ctx.measureText(line+glyph).width>maxW) {rows.push(line);line='';}
        line+=glyph;
      }
      rows.push(line);
    }
    lineHeight=size*1.10+padding*.55;
    if (rows.length*lineHeight <= h || size<=6) break;
    size--;
  } while (true);
  ctx.save();
  ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
  ctx.fillStyle=slot.ink;ctx.strokeStyle='#121212';ctx.lineWidth=2*padding;
  const mid=(y+Y)/2;
  rows.forEach((line,i)=>{
    const baseline=mid+(i-(rows.length-1)/2)*lineHeight;
    if (padding) ctx.strokeText(line,(x+X)/2,baseline,maxW);
    ctx.fillText(line,(x+X)/2,baseline,maxW);
  });
  ctx.restore();
}
export function paint(ctx,cfg,draft,frames,t,original=false) {
  const rect=[0,0,cfg.width,cfg.height];
  const index=Math.min(cfg.frames-1,Math.max(0,Math.floor(t*parseFloat(cfg.fps)+.00001)));
  const opacity=cfg.overlayOpacity?.[index]??1;
  const changedMedia=!original && !!(draft.media.scene || draft.media.inset);
  const layer=name=>cfg.layers.find(item=>item.name===name);
  const put=(key,r)=>{if(frames[key])ctx.drawImage(frames[key],r[0],r[1],r[2]-r[0],r[3]-r[1]);};
  ctx.save();
  ctx.globalAlpha=1;
  if (!changedMedia) put('preview.mp4',rect);
  else {
    cover(ctx,frames[draft.media.scene?'user-scene':'scene.mp4'],rect);
    if (layer('inset')) {
      ctx.globalAlpha=opacity;
      cover(ctx,frames[draft.media.inset?'user-inset':'window.mp4'],layer('inset').contentRect);
      const [x,y,X,Y]=layer('band').contentRect;
      ctx.fillStyle='#fff';ctx.fillRect(x,y,X-x,Y-y);
    }
    if (layer('card')) put('card.png',layer('card').rect);
  }
  if (!original) {
    for (const [name,sourceText] of Object.entries(cfg.texts)) {
      const item=layer(name),changed=draft.texts[name]!==sourceText || draft.scale!==1;
      ctx.globalAlpha=1;
      if (changed && !changedMedia) put(name+'-clean.mp4',item.rect);
      ctx.globalAlpha=item.fade?opacity:1;
      if (changed) drawText(ctx,item,draft.texts[name],draft.scale);
      else if (changedMedia) put(name+'.png',item.rect);
    }
  }
  ctx.restore();
}
