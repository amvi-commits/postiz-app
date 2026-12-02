export const accounts = [
  {id: 'rinar_ina552', name: '縦画と2行字幕', slots: {scene: '縦画の写真・動画'}, example: '字幕を「今日はオフです」に変更'},
  {id: 'amnano01', name: '横長の小窓と白い見出し', slots: {scene: '縦の背景', inset: '中央の横長素材'}, example: '見出しを「この瞬間が好き」に変更'},
  {id: 'sakina97614', name: '人物動画と質問カード', slots: {scene: '人物の写真・動画'}, example: '質問を「休日は何してる？」に変更'},
];
export const labels = {caption: '中央の字幕', headline: '白帯の見出し', header: 'カード上段', question: '質問文'};
const mediaHost = 'https://sns-onetap-pwa.pages.dev/video/reels/media/v2/';
const valid = key => /^[A-Za-z0-9_-]{43}$/.test(key || '');
export function linkKey(value) {
  const fragment = String(value).split('#').pop();
  const key = new URLSearchParams(fragment).get('reels') || fragment;
  return valid(key) ? key : '';
}
const activeKey = 'reference-reels.access.v2';
export function readAccess() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const key = linkKey(location.hash);
  if (key) {
    hash.delete('reels');
    const url = new URL(location.href);
    url.hash = hash.toString();
    history.replaceState(history.state, '', url);
    rememberAccess(key);
    return key;
  }
  try { return localStorage.getItem(activeKey) || ''; } catch { return ''; }
}
export function rememberAccess(key) { try { localStorage.setItem(activeKey, key); } catch {} }
async function unpack(name, key, base, signal) {
  const directory = base || (new URL(import.meta.url).pathname.includes('/video/reels/') ? new URL('./media/v2/', import.meta.url) : mediaHost);
  const response = await fetch(new URL(name, directory), {credentials: 'omit', referrerPolicy: 'no-referrer', signal});
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw Error('見本素材を取得できません。接続を確認して再読み込みしてください。');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const rawKey = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
  const aes = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:bytes.subarray(0,12), additionalData:new TextEncoder().encode(name)}, aes, bytes.subarray(12));
  } catch { throw Error('このリンクで見本を開けません。編集用リンクをもう一度読み込んでください。'); }
  const size = new DataView(plain).getUint32(0);
  const index = JSON.parse(new TextDecoder().decode(new Uint8Array(plain,4,size)));
  const files = {};
  for (const [file, [start, length]] of Object.entries(index)) {
    const type = file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.png') ? 'image/png' : '';
    files[file] = new Blob([new Uint8Array(plain,4+size+start,length)], {type});
  }
  return files;
}
export async function loadPack(id, key, base, signal) {
  const files = await unpack(id + '.bin',key,base,signal);
  return {cfg: JSON.parse(await files['layout.json'].text()), files};
}
export async function exactFile(cfg, key, base, signal, progress) {
  const parts = [];
  for (const name of cfg.masterParts) {
    parts.push((await unpack(name,key,base,signal)).part);
    progress(parts.length/cfg.masterParts.length);
  }
  const file = new File(parts,[cfg.account,'reference.mp4'].join('-'),{type:'video/mp4'});
  const digest = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  if (Array.from(new Uint8Array(digest), n=>n.toString(16).padStart(2,'0')).join('') !== cfg.masterHash) throw Error('見本のファイルを検証できません。再度お試しください。');
  return file;
}
export async function medium(file) {
  const url = URL.createObjectURL(file);
  const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|avif|webp|gif)$/i.test(file.name || '');
  const element = isImage ? new Image() : document.createElement('video');
  try {
    if (!isImage) { element.preload='auto'; element.muted=true; element.playsInline=true; }
    await new Promise((resolve,reject)=>{
      element.addEventListener(isImage?'load':'loadeddata',resolve,{once:true});
      element.addEventListener('error',()=>reject(Error('素材を再生できません。JPEG・PNGまたは再生可能な動画を選んでください。')),{once:true});
      element.src=url;
    });
    return {element,file,url,video:!isImage};
  } catch (error) { URL.revokeObjectURL(url); throw error; }
}
export function dispose(item) {
  if (!item) return;
  if (item.video) { item.element.pause(); item.element.removeAttribute('src'); item.element.load(); }
  URL.revokeObjectURL(item.url);
}
let storePromise;
function openStore() {
  return storePromise ||= new Promise((resolve,reject)=>{
    const req=indexedDB.open('reference-reels-drafts-v2',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('drafts');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>{storePromise=null;reject(req.error);};
  });
}
export async function draftStore(id, value) {
  const db=await openStore();
  return new Promise((resolve,reject)=>{
    const read=value===undefined;
    const tx=db.transaction('drafts',read?'readonly':'readwrite');
    const store=tx.objectStore('drafts');
    const req=read?store.get(id):store.put(value,id);
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=tx.onerror=()=>reject(tx.error || Error('下書きを保存できません。'));
  });
}
