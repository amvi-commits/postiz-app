import {paint,resources} from './reference-draw.mjs';
export async function renderMovie(b, cfg, draft, media, signal, onProgress) {
  const resultName=cfg.account+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.mp4';
  const keys=resources(cfg,draft);
  if (keys.length===1 && keys[0]==='preview.mp4' && draft.audio) {
    return new File([media['preview.mp4'].file],resultName,{type:'video/mp4'});
  }
  if (!globalThis.VideoEncoder) throw Error('MP4書き出しには、最新版のChrome・Edge・Safariを使用してください。');
  const canvas=document.createElement('canvas');
  canvas.width=cfg.width; canvas.height=cfg.height;
  const ctx=canvas.getContext('2d',{alpha:false});
  const fps=parseFloat(cfg.fps), step=1/fps;
  const output=new b.Output({format:new b.Mp4OutputFormat({fastStart:'in-memory'}),target:new b.BufferTarget()});
  const video=new b.CanvasSource(canvas,{codec:'avc',bitrate:5500000});
  output.addVideoTrack(video,{frameRate:fps});
  const inputs=[], iterators=[], frames={};
  let audioJob;
  const open=file=>{
    const input=new b.Input({source:new b.BlobSource(file),formats:b.ALL_FORMATS});
    inputs.push(input);return input;
  };
  try {
    for (const key of keys) {
      const m=media[key];
      if (!m.video) {frames[key]=m.element;continue;}
      const track=await open(m.file).getPrimaryVideoTrack();
      if (!track || !await track.canDecode()) throw Error('素材の映像を復号できません。再生可能なMP4を指定してください。');
      const first=await track.getFirstTimestamp();
      const start=key.startsWith('user-')?(draft.starts[key.slice(5)]||0):0;
      const times=Array.from({length:cfg.frames},(_,i)=>Math.max(0,first)+start+i/fps+.00002);
      const iter=new b.CanvasSink(track,{poolSize:2}).canvasesAtTimestamps(times);
      iterators.push([key,iter]);
    }
    let audioTrack,audio;
    if (draft.audio) {
      audioTrack=await open(media['preview.mp4'].file).getPrimaryAudioTrack();
      if (!audioTrack || !await audioTrack.getCodec()) throw Error('見本の音声を読み取れません。');
      audio=new b.EncodedAudioPacketSource(await audioTrack.getCodec());
      output.addAudioTrack(audio);
    }
    signal.throwIfAborted();
    await output.start();
    if (audio) {
      // Run audio and video concurrently so interleaved muxer backpressure can drain.
      audioJob=(async()=>{
        const config=await audioTrack.getDecoderConfig();
        for await (const packet of new b.EncodedPacketSink(audioTrack).packets()) {
          signal.throwIfAborted();await audio.add(packet,{decoderConfig:config});
        }
        audio.close();
      })();
      audioJob.catch(()=>{});
    }
    for (let i=0;i<cfg.frames;i++) {
      signal.throwIfAborted();
      for (const [key,it] of iterators) {
        const {value}=await it.next();
        if (value?.canvas) frames[key]=value.canvas;
        if (!frames[key]) throw Error('素材に表示できるフレームがありません。開始位置を確認してください。');
      }
      paint(ctx,cfg,draft,frames,i/fps);
      await video.add(i/fps,step);
      if (i%4===0) {onProgress((i+1)/cfg.frames);await new Promise(resolve=>setTimeout(resolve,0));}
    }
    video.close();if(audioJob)await audioJob;
    await output.finalize();signal.throwIfAborted();
    return new File([output.target.buffer],resultName,{type:'video/mp4'});
  } finally {
    if (output.state==='started') await output.cancel().catch(()=>{});
    for (const [,iterator] of iterators) await iterator.return().catch(()=>{});
    for (const input of inputs) input.dispose();
  }
}
