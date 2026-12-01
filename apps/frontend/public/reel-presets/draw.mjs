const WIDTH=1080, HEIGHT=1920;
const jp='"Hiragino Sans","Yu Gothic","Meiryo","Noto Sans CJK JP",sans-serif';
function paintMedia(ctx, media, box, fit='cover') {
  if (!media) return;
  const w=media.displayWidth || media.videoWidth || media.naturalWidth;
  const h=media.displayHeight || media.videoHeight || media.naturalHeight;
  if (!(w>0 && h>0)) return;
  const [x,y,bw,bh]=box, scale=(fit==='contain'?Math.min:Math.max)(bw/w,bh/h);
  const dw=w*scale, dh=h*scale;
  ctx.save();ctx.beginPath();ctx.rect(x,y,bw,bh);ctx.clip();
  const dx=x+(bw-dw)/2, dy=y+(bh-dh)/2;
  if (typeof media.draw==='function') media.draw(ctx,dx,dy,dw,dh);
  else ctx.drawImage(media,dx,dy,dw,dh);
  ctx.restore();
}
function linesFor(ctx, text, width) {
  const lines=[];
  for(const paragraph of String(text||'').split('\n')){
    let line='';
    for(const ch of Array.from(paragraph)){
      if(line && ctx.measureText(line+ch).width>width){lines.push(line);line='';}
      line+=ch;
    }
    lines.push(line);
  }
  return lines;
}
function caption(ctx, text, opts) {
  if(!text.trim())return;
  const {y,width,maxHeight,weight=750,color='#fff',outline='#191717',edge=5,box,scale=1}=opts;
  let size=opts.size*scale,lines,leading;
  do {
    ctx.font=weight+' '+size+'px '+jp;
    lines=linesFor(ctx,text,width);leading=size*1.22;
    if(lines.length*leading<=maxHeight || size<=12)break;
    size=Math.max(12,size-2);
  }while(true);
  const total=leading*lines.length;
  const top=y-total/2;
  if(box){
    ctx.fillStyle=box; const measured=Math.min(width,Math.max(...lines.map(l=>ctx.measureText(l).width)));
    ctx.fillRect((WIDTH-measured)/2-24,top-9,measured+48,total+18);
  }
  ctx.textBaseline='middle';ctx.textAlign='center';ctx.lineJoin='round';
  for(let i=0;i<lines.length;i++){
    const ly=top+leading*(i+.5);
    if(outline){ctx.strokeStyle=outline;ctx.lineWidth=edge*size/50;ctx.strokeText(lines[i],WIDTH/2,ly);}
    ctx.fillStyle=color;ctx.fillText(lines[i],WIDTH/2,ly);
  }
}
function cardShape(ctx, x,y,w,h,r,fill){
  ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill();
}
export function paintFrame(ctx, recipe, draft, primary, backdrop, time, cues) {
  ctx.save();ctx.setTransform(ctx.canvas.width/WIDTH,0,0,ctx.canvas.height/HEIGHT,0,0);
  ctx.fillStyle='#17201e';ctx.fillRect(0,0,WIDTH,HEIGHT);
  const scale=draft.scale, text=draft.text;
  if(recipe.layout==='inset'){
    paintMedia(ctx,backdrop || primary,[0,0,WIDTH,HEIGHT]);
    const top=720,h=585;ctx.fillStyle='#101312';ctx.fillRect(18,top,1044,h);
    paintMedia(ctx,primary,[18,top,1044,h]);
    caption(ctx,text.title,{y:top-15,width:920,size:61,weight:850,maxHeight:190,scale,color:'#151515',outline:null,box:'#fff'});
  }else{
    paintMedia(ctx,primary,[0,0,WIDTH,HEIGHT]);
    if(recipe.layout==='question'){
      caption(ctx,text.lead,{y:350,width:962,size:56,weight:850,maxHeight:220,color:'#fff2fa',outline:'#c1437c',edge:10,scale});
      caption(ctx,text.intro,{y:805,width:938,size:48,maxHeight:270,scale,edge:6});
      if(text.label.trim()||text.question.trim()){
        const x=110,y=1010,w=860,h=354;
        cardShape(ctx,x,y,w,h,28,'#fff');
        if(text.label.trim()){
          ctx.save();ctx.beginPath();ctx.roundRect(x,y,w,h,28);ctx.clip();
          ctx.fillStyle='#222';ctx.fillRect(x,y,w,82);ctx.restore();
          caption(ctx,text.label,{y:y+42,width:790,size:40,maxHeight:58,outline:null,scale});
        }
        caption(ctx,text.question,{y:y+(text.label.trim()?211:177),width:790,size:75,maxHeight:236,color:'#111',outline:null,weight:900,scale});
      }
      caption(ctx,text.ending,{y:1538,width:922,size:52,maxHeight:216,scale});
    }else{
      const cue=cues.filter(item=>item.at<=time+1e-6).at(-1);
      const close=recipe.layout==='closeup';
      if(cue) caption(ctx,cue.text,{y:close?1075:1080,width:940,size:close?67:56,
        weight:close?850:700,maxHeight:close?370:285,edge:close?10:7,scale});
    }
  }
  ctx.restore();
}
