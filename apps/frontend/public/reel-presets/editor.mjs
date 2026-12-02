import {mountReelEditor as mountLegacy} from './legacy-editor.mjs';
import {mountReference} from './reference-editor.mjs';
const styles=new URL('reference.css',import.meta.url).href;
export function mountReelEditor(host, options={}) {
  const shell=document.createElement('div');
  host.replaceChildren(shell);
  const root=shell.attachShadow({mode:'open'});
  root.innerHTML='<link rel="stylesheet" href="'+styles+'"><header class="top"><h2>アカウント別リール</h2><select aria-label="テンプレートの種類"><option value="reference">実例から編集</option><option value="legacy">従来のテンプレート</option></select></header><div class="body"></div>';
  const mode=root.querySelector('select'),body=root.querySelector('.body');
  let editor;
  function mount() {
    editor?.destroy();
    editor=(mode.value==='legacy'?mountLegacy:mountReference)(body,options);
  }
  mode.onchange=mount;
  mount();
  return {setFile:file=>editor.setFile(file),pause:()=>editor.pause(),destroy:()=>{editor.destroy();shell.remove();}};
}
