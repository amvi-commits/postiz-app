'use client';

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { MediaBox } from '@gitroom/frontend/components/media/media.component';
import { useUppyUploader } from '@gitroom/frontend/components/media/new.uploader';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import type { CommonPublishPrefill } from './common-publisher';

type Props = {
  organizationId?: string;
  request: (path: string, init?: RequestInit) => Promise<any>;
  onNavigateToPublish: (value: CommonPublishPrefill) => void;
};
type EditorOptions = {
  scope: string; encoderUrl: string; pickLabel: string;
  pickMedia: (select: (file: File) => void, fail: (message: string) => void) => void;
  useFile: (file: File) => Promise<void>;
};
const palette = {
  '--reel-accent': '#5145df', '--reel-surface': 'var(--new-bg-color-inner, #fff)',
  '--reel-text': 'var(--new-text-color, #26332e)', '--reel-border': 'var(--block-separator, #cdd1d8)',
  '--reel-muted': 'var(--text-item-blur, #65706e)', '--reel-error': '#d75b54',
} as CSSProperties;

export function AccountReelWorkspace({ organizationId, onNavigateToPublish, request }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const modals = useModals();
  const directory = useMediaDirectory();
  const unlock = useLaunchStore(state => state.setLocked);
  const latest = useRef({ modals, directory, onNavigateToPublish, request });
  latest.current = { modals, directory, onNavigateToPublish, request };
  const [error, setError] = useState('');
  type Media = {id: string; path: string};
  const cached = useRef<{file: File; media: Media} | null>(null);
  const pending = useRef<{file: File; resolve: () => void; reject: (err: Error) => void} | null>(null);
  const openInPublisher = async (media: Media) => {
    const task = pending.current;
    if (!task) return;
    try {
      const asset = await latest.current.request('/sns-studio/video-tools/inputs/' + encodeURIComponent(media.id), {method:'POST'});
      if (pending.current !== task) return;
      if (!asset?.id) throw new Error('投稿用の素材登録に失敗しました。');
      pending.current = null;
      task.resolve();
      latest.current.onNavigateToPublish({sourceAssetId:asset.id, media});
    } catch (err) {
      if (pending.current !== task) return;
      pending.current = null;
      task.reject(err instanceof Error ? err : new Error('投稿用の素材登録に失敗しました。'));
    }
  };
  const uploader = useUppyUploader({
    allowedFileTypes: 'video/mp4',
    onStart: () => {}, onEnd: () => {},
    onUploadSuccess: files => {
      const task = pending.current;
      if (!task) return;
      const media = Array.isArray(files) && files.length === 1 ? files[0] : null;
      if (!media?.id || !media.path) {
        pending.current = null;
        task.reject(new Error('完成動画をMediaに取り込めませんでした。'));
        return;
      }
      const value = {id:media.id, path:media.path};
      cached.current = {file:task.file, media:value};
      void openInPublisher(value);
    },
  });
  useEffect(() => {
    if (!host.current) return;
    let active = true;
    let editor: { destroy: () => void } | undefined;
    const abort = new AbortController();
    const failUpload = () => {
      const task = pending.current;
      if (!task) return;
      pending.current = null;
      task.reject(new Error('Mediaへのアップロードに失敗しました。'));
    };
    uploader.on('upload-error', failUpload);
    uploader.on('error', failUpload);
    const choices: EditorOptions = {
      scope: 'studio.' + (organizationId || 'local'), encoderUrl: '/reel-presets/vendor/mediabunny.min.mjs',
      pickLabel: '既存Mediaから選ぶ',
      pickMedia: (select, fail) => latest.current.modals.openModal({
        title: 'リールに使う写真または動画を1件選択', fullScreen: true, closeOnEscape: true,
        size: 'calc(100% - 80px)', height: 'calc(100% - 80px)',
        children: close => <MediaBox closeModal={close} setMedia={async items => {
          if (!active) return;
          if (items.length !== 1) { fail('素材を1件選択してください。'); return; }
          try {
            const path = items[0].path;
            const response = await fetch(latest.current.directory.set(path), {signal: abort.signal, credentials:'same-origin'});
            if (!response.ok) throw new Error('選んだ素材を取得できません。');
            const bytes = await response.blob();
            const name = path.split(/[?#]/)[0].split('/').pop() || 'media';
            if (active) select(new File([bytes], name, {type:bytes.type}));
          } catch (err) { if (active) fail(err instanceof Error ? err.message : '素材の読み込みに失敗しました。'); }
        }} />,
      }),
      useFile: file => new Promise<void>((resolve, reject) => {
        if (pending.current) { reject(new Error('動画を取り込み中です。')); return; }
        pending.current = {file,resolve,reject};
        if(cached.current?.file === file) { void openInPublisher(cached.current.media); return; }
        try { uploader.addFile({name:file.name, type:'video/mp4', data:file}); }
        catch (err) { pending.current=null; reject(err); }
      }),
    };
    const modulePath = '/reel-presets/editor.mjs';
    void import(/* webpackIgnore: true */ modulePath).then(module => {
      if (active && host.current) editor = module.mountReelEditor(host.current, choices);
    }).catch(() => { if (active) setError('リール編集を読み込めません。画面を再読み込みしてください。'); });
    return () => {
      active = false; abort.abort(); editor?.destroy(); cached.current = null;
      uploader.off('upload-error', failUpload); uploader.off('error', failUpload);
      if (pending.current) { failUpload(); uploader.cancelAll(); unlock(false); }
    };
  }, [organizationId, uploader, unlock]);
  return <section style={palette}>
    {error && <p role="alert">{error}</p>}
    <div ref={host} />
  </section>;
}
