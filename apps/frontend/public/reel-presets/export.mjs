import {paintFrame} from './draw.mjs';
const FPS=30;
export async function makeMP4({b,recipe,draft,source,backdrop,seconds,cues,signal,onProgress}){
  if(!globalThis.VideoEncoder) throw Error('このブラウザはMP4の書き出しに対応していません。最新版のChromeまたはSafariで開いてください。');
  const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1920;
  const ctx=canvas.getContext('2d',{alpha:false});
  const output=new b.Output({format:new b.Mp4OutputFormat({fastStart:'in-memory'}),target:new b.BufferTarget()});
  let input,conversion;
  const cancel=()=>{if(conversion)void conversion.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  try {
    signal.throwIfAborted();
    if(source.kind==='video'){
      input=new b.Input({formats:b.ALL_FORMATS,source:new b.BlobSource(source.file)});
      const track=await input.getPrimaryVideoTrack();
      if(!track)throw Error('映像トラックを読み取れません。');
      const start=draft.start, end=start+seconds;
      conversion=await b.Conversion.init({input,output,tracks:'primary',trim:{start,end},
        audio:draft.audio?{}:{discard:true},
        video:{codec:'avc',bitrate:5_000_000,frameRate:FPS,allowTransformationMetadata:false,
          processedWidth:canvas.width,processedHeight:canvas.height,
          process(sample){paintFrame(ctx,recipe,draft,sample,backdrop,sample.timestamp,cues);return canvas;}
        }});
      if(!conversion.isValid || conversion.discardedTracks.some(t=>t.reason!=='discarded_by_user')){
        throw Error('この端末では指定の映像・音声を保持したMP4を書き出せません。素材の形式を確認するか、ChromeまたはSafariでお試しください。');
      }
      signal.throwIfAborted();conversion.onProgress=onProgress;await conversion.execute();
    }else{
      const video=new b.CanvasSource(canvas,{codec:'avc',bitrate:5_000_000});
      output.addVideoTrack(video,{frameRate:FPS});await output.start();
      const frames=Math.ceil(seconds*FPS-1e-7);
      for(let i=0;i<frames;i++){
        signal.throwIfAborted();const t=i/FPS;
        paintFrame(ctx,recipe,draft,source.element,backdrop,t,cues);
        await video.add(t,Math.min(1/FPS,seconds-t));
        if(i%4===0){onProgress(i/frames);await new Promise(resolve=>setTimeout(resolve,0));}
      }
      video.close();await output.finalize();
    }
    signal.throwIfAborted();
    const buffer=output.target.buffer;
    if(!buffer?.byteLength)throw Error('動画を作成できませんでした。');
    return new File([buffer],'reel-'+recipe.id+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.mp4',{type:'video/mp4'});
  }finally{
    signal.removeEventListener('abort',cancel);
    if(output.state==='started')await output.cancel().catch(()=>{});
    input?.dispose();
  }
}
