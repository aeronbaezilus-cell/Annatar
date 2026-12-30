import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const sourceHtmlPath = path.join(rootDir, 'public/assets/aistudio/kurodeck-v3_dfbf96dc.html');
const outputHtmlPath = path.join(rootDir, 'public/symphony-no-9.html');
const engineEntryPath = path.join(rootDir, 'src/lib/mkvPlaybackEngine.ts');

async function main() {
  const result = await build({
    entryPoints: [engineEntryPath],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    write: false,
  });

  const engineJs = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
  let html = fs.readFileSync(sourceHtmlPath, 'utf8');

  // 1. Inject build-time backend URL bootstrap + compiled MKV / hub bundle before </head>
  const headCloseIdx = html.indexOf('</head>');
  if (headCloseIdx === -1) {
    throw new Error('Could not find </head> in source HTML');
  }
  const serverCandidates = [];
  for (const rawUrl of [
    process.env.NEXUS_SERVER_URL,
    process.env.SHARED_APP_URL,
    process.env.APP_URL,
  ]) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (!serverCandidates.includes(parsed.origin)) serverCandidates.push(parsed.origin);
        if (parsed.origin.startsWith('https://ais-dev-')) {
          const pre = parsed.origin.replace('https://ais-dev-', 'https://ais-pre-');
          if (!serverCandidates.includes(pre)) serverCandidates.push(pre);
        }
      }
    } catch {
      // ignore invalid URL
    }
  }
  const orderedCandidates = [
    ...serverCandidates.filter((u) => !u.includes('://ais-dev-')),
    ...serverCandidates.filter((u) => u.includes('://ais-dev-')),
  ];
  const bootstrapTag =
    orderedCandidates.length > 0
      ? `<script id="__nexus-server-bootstrap__">(function(){try{window.__NEXUS_SERVER_CANDIDATES__=${JSON.stringify(
          orderedCandidates,
        )};if(!window.__NEXUS_SERVER_URL__){window.__NEXUS_SERVER_URL__=${JSON.stringify(
          orderedCandidates[0],
        )};}}catch(e){}})();</script>`
      : '';
  const manifestLink = html.includes('manifest.webmanifest')
    ? ''
    : '<link rel="manifest" href="./manifest.webmanifest" />';
  const navInsetStyle =
    '<style id="__nexus-nav-inset-fix__">' +
    '.nexus-bottom-nav{height:auto!important;min-height:calc(3.5rem + env(safe-area-inset-bottom,0px));padding-top:6px;padding-bottom:calc(12px + env(safe-area-inset-bottom,0px))}' +
    '.nexus-above-nav{bottom:calc(4rem + env(safe-area-inset-bottom,0px))!important}' +
    '</style>';
  html =
    html.slice(0, headCloseIdx) +
    `${manifestLink}${bootstrapTag}${navInsetStyle}<script>${engineJs}</script>` +
    html.slice(headCloseIdx);

  // 2. Patch oS() to load bundled local ./ffmpeg (worker.js with WORKERFS loopback Range reader) ahead of server/CDN
  const oSOrig =
    'async function oS(){let e=`${typeof window<`u`?window.location.origin:``}/ffmpeg`;try{let t=new Y9;return await t.load({classWorkerURL:`${e}/worker.js`,coreURL:`${e}/ffmpeg-core.js`,wasmURL:`${e}/ffmpeg-core.wasm`}),t}catch(e){let t=`https://cdn.jsdelivr.net/npm`,n=async(e,t)=>{let n=await fetch(e);if(!n.ok)throw Error(`Failed to fetch ${e}`);return URL.createObjectURL(new Blob([await n.arrayBuffer()],{type:t}))};try{let e=new Y9;return await e.load({classWorkerURL:await n(`${t}/@ffmpeg/ffmpeg@0.12.15/dist/umd/814.ffmpeg.js`,`text/javascript`),coreURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js`,`text/javascript`),wasmURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm`,`application/wasm`)}),e}catch{throw e}}}';
  const oSPatch =
    'async function oS(){let __local=``;try{__local=new URL(`./ffmpeg`,window.location.href).href.replace(/\\/$/,``)}catch{}let __origin=typeof window<`u`&&window.location.origin&&window.location.origin!==`null`&&!window.location.protocol.startsWith(`file`)?`${window.location.origin}/ffmpeg`:``,__srv=typeof window<`u`&&window.__NEXUS_SERVER_URL__?`${String(window.__NEXUS_SERVER_URL__).replace(/\\/$/,``)}/ffmpeg`:``,__bases=[__local,__origin,__srv].filter((v,i,a)=>v&&a.indexOf(v)===i);for(let __b of __bases)try{let t=new Y9;return await t.load({classWorkerURL:`${__b}/worker.js`,coreURL:`${__b}/ffmpeg-core.js`,wasmURL:`${__b}/ffmpeg-core.wasm`}),t}catch{}let t=`https://cdn.jsdelivr.net/npm`,n=async(e,t)=>{let n=await fetch(e);if(!n.ok)throw Error(`Failed to fetch ${e}`);return URL.createObjectURL(new Blob([await n.arrayBuffer()],{type:t}))};let e=new Y9;return await e.load({classWorkerURL:await n(`${t}/@ffmpeg/ffmpeg@0.12.15/dist/umd/814.ffmpeg.js`,`text/javascript`),coreURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js`,`text/javascript`),wasmURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm`,`application/wasm`)}),e}';
  if (!html.includes(oSOrig)) throw new Error('Missing oS hook point');
  html = html.replace(oSOrig, oSPatch);

  // 2b. Patch dS(e) to detect MKV / x265 / EAC3 / AC3 / DTS / TrueHD files
  // Let browsers that support Matroska try HW video + instant EAC3 WebAudio first;
  // browsers without Matroska support go straight to our server/segmented MSE engine.
  const dSOrig = 'function dS(e){let t=$7(e.name);return uS.has(t)}';
  const dSPatch =
    'function dS(e){let __b=window.__KURODECK_VIDEO_BRIDGE__;if(__b&&__b.isMkvOrComplexVideo&&__b.isMkvOrComplexVideo(e)){if(__b.canBrowserPlayMkvNatively&&__b.canBrowserPlayMkvNatively(e))return!1;return!0}let t=$7(e.name);return uS.has(t)}';
  if (!html.includes(dSOrig)) throw new Error('Missing dS hook point');
  html = html.replace(dSOrig, dSPatch);

  // 3. Patch wS(e, t) to route through __KURODECK_VIDEO_BRIDGE__.decodeOrStreamVideo first
  const wSOrig = 'async function wS(e,t){var n;';
  const wSPatch =
    'async function wS(e,t){let __kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.decodeOrStreamVideo){let __kr=await __kb.decodeOrStreamVideo(e,t,{getFile:m9,getFFmpeg:sS,workerFs:X9.WORKERFS,saveSubtitles:b7,getSubtitles:y7});if(__kr)return __kr}var n;';
  if (!html.includes(wSOrig)) throw new Error('Missing wS hook point');
  html = html.replace(wSOrig, wSPatch);

  // 4. Patch Kt(e, t) to support streamUrl, MSE attachVideo, cleanup, auto-extracted subtitles, and no-audio info
  const ktOrig =
    'let r=await wS(e,{forceTranscode:t==null?void 0:t.forceTranscode,signal:n.signal,onProgress:e=>{n.signal.aborted||Ve(e)}});if(n.signal.aborted)return;let i=URL.createObjectURL(r.blob);rt.current&&URL.revokeObjectURL(rt.current),rt.current=i,';
  const ktPatch =
    'let r=await wS(e,{forceTranscode:t==null?void 0:t.forceTranscode,signal:n.signal,onProgress:e=>{n.signal.aborted||Ve(e)}});if(n.signal.aborted){r&&r.cleanup&&r.cleanup();return}let i=r.streamUrl||URL.createObjectURL(r.blob);window.__KD_CLEANUP&&window.__KD_CLEANUP(),window.__KD_CLEANUP=r.cleanup||null,window.__KD_ATTACH=r.attachVideo||null,rt.current&&rt.current.startsWith(`blob:`)&&URL.revokeObjectURL(rt.current),rt.current=i,r.subtitles&&r.subtitles.length>0&&(st(p=>[...r.subtitles.filter(s=>!p.some(x=>x.id===s.id)),...p]),gt(c=>c||r.subtitles[0].id)),';
  if (!html.includes(ktOrig)) throw new Error('Missing Kt hook point');
  html = html.replace(ktOrig, ktPatch);

  const ktToastOrig =
    't!=null&&t.reasonToast?Lt(t.reasonToast):Lt(`${r.codecLabel} · ${r.mode===`remux`?`Fast Remux`:`Software Decoded`}`)';
  const ktToastPatch =
    't!=null&&t.reasonToast?Lt(t.reasonToast):Lt(r.audioCodecRaw===``?`${r.codecLabel} · No audio track in file`:`${r.codecLabel} · ${r.mode===`remux`?`Fast Remux`:`Software Decoded`}`)';
  if (!html.includes(ktToastOrig)) throw new Error('Missing Kt toast hook point');
  html = html.replace(ktToastOrig, ktToastPatch);

  // 5. Patch rt.current cleanup (both occurrences) to invoke window.__KD_CLEANUP
  const rtOrig = 'rt.current&&(URL.revokeObjectURL(rt.current),rt.current=null)';
  const rtPatch =
    'rt.current&&(rt.current.startsWith(`blob:`)&&URL.revokeObjectURL(rt.current),rt.current=null),window.__KD_CLEANUP&&(window.__KD_CLEANUP(),window.__KD_CLEANUP=null),window.__KD_ATTACH=null';
  if (!html.includes(rtOrig)) throw new Error('Missing rt.current cleanup hook point');
  html = html.split(rtOrig).join(rtPatch);

  // 6. Patch <video> ref in uE to attach MSE / stream listeners synchronously + CORS on local 127.0.0.1 range server for internal audio capture
  const vidRefOrig = 'ref:l,src:x,preload:`auto`,autoPlay:!0,playsInline:!0,';
  const vidRefPatch =
    'ref:el=>{if(l.current&&l.current!==el&&l.current.__kdDetach){l.current.__kdDetach();l.current.__kdDetach=null}l.current=el;if(el&&window.__KD_ATTACH&&el.__kdSrc!==x){el.__kdSrc=x;el.__kdDetach&&el.__kdDetach();el.__kdDetach=window.__KD_ATTACH(el)}},src:x,crossOrigin:typeof x==`string`&&/^http:\\/\\/127\\.0\\.0\\.1:/i.test(x)?`anonymous`:void 0,preload:`auto`,autoPlay:!0,playsInline:!0,';
  if (!html.includes(vidRefOrig)) throw new Error('Missing <video> ref hook point');
  html = html.replace(vidRefOrig, vidRefPatch);

  // 7. Persist uploaded videos reliably across restarts (streaming large files into OPFS + IndexedDB handles/blobs)
  const m7Orig =
    'async function m7(e){if(e.length===0)return 0;try{let t=await g5();return await new Promise((n,r)=>{let i=t.transaction(m5.FALLBACK_FILES,`readwrite`),a=i.objectStore(m5.FALLBACK_FILES);for(let t of e)a.put(t);i.oncomplete=()=>n(),i.onerror=()=>r(i.error),i.onabort=()=>r(i.error||Error(`Transaction aborted`))}),e.length}catch{let t=0;for(let n of e)try{await b5(m5.FALLBACK_FILES,n),t++}catch{}return t}}';
  const m7Patch =
    'function __nxOpfsName(id,sz,name){let s=String(id||name||Math.random()),h=2166136261;for(let i=0;i<s.length;i++)h^=s.charCodeAt(i),h=Math.imul(h,16777619);let ext=(String(name||``).split(`.`).pop()||`bin`).replace(/[^a-zA-Z0-9]/g,``).slice(0,10)||`bin`;return`nx_${(h>>>0).toString(36)}_${Number(sz)||0}.${ext}`}async function __nxSaveOpfs(rec){if(!rec||!rec.blob||typeof navigator===`undefined`||!navigator.storage||!navigator.storage.getDirectory)return null;let fname=__nxOpfsName(rec.id,rec.size||rec.blob.size,rec.name),w=null;try{let root=await navigator.storage.getDirectory(),fh=await root.getFileHandle(fname,{create:!0});if(typeof fh.createWritable!==`function`)return null;w=await fh.createWritable();let sz=rec.blob.size||0,chunk=4194304;for(let off=0;off<sz;off+=chunk){let ab=await rec.blob.slice(off,Math.min(off+chunk,sz)).arrayBuffer();await w.write(ab)}return await w.close(),fname}catch{try{w&&w.abort&&await w.abort()}catch{}return null}}async function m7(e){if(!e||e.length===0)return 0;let recs=[];for(let r of e){if(!r)continue;if(r.handle||r.nativeUrl||r.nativePath||r.opfsName){recs.push(r);continue}if(r.blob){if(r.blob instanceof File||r.blob.size>100663296){let opfsName=await __nxSaveOpfs(r);if(opfsName){recs.push({...r,blob:null,opfsName});continue}if(r.blob instanceof File&&r.blob.size<=268435456)try{let ab=await r.blob.arrayBuffer();recs.push({...r,blob:new Blob([ab],{type:r.mimeType||r.blob.type||`application/octet-stream`})});continue}catch{}}recs.push(r)}}if(recs.length===0)return 0;try{let t=await g5();return await new Promise((n,r)=>{let i=t.transaction(m5.FALLBACK_FILES,`readwrite`),a=i.objectStore(m5.FALLBACK_FILES);for(let x of recs)a.put(x);i.oncomplete=()=>n(),i.onerror=()=>r(i.error),i.onabort=()=>r(i.error||Error(`Transaction aborted`))}),recs.length}catch{let t=0;for(let n of recs)try{await b5(m5.FALLBACK_FILES,n),t++}catch{if(n&&n.blob){let opfsName=await __nxSaveOpfs(n);if(opfsName)try{await b5(m5.FALLBACK_FILES,{...n,blob:null,opfsName}),t++}catch{}}}return t}}';
  if (!html.includes(m7Orig)) throw new Error('Missing m7 hook point');
  html = html.replace(m7Orig, m7Patch);

  // 8. Patch aE.decodeSegment to use our diagnostic/retry-capable WASM EAC3/DTS decoder
  const decodeSegOrig =
    'async decodeSegment(e,t){let n=this.ffmpeg;if(!n)return null;let r=`/seg_${this.counter++}.raw`;try{let i=await n.exec([`-hide_banner`,`-loglevel`,`error`,`-probesize`,`3000000`,`-analyzeduration`,`1000000`,`-ss`,e.toFixed(6),`-i`,this.inputPath,`-t`,t.toFixed(6),`-map`,`0:a:${this.opts.audioStreamIndex??0}`,`-vn`,`-sn`,`-dn`,`-ac`,`2`,`-ar`,String($T),`-f`,`f32le`,r]);if(this.destroyed||i!==0)return null;let a=await n.readFile(r);if(!(a instanceof Uint8Array)||a.byteLength<8)return e+t>=(this.opts.durationSec||1/0)-.1?this.silentSegment(e,t):null;let o=new Float32Array(a.byteLength>>2);new Uint8Array(o.buffer).set(a.subarray(0,o.length*4));let s=o.length>>1,c=this.opts.ctx.createBuffer(2,s,$T),l=c.getChannelData(0),u=c.getChannelData(1);for(let e=0,t=0;e<s;e+=1,t+=2)l[e]=o[t],u[e]=o[t+1];return{start:e,end:e+s/$T,buffer:c}}catch{return null}finally{await n.deleteFile(r).catch(()=>{})}}';
  const decodeSegPatch =
    'async decodeSegment(e,t){let n=this.ffmpeg;if(!n)return null;let r=`/seg_${this.counter++}.raw`,__kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.decodeWasmAudioSegment){return __kb.decodeWasmAudioSegment({ffmpeg:n,inputPath:this.inputPath,outPath:r,startSec:e,lenSec:t,audioStreamIndex:this.opts.audioStreamIndex??0,durationSec:this.opts.durationSec||0,ctx:this.opts.ctx,isDestroyed:()=>this.destroyed})}return null}';
  if (!html.includes(decodeSegOrig)) throw new Error('Missing aE.decodeSegment hook point');
  html = html.replace(decodeSegOrig, decodeSegPatch);

  // 9. Reuse pre-unlocked AudioContext in WebAudio stream mode & keep resume listeners persistent
  const sharedCtxOrig = 'let i=new e,a=t?i.createGain():i.createMediaElementSource(n);';
  const sharedCtxPatch =
    'let __kbCtx=window.__KURODECK_VIDEO_BRIDGE__,i=(t&&__kbCtx&&__kbCtx.getUnlockedAudioContext&&__kbCtx.getUnlockedAudioContext())||new e,a=t?i.createGain():i.createMediaElementSource(n);';
  if (!html.includes(sharedCtxOrig)) throw new Error('Missing AudioContext creation hook point');
  html = html.replace(sharedCtxOrig, sharedCtxPatch);

  const closeCtxOrig = 'm.current&&(m.current.close().catch(()=>{}),m.current=null)';
  const closeCtxPatch =
    'm.current&&((!(window.__KURODECK_VIDEO_BRIDGE__&&window.__KURODECK_VIDEO_BRIDGE__.isSharedAudioContext&&window.__KURODECK_VIDEO_BRIDGE__.isSharedAudioContext(m.current))&&m.current.close().catch(()=>{})),h.current&&h.current.disconnect(),m.current=null)';
  if (!html.includes(closeCtxOrig)) throw new Error('Missing AudioContext close hook point');
  html = html.split(closeCtxOrig).join(closeCtxPatch);

  const ctxRegOrig = 'm.current=i,g.current=s,h.current=c,_.current=!0,v.current=r';
  const ctxRegPatch =
    'm.current=i,g.current=s,h.current=c,_.current=!0,v.current=r,window.__KURODECK_VIDEO_BRIDGE__&&window.__KURODECK_VIDEO_BRIDGE__.registerAudioContext&&window.__KURODECK_VIDEO_BRIDGE__.registerAudioContext(i)';
  if (!html.includes(ctxRegOrig)) throw new Error('Missing AudioContext registration hook point');
  html = html.replace(ctxRegOrig, ctxRegPatch);

  // 10. Patch Jt(e) to use zero-OOM getVideoWorkerSource (loopback WORKERFS Range on large native files), skip zero-audio cleanly, and respect Data Saver
  const jtOrig =
    'let Jt=(0,L.useCallback)(async e=>{if(tt.current)return;tt.current=!0;let t=++nt.current;$e(!0),Lt(`Starting audio decoder (E-AC3 / DTS)…`);try{var n,r;let i=e.file??await m9(e);if(!i)throw Error(`Could not read the audio track from storage.`);if(t!==nt.current)return;y.current=!0,on.current();let a=m.current,o=b.current;if(!a||!o)throw Error(`Web Audio is not available here.`);if(a.state===`suspended`){a.resume().catch(()=>{});let e=()=>{a.resume().catch(()=>{})};window.addEventListener(`pointerdown`,e,{once:!0}),window.addEventListener(`keydown`,e,{once:!0})}let s=new aE({file:i,ext:((n=e.name.split(`.`).pop())==null?void 0:n.toLowerCase())||`mkv`,ctx:a,output:o,durationSec:((r=l.current)==null?void 0:r.duration)||e.durationSec||0,onError:e=>{t===nt.current&&Lt(e)},onFirstAudio:()=>{t===nt.current&&($e(!1),Lt(`Audio ready`))}});if(await s.init(),t!==nt.current){s.destroy();return}et.current=s,Xe(!0)}catch(e){if(t!==nt.current)return;y.current=!1,$e(!1),Lt(e instanceof Error?e.message:`Could not decode this audio track.`)}},[Lt]);';
  const jtPatch =
    'let Jt=(0,L.useCallback)(async e=>{if(tt.current)return;tt.current=!0;let t=++nt.current,$b=window.__KURODECK_VIDEO_BRIDGE__;try{if($b&&$b.checkAudioRequirementForNativeVideo){let __chk=await $b.checkAudioRequirementForNativeVideo(e,m9);if(t!==nt.current)return;if(__chk.status===`no-audio-track`){tt.current=!1,$e(!1),Lt(`This video file has no audio track`);return}}$e(!0),Lt(`Starting audio decoder (E-AC3 / DTS)…`);var n,r;let i=e.file??($b&&$b.getVideoWorkerSource?await $b.getVideoWorkerSource(e,m9):await m9(e));if(!i)throw Error(`Could not read the audio track from storage.`);if(t!==nt.current)return;y.current=!0,on.current();let a=m.current,o=b.current;if(!a||!o)throw Error(`Web Audio is not available here.`);if(a.state===`suspended`){a.resume().catch(()=>{});let __r=()=>{a.resume().then(()=>{et.current&&l.current&&(et.current.seek(l.current.currentTime),!l.current.paused&&et.current.play(l.current.currentTime,l.current.playbackRate))}).catch(()=>{})};Lt(`Tap screen to enable audio`),window.addEventListener(`pointerdown`,__r),window.addEventListener(`touchend`,__r),window.addEventListener(`click`,__r),window.addEventListener(`keydown`,__r)}let __fallback=async __msg=>{if(t!==nt.current)return;$e(!1),y.current=!1,Xe(!1),et.current&&(et.current.destroy(),et.current=null);if(qe.current===`none`&&!($b&&$b.shouldAvoidRemoteVideoUpload&&$b.shouldAvoidRemoteVideoUpload())&&$b&&$b.checkServerVideoAvailable&&await $b.checkServerVideoAvailable()){if(t!==nt.current)return;qe.current=`remux-or-auto`,Kt(e,{forceTranscode:!1,reasonToast:`Converting audio via Universal Engine…`});return}Lt(__msg||`Could not decode this audio track.`)};let s=new aE({file:i,ext:((n=e.name.split(`.`).pop())==null?void 0:n.toLowerCase())||`mkv`,ctx:a,output:o,durationSec:((r=l.current)==null?void 0:r.duration)||e.durationSec||0,onError:m=>{void __fallback(m)},onFirstAudio:()=>{t===nt.current&&($e(!1),Lt(a.state===`suspended`?`Tap screen to enable audio`:`Audio ready`))}});if(await s.init(),t!==nt.current){s.destroy();return}et.current=s,Xe(!0)}catch(err){if(t!==nt.current)return;y.current=!1,Xe(!1),$e(!1);if(qe.current===`none`&&!($b&&$b.shouldAvoidRemoteVideoUpload&&$b.shouldAvoidRemoteVideoUpload())&&$b&&$b.checkServerVideoAvailable&&!($b.isKnownNoAudio&&$b.isKnownNoAudio(e))&&await $b.checkServerVideoAvailable()){if(t!==nt.current)return;qe.current=`remux-or-auto`,Kt(e,{forceTranscode:!1,reasonToast:`Converting audio via Universal Engine…`});return}Lt(err instanceof Error?err.message:`Could not decode this audio track.`)}},[Lt,Kt]);';
  if (!html.includes(jtOrig)) throw new Error('Missing Jt hook point');
  html = html.replace(jtOrig, jtPatch);

  // 11. Guard the 1.2s webkitAudioDecodedByteCount interval against zero-audio files
  const intervalOrig =
    'typeof n.webkitAudioDecodedByteCount==`number`&&n.webkitAudioDecodedByteCount===0&&Jt(e)';
  const intervalPatch =
    'typeof n.webkitAudioDecodedByteCount==`number`&&n.webkitAudioDecodedByteCount===0&&(()=>{let __kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.isKnownNoAudio&&__kb.isKnownNoAudio(e))return;if(__kb&&__kb.checkAudioRequirementForNativeVideo){__kb.checkAudioRequirementForNativeVideo(e,m9).then(r=>{r.status===`no-audio-track`?Lt(`This video file has no audio track`):!tt.current&&!Ye&&!rt.current&&Jt(e)}).catch(()=>Jt(e));return}Jt(e)})()';
  if (!html.includes(intervalOrig)) throw new Error('Missing webkitAudioDecodedByteCount hook point');
  html = html.replace(intervalOrig, intervalPatch);

  // 12. On native <video> metadata load, immediately check if EAC3/AC3/DTS audio decoder is needed or if file has no audio
  const metaOrig =
    'onLoadedMetadata:e=>{let t=e.currentTarget;O(Number.isFinite(t.duration)?t.duration:0),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P}';
  const metaPatch =
    'onLoadedMetadata:ev=>{let t=ev.currentTarget;O(Number.isFinite(t.duration)?t.duration:0),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P;if(!rt.current&&!Ye&&!tt.current&&qe.current===`none`){let __kb=window.__KURODECK_VIDEO_BRIDGE__;__kb&&__kb.checkAudioRequirementForNativeVideo&&__kb.checkAudioRequirementForNativeVideo(e,m9).then(__ar=>{__ar.status===`no-audio-track`?Lt(`This video file has no audio track`):__ar.status===`needs-sw-audio`&&!tt.current&&!Ye&&!rt.current&&Jt(e)}).catch(()=>{})}}';
  if (!html.includes(metaOrig)) throw new Error('Missing onLoadedMetadata hook point');
  html = html.replace(metaOrig, metaPatch);

  // 13. Resume AudioContext and re-sync aE on any video surface tap
  const tapOrig = 'le?V(!1):Wt()';
  const tapPatch =
    '(m.current&&m.current.state===`suspended`&&m.current.resume().then(()=>{et.current&&l.current&&(et.current.seek(l.current.currentTime),!l.current.paused&&et.current.play(l.current.currentTime,l.current.playbackRate))}).catch(()=>{}),l.current&&l.current.paused&&l.current.play().catch(()=>{}),le?V(!1):Wt())';
  if (!html.includes(tapOrig)) throw new Error('Missing video tap resume hook point');
  html = html.replace(tapOrig, tapPatch);

  // 14. Rebrand all user-facing titles and copy to NEXUS #1 (majuscule)
  html = html.split('Symphony No. 9').join('NEXUS #1');
  html = html.split('<meta name="apple-mobile-web-app-title" content="Symphony 9" />').join('<meta name="apple-mobile-web-app-title" content="NEXUS #1" />');
  html = html.split('Save self-contained symphony-no-9.html offline app').join('Save self-contained nexus-1.html offline app');
  html = html.split('Save self-contained symphony-no-9.html to your device').join('Save self-contained nexus-1.html to your device');
  html = html.split('(`symphony-no-9.html`)').join('(`nexus-1.html`)');
  html = html.split('Download symphony-no-9.html').join('Download nexus-1.html');
  html = html.split('Downloading symphony-no-9.html').join('Downloading nexus-1.html');
  html = html.split('r.download=`symphony-no-9.html`').join('r.download=`nexus-1.html`');

  // 15. Sync live App state, FFmpeg offline bridge, external file opener, & PC audio controls to window.__NEXUS_HUB__
  const appSyncOrig =
    'ci=si?pt:null;return(0,$.jsxs)(`div`,{className:`relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`,';
  const appSyncPatch =
    'ci=si?pt:null;(0,L.useEffect)(()=>{window.__KURODECK_VIDEO_BRIDGE__=Object.assign(window.__KURODECK_VIDEO_BRIDGE__||{},{getFFmpeg:sS,workerFs:X9.WORKERFS,getFile:m9});window.__NEXUS_AUDIO_PLAYER_CONTROLS__={togglePlayPause:Pr,pauseAudio:()=>yr({immediate:!0}),prevTrack:wr,nextTrack:Cr,getPlaybackInfo:()=>({currentTrackId:z,isPlaying:ce,title:Ar,artist:jr}),seekDelta:d=>{let el=P.current;if(el)Fr(Math.max(0,Math.min((Number.isFinite(el.duration)?el.duration:ue||Nr||0)||999999,(el.currentTime||0)+d)))},adjustVolume:d=>Ir((ve.current||0)+d),toggleMute:()=>{if(ve.current>.01){window.__NX_PREV_VOL__=ve.current,Ir(0)}else Ir(window.__NX_PREV_VOL__||.95)},openSearch:()=>{let nh=window.__NEXUS_HUB__;nh&&nh.openSection&&nh.openSection(`history`)}};return()=>{delete window.__NEXUS_AUDIO_PLAYER_CONTROLS__}},[Pr,yr,wr,Cr,Fr,Ir,ue,Nr,z,ce,Ar,jr]);(0,L.useEffect)(()=>{let __nh=window.__NEXUS_HUB__;__nh&&__nh.syncAppState&&__nh.syncAppState({allEntries:m,audioEntries:Vn,videoEntries:Wn,pdfEntries:Hn,folders:g,trackMetaMap:Kn,videoMetaMap:qn,pdfStates:ht,playlists:te,gestureLockEnabled:gn,lockSensitiveFolders:en.lockSensitiveFolders,lockedFolderPaths:en.lockedFolderPaths,isSecurityUnlocked:_n,activeWorkspace:f,wallpaperActive:si,setWorkspace:p,playAudioTrack:(e,t)=>void xr(e,t),toggleSongFavorite:e=>void Dr(e),openPdf:zn,togglePdfStar:e=>{let t=Hn.find(t=>t.id===e);vt(n=>{let r=n[e],i={...r,id:e,starred:!(r!=null&&r.starred),lastOpenedAt:(r==null?void 0:r.lastOpenedAt)||0,addedAt:(r==null?void 0:r.addedAt)||(t==null?void 0:t.lastModified)||Date.now(),currentPage:(r==null?void 0:r.currentPage)||1,totalPages:(r==null?void 0:r.totalPages)||0,zoom:(r==null?void 0:r.zoom)||1};return Y5(i),{...n,[e]:i}})},createPlaylist:e=>{let t={id:`pl:${Date.now()}`,name:e,trackIds:[],createdAt:Date.now()};I5(t),N(e=>[...e,t])},createPlaylistWithTracks:(e,t)=>{let n={id:`pl:${Date.now()}`,name:e,trackIds:Array.from(new Set(t)),createdAt:Date.now()};I5(n),N(e=>[...e,n]),U(`Created "${e}" with ${n.trackIds.length} track(s)`)},addTrackToPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e||n.trackIds.includes(t))return n;let r={...n,trackIds:[...n.trackIds,t]};return I5(r),r}))},removeTrackFromPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e)return n;let r={...n,trackIds:n.trackIds.filter(e=>e!==t)};return I5(r),r}))},deletePlaylist:e=>{L5(e),N(t=>t.filter(t=>t.id!==e))},clearRecentlyPlayed:()=>{let e=[];j(t=>{let n={...t};for(let[r,i]of Object.entries(t))if(i.lastPlayedAt>0){let t={...i,lastPlayedAt:0};n[r]=t,e.push(t)}return n});for(let t of e)N5(t);U(`Cleared playback history`)},openGestureSecurity:K,requestUnlockFolder:(e,t,n)=>G(e,t,n),toggleFolderSensitive:Rn,lockNow:W,openPermissions:()=>k(!0),uploadToFolder:qr,importVideoBatchChunk:async(files,folderPath)=>{h7();let list=Array.from(files||[]);if(list.length===0)return{added:0,failed:0};let fp=folderPath&&folderPath!==`Internal Storage`?folderPath:``;for(let f of list)f.lastModified>0&&(Ye.current[f.name]=f.lastModified);window.__NX_LAST_OPFS_ERR__=``;let{entries:s,folders:c,fallbackRecords:l}=await d9(list,fp);let saved=await m7(l);let errMsg=String(window.__NX_LAST_OPFS_ERR__||``);let isQ=/quota|space|disk full|enospc/i.test(errMsg);if(saved===0&&l.length>0){return{added:0,failed:list.length,failedNames:list.map(x=>x.name),quotaExceeded:isQ}}h(prev=>{let map=new Map(prev.map(x=>[x.id,x]));for(let x of s)map.set(x.id,x);return Array.from(map.values()).sort((a,b)=>{let d=N7(a.folderPath,b.folderPath);return d===0?M7(a.name,b.name):d})});c.length>0&&_(prev=>Array.from(new Set([...prev,...c])).sort(N7));return{added:s.length,failed:Math.max(0,list.length-s.length),quotaExceeded:isQ}},createFolder:Kr,getVideoFile:e=>m9(e),injectAndOpenEntry:e=>{if(!e)return;h(p=>p.some(x=>x.id===e.id)?p:[e,...p]);if(e.category===`pdf`){zn(e),p(`pdf`);return}if(e.category===`audio`){setTimeout(()=>{void xr(e.id,[e.id,...Vn.map(a=>a.id)]),p(`audio`)},60)}},onExportStandaloneHtml:()=>void Bn(),onExportBackup:()=>void ur(),onImportBackupFile:f=>void dr(f),openFolderPicker:ar,showToast:U})},[m,Vn,Wn,Hn,g,Kn,qn,ht,te,gn,en,_n,f,si]);return(0,$.jsxs)(`div`,{className:`relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`,';
  if (!html.includes(appSyncOrig)) throw new Error('Missing appSync hook point');
  html = html.replace(appSyncOrig, appSyncPatch);

  // 16. Sync DE controls (activeTab, setTab, openVideo) & register Android Back handler at a standalone statement boundary
  const deSyncOrig = '(0,L.useEffect)(()=>{Kn?Xn(!0):(Ii(),$n(!1),tr(!1))},[Kn,Ii]);';
  const deSyncPatch =
    '(0,L.useEffect)(()=>{Kn?Xn(!0):(Ii(),$n(!1),tr(!1))},[Kn,Ii]);(0,L.useEffect)(()=>{let __nh=window.__NEXUS_HUB__;__nh&&__nh.syncDeControls&&__nh.syncDeControls({activeTab:an,setTab:on,openVideo:ri});window.__NEXUS_OPEN_PLAYER_SETTINGS__=()=>sr(!0);window.__NEXUS_BACK_HANDLER__=()=>{if(__nh&&__nh.hasOpenModal&&__nh.hasOpenModal()){__nh.closeModal&&__nh.closeModal();try{document.dispatchEvent(new KeyboardEvent(`keydown`,{key:`Escape`,bubbles:!0}))}catch{}return!0}if(window.__NEXUS_CLOSE_VIDEO__){window.__NEXUS_CLOSE_VIDEO__();return!0}if(Kn){qn(!1);return!0}return!1}},[an,Kn]);';
  if (!html.includes(deSyncOrig)) throw new Error('Missing deSync hook point');
  html = html.replace(deSyncOrig, deSyncPatch);

  // 17. Allow switching to Videos or Most played tab even when library is empty (keep Songs onboarding clean)
  const deEmptyVidTabOrig = 'e.length===0&&t.length===0?w?';
  const deEmptyVidTabPatch = 'e.length===0&&t.length===0&&an!==`videos`&&an!==`most-played`?w?';
  if (!html.includes(deEmptyVidTabOrig)) throw new Error('Missing deEmptyVidTab hook point');
  html = html.replace(deEmptyVidTabOrig, deEmptyVidTabPatch);

  // 17b. Put Most played tab right alongside Audiobooks and Songs (no Links or Queue tab)
  const ceOrig = 'var CE=[`videos`,`songs`,`audiobooks`,`recent`,`library`,`folders`,`artists`,`albums`,`queue`]';
  const cePatch = 'var CE=[`videos`,`songs`,`audiobooks`,`most-played`,`recent`,`library`,`folders`,`artists`,`albums`]';
  if (!html.includes(ceOrig)) throw new Error('Missing CE tabs array hook point');
  html = html.replace(ceOrig, cePatch);

  const tabBarOrig =
    '{id:`audiobooks`,label:`Audiobooks`,icon:(0,$.jsx)(ge,{className:`h-3.5 w-3.5 shrink-0`})},{id:`recent`,label:`Recent`}';
  const tabBarPatch =
    '{id:`audiobooks`,label:`Audiobooks`,icon:(0,$.jsx)(ge,{className:`h-3.5 w-3.5 shrink-0`})},{id:`most-played`,label:`Most played`,icon:(0,$.jsxs)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`line`,{x1:`6`,y1:`20`,x2:`6`,y2:`12`}),(0,$.jsx)(`line`,{x1:`12`,y1:`20`,x2:`12`,y2:`4`}),(0,$.jsx)(`line`,{x1:`18`,y1:`20`,x2:`18`,y2:`9`})]})},{id:`recent`,label:`Recent`}';
  if (!html.includes(tabBarOrig)) throw new Error('Missing top tabBar Audiobooks/Recent hook point');
  html = html.replace(tabBarOrig, tabBarPatch);

  // Shift indices 3..8 -> 4..9 in descending order before inserting Slide 3 (Most played)
  for (const [oldIdx, newIdx] of [
    ['qi-8', 'qi-9'],
    ['qi-7', 'qi-8'],
    ['qi-6', 'qi-7'],
    ['qi-5', 'qi-6'],
    ['qi-4', 'qi-5'],
    ['qi-3', 'qi-4'],
  ]) {
    if (!html.includes(oldIdx)) throw new Error(`Missing slide index hook: ${oldIdx}`);
    html = html.split(oldIdx).join(newIdx);
  }

  const mostPlayedSlideAnchor =
    '`book-${e.id}`)})})]})]})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-4)<=1&&';
  const mostPlayedSlidePatch =
    '`book-${e.id}`)})})]})]})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-3)<=1&&(0,$.jsx)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountMostPlayedPanel&&window.__NEXUS_HUB__.mountMostPlayedPanel(el)}})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-4)<=1&&';
  if (!html.includes(mostPlayedSlideAnchor)) throw new Error('Missing mostPlayedSlideAnchor hook point');
  html = html.replace(mostPlayedSlideAnchor, mostPlayedSlidePatch);

  // 17c. Always show numeric play-count badge on EE song/audiobook rows whenever playCount > 0 + resume timestamp when paused mid-track
  const eeRowRightOrig =
    '):(0,$.jsxs)($.Fragment,{children:[(t.addedAt>0||e.lastModified>0)&&(0,$.jsx)(`p`,{className:`font-mono text-[11px] font-medium tabular-nums`,style:{color:s},children:H7(t.addedAt||e.lastModified)}),(0,$.jsx)(`p`,{className:`font-mono text-[11px] text-zinc-300/85 tabular-nums`,children:t.duration>0?n9(t.duration):e.extension.toUpperCase()})]})';
  const eeRowRightPatch =
    '):(0,$.jsxs)($.Fragment,{children:[t.playCount>0?(0,$.jsx)(`span`,{className:`mb-0.5 inline-flex min-w-[24px] items-center justify-center rounded-md border border-white/20 bg-white/15 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white`,title:`Played ${t.playCount} times`,children:t.playCount}):(t.addedAt>0||e.lastModified>0)&&(0,$.jsx)(`p`,{className:`font-mono text-[11px] font-medium tabular-nums`,style:{color:s},children:H7(t.addedAt||e.lastModified)}),(0,$.jsx)(`p`,{className:`font-mono text-[11px] text-zinc-300/85 tabular-nums`,children:!t.completed&&(t.resumePositionSec||0)>=2?`${n9(t.resumePositionSec)}${t.duration>0?` / `+n9(t.duration):``}`:t.duration>0?n9(t.duration):e.extension.toUpperCase()})]})';
  if (!html.includes(eeRowRightOrig)) throw new Error('Missing EE playCount badge hook point');
  html = html.replace(eeRowRightOrig, eeRowRightPatch);

  // 18. Mount Transparent 8-Tile Hub at the top of DE Videos slide (NOT in Songs)
  const deVideosMountOrig =
    'Math.abs(+qi)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Saved Videos`})';
  const deVideosMountPatch =
    'Math.abs(+qi)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsx)(`div`,{className:`px-3 pt-3 pb-2`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Saved Videos`})';
  if (!html.includes(deVideosMountOrig)) throw new Error('Missing deVideosMount hook point');
  html = html.replace(deVideosMountOrig, deVideosMountPatch);

  // 19. Add Video-to-MP3 & monochrome Favorite Heart buttons on each video row in DE Videos tab
  const deVidRowOrig =
    'style:t?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-xs font-medium tabular-nums text-zinc-300/80`,children:c})]})]})]},e.id)})})]})})';
  const deVidRowPatch =
    'style:t?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-xs font-medium tabular-nums text-zinc-300/80`,children:c})]})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-11 shrink-0 items-center justify-center rounded-xl px-1.5 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)})})]})})';
  if (!html.includes(deVidRowOrig)) throw new Error('Missing deVidRow hook point');
  html = html.replace(deVidRowOrig, deVidRowPatch);

  // 20. Add monochrome Favorite Heart button in uE VideoPlayer + record video history
  const uEFavOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>void vn(),"aria-label":`Cast video`,title:`Cast / Screen Mirror`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(we,{className:`h-5 w-5`})})';
  const uEFavPatch =
    '(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`}),' +
    uEFavOrig;
  if (!html.includes(uEFavOrig)) throw new Error('Missing uEFav hook point');
  html = html.replace(uEFavOrig, uEFavPatch);

  const uEPlayOrig = 'onPlay:()=>{w(!0),ke(!1),je(null)},';
  const uEPlayPatch =
    'onPlay:()=>{w(!0),ke(!1),je(null),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.recordVideoHistory&&window.__NEXUS_HUB__.recordVideoHistory(e,(l.current&&l.current.currentTime)||0,(l.current&&l.current.duration)||D||0)},';
  if (!html.includes(uEPlayOrig)) throw new Error('Missing uEPlay hook point');
  html = html.replace(uEPlayOrig, uEPlayPatch);

  const uETimeOrig =
    'onTimeUpdate:e=>{let t=performance.now();(le||Qt||_e||t-We.current>=950)&&(We.current=t,E(e.currentTarget.currentTime))},';
  const uETimePatch =
    'onTimeUpdate:ev=>{let t=performance.now(),__thr=le||Qt||_e?250:950;t-We.current>=__thr&&(We.current=t,E(ev.currentTarget.currentTime),LT(D||(ev.currentTarget&&ev.currentTarget.duration)||0,ev.currentTarget.currentTime||0,!ev.currentTarget.paused,P||1)),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.recordVideoHistory&&window.__NEXUS_HUB__.recordVideoHistory(e,ev.currentTarget.currentTime||0,ev.currentTarget.duration||D||0)},';
  if (!html.includes(uETimeOrig)) throw new Error('Missing uETime hook point');
  html = html.replace(uETimeOrig, uETimePatch);

  // 21. Sync eD controls at a standalone statement boundary & mount Transparent 8-Tile Hub at the top of Internal File Manager root
  const edSyncOrig =
    'default:return(0,$.jsx)(He,{className:`h-5 w-5 text-zinc-400`})}};return(0,$.jsxs)(`div`,{className:`flex h-full flex-col text-zinc-100';
  const edSyncPatch =
    'default:return(0,$.jsx)(He,{className:`h-5 w-5 text-zinc-400`})}};(0,L.useEffect)(()=>{let __nh=window.__NEXUS_HUB__;__nh&&__nh.syncEdControls&&__nh.syncEdControls({openFolder:te,setFilter:ne,openVideo:pe})},[]);return(0,$.jsxs)(`div`,{className:`flex h-full flex-col text-zinc-100';
  if (!html.includes(edSyncOrig)) throw new Error('Missing edSync hook point');
  html = html.replace(edSyncOrig, edSyncPatch);

  const edRootOrig = '!ze&&M===``&&(0,$.jsxs)(`section`,{"aria-label":`Recent audio files and PDFs`,';
  const edRootPatch =
    '!ze&&M===``&&(0,$.jsx)(`div`,{className:`px-4 pt-3 pb-1`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}}),' +
    edRootOrig;
  if (!html.includes(edRootOrig)) throw new Error('Missing edRoot hook point');
  html = html.replace(edRootOrig, edRootPatch);

  // 22. Boost audio/video player responsiveness: smaller initial WASM audio chunk, rAF-coalesced high-sensitivity touch gestures, and zero GPU-stalling video overlay blurs
  const aeSizesOrig = 'var $T=48e3,eE=4,tE=20,nE=45,rE=20,iE=3,';
  const aeSizesPatch = 'var $T=48e3,eE=2.5,tE=10,nE=36,rE=16,iE=3,';
  if (!html.includes(aeSizesOrig)) throw new Error('Missing aE sizes hook point');
  html = html.replace(aeSizesOrig, aeSizesPatch);

  const snCnOrig =
    'Sn=e=>{var t;let n=Pt.current;if(!n.active||pe||it)return;let r=e.clientX-n.startX,i=e.clientY-n.startY,a=(t=c.current)==null?void 0:t.getBoundingClientRect(),o=(a==null?void 0:a.width)||Ft.w,s=(a==null?void 0:a.height)||Ft.h;if(n.mode===`none`){if(Math.abs(r)<16&&Math.abs(i)<16)return;n.mode=Math.abs(r)>Math.abs(i)*1.25?`seek`:(n.startX-((a==null?void 0:a.left)||0))/o<.45?`brightness`:`volume`}if(n.mode===`brightness`){let e=-i/Math.max(180,s*.55),t=Math.min(1,Math.max(.15,n.startBrightness+e));ne(t),Rt({type:`brightness`,label:`Brightness ${Math.round(t*100)}%`,pct:Math.round(t*100)},0)}else if(n.mode===`volume`){let e=-i/Math.max(180,s*.55),t=Math.min(1,Math.max(0,n.startVolume+e));te(t===0),A(t),Rt({type:`volume`,label:`Volume ${Math.round(t*100)}%`,pct:Math.round(t*100)},0)}else if(n.mode===`seek`){var u;let e=D||((u=l.current)==null?void 0:u.duration)||0;if(e>0){let t=r/Math.max(240,o)*Math.min(120,Math.max(40,e*.35)),i=Math.min(e,Math.max(0,n.startTime+t));n.previewTime=i;let a=Math.round(i-n.startTime);Rt({type:`seek`,label:`${n9(i)} (${a>=0?`+${a}s`:`${a}s`})`},0)}}},Cn=e=>{var t;let n=Pt.current;if(!n.active)return;if(Pt.current.active=!1,n.mode===`seek`){l.current&&(l.current.currentTime=n.previewTime,E(n.previewTime)),Rt({type:`seek`,label:n9(n.previewTime)},750);return}if(n.mode===`brightness`||n.mode===`volume`){Rt({type:n.mode,label:n.mode===`brightness`?`Brightness ${Math.round(N*100)}%`:`Volume ${Math.round(k*100)}%`,pct:n.mode===`brightness`?Math.round(N*100):Math.round(k*100)},750);return}if(pe||it)return;let r=(t=c.current)==null?void 0:t.getBoundingClientRect(),i=(r==null?void 0:r.width)||Ft.w,a=(e.clientX-((r==null?void 0:r.left)||0))/i,o=a<.33?`left`:a>.67?`right`:`center`,s=performance.now();o!==`center`&&Nt.current.side===o&&s-Nt.current.time<280?(Nt.current.time=0,cn(o===`left`?-10:10),Mt(o),window.setTimeout(()=>Mt(null),550)):(Nt.current={time:s,side:o},' +
    tapPatch +
    ')};';
  const snCnPatch =
    'Sn=e=>{var t;let n=Pt.current;if(!n.active||pe||it)return;let r=e.clientX-n.startX,i=e.clientY-n.startY,a=(t=c.current)==null?void 0:t.getBoundingClientRect(),o=(a==null?void 0:a.width)||Ft.w,s=(a==null?void 0:a.height)||Ft.h;if(n.mode===`none`){if(Math.abs(r)<7&&Math.abs(i)<7)return;n.mode=Math.abs(r)>Math.abs(i)*1.15?`seek`:(n.startX-((a==null?void 0:a.left)||0))/o<.45?`brightness`:`volume`}if(n.mode===`brightness`){let e=-i/Math.max(150,s*.48),t=Math.min(1,Math.max(.15,n.startBrightness+e));n.__nextB=t}else if(n.mode===`volume`){let e=-i/Math.max(150,s*.48),t=Math.min(1,Math.max(0,n.startVolume+e));n.__nextV=t;if(l.current){l.current.muted=t===0,l.current.volume=t}if(et.current&&et.current.setVolume)et.current.setVolume(t)}else if(n.mode===`seek`){var u;let e=D||((u=l.current)==null?void 0:u.duration)||0;if(e>0){let t=r/Math.max(220,o)*Math.min(160,Math.max(45,e*.4)),i=Math.min(e,Math.max(0,n.startTime+t));n.previewTime=i}}if(!window.__kdHudRaf){window.__kdHudRaf=requestAnimationFrame(()=>{window.__kdHudRaf=0;let p=Pt.current;if(!p.active)return;if(p.mode===`brightness`&&p.__nextB!=null){ne(p.__nextB),Rt({type:`brightness`,label:`Brightness ${Math.round(p.__nextB*100)}%`,pct:Math.round(p.__nextB*100)},0)}else if(p.mode===`volume`&&p.__nextV!=null){te(p.__nextV===0),A(p.__nextV),Rt({type:`volume`,label:`Volume ${Math.round(p.__nextV*100)}%`,pct:Math.round(p.__nextV*100)},0)}else if(p.mode===`seek`){let d=Math.round(p.previewTime-p.startTime);Rt({type:`seek`,label:`${n9(p.previewTime)} (${d>=0?`+${d}s`:`${d}s`})`},0)}})}},Cn=e=>{var t;let n=Pt.current;if(!n.active)return;if(window.__kdHudRaf){cancelAnimationFrame(window.__kdHudRaf),window.__kdHudRaf=0}if(Pt.current.active=!1,n.mode===`seek`){l.current&&(l.current.currentTime=n.previewTime,E(n.previewTime)),Rt({type:`seek`,label:n9(n.previewTime)},700);return}if(n.mode===`brightness`&&n.__nextB!=null){ne(n.__nextB),Rt({type:`brightness`,label:`Brightness ${Math.round(n.__nextB*100)}%`,pct:Math.round(n.__nextB*100)},700);return}if(n.mode===`volume`&&n.__nextV!=null){te(n.__nextV===0),A(n.__nextV),Rt({type:`volume`,label:`Volume ${Math.round(n.__nextV*100)}%`,pct:Math.round(n.__nextV*100)},700);return}if(n.mode===`brightness`||n.mode===`volume`){Rt({type:n.mode,label:n.mode===`brightness`?`Brightness ${Math.round(N*100)}%`:`Volume ${Math.round(k*100)}%`,pct:n.mode===`brightness`?Math.round(N*100):Math.round(k*100)},700);return}if(pe||it)return;let r=(t=c.current)==null?void 0:t.getBoundingClientRect(),i=(r==null?void 0:r.width)||Ft.w,a=(e.clientX-((r==null?void 0:r.left)||0))/i,o=a<.33?`left`:a>.67?`right`:`center`,s=performance.now();o!==`center`&&Nt.current.side===o&&s-Nt.current.time<240?(Nt.current.time=0,cn(o===`left`?-10:10),Mt(o),window.setTimeout(()=>Mt(null),500)):(Nt.current={time:s,side:o},' +
    tapPatch +
    ')};';
  if (!html.includes(snCnOrig)) throw new Error('Missing Sn/Cn hook point');
  html = html.replace(snCnOrig, snCnPatch);

  for (const [bOrig, bPatch] of [
    ['rounded-full bg-black/70 px-3 py-1.5 text-[11px] text-zinc-200 backdrop-blur', 'rounded-full bg-black/80 px-3 py-1.5 text-[11px] text-zinc-200'],
    ['rounded-full border border-white/15 bg-black/70 px-4 py-2 text-xs font-medium text-white backdrop-blur-md', 'rounded-full border border-white/15 bg-black/80 px-4 py-2 text-xs font-medium text-white'],
    ['rounded-full bg-black/55 px-5 py-3 text-white backdrop-blur-sm ${At===`left`?`left-8`:`right-8`}', 'rounded-full bg-black/75 px-5 py-3 text-white ${At===`left`?`left-8`:`right-8`}'],
    ['rounded-2xl border border-white/15 bg-black/75 px-4 py-3 text-white shadow-2xl backdrop-blur-md', 'rounded-2xl border border-white/15 bg-black/85 px-4 py-3 text-white shadow-2xl'],
    ['rounded-full border border-white/15 bg-black/80 px-4 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-md', 'rounded-full border border-white/15 bg-black/85 px-4 py-1.5 text-xs font-medium text-white shadow-xl'],
  ]) {
    if (!html.includes(bOrig)) throw new Error(`Missing uE blur hook: ${bOrig}`);
    html = html.replace(bOrig, bPatch);
  }

  // 23. Add Video to MP3 button beside Add Video in Saved Videos header (links & browser removed)
  const vidHdrActionOrig =
    '(0,$.jsxs)(`div`,{className:`flex items-center gap-2`,children:[(0,$.jsx)(`input`,{ref:oi,';
  const vidHdrActionPatch =
    '(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToMp3&&window.__NEXUS_HUB__.openVideoToMp3()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:`6`,cy:`18`,r:`3`}),(0,$.jsx)(`circle`,{cx:`18`,cy:`16`,r:`3`})]}),(0,$.jsx)(`span`,{children:`Video to MP3`})]}),(0,$.jsx)(`input`,{ref:oi,';
  if (!html.includes(vidHdrActionOrig)) throw new Error('Missing vidHdrAction hook point');
  html = html.replace(vidHdrActionOrig, vidHdrActionPatch);

  // 24. Add 1-tap Rescan button in top header beside Search & Settings (no AI or Grid View buttons)
  const topHeaderBtnsOrig =
    '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,';
  const topHeaderBtnsPatch =
    '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountHeaderClock&&window.__NEXUS_HUB__.mountHeaderClock(el)},onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},"aria-label":`Open Clock and Music Alarms`,title:`Clock & Music Alarms`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/10`}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{lt&&lt()},"aria-label":`Rescan phone songs, tags, folders and names`,title:`Rescan Songs, Tags & Folders`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0 ${C||w?`animate-spin`:``}`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8`}),(0,$.jsx)(`path`,{d:`M21 3v5h-5`})]}),(0,$.jsx)(`span`,{className:`hidden sm:inline`,children:C||w?`Scanning`:`Rescan`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,';
  if (!html.includes(topHeaderBtnsOrig)) throw new Error('Missing topHeaderBtns hook point');
  html = html.replace(topHeaderBtnsOrig, topHeaderBtnsPatch);

  // 25. Add Transparent Lines Color & Letter Color studio buttons in Player Settings, plus Data Saver, Main Opener & Screen Layout controls
  const settingsLineAnchorOrig =
    '!F&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),T(`wallpapers`)},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsx)(tn,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`4K / GIF Wallpapers`})]})';
  const settingsLineAnchorPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLetterColorModal&&window.__NEXUS_HUB__.openLetterColorModal()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{"data-nexus-letter-keep":`true`,className:`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold leading-none`,style:{borderColor:`var(--nexus-text-hex, #ffffff)`,color:`var(--nexus-text-hex, #ffffff)`},children:`A`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Letter Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`App text & font color`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLineColorModal&&window.__NEXUS_HUB__.openLineColorModal()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`h-5 w-5 shrink-0 rounded-full border border-white/40`,style:{backgroundColor:`var(--nexus-line-hex, #ffffff)`}}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Line Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Transparent borders & dividers`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDataSaverModal&&window.__NEXUS_HUB__.openDataSaverModal()},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-emerald-300`,children:`KB`}),(0,$.jsx)(`span`,{children:`Flexible Data Saver`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Flexible`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.requestSetAsMainOpener&&window.__NEXUS_HUB__.requestSetAsMainOpener(Nt)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-zinc-300`,children:`DEF`}),(0,$.jsx)(`span`,{children:`Main File Opener (PDF · Songs · Video)`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Default`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Ct&&Ct(bt===`auto`?`pc`:bt===`pc`?`android`:`auto`)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-zinc-300`,children:`UI`}),(0,$.jsx)(`span`,{children:`Screen Layout Mode`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:bt===`pc`?`PC`:bt===`android`?`Android`:`Auto`})]}),' +
    settingsLineAnchorOrig;
  if (!html.includes(settingsLineAnchorOrig)) throw new Error('Missing Player Settings line color anchor');
  html = html.replace(settingsLineAnchorOrig, settingsLineAnchorPatch);

  // 25b. Add Data Saver & Main Opener buttons right above Backup & App Upgrades inside Storage & Permissions (vT)
  const vtUpgradesOrig =
    ',(0,$.jsxs)(`div`,{className:`space-y-2.5 border-t border-zinc-800/80 pt-4`,children:[(0,$.jsx)(`p`,{className:`text-xs font-medium text-amber-300/90`,children:`Backup & App Upgrades`})';
  const vtUpgradesPatch =
    ',(0,$.jsxs)(`div`,{className:`grid grid-cols-1 gap-2 sm:grid-cols-2 pt-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{t(),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDataSaverModal&&window.__NEXUS_HUB__.openDataSaverModal()},className:`flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:`Flexible Data Saver`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{t(),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.requestSetAsMainOpener&&window.__NEXUS_HUB__.requestSetAsMainOpener()},className:`flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:`Main Opener (PDF/Audio/Video)`})]})' +
    vtUpgradesOrig;
  if (!html.includes(vtUpgradesOrig)) throw new Error('Missing vT Backup & App Upgrades anchor');
  html = html.replace(vtUpgradesOrig, vtUpgradesPatch);

  // 26. Set Batman cover image as web favicon, touch icon & OpenGraph cover
  html = html.split('<link rel="icon" type="image/png" href="./favicon.png" />').join('<link rel="icon" type="image/jpeg" href="./batman-cover.jpg" /><meta property="og:image" content="./batman-cover.jpg" />');
  html = html.split('<link rel="apple-touch-icon" href="./apple-touch-icon.png" />').join('<link rel="apple-touch-icon" href="./batman-cover.jpg" />');

  // 27. Replace procedural fallback cover MT(), harden PT() decode & Android Binder/MediaMetadata size limits, and fix async MediaSession artwork race
  const mtOrig =
    'function MT(){if(jT)return jT;if(typeof document>`u`)return null;try{let e=document.createElement(`canvas`);e.width=512,e.height=512;let t=e.getContext(`2d`);if(!t)return null;let n=t.createLinearGradient(0,0,512,512);n.addColorStop(0,`#1f1932`),n.addColorStop(.55,`#111827`),n.addColorStop(1,`#09090b`),t.fillStyle=n,t.fillRect(0,0,512,512);let r=t.createRadialGradient(256,256,25.6,256,256,225.28);return r.addColorStop(0,`rgba(249, 115, 22, 0.28)`),r.addColorStop(1,`rgba(249, 115, 22, 0)`),t.fillStyle=r,t.fillRect(0,0,512,512),t.fillStyle=`#fde68a`,t.strokeStyle=`#fde68a`,t.lineCap=`round`,t.lineJoin=`round`,t.beginPath(),t.ellipse(214,338,38,28,-.35,0,Math.PI*2),t.fill(),t.lineWidth=22,t.beginPath(),t.moveTo(242,330),t.lineTo(242,162),t.lineTo(324,146),t.lineTo(324,186),t.lineTo(242,202),t.stroke(),jT=e.toDataURL(`image/png`),jT}catch{return null}}';
  const mtPatch =
    'function MT(){if(jT)return jT;let __kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.getDefaultCoverDataUrl&&!window.__nxCoverReq){window.__nxCoverReq=!0;__kb.getDefaultCoverDataUrl().then(d=>{if(d)jT=d}).catch(()=>{})}try{return new URL(`./batman-cover.jpg`,window.location.href).href}catch{return`./batman-cover.jpg`}}';
  if (!html.includes(mtOrig)) throw new Error('Missing MT hook point');
  html = html.replace(mtOrig, mtPatch);

  const ptOrig =
    'async function PT(e){let t=AT.get(e);if(t)return t;try{let t=URL.createObjectURL(e);try{let n=await new Promise((e,n)=>{let r=new Image;r.onload=()=>e(r),r.onerror=()=>n(Error(`Failed to decode cover art`)),r.src=t}),r=document.createElement(`canvas`);r.width=720,r.height=720;let i=r.getContext(`2d`);if(!i)return null;let a=Math.max(720/n.naturalWidth,720/n.naturalHeight),o=n.naturalWidth*a,s=n.naturalHeight*a,c=(720-o)/2,l=(720-s)/2;i.fillStyle=`#09090b`,i.fillRect(0,0,720,720),i.drawImage(n,c,l,o,s);let u=r.toDataURL(`image/jpeg`,.9);return AT.set(e,u),u}finally{URL.revokeObjectURL(t)}}catch{return null}}';
  const ptPatch =
    'var __nxPtPending=new WeakMap;async function __nxSniffImgMime(e){try{let t=new Uint8Array(await e.slice(0,16).arrayBuffer());if(t.length>=3&&t[0]===255&&t[1]===216&&t[2]===255)return`image/jpeg`;if(t.length>=4&&t[0]===137&&t[1]===80&&t[2]===78&&t[3]===71)return`image/png`;if(t.length>=4&&t[0]===71&&t[1]===73&&t[2]===70&&t[3]===56)return`image/gif`;if(t.length>=12&&t[0]===82&&t[1]===73&&t[2]===70&&t[3]===70&&t[8]===87&&t[9]===69&&t[10]===66&&t[11]===80)return`image/webp`;if(t.length>=2&&t[0]===66&&t[1]===77)return`image/bmp`}catch{}let t=(e&&e.type?String(e.type):``).trim().toLowerCase();return t===`image/jpg`?`image/jpeg`:t&&t.startsWith(`image/`)?t:`image/jpeg`}async function PT(e){if(!e||!(e instanceof Blob)||e.size<=0)return null;let t=AT.get(e);if(t)return t;let n=__nxPtPending.get(e);if(n)return n;let r=(async()=>{try{let t=await __nxSniffImgMime(e),n=e.type===t?e:new Blob([e],{type:t}),r=null,i=null,a=0,o=0;try{let e=URL.createObjectURL(n);try{i=await new Promise((t,n)=>{let r=new Image;r.onload=()=>r.naturalWidth>0&&r.naturalHeight>0?t(r):n(Error(`Empty image`)),r.onerror=()=>n(Error(`Failed to decode cover art`)),r.src=e}),a=i.naturalWidth,o=i.naturalHeight}finally{URL.revokeObjectURL(e)}}catch{if(typeof createImageBitmap==`function`)try{r=await createImageBitmap(n),r&&r.width>0&&r.height>0?(a=r.width,o=r.height):(r&&r.close(),r=null)}catch{r=null}if(!r&&typeof FileReader<`u`)try{let e=await new Promise((e,t)=>{let r=new FileReader;r.onload=()=>typeof r.result==`string`?e(r.result):t(Error(`Bad FileReader`)),r.onerror=()=>t(Error(`FileReader fail`)),r.readAsDataURL(n)});i=await new Promise((t,n)=>{let r=new Image;r.onload=()=>r.naturalWidth>0&&r.naturalHeight>0?t(r):n(Error(`Empty dataUrl`)),r.onerror=()=>n(Error(`Failed dataUrl decode`)),r.src=e}),a=i.naturalWidth,o=i.naturalHeight}catch{}}let s=r||i;if(!s||a<=0||o<=0)return null;let c=(e,t)=>{let n=document.createElement(`canvas`);n.width=e,n.height=e;let r=n.getContext(`2d`);if(!r)return null;let i=Math.max(e/a,e/o),c=a*i,l=o*i,u=(e-c)/2,d=(e-l)/2;r.fillStyle=`#09090b`,r.fillRect(0,0,e,e),r.drawImage(s,u,d,c,l);let f=null;for(let e of t){let t=n.toDataURL(`image/jpeg`,e);if(f=t,t&&t.length<=125e3)return t}return f};try{let t=c(512,[.85,.72,.58]);return t&&t.length>125e3&&(t=c(384,[.76,.62])),t&&t.length>125e3&&(t=c(256,[.72])),t&&AT.set(e,t),t}finally{r&&r.close()}}catch{return null}finally{__nxPtPending.delete(e)}})();return __nxPtPending.set(e,r),r}';
  if (!html.includes(ptOrig)) throw new Error('Missing PT hook point');
  html = html.replace(ptOrig, ptPatch);

  const ftOrig =
    'artworkBase64:l||void 0,preferHardwareDecoder:!0,isVideo:!1';
  const ftPatch =
    'artworkBase64:(d&&d.startsWith(`data:`)?d:l)||void 0,preferHardwareDecoder:!0,isVideo:!!e.isVideo';
  if (!html.includes(ftOrig)) throw new Error('Missing FT artworkBase64 hook point');
  html = html.replace(ftOrig, ftPatch);
  html = html.split('/pwa-192x192.png').join('./batman-cover.jpg').split('/pwa-512x512.png').join('./batman-cover.jpg');

  // 27b. Pre-warm PT(coverBlob) on track start and decouple async artwork decode from ce/ue/A cancellations in MediaSession useEffect
  const xrArtOrig =
    'IT({preferHardwareDecoder:T===`HW`,decoderMode:T,isVideo:!1,title:x}),E9({keepScreenOn:!1,preferHighRes:!0}),FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:w});';
  const xrArtPatch =
    'IT({preferHardwareDecoder:T===`HW`,decoderMode:T,isVideo:!1,title:x}),E9({keepScreenOn:!1,preferHighRes:!0});if(w||!(g!=null&&g.coverBlob)){FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:w})}else{PT(g.coverBlob).then(__u=>{if(__u&&Cn.current===e)FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:__u})}).catch(()=>{})}';
  if (!html.includes(xrArtOrig)) throw new Error('Missing xrArt hook point');
  html = html.replace(xrArtOrig, xrArtPatch);

  const orEffectOrig =
    'let Or=z?(e=A[z])==null?void 0:e.coverBlob:void 0,kr=z?!!((t=A[z])!=null&&t.isFavorite):!1,Ar=z?((n=A[z])==null?void 0:n.title)||((r=Vn.find(e=>e.id===z))==null?void 0:r.name.replace(/\\.[^.]+$/,``))||`NEXUS #1`:``,jr=z?((i=A[z])==null?void 0:i.artist)||`<unknown>`:``,Mr=z&&((a=A[z])==null?void 0:a.album)||``,Nr=z&&((o=A[z])==null?void 0:o.duration)||0;(0,L.useEffect)(()=>{var e,t,n;if(!z){zT();return}let r=!1,i=ue>0?ue:(e=P.current)!=null&&e.duration&&Number.isFinite(P.current.duration)?P.current.duration:Nr,a=(t=A[z])!=null&&t.isAudiobook?ye:Se.playbackSpeed,o=NT(Or);return FT({title:Ar,artist:jr,album:Mr,isPlaying:ce,isFavorite:kr,durationSec:i,positionSec:((n=P.current)==null?void 0:n.currentTime)||0,playbackRate:a,artworkDataUrl:o}),Or&&!o&&(async()=>{var e,t;let n=await PT(Or);if(r||!n)return;let i=ue>0?ue:(e=P.current)!=null&&e.duration&&Number.isFinite(P.current.duration)?P.current.duration:Nr;await FT({title:Ar,artist:jr,album:Mr,isPlaying:ce,isFavorite:kr,durationSec:i,positionSec:((t=P.current)==null?void 0:t.currentTime)||0,playbackRate:a,artworkDataUrl:n})})(),()=>{r=!0}},[z,Ar,jr,Mr,Or,kr,Nr,A,ce,ue,ye,Se.playbackSpeed]);';
  const orEffectPatch =
    'let Or=z?(e=A[z])==null?void 0:e.coverBlob:void 0,kr=z?!!((t=A[z])!=null&&t.isFavorite):!1,Ar=z?((n=A[z])==null?void 0:n.title)||((r=Vn.find(e=>e.id===z))==null?void 0:r.name.replace(/\\.[^.]+$/,``))||`NEXUS #1`:``,jr=z?((i=A[z])==null?void 0:i.artist)||`<unknown>`:``,Mr=z&&((a=A[z])==null?void 0:a.album)||``,Nr=z&&((o=A[z])==null?void 0:o.duration)||0,[__nxArtState,__setNxArtState]=(0,L.useState)(null);(0,L.useEffect)(()=>{let __c=!1;if(!z||!Or){__setNxArtState(null);return}let __cached=NT(Or);if(__cached){__setNxArtState({id:z,blob:Or,url:__cached});return}PT(Or).then(__u=>{if(!__c&&__u)__setNxArtState({id:z,blob:Or,url:__u})}).catch(()=>{});return()=>{__c=!0}},[z,Or]);(0,L.useEffect)(()=>{var e,t,n;if(!z){zT();return}let r=!1,i=ue>0?ue:(e=P.current)!=null&&e.duration&&Number.isFinite(e.duration)?e.duration:Nr,a=(t=A[z])!=null&&t.isAudiobook?ye:Se.playbackSpeed,o=NT(Or)||(__nxArtState&&__nxArtState.id===z&&__nxArtState.blob===Or?__nxArtState.url:null);if(o||!Or){FT({title:Ar,artist:jr,album:Mr,isPlaying:ce,isFavorite:kr,durationSec:i,positionSec:((n=P.current)==null?void 0:n.currentTime)||0,playbackRate:a,artworkDataUrl:o});return}let __tm=window.setTimeout(()=>{if(r)return;let __e,__n,__i=ue>0?ue:(__e=P.current)!=null&&__e.duration&&Number.isFinite(__e.duration)?__e.duration:Nr;FT({title:Ar,artist:jr,album:Mr,isPlaying:ce,isFavorite:kr,durationSec:__i,positionSec:((__n=P.current)==null?void 0:__n.currentTime)||0,playbackRate:a,artworkDataUrl:null})},140);return()=>{r=!0,window.clearTimeout(__tm)}},[z,Ar,jr,Mr,Or,kr,Nr,A,ce,ue,ye,Se.playbackSpeed,__nxArtState]);';
  if (!html.includes(orEffectOrig)) throw new Error('Missing orEffect hook point');
  html = html.replace(orEffectOrig, orEffectPatch);

  // 28. Wire uE VideoPlayer into full MediaNotification, MediaSession & PC Workflow controls + natural screen-off sleep
  const ueLifeOrig =
    '(0,L.useEffect)(()=>{if(e)return()=>{E9({keepScreenOn:!1,preferHighRes:!0})}},[e]),';
  const ueLifePatch =
    '(0,L.useEffect)(()=>{if(e)return()=>{E9({keepScreenOn:!1,preferHighRes:!0}),zT()}},[e]),(0,L.useEffect)(()=>{if(!e){window.__NEXUS_CLOSE_VIDEO__=null,window.__NEXUS_VIDEO_PLAYER_CONTROLS__=null;return}window.__NEXUS_CLOSE_VIDEO__=()=>{i&&i()};window.__NEXUS_VIDEO_PLAYER_CONTROLS__={togglePlayPause:sn,seekDelta:cn,adjustVolume:d=>{let nv=Math.min(1,Math.max(0,(l.current?l.current.volume:k)+d));te(nv===0),A(nv),l.current&&(l.current.muted=nv===0,l.current.volume=nv),et.current&&et.current.setVolume&&et.current.setVolume(nv)},toggleMute:()=>{let m=l.current?!l.current.muted:!0;te(m),l.current&&(l.current.muted=m),et.current&&et.current.setVolume&&et.current.setVolume(m?0:k)},togglePiP:_n,toggleFullscreen:()=>{try{document.fullscreenElement?document.exitFullscreen():c.current&&c.current.requestFullscreen&&c.current.requestFullscreen()}catch{}}};let vn=e.name.replace(/\\.[^.]+$/,``),v=l.current,dur=D>0?D:(v&&Number.isFinite(v.duration)&&v.duration)||e.durationSec||0,pos=(v&&v.currentTime)||0,fav=!!(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isVideoFavorite&&window.__NEXUS_HUB__.isVideoFavorite(e.id)),push=()=>{let cv=l.current,nf=!!(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isVideoFavorite&&window.__NEXUS_HUB__.isVideoFavorite(e.id));FT({title:vn,artist:`NEXUS #1 Video`,album:`Saved Videos`,isPlaying:cv?!cv.paused:C,isFavorite:nf,durationSec:D>0?D:(cv&&Number.isFinite(cv.duration)&&cv.duration)||e.durationSec||0,positionSec:(cv&&cv.currentTime)||0,playbackRate:P||1,artworkDataUrl:MT(),isVideo:!0})};FT({title:vn,artist:`NEXUS #1 Video`,album:`Saved Videos`,isPlaying:C,isFavorite:fav,durationSec:dur,positionSec:pos,playbackRate:P||1,artworkDataUrl:MT(),isVideo:!0});let onPlay=()=>{l.current&&l.current.paused&&sn()},onPause=()=>{l.current&&!l.current.paused&&sn()},onSeekTo=s=>{if(l.current){l.current.currentTime=Math.max(0,s),E(l.current.currentTime),LT(D||(l.current&&l.current.duration)||0,l.current.currentTime,!l.current.paused,P||1)}},onFav=()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.toggleVideoFavorite&&(window.__NEXUS_HUB__.toggleVideoFavorite(e.id),push())},onStop=()=>{try{l.current&&(l.current.pause(),l.current.currentTime=0)}catch{}w(!1),E(0),zT()},onSleep=()=>{try{l.current&&!l.current.paused&&l.current.pause()}catch{}w(!1),E9({keepScreenOn:!1,preferHighRes:!0}),zT()};if(`mediaSession`in navigator){let b=(a,fn)=>{try{navigator.mediaSession.setActionHandler(a,fn)}catch{}};b(`play`,onPlay),b(`pause`,onPause),b(`previoustrack`,un),b(`nexttrack`,dn),b(`stop`,onStop),b(`seekto`,d=>{typeof d.seekTime==`number`&&onSeekTo(d.seekTime)}),b(`seekbackward`,d=>onSeekTo(((l.current&&l.current.currentTime)||0)-(d.seekOffset||10))),b(`seekforward`,d=>onSeekTo(((l.current&&l.current.currentTime)||0)+(d.seekOffset||10)))}let unsub=WT({onPlay,onPause,onPrev:un,onNext:dn,onFavorite:onFav,onSeekTo,onStop,onSystemSleep:onSleep}),__kb=window.__KURODECK_VIDEO_BRIDGE__,unSleep=__kb&&__kb.registerSystemSleepHandler?__kb.registerSystemSleepHandler(onSleep):null;return()=>{window.__NEXUS_CLOSE_VIDEO__=null,window.__NEXUS_VIDEO_PLAYER_CONTROLS__=null,unsub(),unSleep&&unSleep()}},[e,C,D,P]),';
  if (!html.includes(ueLifeOrig)) throw new Error('Missing uE lifecycle MediaNotification hook point');
  html = html.replace(ueLifeOrig, ueLifePatch);

  // 29. Auto-add phone songs on boot (requesting 1-tap runtime audio & notification permission cleanly on startup, never mid-playback)
  const bootScanOrig =
    'if(x9()){let t=await S9();if(e)return;let r=!!(l.displayOverOtherApps&&t.overlayGranted);if(t.allFilesGranted!==l.allFilesAccess||t.granted!==l.musicAndAudio||r!==l.displayOverOtherApps){let e={...l,musicAndAudio:t.granted||l.musicAndAudio,allFilesAccess:t.allFilesGranted||l.allFilesAccess,displayOverOtherApps:r};D(e),D5(e)}if(RT(r),t.granted||t.allFilesGranted){if(et(!0),C.length>0&&(await new Promise(e=>setTimeout(e,1400)),e))return;let t=await A9({includeVideos:!1});if(!e&&t){let e=n(t.entries,P),r=Array.from(new Set([...t.folders,...F])).sort(N7),i=e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`),a=r.join(`|`),o=!1;h(t=>t.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===i?t:(o=!0,e)),_(e=>e.join(`|`)===a?e:r),I=!0,(o||C.length===0)&&k5(t.entries,t.folders,`native`,t.rootName)}}}';
  const bootScanPatch =
    'if(x9()){let t=await S9();if(e)return;if(!t.granted&&!t.allFilesGranted){t=await C9(!1,__nxIncVid());if(e)return}try{let __mn=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.MediaNotification;__mn&&__mn.requestNotificationPermission&&await __mn.requestNotificationPermission()}catch{}if(e)return;window.__NEXUS_ALL_FILES_GRANTED__=!!t.allFilesGranted;try{window.dispatchEvent(new CustomEvent(`nexus:perms-updated`))}catch{}let r=!!(l.displayOverOtherApps&&t.overlayGranted);if(!!t.allFilesGranted!==l.allFilesAccess||!!t.granted!==l.musicAndAudio||r!==l.displayOverOtherApps){let e={...l,musicAndAudio:!!t.granted,photosAndVideos:!!(t.granted||t.videoGranted||t.allFilesGranted),allFilesAccess:!!t.allFilesGranted,displayOverOtherApps:r};D(e),D5(e)}if(RT(r),t.granted||t.allFilesGranted||(__nxIncVid()&&t.videoGranted)){et(!0);let t=await A9({includeVideos:__nxIncVid()});if(!e&&t&&t.permissionGranted!==!1&&(t.entries.length>0||C.length===0)){let e=n(t.entries,P),r=Array.from(new Set([...t.folders,...F])).sort(N7),i=e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`),a=r.join(`|`),o=!1;h(t=>t.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===i?t:(o=!0,e)),_(e=>e.join(`|`)===a?e:r),I=!0,(o||C.length===0)&&k5(t.entries,t.folders,`native`,t.rootName)}}else{et(!1)}}';
  if (!html.includes(bootScanOrig)) throw new Error('Missing bootScan hook point');
  html = html.replace(bootScanOrig, bootScanPatch);

  // 30. Keep focus/visibility sync active on Android whenever permissions are granted (debounced so notification/focus changes never spam scans)
  const syncWatchOrig =
    '(0,L.useEffect)(()=>{if(!v||b||!E.realTimeSyncEnabled){xn(!1);return}let e=a9(v,()=>{$n()});xn(e.active);let t=setInterval(()=>{$n()},6e3),n=()=>void $n(),r=()=>{document.visibilityState===`visible`&&$n()};return window.addEventListener(`focus`,n),document.addEventListener(`visibilitychange`,r),()=>{e.disconnect(),xn(!1),clearInterval(t),window.removeEventListener(`focus`,n),document.removeEventListener(`visibilitychange`,r)}},[v,b,E.realTimeSyncEnabled,$n]);';
  const syncWatchPatch =
    '(0,L.useEffect)(()=>{if(x9()&&$e&&!v){let n=()=>void $n(),r=()=>{document.visibilityState===`visible`&&$n()};return window.addEventListener(`focus`,n),document.addEventListener(`visibilitychange`,r),()=>{window.removeEventListener(`focus`,n),document.removeEventListener(`visibilitychange`,r)}}if(!v||b||!E.realTimeSyncEnabled){xn(!1);return}let e=a9(v,()=>{$n()});xn(e.active);let t=setInterval(()=>{$n()},6e3),n=()=>void $n(),r=()=>{document.visibilityState===`visible`&&$n()};return window.addEventListener(`focus`,n),document.addEventListener(`visibilitychange`,r),()=>{e.disconnect(),xn(!1),clearInterval(t),window.removeEventListener(`focus`,n),document.removeEventListener(`visibilitychange`,r)}},[v,b,$e,E.realTimeSyncEnabled,$n]);';
  if (!html.includes(syncWatchOrig)) throw new Error('Missing syncWatch hook point');
  html = html.replace(syncWatchOrig, syncWatchPatch);

  // 31. Upgrade $n & rr (Rescan) to re-scan phone folders/positions/names, reconcile moved/renamed IDs cleanly, AND force full tag refresh!
  const rrOrig =
    'rr=(0,L.useCallback)(()=>{Zn.current.clear(),nt(e=>e+1),U(`Re-scanning all songs for original artwork & file dates...`)},[U])';
  const rrPatch =
    'rr=(0,L.useCallback)(async()=>{U(`Rescanning songs, tags, folders & filenames...`),C(!0);try{if(x9()){let pm=await S9();!pm.granted&&!pm.allFilesGranted&&(pm=await C9(!1,__nxIncVid())),pm&&(window.__NEXUS_ALL_FILES_GRANTED__=!!pm.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`)),D(p=>{let nx={...p,musicAndAudio:!!pm.granted,photosAndVideos:!!(pm.granted||pm.videoGranted||pm.allFilesGranted),allFilesAccess:!!pm.allFilesGranted};return D5(nx),nx}));let sc=await A9({includeVideos:__nxIncVid()});if(sc){let prev=Sn.current,nonNat=prev.filter(e=>!e.id.startsWith(`native:`)),prevNat=prev.filter(e=>e.id.startsWith(`native:`)),nextIds=new Set(sc.entries.map(e=>e.id)),prevIds=new Set(prevNat.map(e=>e.id)),removed=prevNat.filter(e=>!nextIds.has(e.id)),added=sc.entries.filter(e=>!prevIds.has(e.id)),remap=new Map,usedNew=new Set;for(let oldE of removed){let cand=added.find(ne=>!usedNew.has(ne.id)&&ne.size>0&&ne.size===oldE.size&&ne.lastModified===oldE.lastModified)||added.find(ne=>!usedNew.has(ne.id)&&ne.size>0&&ne.size===oldE.size)||added.find(ne=>!usedNew.has(ne.id)&&ne.name===oldE.name);if(cand){usedNew.add(cand.id),remap.set(oldE.id,cand.id);let om=We.current[oldE.id];if(om){let nm={...om,id:cand.id,folderPath:cand.folderPath,relativePath:cand.relativePath};let nxt={...We.current,[cand.id]:nm};delete nxt[oldE.id],We.current=nxt,await N5(nm),await P5(oldE.id),j(m=>{let cm={...m,[cand.id]:nm};return delete cm[oldE.id],cm})}}}if(remap.size>0){ae(q=>q.map(id=>remap.get(id)||id)),N(pls=>pls.map(pl=>{let ch=!1,tids=pl.trackIds.map(id=>{let r=remap.get(id);return r?(ch=!0,r):id});if(!ch)return pl;let npl={...pl,trackIds:tids};return I5(npl),npl})),Cn.current&&remap.has(Cn.current)&&(Cn.current=remap.get(Cn.current),oe(Cn.current))}let delIds=removed.filter(e=>!remap.has(e.id)).map(e=>e.id);delIds.length>0&&Qn(delIds);let merged=nonNat.length>0?[...sc.entries,...nonNat]:sc.entries;merged.sort((a,b)=>{let f=N7(a.folderPath,b.folderPath);return f===0?M7(a.name,b.name):f});let allFolders=Array.from(new Set([...sc.folders,...nonNat.map(e=>e.folderPath).filter(Boolean)])).sort(N7);h(merged),_(allFolders),et(!0),k5(sc.entries,sc.folders,`native`,sc.rootName)}}else if(v){await $n(v)}}catch{}finally{C(!1)}window.__NEXUS_FORCE_TAG_RESCAN__=!0,Zn.current.clear(),nt(e=>e+1)},[U,v,$n,Qn])';
  if (!html.includes(rrOrig)) throw new Error('Missing rr Rescan hook point');
  html = html.replace(rrOrig, rrPatch);

  // 32. Inside Zn hydration loop: when Rescan is active (window.__NEXUS_FORCE_TAG_RESCAN__), include all tracks & overwrite stale cached tags/art/dates with newly read values from disk!
  const hydFilterOrig =
    't=Vn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!t||(t.metaParserVersion??0)<4||tt>0&&(!t.duration||t.duration<=0||!t.hasCustomCover&&!t.coverBlob)}),n=Wn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!t||!t.coverBlob&&!t.hasCustomCover||!t.duration||t.duration<=0||!t.videoWidth||!t.videoHeight}),r=Hn.filter(e=>{var t;return!Zn.current.has(e.id)&&!((t=yt.current[e.id])!=null&&t.thumbnailUrl)});if(t.length===0&&n.length===0&&r.length===0)return;';
  const hydFilterPatch =
    't=Vn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!!window.__NEXUS_FORCE_TAG_RESCAN__||!t||(t.metaParserVersion??0)<4||tt>0&&(!t.duration||t.duration<=0||!t.hasCustomCover&&!t.coverBlob)}),n=Wn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!t||!t.coverBlob&&!t.hasCustomCover||!t.duration||t.duration<=0||!t.videoWidth||!t.videoHeight}),r=Hn.filter(e=>{var t;return!Zn.current.has(e.id)&&!((t=yt.current[e.id])!=null&&t.thumbnailUrl)});if(t.length===0&&n.length===0&&r.length===0){if(window.__NEXUS_FORCE_TAG_RESCAN__){window.__NEXUS_FORCE_TAG_RESCAN__=!1;U(`Rescan complete — 0 audio files found in storage`)}return}';
  if (!html.includes(hydFilterOrig)) throw new Error('Missing hydration filter hook point');
  html = html.replace(hydFilterOrig, hydFilterPatch);

  const hydDurOrig =
    'let a=!(n!=null&&n.duration)||n.duration<=0,[o,m]=await Promise.all([pw(i),a?Q7(i):Promise.resolve(n.duration||0)]);';
  const hydDurPatch =
    'let __ft=!!window.__NEXUS_FORCE_TAG_RESCAN__,a=__ft||!(n!=null&&n.duration)||n.duration<=0,[o,m]=await Promise.all([pw(i),a?Q7(i):Promise.resolve(n.duration||0)]);';
  if (!html.includes(hydDurOrig)) throw new Error('Missing hydration duration hook point');
  html = html.replace(hydDurOrig, hydDurPatch);

  const hydMetaOrig =
    'let m=p>0?p:(n==null?void 0:n.duration)||0,h=n!=null&&n.hasCustomCover?n.coverBlob:f||(n==null?void 0:n.coverBlob);if(!h&&!(n!=null&&n.hasCustomCover)){let e=p9(i.get(t.folderPath)||[]);if(e){let t=await m9(e);t&&(h=t)}}if(e)return;let g=Ye.current[t.name],_=g&&g>0?g:n!=null&&n.originalFileDate&&n.originalFileDate>0?n.originalFileDate:t.lastModified>0?t.lastModified:(n==null?void 0:n.addedAt)||Date.now(),v=g&&g>0?g:n!=null&&n.originalFileDate&&n.originalFileDate>0?n.originalFileDate:t.lastModified>0&&(!(n!=null&&n.addedAt)||n.addedAt>t.lastModified+5e3)?t.lastModified:(n==null?void 0:n.addedAt)||_,y={...n,id:t.id,title:(n==null?void 0:n.title)||r||t.name.replace(/\\.[^.]+$/,``),artist:n!=null&&n.artist&&n.artist!==`<unknown>`?n.artist:s||`<unknown>`,album:(n==null?void 0:n.album)||c||t.folderPath.split(`/`).pop()||``,genre:n!=null&&n.genre?n.genre:l||``,year:(n==null?void 0:n.year)??u,lyrics:(n==null?void 0:n.lyrics)||d,duration:m,coverBlob:h,';
  const hydMetaPatch =
    'let __ft=!!window.__NEXUS_FORCE_TAG_RESCAN__,m=p>0?p:(n==null?void 0:n.duration)||0,h=n!=null&&n.hasCustomCover?n.coverBlob:f||(__ft?void 0:(n==null?void 0:n.coverBlob));if(!h&&!(n!=null&&n.hasCustomCover)){let e=p9(i.get(t.folderPath)||[]);if(e){let t=await m9(e);t&&(h=t)}}if(e)return;let g=Ye.current[t.name],_=g&&g>0?g:(!__ft&&n!=null&&n.originalFileDate&&n.originalFileDate>0)?n.originalFileDate:t.lastModified>0?t.lastModified:(n==null?void 0:n.addedAt)||Date.now(),v=g&&g>0?g:(!__ft&&n!=null&&n.originalFileDate&&n.originalFileDate>0)?n.originalFileDate:t.lastModified>0&&(__ft||!(n!=null&&n.addedAt)||n.addedAt>t.lastModified+5e3)?t.lastModified:(n==null?void 0:n.addedAt)||_,y={...n,id:t.id,title:__ft?(r||t.name.replace(/\\.[^.]+$/,``)):((n==null?void 0:n.title)||r||t.name.replace(/\\.[^.]+$/,``)),artist:__ft?(s||`<unknown>`):(n!=null&&n.artist&&n.artist!==`<unknown>`?n.artist:s||`<unknown>`),album:__ft?(c||t.folderPath.split(`/`).pop()||``):((n==null?void 0:n.album)||c||t.folderPath.split(`/`).pop()||``),genre:__ft?(l||``):(n!=null&&n.genre?n.genre:l||``),year:__ft?(u??(n==null?void 0:n.year)):((n==null?void 0:n.year)??u),lyrics:__ft?(d||(n==null?void 0:n.lyrics)):((n==null?void 0:n.lyrics)||d),duration:m,coverBlob:h,';
  if (!html.includes(hydMetaOrig)) throw new Error('Missing hydration metadata hook point');
  html = html.replace(hydMetaOrig, hydMetaPatch);

  // Clear __NEXUS_FORCE_TAG_RESCAN__ & show confirmation toast after audio loop completes
  const hydDoneOrig =
    'await new Promise(e=>setTimeout(e,20))}for(let t of r){';
  const hydDonePatch =
    'await new Promise(e=>setTimeout(e,20))}if(!e&&window.__NEXUS_FORCE_TAG_RESCAN__){window.__NEXUS_FORCE_TAG_RESCAN__=!1;U(`Rescanned ${t.length} song${t.length===1?``:`s`} — tags, folders & names updated`)}for(let t of r){';
  if (!html.includes(hydDoneOrig)) throw new Error('Missing hydration completion hook point');
  html = html.replace(hydDoneOrig, hydDonePatch);

  // Clarify Rescan labels in Settings & Permissions
  html = html.split('`Re-scan Original Art & Dates`').join('`Rescan Songs, Tags, Folders & Names`');
  html = html.split('`Extract embedded covers & restore file dates for all tracks`').join('`Scan phone storage & update changed tags, folder positions & filenames`');
  html = html.split('`Re-scan All Original Art & Song Dates`').join('`Rescan All Songs, Tags, Folders & Names`');

  // 33. Pass permissionGranted from InternalStorage.scanInternalStorage & harden background $n / focus sync so active playback tracks are NEVER wiped on transient focus/permission events
  const a9RetOrig =
    'folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`}';
  const a9RetPatch =
    'folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`,permissionGranted:e.permissionGranted!==!1}';
  if (!html.includes(a9RetOrig)) throw new Error('Missing A9 return hook point');
  html = html.replace(a9RetOrig, a9RetPatch);

  const bgSyncOrig =
    'if(!t&&x9()&&$e){Dn.current=!0,C(!0);try{let e=await A9({includeVideos:!1});if(e){let t=Sn.current,n=t.filter(e=>!e.id.startsWith(`native:`)),r=new Set(t.filter(e=>e.id.startsWith(`native:`)).map(e=>e.id)),i=new Set(e.entries.map(e=>e.id)),a=Array.from(r).filter(e=>!i.has(e)),o=n.length>0?[...e.entries,...n]:e.entries,s=n.map(e=>e.folderPath).filter(Boolean);h(o),_(Array.from(new Set([...e.folders,...s])).sort(N7)),k5(e.entries,e.folders,`native`,e.rootName),a.length>0&&(Qn(a),yn(e=>e+a.length))}}finally{Dn.current=!1,C(!1)}}';
  const bgSyncPatch =
    'if(!t&&x9()&&$e){let __now=Date.now();if(window.__NX_LAST_SYNC__&&__now-window.__NX_LAST_SYNC__<2e3)return;window.__NX_LAST_SYNC__=__now;Dn.current=!0,C(!0);try{let pm=await S9();if(!pm.granted&&!pm.allFilesGranted&&!(__nxIncVid()&&pm.videoGranted))return;let e=await A9({includeVideos:__nxIncVid()});if(e&&e.permissionGranted!==!1){let t=Sn.current,n=t.filter(e=>!e.id.startsWith(`native:`)),r=new Set(t.filter(e=>e.id.startsWith(`native:`)).map(e=>e.id));if(e.entries.length===0&&r.size>0)return;let i=new Set(e.entries.map(e=>e.id)),a=Array.from(r).filter(e=>!i.has(e)&&e!==Cn.current),o=n.length>0?[...e.entries,...n]:e.entries,s=n.map(e=>e.folderPath).filter(Boolean);h(o),_(Array.from(new Set([...e.folders,...s])).sort(N7)),k5(e.entries,e.folders,`native`,e.rootName),a.length>0&&(Qn(a),yn(e=>e+a.length))}}finally{Dn.current=!1,C(!1)}}';
  if (!html.includes(bgSyncOrig)) throw new Error('Missing $n background sync hook point');
  html = html.replace(bgSyncOrig, bgSyncPatch);

  const erPermOrig =
    'let e=await S9();!e.granted&&!e.allFilesGranted&&(Xe.current=!0,e=await C9(!0));';
  const erPermPatch =
    'let e=await S9();!e.granted&&!e.allFilesGranted&&(e=await C9(!1));';
  if (!html.includes(erPermOrig)) throw new Error('Missing er C9 hook point');
  html = html.replace(erPermOrig, erPermPatch);

  const focusScanOrig =
    '(Xe.current||$e)&&(e.granted||e.allFilesGranted)){Xe.current=!1;let e=await A9({includeVideos:!1});if(e){let t=Sn.current.filter(e=>!e.id.startsWith(`native:`)),n=[...e.entries,...t].sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),r=Array.from(new Set([...e.folders,...t.map(e=>e.folderPath).filter(Boolean)])).sort(N7);h(n),_(r),et(!0),k5(e.entries,e.folders,`native`,e.rootName)}}';
  const focusScanPatch =
    'Xe.current&&(e.granted||e.allFilesGranted||(__nxIncVid()&&e.videoGranted))){Xe.current=!1;let e=await A9({includeVideos:__nxIncVid()});if(e&&e.permissionGranted!==!1&&(e.entries.length>0||!Sn.current.some(x=>x.id.startsWith(`native:`)))){let t=Sn.current.filter(e=>!e.id.startsWith(`native:`)),n=[...e.entries,...t].sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),r=Array.from(new Set([...e.folders,...t.map(e=>e.folderPath).filter(Boolean)])).sort(N7);h(n),_(r),et(!0),k5(e.entries,e.folders,`native`,e.rootName)}}';
  if (!html.includes(focusScanOrig)) throw new Error('Missing focusScan hook point');
  html = html.replace(focusScanOrig, focusScanPatch);

  // 34. Responsive NowPlaying collapse while protecting scrollable lyrics/queue areas
  const sheetSwipeOrig =
    'to=(e,t,n)=>{if(!Kn||rn||Qn)return;let r=n;r!=null&&r.closest(`[data-sheet-no-drag="true"], button, input, .steady-drag`)||(Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null),Ei.current=0,Oi.current={active:!0,startX:e,startY:t,startTime:performance.now(),axis:`none`})},no=(e,t)=>{let n=Oi.current;if(!n.active)return;let r=e-n.startX,i=t-n.startY;if(n.axis===`none`){if(Math.abs(i)<5&&Math.abs(r)<5)return;if(i>5&&i>Math.abs(r)*.95)n.axis=`y`;else{n.axis=`x`,n.active=!1;return}}n.axis===`y`&&(Ei.current=Math.max(0,i),Di.current===null&&(Di.current=requestAnimationFrame(()=>{Di.current=null,eo(Ei.current,!1)})))},ro=()=>{let e=Oi.current;Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null);let t=Ei.current;if(Ei.current=0,!e.active){Kn&&eo(0,!0);return}e.active=!1;let n=t/Math.max(1,performance.now()-e.startTime);e.axis===`y`&&(t>76||n>.35)?qn(!1):eo(0,!0)}';
  const sheetSwipePatch =
    'to=(e,t,n)=>{if(!Kn||rn||Qn)return;let r=n instanceof Element?n:null;if(r&&r.closest(`[data-sheet-no-drag="true"], button, input, [role="slider"], .steady-drag`))return;for(let el=r;el&&el!==wi.current;el=el.parentElement){if(el.scrollHeight>el.clientHeight+4){let ov=getComputedStyle(el).overflowY;if((ov===`auto`||ov===`scroll`)&&el.scrollTop>2)return}}Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null),Ei.current=0,Oi.current={active:!0,startX:e,startY:t,startTime:performance.now(),axis:`none`}},no=(e,t)=>{let n=Oi.current;if(!n.active)return;let r=e-n.startX,i=t-n.startY;if(n.axis===`none`){if(Math.abs(i)<7&&Math.abs(r)<7)return;if(i>7&&i>Math.abs(r)*1.05)n.axis=`y`;else{n.axis=`x`,n.active=!1;return}}n.axis===`y`&&(Ei.current=Math.max(0,i),Di.current===null&&(Di.current=requestAnimationFrame(()=>{Di.current=null,eo(Ei.current,!1)})))},ro=()=>{let e=Oi.current;Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null);let t=Ei.current;if(Ei.current=0,!e.active){Kn&&eo(0,!0);return}e.active=!1;let n=t/Math.max(1,performance.now()-e.startTime);e.axis===`y`&&(t>72||t>28&&n>.28)?qn(!1):eo(0,!0)}';
  if (!html.includes(sheetSwipeOrig)) throw new Error('Missing sheetSwipe hook point');
  html = html.replace(sheetSwipeOrig, sheetSwipePatch);

  // 35. Remove the Audio settings card from Player Settings, Now Playing bar, Now Playing 3-dot menu, and the gE modal
  const settingsAudioBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),dr(`main`),lr(!0)},className:`flex w-full items-center justify-between gap-3 rounded-xl border border-violet-500/35 bg-violet-500/10 px-3.5 py-3 text-left hover:bg-violet-500/15`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-0 items-center gap-3`,children:[(0,$.jsx)(Ht,{className:`h-4 w-4 shrink-0 text-violet-400`}),(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`p`,{className:`text-sm font-medium text-white`,children:`Audio`}),(0,$.jsxs)(`p`,{className:`truncate text-[11px] text-zinc-400`,children:[`Speed & pitch, Focus Level `,wt.audioFocusLevel,`, Gapless, Fade, Decoder, Equalizer`]})]})]}),(0,$.jsx)(Oe,{className:`h-4 w-4 shrink-0 text-violet-300`})]}),';
  if (!html.includes(settingsAudioBtnOrig)) throw new Error('Missing Player Settings Audio card hook');
  html = html.replace(settingsAudioBtnOrig, '');

  const menuAudioBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),dr(`main`),lr(!0)},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ht,{className:`h-4 w-4 text-violet-400`}),(0,$.jsx)(`span`,{children:`Audio & Equalizer`})]}),';
  if (!html.includes(menuAudioBtnOrig)) throw new Error('Missing NowPlaying menu Audio & Equalizer hook');
  html = html.replace(menuAudioBtnOrig, '');

  const npAudioIconOrig =
    ',(0,$.jsx)(`button`,{type:`button`,onClick:()=>{dr(`main`),lr(!0)},"aria-label":`Audio & Equalizer`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(Ht,{className:`h-4.5 w-4.5`})})';
  if (!html.includes(npAudioIconOrig)) throw new Error('Missing NowPlaying header Audio & Equalizer icon hook');
  html = html.replace(npAudioIconOrig, '');

  const geModalOrig =
    ',(0,$.jsx)(gE,{open:cr,initialSubView:ur,settings:wt,onUpdateSettings:e=>Mt==null?void 0:Mt(e),onClose:()=>lr(!1),onShowToast:Nt})';
  if (!html.includes(geModalOrig)) throw new Error('Missing gE AudioSettings modal render hook');
  html = html.replace(geModalOrig, '');

  // 36. Delete all Audio blockers (audio focus competition, 1s focus_pause, mute/zero-volume auto-pause, fades, gapless cutoff, WebAudio EQ) and default repeat to 'all' for indefinite playback
  const acDefaultsOrig =
    'AC={playbackSpeed:1,pitchSemitones:0,preservePitch:!0,audioFocusLevel:4,gaplessPlayback:!0,fadeInEnabled:!0,fadeInMs:4e3,fadeOutEnabled:!0,fadeOutMs:4e3,decoder:`system`,equalizerToUse:`builtin`,equalizer:kC,disallowPlayAtZeroVolume:!0,pauseWhenMuted:!0,resumeWhenUnmuted:!0}';
  const acDefaultsPatch =
    'AC={playbackSpeed:1,pitchSemitones:0,preservePitch:!0,audioFocusLevel:1,gaplessPlayback:!1,fadeInEnabled:!1,fadeInMs:0,fadeOutEnabled:!1,fadeOutMs:0,decoder:`system`,equalizerToUse:`builtin`,equalizer:kC,disallowPlayAtZeroVolume:!1,pauseWhenMuted:!1,resumeWhenUnmuted:!1}';
  if (!html.includes(acDefaultsOrig)) throw new Error('Missing AC defaults hook');
  html = html.replace(acDefaultsOrig, acDefaultsPatch);

  const ncOrig = 'function NC(){try{';
  const ncPatch = 'function NC(){try{localStorage.removeItem(jC)}catch{}return AC;try{';
  if (!html.includes(ncOrig)) throw new Error('Missing NC() loader hook');
  html = html.replace(ncOrig, ncPatch);

  const zcOrig = 'function zC(e,t){var n;if(!e)return;';
  const zcPatch = 'function zC(e,t){return;var n;if(!e)return;';
  if (!html.includes(zcOrig)) throw new Error('Missing zC() WebAudio EQ hook');
  html = html.replace(zcOrig, zcPatch);

  const btOrig =
    'async function BT(e,t){let n=kT();if(n!=null&&n.setAudioFocusConfig)try{await n.setAudioFocusConfig({level:e,isPlaying:t})}catch{}}';
  const btPatch =
    'async function BT(e,t){let n=kT();if(n!=null&&n.setAudioFocusConfig)try{await n.setAudioFocusConfig({level:0,isPlaying:!1})}catch{}}';
  if (!html.includes(btOrig)) throw new Error('Missing BT() audio focus hook');
  html = html.replace(btOrig, btPatch);

  const wtFocusOrig =
    'case`focus_pause`:var i;(i=e.onFocusPause)==null||i.call(e);break;case`focus_regain`:var a;(a=e.onFocusRegain)==null||a.call(e);break;case`focus_duck`:var o;(o=e.onFocusDuck)==null||o.call(e,!0);break;case`focus_unduck`:var s;(s=e.onFocusDuck)==null||s.call(e,!1)';
  const wtFocusPatch =
    'case`system_sleep`:case`focus_pause`:case`focus_regain`:case`focus_duck`:case`focus_unduck`:break';
  if (!html.includes(wtFocusOrig)) throw new Error('Missing WT focus action hook');
  html = html.replace(wtFocusOrig, wtFocusPatch);

  const ydFocusOrig =
    'onFocusPause:()=>{P.current&&!P.current.paused&&(Oe.current=!0,yr({immediate:!0}))},onFocusRegain:()=>{var e;Oe.current&&we.current.audioFocusLevel>=4&&(e=P.current)!=null&&e.paused&&Cn.current&&(Oe.current=!1,vr())},onFocusDuck:e=>{Ee.current=e,P.current&&!Ae.current&&(P.current.volume=hr())}});return()=>{n()}}';
  const ydFocusPatch =
    'onFocusPause:()=>{},onFocusRegain:()=>{},onFocusDuck:()=>{},onSystemSleep:()=>{}});return()=>{n()}}';
  if (!html.includes(ydFocusOrig)) throw new Error('Missing yD focus listener hook');
  html = html.replace(ydFocusOrig, ydFocusPatch);

  const sysVolOrig =
    '(0,L.useEffect)(()=>{if(!x9())return;let e=!0;VT().then(t=>{e&&t.available&&(Te.current=t.isMuted)});let t=UT(t=>{if(!e)return;Te.current=t.isMuted;let n=ve.current<=.001||t.isMuted,r=P.current;n?we.current.pauseWhenMuted&&r&&!r.paused&&(De.current=!0,yr({immediate:!0})):we.current.resumeWhenUnmuted&&De.current&&r&&r.paused&&Cn.current&&(De.current=!1,vr())});return()=>{e=!1,t()}},[yr,vr]);';
  const sysVolPatch = '(0,L.useEffect)(()=>{Te.current=!1},[]);';
  if (!html.includes(sysVolOrig)) throw new Error('Missing systemVolume mute-pause hook');
  html = html.replace(sysVolOrig, sysVolPatch);

  const repeatInitOrig = '[fe,pe]=(0,L.useState)(!1),[me,he]=(0,L.useState)(`off`),';
  const repeatInitPatch = '[fe,pe]=(0,L.useState)(!1),[me,he]=(0,L.useState)(`all`),';
  if (!html.includes(repeatInitOrig)) throw new Error('Missing repeat default state hook');
  html = html.replace(repeatInitOrig, repeatInitPatch);

  const hrDuckOrig = 'hr=(0,L.useCallback)(()=>{let e=Math.min(1,Math.max(0,ve.current));return Ee.current?e*.25:e},[])';
  const hrDuckPatch = 'hr=(0,L.useCallback)(()=>Math.min(1,Math.max(0,ve.current)),[])';
  if (!html.includes(hrDuckOrig)) throw new Error('Missing hr ducking hook');
  html = html.replace(hrDuckOrig, hrDuckPatch);

  const grOrig = 'gr=(0,L.useCallback)(()=>ve.current<=.001||Te.current,[])';
  const grPatch = 'gr=(0,L.useCallback)(()=>!1,[])';
  if (!html.includes(grOrig)) throw new Error('Missing gr() zero-volume guard hook');
  html = html.replace(grOrig, grPatch);

  // 37. Never request keepScreenOn anywhere in E9 so the phone obeys natural OS display timeout
  const e9Orig = 'async function E9(e){let t=!!(e!=null&&e.keepScreenOn),n=(e==null?void 0:e.preferHighRes)??!0,';
  const e9Patch = 'async function E9(e){let t=!1,n=(e==null?void 0:e.preferHighRes)??!0,';
  if (!html.includes(e9Orig)) throw new Error('Missing E9 keepScreenOn hook');
  html = html.replace(e9Orig, e9Patch);

  // 38. Lift mobile Primary workspaces nav bar (Audio, PDFs, Files, Wallpapers) & mobile floating bars above Android/browser navigation buttons
  const navOrig =
    '!d&&(0,$.jsx)(`nav`,{"aria-label":`Primary workspaces`,className:`relative z-30 grid h-14 shrink-0 grid-cols-4 border-t border-zinc-800/80';
  const navPatch =
    '!d&&(0,$.jsx)(`nav`,{"aria-label":`Primary workspaces`,className:`relative z-30 grid nexus-bottom-nav shrink-0 grid-cols-4 border-t border-zinc-800/80';
  if (!html.includes(navOrig)) throw new Error('Missing Primary workspaces nav hook');
  html = html.replace(navOrig, navPatch);

  for (const [bOrig, bPatch] of [
    ['pointer-events-none fixed inset-x-0 bottom-16 z-30 px-3', 'pointer-events-none fixed inset-x-0 nexus-above-nav z-30 px-3'],
    ['fixed inset-x-0 z-30 ${rn?`bottom-5 left-60 px-6`:`bottom-16 px-3`}', 'fixed inset-x-0 z-30 ${rn?`bottom-5 left-60 px-6`:`nexus-above-nav px-3`}'],
    ['fixed inset-x-0 z-30 ${ee?`bottom-6 left-60 px-6`:`bottom-16 px-3`}', 'fixed inset-x-0 z-30 ${ee?`bottom-6 left-60 px-6`:`nexus-above-nav px-3`}'],
    ['playing in background audio mode`,className:`fixed bottom-16 right-4 left-4 z-50', 'playing in background audio mode`,className:`fixed nexus-above-nav right-4 left-4 z-50'],
  ]) {
    if (!html.includes(bOrig)) throw new Error(`Missing mobile bottom bar hook: ${bOrig}`);
    html = html.replace(bOrig, bPatch);
  }

  // 39. Remove Saved Links button from Settings and Links tab / card from PDF Reader
  const settingsSavedLinksOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),pr(!0)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(at,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Saved Links`})]}),a.length>0&&(0,$.jsx)(`span`,{className:`font-mono text-xs text-zinc-400`,children:a.length})]}),';
  if (!html.includes(settingsSavedLinksOrig)) throw new Error('Missing Settings Saved Links hook');
  html = html.replace(settingsSavedLinksOrig, '');

  const pdfLinksTabOrig =
    ',{id:`links`,label:`Links${s.length>0?` (${s.length})`:``}`,icon:(0,$.jsx)(at,{className:`h-3.5 w-3.5`})}';
  if (!html.includes(pdfLinksTabOrig)) throw new Error('Missing PDF Links tab hook');
  html = html.replace(pdfLinksTabOrig, '');

  const pdfSavedLinksCardOrig =
    ',(0,$.jsxs)(`div`,{className:`rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-3`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-1.5 text-xs font-medium text-zinc-300`,children:[(0,$.jsx)(at,{className:`h-3.5 w-3.5 text-[#5ea3ff]`}),(0,$.jsxs)(`span`,{children:[`Saved Links for this PDF (`,i.length,`)`]})]}),s&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{a(),s()},className:`text-xs font-medium text-[#5ea3ff] hover:underline`,children:`Manage Links`})]}),i.length>0&&(0,$.jsx)(`div`,{className:`mt-2 space-y-1`,children:i.slice(0,3).map(e=>(0,$.jsxs)(`a`,{href:e.url,target:`_blank`,rel:`noopener noreferrer`,className:`block truncate font-mono text-[11px] text-cyan-300 hover:underline`,children:[e.title,` → `,e.url]},e.id))})]})';
  if (!html.includes(pdfSavedLinksCardOrig)) throw new Error('Missing PDF metadata Saved Links card hook');
  html = html.replace(pdfSavedLinksCardOrig, '');

  // 40. Remove all Queue UI (top tab, carousel slide, pick-mode action, mini-player button, NowPlaying tabs/buttons/modal, and song context menu actions)
  const topQueueTabOrig = ',{id:`queue`,label:`Queue`}';
  if (!html.includes(topQueueTabOrig)) throw new Error('Missing top Queue tab hook');
  html = html.replace(topQueueTabOrig, '');

  const queueSlideStart =
    ',(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-9)<=1&&';
  const qsIdx = html.indexOf(queueSlideStart);
  if (qsIdx === -1) throw new Error('Missing DE Queue slide start hook');
  const queueSlideEndMarker = '`${e}-${t}`)})})]})})';
  const qsEndIdx = html.indexOf(queueSlideEndMarker, qsIdx);
  if (qsEndIdx === -1) throw new Error('Missing DE Queue slide end hook');
  html = html.slice(0, qsIdx) + html.slice(qsEndIdx + queueSlideEndMarker.length);

  const pickQueueBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,disabled:Ea.length===0,onClick:()=>{let e=Ea.map(e=>e.id);if(e.length!==0){if(xe)xe(e);else for(let t of e)be(t,!1);Ca.exitPickMode()}},className:`flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(st,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Queue`})]}),';
  if (!html.includes(pickQueueBtnOrig)) throw new Error('Missing pick-mode Queue button hook');
  html = html.replace(pickQueueBtnOrig, '');

  const miniQueueBtnOrig =
    ',(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Gr(`queue`),qn(!0)},"aria-label":`Open playing queue`,title:`Playing Queue`,className:`flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:Z.mutedText},children:(0,$.jsx)(st,{className:`h-4 w-4`})})';
  if (!html.includes(miniQueueBtnOrig)) throw new Error('Missing mini-player Queue button hook');
  html = html.replace(miniQueueBtnOrig, '');

  const npDesktopQueueTabOrig =
    ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>Gr(`queue`),className:`border-b-2 py-3.5 text-sm font-semibold tabular-nums transition-colors ${Wr===`queue`?``:`border-transparent opacity-65 hover:opacity-100`}`,style:Wr===`queue`?{borderColor:X.accentLight,color:Z.text}:{color:Z.mutedText},children:[`Queue (`,l.length,`)`]})';
  if (!html.includes(npDesktopQueueTabOrig)) throw new Error('Missing NowPlaying desktop Queue tab hook');
  html = html.replace(npDesktopQueueTabOrig, '');

  const npQueueClearOrig =
    ':l.length>0?(0,$.jsx)(`button`,{type:`button`,onClick:we,className:`rounded-lg px-2.5 py-1 text-xs font-medium opacity-75 hover:bg-black/15 hover:text-red-400 hover:opacity-100`,children:`Clear`}):null';
  if (!html.includes(npQueueClearOrig)) throw new Error('Missing NowPlaying Queue Clear button hook');
  html = html.replace(npQueueClearOrig, ':null');

  const npQueueBodyStart =
    ':l.length===0?(0,$.jsxs)(`div`,{className:`flex h-full flex-col items-center justify-center py-10 text-center`,children:[(0,$.jsx)(st,{className:`mb-3 h-10 w-10 opacity-40`}),(0,$.jsx)(`p`,{className:`text-sm font-medium opacity-75`,children:`Queue is empty`})]}):';
  const nqbIdx = html.indexOf(npQueueBodyStart);
  if (nqbIdx === -1) throw new Error('Missing NowPlaying Queue body start hook');
  const npQueueBodyEndMarker = '`pc-q-${e}-${t}`)})})';
  const nqbEndIdx = html.indexOf(npQueueBodyEndMarker, nqbIdx);
  if (nqbEndIdx === -1) throw new Error('Missing NowPlaying Queue body end hook');
  html = html.slice(0, nqbIdx) + ':null' + html.slice(nqbEndIdx + npQueueBodyEndMarker.length);

  const coverQueueBtnOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||hr(!0)},"aria-label":`Playing queue`,title:`Queue`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(st,{className:`h-6 w-6 drop-shadow`})})';
  if (!html.includes(coverQueueBtnOrig)) throw new Error('Missing Cover Player Queue button hook');
  html = html.replace(coverQueueBtnOrig, '(0,$.jsx)(`span`,{})');

  const cardQueueTextOrig =
    ':(0,$.jsxs)(`span`,{className:`font-mono text-[11px]`,style:{color:Z.mutedText},children:[`Queue · `,l.length,` tracks`]})';
  if (!html.includes(cardQueueTextOrig)) throw new Error('Missing Card Player Queue count hook');
  html = html.replace(cardQueueTextOrig, ':null');

  const cardQueueBtnOrig =
    ',(0,$.jsx)(`button`,{type:`button`,onClick:()=>hr(!0),"aria-label":`Playing queue`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(st,{className:`h-4.5 w-4.5`})})';
  if (!html.includes(cardQueueBtnOrig)) throw new Error('Missing Card Player Queue button hook');
  html = html.replace(cardQueueBtnOrig, '');

  const menuPlayNextOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{be(Ln.id,!0),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Tt,{className:`h-4 w-4 text-violet-400`}),(0,$.jsx)(`span`,{children:`Play next`})]}),';
  if (!html.includes(menuPlayNextOrig)) throw new Error('Missing context menu Play next hook');
  html = html.replace(menuPlayNextOrig, '');

  const menuAddQueueOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{be(Ln.id,!1),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(st,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Add to queue`})]}),';
  if (!html.includes(menuAddQueueOrig)) throw new Error('Missing context menu Add to queue hook');
  html = html.replace(menuAddQueueOrig, '');

  const mrQueueModalStart =
    ',mr&&(0,$.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4`,onClick:()=>hr(!1)';
  const mrIdx = html.indexOf(mrQueueModalStart);
  if (mrIdx === -1) throw new Error('Missing Playing Queue modal start hook');
  const mrQueueModalEndMarker = '`npq-${e}-${t}`)})})]})})';
  const mrEndIdx = html.indexOf(mrQueueModalEndMarker, mrIdx);
  if (mrEndIdx === -1) throw new Error('Missing Playing Queue modal end hook');
  html = html.slice(0, mrIdx) + html.slice(mrEndIdx + mrQueueModalEndMarker.length);



  // 42. Persist uploaded PC files (Electron native disk URLs for large videos + IndexedDB fallback + startup progress merge)
  const d9PushOrig =
    'u=await u9(e),d=u===e?e:new File([u],e.name,{type:u.type||e.type,lastModified:e.lastModified});i.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,category:e9(e.name,u.type||e.type),extension:$7(e.name),file:d}),o.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,blob:u})';
  const d9PushPatch =
    '__dk=(typeof window<`u`&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.getLocalMediaUrlForFile)?window.__NEXUS_DESKTOP__.getLocalMediaUrlForFile(e):null,u=await u9(e),d=u===e?e:new File([u],e.name,{type:u.type||e.type,lastModified:e.lastModified}),__nUrl=__dk&&__dk.nativeUrl||void 0,__nPath=__dk&&__dk.nativePath||void 0;i.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,category:e9(e.name,u.type||e.type),extension:$7(e.name),file:d,nativeUrl:__nUrl,nativePath:__nPath}),o.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,blob:(__nUrl&&u===e)?null:u,nativeUrl:__nUrl,nativePath:__nPath})';
  if (!html.includes(d9PushOrig)) throw new Error('Missing d9 upload persistence hook');
  html = html.replace(d9PushOrig, d9PushPatch);

  const f9RestoreOrig =
    'function f9(e){let t=new Set,n=[];for(let r of e)if(r&&r.name&&r.blob)try{if(r.folderPath){let e=r.folderPath.split(`/`).filter(Boolean),n=``;for(let r of e)n=n?`${n}/${r}`:r,t.add(n)}let e=r.blob instanceof File&&r.blob.name===r.name?r.blob:new File([r.blob],r.name,{type:r.mimeType||(r.blob instanceof Blob?r.blob.type:``),lastModified:r.lastModified});n.push({id:r.id,name:r.name,relativePath:r.relativePath||r.name,folderPath:r.folderPath||``,size:r.size||e.size,lastModified:r.lastModified||Date.now(),mimeType:r.mimeType||e.type,category:e9(r.name,r.mimeType||e.type),extension:$7(r.name),file:e})}catch{}';
  const f9RestorePatch =
    'function f9(e){let t=new Set,n=[];for(let r of e)if(r&&r.name&&(r.blob||r.handle||r.opfsName||r.nativeUrl||r.nativePath))try{if(r.folderPath){let e=r.folderPath.split(`/`).filter(Boolean),n=``;for(let r of e)n=n?`${n}/${r}`:r,t.add(n)}let e=r.blob?(r.blob instanceof File&&r.blob.name===r.name?r.blob:new File([r.blob],r.name,{type:r.mimeType||(r.blob instanceof Blob?r.blob.type:``),lastModified:r.lastModified})):null,__m=r.mimeType||(e?e.type:`application/octet-stream`),__rUrl=(r.nativePath&&typeof window<`u`&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.resolveNativeUrl)?(window.__NEXUS_DESKTOP__.resolveNativeUrl(r.nativePath)||r.nativeUrl):r.nativeUrl;n.push({id:r.id,name:r.name,relativePath:r.relativePath||r.name,folderPath:r.folderPath||``,size:r.size||(e?e.size:0),lastModified:r.lastModified||Date.now(),mimeType:__m,category:e9(r.name,__m),extension:$7(r.name),file:e||void 0,handle:r.handle||void 0,parentHandle:r.parentHandle||void 0,opfsName:r.opfsName||void 0,nativeUrl:__rUrl||void 0,nativePath:r.nativePath||void 0})}catch{}';
  if (!html.includes(f9RestoreOrig)) throw new Error('Missing f9 restore hook');
  html = html.replace(f9RestoreOrig, f9RestorePatch);

  const bootHydrateOrig = 'We.current=E,j(E),ct(O),vt(k),wt(A),It(ee);';
  const bootHydratePatch =
    'window.__NEXUS_HUB__&&window.__NEXUS_HUB__.hydrateTrackMetaMap&&window.__NEXUS_HUB__.hydrateTrackMetaMap(E),We.current=E,j(E),ct(O),vt(k),wt(A),It(ee);';
  if (!html.includes(bootHydrateOrig)) throw new Error('Missing bootHydrate hook');
  html = html.replace(bootHydrateOrig, bootHydratePatch);

  // 43. Save & restore exact minutes & seconds across sessions for ALL audio tracks (songs + audiobooks) AND ALL videos
  const bootResumeAudio1Orig =
    'let n=P.current,r=We.current[t.id],i=(r==null?void 0:r.duration)||0,a=!!(r!=null&&r.isAudiobook),o=a&&!(r!=null&&r.completed)&&((r==null?void 0:r.resumePositionSec)||0)>2?r.resumePositionSec:0;';
  const bootResumeAudio1Patch =
    'let n=P.current,r=We.current[t.id],i=(r==null?void 0:r.duration)||0,a=!!(r!=null&&r.isAudiobook),__sv=Math.max(!(r!=null&&r.completed)?((r==null?void 0:r.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(t.id,i,`audio:`+t.name+`:`+t.size))||0),o=__sv>=2&&(i<=0||__sv<i-2.5)?__sv:0;';
  if (!html.includes(bootResumeAudio1Orig)) throw new Error('Missing bootResumeAudio1 hook');
  html = html.replace(bootResumeAudio1Orig, bootResumeAudio1Patch);

  const bootResumeAudio2Orig =
    'let i=We.current[t.id],a=(i==null?void 0:i.duration)||0,o=i!=null&&i.isAudiobook&&!(i!=null&&i.completed)&&((i==null?void 0:i.resumePositionSec)||0)>2?i.resumePositionSec:0;';
  const bootResumeAudio2Patch =
    'let i=We.current[t.id],a=(i==null?void 0:i.duration)||0,__sv=Math.max(!(i!=null&&i.completed)?((i==null?void 0:i.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(t.id,a,`audio:`+t.name+`:`+t.size))||0),o=__sv>=2&&(a<=0||__sv<a-2.5)?__sv:0;';
  if (!html.includes(bootResumeAudio2Orig)) throw new Error('Missing bootResumeAudio2 hook');
  html = html.replace(bootResumeAudio2Orig, bootResumeAudio2Patch);

  const frSaveOrig =
    'fr=(0,L.useCallback)((e,t,n,r=!1)=>{if(!e)return;let i=We.current[e];if(!(i!=null&&i.isAudiobook))return;let a=n>0?n:(i==null?void 0:i.duration)||0,o=r||a>0&&t>=a-4,s=o?0:Math.max(0,Math.floor(t)),c=!!o,l=Ge.current.find(t=>t.id===e),u={...i,id:e,title:(i==null?void 0:i.title)||(l==null?void 0:l.name.replace(/\\.[^.]+$/,``))||`Audiobook`,artist:(i==null?void 0:i.artist)||`<unknown>`,album:(i==null?void 0:i.album)||(l==null?void 0:l.folderPath.split(`/`).pop())||``,genre:(i==null?void 0:i.genre)||``,duration:a,playCount:(i==null?void 0:i.playCount)||0,lastPlayedAt:(i==null?void 0:i.lastPlayedAt)||Date.now(),addedAt:(i==null?void 0:i.addedAt)||(l==null?void 0:l.lastModified)||Date.now(),isFavorite:(i==null?void 0:i.isFavorite)||!1,resumePositionSec:s,completed:c,bookmarks:i==null?void 0:i.bookmarks};We.current={...We.current,[e]:u},j(t=>({...t,[e]:u})),N5(u)},[])';
  const frSavePatch =
    'fr=(0,L.useCallback)((e,t,n,r=!1)=>{if(!e)return;let i=We.current[e],a=n>0?n:(i==null?void 0:i.duration)||0,o=r||a>6&&t>=a-2.5,s=o?0:Math.max(0,Math.round(t*10)/10),c=!!o,l=Ge.current.find(t=>t.id===e);if(!o&&s<1&&(i==null?void 0:i.resumePositionSec)>=2&&!(i!=null&&i.completed))return;let __alt=l?`audio:`+l.name+`:`+l.size:void 0;window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveMediaProgress&&window.__NEXUS_HUB__.saveMediaProgress(e,`audio`,t,a,c,__alt);let u={...i,id:e,title:(i==null?void 0:i.title)||(l==null?void 0:l.name.replace(/\\.[^.]+$/,``))||`Track`,artist:(i==null?void 0:i.artist)||`<unknown>`,album:(i==null?void 0:i.album)||(l==null?void 0:l.folderPath.split(`/`).pop())||``,genre:(i==null?void 0:i.genre)||``,duration:a,playCount:(i==null?void 0:i.playCount)||0,lastPlayedAt:(i==null?void 0:i.lastPlayedAt)||Date.now(),addedAt:(i==null?void 0:i.addedAt)||(l==null?void 0:l.lastModified)||Date.now(),isFavorite:(i==null?void 0:i.isFavorite)||!1,resumePositionSec:s,completed:c,bookmarks:i==null?void 0:i.bookmarks};We.current={...We.current,[e]:u},j(t=>({...t,[e]:u})),N5(u)},[])';
  if (!html.includes(frSaveOrig)) throw new Error('Missing fr save hook');
  html = html.replace(frSaveOrig, frSavePatch);

  const xrResumeOrig =
    'n!=null&&n.restart?y=0:typeof(n==null?void 0:n.startAtSec)==`number`?y=Math.max(0,n.startAtSec):v&&!(g!=null&&g.completed)&&((g==null?void 0:g.resumePositionSec)||0)>5&&(_<=0||((g==null?void 0:g.resumePositionSec)||0)<_-5)&&(y=g.resumePositionSec)';
  const xrResumePatch =
    'n!=null&&n.restart?(y=0,window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearMediaProgress&&window.__NEXUS_HUB__.clearMediaProgress(e,`audio:`+a.name+`:`+a.size)):typeof(n==null?void 0:n.startAtSec)==`number`?y=Math.max(0,n.startAtSec):(()=>{let __sv=Math.max(!(g!=null&&g.completed)?((g==null?void 0:g.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e,_,`audio:`+a.name+`:`+a.size))||0);__sv>=2&&(_<=0||__sv<_-2.5)&&(y=__sv)})()';
  if (!html.includes(xrResumeOrig)) throw new Error('Missing xr resume hook');
  html = html.replace(xrResumeOrig, xrResumePatch);

  const audioThrottleOrig = 'a&&r-Je.current>=3e3&&(Je.current=r,fr(a,n,i))';
  const audioThrottlePatch = 'a&&r-Je.current>=1e3&&(Je.current=r,fr(a,n,i))';
  if (!html.includes(audioThrottleOrig)) throw new Error('Missing audio throttle hook');
  html = html.replace(audioThrottleOrig, audioThrottlePatch);

  const audioListenersOrig =
    'return e.addEventListener(`timeupdate`,t),e.addEventListener(`loadedmetadata`,n),e.addEventListener(`durationchange`,n),e.addEventListener(`play`,r),e.addEventListener(`pause`,i),e.addEventListener(`ended`,a),e.addEventListener(`error`,o),()=>{e.removeEventListener(`timeupdate`,t),e.removeEventListener(`loadedmetadata`,n),e.removeEventListener(`durationchange`,n),e.removeEventListener(`play`,r),e.removeEventListener(`pause`,i),e.removeEventListener(`ended`,a),e.removeEventListener(`error`,o)}';
  const audioListenersPatch =
    'let __flushAudio=()=>{if(Cn.current){let __d=Number.isFinite(e.duration)?e.duration:0;fr(Cn.current,e.currentTime||0,__d)}},__visAudio=()=>{document.visibilityState===`hidden`&&__flushAudio()};return e.addEventListener(`timeupdate`,t),e.addEventListener(`loadedmetadata`,n),e.addEventListener(`durationchange`,n),e.addEventListener(`play`,r),e.addEventListener(`pause`,i),e.addEventListener(`seeked`,__flushAudio),e.addEventListener(`ended`,a),e.addEventListener(`error`,o),window.addEventListener(`pagehide`,__flushAudio),window.addEventListener(`beforeunload`,__flushAudio),window.addEventListener(`nexus:flush-progress`,__flushAudio),document.addEventListener(`visibilitychange`,__visAudio),()=>{__flushAudio(),e.removeEventListener(`timeupdate`,t),e.removeEventListener(`loadedmetadata`,n),e.removeEventListener(`durationchange`,n),e.removeEventListener(`play`,r),e.removeEventListener(`pause`,i),e.removeEventListener(`seeked`,__flushAudio),e.removeEventListener(`ended`,a),e.removeEventListener(`error`,o),window.removeEventListener(`pagehide`,__flushAudio),window.removeEventListener(`beforeunload`,__flushAudio),window.removeEventListener(`nexus:flush-progress`,__flushAudio),document.removeEventListener(`visibilitychange`,__visAudio)}';
  if (!html.includes(audioListenersOrig)) throw new Error('Missing audio listeners hook');
  html = html.replace(audioListenersOrig, audioListenersPatch);

  const menuResetProgOrig =
    '!!Y(Ln).isAudiobook&&((Y(Ln).resumePositionSec||0)>0||Y(Ln).completed)&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{M(Ln.id),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-orange-300 hover:bg-zinc-800`,children:[(0,$.jsx)(At,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Reset audiobook progress`})]})';
  const menuResetProgPatch =
    '((Y(Ln).resumePositionSec||0)>=2||Y(Ln).completed)&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{M(Ln.id),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearMediaProgress&&window.__NEXUS_HUB__.clearMediaProgress(Ln.id,`audio:`+Ln.name+`:`+Ln.size),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-orange-300 hover:bg-zinc-800`,children:[(0,$.jsx)(At,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Reset saved progress`})]})';
  if (!html.includes(menuResetProgOrig)) throw new Error('Missing menu reset progress hook');
  html = html.replace(menuResetProgOrig, menuResetProgPatch);

  const resetFnOrig =
    'resumePositionSec:0,completed:!1,bookmarks:t==null?void 0:t.bookmarks};await N5(r),j(t=>({...t,[e]:r})),z===e&&P.current&&(P.current.currentTime=0,V(0)),U(`Reset audiobook progress`)';
  const resetFnPatch =
    'resumePositionSec:0,completed:!1,bookmarks:t==null?void 0:t.bookmarks};window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearMediaProgress&&window.__NEXUS_HUB__.clearMediaProgress(e),await N5(r),j(t=>({...t,[e]:r})),z===e&&P.current&&(P.current.currentTime=0,V(0)),U(`Reset saved progress`)';
  if (!html.includes(resetFnOrig)) throw new Error('Missing resetFn hook');
  html = html.replace(resetFnOrig, resetFnPatch);

  // VideoPlayer uE: save exact minutes/seconds & resume automatically on open
  const ueRefsOrig = 'b=(0,L.useRef)(null),[x,S]=(0,L.useState)(null)';
  const ueRefsPatch =
    'b=(0,L.useRef)(null),nxVidSavedRef=(0,L.useRef)(null),nxVidLastSaveRef=(0,L.useRef)(0),nxVidCurTimeRef=(0,L.useRef)(0),nxVidCurDurRef=(0,L.useRef)(0),[x,S]=(0,L.useState)(null)';
  if (!html.includes(ueRefsOrig)) throw new Error('Missing uE refs hook');
  html = html.replace(ueRefsOrig, ueRefsPatch);

  const ueBootOrig =
    '[Ft,It]=(0,L.useState)(()=>({w:typeof window<`u`?window.innerWidth:1280,h:typeof window<`u`?window.innerHeight:720}));';
  const ueBootPatch =
    '[Ft,It]=(0,L.useState)(()=>({w:typeof window<`u`?window.innerWidth:1280,h:typeof window<`u`?window.innerHeight:720}));let nxSaveVidPos=(done)=>{try{if(!e)return;let v=l.current,ct=(v&&Number.isFinite(v.currentTime)&&v.currentTime>0)?v.currentTime:nxVidCurTimeRef.current,dur=(v&&Number.isFinite(v.duration)&&v.duration>0)?v.duration:(nxVidCurDurRef.current>0?nxVidCurDurRef.current:(e.durationSec||0));if(done||(ct>=2)){window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveMediaProgress&&window.__NEXUS_HUB__.saveMediaProgress(e.id,`video`,ct,dur,!!done,`video:`+e.name+`:`+e.size)}}catch{}};(0,L.useEffect)(()=>{if(!e){nxVidSavedRef.current=null,nxVidCurTimeRef.current=0,nxVidCurDurRef.current=0;return}let sv=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec)?window.__NEXUS_HUB__.getSavedResumeSec(e.id,e.durationSec||0,`video:`+e.name+`:`+e.size):0;nxVidSavedRef.current=sv>=2?sv:null,nxVidLastSaveRef.current=0,nxVidCurTimeRef.current=0,nxVidCurDurRef.current=e.durationSec||0;let flush=()=>nxSaveVidPos(!1),onVis=()=>{document.visibilityState===`hidden`&&flush()};return window.addEventListener(`pagehide`,flush),window.addEventListener(`beforeunload`,flush),window.addEventListener(`nexus:flush-progress`,flush),document.addEventListener(`visibilitychange`,onVis),()=>{flush(),window.removeEventListener(`pagehide`,flush),window.removeEventListener(`beforeunload`,flush),window.removeEventListener(`nexus:flush-progress`,flush),document.removeEventListener(`visibilitychange`,onVis)}},[e]);';
  if (!html.includes(ueBootOrig)) throw new Error('Missing uE boot hook');
  html = html.replace(ueBootOrig, ueBootPatch);

  const ueMetaOrig =
    'onLoadedMetadata:ev=>{let t=ev.currentTarget;O(Number.isFinite(t.duration)?t.duration:0),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P;';
  const ueMetaPatch =
    'onLoadedMetadata:ev=>{let t=ev.currentTarget,__dur=Number.isFinite(t.duration)?t.duration:0;nxVidCurDurRef.current=__dur,O(__dur),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P;if(nxVidSavedRef.current!==null&&nxVidSavedRef.current>=2&&__dur>3&&nxVidSavedRef.current<__dur-2.5){try{t.currentTime=nxVidSavedRef.current,nxVidCurTimeRef.current=nxVidSavedRef.current,E(nxVidSavedRef.current),nxVidSavedRef.current=null}catch{}}';
  if (!html.includes(ueMetaOrig)) throw new Error('Missing uE onLoadedMetadata resume hook');
  html = html.replace(ueMetaOrig, ueMetaPatch);

  const ueCanPlayOrig = 'onCanPlay:()=>{ke(!1),je(null)}';
  const ueCanPlayPatch =
    'onCanPlay:()=>{ke(!1),je(null);let __v=l.current;if(__v&&nxVidSavedRef.current!==null&&nxVidSavedRef.current>=2&&Number.isFinite(__v.duration)&&__v.duration>3&&nxVidSavedRef.current<__v.duration-2.5){try{__v.currentTime=nxVidSavedRef.current,nxVidCurTimeRef.current=nxVidSavedRef.current,E(nxVidSavedRef.current),nxVidSavedRef.current=null}catch{}}}';
  if (!html.includes(ueCanPlayOrig)) throw new Error('Missing uE onCanPlay resume hook');
  html = html.replace(ueCanPlayOrig, ueCanPlayPatch);

  const ueTimeSaveOrig =
    'window.__NEXUS_HUB__.recordVideoHistory(e,ev.currentTarget.currentTime||0,ev.currentTarget.duration||D||0)},';
  const ueTimeSavePatch =
    'window.__NEXUS_HUB__.recordVideoHistory(e,ev.currentTarget.currentTime||0,ev.currentTarget.duration||D||0);let __ct=ev.currentTarget.currentTime||0;nxVidCurTimeRef.current=__ct,Number.isFinite(ev.currentTarget.duration)&&ev.currentTarget.duration>0&&(nxVidCurDurRef.current=ev.currentTarget.duration),performance.now()-nxVidLastSaveRef.current>=1e3&&(nxVidLastSaveRef.current=performance.now(),nxSaveVidPos(!1))},onSeeked:()=>{let __v=l.current;__v&&(nxVidCurTimeRef.current=__v.currentTime||0),nxSaveVidPos(!1)},';
  if (!html.includes(ueTimeSaveOrig)) throw new Error('Missing uE onTimeUpdate save hook');
  html = html.replace(ueTimeSaveOrig, ueTimeSavePatch);

  const uePauseOrig = 'onPause:()=>w(!1)';
  const uePausePatch =
    'onPause:()=>{w(!1);let __v=l.current;__v&&(nxVidCurTimeRef.current=__v.currentTime||0),nxSaveVidPos(!1)}';
  if (!html.includes(uePauseOrig)) throw new Error('Missing uE onPause save hook');
  html = html.replace(uePauseOrig, uePausePatch);

  const ueEndedOrig = 'onEnded:()=>{oe||(t.length>1&&r?dn():(w(!1),V(!0)))}';
  const ueEndedPatch = 'onEnded:()=>{nxVidCurTimeRef.current=0,nxSaveVidPos(!0),oe||(t.length>1&&r?dn():(w(!1),V(!0)))}';
  if (!html.includes(ueEndedOrig)) throw new Error('Missing uE onEnded hook');
  html = html.replace(ueEndedOrig, ueEndedPatch);

  const deVideoSubOrig = 'c=o&&s?`${o} | ${s}`:s||o||`${e.extension.toUpperCase()} · ${t9(e.size)}`;';
  const deVideoSubPatch =
    '__nxVr=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e.id,(r&&r.duration)||e.durationSec||0,`video:`+e.name+`:`+e.size))||0,c=[o,s,__nxVr>=2?`Left ${n9(__nxVr)}`:``].filter(Boolean).join(` | `)||`${e.extension.toUpperCase()} · ${t9(e.size)}`;';
  if (!html.includes(deVideoSubOrig)) throw new Error('Missing DE video subtitle resume hook');
  html = html.replace(deVideoSubOrig, deVideoSubPatch);

  // 44. Normalize embedded cover artwork (max 1080px JPEG/PNG <=768KB) & cleanly strip stacked ID3v2/ID3v1 tags when writing MP3s
  const dwResizeOrig =
    'async function Dw(e,t=2048){let n=/^image\\/(jpeg|jpg|png|gif|bmp)$/i.test(e.type||``);if(e.size<=6291456&&n)return{bytes:new Uint8Array(await e.arrayBuffer()),mime:e.type===`image/jpg`?`image/jpeg`:e.type||`image/jpeg`};';
  const dwResizePatch =
    'async function Dw(e,t=1080){let __cap=Math.min(t||1080,1080),n=/^image\\/(jpeg|jpg|png)$/i.test(e.type||``);if(e.size<=786432&&n)return{bytes:new Uint8Array(await e.arrayBuffer()),mime:e.type===`image/jpg`?`image/jpeg`:e.type||`image/jpeg`};t=__cap;';
  if (!html.includes(dwResizeOrig)) throw new Error('Missing Dw resize hook');
  html = html.replace(dwResizeOrig, dwResizePatch);

  const bwStripOrig =
    'function bw(e,t,n,r){let i=new Uint8Array(e),a=0,o={};if(i.length>=10&&i[0]===73&&i[1]===68&&i[2]===51){let e=WC(i[6],i[7],i[8],i[9]);a=Math.min(i.length,10+e),o=ew(i)}let s=yw(o,t,n,r),c=i.subarray(a),l=new Uint8Array(s.length+c.length);return l.set(s,0),l.set(c,s.length),l}';
  const bwStripPatch =
    'function bw(e,t,n,r){let i=new Uint8Array(e),a=0,o={};while(i.length>=a+10&&i[a]===73&&i[a+1]===68&&i[a+2]===51){if(a===0)o=ew(i);let sz=WC(i[a+6],i[a+7],i[a+8],i[a+9]),ft=(i[a+5]&16)?10:0;a=Math.min(i.length,a+10+sz+ft)}let end=i.length;if(end-a>=128&&i[end-128]===84&&i[end-127]===65&&i[end-126]===71)end-=128;let s=yw(o,t,n,r),c=i.subarray(a,end),l=new Uint8Array(s.length+c.length);return l.set(s,0),l.set(c,s.length),l}';
  if (!html.includes(bwStripOrig)) throw new Error('Missing bw ID3 strip hook');
  html = html.replace(bwStripOrig, bwStripPatch);

  // 45. Upgrade A9 (scan ALL phone files including other/phone-videos), Wn (keep Saved Videos clean), L9 (pass tag metadata & MediaStore feedback), plus IndexedDB fallback updater & File Ops bridge
  const a9ScanOrig =
    'let e=await t.scanInternalStorage({includeVideos:n});return{entries:e.files.map(e=>({id:`native:${e.relativePath}`,name:e.name,relativePath:e.relativePath,folderPath:e.folderPath,size:e.size,lastModified:e.lastModified,mimeType:e.mimeType||``,category:e9(e.name,e.mimeType||``),extension:$7(e.name),nativePath:e.absolutePath,nativeUrl:T.convertFileSrc(e.absolutePath),videoWidth:typeof e.videoWidth==`number`&&e.videoWidth>0?e.videoWidth:void 0,videoHeight:typeof e.videoHeight==`number`&&e.videoHeight>0?e.videoHeight:void 0,durationSec:typeof e.durationSec==`number`&&e.durationSec>0?e.durationSec:void 0,is4k:typeof e.is4k==`boolean`?e.is4k:void 0})).filter(e=>n||e.category!==`video`).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`,permissionGranted:e.permissionGranted!==!1}';
  const a9ScanPatch =
    'let e=await t.scanInternalStorage({includeVideos:n,includeAllFiles:!0});window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted;try{window.dispatchEvent(new CustomEvent(`nexus:perms-updated`))}catch{}return{entries:e.files.map(e=>({id:`native:${e.relativePath}`,name:e.name,relativePath:e.relativePath,folderPath:e.folderPath,size:e.size,lastModified:e.lastModified,mimeType:e.mimeType||``,category:e9(e.name,e.mimeType||``),extension:$7(e.name),nativePath:e.absolutePath,nativeUrl:T.convertFileSrc(e.absolutePath),filesManagerOnly:!!e.filesManagerOnly,videoWidth:typeof e.videoWidth==`number`&&e.videoWidth>0?e.videoWidth:void 0,videoHeight:typeof e.videoHeight==`number`&&e.videoHeight>0?e.videoHeight:void 0,durationSec:typeof e.durationSec==`number`&&e.durationSec>0?e.durationSec:void 0,is4k:typeof e.is4k==`boolean`?e.is4k:void 0})).filter(e=>n||e.category!==`video`||!!e.filesManagerOnly).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`,permissionGranted:e.permissionGranted!==!1,allFilesGranted:!!e.allFilesGranted}';
  if (!html.includes(a9ScanOrig)) throw new Error('Missing A9 scanInternalStorage hook');
  html = html.replace(a9ScanOrig, a9ScanPatch);

  const wnFilterOrig = 'Wn=(0,L.useMemo)(()=>m.filter(e=>e.category===`video`),[m])';
  const wnFilterPatch = 'Wn=(0,L.useMemo)(()=>m.filter(e=>e.category===`video`&&!e.filesManagerOnly),[m])';
  if (!html.includes(wnFilterOrig)) throw new Error('Missing Wn Saved Videos filter hook');
  html = html.replace(wnFilterOrig, wnFilterPatch);

  const l9WriteOrig =
    'async function L9(e,t,n){let r=b9();if(!(r!=null&&r.beginNativeFileWrite)||!(r!=null&&r.appendNativeFileChunk)||!(r!=null&&r.commitNativeFileWritePreservingDate)||!e||t.byteLength===0)return{written:!1};let i=``;try{let o=await r.beginNativeFileWrite();if(!(o!=null&&o.sessionId))return{written:!1};i=o.sessionId;let s=1572864;for(let e=0;e<t.byteLength;e+=s){let n=t.subarray(e,Math.min(e+s,t.byteLength)),o=await r.appendNativeFileChunk({sessionId:i,base64Chunk:I9(n)});if(!(o!=null&&o.ok)){var a;return await((a=r.cancelNativeFileWrite)==null?void 0:a.call(r,{sessionId:i}).catch(()=>{})),{written:!1}}}let c=await r.commitNativeFileWritePreservingDate({sessionId:i,absolutePath:e,preserveLastModifiedMs:n&&n>0?n:0});return i=``,{written:!!(c!=null&&c.written),size:typeof(c==null?void 0:c.size)==`number`?c.size:void 0,lastModified:typeof(c==null?void 0:c.lastModified)==`number`?c.lastModified:void 0}}catch{if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1}}}';
  const l9WritePatch =
    'async function L9(e,t,n,m){let r=b9();if(!(r!=null&&r.beginNativeFileWrite)||!(r!=null&&r.appendNativeFileChunk)||!(r!=null&&r.commitNativeFileWritePreservingDate)||!e||t.byteLength===0)return{written:!1};let i=``;try{let o=await r.beginNativeFileWrite();if(!(o!=null&&o.sessionId))return{written:!1};i=o.sessionId;let s=1572864;for(let e=0;e<t.byteLength;e+=s){let n=t.subarray(e,Math.min(e+s,t.byteLength)),o=await r.appendNativeFileChunk({sessionId:i,base64Chunk:I9(n)});if(!(o!=null&&o.ok)){var a;return await((a=r.cancelNativeFileWrite)==null?void 0:a.call(r,{sessionId:i}).catch(()=>{})),{written:!1}}}let __p={sessionId:i,absolutePath:e,preserveLastModifiedMs:n&&n>0?n:0};m&&m.title&&(__p.title=String(m.title)),m&&m.artist&&m.artist!==`<unknown>`&&(__p.artist=String(m.artist)),m&&m.album&&(__p.album=String(m.album));let c=await r.commitNativeFileWritePreservingDate(__p);return i=``,{written:!!(c!=null&&c.written),size:typeof(c==null?void 0:c.size)==`number`?c.size:void 0,lastModified:typeof(c==null?void 0:c.lastModified)==`number`?c.lastModified:void 0,needsAllFilesAccess:!!(c!=null&&c.needsAllFilesAccess),error:c==null?void 0:c.error,mediaStoreRescanned:!!(c==null?void 0:c.mediaStoreRescanned)}}catch{if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1}}}async function __nxUpdateFallbackRec(e,t){try{let r=await g5(),i=await new Promise((t,n)=>{let i=r.transaction(m5.FALLBACK_FILES,`readonly`).objectStore(m5.FALLBACK_FILES).get(e);i.onsuccess=()=>t(i.result),i.onerror=()=>n(i.error)});return i?(await b5(m5.FALLBACK_FILES,{...i,...t}),!0):!1}catch{return!1}}async function __nxWriteToFolderNative(e,t,n){let r=b9();if(!(r!=null&&r.beginNativeFileWrite)||!(r!=null&&r.appendNativeFileChunk)||!(r!=null&&r.commitNativeFileWriteToFolder))return{written:!1};let i=``;try{let o=await r.beginNativeFileWrite();if(!(o!=null&&o.sessionId))return{written:!1};i=o.sessionId;let s=new Uint8Array(await t.arrayBuffer()),c=1572864;for(let e=0;e<s.byteLength;e+=c){let n=s.subarray(e,Math.min(e+c,s.byteLength)),a=await r.appendNativeFileChunk({sessionId:i,base64Chunk:I9(n)});if(!(a!=null&&a.ok))return await r.cancelNativeFileWrite({sessionId:i}).catch(()=>{}),{written:!1}}let d=await r.commitNativeFileWriteToFolder({sessionId:i,folderRelativePath:e||``,fileName:t.name,preserveLastModifiedMs:n&&n>0?n:0});return i=``,{written:!!(d!=null&&d.written),needsAllFilesAccess:!!(d!=null&&d.needsAllFilesAccess)}}catch{if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1}}}async function __nxReqAllFiles(){let p=b9();if(p&&p.requestManageAllFilesAccess){try{await p.requestManageAllFilesAccess()}catch{}}else await C9(!0);return await S9()}';
  if (!html.includes(l9WriteOrig)) throw new Error('Missing L9 write hook');
  html = html.replace(l9WriteOrig, l9WritePatch);

  const fileOpsOrig =
    'async function j9(e){let t=b9();if(!t)return!1;try{let n=await t.deleteFileAtPath({absolutePath:e});return!!(n!=null&&n.deleted)}catch{return!1}}async function M9(e,t){let n=b9();if(!n)return!1;try{let r=await n.renameFileAtPath({absolutePath:e,newName:t});return!!(r!=null&&r.renamed)}catch{return!1}}async function N9(e,t){let n=b9();if(!n)return!1;try{let r=await n.createFolderAtPath({parentRelativePath:e,folderName:t});return!!(r!=null&&r.created)}catch{return!1}}';
  const fileOpsPatch =
    'async function j9(e){let t=b9();if(!t)return!1;try{let n=await t.deleteFileAtPath({absolutePath:e});return window.__NEXUS_LAST_FILE_ERR__=n&&n.needsAllFilesAccess?`needsAllFiles`:``,(!!(n!=null&&n.deleted))}catch{return!1}}async function M9(e,t,m){let n=b9();if(!n)return!1;try{let r=await n.renameFileAtPath({absolutePath:e,newName:t,...(typeof m==`number`&&m>0?{lastModifiedMs:Math.round(m)}:{})});return window.__NEXUS_LAST_FILE_ERR__=r&&r.needsAllFilesAccess?`needsAllFiles`:``,(!!(r!=null&&r.renamed))}catch{return!1}}async function N9(e,t){let n=b9();if(!n)return!1;try{let r=await n.createFolderAtPath({parentRelativePath:e,folderName:t});return window.__NEXUS_LAST_FILE_ERR__=r&&r.needsAllFilesAccess?`needsAllFiles`:``,(!!(r!=null&&r.created))}catch{return!1}}function __nxFmtDateLocal(e){if(!e||!Number.isFinite(e)||e<=0)return``;let t=new Date(e);if(Number.isNaN(t.getTime()))return``;let n=e=>String(e).padStart(2,`0`);return`${t.getFullYear()}-${n(t.getMonth()+1)}-${n(t.getDate())}T${n(t.getHours())}:${n(t.getMinutes())}:${n(t.getSeconds())}`}function __nxParseDateLocal(e){if(!e||typeof e!==`string`)return 0;let t=new Date(e).getTime();return Number.isFinite(t)&&t>0?Math.round(t):0}async function __nxSetMtimeNative(e,t){if(!e||!(t>0))return{updated:!1};let ms=Math.round(t);if(x9()){let n=b9();if(!(n!=null&&n.setFileLastModified))return{updated:!1};try{let r=await n.setFileLastModified({absolutePath:e,lastModifiedMs:ms});return window.__NEXUS_LAST_FILE_ERR__=r&&r.needsAllFilesAccess?`needsAllFiles`:``,{updated:!!(r!=null&&r.updated),lastModified:typeof(r==null?void 0:r.lastModified)==`number`?r.lastModified:ms,needsAllFilesAccess:!!(r&&r.needsAllFilesAccess)}}catch{return{updated:!1}}}if(window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.setNativeFileTime){try{let r=await window.__NEXUS_DESKTOP__.setNativeFileTime(e,ms);return{updated:!!(r&&r.updated),lastModified:typeof(r==null?void 0:r.lastModified)==`number`?r.lastModified:ms}}catch{return{updated:!1}}}return{updated:!1}}';
  if (!html.includes(fileOpsOrig)) throw new Error('Missing j9/M9/N9 file ops hook');
  html = html.replace(fileOpsOrig, fileOpsPatch);

  // 46. Truthful allFilesAccess syncing across er, Android focus listener, tr, sr, and import handlers
  const erPermsOrig =
    'D(t=>{let n={...t,musicAndAudio:!0,photosAndVideos:!0,allFilesAccess:!0,realTimeSyncEnabled:!0,displayOverOtherApps:!!(t.displayOverOtherApps&&e.overlayGranted)};return D5(n),n});';
  const erPermsPatch =
    'window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`)),D(t=>{let n={...t,musicAndAudio:!!e.granted,photosAndVideos:!!(e.granted||e.allFilesGranted),allFilesAccess:!!e.allFilesGranted,realTimeSyncEnabled:!0,displayOverOtherApps:!!(t.displayOverOtherApps&&e.overlayGranted)};return D5(n),n});';
  if (!html.includes(erPermsOrig)) throw new Error('Missing er perms sync hook');
  html = html.replace(erPermsOrig, erPermsPatch);

  const focusPermsOrig =
    'let e=await S9(),t=Qe.current&&e.overlayGranted;if(t&&(Qe.current=!1),D(n=>{let r=t?!0:!!(e.overlayGranted&&n.displayOverOtherApps),i=e.allFilesGranted||n.allFilesAccess,a=e.granted||n.musicAndAudio;if(n.allFilesAccess===i&&n.musicAndAudio===a&&n.displayOverOtherApps===r)return n;let o={...n,musicAndAudio:a,allFilesAccess:i,displayOverOtherApps:r};return D5(o),RT(o.displayOverOtherApps),o})';
  const focusPermsPatch =
    'let e=await S9(),t=Qe.current&&e.overlayGranted;if(t&&(Qe.current=!1),window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`)),D(n=>{let r=t?!0:!!(e.overlayGranted&&n.displayOverOtherApps),i=!!e.allFilesGranted,a=!!e.granted;if(n.allFilesAccess===i&&n.musicAndAudio===a&&n.displayOverOtherApps===r)return n;let o={...n,musicAndAudio:a,photosAndVideos:!!(a||i),allFilesAccess:i,displayOverOtherApps:r};return D5(o),RT(o.displayOverOtherApps),o})';
  if (!html.includes(focusPermsOrig)) throw new Error('Missing focus perms sync hook');
  html = html.replace(focusPermsOrig, focusPermsPatch);

  const trPermsOrig =
    'k5(t.entries,t.folders,`native`,t.rootName);let i={...E,musicAndAudio:!0,photosAndVideos:!0,allFilesAccess:!0,realTimeSyncEnabled:!0};';
  const trPermsPatch =
    'k5(t.entries,t.folders,`native`,t.rootName),window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`));let i={...E,musicAndAudio:!!e.granted,photosAndVideos:!!(e.granted||e.allFilesGranted),allFilesAccess:!!e.allFilesGranted,realTimeSyncEnabled:!0};';
  if (!html.includes(trPermsOrig)) throw new Error('Missing tr perms sync hook');
  html = html.replace(trPermsOrig, trPermsPatch);

  const srToggleOrig =
    'sr=e=>{let t=!E[e];e===`allFilesAccess`&&t&&x9()&&C9(!0);let n={...E,[e]:t};D(n),D5(n)}';
  const srTogglePatch =
    'sr=async e=>{if(x9()&&e===`allFilesAccess`){let p=await S9();await __nxReqAllFiles();U(p.allFilesGranted?`Opening Android "All files access" settings...`:`Turn ON "Allow access to manage all files", then return to auto-update.`);return}let t=!E[e];let n={...E,[e]:t};D(n),D5(n)}';
  if (!html.includes(srToggleOrig)) throw new Error('Missing sr toggle hook');
  html = html.replace(srToggleOrig, srTogglePatch);

  // 47. Upgrade Lr (tag/artwork writer) + oD (Modify Audio Artwork & Tags modal) to persist artwork across tag edits, write PC native disk files, report MediaStore status, and prompt 1-tap Manage All Files access
  const lrSaveOrig =
    'if(n){let r=await m9(n);if(r){let d,f;if(t.coverBlob instanceof Blob){let e=await Dw(t.coverBlob,2048);d=e.bytes,f=e.mime}let p=await Ew(r,n.extension,{title:a||void 0,artist:o&&o!==`<unknown>`?o:void 0,album:s||void 0,genre:c||void 0,year:l,lyrics:t.lyrics===void 0?u:t.lyrics.trim(),coverBytes:d,coverMime:f,removeCover:t.coverBlob===null});if(p){if(n.nativePath&&x9()){let t=await L9(n.nativePath,p.bytes,i);if(t.written){m=!0,y=n.relativePath||`Internal Storage`;let r=t.size??p.bytes.byteLength;h(t=>{let n=t.map(t=>t.id===e?{...t,size:r,lastModified:i}:t);return k5(n.filter(e=>e.id.startsWith(`native:`)),g,`native`,`Internal Storage`),n})}}else if(n.handle){if(await h9(n.handle,p.bytes)){m=!0,y=n.relativePath||n.name;let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new File([t.buffer],n.name,{type:p.mime||n.mimeType,lastModified:i});h(t=>{let n=t.map(t=>t.id===e?{...t,size:p.bytes.byteLength,lastModified:i,file:r}:t);return k5(n.filter(e=>e.id.startsWith(`fs:`)),g,`fs`,v==null?void 0:v.name),n})}}else if(n.id.startsWith(`local:`)){let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new Blob([t.buffer],{type:p.mime||n.mimeType||`audio/mpeg`});if(await p7(e,r,i)){m=!0,y=`Local App Storage`;let t=new File([r],n.name,{type:r.type,lastModified:i});h(n=>n.map(n=>n.id===e?{...n,size:r.size,lastModified:i,file:t}:n))}}if(t.exportCopy){let e=new Uint8Array(p.bytes.byteLength);e.set(p.bytes);let t=new Blob([e.buffer],{type:p.mime}),r=URL.createObjectURL(t),i=document.createElement(`a`);i.href=r,i.download=n.name,i.click(),setTimeout(()=>URL.revokeObjectURL(r),1500),_=!0}}}}return U(m?`Saved changes to internal storage (song date preserved)`:`Updated artwork, tags & lyrics (song date preserved)`),{wroteToStorage:m,exportedCopy:_,storageLocation:y}}';
  const lrSavePatch =
    'let __needPerm=!1,__errMsg=``,__hasCustomDt=typeof t.customLastModifiedMs==`number`&&Number.isFinite(t.customLastModifiedMs)&&t.customLastModifiedMs>0;if(n){let r=await m9(n);if(r){let __srcCover=t.coverBlob instanceof Blob?t.coverBlob:t.coverBlob===void 0&&f&&d instanceof Blob?d:null,_cbBytes,_cbMime;if(__srcCover){let e=await Dw(__srcCover,1080);_cbBytes=e.bytes,_cbMime=e.mime}let p=await Ew(r,n.extension,{title:a||void 0,artist:o&&o!==`<unknown>`?o:void 0,album:s||void 0,genre:c||void 0,year:l,lyrics:t.lyrics===void 0?u:t.lyrics.trim(),coverBytes:_cbBytes,coverMime:_cbMime,removeCover:t.coverBlob===null});if(p){if(n.nativePath&&x9()){let w=await L9(n.nativePath,p.bytes,i,{title:a,artist:o,album:s});if(w.written){m=!0,y=n.relativePath||`Internal Storage`;let r=w.size??p.bytes.byteLength;h(t=>{let n=t.map(t=>t.id===e?{...t,size:r,lastModified:i}:t);return k5(n.filter(e=>e.id.startsWith(`native:`)),g,`native`,`Internal Storage`),n})}else{__needPerm=!!w.needsAllFilesAccess,__errMsg=w.error||(w.needsAllFilesAccess?`Allow "Manage All Files" access so the app can overwrite song art & tags directly on your phone.`:`Could not write updated tags to phone storage.`)}}else if(n.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.writeNativeFile){let w=await window.__NEXUS_DESKTOP__.writeNativeFile(n.nativePath,p.bytes,i);if(w&&w.written){m=!0,y=n.nativePath;let nb=new Uint8Array(p.bytes.byteLength);nb.set(p.bytes);let nf=new File([nb.buffer],n.name,{type:p.mime||n.mimeType,lastModified:i});h(t=>t.map(t=>t.id===e?{...t,size:w.size??p.bytes.byteLength,lastModified:i,file:nf}:t))}else{__errMsg=(w&&w.error)||`Could not overwrite file on PC disk.`}}else if(n.handle){if(await h9(n.handle,p.bytes)){m=!0,y=n.relativePath||n.name;let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new File([t.buffer],n.name,{type:p.mime||n.mimeType,lastModified:i});h(t=>{let n=t.map(t=>t.id===e?{...t,size:p.bytes.byteLength,lastModified:i,file:r}:t);return k5(n.filter(e=>e.id.startsWith(`fs:`)),g,`fs`,v==null?void 0:v.name),n})}}else if(n.id.startsWith(`local:`)){let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new Blob([t.buffer],{type:p.mime||n.mimeType||`audio/mpeg`});if(await p7(e,r,i)){m=!0,y=`Local App Storage`;let t=new File([r],n.name,{type:r.type,lastModified:i});h(n=>n.map(n=>n.id===e?{...n,size:r.size,lastModified:i,file:t}:n)),await __nxUpdateFallbackRec(e,{lastModified:i})}}if(t.exportCopy){let e=new Uint8Array(p.bytes.byteLength);e.set(p.bytes);let t=new Blob([e.buffer],{type:p.mime}),r=URL.createObjectURL(t),i=document.createElement(`a`);i.href=r,i.download=n.name,i.click(),setTimeout(()=>URL.revokeObjectURL(r),1500),_=!0}}else{__errMsg=`Audio format (.${n.extension}) tag writing was not completed.`}}else{__errMsg=`Could not read audio file bytes from storage.`}if(!m&&__hasCustomDt){if(n.nativePath){let tm=await __nxSetMtimeNative(n.nativePath,i);if(tm.updated){m=!0,y=n.relativePath||n.nativePath;h(t=>t.map(t=>t.id===e?{...t,lastModified:i}:t));x9()&&k5(Sn.current.filter(x=>x.id.startsWith(`native:`)).map(x=>x.id===e?{...x,lastModified:i}:x),g,`native`,`Internal Storage`)}else if(tm.needsAllFilesAccess){__needPerm=!0,__errMsg=`Allow "Manage All Files" access so the app can update song file date & time on your phone.`}}else{h(t=>t.map(t=>t.id===e?{...t,lastModified:i}:t));n.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(e,{lastModified:i});m=!0,y=n.relativePath||n.name}}let __nf=typeof t.newFileName==`string`?t.newFileName.replace(/[\\\\/:*?"<>|]/g,``).trim():``,__curEntry=Sn.current.find(x=>x.id===e)||n;if(__nf&&__curEntry&&__nf!==__curEntry.name){await ei(__curEntry,__nf,i);m||(y=__nf)}}return U(m?`Saved artwork, tags & file details to device storage`:__errMsg||`Updated artwork, tags & lyrics in player library`),{wroteToStorage:m,exportedCopy:_,storageLocation:y,needsAllFilesAccess:__needPerm,storageError:__errMsg}}';
  if (!html.includes(lrSaveOrig)) throw new Error('Missing Lr tag save hook');
  html = html.replace(lrSaveOrig, lrSavePatch);

  const odTopHooksOrig =
    '[O,k]=(0,L.useState)(!1);if((0,L.useEffect)(()=>{let r=!0;if(e&&t&&n){l(n.title||t.name.replace(/\\.[^.]+$/,``)),d(n.artist===`<unknown>`?``:n.artist||``),p(n.album||t.folderPath.split(`/`).pop()||``),h(n.genre||``),_(n.year?String(n.year):``);let e=n.lyrics||``;y(e),x(n.coverUrl),C(void 0),D(null),k(!1),e||m9(t).then(async e=>{if(!r||!e)return;let t=await pw(e).catch(()=>null);r&&t!=null&&t.lyrics&&y(e=>e||t.lyrics||``)})}return()=>{r=!1}},[e,t,n]),(0,L.useEffect)(()=>()=>{b&&b.startsWith(`blob:`)&&b!==(n==null?void 0:n.coverUrl)&&URL.revokeObjectURL(b)},[b,n==null?void 0:n.coverUrl]),!e||!t||!n)return null;';
  const odTopHooksPatch =
    '[O,k]=(0,L.useState)(!1),[nxNeedPerm,nxSetNeedPerm]=(0,L.useState)(!1),[nxFileName,nxSetFileName]=(0,L.useState)(``),[nxDateStr,nxSetDateStr]=(0,L.useState)(``),[nxOrigDateMs,nxSetOrigDateMs]=(0,L.useState)(0);if((0,L.useEffect)(()=>{let r=!0;if(e&&t&&n){l(n.title||t.name.replace(/\\.[^.]+$/,``)),d(n.artist===`<unknown>`?``:n.artist||``),p(n.album||t.folderPath.split(`/`).pop()||``),h(n.genre||``),_(n.year?String(n.year):``);let e=n.lyrics||``;y(e),x(n.coverUrl),C(void 0),D(null),k(!1),nxSetNeedPerm(!1);let __om=(n.originalFileDate&&n.originalFileDate>0&&(!(t.lastModified>0)||n.originalFileDate<=t.lastModified)?n.originalFileDate:0)||(t.lastModified>0?t.lastModified:0)||(n.addedAt>0?n.addedAt:0)||Date.now();nxSetFileName(t.name),nxSetOrigDateMs(__om),nxSetDateStr(__nxFmtDateLocal(__om)),e||m9(t).then(async e=>{if(!r||!e)return;let t=await pw(e).catch(()=>null);r&&t!=null&&t.lyrics&&y(e=>e||t.lyrics||``)})}return()=>{r=!1}},[e,t,n]),(0,L.useEffect)(()=>()=>{b&&b.startsWith(`blob:`)&&b!==(n==null?void 0:n.coverUrl)&&URL.revokeObjectURL(b)},[b,n==null?void 0:n.coverUrl]),(0,L.useEffect)(()=>{let up=()=>{window.__NEXUS_ALL_FILES_GRANTED__&&nxSetNeedPerm(!1)};return window.addEventListener(`nexus:perms-updated`,up),()=>{window.removeEventListener(`nexus:perms-updated`,up)}},[]),!e||!t||!n)return null;';
  if (!html.includes(odTopHooksOrig)) throw new Error('Missing oD top hooks');
  html = html.replace(odTopHooksOrig, odTopHooksPatch);

  const odStateOrig =
    'N=async(e=!1)=>{T(!0),D(null);try{let n=g.trim(),r=n?Number(n):NaN,o=Number.isInteger(r)&&r>=1900&&r<=2099?r:void 0,s=await a(t.id,{title:c.trim()||t.name.replace(/\\.[^.]+$/,``),artist:u.trim()||`<unknown>`,album:f.trim(),genre:m.trim(),year:o,lyrics:v.trim(),coverBlob:S,exportCopy:e});s!=null&&s.wroteToStorage?D(s.storageLocation?`Saved artwork, tags & lyrics to ${s.storageLocation} (song date preserved).`:`Saved artwork, tags & lyrics directly to internal storage (song date preserved).`):s!=null&&s.exportedCopy?D(`Saved in library and exported updated audio file (song date preserved).`):D(`Artwork, tags & lyrics updated in your library (song date preserved).`),setTimeout(()=>{i()},650)}finally{T(!1)}};';
  const odStatePatch =
    'N=async(e=!1)=>{T(!0),D(null),nxSetNeedPerm(!1);try{let n=g.trim(),r=n?Number(n):NaN,o=Number.isInteger(r)&&r>=1900&&r<=2099?r:void 0,__dtChanged=nxDateStr&&nxDateStr!==__nxFmtDateLocal(nxOrigDateMs),__dtMs=__dtChanged?__nxParseDateLocal(nxDateStr):0,__fn=nxFileName.trim(),s=await a(t.id,{title:c.trim()||t.name.replace(/\\.[^.]+$/,``),artist:u.trim()||`<unknown>`,album:f.trim(),genre:m.trim(),year:o,lyrics:v.trim(),coverBlob:S,exportCopy:e,newFileName:__fn&&__fn!==t.name?__fn:void 0,customLastModifiedMs:__dtMs>0?__dtMs:void 0});if(s!=null&&s.wroteToStorage){D(s.storageLocation?`Saved artwork, tags & file details directly to device (${s.storageLocation}).`:`Saved artwork, tags & file details directly to device storage.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.exportedCopy){D(`Saved in library and exported updated audio file.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.needsAllFilesAccess){nxSetNeedPerm(!0),D(`Updated inside player only — Android blocked modifying "${t.name}" until "Allow access to manage all files" is turned ON.`)}else if(s!=null&&s.storageError){D(`Updated inside player only (${s.storageError}). You can also Export the updated file below.`)}else{D(`Artwork, tags & details updated in your library.`),setTimeout(()=>{i()},700)}}finally{T(!1)}};';
  if (!html.includes(odStateOrig)) throw new Error('Missing oD save state hook');
  html = html.replace(odStateOrig, odStatePatch);

  const odStatusBannerOrig =
    'E&&(0,$.jsx)(`p`,{className:`rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300`,children:E}),';
  const odStatusBannerPatch =
    'E&&(0,$.jsxs)(`div`,{className:`rounded-xl border px-3 py-2.5 text-xs ${nxNeedPerm?`border-amber-500/40 bg-amber-500/10 text-amber-200`:`border-emerald-500/30 bg-emerald-500/10 text-emerald-300`}`,children:[(0,$.jsx)(`p`,{children:E}),nxNeedPerm&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{void __nxReqAllFiles()},className:`mt-2 flex min-h-[38px] w-full items-center justify-center rounded-lg bg-amber-400 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-300`,children:`Enable "Allow Manage All Files" on Phone`})]}),';
  if (!html.includes(odStatusBannerOrig)) throw new Error('Missing oD banner hook');
  html = html.replace(odStatusBannerOrig, odStatusBannerPatch);

  // 48. Upgrade File Manager ops (App + eD) for PC native disk, Android Manage All Files, Move to Folder, Upload to Phone Folder, and Reveal in Explorer
  const krMkdirOrig =
    'Kr=async(e,t)=>{let n=t.replace(/[\\\\/]/g,``).trim();if(!n)return;let r=e?`${e}/${n}`:n;if(v&&!b){if(await v9(v,e,n)){await $n(),U(`Created folder "${n}"`);return}}else if($e&&x9()&&await N9(e,n)){await $n(),U(`Created folder "${n}"`);return}_(e=>Array.from(new Set([...e,r])).sort()),U(`Created folder "${n}"`)},';
  const krMkdirPatch =
    'Kr=async(e,t)=>{let n=t.replace(/[\\\\/:*?"<>|]/g,``).trim();if(!n)return;let r=e?`${e}/${n}`:n;if(v&&!b){if(await v9(v,e,n)){await $n(),U(`Created folder "${n}"`);return}}else if(x9()){let ok=await N9(e,n);if(ok){await $n(),U(`Created folder "${n}"`);return}if(window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Allow "Manage All Files" in Permissions to create folders on phone storage`);return}}else if(window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.createNativeFolder){let sample=Sn.current.find(f=>f.nativePath&&(e?f.folderPath===e:f.folderPath===``))||Sn.current.find(f=>f.nativePath);if(sample&&sample.nativePath){let sep=sample.nativePath.includes(`\\\\`)?`\\\\`:`/`,parts=sample.nativePath.split(/[\\\\/]/);parts.pop();if(!(e&&sample.folderPath===e)&&sample.folderPath){let sp=sample.folderPath.split(`/`).filter(Boolean);for(let k=0;k<sp.length&&parts.length>1;k++)parts.pop();if(e)parts.push(...e.split(`/`).filter(Boolean))}parts.push(n);await window.__NEXUS_DESKTOP__.createNativeFolder(parts.join(sep))}}_(e=>Array.from(new Set([...e,r])).sort(N7)),U(`Created folder "${n}"`)},';
  if (!html.includes(krMkdirOrig)) throw new Error('Missing Kr mkdir hook');
  html = html.replace(krMkdirOrig, krMkdirPatch);

  const qrUploadOrig =
    'let r=(n==null?void 0:n.allowVideos)!==!1,i=e&&e!==`Internal Storage`?e:``,a=r?Array.from(t):Array.from(t).filter(e=>e9(e.name,e.type)!==`video`);if(a.length===0){U(`Videos are skipped in folder uploads — add videos manually in the Videos tab`);return}let o=a.some(e=>e9(e.name,e.type)===`video`);for(let e of a)e.lastModified>0&&(Ye.current[e.name]=e.lastModified);if(v&&!b&&!o){let e=await y9(v,i,a);if(e>0){await $n(),U(`Saved ${e} file(s) inside "${i||v.name}"`);return}}';
  const qrUploadPatch =
    'let r=(n==null?void 0:n.allowVideos)!==!1,i=e&&e!==`Internal Storage`?e:``,a=r?Array.from(t):Array.from(t).filter(e=>e9(e.name,e.type)!==`video`);if(a.length===0){U(`Videos are skipped in folder uploads — add videos manually in the Videos tab`);return}let o=a.some(e=>e9(e.name,e.type)===`video`),__qrAllSmall=a.every(f=>(f.size||0)<=33554432);for(let e of a)e.lastModified>0&&(Ye.current[e.name]=e.lastModified);if(v&&!b&&!o){let e=await y9(v,i,a);if(e>0){await $n(),U(`Saved ${e} file(s) inside "${i||v.name}"`);return}}if(x9()&&$e&&a.length<=25&&!o){let savedN=0,needAF=!1;for(let f of a){let wr=await __nxWriteToFolderNative(i,f,f.lastModified||0);if(wr.written)savedN++;else if(wr.needsAllFilesAccess)needAF=!0}if(savedN>0){await $n(),U(`Saved ${savedN} file(s) directly to phone folder "${i||`Internal Storage`}"`);return}if(needAF)U(`Grant "Manage All Files" to save files directly to phone storage — saving in app library`)}o&&U(`Saving ${a.length} file${a.length===1?``:`s`}…`);';
  if (!html.includes(qrUploadOrig)) throw new Error('Missing qr upload hook');
  html = html.replace(qrUploadOrig, qrUploadPatch);

  const eiTiNiOrig =
    'ei=async(e,t)=>{let n=t.replace(/[\\\\/]/g,``).trim();if(n&&n!==e.name){if(e.handle&&e.parentHandle){if(await _9(e,n)){await $n(),U(`Renamed to "${n}"`);return}}else if(e.nativePath&&x9()&&await M9(e.nativePath,n)){await $n(),U(`Renamed to "${n}"`);return}h(t=>t.map(t=>t.id===e.id?{...t,name:n,relativePath:t.folderPath?`${t.folderPath}/${n}`:n}:t)),U(`Renamed to "${n}"`)}},ti=async e=>{let t=!1;e.handle&&e.parentHandle?t=await g9(e):e.nativePath&&x9()&&(t=await j9(e.nativePath)),h(t=>t.filter(t=>t.id!==e.id)),Qn([e.id]),yn(e=>e+1),t?(await $n(),U(`THE RECONING OF ALL THINGS: deleted "${e.name}" from phone & player`)):U(`Deleted "${e.name}" from player`)},ni=async e=>{if(e.length===0)return;if(e.length===1){await ti(e[0]);return}let t=!1,n=[];for(let r of e){let e=!1;r.handle&&r.parentHandle?e=await g9(r):r.nativePath&&x9()&&(e=await j9(r.nativePath)),e&&(t=!0),n.push(r.id)}let r=new Set(n);h(e=>e.filter(e=>!r.has(e.id))),Qn(n),yn(e=>e+n.length),t&&await $n(),U(`Deleted ${n.length} items`)},';
  const eiTiNiPatch =
    'ei=async(e,t,ms)=>{let n=(t||e.name||``).replace(/[\\\\/:*?"<>|]/g,``).trim()||e.name,__ms=typeof ms==`number`&&Number.isFinite(ms)&&ms>0?Math.round(ms):0,__rn=n!==e.name;if(!__rn&&!(__ms>0))return;let __syncMeta=async(nameNow,msNow,extra={})=>{let nrp=e.folderPath?`${e.folderPath}/${nameNow}`:nameNow,fm=msNow>0?msNow:e.lastModified;msNow>0&&(Ye.current[nameNow]=msNow);h(t=>t.map(t=>t.id===e.id?{...t,name:nameNow,relativePath:nrp,lastModified:fm,...extra}:t));e.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(e.id,{name:nameNow,relativePath:nrp,lastModified:fm,...extra});if(We.current[e.id]){let curM=We.current[e.id],pm={...curM,...(msNow>0?{addedAt:msNow,originalFileDate:msNow}:{})};We.current={...We.current,[e.id]:pm};await N5(pm);j(t=>({...t,[e.id]:pm}));if(e.id.startsWith(`native:`)&&nameNow!==e.name){let nid=`native:${nrp}`,nm={...pm,id:nid};We.current={...We.current,[nid]:nm};await N5(nm);j(t=>({...t,[nid]:nm}))}}};if(e.handle&&e.parentHandle){if(__rn){if(await _9(e,n)){await __syncMeta(n,__ms),await $n(),U(__ms>0?`Renamed to "${n}" & updated date`:`Renamed to "${n}"`);return}}else if(__ms>0){await __syncMeta(e.name,__ms),U(`Updated file date & time`);return}}else if(e.nativePath&&x9()){if(__rn){if(await M9(e.nativePath,n,__ms)){await __syncMeta(n,__ms),await $n(),U(__ms>0?`Renamed "${n}" & updated date on phone`:`Renamed to "${n}" on phone`);return}if(window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Enable "Manage All Files" to rename this file on phone storage`);return}}else if(__ms>0){let wr=await __nxSetMtimeNative(e.nativePath,__ms);if(wr.updated){await __syncMeta(e.name,__ms),await $n(),U(`Updated date & time on phone`);return}if(wr.needsAllFilesAccess||window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Enable "Manage All Files" to change file date & time on phone storage`);return}}}else if(e.nativePath&&!x9()&&window.__NEXUS_DESKTOP__){if(__rn&&window.__NEXUS_DESKTOP__.renameNativeFile){let r=await window.__NEXUS_DESKTOP__.renameNativeFile(e.nativePath,n,__ms);if(r&&r.renamed){let np=r.newAbsolutePath,nu=window.__NEXUS_DESKTOP__.resolveNativeUrl(np)||e.nativeUrl,lm=__ms>0?__ms:(r.lastModified>0?r.lastModified:e.lastModified);await __syncMeta(n,lm,{nativePath:np,nativeUrl:nu}),U(__ms>0?`Renamed "${n}" & updated date on PC disk`:`Renamed "${n}" on PC disk`);return}}else if(__ms>0&&window.__NEXUS_DESKTOP__.setNativeFileTime){let r=await window.__NEXUS_DESKTOP__.setNativeFileTime(e.nativePath,__ms);if(r&&r.updated){await __syncMeta(e.name,__ms),U(`Updated date & time on PC disk`);return}}}await __syncMeta(n,__ms),U(__rn&&__ms>0?`Renamed to "${n}" & updated date`:__rn?`Renamed to "${n}"`:`Updated file date & time`)},ti=async e=>{let t=!1;if(e.handle&&e.parentHandle)t=await g9(e);else if(e.nativePath&&x9()){t=await j9(e.nativePath);if(!t&&window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Enable "Manage All Files" to delete "${e.name}" from phone storage`);return}}else if(e.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.deleteNativeFile){let r=await window.__NEXUS_DESKTOP__.deleteNativeFile(e.nativePath);t=!!(r&&r.deleted)}h(t=>t.filter(t=>t.id!==e.id)),Qn([e.id]),yn(e=>e+1),t?(x9()&&await $n(),U(`Deleted "${e.name}" from device storage & player`)):U(`Deleted "${e.name}" from player`)},ni=async e=>{if(e.length===0)return;if(e.length===1){await ti(e[0]);return}let t=!1,n=[];for(let r of e){let ok=!1;if(r.handle&&r.parentHandle)ok=await g9(r);else if(r.nativePath&&x9())ok=await j9(r.nativePath);else if(r.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.deleteNativeFile){let d=await window.__NEXUS_DESKTOP__.deleteNativeFile(r.nativePath);ok=!!(d&&d.deleted)}ok&&(t=!0),n.push(r.id)}let r=new Set(n);h(e=>e.filter(e=>!r.has(e.id))),Qn(n),yn(e=>e+n.length),t&&x9()&&await $n(),U(`Deleted ${n.length} items${t?` from storage`:``}`)},__nxMoveFiles=async(entries,targetRel)=>{let cleanRel=String(targetRel||``).replace(/^[\\\\/]+|[\\\\/]+$/g,``).trim(),moved=0,needAF=!1;for(let f of entries){let ok=!1;if(f.nativePath&&x9()){let plug=b9();if(plug&&plug.moveFileAtPath){let res=await plug.moveFileAtPath({absolutePath:f.nativePath,targetFolderRelativePath:cleanRel});if(res&&res.moved)ok=!0;else if(res&&res.needsAllFilesAccess)needAF=!0}}else if(f.handle&&f.parentHandle&&v){try{let dir=v;if(cleanRel)for(let p of cleanRel.split(`/`).filter(Boolean))dir=await dir.getDirectoryHandle(p,{create:!0});let file=await f.handle.getFile(),nh=await dir.getFileHandle(f.name,{create:!0}),wr=await nh.createWritable();await wr.write(await file.arrayBuffer()),await wr.close(),await f.parentHandle.removeEntry(f.name),ok=!0}catch{}}else if(f.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.moveNativeFile&&window.__NEXUS_DESKTOP__.resolveNativeUrl){let sample=Sn.current.find(x=>x.nativePath&&(cleanRel?x.folderPath===cleanRel:x.folderPath===``)),dstDir=``;if(sample&&sample.nativePath){dstDir=sample.nativePath.replace(/[\\\\/][^\\\\/]+$/,``)}else{let sep=f.nativePath.includes(`\\\\`)?`\\\\`:`/`,parts=f.nativePath.split(/[\\\\/]/);parts.pop();if(f.folderPath){let sp=f.folderPath.split(`/`).filter(Boolean);for(let k=0;k<sp.length&&parts.length>1;k++)parts.pop()}if(cleanRel)parts.push(...cleanRel.split(`/`).filter(Boolean));dstDir=parts.join(sep)}if(dstDir){let res=await window.__NEXUS_DESKTOP__.moveNativeFile(f.nativePath,dstDir);if(res&&res.moved){let np=res.newAbsolutePath,nu=window.__NEXUS_DESKTOP__.resolveNativeUrl(np)||f.nativeUrl,nrp=cleanRel?`${cleanRel}/${f.name}`:f.name;ok=!0;h(t=>t.map(x=>x.id===f.id?{...x,folderPath:cleanRel,relativePath:nrp,nativePath:np,nativeUrl:nu}:x)),f.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(f.id,{folderPath:cleanRel,relativePath:nrp,nativePath:np,nativeUrl:nu})}}}else{let nrp=cleanRel?`${cleanRel}/${f.name}`:f.name;h(t=>t.map(x=>x.id===f.id?{...x,folderPath:cleanRel,relativePath:nrp}:x)),f.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(f.id,{folderPath:cleanRel,relativePath:nrp}),ok=!0}if(ok)moved++}cleanRel&&_(e=>Array.from(new Set([...e,cleanRel])).sort(N7));if(moved>0&&(x9()||v))await $n();if(needAF&&moved===0)U(`Enable "Manage All Files" in Permissions to move phone files`);else U(moved>0?`Moved ${moved} file(s) to "${cleanRel||`Internal Storage`}"`:`Could not move selected file(s)`)},';
  if (!html.includes(eiTiNiOrig)) throw new Error('Missing ei/ti/ni hook');
  html = html.replace(eiTiNiOrig, eiTiNiPatch);

  // Pass onMoveFiles prop to eD
  const edCallOrig =
    'onRenameFile:ei,onDeleteFile:ti,onDeleteFiles:ni,onOpenAudio:';
  const edCallPatch =
    'onRenameFile:ei,onDeleteFile:ti,onDeleteFiles:ni,onMoveFiles:__nxMoveFiles,onOpenAudio:';
  if (!html.includes(edCallOrig)) throw new Error('Missing eD onMoveFiles call prop');
  html = html.replace(edCallOrig, edCallPatch);

  // Wire onMoveFiles, move-modal state, and Manage All Files status banner inside eD
  const edSigOrig =
    'onRenameFile:m,onDeleteFile:h,onDeleteFiles:g,onOpenAudio:_,';
  const edSigPatch =
    'onRenameFile:m,onDeleteFile:h,onDeleteFiles:g,onMoveFiles:nxMove,onOpenAudio:_,';
  if (!html.includes(edSigOrig)) throw new Error('Missing eD signature hook');
  html = html.replace(edSigOrig, edSigPatch);

  const edStateOrig =
    '[me,he]=(0,L.useState)(null),[ge,_e]=(0,L.useState)(``),[ve,ye]=(0,L.useState)(!1),[be,xe]=(0,L.useState)(``),';
  const edStatePatch =
    '[me,he]=(0,L.useState)(null),[ge,_e]=(0,L.useState)(``),[nxRenDt,nxSetRenDt]=(0,L.useState)(``),[nxRenOrigMs,nxSetRenOrigMs]=(0,L.useState)(0),[ve,ye]=(0,L.useState)(!1),[be,xe]=(0,L.useState)(``),[nxMvList,nxSetMvList]=(0,L.useState)(null),[nxMvDest,nxSetMvDest]=(0,L.useState)(``),[nxAFOk,nxSetAFOk]=(0,L.useState)(()=>typeof window<`u`&&!!window.__NEXUS_ALL_FILES_GRANTED__);(0,L.useEffect)(()=>{let fn=()=>nxSetAFOk(!!window.__NEXUS_ALL_FILES_GRANTED__);return window.addEventListener(`nexus:perms-updated`,fn),()=>window.removeEventListener(`nexus:perms-updated`,fn)},[]);let ';
  if (!html.includes(edStateOrig)) throw new Error('Missing eD state hook');
  html = html.replace(edStateOrig, edStatePatch);

  const edHeaderBannerOrig =
    '(0,$.jsx)(`input`,{ref:Ce,type:`file`,multiple:!0,webkitdirectory:``,directory:``,className:`hidden`,onChange:e=>{e.target.files&&e.target.files.length>0&&p(M,e.target.files,{allowVideos:!1}),e.target.value=``}})]}),';
  const edHeaderBannerPatch =
    '(0,$.jsx)(`input`,{ref:Ce,type:`file`,multiple:!0,webkitdirectory:``,directory:``,className:`hidden`,onChange:e=>{e.target.files&&e.target.files.length>0&&p(M,e.target.files,{allowVideos:!1}),e.target.value=``}})]}),(typeof window<`u`&&window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform()&&!nxAFOk)&&(0,$.jsxs)(`div`,{className:`mt-2 flex items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs text-amber-100`,children:[(0,$.jsx)(`span`,{className:`min-w-0 flex-1 leading-snug`,children:`Enable "Manage All Files" to edit song art, rename, move, or delete all phone files.`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{void __nxReqAllFiles()},className:`shrink-0 rounded-lg bg-amber-300 px-3 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-amber-200`,children:`Allow All Files`})]}),';
  if (!html.includes(edHeaderBannerOrig)) throw new Error('Missing eD All Files banner hook');
  html = html.replace(edHeaderBannerOrig, edHeaderBannerPatch);

  const edPickMoveOrig =
    ',(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>void ht(),className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-red-400 hover:bg-red-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Xt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Delete`})]})';
  const edPickMovePatch =
    ',(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>{nxSetMvDest(M||``),nxSetMvList(ft)},className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-sky-300 hover:bg-sky-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Ke,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Move`})]}),(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>void ht(),className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-red-400 hover:bg-red-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Xt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Delete`})]})';
  if (!html.includes(edPickMoveOrig)) throw new Error('Missing eD pick bar Move hook');
  html = html.replace(edPickMoveOrig, edPickMovePatch);

  const edMenuMoveOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{he(V),_e(V.name),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ct,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Rename`})]}),';
  const edMenuMovePatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let __om=V.lastModified>0?V.lastModified:Date.now();he(V),_e(V.name),nxSetRenOrigMs(__om),nxSetRenDt(__nxFmtDateLocal(__om)),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ct,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Rename / Date & Time`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetMvDest(V.folderPath||``),nxSetMvList([V]),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ke,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Move to Folder`})]}),(V.nativePath&&typeof window<`u`&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.revealInFolder)&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let p=V.nativePath;ue(null),window.__NEXUS_DESKTOP__.revealInFolder(p)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ze,{className:`h-4 w-4 text-amber-300`}),(0,$.jsx)(`span`,{children:`Reveal in Explorer`})]}),';
  if (!html.includes(edMenuMoveOrig)) throw new Error('Missing eD 3-dot Move/Reveal hook');
  html = html.replace(edMenuMoveOrig, edMenuMovePatch);

  const edCreateFolderEndOrig =
    'className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Create`})]})]})}),';
  const edCreateFolderEndPatch =
    edCreateFolderEndOrig +
    'nxMvList&&nxMvList.length>0&&(0,$.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4`,onClick:()=>nxSetMvList(null),children:(0,$.jsxs)(`form`,{onClick:e=>e.stopPropagation(),onSubmit:async e=>{e.preventDefault(),nxMove&&await nxMove(nxMvList,nxMvDest),nxSetMvList(null),ct.exitPickMode()},className:`w-full max-w-md space-y-4 rounded-2xl border border-zinc-800 bg-[#141418] p-5`,children:[(0,$.jsx)(`h3`,{className:`font-display text-base font-semibold text-white`,children:`Move ${nxMvList.length} File${nxMvList.length===1?``:`s`} to Folder`}),(0,$.jsx)(`input`,{type:`text`,value:nxMvDest,onChange:e=>nxSetMvDest(e.target.value),placeholder:`Destination folder (leave blank for Internal Storage root)`,className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-white focus:border-amber-300 focus:outline-none`}),(0,$.jsxs)(`div`,{className:`steady-scroll max-h-44 space-y-1 overflow-y-auto rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetMvDest(``),className:`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs ${nxMvDest===``?`bg-amber-300/20 font-semibold text-amber-200`:`text-zinc-300 hover:bg-zinc-900`}`,children:`Internal Storage (Root)`}),n.slice(0,80).map(fn=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetMvDest(fn),className:`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs ${nxMvDest===fn?`bg-amber-300/20 font-semibold text-amber-200`:`text-zinc-300 hover:bg-zinc-900`}`,children:fn},fn))]}),(0,$.jsxs)(`div`,{className:`flex justify-end gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetMvList(null),className:`min-h-[44px] rounded-xl px-4 text-sm text-zinc-400 hover:text-white`,children:`Cancel`}),(0,$.jsx)(`button`,{type:`submit`,className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Move Here`})]})]})}),';
  if (!html.includes(edCreateFolderEndOrig)) throw new Error('Missing eD Move modal hook');
  html = html.replace(edCreateFolderEndOrig, edCreateFolderEndPatch);

  // 49. Add complete Video View Forms (List, List Form, Compact, Grid, Theater Grid, Folders, Quality, Format) + 9 Sort/Ordering options + Search in Saved Videos
  const deVidStateOrig =
    '[Fn,K]=(0,L.useState)(()=>W7(`symphony_audio_sort_v2`,{field:`folder`,direction:`asc`})),In=e=>{K(e),G7(`symphony_audio_sort_v2`,e)},';
  const deVidStatePatch =
    deVidStateOrig +
    '[nxVidView,nxSetVidView]=(0,L.useState)(()=>{try{return localStorage.getItem(`symphony_video_view_v1`)||`list`}catch{return`list`}}),nxSaveVidView=m=>{nxSetVidView(m);try{localStorage.setItem(`symphony_video_view_v1`,m)}catch{}},[nxVidSort,nxSetVidSort]=(0,L.useState)(()=>W7(`symphony_video_sort_v1`,{field:`dateAdded`,direction:`desc`})),nxSaveVidSort=s=>{nxSetVidSort(s),G7(`symphony_video_sort_v1`,s)},[nxVidSearch,nxSetVidSearch]=(0,L.useState)(``),[nxVidMenu,nxSetVidMenu]=(0,L.useState)(null),nxVidCtrlRef=(0,L.useRef)(null),[nxFavTick,nxSetFavTick]=(0,L.useState)(0);(0,L.useEffect)(()=>{let fn=()=>nxSetFavTick(x=>x+1);return window.addEventListener(`nexus:video-favs-updated`,fn),()=>window.removeEventListener(`nexus:video-favs-updated`,fn)},[]),(0,L.useEffect)(()=>{if(!nxVidMenu)return;let onDown=e=>{nxVidCtrlRef.current&&!nxVidCtrlRef.current.contains(e.target)&&nxSetVidMenu(null)},onKey=e=>{e.key===`Escape`&&nxSetVidMenu(null)};return document.addEventListener(`pointerdown`,onDown),document.addEventListener(`keydown`,onKey),()=>{document.removeEventListener(`pointerdown`,onDown),document.removeEventListener(`keydown`,onKey)}},[nxVidMenu]);let ';
  if (!html.includes(deVidStateOrig)) throw new Error('Missing DE video organizer state hook');
  html = html.replace(deVidStateOrig, deVidStatePatch);
  // Remove stray `;let ` boundary before next comma by closing statement cleanly with `let ` already replaced: wait, in `let a=1, nxVidView..., [Ln,Rn]=...` we must keep comma chaining! Let's inspect and make sure we didn't introduce `;let ` before `[Ln,Rn]`!

  const deNaSortOrig =
    'na=(0,L.useMemo)(()=>V7(t,Fn.field===`plays`?{field:`folder`,direction:`asc`}:Fn,{getLabel:e=>e.name.replace(/\\.[^.]+$/,``),getDateAdded:e=>e.lastModified,getYear:e=>L7(e).year,getSize:e=>e.size,getFolderPath:e=>e.folderPath,getFileName:e=>e.name}),[t,Fn]),';
  const deNaSortPatch =
    'na=(0,L.useMemo)(()=>{let q=nxVidSearch.trim().toLowerCase(),list=q?t.filter(e=>e.name.toLowerCase().includes(q)||(e.folderPath||``).toLowerCase().includes(q)||(e.extension||``).toLowerCase().includes(q)):[...t],dir=nxVidSort.direction===`asc`?1:-1,hub=typeof window<`u`?window.__NEXUS_HUB__:null,getQ=e=>{let r=n[e.id];return r&&r.videoWidth&&r.videoHeight?Math.min(r.videoWidth,r.videoHeight):(r&&r.videoHeight)||(r&&r.videoWidth)||0},getDur=e=>{let r=n[e.id];return(r&&r.duration>0?r.duration:0)||e.durationSec||0},getRes=e=>{let d=getDur(e);return(hub&&hub.getSavedResumeSec&&hub.getSavedResumeSec(e.id,d,`video:`+e.name+`:`+e.size))||0},getFav=e=>hub&&hub.isVideoFavorite&&hub.isVideoFavorite(e.id)?1:0;return list.sort((a,b)=>{let f=nxVidSort.field;if(f===`alpha`)return M7(a.name.replace(/\\.[^.]+$/,``),b.name.replace(/\\.[^.]+$/,``))*dir;if(f===`dateAdded`){let d=(a.lastModified||0)-(b.lastModified||0);return d===0?M7(a.name,b.name):d*dir}if(f===`duration`){let d=getDur(a)-getDur(b);return d===0?M7(a.name,b.name):d*dir}if(f===`resolution`){let d=getQ(a)-getQ(b);return d===0?M7(a.name,b.name):d*dir}if(f===`size`){let d=(a.size||0)-(b.size||0);return d===0?M7(a.name,b.name):d*dir}if(f===`folder`){let d=N7(a.folderPath||``,b.folderPath||``);return d===0?M7(a.name,b.name)*dir:d*dir}if(f===`format`){let d=M7((a.extension||``).toUpperCase(),(b.extension||``).toUpperCase());return d===0?M7(a.name,b.name):d*dir}if(f===`recent`){let ra=getRes(a),rb=getRes(b),pa=ra>=2?1:0,pb=rb>=2?1:0;if(pa!==pb)return(pb-pa)*(dir===-1?1:-1);let d=ra-rb;return d===0?((a.lastModified||0)-(b.lastModified||0))*dir:d*dir}if(f===`favorites`){let d=getFav(a)-getFav(b);return d===0?M7(a.name,b.name):d*dir}return M7(a.name,b.name)*dir})},[t,n,nxVidSearch,nxVidSort,nxFavTick]),';
  if (!html.includes(deNaSortOrig)) throw new Error('Missing DE na sort hook');
  html = html.replace(deNaSortOrig, deNaSortPatch);

  const deVideosStart =
    'Math.abs(+qi)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsx)(`div`,{className:`px-3 pt-3 pb-2`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}})';
  const deVideosTailMarker =
    'mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)})})]})';
  const dvsIdx = html.indexOf(deVideosStart);
  const dvtIdx = html.indexOf(deVideosTailMarker, dvsIdx);
  if (dvsIdx === -1 || dvtIdx === -1) throw new Error('Missing DE Saved Videos render block');
  const deVideosEnd = dvtIdx + deVideosTailMarker.length;

  const deVideosReplacement =
    'Math.abs(+qi)<=1&&(()=>{let __vForms=[{id:`list`,label:`List`,desc:`Standard video rows`},{id:`detailed`,label:`List Form`,desc:`Full metadata rows`},{id:`compact`,label:`Compact`,desc:`Dense compact rows`},{id:`grid`,label:`Grid View`,desc:`Thumbnail card grid`},{id:`large-grid`,label:`Theater Grid`,desc:`Large widescreen cards`},{id:`folders`,label:`Folders`,desc:`Grouped by folder`},{id:`resolution`,label:`Quality`,desc:`Grouped by 4K / HD / SD`},{id:`format`,label:`Format`,desc:`Grouped by file type`}],__vSorts=[{id:`dateAdded`,label:`Date Added`,asc:`Oldest`,desc:`Newest`},{id:`alpha`,label:`Name`,asc:`A → Z`,desc:`Z → A`},{id:`duration`,label:`Duration`,asc:`Shortest`,desc:`Longest`},{id:`resolution`,label:`Quality`,asc:`Lowest`,desc:`4K First`},{id:`size`,label:`File Size`,asc:`Smallest`,desc:`Largest`},{id:`folder`,label:`Folder`,asc:`Tree A → Z`,desc:`Tree Z → A`},{id:`format`,label:`Format`,asc:`A → Z`,desc:`Z → A`},{id:`recent`,label:`Resume / Progress`,asc:`Unwatched`,desc:`In Progress`},{id:`favorites`,label:`Favorites`,asc:`Others First`,desc:`Favorites First`}],__curForm=__vForms.find(x=>x.id===nxVidView)||__vForms[0],__curSort=__vSorts.find(x=>x.id===nxVidSort.field)||__vSorts[0],__wide=(rn||nxVidView===`grid`||nxVidView===`large-grid`||nxVidView===`detailed`||nxVidView===`folders`||nxVidView===`resolution`||nxVidView===`format`),__iconFor=(id)=>{let c=`h-3.5 w-3.5 shrink-0`;return id===`grid`||id===`large-grid`?(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`rect`,{x:`3`,y:`3`,width:`7`,height:`7`,rx:`1.5`}),(0,$.jsx)(`rect`,{x:`14`,y:`3`,width:`7`,height:`7`,rx:`1.5`}),(0,$.jsx)(`rect`,{x:`3`,y:`14`,width:`7`,height:`7`,rx:`1.5`}),(0,$.jsx)(`rect`,{x:`14`,y:`14`,width:`7`,height:`7`,rx:`1.5`})]}):id===`compact`?(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`path`,{d:`M4 6h16M4 10h16M4 14h16M4 18h16`})]}):id===`detailed`?(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`rect`,{x:`3`,y:`4`,width:`18`,height:`16`,rx:`2`}),(0,$.jsx)(`path`,{d:`M3 10h18M9 10v10`})]}):id===`folders`?(0,$.jsx)(Ke,{className:c}):(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`path`,{d:`M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01`})]})},__getInfo=e=>{let r=n[e.id],i=e.name.replace(/\\.[^.]+$/,``),a=r!=null&&r.videoWidth&&r!=null&&r.videoHeight?Math.min(r.videoWidth,r.videoHeight):(r==null?void 0:r.videoHeight)||(r==null?void 0:r.videoWidth)||0,o=a>=2160||(r&&r.is4k)||e.is4k?`4K`:a>0?`${a}P`:``,dur=(r&&r.duration>0?r.duration:0)||e.durationSec||0,s=dur>0?n9(dur):``,vr=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e.id,dur,`video:`+e.name+`:`+e.size))||0,pct=dur>1&&vr>=2?Math.min(99,Math.round(vr/dur*100)):0,ext=(e.extension||`MP4`).toUpperCase(),sz=t9(e.size),fld=e.folderPath||`Internal Storage`;return{r,i,a,o,dur,s,vr,pct,ext,sz,fld}},__pickBox=(e,sel,sm)=>(0,$.jsx)(`div`,{"data-pick-rail":`true`,role:`checkbox`,"aria-checked":sel,"aria-label":`Select ${e.name}`,onTouchStart:t=>Ca.handleRailTouchStart(e.id,t),onMouseDown:t=>Ca.handleRailMouseDown(e.id,t),onClick:t=>{t.stopPropagation(),Ca.togglePicked(e.id)},style:{touchAction:`none`},className:`flex ${sm?`h-9 w-9`:`h-11 w-11`} shrink-0 cursor-pointer items-center justify-center rounded-xl`,children:(0,$.jsx)(`span`,{className:`flex h-6 w-6 items-center justify-center rounded-lg border transition-colors`,style:sel?{backgroundColor:X.accentLight,borderColor:X.accentLight,color:X.accentContrastText}:{borderColor:`rgba(255,255,255,0.28)`,backgroundColor:`rgba(0,0,0,0.45)`},children:sel&&(0,$.jsx)(Te,{className:`h-4 w-4 stroke-[3]`})})}),__renderItem=(e,mode)=>{let sel=Ca.pickedSet.has(e.id),{r,i,o,s,vr,pct,ext,sz,fld}=__getInfo(e),sub=[o,s,vr>=2?`Left ${n9(vr)}`:``].filter(Boolean).join(` | `)||`${ext} · ${sz}`,onTap=()=>{Ca.suppressNextClickRef.current||(Ca.pickMode?Ca.togglePicked(e.id):(k(),ri(e)))};if(mode===`grid`||mode===`large-grid`){let lg=mode===`large-grid`;return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`group flex flex-col overflow-hidden rounded-2xl border transition-colors ${Ca.pickMode?`select-none`:``} ${sel?`border-white/40`:`border-white/10 bg-zinc-950/65 hover:border-white/25 hover:bg-white/5`}`,style:sel?{backgroundColor:X.accentSoftBg,borderColor:X.accentLight}:void 0,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`relative aspect-video w-full overflow-hidden bg-zinc-900/90 text-left focus:outline-none`,children:[r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]`}):(0,$.jsx)(`div`,{className:`flex h-full w-full items-center justify-center`,style:{color:X.accentLight},children:(0,$.jsx)(Ve,{className:lg?`h-9 w-9`:`h-7 w-7`})}),o&&(0,$.jsx)(`span`,{className:`absolute top-2 left-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white backdrop-blur-sm`,children:o}),s&&(0,$.jsx)(`span`,{className:`absolute right-2 bottom-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-white backdrop-blur-sm`,children:s}),Ca.pickMode&&(0,$.jsx)(`div`,{className:`absolute top-1.5 right-1.5`,children:__pickBox(e,sel,!0)}),pct>0&&(0,$.jsx)(`div`,{className:`absolute inset-x-0 bottom-0 h-1 bg-black/60`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${pct}%`,backgroundColor:X.accentLight}})})]}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5 px-2.5 py-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`min-w-0 flex-1 text-left focus:outline-none`,children:[(0,$.jsx)(`p`,{className:`truncate ${lg?`text-sm`:`text-xs`} font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-0.5 truncate font-mono text-[10px] text-zinc-400 tabular-nums`,children:vr>=2?`Left ${n9(vr)} · ${sz}`:`${ext} · ${sz}${lg&&fld!==`Internal Storage`?` · ${fld}`:``}`})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-8 shrink-0 items-center justify-center rounded-lg px-1 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`})]})]},e.id)}if(mode===`compact`){return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[50px] w-full items-center gap-2 rounded-xl px-2.5 py-1 transition-colors ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!0),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-2.5 text-left focus:outline-none`,children:[(0,$.jsx)(`div`,{className:`flex h-9 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-zinc-900`,style:{color:X.accentLight},children:r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-4 w-4`})}),(0,$.jsx)(`p`,{className:`min-w-0 flex-1 truncate text-xs sm:text-sm font-medium ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`span`,{className:`hidden sm:inline shrink-0 font-mono text-[11px] text-zinc-400 tabular-nums`,children:sub})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-8 shrink-0 items-center justify-center rounded-lg px-1 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`})]},e.id)}if(mode===`detailed`){return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[84px] w-full items-center gap-3 rounded-2xl border border-white/10 bg-zinc-950/60 px-3 py-2.5 transition-colors ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg,borderColor:X.accentLight}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!1),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-3.5 text-left focus:outline-none`,children:[(0,$.jsxs)(`div`,{className:`relative flex h-[64px] w-[114px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/90`,style:{color:X.accentLight},children:[r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-5 w-5`}),pct>0&&(0,$.jsx)(`div`,{className:`absolute inset-x-0 bottom-0 h-1 bg-black/60`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${pct}%`,backgroundColor:X.accentLight}})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm sm:text-[15px] font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsxs)(`div`,{className:`mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-300`,children:[o&&(0,$.jsx)(`span`,{className:`rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 font-semibold`,children:o}),s&&(0,$.jsx)(`span`,{className:`rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 tabular-nums`,children:s}),(0,$.jsx)(`span`,{className:`rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5`,children:ext}),(0,$.jsx)(`span`,{className:`rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 tabular-nums`,children:sz}),vr>=2&&(0,$.jsx)(`span`,{className:`rounded-md px-1.5 py-0.5 font-semibold`,style:{backgroundColor:X.accentSoftBg,color:X.accentLight},children:`Left ${n9(vr)}`}),fld!==`Internal Storage`&&(0,$.jsx)(`span`,{className:`truncate max-w-[160px] text-zinc-400`,children:fld})]})]})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-11 shrink-0 items-center justify-center rounded-xl px-1.5 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)}return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[76px] w-full items-center gap-2.5 rounded-2xl px-3 py-2 transition-colors ${rn?`border border-white/10 bg-zinc-950/50`:``} ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!1),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-4 text-left focus:outline-none`,children:[(0,$.jsx)(`div`,{className:`flex h-[64px] w-[114px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/90`,style:{color:X.accentLight},children:r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-5 w-5`})}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-[15px] font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-xs font-medium tabular-nums text-zinc-300/80`,children:sub})]})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-11 shrink-0 items-center justify-center rounded-xl px-1.5 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)},__renderBody=()=>{if(na.length===0)return(0,$.jsx)(`p`,{className:`px-6 py-12 text-center text-sm text-zinc-400`,children:`No matching videos found.`});if(nxVidView===`folders`||nxVidView===`resolution`||nxVidView===`format`){let gm=new Map;for(let e of na){let{a,ext,fld}=__getInfo(e),k=nxVidView===`folders`?fld:nxVidView===`format`?`.${ext} Videos`:a>=2160?`4K UHD (2160p+)`:a>=1080?`Full HD (1080p)`:a>=720?`HD (720p)`:a>0?`SD (${a}p)`:`Standard / Other`,arr=gm.get(k)||[];arr.push(e),gm.set(k,arr)}let groups=Array.from(gm.entries());return(0,$.jsx)(`div`,{className:`space-y-4 p-3 sm:p-4`,children:groups.map(([gName,items])=>(0,$.jsxs)(`section`,{className:`rounded-2xl border border-white/10 bg-zinc-950/50 p-3`,children:[(0,$.jsxs)(`div`,{className:`mb-2.5 flex items-center justify-between gap-2 border-b border-white/10 pb-2`,children:[(0,$.jsx)(`h3`,{className:`truncate font-display text-xs font-semibold uppercase tracking-wider text-zinc-200`,children:gName}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400 tabular-nums`,children:`${items.length} video${items.length===1?``:`s`}`})]}),(0,$.jsx)(`div`,{className:`grid grid-cols-1 gap-2 md:grid-cols-2`,children:items.map(e=>__renderItem(e,`list`))})]},gName))})}let cls=nxVidView===`grid`?`grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 lg:grid-cols-4`:nxVidView===`large-grid`?`grid grid-cols-1 gap-3.5 p-3 sm:grid-cols-2 lg:grid-cols-3`:nxVidView===`detailed`?`grid grid-cols-1 gap-2.5 p-3 lg:grid-cols-2`:nxVidView===`compact`?`space-y-1 px-2 py-2`:rn?`grid grid-cols-1 gap-3 p-4 xl:grid-cols-2`:`space-y-0.5 px-1 py-1.5`;return(0,$.jsx)(`div`,{className:cls,children:na.map(e=>__renderItem(e,nxVidView))})};return(0,$.jsxs)(`div`,{className:__wide?`mx-auto max-w-6xl xl:max-w-7xl px-2 sm:px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsx)(`div`,{className:`px-3 pt-3 pb-2`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Saved Videos`}),(0,$.jsxs)(`p`,{className:`font-mono text-xs text-zinc-400`,children:[nxVidSearch.trim()?`${na.length} of ${t.length}`:t.length,` `,t.length===1?`video`:`videos`,` added by you`]})]}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToMp3&&window.__NEXUS_HUB__.openVideoToMp3()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:`6`,cy:`18`,r:`3`}),(0,$.jsx)(`circle`,{cx:`18`,cy:`16`,r:`3`})]}),(0,$.jsx)(`span`,{children:`Video to MP3`})]}),(0,$.jsx)(`input`,{ref:oi,type:`file`,accept:`${Z7},.srt,.vtt,.ass,.ssa`,multiple:!0,onChange:e=>{e.target.files&&e.target.files.length>0&&(ne(e.target.files,void 0,{allowVideos:!0}),e.target.value=``)},className:`hidden`}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoBatchModal&&window.__NEXUS_HUB__.openVideoBatchModal()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Batch (1 GB)`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload Video / Subtitles`})]})]})]}),t.length>0&&(0,$.jsxs)(`div`,{ref:nxVidCtrlRef,className:`relative z-20 space-y-2 border-b border-white/10 px-4 py-2.5`,children:[(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-[160px] flex-1 items-center gap-2 rounded-xl border border-white/15 bg-zinc-950/90 px-3`,children:[(0,$.jsx)(Ft,{className:`h-3.5 w-3.5 shrink-0 text-zinc-400`}),(0,$.jsx)(`input`,{type:`text`,value:nxVidSearch,onChange:e=>nxSetVidSearch(e.target.value),placeholder:`Search videos...`,className:`min-h-[36px] w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none`}),nxVidSearch&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetVidSearch(``),"aria-label":`Clear video search`,className:`text-zinc-400 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-3.5 w-3.5`})})]}),(0,$.jsxs)(`div`,{className:`relative flex items-center gap-1.5`,children:[(0,$.jsxs)(`div`,{className:`inline-flex h-9 items-center overflow-hidden rounded-xl border border-white/15 bg-zinc-950/90`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetVidMenu(m=>m===`sort`?null:`sort`),className:`flex h-full items-center gap-1.5 px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10`,children:[(0,$.jsx)(`span`,{className:`text-zinc-400`,children:`Order:`}),(0,$.jsx)(`span`,{style:{color:X.accentLight},children:__curSort.label}),(0,$.jsx)(`span`,{className:`text-[10px] text-zinc-400`,children:`▾`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSaveVidSort({field:nxVidSort.field,direction:nxVidSort.direction===`asc`?`desc`:`asc`}),title:nxVidSort.direction===`asc`?__curSort.asc:__curSort.desc,"aria-label":`Toggle sort direction`,className:`flex h-full items-center border-l border-white/10 px-2.5 font-mono text-xs font-bold text-zinc-200 hover:bg-white/10`,children:nxVidSort.direction===`asc`?`↑`:`↓`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetVidMenu(m=>m===`form`?null:`form`),className:`flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-zinc-950/90 px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10`,children:[__iconFor(nxVidView),(0,$.jsx)(`span`,{children:__curForm.label}),(0,$.jsx)(`span`,{className:`text-[10px] text-zinc-400`,children:`▾`})]}),nxVidMenu===`sort`&&(0,$.jsxs)(`div`,{className:`steady-scroll absolute top-11 right-0 z-40 max-h-80 w-60 overflow-y-auto rounded-2xl border border-white/15 bg-[#121216]/95 p-1.5 shadow-2xl backdrop-blur-xl`,children:[(0,$.jsx)(`p`,{className:`px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400`,children:`Order Videos By`}),__vSorts.map(o=>{let act=nxVidSort.field===o.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{act?nxSaveVidSort({field:o.id,direction:nxVidSort.direction===`asc`?`desc`:`asc`}):nxSaveVidSort({field:o.id,direction:o.id===`alpha`||o.id===`folder`||o.id===`format`?`asc`:`desc`}),nxSetVidMenu(null)},className:`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${act?`font-semibold`:`text-zinc-200 hover:bg-white/10`}`,style:act?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:[(0,$.jsx)(`span`,{children:o.label}),(0,$.jsx)(`span`,{className:`font-mono text-[10px] opacity-80`,children:act?(nxVidSort.direction===`asc`?o.asc:o.desc):o.desc})]},o.id)})]}),nxVidMenu===`form`&&(0,$.jsxs)(`div`,{className:`steady-scroll absolute top-11 right-0 z-40 max-h-80 w-64 overflow-y-auto rounded-2xl border border-white/15 bg-[#121216]/95 p-1.5 shadow-2xl backdrop-blur-xl`,children:[(0,$.jsx)(`p`,{className:`px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400`,children:`All Display Forms`}),__vForms.map(f=>{let act=nxVidView===f.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSaveVidView(f.id),nxSetVidMenu(null)},className:`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${act?`font-semibold`:`text-zinc-200 hover:bg-white/10`}`,style:act?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:[__iconFor(f.id),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate`,children:f.label}),(0,$.jsx)(`p`,{className:`truncate text-[10px] opacity-70`,children:f.desc})]})]},f.id)})]})]})]}),(0,$.jsx)(`div`,{className:`no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5`,children:__vForms.map(f=>{let act=nxVidView===f.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSaveVidView(f.id),className:`flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${act?``:`border-white/10 bg-zinc-950/80 text-zinc-300 hover:bg-white/10 hover:text-white`}`,style:act?{backgroundColor:X.accentLight,borderColor:X.accentLight,color:X.accentContrastText}:void 0,children:[__iconFor(f.id),(0,$.jsx)(`span`,{children:f.label})]},f.id)})})]}),t.length===0?(0,$.jsxs)(`div`,{className:`px-6 py-16 text-center`,children:[(0,$.jsx)(Ve,{className:`mx-auto h-10 w-10 text-zinc-600`}),(0,$.jsx)(`p`,{className:`mt-3 text-sm text-zinc-300`,children:`No saved videos yet.`}),(0,$.jsx)(`p`,{className:`mt-1 text-xs text-zinc-500`,children:`Upload individual videos & subtitles so large files never slow down the player.`}),(0,$.jsxs)(`div`,{className:`mt-4 flex flex-wrap items-center justify-center gap-2.5`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoBatchModal&&window.__NEXUS_HUB__.openVideoBatchModal()},className:`flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Batch Import (1 GB)`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload Video & Subtitles`})]})]})]}):__renderBody()]})})()';

  html = html.slice(0, dvsIdx) + deVideosReplacement + html.slice(deVideosEnd);

  // 50. Eliminate the "Delete All Uploaded Media & Reset Library" button & wipe handler
  const deleteAllBlockOrig =
    'a>0&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{m(),t()},className:`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-sm font-medium text-amber-200 hover:bg-amber-500/20 transition-colors sm:col-span-2`,children:[(0,$.jsx)(nt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Rescan All Songs, Tags, Folders & Names`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{S(),t()},className:`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-rose-200 hover:bg-rose-500/20 transition-colors sm:col-span-2`,children:[(0,$.jsx)(Xt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Delete All Uploaded Media & Reset Library`})]})]})';
  const deleteAllBlockPatch =
    'a>0&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{m(),t()},className:`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-sm font-medium text-amber-200 hover:bg-amber-500/20 transition-colors sm:col-span-2`,children:[(0,$.jsx)(nt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Rescan All Songs, Tags, Folders & Names`})]})';
  if (!html.includes(deleteAllBlockOrig)) throw new Error('Missing Delete All Uploaded Media button hook');
  html = html.replace(deleteAllBlockOrig, deleteAllBlockPatch);
  html = html.replace('onClearAllUploadedData:lr', 'onClearAllUploadedData:()=>{}');

  // 51. Prefer customLastModifiedMs if supplied, otherwise true originalFileDate / disk file lastModified over import addedAt in Lr
  const lrOrigDateOrig =
    'i=n&&Ye.current[n.name]||(r!=null&&r.originalFileDate&&r.originalFileDate>0?r.originalFileDate:0)||(r!=null&&r.addedAt&&r.addedAt>0?r.addedAt:0)||(n!=null&&n.lastModified&&n.lastModified>0?n.lastModified:0)||Date.now();';
  const lrOrigDatePatch =
    'i=(typeof t.customLastModifiedMs==`number`&&Number.isFinite(t.customLastModifiedMs)&&t.customLastModifiedMs>0?Math.round(t.customLastModifiedMs):0)||(r!=null&&r.originalFileDate&&r.originalFileDate>0&&(!(n!=null&&n.lastModified>0)||r.originalFileDate<=n.lastModified)?r.originalFileDate:0)||(n!=null&&n.lastModified&&n.lastModified>0?n.lastModified:0)||(n&&Ye.current[n.name])||(r!=null&&r.addedAt&&r.addedAt>0?r.addedAt:0)||Date.now();';
  if (!html.includes(lrOrigDateOrig)) throw new Error('Missing Lr original date hook');
  html = html.replace(lrOrigDateOrig, lrOrigDatePatch);

  // 52. Add File Name & Date/Time modifier inside oD (Modify Audio Artwork & Tags) and Date/Time modifier inside eD Rename modal
  const odTitleFieldOrig =
    '(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`label`,{className:`mb-1 block text-xs font-medium text-zinc-400`,children:`Title`}),(0,$.jsx)(`input`,{type:`text`,value:c,onChange:e=>l(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none`,placeholder:`Track title`})]}),';
  const odTitleFieldPatch =
    '(0,$.jsxs)(`div`,{className:`grid grid-cols-1 gap-3 sm:grid-cols-2`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`label`,{className:`mb-1 block text-xs font-medium text-zinc-400`,children:`File Name`}),(0,$.jsx)(`input`,{type:`text`,value:nxFileName,onChange:e=>nxSetFileName(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none`,placeholder:`song.mp3`})]}),(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex items-center justify-between gap-2`,children:[(0,$.jsx)(`label`,{className:`block text-xs font-medium text-zinc-400`,children:`File Date & Time`}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetDateStr(__nxFmtDateLocal(nxOrigDateMs)),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Original`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetDateStr(__nxFmtDateLocal(Date.now())),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Now`})]})]}),(0,$.jsx)(`input`,{type:`datetime-local`,step:1,value:nxDateStr,onChange:e=>nxSetDateStr(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 font-mono text-xs text-zinc-100 [color-scheme:dark] focus:border-violet-500 focus:outline-none`})]})]}),' + odTitleFieldOrig;
  if (!html.includes(odTitleFieldOrig)) throw new Error('Missing oD Title field hook');
  html = html.replace(odTitleFieldOrig, odTitleFieldPatch);

  const edRenameModalOrig =
    'onSubmit:async e=>{e.preventDefault(),ge.trim()&&(await m(me,ge.trim()),he(null))},className:`w-full max-w-sm space-y-4 rounded-2xl border border-zinc-800 bg-[#141418] p-5`,children:[(0,$.jsx)(`h3`,{className:`font-display text-base font-semibold text-white`,children:`Rename File`}),(0,$.jsx)(`input`,{type:`text`,value:ge,onChange:e=>_e(e.target.value),autoFocus:!0,className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-white focus:border-amber-300 focus:outline-none`}),(0,$.jsxs)(`div`,{className:`flex justify-end gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>he(null),className:`min-h-[44px] rounded-xl px-4 text-sm text-zinc-400 hover:text-white`,children:`Cancel`}),(0,$.jsx)(`button`,{type:`submit`,className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Rename`})]})';
  const edRenameModalPatch =
    'onSubmit:async e=>{e.preventDefault();let __nm=ge.trim()||me.name,__dtChg=nxRenDt&&nxRenDt!==__nxFmtDateLocal(nxRenOrigMs),__dtMs=__dtChg?__nxParseDateLocal(nxRenDt):nxRenOrigMs;await m(me,__nm,__dtMs>0?__dtMs:void 0),he(null)},className:`w-full max-w-sm space-y-4 rounded-2xl border border-zinc-800 bg-[#141418] p-5`,children:[(0,$.jsx)(`h3`,{className:`font-display text-base font-semibold text-white`,children:`Rename & Date / Time`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`label`,{className:`mb-1 block text-xs font-medium text-zinc-400`,children:`File Name`}),(0,$.jsx)(`input`,{type:`text`,value:ge,onChange:e=>_e(e.target.value),autoFocus:!0,className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-white focus:border-amber-300 focus:outline-none`})]}),(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex items-center justify-between gap-2`,children:[(0,$.jsx)(`label`,{className:`block text-xs font-medium text-zinc-400`,children:`File Date & Time`}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetRenDt(__nxFmtDateLocal(nxRenOrigMs||me.lastModified||Date.now())),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Original`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetRenDt(__nxFmtDateLocal(Date.now())),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Now`})]})]}),(0,$.jsx)(`input`,{type:`datetime-local`,step:1,value:nxRenDt,onChange:e=>nxSetRenDt(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 font-mono text-xs text-white [color-scheme:dark] focus:border-amber-300 focus:outline-none`})]}),(0,$.jsxs)(`div`,{className:`flex justify-end gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>he(null),className:`min-h-[44px] rounded-xl px-4 text-sm text-zinc-400 hover:text-white`,children:`Cancel`}),(0,$.jsx)(`button`,{type:`submit`,className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Save`})]})';
  if (!html.includes(edRenameModalOrig)) throw new Error('Missing eD Rename modal hook');
  html = html.replace(edRenameModalOrig, edRenameModalPatch);

  // 53. Add "Add to Clock" menu items in Song 3-dot menu (DE) and NowPlaying 3-dot menu
  const songAddClockOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Un([Ln.id]),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Et,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Add to playlist`})]}),';
  const songAddClockPatch =
    songAddClockOrig +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.addSongsToClock&&window.__NEXUS_HUB__.addSongsToClock([Ln.id]),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(ke,{className:`h-4 w-4 text-amber-300`}),(0,$.jsx)(`span`,{children:`Add to Clock`})]}),';
  if (!html.includes(songAddClockOrig)) throw new Error('Missing song Add to Clock menu hook');
  html = html.replace(songAddClockOrig, songAddClockPatch);

  const npAddClockOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),yr(!0)},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Yt,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Sleep Timer`})]}),';
  const npAddClockPatch =
    npAddClockOrig +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),aa&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.addSongsToClock&&window.__NEXUS_HUB__.addSongsToClock([aa.id]),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(ke,{className:`h-4 w-4 text-amber-300`}),(0,$.jsx)(`span`,{children:`Clock & Alarms`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDiyThemeModal&&window.__NEXUS_HUB__.openDiyThemeModal()},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(St,{className:`h-4 w-4 text-cyan-300`}),(0,$.jsx)(`span`,{children:`DIY Themes`})]}),';
  if (!html.includes(npAddClockOrig)) throw new Error('Missing NowPlaying Add to Clock menu hook');
  html = html.replace(npAddClockOrig, npAddClockPatch);

  // 54. Apply Themeable NEXUS #1 Cyber-HUD / DIY Aesthetic (controlled dynamically via data-nx-* attributes & CSS custom properties, defaulting cleanly to Original Default)
  html = html
    .split('https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..700&family=JetBrains+Mono:wght@400;500;600&family=Outfit:wght@500;600;700&display=swap')
    .join('https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600;700&family=Cormorant+Garamond:wght@500;600;700&family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..700&family=JetBrains+Mono:wght@400;500;600&family=Orbitron:wght@700;800;900&family=Outfit:wght@500;600;700&display=swap');

  const cyberOwOrig =
    'Ow={bg:`#16161b`,bgSecondary:`#0d0d11`,miniBg:`#23232b`,isLight:!1,text:`#ffffff`,mutedText:`rgba(255, 255, 255, 0.72)`,subtleBorder:`rgba(255, 255, 255, 0.14)`,trackBg:`rgba(255, 255, 255, 0.2)`,trackFill:`#ffffff`,pillBg:`rgba(255, 255, 255, 0.12)`},kw={...Ow,headerBg:`#121216`,navBg:`rgba(9, 9, 11, 0.95)`,accent:`#f97316`,accentLight:`#fb923c`,accentGradientFrom:`#f97316`,accentGradientTo:`#f59e0b`,accentContrastText:`#09090b`,accentSoftBg:`rgba(245, 158, 11, 0.15)`,accentRowBg:`rgba(245, 158, 11, 0.16)`,accentBorder:`rgba(245, 158, 11, 0.42)`}';
  const cyberOwPatch =
    'Ow={bg:`var(--nx-ow-bg, #16161b)`,bgSecondary:`var(--nx-ow-bg2, #0d0d11)`,miniBg:`var(--nx-ow-mini, #23232b)`,isLight:!1,text:`var(--nx-ow-text, #ffffff)`,mutedText:`var(--nx-ow-muted, rgba(255, 255, 255, 0.72))`,subtleBorder:`var(--nx-ow-border, rgba(255, 255, 255, 0.14))`,trackBg:`var(--nx-ow-track-bg, rgba(255, 255, 255, 0.2))`,trackFill:`var(--nx-ow-track-fill, #ffffff)`,pillBg:`var(--nx-ow-pill, rgba(255, 255, 255, 0.12))`},kw={...Ow,headerBg:`var(--nx-kw-hdr, #121216)`,navBg:`var(--nx-kw-nav, rgba(9, 9, 11, 0.95))`,accent:`var(--nx-kw-accent, #f97316)`,accentLight:`var(--nx-kw-accent-hi, #fb923c)`,accentGradientFrom:`var(--nx-kw-grad-from, #f97316)`,accentGradientTo:`var(--nx-kw-grad-to, #f59e0b)`,accentContrastText:`var(--nx-kw-contrast, #09090b)`,accentSoftBg:`var(--nx-kw-soft, rgba(245, 158, 11, 0.15))`,accentRowBg:`var(--nx-kw-row, rgba(245, 158, 11, 0.16))`,accentBorder:`var(--nx-kw-border, rgba(245, 158, 11, 0.42))`}';
  if (!html.includes(cyberOwOrig)) throw new Error('Missing Cyber HUD Ow/kw palette hook');
  html = html.replace(cyberOwOrig, cyberOwPatch);

  // App outer shell + Sidebar branding
  const hudShellOrig = 'className:`relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`';
  if (!html.includes(hudShellOrig)) throw new Error('Missing HUD outer shell hook');
  html = html.replace(hudShellOrig, 'className:`nexus-hud-shell relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`');

  const hudSidebarOrig = 'className:`relative z-20 flex w-60 shrink-0 flex-col justify-between border-r border-zinc-800/70 p-4 transition-colors duration-300 ${ci?``:si?`bg-black/65`:`bg-[#09090b]`}`';
  if (!html.includes(hudSidebarOrig)) throw new Error('Missing HUD sidebar hook');
  html = html.replace(hudSidebarOrig, 'className:`nexus-hud-sidebar relative z-20 flex w-60 shrink-0 flex-col justify-between border-r border-zinc-800/70 p-4 transition-colors duration-300 ${ci?``:si?`bg-black/65`:`bg-[#09090b]`}`');

  // Custom Cyberpunk NEXUS #1 Vector Wordmark (uses CSS vars for live DIY coloring)
  const hudWordmarkSvg = (uid, cls) => {
    const gPaths = [
      'M 28 21 L 41 21 L 51 54 L 60 25 L 79 14 L 58 75 L 47 75 L 36 42 L 26 73 L 11 85 Z',
      'M 76 26 H 117 L 114 35 H 85 L 82 44 H 107 L 104 53 H 79 L 76 62 H 106 L 102 71 H 63 Z',
      'M 122 26 H 137 L 145 40 L 187 12 L 166 32 L 152 48 L 165 71 H 150 L 142 57 L 107 85 L 124 62 L 134 47 Z',
      'M 183 26 H 196 L 187 59 H 204 L 213 26 H 225 L 213 66 L 205 71 H 175 L 171 65 Z',
      'M 231 26 H 267 L 263 35 H 238 L 236 43 H 258 L 262 48 L 256 66 L 248 71 H 214 L 218 62 H 245 L 247 53 H 224 L 220 48 L 225 30 Z',
      'M 282 26 H 289 L 279 71 H 272 Z',
      'M 295 26 H 302 L 292 71 H 285 Z',
      'M 269 39 H 304 L 302 46 H 267 Z',
      'M 266 52 H 301 L 299 59 H 264 Z',
      'M 322 15 H 336 L 320 74 L 303 81 L 316 30 L 304 38 L 306 27 Z',
    ];
    const renderGlyphGroup = (attrs) =>
      `(0,$.jsxs)(\`g\`,{${attrs},children:[${gPaths.map((d) => `(0,$.jsx)(\`path\`,{d:\`${d}\`})`).join(',')}]})`;
    return (
      `(0,$.jsxs)(\`svg\`,{role:\`img\`,"aria-label":\`NEXUS #1\`,viewBox:\`0 0 348 100\`,className:\`${cls}\`,fill:\`none\`,children:[` +
        `(0,$.jsxs)(\`defs\`,{children:[` +
          `(0,$.jsxs)(\`linearGradient\`,{id:\`nxLgFill-${uid}\`,x1:\`0%\`,y1:\`0%\`,x2:\`0%\`,y2:\`100%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,style:{stopColor:\`var(--nx-c1-hi, #fff9a6)\`}}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`40%\`,style:{stopColor:\`var(--nx-c1, #ffe600)\`}}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,style:{stopColor:\`var(--nx-c1-deep, #f59e0b)\`}})` +
          `]}),` +
          `(0,$.jsxs)(\`radialGradient\`,{id:\`nxLgYellowMist-${uid}\`,cx:\`50%\`,cy:\`50%\`,r:\`50%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,style:{stopColor:\`var(--nx-c1, #ffe600)\`,stopOpacity:0.62}}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,style:{stopColor:\`var(--nx-c1, #ffe600)\`,stopOpacity:0}})` +
          `]}),` +
          `(0,$.jsxs)(\`radialGradient\`,{id:\`nxLgPinkMist-${uid}\`,cx:\`50%\`,cy:\`50%\`,r:\`50%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,style:{stopColor:\`var(--nx-c3, #ff2a85)\`,stopOpacity:0.72}}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,style:{stopColor:\`var(--nx-c3, #ff2a85)\`,stopOpacity:0}})` +
          `]}),` +
          `(0,$.jsxs)(\`radialGradient\`,{id:\`nxLgCyanMist-${uid}\`,cx:\`50%\`,cy:\`50%\`,r:\`50%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,style:{stopColor:\`var(--nx-c2, #22d3ee)\`,stopOpacity:0.65}}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,style:{stopColor:\`var(--nx-c2, #22d3ee)\`,stopOpacity:0}})` +
          `]})` +
        `]}),` +
        `(0,$.jsxs)(\`g\`,{children:[` +
          `(0,$.jsx)(\`circle\`,{cx:\`32\`,cy:\`22\`,r:\`23\`,fill:\`url(#nxLgYellowMist-${uid})\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`254\`,cy:\`24\`,r:\`23\`,fill:\`url(#nxLgPinkMist-${uid})\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`236\`,cy:\`72\`,r:\`18\`,fill:\`url(#nxLgYellowMist-${uid})\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`322\`,cy:\`77\`,r:\`19\`,fill:\`url(#nxLgCyanMist-${uid})\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M177 77 L182 71 M185 77 L190 71 M193 77 L198 71 M201 77 L206 71 M209 77 L214 71 M217 77 L222 71\`,style:{stroke:\`var(--nx-c1, #ffe600)\`},strokeWidth:2.6,strokeLinecap:\`square\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M19 77 V91 M24 76 V87 M27 76 V82\`,style:{stroke:\`var(--nx-c3, #ff2a85)\`},strokeWidth:2.2,strokeLinecap:\`round\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M233 72 V93 M239 72 V89 M245 71 V85\`,style:{stroke:\`var(--nx-c1, #ffe600)\`},strokeWidth:2.1,strokeLinecap:\`round\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M319 77 V95 M325 76 V89\`,style:{stroke:\`var(--nx-c2, #22d3ee)\`},strokeWidth:2.1,strokeLinecap:\`round\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`14\`,cy:\`16\`,r:\`1.5\`,style:{fill:\`var(--nx-c1, #ffe600)\`}}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`21\`,cy:\`9\`,r:\`1.8\`,style:{fill:\`var(--nx-c1, #ffe600)\`}}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`268\`,cy:\`12\`,r:\`1.8\`,style:{fill:\`var(--nx-c3, #ff2a85)\`}}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`276\`,cy:\`19\`,r:\`1.3\`,style:{fill:\`var(--nx-c3, #ff2a85)\`}}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`20\`,cy:\`94\`,r:\`1.4\`,style:{fill:\`var(--nx-c3, #ff2a85)\`}}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`233\`,cy:\`96\`,r:\`1.4\`,style:{fill:\`var(--nx-c1, #ffe600)\`}})` +
        `]}),` +
        renderGlyphGroup('transform:`translate(-2.4 2.2)`,style:{fill:`var(--nx-c2, #00f0ff)`,stroke:`var(--nx-c2, #00f0ff)`},strokeWidth:7.5,strokeLinejoin:`miter`,strokeMiterlimit:3') + `,` +
        renderGlyphGroup('transform:`translate(2.4 -1.2)`,style:{fill:`var(--nx-c3, #ff2a85)`,stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:6.5,strokeLinejoin:`miter`,strokeMiterlimit:3') + `,` +
        renderGlyphGroup('fill:`#061018`,stroke:`#061018`,strokeWidth:2.8,strokeLinejoin:`miter`,strokeMiterlimit:3') + `,` +
        renderGlyphGroup(`fill:\`url(#nxLgFill-${uid})\`,style:{stroke:\`var(--nx-c1-hi, #fff9a6)\`},strokeWidth:1.05,strokeLinejoin:\`miter\`,strokeMiterlimit:3`) + `,` +
        `(0,$.jsx)(\`path\`,{d:\`M24 38 L36 42 M54 41 L68 36 M47 64 L58 60 M76 31 H96 M73 48 H90 M129 36 L141 34 M152 34 L166 24 M143 57 L157 60 M178 44 L188 46 M184 64 H204 M209 42 L220 44 M232 30 H253 M229 47 H250 M223 65 H244 M317 44 L327 42 M310 64 L321 62\`,stroke:\`#854d0e\`,strokeWidth:1.15,opacity:0.74}),` +
        `(0,$.jsxs)(\`g\`,{children:[` +
          `(0,$.jsx)(\`rect\`,{x:\`50\`,y:\`48.5\`,width:\`28\`,height:\`2.2\`,style:{fill:\`var(--nx-c2, #00f0ff)\`},opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`101\`,y:\`37.5\`,width:\`29\`,height:\`2\`,style:{fill:\`var(--nx-c2, #00f0ff)\`},opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`196\`,y:\`28.5\`,width:\`37\`,height:\`2.2\`,style:{fill:\`var(--nx-c2, #00f0ff)\`},opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`255\`,y:\`46.5\`,width:\`24\`,height:\`2\`,style:{fill:\`var(--nx-c2, #00f0ff)\`},opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`12\`,y:\`55.5\`,width:\`25\`,height:\`2\`,style:{fill:\`var(--nx-c3, #ff2a85)\`},opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`129\`,y:\`53.5\`,width:\`29\`,height:\`2.1\`,style:{fill:\`var(--nx-c3, #ff2a85)\`},opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`221\`,y:\`58.5\`,width:\`25\`,height:\`2\`,style:{fill:\`var(--nx-c3, #ff2a85)\`},opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`296\`,y:\`33.5\`,width:\`26\`,height:\`2\`,style:{fill:\`var(--nx-c3, #ff2a85)\`},opacity:0.9})` +
        `]}),` +
        `(0,$.jsx)(\`path\`,{d:\`M4 24 V6 H24\`,style:{stroke:\`var(--nx-c2, #22d3ee)\`},strokeWidth:1.6,opacity:0.85}),` +
        `(0,$.jsx)(\`path\`,{d:\`M316 94 H342 V75\`,style:{stroke:\`var(--nx-c1, #ffe600)\`},strokeWidth:1.6,opacity:0.85})` +
      `]})`
    );
  };

  const hudDeskLogoOrig = '(0,$.jsx)(`span`,{className:`font-display text-xl font-bold tracking-tight text-white`,children:`NEXUS #1`})';
  if (!html.includes(hudDeskLogoOrig)) throw new Error('Missing HUD desktop logo hook');
  html = html.replace(
    hudDeskLogoOrig,
    '(0,$.jsxs)(`span`,{className:`inline-flex shrink-0 items-center`,children:[' +
      '(0,$.jsx)(`span`,{className:`nexus-orig-logo font-display text-xl font-bold tracking-tight text-white`,children:`NEXUS #1`}),' +
      '(0,$.jsx)(`span`,{className:`nexus-hud-logo nexus-hud-logo-desk inline-flex shrink-0 items-center`,"data-nexus-letter-keep":`true`,children:' +
      hudWordmarkSvg('desk', 'nexus-hud-logo-svg-desk') +
      '})]})',
  );

  // DE container & Header PCB Backdrop
  const hudDeOrig = 'className:`relative flex h-full flex-col ${v?`bg-transparent [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]`:`bg-[#0b0b0e]`}`';
  if (!html.includes(hudDeOrig)) throw new Error('Missing HUD DE canvas hook');
  html = html.replace(hudDeOrig, 'className:`nexus-hud-de relative flex h-full flex-col ${v?`bg-transparent [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]`:`nexus-hud-canvas bg-[#0b0b0e]`}`');

  const hudPcbSvg =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 420 112`,preserveAspectRatio:`xMidYMid slice`,className:`nexus-hud-pcb-svg`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M0 16 H46 L62 32 H152 M18 32 H42 L56 46 H112 M420 14 H338 L314 38 H222 M420 40 H366 L346 60 H276 M280 8 H312 L324 20 H396`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:0.9}),(0,$.jsx)(`path`,{d:`M165 18 H208 L220 30 H248`,style:{stroke:`var(--nx-c1, #fde047)`},strokeWidth:0.8,opacity:0.45}),(0,$.jsx)(`circle`,{cx:`152`,cy:`32`,r:`2`,style:{fill:`var(--nx-c2, #22d3ee)`}}),(0,$.jsx)(`circle`,{cx:`112`,cy:`46`,r:`1.8`,style:{fill:`var(--nx-c2, #22d3ee)`}}),(0,$.jsx)(`circle`,{cx:`222`,cy:`38`,r:`2`,style:{fill:`var(--nx-c2, #22d3ee)`}}),(0,$.jsx)(`circle`,{cx:`276`,cy:`60`,r:`1.8`,style:{fill:`var(--nx-c2, #22d3ee)`}}),(0,$.jsx)(`circle`,{cx:`248`,cy:`30`,r:`1.8`,style:{fill:`var(--nx-c1, #fde047)`},opacity:0.7})]}),';

  const hudHdrOpenOrig =
    'className:`relative z-30 shrink-0 transition-colors duration-500 ${v?``:`border-b border-zinc-800/70 bg-[#121216]`}`,style:v?{background:`linear-gradient(180deg, ${X.headerBg} 0%, rgba(0, 0, 0, 0.14) 100%)`}:void 0,children:[';
  const hudHdrOpenPatch =
    'className:`nexus-hud-header relative z-30 shrink-0 overflow-hidden transition-colors duration-500 ${v?``:`border-b border-zinc-800/70 bg-[#121216]`}`,style:v?{background:`linear-gradient(180deg, ${X.headerBg} 0%, rgba(0, 0, 0, 0.18) 100%)`}:void 0,children:[' +
    hudPcbSvg;
  if (!html.includes(hudHdrOpenOrig)) throw new Error('Missing HUD header open hook');
  html = html.replace(hudHdrOpenOrig, hudHdrOpenPatch);

  const hudMobLogoOrig =
    '(0,$.jsx)(`h1`,{className:`truncate font-display text-xl font-bold tracking-tight text-white`,children:`NEXUS #1`})';
  const hudMobLogoPatch =
    '(0,$.jsxs)(`h1`,{className:`nexus-hud-logo-wrap relative m-0 inline-flex min-w-0 shrink-0 items-center whitespace-nowrap leading-none`,children:[' +
    '(0,$.jsx)(`span`,{className:`nexus-orig-logo truncate font-display text-xl font-bold tracking-tight text-white`,children:`NEXUS #1`}),' +
    '(0,$.jsx)(`span`,{className:`nexus-hud-logo inline-flex shrink-0 items-center`,"data-nexus-letter-keep":`true`,children:' +
    hudWordmarkSvg('mob', 'nexus-hud-logo-wordmark') +
    '})]})';
  if (!html.includes(hudMobLogoOrig)) throw new Error('Missing HUD mobile logo hook');
  html = html.replace(hudMobLogoOrig, hudMobLogoPatch);

  // Dual-Ring SVG Reticle for Top-Right Header Buttons
  const reticleSvgExpr =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 46 46`,className:`nexus-hud-reticle-svg`,fill:`none`,children:[(0,$.jsx)(`circle`,{cx:`23`,cy:`23`,r:`21`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.1,strokeDasharray:`15 6 7 6`,opacity:0.68}),(0,$.jsx)(`circle`,{cx:`23`,cy:`23`,r:`17.5`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.45,strokeDasharray:`24 5 18 5`}),(0,$.jsx)(`path`,{d:`M6 6 L10.5 10.5 M40 6 L35.5 10.5 M6 40 L10.5 35.5 M40 40 L35.5 35.5`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.4,strokeLinecap:`round`}),(0,$.jsx)(`path`,{d:`M23 1 V4 M23 42 V45`,style:{stroke:`var(--nx-c1, #fde047)`},strokeWidth:1.4,strokeLinecap:`round`,opacity:0.85})]})';

  const hudClockBtnOrig =
    'className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountHeaderClock&&window.__NEXUS_HUB__.mountHeaderClock(el)},onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},"aria-label":`Open Clock and Music Alarms`,title:`Clock & Music Alarms`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/10`';
  const hudClockBtnPatch =
    'className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountHeaderClock&&window.__NEXUS_HUB__.mountHeaderClock(el)},onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},"aria-label":`Open Clock and Music Alarms`,title:`Clock & Music Alarms`,className:`nexus-hud-reticle-pill flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/10`';
  if (!html.includes(hudClockBtnOrig)) throw new Error('Missing HUD Clock button hook');
  html = html.replace(hudClockBtnOrig, hudClockBtnPatch);

  const hudRescanBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{lt&&lt()},"aria-label":`Rescan phone songs, tags, folders and names`,title:`Rescan Songs, Tags & Folders`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0 ${C||w?`animate-spin`:``}`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8`}),(0,$.jsx)(`path`,{d:`M21 3v5h-5`})]}),(0,$.jsx)(`span`,{className:`hidden sm:inline`,children:C||w?`Scanning`:`Rescan`})]})';
  const hudRescanBtnPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{lt&&lt()},"aria-label":`Rescan phone songs, tags, folders and names`,title:`Rescan Songs, Tags & Folders`,className:`nexus-hud-reticle nexus-hud-reticle-rescan relative flex h-10 items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[' +
    reticleSvgExpr.replace('nexus-hud-reticle-svg', 'nexus-hud-reticle-svg sm:hidden') +
    ',(0,$.jsxs)(`svg`,{width:15,height:15,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2.1,strokeLinecap:`round`,strokeLinejoin:`round`,className:`relative z-10 h-3.5 w-3.5 shrink-0 ${C||w?`animate-spin`:``}`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8`}),(0,$.jsx)(`path`,{d:`M21 3v5h-5`})]}),(0,$.jsx)(`span`,{className:`nexus-hud-rescan-label relative z-10 hidden sm:inline`,children:C||w?`Scanning`:`Rescan`})]})';
  if (!html.includes(hudRescanBtnOrig)) throw new Error('Missing HUD Rescan button hook');
  html = html.replace(hudRescanBtnOrig, hudRescanBtnPatch);

  const hudSearchBtnOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,title:`Search`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${an===`search`?``:`text-zinc-200 hover:bg-white/10 hover:text-white`}`,style:an===`search`?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:(0,$.jsx)(Ft,{className:`h-5 w-5`})})';
  const hudSearchBtnPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,title:`Search`,className:`nexus-hud-reticle relative flex h-10 w-10 items-center justify-center rounded-full transition-colors ${an===`search`?`nexus-hud-reticle-active`:`text-zinc-200 hover:bg-white/10 hover:text-white`}`,style:an===`search`?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:[' +
    reticleSvgExpr +
    ',(0,$.jsx)(Ft,{className:`relative z-10 h-5 w-5`})]})';
  if (!html.includes(hudSearchBtnOrig)) throw new Error('Missing HUD Search button hook');
  html = html.replace(hudSearchBtnOrig, hudSearchBtnPatch);

  const hudSettingsBtnOrig =
    'className:`relative flex h-10 w-10 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 hover:text-white`,children:[(0,$.jsx)(It,{className:`h-5 w-5 ${C?`animate-spin`:``}`}),';
  const hudSettingsBtnPatch =
    'className:`nexus-hud-reticle relative flex h-10 w-10 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 hover:text-white`,children:[' +
    reticleSvgExpr +
    ',(0,$.jsx)(It,{className:`relative z-10 h-5 w-5 ${C?`animate-spin`:``}`}),';
  if (!html.includes(hudSettingsBtnOrig)) throw new Error('Missing HUD Settings button hook');
  html = html.replace(hudSettingsBtnOrig, hudSettingsBtnPatch);

  // Category Tabs Bar -> Unclipped Multi-Color Two-Layer SVG Cyber Brackets (themeable via html[data-nx-tabs])
  const hudTabsBarOrig =
    'className:`no-scrollbar relative flex items-center gap-1 overflow-x-auto pb-2.5 ${rn?`mx-auto w-full max-w-7xl px-6`:`px-3`}`';
  const hudTabsBarPatch =
    'className:`nexus-hud-tabs-bar no-scrollbar relative flex items-center gap-1 overflow-x-auto pb-2.5 ${rn?`mx-auto w-full max-w-7xl px-6`:`px-3`}`';
  if (!html.includes(hudTabsBarOrig)) throw new Error('Missing HUD tabs bar hook');
  html = html.replace(hudTabsBarOrig, hudTabsBarPatch);

  const hudTabsSliderOrig =
    'className:`pointer-events-none absolute top-0 bottom-2.5 rounded-full shadow-sm`,style:{left:hi.left,width:hi.width,opacity:+(hi.width>0&&an!==`search`),backgroundImage:Fa,transition:`left 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)`}';
  const hudTabsSliderPatch =
    'className:`nexus-orig-tab-slider pointer-events-none absolute top-0 bottom-2.5 rounded-full shadow-sm`,style:{left:hi.left,width:hi.width,opacity:+(hi.width>0&&an!==`search`),backgroundImage:Fa,transition:`left 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)`}';
  if (!html.includes(hudTabsSliderOrig)) throw new Error('Missing HUD tabs slider hook');
  html = html.replace(hudTabsSliderOrig, hudTabsSliderPatch);

  const hudTabBtnFullOrig =
    'className:`relative z-10 flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm whitespace-nowrap transition-colors ${t?`font-semibold`:`font-medium text-zinc-200 hover:text-white`}`,style:t?{color:X.accentContrastText}:void 0,children:[e.icon,(0,$.jsx)(`span`,{children:e.label}),e.count!==void 0&&(0,$.jsx)(`span`,{className:`font-mono text-[11px] tabular-nums ${t?`opacity-80`:`text-zinc-400`}`,children:e.count})]';
  const hudTabBtnFullPatch =
    '"data-active":t?`true`:`false`,className:`nexus-hud-tab relative z-10 transition-transform active:scale-95`,children:[' +
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 22 40`,className:`nexus-hud-tab-cap-l`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M22 1.5 H10 L1.5 10 V23`,style:{stroke:t?`var(--nx-c2, #22d3ee)`:`var(--nx-c3, #ff2a85)`},strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M1.5 25 V31 L9 38.5 H22`,style:{stroke:t?`var(--nx-c3, #ff2a85)`:`var(--nx-c2, #22d3ee)`},strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M7 36 L11 32 M12 36 L16 32`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:1.5,opacity:t?0.95:0.78})' +
    ']}),' +
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 22 40`,className:`nexus-hud-tab-cap-r`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M0 1.5 H12 L20.5 10 V19`,style:{stroke:t?`var(--nx-c3, #ff2a85)`:`var(--nx-c2, #22d3ee)`},strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M20.5 21 V30 L12 38.5 H0`,style:{stroke:t?`var(--nx-c2, #22d3ee)`:`var(--nx-c3, #ff2a85)`},strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M6 4 L10 8 M11 4 L15 8`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:1.5,opacity:t?0.95:0.78})' +
    ']}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-tab-edge-t`,style:{background:t?`linear-gradient(90deg,var(--nx-c2,#22d3ee),var(--nx-c3,#ff2a85))`:`linear-gradient(90deg,var(--nx-c3,#ff2a85),var(--nx-c2,#22d3ee))`}}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-tab-edge-b`,style:{background:t?`linear-gradient(90deg,var(--nx-c3,#ff2a85),var(--nx-c2,#22d3ee))`:`linear-gradient(90deg,var(--nx-c2,#22d3ee),var(--nx-c3,#ff2a85))`}}),' +
    '(0,$.jsxs)(`span`,{"data-active":t?`true`:`false`,className:`nexus-hud-tab-inner flex items-center gap-1.5 ${t?`font-semibold`:`font-medium text-zinc-200 hover:text-white`}`,style:t?{color:X.accentContrastText}:void 0,children:[' +
      'e.icon&&(0,$.jsx)(`span`,{className:`nexus-hud-tab-icon`,children:e.icon}),' +
      '(0,$.jsx)(`span`,{children:e.label}),' +
      'e.count!==void 0&&(0,$.jsx)(`span`,{className:`nexus-hud-tab-count font-mono text-[11px] tabular-nums ${t?`opacity-80`:`text-zinc-400`}`,children:e.count}),' +
      't&&(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-tab-chev`,children:`»`})' +
    ']})' +
    ']';
  if (!html.includes(hudTabBtnFullOrig)) throw new Error('Missing HUD tab button full hook');
  html = html.replace(hudTabBtnFullOrig, hudTabBtnFullPatch);

  // Song / Audiobook Rows (EE) -> Themeable Octagonal Neon Art Frames + Clean Active Scanner Row
  const hudEeRowOrig =
    'className:`lightweight-row flex min-h-[64px] items-center gap-2.5 px-3 py-2 transition-colors ${a?`select-none`:``} ${o||r?``:m?`hover:bg-white/10`:`hover:bg-zinc-900/60`}`,style:o?{backgroundColor:d}:r?{backgroundColor:f}:void 0,children:[';
  const hudEeRowScannerSvg =
    'r&&(0,$.jsxs)(`div`,{"aria-hidden":`true`,className:`nexus-hud-row-scan`,children:[' +
      '(0,$.jsx)(`div`,{className:`nexus-hud-row-top`}),' +
      '(0,$.jsx)(`div`,{className:`nexus-hud-row-bot`}),' +
      '(0,$.jsx)(`svg`,{viewBox:`0 0 38 68`,className:`nexus-hud-row-lcap`,fill:`none`,children:(0,$.jsx)(`path`,{d:`M6 8 V60 M11 10 V58 M16 14 V54 M22 10 V58 M28 14 V54`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:0.8,strokeDasharray:`2 3`})}),' +
      '(0,$.jsxs)(`svg`,{viewBox:`0 0 98 68`,className:`nexus-hud-row-rcap`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M6 1 H44 L40 5 H10 Z`,style:{fill:`var(--nx-c1, #ffe600)`}}),(0,$.jsx)(`path`,{d:`M48 2 H88 L96 10 V56 L84 66 H42`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.7}),(0,$.jsx)(`path`,{d:`M64 12 V56 M70 12 V56 M76 12 V56 M82 12 V56`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1,opacity:0.22}),(0,$.jsx)(`path`,{d:`M18 63 H40 L36 67 H14 Z`,style:{fill:`var(--nx-c1-hi, #fde047)`},opacity:0.85})]})' +
    ']}),';
  const hudEeRowPatch =
    '"data-active":r?`true`:`false`,className:`nexus-hud-row lightweight-row relative flex min-h-[64px] items-center gap-2.5 px-3 py-2 transition-colors ${a?`select-none`:``} ${o||r?``:m?`hover:bg-white/10`:`hover:bg-zinc-900/60`}`,style:o?{backgroundColor:d}:r?{backgroundColor:f}:void 0,children:[' +
    hudEeRowScannerSvg;
  if (!html.includes(hudEeRowOrig)) throw new Error('Missing HUD EE row hook');
  html = html.replace(hudEeRowOrig, hudEeRowPatch);

  // Armored Octagonal Cover Bezel SVG (positioned via nexus-hud-art-svg, shown only when data-nx-rows="on")
  const hudArtBezelSvg = (activeExpr) =>
    `(0,$.jsxs)(\`svg\`,{"aria-hidden":\`true\`,viewBox:\`0 0 60 60\`,className:\`nexus-hud-art-svg\`,fill:\`none\`,children:[` +
      `(0,$.jsx)(\`path\`,{d:\`M15 6 H45 L54 15 V45 L45 54 H15 L6 45 V15 Z\`,style:{stroke:${activeExpr}?\`var(--nx-c1, #ffe600)\`:\`var(--nx-c2, #38f6ff)\`},strokeWidth:1.3,opacity:0.95}),` +
      `(0,$.jsx)(\`path\`,{d:\`M2.5 27 V14.5 L14.5 2.5 H32\`,style:{stroke:${activeExpr}?\`var(--nx-c1-hi, #fff59d)\`:\`var(--nx-c2-hi, #7cfaff)\`},strokeWidth:3.1,strokeLinecap:\`round\`,strokeLinejoin:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M32 2.5 L34.5 4.2 H45.5 L55.8 14.5 V22\`,style:{stroke:${activeExpr}?\`var(--nx-c1, #ffe600)\`:\`var(--nx-c2, #38f6ff)\`},strokeWidth:1.75,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M57.5 33 V45.5 L45.5 57.5 H28\`,style:{stroke:${activeExpr}?\`var(--nx-c1-hi, #fff59d)\`:\`var(--nx-c2-hi, #7cfaff)\`},strokeWidth:3.1,strokeLinecap:\`round\`,strokeLinejoin:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M28 57.5 L25.5 55.8 H14.5 L4.2 45.5 V38\`,style:{stroke:${activeExpr}?\`var(--nx-c1, #ffe600)\`:\`var(--nx-c2, #38f6ff)\`},strokeWidth:1.75,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M57.5 23.5 V28.5\`,style:{stroke:${activeExpr}?\`var(--nx-c1, #ffe600)\`:\`var(--nx-c2, #38f6ff)\`},strokeWidth:2,strokeLinecap:\`round\`})` +
    `]})`;

  const hudEeArtOrig =
    '(0,$.jsxs)(`div`,{className:`relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/80 shadow-sm`,children:[!h&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 ${r?`opacity-30`:`text-zinc-500`}`,style:r?{color:s}:void 0}),r&&(0,$.jsxs)(`span`,{"aria-hidden":`true`,className:`absolute inset-0 flex items-end justify-center gap-[3px] bg-black/45 pb-2.5`,children:[(0,$.jsx)(`span`,{className:`w-[3px] rounded-full ${i?`h-4 eq-bar-1`:`h-2 opacity-80`}`,style:{backgroundColor:s}}),(0,$.jsx)(`span`,{className:`w-[3px] rounded-full ${i?`h-5 eq-bar-2`:`h-3.5 opacity-80`}`,style:{backgroundColor:c}}),(0,$.jsx)(`span`,{className:`w-[3px] rounded-full ${i?`h-3.5 eq-bar-3`:`h-1.5 opacity-80`}`,style:{backgroundColor:l}})]})]})';
  const hudEeArtPatch =
    '(0,$.jsxs)(`div`,{"data-active":r?`true`:`false`,className:`nexus-hud-art-box relative z-10 h-12 w-12 shrink-0`,children:[' +
      '(0,$.jsxs)(`div`,{"data-active":r?`true`:`false`,className:`nexus-hud-art relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/80 shadow-sm`,children:[!h&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`nexus-hud-art-note h-5 w-5 ${r?`opacity-30`:`text-zinc-500`}`,style:r?{color:s}:void 0}),r&&(0,$.jsxs)(`span`,{"aria-hidden":`true`,className:`nexus-hud-eq-wrap absolute inset-0 flex items-end justify-center gap-[3px] bg-black/45 pb-2.5`,style:{"--nx-eq-1":s,"--nx-eq-2":c,"--nx-eq-3":l},children:[(0,$.jsx)(`span`,{className:`nexus-hud-eq-bar w-[3px] rounded-full ${i?`nexus-hud-eq-1 h-4 eq-bar-1`:`nexus-hud-eq-1-idle h-2 opacity-80`}`}),(0,$.jsx)(`span`,{className:`nexus-hud-eq-bar w-[3px] rounded-full ${i?`nexus-hud-eq-2 h-5 eq-bar-2`:`nexus-hud-eq-2-idle h-3.5 opacity-80`}`}),(0,$.jsx)(`span`,{className:`nexus-hud-eq-bar w-[3px] rounded-full ${i?`nexus-hud-eq-3 h-3.5 eq-bar-3`:`nexus-hud-eq-3-idle h-1.5 opacity-80`}`})]})]}),' +
      hudArtBezelSvg('r') +
    ']})';
  if (!html.includes(hudEeArtOrig)) throw new Error('Missing HUD EE artwork hook');
  html = html.replace(hudEeArtOrig, hudEeArtPatch);

  // Queue song thumbnails -> themeable octagonal frame
  const hudQueueArtOrig =
    '(0,$.jsx)(`div`,{className:`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900`,children:!ir&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-4 w-4 text-zinc-500`})})';
  const hudQueueArtPatch =
    '(0,$.jsxs)(`div`,{className:`nexus-hud-art-box relative h-10 w-10 shrink-0`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-art flex h-full w-full items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900`,children:!ir&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`nexus-hud-art-note h-4 w-4 text-zinc-500`})}),' +
    hudArtBezelSvg('!1') +
    ']})';
  if (html.includes(hudQueueArtOrig)) {
    html = html.split(hudQueueArtOrig).join(hudQueueArtPatch);
  }

  const hudEeTitleOrig =
    'className:`truncate text-[15px] font-semibold ${r||o?``:`text-white`}`,style:r||o?{color:s}:void 0';
  const hudEeTitlePatch =
    'className:`nexus-hud-row-title truncate text-[15px] font-semibold ${r||o?``:`text-white`}`,style:r||o?{color:s}:void 0';
  if (!html.includes(hudEeTitleOrig)) throw new Error('Missing HUD EE title hook');
  html = html.replace(hudEeTitleOrig, hudEeTitlePatch);

  // Mobile Mini-Player Bar inside DE -> Themeable Frame (Original rounded-2xl vs Cyber SVG Frame)
  const hudMiniWrapOrig =
    'className:`pointer-events-auto mx-auto flex max-w-3xl items-center justify-between gap-2 rounded-2xl border px-3 py-2 shadow-2xl transition-colors duration-300`,style:{backgroundColor:Z.miniBg,borderColor:v?X.accentBorder:Z.subtleBorder,color:Z.text},children:[';
  const hudMiniFrameChildren =
    '(0,$.jsx)(`div`,{"aria-hidden":`true`,className:`nexus-hud-mini-bg`,style:v?{background:`rgba(6, 16, 26, 0.92)`}:void 0}),' +
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 128 68`,className:`nexus-hud-mini-rcap`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M0 3 H68 L74 8 H108 L124 20 V50 L110 65 H0`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.8}),' +
      '(0,$.jsx)(`path`,{d:`M86 1 H114 L127 14 V40`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.6}),' +
      '(0,$.jsx)(`path`,{d:`M127 44 V56 L114 67 H72`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M44 65 L50 59 M51 65 L57 59 M58 65 L64 59 M65 65 L71 59 M66 3 L71 8 M73 3 L78 8`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:1.7})' +
    ']}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-mini-rail-t`}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-mini-rail-b`}),';
  const hudMiniWrapPatch =
    'className:`nexus-hud-mini pointer-events-auto relative mx-auto flex max-w-3xl items-center justify-between gap-2 rounded-2xl border px-3 py-2 shadow-2xl transition-colors duration-300`,style:{backgroundColor:Z.miniBg,borderColor:v?X.accentBorder:Z.subtleBorder,color:Z.text},children:[' +
    hudMiniFrameChildren;
  if (!html.includes(hudMiniWrapOrig)) throw new Error('Missing HUD mobile mini-player hook');
  html = html.replace(hudMiniWrapOrig, hudMiniWrapPatch);

  const hudMiniArtShieldSvg = () =>
    `(0,$.jsxs)(\`svg\`,{"aria-hidden":\`true\`,viewBox:\`0 0 60 60\`,className:\`nexus-hud-mini-art-svg\`,fill:\`none\`,children:[` +
      `(0,$.jsx)(\`path\`,{d:\`M15 6.5 H45 L53.5 15 V45 L45 53.5 H15 L6.5 45 V15 Z\`,style:{stroke:\`var(--nx-c1-hi, #fde047)\`},strokeWidth:1.4,opacity:0.95}),` +
      `(0,$.jsx)(\`path\`,{d:\`M30 2.5 H14 L2.5 14 V46 L14 57.5 H30\`,style:{stroke:\`var(--nx-c1, #ffe600)\`},strokeWidth:3.1,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M22 2.5 H14 L2.5 14 V38\`,style:{stroke:\`var(--nx-c1-hi, #fff59d)\`},strokeWidth:3.4,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M0.8 20 V40\`,style:{stroke:\`var(--nx-c1, #ffe600)\`},strokeWidth:1.6,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M31 2.8 H46 L57.2 14 V46 L46 57.2 H31\`,style:{stroke:\`var(--nx-c2, #38f6ff)\`},strokeWidth:2.4,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M42 4 L56 18 M56 42 L42 56\`,style:{stroke:\`var(--nx-c2-hi, #8ef9ff)\`},strokeWidth:2.8,strokeLinecap:\`round\`})` +
    `]})`;

  const hudMiniLeftBtnOrig =
    'onClick:()=>{Xn(!0),qn(!0)},className:`flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none`,children:[(0,$.jsx)(`div`,{className:`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border`,style:{borderColor:Z.subtleBorder,backgroundColor:Z.bgSecondary},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 opacity-70`})})';
  const hudMiniLeftBtnPatch =
    'onClick:()=>{Xn(!0),qn(!0)},className:`relative z-20 flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none`,children:[(0,$.jsxs)(`div`,{"data-active":`true`,className:`nexus-hud-mini-art-box relative h-11 w-11 shrink-0`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-mini-art flex h-full w-full items-center justify-center overflow-hidden rounded-xl border`,style:{borderColor:Z.subtleBorder,backgroundColor:Z.bgSecondary},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 opacity-70`})}),' +
    hudMiniArtShieldSvg() +
    ']})';
  if (!html.includes(hudMiniLeftBtnOrig)) throw new Error('Missing HUD mini artwork hook');
  html = html.replace(hudMiniLeftBtnOrig, hudMiniLeftBtnPatch);

  // Desktop Mini-Player Artwork Shield
  const hudDeskMiniArtOrig =
    '(0,$.jsx)(`div`,{className:`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border`,style:{borderColor:Z.subtleBorder,backgroundColor:Z.bgSecondary},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 opacity-70`})})';
  const hudDeskMiniArtPatch =
    '(0,$.jsxs)(`div`,{"data-active":`true`,className:`nexus-hud-mini-art-box relative h-12 w-12 shrink-0`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-mini-art flex h-full w-full items-center justify-center overflow-hidden rounded-xl border`,style:{borderColor:Z.subtleBorder,backgroundColor:Z.bgSecondary},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 opacity-70`})}),' +
    hudMiniArtShieldSvg() +
    ']})';
  if (html.includes(hudDeskMiniArtOrig)) {
    html = html.replace(hudDeskMiniArtOrig, hudDeskMiniArtPatch);
  }

  // Mini-player metadata stack
  const hudMiniMetaOrig =
    '(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm font-semibold`,style:{color:Z.text},children:oa.title}),(0,$.jsx)(`p`,{className:`truncate text-xs`,style:{color:Z.mutedText},children:oa.artist})]})';
  const hudMiniMetaPatch =
    '(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[oa.album&&(0,$.jsx)(`p`,{className:`nexus-hud-mini-album truncate font-mono`,children:oa.album}),(0,$.jsx)(`p`,{className:`nexus-hud-mini-title truncate text-sm font-semibold`,style:{color:Z.text},children:oa.title}),(0,$.jsx)(`p`,{className:`nexus-hud-mini-artist truncate text-xs`,style:{color:Z.mutedText},children:oa.artist})]})';
  if (!html.includes(hudMiniMetaOrig)) throw new Error('Missing HUD mini metadata hook');
  html = html.split(hudMiniMetaOrig).join(hudMiniMetaPatch);

  const hudMiniCtrlOrig =
    'className:`flex shrink-0 items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,className:`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:h===`off`?Z.mutedText:X.accentLight}';
  const hudMiniCtrlPatch =
    'className:`relative z-20 flex shrink-0 items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,"data-hud-active":h===`off`?`false`:`true`,className:`nexus-hud-ctrl-btn relative flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:h===`off`?Z.mutedText:X.accentLight}';
  if (!html.includes(hudMiniCtrlOrig)) throw new Error('Missing HUD mini controls hook');
  html = html.replace(hudMiniCtrlOrig, hudMiniCtrlPatch);

  const hudMiniPlayOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`flex h-11 w-11 items-center justify-center rounded-full shadow-md transition-transform active:scale-95`,style:{backgroundColor:X.accent,color:X.accentContrastText},children:d?(0,$.jsx)(xt,{className:`h-5 w-5`}):(0,$.jsx)(Tt,{className:`ml-0.5 h-5 w-5`})})';
  const hudMiniPlayPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`nexus-hud-play relative flex h-11 w-11 items-center justify-center rounded-full shadow-md transition-transform active:scale-95`,style:{backgroundColor:X.accent,color:X.accentContrastText},children:[' +
      '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-play-core`}),' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 48 48`,className:`nexus-hud-play-svg`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M12 2 H36 L46 12 V36 L36 46 H12 L2 36 V12 Z`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.6}),' +
        '(0,$.jsx)(`path`,{d:`M14 5.5 H34 L42.5 14 V34 L34 42.5 H14 L5.5 34 V14 Z`,style:{stroke:`var(--nx-c1-hi, #fde047)`},strokeWidth:1.2,opacity:0.85})' +
      ']}),' +
      '(0,$.jsx)(`span`,{className:`nexus-hud-play-icon relative z-10 flex items-center justify-center`,children:d?(0,$.jsx)(xt,{className:`h-5 w-5`}):(0,$.jsx)(Tt,{className:`ml-0.5 h-5 w-5`})})' +
    ']})';
  if (!html.includes(hudMiniPlayOrig)) throw new Error('Missing HUD mini play hook');
  html = html.replace(hudMiniPlayOrig, hudMiniPlayPatch);

  // Desktop Mini-Player inside DE
  const hudDeskMiniOrig =
    'className:`fixed bottom-0 left-60 right-0 z-30 grid h-20 grid-cols-12 items-center gap-4 border-t px-6 backdrop-blur-xl transition-colors duration-300 ${Kn?`pointer-events-none opacity-0`:``}`,style:{backgroundColor:Z.miniBg,borderColor:v?X.accentBorder:Z.subtleBorder,color:Z.text}';
  const hudDeskMiniPatch =
    'className:`nexus-hud-desk-mini fixed bottom-0 left-60 right-0 z-30 grid h-20 grid-cols-12 items-center gap-4 border-t px-6 backdrop-blur-xl transition-colors duration-300 ${Kn?`pointer-events-none opacity-0`:``}`,style:{backgroundColor:Z.miniBg,borderColor:v?X.accentBorder:Z.subtleBorder,color:Z.text}';
  if (!html.includes(hudDeskMiniOrig)) throw new Error('Missing HUD desktop mini hook');
  html = html.replace(hudDeskMiniOrig, hudDeskMiniPatch);

  // Themeable Bottom Navigation Console (Original flat bar vs Cyber V-Bevel)
  const hudBottomNavOrig =
    '(0,$.jsx)(`nav`,{"aria-label":`Primary workspaces`,className:`relative z-30 grid nexus-bottom-nav shrink-0 grid-cols-4 border-t border-zinc-800/80 transition-colors duration-200 ${ci?``:si?`bg-black/75`:`bg-[#09090b]`}`,style:ci?{backgroundColor:ci.navBg,borderColor:ci.subtleBorder}:void 0,children:oi.map(e=>{let t=f===e.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>p(e.id),className:`flex flex-col items-center justify-center gap-0.5 transition-colors ${t?ci?``:`text-[#5ea3ff]`:`text-zinc-400 hover:text-zinc-200`}`,style:t&&ci?{color:ci.accentLight}:void 0,children:[e.icon,(0,$.jsx)(`span`,{className:`text-[10px] font-medium tracking-tight`,children:e.label})]},e.id)})})';
  const hudBottomNavPatch =
    '(0,$.jsxs)(`nav`,{"aria-label":`Primary workspaces`,className:`nexus-hud-bottom-nav relative z-30 grid nexus-bottom-nav shrink-0 grid-cols-5 border-t border-zinc-800/80 transition-colors duration-200 ${ci?``:si?`bg-black/75`:`bg-[#09090b]`}`,style:ci?{backgroundColor:ci.navBg,borderColor:ci.subtleBorder}:void 0,children:[' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 400 56`,preserveAspectRatio:`none`,className:`nexus-hud-bnav-svg pointer-events-none absolute inset-0 h-full w-full`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M0 3 H76 L94 13 H306 L324 3 H400 V56 H0 Z`,fill:si?`rgba(3,9,15,0.72)`:`rgba(7,21,34,0.96)`}),' +
        '(0,$.jsx)(`path`,{d:`M0 3 H76 L94 13 H306 L324 3 H400`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.6,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M80 6 L80 56 M160 13 V56 M240 13 V56 M320 6 L320 56`,style:{stroke:`var(--nx-c2, #22d3ee)`},opacity:0.25,strokeWidth:1.0,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:f===`audio`?`M2 3 H75 L82 7`:f===`pdf`?`M84 13 H156`:f===`files`?`M164 13 H236`:f===`wallpapers`?`M244 13 H316`:`M318 7 L325 3 H398`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.6,vectorEffect:`non-scaling-stroke`})' +
      ']}),' +
      'oi.map((e,idx)=>{let t=f===e.id;return(0,$.jsx)(`button`,{type:`button`,onClick:()=>p(e.id),"aria-label":e.label,title:e.label,"data-active":t?`true`:`false`,className:`nexus-hud-nav-btn relative z-10 flex min-w-0 items-center justify-center px-1 ${idx>=1&&idx<=3?`nexus-hud-nav-mid`:``} transition-colors ${t?ci?``:`text-[#5ea3ff]`:`text-zinc-400 hover:text-zinc-200`}`,style:t&&ci?{color:ci.accentLight}:void 0,children:e.icon},e.id)})' +
    ']})';
  if (!html.includes(hudBottomNavOrig)) throw new Error('Missing HUD bottom nav hook');
  html = html.replace(hudBottomNavOrig, hudBottomNavPatch);

  // Add dedicated Settings workspace tab right alongside Audio · PDFs · Files · Wallpapers
  const oiOrig =
    'oi=[{id:`audio`,label:`Audio`,icon:(0,$.jsx)(_t,{className:`h-5 w-5`})},{id:`pdf`,label:`PDFs`,icon:(0,$.jsx)(Be,{className:`h-5 w-5`})},{id:`files`,label:`Files`,icon:(0,$.jsx)(Ze,{className:`h-5 w-5`})},{id:`wallpapers`,label:`Wallpapers`,icon:(0,$.jsx)(tn,{className:`h-5 w-5`})}]';
  const oiPatch =
    'oi=[{id:`audio`,label:`Audio`,icon:(0,$.jsx)(_t,{className:`h-5 w-5`})},{id:`pdf`,label:`PDFs`,icon:(0,$.jsx)(Be,{className:`h-5 w-5`})},{id:`files`,label:`Files`,icon:(0,$.jsx)(Ze,{className:`h-5 w-5`})},{id:`wallpapers`,label:`Wallpapers`,icon:(0,$.jsx)(tn,{className:`h-5 w-5`})},{id:`settings`,label:`Settings`,icon:(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,className:`h-5 w-5`,fill:`none`,stroke:`currentColor`,strokeWidth:1.9,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`circle`,{cx:`12`,cy:`12`,r:`3`}),(0,$.jsx)(`path`,{d:`M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z`})]})}]';
  if (!html.includes(oiOrig)) throw new Error('Missing oi nav items hook');
  html = html.replace(oiOrig, oiPatch);

  const wpViewOrig =
    'f===`wallpapers`&&(0,$.jsx)(nD,{wallpapers:st,config:lt,deviceMediaFiles:m,audioEntries:Vn,trackMetaMap:Kn,currentTrackId:z,onAddWallpaperFile:Rr,onUpdateConfig:Br,onDeleteWallpaper:Gr})';
  const wpViewPatch =
    wpViewOrig +
    ',f===`settings`&&(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full overflow-y-auto`,ref:el=>{try{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountSettingsTab&&window.__NEXUS_HUB__.mountSettingsTab(el)}catch{}}})';
  if (!html.includes(wpViewOrig)) throw new Error('Missing wallpapers view hook');
  html = html.replace(wpViewOrig, wpViewPatch);

  // 55. Themeable Now Playing + Dual Seekbar (Original pill slider vs Cyber Diamond Seekbar)
  const ctSliderOrig =
    'className:`steady-drag relative flex h-11 w-full cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-md`,children:[(0,$.jsx)(`div`,{className:`relative h-1.5 w-full overflow-hidden rounded-full ${s}`,style:c,children:(0,$.jsx)(`div`,{className:`h-full rounded-full`,style:{width:`${g}%`,backgroundColor:o}})}),(0,$.jsx)(`div`,{className:`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md will-change-transform`,style:{left:`${g}%`,backgroundColor:o,borderColor:l,transform:f?`translate(-50%, -50%) scale(1.15)`:`translate(-50%, -50%) scale(1)`}})]';
  const ctSliderPatch =
    'className:`steady-drag nexus-hud-seek-focus relative flex h-11 w-full cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-md`,children:u===`Seek audio position`?[' +
      '(0,$.jsxs)(`div`,{className:`nexus-hud-seek-wrap relative flex h-11 w-full items-center`,children:[' +
        '(0,$.jsxs)(`div`,{className:`nexus-hud-seek-rail`,children:[' +
          '(0,$.jsx)(`div`,{className:`nexus-hud-seek-cyan`}),' +
          '(0,$.jsx)(`div`,{className:`nexus-hud-seek-gold`,style:{width:`${g}%`}})' +
        ']}),' +
        '(0,$.jsx)(`div`,{className:`nexus-hud-seek-thumb`,style:{left:`${g}%`,transform:f?`translate(-50%, -50%) scale(1.16)`:`translate(-50%, -50%) scale(1)`},children:' +
          '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 28 28`,className:`nexus-hud-seek-thumb-svg`,fill:`none`,children:[' +
            '(0,$.jsx)(`polygon`,{points:`14,2 26,14 14,26 2,14`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.6,fill:`rgba(6,16,26,0.92)`}),' +
            '(0,$.jsx)(`path`,{d:`M7 9 L14 2 L21 9 M21 19 L14 26 L7 19`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
            '(0,$.jsx)(`polygon`,{points:`14,8 20,14 14,20 8,14`,style:{fill:`var(--nx-c1, #ffe600)`,stroke:`var(--nx-c1-hi, #fff9a6)`},strokeWidth:1})' +
          ']})' +
        '})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`nexus-orig-seek-wrap relative flex h-11 w-full items-center`,children:[' +
        '(0,$.jsx)(`div`,{className:`relative h-1.5 w-full overflow-hidden rounded-full ${s}`,style:c,children:(0,$.jsx)(`div`,{className:`h-full rounded-full`,style:{width:`${g}%`,backgroundColor:o}})}),' +
        '(0,$.jsx)(`div`,{className:`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md will-change-transform`,style:{left:`${g}%`,backgroundColor:o,borderColor:l,transform:f?`translate(-50%, -50%) scale(1.15)`:`translate(-50%, -50%) scale(1)`}})' +
      ']})' +
    ']:[(0,$.jsx)(`div`,{className:`relative h-1.5 w-full overflow-hidden rounded-full ${s}`,style:c,children:(0,$.jsx)(`div`,{className:`h-full rounded-full`,style:{width:`${g}%`,backgroundColor:o}})}),(0,$.jsx)(`div`,{className:`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md will-change-transform`,style:{left:`${g}%`,backgroundColor:o,borderColor:l,transform:f?`translate(-50%, -50%) scale(1.15)`:`translate(-50%, -50%) scale(1)`}})]';
  if (!html.includes(ctSliderOrig)) throw new Error('Missing CT slider hook');
  html = html.replace(ctSliderOrig, ctSliderPatch);

  // Corner-bracket tag helper (shown only when data-nx-console="on")
  const hudBracketSvg =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 120 28`,preserveAspectRatio:`none`,className:`nexus-hud-bracket-svg`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M9 1.5 H2.5 V26.5 H9`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.6,vectorEffect:`non-scaling-stroke`}),' +
      '(0,$.jsx)(`path`,{d:`M111 1.5 H117.5 V26.5 H111`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.6,vectorEffect:`non-scaling-stroke`})' +
    ']})';

  // Full-Screen Artwork Bezel SVG (shown only when data-nx-console="on")
  const hudFsPerimeterSvg =
    '(0,$.jsxs)(`div`,{"aria-hidden":`true`,className:`nexus-hud-fs-frame`,children:[' +
      '(0,$.jsxs)(`svg`,{viewBox:`0 0 360 760`,preserveAspectRatio:`none`,className:`nexus-hud-fs-svg`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M26 12 H108 L118 18 H242 L252 12 H334 L348 26 V150`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M26 12 L12 26 V150`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M12 162 V336 L18 350 V488 L12 502 V734 L26 748 H94`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.9,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M348 162 V336 L342 350 V488 L348 502 V734 L334 748 H266`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.9,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M116 748 H244`,style:{stroke:`var(--nx-c1, #ffe600)`},opacity:0.45,strokeWidth:1.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M220 9 V15 M226 9 V15 M232 9 V15`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.6,vectorEffect:`non-scaling-stroke`})' +
      ']}),' +
      '(0,$.jsx)(`svg`,{viewBox:`0 0 40 40`,className:`nexus-hud-fs-cross nexus-hud-fs-cross-tr`,fill:`none`,children:(0,$.jsx)(`path`,{d:`M20 4 V14 M20 26 V36 M4 20 H14 M26 20 H36 M20 12 A8 8 0 1 1 19.9 12`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1})}),' +
      '(0,$.jsx)(`svg`,{viewBox:`0 0 40 40`,className:`nexus-hud-fs-cross nexus-hud-fs-cross-ml`,fill:`none`,children:(0,$.jsx)(`path`,{d:`M20 4 V14 M20 26 V36 M4 20 H14 M26 20 H36 M20 12 A8 8 0 1 1 19.9 12`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:1})})' +
    ']}),';

  // Mobile Card Container Class & Background
  const hudNpSheetOrig =
    ':`relative flex h-[97dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-black shadow-2xl will-change-transform sm:mx-auto sm:mb-4 sm:h-[93dvh] sm:max-w-lg sm:rounded-3xl`,style:{backgroundColor:rn?Z.bg:Jn?`#050507`:Z.bg,';
  const hudNpSheetPatch =
    ':`relative flex h-[97dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-black shadow-2xl will-change-transform sm:mx-auto sm:mb-4 sm:h-[93dvh] sm:max-w-lg sm:rounded-3xl ${!rn&&!Jn?`nexus-hud-np-sheet`:``}`,style:{backgroundColor:rn?Z.bg:Jn?`#050507`:Z.bg,';
  if (!html.includes(hudNpSheetOrig)) throw new Error('Missing NowPlaying sheet wrapper hook');
  html = html.replace(hudNpSheetOrig, hudNpSheetPatch);

  // Full-Screen Artwork Mode (Jn?)
  const hudFsOrig =
    'Jn?(()=>{let e=(oa.album&&oa.album!==`<unknown>`?oa.album:``)||aa.folderPath.split(`/`).pop()||``;return(0,$.jsxs)(`div`,{className:`relative flex flex-1 flex-col overflow-hidden bg-zinc-950 text-white select-none`,children:[!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`absolute inset-0 h-full w-full object-cover select-none`}):(0,$.jsx)(`div`,{className:`absolute inset-0 flex items-center justify-center bg-gradient-to-b from-zinc-900 via-[#0d0d12] to-black`,children:(0,$.jsx)(_t,{className:`h-24 w-24 text-zinc-700/60`})}),(0,$.jsx)(`div`,{"aria-hidden":`true`,className:`pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-black/25 to-black/80`}),(0,$.jsxs)(`div`,{onClick:()=>{er?tr(!1):Qn||Xn(e=>!e)},className:`relative z-10 flex flex-1 flex-col justify-between px-5 pt-5 pb-6`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between transition-opacity duration-200 ${Yn?`opacity-100`:`opacity-85`}`,children:[(0,$.jsx)(`span`,{}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||uo(!1)},"aria-label":`Switch to card layout`,title:`Card Player`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ht,{className:`h-5 w-5 drop-shadow`})})]}),(0,$.jsx)(`div`,{className:`min-h-[120px] flex-1`}),(0,$.jsxs)(`div`,{className:`space-y-5 transition-opacity duration-200 ${Yn?`opacity-100`:`pointer-events-none opacity-0`}`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.max(0,f-10))},"aria-label":`Rewind 10 seconds`,className:`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(kt,{className:`h-6 w-6 fill-white drop-shadow`})}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-center`,children:[(0,$.jsx)(`h2`,{className:`line-clamp-2 text-[19px] font-bold leading-snug tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]`,children:oa.title}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-sm font-medium text-white/85 drop-shadow`,children:oa.artist||`<unknown>`}),e&&(0,$.jsx)(`p`,{className:`mt-0.5 truncate text-xs text-white/75 drop-shadow`,children:e})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.min(sa||f+10,f+10))},"aria-label":`Forward 10 seconds`,className:`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(Re,{className:`h-6 w-6 fill-white drop-shadow`})})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,onClick:e=>e.stopPropagation(),onPointerDown:e=>e.stopPropagation(),className:`flex items-center gap-3 ${Qn?`pointer-events-none opacity-50`:``}`,children:[(0,$.jsx)(`span`,{className:`w-11 shrink-0 text-left font-mono text-xs font-medium text-white/90 tabular-nums drop-shadow`,children:n9(f)}),(0,$.jsx)(`div`,{className:`min-w-0 flex-1`,children:(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:e=>{Qn||B(e)},accentColor:`#ffffff`,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:`rgba(255, 255, 255, 0.28)`},thumbBorderColor:`#ffffff`,ariaLabel:`Seek audio position`})}),(0,$.jsx)(`span`,{className:`w-11 shrink-0 text-right font-mono text-xs font-medium text-white/90 tabular-nums drop-shadow`,children:n9(sa)})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between px-2 pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||pe(aa.id)},"aria-label":`Toggle favorite`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)($e,{className:`h-6 w-6 drop-shadow ${oa.isFavorite?`fill-rose-500 text-rose-500`:`text-white/90`}`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||se()},"aria-label":`Previous track`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-white drop-shadow`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||oe()},"aria-label":d?`Pause`:`Play`,className:`flex h-16 w-16 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-45`:``}`,children:d?(0,$.jsx)(xt,{className:`h-10 w-10 fill-white drop-shadow-lg`}):(0,$.jsx)(Tt,{className:`ml-1 h-10 w-10 fill-white drop-shadow-lg`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||ce()},"aria-label":`Next track`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-white drop-shadow`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||Un([aa.id])},"aria-label":`Add to playlist`,title:`Add to Playlist`,className:`flex h-12 w-12 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ct,{className:`h-6 w-6 drop-shadow`})})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`relative flex items-center justify-between pt-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),$n(e=>!e)},"aria-label":Qn?`Unlock touch controls`:`Lock touch controls`,title:Qn?`Tap to unlock controls`:`Lock screen controls`,className:`flex h-11 items-center gap-2 rounded-full px-3 transition-colors hover:bg-white/10 active:scale-90 ${Qn?`bg-amber-400/20 text-amber-300`:`text-white/80`}`,children:[Qn?(0,$.jsx)(ut,{className:`h-5 w-5`}):(0,$.jsx)(dt,{className:`h-5 w-5`}),Qn&&(0,$.jsx)(`span`,{className:`text-xs font-semibold`,children:`Locked · Tap to unlock`})]}),(0,$.jsxs)(`div`,{className:`relative`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Qn||tr(e=>!e)},className:`flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white ${Qn?`opacity-40`:``}`,children:[(0,$.jsx)(Tt,{className:`h-3.5 w-3.5 fill-current`}),(0,$.jsx)(`span`,{children:`NEXUS #1`})]})';
  const hudFsPatch =
    'Jn?(()=>{let e=(oa.album&&oa.album!==`<unknown>`?oa.album:``)||aa.folderPath.split(`/`).pop()||``;return(0,$.jsxs)(`div`,{className:`nexus-hud-fs-root relative flex flex-1 flex-col overflow-hidden bg-zinc-950 text-white select-none`,children:[!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`absolute inset-0 h-full w-full object-cover select-none`}):(0,$.jsx)(`div`,{className:`absolute inset-0 flex items-center justify-center bg-gradient-to-b from-zinc-900 via-[#0d0d12] to-black`,children:(0,$.jsx)(_t,{className:`h-24 w-24 text-zinc-700/60`})}),(0,$.jsx)(`div`,{"aria-hidden":`true`,className:`pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-black/25 to-black/80`}),' +
    hudFsPerimeterSvg +
    '(0,$.jsxs)(`div`,{onClick:()=>{er?tr(!1):Qn||Xn(e=>!e)},className:`relative z-10 flex flex-1 flex-col justify-between px-5 pt-5 pb-6`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between transition-opacity duration-200 ${Yn?`opacity-100`:`opacity-85`}`,children:[(0,$.jsx)(`span`,{}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||uo(!1)},"aria-label":`Switch to card layout`,title:`Card Player`,className:`nexus-hud-np-c2 flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ht,{className:`h-5 w-5 drop-shadow`})})]}),(0,$.jsx)(`div`,{className:`min-h-[120px] flex-1`}),(0,$.jsxs)(`div`,{className:`space-y-5 transition-opacity duration-200 ${Yn?`opacity-100`:`pointer-events-none opacity-0`}`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.max(0,f-10))},"aria-label":`Rewind 10 seconds`,className:`nexus-hud-np-c2 flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(kt,{className:`h-6 w-6 fill-current drop-shadow`})}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-center`,children:[(0,$.jsx)(`h2`,{className:`nexus-hud-np-c1hi line-clamp-2 text-[19px] font-bold leading-snug tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]`,children:oa.title}),(0,$.jsx)(`p`,{className:`nexus-hud-np-c2 mt-1 truncate text-sm font-medium text-white/85 drop-shadow`,children:oa.artist||`<unknown>`}),e&&(0,$.jsx)(`p`,{className:`nexus-hud-np-c3 mt-0.5 truncate text-xs text-white/75 drop-shadow`,children:e})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.min(sa||f+10,f+10))},"aria-label":`Forward 10 seconds`,className:`nexus-hud-np-c2 flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(Re,{className:`h-6 w-6 fill-current drop-shadow`})})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,onClick:e=>e.stopPropagation(),onPointerDown:e=>e.stopPropagation(),className:`flex items-center gap-3 ${Qn?`pointer-events-none opacity-50`:``}`,children:[(0,$.jsx)(`span`,{className:`nexus-hud-np-c1hi w-11 shrink-0 text-left font-mono text-xs font-medium text-white/90 tabular-nums drop-shadow`,children:n9(f)}),(0,$.jsx)(`div`,{className:`min-w-0 flex-1`,children:(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:e=>{Qn||B(e)},accentColor:`#ffffff`,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:`rgba(255, 255, 255, 0.28)`},thumbBorderColor:`#ffffff`,ariaLabel:`Seek audio position`})}),(0,$.jsx)(`span`,{className:`nexus-hud-np-c1hi w-11 shrink-0 text-right font-mono text-xs font-medium text-white/90 tabular-nums drop-shadow`,children:n9(sa)})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between px-2 pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||pe(aa.id)},"aria-label":`Toggle favorite`,"data-fav":oa.isFavorite?`true`:`false`,className:`nexus-hud-np-fav flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)($e,{className:`h-6 w-6 drop-shadow ${oa.isFavorite?`fill-rose-500 text-rose-500`:`text-white/90`}`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||se()},"aria-label":`Previous track`,className:`nexus-hud-np-c1 flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-current drop-shadow`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Qn||oe()},"aria-label":d?`Pause`:`Play`,className:`nexus-hud-fs-play relative flex h-16 w-16 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-45`:``}`,children:[(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-fs-play-core`}),(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 68 68`,className:`nexus-hud-fs-play-svg`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M18 3 H50 L65 18 V50 L50 65 H18 L3 50 V18 Z`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.2}),(0,$.jsx)(`path`,{d:`M20 7 H48 L61 20 V48 L48 61 H20 L7 48 V20 Z`,style:{stroke:`var(--nx-c1-hi, #fde047)`},strokeWidth:1.2,opacity:0.75})]}),(0,$.jsx)(`span`,{className:`nexus-hud-fs-play-icon relative z-10 flex items-center justify-center`,children:d?(0,$.jsx)(xt,{className:`h-10 w-10 fill-current drop-shadow-lg`}):(0,$.jsx)(Tt,{className:`ml-1 h-10 w-10 fill-current drop-shadow-lg`})})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||ce()},"aria-label":`Next track`,className:`nexus-hud-np-c1 flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-current drop-shadow`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||Un([aa.id])},"aria-label":`Add to playlist`,title:`Add to Playlist`,className:`nexus-hud-np-c2 flex h-12 w-12 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ct,{className:`h-6 w-6 drop-shadow`})})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`relative flex items-center justify-between pt-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),$n(e=>!e)},"aria-label":Qn?`Unlock touch controls`:`Lock touch controls`,title:Qn?`Tap to unlock controls`:`Lock screen controls`,"data-locked":Qn?`true`:`false`,className:`nexus-hud-np-lock flex h-11 items-center gap-2 rounded-full px-3 transition-colors hover:bg-white/10 active:scale-90 ${Qn?`bg-amber-400/20 text-amber-300`:`text-white/80`}`,children:[Qn?(0,$.jsx)(ut,{className:`h-5 w-5`}):(0,$.jsx)(dt,{className:`h-5 w-5`}),Qn&&(0,$.jsx)(`span`,{className:`text-xs font-semibold`,children:`Locked · Tap to unlock`})]}),(0,$.jsxs)(`div`,{className:`relative`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Qn||tr(e=>!e)},className:`nexus-hud-bracket-tag relative inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white ${Qn?`opacity-40`:``}`,children:[' +
    hudBracketSvg +
    ',(0,$.jsx)(Tt,{className:`nexus-hud-np-c1 relative z-10 h-3.5 w-3.5 fill-current`}),(0,$.jsx)(`span`,{className:`relative z-10`,children:`NEXUS #1`})]})';
  if (!html.includes(hudFsOrig)) throw new Error('Missing Fullscreen NowPlaying hook');
  html = html.replace(hudFsOrig, hudFsPatch);

  // Standard Mobile Card Now Playing (!rn && !Jn, Left Panel)
  const hudCardTopOrig =
    'className:`shrink-0 pt-2.5 pb-1`,children:[(0,$.jsx)(`div`,{className:`mx-auto mb-2.5 h-1.5 w-11 rounded-full`,style:{backgroundColor:Z.subtleBorder}}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between px-4`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>qn(!1),"aria-label":`Collapse now playing`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,children:(0,$.jsx)(Ee,{className:`h-6 w-6`})}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] font-medium uppercase tracking-widest`,style:{color:Z.mutedText},children:ca?`Audiobook · ${j}×`:`Now Playing`}),(0,$.jsxs)(`div`,{className:`flex items-center gap-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>Fi(aa,!1),"aria-label":`Lyrics`,title:`Lyrics`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:(Vt=oa.lyrics)!=null&&Vt.trim()?X.accentLight:Z.mutedText},children:(0,$.jsx)(Be,{className:`h-4.5 w-4.5`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>yr(!0),"aria-label":`Sleep timer`,title:`Sleep Timer`,className:`flex h-11 items-center gap-1 rounded-full px-2 transition-colors hover:bg-black/10`,style:{color:Xe===null?Z.mutedText:X.accentLight},children:[(0,$.jsx)(Yt,{className:`h-4.5 w-4.5`}),Xe!==null&&(0,$.jsx)(`span`,{className:`font-mono text-[11px] font-semibold tabular-nums`,children:Ni(Xe)})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Xn(!0),uo(!0)},"aria-label":`Expand artwork full-screen`,title:`Full-Screen Art`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(ft,{className:`h-4.5 w-4.5`})})]})]})]';
  const hudCardTopPatch =
    'className:`nexus-hud-np-top relative shrink-0 pt-2.5 pb-1`,children:[' +
      '(0,$.jsx)(`div`,{className:`nexus-orig-np-pill mx-auto mb-2.5 h-1.5 w-11 rounded-full`,style:{backgroundColor:Z.subtleBorder}}),' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 380 28`,preserveAspectRatio:`none`,className:`nexus-hud-np-top-frame`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M0 10 H72 L86 2 H148`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M232 2 H294 L308 10 H380`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M152 2 L166 10 H214 L228 2`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:2.6,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M0 15 H56 L72 24 H134`,style:{stroke:`var(--nx-c2, #22d3ee)`},opacity:0.45,strokeWidth:1.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M246 24 H308 L324 15 H380`,style:{stroke:`var(--nx-c2, #22d3ee)`},opacity:0.45,strokeWidth:1.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M296 9 H322 L329 4 H303 Z`,style:{fill:`var(--nx-c3, #ff2a85)`},opacity:0.9}),' +
        '(0,$.jsx)(`path`,{d:`M58 9 H84 L77 4 H51 Z`,style:{fill:`var(--nx-c3, #ff2a85)`},opacity:0.9})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`relative z-10 flex items-center justify-between px-4`,children:[' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>qn(!1),"aria-label":`Collapse now playing`,className:`nexus-hud-np-c2 flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,children:(0,$.jsx)(Ee,{className:`h-6 w-6`})}),' +
        '(0,$.jsxs)(`span`,{className:`nexus-hud-bracket-tag relative inline-flex items-center px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-widest`,style:{color:Z.mutedText},children:[' +
        hudBracketSvg +
        ',(0,$.jsx)(`span`,{className:`relative z-10`,children:ca?`Audiobook · ${j}×`:`Now Playing`})]}),' +
        '(0,$.jsxs)(`div`,{className:`flex items-center gap-0.5`,children:[' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>Fi(aa,!1),"aria-label":`Lyrics`,title:`Lyrics`,"data-hud-active":(Vt=oa.lyrics)!=null&&Vt.trim()?`true`:`false`,className:`nexus-hud-np-c2btn flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:(Vt=oa.lyrics)!=null&&Vt.trim()?X.accentLight:Z.mutedText},children:(0,$.jsx)(Be,{className:`h-4.5 w-4.5`})}),' +
          '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>yr(!0),"aria-label":`Sleep timer`,title:`Sleep Timer`,"data-hud-active":Xe!==null?`true`:`false`,className:`nexus-hud-np-c2btn flex h-11 items-center gap-1 rounded-full px-2 transition-colors hover:bg-black/10`,style:{color:Xe===null?Z.mutedText:X.accentLight},children:[(0,$.jsx)(Yt,{className:`h-4.5 w-4.5`}),Xe!==null&&(0,$.jsx)(`span`,{className:`font-mono text-[11px] font-semibold tabular-nums`,children:Ni(Xe)})]}),' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Xn(!0),uo(!0)},"aria-label":`Expand artwork full-screen`,title:`Full-Screen Art`,className:`nexus-hud-np-c2btn flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(ft,{className:`h-4.5 w-4.5`})})' +
        ']})' +
      ']})' +
    ']';
  if (!html.includes(hudCardTopOrig)) throw new Error('Missing Card NowPlaying top header hook');
  html = html.replace(hudCardTopOrig, hudCardTopPatch);

  // Armored Multi-Color Square Octagonal Artwork SVG Helper (shown only when data-nx-console="on")
  const hudNpArtBezelSvg =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 320 320`,className:`nexus-hud-np-art-svg`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M34 11 H286 L309 34 V286 L286 309 H34 L11 286 V34 Z`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.6,opacity:0.92}),' +
      '(0,$.jsx)(`path`,{d:`M174 8 H274 L312 46 V132`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:6,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M8 242 V276 L44 312 H122`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:6,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M204 312 H276 L312 276 V186`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:6,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M8 134 V44 L44 8 H102`,style:{stroke:`var(--nx-c2-hi, #38f6ff)`},strokeWidth:3.2,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M126 10 H168`,style:{stroke:`var(--nx-c2-hi, #38f6ff)`},strokeWidth:4.5,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M134 310 H190`,style:{stroke:`var(--nx-c2-hi, #38f6ff)`},strokeWidth:3.8,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M88 15 L95 7 M98 15 L105 7 M108 15 L115 7 M118 15 L125 7`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:2.6,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M305 144 L313 137 M305 154 L313 147 M305 164 L313 157 M305 174 L313 167`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:2.6,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M6 212 L14 205 M6 222 L14 215 M6 232 L14 225`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:2.4,strokeLinecap:`round`})' +
    ']})';

  const hudCardBodyOrig =
    '(0,$.jsx)(`div`,{className:`flex flex-1 items-center justify-center py-2`,children:(0,$.jsx)(`div`,{className:`aspect-square w-full max-w-[300px] sm:max-w-[330px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})})}),(0,$.jsxs)(`div`,{className:`mx-auto w-full max-w-md space-y-5`,children:[(0,$.jsxs)(`div`,{className:`flex items-start justify-between gap-3`,children:[(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-0.5 pt-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>pe(aa.id),"aria-label":oa.isFavorite?`Remove from favorites`:`Add to favorites`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,children:(0,$.jsx)($e,{className:`h-5 w-5 ${oa.isFavorite?`fill-rose-500 text-rose-500`:``}`,style:oa.isFavorite?void 0:{color:Z.mutedText}})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>Rn(aa),"aria-label":`More options for ${oa.title}`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(Ne,{className:`h-5 w-5`})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-right`,children:[(0,$.jsx)(`h2`,{className:`truncate font-display text-xl font-semibold leading-snug sm:text-2xl`,style:{color:Z.text},children:oa.title}),(0,$.jsx)(`p`,{className:`mt-0.5 truncate text-sm font-medium`,style:{color:Z.mutedText},children:oa.artist})]})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,className:`space-y-1.5`,children:[(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:B,accentColor:v?X.accentLight:Z.trackFill,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:Z.trackBg},thumbBorderColor:v?X.accentLight:Z.trackFill,ariaLabel:`Seek audio position`}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between font-mono text-xs font-medium tabular-nums`,style:{color:Z.mutedText},children:[(0,$.jsx)(`span`,{children:n9(f)}),(0,$.jsx)(`span`,{children:n9(sa)})]})]}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:le,"aria-label":`Shuffle ${m?`On`:`Off`}`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:m?X.accentLight:Z.mutedText},children:(0,$.jsx)(Rt,{className:`h-5 w-5`})}),(0,$.jsx)(`button`,{type:`button`,onClick:se,"aria-label":`Previous track`,className:`flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-black/10`,style:{color:Z.text},children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-current`})}),(0,$.jsx)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`flex h-16 w-16 items-center justify-center rounded-2xl shadow-xl transition-transform active:scale-95`,style:{backgroundColor:v?X.accent:Z.pillBg,border:`2px solid ${v?X.accentBorder:Z.subtleBorder}`,color:v?X.accentContrastText:Z.text},children:d?(0,$.jsx)(xt,{className:`h-8 w-8 fill-current`}):(0,$.jsx)(Tt,{className:`ml-1 h-8 w-8 fill-current`})}),(0,$.jsx)(`button`,{type:`button`,onClick:ce,"aria-label":`Next track`,className:`flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-black/10`,style:{color:Z.text},children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-current`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,className:`relative flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:h===`off`?Z.mutedText:X.accentLight},children:[(0,$.jsx)(Ot,{className:`h-5 w-5`}),h===`one`&&(0,$.jsx)(`span`,{className:`absolute right-2 top-2 font-mono text-[9px] font-bold`,style:{color:X.accentLight},children:`1`})]})]})';
  const hudCardBodyPatch =
    '(0,$.jsx)(`div`,{className:`flex flex-1 items-center justify-center py-2`,children:(0,$.jsxs)(`div`,{className:`nexus-hud-np-art-wrap relative`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-np-art aspect-square w-full max-w-[300px] sm:max-w-[330px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`nexus-hud-np-c2 h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`nexus-hud-np-c2 mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})}),' +
    hudNpArtBezelSvg +
    ']})}),(0,$.jsxs)(`div`,{className:`mx-auto w-full max-w-md space-y-5`,children:[(0,$.jsxs)(`div`,{className:`flex items-start justify-between gap-3`,children:[(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-0.5 pt-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>pe(aa.id),"aria-label":oa.isFavorite?`Remove from favorites`:`Add to favorites`,"data-fav":oa.isFavorite?`true`:`false`,className:`nexus-hud-np-fav flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,children:(0,$.jsx)($e,{className:`h-5 w-5 ${oa.isFavorite?`fill-rose-500 text-rose-500`:``}`,style:oa.isFavorite?void 0:{color:Z.mutedText}})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>Rn(aa),"aria-label":`More options for ${oa.title}`,className:`nexus-hud-np-c2btn flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(Ne,{className:`h-5 w-5`})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-right`,children:[(0,$.jsx)(`h2`,{className:`nexus-hud-np-c1hi truncate font-display text-xl font-semibold leading-snug sm:text-2xl`,style:{color:Z.text},children:oa.title}),(0,$.jsx)(`p`,{className:`nexus-hud-np-c2 mt-0.5 truncate text-sm font-medium`,style:{color:Z.mutedText},children:oa.artist})]})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,className:`space-y-1.5`,children:[(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:B,accentColor:v?X.accentLight:Z.trackFill,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:Z.trackBg},thumbBorderColor:v?X.accentLight:Z.trackFill,ariaLabel:`Seek audio position`}),(0,$.jsxs)(`div`,{className:`nexus-hud-np-c1hi flex items-center justify-between font-mono text-xs font-medium tabular-nums`,style:{color:Z.mutedText},children:[(0,$.jsx)(`span`,{children:n9(f)}),(0,$.jsx)(`span`,{children:n9(sa)})]})]}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:le,"aria-label":`Shuffle ${m?`On`:`Off`}`,"data-hud-active":m?`true`:`false`,className:`nexus-hud-np-c2btn flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:m?X.accentLight:Z.mutedText},children:(0,$.jsx)(Rt,{className:`h-5 w-5`})}),(0,$.jsx)(`button`,{type:`button`,onClick:se,"aria-label":`Previous track`,className:`nexus-hud-np-c1 flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-black/10`,style:{color:Z.text},children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-current`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`nexus-hud-np-play relative flex h-16 w-16 items-center justify-center rounded-2xl shadow-xl transition-transform active:scale-95`,style:{backgroundColor:v?X.accent:Z.pillBg,border:`2px solid ${v?X.accentBorder:Z.subtleBorder}`,color:v?X.accentContrastText:Z.text},children:[(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-np-play-core`}),(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 84 84`,className:`nexus-hud-np-play-svg`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M25 11 H59 L73 25 V59 L59 73 H25 L11 59 V25 Z`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.6}),(0,$.jsx)(`path`,{d:`M27 14.5 H57 L69.5 27 V57 L57 69.5 H27 L14.5 57 V27 Z`,style:{stroke:`var(--nx-c1-hi, #fde047)`},strokeWidth:1.1,opacity:0.65}),(0,$.jsx)(`path`,{d:`M29 4 H55 M29 80 H55`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:3.2,strokeLinecap:`round`}),(0,$.jsx)(`path`,{d:`M6 25 L20 11 M64 11 L78 25 M6 59 L20 73 M64 73 L78 59`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:3.2,strokeLinecap:`round`})]}),(0,$.jsx)(`span`,{className:`nexus-hud-np-play-icon relative z-10 flex items-center justify-center`,children:d?(0,$.jsx)(xt,{className:`h-8 w-8 fill-current`}):(0,$.jsx)(Tt,{className:`ml-1 h-8 w-8 fill-current`})})]}),(0,$.jsx)(`button`,{type:`button`,onClick:ce,"aria-label":`Next track`,className:`nexus-hud-np-c1 flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-black/10`,style:{color:Z.text},children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-current`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,"data-hud-active":h===`off`?`false`:`true`,className:`nexus-hud-np-c2btn relative flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:h===`off`?Z.mutedText:X.accentLight},children:[(0,$.jsx)(Ot,{className:`h-5 w-5`}),h===`one`&&(0,$.jsx)(`span`,{className:`nexus-hud-np-c1 absolute right-2 top-2 font-mono text-[9px] font-bold`,style:{color:X.accentLight},children:`1`})]})]})';
  if (!html.includes(hudCardBodyOrig)) throw new Error('Missing Card NowPlaying body hook');
  html = html.replace(hudCardBodyOrig, hudCardBodyPatch);

  // Card NowPlaying Bottom Console Footer
  const hudCardBotOrig =
    'className:`flex h-14 shrink-0 items-center justify-between px-4 sm:px-6`,style:{borderTop:`1px solid ${Z.subtleBorder}`},children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!0),"aria-label":`Player settings`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(It,{className:`h-4 w-4`})})]})';
  const hudCardBotPatch =
    'className:`nexus-hud-np-bot relative flex h-14 shrink-0 items-center justify-between px-4 sm:px-6`,style:{borderTop:`1px solid ${Z.subtleBorder}`},children:[' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 380 18`,preserveAspectRatio:`none`,className:`nexus-hud-np-bot-frame`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M0 16 H96 L112 6 H268 L284 16 H380`,style:{stroke:`var(--nx-c2, #22d3ee)`},opacity:0.52,strokeWidth:1.4,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M168 6 H212`,style:{stroke:`var(--nx-c2-hi, #38f6ff)`},strokeWidth:3.5,strokeLinecap:`round`,vectorEffect:`non-scaling-stroke`})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`relative z-10 flex items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!0),"aria-label":`Player settings`,className:`nexus-hud-np-c2btn flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(It,{className:`h-4 w-4`})})]})';
  if (!html.includes(hudCardBotOrig)) throw new Error('Missing Card NowPlaying bottom bar hook');
  html = html.replace(hudCardBotOrig, hudCardBotPatch);

  // Desktop Studio Cover Artwork Frame
  const hudStudioCoverOrig =
    'className:`aspect-square w-full max-w-[300px] xl:max-w-[340px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})';
  const hudStudioCoverPatch =
    'className:`nexus-hud-np-art-wrap nexus-hud-studio-art-wrap relative`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-np-art aspect-square w-full max-w-[300px] xl:max-w-[340px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`nexus-hud-np-c2 h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`nexus-hud-np-c2 mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})}),' +
    hudNpArtBezelSvg +
    ']';
  if (html.includes(hudStudioCoverOrig)) {
    html = html.replace(hudStudioCoverOrig, hudStudioCoverPatch);
  }

  // 56. Themeable Player Settings Drawer + DIY Themes Studio Card
  const psStartMarker = 'role:`dialog`,"aria-modal":`true`,"aria-label":`Player settings`';
  const psEndMarker = '(0,$.jsx)(OT,{variant:`row`})';
  const psStartIdx = html.indexOf(psStartMarker);
  const psEndIdx = psStartIdx !== -1 ? html.indexOf(psEndMarker, psStartIdx) : -1;
  if (psStartIdx === -1 || psEndIdx === -1) {
    throw new Error('Missing Player Settings dialog bounds');
  }
  let ps = html.slice(psStartIdx, psEndIdx + psEndMarker.length);
  const psReplace = (label, orig, patch) => {
    if (!ps.includes(orig)) throw new Error('Missing Player Settings hook: ' + label);
    ps = ps.replace(orig, patch);
  };

  // 56a. Dialog frame, Header badge, and DIY Themes + OLED + Accent quick switcher card
  const psDiyCardExpr =
    '(0,$.jsxs)(`div`,{className:`nexus-ps-card nexus-ps-cyan nexus-ps-diy-card space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[' +
      '(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[' +
        '(0,$.jsxs)(`div`,{className:`flex min-w-0 items-center gap-2.5`,children:[' +
          '(0,$.jsx)(St,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-amber-400`}),' +
          '(0,$.jsxs)(`div`,{className:`min-w-0`,children:[' +
            '(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Themes & Accent Colors`}),' +
            '(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`High-contrast OLED black, custom accents or Cyber HUD`})' +
          ']})' +
        ']}),' +
        '(0,$.jsx)(`span`,{"data-nx-theme-label":`true`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountDiyThemeLabel&&window.__NEXUS_HUB__.mountDiyThemeLabel(el)},className:`nexus-ps-txt-c1 shrink-0 rounded-md bg-zinc-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-200`,children:`Original Default`})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`grid grid-cols-3 gap-1.5`,children:[' +
        '(0,$.jsx)(`button`,{type:`button`,"data-nx-quick":`default`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.resetDefaultTheme&&window.__NEXUS_HUB__.resetDefaultTheme()},className:`nexus-ps-tile nexus-ps-diy-def min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-900 px-1 text-[11.5px] font-semibold text-zinc-200 transition-colors hover:bg-zinc-800`,children:`Default`}),' +
        '(0,$.jsx)(`button`,{type:`button`,"data-nx-quick":`oled-hc`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.applyDiyPreset&&window.__NEXUS_HUB__.applyDiyPreset(`oled-hc`)},className:`nexus-ps-tile nexus-ps-diy-oled min-h-[38px] rounded-xl border border-zinc-800 bg-black px-1 text-[11.5px] font-semibold text-white transition-colors hover:bg-zinc-900`,children:`OLED HC`}),' +
        '(0,$.jsx)(`button`,{type:`button`,"data-nx-quick":`cyber`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.applyDiyPreset&&window.__NEXUS_HUB__.applyDiyPreset(`cyber`)},className:`nexus-ps-tile nexus-ps-diy-cyber min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-900 px-1 text-[11.5px] font-semibold text-zinc-200 transition-colors hover:bg-zinc-800`,children:`Cyber HUD`}),' +
        '(0,$.jsx)(`button`,{type:`button`,"data-nx-quick":`parchment-guild`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.applyDiyPreset&&window.__NEXUS_HUB__.applyDiyPreset(`parchment-guild`)},className:`nexus-ps-tile nexus-ps-diy-parchment min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-900 px-1 text-[11.5px] font-semibold text-zinc-200 transition-colors hover:bg-zinc-800`,children:`Parchment`}),' +
        '(0,$.jsx)(`button`,{type:`button`,"data-nx-quick":`gothic-filigree`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.applyDiyPreset&&window.__NEXUS_HUB__.applyDiyPreset(`gothic-filigree`)},className:`nexus-ps-tile nexus-ps-diy-filigree min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-900 px-1 text-[11.5px] font-semibold text-zinc-200 transition-colors hover:bg-zinc-800`,children:`Filigree`}),' +
        '(0,$.jsx)(`button`,{type:`button`,"data-nx-quick":`diy`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDiyThemeModal&&window.__NEXUS_HUB__.openDiyThemeModal()},className:`nexus-ps-tile nexus-ps-tile-cyan min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-900 px-1 text-[11.5px] font-semibold text-zinc-200 transition-colors hover:bg-zinc-800`,children:`Studio`})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-1 pt-0.5`,children:[' +
        '[`#f97316`,`#ffe600`,`#22d3ee`,`#3b82f6`,`#34d399`,`#a855f7`,`#f43f5e`,`#ffffff`].map(hx=>(0,$.jsx)(`button`,{type:`button`,"aria-label":`Accent ${hx}`,title:`Set accent ${hx}`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.setDiyAccentColor&&window.__NEXUS_HUB__.setDiyAccentColor(hx)},className:`nexus-ps-swatch h-7 w-7 shrink-0 rounded-full border border-white/35 transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white`,style:{backgroundColor:hx}},hx)),' +
        '(0,$.jsxs)(`label`,{title:`Custom Accent Color Picker`,className:`relative flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/35 bg-zinc-900 text-[11px] font-bold text-white hover:bg-zinc-800 focus-within:ring-2 focus-within:ring-white`,children:[(0,$.jsx)(`span`,{children:`+`}),(0,$.jsx)(`input`,{type:`color`,"aria-label":`Pick custom accent color`,defaultValue:`#22d3ee`,onInput:e=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.setDiyAccentColor&&window.__NEXUS_HUB__.setDiyAccentColor(e.target.value)},className:`sr-only`})]})' +
      ']})' +
    ']})';

  psReplace(
    'dialog-header',
    'role:`dialog`,"aria-modal":`true`,"aria-label":`Player settings`,className:`max-h-[88dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between border-b border-zinc-800 pb-3`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-2`,children:[(0,$.jsx)(It,{className:`h-4 w-4 text-amber-400`}),(0,$.jsx)(`h3`,{className:`font-display text-base font-semibold text-white`,children:`Player Settings`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!1),"aria-label":`Close settings`,className:`flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-5 w-5`})})]})',
    'role:`dialog`,"aria-modal":`true`,"aria-label":`Player settings`,className:`nexus-ps-dialog relative max-h-[88dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl`,children:[' +
      '(0,$.jsx)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 180 10`,className:`nexus-ps-top-ticks`,fill:`none`,children:(0,$.jsx)(`path`,{d:`M54 8 L60 2 M64 8 L70 2 M74 8 L80 2 M84 8 L90 2 M94 8 L100 2 M104 8 L110 2 M114 8 L120 2`,style:{stroke:`var(--nx-c2, rgba(34,211,238,0.45))`},opacity:0.45,strokeWidth:1.6,strokeLinecap:`round`})}),' +
      '(0,$.jsxs)(`div`,{className:`nexus-ps-header flex items-center justify-between border-b border-zinc-800 pb-3`,children:[' +
        '(0,$.jsxs)(`div`,{className:`nexus-ps-header-badge flex items-center gap-2`,children:[' +
          '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 230 44`,preserveAspectRatio:`none`,className:`nexus-ps-header-badge-svg`,fill:`none`,children:[' +
            '(0,$.jsx)(`path`,{d:`M10 2 H214 L228 14 V38 H186`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:2,vectorEffect:`non-scaling-stroke`}),' +
            '(0,$.jsx)(`path`,{d:`M10 2 L2 10 V32 L10 40 H176`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.2,vectorEffect:`non-scaling-stroke`}),' +
            '(0,$.jsx)(`path`,{d:`M228 24 V38 H206`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.4,vectorEffect:`non-scaling-stroke`}),' +
            '(0,$.jsx)(`path`,{d:`M46 43 L52 38 M56 43 L62 38 M66 43 L72 38 M76 43 L82 38 M86 43 L92 38 M96 43 L102 38 M106 43 L112 38`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.5,strokeLinecap:`round`})' +
          ']}),' +
          '(0,$.jsx)(It,{className:`nexus-ps-hdr-icon relative z-10 h-4 w-4 shrink-0 text-amber-400`}),' +
          '(0,$.jsx)(`h3`,{className:`nexus-ps-hdr-title relative z-10 font-display text-base font-semibold text-white`,children:`Player Settings`})' +
        ']}),' +
        '(0,$.jsxs)(`div`,{className:`flex items-center gap-1`,children:[' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.triggerAppReload&&window.__NEXUS_HUB__.triggerAppReload()}catch{window.location.reload()}},"aria-label":`Reload App`,title:`Reload App (Fix Lag)`,className:`flex h-9 w-9 items-center justify-center rounded-full text-emerald-300 hover:bg-zinc-800 hover:text-emerald-200`,children:(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,className:`h-4 w-4`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-2.64-6.36`}),(0,$.jsx)(`polyline`,{points:`21 3 21 9 15 9`})]})}),' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLibraryStatsPage&&window.__NEXUS_HUB__.openLibraryStatsPage()}catch{}},"aria-label":`Open Library Stats`,title:`Stats (Songs & Videos)`,className:`flex h-9 w-9 items-center justify-center rounded-full text-sky-300 hover:bg-zinc-800 hover:text-sky-200`,children:(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,className:`h-4 w-4`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`path`,{d:`M3 3v18h18`}),(0,$.jsx)(`path`,{d:`M18 17V9`}),(0,$.jsx)(`path`,{d:`M13 17V5`}),(0,$.jsx)(`path`,{d:`M8 17v-3`})]})}),' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!1),"aria-label":`Close settings`,className:`nexus-ps-close flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-5 w-5`})})' +
        ']}),' +
      ']}),' +
      '(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountLibraryStatsSettingsCard&&window.__NEXUS_HUB__.mountLibraryStatsSettingsCard(e)}catch{}}}),' +
      psDiyCardExpr
  );

  // 56b. Ignore Song Art
  psReplace(
    'ignore-song-art',
    'className:`flex w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 text-left hover:bg-zinc-900`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-0 items-center gap-3`,children:[(0,$.jsx)(Ie,{className:`h-4 w-4 shrink-0 text-amber-400`}),(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`p`,{className:`text-sm font-medium text-white`,children:`Ignore Song Art`}),(0,$.jsx)(`p`,{className:`text-[11px] text-zinc-400`,children:`Hide embedded & custom album covers across player views`})]})]}),(0,$.jsx)(`span`,{className:`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${ir?`bg-amber-500 justify-end`:`bg-zinc-700 justify-start`}`,children:(0,$.jsx)(`span`,{className:`h-5 w-5 rounded-full bg-white shadow`})})]',
    'className:`nexus-ps-card nexus-ps-slate flex w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 text-left hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-0 items-center gap-3`,children:[(0,$.jsx)(Ie,{className:`nexus-ps-ic-c1 h-4 w-4 shrink-0 text-amber-400`}),(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`p`,{className:`text-sm font-medium text-white`,children:`Ignore Song Art`}),(0,$.jsx)(`p`,{className:`text-[11px] text-zinc-400`,children:`Hide embedded & custom album covers across player views`})]})]}),(0,$.jsx)(`span`,{className:`nexus-ps-switch inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-all ${ir?`nexus-ps-switch-on bg-amber-500 justify-end`:`bg-zinc-700 justify-start`}`,children:(0,$.jsx)(`span`,{className:`h-5 w-5 rounded-full bg-white shadow`})})]'
  );

  // 56c. Device Dimension
  psReplace(
    'device-dimension',
    'className:`space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsx)(`div`,{className:`flex items-center justify-between gap-2`,children:(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[rn?(0,$.jsx)(gt,{className:`h-4 w-4 shrink-0 text-violet-400`}):(0,$.jsx)(Ut,{className:`h-4 w-4 shrink-0 text-violet-400`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Device Dimension`}),(0,$.jsxs)(`span`,{className:`block text-[11px] text-zinc-400`,children:[`Active: `,rn?`PC Widescreen`:`Android Mobile`]})]})]})}),(0,$.jsx)(`div`,{className:`grid grid-cols-3 gap-1.5`,children:[{id:`auto`,label:`Auto`},{id:`pc`,label:`PC`},{id:`android`,label:`Android`}].map(e=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>Ct(e.id),className:`min-h-[36px] rounded-xl border text-xs font-medium transition-colors ${bt===e.id?`border-violet-500/60 bg-violet-500/20 text-violet-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:e.label},e.id))})]',
    'className:`nexus-ps-card nexus-ps-slate space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsx)(`div`,{className:`flex items-center justify-between gap-2`,children:(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[rn?(0,$.jsx)(gt,{className:`h-4 w-4 shrink-0 text-violet-400`}):(0,$.jsx)(Ut,{className:`h-4 w-4 shrink-0 text-violet-400`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Device Dimension`}),(0,$.jsxs)(`span`,{className:`block text-[11px] text-zinc-400`,children:[`Active: `,rn?`PC Widescreen`:`Android Mobile`]})]})]})}),(0,$.jsx)(`div`,{className:`grid grid-cols-3 gap-1.5`,children:[{id:`auto`,label:`Auto`},{id:`pc`,label:`PC`},{id:`android`,label:`Android`}].map(e=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>Ct(e.id),className:`nexus-ps-tile min-h-[36px] rounded-xl border text-xs font-medium transition-all ${bt===e.id?`nexus-ps-tile-purple border-violet-500/60 bg-violet-500/20 text-violet-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:e.label},e.id))})]'
  );

  // 56d. Volume + Shuffle + Repeat
  psReplace(
    'volume-shuffle-repeat',
    'className:`space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-3`,children:[(0,$.jsx)($t,{className:`h-4 w-4 shrink-0 text-zinc-400`}),(0,$.jsx)(CT,{value:g,min:0,max:1,step:.01,ariaLabel:`Volume`,onChange:fe}),(0,$.jsxs)(`span`,{className:`w-10 text-right font-mono text-xs text-zinc-400`,children:[Math.round(g*100),`%`]})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:le,className:`flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-medium transition-colors ${m?`border-amber-500/50 bg-amber-500/15 text-amber-300`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:[(0,$.jsx)(Rt,{className:`h-4 w-4`}),(0,$.jsxs)(`span`,{children:[`Shuffle: `,m?`On`:`Off`]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:V,className:`flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-medium transition-colors ${h===`off`?`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`:`border-amber-500/50 bg-amber-500/15 text-amber-300`}`,children:[(0,$.jsx)(Ot,{className:`h-4 w-4`}),(0,$.jsxs)(`span`,{children:[`Repeat: `,h===`off`?`Off`:h===`all`?`All`:`One`]})]})]})]',
    'className:`nexus-ps-card nexus-ps-slate space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-3`,children:[(0,$.jsx)($t,{className:`nexus-ps-txt-hi h-4 w-4 shrink-0 text-zinc-400`}),(0,$.jsx)(`div`,{className:`nexus-hud-vol-wrap min-w-0 flex-1`,children:(0,$.jsx)(CT,{value:g,min:0,max:1,step:.01,ariaLabel:`Volume`,onChange:fe})}),(0,$.jsxs)(`span`,{className:`nexus-ps-txt-hi w-10 text-right font-mono text-xs text-zinc-400`,children:[Math.round(g*100),`%`]})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:le,"data-active":m?`true`:`false`,className:`nexus-ps-tile nexus-ps-tile-gold flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-medium transition-all ${m?`border-amber-500/50 bg-amber-500/15 text-amber-300`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:[(0,$.jsx)(Rt,{className:`nexus-ps-ic-c1 h-4 w-4`}),(0,$.jsxs)(`span`,{children:[`Shuffle: `,m?`On`:`Off`]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:V,"data-active":h===`off`?`false`:`true`,className:`nexus-ps-tile nexus-ps-tile-gold flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-medium transition-all ${h===`off`?`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`:`border-amber-500/50 bg-amber-500/15 text-amber-300`}`,children:[(0,$.jsx)(Ot,{className:`nexus-ps-ic-c1 h-4 w-4`}),(0,$.jsxs)(`span`,{children:[`Repeat: `,h===`off`?`Off`:h===`all`?`All`:`One`]})]})]})]'
  );

  // 56e. Sort Library, Smart Pick, Scan Phone Songs
  psReplace(
    'sort-smart-scan',
    'className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100`,children:[(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`p`,{className:`font-medium text-zinc-100`,children:`Sort Library`}),(0,$.jsx)(`p`,{className:`text-[11px] text-zinc-400`,children:`Folder tree, A–Z, date added, year, size or plays`})]}),(0,$.jsx)(ST,{value:Fn,onChange:In,options:[`folder`,`alpha`,`dateAdded`,`year`,`size`,`plays`],accent:`amber`,customAccentHex:v?X.accentLight:void 0,customAccentSoftBg:v?X.accentSoftBg:void 0,compact:!0})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Ca.togglePickMode(),sr(!1)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(ot,{className:`h-4 w-4 shrink-0 text-amber-400`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Smart Pick (Select Many)`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Show checkboxes or long-press & drag finger over items`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-amber-300`,children:Ca.pickMode?`On`:`Off`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),x(()=>{var e;return(e=si.current)==null?void 0:e.click()})},disabled:C,className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900 disabled:opacity-60`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Dt,{className:`h-4 w-4 shrink-0 text-amber-400 ${C?`animate-spin`:``}`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Scan Phone Songs`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Find all audio files across internal phone folders`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:C?`Scanning`:`Scan`})]})',
    'className:`nexus-ps-card nexus-ps-slate flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100`,children:[(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`p`,{className:`font-medium text-zinc-100`,children:`Sort Library`}),(0,$.jsx)(`p`,{className:`text-[11px] text-zinc-400`,children:`Folder tree, A–Z, date added, year, size or plays`})]}),(0,$.jsx)(`div`,{className:`nexus-hud-sort-wrap shrink-0`,children:(0,$.jsx)(ST,{value:Fn,onChange:In,options:[`folder`,`alpha`,`dateAdded`,`year`,`size`,`plays`],accent:`amber`,customAccentHex:v?X.accentLight:void 0,customAccentSoftBg:v?X.accentSoftBg:void 0,compact:!0})})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Ca.togglePickMode(),sr(!1)},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(ot,{className:`nexus-ps-ic-c1 h-4 w-4 shrink-0 text-amber-400`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Smart Pick (Select Many)`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Show checkboxes or long-press & drag finger over items`})]})]}),(0,$.jsx)(`span`,{className:`nexus-ps-txt-c1 font-mono text-[11px] text-amber-300`,children:Ca.pickMode?`On`:`Off`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),x(()=>{var e;return(e=si.current)==null?void 0:e.click()})},disabled:C,className:`nexus-ps-card nexus-ps-slate flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900 transition-all disabled:opacity-60`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Dt,{className:`nexus-ps-ic-c1 h-4 w-4 shrink-0 text-amber-400 ${C?`animate-spin`:``}`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Scan Phone Songs`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Find all audio files across internal phone folders`})]})]}),(0,$.jsx)(`span`,{className:`nexus-ps-txt-c2 font-mono text-[11px] text-zinc-400`,children:C?`Scanning`:`Scan`})]})'
  );

  // 56f. Sleep Timer
  psReplace(
    'sleep-timer',
    'className:`space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[(0,$.jsx)(Yt,{className:`h-4 w-4 shrink-0 text-amber-400`}),(0,$.jsx)(`span`,{className:`text-sm font-medium text-zinc-100`,children:`Sleep Timer`}),Xe!==null&&(0,$.jsx)(`span`,{className:`rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-300`,children:Ni(Xe)})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{sr(!1),yr(!0)},className:`rounded-lg px-2 py-1 font-mono text-[11px] font-medium text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-amber-300`,children:`Custom`})]}),(0,$.jsx)(`div`,{className:`grid grid-cols-4 gap-2`,children:[15,30,45,60].map(e=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>Ze(e),className:`min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-900 px-2 font-mono text-xs font-medium text-zinc-200 transition-colors hover:border-amber-500/50 hover:bg-amber-500/15 hover:text-amber-300 active:scale-95`,children:[e,`m`]},e))}),Xe!==null&&(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-2 pt-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>Qe(5),className:`min-h-[36px] rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-500/25`,children:`+5m`}),(0,$.jsx)(`button`,{type:`button`,onClick:tt,className:`min-h-[36px] rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-red-300`,children:`Turn Off`})]})]',
    'className:`nexus-ps-card nexus-ps-cyan space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[(0,$.jsx)(Yt,{className:`nexus-ps-ic-c1 h-4 w-4 shrink-0 text-amber-400`}),(0,$.jsx)(`span`,{className:`text-sm font-medium text-zinc-100`,children:`Sleep Timer`}),Xe!==null&&(0,$.jsx)(`span`,{className:`nexus-ps-badge-c1 rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-300`,children:Ni(Xe)})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{sr(!1),yr(!0)},className:`rounded-lg px-2 py-1 font-mono text-[11px] font-medium text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-amber-300`,children:`Custom`})]}),(0,$.jsx)(`div`,{className:`grid grid-cols-4 gap-2`,children:[15,30,45,60].map(e=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>Ze(e),className:`nexus-ps-tile nexus-ps-tile-gold min-h-[38px] rounded-xl border border-zinc-800 bg-zinc-900 px-2 font-mono text-xs font-medium text-zinc-200 transition-all hover:border-amber-500/50 hover:bg-amber-500/15 hover:text-amber-300 active:scale-95`,children:[e,`m`]},e))}),Xe!==null&&(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-2 pt-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>Qe(5),"data-active":`true`,className:`nexus-ps-tile nexus-ps-tile-gold min-h-[36px] rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-500/25`,children:`+5m`}),(0,$.jsx)(`button`,{type:`button`,onClick:tt,className:`nexus-ps-tile min-h-[36px] rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-medium text-zinc-300 hover:bg-zinc-800 hover:text-red-300`,children:`Turn Off`})]})]'
  );

  // 56g. Background Ambience Song
  psReplace(
    'background-ambience',
    'className:`space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-0 items-center gap-2.5`,children:[(0,$.jsx)(_t,{className:`h-4 w-4 shrink-0 text-sky-400 ${ie?`animate-pulse`:``}`}),(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Background Ambience Song`}),(0,$.jsx)(`span`,{className:`block truncate text-[11px] text-zinc-400`,children:R.trackId&&Li[R.trackId]?`${Y(Li[R.trackId]).title}${ie?` · Playing`:``}`:`Play a song softly behind audiobooks`})]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{R.trackId?ae({...R,enabled:!R.enabled}):(sr(!1),jr(``),kr(!0))},"aria-label":R.enabled?`Disable ambience`:`Enable ambience`,className:`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${R.enabled&&R.trackId?`justify-end bg-sky-500`:`justify-start bg-zinc-700`}`,children:(0,$.jsx)(`span`,{className:`h-5 w-5 rounded-full bg-white shadow`})})]}),R.trackId&&(0,$.jsxs)(`div`,{className:`space-y-2.5 border-t border-zinc-800/80 pt-2.5`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex justify-between text-[11px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:`Ambience Volume`}),(0,$.jsxs)(`span`,{className:`font-mono`,children:[Math.round(R.volume*100),`%`]})]}),(0,$.jsx)(`input`,{type:`range`,min:0,max:100,value:Math.round(R.volume*100),onChange:e=>ae({...R,volume:Number(e.target.value)/100}),className:`w-full accent-sky-400`})]}),(0,$.jsx)(`div`,{className:`grid grid-cols-3 gap-1.5`,children:[{id:`with-audiobook`,label:`Audiobook`},{id:`while-playing`,label:`Any Audio`},{id:`always`,label:`Always On`}].map(e=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>ae({...R,enabled:!0,playMode:e.id}),className:`min-h-[34px] rounded-xl border px-1.5 text-[11px] font-medium transition-colors ${R.playMode===e.id?`border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:e.label},e.id))}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>ae({...R,loop:!R.loop}),className:`min-h-[32px] rounded-xl border px-3 text-[11px] font-medium ${R.loop?`border-sky-500/50 bg-sky-500/15 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-400`}`,children:[`Loop: `,R.loop?`On`:`Off`]}),(0,$.jsx)(`div`,{className:`flex items-center gap-1`,children:[.75,.85,1,1.15].map(e=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>ae({...R,playbackRate:e}),className:`min-h-[32px] rounded-lg border px-2 font-mono text-[10px] font-medium ${Math.abs(R.playbackRate-e)<.02?`border-sky-500/50 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white`}`,children:[e,`×`]},e))})]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),jr(``),kr(!0)},className:`flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-medium text-sky-300 hover:bg-zinc-800`,children:[(0,$.jsx)(_t,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:R.trackId?`Change Background Ambience Song`:`Pick Song for Background Ambience`})]})]',
    'className:`nexus-ps-card nexus-ps-cyan space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-0 items-center gap-2.5`,children:[(0,$.jsx)(_t,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-sky-400 ${ie?`animate-pulse`:``}`}),(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Background Ambience Song`}),(0,$.jsx)(`span`,{className:`block truncate text-[11px] text-zinc-400`,children:R.trackId&&Li[R.trackId]?`${Y(Li[R.trackId]).title}${ie?` · Playing`:``}`:`Play a song softly behind audiobooks`})]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{R.trackId?ae({...R,enabled:!R.enabled}):(sr(!1),jr(``),kr(!0))},"aria-label":R.enabled?`Disable ambience`:`Enable ambience`,className:`nexus-ps-switch inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-all ${R.enabled&&R.trackId?`nexus-ps-switch-on justify-end bg-sky-500`:`justify-start bg-zinc-700`}`,children:(0,$.jsx)(`span`,{className:`h-5 w-5 rounded-full bg-white shadow`})})]}),R.trackId&&(0,$.jsxs)(`div`,{className:`nexus-ps-subborder space-y-2.5 border-t border-zinc-800/80 pt-2.5`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex justify-between text-[11px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:`Ambience Volume`}),(0,$.jsxs)(`span`,{className:`font-mono`,children:[Math.round(R.volume*100),`%`]})]}),(0,$.jsx)(`input`,{type:`range`,min:0,max:100,value:Math.round(R.volume*100),onChange:e=>ae({...R,volume:Number(e.target.value)/100}),className:`nexus-hud-range w-full accent-sky-400`})]}),(0,$.jsx)(`div`,{className:`grid grid-cols-3 gap-1.5`,children:[{id:`with-audiobook`,label:`Audiobook`},{id:`while-playing`,label:`Any Audio`},{id:`always`,label:`Always On`}].map(e=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>ae({...R,enabled:!0,playMode:e.id}),className:`nexus-ps-tile min-h-[34px] rounded-xl border px-1.5 text-[11px] font-medium transition-all ${R.playMode===e.id?`nexus-ps-tile-cyan border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:e.label},e.id))}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>ae({...R,loop:!R.loop}),className:`nexus-ps-tile min-h-[32px] rounded-xl border px-3 text-[11px] font-medium ${R.loop?`nexus-ps-tile-cyan border-sky-500/50 bg-sky-500/15 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-400`}`,children:[`Loop: `,R.loop?`On`:`Off`]}),(0,$.jsx)(`div`,{className:`flex items-center gap-1`,children:[.75,.85,1,1.15].map(e=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>ae({...R,playbackRate:e}),className:`nexus-ps-tile min-h-[32px] rounded-lg border px-2 font-mono text-[10px] font-medium ${Math.abs(R.playbackRate-e)<.02?`nexus-ps-tile-cyan border-sky-500/50 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white`}`,children:[e,`×`]},e))})]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),jr(``),kr(!0)},className:`nexus-ps-tile nexus-ps-tile-cyan flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-medium text-sky-300 hover:bg-zinc-800`,children:[(0,$.jsx)(_t,{className:`nexus-ps-ic-c2 h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:R.trackId?`Change Background Ambience Song`:`Pick Song for Background Ambience`})]})]'
  );

  // 56h. Background Wallpaper (Visual)
  psReplace(
    'background-wallpaper',
    'className:`space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsx)(`div`,{className:`flex items-center justify-between gap-2`,children:(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[(0,$.jsx)(tn,{className:`h-4 w-4 shrink-0 text-sky-400`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Background Wallpaper (Visual)`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:F.scope===`off`?`Off — using dark theme`:F.source===`current-song`?`Following playing song art`:F.source===`pinned-song`&&F.songTrackId?`Pinned: ${Li[F.songTrackId]?Y(Li[F.songTrackId]).title:`Selected song`}`:`Using 4K / GIF wallpaper`})]})]})}),(0,$.jsxs)(`div`,{className:`grid grid-cols-3 gap-1.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>I({...F,scope:`off`}),className:`min-h-[36px] rounded-xl border text-xs font-medium transition-colors ${F.scope===`off`?`border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:`Off`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>I({...F,source:`current-song`,songTrackId:null,scope:F.scope===`off`?`audio`:F.scope}),className:`min-h-[36px] rounded-xl border text-xs font-medium transition-colors ${F.scope!==`off`&&F.source===`current-song`?`border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:`Follow Song`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{F.activeWallpaperId?I({...F,source:`wallpaper`,songTrackId:null,scope:F.scope===`off`?`audio`:F.scope}):(sr(!1),T(`wallpapers`))},className:`min-h-[36px] rounded-xl border text-xs font-medium transition-colors ${F.scope!==`off`&&(F.source||`wallpaper`)===`wallpaper`?`border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:`Wallpaper`})]}),F.scope!==`off`&&(0,$.jsxs)(`div`,{className:`space-y-2.5 border-t border-zinc-800/80 pt-2.5`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex justify-between text-[11px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:`Background Dimming`}),(0,$.jsxs)(`span`,{className:`font-mono`,children:[F.dimOpacity,`%`]})]}),(0,$.jsx)(`input`,{type:`range`,min:0,max:90,value:F.dimOpacity,onChange:e=>I({...F,dimOpacity:Number(e.target.value)}),className:`w-full accent-sky-400`})]}),(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex justify-between text-[11px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:`Background Blur`}),(0,$.jsxs)(`span`,{className:`font-mono`,children:[F.blurPx,`px`]})]}),(0,$.jsx)(`input`,{type:`range`,min:0,max:24,value:F.blurPx,onChange:e=>I({...F,blurPx:Number(e.target.value)}),className:`w-full accent-sky-400`})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>I({...F,fit:F.fit===`cover`?`contain`:`cover`}),className:`min-h-[34px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800`,children:[`Fit: `,F.fit===`cover`?`Fill Screen`:`Fit Whole Art`]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>I({...F,scope:F.scope===`global`?`audio`:`global`}),className:`min-h-[34px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800`,children:[`Scope: `,F.scope===`global`?`Everywhere`:`Player`]})]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),T(`wallpapers`)},className:`flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-medium text-sky-300 hover:bg-zinc-800`,children:[(0,$.jsx)(tn,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Pick Specific Song or 4K Wallpaper`})]})]',
    'className:`nexus-ps-card nexus-ps-cyan space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsx)(`div`,{className:`flex items-center justify-between gap-2`,children:(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[(0,$.jsx)(tn,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-sky-400`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Background Wallpaper (Visual)`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:F.scope===`off`?`Off — using dark theme`:F.source===`current-song`?`Following playing song art`:F.source===`pinned-song`&&F.songTrackId?`Pinned: ${Li[F.songTrackId]?Y(Li[F.songTrackId]).title:`Selected song`}`:`Using 4K / GIF wallpaper`})]})]})}),(0,$.jsxs)(`div`,{className:`grid grid-cols-3 gap-1.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>I({...F,scope:`off`}),className:`nexus-ps-tile min-h-[36px] rounded-xl border text-xs font-medium transition-all ${F.scope===`off`?`nexus-ps-tile-cyan border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:`Off`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>I({...F,source:`current-song`,songTrackId:null,scope:F.scope===`off`?`audio`:F.scope}),className:`nexus-ps-tile min-h-[36px] rounded-xl border text-xs font-medium transition-all ${F.scope!==`off`&&F.source===`current-song`?`nexus-ps-tile-cyan border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:`Follow Song`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{F.activeWallpaperId?I({...F,source:`wallpaper`,songTrackId:null,scope:F.scope===`off`?`audio`:F.scope}):(sr(!1),T(`wallpapers`))},className:`nexus-ps-tile min-h-[36px] rounded-xl border text-xs font-medium transition-all ${F.scope!==`off`&&(F.source||`wallpaper`)===`wallpaper`?`nexus-ps-tile-cyan border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:`Wallpaper`})]}),F.scope!==`off`&&(0,$.jsxs)(`div`,{className:`nexus-ps-subborder space-y-2.5 border-t border-zinc-800/80 pt-2.5`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex justify-between text-[11px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:`Background Dimming`}),(0,$.jsxs)(`span`,{className:`font-mono`,children:[F.dimOpacity,`%`]})]}),(0,$.jsx)(`input`,{type:`range`,min:0,max:90,value:F.dimOpacity,onChange:e=>I({...F,dimOpacity:Number(e.target.value)}),className:`nexus-hud-range w-full accent-sky-400`})]}),(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex justify-between text-[11px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:`Background Blur`}),(0,$.jsxs)(`span`,{className:`font-mono`,children:[F.blurPx,`px`]})]}),(0,$.jsx)(`input`,{type:`range`,min:0,max:24,value:F.blurPx,onChange:e=>I({...F,blurPx:Number(e.target.value)}),className:`nexus-hud-range w-full accent-sky-400`})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>I({...F,fit:F.fit===`cover`?`contain`:`cover`}),className:`nexus-ps-tile nexus-ps-tile-cyan min-h-[34px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800`,children:[`Fit: `,F.fit===`cover`?`Fill Screen`:`Fit Whole Art`]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>I({...F,scope:F.scope===`global`?`audio`:`global`}),className:`nexus-ps-tile nexus-ps-tile-cyan min-h-[34px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800`,children:[`Scope: `,F.scope===`global`?`Everywhere`:`Player`]})]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),T(`wallpapers`)},className:`nexus-ps-tile nexus-ps-tile-cyan flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-medium text-sky-300 hover:bg-zinc-800`,children:[(0,$.jsx)(tn,{className:`nexus-ps-ic-c2 h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Pick Specific Song or 4K Wallpaper`})]})]'
  );

  // 56i. Action Rows
  psReplace(
    'action-rows',
    'aa&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),De(aa)},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsx)(St,{className:`h-4 w-4 text-amber-400`}),(0,$.jsx)(`span`,{children:`Modify Audio Artwork & Tags`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;sr(!1),li.current=void 0,(e=ci.current)==null||e.click()},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsx)(Zt,{className:`h-4 w-4 text-amber-400`}),(0,$.jsx)(`span`,{children:`Upload Music Folder`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLetterColorModal&&window.__NEXUS_HUB__.openLetterColorModal()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{"data-nexus-letter-keep":`true`,className:`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold leading-none`,style:{borderColor:`var(--nexus-text-hex, #ffffff)`,color:`var(--nexus-text-hex, #ffffff)`},children:`A`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Letter Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`App text & font color`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLineColorModal&&window.__NEXUS_HUB__.openLineColorModal()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`h-5 w-5 shrink-0 rounded-full border border-white/40`,style:{backgroundColor:`var(--nexus-line-hex, #ffffff)`}}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Line Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Transparent borders & dividers`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDataSaverModal&&window.__NEXUS_HUB__.openDataSaverModal()},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-emerald-300`,children:`KB`}),(0,$.jsx)(`span`,{children:`Flexible Data Saver`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Flexible`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.requestSetAsMainOpener&&window.__NEXUS_HUB__.requestSetAsMainOpener(Nt)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-zinc-300`,children:`DEF`}),(0,$.jsx)(`span`,{children:`Main File Opener (PDF · Songs · Video)`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Default`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Ct&&Ct(bt===`auto`?`pc`:bt===`pc`?`android`:`auto`)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-zinc-300`,children:`UI`}),(0,$.jsx)(`span`,{children:`Screen Layout Mode`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:bt===`pc`?`PC`:bt===`android`?`Android`:`Auto`})]}),!F&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),T(`wallpapers`)},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsx)(tn,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`4K / GIF Wallpapers`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),b()},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Ke,{className:`h-4 w-4 shrink-0 text-emerald-400`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Storage & Permissions`}),(0,$.jsx)(`span`,{className:`block font-mono text-[10px] uppercase tracking-wider text-amber-300/90`,children:`THE RECONING OF ALL THINGS`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:_?`Live`:`Setup`})]}),e.length>0&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{sr(!1),lt()},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 text-left text-sm text-zinc-100 hover:bg-amber-500/20`,children:(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Dt,{className:`h-4 w-4 shrink-0 text-amber-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-amber-100`,children:`Rescan Songs, Tags, Folders & Names`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-amber-200/75`,children:`Scan phone storage & update changed tags, folder positions & filenames`})]})]})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),mt()},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[pt?(0,$.jsx)(dt,{className:`h-4 w-4 shrink-0 text-amber-300`}):(0,$.jsx)(Lt,{className:`h-4 w-4 shrink-0 text-amber-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Gesture Lock & Folder Vault`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Protect PDF reader, sensitive folders & export HTML`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-amber-300`,children:pt?`On`:`Off`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),vt()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-cyan-500/35 bg-cyan-950/25 px-3.5 text-left text-sm text-zinc-100 hover:bg-cyan-950/40`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(ze,{className:`h-4 w-4 shrink-0 text-cyan-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-white`,children:`Download Offline HTML`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-cyan-200/80`,children:`Save self-contained nexus-1.html to your device`})]})]}),(0,$.jsx)(Me,{className:`h-4 w-4 shrink-0 text-cyan-300`})]})',
    'aa&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),De(aa)},className:`nexus-ps-card nexus-ps-gold flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsx)(St,{className:`nexus-ps-ic-c1hi h-4 w-4 text-amber-400`}),(0,$.jsx)(`span`,{children:`Modify Audio Artwork & Tags`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;sr(!1),li.current=void 0,(e=ci.current)==null||e.click()},className:`nexus-ps-card nexus-ps-gold nexus-ps-gold-soft flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsx)(Zt,{className:`nexus-ps-ic-c1hi h-4 w-4 text-amber-400`}),(0,$.jsx)(`span`,{children:`Upload Music Folder`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLetterColorModal&&window.__NEXUS_HUB__.openLetterColorModal()},className:`nexus-ps-card nexus-ps-slate flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{"data-nexus-letter-keep":`true`,className:`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold leading-none`,style:{borderColor:`var(--nexus-text-hex, #ffffff)`,color:`var(--nexus-text-hex, #ffffff)`},children:`A`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Letter Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`App text & font color`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLineColorModal&&window.__NEXUS_HUB__.openLineColorModal()},className:`nexus-ps-card nexus-ps-slate flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`h-5 w-5 shrink-0 rounded-full border border-white/40`,style:{backgroundColor:`var(--nexus-line-hex, #ffffff)`}}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Line Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Transparent borders & dividers`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDataSaverModal&&window.__NEXUS_HUB__.openDataSaverModal()},className:`nexus-ps-card nexus-ps-cyan flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`nexus-ps-ic-c2 font-mono text-[10px] font-bold text-emerald-300`,children:`KB`}),(0,$.jsx)(`span`,{children:`Flexible Data Saver`})]}),(0,$.jsx)(`span`,{className:`nexus-ps-txt-c2 font-mono text-[11px] text-zinc-400`,children:`Flexible`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.requestSetAsMainOpener&&window.__NEXUS_HUB__.requestSetAsMainOpener(Nt)},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-zinc-300`,children:`DEF`}),(0,$.jsx)(`span`,{children:`Main File Opener (PDF · Songs · Video)`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Default`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Ct&&Ct(bt===`auto`?`pc`:bt===`pc`?`android`:`auto`)},className:`nexus-ps-card nexus-ps-gold nexus-ps-gold-soft flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`nexus-ps-ic-c1 font-mono text-[10px] font-bold text-zinc-300`,children:`UI`}),(0,$.jsx)(`span`,{children:`Screen Layout Mode`})]}),(0,$.jsx)(`span`,{className:`nexus-ps-txt-c1 font-mono text-[11px] text-zinc-400`,children:bt===`pc`?`PC`:bt===`android`?`Android`:`Auto`})]}),!F&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),T(`wallpapers`)},className:`nexus-ps-card nexus-ps-cyan flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsx)(tn,{className:`nexus-ps-ic-c2 h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`4K / GIF Wallpapers`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),b()},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Ke,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-emerald-400`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Storage & Permissions`}),(0,$.jsx)(`span`,{className:`nexus-ps-txt-c1 block font-mono text-[10px] uppercase tracking-wider text-amber-300/90`,children:`THE RECONING OF ALL THINGS`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:_?`Live`:`Setup`})]}),e.length>0&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{sr(!1),lt()},className:`nexus-ps-card nexus-ps-gold nexus-ps-gold-hazard flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-amber-500/20 transition-all`,children:(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Dt,{className:`nexus-ps-ic-c1 h-4 w-4 shrink-0 text-amber-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-amber-100`,children:`Rescan Songs, Tags, Folders & Names`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-amber-200/75`,children:`Scan phone storage & update changed tags, folder positions & filenames`})]})]})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),mt()},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-left text-sm text-zinc-100 hover:bg-zinc-900 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[pt?(0,$.jsx)(dt,{className:`nexus-ps-ic-c1 h-4 w-4 shrink-0 text-amber-300`}):(0,$.jsx)(Lt,{className:`nexus-ps-ic-c1 h-4 w-4 shrink-0 text-amber-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Gesture Lock & Folder Vault`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Protect PDF reader, sensitive folders & export HTML`})]})]}),(0,$.jsx)(`span`,{className:`nexus-ps-txt-c1 font-mono text-[11px] text-amber-300`,children:pt?`On`:`Off`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),vt()},className:`nexus-ps-card nexus-ps-cyan flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-cyan-500/35 bg-cyan-950/25 px-3.5 text-left text-sm text-zinc-100 hover:bg-cyan-950/40 transition-all`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(ze,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-cyan-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-white`,children:`Download Offline HTML`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-cyan-200/80`,children:`Save self-contained nexus-1.html to your device`})]})]}),(0,$.jsx)(Me,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-cyan-300`})]})'
  );

  html = html.slice(0, psStartIdx) + ps + html.slice(psEndIdx + psEndMarker.length);

  // Inject synchronous pre-paint DIY Theme boot script + Attribute-scoped CSS variables stylesheet into <head>
  const diyBootScript =
    '<script id="__nexus-diy-theme-boot__">' +
    '(function(){try{' +
    'var d=document.documentElement,raw=localStorage.getItem("nexus_diy_theme_v1"),c=raw?JSON.parse(raw):null;' +
    'var m=c&&(c.mode==="cyber"||c.mode==="diy"||c.mode==="default")?c.mode:"default";' +
    'var preset=(c&&typeof c.presetId==="string"&&c.presetId)?c.presetId:m;' +
    'var logo=(c&&c.logoStyle==="cyber")?"cyber":"orig";' +
    'var bg=(c&&(c.backdropStyle==="oled"||c.backdropStyle==="oled-hc"||c.backdropStyle==="grid"||c.backdropStyle==="obsidian"||c.backdropStyle==="parchment"||c.backdropStyle==="filigree"))?c.backdropStyle:"dark";' +
    'var skin=(c&&(c.skinStyle==="parchment"||c.skinStyle==="filigree"))?c.skinStyle:(bg==="parchment"?"parchment":bg==="filigree"?"filigree":"none");' +
    'var rows=!!(c&&c.hudRows),tabs=!!(c&&c.hudTabs),con=!!(c&&c.hudConsole),ps=!!(c&&c.hudSettings);' +
    'var hud=(m!=="default"||rows||tabs||con||ps||logo==="cyber"||bg==="grid")?"on":"off";' +
    'var hx=function(s,fb){s=String(s||"").trim();return /^#[0-9a-fA-F]{6}$/.test(s)?s.toLowerCase():fb;};' +
    'var rgb=function(h){var k=h.slice(1);return[parseInt(k.slice(0,2),16)||0,parseInt(k.slice(2,4),16)||0,parseInt(k.slice(4,6),16)||0];};' +
    'var mix=function(a,b,t){var A=rgb(a),B=rgb(b),r=Math.round(A[0]*(1-t)+B[0]*t),g=Math.round(A[1]*(1-t)+B[1]*t),bl=Math.round(A[2]*(1-t)+B[2]*t);return"#"+((1<<24)+(r<<16)+(g<<8)+bl).toString(16).slice(1);};' +
    'var c1=hx(c&&c.primaryHex,"#f97316"),c2=hx(c&&c.secondaryHex,"#a1a1aa"),c3=hx(c&&c.tertiaryHex,"#fb7185");' +
    'var isPureDef=(m==="default"&&skin==="none"&&bg==="dark"&&c1==="#f97316");' +
    'var hasAcc=!isPureDef,oled=(bg==="oled"||bg==="oled-hc"),oledHc=(bg==="oled-hc"),pa=(bg==="parchment"),fi=(bg==="filigree");' +
    'd.setAttribute("data-nx-theme",m);d.setAttribute("data-nx-preset",preset);d.setAttribute("data-nx-skin",skin);d.setAttribute("data-nx-hud",hud);' +
    'd.setAttribute("data-nx-accent",hasAcc?"custom":"default");d.setAttribute("data-nx-contrast",oledHc?"high":"normal");' +
    'd.setAttribute("data-nx-logo",logo);d.setAttribute("data-nx-bg",bg);' +
    'd.setAttribute("data-nx-rows",rows?"on":"off");d.setAttribute("data-nx-tabs",tabs?"on":"off");' +
    'd.setAttribute("data-nx-console",con?"on":"off");d.setAttribute("data-nx-ps",ps?"on":"off");' +
    'var gl=(c&&typeof c.glowStrength==="number"&&isFinite(c.glowStrength))?Math.max(0,Math.min(1.4,c.glowStrength)):0.7;' +
    'var r1=rgb(c1),r2=rgb(c2),r3=rgb(c3),c1hi=c1==="#ffffff"?"#ffffff":mix(c1,"#ffffff",0.28),c1dp=mix(c1,"#000000",0.22),c2hi=c2==="#ffffff"?"#ffffff":mix(c2,"#ffffff",0.36);' +
    'var lin=function(v){v=v/255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};' +
    'var lum=0.2126*lin(r1[0])+0.7152*lin(r1[1])+0.0722*lin(r1[2]),conTxt=lum>0.19?"#09090b":"#ffffff";' +
    'var S=d.style;' +
    'S.setProperty("--nx-c1",c1);S.setProperty("--nx-c1-hi",c1hi);S.setProperty("--nx-c1-deep",c1dp);S.setProperty("--nx-c1-rgb",r1.join(", "));' +
    'S.setProperty("--nx-c2",c2);S.setProperty("--nx-c2-hi",c2hi);S.setProperty("--nx-c2-rgb",r2.join(", "));' +
    'S.setProperty("--nx-c3",c3);S.setProperty("--nx-c3-rgb",r3.join(", "));S.setProperty("--nx-glow",String(gl));S.setProperty("--nx-c1-contrast",conTxt);' +
    'S.setProperty("--nx-nav-active",hasAcc?c1hi:"#5ea3ff");S.setProperty("--nx-vol-accent",hasAcc?c1:"#8b5cf6");' +
    'S.setProperty("--nx-np-play-bg",hasAcc?c1:"var(--nx-ow-pill)");S.setProperty("--nx-np-play-border",hasAcc?c1hi:"var(--nx-ow-border)");S.setProperty("--nx-np-play-fg",hasAcc?conTxt:"var(--nx-ow-text)");' +
    'if(oled){S.backgroundColor="#000000";}else if(pa){S.backgroundColor="#140e09";}else if(fi){S.backgroundColor="#0c0906";}' +
    'if(isPureDef){' +
    'S.setProperty("--nx-ow-bg","#16161b");S.setProperty("--nx-ow-bg2","#0d0d11");S.setProperty("--nx-ow-mini","#23232b");' +
    'S.setProperty("--nx-ow-text","#ffffff");S.setProperty("--nx-ow-muted","rgba(255, 255, 255, 0.72)");S.setProperty("--nx-ow-border","rgba(255, 255, 255, 0.14)");' +
    'S.setProperty("--nx-ow-track-bg","rgba(255, 255, 255, 0.2)");S.setProperty("--nx-ow-track-fill","#ffffff");S.setProperty("--nx-ow-pill","rgba(255, 255, 255, 0.12)");' +
    'S.setProperty("--nx-kw-hdr","#121216");S.setProperty("--nx-kw-nav","rgba(9, 9, 11, 0.95)");S.setProperty("--nx-kw-accent","#f97316");S.setProperty("--nx-kw-accent-hi","#fb923c");' +
    'S.setProperty("--nx-kw-grad-from","#f97316");S.setProperty("--nx-kw-grad-to","#f59e0b");S.setProperty("--nx-kw-contrast","#09090b");' +
    'S.setProperty("--nx-kw-soft","rgba(245, 158, 11, 0.15)");S.setProperty("--nx-kw-row","rgba(245, 158, 11, 0.16)");S.setProperty("--nx-kw-border","rgba(245, 158, 11, 0.42)");' +
    '}else if(oled){' +
    'S.setProperty("--nx-ow-bg","#000000");S.setProperty("--nx-ow-bg2","#000000");S.setProperty("--nx-ow-mini","#000000");' +
    'S.setProperty("--nx-ow-text","#ffffff");S.setProperty("--nx-ow-muted",oledHc?"#f4f4f5":"rgba(228, 228, 231, 0.88)");S.setProperty("--nx-ow-border",oledHc?"rgba(255, 255, 255, 0.42)":"rgba(255, 255, 255, 0.2)");' +
    'S.setProperty("--nx-ow-track-bg",oledHc?"rgba(255, 255, 255, 0.34)":"rgba(255, 255, 255, 0.24)");S.setProperty("--nx-ow-track-fill",c1);S.setProperty("--nx-ow-pill",oledHc?"rgba(255, 255, 255, 0.14)":"rgba(255, 255, 255, 0.1)");' +
    'S.setProperty("--nx-kw-hdr","#000000");S.setProperty("--nx-kw-nav","#000000");S.setProperty("--nx-kw-accent",c1);S.setProperty("--nx-kw-accent-hi",c1hi);' +
    'S.setProperty("--nx-kw-grad-from",c1hi);S.setProperty("--nx-kw-grad-to",c1);S.setProperty("--nx-kw-contrast",conTxt);' +
    'S.setProperty("--nx-kw-soft","rgba("+r1.join(", ")+", "+(oledHc?"0.22":"0.18")+")");S.setProperty("--nx-kw-row","rgba("+r1.join(", ")+", "+(oledHc?"0.2":"0.16")+")");S.setProperty("--nx-kw-border","rgba("+r1.join(", ")+", "+(oledHc?"0.94":"0.72")+")");' +
    '}else if(pa||fi){' +
    'S.setProperty("--nx-ow-bg",pa?"#18110b":"#0f0b08");S.setProperty("--nx-ow-bg2",pa?"#110c07":"#090705");S.setProperty("--nx-ow-mini",pa?"rgba(29, 20, 13, 0.96)":"rgba(18, 13, 9, 0.97)");' +
    'S.setProperty("--nx-ow-text",pa?"#f5e8cc":"#f2e3c4");S.setProperty("--nx-ow-muted",pa?"rgba(229, 206, 162, 0.78)":"rgba(218, 192, 146, 0.76)");S.setProperty("--nx-ow-border","rgba("+r1.join(", ")+", "+(pa?"0.52":"0.48")+")");' +
    'S.setProperty("--nx-ow-track-bg","rgba("+r1.join(", ")+", 0.22)");S.setProperty("--nx-ow-track-fill",c1);S.setProperty("--nx-ow-pill",pa?"rgba(231, 207, 158, 0.16)":"rgba("+r1.join(", ")+", 0.14)");' +
    'S.setProperty("--nx-kw-hdr",pa?"#1a120c":"#100c08");S.setProperty("--nx-kw-nav",pa?"rgba(20, 14, 9, 0.98)":"rgba(12, 9, 6, 0.98)");' +
    'S.setProperty("--nx-kw-accent",c1);S.setProperty("--nx-kw-accent-hi",c1hi);S.setProperty("--nx-kw-grad-from",pa?"#f3e3bd":c1hi);S.setProperty("--nx-kw-grad-to",pa?"#c8a05d":c1dp);S.setProperty("--nx-kw-contrast",pa?"#23160a":conTxt);' +
    'S.setProperty("--nx-kw-soft","rgba("+r1.join(", ")+", 0.16)");S.setProperty("--nx-kw-row","rgba("+r1.join(", ")+", 0.14)");S.setProperty("--nx-kw-border","rgba("+r1.join(", ")+", 0.65)");' +
    '}else{' +
    'var ob=bg==="obsidian",dk=bg==="dark";' +
    'S.setProperty("--nx-ow-bg",ob?"#050508":dk?"#141419":"#060f17");S.setProperty("--nx-ow-bg2",ob?"#030305":dk?"#0d0d11":"#04090f");' +
    'S.setProperty("--nx-ow-mini",ob?"rgba(9, 9, 14, 0.96)":dk?"#1e1e26":"rgba(6, 17, 27, 0.96)");S.setProperty("--nx-ow-text","#f8fafc");S.setProperty("--nx-ow-muted","rgba(203, 213, 225, 0.88)");' +
    'S.setProperty("--nx-ow-border",dk?"rgba(255, 255, 255, 0.16)":"rgba("+r2.join(", ")+", 0.38)");S.setProperty("--nx-ow-track-bg",dk?"rgba(255, 255, 255, 0.22)":"rgba("+r2.join(", ")+", 0.22)");S.setProperty("--nx-ow-track-fill",c1);S.setProperty("--nx-ow-pill","rgba("+r2.join(", ")+", 0.14)");' +
    'S.setProperty("--nx-kw-hdr",ob?"rgba(5, 5, 8, 0.96)":dk?"#121216":"rgba(6, 16, 26, 0.96)");S.setProperty("--nx-kw-nav",ob?"rgba(4, 4, 7, 0.98)":dk?"rgba(9, 9, 11, 0.96)":"rgba(4, 11, 18, 0.98)");' +
    'S.setProperty("--nx-kw-accent",c1);S.setProperty("--nx-kw-accent-hi",c1hi);S.setProperty("--nx-kw-grad-from",c1hi);S.setProperty("--nx-kw-grad-to",c1dp);S.setProperty("--nx-kw-contrast",conTxt);' +
    'S.setProperty("--nx-kw-soft","rgba("+r1.join(", ")+", 0.18)");S.setProperty("--nx-kw-row","rgba("+r1.join(", ")+", 0.18)");S.setProperty("--nx-kw-border","rgba("+r1.join(", ")+", 0.72)");' +
    '}' +
    '}catch(_){' +
    'var d2=document.documentElement;' +
    'd2.setAttribute("data-nx-theme","default");d2.setAttribute("data-nx-preset","default");d2.setAttribute("data-nx-skin","none");d2.setAttribute("data-nx-hud","off");' +
    'd2.setAttribute("data-nx-accent","default");d2.setAttribute("data-nx-contrast","normal");' +
    'd2.setAttribute("data-nx-logo","orig");d2.setAttribute("data-nx-bg","dark");d2.setAttribute("data-nx-rows","off");' +
    'd2.setAttribute("data-nx-tabs","off");d2.setAttribute("data-nx-console","off");d2.setAttribute("data-nx-ps","off");' +
    '}})();' +
    '</script>';

  const cyberCss =
    diyBootScript +
    '<style id="__nexus-cyber-hud-style__">' +
    ':root{--nx-c1:#f97316;--nx-c1-hi:#fb923c;--nx-c1-deep:#d97706;--nx-c1-rgb:249,115,22;--nx-c1-contrast:#09090b;--nx-c2:#a1a1aa;--nx-c2-hi:#e4e4e7;--nx-c2-rgb:161,161,170;--nx-c3:#fb7185;--nx-c3-rgb:251,113,133;--nx-glow:0.7;--nx-nav-active:#5ea3ff;--nx-vol-accent:#8b5cf6;}' +
    // Part visibility toggles (Original Default hides HUD SVG overlays cleanly)
    'html[data-nx-logo="orig"] .nexus-hud-logo,html:not([data-nx-logo]) .nexus-hud-logo{display:none!important;}' +
    'html[data-nx-logo="cyber"] .nexus-orig-logo{display:none!important;}' +
    'html[data-nx-tabs="off"] .nexus-hud-pcb-svg,html:not([data-nx-tabs]) .nexus-hud-pcb-svg,' +
    'html[data-nx-tabs="off"] .nexus-hud-reticle-svg,html:not([data-nx-tabs]) .nexus-hud-reticle-svg,' +
    'html[data-nx-tabs="off"] .nexus-hud-tab-cap-l,html:not([data-nx-tabs]) .nexus-hud-tab-cap-l,' +
    'html[data-nx-tabs="off"] .nexus-hud-tab-cap-r,html:not([data-nx-tabs]) .nexus-hud-tab-cap-r,' +
    'html[data-nx-tabs="off"] .nexus-hud-tab-edge-t,html:not([data-nx-tabs]) .nexus-hud-tab-edge-t,' +
    'html[data-nx-tabs="off"] .nexus-hud-tab-edge-b,html:not([data-nx-tabs]) .nexus-hud-tab-edge-b,' +
    'html[data-nx-tabs="off"] .nexus-hud-tab-chev,html:not([data-nx-tabs]) .nexus-hud-tab-chev{display:none!important;}' +
    'html[data-nx-tabs="on"] .nexus-orig-tab-slider{display:none!important;}' +
    'html[data-nx-rows="off"] .nexus-hud-row-scan,html:not([data-nx-rows]) .nexus-hud-row-scan,' +
    'html[data-nx-rows="off"] .nexus-hud-art-svg,html:not([data-nx-rows]) .nexus-hud-art-svg{display:none!important;}' +
    'html[data-nx-console="off"] .nexus-hud-mini-bg,html:not([data-nx-console]) .nexus-hud-mini-bg,' +
    'html[data-nx-console="off"] .nexus-hud-mini-rcap,html:not([data-nx-console]) .nexus-hud-mini-rcap,' +
    'html[data-nx-console="off"] .nexus-hud-mini-rail-t,html:not([data-nx-console]) .nexus-hud-mini-rail-t,' +
    'html[data-nx-console="off"] .nexus-hud-mini-rail-b,html:not([data-nx-console]) .nexus-hud-mini-rail-b,' +
    'html[data-nx-console="off"] .nexus-hud-mini-art-svg,html:not([data-nx-console]) .nexus-hud-mini-art-svg,' +
    'html[data-nx-console="off"] .nexus-hud-mini-album,html:not([data-nx-console]) .nexus-hud-mini-album,' +
    'html[data-nx-console="off"] .nexus-hud-play-core,html:not([data-nx-console]) .nexus-hud-play-core,' +
    'html[data-nx-console="off"] .nexus-hud-play-svg,html:not([data-nx-console]) .nexus-hud-play-svg,' +
    'html[data-nx-console="off"] .nexus-hud-bnav-svg,html:not([data-nx-console]) .nexus-hud-bnav-svg,' +
    'html[data-nx-console="off"] .nexus-hud-seek-wrap,html:not([data-nx-console]) .nexus-hud-seek-wrap,' +
    'html[data-nx-console="off"] .nexus-hud-bracket-svg,html:not([data-nx-console]) .nexus-hud-bracket-svg,' +
    'html[data-nx-console="off"] .nexus-hud-fs-frame,html:not([data-nx-console]) .nexus-hud-fs-frame,' +
    'html[data-nx-console="off"] .nexus-hud-fs-play-core,html:not([data-nx-console]) .nexus-hud-fs-play-core,' +
    'html[data-nx-console="off"] .nexus-hud-fs-play-svg,html:not([data-nx-console]) .nexus-hud-fs-play-svg,' +
    'html[data-nx-console="off"] .nexus-hud-np-top-frame,html:not([data-nx-console]) .nexus-hud-np-top-frame,' +
    'html[data-nx-console="off"] .nexus-hud-np-bot-frame,html:not([data-nx-console]) .nexus-hud-np-bot-frame,' +
    'html[data-nx-console="off"] .nexus-hud-np-art-svg,html:not([data-nx-console]) .nexus-hud-np-art-svg,' +
    'html[data-nx-console="off"] .nexus-hud-np-play-core,html:not([data-nx-console]) .nexus-hud-np-play-core,' +
    'html[data-nx-console="off"] .nexus-hud-np-play-svg,html:not([data-nx-console]) .nexus-hud-np-play-svg{display:none!important;}' +
    'html[data-nx-console="on"] .nexus-orig-seek-wrap,html[data-nx-console="on"] .nexus-orig-np-pill{display:none!important;}' +
    'html[data-nx-ps="off"] .nexus-ps-top-ticks,html:not([data-nx-ps]) .nexus-ps-top-ticks,' +
    'html[data-nx-ps="off"] .nexus-ps-header-badge-svg,html:not([data-nx-ps]) .nexus-ps-header-badge-svg{display:none!important;}' +

    // Original clean defaults for dual components
    '.nexus-hud-eq-1,.nexus-hud-eq-1-idle{background-color:var(--nx-eq-1,#f97316);}' +
    '.nexus-hud-eq-2,.nexus-hud-eq-2-idle{background-color:var(--nx-eq-2,#fb923c);}' +
    '.nexus-hud-eq-3,.nexus-hud-eq-3-idle{background-color:var(--nx-eq-3,#fbbf24);}' +
    'html[data-nx-tabs="off"] .nexus-hud-tab,html:not([data-nx-tabs]) .nexus-hud-tab{display:inline-flex;align-items:center;flex-shrink:0;}' +
    'html[data-nx-tabs="off"] .nexus-hud-tab-inner,html:not([data-nx-tabs]) .nexus-hud-tab-inner{height:2rem;padding:0 0.875rem;border-radius:9999px;font-size:0.875rem;line-height:1.25rem;white-space:nowrap;}' +
    'html[data-nx-theme="default"][data-nx-accent="default"] .nexus-ps-diy-def{border-color:rgba(245,158,11,0.65)!important;background:rgba(245,158,11,0.16)!important;color:#fde68a!important;}' +
    'html[data-nx-bg="oled-hc"]:not([data-nx-ps="on"]) .nexus-ps-diy-oled,html[data-nx-preset="oled-pure"]:not([data-nx-ps="on"]) .nexus-ps-diy-oled{border-color:var(--nx-c1,#ffffff)!important;background:var(--nx-c1,#ffffff)!important;color:var(--nx-c1-contrast,#09090b)!important;}' +
    'html[data-nx-preset="cyber"] .nexus-ps-diy-cyber{border-color:rgba(var(--nx-c1-rgb,255,230,0),0.78)!important;background:rgba(var(--nx-c1-rgb,255,230,0),0.18)!important;color:var(--nx-c1-hi,#fff9a6)!important;}' +

    // Backdrop styles (dark / oled / oled-hc / grid / obsidian)
    'html[data-nx-bg="grid"] .nexus-hud-shell,html[data-nx-bg="grid"] .nexus-hud-canvas{background-color:#050a0f;background-image:radial-gradient(120% 55% at 8% -5%,rgba(var(--nx-c2-rgb,34,211,238),0.16),transparent 52%),radial-gradient(95% 45% at 96% 6%,rgba(var(--nx-c1-rgb,255,230,0),0.09),transparent 48%),radial-gradient(90% 45% at 50% 100%,rgba(var(--nx-c2-rgb,34,211,238),0.1),transparent 55%),linear-gradient(rgba(var(--nx-c2-rgb,34,211,238),0.032) 1px,transparent 1px),linear-gradient(90deg,rgba(var(--nx-c2-rgb,34,211,238),0.032) 1px,transparent 1px);background-size:100% 100%,100% 100%,100% 100%,28px 28px,28px 28px;}' +
    'html[data-nx-bg="obsidian"] .nexus-hud-shell,html[data-nx-bg="obsidian"] .nexus-hud-canvas{background-color:#040406;background-image:radial-gradient(110% 45% at 50% 0%,rgba(var(--nx-c2-rgb,34,211,238),0.07),transparent 55%);}' +
    'html[data-nx-bg="oled"],html[data-nx-bg="oled"] body,html[data-nx-bg="oled-hc"],html[data-nx-bg="oled-hc"] body{background:#000000!important;}' +
    'html[data-nx-bg="oled"] .nexus-hud-shell,html[data-nx-bg="oled"] .nexus-hud-canvas,html[data-nx-bg="oled"] .nexus-hud-header,html[data-nx-bg="oled"] .nexus-hud-sidebar,html[data-nx-bg="oled"] .nexus-hud-bottom-nav,html[data-nx-bg="oled"] .nexus-hud-desk-mini,html[data-nx-bg="oled"] .nexus-hud-np-sheet,html[data-nx-bg="oled"] .nexus-hud-fs-root,html[data-nx-bg="oled"] .nexus-ps-dialog,html[data-nx-bg="oled-hc"] .nexus-hud-shell,html[data-nx-bg="oled-hc"] .nexus-hud-canvas,html[data-nx-bg="oled-hc"] .nexus-hud-header,html[data-nx-bg="oled-hc"] .nexus-hud-sidebar,html[data-nx-bg="oled-hc"] .nexus-hud-bottom-nav,html[data-nx-bg="oled-hc"] .nexus-hud-desk-mini,html[data-nx-bg="oled-hc"] .nexus-hud-np-sheet,html[data-nx-bg="oled-hc"] .nexus-hud-fs-root,html[data-nx-bg="oled-hc"] .nexus-ps-dialog{background:#000000!important;background-image:none!important;}' +
    'html[data-nx-bg="oled"] .bg-\\[\\#09090b\\],html[data-nx-bg="oled"] .bg-\\[\\#0b0b0e\\],html[data-nx-bg="oled"] .bg-\\[\\#121216\\],html[data-nx-bg="oled"] .bg-\\[\\#141418\\],html[data-nx-bg="oled"] .bg-black\\/75,html[data-nx-bg="oled"] .bg-zinc-950,html[data-nx-bg="oled"] .bg-zinc-950\\/40,html[data-nx-bg="oled"] .bg-zinc-950\\/65,html[data-nx-bg="oled"] .bg-zinc-950\\/60,html[data-nx-bg="oled"] .bg-zinc-950\\/50,html[data-nx-bg="oled"] .bg-zinc-950\\/80,html[data-nx-bg="oled"] .bg-zinc-950\\/90,html[data-nx-bg="oled"] .bg-zinc-900,html[data-nx-bg="oled"] .bg-zinc-900\\/50,html[data-nx-bg="oled"] .bg-zinc-900\\/60,html[data-nx-bg="oled"] .bg-zinc-900\\/80,html[data-nx-bg="oled"] .bg-zinc-900\\/90,html[data-nx-bg="oled-hc"] .bg-\\[\\#09090b\\],html[data-nx-bg="oled-hc"] .bg-\\[\\#0b0b0e\\],html[data-nx-bg="oled-hc"] .bg-\\[\\#121216\\],html[data-nx-bg="oled-hc"] .bg-\\[\\#141418\\],html[data-nx-bg="oled-hc"] .bg-black\\/75,html[data-nx-bg="oled-hc"] .bg-zinc-950,html[data-nx-bg="oled-hc"] .bg-zinc-950\\/40,html[data-nx-bg="oled-hc"] .bg-zinc-950\\/65,html[data-nx-bg="oled-hc"] .bg-zinc-950\\/60,html[data-nx-bg="oled-hc"] .bg-zinc-950\\/50,html[data-nx-bg="oled-hc"] .bg-zinc-950\\/80,html[data-nx-bg="oled-hc"] .bg-zinc-950\\/90,html[data-nx-bg="oled-hc"] .bg-zinc-900,html[data-nx-bg="oled-hc"] .bg-zinc-900\\/50,html[data-nx-bg="oled-hc"] .bg-zinc-900\\/60,html[data-nx-bg="oled-hc"] .bg-zinc-900\\/80,html[data-nx-bg="oled-hc"] .bg-zinc-900\\/90{background-color:#000000!important;}' +
    'html[data-nx-bg="oled"] .nexus-ps-card,html[data-nx-bg="oled-hc"] .nexus-ps-card{background-color:#000000!important;}' +
    'html[data-nx-bg="oled"][data-nx-ps="on"] .nexus-ps-card::after,html[data-nx-bg="oled-hc"][data-nx-ps="on"] .nexus-ps-card::after,html[data-nx-bg="oled"][data-nx-ps="on"] .nexus-ps-tile::after,html[data-nx-bg="oled-hc"][data-nx-ps="on"] .nexus-ps-tile::after{background:#000000!important;}' +
    'html[data-nx-bg="oled-hc"][data-nx-ps="on"] .nexus-ps-card{--ps-edge:rgba(255,255,255,0.42);--ps-corner:var(--nx-c1,#ffffff);}' +
    'html[data-nx-bg="oled-hc"][data-nx-ps="on"] .nexus-ps-tile{--ps-edge:rgba(255,255,255,0.45);--ps-corner:var(--nx-c1,#ffffff);}' +
    'html[data-nx-bg="oled-hc"] .nexus-hud-header,html[data-nx-bg="oled-hc"] .nexus-hud-bottom-nav,html[data-nx-bg="oled-hc"] .nexus-hud-sidebar,html[data-nx-bg="oled-hc"] .nexus-ps-dialog,html[data-nx-bg="oled-hc"] .nexus-ps-card,html[data-nx-bg="oled-hc"] .nexus-ps-tile,html[data-nx-bg="oled-hc"] .border-zinc-800,html[data-nx-bg="oled-hc"] .border-zinc-800\\/70,html[data-nx-bg="oled-hc"] .border-zinc-800\\/80,html[data-nx-bg="oled-hc"] .border-white\\/10,html[data-nx-bg="oled-hc"] .border-white\\/15{border-color:var(--nexus-line-strong,rgba(255,255,255,0.36))!important;}' +
    'html[data-nx-bg="oled-hc"] .nexus-hud-row{border-bottom:1px solid var(--nexus-line-mid,rgba(255,255,255,0.22));}' +
    'html[data-nx-bg="oled-hc"] .nexus-ps-switch:not(.nexus-ps-switch-on){background:#141418!important;border:1.5px solid rgba(255,255,255,0.5)!important;}' +
    'html[data-nx-bg="oled-hc"] .text-zinc-400:not([data-nexus-letter-keep]),html[data-nx-bg="oled-hc"] .text-zinc-500:not([data-nexus-letter-keep]),html[data-nx-bg="oled-hc"] .text-zinc-600:not([data-nexus-letter-keep]){color:#e4e4e7!important;}' +
    'html[data-nx-bg="oled-hc"] .text-zinc-200:not([data-nexus-letter-keep]),html[data-nx-bg="oled-hc"] .text-zinc-300:not([data-nexus-letter-keep]){color:#ffffff!important;}' +

    // Unified Customizable Accent Colors across clean, OLED & DIY themes
    'html[data-nx-accent="custom"] .nexus-hud-nav-btn[data-active="true"]{color:var(--nx-nav-active,#fb923c)!important;}' +
    'html[data-nx-accent="custom"] .nexus-hud-sidebar button.bg-violet-600\\/20{background-color:rgba(var(--nx-c1-rgb,249,115,22),0.18)!important;color:#ffffff!important;box-shadow:inset 0 0 0 1px rgba(var(--nx-c1-rgb,249,115,22),0.48);}' +
    'html[data-nx-accent="custom"] .nexus-hud-sidebar .text-violet-400{color:var(--nx-c1-hi,#fb923c)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-switch-on{background-color:var(--nx-c1,#f97316)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-tile[data-active="true"],html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-tile-purple{border-color:var(--nx-c1,#f97316)!important;background-color:rgba(var(--nx-c1-rgb,249,115,22),0.18)!important;color:var(--nx-c1-hi,#fb923c)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-ic-c1,html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-ic-c1hi,html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-ic-c2,html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-txt-c1,html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-ps-txt-c2{color:var(--nx-c1-hi,#fb923c)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-hud-vol-wrap .steady-drag>div:first-child>div{background-color:var(--nx-c1,#f97316)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-hud-vol-wrap .steady-drag>div:last-child{background-color:var(--nx-c1,#f97316)!important;border-color:var(--nx-c1-hi,#ffffff)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-ps="on"]) .nexus-hud-range{accent-color:var(--nx-c1,#f97316);}' +
    'html[data-nx-accent="custom"]:not([data-nx-console="on"]) .nexus-hud-np-play{background-color:var(--nx-np-play-bg)!important;border-color:var(--nx-np-play-border)!important;color:var(--nx-np-play-fg)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-console="on"]) .nexus-hud-np-c2btn[data-hud-active="true"]{color:var(--nx-c1-hi,#fb923c)!important;}' +
    'html[data-nx-accent="custom"] .nexus-hud-sort-wrap button{border-color:rgba(var(--nx-c1-rgb,249,115,22),0.55);}' +
    'html[data-nx-bg="oled-hc"][data-nx-accent="custom"] .nexus-hud-tab-inner[data-active="true"],html[data-nx-accent="custom"][data-nx-tabs="off"] .nexus-hud-tab-inner[data-active="true"]{color:var(--nx-c1-contrast,#09090b)!important;}' +
    'html[data-nx-accent="custom"] .nexus-hud-header h1,html[data-nx-logo="orig"][data-nx-accent="custom"] .nexus-orig-logo{text-shadow:0 0 18px rgba(var(--nx-c1-rgb,249,115,22),0.22);}' +

    // Logo styles (when logoStyle="cyber")
    'html[data-nx-logo="cyber"] .nexus-hud-logo-wrap{padding:0;line-height:0;}' +
    'html[data-nx-logo="cyber"] .nexus-hud-logo-wordmark{display:block;width:120px;height:35px;overflow:visible;filter:drop-shadow(0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c3-rgb,255,42,133),0.38)) drop-shadow(0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.3));}' +
    '@media(min-width:400px){html[data-nx-logo="cyber"] .nexus-hud-logo-wordmark{width:136px;height:39px;}}' +
    '@media(min-width:640px){html[data-nx-logo="cyber"] .nexus-hud-logo-wordmark{width:162px;height:46px;}}' +
    'html[data-nx-logo="cyber"] .nexus-hud-logo-desk{display:inline-flex;align-items:center;line-height:0;}' +
    'html[data-nx-logo="cyber"] .nexus-hud-logo-svg-desk{display:block;width:184px;height:52px;overflow:visible;filter:drop-shadow(0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c3-rgb,255,42,133),0.4)) drop-shadow(0 0 calc(12px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.32));}' +

    // Header PCB, Reticles, Sidebar & SVG Bracket Tabs (when hudTabs="on")
    'html[data-nx-tabs="on"] .nexus-hud-header{background:linear-gradient(180deg,rgba(7,23,36,0.93) 0%,rgba(5,12,20,0.88) 100%);border-bottom:1px solid var(--nexus-line-mid,rgba(var(--nx-c2-rgb,34,211,238),0.34));box-shadow:0 4px 20px rgba(0,0,0,0.48),inset 0 -1px 0 rgba(var(--nx-c1-rgb,255,230,0),0.15);}' +
    'html[data-nx-tabs="on"] .nexus-hud-pcb-svg{position:absolute;inset:0;width:100%;height:100%;opacity:0.35;pointer-events:none;}' +
    'html[data-nx-tabs="on"] .nexus-hud-sidebar{background:linear-gradient(180deg,rgba(6,16,26,0.97) 0%,rgba(4,9,15,0.99) 100%);border-right:1.5px solid rgba(var(--nx-c2-rgb,34,211,238),0.34);}' +
    'html[data-nx-tabs="on"] .nexus-hud-reticle{width:36px;height:36px;border:1px solid rgba(var(--nx-c2-rgb,34,211,238),0.35)!important;background:radial-gradient(circle at 50% 42%,rgba(14,46,64,0.82),rgba(5,14,22,0.95))!important;box-shadow:inset 0 0 10px rgba(var(--nx-c2-rgb,34,211,238),0.16),0 0 calc(12px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.18);transition:transform 140ms cubic-bezier(0.16,1,0.3,1),filter 140ms;}' +
    '@media(min-width:640px){html[data-nx-tabs="on"] .nexus-hud-reticle{width:40px;height:40px;}html[data-nx-tabs="on"] .nexus-hud-reticle-rescan{width:auto;padding:0 12px;}}' +
    'html[data-nx-tabs="on"] .nexus-hud-rescan-label{color:var(--nx-c2-hi,#cffafe);}' +
    'html[data-nx-tabs="on"] .nexus-hud-reticle-pill{height:32px;padding:0 8px;font-size:10.5px;gap:4px;border:1px solid rgba(var(--nx-c2-rgb,34,211,238),0.38)!important;background:radial-gradient(circle at 50% 42%,rgba(14,46,64,0.82),rgba(5,14,22,0.95))!important;box-shadow:inset 0 0 10px rgba(var(--nx-c2-rgb,34,211,238),0.16),0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.16);}' +
    'html[data-nx-tabs="on"] .nexus-hud-reticle-svg{position:absolute;top:-3px;left:-3px;width:calc(100% + 6px);height:calc(100% + 6px);pointer-events:none;}' +
    'html[data-nx-tabs="on"] .nexus-hud-reticle:hover,html[data-nx-tabs="on"] .nexus-hud-reticle-pill:hover{filter:drop-shadow(0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.5));}' +
    'html[data-nx-tabs="on"] .nexus-hud-reticle:active,html[data-nx-tabs="on"] .nexus-hud-reticle-pill:active{transform:scale(0.95);}' +
    'html[data-nx-tabs="on"] .nexus-hud-reticle-active{box-shadow:inset 0 0 12px rgba(var(--nx-c1-rgb,255,230,0),0.28),0 0 calc(16px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.35)!important;color:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab{position:relative;display:inline-flex;align-items:center;justify-content:center;height:40px;padding:3px;flex-shrink:0;white-space:nowrap;filter:drop-shadow(0 0 calc(4px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.22));}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab[data-active="true"]{filter:drop-shadow(0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.42)) drop-shadow(0 0 calc(5px * var(--nx-glow,1)) rgba(var(--nx-c3-rgb,255,42,133),0.45));}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-cap-l{position:absolute;left:0;top:0;width:22px;height:40px;pointer-events:none;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-cap-r{position:absolute;right:0;top:0;width:22px;height:40px;pointer-events:none;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-edge-t{position:absolute;left:21px;right:21px;top:1px;height:1.8px;pointer-events:none;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-edge-b{position:absolute;left:21px;right:21px;bottom:1px;height:1.8px;pointer-events:none;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-inner{position:relative;z-index:10;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;font-size:13px;font-weight:600;color:#f1f5f9;clip-path:polygon(8px 0,calc(100% - 4px) 0,100% 5px,100% calc(100% - 8px),calc(100% - 8px) 100%,4px 100%,0 calc(100% - 5px),0 8px);background:linear-gradient(135deg,rgba(12,30,45,0.95),rgba(7,18,28,0.97));box-shadow:inset 0 0 0 1px rgba(var(--nx-c2-rgb,34,211,238),0.42);}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-inner[data-active="true"]{font-weight:800;color:var(--nx-c1-contrast,#09090b)!important;background:linear-gradient(135deg,var(--nx-c1-hi,#fff59d) 0%,var(--nx-c1,#ffe600) 54%,var(--nx-c1-deep,#f59e0b) 100%)!important;box-shadow:inset 0 0 0 1px rgba(255,255,255,0.45)!important;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-count{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-variant-numeric:tabular-nums;color:#cbd5e1;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-inner[data-active="true"] .nexus-hud-tab-count{color:var(--nx-c1-contrast,#09090b);opacity:0.84;}' +
    'html[data-nx-tabs="on"] .nexus-hud-tab-chev{margin-left:2px;font-size:13px;font-weight:900;line-height:1;color:var(--nx-c1-contrast,#09090b);opacity:0.88;}' +

    // Song / Audiobook Rows & Octagonal Art Frames (when hudRows="on")
    'html[data-nx-rows="on"] .nexus-hud-art-box{position:relative;overflow:visible;filter:drop-shadow(0 0 calc(7px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,56,246,255),0.45));}' +
    'html[data-nx-rows="on"] .nexus-hud-art-box[data-active="true"]{filter:drop-shadow(0 0 calc(11px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.62));}' +
    'html[data-nx-rows="on"] .nexus-hud-art{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;overflow:hidden;border:none!important;border-radius:0!important;background:#06111c!important;clip-path:polygon(18.75% 0%,81.25% 0%,100% 18.75%,100% 81.25%,81.25% 100%,18.75% 100%,0% 81.25%,0% 18.75%);}' +
    'html[data-nx-rows="on"] .nexus-hud-art-svg{position:absolute;top:-5px;left:-5px;right:-5px;bottom:-5px;width:calc(100% + 10px);height:calc(100% + 10px);pointer-events:none;z-index:20;overflow:visible;}' +
    'html[data-nx-rows="on"] .nexus-hud-eq-wrap{position:absolute;inset:0;display:flex;align-items:flex-end;justify-content:center;gap:4px;padding-bottom:12px;background:rgba(6,15,23,0.84)!important;}' +
    'html[data-nx-rows="on"] .nexus-hud-eq-bar{width:4.5px;border-radius:9999px;background:linear-gradient(180deg,var(--nx-c1-hi,#fff9a6) 0%,var(--nx-c1,#ffe600) 70%,var(--nx-c1-deep,#eab308) 100%)!important;box-shadow:0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.65);}' +
    'html[data-nx-rows="on"] .nexus-hud-eq-1{height:14px;}html[data-nx-rows="on"] .nexus-hud-eq-2{height:21px;}html[data-nx-rows="on"] .nexus-hud-eq-3{height:12px;}' +
    'html[data-nx-rows="on"] .nexus-hud-eq-1-idle{height:11px;opacity:0.9;}html[data-nx-rows="on"] .nexus-hud-eq-2-idle{height:18px;opacity:0.95;}html[data-nx-rows="on"] .nexus-hud-eq-3-idle{height:9px;opacity:0.9;}' +
    'html[data-nx-rows="on"] .nexus-hud-row{border-bottom:1px solid var(--nexus-line-soft,rgba(var(--nx-c2-rgb,34,211,238),0.12));border-radius:0!important;}' +
    'html[data-nx-rows="on"] .nexus-hud-row:hover{background-color:rgba(var(--nx-c2-rgb,34,211,238),0.06);}' +
    'html[data-nx-rows="on"] .nexus-hud-row.lightweight-row{contain:layout style;min-height:68px;}' +
    'html[data-nx-rows="on"] .nexus-hud-row.lightweight-row:not([data-active="true"]){contain:layout style paint;content-visibility:auto;contain-intrinsic-size:68px;}' +
    'html[data-nx-rows="on"] .nexus-hud-row[data-active="true"]{background:linear-gradient(90deg,rgba(var(--nx-c1-rgb,255,230,0),0.22) 0%,rgba(var(--nx-c1-rgb,234,179,8),0.11) 62%,rgba(var(--nx-c2-rgb,34,211,238),0.15) 100%)!important;box-shadow:0 0 calc(18px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.16);}' +
    'html[data-nx-rows="on"] .nexus-hud-row-title{color:#f8fafc;letter-spacing:-0.01em;}' +
    'html[data-nx-rows="on"] .nexus-hud-row[data-active="true"] .nexus-hud-row-title{color:#ffffff!important;}' +
    'html[data-nx-rows="on"] .nexus-hud-row-scan{position:absolute;inset:0;z-index:0;pointer-events:none;}' +
    'html[data-nx-rows="on"] .nexus-hud-row-top{position:absolute;left:0;right:0;top:0;height:1.5px;background:linear-gradient(90deg,var(--nx-c1,#ffe600),var(--nx-c1-hi,#fde047),var(--nx-c2,#22d3ee));}' +
    'html[data-nx-rows="on"] .nexus-hud-row-bot{position:absolute;left:0;right:0;bottom:0;height:1.5px;background:linear-gradient(90deg,var(--nx-c1,#ffe600),var(--nx-c1-hi,#facc15),var(--nx-c2,#22d3ee));}' +
    'html[data-nx-rows="on"] .nexus-hud-row-lcap{position:absolute;left:0;top:0;bottom:0;width:38px;height:100%;opacity:0.32;pointer-events:none;}' +
    'html[data-nx-rows="on"] .nexus-hud-row-rcap{position:absolute;right:0;top:0;bottom:0;width:98px;height:100%;pointer-events:none;}' +

    // Mini-Player, Bottom Nav, Desktop Mini & Now Playing Console (when hudConsole="on")
    'html[data-nx-console="on"] .nexus-hud-mini{background:transparent!important;border-color:transparent!important;box-shadow:none!important;filter:drop-shadow(0 10px 24px rgba(0,0,0,0.75)) drop-shadow(0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.18));}' +
    'html[data-nx-console="on"] .nexus-hud-mini-bg{position:absolute;top:2px;right:2px;bottom:2px;left:24px;z-index:0;pointer-events:none;background:linear-gradient(135deg,rgba(8,22,36,0.96) 0%,rgba(4,10,18,0.98) 100%);clip-path:polygon(13px 0,calc(100% - 13px) 0,100% 13px,100% calc(100% - 13px),calc(100% - 13px) 100%,13px 100%,0 calc(100% - 13px),0 13px);}' +
    'html[data-nx-console="on"] .nexus-hud-mini-rcap{position:absolute;top:0;right:0;bottom:0;width:128px;height:100%;z-index:20;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-mini-rail-t{position:absolute;top:2px;left:50px;right:127px;height:2px;background:var(--nx-c1,#ffe600);z-index:20;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-mini-rail-b{position:absolute;bottom:2px;left:50px;right:127px;height:2px;background:var(--nx-c1,#ffe600);z-index:20;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-mini-art-box{position:relative;overflow:visible;filter:drop-shadow(0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.55));}' +
    'html[data-nx-console="on"] .nexus-hud-mini-art{border:none!important;border-radius:0!important;background:#06111c!important;clip-path:polygon(18.75% 0%,81.25% 0%,100% 18.75%,100% 81.25%,81.25% 100%,18.75% 100%,0% 81.25%,0% 18.75%);}' +
    'html[data-nx-console="on"] .nexus-hud-mini-art-svg{position:absolute;top:-5px;left:-5px;right:-5px;bottom:-5px;width:calc(100% + 10px);height:calc(100% + 10px);pointer-events:none;z-index:20;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-hud-mini-album{color:var(--nx-c1-hi,#fde047);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;}' +
    'html[data-nx-console="on"] .nexus-hud-mini-title{font-size:13.5px;font-weight:700;line-height:1.25;color:#f8fafc!important;}' +
    'html[data-nx-console="on"] .nexus-hud-mini-artist{font-size:11px;color:#94a3b8!important;}' +
    'html[data-nx-console="on"] .nexus-hud-ctrl-btn{color:rgba(var(--nx-c2-rgb,34,211,238),0.88)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-ctrl-btn[data-hud-active="true"]{color:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-play{background:transparent!important;border:none!important;box-shadow:none!important;color:var(--nx-c1,#ffe600)!important;filter:drop-shadow(0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.38));}' +
    'html[data-nx-console="on"] .nexus-hud-play-core{position:absolute;inset:2px;pointer-events:none;clip-path:polygon(9px 0,calc(100% - 9px) 0,100% 9px,100% calc(100% - 9px),calc(100% - 9px) 100%,9px 100%,0 calc(100% - 9px),0 9px);background:radial-gradient(circle at 50% 42%,rgba(var(--nx-c1-rgb,255,230,0),0.28),rgba(var(--nx-c1-rgb,234,179,8),0.14));}' +
    'html[data-nx-console="on"] .nexus-hud-play-svg{position:absolute;top:-2px;left:-2px;width:48px;height:48px;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-bottom-nav{background:transparent!important;border-top:none!important;filter:drop-shadow(0 -6px 20px rgba(0,0,0,0.65));}' +
    'html[data-nx-console="on"] .nexus-hud-nav-btn{color:rgba(var(--nx-c2-rgb,207,250,254),0.78)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-nav-btn:hover{color:var(--nx-c2-hi,#cffafe)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-nav-btn[data-active="true"]{color:var(--nx-c1-hi,#fde047)!important;background:radial-gradient(85% 95% at 50% 8%,rgba(var(--nx-c1-rgb,255,230,0),0.24),transparent 76%);}' +
    'html[data-nx-console="on"] .nexus-hud-nav-mid{padding-top:6px;}' +
    'html[data-nx-console="on"] .nexus-hud-desk-mini{border-top-color:rgba(var(--nx-c2-rgb,34,211,238),0.36)!important;box-shadow:0 -4px 24px rgba(0,0,0,0.65),0 -1px calc(14px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.24);}' +

    // Now Playing Card & Fullscreen Styles (when hudConsole="on")
    'html[data-nx-console="on"] .nexus-hud-np-sheet{background-color:#050a0f!important;background-image:radial-gradient(110% 48% at 50% 18%,rgba(var(--nx-c2-rgb,34,211,238),0.12),transparent 62%),radial-gradient(85% 40% at 50% 82%,rgba(var(--nx-c1-rgb,255,230,0),0.08),transparent 60%),linear-gradient(rgba(var(--nx-c2-rgb,34,211,238),0.03) 1px,transparent 1px),linear-gradient(90deg,rgba(var(--nx-c2-rgb,34,211,238),0.03) 1px,transparent 1px);background-size:100% 100%,100% 100%,28px 28px,28px 28px;}' +
    'html[data-nx-console="on"] .nexus-hud-np-top-frame{position:absolute;top:0;left:0;right:0;width:100%;height:26px;pointer-events:none;z-index:0;}' +
    'html[data-nx-console="on"] .nexus-hud-np-bot{border-top-color:transparent!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-bot-frame{position:absolute;bottom:0;left:0;right:0;width:100%;height:18px;pointer-events:none;z-index:0;}' +
    'html[data-nx-console="on"] .nexus-hud-bracket-tag{position:relative;color:var(--nx-c1-hi,#fde047)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-bracket-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-np-art-wrap{position:relative;width:100%;max-width:296px;aspect-ratio:1/1;overflow:visible;filter:drop-shadow(0 12px 32px rgba(0,0,0,0.72)) drop-shadow(0 0 calc(12px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.24));}' +
    '@media(min-width:640px){html[data-nx-console="on"] .nexus-hud-np-art-wrap{max-width:320px;}}' +
    'html[data-nx-console="on"] .nexus-hud-np-art{position:relative;width:100%;height:100%;overflow:hidden;border:none!important;border-radius:0!important;background:#06111c!important;clip-path:polygon(8% 0%,92% 0%,100% 8%,100% 92%,92% 100%,8% 100%,0% 92%,0% 8%);}' +
    'html[data-nx-console="on"] .nexus-hud-np-art-svg{position:absolute;top:-10px;left:-10px;right:-10px;bottom:-10px;width:calc(100% + 20px);height:calc(100% + 20px);pointer-events:none;z-index:20;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-hud-np-c1{color:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-c1hi{color:var(--nx-c1-hi,#fde047)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-c2,html[data-nx-console="on"] .nexus-hud-np-c2btn{color:var(--nx-c2,#22d3ee)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-c2btn[data-hud-active="true"]{color:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-c3{color:var(--nx-c3,#ff2a85)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-fav{color:var(--nx-c2,#22d3ee)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-fav[data-fav="true"] svg{color:var(--nx-c3,#ff2a85)!important;fill:var(--nx-c3,#ff2a85)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-lock[data-locked="true"]{color:var(--nx-c1-hi,#fde047)!important;background:rgba(var(--nx-c1-rgb,255,230,0),0.2)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-np-play{width:76px;height:76px;background:transparent!important;border:none!important;box-shadow:none!important;color:var(--nx-c1,#ffe600)!important;filter:drop-shadow(0 0 calc(14px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.36)) drop-shadow(0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c3-rgb,255,42,133),0.35));}' +
    'html[data-nx-console="on"] .nexus-hud-np-play-core{position:absolute;inset:12px;pointer-events:none;clip-path:polygon(14px 0,calc(100% - 14px) 0,100% 14px,100% calc(100% - 14px),calc(100% - 14px) 100%,14px 100%,0 calc(100% - 14px),0 14px);background:radial-gradient(circle at 50% 44%,rgba(var(--nx-c1-rgb,255,230,0),0.3),rgba(var(--nx-c1-rgb,234,179,8),0.12));}' +
    'html[data-nx-console="on"] .nexus-hud-np-play-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-seek-focus:focus-visible{box-shadow:0 0 0 2px var(--nx-c2,#22d3ee)!important;}' +
    'html[data-nx-console="on"] .nexus-hud-seek-rail{position:relative;width:100%;height:12px;background:rgba(4,12,20,0.78);border:1px solid rgba(var(--nx-c2-rgb,34,211,238),0.52);clip-path:polygon(5px 0,calc(100% - 5px) 0,100% 50%,calc(100% - 5px) 100%,5px 100%,0 50%);box-shadow:0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.22);overflow:hidden;}' +
    'html[data-nx-console="on"] .nexus-hud-seek-cyan{position:absolute;inset:2px;background:linear-gradient(90deg,rgba(var(--nx-c2-rgb,34,211,238),0.68) 0%,rgba(var(--nx-c2-rgb,56,246,255),0.55) 65%,rgba(var(--nx-c2-rgb,34,211,238),0.18) 100%);}' +
    'html[data-nx-console="on"] .nexus-hud-seek-gold{position:relative;height:100%;background:linear-gradient(90deg,var(--nx-c1-deep,#f59e0b) 0%,var(--nx-c1,#ffe600) 70%,var(--nx-c1-hi,#fff9a6) 100%);box-shadow:0 0 calc(12px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.75);}' +
    'html[data-nx-console="on"] .nexus-hud-seek-thumb{pointer-events:none;position:absolute;top:50%;width:26px;height:26px;z-index:10;will-change:transform;filter:drop-shadow(0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.65)) drop-shadow(0 0 calc(5px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.6));}' +
    'html[data-nx-console="on"] .nexus-hud-seek-thumb-svg{display:block;width:100%;height:100%;}' +
    'html[data-nx-console="on"] .nexus-hud-fs-frame{position:absolute;inset:0;z-index:20;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-fs-svg{position:absolute;inset:0;width:100%;height:100%;filter:drop-shadow(0 0 calc(8px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.35));}' +
    'html[data-nx-console="on"] .nexus-hud-fs-cross{position:absolute;width:44px;height:44px;opacity:0.42;pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-hud-fs-cross-tr{top:64px;right:24px;}' +
    'html[data-nx-console="on"] .nexus-hud-fs-cross-ml{top:28%;left:22px;}' +
    'html[data-nx-console="on"] .nexus-hud-fs-play{color:var(--nx-c1,#ffe600)!important;filter:drop-shadow(0 0 calc(16px * var(--nx-glow,1)) rgba(var(--nx-c1-rgb,255,230,0),0.45));}' +
    'html[data-nx-console="on"] .nexus-hud-fs-play-core{position:absolute;inset:3px;pointer-events:none;clip-path:polygon(15px 0,calc(100% - 15px) 0,100% 15px,100% calc(100% - 15px),calc(100% - 15px) 100%,15px 100%,0 calc(100% - 15px),0 15px);background:radial-gradient(circle at 50% 42%,rgba(var(--nx-c1-rgb,255,230,0),0.28),rgba(10,16,24,0.78));}' +
    'html[data-nx-console="on"] .nexus-hud-fs-play-svg{position:absolute;inset:-2px;width:calc(100% + 4px);height:calc(100% + 4px);pointer-events:none;}' +

    // Player Settings Drawer Cyber-HUD Styling (when hudSettings="on")
    'html[data-nx-ps="on"] .nexus-ps-dialog{background-color:#060b10!important;background-image:radial-gradient(120% 40% at 50% 0%,rgba(var(--nx-c2-rgb,34,211,238),0.12),transparent 55%),radial-gradient(100% 35% at 50% 100%,rgba(var(--nx-c2-rgb,34,211,238),0.08),transparent 60%);border:1.5px solid rgba(var(--nx-c2-rgb,34,211,238),0.28)!important;border-radius:16px!important;box-shadow:0 24px 64px rgba(0,0,0,0.9),0 0 calc(28px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.16);scrollbar-width:thin;scrollbar-color:rgba(var(--nx-c2-rgb,34,211,238),0.35) transparent;}' +
    'html[data-nx-ps="on"] .nexus-ps-top-ticks{position:sticky;top:-16px;display:block;width:160px;height:10px;margin:-14px auto 4px;pointer-events:none;z-index:20;}' +
    'html[data-nx-ps="on"] .nexus-ps-header{border-bottom:1px solid rgba(var(--nx-c2-rgb,34,211,238),0.18)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-header-badge{position:relative;display:inline-flex;align-items:center;gap:8px;padding:8px 18px 10px 14px;background:linear-gradient(135deg,rgba(12,34,44,0.94),rgba(7,18,26,0.96));clip-path:polygon(10px 0,100% 0,100% 100%,10px 100%,0 calc(100% - 10px),0 10px);}' +
    'html[data-nx-ps="on"] .nexus-ps-header-badge-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;}' +
    'html[data-nx-ps="on"] .nexus-ps-hdr-icon{color:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-hdr-title{font-family:"Orbitron","Outfit",sans-serif!important;letter-spacing:0.06em;text-transform:uppercase;color:var(--nx-c1-hi,#fde047)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-close{color:var(--nx-c3,#ff2a85)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-card{position:relative;isolation:isolate;overflow:hidden;border:none!important;border-radius:0!important;background:transparent!important;clip-path:polygon(11px 0,calc(100% - 11px) 0,100% 11px,100% calc(100% - 11px),calc(100% - 11px) 100%,11px 100%,0 calc(100% - 11px),0 11px);}' +
    'html[data-nx-ps="on"] .nexus-ps-card::before{content:"";position:absolute;inset:0;z-index:-2;pointer-events:none;background:linear-gradient(135deg,var(--ps-corner,#94a3b8) 0 20px,transparent 20px) top left/42px 24px no-repeat,linear-gradient(225deg,var(--ps-corner,#94a3b8) 0 20px,transparent 20px) top right/42px 24px no-repeat,linear-gradient(45deg,var(--ps-corner,#94a3b8) 0 20px,transparent 20px) bottom left/42px 24px no-repeat,linear-gradient(315deg,var(--ps-corner,#94a3b8) 0 20px,transparent 20px) bottom right/42px 24px no-repeat,var(--ps-edge,rgba(148,163,184,0.34));}' +
    'html[data-nx-ps="on"] .nexus-ps-card::after{content:"";position:absolute;inset:1.5px;z-index:-1;pointer-events:none;clip-path:polygon(10px 0,calc(100% - 10px) 0,100% 10px,100% calc(100% - 10px),calc(100% - 10px) 100%,10px 100%,0 calc(100% - 10px),0 10px);background:var(--ps-fill,#0b1219);box-shadow:inset 0 0 18px var(--ps-glow,rgba(var(--nx-c2-rgb,34,211,238),0.06));}' +
    'html[data-nx-ps="on"] .nexus-ps-card:hover::before{filter:brightness(1.12);}' +
    'html[data-nx-ps="on"] .nexus-ps-slate{--ps-edge:rgba(148,163,184,0.32);--ps-corner:rgba(203,213,225,0.75);--ps-fill:linear-gradient(180deg,rgba(15,23,33,0.97),rgba(9,15,22,0.98));--ps-glow:rgba(var(--nx-c2-rgb,34,211,238),0.05);}' +
    'html[data-nx-ps="on"] .nexus-ps-cyan{--ps-edge:rgba(var(--nx-c2-rgb,34,211,238),0.54);--ps-corner:var(--nx-c2-hi,#38f6ff);--ps-fill:linear-gradient(180deg,rgba(8,25,38,0.96),rgba(6,16,26,0.98));--ps-glow:rgba(var(--nx-c2-rgb,34,211,238),0.18);}' +
    'html[data-nx-ps="on"] .nexus-ps-gold{--ps-edge:rgba(var(--nx-c1-rgb,234,179,8),0.7);--ps-corner:var(--nx-c1,#ffe600);--ps-fill:linear-gradient(90deg,rgba(var(--nx-c1-rgb,234,179,8),0.24) 0%,rgba(14,16,20,0.97) 100%);--ps-glow:rgba(var(--nx-c1-rgb,255,230,0),0.2);}' +
    'html[data-nx-ps="on"] .nexus-ps-gold-soft{--ps-edge:rgba(var(--nx-c1-rgb,234,179,8),0.5);--ps-corner:var(--nx-c1-deep,#eab308);--ps-fill:linear-gradient(90deg,rgba(var(--nx-c1-rgb,234,179,8),0.17) 0%,rgba(16,18,22,0.97) 100%);--ps-glow:rgba(var(--nx-c1-rgb,234,179,8),0.12);}' +
    'html[data-nx-ps="on"] .nexus-ps-gold-hazard::after{background:repeating-linear-gradient(-45deg,transparent 0 8px,rgba(var(--nx-c1-rgb,255,230,0),0.065) 8px 14px),linear-gradient(90deg,rgba(var(--nx-c1-rgb,234,179,8),0.22) 0%,rgba(14,16,20,0.97) 100%);}' +
    'html[data-nx-ps="on"] .nexus-ps-tile{position:relative;isolation:isolate;overflow:hidden;border:none!important;border-radius:0!important;background:transparent!important;clip-path:polygon(8px 0,calc(100% - 8px) 0,100% 8px,100% calc(100% - 8px),calc(100% - 8px) 100%,8px 100%,0 calc(100% - 8px),0 8px);}' +
    'html[data-nx-ps="on"] .nexus-ps-tile::before{content:"";position:absolute;inset:0;z-index:-2;pointer-events:none;background:linear-gradient(135deg,var(--ps-corner,rgba(148,163,184,0.5)) 0 14px,transparent 14px) top left/26px 16px no-repeat,linear-gradient(225deg,var(--ps-corner,rgba(148,163,184,0.5)) 0 14px,transparent 14px) top right/26px 16px no-repeat,linear-gradient(45deg,var(--ps-corner,rgba(148,163,184,0.5)) 0 14px,transparent 14px) bottom left/26px 16px no-repeat,linear-gradient(315deg,var(--ps-corner,rgba(148,163,184,0.5)) 0 14px,transparent 14px) bottom right/26px 16px no-repeat,var(--ps-edge,rgba(148,163,184,0.34));}' +
    'html[data-nx-ps="on"] .nexus-ps-tile::after{content:"";position:absolute;inset:1.4px;z-index:-1;pointer-events:none;clip-path:polygon(7px 0,calc(100% - 7px) 0,100% 7px,100% calc(100% - 7px),calc(100% - 7px) 100%,7px 100%,0 calc(100% - 7px),0 7px);background:var(--ps-fill,rgba(17,26,36,0.95));box-shadow:inset 0 0 12px var(--ps-glow,transparent);}' +
    'html[data-nx-ps="on"] .nexus-ps-tile-purple{--ps-edge:rgba(168,85,247,0.88);--ps-corner:#c084fc;--ps-fill:linear-gradient(180deg,rgba(88,28,135,0.42),rgba(46,16,101,0.52));--ps-glow:rgba(168,85,247,0.34);}' +
    'html[data-nx-ps="on"] .nexus-ps-tile-cyan{--ps-edge:rgba(var(--nx-c2-rgb,34,211,238),0.72);--ps-corner:var(--nx-c2-hi,#38f6ff);--ps-fill:linear-gradient(180deg,rgba(12,46,64,0.9),rgba(7,26,38,0.96));--ps-glow:rgba(var(--nx-c2-rgb,34,211,238),0.26);color:var(--nx-c2-hi,#cffafe)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-tile-gold{--ps-edge:rgba(var(--nx-c1-rgb,234,179,8),0.78);--ps-corner:var(--nx-c1,#ffe600);--ps-fill:linear-gradient(180deg,rgba(var(--nx-c1-rgb,234,179,8),0.24),rgba(18,16,12,0.95));--ps-glow:rgba(var(--nx-c1-rgb,255,230,0),0.22);color:var(--nx-c1-hi,#fde047)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-tile-gold[data-active="true"]{--ps-edge:var(--nx-c1,#ffe600);--ps-fill:linear-gradient(180deg,rgba(var(--nx-c1-rgb,255,230,0),0.36),rgba(24,20,10,0.96));--ps-glow:rgba(var(--nx-c1-rgb,255,230,0),0.4);color:var(--nx-c1-hi,#fef08a)!important;}' +
    'html[data-nx-ps="on"][data-nx-theme="default"][data-nx-accent="default"] .nexus-ps-diy-def{--ps-edge:var(--nx-c1);--ps-corner:var(--nx-c1-hi);--ps-fill:linear-gradient(180deg,rgba(var(--nx-c1-rgb),0.28),rgba(var(--nx-c1-rgb),0.12));color:var(--nx-c1-hi)!important;}' +
    'html[data-nx-ps="on"][data-nx-bg="oled-hc"] .nexus-ps-diy-oled,html[data-nx-ps="on"][data-nx-preset="oled-pure"] .nexus-ps-diy-oled{--ps-edge:var(--nx-c1,#ffffff);--ps-corner:var(--nx-c1-hi,#ffffff);--ps-fill:linear-gradient(180deg,rgba(var(--nx-c1-rgb,255,255,255),0.24),rgba(0,0,0,0.96));--ps-glow:rgba(var(--nx-c1-rgb,255,255,255),0.32);color:#ffffff!important;}' +
    'html[data-nx-ps="on"][data-nx-preset="cyber"] .nexus-ps-diy-cyber{--ps-edge:var(--nx-c1);--ps-corner:var(--nx-c1-hi);--ps-fill:linear-gradient(180deg,rgba(var(--nx-c1-rgb),0.32),rgba(var(--nx-c1-rgb),0.14));--ps-glow:rgba(var(--nx-c1-rgb),0.35);color:var(--nx-c1-hi)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-ic-c1{color:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-ic-c1hi{color:var(--nx-c1-hi,#fde047)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-ic-c2{color:var(--nx-c2,#22d3ee)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-txt-c1{color:var(--nx-c1-hi,#fde047)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-txt-c2{color:var(--nx-c2,#22d3ee)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-txt-hi{color:var(--nx-c2-hi,#e2e8f0)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-badge-c1{background:rgba(var(--nx-c1-rgb,255,230,0),0.16)!important;color:var(--nx-c1-hi,#fde047)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-subborder{border-top-color:rgba(var(--nx-c2-rgb,34,211,238),0.18)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-switch{background:#16222f!important;border:1.5px solid rgba(148,163,184,0.38)!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-switch-on{background:linear-gradient(90deg,var(--nx-c2,#0891b2),var(--nx-c2-hi,#22d3ee))!important;border-color:var(--nx-c2-hi,#67e8f9)!important;box-shadow:0 0 calc(14px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.68)!important;}' +
    'html[data-nx-ps="on"] .nexus-hud-vol-wrap .steady-drag>div:first-child{height:8px!important;background:rgba(30,41,59,0.9)!important;border:1px solid rgba(var(--nx-c2-rgb,34,211,238),0.32)!important;}' +
    'html[data-nx-ps="on"] .nexus-hud-vol-wrap .steady-drag>div:first-child>div{background:linear-gradient(90deg,var(--nx-c2,#22d3ee) 0%,#a855f7 62%,var(--nx-c3,#ff2a85) 100%)!important;box-shadow:0 0 calc(12px * var(--nx-glow,1)) rgba(168,85,247,0.65)!important;}' +
    'html[data-nx-ps="on"] .nexus-hud-vol-wrap .steady-drag>div:last-child{width:18px!important;height:18px!important;background:#ffffff!important;border:2.5px solid #c084fc!important;box-shadow:0 0 calc(12px * var(--nx-glow,1)) rgba(var(--nx-c3-rgb,255,42,133),0.85),0 0 6px rgba(var(--nx-c2-rgb,34,211,238),0.6)!important;}' +
    'html[data-nx-ps="on"] .nexus-hud-sort-wrap>div>div:first-child{border:none!important;background:transparent!important;overflow:visible!important;gap:6px;}' +
    'html[data-nx-ps="on"] .nexus-hud-sort-wrap>div>div:first-child>button:first-child{position:relative;isolation:isolate;overflow:hidden;padding:0 12px!important;height:34px;border-radius:0!important;clip-path:polygon(8px 0,calc(100% - 8px) 0,100% 8px,100% calc(100% - 8px),calc(100% - 8px) 100%,8px 100%,0 calc(100% - 8px),0 8px);background:linear-gradient(180deg,rgba(12,46,64,0.92),rgba(7,26,38,0.96))!important;box-shadow:inset 0 0 0 1.4px rgba(var(--nx-c2-rgb,34,211,238),0.72),0 0 calc(12px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.22);color:var(--nx-c2-hi,#cffafe)!important;}' +
    'html[data-nx-ps="on"] .nexus-hud-sort-wrap>div>div:first-child>span{display:none!important;}' +
    'html[data-nx-ps="on"] .nexus-hud-sort-wrap>div>div:first-child>button:last-child{color:#e2e8f0!important;padding:0 6px!important;}' +
    'html[data-nx-ps="on"] .nexus-hud-range{-webkit-appearance:none;appearance:none;height:5px;border-radius:9999px;background:rgba(51,65,85,0.88);outline:none;cursor:pointer;}' +
    'html[data-nx-ps="on"] .nexus-hud-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:16px;height:16px;border-radius:9999px;background:var(--nx-c2,#22d3ee);border:2px solid var(--nx-c2-hi,#cffafe);box-shadow:0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.85);cursor:pointer;}' +
    'html[data-nx-ps="on"] .nexus-hud-range::-moz-range-thumb{width:16px;height:16px;border-radius:9999px;background:var(--nx-c2,#22d3ee);border:2px solid var(--nx-c2-hi,#cffafe);box-shadow:0 0 calc(10px * var(--nx-glow,1)) rgba(var(--nx-c2-rgb,34,211,238),0.85);cursor:pointer;}' +
    // Fast touch responsiveness & GPU compositor optimization
    'html,body{-webkit-tap-highlight-color:transparent;}' +
    'button,[role="button"],[role="slider"],[role="tab"],[role="checkbox"],a,label,summary,.lightweight-row{touch-action:manipulation;-webkit-tap-highlight-color:transparent;}' +
    '.steady-drag{touch-action:none!important;}' +
    '.lightweight-row{transition:none!important;contain:layout style paint;}' +
    '.lightweight-row>button:active{opacity:0.78;}' +
    '.nexus-hud-nav-btn,.nexus-hud-tab,.nexus-hud-ctrl-btn,.nexus-ps-tile,.nexus-ps-swatch{transition-duration:90ms!important;}' +
    '.nexus-hud-mini,.nexus-hud-bottom-nav,.nexus-hud-header{transform:translateZ(0);}' +
    '.nexus-hud-row,.nexus-hud-mini,.nexus-hud-play{will-change:auto;}' +
    // Video Player DIY & Cyber HUD Theme (gated on data-nx-console="on"; Original Default stays untouched)
    'html[data-nx-console="off"] .nexus-vid-hud-only,html:not([data-nx-console]) .nexus-vid-hud-only{display:none!important;}' +
    'html[data-nx-console="on"] .nexus-vid-orig-only{display:none!important;}' +
    'html .nexus-hud-shell:has(.nexus-vid-root-active) .nexus-hud-sidebar{z-index:0!important;}' +
    'html .nexus-hud-shell:has(.nexus-vid-root-active) .nexus-hud-canvas{z-index:60!important;}' +
    'html[data-nx-bg="oled"] .nexus-vid-modal,html[data-nx-bg="oled-hc"] .nexus-vid-modal{background:#000000!important;border-color:rgba(255,255,255,0.28)!important;}' +
    'html[data-nx-accent="custom"]:not([data-nx-console="on"]) .nexus-vid-orig-seek-fill,html[data-nx-accent="custom"]:not([data-nx-console="on"]) .nexus-vid-orig-seek-thumb{background-color:var(--nx-c1,#f97316)!important;}' +
    // Outer chamfered cyan perimeter frame
    'html[data-nx-console="on"] .nexus-vid-hud-frame{position:absolute;inset:6px;pointer-events:none;z-index:26;filter:drop-shadow(0 0 calc(8px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.45));}' +
    '@media(min-width:640px){html[data-nx-console="on"] .nexus-vid-hud-frame{inset:10px;}}' +
    'html[data-nx-console="on"] .nexus-vid-frame-c{position:absolute;width:42px;height:42px;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-vid-frame-tl{top:0;left:0;}' +
    'html[data-nx-console="on"] .nexus-vid-frame-tr{top:0;right:0;}' +
    'html[data-nx-console="on"] .nexus-vid-frame-bl{bottom:0;left:0;}' +
    'html[data-nx-console="on"] .nexus-vid-frame-br{bottom:0;right:0;}' +
    'html[data-nx-console="on"] .nexus-vid-frame-rail-t{position:absolute;top:0;left:41px;right:41px;height:2px;background:linear-gradient(90deg,var(--nx-c2,#22d3ee) 0%,rgba(var(--nx-c2-rgb,34,211,238),0.68) 28%,rgba(var(--nx-c2-rgb,34,211,238),0.42) 50%,rgba(var(--nx-c2-rgb,34,211,238),0.68) 72%,var(--nx-c2,#22d3ee) 100%);}' +
    'html[data-nx-console="on"] .nexus-vid-frame-rail-t::after{content:"";position:absolute;top:4px;left:18%;right:18%;height:1px;background:linear-gradient(90deg,transparent,rgba(var(--nx-c2-rgb,34,211,238),0.4),transparent);}' +
    'html[data-nx-console="on"] .nexus-vid-frame-rail-b{position:absolute;bottom:0;left:41px;right:41px;height:2px;background:linear-gradient(90deg,var(--nx-c2,#22d3ee) 0%,rgba(var(--nx-c2-rgb,34,211,238),0.6) 24%,transparent 46%,transparent 54%,rgba(var(--nx-c2-rgb,34,211,238),0.6) 76%,var(--nx-c2,#22d3ee) 100%);}' +
    'html[data-nx-console="on"] .nexus-vid-frame-rail-l{position:absolute;left:0;top:41px;bottom:41px;width:2px;background:linear-gradient(180deg,var(--nx-c2,#22d3ee) 0%,rgba(var(--nx-c2-rgb,34,211,238),0.32) 44%,transparent 48%,transparent 52%,rgba(var(--nx-c2-rgb,34,211,238),0.32) 56%,var(--nx-c2,#22d3ee) 100%);}' +
    'html[data-nx-console="on"] .nexus-vid-frame-rail-r{position:absolute;right:0;top:41px;bottom:41px;width:2px;background:linear-gradient(180deg,var(--nx-c2,#22d3ee) 0%,rgba(var(--nx-c2-rgb,34,211,238),0.32) 44%,transparent 48%,transparent 52%,rgba(var(--nx-c2-rgb,34,211,238),0.32) 56%,var(--nx-c2,#22d3ee) 100%);}' +
    'html[data-nx-console="on"] .nexus-vid-frame-tick-r{position:absolute;right:-1px;bottom:46px;width:3px;height:22px;background:var(--nx-c1,#ffe600);box-shadow:0 0 calc(8px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.65);}' +
    'html[data-nx-console="on"] .nexus-vid-frame-tick-l{position:absolute;left:-1px;top:48px;width:3px;height:18px;background:var(--nx-c2-hi,#67e8f9);}' +
    // Top Header Bar
    'html[data-nx-console="on"] .nexus-vid-hud-top{padding:18px 20px 26px!important;background:linear-gradient(180deg,rgba(2,7,12,0.88) 0%,rgba(2,8,14,0.52) 60%,transparent 100%)!important;}' +
    '@media(min-width:640px){html[data-nx-console="on"] .nexus-vid-hud-top{padding:22px 28px 28px!important;}}' +
    'html[data-nx-console="on"] .nexus-vid-back{color:var(--nx-c2,#22d3ee)!important;filter:drop-shadow(0 0 calc(6px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.55));}' +
    'html[data-nx-console="on"] .nexus-vid-back:hover{background:rgba(var(--nx-c2-rgb,34,211,238),0.14)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-title{color:var(--nx-c1,#ffe600)!important;font-weight:800!important;letter-spacing:0.015em;text-shadow:0 2px 8px rgba(0,0,0,0.85),0 0 calc(10px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.28);}' +
    'html[data-nx-console="on"] .nexus-vid-badge-grp{display:inline-flex;align-items:center;gap:6px;flex-shrink:0;}' +
    'html[data-nx-console="on"] .nexus-vid-badge{position:relative;display:inline-flex;align-items:center;justify-content:center;height:22px;padding:0 8px;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:10px;font-weight:700;font-style:italic;letter-spacing:0.04em;color:#e0f9ff;background:rgba(var(--nx-c2-rgb,34,211,238),0.12);border:1.25px solid rgba(var(--nx-c2-rgb,34,211,238),0.72);clip-path:polygon(5px 0,100% 0,100% calc(100% - 5px),calc(100% - 5px) 100%,0 100%,0 5px);box-shadow:inset 0 0 8px rgba(var(--nx-c2-rgb,34,211,238),0.2),0 0 calc(6px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.25);white-space:nowrap;}' +
    // Crosshair corner-bracket targeting reticles for header, lock & PiP
    'html[data-nx-console="on"] .nexus-vid-reticle{position:relative;display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;flex-shrink:0;}' +
    '@media(min-width:640px){html[data-nx-console="on"] .nexus-vid-reticle{width:42px;height:42px;}}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-c2{color:var(--nx-c2,#22d3ee);filter:drop-shadow(0 0 calc(5px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.45));}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-c3{color:var(--nx-c3,#ff2a85);filter:drop-shadow(0 0 calc(5px * var(--nx-glow,0.7)) rgba(var(--nx-c3-rgb,255,42,133),0.42));}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-c1{color:var(--nx-c1,#ffe600);filter:drop-shadow(0 0 calc(5px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.4));}' +
    'html[data-nx-console="on"] .nexus-vid-reticle>button{position:relative;z-index:1;width:100%!important;height:100%!important;border-radius:0!important;background:rgba(4,12,20,0.42)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-reticle>button:hover{background:rgba(var(--nx-c2-rgb,34,211,238),0.16)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-fav>button{color:var(--nx-c2-hi,#a5f3fc)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-fav>button[aria-pressed="true"]{color:var(--nx-c3,#ff2a85)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-cast>button,html[data-nx-console="on"] .nexus-vid-reticle-audio>button,html[data-nx-console="on"] .nexus-vid-reticle-sub>button,html[data-nx-console="on"] .nexus-vid-reticle-more>button{color:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-reticle-sub>button[data-sub-on="true"]{background:rgba(var(--nx-c1-rgb,255,230,0),0.18)!important;color:var(--nx-c1-hi,#fef08a)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-hw-btn{position:relative;min-width:44px!important;height:36px!important;padding:0 10px!important;border-radius:0!important;background:rgba(6,16,24,0.68)!important;color:#f8fafc!important;clip-path:polygon(6px 0,calc(100% - 6px) 0,100% 6px,100% calc(100% - 6px),calc(100% - 6px) 100%,6px 100%,0 calc(100% - 6px),0 6px);box-shadow:inset 0 0 0 1.4px rgba(var(--nx-c2-rgb,34,211,238),0.55);filter:drop-shadow(0 0 calc(6px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.3));}' +
    '@media(min-width:640px){html[data-nx-console="on"] .nexus-vid-hw-btn{height:38px!important;}}' +
    'html[data-nx-console="on"] .nexus-vid-hw-btn:hover{background:rgba(var(--nx-c2-rgb,34,211,238),0.18)!important;}' +
    // Quick Tools Row (chamfered octagons & circular segmented arc)
    'html[data-nx-console="on"] .nexus-vid-hud-tools{margin-top:12px!important;gap:10px!important;padding:2px 4px!important;}' +
    'html[data-nx-console="on"] .nexus-vid-tool{position:relative;border-radius:0!important;background:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;border:none!important;width:44px!important;height:40px!important;transition:transform 100ms ease,filter 120ms ease;}' +
    'html[data-nx-console="on"] .nexus-vid-tool:hover{filter:brightness(1.18)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-tool:active{transform:scale(0.94);}' +
    'html[data-nx-console="on"] .nexus-vid-tool-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-vid-tool>:not(.nexus-vid-tool-svg){position:relative;z-index:1;}' +
    'html[data-nx-console="on"] .nexus-vid-tool-gold{color:var(--nx-c1,#ffe600)!important;filter:drop-shadow(0 0 calc(6px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.36));}' +
    'html[data-nx-console="on"] .nexus-vid-tool-cyan{color:var(--nx-c2-hi,#67e8f9)!important;filter:drop-shadow(0 0 calc(7px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.45));}' +
    'html[data-nx-console="on"] .nexus-vid-tool-rose{color:var(--nx-c1-hi,#fde68a)!important;filter:drop-shadow(0 0 calc(6px * var(--nx-glow,0.7)) rgba(var(--nx-c3-rgb,255,42,133),0.48));}' +
    'html[data-nx-console="on"] .nexus-vid-tool-rot{width:42px!important;height:42px!important;color:var(--nx-c2-hi,#67e8f9)!important;filter:drop-shadow(0 0 calc(7px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.45));}' +
    'html[data-nx-console="on"] .nexus-vid-tool-wide{width:auto!important;min-width:122px!important;height:40px!important;padding:0 18px!important;color:var(--nx-c1,#ffe600)!important;filter:drop-shadow(0 0 calc(6px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.36));}' +
    'html[data-nx-console="on"] .nexus-vid-tool-wide[data-sub-on="true"]{color:var(--nx-c2-hi,#a5f3fc)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-tool[data-active="true"]{filter:brightness(1.22) drop-shadow(0 0 calc(9px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.65))!important;}' +
    'html[data-nx-console="on"] .nexus-vid-tool-dot{position:absolute!important;top:3px!important;right:4px!important;z-index:2!important;box-shadow:0 0 6px #f43f5e;}' +
    // Seekbar Row (double-chevron cyan rail, hazard stripes, cyan ticks, magenta baselines & hollow diamond/hex thumb)
    'html[data-nx-console="on"] .nexus-vid-time{color:var(--nx-c1,#ffe600)!important;font-weight:700!important;letter-spacing:0.04em;text-shadow:0 1px 6px rgba(0,0,0,0.85),0 0 calc(8px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.32);}' +
    'html[data-nx-console="on"] .nexus-vid-seek-wrap{position:relative;display:flex;align-items:center;width:100%;height:44px;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-haz-tl{position:absolute;top:4px;left:13%;width:15%;max-width:96px;height:6px;pointer-events:none;background:repeating-linear-gradient(-55deg,var(--nx-c1,#ffe600) 0 4px,transparent 4px 8px);transform:skewX(-24deg);opacity:0.92;filter:drop-shadow(0 0 4px rgba(var(--nx-c1-rgb,255,230,0),0.55));}' +
    'html[data-nx-console="on"] .nexus-vid-seek-haz-br{position:absolute;bottom:4px;right:12%;width:16%;max-width:106px;height:6px;pointer-events:none;background:repeating-linear-gradient(-55deg,var(--nx-c1,#ffe600) 0 4px,transparent 4px 8px);transform:skewX(-24deg);opacity:0.92;filter:drop-shadow(0 0 4px rgba(var(--nx-c1-rgb,255,230,0),0.55));}' +
    'html[data-nx-console="on"] .nexus-vid-seek-ticks{position:absolute;top:1px;right:18%;width:32%;height:5px;pointer-events:none;background:repeating-linear-gradient(90deg,rgba(var(--nx-c2-rgb,34,211,238),0.74) 0 1px,transparent 1px 4px);opacity:0.88;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-ticks::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(90deg,var(--nx-c2,#22d3ee) 0 1.5px,transparent 1.5px 28px);height:7px;top:-1px;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-mag-bl{position:absolute;bottom:7px;left:4%;width:24%;height:1.5px;background:var(--nx-c3,#ff2a85);box-shadow:0 0 6px rgba(var(--nx-c3-rgb,255,42,133),0.7);pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-mag-tr{position:absolute;top:10px;right:4%;width:22%;height:1.5px;background:var(--nx-c3,#ff2a85);box-shadow:0 0 6px rgba(var(--nx-c3-rgb,255,42,133),0.7);pointer-events:none;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-shell{position:relative;width:100%;height:16px;display:flex;align-items:center;padding:0 16px;filter:drop-shadow(0 0 calc(7px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.45));}' +
    'html[data-nx-console="on"] .nexus-vid-seek-cap-l,html[data-nx-console="on"] .nexus-vid-seek-cap-r{position:absolute;top:50%;transform:translateY(-50%);width:22px;height:28px;pointer-events:none;z-index:2;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-cap-l{left:-4px;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-cap-r{right:-4px;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-track{position:relative;width:100%;height:12px;border-top:1.5px solid rgba(var(--nx-c2-rgb,34,211,238),0.82);border-bottom:1.5px solid rgba(var(--nx-c2-rgb,34,211,238),0.82);background:rgba(4,16,26,0.72);display:flex;align-items:center;padding:2px 0;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-fill{position:relative;height:100%;border-radius:9999px;background:linear-gradient(90deg,rgba(var(--nx-c2-rgb,34,211,238),0.85) 0%,var(--nx-c2,#22d3ee) 60%,#e0faff 100%);box-shadow:0 0 calc(10px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.88),0 0 3px #ffffff;}' +
    'html[data-nx-console="on"] .nexus-vid-seek-thumb{position:absolute;top:50%;width:28px;height:28px;pointer-events:none;z-index:5;will-change:transform;filter:drop-shadow(0 0 calc(7px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.85)) drop-shadow(0 0 calc(5px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.65));}' +
    // Bottom Transport Row
    'html[data-nx-console="on"] .nexus-vid-hud-bottom{padding:28px 20px 18px!important;background:linear-gradient(0deg,rgba(2,7,12,0.9) 0%,rgba(2,8,14,0.52) 60%,transparent 100%)!important;}' +
    '@media(min-width:640px){html[data-nx-console="on"] .nexus-vid-hud-bottom{padding:32px 28px 22px!important;}}' +
    'html[data-nx-console="on"] .nexus-vid-skip{color:var(--nx-c1,#ffe600)!important;filter:drop-shadow(0 0 calc(7px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.45));}' +
    'html[data-nx-console="on"] .nexus-vid-skip svg{fill:var(--nx-c1,#ffe600)!important;stroke:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-play{position:relative;width:68px!important;height:68px!important;border-radius:0!important;background:transparent!important;color:var(--nx-c1,#ffe600)!important;filter:drop-shadow(0 0 calc(12px * var(--nx-glow,0.7)) rgba(var(--nx-c3-rgb,255,42,133),0.45)) drop-shadow(0 0 calc(8px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.38));}' +
    '@media(min-width:640px){html[data-nx-console="on"] .nexus-vid-play{width:74px!important;height:74px!important;}}' +
    'html[data-nx-console="on"] .nexus-vid-play-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-vid-play svg:not(.nexus-vid-play-svg){position:relative;z-index:1;fill:var(--nx-c1,#ffe600)!important;stroke:var(--nx-c1,#ffe600)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-lock-btn{color:var(--nx-c2,#22d3ee)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-pip-btn{color:var(--nx-c2,#22d3ee)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-fit-btn{position:relative;height:38px!important;padding:0 14px!important;border-radius:0!important;background:transparent!important;color:var(--nx-c1,#ffe600)!important;gap:6px!important;filter:drop-shadow(0 0 calc(7px * var(--nx-glow,0.7)) rgba(var(--nx-c1-rgb,255,230,0),0.42));}' +
    'html[data-nx-console="on"] .nexus-vid-fit-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;overflow:visible;}' +
    'html[data-nx-console="on"] .nexus-vid-fit-btn>:not(.nexus-vid-fit-svg){position:relative;z-index:1;}' +
    'html[data-nx-console="on"] .nexus-vid-fit-lbl{display:inline!important;font-weight:700;letter-spacing:0.06em;color:var(--nx-c1-hi,#fef08a)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-unlock{border-radius:0!important;clip-path:polygon(8px 0,calc(100% - 8px) 0,100% 8px,100% calc(100% - 8px),calc(100% - 8px) 100%,8px 100%,0 calc(100% - 8px),0 8px);border-color:rgba(var(--nx-c2-rgb,34,211,238),0.75)!important;background:rgba(4,12,20,0.9)!important;color:var(--nx-c2-hi,#cffafe)!important;}' +
    'html[data-nx-console="on"] .nexus-vid-modal{background:#060c13!important;border-color:rgba(var(--nx-c2-rgb,34,211,238),0.48)!important;box-shadow:0 20px 56px rgba(0,0,0,0.88),0 0 calc(22px * var(--nx-glow,0.7)) rgba(var(--nx-c2-rgb,34,211,238),0.2);}' +
    // Quick switcher active highlights for Parchment Archive & Gothic Filigree
    'html[data-nx-skin="parchment"] .nexus-ps-diy-parchment{border-color:#d4a24c!important;background:linear-gradient(180deg,#f3e3bd 0%,#c9a15f 100%)!important;color:#231509!important;box-shadow:inset 0 1px 0 rgba(255,248,220,0.65),0 0 10px rgba(212,162,76,0.35)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-ps-diy-filigree{border-color:#efd08a!important;background:linear-gradient(180deg,rgba(207,160,82,0.32),rgba(110,72,24,0.22))!important;color:#f6dfaa!important;box-shadow:inset 0 0 0 1px rgba(239,208,138,0.45),0 0 12px rgba(207,160,82,0.28)!important;}' +
    // ==== DIY SKIN 1: PARCHMENT ARCHIVE (Warm walnut woodgrain, antique gold, aged parchment scroll pills & Gothic arch cards) ====
    'html[data-nx-bg="parchment"],html[data-nx-bg="parchment"] body{background:#140e09!important;}' +
    'html[data-nx-bg="parchment"] .nexus-hud-shell,html[data-nx-bg="parchment"] .nexus-hud-canvas{background-color:#150f09!important;background-image:radial-gradient(110% 55% at 50% -6%,rgba(var(--nx-c1-rgb,212,162,76),0.14),transparent 58%),radial-gradient(95% 50% at 50% 105%,rgba(120,76,30,0.16),transparent 60%),repeating-linear-gradient(90deg,rgba(255,220,160,0.014) 0 2px,transparent 2px 9px)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-shell,html[data-nx-skin="parchment"] .nexus-hud-canvas{color:#f4e6c7;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-header{background:linear-gradient(180deg,#1f150d 0%,#150f09 100%)!important;border-bottom:1.5px solid rgba(var(--nx-c1-rgb,212,162,76),0.45)!important;box-shadow:0 3px 16px rgba(0,0,0,0.55),inset 0 -1px 0 rgba(243,225,180,0.14);}' +
    'html[data-nx-skin="parchment"] .nexus-hud-sidebar{background:linear-gradient(180deg,#1a120b 0%,#110c07 100%)!important;border-right:1.5px solid rgba(var(--nx-c1-rgb,212,162,76),0.36)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-orig-logo{font-family:"Cinzel","Palatino Linotype","Book Antiqua",Georgia,serif!important;font-weight:700!important;letter-spacing:0.1em!important;background:linear-gradient(180deg,#fff2c9 0%,var(--nx-c1-hi,#efd08a) 48%,var(--nx-c1,#c8933b) 100%);-webkit-background-clip:text;background-clip:text;color:transparent!important;text-shadow:none!important;filter:drop-shadow(0 2px 8px rgba(var(--nx-c1-rgb,212,162,76),0.28));}' +
    'html[data-nx-skin="parchment"] .nexus-orig-logo::before{content:"";display:inline-block;width:18px;height:18px;margin-right:8px;vertical-align:-3px;background:no-repeat center/contain url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23e6be72%22 stroke-width=%221.8%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22%3E%3Cpath d=%22M12 2v20M5 10h14%22/%3E%3Cpath d=%22M10 4l2-2 2 2M10 20l2 2 2-2M7 8l-2 2 2 2M17 8l2 2-2 2%22/%3E%3Ccircle cx=%2212%22 cy=%2210%22 r=%222%22 fill=%22%23e6be72%22/%3E%3C/svg%3E");}' +
    'html[data-nx-skin="parchment"] h2,html[data-nx-skin="parchment"] h3,html[data-nx-skin="parchment"] .font-display{font-family:"Cinzel","Palatino Linotype","Book Antiqua",Georgia,serif!important;letter-spacing:0.04em;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-tab-inner{font-family:"Cinzel","Palatino Linotype",Georgia,serif!important;letter-spacing:0.04em;color:rgba(236,214,170,0.82)!important;border-radius:8px!important;border:1px solid transparent;font-size:12.5px!important;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-tab-inner[data-active="true"]{background:linear-gradient(180deg,#f5e6c0 0%,#dfc085 55%,#c69c57 100%)!important;color:#231509!important;font-weight:700!important;border:1px solid #8a5e22!important;box-shadow:inset 0 1px 0 rgba(255,250,232,0.75),inset 0 -1px 4px rgba(102,64,20,0.28),0 2px 10px rgba(0,0,0,0.45)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-orig-tab-slider{display:none!important;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-row{border-bottom:1px solid rgba(var(--nx-c1-rgb,212,162,76),0.16);background:rgba(28,19,12,0.25);}' +
    'html[data-nx-skin="parchment"] .nexus-hud-row[data-active="true"]{background:linear-gradient(90deg,rgba(var(--nx-c1-rgb,212,162,76),0.2) 0%,rgba(44,30,17,0.42) 60%,transparent 100%)!important;box-shadow:inset 0 1px 0 rgba(243,225,180,0.25),inset 0 -1px 0 rgba(var(--nx-c1-rgb,212,162,76),0.32);}' +
    'html[data-nx-skin="parchment"] .nexus-hud-row img{border:1.5px solid rgba(var(--nx-c1-rgb,212,162,76),0.55)!important;border-radius:6px!important;box-shadow:0 2px 8px rgba(0,0,0,0.55);}' +
    'html[data-nx-skin="parchment"] .nexus-hud-mini,html[data-nx-skin="parchment"] .nexus-hud-desk-mini{background:linear-gradient(180deg,rgba(36,24,15,0.97) 0%,rgba(22,15,9,0.98) 100%)!important;border:1.5px solid rgba(var(--nx-c1-rgb,212,162,76),0.55)!important;box-shadow:inset 0 1px 0 rgba(245,228,184,0.22),0 8px 28px rgba(0,0,0,0.72)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-bottom-nav{background:linear-gradient(180deg,#1c130c 0%,#110c07 100%)!important;border-top:1.5px solid rgba(var(--nx-c1-rgb,212,162,76),0.5)!important;box-shadow:inset 0 1px 0 rgba(243,225,180,0.16),0 -6px 24px rgba(0,0,0,0.6)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-nav-btn{color:rgba(218,194,148,0.68)!important;font-family:"Cinzel",Georgia,serif!important;letter-spacing:0.04em;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-nav-btn[data-active="true"]{color:var(--nx-c1-hi,#f4d793)!important;background:radial-gradient(80% 90% at 50% 100%,rgba(var(--nx-c1-rgb,212,162,76),0.22),transparent 75%)!important;box-shadow:inset 0 2px 0 var(--nx-c1,#d4a24c)!important;}' +
    // Gothic pointed-arch cards for Most Played
    'html[data-nx-skin="parchment"] .nmp-period-card{border-radius:50% 50% 10px 10px / 44% 44% 10px 10px!important;min-height:96px!important;padding-top:18px!important;border:1.5px solid rgba(var(--nx-c1-rgb,212,162,76),0.5)!important;background:linear-gradient(180deg,rgba(42,29,18,0.92) 0%,rgba(20,14,9,0.96) 100%)!important;color:#ead7b0!important;box-shadow:inset 0 0 0 2px rgba(20,14,9,0.85),inset 0 0 0 3px rgba(var(--nx-c1-rgb,212,162,76),0.26),0 6px 18px rgba(0,0,0,0.5)!important;}' +
    'html[data-nx-skin="parchment"] .nmp-period-card[data-active="true"]{border-color:var(--nx-c1-hi,#f3d792)!important;background:radial-gradient(75% 70% at 50% 18%,rgba(var(--nx-c1-rgb,212,162,76),0.32),rgba(32,22,13,0.96) 72%)!important;color:#fff3d1!important;box-shadow:inset 0 0 0 2px rgba(26,18,10,0.7),inset 0 0 0 3px rgba(var(--nx-c1-rgb,212,162,76),0.58),0 0 20px rgba(var(--nx-c1-rgb,212,162,76),0.25)!important;}' +
    'html[data-nx-skin="parchment"] .nmp-period-card[data-active="true"]::after{background:linear-gradient(90deg,transparent,var(--nx-c1-hi,#f3d792),transparent)!important;height:2px!important;}' +
    // Player Settings & Dialogs
    'html[data-nx-skin="parchment"] .nexus-ps-dialog,html[data-nx-skin="parchment"] .nexus-hud-np-sheet{background:linear-gradient(180deg,#1d140d 0%,#120c08 100%)!important;border:1.5px solid rgba(var(--nx-c1-rgb,212,162,76),0.52)!important;box-shadow:inset 0 0 0 3px rgba(20,14,9,0.7),inset 0 0 0 4px rgba(var(--nx-c1-rgb,212,162,76),0.2),0 24px 60px rgba(0,0,0,0.85)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-ps-card{background:linear-gradient(180deg,rgba(35,24,15,0.94) 0%,rgba(22,15,9,0.96) 100%)!important;border:1px solid rgba(var(--nx-c1-rgb,212,162,76),0.4)!important;box-shadow:inset 0 1px 0 rgba(245,228,184,0.12),inset 0 0 14px rgba(0,0,0,0.35)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-ps-tile{background:rgba(28,19,12,0.92)!important;border:1px solid rgba(var(--nx-c1-rgb,212,162,76),0.36)!important;color:#ebd6ab!important;}' +
    'html[data-nx-skin="parchment"] .nexus-ps-tile[data-active="true"],html[data-nx-skin="parchment"] .nexus-ps-switch-on{background:linear-gradient(180deg,#f3e3bd 0%,#c8a05d 100%)!important;border-color:#8a5e22!important;color:#231509!important;}' +
    'html[data-nx-skin="parchment"] .nexus-ps-ic-c1,html[data-nx-skin="parchment"] .nexus-ps-ic-c2,html[data-nx-skin="parchment"] .nexus-ps-txt-c1,html[data-nx-skin="parchment"] .nexus-ps-txt-c2{color:var(--nx-c1-hi,#efd08a)!important;}' +
    'html[data-nx-skin="parchment"] .nexus-hud-range{accent-color:var(--nx-c1,#d4a24c);}' +
    'html[data-nx-skin="parchment"] .nexus-hud-np-play{background:linear-gradient(180deg,#f3e3bd 0%,#c8a05d 100%)!important;border:1.5px solid #8a5e22!important;color:#231509!important;box-shadow:0 4px 18px rgba(var(--nx-c1-rgb,212,162,76),0.32)!important;}' +
    // Subtle dark leather toning for generic Tailwind surfaces
    'html[data-nx-skin="parchment"] .bg-\\[\\#09090b\\],html[data-nx-skin="parchment"] .bg-\\[\\#0b0b0e\\],html[data-nx-skin="parchment"] .bg-\\[\\#121216\\],html[data-nx-skin="parchment"] .bg-\\[\\#141418\\],html[data-nx-skin="parchment"] .bg-zinc-950,html[data-nx-skin="parchment"] .bg-zinc-950\\/80,html[data-nx-skin="parchment"] .bg-zinc-950\\/90{background-color:#18110b!important;}' +
    'html[data-nx-skin="parchment"] .bg-zinc-900,html[data-nx-skin="parchment"] .bg-zinc-900\\/60,html[data-nx-skin="parchment"] .bg-zinc-900\\/80{background-color:#23180f!important;}' +
    'html[data-nx-skin="parchment"] .border-zinc-800,html[data-nx-skin="parchment"] .border-zinc-800\\/70,html[data-nx-skin="parchment"] .border-zinc-800\\/80,html[data-nx-skin="parchment"] .border-zinc-900{border-color:rgba(var(--nx-c1-rgb,212,162,76),0.28)!important;}' +
    // ==== DIY SKIN 2: GOTHIC FILIGREE (Victorian antique brass scrollwork, oxblood crimson crest, deep obsidian velvet & ornate picture frames) ====
    'html[data-nx-bg="filigree"],html[data-nx-bg="filigree"] body{background:#0b0806!important;}' +
    'html[data-nx-bg="filigree"] .nexus-hud-shell,html[data-nx-bg="filigree"] .nexus-hud-canvas{background-color:#0d0906!important;background-image:radial-gradient(100% 48% at 50% -4%,rgba(var(--nx-c3-rgb,155,59,46),0.14),transparent 54%),radial-gradient(120% 52% at 50% 102%,rgba(var(--nx-c1-rgb,207,160,82),0.1),transparent 58%),radial-gradient(80% 70% at 50% 40%,rgba(28,19,12,0.5),#090705 88%)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-shell,html[data-nx-skin="filigree"] .nexus-hud-canvas{color:#f0e0c0;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-header{background:linear-gradient(180deg,#140e09 0%,#0c0806 100%)!important;border-bottom:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.48)!important;box-shadow:inset 0 -3px 0 #0c0806,inset 0 -4px 0 rgba(var(--nx-c1-rgb,207,160,82),0.2),0 6px 22px rgba(0,0,0,0.72)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-sidebar{background:linear-gradient(180deg,#110c08 0%,#090705 100%)!important;border-right:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.4)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-orig-logo{font-family:"Cinzel","Cormorant Garamond","Palatino Linotype",Georgia,serif!important;font-weight:700!important;letter-spacing:0.13em!important;background:linear-gradient(180deg,#f7e4b2 0%,var(--nx-c1,#cfa052) 56%,var(--nx-c3,#9b3b2e) 100%);-webkit-background-clip:text;background-clip:text;color:transparent!important;text-shadow:none!important;filter:drop-shadow(0 2px 10px rgba(var(--nx-c3-rgb,155,59,46),0.32));}' +
    'html[data-nx-skin="filigree"] .nexus-orig-logo::before,html[data-nx-skin="filigree"] .nexus-orig-logo::after{content:"";display:inline-block;width:28px;height:16px;vertical-align:-2px;opacity:0.9;background:no-repeat center/contain url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 36 18%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22 stroke-linecap=%22round%22%3E%3Cpath d=%22M2 9c6 0 10-7 16-7 4 0 6 3 4 5-2 2-5 0-4-2M2 9c6 0 10 7 16 7 4 0 6-3 4-5-2-2-5 0-4 2M24 9h10M29 6l5 3-5 3%22/%3E%3Ccircle cx=%2212%22 cy=%229%22 r=%221.4%22 fill=%22%23efd08a%22/%3E%3C/svg%3E");}' +
    'html[data-nx-skin="filigree"] .nexus-orig-logo::before{margin-right:7px;}' +
    'html[data-nx-skin="filigree"] .nexus-orig-logo::after{margin-left:7px;transform:scaleX(-1);}' +
    'html[data-nx-skin="filigree"] h2,html[data-nx-skin="filigree"] h3,html[data-nx-skin="filigree"] .font-display{font-family:"Cinzel","Cormorant Garamond",Georgia,serif!important;letter-spacing:0.06em;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-tab-inner{font-family:"Cinzel",Georgia,serif!important;letter-spacing:0.06em;font-size:12px!important;color:rgba(218,192,144,0.78)!important;border-radius:4px!important;border:1px solid transparent;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-tab-inner[data-active="true"]{background:linear-gradient(180deg,rgba(var(--nx-c1-rgb,207,160,82),0.24) 0%,rgba(28,18,9,0.92) 100%)!important;color:#f8e6ba!important;border:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.72)!important;box-shadow:inset 0 0 0 1.5px #0f0b07,inset 0 0 0 2.5px rgba(var(--nx-c1-rgb,207,160,82),0.28),0 0 12px rgba(var(--nx-c1-rgb,207,160,82),0.2)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-orig-tab-slider{display:none!important;}' +
    // Ornate Victorian double picture-frames + gold corner scrollwork
    'html[data-nx-skin="filigree"] .nexus-hud-row{border-bottom:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.18);background:rgba(14,10,7,0.3);}' +
    'html[data-nx-skin="filigree"] .nexus-hud-row[data-active="true"]{background:linear-gradient(90deg,rgba(var(--nx-c1-rgb,207,160,82),0.18) 0%,rgba(var(--nx-c3-rgb,155,59,46),0.08) 55%,transparent 100%)!important;box-shadow:inset 0 1px 0 rgba(var(--nx-c1-rgb,207,160,82),0.4),inset 0 -1px 0 rgba(var(--nx-c1-rgb,207,160,82),0.4);}' +
    'html[data-nx-skin="filigree"] .nexus-hud-row img{border:2px solid #cfa052!important;border-radius:3px!important;box-shadow:0 0 0 1px #0c0805,0 0 0 2.5px rgba(var(--nx-c1-rgb,207,160,82),0.42),0 4px 12px rgba(0,0,0,0.65)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-mini,html[data-nx-skin="filigree"] .nexus-hud-desk-mini{background:linear-gradient(180deg,rgba(20,14,9,0.97) 0%,rgba(11,8,5,0.99) 100%)!important;border:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.62)!important;border-radius:8px!important;box-shadow:inset 0 0 0 3px #0e0a06,inset 0 0 0 4px rgba(var(--nx-c1-rgb,207,160,82),0.26),0 10px 30px rgba(0,0,0,0.85)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-bottom-nav{background:linear-gradient(180deg,#120d08 0%,#090604 100%)!important;border-top:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.56)!important;box-shadow:inset 0 3px 0 #090604,inset 0 4px 0 rgba(var(--nx-c1-rgb,207,160,82),0.22),0 -8px 26px rgba(0,0,0,0.75)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-nav-btn{color:rgba(204,174,122,0.64)!important;font-family:"Cinzel",Georgia,serif!important;letter-spacing:0.06em;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-nav-btn[data-active="true"]{color:#f6dfaa!important;background:radial-gradient(75% 85% at 50% 0%,rgba(var(--nx-c1-rgb,207,160,82),0.2),transparent 75%)!important;box-shadow:inset 0 2px 0 var(--nx-c1-hi,#efd08a)!important;}' +
    // Ornate corner flourishes on Player Settings cards, dialogs & Most Played arched cards
    'html[data-nx-skin="filigree"] .nexus-ps-dialog,html[data-nx-skin="filigree"] .nexus-hud-np-sheet{background-color:#0d0906!important;background-image:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M2 22V6C2 3.8 3.8 2 6 2h16M6 22V10c0-2.2 1.8-4 4-4h12%22/%3E%3Ccircle cx=%227%22 cy=%227%22 r=%221.6%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M22 22V6c0-2.2-1.8-4-4-4H2m16 20V10c0-2.2-1.8-4-4-4H2%22/%3E%3Ccircle cx=%2217%22 cy=%227%22 r=%221.6%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M2 2v16c0 2.2 1.8 4 4 4h16M6 2v12c0 2.2 1.8 4 4 4h12%22/%3E%3Ccircle cx=%227%22 cy=%2217%22 r=%221.6%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M22 2v16c0 2.2-1.8 4-4 4H2m16-20v12c0 2.2-1.8 4-4 4H2%22/%3E%3Ccircle cx=%2217%22 cy=%2217%22 r=%221.6%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),linear-gradient(180deg,#140e09 0%,#090705 100%)!important;background-repeat:no-repeat,no-repeat,no-repeat,no-repeat,no-repeat!important;background-position:top 5px left 5px,top 5px right 5px,bottom 5px left 5px,bottom 5px right 5px,center!important;background-size:24px 24px,24px 24px,24px 24px,24px 24px,100% 100%!important;border:1.5px solid rgba(var(--nx-c1-rgb,207,160,82),0.6)!important;border-radius:10px!important;box-shadow:0 26px 68px rgba(0,0,0,0.92),inset 0 0 26px rgba(var(--nx-c1-rgb,207,160,82),0.06)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-ps-card{border-radius:6px!important;border:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.48)!important;background-color:#120d08!important;background-image:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M1 15V4a3 3 0 0 1 3-3h11%22/%3E%3Ccircle cx=%224.5%22 cy=%224.5%22 r=%221.1%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M15 15V4a3 3 0 0 0-3-3H1%22/%3E%3Ccircle cx=%2211.5%22 cy=%224.5%22 r=%221.1%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M1 1v11a3 3 0 0 0 3 3h11%22/%3E%3Ccircle cx=%224.5%22 cy=%2211.5%22 r=%221.1%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22 fill=%22none%22 stroke=%22%23cfa052%22 stroke-width=%221.3%22%3E%3Cpath d=%22M15 1v11a3 3 0 0 1-3 3H1%22/%3E%3Ccircle cx=%2211.5%22 cy=%2211.5%22 r=%221.1%22 fill=%22%23efd08a%22/%3E%3C/svg%3E"),linear-gradient(180deg,rgba(24,17,11,0.96),rgba(13,9,6,0.98))!important;background-repeat:no-repeat,no-repeat,no-repeat,no-repeat,no-repeat!important;background-position:top 3px left 3px,top 3px right 3px,bottom 3px left 3px,bottom 3px right 3px,center!important;background-size:14px 14px,14px 14px,14px 14px,14px 14px,100% 100%!important;box-shadow:inset 0 0 0 1px rgba(var(--nx-c1-rgb,207,160,82),0.12)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-ps-tile{border-radius:4px!important;background:rgba(18,13,9,0.95)!important;border:1px solid rgba(var(--nx-c1-rgb,207,160,82),0.44)!important;color:#ead7b0!important;box-shadow:inset 0 0 0 1.5px #0c0806,inset 0 0 0 2px rgba(var(--nx-c1-rgb,207,160,82),0.18)!important;}' +
    'html[data-nx-skin="filigree"] .nexus-ps-tile[data-active="true"],html[data-nx-skin="filigree"] .nexus-ps-switch-on{background:linear-gradient(180deg,rgba(var(--nx-c1-rgb,207,160,82),0.36),rgba(110,72,24,0.34))!important;border-color:var(--nx-c1-hi,#efd08a)!important;color:#fff0c6!important;}' +
    'html[data-nx-skin="filigree"] .nexus-ps-ic-c1,html[data-nx-skin="filigree"] .nexus-ps-ic-c2,html[data-nx-skin="filigree"] .nexus-ps-txt-c1,html[data-nx-skin="filigree"] .nexus-ps-txt-c2{color:#f2d188!important;}' +
    'html[data-nx-skin="filigree"] .nexus-hud-range{accent-color:var(--nx-c1,#cfa052);}' +
    'html[data-nx-skin="filigree"] .nexus-hud-np-play{background:linear-gradient(180deg,#e8c67c 0%,#a97a32 100%)!important;border:1.5px solid #f7e3b0!important;color:#1b1106!important;box-shadow:0 0 0 3px #0c0806,0 0 0 4px rgba(var(--nx-c1-rgb,207,160,82),0.55),0 6px 24px rgba(var(--nx-c1-rgb,207,160,82),0.28)!important;}' +
    'html[data-nx-skin="filigree"] .nmp-period-card{border-radius:46% 46% 6px 6px / 38% 38% 6px 6px!important;min-height:92px!important;padding-top:16px!important;border:1.5px solid rgba(var(--nx-c1-rgb,207,160,82),0.54)!important;background:linear-gradient(180deg,rgba(22,16,10,0.96),rgba(11,8,5,0.98))!important;color:#e8d3a8!important;box-shadow:inset 0 0 0 2px #0c0806,inset 0 0 0 3px rgba(var(--nx-c1-rgb,207,160,82),0.22)!important;}' +
    'html[data-nx-skin="filigree"] .nmp-period-card[data-active="true"]{border-color:#efd08a!important;background:radial-gradient(75% 68% at 50% 22%,rgba(var(--nx-c3-rgb,155,59,46),0.26),rgba(20,14,9,0.98) 76%)!important;color:#fff0c6!important;box-shadow:inset 0 0 0 2px #0c0806,inset 0 0 0 3px rgba(239,208,138,0.55),0 0 20px rgba(var(--nx-c1-rgb,207,160,82),0.24)!important;}' +
    'html[data-nx-skin="filigree"] .bg-\\[\\#09090b\\],html[data-nx-skin="filigree"] .bg-\\[\\#0b0b0e\\],html[data-nx-skin="filigree"] .bg-\\[\\#121216\\],html[data-nx-skin="filigree"] .bg-\\[\\#141418\\],html[data-nx-skin="filigree"] .bg-zinc-950,html[data-nx-skin="filigree"] .bg-zinc-950\\/80,html[data-nx-skin="filigree"] .bg-zinc-950\\/90{background-color:#0f0b07!important;}' +
    'html[data-nx-skin="filigree"] .bg-zinc-900,html[data-nx-skin="filigree"] .bg-zinc-900\\/60,html[data-nx-skin="filigree"] .bg-zinc-900\\/80{background-color:#19120c!important;}' +
    'html[data-nx-skin="filigree"] .border-zinc-800,html[data-nx-skin="filigree"] .border-zinc-800\\/70,html[data-nx-skin="filigree"] .border-zinc-800\\/80,html[data-nx-skin="filigree"] .border-zinc-900{border-color:rgba(var(--nx-c1-rgb,207,160,82),0.3)!important;}' +
    '</style>';
  html = html.replace('</head>', `${cyberCss}</head>`);

  // 57. Disable automatic phone/folder bulk video inclusion (Add All removed so large video libraries never lag the player)
  const s9c9Orig =
    'async function S9(){let e=b9();if(!e)return{granted:!1,allFilesGranted:!1,overlayGranted:!1};try{let t=await e.checkPermissions();return{granted:!!(t!=null&&t.granted),allFilesGranted:!!(t!=null&&t.allFilesGranted),overlayGranted:!!(t!=null&&t.overlayGranted)}}catch{return{granted:!1,allFilesGranted:!1,overlayGranted:!1}}}async function C9(e=!0){let t=b9();if(!t)return{granted:!1,allFilesGranted:!1,overlayGranted:!1};try{let n=await t.requestAllStoragePermissions({openAllFilesSettings:e});return{granted:!!(n!=null&&n.granted),allFilesGranted:!!(n!=null&&n.allFilesGranted),overlayGranted:!!(n!=null&&n.overlayGranted)}}catch{return{granted:!1,allFilesGranted:!1,overlayGranted:!1}}}';
  const s9c9Patch =
    'try{localStorage.removeItem(`nexus_include_phone_videos_v1`)}catch{}function __nxIncVid(){return!1}function __nxSetIncVid(){try{localStorage.removeItem(`nexus_include_phone_videos_v1`)}catch{}}async function S9(){let e=b9();if(!e)return{granted:!1,videoGranted:!1,allFilesGranted:!1,overlayGranted:!1};try{let t=await e.checkPermissions();return{granted:!!(t!=null&&t.granted),videoGranted:!!(t!=null&&t.videoGranted),allFilesGranted:!!(t!=null&&t.allFilesGranted),overlayGranted:!!(t!=null&&t.overlayGranted)}}catch{return{granted:!1,videoGranted:!1,allFilesGranted:!1,overlayGranted:!1}}}async function C9(e=!0,t=!1){let n=b9();if(!n)return{granted:!1,videoGranted:!1,allFilesGranted:!1,overlayGranted:!1};try{let r=await n.requestAllStoragePermissions({openAllFilesSettings:e,includeVideos:!!t});return{granted:!!(r!=null&&r.granted),videoGranted:!!(r!=null&&r.videoGranted),allFilesGranted:!!(r!=null&&r.allFilesGranted),overlayGranted:!!(r!=null&&r.overlayGranted)}}catch{return{granted:!1,videoGranted:!1,allFilesGranted:!1,overlayGranted:!1}}}';
  if (!html.includes(s9c9Orig)) throw new Error('Missing S9/C9 permission hook point');
  html = html.replace(s9c9Orig, s9c9Patch);

  for (const [label, orig, patch] of [
    [
      'k5 cache filter',
      'filter(e=>e.category!==`video`).map(e=>({',
      'filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`).map(e=>({',
    ],
    [
      'O5 boot cache restore',
      'let C=((v==null?void 0:v.entries)||[]).filter(e=>e.category!==`video`)',
      'let C=((v==null?void 0:v.entries)||[]).filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`)',
    ],
    [
      'bootScan merge helper n()',
      't=(e,t)=>e().catch(()=>t),n=(e,t)=>{let n=new Map;for(let t of e)t.category!==`video`&&n.set(t.id,t);for(let e of t)n.has(e.id)||n.set(e.id,e);return Array.from(n.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})};',
      't=(e,t)=>e().catch(()=>t),n=(e,t)=>{let n=new Map;for(let t of e)(__nxIncVid()?!t.filesManagerOnly:t.category!==`video`)&&n.set(t.id,t);for(let e of t)n.has(e.id)||n.set(e.id,e);return Array.from(n.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})};',
    ],
    [
      'bootScan FS restore',
      'let e=t.entries.filter(e=>e.category!==`video`),r=n(e,P)',
      'let e=t.entries.filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`),r=n(e,P)',
    ],
    [
      '$n FS sync',
      'let e=await c9(t),n=e.entries.filter(e=>e.category!==`video`),r=En.current===t;',
      'let e=await c9(t),n=e.entries.filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`),r=En.current===t;',
    ],
    [
      'er phone scan',
      'let e=await S9();!e.granted&&!e.allFilesGranted&&(e=await C9(!1));let t=await A9({includeVideos:!1});',
      'let e=await S9();!e.granted&&!e.allFilesGranted&&(e=await C9(!1,__nxIncVid()));let t=await A9({includeVideos:__nxIncVid()});',
    ],
    [
      'tr reconnect storage',
      'let e=await C9(!0),t=await A9({includeVideos:!1});',
      'let e=await C9(!0,__nxIncVid()),t=await A9({includeVideos:__nxIncVid()});',
    ],
    [
      'u9 video blob limit (zero-copy for all videos)',
      'var l9=0x8000000;async function u9(e,t){let n=e.type||t||`application/octet-stream`,r=$7(e.name),i=(n.startsWith(`video/`)||X7.has(r))&&e.size>33554432;if(e.size>l9||i)return e;',
      'var l9=0x8000000;async function u9(e,t){let n=e.type||t||`application/octet-stream`,r=$7(e.name),i=n.startsWith(`video/`)||X7.has(r);if(e.size>l9||i)return e;',
    ],
    [
      'm9 opfs & handle permission read',
      'async function m9(e){if(e.handle)try{return await e.handle.getFile()}catch(t){return(t==null?void 0:t.name)===`NotFoundError`?null:e.file??null}if(e.file)return e.file;if(e.nativeUrl)',
      'async function m9(e){if(e.handle)try{return await e.handle.getFile()}catch(t){if((t==null?void 0:t.name)===`NotFoundError`)return null;if(typeof e.handle.requestPermission==`function`)try{if(await e.handle.requestPermission({mode:`read`})===`granted`)return await e.handle.getFile()}catch{}return e.file??null}if(e.file)return e.file;if(e.opfsName&&typeof navigator<`u`&&navigator.storage&&navigator.storage.getDirectory)try{let d=await navigator.storage.getDirectory(),fh=await d.getFileHandle(e.opfsName);return await fh.getFile()}catch{}if(e.nativeUrl)',
    ],
    [
      'g7 & _7 OPFS cleanup',
      'async function g7(e){await x5(m5.FALLBACK_FILES,e)}async function _7(){await Promise.all([S5(m5.FALLBACK_FILES),S5(m5.TRACK_META),S5(m5.PLAYLISTS),S5(m5.PDF_STATES),S5(m5.WALLPAPERS),x5(m5.KV,`cachedLibrarySnapshot`),x5(m5.KV,`rootDirHandle`)])}',
      'async function g7(e){try{let db=await g5(),rec=await new Promise(ok=>{let rq=db.transaction(m5.FALLBACK_FILES,`readonly`).objectStore(m5.FALLBACK_FILES).get(e);rq.onsuccess=()=>ok(rq.result),rq.onerror=()=>ok(null)});if(rec&&rec.opfsName&&typeof navigator<`u`&&navigator.storage&&navigator.storage.getDirectory)try{let d=await navigator.storage.getDirectory();await d.removeEntry(rec.opfsName)}catch{}}catch{}await x5(m5.FALLBACK_FILES,e)}async function _7(){try{if(typeof navigator<`u`&&navigator.storage&&navigator.storage.getDirectory){let d=await navigator.storage.getDirectory();for await(let[k]of d.entries())k.startsWith(`nx_`)&&await d.removeEntry(k).catch(()=>{})}}catch{}await Promise.all([S5(m5.FALLBACK_FILES),S5(m5.TRACK_META),S5(m5.PLAYLISTS),S5(m5.PDF_STATES),S5(m5.WALLPAPERS),x5(m5.KV,`cachedLibrarySnapshot`),x5(m5.KV,`rootDirHandle`),x5(m5.KV,`videoDirectoryHandles`)])}',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  const orBodyOrig =
    'or=async(e,t,n)=>{h7();let r=!!(n!=null&&n.allowVideos),i=!!(n!=null&&n.markAsAudiobook),a=t&&t!==`Internal Storage`?t:``,o=r?Array.from(e):Array.from(e).filter(e=>e9(e.name,e.type)!==`video`);if(o.length===0){U(`Videos are not added automatically — add videos manually in the Videos tab`);return}';
  const orBodyPatch =
    'or=async(e,t,n)=>{h7();let r=!!(n!=null&&n.allowVideos),__vo=!!(n!=null&&n.videosOnly),i=!!(n!=null&&n.markAsAudiobook),a=t&&t!==`Internal Storage`?t:``,o=__vo?Array.from(e).filter(f=>e9(f.name,f.type)===`video`||/\\.(srt|vtt|ass|ssa)$/i.test(f.name)):r?Array.from(e):Array.from(e).filter(e=>e9(e.name,e.type)!==`video`);if(o.length===0){U(__vo?`No video files found in that selection`:`Videos are not added automatically — add videos manually in the Videos tab`);return}let __hasV=o.some(f=>e9(f.name,f.type)===`video`);if(__hasV&&!(n!=null&&n.__nxSkipBatch)&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.shouldAutoBatchVideoFiles&&window.__NEXUS_HUB__.shouldAutoBatchVideoFiles(o)){window.__NEXUS_HUB__.enqueueVideoBatch(o,a,{openModal:!0});return}__hasV&&U(`Saving ${o.length} file${o.length===1?``:`s`}…`);';
  if (!html.includes(orBodyOrig)) throw new Error('Missing or() body hook point');
  html = html.replace(orBodyOrig, orBodyPatch);

  const orDoneOrig =
    'k(!1),U(i?`Added ${s.filter(e=>e.category===`audio`).length} audiobook(s)`:a?`Saved ${s.length} file(s) inside "${a}"`:`Saved ${s.length} file(s) keeping folders & dates`),ir(s,{markAsAudiobook:i})},sr=';
  const orDonePatch =
    'k(!1);if(__vo){let __vc=s.filter(x=>x.category===`video`).length,__sc=s.length-__vc;U(__vc>0?`Added ${__vc} video${__vc===1?``:`s`}${__sc>0?` & ${__sc} subtitle${__sc===1?``:`s`}`:``}`:`Added ${__sc} subtitle${__sc===1?``:`s`}`)}else{U(i?`Added ${s.filter(e=>e.category===`audio`).length} audiobook(s)`:a?`Saved ${s.length} file(s) inside "${a}"`:`Saved ${s.length} file(s) keeping folders & dates`)}ir(s,{markAsAudiobook:i})},sr=';
  if (!html.includes(orDoneOrig)) throw new Error('Missing orDone hook point');
  html = html.replace(orDoneOrig, orDonePatch);

  // 57b. Auto-route large video uploads in qr() to the paced 1 GB batch importer + record OPFS errors
  const qrOrig =
    'let o=a.some(e=>e9(e.name,e.type)===`video`),__qrAllSmall=a.every(f=>(f.size||0)<=33554432);';
  const qrPatch =
    'let o=a.some(e=>e9(e.name,e.type)===`video`);if(o&&!(n!=null&&n.__nxSkipBatch)&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.shouldAutoBatchVideoFiles&&window.__NEXUS_HUB__.shouldAutoBatchVideoFiles(a)){window.__NEXUS_HUB__.enqueueVideoBatch(a,i,{openModal:!0});return}let __qrAllSmall=a.every(f=>(f.size||0)<=33554432);';
  if (!html.includes(qrOrig)) throw new Error('Missing qr() batch auto-route hook point');
  html = html.replace(qrOrig, qrPatch);

  const opfsCatchOrig =
    'return await w.close(),fname}catch{try{w&&w.abort&&await w.abort()}catch{}return null}}async function m7(';
  const opfsCatchPatch =
    'return await w.close(),fname}catch(opfsErr){try{window.__NX_LAST_OPFS_ERR__=String((opfsErr&&opfsErr.name||``)+` `+(opfsErr&&opfsErr.message||opfsErr||``))}catch{}try{w&&w.abort&&await w.abort()}catch{}return null}}async function m7(';
  if (html.includes(opfsCatchOrig)) {
    html = html.replace(opfsCatchOrig, opfsCatchPatch);
  }

  // 58. Touch sensitivity & main-thread performance boost
  for (const [label, orig, patch] of [
    [
      'SmartPick passive touchmove & snappy cooldown',
      'C=(0,L.useCallback)((e,t,n,i)=>{let a=c.current.indexOf(e);if(a<0)return;let o=new Set(u.current),l=o.has(e)?`deselect`:`select`,p=y(i);f.current={anchorIdx:a,op:l,baseSet:o,scrollEl:p,lastX:t,lastY:n},d.current=!0,h.current=!0,r(!0),s(!0),b(a),S()},[b,S]),w=(0,L.useCallback)(()=>{_(),v(),d.current&&(d.current=!1,f.current=null,s(!1),window.setTimeout(()=>{h.current=!1},220))},[_,v]);(0,L.useEffect)(()=>{let e=e=>{if(m.current&&e.touches.length===1&&!d.current){let t=e.touches[0],n=Math.abs(t.clientX-m.current.x),r=Math.abs(t.clientY-m.current.y);(n>8||r>8)&&_()}if(!d.current||e.touches.length===0)return;e.cancelable&&e.preventDefault();let t=e.touches[0];f.current&&(f.current.lastX=t.clientX,f.current.lastY=t.clientY);let n=x(t.clientX,t.clientY);n>=0&&b(n)},t=e=>{if(m.current&&!d.current){let t=Math.abs(e.clientX-m.current.x),n=Math.abs(e.clientY-m.current.y);(t>8||n>8)&&_()}if(!d.current)return;f.current&&(f.current.lastX=e.clientX,f.current.lastY=e.clientY);let t=x(e.clientX,e.clientY);t>=0&&b(t)},n=()=>w();return window.addEventListener(`touchmove`,e,{passive:!1}),window.addEventListener(`mousemove`,t),window.addEventListener(`touchend`,n),window.addEventListener(`touchcancel`,n),window.addEventListener(`mouseup`,n),()=>{window.removeEventListener(`touchmove`,e),window.removeEventListener(`mousemove`,t),window.removeEventListener(`touchend`,n),window.removeEventListener(`touchcancel`,n),window.removeEventListener(`mouseup`,n)}},[b,_,w,x]);',
      'C=(0,L.useCallback)((e,t,n,i)=>{let a=c.current.indexOf(e);if(a<0)return;let o=new Set(u.current),l=o.has(e)?`deselect`:`select`,p=y(i);f.current={anchorIdx:a,op:l,baseSet:o,scrollEl:p,lastX:t,lastY:n},d.current=!0,h.current=!0,d._pv||(d._pv=ev=>{d.current&&ev.cancelable&&ev.preventDefault()},window.addEventListener(`touchmove`,d._pv,{passive:!1})),r(!0),s(!0),b(a),S()},[b,S]),w=(0,L.useCallback)(()=>{_(),v(),d._pv&&(window.removeEventListener(`touchmove`,d._pv),d._pv=null),d.current&&(d.current=!1,f.current=null,s(!1),window.setTimeout(()=>{h.current=!1},90))},[_,v]);(0,L.useEffect)(()=>{let e=e=>{if(m.current&&e.touches.length===1&&!d.current){let t=e.touches[0],n=Math.abs(t.clientX-m.current.x),r=Math.abs(t.clientY-m.current.y);(n>10||r>10)&&_()}if(!d.current||e.touches.length===0)return;let t=e.touches[0];f.current&&(f.current.lastX=t.clientX,f.current.lastY=t.clientY);let n=x(t.clientX,t.clientY);n>=0&&b(n)},t=e=>{if(m.current&&!d.current){let t=Math.abs(e.clientX-m.current.x),n=Math.abs(e.clientY-m.current.y);(t>10||n>10)&&_()}if(!d.current)return;f.current&&(f.current.lastX=e.clientX,f.current.lastY=e.clientY);let t=x(e.clientX,e.clientY);t>=0&&b(t)},n=()=>w();return window.addEventListener(`touchmove`,e,{passive:!0}),window.addEventListener(`mousemove`,t),window.addEventListener(`touchend`,n),window.addEventListener(`touchcancel`,n),window.addEventListener(`mouseup`,n),()=>{window.removeEventListener(`touchmove`,e),d._pv&&(window.removeEventListener(`touchmove`,d._pv),d._pv=null),window.removeEventListener(`mousemove`,t),window.removeEventListener(`touchend`,n),window.removeEventListener(`touchcancel`,n),window.removeEventListener(`mouseup`,n)}},[b,_,w,x]);',
    ],
    [
      'CT slider instant ref drag & rAF coalescing',
      'v=e=>{e.preventDefault(),e.stopPropagation(),e.currentTarget.setPointerCapture(e.pointerId),p(!0),i(_(e.clientX))},y=e=>{f&&(e.preventDefault(),e.stopPropagation(),i(_(e.clientX)))},b=e=>{if(!f)return;e.preventDefault(),e.stopPropagation(),e.currentTarget.hasPointerCapture(e.pointerId)&&e.currentTarget.releasePointerCapture(e.pointerId),p(!1);let t=_(e.clientX);i(t),a==null||a(t)};',
      'v=e=>{e.preventDefault(),e.stopPropagation(),e.currentTarget.setPointerCapture(e.pointerId);let sg=d._dg||(d._dg={on:!1,raf:0,val:0});sg.on=!0,sg.val=_(e.clientX),p(!0),i(sg.val)},y=e=>{let sg=d._dg;if(!(sg&&sg.on)&&!f)return;e.preventDefault(),e.stopPropagation();let v0=_(e.clientX);if(!sg){i(v0);return}sg.val=v0,sg.raf||(sg.raf=requestAnimationFrame(()=>{sg.raf=0,sg.on&&i(sg.val)}))},b=e=>{let sg=d._dg;if(!(sg&&sg.on)&&!f)return;e.preventDefault(),e.stopPropagation(),e.currentTarget.hasPointerCapture(e.pointerId)&&e.currentTarget.releasePointerCapture(e.pointerId),sg&&(sg.on=!1,sg.raf&&(cancelAnimationFrame(sg.raf),sg.raf=0)),p(!1);let t=_(e.clientX);i(t),a==null||a(t)};',
    ],
    [
      'Mini-player responsive swipe up',
      'if(Math.abs(i)<4&&Math.abs(r)<4)return;if(i<-4&&Math.abs(i)>Math.abs(r)*.9)n.axis=`y`;else{n.axis=`x`,n.active=!1;return}}if(n.axis===`y`){let e=typeof window<`u`?-(window.innerHeight||780):-780;Ai.current=Math.max(e,Math.min(0,i)),ji.current===null&&(ji.current=requestAnimationFrame(()=>{ji.current=null,Wa(Ai.current,!1)}))}},qa=()=>{let e=Mi.current;ji.current!==null&&(cancelAnimationFrame(ji.current),ji.current=null);let t=Ai.current;Ai.current=0;let n=t/Math.max(1,performance.now()-e.startTime),r=typeof window<`u`&&window.innerHeight||780;if(e.active&&e.axis===`y`&&(t<-Math.min(110,r*.14)||n<-.24)){e.active=!1,Xn(!0),qn(!0);return}',
      'if(Math.abs(i)<2.5&&Math.abs(r)<2.5)return;if(i<-2.5&&Math.abs(i)>Math.abs(r)*.85)n.axis=`y`;else{n.axis=`x`,n.active=!1;return}}if(n.axis===`y`){let e=typeof window<`u`?-(window.innerHeight||780):-780;Ai.current=Math.max(e,Math.min(0,i)),ji.current===null&&(ji.current=requestAnimationFrame(()=>{ji.current=null,Wa(Ai.current,!1)}))}},qa=()=>{let e=Mi.current;ji.current!==null&&(cancelAnimationFrame(ji.current),ji.current=null);let t=Ai.current;Ai.current=0;let n=t/Math.max(1,performance.now()-e.startTime),r=typeof window<`u`&&window.innerHeight||780;if(e.active&&e.axis===`y`&&(t<-Math.min(72,r*.09)||n<-.15)){e.active=!1,Xn(!0),qn(!0);return}',
    ],
    [
      'Horizontal tab pager sensitive swipe & snappy spring',
      'if(Math.abs(r)<4&&Math.abs(i)<4)return;if(Math.abs(r)>Math.abs(i)*1.05)t.axis=`x`;else{t.axis=`y`,t.active=!1;return}}if(t.axis===`x`){let e=qi===0&&r>0,t=qi===CE.length-1&&r<0,n=e||t?r*.28:r;vi.current=n,yi.current===null&&(yi.current=requestAnimationFrame(()=>{yi.current=null,La(vi.current,!1)}))}},Va=()=>{var e;let t=bi.current;yi.current!==null&&(cancelAnimationFrame(yi.current),yi.current=null);let n=vi.current;if(vi.current=0,!t.active){La(0,!0);return}t.active=!1;let r=n/Math.max(1,performance.now()-t.startTime),i=((e=ui.current)==null?void 0:e.clientWidth)||360,a=Math.abs(n)>i*.13,o=Math.abs(r)>.24;if(t.axis===`x`&&(a||o)){if(n>0&&qi>0){di.current&&(di.current.style.transition=`transform 240ms cubic-bezier(0.22, 1, 0.36, 1)`),fi.current&&(fi.current.style.transition=`left 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)`),on(CE[qi-1]);return}if(n<0&&qi<CE.length-1){di.current&&(di.current.style.transition=`transform 240ms cubic-bezier(0.22, 1, 0.36, 1)`),fi.current&&(fi.current.style.transition=`left 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)`),on(CE[qi+1]);return}}',
      'if(Math.abs(r)<2.5&&Math.abs(i)<2.5)return;if(Math.abs(r)>Math.abs(i)*.95)t.axis=`x`;else{t.axis=`y`,t.active=!1;return}}if(t.axis===`x`){let e=qi===0&&r>0,t=qi===CE.length-1&&r<0,n=e||t?r*.28:r;vi.current=n,yi.current===null&&(yi.current=requestAnimationFrame(()=>{yi.current=null,La(vi.current,!1)}))}},Va=()=>{var e;let t=bi.current;yi.current!==null&&(cancelAnimationFrame(yi.current),yi.current=null);let n=vi.current;if(vi.current=0,!t.active){La(0,!0);return}t.active=!1;let r=n/Math.max(1,performance.now()-t.startTime),i=((e=ui.current)==null?void 0:e.clientWidth)||360,a=Math.abs(n)>i*.09,o=Math.abs(r)>.16;if(t.axis===`x`&&(a||o)){if(n>0&&qi>0){di.current&&(di.current.style.transition=`transform 170ms cubic-bezier(0.16, 1, 0.3, 1)`),fi.current&&(fi.current.style.transition=`left 170ms cubic-bezier(0.16, 1, 0.3, 1), width 170ms cubic-bezier(0.16, 1, 0.3, 1)`),on(CE[qi-1]);return}if(n<0&&qi<CE.length-1){di.current&&(di.current.style.transition=`transform 170ms cubic-bezier(0.16, 1, 0.3, 1)`),fi.current&&(fi.current.style.transition=`left 170ms cubic-bezier(0.16, 1, 0.3, 1), width 170ms cubic-bezier(0.16, 1, 0.3, 1)`),on(CE[qi+1]);return}}',
    ],
    [
      'Pager snap La transition speed',
      'La=(e,t)=>{let n=di.current;n&&(n.style.transition=t?`transform 240ms cubic-bezier(0.22, 1, 0.36, 1)`:`none`,n.style.transform=e===0?`translate3d(-${qi*100}%, 0, 0)`:`translate3d(calc(-${qi*100}% + ${e}px), 0, 0)`);let r=fi.current;if(r){if(r.style.transition=t?`left 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)`:`none`,',
      'La=(e,t)=>{let n=di.current;n&&(n.style.transition=t?`transform 170ms cubic-bezier(0.16, 1, 0.3, 1)`:`none`,n.style.transform=e===0?`translate3d(-${qi*100}%, 0, 0)`:`translate3d(calc(-${qi*100}% + ${e}px), 0, 0)`);let r=fi.current;if(r){if(r.style.transition=t?`left 170ms cubic-bezier(0.16, 1, 0.3, 1), width 170ms cubic-bezier(0.16, 1, 0.3, 1)`:`none`,',
    ],
    [
      'DE fo stable ref (prevent timeupdate re-rendering all SongRows)',
      'wa=(0,L.useRef)(xa);(0,L.useEffect)(()=>{wa.current!==xa&&(wa.current=xa,Ca.setPickedIds([]))},[xa,Ca.setPickedIds]);',
      'wa=(0,L.useRef)(xa);wa._nxPlay=A;wa._nxToggle=oe;wa._nxIsPlaying=d;(0,L.useEffect)(()=>{wa.current!==xa&&(wa.current=xa,Ca.setPickedIds([]))},[xa,Ca.setPickedIds]);',
    ],
    [
      'DE fo use stable wa._nxPlay ref and resume when active track is paused',
      'fo=(0,L.useCallback)((e,t,n)=>{Ca.suppressNextClickRef.current||(Ca.pickMode?Ca.togglePicked(e):t?(Xn(!0),qn(!0)):A(e,n))},[A,Ca.pickMode,Ca.togglePicked,Ca.suppressNextClickRef])',
      'fo=(0,L.useCallback)((e,t,n)=>{Ca.suppressNextClickRef.current||(Ca.pickMode?Ca.togglePicked(e):t?(wa._nxIsPlaying?(Xn(!0),qn(!0)):wa._nxToggle?wa._nxToggle():wa._nxPlay&&wa._nxPlay(e,n)):wa._nxPlay&&wa._nxPlay(e,n))},[Ca.pickMode,Ca.togglePicked,Ca.suppressNextClickRef])',
    ],
    [
      'DE Audiobook row tap resume when active track is paused',
      'onClick:()=>{Ca.suppressNextClickRef.current||(Ca.pickMode?Ca.togglePicked(e.id):r?(Xn(!0),qn(!0)):A(e.id,Hi))}',
      'onClick:()=>{Ca.suppressNextClickRef.current||(Ca.pickMode?Ca.togglePicked(e.id):r?(d?(Xn(!0),qn(!0)):oe?oe():A(e.id,Hi)):A(e.id,Hi))}',
    ],
    [
      'xr immediate track highlight on tap',
      't&&t.length>0?ae(t):ie.includes(e)||ae(t=>[...t,e]);let c=$7(a.name),',
      't&&t.length>0?ae(t):ie.includes(e)||ae(t=>[...t,e]);oe(e);let c=$7(a.name),',
    ],
    // 59. PC & Desktop Audio Playback Reliability (vr unmute, xr/pr NotAllowedError handling, Pr recovery, vD live dimension sync)
    [
      'vD live nexus-pc-mode-change and storage sync',
      'let e=()=>{r(window.innerWidth||1280)};return e(),window.addEventListener(`resize`,e,{passive:!0}),window.addEventListener(`orientationchange`,e,{passive:!0}),()=>{window.removeEventListener(`resize`,e),window.removeEventListener(`orientationchange`,e)}',
      'let e=()=>{r(window.innerWidth||1280)},n=()=>{t(_D())};return e(),window.addEventListener(`resize`,e,{passive:!0}),window.addEventListener(`orientationchange`,e,{passive:!0}),window.addEventListener(`nexus-pc-mode-change`,n),window.addEventListener(`storage`,n),()=>{window.removeEventListener(`resize`,e),window.removeEventListener(`orientationchange`,e),window.removeEventListener(`nexus-pc-mode-change`,n),window.removeEventListener(`storage`,n)}',
    ],
    [
      'vr ensure audio element is unmuted when volume > 0',
      'let r=hr(),i=e!=null&&e.skipFadeIn||!we.current.fadeInEnabled?0:we.current.fadeInMs,a=n?Math.min(r,t.volume):i>0&&r>0?0:r;t.volume=a,await t.play(),i>0&&r>a?_r(a,r,i):t.volume=r',
      'let r=hr(),i=e!=null&&e.skipFadeIn||!we.current.fadeInEnabled?0:we.current.fadeInMs,a=n?Math.min(r,t.volume):i>0&&r>0?0:r;r>0&&t.muted&&(t.muted=!1),t.volume=a,await t.play(),i>0&&r>a?_r(a,r,i):t.volume=r',
    ],
    [
      'xr m9 missing file state reset',
      'if(f=await m9(a),I.current!==o)return;if(!f){U(`Unable to read audio file.`);return}',
      'if(f=await m9(a),I.current!==o)return;if(!f){B(!1),U(`Unable to read audio file.`);return}',
    ],
    [
      'xr NotAllowedError & playback catch guard (do not fall back to FFmpeg WASM on autoplay block)',
      'try{if(await vr({skipFadeIn:!!(n!=null&&n.gaplessAdvance)}),I.current!==o)return;qe.current!==null&&h.readyState>=1&&(h.currentTime=qe.current,V(qe.current),qe.current=null),B(!0)}catch(t){if(I.current!==o)return;if(!(t instanceof DOMException&&t.name===`AbortError`)&&!u&&!R.current.has(e)){pr(e);return}B(!1)}',
      'try{if(await vr({skipFadeIn:!!(n!=null&&n.gaplessAdvance)}),I.current!==o)return;qe.current!==null&&h.readyState>=1&&(h.currentTime=qe.current,V(qe.current),qe.current=null),B(!0)}catch(t){if(I.current!==o)return;if(t instanceof DOMException&&t.name===`NotAllowedError`){B(!1),U(`Click Play to start audio`);return}if(!(t instanceof DOMException&&t.name===`AbortError`)&&!u&&!R.current.has(e)){pr(e);return}B(!1)}',
    ],
    [
      'pr NotAllowedError retryable handling',
      '}catch(e){if(window.clearTimeout(a),i.signal.aborted||e instanceof DOMException&&e.name===`AbortError`)return;I.current===r&&(B(!1),U(e instanceof Error?e.message:`Unable to play this audio format.`))}',
      '}catch(t){if(window.clearTimeout(a),i.signal.aborted||t instanceof DOMException&&t.name===`AbortError`)return;if(t instanceof DOMException&&t.name===`NotAllowedError`){R.current.delete(e),I.current===r&&(B(!1),U(`Click Play to start audio`));return}I.current===r&&(B(!1),U(t instanceof Error?t.message:`Unable to play this audio format.`))}',
    ],
    [
      'Pr togglePlayPause resilient recovery on error or blocked play',
      'let Pr=()=>{let e=P.current;if(!e||!z){let e=Vn.filter(e=>{var t;return!((t=We.current[e.id])!=null&&t.isAudiobook)}),t=e[0]||Vn[0];if(t){let n=(e.length>0?e:Vn).map(e=>e.id);xr(t.id,n)}}else e.getAttribute(`src`)?e.paused||Ae.current?vr():yr():xr(z)}',
      'let Pr=()=>{let e=P.current;if(!e||!z){let e=Vn.filter(e=>{var t;return!((t=We.current[e.id])!=null&&t.isAudiobook)}),t=e[0]||Vn[0];if(t){let n=(e.length>0?e:Vn).map(e=>e.id);xr(t.id,n)}}else e.getAttribute(`src`)&&!e.error?e.paused||Ae.current?vr().catch(err=>{if(err instanceof DOMException&&err.name===`NotAllowedError`){B(!1),U(`Click Play to start audio`);return}if(!(err instanceof DOMException&&err.name===`AbortError`)&&Cn.current)xr(Cn.current)}):yr():xr(z)}',
    ],
    // 60. Bulletproof Backup Export & Restore across Web, Iframes, Android APK, Electron PC & Offline HTML
    [
      'P9 chunked Android backup download & native share helper',
      'async function P9(e,t,n=`application/json`){let r=b9();if(!(r!=null&&r.saveTextFileToDownloads))return{saved:!1};try{let i=await r.saveTextFileToDownloads({fileName:e,content:t,mimeType:n});return{saved:!!(i!=null&&i.saved),location:i==null?void 0:i.location}}catch{return{saved:!1}}}',
      'async function P9(e,t,n=`application/json`){let r=b9();if(!(r!=null&&r.saveTextFileToDownloads))return{saved:!1};try{if(typeof t==`string`&&t.length>900000&&r.beginNativeFileWrite&&r.appendNativeFileChunk&&typeof TextEncoder<`u`){let o=await r.beginNativeFileWrite();if(o&&o.sessionId){let b=new TextEncoder().encode(t),ok=!0;for(let p=0;p<b.length;p+=262144){let ck=await r.appendNativeFileChunk({sessionId:o.sessionId,base64Chunk:I9(b.subarray(p,Math.min(p+262144,b.length)))});if(!(ck&&ck.ok)){ok=!1;break}}if(ok){let s=await r.saveTextFileToDownloads({fileName:e,sessionId:o.sessionId,mimeType:n});if(s&&s.saved)return{saved:!0,location:s.location}}}}let i=await r.saveTextFileToDownloads({fileName:e,content:t,mimeType:n});return{saved:!!(i!=null&&i.saved),location:i==null?void 0:i.location,error:i==null?void 0:i.error}}catch(err){return{saved:!1,error:err&&err.message?err.message:`Export failed`}}}async function __nxShareTextFile(e,t,n=`application/json`){let r=b9();if(!(r!=null&&r.shareTextFile))return!1;try{let i=await r.shareTextFile({fileName:e,content:t,mimeType:n});return!!(i&&i.shared)}catch{return!1}}',
    ],
    [
      'x7/S7 expand backup scope with universeImages & all nexus/symphony/kurodeck settings',
      'var x7=[`symphony_queue_ids_v1`,`symphony_last_track_id_v1`,`symphony_active_workspace_v1`,`symphony_audiobook_speed_v1`,`symphony_audio_engine_settings_v1`],S7=[`wallpaperConfig`,`activePdfTheme`,`savedLinks`,`customVoiceReaders`,`activeVoiceReaderId`,`ttsServerUrl`,`gestureLockSettings`,`permissions`];',
      'var x7=[`symphony_queue_ids_v1`,`symphony_last_track_id_v1`,`symphony_active_workspace_v1`,`symphony_audiobook_speed_v1`,`symphony_audio_engine_settings_v1`,`nexus_diy_theme_v1`,`nexus_letter_theme_v1`,`nexus_line_theme_v1`,`nexus_data_mode_v1`,`nexus_pc_desktop_mode_v1`,`symphony_device_layout_mode_v1`,`nexus_player_dimension_v1`,`nexus_play_log_v1`,`nexus_most_played_period_v1`,`nexus_media_progress_v1`,`nexus_last_media_v1`,`nexus_video_favorites_v1`,`nexus_video_favorites_meta_v1`,`nexus_video_history_v1`,`nexus_clock_songs_v1`,`nexus_clock_alarms_v1`,`nexus_clock_prefs_v1`,`nexus_quick_hub_collapsed_v1`,`nexus_include_phone_videos_v1`,`nexus_lock_screen_prefs_v1`,`nexus_monthly_recap_v1`,`kurodeck_files_group_by`,`kurodeck_files_show_groups`,`kurodeck_ignore_track_art`,`kurodeck_pdf_sound`,`symphony_player_fullbleed`,`symphony_video_view_v1`,`symphony_video_sort_v1`],S7=[`wallpaperConfig`,`activePdfTheme`,`savedLinks`,`customVoiceReaders`,`activeVoiceReaderId`,`ttsServerUrl`,`gestureLockSettings`,`permissions`,`universeImages`];',
    ],
    [
      'T7 resilient & complete backup serialization + Export Modal helper',
      'async function T7(){let[e,t,n]=await Promise.all([y5(m5.PLAYLISTS),y5(m5.PDF_STATES),y5(m5.TRACK_META)]),r={};for(let e of S7)try{let t=await _5(e);t!==void 0&&(r[e]=t)}catch{}let i=[];for(let e of n){let{coverBlob:t,...n}=e,r={...n};if(t&&t.size>0&&t.size<=524288)try{r.coverDataUrl=await C7(t)}catch{}i.push(r)}let a={};if(typeof localStorage<`u`)for(let e of x7)try{let t=localStorage.getItem(e);t!==null&&(a[e]=t)}catch{}return JSON.stringify({version:1,app:`NEXUS #1`,exportedAt:Date.now(),kv:r,localStorage:a,playlists:e,pdfStates:t,trackMeta:i})}',
      'async function T7(){let[e,t,n,fb]=await Promise.all([y5(m5.PLAYLISTS).catch(()=>[]),y5(m5.PDF_STATES).catch(()=>[]),y5(m5.TRACK_META).catch(()=>[]),y5(m5.FALLBACK_FILES).catch(()=>[])]),r={};for(let k of S7)try{let v=await _5(k);v!==void 0&&(r[k]=v)}catch{}let i=[],coverBytes=0;for(let row of n){if(!row||typeof row.id!=`string`)continue;let{coverBlob:cb,...rest}=row,out={...rest};if(cb&&typeof cb.size==`number`&&cb.size>0&&cb.size<=524288&&coverBytes<8388608&&typeof Blob<`u`&&cb instanceof Blob){try{let du=await C7(cb);if(du){out.coverDataUrl=du;coverBytes+=du.length}}catch{}}i.push(out)}let a={};if(typeof localStorage<`u`){let keys=new Set(x7);try{for(let idx=0;idx<localStorage.length;idx++){let k=localStorage.key(idx);if(k&&(k.startsWith(`nexus_`)||k.startsWith(`symphony_`)||k.startsWith(`kurodeck_`)))keys.add(k)}}catch{}for(let k of keys)try{let v=localStorage.getItem(k);v!==null&&(a[k]=v)}catch{}}let mf=Array.isArray(fb)?fb.slice(0,4000).map(x=>({id:x.id,name:x.name,relativePath:x.relativePath||x.name,folderPath:x.folderPath||``,category:x.category,extension:x.extension,mimeType:x.mimeType,size:x.size,lastModified:x.lastModified})):[];let payload={version:1,app:`NEXUS #1`,exportedAt:Date.now(),kv:r,localStorage:a,playlists:e,pdfStates:t,trackMeta:i,libraryManifest:mf};try{return JSON.stringify(payload)}catch{for(let item of i)delete item.coverDataUrl;return JSON.stringify(payload)}}function __nxOpenBackupExportModal(opts){if(typeof document>`u`)return;let prev=document.getElementById(`nexus-backup-export-overlay`);if(prev)prev.remove();let{content,fileName,mimeType,stats,onToast}=opts,blob=new Blob([content],{type:mimeType||`application/json;charset=utf-8`}),blobUrl=URL.createObjectURL(blob),serverUrl=null,kb=content.length>=1048576?(content.length/1048576).toFixed(2)+` MB`:Math.max(1,Math.round(content.length/1024))+` KB`;let ov=document.createElement(`div`);ov.id=`nexus-backup-export-overlay`;ov.setAttribute(`data-nexus-modal`,`true`);ov.setAttribute(`role`,`dialog`);ov.setAttribute(`aria-modal`,`true`);ov.setAttribute(`aria-label`,`Export Library Backup`);ov.style.cssText=`position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,0.82);backdrop-filter:blur(12px);`;let panel=document.createElement(`div`);panel.style.cssText=`width:100%;max-width:460px;border-radius:20px;border:1px solid rgba(255,255,255,0.16);background:#0c0d11;color:#f4f4f5;padding:20px;box-shadow:24px 64px rgba(0,0,0,0.75);font-family:inherit;max-height:90dvh;overflow-y:auto;`;let cleanup=()=>{try{URL.revokeObjectURL(blobUrl)}catch{}window.removeEventListener(`keydown`,onKey);ov.remove()};let onKey=ev=>{if(ev.key===`Escape`)cleanup()};window.addEventListener(`keydown`,onKey);ov.addEventListener(`click`,ev=>{if(ev.target===ov)cleanup()});let hdr=document.createElement(`div`);hdr.style.cssText=`display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;`;let ttl=document.createElement(`h3`);ttl.textContent=opts.isHtml?`Offline HTML Ready`:`Library Backup Ready`;ttl.style.cssText=`margin:0;font-size:17px;font-weight:700;color:#fff;`;let xbtn=document.createElement(`button`);xbtn.type=`button`;xbtn.textContent=`Close`;xbtn.style.cssText=`border-radius:10px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.06);color:#e4e4e7;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;`;xbtn.onclick=cleanup;hdr.appendChild(ttl);hdr.appendChild(xbtn);panel.appendChild(hdr);let info=document.createElement(`p`);info.style.cssText=`margin:0 0 14px;font-size:13px;line-height:1.5;color:#a1a1aa;`;info.textContent=opts.isHtml?`${fileName} (${kb}) is ready to save.`:`${fileName} (${kb})${stats?` · ${stats.playlists} playlist(s), ${stats.tracks} track(s), ${stats.pdfs} PDF(s), & all themes/settings`:``}.`;panel.appendChild(info);let statusEl=document.createElement(`p`);statusEl.style.cssText=`margin:0 0 12px;font-size:12px;color:#34d399;min-height:16px;`;statusEl.textContent=opts.statusText||``;panel.appendChild(statusEl);let grid=document.createElement(`div`);grid.style.cssText=`display:grid;grid-template-columns:1fr;gap:8px;`;let mkBtn=(label,bg,fg,bd)=>{let b=document.createElement(`button`);b.type=`button`;b.textContent=label;b.style.cssText=`min-height:44px;width:100%;border-radius:12px;border:1px solid ${bd};background:${bg};color:${fg};font-size:13px;font-weight:700;cursor:pointer;padding:10px 14px;text-align:center;`;return b};let dlBtn=mkBtn(opts.isHtml?`Download ${fileName}`:`Download ${fileName}`,`#10b981`,`#042f2e`,`rgba(16,185,129,0.5)`);dlBtn.onclick=()=>{let a=document.createElement(`a`);a.href=serverUrl||blobUrl;a.download=fileName;a.style.display=`none`;document.body.appendChild(a);a.click();a.remove();statusEl.textContent=`Download triggered (${fileName}). Check your Downloads folder.`;onToast&&onToast(`Exported ${fileName}`)};grid.appendChild(dlBtn);if(typeof window.showSaveFilePicker==`function`){let saBtn=mkBtn(`Save File As… (Choose Folder)`,`rgba(255,255,255,0.08)`,`#f4f4f5`,`rgba(255,255,255,0.18)`);saBtn.onclick=async()=>{try{let h=await window.showSaveFilePicker({suggestedName:fileName,types:[{description:opts.isHtml?`HTML File`:`NEXUS Backup JSON`,accept:opts.isHtml?{"text/html":[`.html`]}:{"application/json":[`.json`]}}]});let w=await h.createWritable();await w.write(content);await w.close();statusEl.textContent=`Saved ${fileName} to chosen location.`;onToast&&onToast(`Saved ${fileName}`)}catch(err){if(err&&err.name===`AbortError`)return;statusEl.style.color=`#fbbf24`;statusEl.textContent=`Direct Save As is restricted in this frame — use Download or Copy JSON below.`}};grid.appendChild(saBtn)}if(x9()||(typeof navigator<`u`&&typeof navigator.share==`function`)){let shBtn=mkBtn(`Share / Send Backup File`,`rgba(56,189,248,0.14)`,`#bae6fd`,`rgba(56,189,248,0.35)`);shBtn.onclick=async()=>{if(x9()){let ok=await __nxShareTextFile(fileName,content,mimeType||`application/json`);statusEl.textContent=ok?`Opened Android Share sheet.`:`Share canceled.`;return}try{let f=new File([content],fileName,{type:mimeType||`application/json`});if(navigator.canShare&&!navigator.canShare({files:[f]}))await navigator.share({title:fileName,text:content.slice(0,250000)});else await navigator.share({title:fileName,files:[f]});statusEl.textContent=`Shared ${fileName}.`}catch(err){if(!(err&&err.name===`AbortError`))statusEl.textContent=`Share unavailable here — use Download or Copy.`}};grid.appendChild(shBtn)}let cpBtn=mkBtn(opts.isHtml?`Copy HTML to Clipboard`:`Copy Backup JSON to Clipboard`,`rgba(245,158,11,0.14)`,`#fde68a`,`rgba(245,158,11,0.35)`);cpBtn.onclick=async()=>{let copied=!1;try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(content);copied=!0}}catch{}if(!copied){try{let ta=document.createElement(`textarea`);ta.value=content;ta.style.cssText=`position:fixed;left:-9999px;top:0;opacity:0;`;document.body.appendChild(ta);ta.focus();ta.select();copied=document.execCommand(`copy`);ta.remove()}catch{}}if(copied){cpBtn.textContent=`Copied Backup to Clipboard!`;statusEl.textContent=`Copied full backup (${kb}) to clipboard.`;onToast&&onToast(`Copied backup to clipboard`)}else{statusEl.style.color=`#fbbf24`;statusEl.textContent=`Use Show Raw Text below to copy manually.`}};grid.appendChild(cpBtn);let rawWrap=document.createElement(`div`);rawWrap.style.cssText=`display:none;margin-top:8px;`;let rawTa=document.createElement(`textarea`);rawTa.readOnly=!0;rawTa.value=content;rawTa.style.cssText=`width:100%;height:110px;border-radius:10px;border:1px solid rgba(255,255,255,0.16);background:#050507;color:#d4d4d8;font-family:monospace;font-size:11px;padding:8px;resize:vertical;`;rawTa.onclick=()=>rawTa.select();rawWrap.appendChild(rawTa);let tgBtn=mkBtn(`Show / Select Raw Backup Text`,`rgba(255,255,255,0.04)`,`#a1a1aa`,`rgba(255,255,255,0.12)`);tgBtn.onclick=()=>{let open=rawWrap.style.display!==`none`;rawWrap.style.display=open?`none`:`block`;tgBtn.textContent=open?`Show / Select Raw Backup Text`:`Hide Raw Backup Text`;if(!open)rawTa.select()};grid.appendChild(tgBtn);panel.appendChild(grid);panel.appendChild(rawWrap);ov.appendChild(panel);document.body.appendChild(ov);if(typeof window.location<`u`&&/^https?:/i.test(window.location.protocol)&&content.length<=20000000){fetch(`/api/backup/stage`,{method:`POST`,headers:{"Content-Type":`application/json`},body:JSON.stringify({fileName,content,mimeType:mimeType||`application/json`})}).then(r=>r.ok?r.json():null).then(d=>{if(d&&d.url)serverUrl=d.url}).catch(()=>{})}}',
    ],
    [
      'E7 restore all settings, themes & v1/v2 backup formats',
      'async function E7(e){let t;try{t=JSON.parse(e)}catch{throw Error(`Invalid backup file — expected JSON`)}if(!t||typeof t!=`object`)throw Error(`Invalid backup format`);let n=t;if(n.version!==1)throw Error(`Unsupported backup version`);if(n.kv&&typeof n.kv==`object`)for(let e of S7)e in n.kv&&n.kv[e]!==void 0&&await v5(e,e===`activePdfTheme`&&typeof n.kv[e]==`string`?c5(n.kv[e]):n.kv[e]);let r=0;if(Array.isArray(n.playlists))for(let e of n.playlists)e&&typeof e.id==`string`&&typeof e.name==`string`&&Array.isArray(e.trackIds)&&(await b5(m5.PLAYLISTS,{...e,trackIds:e.trackIds.filter(e=>typeof e==`string`)}),r++);let i=0;if(Array.isArray(n.pdfStates))for(let e of n.pdfStates)e&&typeof e.id==`string`&&(await b5(m5.PDF_STATES,e),i++);let a=0;if(Array.isArray(n.trackMeta))for(let e of n.trackMeta){if(!e||typeof e.id!=`string`)continue;let{coverDataUrl:t,...n}=e,r=t?w7(t):void 0,i={...n,id:e.id,playCount:typeof e.playCount==`number`?e.playCount:0,lastPlayedAt:typeof e.lastPlayedAt==`number`?e.lastPlayedAt:0,addedAt:typeof e.addedAt==`number`?e.addedAt:Date.now(),isFavorite:!!e.isFavorite,...r?{coverBlob:r}:{}};await b5(m5.TRACK_META,i),a++}if(typeof localStorage<`u`&&n.localStorage&&typeof n.localStorage==`object`)for(let e of x7){let t=n.localStorage[e];if(typeof t==`string`)try{localStorage.setItem(e,t)}catch{}}return{playlistsRestored:r,tracksRestored:a,pdfsRestored:i}}',
      'async function E7(e){let t;try{t=JSON.parse(e)}catch{throw Error(`Invalid backup file — expected JSON`)}if(!t||typeof t!=`object`)throw Error(`Invalid backup format`);let n=t;if(n.version!==1&&n.version!==2)throw Error(`Unsupported backup version`);if(n.kv&&typeof n.kv==`object`)for(let e of S7)if(e in n.kv&&n.kv[e]!==void 0)try{await v5(e,e===`activePdfTheme`&&typeof n.kv[e]==`string`?c5(n.kv[e]):n.kv[e])}catch{}let r=0;if(Array.isArray(n.playlists))for(let e of n.playlists)if(e&&typeof e.id==`string`&&typeof e.name==`string`&&Array.isArray(e.trackIds))try{await b5(m5.PLAYLISTS,{...e,trackIds:e.trackIds.filter(e=>typeof e==`string`)}),r++}catch{}let i=0;if(Array.isArray(n.pdfStates))for(let e of n.pdfStates)if(e&&typeof e.id==`string`)try{await b5(m5.PDF_STATES,e),i++}catch{}let a=0;if(Array.isArray(n.trackMeta))for(let e of n.trackMeta){if(!e||typeof e.id!=`string`)continue;try{let{coverDataUrl:t,...rest}=e,r=t?w7(t):void 0,it={...rest,id:e.id,playCount:typeof e.playCount==`number`?e.playCount:0,lastPlayedAt:typeof e.lastPlayedAt==`number`?e.lastPlayedAt:0,addedAt:typeof e.addedAt==`number`?e.addedAt:Date.now(),isFavorite:!!e.isFavorite,...r?{coverBlob:r}:{}};await b5(m5.TRACK_META,it),a++}catch{}}if(typeof localStorage<`u`&&n.localStorage&&typeof n.localStorage==`object`)for(let[k,v]of Object.entries(n.localStorage))if(typeof v==`string`&&(x7.includes(k)||k.startsWith(`nexus_`)||k.startsWith(`symphony_`)||k.startsWith(`kurodeck_`)))try{localStorage.setItem(k,v)}catch{}if(Array.isArray(n.libraryManifest)&&typeof window<`u`&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.hydrateVideoFavoritesFromManifest)try{window.__NEXUS_HUB__.hydrateVideoFavoritesFromManifest(n.libraryManifest)}catch{}return{playlistsRestored:r,tracksRestored:a,pdfsRestored:i}}',
    ],
    [
      'ur & dr reliable multi-channel export & live post-restore theme refresh',
      'ur=async()=>{try{let e=await T7(),t=`symphony-no-9-backup-${new Date().toISOString().slice(0,10)}.json`;if(x9()){let n=await P9(t,e,`application/json`);if(n.saved){U(`Backup saved to ${n.location||t}`);return}}let n=new Blob([e],{type:`application/json;charset=utf-8`}),r=URL.createObjectURL(n),i=document.createElement(`a`);i.href=r,i.download=t,i.style.display=`none`,document.body.appendChild(i),i.click(),i.remove(),setTimeout(()=>URL.revokeObjectURL(r),1e4),U(`Exported backup (${t})`)}catch{U(`Could not export library backup`)}},dr=async e=>{try{let t=await E7(await e.text()),[n,r,i,a,o,s,c,l,u,d,f]=await Promise.all([E5(),M5(),F5(),H5(),J5(),Z5(),n7(),i7(),o7(),A5(),c7()]);We.current=r,D(n),j(r),N(i),ut(a),vt(o),St(s),Pt(c),It(l),Ht(u),nn(d),Gt(f),U(`Restored ${t.playlistsRestored} playlist(s), ${t.tracksRestored} track(s), and ${t.pdfsRestored} PDF state(s)`)}catch(e){U(e instanceof Error?e.message:`Could not restore backup file`)}}',
      'ur=async()=>{try{let e=await T7(),t=`nexus-1-backup-${new Date().toISOString().slice(0,10)}.json`,parsed=(()=>{try{return JSON.parse(e)}catch{return null}})(),stats=parsed?{playlists:Array.isArray(parsed.playlists)?parsed.playlists.length:0,tracks:Array.isArray(parsed.trackMeta)?parsed.trackMeta.length:0,pdfs:Array.isArray(parsed.pdfStates)?parsed.pdfStates.length:0}:null;if(x9()){let n=await P9(t,e,`application/json`);if(n.saved){U(`Backup saved to ${n.location||t}`);return}__nxOpenBackupExportModal({content:e,fileName:t,mimeType:`application/json`,stats,onToast:U,statusText:n.error?`Direct download blocked (${n.error}) — use Share or Copy below.`:`Use Share or Copy JSON to save your backup.`});return}let desk=typeof window<`u`?window.__NEXUS_DESKTOP__:null;if(desk&&desk.saveTextFile){let dRes=await desk.saveTextFile(t,e,`application/json`);if(dRes&&dRes.saved){U(`Backup saved to ${dRes.filePath||t}`);return}if(dRes&&dRes.canceled){U(`Backup export canceled`);return}}let n=new Blob([e],{type:`application/json;charset=utf-8`}),r=URL.createObjectURL(n),i=document.createElement(`a`);i.href=r,i.download=t,i.style.display=`none`,document.body.appendChild(i),i.click(),i.remove(),setTimeout(()=>URL.revokeObjectURL(r),1e4),U(`Backup ready (${t})`),__nxOpenBackupExportModal({content:e,fileName:t,mimeType:`application/json`,stats,onToast:U,statusText:`Download started. If your browser blocked it, click Download or Copy below.`})}catch(err){U(err instanceof Error&&err.message?`Backup error: ${err.message}`:`Could not export library backup`)}} ,dr=async e=>{try{let t=await E7(await e.text()),[n,r,i,a,o,s,c,l,u,d,f]=await Promise.all([E5(),M5(),F5(),H5(),J5(),Z5(),n7(),i7(),o7(),A5(),c7()]);We.current=r,D(n),j(r),N(i),ut(a),vt(o),St(s),Pt(c),It(l),Ht(u),nn(d),Gt(f),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.refreshAfterBackupRestore&&window.__NEXUS_HUB__.refreshAfterBackupRestore(),U(`Restored ${t.playlistsRestored} playlist(s), ${t.tracksRestored} track(s), and ${t.pdfsRestored} PDF state(s)`)}catch(e){U(e instanceof Error?e.message:`Could not restore backup file`)}}',
    ],
    [
      'Bn offline HTML export works on Android, Electron PC, HTTP & offline file://',
      'Bn=(0,L.useCallback)(async()=>{for(let e of[`/api/download-html`,`/symphony-no-9.html`])try{let t=await fetch(e);if(t.ok){let e=await t.text();if(e.includes(`<div id="root">`)){let t=new Blob([e],{type:`text/html;charset=utf-8`}),n=URL.createObjectURL(t),r=document.createElement(`a`);r.href=n,r.download=`nexus-1.html`,r.style.display=`none`,document.body.appendChild(r),r.click(),r.remove(),setTimeout(()=>URL.revokeObjectURL(n),1e4),U(`Downloading nexus-1.html`);return}}}catch{}U(`Run "npm run build:html" to refresh standalone HTML bundle`)},[U])',
      'Bn=(0,L.useCallback)(async()=>{let htmlOut=null;for(let e of[`/api/download-html`,`/symphony-no-9.html`])try{let t=await fetch(e);if(t.ok){let txt=await t.text();if(txt.includes(`<div id="root">`)){htmlOut=txt;break}}}catch{}if(!htmlOut&&typeof document<`u`&&document.documentElement){try{htmlOut=`<!doctype html>\\n`+document.documentElement.outerHTML}catch{}}if(!htmlOut){U(`Could not prepare offline HTML`);return}if(x9()){let res=await P9(`nexus-1.html`,htmlOut,`text/html`);if(res.saved){U(`Saved nexus-1.html to ${res.location||`Downloads`}`);return}}let desk=typeof window<`u`?window.__NEXUS_DESKTOP__:null;if(desk&&desk.saveTextFile){let dRes=await desk.saveTextFile(`nexus-1.html`,htmlOut,`text/html`);if(dRes&&dRes.saved){U(`Saved nexus-1.html to ${dRes.filePath||`disk`}`);return}if(dRes&&dRes.canceled)return}let t=new Blob([htmlOut],{type:`text/html;charset=utf-8`}),n=URL.createObjectURL(t),r=document.createElement(`a`);r.href=n,r.download=`nexus-1.html`,r.style.display=`none`,document.body.appendChild(r),r.click(),r.remove(),setTimeout(()=>URL.revokeObjectURL(n),1e4),U(`Downloading nexus-1.html`)},[U])',
    ],
    [
      'vT Restore Backup broad file picker accept filter',
      'accept:`application/json,.json`,className:`hidden`,onChange:e=>{var t;let n=(t=e.target.files)==null?void 0:t[0];n&&(x(n),e.target.value=``)}})]})]})]})})}',
      'accept:`.json,application/json,text/plain`,className:`hidden`,onChange:e=>{var t;let n=(t=e.target.files)==null?void 0:t[0];n&&(x(n),e.target.value=``)}})]})]})]})})}',
    ],
    [
      'Player Settings direct Export Backup & Restore Backup quick actions',
      'children:[(0,$.jsx)(ze,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-cyan-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-white`,children:`Download Offline HTML`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-cyan-200/80`,children:`Save self-contained nexus-1.html to your device`})]})]}),(0,$.jsx)(Me,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-cyan-300`})]})',
      'children:[(0,$.jsx)(ze,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-cyan-300`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-white`,children:`Download Offline HTML`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-cyan-200/80`,children:`Save self-contained nexus-1.html to your device`})]})]}),(0,$.jsx)(Me,{className:`nexus-ps-ic-c2 h-4 w-4 shrink-0 text-cyan-300`})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.triggerExportBackup&&window.__NEXUS_HUB__.triggerExportBackup()},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 transition-all`,children:[(0,$.jsx)(Me,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Export Backup`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let inp=document.createElement(`input`);inp.type=`file`,inp.accept=`.json,application/json,text/plain`,inp.style.display=`none`,inp.onchange=()=>{let f=inp.files&&inp.files[0];f&&(sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.triggerImportBackup&&window.__NEXUS_HUB__.triggerImportBackup(f)),inp.remove()},document.body.appendChild(inp),inp.click()},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 transition-all`,children:[(0,$.jsx)(Zt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Restore Backup`})]})]})',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // 61. Video Player DIY & Cyber HUD Theme (matches user reference; gated on data-nx-console="on" so Original Default stays untouched)
  const vidReticleJsx = (cls) =>
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 42 42`,fill:`none`,className:`nexus-vid-hud-only nexus-vid-reticle-svg ' +
    cls +
    '`,children:[' +
    '(0,$.jsx)(`path`,{d:`M4 13V4h9M29 4h9v9M38 29v9h-9M13 38H4v-9`,stroke:`currentColor`,strokeWidth:1.6,strokeLinecap:`square`}),' +
    '(0,$.jsx)(`path`,{d:`M4 8.5h4.5M8.5 4v4.5M33.5 4v4.5M38 8.5h-4.5M38 33.5h-4.5M33.5 38v-4.5M8.5 38v-4.5M4 33.5h4.5`,stroke:`currentColor`,strokeWidth:0.9,opacity:0.62}),' +
    '(0,$.jsx)(`path`,{d:`M16 4h10M16 38h10M4 16v10M38 16v10`,stroke:`currentColor`,strokeWidth:0.7,opacity:0.32})' +
    ']}),';

  const vidOctSvgJsx = (strokeExpr, fillExpr = 'rgba(6,12,18,0.68)') =>
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 44 40`,preserveAspectRatio:`none`,fill:`none`,className:`nexus-vid-hud-only nexus-vid-tool-svg`,children:[' +
    '(0,$.jsx)(`polygon`,{points:`9,1.5 35,1.5 42.5,9 42.5,31 35,38.5 9,38.5 1.5,31 1.5,9`,fill:`' +
    fillExpr +
    '`,style:{stroke:`' +
    strokeExpr +
    '`},strokeWidth:1.5}),' +
    '(0,$.jsx)(`path`,{d:`M1.5 11L11 1.5M33 38.5L42.5 29M33 1.5L42.5 11M1.5 29L11 38.5`,style:{stroke:`' +
    strokeExpr +
    '`},strokeWidth:2.6,strokeLinecap:`square`}),' +
    '(0,$.jsx)(`polygon`,{points:`11,4.5 33,4.5 39.5,11 39.5,29 33,35.5 11,35.5 4.5,29 4.5,11`,fill:`none`,style:{stroke:`' +
    strokeExpr +
    '`},strokeWidth:0.7,opacity:0.42})' +
    ']}),';

  const vidOctWideSvgJsx =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 120 40`,preserveAspectRatio:`none`,fill:`none`,className:`nexus-vid-hud-only nexus-vid-tool-svg`,children:[' +
    '(0,$.jsx)(`polygon`,{points:`10,1.5 110,1.5 118.5,10 118.5,30 110,38.5 10,38.5 1.5,30 1.5,10`,fill:`rgba(8,14,18,0.7)`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.5}),' +
    '(0,$.jsx)(`path`,{d:`M1.5 12L12 1.5M108 1.5L118.5 12M1.5 28L12 38.5`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.5,strokeLinecap:`square`}),' +
    '(0,$.jsx)(`path`,{d:`M102 38.5L118.5 22`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:2.8,strokeLinecap:`square`}),' +
    '(0,$.jsx)(`path`,{d:`M20 4.5h80M20 35.5h74`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:0.7,opacity:0.38})' +
    ']}),';

  const vidRotRingSvgJsx =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 42 42`,fill:`none`,className:`nexus-vid-hud-only nexus-vid-tool-svg`,children:[' +
    '(0,$.jsx)(`circle`,{cx:21,cy:21,r:19,fill:`rgba(4,14,22,0.62)`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.6,strokeDasharray:`24 6 18 6 26 6 16 6`,strokeLinecap:`butt`}),' +
    '(0,$.jsx)(`circle`,{cx:21,cy:21,r:15.5,fill:`none`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:0.8,strokeDasharray:`8 12`,opacity:0.65}),' +
    '(0,$.jsx)(`path`,{d:`M21 1v3.2M21 37.8V41M1 21h3.2M37.8 21H41`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1.2,opacity:0.85})' +
    ']}),';

  const vidPlayConsoleSvgJsx =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 76 76`,fill:`none`,className:`nexus-vid-hud-only nexus-vid-play-svg`,children:[' +
    '(0,$.jsx)(`polygon`,{points:`23,3 53,3 73,23 73,53 53,73 23,73 3,53 3,23`,fill:`rgba(6,10,14,0.82)`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:2,strokeDasharray:`18 7 18 7 18 7 18 7`,opacity:0.95}),' +
    '(0,$.jsx)(`path`,{d:`M24 3H52M73 24V52M52 73H24M3 52V24`,style:{stroke:`var(--nx-c3, #ff2a85)`},strokeWidth:4.2,strokeLinecap:`square`,opacity:0.88}),' +
    '(0,$.jsx)(`polygon`,{points:`26,11 50,11 65,26 65,50 50,65 26,65 11,50 11,26`,fill:`rgba(20,18,8,0.68)`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.1}),' +
    '(0,$.jsx)(`polygon`,{points:`28,15 48,15 61,28 61,48 48,61 28,61 15,48 15,28`,fill:`none`,style:{stroke:`var(--nx-c1-hi, #fff9a6)`},strokeWidth:0.8,opacity:0.55}),' +
    '(0,$.jsx)(`path`,{d:`M11 27L27 11M49 11L65 27M65 49L49 65M27 65L11 49`,style:{stroke:`var(--nx-c1-hi, #fef08a)`},strokeWidth:2.6,strokeLinecap:`square`})' +
    ']})';

  const vidFitBoxSvgJsx =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 84 38`,preserveAspectRatio:`none`,fill:`none`,className:`nexus-vid-hud-only nexus-vid-fit-svg`,children:[' +
    '(0,$.jsx)(`polygon`,{points:`8,1.5 76,1.5 82.5,8 82.5,30 76,36.5 8,36.5 1.5,30 1.5,8`,fill:`rgba(14,14,8,0.68)`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.5}),' +
    '(0,$.jsx)(`path`,{d:`M1.5 11L11 1.5H20M64 1.5H73L82.5 11M82.5 27L73 36.5H64M20 36.5H11L1.5 27`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:2.8,strokeLinecap:`square`}),' +
    '(0,$.jsx)(`path`,{d:`M26 4.5h32M26 33.5h32`,style:{stroke:`var(--nx-c1-hi, #fef08a)`},strokeWidth:0.8,opacity:0.45})' +
    ']}),';

  const vidOuterFrameJsx =
    '(0,$.jsxs)(`div`,{"aria-hidden":`true`,className:`nexus-vid-hud-only nexus-vid-hud-frame`,children:[' +
    '(0,$.jsxs)(`svg`,{viewBox:`0 0 42 42`,fill:`none`,className:`nexus-vid-frame-c nexus-vid-frame-tl`,children:[' +
    '(0,$.jsx)(`path`,{d:`M1 42V14L14 1H42`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:3,strokeLinejoin:`miter`}),' +
    '(0,$.jsx)(`path`,{d:`M6 34V16L16 6H34`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1,opacity:0.65}),' +
    '(0,$.jsx)(`path`,{d:`M1 22L22 1`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1.2,opacity:0.32})' +
    ']}),' +
    '(0,$.jsxs)(`svg`,{viewBox:`0 0 42 42`,fill:`none`,className:`nexus-vid-frame-c nexus-vid-frame-tr`,children:[' +
    '(0,$.jsx)(`path`,{d:`M0 1H28L41 14V42`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:3,strokeLinejoin:`miter`}),' +
    '(0,$.jsx)(`path`,{d:`M8 6H26L36 16V34`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1,opacity:0.65}),' +
    '(0,$.jsx)(`path`,{d:`M20 1L41 22`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1.2,opacity:0.32})' +
    ']}),' +
    '(0,$.jsxs)(`svg`,{viewBox:`0 0 42 42`,fill:`none`,className:`nexus-vid-frame-c nexus-vid-frame-bl`,children:[' +
    '(0,$.jsx)(`path`,{d:`M1 0V28L14 41H42`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:3,strokeLinejoin:`miter`}),' +
    '(0,$.jsx)(`path`,{d:`M6 8V26L16 36H34`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1,opacity:0.65})' +
    ']}),' +
    '(0,$.jsxs)(`svg`,{viewBox:`0 0 42 42`,fill:`none`,className:`nexus-vid-frame-c nexus-vid-frame-br`,children:[' +
    '(0,$.jsx)(`path`,{d:`M0 41H28L41 28V0`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:3,strokeLinejoin:`miter`}),' +
    '(0,$.jsx)(`path`,{d:`M8 36H26L36 26V8`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1,opacity:0.65})' +
    ']}),' +
    '(0,$.jsx)(`div`,{className:`nexus-vid-frame-rail-t`}),' +
    '(0,$.jsx)(`div`,{className:`nexus-vid-frame-rail-b`}),' +
    '(0,$.jsx)(`div`,{className:`nexus-vid-frame-rail-l`}),' +
    '(0,$.jsx)(`div`,{className:`nexus-vid-frame-rail-r`}),' +
    '(0,$.jsx)(`div`,{className:`nexus-vid-frame-tick-r`}),' +
    '(0,$.jsx)(`div`,{className:`nexus-vid-frame-tick-l`})' +
    ']}),';

  for (const [label, orig, patch] of [
    [
      'CT Video progress Cyber HUD seekbar',
      'children:u===`Seek audio position`?[',
      'children:u===`Video progress`?[' +
        '(0,$.jsxs)(`div`,{className:`nexus-vid-hud-only nexus-vid-seek-wrap`,children:[' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-haz-tl`}),' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-haz-br`}),' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-ticks`}),' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-mag-bl`}),' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-mag-tr`}),' +
        '(0,$.jsxs)(`div`,{className:`nexus-vid-seek-shell`,children:[' +
        '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 22 28`,fill:`none`,className:`nexus-vid-seek-cap-l`,children:[' +
        '(0,$.jsx)(`path`,{d:`M21 8H10L3 14L10 20H21`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.8,strokeLinejoin:`miter`}),' +
        '(0,$.jsx)(`path`,{d:`M18 4H9L1 14L9 24H18`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1.2,opacity:0.78})' +
        ']}),' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-track`,children:' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-fill`,style:{width:`${g}%`}})' +
        '}),' +
        '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 22 28`,fill:`none`,className:`nexus-vid-seek-cap-r`,children:[' +
        '(0,$.jsx)(`path`,{d:`M1 8H12L19 14L12 20H1`,style:{stroke:`var(--nx-c2, #22d3ee)`},strokeWidth:1.8,strokeLinejoin:`miter`}),' +
        '(0,$.jsx)(`path`,{d:`M4 4H13L21 14L13 24H4`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1.2,opacity:0.78})' +
        ']}),' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-seek-thumb`,style:{left:`calc(16px + (100% - 32px) * ${g/100})`,transform:f?`translate(-50%, -50%) scale(1.18)`:`translate(-50%, -50%) scale(1)`},children:' +
        '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 28 28`,fill:`none`,style:{width:`100%`,height:`100%`},children:[' +
        '(0,$.jsx)(`polygon`,{points:`14,1.5 26.5,14 14,26.5 1.5,14`,fill:`rgba(4,12,20,0.88)`,style:{stroke:`var(--nx-c1, #ffe600)`},strokeWidth:1.7}),' +
        '(0,$.jsx)(`path`,{d:`M7.5 8L14 1.5L20.5 8M20.5 20L14 26.5L7.5 20`,style:{stroke:`var(--nx-c1-hi, #fff9a6)`},strokeWidth:2.1,strokeLinecap:`square`}),' +
        '(0,$.jsx)(`polygon`,{points:`14,6.5 20.5,10.2 20.5,17.8 14,21.5 7.5,17.8 7.5,10.2`,fill:`rgba(6,24,36,0.94)`,style:{stroke:`var(--nx-c2-hi, #67e8f9)`},strokeWidth:1.8}),' +
        '(0,$.jsx)(`circle`,{cx:14,cy:14,r:2.6,style:{fill:`var(--nx-c2-hi, #a5f3fc)`}})' +
        ']})' +
        '})' +
        ']})' +
        ']}),' +
        '(0,$.jsxs)(`div`,{className:`nexus-vid-orig-only relative flex h-11 w-full items-center`,children:[' +
        '(0,$.jsx)(`div`,{className:`relative h-1.5 w-full overflow-hidden rounded-full ${s}`,style:c,children:(0,$.jsx)(`div`,{className:`nexus-vid-orig-seek-fill h-full rounded-full`,style:{width:`${g}%`,backgroundColor:o}})}),' +
        '(0,$.jsx)(`div`,{className:`nexus-vid-orig-seek-thumb pointer-events-none absolute top-1/2 h-4 w-4 rounded-full border-2 shadow-md will-change-transform`,style:{left:`${g}%`,backgroundColor:o,borderColor:l,transform:f?`translate(-50%, -50%) scale(1.15)`:`translate(-50%, -50%) scale(1)`}})' +
        ']})' +
        ']:u===`Seek audio position`?[',
    ],
    [
      'uE fullscreen root active marker class (keeps PC sidebar behind fullscreen video)',
      'className:_e?`pointer-events-none fixed bottom-0 right-0 h-px w-px opacity-0 overflow-hidden`:`fixed inset-0 z-50 flex items-center justify-center bg-black text-white select-none touch-none overflow-hidden`',
      'className:_e?`pointer-events-none fixed bottom-0 right-0 h-px w-px opacity-0 overflow-hidden`:`nexus-vid-root-active fixed inset-0 z-50 flex items-center justify-center bg-black text-white select-none touch-none overflow-hidden`',
    ],
    [
      'uE Tap to Unlock class',
      'className:`absolute bottom-7 left-5 z-40 flex items-center gap-2 rounded-full border border-white/25 bg-black/75 px-4 py-2.5 text-xs font-semibold text-white shadow-xl backdrop-blur-md hover:bg-black/90`,children:[(0,$.jsx)(dt,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Tap to Unlock`})]}),!pe&&le&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 pt-3 pb-6 sm:px-5`,children:[',
      'className:`nexus-vid-unlock absolute bottom-7 left-5 z-40 flex items-center gap-2 rounded-full border border-white/25 bg-black/75 px-4 py-2.5 text-xs font-semibold text-white shadow-xl backdrop-blur-md hover:bg-black/90`,children:[(0,$.jsx)(dt,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Tap to Unlock`})]}),!pe&&le&&(0,$.jsxs)($.Fragment,{children:[' +
        vidOuterFrameJsx +
        '(0,$.jsxs)(`div`,{"data-hud-interactive":`true`,className:`nexus-vid-hud-top absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 pt-3 pb-6 sm:px-5`,children:[',
    ],
    [
      'uE header left back arrow, title & split chamfered badges',
      '(0,$.jsx)(`button`,{type:`button`,onClick:i,"aria-label":`Close video player`,className:`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(de,{className:`h-5 w-5`})}),(0,$.jsx)(`p`,{className:`truncate text-sm font-semibold tracking-tight text-white sm:text-base`,children:En}),Me.w>0&&Me.h>0||He?(0,$.jsxs)(`span`,{className:`shrink-0 rounded-md border border-white/20 bg-black/50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300`,children:[Me.w>0&&Me.h>0?Math.max(Me.w,Me.h)>=3800||Math.min(Me.w,Me.h)>=2100?`4K`:Math.max(Me.w,Me.h)>=2500?`2K`:`${Math.min(Me.w,Me.h)}p`:`VIDEO`,He?` · ${He.label.split(` `)[0]}`:Ie!=null&&Ie.hardwareAccelerated&&I!==`SW`?` · HW`:``]}):null',
      '(0,$.jsx)(`button`,{type:`button`,onClick:i,"aria-label":`Close video player`,className:`nexus-vid-back flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(de,{className:`h-5 w-5`})}),(0,$.jsx)(`p`,{className:`nexus-vid-title truncate text-sm font-semibold tracking-tight text-white sm:text-base`,children:En}),Me.w>0&&Me.h>0||He?(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`span`,{className:`nexus-vid-orig-only shrink-0 rounded-md border border-white/20 bg-black/50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300`,children:[Me.w>0&&Me.h>0?Math.max(Me.w,Me.h)>=3800||Math.min(Me.w,Me.h)>=2100?`4K`:Math.max(Me.w,Me.h)>=2500?`2K`:`${Math.min(Me.w,Me.h)}p`:`VIDEO`,He?` · ${He.label.split(` `)[0]}`:Ie!=null&&Ie.hardwareAccelerated&&I!==`SW`?` · HW`:``]}),(0,$.jsxs)(`span`,{className:`nexus-vid-hud-only nexus-vid-badge-grp`,children:[(0,$.jsx)(`span`,{className:`nexus-vid-badge`,children:Me.w>0&&Me.h>0?Math.max(Me.w,Me.h)>=3800||Math.min(Me.w,Me.h)>=2100?`4K`:Math.max(Me.w,Me.h)>=2500?`2K`:`${Math.min(Me.w,Me.h)}p`:`VIDEO`}),(He||(Ie!=null&&Ie.hardwareAccelerated&&I!==`SW`))&&(0,$.jsx)(`span`,{className:`nexus-vid-badge`,children:He?He.label.split(` `)[0]:`HW`})]})]}):null',
    ],
    [
      'uE header right 6 reticle buttons',
      '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1 sm:gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>void vn(),"aria-label":`Cast video`,title:`Cast / Screen Mirror`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(we,{className:`h-5 w-5`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(`audio`),"aria-label":`Audio & Equalizer`,title:`Audio Track & Equalizer`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(_t,{className:`h-5 w-5`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`),"aria-label":`Subtitles & upload subtitle file`,title:`Subtitles (.srt, .vtt, .ass)`,className:`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors ${Qt?`bg-sky-500/25 text-sky-300`:`text-white hover:bg-white/15`}`,children:[(0,$.jsx)(Ce,{className:`h-5 w-5`}),Qt&&(0,$.jsx)(`span`,{className:`absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-sky-400`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:pn,"aria-label":`Decoder mode ${I}`,title:`Switch Decoder (HW / HW+ / SW)`,className:`flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 font-mono text-xs font-bold tracking-wider text-white hover:bg-white/15`,children:I}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(`menu`),"aria-label":`More video options`,title:`More Options`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(Ne,{className:`h-5 w-5`})})]})',
      '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1.5 sm:gap-2.5`,children:[' +
        '(0,$.jsxs)(`span`,{className:`nexus-vid-reticle nexus-vid-reticle-fav`,children:[' +
        vidReticleJsx('nexus-vid-reticle-c2') +
        '(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`})]}),' +
        '(0,$.jsxs)(`span`,{className:`nexus-vid-reticle nexus-vid-reticle-cast`,children:[' +
        vidReticleJsx('nexus-vid-reticle-c2') +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>void vn(),"aria-label":`Cast video`,title:`Cast / Screen Mirror`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(we,{className:`h-5 w-5`})})]}),' +
        '(0,$.jsxs)(`span`,{className:`nexus-vid-reticle nexus-vid-reticle-audio`,children:[' +
        vidReticleJsx('nexus-vid-reticle-c3') +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(`audio`),"aria-label":`Audio & Equalizer`,title:`Audio Track & Equalizer`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(_t,{className:`h-5 w-5`})})]}),' +
        '(0,$.jsxs)(`span`,{className:`nexus-vid-reticle nexus-vid-reticle-sub`,children:[' +
        vidReticleJsx('nexus-vid-reticle-c1') +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`),"data-sub-on":Qt?`true`:`false`,"aria-label":`Subtitles & upload subtitle file`,title:`Subtitles (.srt, .vtt, .ass)`,className:`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors ${Qt?`bg-sky-500/25 text-sky-300`:`text-white hover:bg-white/15`}`,children:[(0,$.jsx)(Ce,{className:`h-5 w-5`}),Qt&&(0,$.jsx)(`span`,{className:`absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-sky-400`})]})]}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:pn,"aria-label":`Decoder mode ${I}`,title:`Switch Decoder (HW / HW+ / SW)`,className:`nexus-vid-hw-btn flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 font-mono text-xs font-bold tracking-wider text-white hover:bg-white/15`,children:I}),' +
        '(0,$.jsxs)(`span`,{className:`nexus-vid-reticle nexus-vid-reticle-more`,children:[' +
        vidReticleJsx('nexus-vid-reticle-c3') +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(`menu`),"aria-label":`More video options`,title:`More Options`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(Ne,{className:`h-5 w-5`})})]})' +
        ']})',
    ],
    [
      'uE quick tools row chamfered octagons & segmented rotate ring',
      '(0,$.jsxs)(`div`,{className:`mt-2.5 flex items-center gap-2.5 overflow-x-auto no-scrollbar px-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(`audio`),"aria-label":`Equalizer & Sound Adjustments`,title:`Equalizer & Display`,className:`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:(0,$.jsx)(Ht,{className:`h-4.5 w-4.5`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`speed`),"aria-label":`Playback speed ${P}x`,title:`Playback Speed (tap to pick)`,className:`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 font-mono text-xs font-bold text-white backdrop-blur-md hover:bg-white/20`,children:[P,`X`]}),(0,$.jsxs)(`button`,{type:`button`,onClick:hn,"aria-label":`Capture video screenshot`,title:`Screenshot Frame`,className:`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:[(0,$.jsx)(Se,{className:`h-4.5 w-4.5`}),(0,$.jsx)(`span`,{className:`absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ve(!0),Lt(`Playing audio in background`)},"aria-label":`Play audio in background`,title:`Background / Audio-Only Play`,className:`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:(0,$.jsx)(Qe,{className:`h-4.5 w-4.5`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>void gn(),"aria-label":`Rotate screen orientation`,title:`Rotate (${ae})`,className:`flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition-colors ${ae===`auto`?`bg-black/55 text-white hover:bg-white/20`:`bg-sky-500/35 text-sky-300`}`,children:(0,$.jsx)(jt,{className:`h-4.5 w-4.5`})}),ue&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`),"aria-label":`Upload or choose subtitles`,title:`Upload Subtitles (.srt, .vtt, .ass)`,className:`flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md transition-colors ${Qt?`bg-sky-500/30 text-sky-200 border border-sky-400/40`:`bg-black/55 text-white hover:bg-white/20`}`,children:[(0,$.jsx)(Ce,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:Qt?`CC On`:`Subtitles`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{se(e=>{let t=!e;return Lt(t?`Loop: On`:`Loop: Off`),t})},"aria-label":`Toggle loop`,title:`Loop Video`,className:`flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition-colors ${oe?`bg-sky-500/35 text-sky-300`:`bg-black/55 text-white hover:bg-white/20`}`,children:(0,$.jsx)(Ot,{className:`h-4 w-4`})})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>fe(e=>!e),"aria-label":ue?`Collapse quick tools`:`Expand quick tools`,className:`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:[(0,$.jsx)(Oe,{className:`h-4 w-4 transition-transform ${ue?`rotate-180`:``}`}),!ue&&(0,$.jsx)(`span`,{className:`absolute top-1 right-1 h-2 w-2 rounded-full bg-rose-500`})]})]})',
      '(0,$.jsxs)(`div`,{className:`nexus-vid-hud-tools mt-2.5 flex items-center gap-2.5 overflow-x-auto no-scrollbar px-1`,children:[' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`audio`),"aria-label":`Equalizer & Sound Adjustments`,title:`Equalizer & Display`,className:`nexus-vid-tool nexus-vid-tool-gold flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:[' +
        vidOctSvgJsx('var(--nx-c1, #ffe600)', 'rgba(18,16,8,0.68)') +
        '(0,$.jsx)(Ht,{className:`h-4.5 w-4.5`})]}),' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`speed`),"aria-label":`Playback speed ${P}x`,title:`Playback Speed (tap to pick)`,className:`nexus-vid-tool nexus-vid-tool-cyan flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 font-mono text-xs font-bold text-white backdrop-blur-md hover:bg-white/20`,children:[' +
        vidOctSvgJsx('var(--nx-c2, #22d3ee)', 'rgba(6,22,30,0.68)') +
        '(0,$.jsxs)(`span`,{children:[P,`X`]})]}),' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:hn,"aria-label":`Capture video screenshot`,title:`Screenshot Frame`,className:`nexus-vid-tool nexus-vid-tool-gold relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:[' +
        vidOctSvgJsx('var(--nx-c1, #ffe600)', 'rgba(18,16,8,0.68)') +
        '(0,$.jsx)(Se,{className:`h-4.5 w-4.5`}),(0,$.jsx)(`span`,{className:`nexus-vid-tool-dot absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500`})]}),' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{ve(!0),Lt(`Playing audio in background`)},"aria-label":`Play audio in background`,title:`Background / Audio-Only Play`,className:`nexus-vid-tool nexus-vid-tool-gold flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:[' +
        vidOctSvgJsx('var(--nx-c1, #ffe600)', 'rgba(18,16,8,0.68)') +
        '(0,$.jsx)(Qe,{className:`h-4.5 w-4.5`})]}),' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>void gn(),"data-active":ae!==`auto`?`true`:`false`,"aria-label":`Rotate screen orientation`,title:`Rotate (${ae})`,className:`nexus-vid-tool nexus-vid-tool-rot flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition-colors ${ae===`auto`?`bg-black/55 text-white hover:bg-white/20`:`bg-sky-500/35 text-sky-300`}`,children:[' +
        vidRotRingSvgJsx +
        '(0,$.jsx)(jt,{className:`h-4.5 w-4.5`})]}),' +
        'ue&&(0,$.jsxs)($.Fragment,{children:[' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`),"data-sub-on":Qt?`true`:`false`,"aria-label":`Upload or choose subtitles`,title:`Upload Subtitles (.srt, .vtt, .ass)`,className:`nexus-vid-tool nexus-vid-tool-wide flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur-md transition-colors ${Qt?`bg-sky-500/30 text-sky-200 border border-sky-400/40`:`bg-black/55 text-white hover:bg-white/20`}`,children:[' +
        vidOctWideSvgJsx +
        '(0,$.jsx)(Ce,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:Qt?`CC On`:`Subtitles`})]}),' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{se(e=>{let t=!e;return Lt(t?`Loop: On`:`Loop: Off`),t})},"data-active":oe?`true`:`false`,"aria-label":`Toggle loop`,title:`Loop Video`,className:`nexus-vid-tool nexus-vid-tool-gold flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition-colors ${oe?`bg-sky-500/35 text-sky-300`:`bg-black/55 text-white hover:bg-white/20`}`,children:[' +
        vidOctSvgJsx('var(--nx-c1, #ffe600)', 'rgba(18,16,8,0.68)') +
        '(0,$.jsx)(Ot,{className:`h-4 w-4`})]})]}),' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>fe(e=>!e),"aria-label":ue?`Collapse quick tools`:`Expand quick tools`,className:`nexus-vid-tool nexus-vid-tool-rose relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-white/20`,children:[' +
        vidOctSvgJsx('var(--nx-c3, #ff2a85)', 'rgba(26,8,16,0.72)') +
        '(0,$.jsx)(Oe,{className:`h-4 w-4 transition-transform ${ue?`rotate-180`:``}`}),!ue&&(0,$.jsx)(`span`,{className:`nexus-vid-tool-dot absolute top-1 right-1 h-2 w-2 rounded-full bg-rose-500`})]})]})',
    ],
    [
      'uE bottom bar container & gold monospace timestamps',
      '(0,$.jsxs)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pt-8 pb-4 sm:px-6`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`w-12 shrink-0 font-mono text-xs font-medium tabular-nums text-white`,children:n9(Dn)}),(0,$.jsx)(`div`,{className:`flex-1`,children:(0,$.jsx)(CT,{value:Math.min(Dn,On||1),min:0,max:On>0?On:1,step:.25,ariaLabel:`Video progress`,accentColor:a,onChange:e=>{l.current&&(l.current.currentTime=e),E(e),Vt()}})}),(0,$.jsx)(`span`,{className:`w-12 shrink-0 text-right font-mono text-xs font-medium tabular-nums text-white`,children:n9(On)})]})',
      '(0,$.jsxs)(`div`,{"data-hud-interactive":`true`,className:`nexus-vid-hud-bottom absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pt-8 pb-4 sm:px-6`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`nexus-vid-time w-12 shrink-0 font-mono text-xs font-medium tabular-nums text-white`,children:n9(Dn)}),(0,$.jsx)(`div`,{className:`flex-1`,children:(0,$.jsx)(CT,{value:Math.min(Dn,On||1),min:0,max:On>0?On:1,step:.25,ariaLabel:`Video progress`,accentColor:a,onChange:e=>{l.current&&(l.current.currentTime=e),E(e),Vt()}})}),(0,$.jsx)(`span`,{className:`nexus-vid-time w-12 shrink-0 text-right font-mono text-xs font-medium tabular-nums text-white`,children:n9(On)})]})',
    ],
    [
      'uE bottom transport row (reticle lock, dual-ring play console, chamfered FIT & reticle PiP)',
      '(0,$.jsxs)(`div`,{className:`mt-2.5 flex items-center justify-between`,children:[(0,$.jsx)(`div`,{className:`flex items-center gap-2`,children:(0,$.jsx)(`button`,{type:`button`,onClick:()=>{me(!0),ge(!0),d.current&&window.clearTimeout(d.current),d.current=window.setTimeout(()=>ge(!1),1800)},"aria-label":`Lock screen controls`,title:`Lock Screen`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(ut,{className:`h-5 w-5`})})}),(0,$.jsxs)(`div`,{className:`flex items-center gap-5 sm:gap-8`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:un,"aria-label":t.length>1?`Previous video`:`Rewind 10 seconds`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(zt,{className:`h-6 w-6 fill-white`})}),(0,$.jsx)(`button`,{type:`button`,onClick:sn,"aria-label":C?`Pause video`:`Play video`,className:`flex h-13 w-13 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors`,children:C?(0,$.jsx)(xt,{className:`h-7 w-7 fill-white`}):(0,$.jsx)(Tt,{className:`ml-0.5 h-7 w-7 fill-white`})}),(0,$.jsx)(`button`,{type:`button`,onClick:dn,"aria-label":t.length>1?`Next video`:`Forward 10 seconds`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(Bt,{className:`h-6 w-6 fill-white`})})]}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1 sm:gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:mn,"aria-label":`Aspect ratio ${R}`,title:`Screen Fit: ${R.toUpperCase()}`,className:`flex h-11 items-center gap-1 rounded-full px-2.5 text-white hover:bg-white/15`,children:[(0,$.jsx)(pt,{className:`h-5 w-5`}),(0,$.jsx)(`span`,{className:`hidden font-mono text-[10px] uppercase sm:inline`,children:R})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>void _n(),"aria-label":`Picture in Picture`,title:`Picture-in-Picture / Mini Window`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(wt,{className:`h-5 w-5`})})]})]})',
      '(0,$.jsxs)(`div`,{className:`mt-2.5 flex items-center justify-between`,children:[' +
        '(0,$.jsx)(`div`,{className:`flex items-center gap-2`,children:(0,$.jsxs)(`span`,{className:`nexus-vid-reticle`,children:[' +
        vidReticleJsx('nexus-vid-reticle-c2') +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{me(!0),ge(!0),d.current&&window.clearTimeout(d.current),d.current=window.setTimeout(()=>ge(!1),1800)},"aria-label":`Lock screen controls`,title:`Lock Screen`,className:`nexus-vid-lock-btn flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(ut,{className:`h-5 w-5`})})]})}),' +
        '(0,$.jsxs)(`div`,{className:`flex items-center gap-5 sm:gap-8`,children:[' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:un,"aria-label":t.length>1?`Previous video`:`Rewind 10 seconds`,className:`nexus-vid-skip flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(zt,{className:`h-6 w-6 fill-white`})}),' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:sn,"aria-label":C?`Pause video`:`Play video`,className:`nexus-vid-play flex h-13 w-13 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors`,children:[' +
        vidPlayConsoleSvgJsx +
        ',C?(0,$.jsx)(xt,{className:`h-7 w-7 fill-white`}):(0,$.jsx)(Tt,{className:`ml-0.5 h-7 w-7 fill-white`})]}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:dn,"aria-label":t.length>1?`Next video`:`Forward 10 seconds`,className:`nexus-vid-skip flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(Bt,{className:`h-6 w-6 fill-white`})})]}),' +
        '(0,$.jsxs)(`div`,{className:`flex items-center gap-2 sm:gap-3`,children:[' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:mn,"aria-label":`Aspect ratio ${R}`,title:`Screen Fit: ${R.toUpperCase()}`,className:`nexus-vid-fit-btn flex h-11 items-center gap-1 rounded-full px-2.5 text-white hover:bg-white/15`,children:[' +
        vidFitBoxSvgJsx +
        '(0,$.jsx)(pt,{className:`h-5 w-5`}),(0,$.jsx)(`span`,{className:`nexus-vid-fit-lbl hidden font-mono text-[10px] uppercase sm:inline`,children:R})]}),' +
        '(0,$.jsxs)(`span`,{className:`nexus-vid-reticle`,children:[' +
        vidReticleJsx('nexus-vid-reticle-c2') +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>void _n(),"aria-label":`Picture in Picture`,title:`Picture-in-Picture / Mini Window`,className:`nexus-vid-pip-btn flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(wt,{className:`h-5 w-5`})})]})]})]})',
    ],
    [
      'uE subtitles modal OLED/HUD styling',
      'it===`subtitles`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`steady-scroll max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418]',
      'it===`subtitles`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`nexus-vid-modal steady-scroll max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418]',
    ],
    [
      'uE audio modal OLED/HUD styling',
      'it===`audio`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`steady-scroll max-h-[85dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418]',
      'it===`audio`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`nexus-vid-modal steady-scroll max-h-[85dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418]',
    ],
    [
      'uE speed modal OLED/HUD styling',
      'it===`speed`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`w-full max-w-sm rounded-t-3xl border border-zinc-800 bg-[#141418]',
      'it===`speed`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`nexus-vid-modal w-full max-w-sm rounded-t-3xl border border-zinc-800 bg-[#141418]',
    ],
    [
      'uE menu modal OLED/HUD styling',
      'it===`menu`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`steady-scroll max-h-[85dvh] w-full max-w-sm space-y-1.5 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418]',
      'it===`menu`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`nexus-vid-modal steady-scroll max-h-[85dvh] w-full max-w-sm space-y-1.5 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418]',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // 62. Fix tag editor & cover artwork saving across player library (IndexedDB/OPFS) and device storage (Android/PC/FS Access)
  for (const [label, orig, patch] of [
    [
      'p7 OPFS sync',
      'async function p7(e,t,n){try{let r=await g5(),i=await new Promise((t,n)=>{let i=r.transaction(m5.FALLBACK_FILES,`readonly`).objectStore(m5.FALLBACK_FILES).get(e);i.onsuccess=()=>t(i.result),i.onerror=()=>n(i.error)});return i?(await b5(m5.FALLBACK_FILES,{...i,size:t.size,lastModified:n&&n>0?n:i.lastModified,mimeType:t.type||i.mimeType,blob:t}),!0):!1}catch{return!1}}',
      'async function p7(e,t,n){try{let r=await g5(),i=await new Promise((t,n)=>{let i=r.transaction(m5.FALLBACK_FILES,`readonly`).objectStore(m5.FALLBACK_FILES).get(e);i.onsuccess=()=>t(i.result),i.onerror=()=>n(i.error)});if(!i)return!1;let nextLm=n&&n>0?n:i.lastModified,nextMime=t.type||i.mimeType,updated={...i,size:t.size,lastModified:nextLm,mimeType:nextMime};if(i.opfsName){let savedOpfs=await __nxSaveOpfs({...updated,blob:t});if(savedOpfs){updated.opfsName=savedOpfs,updated.blob=null}else{delete updated.opfsName,updated.blob=t}}else{updated.blob=t}try{await b5(m5.FALLBACK_FILES,updated)}catch{let savedOpfs=await __nxSaveOpfs({...updated,blob:t});if(!savedOpfs)return!1;updated.opfsName=savedOpfs,updated.blob=null,await b5(m5.FALLBACK_FILES,updated)}return!0}catch{return!1}}',
    ],
    [
      'h9 FS handle write permission',
      'async function h9(e,t){try{let n=await e.createWritable(),r=new Uint8Array(t.byteLength);return r.set(t),await n.write(r.buffer),await n.close(),!0}catch{return!1}}',
      'async function h9(e,t){try{if(typeof e.queryPermission==`function`){let pm=await e.queryPermission({mode:`readwrite`}).catch(()=>`prompt`);if(pm!==`granted`&&typeof e.requestPermission==`function`){pm=await e.requestPermission({mode:`readwrite`}).catch(()=>`denied`);if(pm!==`granted`)return!1}}let n=await e.createWritable(),r=new Uint8Array(t.byteLength);return r.set(t),await n.write(r.buffer),await n.close(),!0}catch{return!1}}',
    ],
    [
      'Dw durable cover normalizer',
      'async function Dw(e,t=1080){let __cap=Math.min(t||1080,1080),n=/^image\\/(jpeg|jpg|png)$/i.test(e.type||``);if(e.size<=786432&&n)return{bytes:new Uint8Array(await e.arrayBuffer()),mime:e.type===`image/jpg`?`image/jpeg`:e.type||`image/jpeg`};t=__cap;let r=URL.createObjectURL(e);try{let n=await new Promise((e,t)=>{let n=new Image;n.onload=()=>e(n),n.onerror=t,n.src=r}),i=n.naturalWidth||n.width||800,a=n.naturalHeight||n.height||800,o=Math.min(1,t/Math.max(i,a)),s=Math.max(1,Math.round(i*o)),c=Math.max(1,Math.round(a*o)),l=document.createElement(`canvas`);l.width=s,l.height=c;let u=l.getContext(`2d`);if(!u)return{bytes:new Uint8Array(await e.arrayBuffer()),mime:e.type||`image/jpeg`};u.drawImage(n,0,0,s,c);let d=await new Promise(t=>l.toBlob(n=>t(n||e),`image/jpeg`,.92));return{bytes:new Uint8Array(await d.arrayBuffer()),mime:`image/jpeg`}}finally{URL.revokeObjectURL(r)}}',
      'function __nxSniffBytesMime(bytes,fallback){if(bytes&&bytes.length>=6){if(bytes[0]===255&&bytes[1]===216)return`image/jpeg`;if(bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71)return`image/png`;if(bytes[0]===71&&bytes[1]===73&&bytes[2]===70)return`image/gif`;if(bytes.length>=12&&bytes[0]===82&&bytes[1]===73&&bytes[2]===70&&bytes[3]===70&&bytes[8]===87&&bytes[9]===69&&bytes[10]===66&&bytes[11]===80)return`image/webp`;if(bytes[0]===66&&bytes[1]===77)return`image/bmp`}let m=String(fallback||``).toLowerCase().trim();if(m===`image/jpg`)return`image/jpeg`;return/^image\\//.test(m)?m:`image/jpeg`}function __nxIsAnimatedWebp(bytes){if(!bytes||bytes.length<21)return!1;if(bytes[0]!==82||bytes[1]!==73||bytes[2]!==70||bytes[3]!==70||bytes[8]!==87||bytes[9]!==69||bytes[10]!==66||bytes[11]!==80)return!1;if(bytes[12]===86&&bytes[13]===80&&bytes[14]===56&&bytes[15]===88&&(bytes[20]&2)!==0)return!0;let lim=Math.min(bytes.length-4,4096);for(let k=12;k<lim;k++)if(bytes[k]===65&&bytes[k+1]===78&&bytes[k+2]===73&&bytes[k+3]===77)return!0;return!1}async function Dw(e,t=1080){let __cap=Math.min(t||1080,1080),__ab=await e.arrayBuffer(),__raw=new Uint8Array(__ab),__mime=__nxSniffBytesMime(__raw,e.type),__rawBlob=new Blob([__raw],{type:__mime});if(__mime===`image/gif`||(__mime===`image/webp`&&__nxIsAnimatedWebp(__raw)))return{bytes:__raw,mime:__mime,blob:__rawBlob,decoded:!0};if(__raw.byteLength<=786432&&(__mime===`image/jpeg`||__mime===`image/png`))return{bytes:__raw,mime:__mime,blob:__rawBlob,decoded:!0};let __bmp=null,__img=null,__objUrl=``;try{if(typeof createImageBitmap==`function`)try{__bmp=await createImageBitmap(__rawBlob)}catch{}let __src=__bmp;if(!__src){__objUrl=URL.createObjectURL(__rawBlob),__img=await new Promise((res,rej)=>{let im=new Image;im.onload=()=>res(im),im.onerror=rej,im.src=__objUrl}),__src=__img}let i=__src.naturalWidth||__src.width||800,a=__src.naturalHeight||__src.height||800,o=Math.min(1,__cap/Math.max(i,a)),s=Math.max(1,Math.round(i*o)),c=Math.max(1,Math.round(a*o)),l=document.createElement(`canvas`);l.width=s,l.height=c;let u=l.getContext(`2d`);if(!u)return{bytes:__raw,mime:__mime,blob:__rawBlob,decoded:!0};u.fillStyle=`#000000`,u.fillRect(0,0,s,c),u.drawImage(__src,0,0,s,c);let d=await new Promise(res=>l.toBlob(b=>res(b),`image/jpeg`,.9));if(d){let __out=new Uint8Array(await d.arrayBuffer());return{bytes:__out,mime:`image/jpeg`,blob:new Blob([__out],{type:`image/jpeg`}),decoded:!0}}let __du=l.toDataURL(`image/jpeg`,.9),__bin=atob(__du.split(`,`)[1]||``),__u8=new Uint8Array(__bin.length);for(let k=0;k<__bin.length;k++)__u8[k]=__bin.charCodeAt(k);return{bytes:__u8,mime:`image/jpeg`,blob:new Blob([__u8],{type:`image/jpeg`}),decoded:!0}}catch{return{bytes:__raw,mime:__mime,blob:__rawBlob,decoded:!1}}finally{try{__bmp&&typeof __bmp.close==`function`&&__bmp.close()}catch{}__objUrl&&URL.revokeObjectURL(__objUrl)}}',
    ],
    [
      'L9 pass genre/year & surface error',
      'let __p={sessionId:i,absolutePath:e,preserveLastModifiedMs:n&&n>0?n:0};m&&m.title&&(__p.title=String(m.title)),m&&m.artist&&m.artist!==`<unknown>`&&(__p.artist=String(m.artist)),m&&m.album&&(__p.album=String(m.album));let c=await r.commitNativeFileWritePreservingDate(__p);return i=``,{written:!!(c!=null&&c.written),size:typeof(c==null?void 0:c.size)==`number`?c.size:void 0,lastModified:typeof(c==null?void 0:c.lastModified)==`number`?c.lastModified:void 0,needsAllFilesAccess:!!(c!=null&&c.needsAllFilesAccess),error:c==null?void 0:c.error,mediaStoreRescanned:!!(c==null?void 0:c.mediaStoreRescanned)}}catch{if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1}}}',
      'let __p={sessionId:i,absolutePath:e,preserveLastModifiedMs:n&&n>0?n:0};m&&m.title&&(__p.title=String(m.title)),m&&m.artist&&m.artist!==`<unknown>`&&(__p.artist=String(m.artist)),m&&m.album&&(__p.album=String(m.album)),m&&m.genre&&(__p.genre=String(m.genre)),m&&typeof m.year==`number`&&m.year>=1900&&m.year<=2099&&(__p.year=m.year);let c=await r.commitNativeFileWritePreservingDate(__p);return i=``,{written:!!(c!=null&&c.written),size:typeof(c==null?void 0:c.size)==`number`?c.size:void 0,lastModified:typeof(c==null?void 0:c.lastModified)==`number`?c.lastModified:void 0,needsAllFilesAccess:!!(c!=null&&c.needsAllFilesAccess),error:c==null?void 0:c.error,mediaStoreRescanned:!!(c==null?void 0:c.mediaStoreRescanned)}}catch(__e){if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1,error:(__e&&__e.message)||`Native file write failed`}}}',
    ],
    [
      'oD prevent state reset on re-render',
      '[O,k]=(0,L.useState)(!1),[nxNeedPerm,nxSetNeedPerm]=(0,L.useState)(!1),[nxFileName,nxSetFileName]=(0,L.useState)(``),[nxDateStr,nxSetDateStr]=(0,L.useState)(``),[nxOrigDateMs,nxSetOrigDateMs]=(0,L.useState)(0);if((0,L.useEffect)(()=>{let r=!0;if(e&&t&&n){l(n.title||t.name.replace(/\\.[^.]+$/,``)),d(n.artist===`<unknown>`?``:n.artist||``),p(n.album||t.folderPath.split(`/`).pop()||``),h(n.genre||``),_(n.year?String(n.year):``);let e=n.lyrics||``;y(e),x(n.coverUrl),C(void 0),D(null),k(!1),nxSetNeedPerm(!1);let __om=(n.originalFileDate&&n.originalFileDate>0&&(!(t.lastModified>0)||n.originalFileDate<=t.lastModified)?n.originalFileDate:0)||(t.lastModified>0?t.lastModified:0)||(n.addedAt>0?n.addedAt:0)||Date.now();nxSetFileName(t.name),nxSetOrigDateMs(__om),nxSetDateStr(__nxFmtDateLocal(__om)),e||m9(t).then(async e=>{if(!r||!e)return;let t=await pw(e).catch(()=>null);r&&t!=null&&t.lyrics&&y(e=>e||t.lyrics||``)})}return()=>{r=!1}},[e,t,n]),(0,L.useEffect)(()=>()=>{b&&b.startsWith(`blob:`)&&b!==(n==null?void 0:n.coverUrl)&&URL.revokeObjectURL(b)},[b,n==null?void 0:n.coverUrl]),(0,L.useEffect)(()=>{let up=()=>{window.__NEXUS_ALL_FILES_GRANTED__&&nxSetNeedPerm(!1)};return window.addEventListener(`nexus:perms-updated`,up),()=>{window.removeEventListener(`nexus:perms-updated`,up)}},[]),!e||!t||!n)return null;',
      '[O,k]=(0,L.useState)(!1),[nxNeedPerm,nxSetNeedPerm]=(0,L.useState)(!1),[nxSaveWarn,nxSetSaveWarn]=(0,L.useState)(!1),[nxImgErr,nxSetImgErr]=(0,L.useState)(!1),[nxCoverBusy,nxSetCoverBusy]=(0,L.useState)(!1),[nxFileName,nxSetFileName]=(0,L.useState)(``),[nxDateStr,nxSetDateStr]=(0,L.useState)(``),[nxOrigDateMs,nxSetOrigDateMs]=(0,L.useState)(0),nxInitKeyRef=(0,L.useRef)(``),nxCoverWorkRef=(0,L.useRef)(null),nxPickSeqRef=(0,L.useRef)(0);if((0,L.useEffect)(()=>{let r=!0;if(!e||!t){nxInitKeyRef.current=``,nxPickSeqRef.current++,nxCoverWorkRef.current=null;return}if(!n||nxInitKeyRef.current===t.id)return;nxInitKeyRef.current=t.id,nxPickSeqRef.current++,nxCoverWorkRef.current=null,l(n.title||t.name.replace(/\\.[^.]+$/,``)),d(n.artist===`<unknown>`?``:n.artist||``),p(n.album||t.folderPath.split(`/`).pop()||``),h(n.genre||``),_(n.year?String(n.year):``);let ly=n.lyrics||``;y(ly),x(n.coverUrl),C(void 0),D(null),k(!1),nxSetNeedPerm(!1),nxSetSaveWarn(!1),nxSetImgErr(!1),nxSetCoverBusy(!1);let __om=(n.originalFileDate&&n.originalFileDate>0&&(!(t.lastModified>0)||n.originalFileDate<=t.lastModified)?n.originalFileDate:0)||(t.lastModified>0?t.lastModified:0)||(n.addedAt>0?n.addedAt:0)||Date.now();return nxSetFileName(t.name),nxSetOrigDateMs(__om),nxSetDateStr(__nxFmtDateLocal(__om)),ly||m9(t).then(async f=>{if(!r||!f)return;let m=await pw(f).catch(()=>null);r&&m!=null&&m.lyrics&&y(v=>v||m.lyrics||``)}),()=>{r=!1}},[e,t&&t.id,n&&n.id]),(0,L.useEffect)(()=>()=>{b&&b.startsWith(`blob:`)&&b!==(n==null?void 0:n.coverUrl)&&URL.revokeObjectURL(b)},[b,n==null?void 0:n.coverUrl]),(0,L.useEffect)(()=>{let up=()=>{window.__NEXUS_ALL_FILES_GRANTED__&&nxSetNeedPerm(!1)};return window.addEventListener(`nexus:perms-updated`,up),()=>{window.removeEventListener(`nexus:perms-updated`,up)}},[]),!e||!t||!n)return null;',
    ],
    [
      'oD ee materialize picked cover & await in N',
      'ee=e=>{let t=URL.createObjectURL(e);x(t),C(e),k(!1),D(null)},M=async e=>{let t=await m9(e);t&&ee(t)},te=async e=>{try{let t=await e.text();y(t.replace(/^\\uFEFF/,``).trim()),D(`Loaded lyrics from ${e.name}`)}catch{D(`Could not read lyrics file.`)}},N=async(e=!1)=>{T(!0),D(null),nxSetNeedPerm(!1);try{let n=g.trim(),r=n?Number(n):NaN,o=Number.isInteger(r)&&r>=1900&&r<=2099?r:void 0,__dtChanged=nxDateStr&&nxDateStr!==__nxFmtDateLocal(nxOrigDateMs),__dtMs=__dtChanged?__nxParseDateLocal(nxDateStr):0,__fn=nxFileName.trim(),s=await a(t.id,{title:c.trim()||t.name.replace(/\\.[^.]+$/,``),artist:u.trim()||`<unknown>`,album:f.trim(),genre:m.trim(),year:o,lyrics:v.trim(),coverBlob:S,exportCopy:e,newFileName:__fn&&__fn!==t.name?__fn:void 0,customLastModifiedMs:__dtMs>0?__dtMs:void 0});if(s!=null&&s.wroteToStorage){D(s.storageLocation?`Saved artwork, tags & file details directly to device (${s.storageLocation}).`:`Saved artwork, tags & file details directly to device storage.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.exportedCopy){D(`Saved in library and exported updated audio file.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.needsAllFilesAccess){nxSetNeedPerm(!0),D(`Updated inside player only — Android blocked modifying "${t.name}" until "Allow access to manage all files" is turned ON.`)}else if(s!=null&&s.storageError){D(`Updated inside player only (${s.storageError}). You can also Export the updated file below.`)}else{D(`Artwork, tags & details updated in your library.`),setTimeout(()=>{i()},700)}}finally{T(!1)}};',
      'ee=e=>{let __seq=++nxPickSeqRef.current;k(!1),D(null),nxSetSaveWarn(!1),nxSetImgErr(!1),nxSetCoverBusy(!0);let __fastUrl=``;try{__fastUrl=URL.createObjectURL(e),x(__fastUrl)}catch{}let __work=(async()=>{try{let __norm=await Dw(e,1080);if(__seq!==nxPickSeqRef.current)return null;let __blob=__norm&&__norm.blob instanceof Blob?__norm.blob:new Blob([await e.arrayBuffer()],{type:e.type||`image/jpeg`});C(__blob);try{let __cleanUrl=URL.createObjectURL(__blob);x(__cleanUrl)}catch{}if(__norm&&__norm.decoded===!1){nxSetSaveWarn(!0),D(`Image attached — if preview looks blank, try a JPG or PNG photo.`)}return __blob}catch{try{let __ab=await e.arrayBuffer(),__fb=new Blob([__ab],{type:e.type||`image/jpeg`});return __seq===nxPickSeqRef.current&&C(__fb),__fb}catch{return __seq===nxPickSeqRef.current&&(nxSetSaveWarn(!0),D(`Could not read that image. Please try a JPG or PNG photo.`)),null}}finally{__seq===nxPickSeqRef.current&&(nxSetCoverBusy(!1),nxCoverWorkRef.current=null)}})();nxCoverWorkRef.current=__work},M=async e=>{try{let t=await m9(e);if(t)ee(t);else nxSetSaveWarn(!0),D(`Could not load that internal image. Try picking from Phone gallery.`)}catch{nxSetSaveWarn(!0),D(`Could not load that internal image.`)}},te=async e=>{try{let t=await e.text();y(t.replace(/^\\uFEFF/,``).trim()),nxSetSaveWarn(!1),D(`Loaded lyrics from ${e.name}`)}catch{nxSetSaveWarn(!0),D(`Could not read lyrics file.`)}},N=async(e=!1)=>{T(!0),D(null),nxSetNeedPerm(!1),nxSetSaveWarn(!1);try{let __cov=S;if(nxCoverWorkRef.current){let __res=await nxCoverWorkRef.current;__res instanceof Blob&&(__cov=__res)}let n=g.trim(),r=n?Number(n):NaN,o=Number.isInteger(r)&&r>=1900&&r<=2099?r:void 0,__dtChanged=nxDateStr&&nxDateStr!==__nxFmtDateLocal(nxOrigDateMs),__dtMs=__dtChanged?__nxParseDateLocal(nxDateStr):0,__fn=nxFileName.trim(),s=await a(t.id,{title:c.trim()||t.name.replace(/\\.[^.]+$/,``),artist:u.trim()||`<unknown>`,album:f.trim(),genre:m.trim(),year:o,lyrics:v.trim(),coverBlob:__cov,exportCopy:e,newFileName:__fn&&__fn!==t.name?__fn:void 0,customLastModifiedMs:__dtMs>0?__dtMs:void 0});if(s!=null&&s.wroteToStorage&&!s.playerError){D(s.storageLocation?`Saved artwork, tags & file details directly to device (${s.storageLocation}).`:`Saved artwork, tags & file details directly to device storage.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.exportedCopy){D(`Saved in library and exported updated audio file.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.needsAllFilesAccess){nxSetNeedPerm(!0),nxSetSaveWarn(!0),D(`Saved inside player — Android blocked updating "${t.name}" on phone storage until "Allow access to manage all files" is turned ON.`)}else if(s!=null&&(s.storageError||s.playerError)){nxSetSaveWarn(!0),D(s.playerError&&s.wroteToStorage?`Saved to device file, but player cache hit an error (${s.playerError}).`:`Saved inside player only (${s.storageError||s.playerError}). You can tap Export below to save the updated file.`)}else{D(`Artwork, tags & details updated in your library.`),setTimeout(()=>{i()},700)}}catch(__err){nxSetSaveWarn(!0),D(`Could not save changes: ${(__err&&__err.message)||`Unknown error`}`)}finally{T(!1)}};',
    ],
    [
      'oD preview img error fallback',
      'children:b?(0,$.jsx)(`img`,{src:b,alt:c,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-10 w-10 text-zinc-600`})',
      'children:b&&!nxImgErr?(0,$.jsx)(`img`,{src:b,alt:c,referrerPolicy:`no-referrer`,onError:()=>nxSetImgErr(!0),className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-10 w-10 text-zinc-600`})',
    ],
    [
      'oD status banner amber warn + export fallback',
      'E&&(0,$.jsxs)(`div`,{className:`rounded-xl border px-3 py-2.5 text-xs ${nxNeedPerm?`border-amber-500/40 bg-amber-500/10 text-amber-200`:`border-emerald-500/30 bg-emerald-500/10 text-emerald-300`}`,children:[(0,$.jsx)(`p`,{children:E}),nxNeedPerm&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{void __nxReqAllFiles()},className:`mt-2 flex min-h-[38px] w-full items-center justify-center rounded-lg bg-amber-400 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-300`,children:`Enable "Allow Manage All Files" on Phone`})]}),',
      'E&&(0,$.jsxs)(`div`,{className:`rounded-xl border px-3 py-2.5 text-xs ${nxNeedPerm||nxSaveWarn?`border-amber-500/40 bg-amber-500/10 text-amber-200`:`border-emerald-500/30 bg-emerald-500/10 text-emerald-300`}`,children:[(0,$.jsx)(`p`,{children:E}),nxNeedPerm&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{void __nxReqAllFiles()},className:`mt-2 flex min-h-[38px] w-full items-center justify-center rounded-lg bg-amber-400 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-300`,children:`Enable "Allow Manage All Files" on Phone`}),!nxNeedPerm&&nxSaveWarn&&A&&(0,$.jsxs)(`button`,{type:`button`,disabled:w,onClick:()=>void N(!0),className:`mt-2 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 text-xs font-semibold text-amber-100 hover:bg-amber-500/30`,children:[(0,$.jsx)(Me,{className:`h-3.5 w-3.5`}),(0,$.jsxs)(`span`,{children:[`Export Updated .`,t.extension.toUpperCase()]})]})]}),',
    ],
    [
      'oD disable save briefly while image normalizing',
      'disabled:w,onClick:()=>void N(!1),className:`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50`,children:[(0,$.jsx)(Te,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:w?`Saving...`:j?`Save to Device Storage (Keep Date)`:`Save Artwork, Tags & Lyrics`})]}',
      'disabled:w||nxCoverBusy,onClick:()=>void N(!1),className:`flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50`,children:[(0,$.jsx)(Te,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:w?`Saving...`:nxCoverBusy?`Preparing Image...`:j?`Save to Device Storage (Keep Date)`:`Save Artwork, Tags & Lyrics`})]}',
    ],
    [
      'Lr durable coverBlob + safe N5 + genre/year native write',
      'u=t.lyrics===void 0?r==null?void 0:r.lyrics:t.lyrics.trim()||void 0,d=t.coverBlob===null?void 0:t.coverBlob===void 0?r==null?void 0:r.coverBlob:t.coverBlob,f=t.coverBlob===null?!1:t.coverBlob!==void 0||!!(r!=null&&r.hasCustomCover&&d),p={...r,id:e,title:a,artist:o,album:s,genre:c,year:l,lyrics:u,duration:(r==null?void 0:r.duration)||0,coverBlob:d,hasCustomCover:f,metaParserVersion:4,playCount:(r==null?void 0:r.playCount)||0,lastPlayedAt:(r==null?void 0:r.lastPlayedAt)||0,addedAt:i,originalFileDate:i,importedAt:(r==null?void 0:r.importedAt)??i,isFavorite:(r==null?void 0:r.isFavorite)||!1};We.current={...We.current,[e]:p},await N5(p),j(t=>({...t,[e]:p}));let m=!1,_=!1,y;let __needPerm=!1,__errMsg=``,__hasCustomDt=typeof t.customLastModifiedMs==`number`&&Number.isFinite(t.customLastModifiedMs)&&t.customLastModifiedMs>0;if(n){let r=await m9(n);if(r){let __srcCover=t.coverBlob instanceof Blob?t.coverBlob:t.coverBlob===void 0&&f&&d instanceof Blob?d:null,_cbBytes,_cbMime;if(__srcCover){let e=await Dw(__srcCover,1080);_cbBytes=e.bytes,_cbMime=e.mime}let p=await Ew(r,n.extension,{title:a||void 0,artist:o&&o!==`<unknown>`?o:void 0,album:s||void 0,genre:c||void 0,year:l,lyrics:t.lyrics===void 0?u:t.lyrics.trim(),coverBytes:_cbBytes,coverMime:_cbMime,removeCover:t.coverBlob===null});if(p){if(n.nativePath&&x9()){let w=await L9(n.nativePath,p.bytes,i,{title:a,artist:o,album:s});if(w.written){m=!0,y=n.relativePath||`Internal Storage`;let r=w.size??p.bytes.byteLength;h(t=>{let n=t.map(t=>t.id===e?{...t,size:r,lastModified:i}:t);return k5(n.filter(e=>e.id.startsWith(`native:`)),g,`native`,`Internal Storage`),n})}else{__needPerm=!!w.needsAllFilesAccess,__errMsg=w.error||(w.needsAllFilesAccess?`Allow "Manage All Files" access so the app can overwrite song art & tags directly on your phone.`:`Could not write updated tags to phone storage.`)}}',
      'u=t.lyrics===void 0?r==null?void 0:r.lyrics:t.lyrics.trim()||void 0;let __srcIn=t.coverBlob===null?null:t.coverBlob instanceof Blob?t.coverBlob:r!=null&&r.coverBlob instanceof Blob?r.coverBlob:null,_cbBytes,_cbMime,_normBlob;if(__srcIn){try{let __nw=await Dw(__srcIn,1080);_cbBytes=__nw.bytes,_cbMime=__nw.mime,_normBlob=__nw.blob instanceof Blob?__nw.blob:new Blob([__nw.bytes],{type:__nw.mime})}catch{try{let __ab=await __srcIn.arrayBuffer(),__u8=new Uint8Array(__ab),__mm=__nxSniffBytesMime(__u8,__srcIn.type);_cbBytes=__u8,_cbMime=__mm,_normBlob=new Blob([__u8],{type:__mm})}catch{_normBlob=__srcIn}}}let d=t.coverBlob===null?void 0:t.coverBlob===void 0?(r!=null&&r.coverBlob?(_normBlob||r.coverBlob):void 0):(_normBlob||t.coverBlob),f=t.coverBlob===null?!1:t.coverBlob!==void 0||!!(r!=null&&r.hasCustomCover&&d),__playerErr=``,p={...r,id:e,title:a,artist:o,album:s,genre:c,year:l,lyrics:u,duration:(r==null?void 0:r.duration)||0,coverBlob:d,hasCustomCover:f,metaParserVersion:4,playCount:(r==null?void 0:r.playCount)||0,lastPlayedAt:(r==null?void 0:r.lastPlayedAt)||0,addedAt:i,originalFileDate:i,importedAt:(r==null?void 0:r.importedAt)??i,isFavorite:(r==null?void 0:r.isFavorite)||!1};We.current={...We.current,[e]:p},j(t=>({...t,[e]:p}));try{await N5(p)}catch(__dbErr){__playerErr=(__dbErr&&__dbErr.message)||`Could not save metadata to app database`}let m=!1,_=!1,y;let __needPerm=!1,__errMsg=``,__hasCustomDt=typeof t.customLastModifiedMs==`number`&&Number.isFinite(t.customLastModifiedMs)&&t.customLastModifiedMs>0;if(n){let r=await m9(n);if(r){if(t.coverBlob!==null&&!_cbBytes&&d instanceof Blob){try{let __nw=await Dw(d,1080);_cbBytes=__nw.bytes,_cbMime=__nw.mime}catch{}}let p=await Ew(r,n.extension,{title:a||void 0,artist:o&&o!==`<unknown>`?o:void 0,album:s||void 0,genre:c||void 0,year:l,lyrics:t.lyrics===void 0?u:t.lyrics.trim(),coverBytes:_cbBytes,coverMime:_cbMime,removeCover:t.coverBlob===null});if(p){if(n.nativePath&&x9()){let w=await L9(n.nativePath,p.bytes,i,{title:a,artist:o,album:s,genre:c,year:l});if(w.written){m=!0,y=n.relativePath||`Internal Storage`;let r=w.size??p.bytes.byteLength;h(t=>{let n=t.map(t=>t.id===e?{...t,size:r,lastModified:i}:t);return k5(n.filter(e=>e.id.startsWith(`native:`)),g,`native`,`Internal Storage`),n})}else{__needPerm=!!w.needsAllFilesAccess,__errMsg=w.error||(w.needsAllFilesAccess?`Allow "Manage All Files" access so the app can overwrite song art & tags directly on your phone.`:`Could not write updated tags to phone storage.`)}}',
    ],
    [
      'Lr return playerError field',
      'return U(m?`Saved artwork, tags & file details to device storage`:__errMsg||`Updated artwork, tags & lyrics in player library`),{wroteToStorage:m,exportedCopy:_,storageLocation:y,needsAllFilesAccess:__needPerm,storageError:__errMsg}',
      'return U(m?`Saved artwork, tags & file details to device storage`:__errMsg||__playerErr||`Updated artwork, tags & lyrics in player library`),{wroteToStorage:m,exportedCopy:_,storageLocation:y,needsAllFilesAccess:__needPerm,storageError:__errMsg,playerError:__playerErr}',
    ],
    [
      'oD handle Remove Artwork safely',
      'onClick:()=>{x(void 0),C(null)}',
      'onClick:()=>{nxPickSeqRef.current++,nxCoverWorkRef.current=null,nxSetCoverBusy(!1),nxSetImgErr(!1),x(void 0),C(null)}',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // 63. Fix PC playback requiring manual "Reconnect" — persist native PC folder paths in Electron, auto-scan on boot, refresh local URLs, and auto-reconnect on song click in desktop browsers
  for (const [label, orig, patch] of [
    [
      'c9 attach Electron nativePath & infer rootDir',
      'async function c9(e){let t=[],n=new Set;async function r(e,i){for await(let a of e.values()){if(a.name.startsWith(`.`))continue;let o=i?`${i}/${a.name}`:a.name;if(a.kind===`directory`)n.add(o),await r(a,o);else if(a.kind===`file`)try{let n=a,r=await n.getFile(),s=$7(r.name);t.push({id:`fs:${o}`,name:r.name,relativePath:o,folderPath:i,size:r.size,lastModified:r.lastModified,mimeType:r.type,category:e9(r.name,r.type),extension:s,handle:n,parentHandle:e,file:r})}catch{}}}return await r(e,``),t.sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),{entries:t,folders:Array.from(n).sort(N7)}}',
      'function __nxGetPcRootDir(){try{return localStorage.getItem(`nexus_pc_root_dir_v1`)||``}catch{return``}}function __nxSetPcRootDir(d){try{d?localStorage.setItem(`nexus_pc_root_dir_v1`,String(d)):localStorage.removeItem(`nexus_pc_root_dir_v1`)}catch{}}function __nxInferPcRootDir(list){try{for(let x of(list||[])){if(!x||!x.nativePath||!x.relativePath)continue;let abs=String(x.nativePath),rel=String(x.relativePath),sep=abs.includes(`\\\\`)?`\\\\`:`/`,normRel=rel.replace(/\\//g,sep);if(abs.length>normRel.length&&abs.toLowerCase().endsWith(normRel.toLowerCase())){let base=abs.slice(0,abs.length-normRel.length).replace(/[\\\\/]+$/,``);if(base)return base}}}catch{}return``}function __nxRefreshDesktopEntries(list){let desk=typeof window<`u`&&window.__NEXUS_DESKTOP__;if(!desk||!desk.resolveNativeUrl)return list;return(list||[]).map(x=>{if(!x||!x.nativePath)return x;let u=desk.resolveNativeUrl(x.nativePath);return u&&u!==x.nativeUrl?{...x,nativeUrl:u}:x})}async function c9(e){let t=[],n=new Set,desk=typeof window<`u`&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.getLocalMediaUrlForFile?window.__NEXUS_DESKTOP__:null;async function r(e,i){for await(let a of e.values()){if(a.name.startsWith(`.`))continue;let o=i?`${i}/${a.name}`:a.name;if(a.kind===`directory`)n.add(o),await r(a,o);else if(a.kind===`file`)try{let n=a,r=await n.getFile(),s=$7(r.name),dk=desk?desk.getLocalMediaUrlForFile(r):null;t.push({id:`fs:${o}`,name:r.name,relativePath:o,folderPath:i,size:r.size,lastModified:r.lastModified,mimeType:r.type,category:e9(r.name,r.type),extension:s,handle:n,parentHandle:e,file:r,...(dk&&dk.nativePath?{nativePath:dk.nativePath}:{}),...(dk&&dk.nativeUrl?{nativeUrl:dk.nativeUrl}:{})})}catch{}}}await r(e,``);if(desk){let inferred=__nxInferPcRootDir(t);inferred&&__nxSetPcRootDir(inferred)}return t.sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),{entries:t,folders:Array.from(n).sort(N7)}}',
    ],
    [
      'boot refresh desktop URLs & auto-scan native PC dir',
      'let C=((v==null?void 0:v.entries)||[]).filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`),w=(v==null?void 0:v.folders)||[];if(C.length>0){let e=n(C,[]),t=Array.from(new Set(w)).sort(N7);h(e),_(t),(v==null?void 0:v.source)===`native`&&et(!0),T(!1)}',
      'let C=__nxRefreshDesktopEntries(((v==null?void 0:v.entries)||[]).filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`)),w=(v==null?void 0:v.folders)||[],__pcSnapOk=!x9()&&!!(window.__NEXUS_DESKTOP__)&&C.some(e=>e.category===`audio`&&e.nativeUrl);if(C.length>0){let e=n(C,[]),t=Array.from(new Set(w)).sort(N7);h(e),_(t),(v==null?void 0:v.source)===`native`&&et(!0),__pcSnapOk&&x(!1),T(!1)}',
    ],
    [
      'boot skip reconnect nag when Electron native PC folder works',
      'if(!I&&g){y(g);try{if((await o9(g,`readwrite`)===`granted`?`granted`:await o9(g,`read`))===`granted`){let t=await c9(g);if(!e){let e=t.entries.filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`),r=n(e,P),i=Array.from(new Set([...t.folders,...F])).sort(N7);h(e=>e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===r.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)?e:r),_(i),x(!1),k5(e,t.folders,`fs`,g.name)}}else x(!0)}catch{x(!0)}}',
      'if(!I&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.scanNativeDir){let __rd=__nxGetPcRootDir()||__nxInferPcRootDir(C);if(__rd){__nxSetPcRootDir(__rd);try{let __sc=await window.__NEXUS_DESKTOP__.scanNativeDir(__rd);if(!e&&__sc&&Array.isArray(__sc.entries)&&__sc.entries.length>0){let __fe=__nxRefreshDesktopEntries(__sc.entries.filter(z=>__nxIncVid()?!z.filesManagerOnly:z.category!==`video`)),__m=n(__fe,P),__fl=Array.from(new Set([...(__sc.folders||[]),...F])).sort(N7);h(__m),_(__fl),et(!0),x(!1),I=!0,k5(__fe,__sc.folders||[],`fs`,__sc.rootName||`PC Folder`)}}catch{}}}if(!I&&g){y(g);try{if((await o9(g,`readwrite`)===`granted`?`granted`:await o9(g,`read`))===`granted`){let t=await c9(g);if(!e){let e=t.entries.filter(e=>__nxIncVid()?!e.filesManagerOnly:e.category!==`video`),r=n(e,P),i=Array.from(new Set([...t.folders,...F])).sort(N7);h(e=>e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===r.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)?e:r),_(i),x(!1),k5(e,t.folders,`fs`,g.name)}}else{__pcSnapOk?x(!1):x(!0)}}catch{__pcSnapOk?x(!1):x(!0)}}',
    ],
    [
      '$n rescan Electron native PC folder without handle',
      'else if(t){Dn.current=!0,C(!0);try{let e=await c9(t)',
      'else if(!t&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.scanNativeDir&&__nxGetPcRootDir()){Dn.current=!0,C(!0);try{let __sc=await window.__NEXUS_DESKTOP__.scanNativeDir(__nxGetPcRootDir());if(__sc&&Array.isArray(__sc.entries)){let __fe=__nxRefreshDesktopEntries(__sc.entries.filter(z=>__nxIncVid()?!z.filesManagerOnly:z.category!==`video`)),__nonFs=Sn.current.filter(z=>!z.id.startsWith(`fs:`)),__d=__nonFs.length>0?[...__fe,...__nonFs]:__fe;h(__d),_(Array.from(new Set([...(__sc.folders||[]),...__nonFs.map(z=>z.folderPath).filter(Boolean)])).sort(N7)),x(!1),et(!0),k5(__fe,__sc.folders||[],`fs`,__sc.rootName||`PC Folder`)}}catch{}finally{Dn.current=!1,C(!1)}}else if(t){Dn.current=!0,C(!0);try{let e=await c9(t)',
    ],
    [
      'er use native folder picker on Electron PC',
      '}else if(v&&await s9(v,!0)){await $n(v);let e=Sn.current.filter(e=>e.category===`audio`).length;U(`Scanned ${e} song${e===1?``:`s`} in internal folder order`)}else{if(`showDirectoryPicker`in window)try{let e=await window.showDirectoryPicker({id:`reckoning-all-things-root`,mode:`readwrite`,startIn:`music`});y(e),await C5(e),D(e=>{let t={...e,musicAndAudio:!0,photosAndVideos:!0,allFilesAccess:!0,realTimeSyncEnabled:!0};return D5(t),t}),await $n(e);let t=Sn.current.filter(e=>e.category===`audio`).length;U(`Scanned "${e.name}": ${t} song${t===1?``:`s`} in folder order`);return}catch(e){if((e==null?void 0:e.name)===`AbortError`)return}e?e():k(!0)}',
      '}else if(!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.pickAndScanFolder){C(!0);try{let __sc=await window.__NEXUS_DESKTOP__.pickAndScanFolder();if(__sc&&__sc.canceled)return;if(__sc&&__sc.rootDir&&Array.isArray(__sc.entries)){__nxSetPcRootDir(__sc.rootDir),y(null),await C5(null),x(!1),et(!0);let __fe=__nxRefreshDesktopEntries(__sc.entries.filter(z=>__nxIncVid()?!z.filesManagerOnly:z.category!==`video`)),__nonFs=Sn.current.filter(z=>!z.id.startsWith(`fs:`)),__d=__nonFs.length>0?[...__fe,...__nonFs]:__fe;h(__d),_(Array.from(new Set([...(__sc.folders||[]),...__nonFs.map(z=>z.folderPath).filter(Boolean)])).sort(N7)),k5(__fe,__sc.folders||[],`fs`,__sc.rootName||`PC Folder`),D(p=>{let nx={...p,musicAndAudio:!0,photosAndVideos:!0,allFilesAccess:!0,realTimeSyncEnabled:!0};return D5(nx),nx});let __ac=__d.filter(z=>z.category===`audio`).length;U(`Connected "${__sc.rootName}": ${__ac} song${__ac===1?``:`s`} (auto-ready on every launch)`);return}}catch{}finally{C(!1)}}else if(v&&await s9(v,!0)){await $n(v);let e=Sn.current.filter(e=>e.category===`audio`).length;U(`Scanned ${e} song${e===1?``:`s`} in internal folder order`)}else{if(`showDirectoryPicker`in window)try{let e=await window.showDirectoryPicker({id:`reckoning-all-things-root`,mode:`readwrite`,startIn:`music`});y(e),await C5(e),D(e=>{let t={...e,musicAndAudio:!0,photosAndVideos:!0,allFilesAccess:!0,realTimeSyncEnabled:!0};return D5(t),t}),await $n(e);let t=Sn.current.filter(e=>e.category===`audio`).length;U(`Scanned "${e.name}": ${t} song${t===1?``:`s`} in folder order`);return}catch(e){if((e==null?void 0:e.name)===`AbortError`)return}e?e():k(!0)}',
    ],
    [
      'rr rescan native PC dir when no handle',
      '}}else if(v){await $n(v)}}catch{}finally{C(!1)}',
      '}}else if(v||(!x9()&&window.__NEXUS_DESKTOP__&&__nxGetPcRootDir())){await $n(v)}}catch{}finally{C(!1)}',
    ],
    [
      'xr auto-reconnect on song click & refresh live nativeUrl',
      '}else if(a.nativeUrl)d=a.nativeUrl;else if(a.file)f=a.file,d=URL.createObjectURL(a.file);else{if(f=await m9(a),I.current!==o)return;if(!f){B(!1),U(`Unable to read audio file.`);return}d=URL.createObjectURL(f)}}',
      '}else if(a.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.resolveNativeUrl){d=window.__NEXUS_DESKTOP__.resolveNativeUrl(a.nativePath)||a.nativeUrl||``}else if(a.nativeUrl)d=a.nativeUrl;else if(a.file)f=a.file,d=URL.createObjectURL(a.file);else{f=await m9(a);if(I.current!==o)return;if(!f&&a.id.startsWith(`fs:`)&&window.__NEXUS_RECONNECT_AND_SCAN__){let __rc=await window.__NEXUS_RECONNECT_AND_SCAN__(e);if(I.current!==o)return;if(__rc){if(__rc.nativeUrl)d=__rc.nativeUrl;else if(__rc.file)f=__rc.file;else f=await m9(__rc)}}if(!d&&!f){B(!1),U(window.__NEXUS_PC_DIR_HANDLE__?`Click Reconnect to grant folder access, then play.`:`Unable to read audio file.`);return}if(!d&&f)d=URL.createObjectURL(f)}}',
    ],
    [
      'xr also auto-reconnect ffmpeg/uC decode path when missing file',
      'try{p=await wC(a,{signal:t.signal})}catch(e){',
      'try{let __decEntry=a;if(!__decEntry.nativeUrl&&!__decEntry.file&&!__decEntry.handle&&__decEntry.id.startsWith(`fs:`)&&window.__NEXUS_RECONNECT_AND_SCAN__){let __rc=await window.__NEXUS_RECONNECT_AND_SCAN__(e);__rc&&(__decEntry=__rc)}p=await wC(__decEntry,{signal:t.signal})}catch(e){',
    ],
    [
      'expose __NEXUS_RECONNECT_AND_SCAN__ next to nr',
      'nr=async()=>{v&&await s9(v,!0)&&(await $n(v),U(`Reconnected internal storage`))},',
      'nr=async()=>{v&&await s9(v,!0)&&(await $n(v),U(`Reconnected internal storage`))},__nxRcRef=(window.__NEXUS_PC_DIR_HANDLE__=v||null,window.__NEXUS_RECONNECT_AND_SCAN__=async(__tid)=>{let __dir=window.__NEXUS_PC_DIR_HANDLE__||v;if(!__dir)return null;try{if(await s9(__dir,!0)){let __sc=await c9(__dir),__fe=__sc.entries.filter(z=>__nxIncVid()?!z.filesManagerOnly:z.category!==`video`),__nonFs=Sn.current.filter(z=>!z.id.startsWith(`fs:`)),__d=__nonFs.length>0?[...__fe,...__nonFs]:__fe;h(__d),_(Array.from(new Set([...__sc.folders,...__nonFs.map(z=>z.folderPath).filter(Boolean)])).sort(N7)),x(!1),k5(__fe,__sc.folders,`fs`,__dir.name);return __fe.find(z=>z.id===__tid)||null}}catch{}return null}),',
    ],
    [
      'banner clear messaging on PC web browser',
      '`Tap to resume real-time access to "`,v.name,`"`',
      '`Click any song to play & reconnect "`,v.name,`"`',
    ],
    [
      'suppress reconnect banner when Electron has native URLs',
      'children:[!d&&b&&v&&(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-950/50 px-4 py-2 backdrop-blur-md`,',
      'children:[!d&&b&&v&&!(window.__NEXUS_DESKTOP__&&Vn.some(z=>z.nativeUrl))&&(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-950/50 px-4 py-2 backdrop-blur-md`,',
    ],
    [
      'suppress sidebar reconnect button when Electron has native URLs',
      'children:[b&&v&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>void nr(),',
      'children:[b&&v&&!(window.__NEXUS_DESKTOP__&&Vn.some(z=>z.nativeUrl))&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>void nr(),',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // 64. Direct video playback: play uploaded/local videos directly without auto-decoding or FFmpeg hijacking
  for (const [label, orig, patch] of [
    [
      'video direct fallback ref',
      'nxVidCurDurRef=(0,L.useRef)(0),[x,S]=(0,L.useState)(null)',
      'nxVidCurDurRef=(0,L.useRef)(0),nxVidAltIdxRef=(0,L.useRef)(0),[x,S]=(0,L.useState)(null)',
    ],
    [
      'Gt direct playback fresh URL resolver with fallback chain',
      'let Gt=(0,L.useCallback)(async(e,t)=>{if(Je.current&&(URL.revokeObjectURL(Je.current),Je.current=null),e.nativeUrl){S(e.nativeUrl);return}if(e.file){let t=URL.createObjectURL(e.file);Je.current=t,S(t);return}let n=await m9(e);if(t())return;if(!n){je(`Unable to read video file from storage`);return}let r=URL.createObjectURL(n);Je.current=r,S(r)},[]),',
      'let __nxResolveVidSrc=async(e,step)=>{let __desk=typeof window<`u`&&window.__NEXUS_DESKTOP__,__cap=typeof window<`u`&&window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.InternalStorage,__cands=[];if(e.file)__cands.push({k:`file`,fn:async()=>({u:URL.createObjectURL(e.file),blob:!0})});if(e.nativePath&&__desk&&__desk.resolveNativeUrl){let __du=__desk.resolveNativeUrl(e.nativePath);__du&&__cands.push({k:`pc`,fn:async()=>({u:__du,blob:!1})})}if(e.nativePath&&__cap&&__cap.getNativeStreamUrl)__cands.push({k:`android`,fn:async()=>{try{let __r=await __cap.getNativeStreamUrl({absolutePath:e.nativePath});return __r&&__r.url?{u:__r.url,blob:!1}:null}catch{return null}}});if(e.nativeUrl)__cands.push({k:`nativeUrl`,fn:async()=>({u:e.nativeUrl,blob:!1})});__cands.push({k:`m9`,fn:async()=>{let __f=await m9(e);if(!__f&&e.id&&e.id.startsWith(`fs:`)&&window.__NEXUS_RECONNECT_AND_SCAN__){let __rc=await window.__NEXUS_RECONNECT_AND_SCAN__(e.id);if(__rc){if(__rc.nativeUrl)return{u:__rc.nativeUrl,blob:!1};if(__rc.file)return{u:URL.createObjectURL(__rc.file),blob:!0};__f=await m9(__rc)}}return __f?{u:URL.createObjectURL(__f),blob:!0}:null}});for(let i=step||0;i<__cands.length;i++){try{let __res=await __cands[i].fn();if(__res&&__res.u)return{...__res,next:i+1}}catch{}}return null},Gt=(0,L.useCallback)(async(e,t,startStep)=>{if(Je.current&&(URL.revokeObjectURL(Je.current),Je.current=null),!startStep)nxVidAltIdxRef.current=0;let __res=await __nxResolveVidSrc(e,startStep||0);if(t())return;if(!__res){je(`Unable to read video file from storage.`);ke(!1),w(!1),V(!0);return}nxVidAltIdxRef.current=__res.next,__res.blob&&(Je.current=__res.u),S(__res.u)},[]),',
    ],
    [
      'video open effect plays directly without auto-decode',
      'Ge.current===`SW`||dS(e)?(qe.current=Ge.current===`SW`?`force-transcode`:`remux-or-auto`,Kt(e,{forceTranscode:Ge.current===`SW`})):(qe.current=`none`,Gt(e,()=>t))',
      'Ge.current===`SW`?(qe.current=`force-transcode`,Kt(e,{forceTranscode:!0})):(qe.current=`none`,Gt(e,()=>t))',
    ],
    [
      'Jt skip auto-transcode hijack 1',
      'if(qe.current===`none`&&!($b&&$b.shouldAvoidRemoteVideoUpload&&$b.shouldAvoidRemoteVideoUpload())&&$b&&$b.checkServerVideoAvailable&&await $b.checkServerVideoAvailable()){if(t!==nt.current)return;qe.current=`remux-or-auto`,Kt(e,{forceTranscode:!1,reasonToast:`Converting audio via Universal Engine…`});return}Lt(__msg||`Could not decode this audio track.`)',
      'Lt(__msg||`Playing video directly (audio track not supported here).`)',
    ],
    [
      'Jt skip auto-transcode hijack 2',
      'if(qe.current===`none`&&!($b&&$b.shouldAvoidRemoteVideoUpload&&$b.shouldAvoidRemoteVideoUpload())&&$b&&$b.checkServerVideoAvailable&&!($b.isKnownNoAudio&&$b.isKnownNoAudio(e))&&await $b.checkServerVideoAvailable()){if(t!==nt.current)return;qe.current=`remux-or-auto`,Kt(e,{forceTranscode:!1,reasonToast:`Converting audio via Universal Engine…`});return}Lt(err instanceof Error?err.message:`Could',
      'Lt(err instanceof Error?err.message:`Could',
    ],
    [
      'HW mode switch always restores direct playback',
      'e&&!dS(e)&&qe.current!==`none`&&(Ke.current&&(Ke.current.abort(),Ke.current=null),bS(),qe.current=`none`,Ve(null),Ue(null),Gt(e,()=>!1))',
      'e&&qe.current!==`none`&&(Ke.current&&(Ke.current.abort(),Ke.current=null),bS(),qe.current=`none`,Ve(null),Ue(null),Gt(e,()=>!1))',
    ],
    [
      'video onError tries next direct source instead of auto-decoding',
      'onError:()=>{e&&(qe.current===`none`?(qe.current=`remux-or-auto`,Kt(e,{forceTranscode:!1,reasonToast:`Switched to Universal Codec Engine`})):qe.current===`remux-or-auto`?(qe.current=`force-transcode`,Kt(e,{forceTranscode:!0,reasonToast:`Software decoded for compatibility`})):(ke(!1),w(!1),V(!0),je(`This video format or audio codec could not be decoded in the built-in player.`)))},',
      'onError:()=>{if(!e)return;if(qe.current===`none`){let __step=nxVidAltIdxRef.current||0;__nxResolveVidSrc(e,__step).then(__res=>{if(__res&&__res.u){nxVidAltIdxRef.current=__res.next,Je.current&&(URL.revokeObjectURL(Je.current),Je.current=null),__res.blob&&(Je.current=__res.u),S(__res.u)}else{ke(!1),w(!1),V(!0),je(`This video could not be played directly on this device.`)}}).catch(()=>{ke(!1),w(!1),V(!0),je(`This video could not be played directly on this device.`)});return}ke(!1),w(!1),V(!0),je(`This video format or audio codec could not be decoded in the built-in player.`)},',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // 65. Native & cross-platform file sharing (Android ACTION_SEND / ACTION_SEND_MULTIPLE share sheet, Web Share API, OLED desktop share sheet)
  for (const [label, orig, patch] of [
    [
      '__nxShareFiles helper next to __nxShareTextFile',
      'async function __nxShareTextFile(e,t,n=`application/json`){let r=b9();if(!(r!=null&&r.shareTextFile))return!1;try{let i=await r.shareTextFile({fileName:e,content:t,mimeType:n});return!!(i&&i.shared)}catch{return!1}}',
      'async function __nxShareTextFile(e,t,n=`application/json`){let r=b9();if(!(r!=null&&r.shareTextFile))return!1;try{let i=await r.shareTextFile({fileName:e,content:t,mimeType:n});return!!(i&&i.shared)}catch{return!1}}function __nxFmtShareSize(b){b=Number(b)||0;return b>=1073741824?(b/1073741824).toFixed(2)+` GB`:b>=1048576?(b/1048576).toFixed(2)+` MB`:b>=1024?Math.max(1,Math.round(b/1024))+` KB`:`${b} B`}function __nxOpenDesktopShareSheet(list,onToast){if(typeof document>`u`)return;let prev=document.getElementById(`nexus-share-sheet-overlay`);if(prev)prev.remove();let ov=document.createElement(`div`);ov.id=`nexus-share-sheet-overlay`;ov.setAttribute(`data-nexus-modal`,`true`);ov.style.cssText=`position:fixed;inset:0;z-index:9999;display:flex;align-items:flex-end;justify-content:center;padding:12px;background:rgba(0,0,0,0.72);backdrop-filter:blur(10px);`;let panel=document.createElement(`div`);panel.style.cssText=`width:100%;max-width:480px;border-radius:24px;border:1px solid rgba(255,255,255,0.14);background:#181b20;color:#f4f4f5;padding:16px 18px 20px;box-shadow:0 24px 64px rgba(0,0,0,0.8);font-family:inherit;max-height:85dvh;overflow-y:auto;`;let close=()=>{window.removeEventListener(`keydown`,onKey);ov.remove()};let onKey=ev=>{if(ev.key===`Escape`)close()};window.addEventListener(`keydown`,onKey);ov.addEventListener(`click`,ev=>{if(ev.target===ov)close()});let bar=document.createElement(`div`);bar.style.cssText=`width:38px;height:4px;border-radius:99px;background:rgba(255,255,255,0.24);margin:0 auto 14px;`;panel.appendChild(bar);let totalBytes=list.reduce((s,x)=>s+(Number(x.size)||0),0),hdr=document.createElement(`div`);hdr.style.cssText=`display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;`;let ttl=document.createElement(`div`);ttl.textContent=list.length===1?`Sharing 1 file`:`Sharing ${list.length} files`;ttl.style.cssText=`font-size:17px;font-weight:700;color:#fff;`;let xbtn=document.createElement(`button`);xbtn.type=`button`;xbtn.textContent=`Close`;xbtn.style.cssText=`border-radius:10px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.06);color:#e4e4e7;padding:5px 12px;font-size:12px;font-weight:600;cursor:pointer;`;xbtn.onclick=close;hdr.appendChild(ttl);hdr.appendChild(xbtn);panel.appendChild(hdr);let card=document.createElement(`div`);card.style.cssText=`display:flex;align-items:center;gap:10px;border-radius:14px;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.05);padding:11px 13px;margin-bottom:14px;`;let fi=document.createElement(`div`);fi.innerHTML=`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;let meta=document.createElement(`div`);meta.style.cssText=`min-width:0;flex:1;`;let mn=document.createElement(`div`);mn.textContent=list.length===1?list[0].name:`${list[0].name} + ${list.length-1} more`;mn.style.cssText=`font-size:13px;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`;let ms=document.createElement(`div`);ms.textContent=__nxFmtShareSize(totalBytes);ms.style.cssText=`font-size:11px;color:#94a3b8;margin-top:2px;`;meta.appendChild(mn);meta.appendChild(ms);card.appendChild(fi);card.appendChild(meta);panel.appendChild(card);let grid=document.createElement(`div`);grid.style.cssText=`display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;`;let mkTile=(label,bg,svg,onClick)=>{let b=document.createElement(`button`);b.type=`button`;b.style.cssText=`display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:84px;border-radius:16px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.05);color:#f4f4f5;padding:12px 8px;cursor:pointer;font-size:12px;font-weight:600;`;let ic=document.createElement(`span`);ic.style.cssText=`display:flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:14px;background:${bg};color:#fff;`;ic.innerHTML=svg;let tx=document.createElement(`span`);tx.textContent=label;b.appendChild(ic);b.appendChild(tx);b.onclick=onClick;return b};grid.appendChild(mkTile(`Save Copy`,`#0ea5e9`,`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,async()=>{let n=0;for(let it of list){try{let f=it.file||await m9(it);if(f){let u=URL.createObjectURL(f),a=document.createElement(`a`);a.href=u;a.download=it.name||`file`;a.style.display=`none`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>{try{URL.revokeObjectURL(u)}catch{}},5000);n++}else if(it.nativeUrl){let a=document.createElement(`a`);a.href=it.nativeUrl;a.download=it.name||`file`;document.body.appendChild(a);a.click();a.remove();n++}}catch{}}onToast&&onToast(n>0?`Saved ${n} file(s)`:`Could not read file to save`),close()}));let desk=window.__NEXUS_DESKTOP__;if(list.length===1&&list[0].nativePath&&desk&&desk.revealInFolder){grid.appendChild(mkTile(`Show in Folder`,`#f59e0b`,`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,()=>{desk.revealInFolder(list[0].nativePath),close()}))}grid.appendChild(mkTile(`Copy Info`,`#8b5cf6`,`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,async()=>{let txt=list.map(it=>it.nativePath||it.relativePath||it.name).join(`\\n`);try{await navigator.clipboard.writeText(txt)}catch{let ta=document.createElement(`textarea`);ta.value=txt;ta.style.cssText=`position:fixed;left:-9999px;opacity:0`;document.body.appendChild(ta);ta.select();document.execCommand(`copy`);ta.remove()}onToast&&onToast(`Copied ${list.length===1?`file info`:`file list`}`),close()}));if(typeof navigator<`u`&&typeof navigator.share==`function`){grid.appendChild(mkTile(`System Share`,`#22c55e`,`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`,async()=>{try{let files=[];for(let it of list){let f=it.file||await m9(it);f&&files.push(f instanceof File?f:new File([f],it.name,{type:it.mimeType||f.type||`application/octet-stream`}))}if(files.length>0&&(!navigator.canShare||navigator.canShare({files})))await navigator.share({title:list.length===1?list[0].name:`${list.length} files`,files});else await navigator.share({title:list.length===1?list[0].name:`${list.length} files`,text:list.map(it=>it.name).join(`, `)});close()}catch{}}))}panel.appendChild(grid);ov.appendChild(panel);document.body.appendChild(ov)}async function __nxShareFiles(raw,onToast){let list=(Array.isArray(raw)?raw:[raw]).filter(Boolean);if(!list.length)return!1;let title=list.length===1?`Sharing ${list[0].name}`:`Sharing ${list.length} files`;if(x9()){let plug=b9();if(plug&&plug.shareMediaFiles){try{let items=[],stagedNeed=list.some(it=>!it.nativePath);stagedNeed&&onToast&&onToast(`Preparing ${list.length===1?`file`:`files`} to share…`);for(let it of list){if(it.nativePath){items.push({absolutePath:it.nativePath,fileName:it.name||`file`,mimeType:it.mimeType||``});continue}if(plug.beginNativeFileWrite&&plug.appendNativeFileChunk){let f=it.file||await m9(it);if(!f)continue;let o=await plug.beginNativeFileWrite();if(!(o&&o.sessionId))continue;let sid=o.sessionId,u8=new Uint8Array(await f.arrayBuffer()),cs=1572864;for(let p=0;p<u8.byteLength;p+=cs){let ch=u8.subarray(p,Math.min(p+cs,u8.byteLength)),ak=await plug.appendNativeFileChunk({sessionId:sid,base64Chunk:I9(ch)});if(!(ak&&ak.ok)){sid=``;break}}sid&&items.push({sessionId:sid,fileName:it.name||`file`,mimeType:it.mimeType||f.type||``})}}if(items.length>0){let r=await plug.shareMediaFiles({itemsJson:JSON.stringify(items),title});if(r&&r.shared)return!0;onToast&&onToast((r&&r.error)||`Could not open share sheet`);return!1}}catch(err){onToast&&onToast(`Share failed`);return!1}}}if(typeof navigator<`u`&&typeof navigator.share==`function`){try{let files=[];for(let it of list){let f=it.file||await m9(it);f&&files.push(f instanceof File?f:new File([f],it.name,{type:it.mimeType||f.type||`application/octet-stream`}))}if(files.length>0&&(!navigator.canShare||navigator.canShare({files}))){await navigator.share({title:list.length===1?list[0].name:`${list.length} files`,files});return!0}}catch(err){if(err&&err.name===`AbortError`)return!1}}__nxOpenDesktopShareSheet(list,onToast);return!0}window.__nxShareFiles=__nxShareFiles;',
    ],
    [
      'Audio Now Playing Share button',
      'onClick:()=>{Qn||Un([aa.id])},"aria-label":`Add to playlist`,title:`Add to Playlist`,className:`nexus-hud-np-c2 flex h-12 w-12 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ct,{className:`h-6 w-6 drop-shadow`})})',
      'onClick:()=>{Qn||Un([aa.id])},"aria-label":`Add to playlist`,title:`Add to Playlist`,className:`nexus-hud-np-c2 flex h-12 w-12 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ct,{className:`h-6 w-6 drop-shadow`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>void window.__nxShareFiles(aa),"aria-label":`Share song`,title:`Share`,className:`nexus-hud-np-c2 flex h-12 w-12 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90`,children:(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-5 w-5 drop-shadow`,children:[(0,$.jsx)(`circle`,{cx:18,cy:5,r:3}),(0,$.jsx)(`circle`,{cx:6,cy:12,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:19,r:3}),(0,$.jsx)(`line`,{x1:8.59,y1:13.51,x2:15.42,y2:17.49}),(0,$.jsx)(`line`,{x1:15.41,y1:6.51,x2:8.59,y2:10.49})]})})',
    ],
    [
      'Audio Song Context Menu Share button',
      'children:[(0,$.jsx)(Et,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Add to playlist`})]}),',
      'children:[(0,$.jsx)(Et,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Add to playlist`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let __s=Ln;Rn(null),window.__nxShareFiles(__s)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-sky-400`,children:[(0,$.jsx)(`circle`,{cx:18,cy:5,r:3}),(0,$.jsx)(`circle`,{cx:6,cy:12,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:19,r:3}),(0,$.jsx)(`line`,{x1:8.59,y1:13.51,x2:15.42,y2:17.49}),(0,$.jsx)(`line`,{x1:15.41,y1:6.51,x2:8.59,y2:10.49})]}),(0,$.jsx)(`span`,{children:`Share song`})]}),',
    ],
    [
      'Audio Multi-Select Bar Share button',
      'onClick:()=>{let e=Ea.map(e=>e.id);e.length!==0&&Un(e)},className:`flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Et,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Playlist`})]}),',
      'onClick:()=>{let e=Ea.map(e=>e.id);e.length!==0&&Un(e)},className:`flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Et,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Playlist`})]}),(0,$.jsxs)(`button`,{type:`button`,disabled:Ea.length===0,onClick:()=>{Ea.length!==0&&void window.__nxShareFiles(Ea)},"aria-label":`Share selected items`,className:`flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-sky-300 hover:bg-white/10 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5`,children:[(0,$.jsx)(`circle`,{cx:18,cy:5,r:3}),(0,$.jsx)(`circle`,{cx:6,cy:12,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:19,r:3}),(0,$.jsx)(`line`,{x1:8.59,y1:13.51,x2:15.42,y2:17.49}),(0,$.jsx)(`line`,{x1:15.41,y1:6.51,x2:8.59,y2:10.49})]}),(0,$.jsx)(`span`,{children:`Share`})]}),',
    ],
    [
      'Files Multi-Select Bar Share button',
      '(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>{nxSetMvDest(M||``),nxSetMvList(ft)},className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-sky-300 hover:bg-sky-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Ke,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Move`})]}),',
      '(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>{ft.length>0&&void window.__nxShareFiles(ft)},"aria-label":`Share selected files`,className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-emerald-300 hover:bg-emerald-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5`,children:[(0,$.jsx)(`circle`,{cx:18,cy:5,r:3}),(0,$.jsx)(`circle`,{cx:6,cy:12,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:19,r:3}),(0,$.jsx)(`line`,{x1:8.59,y1:13.51,x2:15.42,y2:17.49}),(0,$.jsx)(`line`,{x1:15.41,y1:6.51,x2:8.59,y2:10.49})]}),(0,$.jsx)(`span`,{children:`Share`})]}),(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>{nxSetMvDest(M||``),nxSetMvList(ft)},className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-sky-300 hover:bg-sky-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Ke,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Move`})]}),',
    ],
    [
      'Files Single-Item Menu Share button',
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetMvDest(V.folderPath||``),nxSetMvList([V]),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ke,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Move to Folder`})]}),',
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let __f=V;ue(null),window.__nxShareFiles(__f)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-emerald-400`,children:[(0,$.jsx)(`circle`,{cx:18,cy:5,r:3}),(0,$.jsx)(`circle`,{cx:6,cy:12,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:19,r:3}),(0,$.jsx)(`line`,{x1:8.59,y1:13.51,x2:15.42,y2:17.49}),(0,$.jsx)(`line`,{x1:15.41,y1:6.51,x2:8.59,y2:10.49})]}),(0,$.jsx)(`span`,{children:`Share file`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetMvDest(V.folderPath||``),nxSetMvList([V]),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ke,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Move to Folder`})]}),',
    ],
    [
      'Video Player More Menu Share button',
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`),className:`flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Ce,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Subtitles & Upload (.srt / .vtt / .ass)`})]}),',
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{at(null),void window.__nxShareFiles(e,Lt)},className:`flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-emerald-400`,children:[(0,$.jsx)(`circle`,{cx:18,cy:5,r:3}),(0,$.jsx)(`circle`,{cx:6,cy:12,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:19,r:3}),(0,$.jsx)(`line`,{x1:8.59,y1:13.51,x2:15.42,y2:17.49}),(0,$.jsx)(`line`,{x1:15.41,y1:6.51,x2:8.59,y2:10.49})]}),(0,$.jsx)(`span`,{children:`Share video`})]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`),className:`flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Ce,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Subtitles & Upload (.srt / .vtt / .ass)`})]}),',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // 67. Dual-audio MKV track detection, language matching & Audio Track switcher (native zero-decode audioTracks on PC Electron + explicit-tap sync switch fallback on Android WebView)
  for (const [label, orig, patch] of [
    [
      'uE audio track state & refs',
      'nxVidAltIdxRef=(0,L.useRef)(0),[x,S]=(0,L.useState)(null)',
      'nxVidAltIdxRef=(0,L.useRef)(0),nxAudMetaRef=(0,L.useRef)([]),nxAudAppliedKeyRef=(0,L.useRef)(``),nxAudNatRef=(0,L.useRef)(!1),[nxAudTracks,nxSetAudTracks]=(0,L.useState)([]),[nxAudIdx,nxSetAudIdx]=(0,L.useState)(0),[nxHasNatAud,nxSetHasNatAud]=(0,L.useState)(!1),[nxAudPref,nxSetAudPref]=(0,L.useState)(()=>{let __b=typeof window<`u`&&window.__KURODECK_VIDEO_BRIDGE__;return __b&&__b.getPreferredVideoAudioLang?__b.getPreferredVideoAudioLang():`auto`}),[x,S]=(0,L.useState)(null)',
    ],
    [
      'uE reset audio track state on video change',
      '!e)bS(),S(null),Ve(null),Ue(null);else return E(0),O(e.durationSec||0),w(!0),at(null),yt(0),ke(!1),je(null),Ve(null),Ue(null),S(null),',
      '!e)bS(),S(null),Ve(null),Ue(null),nxAudMetaRef.current=[],nxAudAppliedKeyRef.current=``,nxAudNatRef.current=!1,nxSetAudTracks([]),nxSetAudIdx(0),nxSetHasNatAud(!1);else return nxAudMetaRef.current=[],nxAudAppliedKeyRef.current=``,nxAudNatRef.current=!1,nxSetAudTracks([]),nxSetAudIdx(0),nxSetHasNatAud(!1),E(0),O(e.durationSec||0),w(!0),at(null),yt(0),ke(!1),je(null),Ve(null),Ue(null),S(null),',
    ],
    [
      'uE enhance Jt to accept audioStreamIndex & add nxStopSwAudio + track switcher helpers',
      'let Jt=(0,L.useCallback)(async e=>{if(tt.current)return;tt.current=!0;let t=++nt.current,$b=window.__KURODECK_VIDEO_BRIDGE__;try{if($b&&$b.checkAudioRequirementForNativeVideo){let __chk=await $b.checkAudioRequirementForNativeVideo(e,m9);if(t!==nt.current)return;if(__chk.status===`no-audio-track`){tt.current=!1,$e(!1),Lt(`This video file has no audio track`);return}}$e(!0),Lt(`Starting audio decoder (E-AC3 / DTS)…`);var n,r;let i=e.file??($b&&$b.getVideoWorkerSource?await $b.getVideoWorkerSource(e,m9):await m9(e));if(!i)throw Error(`Could not read the audio track from storage.`);if(t!==nt.current)return;y.current=!0,on.current();let a=m.current,o=b.current;if(!a||!o)throw Error(`Web Audio is not available here.`);if(a.state===`suspended`){a.resume().catch(()=>{});let __r=()=>{a.resume().then(()=>{et.current&&l.current&&(et.current.seek(l.current.currentTime),!l.current.paused&&et.current.play(l.current.currentTime,l.current.playbackRate))}).catch(()=>{})};Lt(`Tap screen to enable audio`),window.addEventListener(`pointerdown`,__r),window.addEventListener(`touchend`,__r),window.addEventListener(`click`,__r),window.addEventListener(`keydown`,__r)}let __fallback=async __msg=>{if(t!==nt.current)return;$e(!1),y.current=!1,Xe(!1),et.current&&(et.current.destroy(),et.current=null);Lt(__msg||`Playing video directly (audio track not supported here).`)};let s=new aE({file:i,ext:((n=e.name.split(`.`).pop())==null?void 0:n.toLowerCase())||`mkv`,ctx:a,output:o,durationSec:((r=l.current)==null?void 0:r.duration)||e.durationSec||0,onError:m=>{void __fallback(m)},onFirstAudio:()=>{t===nt.current&&($e(!1),Lt(a.state===`suspended`?`Tap screen to enable audio`:`Audio ready`))}});if(await s.init(),t!==nt.current){s.destroy();return}et.current=s,Xe(!0)}catch(err){if(t!==nt.current)return;y.current=!1,Xe(!1),$e(!1);Lt(err instanceof Error?err.message:`Could not decode this audio track.`)}},[Lt,Kt]);',
      'let nxStopSwAudio=(0,L.useCallback)(()=>{nt.current+=1,et.current&&(et.current.destroy(),et.current=null),y.current=!1,tt.current=!1,Xe(!1),$e(!1),l.current&&(l.current.muted=M)},[M]),Jt=(0,L.useCallback)(async(e,__audIdx,__forceRestart)=>{if(tt.current&&!__forceRestart)return;__forceRestart&&(nt.current+=1,et.current&&(et.current.destroy(),et.current=null),Xe(!1)),tt.current=!0;let __idx=typeof __audIdx==`number`&&__audIdx>=0?__audIdx:0,t=++nt.current,$b=window.__KURODECK_VIDEO_BRIDGE__;try{if(!__forceRestart&&$b&&$b.checkAudioRequirementForNativeVideo){let __chk=await $b.checkAudioRequirementForNativeVideo(e,m9);if(t!==nt.current)return;if(__chk.status===`no-audio-track`){tt.current=!1,$e(!1),Lt(`This video file has no audio track`);return}}$e(!0),Lt(__forceRestart?`Switching audio track…`:`Starting audio decoder (E-AC3 / DTS)…`);var n,r;let i=e.file??($b&&$b.getVideoWorkerSource?await $b.getVideoWorkerSource(e,m9):await m9(e));if(!i)throw Error(`Could not read the audio track from storage.`);if(t!==nt.current)return;y.current=!0,on.current();let a=m.current,o=b.current;if(!a||!o)throw Error(`Web Audio is not available here.`);if(a.state===`suspended`){a.resume().catch(()=>{});let __r=()=>{a.resume().then(()=>{et.current&&l.current&&(et.current.seek(l.current.currentTime),!l.current.paused&&et.current.play(l.current.currentTime,l.current.playbackRate))}).catch(()=>{})};Lt(`Tap screen to enable audio`),window.addEventListener(`pointerdown`,__r),window.addEventListener(`touchend`,__r),window.addEventListener(`click`,__r),window.addEventListener(`keydown`,__r)}let __fallback=async __msg=>{if(t!==nt.current)return;$e(!1),y.current=!1,tt.current=!1,Xe(!1),et.current&&(et.current.destroy(),et.current=null),l.current&&(l.current.muted=M);Lt(__msg||`Playing video directly (audio track not supported here).`)};let s=new aE({file:i,ext:((n=e.name.split(`.`).pop())==null?void 0:n.toLowerCase())||`mkv`,audioStreamIndex:__idx,ctx:a,output:o,durationSec:((r=l.current)==null?void 0:r.duration)||e.durationSec||0,onError:m=>{void __fallback(m)},onFirstAudio:()=>{t===nt.current&&($e(!1),Lt(a.state===`suspended`?`Tap screen to enable audio`:`Audio ready`))}});if(await s.init(),t!==nt.current){s.destroy();return}et.current=s,Xe(!0);if(l.current){try{let __ct=l.current.currentTime||0;s.seek(__ct),!l.current.paused&&!l.current.seeking&&s.play(__ct,l.current.playbackRate||1)}catch{}}}catch(err){if(t!==nt.current)return;y.current=!1,tt.current=!1,Xe(!1),$e(!1),l.current&&(l.current.muted=M);Lt(err instanceof Error?err.message:`Could not decode this audio track.`)}},[Lt,Kt,M]),nxVidAudKey=e=>e?`${e.name}:${e.size||0}:${e.lastModified||0}`:``,nxMergeAudioTracks=(vid,meta)=>{let $b=typeof window<`u`&&window.__KURODECK_VIDEO_BRIDGE__,nat=vid&&vid.audioTracks&&typeof vid.audioTracks.length==`number`?vid.audioTracks:null,natCount=nat?nat.length:0,mList=Array.isArray(meta)?meta:[];if(natCount>0){let out=[];for(let i=0;i<natCount;i++){let tr=nat[i],mt=mList[i]||null,trLang=$b&&$b.normalizeAudioLang?$b.normalizeAudioLang(tr&&tr.language):String((tr&&tr.language)||`und`).toLowerCase(),rawLang=trLang&&trLang!==`und`?trLang:(mt&&mt.language)||`und`,lang=$b&&$b.normalizeAudioLang?$b.normalizeAudioLang(rawLang):String(rawLang||`und`).toLowerCase(),langLbl=$b&&$b.formatAudioLanguageLabel?$b.formatAudioLanguageLabel(lang):``,nm=(mt&&mt.name)||(tr&&tr.label)||``,codec=(mt&&mt.codec)||``,ch=(mt&&mt.channels)||0,chTxt=ch===6?`5.1`:ch===8?`7.1`:ch>0?`${ch}ch`:``,tech=[codec,chTxt].filter(Boolean).join(` `),main=nm&&langLbl&&!nm.toLowerCase().includes(langLbl.toLowerCase())?`${langLbl} · ${nm}`:nm||langLbl||`Track ${i+1}`;out.push({index:i,language:lang,languageLabel:langLbl,name:nm,codec,channels:ch,isDefault:mt?!!mt.isDefault:i===0,displayLabel:tech?`${main} (${tech})`:main})}return{tracks:out,hasNative:!0}}return{tracks:mList.map((mt,i)=>({index:i,language:mt.language||`und`,languageLabel:mt.languageLabel||``,name:mt.name||``,codec:mt.codec||``,channels:mt.channels||0,isDefault:!!mt.isDefault,displayLabel:mt.displayLabel||`Track ${i+1}`})),hasNative:!1}},nxApplyNativeAud=(vid,idx,flush)=>{let nat=vid&&vid.audioTracks;if(!nat||!nat.length)return!1;let changed=!1;for(let i=0;i<nat.length;i++){let want=i===idx;if(!!nat[i].enabled!==want){try{nat[i].enabled=want,changed=!0}catch{}}}if(changed&&flush&&Number.isFinite(vid.currentTime)){try{let __p=vid.paused,__ct=vid.currentTime;vid.currentTime=__ct,__p||vid.play().catch(()=>{})}catch{}}return changed},nxSyncAudioTracks=(0,L.useCallback)((vid,forceAuto,prefOverride)=>{if(!e||!vid)return;let $b=typeof window<`u`&&window.__KURODECK_VIDEO_BRIDGE__,isPc=!!($b&&$b.isPcPlayerEnv&&$b.isPcPlayerEnv()),merged=nxMergeAudioTracks(vid,nxAudMetaRef.current);nxAudNatRef.current=merged.hasNative,nxSetHasNatAud(merged.hasNative),nxSetAudTracks(merged.tracks);if(merged.tracks.length===0)return;let key=nxVidAudKey(e),stamp=`${key}|meta:${nxAudMetaRef.current.length}`,pref=isPc?`en`:prefOverride||($b&&$b.getPreferredVideoAudioLang?$b.getPreferredVideoAudioLang():`auto`);if(merged.hasNative&&merged.tracks.length>1){let nat=vid.audioTracks,needApply=forceAuto||nxAudAppliedKeyRef.current!==stamp;if(needApply){nxAudAppliedKeyRef.current=stamp;let saved=!isPc&&!prefOverride&&$b&&$b.getSavedVideoTrackChoice?$b.getSavedVideoTrackChoice(key):null,savedOk=saved!==null&&saved>=0&&saved<merged.tracks.length,target=savedOk?saved:$b&&$b.pickPreferredAudioTrackIndex?$b.pickPreferredAudioTrackIndex(merged.tracks,pref):0;if(isPc&&saved!==null&&saved>=0&&saved<merged.tracks.length&&$b&&$b.isJapaneseAudioTrack&&!$b.isJapaneseAudioTrack(merged.tracks[saved])&&merged.tracks.some(t=>$b.isEnglishAudioTrack&&$b.isEnglishAudioTrack(t))===!1){target=saved}nxApplyNativeAud(vid,target,(vid.currentTime||0)>0.1||!!prefOverride),nxSetAudIdx(target);return}let enabledIdx=-1;for(let i=0;i<nat.length;i++){if(nat[i].enabled){enabledIdx=i;break}}if(isPc&&enabledIdx>=0&&$b&&$b.isJapaneseAudioTrack&&$b.isJapaneseAudioTrack(merged.tracks[enabledIdx])&&merged.tracks.some(t=>!$b.isJapaneseAudioTrack(t))){let fixIdx=$b.pickPreferredAudioTrackIndex? $b.pickPreferredAudioTrackIndex(merged.tracks,`en`):0;nxApplyNativeAud(vid,fixIdx,(vid.currentTime||0)>0.1),nxSetAudIdx(fixIdx);return}enabledIdx>=0&&nxSetAudIdx(enabledIdx);return}if(!merged.hasNative&&nxAudAppliedKeyRef.current!==stamp&&!et.current){nxAudAppliedKeyRef.current=stamp;let prefIdx=isPc&&$b&&$b.pickPreferredAudioTrackIndex?$b.pickPreferredAudioTrackIndex(merged.tracks,`en`):merged.tracks.findIndex(t=>t.isDefault);nxSetAudIdx(prefIdx>=0?prefIdx:0)}},[e]),nxSelectAudioTrack=(0,L.useCallback)(idx=>{if(!e)return;let vid=l.current,$b=typeof window<`u`&&window.__KURODECK_VIDEO_BRIDGE__,isPc=!!($b&&$b.isPcPlayerEnv&&$b.isPcPlayerEnv()),info=nxAudTracks[idx];if(isPc&&info&&$b&&$b.isJapaneseAudioTrack&&$b.isJapaneseAudioTrack(info)&&nxAudTracks.some(t=>!$b.isJapaneseAudioTrack(t))){let engIdx=$b.pickPreferredAudioTrackIndex?$b.pickPreferredAudioTrackIndex(nxAudTracks,`en`):0;vid&&vid.audioTracks&&vid.audioTracks.length>engIdx&&nxApplyNativeAud(vid,engIdx,!0),nxSetAudIdx(engIdx),Lt(`PC player always uses English audio`);return}let key=nxVidAudKey(e);$b&&$b.setSavedVideoTrackChoice&&$b.setSavedVideoTrackChoice(key,idx),nxSetAudIdx(idx);let lbl=info?info.displayLabel:`Track ${idx+1}`;if(vid&&vid.audioTracks&&vid.audioTracks.length>idx){et.current&&nxStopSwAudio(),nxApplyNativeAud(vid,idx,!0),Lt(`Audio: ${lbl}`);return}let defIdx=nxAudTracks.findIndex(t=>t.isDefault),baseIdx=defIdx>=0?defIdx:0;if(idx===baseIdx&&et.current){nxStopSwAudio(),Lt(`Audio: ${lbl} (direct)`);return}if(nxAudTracks.length>1){void Jt(e,idx,!0)}},[e,nxAudTracks,nxStopSwAudio,Jt,Lt]),nxChangeAudPref=(0,L.useCallback)(lang=>{let $b=typeof window<`u`&&window.__KURODECK_VIDEO_BRIDGE__,isPc=!!($b&&$b.isPcPlayerEnv&&$b.isPcPlayerEnv()),nextLang=isPc?`en`:lang;$b&&$b.setPreferredVideoAudioLang&&$b.setPreferredVideoAudioLang(nextLang),nxSetAudPref(nextLang);if(isPc){l.current&&l.current.audioTracks&&l.current.audioTracks.length>1&&nxSyncAudioTracks(l.current,!0,`en`),Lt(`PC player always uses English audio`);return}if(l.current&&l.current.audioTracks&&l.current.audioTracks.length>1){nxSyncAudioTracks(l.current,!0,nextLang);let m=nxMergeAudioTracks(l.current,nxAudMetaRef.current),tIdx=$b&&$b.pickPreferredAudioTrackIndex?$b.pickPreferredAudioTrackIndex(m.tracks,nextLang):0;Lt(`Default audio: ${nextLang===`auto`?`Auto`:nextLang===`default`?`File Default`:m.tracks[tIdx]?m.tracks[tIdx].languageLabel||nextLang.toUpperCase():nextLang.toUpperCase()}`);return}Lt(`Default audio language saved`)},[nxSyncAudioTracks,Lt]);(0,L.useEffect)(()=>{if(!e)return;let dead=!1,$b=typeof window<`u`&&window.__KURODECK_VIDEO_BRIDGE__;if($b&&$b.parseMkvAudioTracksQuick){$b.parseMkvAudioTracksQuick(e,m9).then(list=>{if(dead||!Array.isArray(list)||list.length===0)return;nxAudMetaRef.current=list,l.current&&nxSyncAudioTracks(l.current,!1)}).catch(()=>{})}let vid=l.current,nat=vid&&vid.audioTracks;if(nat&&typeof nat.addEventListener==`function`){let onTrk=()=>{!dead&&l.current&&nxSyncAudioTracks(l.current,!1)};return nat.addEventListener(`addtrack`,onTrk),nat.addEventListener(`change`,onTrk),()=>{dead=!0,nat.removeEventListener(`addtrack`,onTrk),nat.removeEventListener(`change`,onTrk)}}return()=>{dead=!0}},[e,x,nxSyncAudioTracks]);',
    ],
    [
      'uE sync audio tracks on loadedmetadata',
      'nxVidSavedRef.current=null}catch{}}if(!rt.current&&!Ye&&!tt.current&&qe.current===`none`)',
      'nxVidSavedRef.current=null}catch{}}try{nxSyncAudioTracks(t,!1)}catch{}if(!rt.current&&!Ye&&!tt.current&&qe.current===`none`)',
    ],
    [
      'uE Audio Track & Default Language UI in Audio modal',
      '(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`p`,{className:`mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-400`,children:`Equalizer Presets`}),',
      '(nxAudTracks.length>0||/\\.(mkv|webm|mka)$/i.test((e&&e.name)||``))&&(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-2 flex items-center justify-between gap-2`,children:[(0,$.jsx)(`p`,{className:`font-mono text-[11px] uppercase tracking-wider text-zinc-400`,children:`Audio Track`}),(0,$.jsx)(`span`,{className:`font-mono text-[10px] text-zinc-500`,children:nxHasNatAud?`Direct switch`:nxAudTracks.length>1?`Sync switch`:``})]}),nxAudTracks.length>0&&(0,$.jsx)(`div`,{className:`mb-2.5 grid grid-cols-1 gap-1.5`,children:nxAudTracks.map(tr=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSelectAudioTrack(tr.index),className:`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border px-3 text-left text-xs font-medium transition-colors ${nxAudIdx===tr.index?`border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900`}`,children:[(0,$.jsx)(`span`,{className:`truncate`,children:tr.displayLabel}),(0,$.jsxs)(`span`,{className:`flex shrink-0 items-center gap-1.5 font-mono text-[10px]`,children:[tr.isDefault&&(0,$.jsx)(`span`,{className:`rounded bg-white/10 px-1.5 py-0.5 text-zinc-300`,children:`Default`}),nxAudIdx===tr.index&&(0,$.jsx)(`span`,{className:`text-sky-300`,children:`Active`})]})]},tr.index))}),nxAudTracks.length===0&&(0,$.jsx)(`p`,{className:`mb-2.5 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[11px] text-zinc-400`,children:`Single or undetected audio track in this file.`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`p`,{className:`mb-1.5 font-mono text-[10px] uppercase tracking-wider text-zinc-500`,children:`Preferred Language`}),(0,$.jsx)(`div`,{className:`grid grid-cols-4 gap-1.5`,children:[[`auto`,`Auto`],[`en`,`English`],[`ja`,`Japanese`],[`default`,`File Default`]].map(([code,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxChangeAudPref(code),className:`min-h-[34px] rounded-lg border px-1.5 text-[10px] font-semibold transition-colors ${nxAudPref===code?`border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-950 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200`}`,children:lbl},code))})]}),!nxHasNatAud&&nxAudTracks.length>1&&(0,$.jsx)(`p`,{className:`mt-1.5 text-[10px] text-zinc-500`,children:`Picking a non-default track decodes audio only while keeping video direct.`})]}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`p`,{className:`mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-400`,children:`Equalizer Presets`}),',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // 68. PC Smart Pick: wire bulk delete (ni) into __NEXUS_HUB__ and hook sequential Smart Pick video queue into uE
  for (const [label, orig, patch] of [
    [
      'syncAppState expose real bulk deleteEntries (ni)',
      'onImportBackupFile:f=>void dr(f),openFolderPicker:ar,showToast:U})',
      'onImportBackupFile:f=>void dr(f),openFolderPicker:ar,deleteEntries:async e=>{await ni(e)},showToast:U})',
    ],
    [
      'uE Smart Pick sequential video queue prev/next',
      'un=()=>{!r||t.length===0?cn(-10):T>4||t.length<=1?l.current&&(l.current.currentTime=0,E(0)):r(t[ln>0?ln-1:t.length-1])},dn=(0,L.useCallback)(()=>{!r||t.length<=1?cn(10):r(t[(Math.max(0,ln)+1)%t.length])},[r,t,ln,cn]),',
      'un=()=>{let __nh=typeof window<`u`?window.__NEXUS_HUB__:null,__sp=__nh&&__nh.getSmartVideoQueuePrev&&e?__nh.getSmartVideoQueuePrev(e.id):null;if(T<=4&&__sp&&r){r(__sp);return}!r||t.length===0?cn(-10):T>4||t.length<=1?l.current&&(l.current.currentTime=0,E(0)):r(t[ln>0?ln-1:t.length-1])},dn=(0,L.useCallback)(()=>{let __nh=typeof window<`u`?window.__NEXUS_HUB__:null,__sp=__nh&&__nh.getSmartVideoQueueNext&&e?__nh.getSmartVideoQueueNext(e.id):null;if(__sp&&r){r(__sp);return}!r||t.length<=1?cn(10):r(t[(Math.max(0,ln)+1)%t.length])},[r,t,ln,cn,e]),',
    ],
    [
      'uE Smart Pick sequential video queue onEnded',
      'onEnded:()=>{nxVidCurTimeRef.current=0,nxSaveVidPos(!0),oe||(t.length>1&&r?dn():(w(!1),V(!0)))},',
      'onEnded:()=>{nxVidCurTimeRef.current=0,nxSaveVidPos(!0);let __nh=typeof window<`u`?window.__NEXUS_HUB__:null,__sq=__nh&&__nh.getSmartVideoQueueStatus?__nh.getSmartVideoQueueStatus():null,__nx=__nh&&__nh.getSmartVideoQueueNext&&e?__nh.getSmartVideoQueueNext(e.id):null;if(oe)return;if(__nx&&r){r(__nx);return}if(__sq&&__sq.active){__nh.clearSmartVideoQueue&&__nh.clearSmartVideoQueue(),w(!1),V(!0);return}t.length>1&&r?dn():(w(!1),V(!0))},',
    ],
    [
      'Clear Smart Pick video queue when video player closes',
      'onSelectVideo:e=>ri(e),onClose:()=>ri(null)',
      'onSelectVideo:e=>ri(e),onClose:()=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearSmartVideoQueue&&window.__NEXUS_HUB__.clearSmartVideoQueue()}catch{}ri(null)}',
    ],
    [
      'Song options menu Add to Songs of the Year button',
      '(0,$.jsx)(`span`,{children:(qt=Y(Ln).lyrics)!=null&&qt.trim()?`Lyrics (View / Edit)`:`Add Lyrics`})]}),',
      '(0,$.jsx)(`span`,{children:(qt=Y(Ln).lyrics)!=null&&qt.trim()?`Lyrics (View / Edit)`:`Add Lyrics`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let e=Ln.id;Rn(null);try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.addTrackToSongsOfYear&&window.__NEXUS_HUB__.addTrackToSongsOfYear(e)}catch{}},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-amber-200 hover:bg-zinc-800`,children:[(0,$.jsx)(`span`,{className:`inline-flex h-4 w-4 items-center justify-center text-amber-400`,children:`★`}),(0,$.jsx)(`span`,{children:`Add to Songs of the Year`})]}),',
    ],
    [
      'Songs of the Year row directly below Not played',
      '{id:`not-played`,label:`Not played`,count:Ri.filter(e=>Y(e).playCount===0).length,icon:(0,$.jsx)(he,{className:`h-5 w-5 text-zinc-100`})}].map(e=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>cn(e.id),className:`flex min-h-[54px] w-full items-center justify-between px-5 py-2.5 text-left hover:bg-zinc-900/60 transition-colors`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-5`,children:[e.icon,(0,$.jsx)(`span`,{className:`text-[16px] font-normal text-zinc-100`,children:e.label})]}),(0,$.jsx)(`span`,{className:`font-mono text-xs text-zinc-500`,children:e.count})]},e.id))',
      '{id:`not-played`,label:`Not played`,count:Ri.filter(e=>Y(e).playCount===0).length,icon:(0,$.jsx)(he,{className:`h-5 w-5 text-zinc-100`})},{id:`songs-of-year`,label:`Songs of the Year`,count:(()=>{try{let h=window.__NEXUS_HUB__;return h&&h.getSotyTotalCount?h.getSotyTotalCount():0}catch{return 0}})(),icon:(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,className:`h-5 w-5 text-amber-300`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`path`,{d:`M6 9H4.5a2.5 2.5 0 0 1 0-5H6`}),(0,$.jsx)(`path`,{d:`M18 9h1.5a2.5 2.5 0 0 0 0-5H18`}),(0,$.jsx)(`path`,{d:`M4 22h16`}),(0,$.jsx)(`path`,{d:`M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22`}),(0,$.jsx)(`path`,{d:`M14 14.66V17c0 .55-.47.98.97 1.21C16.15 18.75 17 20.24 17 22`}),(0,$.jsx)(`path`,{d:`M18 2H6v7a6 6 0 0 0 12 0V2Z`})]})}].map(e=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{if(e.id===`songs-of-year`){try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openSongsOfYearModal&&window.__NEXUS_HUB__.openSongsOfYearModal()}catch{}return}cn(e.id)},className:`flex min-h-[54px] w-full items-center justify-between px-5 py-2.5 text-left hover:bg-zinc-900/60 transition-colors`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-5`,children:[e.icon,(0,$.jsx)(`span`,{className:`text-[16px] font-normal text-zinc-100`,children:e.label})]}),(0,$.jsx)(`span`,{className:`font-mono text-xs text-zinc-500`,children:e.count})]},e.id))',
    ],
    [
      'Remember Song Position gate bootResumeAudio1',
      'let n=P.current,r=We.current[t.id],i=(r==null?void 0:r.duration)||0,a=!!(r!=null&&r.isAudiobook),__sv=Math.max(!(r!=null&&r.completed)?((r==null?void 0:r.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(t.id,i,`audio:`+t.name+`:`+t.size))||0),o=__sv>=2&&(i<=0||__sv<i-2.5)?__sv:0;',
      'let n=P.current,r=We.current[t.id],i=(r==null?void 0:r.duration)||0,a=!!(r!=null&&r.isAudiobook),__nh=window.__NEXUS_HUB__,__ok=__nh&&__nh.shouldResumeSong?__nh.shouldResumeSong(i,a):a,__sv=__ok?Math.max(!(r!=null&&r.completed)?((r==null?void 0:r.resumePositionSec)||0):0,(__nh&&__nh.getSavedResumeSec&&__nh.getSavedResumeSec(t.id,i,`audio:`+t.name+`:`+t.size,a))||0):0,o=__sv>=2&&(i<=0||__sv<i-2.5)?__sv:0;',
    ],
    [
      'Remember Song Position gate bootResumeAudio2',
      'let i=We.current[t.id],a=(i==null?void 0:i.duration)||0,__sv=Math.max(!(i!=null&&i.completed)?((i==null?void 0:i.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(t.id,a,`audio:`+t.name+`:`+t.size))||0),o=__sv>=2&&(a<=0||__sv<a-2.5)?__sv:0;',
      'let i=We.current[t.id],a=(i==null?void 0:i.duration)||0,__ab=!!(i!=null&&i.isAudiobook),__nh=window.__NEXUS_HUB__,__ok=__nh&&__nh.shouldResumeSong?__nh.shouldResumeSong(a,__ab):__ab,__sv=__ok?Math.max(!(i!=null&&i.completed)?((i==null?void 0:i.resumePositionSec)||0):0,(__nh&&__nh.getSavedResumeSec&&__nh.getSavedResumeSec(t.id,a,`audio:`+t.name+`:`+t.size,__ab))||0):0,o=__sv>=2&&(a<=0||__sv<a-2.5)?__sv:0;',
    ],
    [
      'Remember Song Position gate xrResume',
      '(()=>{let __sv=Math.max(!(g!=null&&g.completed)?((g==null?void 0:g.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e,_,`audio:`+a.name+`:`+a.size))||0);__sv>=2&&(_<=0||__sv<_-2.5)&&(y=__sv)})()',
      '(()=>{let __nh=window.__NEXUS_HUB__,__ok=__nh&&__nh.shouldResumeSong?__nh.shouldResumeSong(_,v):v;if(!__ok)return;let __sv=Math.max(!(g!=null&&g.completed)?((g==null?void 0:g.resumePositionSec)||0):0,(__nh&&__nh.getSavedResumeSec&&__nh.getSavedResumeSec(e,_,`audio:`+a.name+`:`+a.size,v))||0);__sv>=2&&(_<=0||__sv<_-2.5)&&(y=__sv)})()',
    ],
    [
      'Remember Song Position gate audio saveMediaProgress and IndexedDB write',
      'window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveMediaProgress&&window.__NEXUS_HUB__.saveMediaProgress(e,`audio`,t,a,c,__alt);let u={...i,id:e,title:(i==null?void 0:i.title)||(l==null?void 0:l.name.replace(/\\.[^.]+$/,``))||`Track`,artist:(i==null?void 0:i.artist)||`<unknown>`,album:(i==null?void 0:i.album)||(l==null?void 0:l.folderPath.split(`/`).pop())||``,genre:(i==null?void 0:i.genre)||``,duration:a,playCount:(i==null?void 0:i.playCount)||0,lastPlayedAt:(i==null?void 0:i.lastPlayedAt)||Date.now(),addedAt:(i==null?void 0:i.addedAt)||(l==null?void 0:l.lastModified)||Date.now(),isFavorite:(i==null?void 0:i.isFavorite)||!1,resumePositionSec:s,completed:c,bookmarks:i==null?void 0:i.bookmarks};',
      'let __ab=!!(i!=null&&i.isAudiobook),__nh=window.__NEXUS_HUB__,__ok=__nh&&__nh.shouldResumeSong?__nh.shouldResumeSong(a,__ab):__ab,__rs=__ok?s:0;__nh&&__nh.saveMediaProgress&&__nh.saveMediaProgress(e,`audio`,__ok?t:0,a,c,__alt,__ab);let u={...i,id:e,title:(i==null?void 0:i.title)||(l==null?void 0:l.name.replace(/\\.[^.]+$/,``))||`Track`,artist:(i==null?void 0:i.artist)||`<unknown>`,album:(i==null?void 0:i.album)||(l==null?void 0:l.folderPath.split(`/`).pop())||``,genre:(i==null?void 0:i.genre)||``,duration:a,playCount:(i==null?void 0:i.playCount)||0,lastPlayedAt:(i==null?void 0:i.lastPlayedAt)||Date.now(),addedAt:(i==null?void 0:i.addedAt)||(l==null?void 0:l.lastModified)||Date.now(),isFavorite:(i==null?void 0:i.isFavorite)||!1,resumePositionSec:__rs,completed:c,bookmarks:i==null?void 0:i.bookmarks};',
    ],
    [
      'Remember Song Position register host clearer',
      'window.__NEXUS_HUB__&&window.__NEXUS_HUB__.hydrateTrackMetaMap&&window.__NEXUS_HUB__.hydrateTrackMetaMap(E),We.current=E,j(E),',
      'window.__NEXUS_HUB__&&window.__NEXUS_HUB__.hydrateTrackMetaMap&&window.__NEXUS_HUB__.hydrateTrackMetaMap(E),window.__NEXUS_HUB__&&(window.__NEXUS_HUB__.clearHostSongResumeSpots=()=>{let __n=0,__nxt={...We.current};for(let [__k,__v] of Object.entries(__nxt))if(__v&&!__v.isAudiobook&&(__v.resumePositionSec||0)>0){let __u={...__v,resumePositionSec:0};__nxt[__k]=__u,N5(__u),__n++}return We.current=__nxt,j(__nxt),__n}),We.current=E,j(E),',
    ],
    [
      'Remember Song Position settings card below Ignore Song Art',
      'Ct&&(0,$.jsxs)(`div`,{className:`nexus-ps-card nexus-ps-slate space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsx)(`div`,{className:`flex items-center justify-between gap-2`,children:(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[rn?(0,$.jsx)(gt,{className:`h-4 w-4 shrink-0 text-violet-400`}):(0,$.jsx)(Ut,{className:`h-4 w-4 shrink-0 text-violet-400`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Device Dimension`})',
      '(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountSongResumeSettingsCard&&window.__NEXUS_HUB__.mountSongResumeSettingsCard(e)}catch{}}}),Ct&&(0,$.jsxs)(`div`,{className:`nexus-ps-card nexus-ps-slate space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5`,children:[(0,$.jsx)(`div`,{className:`flex items-center justify-between gap-2`,children:(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[rn?(0,$.jsx)(gt,{className:`h-4 w-4 shrink-0 text-violet-400`}):(0,$.jsx)(Ut,{className:`h-4 w-4 shrink-0 text-violet-400`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`span`,{className:`block text-sm font-medium text-zinc-100`,children:`Device Dimension`})',
    ],
    [
      'Auto-Backup host bridge registration in syncAppState',
      'onExportBackup:()=>void ur(),onImportBackupFile:f=>void dr(f),openFolderPicker:ar,deleteEntries:async e=>{await ni(e)},showToast:U})}',
      'onExportBackup:()=>void ur(),onImportBackupFile:f=>void dr(f),openFolderPicker:ar,deleteEntries:async e=>{await ni(e)},showToast:U}),__nh&&__nh.syncAutoBackupHost&&__nh.syncAutoBackupHost({buildBackupJson:()=>T7(),saveAndroidDownloads:x9()?(n,c)=>P9(n,c,`application/json`):void 0,onToast:U})}',
    ],
    [
      'Auto-Backup record manual Android download',
      'if(n.saved){U(`Backup saved to ${n.location||t}`);return}',
      'if(n.saved){try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.recordBackupCompleted&&window.__NEXUS_HUB__.recordBackupCompleted(t,n.location||t)}catch{}U(`Backup saved to ${n.location||t}`);return}',
    ],
    [
      'Auto-Backup record manual Electron desktop download',
      'if(dRes&&dRes.saved){U(`Backup saved to ${dRes.filePath||t}`);return}',
      'if(dRes&&dRes.saved){try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.recordBackupCompleted&&window.__NEXUS_HUB__.recordBackupCompleted(t,dRes.filePath||t)}catch{}U(`Backup saved to ${dRes.filePath||t}`);return}',
    ],
    [
      'Auto-Backup record manual browser download',
      'U(`Backup ready (${t})`),__nxOpenBackupExportModal({content:e,',
      '(()=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.recordBackupCompleted&&window.__NEXUS_HUB__.recordBackupCompleted(t,t)}catch{}})(),U(`Backup ready (${t})`),__nxOpenBackupExportModal({content:e,',
    ],
    [
      'Auto-Backup settings card below Restore Backup button',
      'children:[(0,$.jsx)(Zt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Restore Backup`})]})]}),(0,$.jsx)(OT,{variant:`row`})',
      'children:[(0,$.jsx)(Zt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Restore Backup`})]})]}),(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountAutoBackupSettingsCard&&window.__NEXUS_HUB__.mountAutoBackupSettingsCard(e)}catch{}}}),(0,$.jsx)(OT,{variant:`row`})',
    ],
    [
      'Background Playback startNativeTrack in xr',
      'let b=v?ye:we.current.playbackSpeed;h.src=d,h.playbackRate=b,`preservesPitch`in h&&(h.preservesPitch=we.current.preservePitch),oe(e),de(_>0?_:0),V(y??0);let x=(g==null?void 0:g.title)||(p==null?void 0:p.title)||a.name.replace(/\\.[^.]+$/,``),S=(g==null?void 0:g.artist)||(p==null?void 0:p.artist)||`<unknown>`,C=(g==null?void 0:g.album)||(p==null?void 0:p.album)||a.folderPath.split(`/`).pop()||``,w=NT(g==null?void 0:g.coverBlob),T=we.current.decoder===`ffmpeg`?`SW`:`HW`;IT({preferHardwareDecoder:T===`HW`,decoderMode:T,isVideo:!1,title:x}),E9({keepScreenOn:!1,preferHighRes:!0});if(w||!(g!=null&&g.coverBlob)){FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:w})}else{PT(g.coverBlob).then(__u=>{if(__u&&Cn.current===e)FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:__u})}).catch(()=>{})}try{if(await vr({skipFadeIn:!!(n!=null&&n.gaplessAdvance)}),I.current!==o)return;qe.current!==null&&h.readyState>=1&&(h.currentTime=qe.current,V(qe.current),qe.current=null),B(!0)}catch(t){if(I.current!==o)return;if(t instanceof DOMException&&t.name===`NotAllowedError`){B(!1),U(`Click Play to start audio`);return}if(!(t instanceof DOMException&&t.name===`AbortError`)&&!u&&!R.current.has(e)){pr(e);return}B(!1)}',
      'let b=v?ye:we.current.playbackSpeed,x=(g==null?void 0:g.title)||(p==null?void 0:p.title)||a.name.replace(/\\.[^.]+$/,``),S=(g==null?void 0:g.artist)||(p==null?void 0:p.artist)||`<unknown>`,C=(g==null?void 0:g.album)||(p==null?void 0:p.album)||a.folderPath.split(`/`).pop()||``,w=NT(g==null?void 0:g.coverBlob),__nhBg=window.__NEXUS_HUB__,__bgUsed=!1;if(x9()&&!u&&(a.nativePath||d)&&__nhBg&&__nhBg.startNativeTrack){let __qIds=t&&t.length>0?t:ie.includes(e)?ie:[...ie,e],__qItems=__qIds.map(__qid=>{let __en=Vn.find(__x=>__x.id===__qid);if(!__en)return null;let __mt=We.current[__qid];return{id:__en.id,absolutePath:__en.nativePath||``,url:__en.nativeUrl||``,title:(__mt&&__mt.title)||__en.name.replace(/\\.[^.]+$/,``)||`Track`,artist:(__mt&&__mt.artist)||`<unknown>`,album:(__mt&&__mt.album)||__en.folderPath.split(`/`).pop()||``,durationMs:Math.round(((__mt&&__mt.duration)||0)*1e3),isFavorite:!!(__mt&&__mt.isFavorite)}}).filter(Boolean),__qIdx=Math.max(0,__qItems.findIndex(__x=>__x.id===e));__bgUsed=await __nhBg.startNativeTrack({id:e,absolutePath:a.nativePath||``,url:d||``,title:x,artist:S,album:C,durationMs:Math.round((_>0?_:0)*1e3),positionMs:Math.round((y??0)*1e3),playbackRate:b,volume:hr(),isFavorite:!!(g!=null&&g.isFavorite),queue:__qItems,queueIndex:__qIdx,repeatMode:me,shuffle:fe,artworkBase64:w||null});if(I.current!==o)return;if(__bgUsed){try{h.pause(),h.removeAttribute(`src`)}catch{}qe.current=null,window.__NX_NATIVE_POS_SEC__=y??0,oe(e),de(_>0?_:0),V(y??0),B(!0),!w&&g!=null&&g.coverBlob&&PT(g.coverBlob).then(__u=>{if(__u&&Cn.current===e)FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:__u})}).catch(()=>{})}}if(!__bgUsed){__nhBg&&__nhBg.isNativeAudioActive&&__nhBg.isNativeAudioActive()&&__nhBg.stopNativeAudio&&__nhBg.stopNativeAudio(),h.src=d,h.playbackRate=b,`preservesPitch`in h&&(h.preservesPitch=we.current.preservePitch),oe(e),de(_>0?_:0),V(y??0);let T=we.current.decoder===`ffmpeg`?`SW`:`HW`;IT({preferHardwareDecoder:T===`HW`,decoderMode:T,isVideo:!1,title:x}),E9({keepScreenOn:!1,preferHighRes:!0});if(w||!(g!=null&&g.coverBlob)){FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:w})}else{PT(g.coverBlob).then(__u=>{if(__u&&Cn.current===e)FT({title:x,artist:S,album:C,isPlaying:!0,isFavorite:!!(g!=null&&g.isFavorite),durationSec:_,positionSec:y??0,playbackRate:b,artworkDataUrl:__u})}).catch(()=>{})}try{if(await vr({skipFadeIn:!!(n!=null&&n.gaplessAdvance)}),I.current!==o)return;qe.current!==null&&h.readyState>=1&&(h.currentTime=qe.current,V(qe.current),qe.current=null),B(!0)}catch(t){if(I.current!==o)return;if(t instanceof DOMException&&t.name===`NotAllowedError`){B(!1),U(`Click Play to start audio`);return}if(!(t instanceof DOMException&&t.name===`AbortError`)&&!u&&!R.current.has(e)){pr(e);return}B(!1)}}',
    ],
    [
      'Background Playback resume in vr',
      'vr=(0,L.useCallback)(async e=>{let t=P.current;if(!t)return;',
      'vr=(0,L.useCallback)(async e=>{if(window.__NX_NATIVE_AUDIO_ACTIVE__&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.resumeNativeAudio){window.__NEXUS_HUB__.resumeNativeAudio(),B(!0);return}let t=P.current;if(!t)return;',
    ],
    [
      'Background Playback pause in yr',
      'yr=(0,L.useCallback)(e=>{let t=P.current;if(!t||t.paused)return;',
      'yr=(0,L.useCallback)(e=>{if(window.__NX_NATIVE_AUDIO_ACTIVE__&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.pauseNativeAudio){window.__NEXUS_HUB__.pauseNativeAudio(),B(!1);return}let t=P.current;if(!t||t.paused)return;',
    ],
    [
      'Background Playback play/pause toggle in Pr',
      'else e.getAttribute(`src`)&&!e.error?e.paused||Ae.current?',
      'else if(window.__NX_NATIVE_AUDIO_ACTIVE__){ce?yr():vr()}else e.getAttribute(`src`)&&!e.error?e.paused||Ae.current?',
    ],
    [
      'Background Playback seek in Fr',
      'Fr=e=>{if(V(e),P.current){var t;P.current.currentTime=e;',
      'Fr=e=>{if(V(e),window.__NX_NATIVE_AUDIO_ACTIVE__&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.seekNativeAudio){window.__NX_NATIVE_POS_SEC__=e,window.__NEXUS_HUB__.seekNativeAudio(e);return}if(P.current){var t;P.current.currentTime=e;',
    ],
    [
      'Background Playback volume in Ir',
      'Ir=e=>{mr();let t=Math.min(1,Math.max(0,e));ve.current=t,_e(t);let n=Ee.current?t*.25:t;P.current&&(P.current.volume=n),',
      'Ir=e=>{mr();let t=Math.min(1,Math.max(0,e));ve.current=t,_e(t);let n=Ee.current?t*.25:t;P.current&&(P.current.volume=n),window.__NX_NATIVE_AUDIO_ACTIVE__&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.setNativeVolume&&window.__NEXUS_HUB__.setNativeVolume(n),',
    ],
    [
      'Background Playback previous in wr',
      'wr=(0,L.useCallback)(()=>{if(P.current&&P.current.currentTime>3){P.current.currentTime=0;return}',
      'wr=(0,L.useCallback)(()=>{if(window.__NX_NATIVE_AUDIO_ACTIVE__){if((window.__NX_NATIVE_POS_SEC__||0)>3){Fr(0);return}if(ie.length===0)return;let e=z?ie.indexOf(z):0,t=e>0?e-1:ie.length-1;xr(ie[t]);return}if(P.current&&P.current.currentTime>3){P.current.currentTime=0;return}',
    ],
    [
      'Background Playback speed sync',
      't&&(t.playbackRate=z&&(e=A[z])!=null&&e.isAudiobook?ye:Se.playbackSpeed,`preservesPitch`in t&&(t.preservesPitch=Se.preservePitch))},[z,A,ye,Se.playbackSpeed,Se.preservePitch]);',
      't&&(t.playbackRate=z&&(e=A[z])!=null&&e.isAudiobook?ye:Se.playbackSpeed,`preservesPitch`in t&&(t.preservesPitch=Se.preservePitch)),window.__NX_NATIVE_AUDIO_ACTIVE__&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.setNativePlaybackRate&&window.__NEXUS_HUB__.setNativePlaybackRate(z&&(e=A[z])!=null&&e.isAudiobook?ye:Se.playbackSpeed)},[z,A,ye,Se.playbackSpeed,Se.preservePitch]);',
    ],
    [
      'Background Playback stop in zT',
      'async function zT(){`mediaSession`in navigator&&(navigator.mediaSession.metadata=null,navigator.mediaSession.playbackState=`none`);let e=kT();if(e)try{await e.clearMedia()}catch{}}',
      'async function zT(){`mediaSession`in navigator&&(navigator.mediaSession.metadata=null,navigator.mediaSession.playbackState=`none`);try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.stopNativeAudio&&window.__NEXUS_HUB__.stopNativeAudio()}catch{}let e=kT();if(e)try{await e.clearMedia()}catch{}}',
    ],
    [
      'Background Playback live state sync + reopen recovery effect',
      'let n=WT({onPlay:()=>{let e=P.current;Cn.current&&(!e||!e.getAttribute(`src`))?Sr.current(Cn.current):vr()},onPause:()=>yr(),onPrev:wr,onNext:()=>Cr(),onFavorite:()=>{Cn.current&&Dr(Cn.current)},onSeekTo:e,onStop:t,onFocusPause:()=>{},onFocusRegain:()=>{},onFocusDuck:()=>{},onSystemSleep:()=>{}});return()=>{n()}},[wr,Cr,Dr,ue,ye,mr,hr,yr,vr]);',
      'let n=WT({onPlay:()=>{let e=P.current;window.__NX_NATIVE_AUDIO_ACTIVE__?vr():Cn.current&&(!e||!e.getAttribute(`src`))?Sr.current(Cn.current):vr()},onPause:()=>yr(),onPrev:wr,onNext:()=>Cr(),onFavorite:()=>{Cn.current&&Dr(Cn.current)},onSeekTo:e,onStop:t,onFocusPause:()=>{},onFocusRegain:()=>{},onFocusDuck:()=>{},onSystemSleep:()=>{}}),__nhBg=window.__NEXUS_HUB__,__applyBg=__st=>{if(!__st)return;if(!__st.active){window.__NX_NATIVE_AUDIO_ACTIVE__&&(__nhBg.setNativeAudioActive(!1),B(!1));return}if(__st.trackId&&__st.trackId!==Cn.current&&oe(__st.trackId),typeof __st.positionMs==`number`){let __s=__st.positionMs/1e3;window.__NX_NATIVE_POS_SEC__=__s,V(__s)}typeof __st.durationMs==`number`&&__st.durationMs>0&&de(__st.durationMs/1e3),B(!!__st.playing),__st.error&&__st.trackId&&(__nhBg.setNativeAudioActive(!1),Sr.current(__st.trackId))},__unBg=__nhBg&&__nhBg.subscribeNativePlaybackState?__nhBg.subscribeNativePlaybackState(__applyBg):null;__nhBg&&__nhBg.getNativePlaybackState&&x9()&&__nhBg.getNativePlaybackState().then(__applyBg).catch(()=>{});return()=>{n(),__unBg&&__unBg()}},[wr,Cr,Dr,ue,ye,mr,hr,yr,vr]);',
    ],
    [
      'Background Playback battery exemption card in Player Settings',
      'mountAutoBackupSettingsCard&&window.__NEXUS_HUB__.mountAutoBackupSettingsCard(e)}catch{}}}),(0,$.jsx)(OT,{variant:`row`})',
      'mountAutoBackupSettingsCard&&window.__NEXUS_HUB__.mountAutoBackupSettingsCard(e)}catch{}}}),(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountBackgroundPlaybackSettingsCard&&window.__NEXUS_HUB__.mountBackgroundPlaybackSettingsCard(e)}catch{}}}),(0,$.jsx)(OT,{variant:`row`})',
    ],
    [
      'Background Playback save native resume position on track switch',
      'fr(e,P.current.currentTime||0,t)',
      'fr(e,window.__NX_NATIVE_AUDIO_ACTIVE__?(window.__NX_NATIVE_POS_SEC__||0):(P.current.currentTime||0),t)',
    ],
    [
      'Wallpaper upload GIF magic-byte sniff',
      'let t=e.type===`image/gif`||e.name.toLowerCase().endsWith(`.gif`),n=e.type.startsWith(`video/`)||/\\.(mp4|webm)$/i.test(e.name),r,i;if(!n)try{let t=URL.createObjectURL(e),n=await new Promise(e=>{let n=new Image;n.onload=()=>e({w:n.naturalWidth,h:n.naturalHeight}),n.onerror=()=>e({w:0,h:0}),n.src=t});URL.revokeObjectURL(t),n.w>0&&(r=n.w,i=n.h)}catch{}let a=await u9(e,e.type||(t?`image/gif`:`image/jpeg`)),o={id:`wp:${Date.now()}:${Math.random().toString(36).slice(2,7)}`,name:e.name,mimeType:e.type||(t?`image/gif`:`image/jpeg`),isGif:t,isVideo:n,size:e.size,width:r,height:i,createdAt:Date.now(),blob:a};',
      'let t=e.type===`image/gif`||e.name.toLowerCase().endsWith(`.gif`),n=e.type.startsWith(`video/`)||/\\.(mp4|webm)$/i.test(e.name),__wpMime=e.type||``;if(!t&&!n)try{let __hd=new Uint8Array(await e.slice(0,16).arrayBuffer()),__sn=__nxSniffBytesMime(__hd,e.type);__sn===`image/gif`?(t=!0,__wpMime=`image/gif`):!__wpMime&&__sn&&(__wpMime=__sn)}catch{}let r,i;if(!n)try{let __u=URL.createObjectURL(e),__d=await new Promise(res=>{let im=new Image;im.onload=()=>res({w:im.naturalWidth,h:im.naturalHeight}),im.onerror=()=>res({w:0,h:0}),im.src=__u});URL.revokeObjectURL(__u),__d.w>0&&(r=__d.w,i=__d.h)}catch{}let __finalMime=__wpMime||(t?`image/gif`:`image/jpeg`),a=await u9(e,__finalMime),o={id:`wp:${Date.now()}:${Math.random().toString(36).slice(2,7)}`,name:e.name,mimeType:__finalMime,isGif:t,isVideo:n,size:e.size,width:r,height:i,createdAt:Date.now(),blob:a};',
    ],
    [
      'NEXUS #1 Lock-Screen card in Player Settings',
      'mountBackgroundPlaybackSettingsCard&&window.__NEXUS_HUB__.mountBackgroundPlaybackSettingsCard(e)}catch{}}}),(0,$.jsx)(OT,{variant:`row`})',
      'mountBackgroundPlaybackSettingsCard&&window.__NEXUS_HUB__.mountBackgroundPlaybackSettingsCard(e)}catch{}}}),(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountLockScreenSettingsCard&&window.__NEXUS_HUB__.mountLockScreenSettingsCard(e)}catch{}}}),(0,$.jsx)(OT,{variant:`row`})',
    ],
    [
      'NEXUS #1 Lock-Screen host bridge sync',
      'syncAutoBackupHost({buildBackupJson:()=>T7(),saveAndroidDownloads:x9()?(n,c)=>P9(n,c,`application/json`):void 0,onToast:U})',
      'syncAutoBackupHost({buildBackupJson:()=>T7(),saveAndroidDownloads:x9()?(n,c)=>P9(n,c,`application/json`):void 0,onToast:U}),__nh&&__nh.syncLockScreenHost&&__nh.syncLockScreenHost({getCurrentTrack:()=>{if(!z)return null;let __e=Vn.find(x=>x.id===z),__m=Kn[z];return{id:z,title:(__m&&__m.title)||(__e&&__e.name.replace(/\\.[^.]+$/,``))||Ar||`NEXUS #1`,artist:(__m&&__m.artist)||jr||`<unknown>`,album:(__m&&__m.album)||Mr||`NEXUS #1`,durationSec:ue||(__m&&__m.duration)||Nr||0,isFavorite:!!(__m&&__m.isFavorite),coverUrl:(__m&&__m.coverUrl)||void 0,lyrics:(__m&&__m.lyrics)||``}},getQueue:()=>{let __ids=(ie&&ie.length>0?ie:Vn.map(x=>x.id)),__byId=new Map(Vn.map(x=>[x.id,x]));return __ids.map(id=>{let __e=__byId.get(id);if(!__e)return null;let __m=Kn[id];return{id,title:(__m&&__m.title)||__e.name.replace(/\\.[^.]+$/,``),artist:(__m&&__m.artist)||`<unknown>`,album:(__m&&__m.album)||`NEXUS #1`,durationSec:(__m&&__m.duration)||0,isFavorite:!!(__m&&__m.isFavorite),coverUrl:(__m&&__m.coverUrl)||void 0,lyrics:(__m&&__m.lyrics)||``}}).filter(Boolean)},getPlaybackState:()=>({playing:!!ce,positionSec:window.__NX_NATIVE_AUDIO_ACTIVE__?(window.__NX_NATIVE_POS_SEC__||0):((P.current&&P.current.currentTime)||0),durationSec:ue||Nr||0}),getPlaylists:()=>te||[],onTogglePlay:()=>void Pr(),onPrev:()=>void wr(),onNext:()=>void Cr(),onSeekTo:sec=>{let __s=Math.max(0,Number(sec)||0);if(window.__NX_NATIVE_AUDIO_ACTIVE__&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.seekNativeAudio){window.__NX_NATIVE_POS_SEC__=__s,window.__NEXUS_HUB__.seekNativeAudio(__s*1e3),V(__s)}else if(P.current){try{P.current.currentTime=__s}catch{}V(__s)}},onToggleFavorite:id=>void Dr(id),onPlayTrack:(id,qIds)=>void xr(id,qIds),onAddTrackToPlaylist:(pid,tid)=>{N(n=>n.map(pl=>{if(pl.id!==pid||pl.trackIds.includes(tid))return pl;let r={...pl,trackIds:[...pl.trackIds,tid]};return I5(r),r}))},onCreatePlaylistWithTrack:(name,tid)=>{let n={id:`pl:${Date.now()}`,name,trackIds:[tid],createdAt:Date.now()};I5(n),N(prev=>[...prev,n])},onToast:U})',
    ],
    [
      'Monthly Recap card in Player Settings',
      'mountLockScreenSettingsCard&&window.__NEXUS_HUB__.mountLockScreenSettingsCard(e)}catch{}}}),(0,$.jsx)(OT,{variant:`row`})',
      'mountLockScreenSettingsCard&&window.__NEXUS_HUB__.mountLockScreenSettingsCard(e)}catch{}}}),(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountMonthlyRecapSettingsCard&&window.__NEXUS_HUB__.mountMonthlyRecapSettingsCard(e)}catch{}}}),(0,$.jsx)(OT,{variant:`row`})',
    ],
    [
      'Monthly Recap host bridge sync',
      'onCreatePlaylistWithTrack:(name,tid)=>{let n={id:`pl:${Date.now()}`,name,trackIds:[tid],createdAt:Date.now()};I5(n),N(prev=>[...prev,n])},onToast:U})',
      'onCreatePlaylistWithTrack:(name,tid)=>{let n={id:`pl:${Date.now()}`,name,trackIds:[tid],createdAt:Date.now()};I5(n),N(prev=>[...prev,n])},onToast:U}),__nh&&__nh.syncMonthlyRecapHost&&__nh.syncMonthlyRecapHost({getCurrentTrack:()=>{if(!z)return null;let __e=Vn.find(x=>x.id===z),__m=Kn[z];return{id:z,title:(__m&&__m.title)||(__e&&__e.name.replace(/\\.[^.]+$/,``))||Ar||`NEXUS #1`,artist:(__m&&__m.artist)||jr||`<unknown>`,folderPath:(__e&&__e.folderPath)||``,addedAt:(__m&&(__m.importedAt||__m.addedAt))||(__e&&__e.lastModified)||0}},isPlaying:()=>!!ce,getAudioEntries:()=>Vn.map(__e=>{let __m=Kn[__e.id];return{id:__e.id,title:(__m&&__m.title)||__e.name.replace(/\\.[^.]+$/,``),artist:(__m&&__m.artist)||`<unknown>`,folderPath:__e.folderPath||``,addedAt:(__m&&(__m.importedAt||__m.addedAt))||__e.lastModified||0}}),onToast:U})',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error('Missing ' + label + ' hook point');
    html = html.replace(orig, patch);
  }

  // Step 61: Consolidate all Player Settings features into the single bottom Settings tab
  // and remove all top/player-bar Settings gear buttons.
  const nxFindMatchingClose = (src, openIdx, openCh, closeCh) => {
    let depth = 0;
    let i = openIdx;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '`' || ch === '"' || ch === "'") {
        const q = ch;
        i++;
        while (i < src.length) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === q) { i++; break; }
          if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
            i += 2;
            let td = 1;
            while (i < src.length && td > 0) {
              const c = src[i];
              if (c === '`' || c === '"' || c === "'") {
                const q2 = c;
                i++;
                while (i < src.length) {
                  if (src[i] === '\\') { i += 2; continue; }
                  if (src[i] === q2) { i++; break; }
                  i++;
                }
                continue;
              }
              if (c === '{') td++;
              else if (c === '}') td--;
              i++;
            }
            continue;
          }
          i++;
        }
        continue;
      }
      if (ch === openCh) depth++;
      else if (ch === closeCh) {
        depth--;
        if (depth === 0) return i;
      }
      i++;
    }
    throw new Error(`Unmatched ${openCh} at ${openIdx}`);
  };

  const nxSplitTopLevelItems = (src, arrStart, arrEnd) => {
    const items = [];
    let i = arrStart + 1;
    let itemStart = i;
    let p = 0;
    let b = 0;
    let c = 0;
    while (i < arrEnd) {
      const ch = src[i];
      if (ch === '`' || ch === '"' || ch === "'") {
        const q = ch;
        i++;
        while (i < arrEnd) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === q) { i++; break; }
          if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
            i += 2;
            let td = 1;
            while (i < arrEnd && td > 0) {
              const tc = src[i];
              if (tc === '`' || tc === '"' || tc === "'") {
                const q2 = tc;
                i++;
                while (i < arrEnd) {
                  if (src[i] === '\\') { i += 2; continue; }
                  if (src[i] === q2) { i++; break; }
                  i++;
                }
                continue;
              }
              if (tc === '{') td++;
              else if (tc === '}') td--;
              i++;
            }
            continue;
          }
          i++;
        }
        continue;
      }
      if (ch === '(') p++;
      else if (ch === ')') p--;
      else if (ch === '[') b++;
      else if (ch === ']') b--;
      else if (ch === '{') c++;
      else if (ch === '}') c--;
      else if (ch === ',' && p === 0 && b === 0 && c === 0) {
        items.push([itemStart, i]);
        itemStart = i + 1;
      }
      i++;
    }
    if (itemStart < arrEnd) items.push([itemStart, arrEnd]);
    return items;
  };

  // A. Add nxSettingsOnly prop to DE
  const deSigOrig = 'var DE=({audioEntries:e,';
  if (!html.includes(deSigOrig)) throw new Error('Missing Step 61 DE signature');
  html = html.replace(deSigOrig, 'var DE=({nxSettingsOnly:nxSO=!1,audioEntries:e,');

  // B. Keep single DE instance mounted for both audio and settings tabs; remove separate mountSettingsTab branch
  const appDeOrig = 'f===`audio`&&(0,$.jsx)(DE,{';
  if (!html.includes(appDeOrig)) throw new Error('Missing Step 61 App DE render');
  html = html.replace(appDeOrig, '(f===`audio`||f===`settings`)&&(0,$.jsx)(DE,{nxSettingsOnly:f===`settings`,');

  const oldSettingsBranch =
    ',f===`settings`&&(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full overflow-y-auto`,ref:el=>{try{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountSettingsTab&&window.__NEXUS_HUB__.mountSettingsTab(el)}catch{}}})';
  if (!html.includes(oldSettingsBranch)) throw new Error('Missing Step 61 old settings branch');
  html = html.replace(oldSettingsBranch, '');

  // C. Redirect __NEXUS_OPEN_PLAYER_SETTINGS__ safely to the bottom Settings tab
  const oldOpenPs = 'window.__NEXUS_OPEN_PLAYER_SETTINGS__=()=>sr(!0);';
  if (!html.includes(oldOpenPs)) throw new Error('Missing Step 61 __NEXUS_OPEN_PLAYER_SETTINGS__');
  html = html.replace(oldOpenPs, 'window.__NEXUS_OPEN_PLAYER_SETTINGS__=()=>T(`settings`);');

  // D. Remove all 4 top/player-bar Settings gear buttons (header, mini/desktop bar, More menu, fullscreen Now Playing)
  for (const [label, needle, commaMode] of [
    [
      'headerGear',
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>sr(!0),"aria-label":`Player settings`,title:`Player Settings`',
      'before',
    ],
    [
      'miniBarGear',
      '(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!0),"aria-label":`Player settings`,className:`flex h-9 w-9',
      'after',
    ],
    [
      'menuItemSettings',
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),sr(!0)}',
      'before',
    ],
    [
      'fullPlayerGear',
      '(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!0),"aria-label":`Player settings`,className:`nexus-hud-np-c2btn',
      'none',
    ],
  ]) {
    const s = html.indexOf(needle);
    if (s === -1) throw new Error(`Missing Step 61 ${label}`);
    const prefixLen = needle.startsWith('(0,$.jsx)(') ? '(0,$.jsx)'.length : '(0,$.jsxs)'.length;
    const end = nxFindMatchingClose(html, s + prefixLen, '(', ')') + 1;
    let rmStart = s;
    let rmEnd = end;
    if (commaMode === 'before') {
      if (html[rmStart - 1] !== ',') throw new Error(`Expected leading comma before ${label}`);
      rmStart -= 1;
    } else if (commaMode === 'after') {
      if (html[rmEnd] !== ',') throw new Error(`Expected trailing comma after ${label}`);
      rmEnd += 1;
    }
    html = html.slice(0, rmStart) + html.slice(rmEnd);
  }

  // E. Convert Player Settings dialog (child [13]) to inline full-page Settings view when nxSO is true,
  //    and hide header/list/smart-pick bar/mini bar (children [0..3]) when nxSO is true.
  const psHeaderTitleOrig = 'children:`Player Settings`})]}),';
  if (!html.includes(psHeaderTitleOrig)) throw new Error('Missing Step 61 PS header title');
  html = html.replace(psHeaderTitleOrig, 'children:`Settings`})]}),');

  const psCloseBtnOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!1),"aria-label":`Close settings`,className:`nexus-ps-close flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-5 w-5`})})';
  if (!html.includes(psCloseBtnOrig)) throw new Error('Missing Step 61 PS close button');
  html = html.replace(psCloseBtnOrig, `!nxSO&&${psCloseBtnOrig}`);

  const psFirstCardMountOrig =
    '(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountLibraryStatsSettingsCard&&window.__NEXUS_HUB__.mountLibraryStatsSettingsCard(e)}catch{}}}),';
  if (!html.includes(psFirstCardMountOrig)) throw new Error('Missing Step 61 Library Stats mount anchor');
  html = html.replace(
    psFirstCardMountOrig,
    '(0,$.jsx)(`div`,{ref:e=>{try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountSettingsQuickCard&&window.__NEXUS_HUB__.mountSettingsQuickCard(e)}catch{}}}),' +
      psFirstCardMountOrig
  );

  const smartPickToggleOrig = 'onClick:()=>{Ca.togglePickMode(),sr(!1)},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px]';
  if (!html.includes(smartPickToggleOrig)) throw new Error('Missing Step 61 Smart Pick toggle');
  html = html.replace(
    smartPickToggleOrig,
    'onClick:()=>{Ca.togglePickMode(),sr(!1),nxSO&&T(`audio`)},className:`nexus-ps-card nexus-ps-slate flex min-h-[46px]'
  );

  const psDialogOpenOrig =
    'or&&(0,$.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4`,onClick:()=>sr(!1),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),role:`dialog`,"aria-modal":`true`,"aria-label":`Player settings`,className:`nexus-ps-dialog relative max-h-[88dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl`,children:[';
  if (!html.includes(psDialogOpenOrig)) throw new Error('Missing Step 61 PS dialog opener');
  html = html.replace(
    psDialogOpenOrig,
    '(or||nxSO)&&(0,$.jsx)(`div`,{className:nxSO?`steady-scroll h-full w-full overflow-y-auto`:`fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4`,onClick:nxSO?void 0:()=>sr(!1),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),role:nxSO?`region`:`dialog`,"aria-modal":nxSO?void 0:`true`,"aria-label":`Settings`,className:nxSO?`nexus-ps-dialog nexus-ps-inline relative mx-auto w-full max-w-2xl space-y-4 px-3.5 pt-4 pb-28 text-zinc-100`:`nexus-ps-dialog relative max-h-[88dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-5 text-zinc-100 sm:rounded-2xl`,children:['
  );

  // Wrap DE children [0..3] with !nxSO&&(...) from end to start so indices stay valid
  const deRetIdx = html.indexOf('return(0,$.jsxs)(`div`,{className:`nexus-hud-de ');
  if (deRetIdx === -1) throw new Error('Missing Step 61 DE return');
  const deChKey = html.indexOf('children:[', deRetIdx);
  const deArrStart = deChKey + 'children:'.length;
  const deArrEnd = nxFindMatchingClose(html, deArrStart, '[', ']');
  const deChildren = nxSplitTopLevelItems(html, deArrStart, deArrEnd);
  if (deChildren.length !== 20) {
    throw new Error(`Expected 20 DE children in Step 61, got ${deChildren.length}`);
  }
  for (let ci = 3; ci >= 0; ci--) {
    const [cs, ce] = deChildren[ci];
    html = html.slice(0, cs) + `!nxSO&&(${html.slice(cs, ce)})` + html.slice(ce);
  }

  // Flat edge-to-edge styling for inline Settings view (respects default, OLED, OLED-HC, Parchment, Filigree & Cyber HUD)
  const inlinePsCss =
    '.nexus-ps-dialog.nexus-ps-inline{max-height:none!important;overflow:visible!important;border:0!important;border-radius:0!important;box-shadow:none!important;background:transparent!important;background-image:none!important;}' +
    '.nexus-ps-dialog.nexus-ps-inline .nexus-ps-top-ticks{display:none!important;}' +
    'html[data-nx-ps="on"] .nexus-ps-dialog.nexus-ps-inline{border:0!important;border-radius:0!important;box-shadow:none!important;background:transparent!important;background-image:none!important;}' +
    'html[data-nx-bg="oled"] .nexus-ps-dialog.nexus-ps-inline,html[data-nx-bg="oled-hc"] .nexus-ps-dialog.nexus-ps-inline{background:#000000!important;}' +
    'html[data-nx-skin="parchment"] .nexus-ps-dialog.nexus-ps-inline,html[data-nx-skin="filigree"] .nexus-ps-dialog.nexus-ps-inline{background:transparent!important;background-image:none!important;}';
  const nxInlineHeadCloseIdx = html.indexOf('</head>');
  if (nxInlineHeadCloseIdx === -1) throw new Error('Missing </head> for Step 61 inline CSS');
  html = html.slice(0, nxInlineHeadCloseIdx) + `<style id="nexus-ps-inline-styles">${inlinePsCss}</style>` + html.slice(nxInlineHeadCloseIdx);

  // Step 62: Route PDF Reader AI voices to the live dramatic Gemini 3.8 TTS server
  for (const [label, orig, patch] of [
    [
      'Step 62 live TTS server default URL',
      'var Zw=`https://ais-pre-iobwwoq4lomt4vax7zs6bl-854876328213.us-east1.run.app`',
      'var Zw=`https://ais-pre-fk3ltiu2rsvzjmxfucyyis-771219631866.us-west2.run.app`',
    ],
    [
      'Step 62 prefer injected server URL for /api/tts',
      'function iT(e){let t=rT(e);return t?`${t}/api/tts`:eT()||nT()||tT()?`${Zw}/api/tts`:`/api/tts`}',
      'function iT(e){let t=rT(e);if(t)return`${t}/api/tts`;if(eT()||nT()||tT()){let w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${w||Zw}/api/tts`}return`/api/tts`}',
    ],
    [
      'Step 62 prefer injected server URL for /api/health',
      'function aT(e){let t=rT(e);return t?`${t}/api/health`:eT()||nT()||tT()?`${Zw}/api/health`:`/api/health`}',
      'function aT(e){let t=rT(e);if(t)return`${t}/api/health`;if(eT()||nT()||tT()){let w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${w||Zw}/api/health`}return`/api/health`}',
    ],
    [
      'Step 62 longer mobile health check timeout',
      'let a=new AbortController,o=setTimeout(()=>a.abort(),2400);',
      'let a=new AbortController,o=setTimeout(()=>a.abort(),4500);',
    ],
    [
      'Step 62 longer dramatic Gemini TTS timeout',
      'let g=!1,y=setTimeout(()=>{g=!0,h.abort()},14e3);',
      'let g=!1,y=setTimeout(()=>{g=!0,h.abort()},32e3);',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error(`Missing ${label}`);
    html = html.replace(orig, patch);
  }

  // Prefer natural/dramatic playback rate & show clearer status when cloud voice generates
  const ttsStatusOrig = 'let e=iT(u),t=await fetch(e,{method:`POST`,headers:{"Content-Type":`application/json`},signal:h.signal,body:JSON.stringify({text:i.slice(0,2900),voiceName:o,style:s,language:n==null?void 0:n.language})});clearTimeout(y);let a=await t.json();if(!t.ok||!a.audioDataUrl)throw Error(a.error||`TTS server error (${t.status})`);Se.current[l]=a.audioDataUrl,d7(d,a.audioDataUrl),ve(`gemini`),f(a.audioDataUrl)';
  if (!html.includes(ttsStatusOrig)) throw new Error('Missing Step 62 TTS fetch handler');
  html = html.replace(
    ttsStatusOrig,
    'me(``),ve(`gemini`);let e=iT(u),t=await fetch(e,{method:`POST`,headers:{"Content-Type":`application/json`},signal:h.signal,body:JSON.stringify({text:i.slice(0,2900),voiceName:o,style:s,language:n==null?void 0:n.language})});clearTimeout(y);let a=await t.json();if(!t.ok||!a.audioDataUrl)throw Error(a.error||`TTS server error (${t.status})`);Se.current[l]=a.audioDataUrl,d7(d,a.audioDataUrl),ve(`gemini`),f(a.audioDataUrl)'
  );

  // Also ensure the offline Android fallback picks the highest-quality voice instead of the first robotic voice
  const deviceVoicePickOrig = 'let a=r.length>0?r:t;if(a.length>0){let t=a[p%a.length];n=t,e[t].lang&&(i=e[t].lang)}';
  if (!html.includes(deviceVoicePickOrig)) throw new Error('Missing Step 62 Android voice fallback picker');
  html = html.replace(
    deviceVoicePickOrig,
    'let __hq=t.filter(idx=>!/rjs|sfg|pico|espeak|compact/i.test(e[idx].voiceURI||e[idx].name||``)),a=r.length>0?r.filter(idx=>__hq.includes(idx)).length>0?r.filter(idx=>__hq.includes(idx)):r:__hq.length>0?__hq:t;if(a.length>0){let t=a[p%a.length];n=t,e[t].lang&&(i=e[t].lang)}'
  );

  // Step 63: Delete all existing voices and replace with 3 newly generated natural English voices
  // (Arthur · Classic Storyteller, Clara · Vivid Narrator, Victor · Dramatic Theater)
  const d7Start = html.indexOf('var D7=[{id:`Kore`');
  const o7Start = html.indexOf('],O7=[{id:`builtin:kore-audiobook`');
  const k7Start = html.indexOf('],k7=[{id:`pack:offline-us-warm`');
  const a7Start = html.indexOf('],A7={folder:`asc`');
  if (d7Start === -1 || o7Start === -1 || k7Start === -1 || a7Start === -1) {
    throw new Error('Missing Step 63 voice list markers (D7/O7/k7/A7)');
  }

  const threeVoicesBlock =
    'var D7=[' +
      '{id:`Orus`,label:`Arthur`,tone:`Warm Baritone · Classic English Storyteller`,defaultStyle:`Deep, warm, velvety English audiobook storyteller with natural breathing and dramatic pauses`},' +
      '{id:`Sulafat`,label:`Clara`,tone:`Natural Alto · Expressive English Narrator`,defaultStyle:`Warm, intimate, emotionally alive English female audiobook narrator with gentle dramatic nuance`},' +
      '{id:`Fenrir`,label:`Victor`,tone:`Dramatic Bass · Cinematic English Theater`,defaultStyle:`Rich, bold, gripping dramatic English theater narrator with powerful dynamic range`}' +
    '],O7=[' +
      '{id:`builtin:arthur-storyteller`,name:`Arthur · Classic Storyteller`,engine:`gemini-tts`,voiceName:`Orus`,stylePrompt:`Deep, warm, velvety English audiobook storyteller with calm cinematic gravitas, natural breathing, and dramatic pauses`,rate:.96,language:`English (en-US)`,notes:`Deep natural English male voice for fantasy, epics, and classic novels.`,isBuiltIn:!0,createdAt:1},' +
      '{id:`builtin:clara-narrator`,name:`Clara · Vivid Narrator`,engine:`gemini-tts`,voiceName:`Sulafat`,stylePrompt:`Warm, intimate, emotionally alive English female audiobook narrator with soft natural breaths and expressive phrasing`,rate:1,language:`English (en-US)`,notes:`Expressive natural English female voice for fiction, drama, and literature.`,isBuiltIn:!0,createdAt:2},' +
      '{id:`builtin:victor-theater`,name:`Victor · Dramatic Theater`,engine:`gemini-tts`,voiceName:`Fenrir`,stylePrompt:`Rich, bold, gripping dramatic English theater narrator with powerful dynamic range and authentic conviction`,rate:1,language:`English (en-US)`,notes:`Intense dramatic English voice for dark fantasy, action, and thrillers.`,isBuiltIn:!0,createdAt:3}' +
    '],k7=[]';
  html = html.slice(0, d7Start) + threeVoicesBlock + html.slice(a7Start + 1);

  // Snap all default & removed voice IDs cleanly to Arthur · Classic Storyteller
  html = html.replaceAll('`builtin:kore-audiobook`', '`builtin:arthur-storyteller`');
  const oldVoiceLoad = 'async function o7(){return await _5(`activeVoiceReaderId`)??`builtin:arthur-storyteller`}';
  if (html.includes(oldVoiceLoad)) {
    html = html.replace(
      oldVoiceLoad,
      'async function o7(){let __v=await _5(`activeVoiceReaderId`);return!__v||![`builtin:arthur-storyteller`,`builtin:clara-narrator`,`builtin:victor-theater`].includes(__v)?`builtin:arthur-storyteller`:__v}',
    );
  }
  // One-time cleanup: delete all old saved/offline custom voices from IndexedDB so only the 3 new English voices appear
  const oldI7 = 'async function i7(){return await _5(`customVoiceReaders`)??[]}';
  if (!html.includes(oldI7)) throw new Error('Missing Step 63 i7 loader');
  html = html.replace(
    oldI7,
    'async function i7(){try{if(localStorage.getItem(`nexus_voices_reset_v4`)!==`1`){await v5(`customVoiceReaders`,[]),await v5(`activeVoiceReaderId`,`builtin:arthur-storyteller`),localStorage.setItem(`nexus_voices_reset_v4`,`1`);return[]}}catch{}return await _5(`customVoiceReaders`)??[]}',
  );
  const fallbackVoiceNameOrig = 'o=(n==null?void 0:n.voiceName)||`Kore`';
  if (html.includes(fallbackVoiceNameOrig)) {
    html = html.replace(fallbackVoiceNameOrig, 'o=(n==null?void 0:n.voiceName)||`Orus`');
  }

  // Play real pre-generated studio English preview MP3s instantly when previewing Arthur, Clara, or Victor
  const previewGateOrig = 'if(!await sT(n)){await _T({text:t,rate:e.rate,languageHint:e.language,personaHint:e.voiceName,onDone:()=>F(null),onError:e=>{F(null),re(e)}});return}';
  if (!html.includes(previewGateOrig)) throw new Error('Missing Step 63 preview gate');
  html = html.replace(
    previewGateOrig,
    'let __pvMap={"builtin:arthur-storyteller":`./assets/voices/arthur-preview.mp3`,"builtin:clara-narrator":`./assets/voices/clara-preview.mp3`,"builtin:victor-theater":`./assets/voices/victor-preview.mp3`},__pvUrl=__pvMap[e.id];if(__pvUrl){try{ae.current||(ae.current=new Audio),ae.current.src=__pvUrl,ae.current.playbackRate=e.rate||1,ae.current.onended=()=>F(null),ae.current.onerror=()=>F(null),await ae.current.play();return}catch{}}' +
      previewGateOrig,
  );

  // Tune offline fallback pitch/slots cleanly for the 3 English voices
  const htOrig = 'case`charon`:case`orus`:return{pitch:.85,slotOffset:1};';
  if (html.includes(htOrig)) {
    html = html.replace(
      htOrig,
      'case`arthur`:case`charon`:case`orus`:return{pitch:.88,slotOffset:1};case`clara`:return{pitch:1.02,slotOffset:2};case`victor`:return{pitch:.82,slotOffset:0};',
    );
  }

  // Step 64: Probe all candidate server URLs for downloaded apps and explain clearly if falling back to phone voice
  const sTOrig =
    'async function sT(e){if(typeof navigator<`u`&&navigator.onLine===!1)return!1;let t=rT(e);if(!t&&!eT()&&!nT()&&!tT())return!0;let n=aT(t),r=$w.get(n),i=r!=null&&r.ok?12e4:45e3;if(r&&Date.now()-r.checkedAt<i)return r.ok;let a=new AbortController,o=setTimeout(()=>a.abort(),4500);try{let e=await fetch(n,{method:`GET`,signal:a.signal});if(clearTimeout(o),!e.ok||!(e.headers.get(`content-type`)||``).includes(`application/json`))return $w.set(n,{ok:!1,checkedAt:Date.now()}),!1;let t=await e.json(),r=!!(t.ok&&t.hasGeminiKey);return $w.set(n,{ok:r,checkedAt:Date.now()}),r}catch{return clearTimeout(o),$w.set(n,{ok:!1,checkedAt:Date.now()}),!1}}';
  if (!html.includes(sTOrig)) throw new Error('Missing Step 64 sT() health check');
  html = html.replace(
    sTOrig,
    'async function sT(e){if(typeof navigator<`u`&&navigator.onLine===!1)return!1;let t=rT(e);if(!t&&!eT()&&!nT()&&!tT())return!0;let __c=[];if(t)__c.push(t);else{if(typeof window<`u`&&Array.isArray(window.__NEXUS_SERVER_CANDIDATES__))for(let u of window.__NEXUS_SERVER_CANDIDATES__){let nu=rT(u);nu&&!__c.includes(nu)&&__c.push(nu)}if(typeof window<`u`&&window.__NEXUS_SERVER_URL__){let nu=rT(window.__NEXUS_SERVER_URL__);nu&&!__c.includes(nu)&&__c.push(nu)}let dz=rT(Zw);dz&&!__c.includes(dz)&&__c.push(dz)}for(let base of __c){let n=`${base}/api/health`,r=$w.get(n),i=r!=null&&r.ok?12e4:1e4;if(r&&Date.now()-r.checkedAt<i){if(r.ok){try{window.__NEXUS_ACTIVE_TTS_BASE__=base}catch{}return!0}continue}let a=new AbortController,o=setTimeout(()=>a.abort(),4500);try{let resp=await fetch(n,{method:`GET`,signal:a.signal});if(clearTimeout(o),!resp.ok||!(resp.headers.get(`content-type`)||``).includes(`application/json`)){$w.set(n,{ok:!1,checkedAt:Date.now()});continue}let data=await resp.json(),ok=!!(data.ok&&data.hasGeminiKey);if($w.set(n,{ok,checkedAt:Date.now()}),ok){try{window.__NEXUS_ACTIVE_TTS_BASE__=base}catch{}return!0}}catch{clearTimeout(o),$w.set(n,{ok:!1,checkedAt:Date.now()})}}return!1}',
  );

  const iTOrig =
    'function iT(e){let t=rT(e);if(t)return`${t}/api/tts`;if(eT()||nT()||tT()){let w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${w||Zw}/api/tts`}return`/api/tts`}';
  if (!html.includes(iTOrig)) throw new Error('Missing Step 64 iT()');
  html = html.replace(
    iTOrig,
    'function iT(e){let t=rT(e);if(t)return`${t}/api/tts`;if(eT()||nT()||tT()){let ab=typeof window<`u`&&window.__NEXUS_ACTIVE_TTS_BASE__?rT(window.__NEXUS_ACTIVE_TTS_BASE__):``,w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${ab||w||Zw}/api/tts`}return`/api/tts`}',
  );

  const silentHealthFallbackOrig = 'if(!await sT(u)){p();return}';
  if (!html.includes(silentHealthFallbackOrig)) throw new Error('Missing Step 64 silent fallback gate');
  html = html.replace(
    silentHealthFallbackOrig,
    'if(!await sT(u)){me(typeof navigator<`u`&&navigator.onLine===!1?`Offline: using phone voice. Previously played pages still replay in natural voice.`:`Natural voice server unreachable (publish the app for Arthur/Clara/Victor in the downloaded APK/HTML) — using phone voice.`);p();return}',
  );

  const silentCatchFallbackOrig = 'catch(e){if(clearTimeout(y),(e==null?void 0:e.name)===`AbortError`&&!g)return;p()}';
  if (!html.includes(silentCatchFallbackOrig)) throw new Error('Missing Step 64 silent catch fallback');
  html = html.replace(
    silentCatchFallbackOrig,
    'catch(e){if(clearTimeout(y),(e==null?void 0:e.name)===`AbortError`&&!g)return;me(`Could not reach natural AI voice right now — using phone voice.`);p()}',
  );

  // Step 65: Persist & bidirectionally sync Hardware-Accelerated Video Decoding (HW / HW+ / SW)
  const hwInitStateOrig = '[I,re]=(0,L.useState)(`HW`)';
  if (!html.includes(hwInitStateOrig)) throw new Error('Missing Step 65 I state');
  html = html.replace(
    hwInitStateOrig,
    '[I,re]=(0,L.useState)(()=>{try{if(localStorage.getItem(`nexus_hw_video_decode_v1`)===`0`)return`SW`;if(localStorage.getItem(`nexus_video_decoder_mode_v1`)===`HW+`)return`HW+`}catch{}return`HW`})',
  );

  const hwInitRefOrig = 'Ge=(0,L.useRef)(`HW`)';
  if (!html.includes(hwInitRefOrig)) throw new Error('Missing Step 65 Ge ref');
  html = html.replace(
    hwInitRefOrig,
    'Ge=(0,L.useRef)(I),nxHwFnRef=(0,L.useRef)(null)',
  );

  const hwGeEffectOrig = '(0,L.useEffect)(()=>{Ge.current=I},[I]);';
  if (!html.includes(hwGeEffectOrig)) throw new Error('Missing Step 65 Ge effect');
  html = html.replace(
    hwGeEffectOrig,
    '(0,L.useEffect)(()=>{Ge.current=I},[I]),(0,L.useEffect)(()=>{nxHwFnRef.current=fn}),(0,L.useEffect)(()=>{let __onHw=ev=>{let d=ev&&ev.detail;if(!d||d.fromPlayer)return;let m=d.mode||(d.enabled?`HW`:`SW`);if(Ge.current!==m&&nxHwFnRef.current)nxHwFnRef.current(m,{fromSettings:!0})};window.addEventListener(`nexus:hw-video-decode-changed`,__onHw);return()=>window.removeEventListener(`nexus:hw-video-decode-changed`,__onHw)},[]);',
  );

  const hwProbeAssignOrig = 't&&(Le(o),ze(s))';
  if (!html.includes(hwProbeAssignOrig)) throw new Error('Missing Step 65 HW probe assign');
  html = html.replace(
    hwProbeAssignOrig,
    't&&(Le(o),ze(s),(()=>{try{let __hevc=!!((s&&s.hevcHardwareSupported)||(s&&s.supports4kHardwareDecoding)||(o&&o.supports4kHardwareDecoding));window.__NEXUS_HW_DECODE_INFO__={hardwareAccelerated:!!(o&&o.hardwareAccelerated),hevcHardwareSupported:__hevc,preferredHevcDecoder:(s&&s.preferredHevcDecoder)||(s&&s.preferred4kDecoder)||(o&&o.preferredDecoder)||``};window.dispatchEvent(new CustomEvent(`nexus:hw-codec-info`))}catch{}})())',
  );

  const hwVcOrig = 'window.__NEXUS_VIDEO_PLAYER_CONTROLS__={togglePlayPause:sn,seekDelta:cn,';
  if (!html.includes(hwVcOrig)) throw new Error('Missing Step 65 __NEXUS_VIDEO_PLAYER_CONTROLS__');
  html = html.replace(
    hwVcOrig,
    'window.__NEXUS_VIDEO_PLAYER_CONTROLS__={togglePlayPause:sn,seekDelta:cn,setDecoderMode:m=>{if(nxHwFnRef.current)nxHwFnRef.current(m,{fromSettings:!0})},getDecoderMode:()=>Ge.current,',
  );

  const hwFnOrig =
    'fn=(0,L.useCallback)(t=>{re(t),t===`HW+`?(j===1&&ee(1.35),Lt(`HW+ Decoder (Hardware + Audio Boost)`)):t===`SW`?(ee(1),Lt(`SW Universal FFmpeg Decoder`),e&&qe.current!==`force-transcode`&&(qe.current=`force-transcode`,Kt(e,{forceTranscode:!0}))):(ee(1),Lt(`HW Decoder (Hardware Acceleration)`),e&&qe.current!==`none`&&(Ke.current&&(Ke.current.abort(),Ke.current=null),bS(),qe.current=`none`,Ve(null),Ue(null),Gt(e,()=>!1)))},[j,e,Kt,Lt,Gt])';
  if (!html.includes(hwFnOrig)) throw new Error('Missing Step 65 fn decoder handler');
  html = html.replace(
    hwFnOrig,
    'fn=(0,L.useCallback)((t,__opt)=>{let __fromSet=!!(__opt&&__opt.fromSettings);re(t),Ge.current=t;try{localStorage.setItem(`nexus_hw_video_decode_v1`,t===`SW`?`0`:`1`),localStorage.setItem(`nexus_video_decoder_mode_v1`,t),__fromSet||window.dispatchEvent(new CustomEvent(`nexus:hw-video-decode-changed`,{detail:{enabled:t!==`SW`,mode:t,fromPlayer:!0}}))}catch{}t===`HW+`?(j===1&&ee(1.35),Lt(`HW+ Decoder (Hardware + Audio Boost)`)):t===`SW`?(ee(1),Lt(`SW Universal FFmpeg Decoder`),e&&qe.current!==`force-transcode`&&(qe.current=`force-transcode`,Kt(e,{forceTranscode:!0}))):(ee(1),Lt(`HW Decoder (Hardware Acceleration)`),e&&qe.current!==`none`&&(Ke.current&&(Ke.current.abort(),Ke.current=null),bS(),qe.current=`none`,Ve(null),Ue(null),Gt(e,()=>!1)))},[j,e,Kt,Lt,Gt])',
  );

  const hwErrOrig = 'je(`This video could not be played directly on this device.`)';
  if (html.includes(hwErrOrig)) {
    html = html.replaceAll(
      hwErrOrig,
      'je(`Direct HW playback failed for this file. Switch Decoder to SW (or turn off Hardware Video Decoding in Settings).`)',
    );
  }

  // Step 66: Add Slowed + Reverb feature inside the Equalizer (stereo ConvolverNode hall reverb + vinyl pitch drop)
  const srLeOrig =
    'lE={normal:{label:`Normal`,gains:[0,0,0,0,0]},cinema:{label:`Cinema`,gains:[3.5,1.5,-1,2.5,4]},voice:{label:`Voice Boost`,gains:[-2,1,5,4,1]},bass:{label:`Bass Boost`,gains:[6,4,0,1,1.5]},night:{label:`Night Mode`,gains:[-3,1,3,2,-2]}}';
  if (!html.includes(srLeOrig)) throw new Error('Missing Step 66 lE presets');
  html = html.replace(
    srLeOrig,
    'nxBuildReverbIR=(ctx,durSec=2.4,decay=2.75)=>{let sr=Math.max(22050,Math.min(48000,ctx.sampleRate||44100)),len=Math.max(1024,Math.floor(sr*durSec)),buf=ctx.createBuffer(2,len,sr),fadeIn=Math.max(16,Math.floor(sr*.016));for(let ch=0;ch<2;ch++){let d=buf.getChannelData(ch),prev=0;for(let i=0;i<len;i++){let env=Math.pow(1-i/len,decay);if(i<fadeIn)env*=i/fadeIn;let white=Math.random()*2-1;prev=prev*.58+white*.42;d[i]=prev*env*.85}}return buf},lE={normal:{label:`Normal`,gains:[0,0,0,0,0]},cinema:{label:`Cinema`,gains:[3.5,1.5,-1,2.5,4]},voice:{label:`Voice Boost`,gains:[-2,1,5,4,1]},bass:{label:`Bass Boost`,gains:[6,4,0,1,1.5]},night:{label:`Night Mode`,gains:[-3,1,3,2,-2]},slowed:{label:`Slowed + Reverb`,gains:[4.5,2,-1,-2.5,-3]}}',
  );

  const srRefsOrig = 'nxAudNatRef=(0,L.useRef)(!1)';
  if (!html.includes(srRefsOrig)) throw new Error('Missing Step 66 uE refs anchor');
  html = html.replace(
    srRefsOrig,
    'nxAudNatRef=(0,L.useRef)(!1),nxSrDryRef=(0,L.useRef)(null),nxSrWetRef=(0,L.useRef)(null),nxSrConvRef=(0,L.useRef)(null),nxSrLpRef=(0,L.useRef)(null),nxSrPrevRateRef=(0,L.useRef)(1)',
  );

  const srStateOrig = '[P,F]=(0,L.useState)(1)';
  if (!html.includes(srStateOrig)) throw new Error('Missing Step 66 P speed state');
  html = html.replace(
    srStateOrig,
    '[nxSr,nxSetSr]=(0,L.useState)(()=>{try{let r=JSON.parse(localStorage.getItem(`nexus_slowed_reverb_v1`)||`null`);if(r&&typeof r==`object`)return{enabled:!!r.enabled,speed:Math.max(.6,Math.min(1,Number(r.speed)||.85)),reverb:Math.max(0,Math.min(100,Number.isFinite(Number(r.reverb))?Number(r.reverb):45)),dropPitch:r.dropPitch!==!1}}catch{}return{enabled:!1,speed:.85,reverb:45,dropPitch:!0}}),[P,F]=(0,L.useState)(()=>{try{let r=JSON.parse(localStorage.getItem(`nexus_slowed_reverb_v1`)||`null`);if(r&&r.enabled)return Math.max(.6,Math.min(1,Number(r.speed)||.85))}catch{}return 1})',
  );

  const srAnDisconnectOrig = 'h.current&&h.current.disconnect(),m.current=null),g.current=[],h.current=null,b.current=null,_.current=!1';
  if (!html.includes(srAnDisconnectOrig)) throw new Error('Missing Step 66 an() rebuild disconnect');
  html = html.replace(
    srAnDisconnectOrig,
    'h.current&&h.current.disconnect(),nxSrDryRef.current&&nxSrDryRef.current.disconnect(),nxSrWetRef.current&&nxSrWetRef.current.disconnect(),nxSrConvRef.current&&nxSrConvRef.current.disconnect(),nxSrLpRef.current&&nxSrLpRef.current.disconnect(),m.current=null),g.current=[],h.current=null,b.current=null,nxSrDryRef.current=null,nxSrWetRef.current=null,nxSrConvRef.current=null,nxSrLpRef.current=null,_.current=!1',
  );

  const srAnGraphOrig =
    'if(l.connect(c),t){c.gain.value=cE;let e=i.createDynamicsCompressor();e.threshold.value=-6,e.knee.value=6,e.ratio.value=12,e.attack.value=.003,e.release.value=.25,c.connect(e),e.connect(i.destination)}else c.connect(i.destination);';
  if (!html.includes(srAnGraphOrig)) throw new Error('Missing Step 66 an() graph');
  html = html.replace(
    srAnGraphOrig,
    'l.connect(c);let __nxOut=i.destination;if(t){c.gain.value=cE;let e=i.createDynamicsCompressor();e.threshold.value=-6,e.knee.value=6,e.ratio.value=12,e.attack.value=.003,e.release.value=.25,e.connect(i.destination),__nxOut=e}let __dry=i.createGain(),__wet=i.createGain();__dry.gain.value=1,__wet.gain.value=0,c.connect(__dry),__dry.connect(__nxOut),nxSrDryRef.current=__dry,nxSrWetRef.current=__wet;try{let __cv=i.createConvolver(),__lp=i.createBiquadFilter();__cv.buffer=nxBuildReverbIR(i,2.4,2.75),__lp.type=`lowpass`,__lp.frequency.value=3600,__lp.Q.value=.7,c.connect(__cv),__cv.connect(__lp),__lp.connect(__wet),__wet.connect(__nxOut),nxSrConvRef.current=__cv,nxSrLpRef.current=__lp}catch{}',
  );

  const srEqEffectOrig =
    '(0,L.useEffect)(()=>{(ce!==`normal`||j>1)&&an();let e=lE[ce].gains;g.current.forEach((t,n)=>{t.gain.value=e[n]??0}),h.current&&(h.current.gain.value=(I===`HW+`?j:1)*(y.current?cE:1))},[ce,j,I,an,Ye])';
  if (!html.includes(srEqEffectOrig)) throw new Error('Missing Step 66 EQ effect');
  html = html.replace(
    srEqEffectOrig,
    '(0,L.useEffect)(()=>{try{localStorage.setItem(`nexus_slowed_reverb_v1`,JSON.stringify(nxSr))}catch{}},[nxSr]),(0,L.useEffect)(()=>{(ce!==`normal`||j>1||(nxSr.enabled&&nxSr.reverb>0))&&an();let e=(lE[ce]||lE.normal).gains;g.current.forEach((t,n)=>{t.gain.value=e[n]??0}),h.current&&(h.current.gain.value=(I===`HW+`?j:1)*(y.current?cE:1));let __ctx=m.current,__wetAmt=nxSr.enabled?Math.max(0,Math.min(1,nxSr.reverb/100)):0;if(__ctx&&nxSrDryRef.current&&nxSrWetRef.current){let __now=__ctx.currentTime;nxSrDryRef.current.gain.setTargetAtTime(1-__wetAmt*.28,__now,.03),nxSrWetRef.current.gain.setTargetAtTime(__wetAmt*.92,__now,.03),nxSrLpRef.current&&nxSrLpRef.current.frequency.setTargetAtTime(4800-__wetAmt*2200,__now,.04)}},[ce,j,I,an,Ye,nxSr])',
  );

  const srUnmountOrig = 'h.current&&h.current.disconnect(),m.current=null);try{var e;let t=screen.orientation;';
  if (!html.includes(srUnmountOrig)) throw new Error('Missing Step 66 unmount cleanup');
  html = html.replace(
    srUnmountOrig,
    'h.current&&h.current.disconnect(),nxSrDryRef.current&&nxSrDryRef.current.disconnect(),nxSrWetRef.current&&nxSrWetRef.current.disconnect(),nxSrConvRef.current&&nxSrConvRef.current.disconnect(),nxSrLpRef.current&&nxSrLpRef.current.disconnect(),m.current=null);try{var e;let t=screen.orientation;',
  );

  const srRateEffectOrig =
    'if(e){if(e.playbackRate=P,e.loop=oe,e.volume=Math.min(1,Math.max(0,k)),Ye){var t;e.muted=!0,(t=et.current)==null||t.setVolume(M?0:k)}else e.muted=M}},[P,oe,M,k,x,Ye])';
  if (!html.includes(srRateEffectOrig)) throw new Error('Missing Step 66 playbackRate effect');
  html = html.replace(
    srRateEffectOrig,
    'if(e){let __keepPitch=!(nxSr.enabled&&nxSr.dropPitch);if(`preservesPitch`in e&&(e.preservesPitch=__keepPitch),`webkitPreservesPitch`in e&&(e.webkitPreservesPitch=__keepPitch),`mozPreservesPitch`in e&&(e.mozPreservesPitch=__keepPitch),e.playbackRate=P,e.loop=oe,e.volume=Math.min(1,Math.max(0,k)),Ye){var t;e.muted=!0,(t=et.current)==null||t.setVolume(M?0:k)}else e.muted=M}},[P,oe,M,k,x,Ye,nxSr.enabled,nxSr.dropPitch])',
  );

  const srEqUiOrig =
    '(0,$.jsx)(`div`,{className:`grid grid-cols-2 gap-2 sm:grid-cols-3`,children:Object.keys(lE).map(e=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>B(e),className:`min-h-[42px] rounded-xl border px-3 text-xs font-medium ${ce===e?`border-sky-500/60 bg-sky-500/20 text-sky-200`:`border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900`}`,children:lE[e].label},e))})]})';
  if (!html.includes(srEqUiOrig)) throw new Error('Missing Step 66 EQ presets UI');
  html = html.replace(
    srEqUiOrig,
    '(0,$.jsx)(`div`,{className:`grid grid-cols-2 gap-2 sm:grid-cols-3`,children:Object.keys(lE).map(e=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>{if(e===`slowed`){let __on=!nxSr.enabled||ce!==`slowed`;if(__on){P>=.95&&(nxSrPrevRateRef.current=P),B(`slowed`),nxSetSr(p=>({...p,enabled:!0})),F(nxSr.speed),an(),Lt(`Slowed + Reverb ON (${nxSr.speed.toFixed(2)}× · ${nxSr.reverb}%)`)}else{B(`normal`),nxSetSr(p=>({...p,enabled:!1})),F(nxSrPrevRateRef.current||1),Lt(`Slowed + Reverb OFF`)}return}B(e)},className:`min-h-[42px] rounded-xl border px-3 text-xs font-medium ${ce===e||(e===`slowed`&&nxSr.enabled)?`border-violet-500/70 bg-violet-500/20 text-violet-200`:`border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900`}`,children:lE[e].label},e))})]}),(0,$.jsxs)(`div`,{className:`space-y-3 rounded-xl border ${nxSr.enabled?`border-violet-500/50 bg-violet-950/20`:`border-zinc-800 bg-zinc-950`} p-3.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`p`,{className:`text-xs font-semibold text-white`,children:`Slowed + Reverb`}),(0,$.jsx)(`p`,{className:`font-mono text-[10px] text-zinc-400`,children:nxSr.enabled?`${nxSr.speed.toFixed(2)}× speed · ${nxSr.reverb}% reverb`:`Dreamy slowed tempo & stereo hall reverb`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{if(!nxSr.enabled){P>=.95&&(nxSrPrevRateRef.current=P),ce===`normal`&&B(`slowed`),nxSetSr(p=>({...p,enabled:!0})),F(nxSr.speed),an(),Lt(`Slowed + Reverb ON (${nxSr.speed.toFixed(2)}× · ${nxSr.reverb}%)`)}else{ce===`slowed`&&B(`normal`),nxSetSr(p=>({...p,enabled:!1})),F(nxSrPrevRateRef.current||1),Lt(`Slowed + Reverb OFF`)}},className:`min-h-[34px] rounded-lg border px-3 font-mono text-[11px] font-bold tracking-wider transition-colors ${nxSr.enabled?`border-violet-400 bg-violet-500 text-white`:`border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800`}`,children:nxSr.enabled?`ON`:`OFF`})]}),(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between text-[11px]`,children:[(0,$.jsx)(`span`,{className:`font-medium text-zinc-300`,children:`Speed`}),(0,$.jsxs)(`span`,{className:`font-mono text-violet-300`,children:[nxSr.speed.toFixed(2),`×`]})]}),(0,$.jsx)(CT,{value:nxSr.speed,min:.6,max:1,step:.01,ariaLabel:`Slowed Speed`,accentColor:`#a78bfa`,onChange:val=>{let __s=Math.round(val*100)/100;nxSetSr(p=>({...p,speed:__s})),nxSr.enabled&&F(__s)}}),(0,$.jsx)(`div`,{className:`grid grid-cols-4 gap-1.5 pt-0.5`,children:[.75,.8,.85,.9].map(sp=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{P>=.95&&!nxSr.enabled&&(nxSrPrevRateRef.current=P),ce===`normal`&&!nxSr.enabled&&B(`slowed`),nxSetSr(p=>({...p,enabled:!0,speed:sp})),F(sp),an()},className:`min-h-[30px] rounded-lg border font-mono text-[10px] font-semibold ${nxSr.enabled&&Math.abs(nxSr.speed-sp)<.005?`border-violet-400/70 bg-violet-500/25 text-violet-200`:`border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200`}`,children:[sp.toFixed(2),`×`]},sp))})]}),(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between text-[11px]`,children:[(0,$.jsx)(`span`,{className:`font-medium text-zinc-300`,children:`Reverb`}),(0,$.jsxs)(`span`,{className:`font-mono text-violet-300`,children:[Math.round(nxSr.reverb),`%`]})]}),(0,$.jsx)(CT,{value:nxSr.reverb,min:0,max:100,step:5,ariaLabel:`Reverb Amount`,accentColor:`#a78bfa`,onChange:val=>{let __rv=Math.round(val);nxSetSr(p=>({...p,reverb:__rv})),__rv>0&&nxSr.enabled&&an()}})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetSr(p=>({...p,dropPitch:!p.dropPitch})),className:`flex min-h-[38px] w-full items-center justify-between rounded-lg border px-3 text-left text-[11px] transition-colors ${nxSr.dropPitch?`border-violet-500/40 bg-violet-500/10 text-violet-100`:`border-zinc-800 bg-zinc-900/60 text-zinc-400`}`,children:[(0,$.jsx)(`span`,{className:`font-medium`,children:`Drop Pitch (Vinyl Feel)`}),(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold`,children:nxSr.dropPitch?`ON`:`OFF`})]})]})',
  );

  // Step 67: Add Slowed + Reverb to BOTH Three-Dots menus (Video Player + Song Player) & sync live on songs
  const srPersistSyncOrig =
    '(0,L.useEffect)(()=>{try{localStorage.setItem(`nexus_slowed_reverb_v1`,JSON.stringify(nxSr))}catch{}},[nxSr])';
  if (!html.includes(srPersistSyncOrig)) throw new Error('Missing Step 67 srPersistSync');
  html = html.replace(
    srPersistSyncOrig,
    '(0,L.useEffect)(()=>{try{localStorage.setItem(`nexus_slowed_reverb_v1`,JSON.stringify(nxSr)),window.dispatchEvent(new CustomEvent(`nexus:slowed-reverb-changed`,{detail:{...nxSr,source:`video`}}))}catch{}},[nxSr]),(0,L.useEffect)(()=>{let __onSr=ev=>{let d=ev&&ev.detail;if(!d||d.source===`video`)return;let next={enabled:!!d.enabled,speed:Math.max(.6,Math.min(1,Number(d.speed)||.85)),reverb:Math.max(0,Math.min(100,Number.isFinite(Number(d.reverb))?Number(d.reverb):45)),dropPitch:d.dropPitch!==!1};nxSetSr(next),next.enabled?(F(next.speed),an()):F(nxSrPrevRateRef.current||1)};window.addEventListener(`nexus:slowed-reverb-changed`,__onSr);return()=>window.removeEventListener(`nexus:slowed-reverb-changed`,__onSr)},[])',
  );

  // Video Player three-dots menu (it === 'menu')
  const vidMenuEqOrig =
    '(0,$.jsx)(`span`,{children:`Equalizer & Volume Boost`})]}),(0,$.jsx)(`span`,{className:`font-mono text-xs text-zinc-400`,children:lE[ce].label})]})';
  if (!html.includes(vidMenuEqOrig)) throw new Error('Missing Step 67 video menu EQ row');
  html = html.replace(
    vidMenuEqOrig,
    vidMenuEqOrig +
      ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{if(!nxSr.enabled){P>=.95&&(nxSrPrevRateRef.current=P),ce===`normal`&&B(`slowed`),nxSetSr(p=>({...p,enabled:!0})),F(nxSr.speed),an(),Lt(`Slowed + Reverb ON (${nxSr.speed.toFixed(2)}× · ${nxSr.reverb}%)`)}else{ce===`slowed`&&B(`normal`),nxSetSr(p=>({...p,enabled:!1})),F(nxSrPrevRateRef.current||1),Lt(`Slowed + Reverb OFF`)}at(null)},className:`flex min-h-[46px] w-full items-center justify-between rounded-xl px-3 text-sm hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-violet-400`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:6,cy:18,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:16,r:3})]}),(0,$.jsx)(`span`,{children:`Slowed + Reverb`})]}),(0,$.jsx)(`span`,{className:`font-mono text-xs ${nxSr.enabled?`text-violet-300 font-semibold`:`text-zinc-400`}`,children:nxSr.enabled?`ON · ${nxSr.speed.toFixed(2)}×`:`OFF`})]})',
  );

  // Song / Audio Player three-dots menu (Ln menu, right after Add to Clock)
  const songMenuClockOrig = '(0,$.jsx)(`span`,{children:`Add to Clock`})]}),P&&';
  if (!html.includes(songMenuClockOrig)) throw new Error('Missing Step 67 song menu Add to Clock row');
  html = html.replace(
    songMenuClockOrig,
    '(0,$.jsx)(`span`,{children:`Add to Clock`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Rn(null),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openSlowedReverbModal&&window.__NEXUS_HUB__.openSlowedReverbModal()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-violet-400`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:6,cy:18,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:16,r:3})]}),(0,$.jsx)(`span`,{children:`Slowed + Reverb`})]}),(0,$.jsx)(`span`,{className:`font-mono text-xs ${(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isSlowedReverbEnabled&&window.__NEXUS_HUB__.isSlowedReverbEnabled())?`text-violet-300 font-semibold`:`text-zinc-400`}`,children:(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isSlowedReverbEnabled&&window.__NEXUS_HUB__.isSlowedReverbEnabled())?`ON · ${(window.__NEXUS_HUB__.getSlowedReverbState().speed).toFixed(2)}×`:`OFF`})]}),P&&',
  );

  // Skip Android native background audio when Slowed + Reverb is ON so WebAudio hall reverb & pitch drop work on songs too
  const nativeGuardOrig = 'if(x9()&&!u&&(a.nativePath||d)&&__nhBg&&__nhBg.startNativeTrack)';
  if (!html.includes(nativeGuardOrig)) throw new Error('Missing Step 67 native audio guard');
  html = html.replace(
    nativeGuardOrig,
    'if(x9()&&!u&&(a.nativePath||d)&&__nhBg&&__nhBg.startNativeTrack&&!(__nhBg.isSlowedReverbEnabled&&__nhBg.isSlowedReverbEnabled()))',
  );

  // Apply Slowed + Reverb to HTML5 audio element on track start
  const audStartOrig = 'h.src=d,h.playbackRate=b,`preservesPitch`in h&&(h.preservesPitch=we.current.preservePitch)';
  if (!html.includes(audStartOrig)) throw new Error('Missing Step 67 audio track start');
  html = html.replace(
    audStartOrig,
    'h.src=d,(__nhBg&&__nhBg.applySlowedReverbToAudioElement?__nhBg.applySlowedReverbToAudioElement(h,b,we.current.preservePitch):(h.playbackRate=b,`preservesPitch`in h&&(h.preservesPitch=we.current.preservePitch)))',
  );

  // Apply Slowed + Reverb live on playback-rate effect & external slowed-reverb events in root Audio Player
  const audRateOrig =
    't&&(t.playbackRate=z&&(e=A[z])!=null&&e.isAudiobook?ye:Se.playbackSpeed,`preservesPitch`in t&&(t.preservesPitch=Se.preservePitch)),window.__NX_NATIVE_AUDIO_ACTIVE__&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.setNativePlaybackRate&&window.__NEXUS_HUB__.setNativePlaybackRate(z&&(e=A[z])!=null&&e.isAudiobook?ye:Se.playbackSpeed)},[z,A,ye,Se.playbackSpeed,Se.preservePitch]);';
  if (!html.includes(audRateOrig)) throw new Error('Missing Step 67 audio playbackRate effect');
  html = html.replace(
    audRateOrig,
    'let __baseR=z&&(e=A[z])!=null&&e.isAudiobook?ye:Se.playbackSpeed,__nhSr=window.__NEXUS_HUB__,__srSt=__nhSr&&__nhSr.getSlowedReverbState?__nhSr.getSlowedReverbState():null,__effR=__srSt&&__srSt.enabled?__srSt.speed:__baseR;t&&(__nhSr&&__nhSr.applySlowedReverbToAudioElement?__nhSr.applySlowedReverbToAudioElement(t,__baseR,Se.preservePitch):(t.playbackRate=__effR,`preservesPitch`in t&&(t.preservesPitch=Se.preservePitch))),window.__NX_NATIVE_AUDIO_ACTIVE__&&__nhSr&&__nhSr.setNativePlaybackRate&&__nhSr.setNativePlaybackRate(__effR)},[z,A,ye,Se.playbackSpeed,Se.preservePitch]),(0,L.useEffect)(()=>{let __onSr=ev=>{let __t=P.current,__nhSr=window.__NEXUS_HUB__,__srSt=__nhSr&&__nhSr.getSlowedReverbState?__nhSr.getSlowedReverbState():null,__baseR=z&&A[z]&&A[z].isAudiobook?ye:Se.playbackSpeed,__effR=__srSt&&__srSt.enabled?__srSt.speed:__baseR;__t&&__nhSr&&__nhSr.applySlowedReverbToAudioElement&&__nhSr.applySlowedReverbToAudioElement(__t,__baseR,Se.preservePitch),window.__NX_NATIVE_AUDIO_ACTIVE__&&__nhSr&&__nhSr.setNativePlaybackRate&&__nhSr.setNativePlaybackRate(__effR)};window.addEventListener(`nexus:slowed-reverb-changed`,__onSr);return()=>window.removeEventListener(`nexus:slowed-reverb-changed`,__onSr)},[z,A,ye,Se.playbackSpeed,Se.preservePitch]);',
  );

  // Step 68: Add Video to GIF converter in Videos header & Video Player three-dots menu
  const vidHdrMp3Orig =
    '(0,$.jsx)(`span`,{children:`Video to MP3`})]})';
  if (!html.includes(vidHdrMp3Orig)) throw new Error('Missing Step 68 Video to MP3 header button');
  html = html.replace(
    vidHdrMp3Orig,
    vidHdrMp3Orig +
      ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToGif&&window.__NEXUS_HUB__.openVideoToGif()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`rect`,{x:`2`,y:`4`,width:`20`,height:`16`,rx:`2`}),(0,$.jsx)(`text`,{x:`12`,y:`15`,textAnchor:`middle`,fill:`currentColor`,stroke:`none`,fontSize:`7.5`,fontWeight:`800`,children:`GIF`})]}),(0,$.jsx)(`span`,{children:`Video to GIF`})]})',
  );

  const vidMenuCapOrig = '(0,$.jsx)(`span`,{children:`Capture Frame Screenshot`})]})';
  if (!html.includes(vidMenuCapOrig)) throw new Error('Missing Step 68 Capture Frame Screenshot row');
  html = html.replace(
    vidMenuCapOrig,
    vidMenuCapOrig +
      ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{at(null),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToGif&&window.__NEXUS_HUB__.openVideoToGif(e)},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-zinc-800`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-violet-400`,children:[(0,$.jsx)(`rect`,{x:2,y:4,width:20,height:16,rx:2}),(0,$.jsx)(`text`,{x:12,y:15,textAnchor:`middle`,fill:`currentColor`,stroke:`none`,fontSize:`7.5`,fontWeight:`800`,children:`GIF`})]}),(0,$.jsx)(`span`,{children:`Convert Video to GIF`})]})',
  );

  // Step 69: Preserve custom playlist order & add playlist track reordering in DE + Quick Hub
  // 1) Fix sorting bug: keep exact trackIds order for ALL non-smart custom playlists (as well as smart recent-added)
  const plSortBugOrig =
    'let n=an===`library`&&!!xn&&((e=c.find(e=>e.id===xn))==null||(e=e.smartRule)==null?void 0:e.groupBy)===`recent-added`;return sn!==`recent-added`&&sn!==`recent-played`&&sn!==`most-played`&&!n&&(t=V7(t,Fn,';
  if (!html.includes(plSortBugOrig)) throw new Error('Missing Step 69 playlist sort bug anchor');
  html = html.replace(
    plSortBugOrig,
    'let n=an===`library`&&!!xn&&((e=c.find(e=>e.id===xn))!=null&&(!e.isSmart||(e.smartRule==null?void 0:e.groupBy)===`recent-added`));return sn!==`recent-added`&&sn!==`recent-played`&&sn!==`most-played`&&!n&&(t=V7(t,Fn,',
  );

  // 2) Add reorderPlaylistTracks into syncAppState
  const syncPlRemOrig =
    'removeTrackFromPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e)return n;let r={...n,trackIds:n.trackIds.filter(e=>e!==t)};return I5(r),r}))},deletePlaylist:e=>{L5(e),N(t=>t.filter(t=>t.id!==e))},clearRecentlyPlayed:';
  if (!html.includes(syncPlRemOrig)) throw new Error('Missing Step 69 syncAppState playlist callbacks');
  html = html.replace(
    syncPlRemOrig,
    'removeTrackFromPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e)return n;let r={...n,trackIds:n.trackIds.filter(e=>e!==t)};return I5(r),r}))},reorderPlaylistTracks:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e||n.isSmart)return n;let r={...n,trackIds:Array.from(new Set(t))};return I5(r),r}))},deletePlaylist:e=>{L5(e),N(t=>t.filter(t=>t.id!==e))},clearRecentlyPlayed:',
  );

  // 3) Wire onReorderPlaylistTracks prop into DE destructuring & root caller
  const dePropsOrig = 'onRemoveTrackFromPlaylist:Ge,onDeletePlaylist:qe,onSaveSmartPlaylists:Je,';
  if (!html.includes(dePropsOrig)) throw new Error('Missing Step 69 DE props destructuring');
  html = html.replace(
    dePropsOrig,
    'onRemoveTrackFromPlaylist:Ge,onReorderPlaylistTracks:nxOnReorderPl,onDeletePlaylist:qe,onSaveSmartPlaylists:Je,',
  );

  const rootDePropsOrig =
    'onRemoveTrackFromPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e)return n;let r={...n,trackIds:n.trackIds.filter(e=>e!==t)};return I5(r),r}))},onDeletePlaylist:e=>{L5(e),N(t=>t.filter(t=>t.id!==e))},onSaveSmartPlaylists:e=>{';
  if (!html.includes(rootDePropsOrig)) throw new Error('Missing Step 69 root DE props');
  html = html.replace(
    rootDePropsOrig,
    'onRemoveTrackFromPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e)return n;let r={...n,trackIds:n.trackIds.filter(e=>e!==t)};return I5(r),r}))},onReorderPlaylistTracks:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e||n.isSmart)return n;let r={...n,trackIds:Array.from(new Set(t))};return I5(r),r}))},onDeletePlaylist:e=>{L5(e),N(t=>t.filter(t=>t.id!==e))},onSaveSmartPlaylists:e=>{',
  );

  // 4) Add Reorder (⇅) button next to Delete on custom playlist rows in DE (PC + Mobile)
  const delBtnPcOrig =
    'e.id!==`smart:recent-added-7d`&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>qe(e.id),"aria-label":`Delete playlist ${e.name}`,className:`flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full text-zinc-500 hover:text-red-400`,children:(0,$.jsx)(Xt,{className:`h-4 w-4`})})';
  if (!html.includes(delBtnPcOrig)) throw new Error('Missing Step 69 PC playlist delete button');
  html = html.replace(
    delBtnPcOrig,
    '!e.isSmart&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openPlaylistForReorder&&window.__NEXUS_HUB__.openPlaylistForReorder(e.id)},"aria-label":`Reorder playlist ${e.name}`,title:`Add or reorder songs`,className:`flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full text-zinc-400 hover:text-zinc-100`,children:(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4`,children:[(0,$.jsx)(`path`,{d:`m21 16-4 4-4-4`}),(0,$.jsx)(`path`,{d:`M17 20V4`}),(0,$.jsx)(`path`,{d:`m3 8 4-4 4 4`}),(0,$.jsx)(`path`,{d:`M7 4v16`})]})}),' +
      delBtnPcOrig,
  );

  const delBtnMobOrig =
    'e.id!==`smart:recent-added-7d`&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>qe(e.id),"aria-label":`Delete playlist ${e.name}`,className:`flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-zinc-500 hover:text-red-400`,children:(0,$.jsx)(Xt,{className:`h-4 w-4`})})';
  if (!html.includes(delBtnMobOrig)) throw new Error('Missing Step 69 mobile playlist delete button');
  html = html.replace(
    delBtnMobOrig,
    '!e.isSmart&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openPlaylistForReorder&&window.__NEXUS_HUB__.openPlaylistForReorder(e.id)},"aria-label":`Reorder playlist ${e.name}`,title:`Add or reorder songs`,className:`flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-zinc-400 hover:text-zinc-100`,children:(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4`,children:[(0,$.jsx)(`path`,{d:`m21 16-4 4-4-4`}),(0,$.jsx)(`path`,{d:`M17 20V4`}),(0,$.jsx)(`path`,{d:`m3 8 4-4 4 4`}),(0,$.jsx)(`path`,{d:`M7 4v16`})]})}),' +
      delBtnMobOrig,
  );

  // 5) Add Move Up / Move Down / Move to Top inside DE song three-dots (Ln) menu when viewing a custom playlist
  const lnRemoveOrig =
    'xn&&!((en=c.find(e=>e.id===xn))!=null&&en.isSmart)&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Ge(xn,Ln.id),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-amber-300 hover:bg-zinc-800`,children:[(0,$.jsx)(nn,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Remove from this playlist`})]})';
  if (!html.includes(lnRemoveOrig)) throw new Error('Missing Step 69 Ln menu Remove from this playlist row');
  html = html.replace(
    lnRemoveOrig,
    '(()=>{let _pl=xn?c.find(e=>e.id===xn):null;if(!_pl||_pl.isSmart||!nxOnReorderPl)return null;let _ids=_pl.trackIds.slice(),_i=_ids.indexOf(Ln.id);if(_i<0)return null;let _mv=(to)=>{let _n=_ids.slice(),[_x]=_n.splice(_i,1);_n.splice(to,0,_x);nxOnReorderPl(xn,_n);Rn(null)};return(0,$.jsxs)($.Fragment,{children:[_i>0&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>_mv(0),className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-zinc-300`,children:[(0,$.jsx)(`path`,{d:`M5 4h14`}),(0,$.jsx)(`path`,{d:`m6 15 6-6 6 6`}),(0,$.jsx)(`path`,{d:`M12 9v11`})]}),(0,$.jsx)(`span`,{children:`Move to Top`})]}),_i>0&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>_mv(_i-1),className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-zinc-300`,children:(0,$.jsx)(`polyline`,{points:`18 15 12 9 6 15`})}),(0,$.jsx)(`span`,{children:`Move Up`})]}),_i<_ids.length-1&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>_mv(_i+1),className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-zinc-300`,children:(0,$.jsx)(`polyline`,{points:`6 9 12 15 18 9`})}),(0,$.jsx)(`span`,{children:`Move Down`})]})]})})(),' +
      lnRemoveOrig,
  );

  // Step 70: Add 4K Photo Capture (4 Frames) in Videos header & Video Player three-dots menu
  const vidHdrGifOrig = '(0,$.jsx)(`span`,{children:`Video to GIF`})]})';
  if (!html.includes(vidHdrGifOrig)) throw new Error('Missing Step 70 Video to GIF header button');
  html = html.replace(
    vidHdrGifOrig,
    vidHdrGifOrig +
      ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.open4kCapture&&window.__NEXUS_HUB__.open4kCapture()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`rect`,{x:`2`,y:`4`,width:`20`,height:`16`,rx:`2`}),(0,$.jsx)(`text`,{x:`12`,y:`15`,textAnchor:`middle`,fill:`currentColor`,stroke:`none`,fontSize:`8.5`,fontWeight:`800`,children:`4K`})]}),(0,$.jsx)(`span`,{children:`4K Photo`})]})',
  );

  const vidMenuGifOrig = '(0,$.jsx)(`span`,{children:`Convert Video to GIF`})]})';
  if (!html.includes(vidMenuGifOrig)) throw new Error('Missing Step 70 Convert Video to GIF row');
  html = html.replace(
    vidMenuGifOrig,
    vidMenuGifOrig +
      ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{at(null),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.open4kCapture&&window.__NEXUS_HUB__.open4kCapture(e)},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-zinc-800`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-fuchsia-400`,children:[(0,$.jsx)(`rect`,{x:2,y:4,width:20,height:16,rx:2}),(0,$.jsx)(`text`,{x:12,y:15,textAnchor:`middle`,fill:`currentColor`,stroke:`none`,fontSize:`8.5`,fontWeight:`800`,children:`4K`})]}),(0,$.jsx)(`span`,{children:`4K Photo Capture (4 Frames)`})]})',
  );

  // Step 71: Declutter Videos header — consolidate MP3, GIF, and 4K Photo buttons into one clean Tools button
  const crowdedHdrOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToMp3&&window.__NEXUS_HUB__.openVideoToMp3()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:`6`,cy:`18`,r:`3`}),(0,$.jsx)(`circle`,{cx:`18`,cy:`16`,r:`3`})]}),(0,$.jsx)(`span`,{children:`Video to MP3`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToGif&&window.__NEXUS_HUB__.openVideoToGif()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`rect`,{x:`2`,y:`4`,width:`20`,height:`16`,rx:`2`}),(0,$.jsx)(`text`,{x:`12`,y:`15`,textAnchor:`middle`,fill:`currentColor`,stroke:`none`,fontSize:`7.5`,fontWeight:`800`,children:`GIF`})]}),(0,$.jsx)(`span`,{children:`Video to GIF`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.open4kCapture&&window.__NEXUS_HUB__.open4kCapture()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`rect`,{x:`2`,y:`4`,width:`20`,height:`16`,rx:`2`}),(0,$.jsx)(`text`,{x:`12`,y:`15`,textAnchor:`middle`,fill:`currentColor`,stroke:`none`,fontSize:`8.5`,fontWeight:`800`,children:`4K`})]}),(0,$.jsx)(`span`,{children:`4K Photo`})]})';
  if (html.includes(crowdedHdrOrig)) {
    html = html.replace(
      crowdedHdrOrig,
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openToolsDrawer&&window.__NEXUS_HUB__.openToolsDrawer()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsx)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:(0,$.jsx)(`path`,{d:`M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z`})}),(0,$.jsx)(`span`,{children:`Tools`})]})',
    );
  } else {
    // Fallback: locate the three consecutive header buttons cleanly
    const mp3HdrIdx = html.indexOf('children:`Video to MP3`})]})');
    if (mp3HdrIdx === -1) throw new Error('Missing Step 71 Video to MP3 header anchor');
    const startBtn = html.lastIndexOf('(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToMp3', mp3HdrIdx);
    const endMarker = '(0,$.jsx)(`span`,{children:`4K Photo`})]})';
    const endBtnIdx = html.indexOf(endMarker, mp3HdrIdx);
    if (startBtn === -1 || endBtnIdx === -1) throw new Error('Missing Step 71 Videos header tool group bounds');
    html =
      html.slice(0, startBtn) +
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openToolsDrawer&&window.__NEXUS_HUB__.openToolsDrawer()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsx)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:(0,$.jsx)(`path`,{d:`M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z`})}),(0,$.jsx)(`span`,{children:`Tools`})]})' +
      html.slice(endBtnIdx + endMarker.length);
  }

  // Add Tools Drawer shortcut right after 4K Photo Capture in Video Player three-dots menu
  const vidMenu4kOrig = '(0,$.jsx)(`span`,{children:`4K Photo Capture (4 Frames)`})]})';
  if (!html.includes(vidMenu4kOrig)) throw new Error('Missing Step 71 4K Photo menu row');
  html = html.replace(
    vidMenu4kOrig,
    vidMenu4kOrig +
      ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{at(null),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openToolsDrawer&&window.__NEXUS_HUB__.openToolsDrawer()},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-zinc-800`,children:[(0,$.jsx)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-cyan-400`,children:(0,$.jsx)(`path`,{d:`M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z`})}),(0,$.jsx)(`span`,{children:`All Tools Drawer`})]})',
  );

  // Add Tools Drawer shortcut inside Song / Audio Player three-dots menu (right after Slowed + Reverb)
  const songMenuSrEnd = 'children:(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isSlowedReverbEnabled&&window.__NEXUS_HUB__.isSlowedReverbEnabled())?`ON · ${(window.__NEXUS_HUB__.getSlowedReverbState().speed).toFixed(2)}×`:`OFF`})]}),';
  if (html.includes(songMenuSrEnd)) {
    html = html.replace(
      songMenuSrEnd,
      songMenuSrEnd +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Rn(null),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openToolsDrawer&&window.__NEXUS_HUB__.openToolsDrawer()},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4 text-cyan-400`,children:(0,$.jsx)(`path`,{d:`M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z`})}),(0,$.jsx)(`span`,{children:`All Tools Drawer`})]}),',
    );
  }

  // Step 72: Instant, zero-lag Search button & typing on Tecno Spark Go 1
  // 1) Add search cap, input ref, and deferred query right after [Pn,G]=(0,L.useState)(``),
  const pnStateOrig = '[Pn,G]=(0,L.useState)(``),';
  if (!html.includes(pnStateOrig)) throw new Error('Missing Step 72 [Pn,G] state');
  html = html.replace(
    pnStateOrig,
    '[Pn,G]=(0,L.useState)(``),[nxSearchCap,nxSetSearchCap]=(0,L.useState)(30),nxSearchInputRef=(0,L.useRef)(null),nxDeferredQ=(0,L.useDeferredValue)(Pn),',
  );

  // 2) Skip redundant full-library filter+sort inside `ra` when in Search view
  const raStartOrig = 'ra=(0,L.useMemo)(()=>{var e;let t=[...Ri];';
  if (!html.includes(raStartOrig)) throw new Error('Missing Step 72 ra useMemo start');
  html = html.replace(
    raStartOrig,
    'ra=(0,L.useMemo)(()=>{if(an===`search`)return[];var e;let t=[...Ri];',
  );

  // 3) Pre-index lowercase search strings once per Search open + multi-word deferred filter + rAF input focus
  const iaDefOrig = 'ia=(0,L.useMemo)(()=>ra.map(e=>e.id),[ra]),';
  if (!html.includes(iaDefOrig)) throw new Error('Missing Step 72 ia useMemo');
  html = html.replace(
    iaDefOrig,
    iaDefOrig +
      'nxSearchIdx=(0,L.useMemo)(()=>{if(an!==`search`)return null;let m=new Map;for(let t of Ri){let r=s[t.id];m.set(t.id,((r&&r.title||``)+` `+(r&&r.artist||``)+` `+(r&&r.album||``)+` `+(r&&r.genre||``)+` `+(t.folderPath||``)+` `+(t.name||``)).toLowerCase())}return m},[an,Ri,s]),' +
      'nxSearchMatches=(0,L.useMemo)(()=>{if(an!==`search`||!nxSearchIdx)return[];let q=nxDeferredQ.trim().toLowerCase();if(!q)return Ri;let terms=q.split(/\\s+/).filter(Boolean);if(terms.length===1){let w=terms[0];return Ri.filter(t=>(nxSearchIdx.get(t.id)||``).includes(w))}return Ri.filter(t=>{let h=nxSearchIdx.get(t.id)||``;for(let w of terms)if(!h.includes(w))return!1;return!0})},[an,Ri,nxSearchIdx,nxDeferredQ]),' +
      'nxSearchQueue=(0,L.useMemo)(()=>nxSearchMatches.map(e=>e.id),[nxSearchMatches]),',
  );

  // Focus input smoothly after first paint (prevents Android soft keyboard stall during mount) & reset cap on query change
  const jaAnchorOrig = 'ja=()=>{cn(null),Tn(null),Sn(null),un(null),fn(``),mn(``),gn(!1),vn(null),bn(null),G(``)},';
  if (!html.includes(jaAnchorOrig)) throw new Error('Missing Step 72 ja anchor');
  html = html.replace(
    jaAnchorOrig,
    'nxFocusEff=(0,L.useEffect)(()=>{if(an!==`search`)return;let id=requestAnimationFrame(()=>{let el=nxSearchInputRef.current;el&&el.focus&&el.focus({preventScroll:!0})});return()=>cancelAnimationFrame(id)},[an]),' +
      'nxCapEff=(0,L.useEffect)(()=>{nxSetSearchCap(30)},[nxDeferredQ,an]),' +
      jaAnchorOrig,
  );

  // 4) Reset search cap on button toggle
  const searchBtnClickOrig = 'onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`';
  if (!html.includes(searchBtnClickOrig)) throw new Error('Missing Step 72 Search button onClick');
  html = html.replace(
    searchBtnClickOrig,
    'onClick:()=>{ja(),nxSetSearchCap(30),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`',
  );

  // 5) Replace unbounded synchronous ra.map(...) Search view with capped instant rendering + Show More + status line
  const searchInputOrig =
    '[(0,$.jsx)(Ft,{className:`h-4 w-4 text-zinc-500`}),(0,$.jsx)(`input`,{type:`text`,value:Pn,onChange:e=>G(e.target.value),placeholder:`Search songs, artists, albums, genres, folders...`,autoFocus:!0,className:`min-h-[44px] w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none`}),Pn&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>G(``),"aria-label":`Clear search`,className:`text-zinc-400 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-4 w-4`})})]})}),(0,$.jsx)(`div`,{className:`divide-y divide-zinc-900`,children:ra.map(e=>mo(e,ia))})';
  if (!html.includes(searchInputOrig)) throw new Error('Missing Step 72 Search view UI');
  html = html.replace(
    searchInputOrig,
    '[(0,$.jsx)(Ft,{className:`h-4 w-4 text-zinc-500`}),(0,$.jsx)(`input`,{ref:nxSearchInputRef,type:`text`,value:Pn,onChange:e=>G(e.target.value),placeholder:`Search songs, artists, albums, genres, folders...`,className:`min-h-[44px] w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none`}),Pn&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{G(``),nxSetSearchCap(30),nxSearchInputRef.current&&nxSearchInputRef.current.focus()},"aria-label":`Clear search`,className:`text-zinc-400 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-4 w-4`})})]})}),' +
      '(0,$.jsxs)(`div`,{className:`flex items-center justify-between px-4 py-2 text-[11.5px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:Pn.trim()?`${nxSearchMatches.length} ${nxSearchMatches.length===1?`match`:`matches`}`:`Showing ${Math.min(nxSearchCap,nxSearchMatches.length)} of ${nxSearchMatches.length} songs · Type to search instantly`}),Pn!==nxDeferredQ&&(0,$.jsx)(`span`,{className:`text-violet-300`,children:`Searching…`})]}),' +
      'nxSearchMatches.length===0?(0,$.jsx)(`div`,{className:`px-4 py-10 text-center text-sm text-zinc-400`,children:Pn.trim()?`No songs match "${Pn.trim()}".`:`No songs in library yet.`}):(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(`div`,{className:`divide-y divide-zinc-900`,children:nxSearchMatches.slice(0,nxSearchCap).map(e=>mo(e,nxSearchQueue))}),nxSearchMatches.length>nxSearchCap&&(0,$.jsx)(`div`,{className:`px-4 py-4 flex justify-center`,children:(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetSearchCap(c=>c+40),className:`min-h-[42px] rounded-full border border-white/15 bg-white/5 px-5 text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:[`Show more (`,nxSearchMatches.length-nxSearchCap,` left)`]})})]})',
  );

  // Step 73: Make both three-dots menus scrollable with sticky close X & pinned "Back to Player" button
  // 1) Song three-dots menu (Ln): previously had NO max-h/scroll and NO close/Back button — overflowed phone screen!
  const lnWrapOrig =
    'Ln&&(0,$.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center sm:p-4`,onClick:()=>Rn(null),children:(0,$.jsxs)(`div`,{className:`w-full max-w-md rounded-t-3xl border border-zinc-800 bg-[#141418] p-4 sm:rounded-2xl`,onClick:e=>e.stopPropagation(),children:[(0,$.jsxs)(`div`,{className:`mb-3 flex items-center gap-3 border-b border-zinc-800 pb-3`,children:';
  if (!html.includes(lnWrapOrig)) throw new Error('Missing Step 73 Ln menu wrapper');
  html = html.replace(
    lnWrapOrig,
    'Ln&&(0,$.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-black/75 sm:items-center sm:p-4`,style:{overscrollBehavior:`contain`},onClick:()=>Rn(null),children:(0,$.jsxs)(`div`,{className:`flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-zinc-800 bg-[#141418] p-3.5 sm:rounded-2xl`,style:{maxHeight:`85vh`},onClick:e=>e.stopPropagation(),children:[(0,$.jsxs)(`div`,{className:`mb-2 shrink-0 border-b border-zinc-800 pb-2.5`,style:{touchAction:`none`},onTouchStart:e=>{if(e.target&&e.target.closest&&e.target.closest(`button`))return;let s=e.currentTarget.parentElement;if(!s||!e.touches||!e.touches[0])return;s.__nxSy=e.touches[0].clientY,s.__nxDy=0,s.style.transition=`none`},onTouchMove:e=>{let s=e.currentTarget.parentElement;if(!s||s.__nxSy==null||!e.touches||!e.touches[0])return;let dy=Math.max(0,e.touches[0].clientY-s.__nxSy);s.__nxDy=dy,s.style.transform=dy>0?`translateY(${dy}px)`:``},onTouchEnd:e=>{let s=e.currentTarget.parentElement;if(!s||s.__nxSy==null)return;let dy=s.__nxDy||0;s.__nxSy=null,s.__nxDy=0,s.style.transition=`transform 180ms ease-out`;dy>72?Rn(null):s.style.transform=``},children:[(0,$.jsx)(`div`,{className:`mx-auto mb-2.5 h-1 w-10 rounded-full bg-zinc-700 sm:hidden`,"aria-hidden":`true`}),(0,$.jsxs)(`div`,{className:`flex items-center gap-3`,children:',
  );

  // Add X close button inside Ln header right after track subtitle container
  const lnHdrEndOrig =
    'children:[Ln.extension.toUpperCase(),` · `,t9(Ln.size)]})]})]}),(0,$.jsxs)(`div`,{className:`space-y-1`,children:';
  if (!html.includes(lnHdrEndOrig)) throw new Error('Missing Step 73 Ln header end');
  html = html.replace(
    lnHdrEndOrig,
    'children:[Ln.extension.toUpperCase(),` · `,t9(Ln.size)]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>Rn(null),"aria-label":`Back to Player`,title:`Back to Player`,className:`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800`,children:(0,$.jsx)(nn,{className:`h-4 w-4`})})]})]}),(0,$.jsxs)(`div`,{className:`steady-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto touch-pan-y pr-0.5`,style:{WebkitOverflowScrolling:`touch`,touchAction:`pan-y`,overscrollBehavior:`contain`},children:',
  );

  // Add pinned "Back to Player" footer button at bottom of Ln menu
  const lnFootOrig =
    'children:[(0,$.jsx)(Xt,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Delete file`})]})]})]})}),';
  if (!html.includes(lnFootOrig)) throw new Error('Missing Step 73 Ln menu footer');
  html = html.replace(
    lnFootOrig,
    'children:[(0,$.jsx)(Xt,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Delete file`})]})]}),(0,$.jsx)(`div`,{className:`mt-2 shrink-0 border-t border-zinc-800 pt-2.5`,children:(0,$.jsxs)(`button`,{type:`button`,onClick:()=>Rn(null),className:`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2.2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4`,children:[(0,$.jsx)(`path`,{d:`M19 12H5`}),(0,$.jsx)(`polyline`,{points:`12 19 5 12 12 5`})]}),(0,$.jsx)(`span`,{children:`Back to Player`})]})})]})}),',
  );

  // 2) Video Player three-dots menu (it === 'menu'): make header sticky + body scrollable + pinned "Back to Player" button
  const vmWrapOrig =
    'it===`menu`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4`,onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`nexus-vid-modal steady-scroll max-h-[85dvh] w-full max-w-sm space-y-1.5 overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#141418] p-4 text-zinc-100 sm:rounded-2xl`,children:[(0,$.jsxs)(`div`,{className:`mb-2 flex items-center justify-between border-b border-zinc-800 pb-2.5 px-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm font-semibold text-white`,children:En}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(null),className:`flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800`,children:(0,$.jsx)(nn,{className:`h-4 w-4`})})]}),';
  if (!html.includes(vmWrapOrig)) throw new Error('Missing Step 73 Video menu wrapper');
  html = html.replace(
    vmWrapOrig,
    'it===`menu`&&(0,$.jsx)(`div`,{"data-hud-interactive":`true`,className:`absolute inset-0 z-50 flex items-end justify-center overflow-hidden bg-black/70 sm:items-center sm:p-4`,style:{overscrollBehavior:`contain`},onClick:()=>at(null),children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`nexus-vid-modal flex max-h-[85dvh] w-full max-w-sm flex-col overflow-hidden rounded-t-3xl border border-zinc-800 bg-[#141418] p-4 text-zinc-100 sm:rounded-2xl`,style:{maxHeight:`85vh`},children:[(0,$.jsxs)(`div`,{className:`mb-2 flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 pb-2.5 px-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm font-semibold text-white`,children:En}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(null),"aria-label":`Back to Player`,title:`Back to Player`,className:`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800`,children:(0,$.jsx)(nn,{className:`h-4 w-4`})})]}),(0,$.jsxs)(`div`,{className:`steady-scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto touch-pan-y pr-0.5`,style:{WebkitOverflowScrolling:`touch`,touchAction:`pan-y`,overscrollBehavior:`contain`},children:[',
  );

  const vmFootOrig = 'children:`Video File Details`})]})]})}),it===`info`';
  if (!html.includes(vmFootOrig)) throw new Error('Missing Step 73 Video menu footer');
  html = html.replace(
    vmFootOrig,
    'children:`Video File Details`})]})]}),(0,$.jsx)(`div`,{className:`mt-2 shrink-0 border-t border-zinc-800 pt-2.5`,children:(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(null),className:`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800`,children:[(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2.2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-4 w-4`,children:[(0,$.jsx)(`path`,{d:`M19 12H5`}),(0,$.jsx)(`polyline`,{points:`12 19 5 12 12 5`})]}),(0,$.jsx)(`span`,{children:`Back to Player`})]})})]})}),it===`info`',
  );

  // Step 74: Bulletproof PC Video Persistence + App-Only Remove All Videos + Upload to Folders
  // 74a. Harden __nxSaveOpfs (retry once on transient lock) and m7 (in-flight counter, fast nativePath, never drop >256MB, per-record IDB fallback, backup manifest upsert)
  const opfsSaveOrig =
    'async function __nxSaveOpfs(rec){if(!rec||!rec.blob||typeof navigator===`undefined`||!navigator.storage||!navigator.storage.getDirectory)return null;let fname=__nxOpfsName(rec.id,rec.size||rec.blob.size,rec.name),w=null;try{let root=await navigator.storage.getDirectory(),fh=await root.getFileHandle(fname,{create:!0});if(typeof fh.createWritable!==`function`)return null;w=await fh.createWritable();let sz=rec.blob.size||0,chunk=4194304;for(let off=0;off<sz;off+=chunk){let ab=await rec.blob.slice(off,Math.min(off+chunk,sz)).arrayBuffer();await w.write(ab)}return await w.close(),fname}catch(opfsErr){try{window.__NX_LAST_OPFS_ERR__=String((opfsErr&&opfsErr.name||``)+` `+(opfsErr&&opfsErr.message||opfsErr||``))}catch{}try{w&&w.abort&&await w.abort()}catch{}return null}}async function m7(e){if(!e||e.length===0)return 0;let recs=[];for(let r of e){if(!r)continue;if(r.handle||r.nativeUrl||r.nativePath||r.opfsName){recs.push(r);continue}if(r.blob){if(r.blob instanceof File||r.blob.size>100663296){let opfsName=await __nxSaveOpfs(r);if(opfsName){recs.push({...r,blob:null,opfsName});continue}if(r.blob instanceof File&&r.blob.size<=268435456)try{let ab=await r.blob.arrayBuffer();recs.push({...r,blob:new Blob([ab],{type:r.mimeType||r.blob.type||`application/octet-stream`})});continue}catch{}}recs.push(r)}}if(recs.length===0)return 0;try{let t=await g5();return await new Promise((n,r)=>{let i=t.transaction(m5.FALLBACK_FILES,`readwrite`),a=i.objectStore(m5.FALLBACK_FILES);for(let x of recs)a.put(x);i.oncomplete=()=>n(),i.onerror=()=>r(i.error),i.onabort=()=>r(i.error||Error(`Transaction aborted`))}),recs.length}catch{let t=0;for(let n of recs)try{await b5(m5.FALLBACK_FILES,n),t++}catch{if(n&&n.blob){let opfsName=await __nxSaveOpfs(n);if(opfsName)try{await b5(m5.FALLBACK_FILES,{...n,blob:null,opfsName}),t++}catch{}}}return t}}';
  const opfsSavePatch =
    'async function __nxSaveOpfs(rec){if(!rec||!rec.blob||typeof navigator===`undefined`||!navigator.storage||!navigator.storage.getDirectory)return null;let fname=__nxOpfsName(rec.id,rec.size||rec.blob.size,rec.name);for(let attempt=0;attempt<2;attempt++){let w=null;try{let root=await navigator.storage.getDirectory(),fh=await root.getFileHandle(fname,{create:!0});if(typeof fh.createWritable!==`function`)return null;w=await fh.createWritable();let sz=rec.blob.size||0,chunk=4194304;for(let off=0;off<sz;off+=chunk){let ab=await rec.blob.slice(off,Math.min(off+chunk,sz)).arrayBuffer();await w.write(ab)}return await w.close(),fname}catch(opfsErr){let em=String((opfsErr&&opfsErr.name||``)+` `+(opfsErr&&opfsErr.message||opfsErr||``));try{window.__NX_LAST_OPFS_ERR__=em}catch{}try{w&&w.abort&&await w.abort()}catch{}if(attempt===0&&/NoModificationAllowed|NotReadable|busy|locked/i.test(em)){await new Promise(rs=>setTimeout(rs,120));continue}return null}}return null}async function m7(e){if(!e||e.length===0)return 0;window.__NX_SAVE_IN_FLIGHT__=(window.__NX_SAVE_IN_FLIGHT__||0)+1;window.__NX_LAST_SAVED_IDS__=[];try{let recs=[];for(let r of e){if(!r)continue;if(r.nativePath){recs.push({...r,blob:null});continue}if(r.handle||r.nativeUrl||r.opfsName){recs.push(r);continue}if(r.blob){let opfsName=await __nxSaveOpfs(r);if(opfsName){recs.push({...r,blob:null,opfsName});continue}recs.push(r)}}if(recs.length===0)return 0;let savedRecs=[],savedCnt=0;try{let t=await g5();await new Promise((n,r)=>{let i=t.transaction(m5.FALLBACK_FILES,`readwrite`),a=i.objectStore(m5.FALLBACK_FILES);for(let x of recs)a.put(x);i.oncomplete=()=>n(),i.onerror=()=>r(i.error),i.onabort=()=>r(i.error||Error(`Transaction aborted`))});savedRecs=recs,savedCnt=recs.length}catch{for(let n of recs){let ok=!1;try{await b5(m5.FALLBACK_FILES,n),savedRecs.push(n),savedCnt++,ok=!0}catch{}if(!ok&&n&&n.blob){if(n.blob instanceof File&&n.blob.size<=268435456)try{let ab=await n.blob.arrayBuffer(),cloned={...n,blob:new Blob([ab],{type:n.mimeType||n.blob.type||`application/octet-stream`})};await b5(m5.FALLBACK_FILES,cloned),savedRecs.push(cloned),savedCnt++,ok=!0}catch{}if(!ok){let opfsName=await __nxSaveOpfs(n);if(opfsName)try{let slim={...n,blob:null,opfsName};await b5(m5.FALLBACK_FILES,slim),savedRecs.push(slim),savedCnt++,ok=!0}catch{}}}}}window.__NX_LAST_SAVED_IDS__=savedRecs.map(x=>x&&x.id).filter(Boolean);try{let __mf=savedRecs.filter(x=>x&&(x.nativePath||x.opfsName)&&e9(x.name||``,x.mimeType||``)===`video`);__mf.length>0&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.upsertVideoManifestRecords&&window.__NEXUS_HUB__.upsertVideoManifestRecords(__mf)}catch{}try{let __fl=Array.from(new Set(savedRecs.filter(x=>x&&x.folderPath&&e9(x.name||``,x.mimeType||``)===`video`).map(x=>x.folderPath)));for(let f of __fl)window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveCustomVideoFolder&&window.__NEXUS_HUB__.saveCustomVideoFolder(f)}catch{}return savedCnt}finally{window.__NX_SAVE_IN_FLIGHT__=Math.max(0,(window.__NX_SAVE_IN_FLIGHT__||1)-1)}}';
  if (!html.includes(opfsSaveOrig)) throw new Error('Missing Step 74 __nxSaveOpfs/m7 hook');
  html = html.replace(opfsSaveOrig, opfsSavePatch);

  // 74b. Save custom empty folders when created via Kr
  const krEndOrig =
    '_(e=>Array.from(new Set([...e,r])).sort(N7)),U(`Created folder "${n}"`)},qr=async(';
  const krEndPatch =
    'try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveCustomVideoFolder&&window.__NEXUS_HUB__.saveCustomVideoFolder(r)}catch{}_(e=>Array.from(new Set([...e,r])).sort(N7)),U(`Created folder "${n}"`)},qr=async(';
  if (!html.includes(krEndOrig)) throw new Error('Missing Step 74 Kr end hook');
  html = html.replace(krEndOrig, krEndPatch);

  // 74c. Upgrade qr (uploadToFolder) to check actual persisted count from m7 and persist folder names
  const qrSaveOrig =
    'let{entries:s,folders:c,fallbackRecords:l}=await d9(a,i);await m7(l);let u=Date.now(),d={};for(let e of s)if(e.category===`audio`&&!We.current[e.id]){let t=e.lastModified>0?e.lastModified:u,n={id:e.id,title:e.name.replace(/\\.[^.]+$/,``),artist:`<unknown>`,album:e.folderPath.split(`/`).pop()||``,genre:``,duration:0,playCount:0,lastPlayedAt:0,addedAt:t,originalFileDate:t,importedAt:u,isFavorite:!1};N5(n),d[e.id]=n}Object.keys(d).length>0&&(We.current={...We.current,...d},j(e=>({...e,...d}))),h(e=>{let t=new Map(e.map(e=>[e.id,e]));for(let e of s)t.set(e.id,e);return Array.from(t.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}),c.length>0&&_(e=>Array.from(new Set([...e,...c])).sort(N7)),U(`Saved ${s.length} file(s) inside "${i||`Internal Storage`}"`),ir(s)';
  const qrSavePatch =
    'window.__NX_LAST_OPFS_ERR__=``;let{entries:s,folders:c,fallbackRecords:l}=await d9(a,i);let __savedCnt=await m7(l);if(o&&i)try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveCustomVideoFolder&&window.__NEXUS_HUB__.saveCustomVideoFolder(i)}catch{}if(__savedCnt===0&&l.length>0){U(`Could not save file(s) to app storage — check free disk space or use Batch Import`);return}let __okS=s.slice(0,Math.max(0,__savedCnt));let u=Date.now(),d={};for(let e of __okS)if(e.category===`audio`&&!We.current[e.id]){let t=e.lastModified>0?e.lastModified:u,n={id:e.id,title:e.name.replace(/\\.[^.]+$/,``),artist:`<unknown>`,album:e.folderPath.split(`/`).pop()||``,genre:``,duration:0,playCount:0,lastPlayedAt:0,addedAt:t,originalFileDate:t,importedAt:u,isFavorite:!1};N5(n),d[e.id]=n}Object.keys(d).length>0&&(We.current={...We.current,...d},j(e=>({...e,...d}))),h(e=>{let t=new Map(e.map(e=>[e.id,e]));for(let e of __okS)t.set(e.id,e);return Array.from(t.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}),(c.length>0||i)&&_(e=>Array.from(new Set([...e,...c,...(i?[i]:[])])).sort(N7)),U(__savedCnt<l.length?`Saved ${__savedCnt} of ${l.length} file(s) inside "${i||`Internal Storage`}" — ${l.length-__savedCnt} could not be saved`:`Saved ${__okS.length} file(s) inside "${i||`Internal Storage`}"`),ir(__okS)';
  if (!html.includes(qrSaveOrig)) throw new Error('Missing Step 74 qr save hook');
  html = html.replace(qrSaveOrig, qrSavePatch);

  // 74d. Startup recovery: merge backup manifest (nativePath/opfsName) + custom empty video folders
  const startupRecOrig =
    'let te=M.length>0?f9(M):null,P=(te==null?void 0:te.entries)||[],F=(te==null?void 0:te.folders)||[];if(P.length>0){let e=n(C,P),t=Array.from(new Set([...w,...F])).sort(N7);h(t=>t.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)?t:e),_(t),T(!1)}';
  const startupRecPatch =
    'let __allM=Array.isArray(M)?M.slice():[];try{let __mf=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.loadVideoManifest)?window.__NEXUS_HUB__.loadVideoManifest():[];if(__mf.length>0){let __seenId=new Set(__allM.map(x=>x&&x.id).filter(Boolean)),__seenPath=new Set(__allM.map(x=>x&&x.nativePath).filter(Boolean));for(let __mr of __mf){if(!__mr||!__mr.id)continue;if(__seenId.has(__mr.id))continue;if(__mr.nativePath&&__seenPath.has(__mr.nativePath))continue;if(__mr.nativePath||__mr.opfsName){__allM.push(__mr),__seenId.add(__mr.id),__mr.nativePath&&__seenPath.add(__mr.nativePath)}}}}catch{}let __customVidFlds=[];try{__customVidFlds=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.loadCustomVideoFolders)?window.__NEXUS_HUB__.loadCustomVideoFolders():[]}catch{}let te=__allM.length>0?f9(__allM):null,P=(te==null?void 0:te.entries)||[],F=(te==null?void 0:te.folders)||[];if(P.length>0||__customVidFlds.length>0){let e=n(C,P),t=Array.from(new Set([...w,...F,...__customVidFlds])).sort(N7);h(t=>t.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)?t:e),_(t),T(!1)}';
  if (!html.includes(startupRecOrig)) throw new Error('Missing Step 74 startup recovery hook');
  html = html.replace(startupRecOrig, startupRecPatch);

  // 74e. Single/multi delete (Qn): keep backup video manifest in sync
  const qnDelOrig =
    'for(let t of e)Zn.current.delete(t),g7(t),P5(t),X5(t);';
  const qnDelPatch =
    'for(let t of e)Zn.current.delete(t),g7(t),P5(t),X5(t);try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.removeVideoManifestIds&&window.__NEXUS_HUB__.removeVideoManifestIds(e)}catch{}';
  if (!html.includes(qnDelOrig)) throw new Error('Missing Step 74 Qn manifest delete hook');
  html = html.replace(qnDelOrig, qnDelPatch);

  // 74f. Add removeAllUploadedVideos (strictly app-only, NEVER deletes Windows disk files) & tighten importVideoBatchChunk in syncAppState
  const batchSyncOrig =
    'uploadToFolder:qr,importVideoBatchChunk:async(files,folderPath)=>{h7();let list=Array.from(files||[]);if(list.length===0)return{added:0,failed:0};let fp=folderPath&&folderPath!==`Internal Storage`?folderPath:``;for(let f of list)f.lastModified>0&&(Ye.current[f.name]=f.lastModified);window.__NX_LAST_OPFS_ERR__=``;let{entries:s,folders:c,fallbackRecords:l}=await d9(list,fp);let saved=await m7(l);let errMsg=String(window.__NX_LAST_OPFS_ERR__||``);let isQ=/quota|space|disk full|enospc/i.test(errMsg);if(saved===0&&l.length>0){return{added:0,failed:list.length,failedNames:list.map(x=>x.name),quotaExceeded:isQ}}h(prev=>{let map=new Map(prev.map(x=>[x.id,x]));for(let x of s)map.set(x.id,x);return Array.from(map.values()).sort((a,b)=>{let d=N7(a.folderPath,b.folderPath);return d===0?M7(a.name,b.name):d})});c.length>0&&_(prev=>Array.from(new Set([...prev,...c])).sort(N7));return{added:s.length,failed:Math.max(0,list.length-s.length),quotaExceeded:isQ}},';
  const batchSyncPatch =
    'uploadToFolder:qr,removeAllUploadedVideos:async()=>{let vids=(Sn.current||[]).filter(x=>x&&x.category===`video`&&!x.filesManagerOnly),ids=vids.map(x=>x.id),idSet=new Set(ids);if(ids.length>0){for(let id of ids){try{Zn.current.delete(id)}catch{}try{await g7(id)}catch{}try{P5(id)}catch{}try{X5(id)}catch{}}try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.removeVideoManifestIds&&window.__NEXUS_HUB__.removeVideoManifestIds(ids)}catch{}}try{window.__NEXUS_CLOSE_VIDEO__&&window.__NEXUS_CLOSE_VIDEO__()}catch{}try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearVideoHubCaches&&window.__NEXUS_HUB__.clearVideoHubCaches()}catch{}if(ids.length>0){h(prev=>prev.filter(x=>!idSet.has(x.id))),ae(prev=>prev.filter(x=>!idSet.has(x))),j(prev=>{let ch=!1,nx={...prev};for(let id of ids)id in nx&&(delete nx[id],ch=!0);return ch?nx:prev}),vt(prev=>{let ch=!1,nx={...prev};for(let id of ids)id in nx&&(delete nx[id],ch=!0);return ch?nx:prev})}return ids.length},importVideoBatchChunk:async(files,folderPath)=>{h7();let list=Array.from(files||[]);if(list.length===0)return{added:0,failed:0};let fp=folderPath&&folderPath!==`Internal Storage`?folderPath:``;for(let f of list)f.lastModified>0&&(Ye.current[f.name]=f.lastModified);window.__NX_LAST_OPFS_ERR__=``;let{entries:s,folders:c,fallbackRecords:l}=await d9(list,fp);let saved=await m7(l);if(fp&&saved>0)try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveCustomVideoFolder&&window.__NEXUS_HUB__.saveCustomVideoFolder(fp)}catch{}let errMsg=String(window.__NX_LAST_OPFS_ERR__||``);let isQ=/quota|space|disk full|enospc/i.test(errMsg);if(saved===0&&l.length>0){return{added:0,failed:list.length,failedNames:list.map(x=>x.name),quotaExceeded:isQ}}let __sIds=new Set(window.__NX_LAST_SAVED_IDS__||[]);let okS=saved<l.length&&__sIds.size>0?s.filter(x=>__sIds.has(x.id)):s.slice(0,Math.max(0,saved));h(prev=>{let map=new Map(prev.map(x=>[x.id,x]));for(let x of okS)map.set(x.id,x);return Array.from(map.values()).sort((a,b)=>{let d=N7(a.folderPath,b.folderPath);return d===0?M7(a.name,b.name):d})});(c.length>0||fp)&&_(prev=>Array.from(new Set([...prev,...c,...(fp?[fp]:[])])).sort(N7));return{added:okS.length,failed:Math.max(0,list.length-okS.length),quotaExceeded:isQ}},';
  if (!html.includes(batchSyncOrig)) throw new Error('Missing Step 74 importVideoBatchChunk sync hook');
  html = html.replace(batchSyncOrig, batchSyncPatch);

  // 74g. Videos Tab -> Folders view: include empty custom video folders + add "Upload here" button inside EVERY folder header
  const vidFoldersOrig =
    'if(nxVidView===`folders`||nxVidView===`resolution`||nxVidView===`format`){let gm=new Map;for(let e of na){let{a,ext,fld}=__getInfo(e),k=nxVidView===`folders`?fld:nxVidView===`format`?`.${ext} Videos`:a>=2160?`4K UHD (2160p+)`:a>=1080?`Full HD (1080p)`:a>=720?`HD (720p)`:a>0?`SD (${a}p)`:`Standard / Other`,arr=gm.get(k)||[];arr.push(e),gm.set(k,arr)}let groups=Array.from(gm.entries());return(0,$.jsx)(`div`,{className:`space-y-4 p-3 sm:p-4`,children:groups.map(([gName,items])=>(0,$.jsxs)(`section`,{className:`rounded-2xl border border-white/10 bg-zinc-950/50 p-3`,children:[(0,$.jsxs)(`div`,{className:`mb-2.5 flex items-center justify-between gap-2 border-b border-white/10 pb-2`,children:[(0,$.jsx)(`h3`,{className:`truncate font-display text-xs font-semibold uppercase tracking-wider text-zinc-200`,children:gName}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400 tabular-nums`,children:`${items.length} video${items.length===1?``:`s`}`})]}),(0,$.jsx)(`div`,{className:`grid grid-cols-1 gap-2 md:grid-cols-2`,children:items.map(e=>__renderItem(e,`list`))})]},gName))})}';
  const vidFoldersPatch =
    'if(nxVidView===`folders`||nxVidView===`resolution`||nxVidView===`format`){let gm=new Map;if(nxVidView===`folders`&&!q){try{let __cf=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.loadCustomVideoFolders)?window.__NEXUS_HUB__.loadCustomVideoFolders():[];for(let __fn of __cf)gm.has(__fn)||gm.set(__fn,[])}catch{}}for(let e of na){let{a,ext,fld}=__getInfo(e),k=nxVidView===`folders`?fld:nxVidView===`format`?`.${ext} Videos`:a>=2160?`4K UHD (2160p+)`:a>=1080?`Full HD (1080p)`:a>=720?`HD (720p)`:a>0?`SD (${a}p)`:`Standard / Other`,arr=gm.get(k)||[];arr.push(e),gm.set(k,arr)}let groups=Array.from(gm.entries());return(0,$.jsx)(`div`,{className:`space-y-4 p-3 sm:p-4`,children:groups.map(([gName,items])=>(0,$.jsxs)(`section`,{className:`rounded-2xl border border-white/10 bg-zinc-950/50 p-3`,children:[(0,$.jsxs)(`div`,{className:`mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2`,children:[(0,$.jsx)(`h3`,{className:`truncate font-display text-xs font-semibold uppercase tracking-wider text-zinc-200`,children:gName}),(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-2`,children:[nxVidView===`folders`&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.triggerUploadToFolder&&window.__NEXUS_HUB__.triggerUploadToFolder(gName===`Internal Storage`?``:gName)},className:`flex min-h-[30px] items-center gap-1 rounded-lg border border-blue-400/35 bg-blue-500/15 px-2.5 text-[11px] font-semibold text-blue-200 transition-colors hover:bg-blue-500/25`,children:[(0,$.jsx)(Zt,{className:`h-3 w-3`}),(0,$.jsx)(`span`,{children:`Upload here`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400 tabular-nums`,children:`${items.length} video${items.length===1?``:`s`}`})]})]}),items.length>0?(0,$.jsx)(`div`,{className:`grid grid-cols-1 gap-2 md:grid-cols-2`,children:items.map(e=>__renderItem(e,`list`))}):(0,$.jsx)(`p`,{className:`py-3 text-center text-xs text-zinc-500`,children:`Empty folder — tap Upload here to add videos.`})]},gName))})}';
  if (!html.includes(vidFoldersOrig)) throw new Error('Missing Step 74 Videos folders view hook');
  html = html.replace(vidFoldersOrig, vidFoldersPatch);

  // 74h. Videos Tab header: add "Upload to Folder" and app-only "Remove All" buttons
  const vidHeaderBtnsOrig =
    'children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Batch (1 GB)`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload Video / Subtitles`})]})';
  const vidHeaderBtnsPatch =
    'children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Batch (1 GB)`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openUploadToFolderModal&&window.__NEXUS_HUB__.openUploadToFolderModal()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-blue-400/35 bg-blue-500/15 px-3 text-xs font-semibold text-blue-100 transition-colors hover:bg-blue-500/25`,children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload to Folder`})]}),t.length>0&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openRemoveAllVideosModal&&window.__NEXUS_HUB__.openRemoveAllVideosModal()},title:`Remove all uploaded videos from app only (never deletes Windows files)`,className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-red-400/35 bg-red-500/15 px-3 text-xs font-semibold text-red-200 transition-colors hover:bg-red-500/25`,children:[(0,$.jsx)(Xt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Remove All`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload Video / Subtitles`})]})';
  if (!html.includes(vidHeaderBtnsOrig)) throw new Error('Missing Step 74 Videos header buttons hook');
  html = html.replace(vidHeaderBtnsOrig, vidHeaderBtnsPatch);

  // 74i. Videos Tab empty state: add "Upload to Folder" button
  const vidEmptyOrig =
    'children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Batch Import (1 GB)`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload Video & Subtitles`})]})';
  const vidEmptyPatch =
    'children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Batch Import (1 GB)`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openUploadToFolderModal&&window.__NEXUS_HUB__.openUploadToFolderModal()},className:`flex items-center gap-1.5 rounded-xl border border-blue-400/35 bg-blue-500/15 px-4 py-2 text-xs font-semibold text-blue-100 hover:bg-blue-500/25`,children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload to Folder`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload Video & Subtitles`})]})';
  if (!html.includes(vidEmptyOrig)) throw new Error('Missing Step 74 Videos empty state hook');
  html = html.replace(vidEmptyOrig, vidEmptyPatch);

  // 74j. Files Manager folder rows: add compact "Upload here" button inside every folder row right beside lock button
  const filesRowOrig =
    'className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>k(t),"aria-label":r?`Remove gesture lock from ${n}`:`Lock folder ${n} with gesture`';
  const filesRowPatch =
    'className:`flex shrink-0 items-center gap-1.5`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:ev=>{ev.stopPropagation(),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.triggerUploadToFolder&&window.__NEXUS_HUB__.triggerUploadToFolder(t)},"aria-label":`Upload videos to ${n}`,title:`Upload videos directly to ${n}`,className:`flex min-h-[30px] items-center gap-1 rounded-lg border border-blue-400/35 bg-blue-500/15 px-2 text-[11px] font-semibold text-blue-200 transition-colors hover:bg-blue-500/25`,children:[(0,$.jsx)(Zt,{className:`h-3 w-3`}),(0,$.jsx)(`span`,{className:`hidden sm:inline`,children:`Upload here`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>k(t),"aria-label":r?`Remove gesture lock from ${n}`:`Lock folder ${n} with gesture`';
  if (!html.includes(filesRowOrig)) throw new Error('Missing Step 74 Files manager folder row hook');
  html = html.replace(filesRowOrig, filesRowPatch);

  // Step 75: Add strict Numeric Order sort ("1, 2, 10") across Folders, Audio, Audiobooks, Videos, PDFs & Files Manager
  // 75a. Add numeric default direction, helper __nxCmpNum (strips file extension so .mp3/.mp4 never count as numbers), U7 entry, and V7 case
  const a7Orig = 'A7={folder:`asc`,alpha:`asc`,dateAdded:`desc`,year:`desc`,size:`desc`,plays:`desc`}';
  const a7Patch = 'A7={folder:`asc`,alpha:`asc`,numeric:`asc`,dateAdded:`desc`,year:`desc`,size:`desc`,plays:`desc`}';
  if (!html.includes(a7Orig)) throw new Error('Missing Step 75 A7 hook');
  html = html.replace(a7Orig, a7Patch);

  const m7HelperOrig = 'function M7(e,t){let n=(e||``).trim(),r=(t||``).trim(),i=j7.compare(n,r);return i===0?n<r?-1:+(n>r):i}';
  const m7HelperPatch =
    'function __nxParseNums(s){let b=String(s||``).replace(/\\.[a-zA-Z0-9]{1,8}$/,``).trim();let m=b.match(/\\d+/g);return m?m.map(x=>Number(x)):null}function __nxCmpNum(a,b,dir){let sa=String(a||``).replace(/\\.[a-zA-Z0-9]{1,8}$/,``).trim(),sb=String(b||``).replace(/\\.[a-zA-Z0-9]{1,8}$/,``).trim(),na=__nxParseNums(sa),nb=__nxParseNums(sb);if(na&&!nb)return-1;if(!na&&nb)return 1;if(na&&nb){let len=Math.min(na.length,nb.length);for(let k=0;k<len;k++){let d=na[k]-nb[k];if(d!==0)return d*dir}if(na.length!==nb.length)return(na.length-nb.length)*dir}return M7(sa,sb)*dir}function M7(e,t){let n=(e||``).trim(),r=(t||``).trim(),i=j7.compare(n,r);return i===0?n<r?-1:+(n>r):i}';
  if (!html.includes(m7HelperOrig)) throw new Error('Missing Step 75 M7 helper hook');
  html = html.replace(m7HelperOrig, m7HelperPatch);

  const v7AlphaOrig = 'if(t.field===`alpha`)return M7(n.getLabel(e),n.getLabel(i))*r;';
  const v7AlphaPatch =
    'if(t.field===`alpha`)return M7(n.getLabel(e),n.getLabel(i))*r;if(t.field===`numeric`){let __fa=n.getFileName?n.getFileName(e):``,__fb=n.getFileName?n.getFileName(i):``,__la=__fa&&__nxParseNums(__fa)?__fa:n.getLabel(e),__lb=__fb&&__nxParseNums(__fb)?__fb:n.getLabel(i);return __nxCmpNum(__la,__lb,r)}';
  if (!html.includes(v7AlphaOrig)) throw new Error('Missing Step 75 V7 comparator hook');
  html = html.replace(v7AlphaOrig, v7AlphaPatch);

  const u7Orig = 'var U7=[`folder`,`alpha`,`dateAdded`,`year`,`size`,`plays`];';
  const u7Patch = 'var U7=[`folder`,`alpha`,`numeric`,`dateAdded`,`year`,`size`,`plays`];';
  if (!html.includes(u7Orig)) throw new Error('Missing Step 75 U7 hook');
  html = html.replace(u7Orig, u7Patch);

  // 75b. Add Numeric metadata/icon/short label to shared Sort dropdown (yT, xT, ST)
  const ytOrig =
    'alpha:{label:`Alphabetical`,shortLabel:`A–Z`,ascText:`A → Z`,descText:`Z → A`},dateAdded:';
  const ytPatch =
    'alpha:{label:`Alphabetical`,shortLabel:`A–Z`,ascText:`A → Z`,descText:`Z → A`},numeric:{label:`Numeric (1, 2, 10)`,shortLabel:`1–99`,ascText:`1 → 99`,descText:`99 → 1`},dateAdded:';
  if (!html.includes(ytOrig)) throw new Error('Missing Step 75 yT hook');
  html = html.replace(ytOrig, ytPatch);

  const xtOrig = 'case`plays`:return(0,$.jsx)(We,{className:n})}}';
  const xtPatch =
    'case`plays`:return(0,$.jsx)(We,{className:n});case`numeric`:return(0,$.jsx)(`span`,{className:`inline-flex items-center justify-center font-mono text-[11px] font-bold leading-none ${n}`,children:`#`})}}';
  if (!html.includes(xtOrig)) throw new Error('Missing Step 75 xT icon hook');
  html = html.replace(xtOrig, xtPatch);

  const stShortOrig = 'p=e.field===`alpha`?e.direction===`asc`?`A–Z`:`Z–A`:d.shortLabel';
  const stShortPatch =
    'p=e.field===`alpha`?e.direction===`asc`?`A–Z`:`Z–A`:e.field===`numeric`?e.direction===`asc`?`1–99`:`99–1`:d.shortLabel';
  if (!html.includes(stShortOrig)) throw new Error('Missing Step 75 ST shortLabel hook');
  html = html.replace(stShortOrig, stShortPatch);

  // 75c. Include 'numeric' in all Sort dropdown option arrays
  html = html
    .split('options:[`folder`,`alpha`,`dateAdded`,`year`,`size`,`plays`]')
    .join('options:[`folder`,`alpha`,`numeric`,`dateAdded`,`year`,`size`,`plays`]');
  html = html
    .split('options:[`alpha`,`dateAdded`,`year`,`size`]')
    .join('options:[`alpha`,`numeric`,`dateAdded`,`year`,`size`]');
  html = html
    .split('options:[`folder`,`alpha`,`dateAdded`,`year`,`size`]')
    .join('options:[`folder`,`alpha`,`numeric`,`dateAdded`,`year`,`size`]');

  // 75d. Pass getFileName into Audiobooks V7 call so numbered audiobook files sort by filename number
  const abV7Orig =
    'getPlays:e=>Y(e).playCount})';
  const abV7Patch =
    'getPlays:e=>Y(e).playCount,getFileName:e=>e.name})';
  if (!html.includes(abV7Orig)) throw new Error('Missing Step 75 Audiobooks getFileName hook');
  html = html.replace(abV7Orig, abV7Patch);

  // 75e. Sort subfolders numerically when Numeric (or Folder/Alpha) is active in Files Manager & Audio Folders tab
  const filesSubOrig =
    'let n=e.split(`/`).pop()||e,r=t.split(`/`).pop()||t,i=I.field===`alpha`&&I.direction===`desc`?-1:1;return M7(n,r)*i})';
  const filesSubPatch =
    'let n=e.split(`/`).pop()||e,r=t.split(`/`).pop()||t,i=I.direction===`desc`?-1:1;return I.field===`numeric`?__nxCmpNum(n,r,i):M7(n,r)*(I.field===`alpha`?i:1)})';
  if (!html.includes(filesSubOrig)) throw new Error('Missing Step 75 Files subfolder sort hook');
  html = html.replace(filesSubOrig, filesSubPatch);

  const audioSubOrig =
    'e.fullPath.toLowerCase().includes(i)).sort((e,t)=>M7(e.name,t.name)),o=V7(';
  const audioSubPatch =
    'e.fullPath.toLowerCase().includes(i)).sort((e,t)=>Fn.field===`numeric`?__nxCmpNum(e.name,t.name,Fn.direction===`desc`?-1:1):M7(e.name,t.name)*(Fn.field===`alpha`&&Fn.direction===`desc`?-1:1)),o=V7(';
  if (!html.includes(audioSubOrig)) throw new Error('Missing Step 75 Audio subfolder sort hook');
  html = html.replace(audioSubOrig, audioSubPatch);

  // 75f. Add Numeric (1, 2, 10) sort to Videos tab (__vSorts & comparator)
  const vSortsOrig = '{id:`alpha`,label:`Name`,asc:`A → Z`,desc:`Z → A`},';
  const vSortsPatch =
    '{id:`alpha`,label:`Name`,asc:`A → Z`,desc:`Z → A`},{id:`numeric`,label:`Numeric (1, 2, 10)`,asc:`1 → 99`,desc:`99 → 1`},';
  if (!html.includes(vSortsOrig)) throw new Error('Missing Step 75 __vSorts hook');
  html = html.replace(vSortsOrig, vSortsPatch);

  const vCmpOrig =
    'if(f===`alpha`)return M7(a.name.replace(/\\.[^.]+$/,``),b.name.replace(/\\.[^.]+$/,``))*dir;';
  const vCmpPatch =
    'if(f===`alpha`)return M7(a.name.replace(/\\.[^.]+$/,``),b.name.replace(/\\.[^.]+$/,``))*dir;if(f===`numeric`)return __nxCmpNum(a.name,b.name,dir);';
  if (!html.includes(vCmpOrig)) throw new Error('Missing Step 75 Videos comparator hook');
  html = html.replace(vCmpOrig, vCmpPatch);

  // Step 76: Show created video folders and videos directly inside the Folders tab (qi-6) without redirecting to Internal Storage
  const qi6MemoOrig =
    '$i=(0,L.useMemo)(()=>{if(Math.abs(qi-6)>1)return{breadcrumbParts:[],currentTitle:`Internal Storage`,scopeSongs:[],totalDurationSec:0,subfolders:[],directSongs:[]};let e=dn?`${dn}/`:``,t=[],n=new Map,r=[];for(let i of Ri){let a=Qi(i.folderPath);if(dn===``){if(t.push(i),!a)r.push(i);else{let e=a.split(`/`)[0],t=n.get(e)||[];t.push(i),n.set(e,t)}}else if(a===dn)t.push(i),r.push(i);else if(a.startsWith(e)){t.push(i);let r=a.slice(e.length).split(`/`)[0];if(r){let e=`${dn}/${r}`,t=n.get(e)||[];t.push(i),n.set(e,t)}}}let i=pn.trim().toLowerCase(),a=Array.from(n.entries()).map(([e,t])=>({fullPath:e,name:e.split(`/`).pop()||e,songs:t,durationSec:t.reduce((e,t)=>e+(Y(t).duration||0),0)})).filter(e=>!i||e.name.toLowerCase().includes(i)||e.fullPath.toLowerCase().includes(i)).sort((e,t)=>Fn.field===`numeric`?__nxCmpNum(e.name,t.name,Fn.direction===`desc`?-1:1):M7(e.name,t.name)*(Fn.field===`alpha`&&Fn.direction===`desc`?-1:1)),o=V7(i?r.filter(e=>{let t=Y(e);return t.title.toLowerCase().includes(i)||t.artist.toLowerCase().includes(i)||t.album.toLowerCase().includes(i)||e.name.toLowerCase().includes(i)}):r,Fn,{getLabel:e=>Y(e).title,getDateAdded:e=>Y(e).addedAt||e.lastModified,getYear:e=>L7(e,Y(e)).year,getSize:e=>e.size,getPlays:e=>Y(e).playCount,getFolderPath:e=>e.folderPath,getFileName:e=>e.name}),s=t.reduce((e,t)=>e+(Y(t).duration||0),0),c=dn?dn.split(`/`).filter(Boolean):[];return{breadcrumbParts:c,currentTitle:c.length>0?c[c.length-1]:`Internal Storage`,scopeSongs:t,totalDurationSec:s,subfolders:a,directSongs:o}},[Ri,s,qi,dn,pn,Fn,Qi])';
  const qi6MemoPatch =
    '$i=(0,L.useMemo)(()=>{if(Math.abs(qi-6)>1)return{breadcrumbParts:[],currentTitle:`Internal Storage`,scopeSongs:[],totalDurationSec:0,subfolders:[],directSongs:[],directVideos:[],scopeVideoCount:0};let e=dn?`${dn}/`:``,__sList=[],n=new Map,r=[],__dv=[],__vc=new Map,__svc=0;let __addSub=p=>{n.has(p)||n.set(p,[])};for(let i of Ri){let a=Qi(i.folderPath);if(dn===``){if(__sList.push(i),!a)r.push(i);else{let e=a.split(`/`)[0],__arr=n.get(e)||[];__arr.push(i),n.set(e,__arr)}}else if(a===dn)__sList.push(i),r.push(i);else if(a.startsWith(e)){__sList.push(i);let r=a.slice(e.length).split(`/`)[0];if(r){let e=`${dn}/${r}`,__arr=n.get(e)||[];__arr.push(i),n.set(e,__arr)}}}for(let __v of t||[]){let a=Qi(__v.folderPath);if(dn===``){__svc++,a?(__addSub(a.split(`/`)[0]),__vc.set(a.split(`/`)[0],(__vc.get(a.split(`/`)[0])||0)+1)):__dv.push(__v)}else if(a===dn)__svc++,__dv.push(__v);else if(a.startsWith(e)){__svc++;let r=a.slice(e.length).split(`/`)[0];if(r){let sp=`${dn}/${r}`;__addSub(sp),__vc.set(sp,(__vc.get(sp)||0)+1)}}}try{let __cf=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.loadCustomVideoFolders)?window.__NEXUS_HUB__.loadCustomVideoFolders():[];for(let __raw of __cf){let a=Qi(__raw);if(!a)continue;if(dn===``)__addSub(a.split(`/`)[0]);else if(a.startsWith(e)){let r=a.slice(e.length).split(`/`)[0];r&&__addSub(`${dn}/${r}`)}}}catch{}let i=pn.trim().toLowerCase(),a=Array.from(n.entries()).map(([e,__arr])=>({fullPath:e,name:e.split(`/`).pop()||e,songs:__arr,videoCount:__vc.get(e)||0,durationSec:__arr.reduce((e,x)=>e+(Y(x).duration||0),0)})).filter(e=>!i||e.name.toLowerCase().includes(i)||e.fullPath.toLowerCase().includes(i)).sort((e,x)=>Fn.field===`numeric`?__nxCmpNum(e.name,x.name,Fn.direction===`desc`?-1:1):M7(e.name,x.name)*(Fn.field===`alpha`&&Fn.direction===`desc`?-1:1)),o=V7(i?r.filter(e=>{let x=Y(e);return x.title.toLowerCase().includes(i)||x.artist.toLowerCase().includes(i)||x.album.toLowerCase().includes(i)||e.name.toLowerCase().includes(i)}):r,Fn,{getLabel:e=>Y(e).title,getDateAdded:e=>Y(e).addedAt||e.lastModified,getYear:e=>L7(e,Y(e)).year,getSize:e=>e.size,getPlays:e=>Y(e).playCount,getFolderPath:e=>e.folderPath,getFileName:e=>e.name}),__dvs=(i?__dv.filter(v=>v.name.toLowerCase().includes(i)):__dv).slice().sort((a,b)=>Fn.field===`numeric`?__nxCmpNum(a.name,b.name,Fn.direction===`desc`?-1:1):Fn.field===`dateAdded`?((a.lastModified||0)-(b.lastModified||0))*(Fn.direction===`desc`?-1:1):M7(a.name,b.name)*(Fn.field===`alpha`&&Fn.direction===`desc`?-1:1)),s=__sList.reduce((e,x)=>e+(Y(x).duration||0),0),c=dn?dn.split(`/`).filter(Boolean):[];return{breadcrumbParts:c,currentTitle:c.length>0?c[c.length-1]:`Internal Storage`,scopeSongs:__sList,totalDurationSec:s,subfolders:a,directSongs:o,directVideos:__dvs,scopeVideoCount:__svc}},[Ri,t,s,qi,dn,pn,Fn,Qi])';
  if (!html.includes(qi6MemoOrig)) throw new Error('Missing Step 76 qi-6 $i memo hook');
  html = html.replace(qi6MemoOrig, qi6MemoPatch);

  // Update qi-6 count line to include video count
  const qi6CountOrig =
    'children:[$i.subfolders.length,` `,$i.subfolders.length===1?`subfolder`:`subfolders`,`,`,` `,$i.scopeSongs.length,` `,$i.scopeSongs.length===1?`song`:`songs`]';
  const qi6CountPatch =
    'children:[$i.subfolders.length,` `,$i.subfolders.length===1?`subfolder`:`subfolders`,`,`,` `,$i.scopeVideoCount||0,` `,($i.scopeVideoCount||0)===1?`video`:`videos`,`,`,` `,$i.scopeSongs.length,` `,$i.scopeSongs.length===1?`song`:`songs`]';
  if (!html.includes(qi6CountOrig)) throw new Error('Missing Step 76 qi-6 count hook');
  html = html.replace(qi6CountOrig, qi6CountPatch);

  // Update qi-6 empty check so video-only folders aren't considered empty
  const qi6EmptyOrig =
    '$i.subfolders.length===0&&$i.directSongs.length===0?';
  const qi6EmptyPatch =
    '$i.subfolders.length===0&&$i.directSongs.length===0&&(!$i.directVideos||$i.directVideos.length===0)?';
  if (!html.includes(qi6EmptyOrig)) throw new Error('Missing Step 76 qi-6 empty check hook');
  html = html.replace(qi6EmptyOrig, qi6EmptyPatch);

  // Show video + song counts on subfolder rows inside qi-6
  const qi6SubCntOrig =
    'rn&&(0,$.jsx)(`span`,{className:`shrink-0 font-mono text-xs text-zinc-500 tabular-nums`,children:e.songs.length})]},e.fullPath))}),';
  const qi6SubCntPatch =
    '(0,$.jsxs)(`span`,{className:`shrink-0 font-mono text-xs text-zinc-400 tabular-nums`,children:[e.videoCount>0?`${e.videoCount}v`:``,e.videoCount>0&&e.songs.length>0?` · `:``,e.songs.length>0||e.videoCount===0?`${e.songs.length}`:``]})]},e.fullPath))}),';
  if (!html.includes(qi6SubCntOrig)) throw new Error('Missing Step 76 qi-6 subfolder count hook');
  html = html.replace(qi6SubCntOrig, qi6SubCntPatch);

  // Render directVideos right inside qi-6 folder view + Upload here button when inside a subfolder
  const qi6DirectSongsOrig =
    '$i.directSongs.length>0&&(0,$.jsx)(`div`,{className:`divide-y divide-zinc-900/80 border-t border-zinc-900/70`,children:$i.directSongs.map(e=>mo(e,$i.directSongs.map(e=>e.id)))})';
  const qi6DirectSongsPatch =
    '($i.directVideos&&$i.directVideos.length>0)&&(0,$.jsxs)(`div`,{className:`border-t border-zinc-900/70 px-3 py-2`,children:[(0,$.jsxs)(`div`,{className:`mb-1.5 flex items-center justify-between px-1`,children:[(0,$.jsxs)(`span`,{className:`font-mono text-[11px] font-semibold uppercase tracking-wider text-blue-300`,children:[`Videos (`,$i.directVideos.length,`)`]}),dn&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.triggerUploadToFolder&&window.__NEXUS_HUB__.triggerUploadToFolder(dn)},className:`rounded-lg border border-blue-400/35 bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-500/25`,children:`Upload here`})]}),(0,$.jsx)(`div`,{className:rn?`grid grid-cols-1 gap-2 md:grid-cols-2`:`space-y-1`,children:$i.directVideos.map(v=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>ri(v),className:`flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2 text-left transition-colors hover:bg-white/10`,children:[(0,$.jsx)(Ve,{className:`h-4 w-4 shrink-0 text-blue-300`}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm font-medium text-zinc-100`,children:v.name.replace(/\\.[^.]+$/,``)}),(0,$.jsx)(`p`,{className:`truncate font-mono text-[11px] text-zinc-400 tabular-nums`,children:`${(v.extension||``).toUpperCase()} · ${t9(v.size||0)}`})]})]},v.id))})]}),dn&&(!($i.directVideos&&$i.directVideos.length>0))&&(0,$.jsx)(`div`,{className:`border-t border-zinc-900/70 px-4 py-2`,children:(0,$.jsx)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.triggerUploadToFolder&&window.__NEXUS_HUB__.triggerUploadToFolder(dn)},className:`rounded-lg border border-blue-400/35 bg-blue-500/15 px-3 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-500/25`,children:`+ Upload videos here`})}),$i.directSongs.length>0&&(0,$.jsx)(`div`,{className:`divide-y divide-zinc-900/80 border-t border-zinc-900/70`,children:$i.directSongs.map(e=>mo(e,$i.directSongs.map(e=>e.id)))})';
  if (!html.includes(qi6DirectSongsOrig)) throw new Error('Missing Step 76 qi-6 directVideos hook');
  html = html.replace(qi6DirectSongsOrig, qi6DirectSongsPatch);

  // Step 77: Deduplicate by normalized category + base title (ignore incoming duplicates if title already exists)
  // 77a. Add global __nxTitleKey helper
  const tkAnchor = 'function __nxParseNums(s){';
  const tkPatch =
    'function __nxTitleKey(name,cat){let b=String(name||``).trim().replace(/\\.[a-zA-Z0-9]{1,8}$/,``).trim().toLowerCase().replace(/\\s+/g,` `);return(cat||`other`)+`:`+b}function __nxHasSrc(x){return!!(x&&(x.nativeUrl||x.nativePath||x.file||x.opfsName||x.handle))}function __nxParseNums(s){';
  if (!html.includes(tkAnchor)) throw new Error('Missing Step 77 __nxTitleKey anchor');
  html = html.replace(tkAnchor, tkPatch);

  // 77b. Deduplicate startup merge n(e, t) by both id AND __nxTitleKey (prefer entry with live playback source)
  const nMergeOrig =
    'n=(e,t)=>{let n=new Map;for(let t of e)(__nxIncVid()?!t.filesManagerOnly:t.category!==`video`)&&n.set(t.id,t);for(let e of t)n.has(e.id)||n.set(e.id,e);return Array.from(n.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}';
  const nMergePatch =
    'n=(e,t)=>{let n=new Map,__bt=new Map,__add=x=>{if(!x||!x.id||n.has(x.id))return;let __tk=__nxTitleKey(x.name,x.category),__pid=__bt.get(__tk);if(__pid){let __pv=n.get(__pid);if(__pv&&((!__nxHasSrc(__pv)&&__nxHasSrc(x))||(!!__pv.filesManagerOnly&&!x.filesManagerOnly)))n.delete(__pid);else return}n.set(x.id,x),__bt.set(__tk,x.id)};for(let x of e)(__nxIncVid()?!x.filesManagerOnly:x.category!==`video`)&&__add(x);for(let x of t)__add(x);return Array.from(n.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}';
  if (!html.includes(nMergeOrig)) throw new Error('Missing Step 77 startup merge hook');
  html = html.replace(nMergeOrig, nMergePatch);

  // 77c. Deduplicate fallback restore f9(e) by normalized title key
  const f9RetOrig =
    'return n.sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),{entries:n,folders:Array.from(t).sort(N7)}}';
  const f9RetPatch =
    'let __dm=new Map;for(let __x of n){let __tk=__nxTitleKey(__x.name,__x.category),__pv=__dm.get(__tk);if(!__pv||(!__nxHasSrc(__pv)&&__nxHasSrc(__x))||(!!__pv.filesManagerOnly&&!__x.filesManagerOnly))__dm.set(__tk,__x)}let __dn=Array.from(__dm.values());return __dn.sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),{entries:__dn,folders:Array.from(t).sort(N7)}}';
  if (!html.includes(f9RetOrig)) throw new Error('Missing Step 77 f9 dedupe hook');
  html = html.replace(f9RetOrig, f9RetPatch);

  // 77d. In qr (uploadToFolder): ignore any incoming file whose title already exists in the player or earlier in this batch
  const qrFilterOrig =
    'let r=(n==null?void 0:n.allowVideos)!==!1,i=e&&e!==`Internal Storage`?e:``,a=r?Array.from(t):Array.from(t).filter(e=>e9(e.name,e.type)!==`video`);if(a.length===0){U(`Videos are skipped in folder uploads — add videos manually in the Videos tab`);return}';
  const qrFilterPatch =
    'let r=(n==null?void 0:n.allowVideos)!==!1,i=e&&e!==`Internal Storage`?e:``,__rawA=r?Array.from(t):Array.from(t).filter(e=>e9(e.name,e.type)!==`video`);if(__rawA.length===0){U(`Videos are skipped in folder uploads — add videos manually in the Videos tab`);return}let __existingTk=new Set((Ge.current||[]).map(x=>__nxTitleKey(x.name,x.category))),a=[],__dupCnt=0;for(let __f of __rawA){let __tk=__nxTitleKey(__f.name,e9(__f.name,__f.type));if(__existingTk.has(__tk)){__dupCnt++;continue}__existingTk.add(__tk),a.push(__f)}if(a.length===0){U(`Already in player — ignored ${__dupCnt} duplicate title${__dupCnt===1?``:`s`}`);return}';
  if (!html.includes(qrFilterOrig)) throw new Error('Missing Step 77 qr duplicate filter hook');
  html = html.replace(qrFilterOrig, qrFilterPatch);

  const qrStateOrig =
    'h(e=>{let t=new Map(e.map(e=>[e.id,e]));for(let e of __okS)t.set(e.id,e);return Array.from(t.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}),(c.length>0||i)&&_(e=>Array.from(new Set([...e,...c,...(i?[i]:[])])).sort(N7)),U(__savedCnt<l.length?`Saved ${__savedCnt} of ${l.length} file(s) inside "${i||`Internal Storage`}" — ${l.length-__savedCnt} could not be saved`:`Saved ${__okS.length} file(s) inside "${i||`Internal Storage`}"`),ir(__okS)';
  const qrStatePatch =
    'h(e=>{let t=new Map(e.map(e=>[e.id,e])),__tkSet=new Set(e.filter(x=>!x.filesManagerOnly).map(x=>__nxTitleKey(x.name,x.category)));for(let x of __okS){let __tk=__nxTitleKey(x.name,x.category);if(__tkSet.has(__tk)&&!t.has(x.id))continue;t.set(x.id,x),!x.filesManagerOnly&&__tkSet.add(__tk)}return Array.from(t.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}),(c.length>0||i)&&_(e=>Array.from(new Set([...e,...c,...(i?[i]:[])])).sort(N7)),U((__savedCnt<l.length?`Saved ${__savedCnt} of ${l.length} file(s) inside "${i||`Internal Storage`}" — ${l.length-__savedCnt} could not be saved`:`Saved ${__okS.length} file(s) inside "${i||`Internal Storage`}"`)+(__dupCnt>0?` · ignored ${__dupCnt} duplicate${__dupCnt===1?``:`s`}`:``)),ir(__okS)';
  if (!html.includes(qrStateOrig)) throw new Error('Missing Step 77 qr state/toast hook');
  html = html.replace(qrStateOrig, qrStatePatch);

  // 77e. In importVideoBatchChunk: ignore duplicate titles already in player or earlier in batch
  const batchFilterOrig =
    'let list=Array.from(files||[]);if(list.length===0)return{added:0,failed:0};let fp=folderPath&&folderPath!==`Internal Storage`?folderPath:``;for(let f of list)f.lastModified>0&&(Ye.current[f.name]=f.lastModified);';
  const batchFilterPatch =
    'let __rawList=Array.from(files||[]);if(__rawList.length===0)return{added:0,failed:0};let __exTk=new Set((Ge.current||[]).map(x=>__nxTitleKey(x.name,x.category))),list=[],__bDup=0;for(let __f of __rawList){let __tk=__nxTitleKey(__f.name,e9(__f.name,__f.type));if(__exTk.has(__tk)){__bDup++;continue}__exTk.add(__tk),list.push(__f)}if(list.length===0){__bDup>0&&U(`Already in player — ignored ${__bDup} duplicate title${__bDup===1?``:`s`}`);return{added:0,failed:0}}let fp=folderPath&&folderPath!==`Internal Storage`?folderPath:``;for(let f of list)f.lastModified>0&&(Ye.current[f.name]=f.lastModified);';
  if (!html.includes(batchFilterOrig)) throw new Error('Missing Step 77 importVideoBatchChunk filter hook');
  html = html.replace(batchFilterOrig, batchFilterPatch);

  const batchStateOrig =
    'h(prev=>{let map=new Map(prev.map(x=>[x.id,x]));for(let x of okS)map.set(x.id,x);return Array.from(map.values()).sort((a,b)=>{let d=N7(a.folderPath,b.folderPath);return d===0?M7(a.name,b.name):d})});';
  const batchStatePatch =
    'h(prev=>{let map=new Map(prev.map(x=>[x.id,x])),__tkSet=new Set(prev.filter(x=>!x.filesManagerOnly).map(x=>__nxTitleKey(x.name,x.category)));for(let x of okS){let __tk=__nxTitleKey(x.name,x.category);if(__tkSet.has(__tk)&&!map.has(x.id))continue;map.set(x.id,x),!x.filesManagerOnly&&__tkSet.add(__tk)}return Array.from(map.values()).sort((a,b)=>{let d=N7(a.folderPath,b.folderPath);return d===0?M7(a.name,b.name):d})});';
  if (!html.includes(batchStateOrig)) throw new Error('Missing Step 77 importVideoBatchChunk state hook');
  html = html.replace(batchStateOrig, batchStatePatch);

  // Step 78: Enforce duplicate-title deduplication across Android APK native scanner (A9) and all rescan paths ($n)
  const dkAnchor = 'function __nxHasSrc(x){return!!(x&&(x.nativeUrl||x.nativePath||x.file||x.opfsName||x.handle))}';
  const dkPatch =
    'function __nxHasSrc(x){return!!(x&&(x.nativeUrl||x.nativePath||x.file||x.opfsName||x.handle))}function __nxDedupeByTitle(list){if(!Array.isArray(list)||list.length===0)return[];let m=new Map,bt=new Map;for(let x of list){if(!x||!x.id||m.has(x.id))continue;let tk=__nxTitleKey(x.name,x.category),pid=bt.get(tk);if(pid){let pv=m.get(pid);if(pv&&((!__nxHasSrc(pv)&&__nxHasSrc(x))||(!!pv.filesManagerOnly&&!x.filesManagerOnly)))m.delete(pid);else continue}m.set(x.id,x),bt.set(tk,x.id)}return Array.from(m.values())}';
  if (!html.includes(dkAnchor)) throw new Error('Missing Step 78 __nxDedupeByTitle anchor');
  html = html.replace(dkAnchor, dkPatch);

  // 78a. Deduplicate A9() native Android scan results
  const a9DedupOrig = 'return{entries:e.files.map(e=>({id:`native:${e.relativePath}`,';
  const a9DedupPatch = 'return{entries:__nxDedupeByTitle(e.files.map(e=>({id:`native:${e.relativePath}`,';
  if (!html.includes(a9DedupOrig)) throw new Error('Missing Step 78 A9() entries hook');
  html = html.replace(a9DedupOrig, a9DedupPatch);
  const a9EndOrig = 'is4k:typeof e.is4k==`boolean`?e.is4k:void 0})).filter(e=>n||e.category!==`video`||!!e.filesManagerOnly)';
  const a9EndPatch = 'is4k:typeof e.is4k==`boolean`?e.is4k:void 0})).filter(e=>n||e.category!==`video`||!!e.filesManagerOnly))';
  if (!html.includes(a9EndOrig)) throw new Error('Missing Step 78 A9() entries close hook');
  html = html.replace(a9EndOrig, a9EndPatch);

  // 78b. Deduplicate Android rescan path in $n
  const rescanAndOrig = 'o=n.length>0?[...e.entries,...n]:e.entries,s=n.map(e=>e.folderPath).filter(Boolean);h(o),';
  const rescanAndPatch = 'o=__nxDedupeByTitle(n.length>0?[...e.entries,...n]:e.entries),s=n.map(e=>e.folderPath).filter(Boolean);h(o),';
  if (!html.includes(rescanAndOrig)) throw new Error('Missing Step 78 Android $n rescan hook');
  html = html.replace(rescanAndOrig, rescanAndPatch);

  // 78c. Deduplicate PC native dir rescan path in $n
  const rescanPcOrig = '__d=__nonFs.length>0?[...__fe,...__nonFs]:__fe;h(__d),';
  const rescanPcPatch = '__d=__nxDedupeByTitle(__nonFs.length>0?[...__fe,...__nonFs]:__fe);h(__d),';
  if (!html.includes(rescanPcOrig)) throw new Error('Missing Step 78 PC $n rescan hook');
  html = html.replace(rescanPcOrig, rescanPcPatch);

  // 78d. Deduplicate DirectoryHandle rescan path in $n
  const rescanFsOrig = 'd=s.length>0?[...n,...s]:n,f=s.map(e=>e.folderPath).filter(Boolean);';
  const rescanFsPatch = 'd=__nxDedupeByTitle(s.length>0?[...n,...s]:n),f=s.map(e=>e.folderPath).filter(Boolean);';
  if (!html.includes(rescanFsOrig)) throw new Error('Missing Step 78 FS $n rescan hook');
  html = html.replace(rescanFsOrig, rescanFsPatch);

  // Step 79: Add explicit Ascending (↑ Asc) and Descending (↓ Desc) buttons on every sort option in ST and Videos sort menus
  const stMenuWidthOrig =
    '-50 mt-1.5 w-56 rounded-2xl border border-zinc-800 bg-[#141418]/98 p-1.5 shadow-2xl backdrop-blur-xl ${s===`right`?`right-0`:`left-0`}';
  const stMenuWidthPatch =
    '-50 mt-1.5 w-[290px] rounded-2xl border border-zinc-800 bg-[#141418] p-1.5 shadow-2xl ${s===`right`?`right-0`:`left-0`}';
  if (!html.includes(stMenuWidthOrig)) throw new Error('Missing Step 79 ST menu width hook');
  html = html.replace(stMenuWidthOrig, stMenuWidthPatch);

  const stRowOrig =
    'n.map(t=>{let n=yT[t],r=e.field===t,o=r?e.direction:A7[t],s=o===`asc`?n.ascText:n.descText;return(0,$.jsxs)(`button`,{type:`button`,role:`menuitemradio`,"aria-checked":r,onClick:()=>h(t),className:`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left text-xs font-medium transition-colors ${r?i?``:f.activeRow:`text-zinc-200 hover:bg-zinc-800/80`}`,style:r&&i?{backgroundColor:a||`rgba(255,255,255,0.12)`,color:i}:void 0,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-2.5`,children:[xT(t,o,`h-4 w-4 shrink-0 ${r?i?``:f.activeIcon:`text-zinc-400`}`),(0,$.jsx)(`span`,{children:n.label})]}),(0,$.jsxs)(`span`,{className:`flex items-center gap-1.5 font-mono text-[10px] text-zinc-400`,children:[(0,$.jsx)(`span`,{className:r&&!i?f.badge:``,style:r&&i?{color:i}:void 0,children:s}),r&&(0,$.jsx)(Te,{className:`h-3.5 w-3.5 ${i?``:f.activeIcon}`,style:i?{color:i}:void 0})]})]},t)})';
  const stRowPatch =
    'n.map(dKey=>{let n=yT[dKey],r=e.field===dKey,ascAct=r&&e.direction===`asc`,descAct=r&&e.direction===`desc`,curDir=r?e.direction:A7[dKey];return(0,$.jsxs)(`div`,{className:`flex min-h-[40px] w-full items-center justify-between gap-1.5 rounded-xl px-2 py-1 text-xs font-medium transition-colors ${r?`bg-zinc-800/60 text-white`:`text-zinc-200 hover:bg-zinc-800/50`}`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>h(dKey),className:`flex min-w-0 flex-1 items-center gap-2 text-left`,children:[xT(dKey,curDir,`h-4 w-4 shrink-0 ${r?i?``:f.activeIcon:`text-zinc-400`}`),(0,$.jsx)(`span`,{className:`truncate`,children:n.label})]}),(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,title:`Ascending: ${n.ascText}`,"aria-label":`${n.label} ascending`,"aria-pressed":ascAct,onClick:()=>{t({field:dKey,direction:`asc`}),l(!1)},className:`rounded-lg border px-1.5 py-1 font-mono text-[10px] font-semibold transition-colors ${ascAct?i?`border-white/30`:`border-white/25 ${f.activeRow}`:`border-zinc-700/80 bg-zinc-900/70 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100`}`,style:ascAct&&i?{backgroundColor:a||`rgba(255,255,255,0.16)`,color:i,borderColor:i}:void 0,children:`↑ Asc`}),(0,$.jsx)(`button`,{type:`button`,title:`Descending: ${n.descText}`,"aria-label":`${n.label} descending`,"aria-pressed":descAct,onClick:()=>{t({field:dKey,direction:`desc`}),l(!1)},className:`rounded-lg border px-1.5 py-1 font-mono text-[10px] font-semibold transition-colors ${descAct?i?`border-white/30`:`border-white/25 ${f.activeRow}`:`border-zinc-700/80 bg-zinc-900/70 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100`}`,style:descAct&&i?{backgroundColor:a||`rgba(255,255,255,0.16)`,color:i,borderColor:i}:void 0,children:`↓ Desc`})]})]},dKey)})';
  if (!html.includes(stRowOrig)) throw new Error('Missing Step 79 ST row hook');
  html = html.replace(stRowOrig, stRowPatch);

  const vmMenuOrig =
    'nxVidMenu===`sort`&&(0,$.jsxs)(`div`,{className:`steady-scroll absolute top-11 right-0 z-40 max-h-80 w-60 overflow-y-auto rounded-2xl border border-white/15 bg-[#121216]/95 p-1.5 shadow-2xl backdrop-blur-xl`,children:[(0,$.jsx)(`p`,{className:`px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400`,children:`Order Videos By`}),__vSorts.map(o=>{let act=nxVidSort.field===o.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{act?nxSaveVidSort({field:o.id,direction:nxVidSort.direction===`asc`?`desc`:`asc`}):nxSaveVidSort({field:o.id,direction:o.id===`alpha`||o.id===`folder`||o.id===`format`?`asc`:`desc`}),nxSetVidMenu(null)},className:`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${act?`font-semibold`:`text-zinc-200 hover:bg-white/10`}`,style:act?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:[(0,$.jsx)(`span`,{children:o.label}),(0,$.jsx)(`span`,{className:`font-mono text-[10px] opacity-80`,children:act?(nxVidSort.direction===`asc`?o.asc:o.desc):o.desc})]},o.id)})]})';
  const vmMenuPatch =
    'nxVidMenu===`sort`&&(0,$.jsxs)(`div`,{className:`steady-scroll absolute top-11 right-0 z-40 max-h-80 w-[290px] overflow-y-auto rounded-2xl border border-white/15 bg-[#121216] p-1.5 shadow-2xl`,children:[(0,$.jsx)(`p`,{className:`px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400`,children:`Order Videos By`}),__vSorts.map(o=>{let act=nxVidSort.field===o.id,ascAct=act&&nxVidSort.direction===`asc`,descAct=act&&nxVidSort.direction===`desc`;return(0,$.jsxs)(`div`,{className:`flex min-h-[38px] w-full items-center justify-between gap-1.5 rounded-xl px-2 py-1 text-xs transition-colors ${act?`bg-white/10 font-semibold text-white`:`text-zinc-200 hover:bg-white/5`}`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{act?nxSaveVidSort({field:o.id,direction:nxVidSort.direction===`asc`?`desc`:`asc`}):nxSaveVidSort({field:o.id,direction:o.id===`alpha`||o.id===`numeric`||o.id===`folder`||o.id===`format`?`asc`:`desc`}),nxSetVidMenu(null)},className:`min-w-0 flex-1 truncate text-left`,children:o.label}),(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,title:`Ascending: ${o.asc}`,"aria-label":`${o.label} ascending`,"aria-pressed":ascAct,onClick:()=>{nxSaveVidSort({field:o.id,direction:`asc`}),nxSetVidMenu(null)},className:`rounded-lg border px-1.5 py-1 font-mono text-[10px] font-semibold transition-colors ${ascAct?`border-white/30`:`border-white/15 bg-zinc-900 text-zinc-400 hover:bg-white/10 hover:text-white`}`,style:ascAct?{backgroundColor:X.accentSoftBg,color:X.accentLight,borderColor:X.accentLight}:void 0,children:`↑ Asc`}),(0,$.jsx)(`button`,{type:`button`,title:`Descending: ${o.desc}`,"aria-label":`${o.label} descending`,"aria-pressed":descAct,onClick:()=>{nxSaveVidSort({field:o.id,direction:`desc`}),nxSetVidMenu(null)},className:`rounded-lg border px-1.5 py-1 font-mono text-[10px] font-semibold transition-colors ${descAct?`border-white/30`:`border-white/15 bg-zinc-900 text-zinc-400 hover:bg-white/10 hover:text-white`}`,style:descAct?{backgroundColor:X.accentSoftBg,color:X.accentLight,borderColor:X.accentLight}:void 0,children:`↓ Desc`})]})]},o.id)})]})';
  if (!html.includes(vmMenuOrig)) throw new Error('Missing Step 79 Videos sort menu hook');
  html = html.replace(vmMenuOrig, vmMenuPatch);

  // Step 80: Show video watched percentage ("· 26%", "· 100%") and slim bottom progress bar across all video views
  // 80a. Refresh video cards live when a video closes/saves progress
  const vidFlushOrig = 'let flush=()=>nxSaveVidPos(!1),onVis=';
  const vidFlushPatch = 'let flush=()=>{nxSaveVidPos(!1);try{window.dispatchEvent(new CustomEvent(`nexus:video-progress`))}catch{}},onVis=';
  if (!html.includes(vidFlushOrig)) throw new Error('Missing Step 80 video flush hook');
  html = html.replace(vidFlushOrig, vidFlushPatch);

  const favTickOrig = 'window.addEventListener(`nexus:video-favs-updated`,fn),()=>window.removeEventListener(`nexus:video-favs-updated`,fn)';
  const favTickPatch = 'window.addEventListener(`nexus:video-favs-updated`,fn),window.addEventListener(`nexus:video-progress`,fn),()=>{window.removeEventListener(`nexus:video-favs-updated`,fn),window.removeEventListener(`nexus:video-progress`,fn)}';
  if (!html.includes(favTickOrig)) throw new Error('Missing Step 80 nexus:video-progress listener hook');
  html = html.replace(favTickOrig, favTickPatch);

  // 80b. Upgrade __getInfo to use getVideoWatchProgress (supports 1%-99% and 100% completed)
  const getInfoPctOrig = 'vr=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e.id,dur,`video:`+e.name+`:`+e.size))||0,pct=dur>1&&vr>=2?Math.min(99,Math.round(vr/dur*100)):0,';
  const getInfoPctPatch = '__wp=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getVideoWatchProgress)?window.__NEXUS_HUB__.getVideoWatchProgress(e.id,dur,`video:`+e.name+`:`+e.size):null,vr=__wp?(__wp.completed?0:__wp.positionSec):((window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e.id,dur,`video:`+e.name+`:`+e.size))||0),pct=__wp?__wp.percent:(dur>1&&vr>=2?Math.min(99,Math.max(1,Math.round(vr/dur*100))):0),';
  if (!html.includes(getInfoPctOrig)) throw new Error('Missing Step 80 __getInfo pct hook');
  html = html.replace(getInfoPctOrig, getInfoPctPatch);

  // 80c. Include watched % in sub string for list & compact views
  const subOrig = 'sub=[o,s,vr>=2?`Left ${n9(vr)}`:``].filter(Boolean).join(` | `)||`${ext} · ${sz}`';
  const subPatch = 'sub=[o,s,pct>0?`${pct}%`:``,vr>=2?`Left ${n9(vr)}`:``].filter(Boolean).join(` · `)||`${ext} · ${sz}`';
  if (!html.includes(subOrig)) throw new Error('Missing Step 80 sub string hook');
  html = html.replace(subOrig, subPatch);

  // 80d. Grid / Large-Grid: show "Folder/EXT · 26%" text + slim bottom progress bar at the bottom edge of the rounded card
  const gridCardClsOrig = 'className:`group flex flex-col overflow-hidden rounded-2xl border transition-colors ${Ca.pickMode?`select-none`:``}';
  const gridCardClsPatch = 'className:`group relative flex flex-col overflow-hidden rounded-2xl border transition-colors ${Ca.pickMode?`select-none`:``}';
  if (!html.includes(gridCardClsOrig)) throw new Error('Missing Step 80 grid card class hook');
  html = html.replace(gridCardClsOrig, gridCardClsPatch);

  const gridThumbBarOrig = 'pct>0&&(0,$.jsx)(`div`,{className:`absolute inset-x-0 bottom-0 h-1 bg-black/60`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${pct}%`,backgroundColor:X.accentLight}})})]}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5 px-2.5 py-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`min-w-0 flex-1 text-left focus:outline-none`,children:[(0,$.jsx)(`p`,{className:`truncate ${lg?`text-sm`:`text-xs`} font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-0.5 truncate font-mono text-[10px] text-zinc-400 tabular-nums`,children:vr>=2?`Left ${n9(vr)} · ${sz}`:`${ext} · ${sz}${lg&&fld!==`Internal Storage`?` · ${fld}`:``}`})]}),';
  const gridThumbBarPatch = ']}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5 px-2.5 py-2 ${pct>0?`pb-2.5`:``}`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`min-w-0 flex-1 text-left focus:outline-none`,children:[(0,$.jsx)(`p`,{className:`truncate ${lg?`text-sm`:`text-xs`} font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-0.5 truncate font-mono text-[10px] text-zinc-300 tabular-nums`,children:pct>0?`${fld!==`Internal Storage`?fld:ext} · ${pct}%${lg&&vr>=2?` · Left ${n9(vr)}`:``}`:`${ext} · ${sz}${lg&&fld!==`Internal Storage`?` · ${fld}`:``}`})]}),';
  if (!html.includes(gridThumbBarOrig)) throw new Error('Missing Step 80 grid thumb/sub hook');
  html = html.replace(gridThumbBarOrig, gridThumbBarPatch);

  const gridEndOrig = 'mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`})]})]},e.id)}if(mode===`compact`){';
  const gridEndPatch = 'mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`})]}),pct>0&&(0,$.jsx)(`div`,{"aria-label":`${pct}% watched`,className:`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/25`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${Math.max(2,pct)}%`,backgroundColor:pct>=100?`#4ade80`:`#ffffff`}})})]},e.id)}if(mode===`compact`){';
  if (!html.includes(gridEndOrig)) throw new Error('Missing Step 80 grid bottom bar hook');
  html = html.replace(gridEndOrig, gridEndPatch);

  // 80e. Compact view: inline % badge visible on mobile + slim bottom progress bar
  const compactClsOrig = 'if(mode===`compact`){return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[50px] w-full items-center gap-2 rounded-xl px-2.5 py-1 transition-colors';
  const compactClsPatch = 'if(mode===`compact`){return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row relative overflow-hidden flex min-h-[50px] w-full items-center gap-2 rounded-xl px-2.5 py-1 transition-colors';
  if (!html.includes(compactClsOrig)) throw new Error('Missing Step 80 compact row class hook');
  html = html.replace(compactClsOrig, compactClsPatch);

  const compactSubOrig = 'children:sub})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-8 shrink-0';
  const compactSubPatch = 'children:sub}),pct>0&&(0,$.jsx)(`span`,{className:`shrink-0 font-mono text-[11px] font-semibold tabular-nums ${pct>=100?`text-emerald-300`:`text-zinc-200`}`,children:`${pct}%`})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-8 shrink-0';
  if (!html.includes(compactSubOrig)) throw new Error('Missing Step 80 compact % badge hook');
  html = html.replace(compactSubOrig, compactSubPatch);

  const compactEndOrig = 'mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`})]},e.id)}if(mode===`detailed`){';
  const compactEndPatch = 'mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`}),pct>0&&(0,$.jsx)(`div`,{"aria-label":`${pct}% watched`,className:`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/25`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${Math.max(2,pct)}%`,backgroundColor:pct>=100?`#4ade80`:`#ffffff`}})})]},e.id)}if(mode===`detailed`){';
  if (!html.includes(compactEndOrig)) throw new Error('Missing Step 80 compact bottom bar hook');
  html = html.replace(compactEndOrig, compactEndPatch);

  // 80f. Detailed view: upgrade thumbnail progress bar + show crisp "% watched" pill
  const detBarOrig = 'pct>0&&(0,$.jsx)(`div`,{className:`absolute inset-x-0 bottom-0 h-1 bg-black/60`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${pct}%`,backgroundColor:X.accentLight}})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:';
  const detBarPatch = 'pct>0&&(0,$.jsx)(`div`,{"aria-label":`${pct}% watched`,className:`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/25`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${Math.max(2,pct)}%`,backgroundColor:pct>=100?`#4ade80`:`#ffffff`}})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:';
  if (!html.includes(detBarOrig)) throw new Error('Missing Step 80 detailed bar hook');
  html = html.replace(detBarOrig, detBarPatch);

  const detPillOrig = 'vr>=2&&(0,$.jsx)(`span`,{className:`rounded-md px-1.5 py-0.5 font-semibold`,style:{backgroundColor:X.accentSoftBg,color:X.accentLight},children:`Left ${n9(vr)}`}),';
  const detPillPatch = 'pct>0&&(0,$.jsx)(`span`,{className:`rounded-md border px-1.5 py-0.5 font-semibold tabular-nums ${pct>=100?`border-emerald-400/40 bg-emerald-500/15 text-emerald-300`:`border-white/20 bg-white/10 text-white`}`,children:pct>=100?`100% · Watched`:`${pct}%`}),vr>=2&&(0,$.jsx)(`span`,{className:`rounded-md px-1.5 py-0.5 font-semibold`,style:{backgroundColor:X.accentSoftBg,color:X.accentLight},children:`Left ${n9(vr)}`}),';
  if (!html.includes(detPillOrig)) throw new Error('Missing Step 80 detailed pct pill hook');
  html = html.replace(detPillOrig, detPillPatch);

  // 80g. List & grouped views (Folders / Resolution / Format): add thumbnail bottom progress bar (sub already shows "· XX%")
  const listThumbOrig = 'return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[76px] w-full items-center gap-2.5 rounded-2xl px-3 py-2 transition-colors ${rn?`border border-white/10 bg-zinc-950/50`:``} ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!1),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-4 text-left focus:outline-none`,children:[(0,$.jsx)(`div`,{className:`flex h-[64px] w-[114px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/90`,style:{color:X.accentLight},children:r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-5 w-5`})}),';
  const listThumbPatch = 'return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[76px] w-full items-center gap-2.5 rounded-2xl px-3 py-2 transition-colors ${rn?`border border-white/10 bg-zinc-950/50`:``} ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!1),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-4 text-left focus:outline-none`,children:[(0,$.jsxs)(`div`,{className:`relative flex h-[64px] w-[114px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/90`,style:{color:X.accentLight},children:[r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-5 w-5`}),pct>0&&(0,$.jsx)(`div`,{"aria-label":`${pct}% watched`,className:`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/25`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${Math.max(2,pct)}%`,backgroundColor:pct>=100?`#4ade80`:`#ffffff`}})})]}),';
  if (!html.includes(listThumbOrig)) throw new Error('Missing Step 80 list thumbnail progress bar hook');
  html = html.replace(listThumbOrig, listThumbPatch);

  // 80h. Main Folders tab (qi-6) directVideos: show "· XX%" + slim bottom progress bar
  const qi6VidOrig = '$i.directVideos.map(v=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>ri(v),className:`flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2 text-left transition-colors hover:bg-white/10`,children:[(0,$.jsx)(Ve,{className:`h-4 w-4 shrink-0 text-blue-300`}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm font-medium text-zinc-100`,children:v.name.replace(/\\.[^.]+$/,``)}),(0,$.jsx)(`p`,{className:`truncate font-mono text-[11px] text-zinc-400 tabular-nums`,children:`${(v.extension||``).toUpperCase()} · ${t9(v.size||0)}`})]})]},v.id))';
  const qi6VidPatch = '$i.directVideos.map(v=>{let __vm=n[v.id],__vd=(__vm&&__vm.duration>0?__vm.duration:0)||v.durationSec||0,__wp=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getVideoWatchProgress)?window.__NEXUS_HUB__.getVideoWatchProgress(v.id,__vd,`video:`+v.name+`:`+v.size):null,__vp=__wp?__wp.percent:0;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>ri(v),className:`relative overflow-hidden flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-white/10 bg-zinc-950/70 px-3 py-2 text-left transition-colors hover:bg-white/10 ${__vp>0?`pb-2.5`:``}`,children:[(0,$.jsx)(Ve,{className:`h-4 w-4 shrink-0 text-blue-300`}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm font-medium text-zinc-100`,children:v.name.replace(/\\.[^.]+$/,``)}),(0,$.jsx)(`p`,{className:`truncate font-mono text-[11px] text-zinc-400 tabular-nums`,children:`${(v.extension||``).toUpperCase()} · ${t9(v.size||0)}${__vp>0?` · ${__vp}%`:``}`})]}),__vp>0&&(0,$.jsx)(`div`,{"aria-label":`${__vp}% watched`,className:`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/25`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${Math.max(2,__vp)}%`,backgroundColor:__vp>=100?`#4ade80`:`#ffffff`}})})]},v.id)})';
  if (!html.includes(qi6VidOrig)) throw new Error('Missing Step 80 qi-6 directVideos progress hook');
  html = html.replace(qi6VidOrig, qi6VidPatch);

  // Step 81: Add Live Captions (CC) controls to the video player
  // 81a. Track live captions active state inside video player, expose internal WebAudio tap, & clean up on unmount
  const liveCcStateOrig = '[Ft,It]=(0,L.useState)(()=>({w:typeof window<`u`?window.innerWidth:1280,h:typeof window<`u`?window.innerHeight:720}));';
  const liveCcStatePatch =
    '[Ft,It]=(0,L.useState)(()=>({w:typeof window<`u`?window.innerWidth:1280,h:typeof window<`u`?window.innerHeight:720})),[nxLiveCcOn,nxSetLiveCcOn]=(0,L.useState)(()=>!!(typeof window<`u`&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isLiveCaptionsActive&&window.__NEXUS_HUB__.isLiveCaptionsActive()));' +
    '(0,L.useEffect)(()=>{window.__NX_VIDEO_AUDIO_TAP__={getTap:ensure=>{if(m.current&&h.current){try{m.current.state===`suspended`&&m.current.resume().catch(()=>{})}catch{}return{ctx:m.current,node:h.current,swAudio:Boolean(et.current),video:l.current}}if(ensure&&on.current){try{on.current()}catch{}try{m.current&&m.current.state===`suspended`&&m.current.resume().catch(()=>{})}catch{}}return{ctx:m.current,node:h.current,swAudio:Boolean(et.current),video:l.current}}};let onLc=ev=>{try{nxSetLiveCcOn(!!(ev&&ev.detail?ev.detail.active:(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isLiveCaptionsActive&&window.__NEXUS_HUB__.isLiveCaptionsActive())))}catch{}};window.addEventListener(`nexus:live-captions-state`,onLc);return()=>{try{window.__NX_VIDEO_AUDIO_TAP__=null}catch{}window.removeEventListener(`nexus:live-captions-state`,onLc);try{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.closeLiveCaptionsPanel&&window.__NEXUS_HUB__.closeLiveCaptionsPanel();window.__NEXUS_HUB__&&window.__NEXUS_HUB__.stopLiveCaptions&&window.__NEXUS_HUB__.stopLiveCaptions(!0)}catch{}}},[]);';
  if (!html.includes(liveCcStateOrig)) throw new Error('Missing Step 81 Live CC state hook');
  html = html.replace(liveCcStateOrig, liveCcStatePatch);

  // 81b. Add always-visible "Live CC" pill right before the collapsible tools in the video player quick row
  const beforeUeOrig = '(0,$.jsx)(jt,{className:`h-4.5 w-4.5`})]}),ue&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`)';
  const beforeUePatch =
    '(0,$.jsx)(jt,{className:`h-4.5 w-4.5`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let h=window.__NEXUS_HUB__;h&&h.toggleLiveCaptions&&h.toggleLiveCaptions({getVideoElement:()=>l.current,getVideoTitle:()=>(e&&e.name)||`video`,onToast:Lt})},onContextMenu:ev=>{ev.preventDefault();let h=window.__NEXUS_HUB__;h&&h.openLiveCaptionsPanel&&h.openLiveCaptionsPanel({getVideoElement:()=>l.current,getVideoTitle:()=>(e&&e.name)||`video`,onToast:Lt})},"aria-pressed":nxLiveCcOn,"aria-label":nxLiveCcOn?`Stop Live Captions`:`Start Live Captions`,title:`Live Captions (Internal Video Audio · Headphones OK, No Mic) — tap to toggle, hold/right-click for options`,className:`flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${nxLiveCcOn?`border-sky-400/60 bg-sky-500/30 text-sky-100`:`border-white/15 bg-black/75 text-white hover:bg-white/20`}`,children:[(0,$.jsx)(`span`,{className:`h-2 w-2 rounded-full ${nxLiveCcOn?`bg-sky-300`:`bg-zinc-400`}`}),(0,$.jsx)(`span`,{children:nxLiveCcOn?`Live CC On`:`Live CC`})]}),' +
    'ue&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>at(`subtitles`)';
  if (!html.includes(beforeUeOrig)) throw new Error('Missing Step 81 Live CC quick button hook');
  html = html.replace(beforeUeOrig, beforeUePatch);

  // 81c. Mount Live Captions control card right at the top of the Subtitles modal
  const subHeadOrig = 'children:`Subtitles`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>at(null),"aria-label":`Close subtitles`,className:`flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-5 w-5`})})]}),';
  const subHeadPatch =
    subHeadOrig +
    '(0,$.jsx)(`div`,{className:`mt-3`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountLiveCaptionsModalSection&&window.__NEXUS_HUB__.mountLiveCaptionsModalSection(el,{getVideoElement:()=>l.current,getVideoTitle:()=>(e&&e.name)||`video`,onToast:Lt})}}),';
  if (!html.includes(subHeadOrig)) throw new Error('Missing Step 81 Subtitles modal Live CC hook');
  html = html.replace(subHeadOrig, subHeadPatch);

  // Step 82: Voice & microphone permission row intentionally removed (no microphone permission requested)

  // Step 83: Full .ogg/.oga audio recognition, playback fallback (FFmpeg when native audio/ogg unsupported), and visible format badge (OGG, MP3, FLAC, etc.) in Song Player
  // 83a. Include application/ogg & application/x-ogg in accept list (q7) and e9() category helper
  const q7Orig = 'q7=`audio/*,`+Array.from(K7).map(e=>`.${e}`).join(`,`)';
  const q7Patch = 'q7=`audio/*,application/ogg,application/x-ogg,`+Array.from(K7).map(e=>`.${e}`).join(`,`)';
  if (!html.includes(q7Orig)) throw new Error('Missing Step 83 q7 hook');
  html = html.replace(q7Orig, q7Patch);

  const oggE9Orig =
    'function e9(e,t=``){let n=$7(e);return K7.has(n)||t.startsWith(`audio/`)?`audio`:J7.has(n)||t===`application/pdf`?`pdf`:Y7.has(n)||t.startsWith(`image/`)?`image`:X7.has(n)||t.startsWith(`video/`)?`video`:`other`}';
  const oggE9Patch =
    'function __nxAudioFmtLabel(e){if(!e)return``;let ext=String(e.extension||$7(e.name)||``).trim().toUpperCase().replace(/^\\./,``).replace(/^OGA$/,`OGG`);if(!ext&&/ogg/i.test(String(e.mimeType||``)))ext=`OGG`;return ext}' +
    'function e9(e,t=``){let n=$7(e),m=String(t||``).toLowerCase();return X7.has(n)||m.startsWith(`video/`)?`video`:K7.has(n)||m.startsWith(`audio/`)||m===`application/ogg`||m===`application/x-ogg`?`audio`:J7.has(n)||m===`application/pdf`?`pdf`:Y7.has(n)||m.startsWith(`image/`)?`image`:`other`}';
  if (!html.includes(oggE9Orig)) throw new Error('Missing Step 83 e9() hook');
  html = html.replace(oggE9Orig, oggE9Patch);

  // 83b. Auto-route .ogg/.oga to FFmpeg decoder (uC) when browser/WebView cannot play audio/ogg natively, and fallback to FFmpeg pr() if Android native MediaPlayer errors
  const ucOrig = 'function uC(e){return sC.has($7(e.name))}';
  const ucPatch =
    'let __nxOggCanPlay=null;function __nxCanPlayOgg(){if(__nxOggCanPlay!==null)return __nxOggCanPlay;try{let a=document.createElement(`audio`);__nxOggCanPlay=!!(a&&typeof a.canPlayType==`function`&&(a.canPlayType(`audio/ogg; codecs="vorbis"`)||a.canPlayType(`audio/ogg`)||a.canPlayType(`application/ogg`)))}catch{__nxOggCanPlay=!1}return __nxOggCanPlay}' +
    'function uC(e){let ext=$7(e.name);if(sC.has(ext))return!0;if((ext===`ogg`||ext===`oga`)&&!__nxCanPlayOgg())return!0;return!1}';
  if (!html.includes(ucOrig)) throw new Error('Missing Step 83 uC() hook');
  html = html.replace(ucOrig, ucPatch);

  const nativeErrOrig = '__st.error&&__st.trackId&&(__nhBg.setNativeAudioActive(!1),Sr.current(__st.trackId))';
  const nativeErrPatch = '__st.error&&__st.trackId&&(__nhBg.setNativeAudioActive(!1),!R.current.has(__st.trackId)?pr(__st.trackId):Sr.current(__st.trackId))';
  if (!html.includes(nativeErrOrig)) throw new Error('Missing Step 83 native audio error fallback hook');
  html = html.replace(nativeErrOrig, nativeErrPatch);

  // 83c. Show song audio format badge (OGG, MP3, FLAC, M4A, WAV, OPUS, etc.) on every SongRow
  const songRowStartOrig = 'let T=g&&t.lastPlayedAt>0?TE(t.lastPlayedAt):``;return(0,$.jsxs)(`div`,{"data-pick-id":e.id';
  const songRowStartPatch = 'let T=g&&t.lastPlayedAt>0?TE(t.lastPlayedAt):``,nxFmt=__nxAudioFmtLabel(e);return(0,$.jsxs)(`div`,{"data-pick-id":e.id';
  if (!html.includes(songRowStartOrig)) throw new Error('Missing Step 83 SongRow start hook');
  html = html.replace(songRowStartOrig, songRowStartPatch);

  const songRowTitleOrig =
    'children:t.title}),!!t.isAudiobook&&(0,$.jsx)(`span`,{className:`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider`,style:{borderColor:u,backgroundColor:d,color:s},children:`Audiobook`})]})';
  const songRowTitlePatch =
    'children:t.title}),!!t.isAudiobook&&(0,$.jsx)(`span`,{className:`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider`,style:{borderColor:u,backgroundColor:d,color:s},children:`Audiobook`}),nxFmt&&nxFmt.length<=6&&(0,$.jsx)(`span`,{className:`shrink-0 rounded border px-1 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider ${nxFmt===`OGG`?`border-emerald-400/45 bg-emerald-500/15 text-emerald-300`:`border-white/15 bg-white/5 text-zinc-300/85`}`,children:nxFmt})]})';
  if (!html.includes(songRowTitleOrig)) throw new Error('Missing Step 83 SongRow format badge hook');
  html = html.replace(songRowTitleOrig, songRowTitlePatch);

  // 83d. Show audio format (OGG, etc.) in Search index and Now Playing views (Mini-players, Card, Desktop Studio, Fullscreen)
  const srchIdxOrig = '+(t.folderPath||``)+` `+(t.name||``)).toLowerCase()';
  const srchIdxPatch = '+(t.folderPath||``)+` `+(t.name||``)+` `+__nxAudioFmtLabel(t)).toLowerCase()';
  if (!html.includes(srchIdxOrig)) throw new Error('Missing Step 83 nxSearchIdx format hook');
  html = html.replace(srchIdxOrig, srchIdxPatch);

  const mini1Orig = 'children:oa.artist})]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>pe(aa.id),"aria-label":oa.isFavorite?`Remove favorite`:`Favorite`';
  const mini1Patch = 'children:[oa.artist,__nxAudioFmtLabel(aa)].filter(Boolean).join(` · `)})]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>pe(aa.id),"aria-label":oa.isFavorite?`Remove favorite`:`Favorite`';
  if (!html.includes(mini1Orig)) throw new Error('Missing Step 83 mini-player 1 format hook');
  html = html.replace(mini1Orig, mini1Patch);

  const mini2Orig = 'children:oa.artist})]})]}),(0,$.jsxs)(`div`,{"data-mini-no-drag":`true`';
  const mini2Patch = 'children:[oa.artist,__nxAudioFmtLabel(aa)].filter(Boolean).join(` · `)})]})]}),(0,$.jsxs)(`div`,{"data-mini-no-drag":`true`';
  if (!html.includes(mini2Orig)) throw new Error('Missing Step 83 mini-player 2 format hook');
  html = html.replace(mini2Orig, mini2Patch);

  const npStudioOrig = 'children:[oa.artist===`<unknown>`?`Unknown Artist`:oa.artist,oa.album,oa.year?String(oa.year):``].filter(Boolean).join(` · `)})';
  const npStudioPatch = 'children:[oa.artist===`<unknown>`?`Unknown Artist`:oa.artist,oa.album,oa.year?String(oa.year):``,__nxAudioFmtLabel(aa)].filter(Boolean).join(` · `)})';
  if (!html.includes(npStudioOrig)) throw new Error('Missing Step 83 Studio NowPlaying format hook');
  html = html.replace(npStudioOrig, npStudioPatch);

  const npCardOrig = 'children:oa.artist})]})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`';
  const npCardPatch = 'children:[oa.artist,__nxAudioFmtLabel(aa)].filter(Boolean).join(` · `)})]})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`';
  if (!html.includes(npCardOrig)) throw new Error('Missing Step 83 Card NowPlaying format hook');
  html = html.replace(npCardOrig, npCardPatch);

  const npFsOrig = 'children:oa.artist||`<unknown>`}),e&&(0,$.jsx)(`p`,{className:`nexus-hud-np-c3';
  const npFsPatch = 'children:[oa.artist||`<unknown>`,__nxAudioFmtLabel(aa)].filter(Boolean).join(` · `)}),e&&(0,$.jsx)(`p`,{className:`nexus-hud-np-c3';
  if (!html.includes(npFsOrig)) throw new Error('Missing Step 83 Fullscreen NowPlaying format hook');
  html = html.replace(npFsOrig, npFsPatch);

  // Step 84: Make Audiobooks tab match the Songs tab layout (same flat SongRow list, compact toolbar, folder sort & search filter)
  const abViOrig =
    'Vi=(0,L.useMemo)(()=>V7(e.filter(e=>!!Y(e).isAudiobook),Fn,{getLabel:e=>Y(e).title,getDateAdded:e=>Y(e).addedAt||e.lastModified,getYear:e=>L7(e,Y(e)).year,getSize:e=>e.size,getPlays:e=>Y(e).playCount,getFileName:e=>e.name}),[e,s,Fn])';
  const abViPatch =
    'Vi=(0,L.useMemo)(()=>{let list=e.filter(e=>!!Y(e).isAudiobook);if(Pn.trim()){let q=Pn.toLowerCase();list=list.filter(t=>{let m=Y(t);return m.title.toLowerCase().includes(q)||m.artist.toLowerCase().includes(q)||m.album.toLowerCase().includes(q)||(m.genre||``).toLowerCase().includes(q)||t.name.toLowerCase().includes(q)})}return V7(list,Fn,{getLabel:e=>Y(e).title,getDateAdded:e=>Y(e).addedAt||e.lastModified,getYear:e=>L7(e,Y(e)).year,getSize:e=>e.size,getPlays:e=>Y(e).playCount,getFolderPath:e=>e.folderPath,getFileName:e=>e.name})},[e,s,Fn,Pn])';
  if (!html.includes(abViOrig)) throw new Error('Missing Step 84 Audiobooks Vi memo hook');
  html = html.replace(abViOrig, abViPatch);

  const abSlideStart =
    'Math.abs(qi-2)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsxs)(`div`,{className:`sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3 ${v?`bg-black/80`:`bg-[#0b0b0e]/95`}`,children:';
  const abSlideEnd =
    '},`book-${e.id}`)})})]})]})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-3)<=1';
  const abStartIdx = html.indexOf(abSlideStart);
  const abEndIdx = abStartIdx !== -1 ? html.indexOf(abSlideEnd, abStartIdx) : -1;
  if (abStartIdx === -1 || abEndIdx === -1) throw new Error('Missing Step 84 Audiobooks slide bounds');

  const abSlideReplacement =
    'Math.abs(qi-2)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[' +
      '(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2`,children:[' +
        '(0,$.jsxs)(`span`,{className:`truncate font-mono text-[11px] text-zinc-400 tabular-nums`,children:[Vi.length,` `,Vi.length===1?`audiobook`:`audiobooks`]}),' +
        '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1.5`,children:[' +
          'R&&ae&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{jr(``),kr(!0)},title:`Background Ambience Song Mixer`,className:`flex min-h-[34px] max-w-[130px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${R.enabled&&R.trackId?`border-sky-400/50 bg-sky-500/15 text-sky-200`:`border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/10`}`,children:[(0,$.jsx)(_t,{className:`h-3 w-3 shrink-0`}),(0,$.jsx)(`span`,{className:`truncate`,children:R.enabled&&R.trackId&&Li[R.trackId]?Y(Li[R.trackId]).title:`Ambience`})]}),' +
          '(0,$.jsxs)(`button`,{type:`button`,onClick:ga,title:`Default Audiobook Playback Speed`,className:`flex min-h-[34px] items-center rounded-lg border border-white/10 bg-white/[0.04] px-2.5 font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 hover:bg-white/10`,style:{color:X.accentLight},children:[j,`×`]}),' +
          'Ri.length>0&&P&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Tr(``),Dr({}),Cr(!0)},title:`Add Audiobooks from Songs`,className:`flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-zinc-200 whitespace-nowrap shrink-0 hover:bg-white/10`,children:[(0,$.jsx)(Et,{className:`h-3 w-3 shrink-0`,style:{color:X.accentLight}}),(0,$.jsx)(`span`,{children:`From Songs`})]}),' +
          '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=ai.current)==null?void 0:e.click()},className:`flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold whitespace-nowrap shrink-0 hover:opacity-95`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3 w-3 shrink-0`}),(0,$.jsx)(`span`,{children:`Upload`})]})' +
        ']})' +
      ']}),' +
      'Vi.length===0?(0,$.jsxs)(`div`,{className:`px-6 py-16 text-center`,children:[' +
        '(0,$.jsx)(ge,{className:`mx-auto h-10 w-10 text-zinc-600`}),' +
        '(0,$.jsx)(`p`,{className:`mt-3 text-sm text-zinc-300`,children:Pn.trim()?`No audiobooks match your search.`:`No audiobooks loaded yet.`}),' +
        '(0,$.jsx)(`p`,{className:`mx-auto mt-1 max-w-sm text-xs text-zinc-500`,children:`Upload an audiobook or move tracks here from Songs — they stay hidden from the Songs list.`}),' +
        '!Pn.trim()&&(0,$.jsxs)(`div`,{className:`mt-4 flex flex-wrap items-center justify-center gap-2`,children:[' +
          'Ri.length>0&&P&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Tr(``),Dr({}),Cr(!0)},className:`rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:`Pick from Songs`}),' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{var e;return(e=ai.current)==null?void 0:e.click()},className:`rounded-xl px-4 py-2 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:`Upload Audiobook`})' +
        ']})' +
      ']}):(0,$.jsx)(`div`,{className:`divide-y divide-white/[0.06]`,children:Vi.map(e=>mo(e,Hi))})' +
    ']})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-3)<=1';

  html = html.slice(0, abStartIdx) + abSlideReplacement + html.slice(abEndIdx + abSlideEnd.length);

  // Step 85: Exact-timing online lyrics search (LRCLIB duration-matched synced LRC + Versions picker + -0.5s/+0.5s/Sync Tap)
  const lyricsHelperCode = `
function __nxCleanLyricToken(s){
  return String(s||'')
    .replace(/\\.(mp3|m4a|m4b|wav|flac|fla|ogg|oga|opus|aac|wma|webm|alac|aiff|ape)$/i,'')
    .replace(/[_|]+/g,' ')
    .replace(/^\\s*\\d{1,3}\\s*[-.\\)]\\s*/,'')
    .replace(/\\((?:official\\s*(?:audio|video|lyric|music\\s*video|visualizer)|lyrics?|audio|video|hd|hq|4k|explicit|clean|remaster(?:ed)?(?:\\s+\\d{4})?|radio\\s*edit|slowed(?:\\s*\\+?\\s*reverb)?|sped\\s*up|nightcore|feat\\.?[^)]*|ft\\.?[^)]*)\\)/gi,' ')
    .replace(/\\[(?:official\\s*(?:audio|video|lyric|music\\s*video|visualizer)|lyrics?|audio|video|hd|hq|4k|explicit|clean|remaster(?:ed)?(?:\\s+\\d{4})?|radio\\s*edit|slowed(?:\\s*\\+?\\s*reverb)?|sped\\s*up|nightcore|feat\\.?[^\\]]*|ft\\.?[^\\]]*)\\]/gi,' ')
    .replace(/\\b(?:feat|ft)\\.?\\s+[^-–—\\/\\(\\)\\[\\]]+/gi,' ')
    .replace(/\\s+/g,' ')
    .trim();
}
function __nxIsUnknownArtist(s){
  let v=String(s||'').trim().toLowerCase();
  return !v||v==='<unknown>'||v==='unknown'||v==='unknown artist'||v==='various artists';
}
function __nxFmtMmSs(sec){
  let s=Math.max(0,Math.round(Number(sec)||0));
  let m=Math.floor(s/60),r=s%60;
  return m+':'+String(r).padStart(2,'0');
}
function __nxFmtDiff(d){
  if(d===null||d===undefined||isNaN(d))return '';
  let ad=Math.abs(d);
  if(ad<=2)return 'Exact';
  return (d>0?'+':'-')+ad+'s';
}
function __nxFmtLrcStamp(sec){
  let clamped=Math.max(0,Number(sec)||0);
  let totalCs=Math.round(clamped*100);
  let cs=totalCs%100;
  let totalSec=Math.floor(totalCs/100);
  let s=totalSec%60;
  let m=Math.floor(totalSec/60);
  return '['+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')+'.'+String(cs).padStart(2,'0')+']';
}
function __nxShiftLrcText(text,deltaSec){
  let raw=String(text||'').replace(/\\r\\n/g,'\\n').replace(/\\r/g,'\\n');
  let lines=raw.split('\\n');
  let existingOffsetSec=0;
  let out=[];
  let reOffset=/^\\[offset:\\s*([+-]?\\d+)\\s*\\]$/i;
  let reStamp=/\\[(\\d{1,3}):(\\d{2})(?:[.:](\\d{1,3}))?\\]/g;
  for(let i=0;i<lines.length;i++){
    let ln=lines[i];
    let mo=ln.trim().match(reOffset);
    if(mo){existingOffsetSec=(parseInt(mo[1],10)||0)/1000;continue;}
    let shifted=false;
    let nextLn=ln.replace(reStamp,(_m,mm,ss,frac)=>{
      shifted=true;
      let f=frac||'';
      let fs=f.length===3?parseInt(f,10)/1000:f.length===2?parseInt(f,10)/100:f.length===1?parseInt(f,10)/10:0;
      let sec=(parseInt(mm,10)||0)*60+(parseInt(ss,10)||0)+fs+existingOffsetSec+(Number(deltaSec)||0);
      return __nxFmtLrcStamp(sec);
    });
    out.push(shifted?nextLn:ln);
  }
  return out.join('\\n').trim();
}
function __nxLyricWordSet(text){
  let cleaned=String(text||'')
    .replace(/\\[[^\\]]*\\]/g,' ')
    .toLowerCase()
    .replace(/[^a-z0-9\\s]/g,' ');
  let words=cleaned.split(/\\s+/).filter(w=>w.length>=3);
  return new Set(words.slice(0,120));
}
function __nxGetLiveDurSec(entry,meta,activeId,activeDur){
  if(entry&&activeId&&entry.id===activeId&&Number(activeDur)>0)return Math.round(Number(activeDur));
  if(meta&&Number(meta.duration)>0)return Math.round(Number(meta.duration));
  try{
    if(entry&&activeId&&entry.id===activeId&&typeof document!='undefined'){
      let aud=document.querySelector('audio');
      if(aud&&isFinite(aud.duration)&&aud.duration>1)return Math.round(aud.duration);
    }
  }catch{}
  return 0;
}
function __nxFetchJsonTimeout(url,ms){
  let ctrl=typeof AbortController!='undefined'?new AbortController():null;
  let tid=ctrl?setTimeout(()=>{try{ctrl.abort()}catch{}},ms||9000):0;
  return fetch(url,{method:'GET',headers:{Accept:'application/json'},signal:ctrl?ctrl.signal:undefined}).then(r=>{
    if(tid)clearTimeout(tid);
    if(!r.ok)return null;
    return r.json().catch(()=>null);
  }).catch(()=>{if(tid)clearTimeout(tid);return null});
}
function __nxScoreLrc(item,wantTitle,wantArtist,wantDur,wantWords){
  if(!item)return -999;
  let synced=(item.syncedLyrics||'').trim();
  let plain=(item.plainLyrics||'').trim();
  if(!synced&&!plain)return -999;
  if(item.instrumental&&!synced&&!plain)return -999;
  let sc=synced?140:20;
  let t1=String(item.trackName||'').toLowerCase().trim();
  let a1=String(item.artistName||'').toLowerCase().trim();
  let wt=String(wantTitle||'').toLowerCase().trim();
  let wa=String(wantArtist||'').toLowerCase().trim();
  if(wt){
    if(t1===wt)sc+=55;
    else if(t1.includes(wt)||wt.includes(t1))sc+=30;
    else{
      let words=wt.split(/\\s+/).filter(w=>w.length>2);
      let hit=words.filter(w=>t1.includes(w)).length;
      if(words.length)sc+=Math.round((hit/words.length)*25);
    }
  }
  if(wa&&!__nxIsUnknownArtist(wa)){
    if(a1===wa)sc+=45;
    else if(a1.includes(wa)||wa.includes(a1))sc+=25;
  }
  if(wantDur>0&&item.duration>0){
    let d=Math.abs(Math.round(item.duration)-wantDur);
    if(d<=1)sc+=120;
    else if(d<=3)sc+=95;
    else if(d<=6)sc+=65;
    else if(d<=12)sc+=25;
    else if(d<=20)sc-=20;
    else if(d<=40)sc-=60;
    else sc-=120;
  }
  if(wantWords&&wantWords.size>=6){
    let candWords=__nxLyricWordSet(synced||plain);
    let hits=0;
    wantWords.forEach(w=>{if(candWords.has(w))hits++;});
    sc+=Math.round((hits/wantWords.size)*90);
  }
  return sc;
}
function __nxBuildLyricCandidates(entry,meta,customQuery){
  let cands=[];
  let seen=new Set();
  let add=(artist,title,q)=>{
    artist=String(artist||'').trim();
    title=String(title||'').trim();
    q=String(q||((artist?artist+' ':'')+title)).replace(/\\s+/g,' ').trim();
    if(!q)return;
    let key=artist.toLowerCase()+'||'+title.toLowerCase()+'||'+q.toLowerCase();
    if(seen.has(key))return;
    seen.add(key);
    cands.push({artist,title,q});
  };
  let cq=String(customQuery||'').trim();
  if(cq){
    let parts=cq.split(/\\s+[-–—]\\s+/);
    if(parts.length>=2){
      add(parts[0],parts.slice(1).join(' - '),cq);
      add('',parts.slice(1).join(' - '),parts.slice(1).join(' - '));
    }
    add('','',cq);
    return cands;
  }
  let rawTitle=(meta&&meta.title)||((entry&&entry.name)||'');
  let rawArtist=(meta&&meta.artist)||'';
  let cleanArtist=__nxIsUnknownArtist(rawArtist)?'':__nxCleanLyricToken(rawArtist);
  let cleanTitle=__nxCleanLyricToken(rawTitle);
  let rawSplit=String(rawTitle||'').replace(/\\.(mp3|m4a|m4b|wav|flac|fla|ogg|oga|opus|aac|wma|webm|alac|aiff|ape)$/i,'');
  if(!cleanArtist&&/\\s*[-–—]\\s*/.test(rawSplit)){
    let sp=rawSplit.split(/\\s*[-–—]\\s*/);
    let left=__nxCleanLyricToken(sp[0]);
    let right=__nxCleanLyricToken(sp.slice(1).join(' - '));
    if(left&&right){cleanArtist=left;cleanTitle=right;}
  }
  if(cleanArtist&&cleanTitle)add(cleanArtist,cleanTitle,cleanArtist+' '+cleanTitle);
  if(cleanTitle)add('',cleanTitle,cleanTitle);
  let multiSource=String(rawTitle||'').replace(/\\.(mp3|m4a|m4b|wav|flac|fla|ogg|oga|opus|aac|wma|webm|alac|aiff|ape)$/i,'');
  if(multiSource.includes(' - '))multiSource=multiSource.split(' - ').slice(1).join(' - ');
  if(/[_\\/]/.test(multiSource)){
    let subParts=multiSource.split(/\\s*(?:\\/|_|\\|)\\s*/).map(__nxCleanLyricToken).filter(x=>x.length>=2);
    for(let i=0;i<subParts.length;i++){
      if(cleanArtist)add(cleanArtist,subParts[i],cleanArtist+' '+subParts[i]);
      add('',subParts[i],subParts[i]);
    }
  }
  if(entry&&entry.name){
    let fn=__nxCleanLyricToken(entry.name);
    if(fn&&fn.toLowerCase()!==cleanTitle.toLowerCase())add('',fn,fn);
  }
  return cands;
}
async function __nxSearchLyricsOnline(entry,meta,customQuery,liveDur,existingLyrics){
  if(typeof navigator!='undefined'&&navigator.onLine===false){
    throw new Error('You appear to be offline. Connect to the internet to search lyrics.');
  }
  let cands=__nxBuildLyricCandidates(entry,meta,customQuery);
  if(!cands.length)throw new Error('Enter a song title or artist to search.');
  let dur=(Number(liveDur)>0)?Math.round(Number(liveDur)):((meta&&Number(meta.duration)>0)?Math.round(Number(meta.duration)):0);
  let album=(meta&&meta.album)||'';
  let wantWords=existingLyrics?__nxLyricWordSet(existingLyrics):null;
  let wantA=cands[0].artist||'';
  let wantT=cands[0].title||cands[0].q;
  let pool=[];
  let seenIds=new Set();
  let pushItem=(item)=>{
    if(!item)return;
    let s=(item.syncedLyrics||'').trim();
    let p=(item.plainLyrics||'').trim();
    if(!s&&!p)return;
    let firstSig=s?s.slice(0,80):p.slice(0,80);
    let key=String(item.id||'')+'|'+String(item.artistName||'').toLowerCase()+'|'+String(item.trackName||'').toLowerCase()+'|'+Math.round(Number(item.duration)||0)+'|'+firstSig;
    if(seenIds.has(key))return;
    seenIds.add(key);
    pool.push(item);
  };
  let exactPerfect=!1;
  for(let i=0;i<Math.min(cands.length,3);i++){
    let c=cands[i];
    if(c.artist&&c.title){
      let p=new URLSearchParams({track_name:c.title,artist_name:c.artist});
      if(dur>0)p.set('duration',String(dur));
      if(album)p.set('album_name',album);
      let exact=await __nxFetchJsonTimeout('https://lrclib.net/api/get?'+p.toString(),9000);
      if(exact){
        pushItem(exact);
        let dOk=dur>0&&exact.duration>0&&Math.abs(Math.round(exact.duration)-dur)<=2;
        if((exact.syncedLyrics||'').trim()&&dOk)exactPerfect=!0;
      }
      if(!exactPerfect){
        let ps=new URLSearchParams({track_name:c.title,artist_name:c.artist});
        let sArr=await __nxFetchJsonTimeout('https://lrclib.net/api/search?'+ps.toString(),9000);
        if(Array.isArray(sArr))sArr.forEach(pushItem);
      }
    }
  }
  for(let i=0;i<Math.min(cands.length,4);i++){
    let c=cands[i];
    let arr=await __nxFetchJsonTimeout('https://lrclib.net/api/search?q='+encodeURIComponent(c.q),9000);
    if(Array.isArray(arr))arr.forEach(pushItem);
  }
  if(pool.length){
    let scored=pool.map(item=>({
      item,
      score:__nxScoreLrc(item,wantT,wantA,dur,wantWords),
      synced:!!(item.syncedLyrics||'').trim(),
      durDiff:(dur>0&&Number(item.duration)>0)?Math.round(Number(item.duration)-dur):null,
    })).sort((a,b)=>{
      if(b.score!==a.score)return b.score-a.score;
      let da=a.durDiff===null?9999:Math.abs(a.durDiff);
      let db=b.durDiff===null?9999:Math.abs(b.durDiff);
      return da-db;
    });
    let best=scored[0];
    let syncedList=scored.filter(x=>x.synced);
    let versions=syncedList.slice(0,8).map(x=>({
      id:x.item.id||Math.random(),
      lyrics:(x.item.syncedLyrics||'').trim(),
      trackName:x.item.trackName||wantT,
      artistName:x.item.artistName||wantA,
      albumName:x.item.albumName||'',
      duration:Number(x.item.duration)||0,
      durDiff:x.durDiff,
      source:'LRCLIB',
    }));
    let txt=((best.item.syncedLyrics||'').trim()||(best.item.plainLyrics||'').trim());
    if(txt){
      return {
        lyrics:txt,
        synced:best.synced,
        trackName:best.item.trackName||wantT,
        artistName:best.item.artistName||wantA,
        duration:Number(best.item.duration)||0,
        durDiff:best.durDiff,
        source:'LRCLIB',
        versions,
      };
    }
  }
  for(let i=0;i<cands.length;i++){
    let c=cands[i];
    if(!c.artist||!c.title)continue;
    let ovh=await __nxFetchJsonTimeout('https://api.lyrics.ovh/v1/'+encodeURIComponent(c.artist)+'/'+encodeURIComponent(c.title),9000);
    if(ovh&&typeof ovh.lyrics==='string'&&ovh.lyrics.trim()){
      return {
        lyrics:ovh.lyrics.replace(/\\r\\n/g,'\\n').trim(),
        synced:!1,
        trackName:c.title,
        artistName:c.artist,
        duration:0,
        durDiff:null,
        source:'Lyrics.ovh',
        versions:[],
      };
    }
  }
  let defQ=cands[0]?cands[0].q:'';
  throw new Error('No online lyrics found for "'+(defQ||'this song')+'". Try editing the search below.');
}
function __nxDefaultLyricQuery(entry,meta){
  let c=__nxBuildLyricCandidates(entry,meta,'');
  return c.length?c[0].q:'';
}
`;
  const fmtAnchor = 'function __nxAudioFmtLabel(';
  if (!html.includes(fmtAnchor)) throw new Error('Missing Step 85 helper anchor (__nxAudioFmtLabel)');
  html = html.replace(fmtAnchor, lyricsHelperCode + fmtAnchor);

  const lyrStateOrig = '[Qr,$r]=(0,L.useState)(null),ei=(0,L.useRef)(null)';
  const lyrStatePatch =
    '[Qr,$r]=(0,L.useState)(null),[nxLyrBusy,nxSetLyrBusy]=(0,L.useState)(!1),[nxLyrMsg,nxSetLyrMsg]=(0,L.useState)(null),[nxLyrQuery,nxSetLyrQuery]=(0,L.useState)(``),[nxLyrShowQ,nxSetLyrShowQ]=(0,L.useState)(!1),[nxLyrVers,nxSetLyrVers]=(0,L.useState)([]),[nxLyrShowVers,nxSetLyrShowVers]=(0,L.useState)(!1),[nxLyrMeta,nxSetLyrMeta]=(0,L.useState)(null),[nxLyrSyncTap,nxSetLyrSyncTap]=(0,L.useState)(!1),ei=(0,L.useRef)(null)';
  if (!html.includes(lyrStateOrig)) throw new Error('Missing Step 85 DE lyrics state anchor');
  html = html.replace(lyrStateOrig, lyrStatePatch);

  const fiResetOrig = 'Nr(e),Lr(r),Fr(t),Vr(null),';
  const fiResetPatch =
    'Nr(e),Lr(r),Fr(t),Vr(null),nxSetLyrMsg(null),nxSetLyrShowQ(!1),nxSetLyrVers([]),nxSetLyrShowVers(!1),nxSetLyrMeta(null),nxSetLyrSyncTap(!1),nxSetLyrQuery(__nxDefaultLyricQuery(e,n||{title:e.name})),';
  if (!html.includes(fiResetOrig)) throw new Error('Missing Step 85 Fi reset anchor');
  html = html.replace(fiResetOrig, fiResetPatch);

  const fiEndOrig = 'Ii=(0,L.useCallback)(()=>{Zn.current&&';
  const fiEndPatch =
    'nxRunLyricSearch=async(targetEntry,targetMeta,customQ,isPc,existingTxt)=>{if(!targetEntry||nxLyrBusy)return;let qUse=typeof customQ==`string`?customQ.trim():``;let liveDur=__nxGetLiveDurSec(targetEntry,targetMeta,u,p);nxSetLyrBusy(!0),nxSetLyrSyncTap(!1),nxSetLyrMsg({kind:`info`,text:liveDur>0?`Matching synced timing for ${__nxFmtMmSs(liveDur)}...`:`Searching timed lyrics online...`}),isPc?$r(null):Vr(null);try{let res=await __nxSearchLyricsOnline(targetEntry,targetMeta,qUse,liveDur,existingTxt||``);isPc?Yr(res.lyrics):Lr(res.lyrics),isPc?qr(!1):Fr(!1),nxSetLyrShowQ(!1),nxSetLyrVers(res.versions||[]),nxSetLyrMeta({duration:res.duration||0,durDiff:res.durDiff,source:res.source||`LRCLIB`});let durInfo=res.duration>0?` · ${__nxFmtMmSs(res.duration)}`+(res.durDiff!==null?` (${__nxFmtDiff(res.durDiff)})`:``):``;let lbl=(res.artistName?res.artistName+` – `:``)+res.trackName+durInfo;let offWarn=res.synced&&res.durDiff!==null&&Math.abs(res.durDiff)>10;if(res.versions&&res.versions.length>1&&offWarn)nxSetLyrShowVers(!0);else nxSetLyrShowVers(!1);Ae&&await Ae(targetEntry.id,res.lyrics);let msgTxt=offWarn?`Matched ${lbl}, but length differs — try Versions or Sync Tap.`:`Matched ${res.synced?`synced`:`plain`} lyrics (${lbl}) via ${res.source}`+(Ae?` & saved.`:`.`);nxSetLyrMsg({kind:offWarn?`info`:`ok`,text:msgTxt})}catch(err){let msg=err&&err.message?err.message:`Could not find lyrics online.`;nxSetLyrMsg({kind:`err`,text:msg}),qUse||nxSetLyrQuery(__nxDefaultLyricQuery(targetEntry,targetMeta)),nxSetLyrShowQ(!0)}finally{nxSetLyrBusy(!1)}},' +
    'nxApplyLyricVer=async(targetEntry,ver,isPc)=>{if(!targetEntry||!ver)return;isPc?Yr(ver.lyrics):Lr(ver.lyrics),isPc?qr(!1):Fr(!1),nxSetLyrMeta({duration:ver.duration||0,durDiff:ver.durDiff,source:ver.source||`LRCLIB`}),nxSetLyrShowVers(!1),nxSetLyrSyncTap(!1);Ae&&await Ae(targetEntry.id,ver.lyrics);let dInfo=ver.duration>0?` · ${__nxFmtMmSs(ver.duration)}`+(ver.durDiff!==null?` (${__nxFmtDiff(ver.durDiff)})`:``):``;nxSetLyrMsg({kind:`ok`,text:`Applied timing: ${ver.artistName?ver.artistName+` – `:``}${ver.trackName}${dInfo}`+(Ae?` & saved.`:`.`)})},' +
    'nxShiftLyrics=async(targetEntry,rawTxt,deltaSec,isPc)=>{if(!targetEntry||!rawTxt)return;let next=__nxShiftLrcText(rawTxt,deltaSec);isPc?Yr(next):Lr(next);Ae&&await Ae(targetEntry.id,next);let sd=Math.round(deltaSec*10)/10;nxSetLyrMsg({kind:`ok`,text:`Timing shifted ${sd>0?`+`:``}${sd}s & saved.`})},' +
    'nxSyncTapLine=async(targetEntry,rawTxt,lineSec,isPc)=>{if(!targetEntry||lineSec===null)return;if(targetEntry.id!==u){nxSetLyrMsg({kind:`err`,text:`Play this song first, then tap the line being sung.`});return}let delta=f-lineSec;let next=__nxShiftLrcText(rawTxt,delta);isPc?Yr(next):Lr(next),nxSetLyrSyncTap(!1);Ae&&await Ae(targetEntry.id,next);let sd=Math.round(delta*10)/10;nxSetLyrMsg({kind:`ok`,text:`Synced to current playback (${sd>0?`+`:``}${sd}s) & saved.`})},' +
    'Ii=(0,L.useCallback)(()=>{Zn.current&&';
  if (!html.includes(fiEndOrig)) throw new Error('Missing Step 85 nxRunLyricSearch anchor');
  html = html.replace(fiEndOrig, fiEndPatch);

  const mHdrBtnOrig =
    'title:`Import .lrc or .txt lyrics file`,children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`.lrc`})]}),';
  const mHdrBtnPatch =
    'title:`Import .lrc or .txt lyrics file`,children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`.lrc`})]}),(0,$.jsxs)(`button`,{type:`button`,disabled:nxLyrBusy,onClick:()=>nxRunLyricSearch(Mr,Y(Mr),``,!1,ua),title:`Search & match timed lyrics online`,className:`flex h-9 shrink-0 items-center gap-1 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-2.5 text-xs font-semibold text-cyan-200 whitespace-nowrap hover:bg-cyan-500/25 disabled:opacity-50`,children:[(0,$.jsx)(Ft,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:nxLyrBusy?`Matching...`:`Search`})]}),';
  if (!html.includes(mHdrBtnOrig)) throw new Error('Missing Step 85 mobile header Search button anchor');
  html = html.replace(mHdrBtnOrig, mHdrBtnPatch);

  const mStripOrig =
    '})]}),(0,$.jsx)(`div`,{className:`steady-scroll flex-1 overflow-y-auto px-5 py-4`,children:Pr?';
  const mStripPatch =
    '})]}),' +
    '((!Pr&&da.hasTimestamps)||nxLyrMsg||nxLyrShowQ||nxLyrShowVers)&&(0,$.jsxs)(`div`,{className:`border-b border-zinc-800/80 px-4 py-2 space-y-2`,children:[' +
      '!Pr&&da.hasTimestamps&&(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-1.5`,children:[' +
        'nxLyrMeta&&nxLyrMeta.duration>0&&(0,$.jsxs)(`span`,{className:`rounded-lg border px-2 py-1 font-mono text-[10px] tabular-nums ${nxLyrMeta.durDiff!==null&&Math.abs(nxLyrMeta.durDiff)>10?`border-amber-500/40 bg-amber-500/10 text-amber-200`:`border-emerald-500/35 bg-emerald-500/10 text-emerald-300`}`,children:[__nxFmtMmSs(nxLyrMeta.duration),nxLyrMeta.durDiff!==null?` · `+__nxFmtDiff(nxLyrMeta.durDiff):``]}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxShiftLyrics(Mr,ua,-0.5,!1),className:`min-h-[30px] rounded-lg border border-zinc-700 bg-zinc-900 px-2 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800`,children:`-0.5s`}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxShiftLyrics(Mr,ua,0.5,!1),className:`min-h-[30px] rounded-lg border border-zinc-700 bg-zinc-900 px-2 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800`,children:`+0.5s`}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrSyncTap(e=>!e),className:`min-h-[30px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${nxLyrSyncTap?`border-amber-400 bg-amber-500/25 text-amber-100`:`border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800`}`,children:nxLyrSyncTap?`Tap Line Now`:`Sync Tap`}),' +
        'nxLyrVers.length>1&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetLyrShowVers(e=>!e),className:`min-h-[30px] rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20`,children:[`Versions (`,nxLyrVers.length,`)`]}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrShowQ(e=>!e),className:`min-h-[30px] rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-300 hover:bg-zinc-800`,children:`Fix Query`})' +
      ']}),' +
      'nxLyrMsg&&(0,$.jsx)(`p`,{className:`rounded-xl border px-3 py-1.5 text-xs ${nxLyrMsg.kind===`ok`?`border-emerald-500/35 bg-emerald-500/10 text-emerald-300`:nxLyrMsg.kind===`err`?`border-red-500/35 bg-red-500/10 text-red-300`:`border-cyan-500/35 bg-cyan-500/10 text-cyan-200`}`,children:nxLyrMsg.text}),' +
      'nxLyrShowVers&&nxLyrVers.length>0&&(0,$.jsx)(`div`,{className:`max-h-40 overflow-y-auto divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-950/90`,children:nxLyrVers.map((v,vi)=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxApplyLyricVer(Mr,v,!1),className:`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-zinc-800/80`,children:[(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsxs)(`p`,{className:`truncate font-medium text-zinc-100`,children:[v.artistName?v.artistName+` – `:``,v.trackName]}),v.albumName&&(0,$.jsx)(`p`,{className:`truncate text-[10px] text-zinc-400`,children:v.albumName})]}),(0,$.jsxs)(`span`,{className:`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${v.durDiff!==null&&Math.abs(v.durDiff)<=3?`border-emerald-500/40 text-emerald-300`:v.durDiff!==null&&Math.abs(v.durDiff)>10?`border-amber-500/40 text-amber-200`:`border-zinc-700 text-zinc-300`}`,children:[v.duration>0?__nxFmtMmSs(v.duration):`--:--`,v.durDiff!==null?` `+__nxFmtDiff(v.durDiff):``]})]},`mv-${v.id}-${vi}`))}),' +
      'nxLyrShowQ&&(0,$.jsxs)(`form`,{onSubmit:e=>{e.preventDefault(),nxRunLyricSearch(Mr,Y(Mr),nxLyrQuery,!1,ua)},className:`flex items-center gap-2`,children:[(0,$.jsx)(`input`,{type:`text`,value:nxLyrQuery,onChange:e=>nxSetLyrQuery(e.target.value),placeholder:`Artist - Song title`,className:`min-h-[38px] min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-3 text-xs text-zinc-100 focus:border-cyan-400 focus:outline-none`}),(0,$.jsx)(`button`,{type:`submit`,disabled:nxLyrBusy||!nxLyrQuery.trim(),className:`min-h-[38px] shrink-0 rounded-xl bg-cyan-500 px-3.5 text-xs font-semibold text-zinc-950 hover:bg-cyan-400 disabled:opacity-50`,children:nxLyrBusy?`...`:`Match`})]})' +
    ']}),(0,$.jsx)(`div`,{className:`steady-scroll flex-1 overflow-y-auto px-5 py-4`,children:Pr?';
  if (!html.includes(mStripOrig)) throw new Error('Missing Step 85 mobile status/retry strip anchor');
  html = html.replace(mStripOrig, mStripPatch);

  const mEmptyBtnsOrig =
    'className:`mt-5 flex items-center gap-2.5`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>Fr(!0),className:`flex min-h-[42px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-500`,children:[(0,$.jsx)(St,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Add Lyrics`})]}),';
  const mEmptyBtnsPatch =
    'className:`mt-5 flex flex-wrap items-center justify-center gap-2.5`,children:[(0,$.jsxs)(`button`,{type:`button`,disabled:nxLyrBusy,onClick:()=>nxRunLyricSearch(Mr,Y(Mr),``,!1,ua),className:`flex min-h-[42px] items-center gap-1.5 rounded-xl bg-cyan-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-cyan-400 disabled:opacity-50`,children:[(0,$.jsx)(Ft,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:nxLyrBusy?`Matching...`:`Search Online`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>Fr(!0),className:`flex min-h-[42px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-500`,children:[(0,$.jsx)(St,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Add Lyrics`})]}),';
  if (!html.includes(mEmptyBtnsOrig)) throw new Error('Missing Step 85 mobile empty Search Online button anchor');
  html = html.replace(mEmptyBtnsOrig, mEmptyBtnsPatch);

  const mLineClickOrig = 'onClick:()=>{e.timeSec!==null&&(r?B(e.timeSec):A(Mr.id,void 0,{startAtSec:e.timeSec}))}';
  const mLineClickPatch = 'onClick:()=>{e.timeSec!==null&&(nxLyrSyncTap?nxSyncTapLine(Mr,ua,e.timeSec,!1):r?B(e.timeSec):A(Mr.id,void 0,{startAtSec:e.timeSec}))}';
  if (!html.includes(mLineClickOrig)) throw new Error('Missing Step 85 mobile line click anchor');
  html = html.replace(mLineClickOrig, mLineClickPatch);

  const pHdrBtnOrig =
    'title:`Import .lrc or .txt`,children:[(0,$.jsx)(Zt,{className:`h-3 w-3`}),(0,$.jsx)(`span`,{children:`.lrc`})]}),';
  const pHdrBtnPatch =
    'title:`Import .lrc or .txt`,children:[(0,$.jsx)(Zt,{className:`h-3 w-3`}),(0,$.jsx)(`span`,{children:`.lrc`})]}),(0,$.jsxs)(`button`,{type:`button`,disabled:nxLyrBusy||!aa,onClick:()=>nxRunLyricSearch(aa,oa,``,!0,pa),title:`Search & match timed lyrics online`,className:`flex h-8 shrink-0 items-center gap-1 rounded-lg border border-cyan-500/45 bg-cyan-500/15 px-2 text-xs font-semibold text-cyan-200 whitespace-nowrap hover:bg-cyan-500/25 disabled:opacity-50`,children:[(0,$.jsx)(Ft,{className:`h-3 w-3`}),(0,$.jsx)(`span`,{children:nxLyrBusy?`...`:`Search`})]}),';
  if (!html.includes(pHdrBtnOrig)) throw new Error('Missing Step 85 PC header Search button anchor');
  html = html.replace(pHdrBtnOrig, pHdrBtnPatch);

  const pStripOrig =
    '(0,$.jsx)(`div`,{className:`steady-scroll min-h-0 flex-1 overflow-y-auto p-5`,children:Wr===`lyrics`?';
  const pStripPatch =
    'Wr===`lyrics`&&((!Kr&&ma.hasTimestamps)||nxLyrMsg||nxLyrShowQ||nxLyrShowVers)&&(0,$.jsxs)(`div`,{className:`border-b px-5 py-2 space-y-2`,style:{borderColor:Z.subtleBorder},children:[' +
      '!Kr&&ma.hasTimestamps&&(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-1.5`,children:[' +
        'nxLyrMeta&&nxLyrMeta.duration>0&&(0,$.jsxs)(`span`,{className:`rounded-lg border px-2 py-1 font-mono text-[10px] tabular-nums ${nxLyrMeta.durDiff!==null&&Math.abs(nxLyrMeta.durDiff)>10?`border-amber-500/40 bg-amber-500/10 text-amber-200`:`border-emerald-500/35 bg-emerald-500/10 text-emerald-300`}`,children:[__nxFmtMmSs(nxLyrMeta.duration),nxLyrMeta.durDiff!==null?` · `+__nxFmtDiff(nxLyrMeta.durDiff):``]}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxShiftLyrics(aa,pa,-0.5,!0),className:`min-h-[28px] rounded-lg border border-zinc-700 bg-black/40 px-2 font-mono text-[11px] text-zinc-200 hover:bg-white/10`,children:`-0.5s`}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxShiftLyrics(aa,pa,0.5,!0),className:`min-h-[28px] rounded-lg border border-zinc-700 bg-black/40 px-2 font-mono text-[11px] text-zinc-200 hover:bg-white/10`,children:`+0.5s`}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrSyncTap(e=>!e),className:`min-h-[28px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${nxLyrSyncTap?`border-amber-400 bg-amber-500/25 text-amber-100`:`border-zinc-700 bg-black/40 text-zinc-200 hover:bg-white/10`}`,children:nxLyrSyncTap?`Click Line Now`:`Sync Tap`}),' +
        'nxLyrVers.length>1&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetLyrShowVers(e=>!e),className:`min-h-[28px] rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20`,children:[`Versions (`,nxLyrVers.length,`)`]}),' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrShowQ(e=>!e),className:`min-h-[28px] rounded-lg border border-zinc-700 bg-black/40 px-2 text-[11px] text-zinc-300 hover:bg-white/10`,children:`Fix Query`})' +
      ']}),' +
      'nxLyrMsg&&(0,$.jsx)(`p`,{className:`rounded-xl border px-3 py-1.5 text-xs ${nxLyrMsg.kind===`ok`?`border-emerald-500/35 bg-emerald-500/10 text-emerald-300`:nxLyrMsg.kind===`err`?`border-red-500/35 bg-red-500/10 text-red-300`:`border-cyan-500/35 bg-cyan-500/10 text-cyan-200`}`,children:nxLyrMsg.text}),' +
      'nxLyrShowVers&&nxLyrVers.length>0&&(0,$.jsx)(`div`,{className:`max-h-40 overflow-y-auto divide-y divide-white/[0.08] rounded-xl border border-white/10 bg-black/50`,children:nxLyrVers.map((v,vi)=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxApplyLyricVer(aa,v,!0),className:`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-white/10`,children:[(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsxs)(`p`,{className:`truncate font-medium text-zinc-100`,children:[v.artistName?v.artistName+` – `:``,v.trackName]}),v.albumName&&(0,$.jsx)(`p`,{className:`truncate text-[10px] text-zinc-400`,children:v.albumName})]}),(0,$.jsxs)(`span`,{className:`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${v.durDiff!==null&&Math.abs(v.durDiff)<=3?`border-emerald-500/40 text-emerald-300`:v.durDiff!==null&&Math.abs(v.durDiff)>10?`border-amber-500/40 text-amber-200`:`border-zinc-700 text-zinc-300`}`,children:[v.duration>0?__nxFmtMmSs(v.duration):`--:--`,v.durDiff!==null?` `+__nxFmtDiff(v.durDiff):``]})]},`pv-${v.id}-${vi}`))}),' +
      'nxLyrShowQ&&(0,$.jsxs)(`form`,{onSubmit:e=>{e.preventDefault(),nxRunLyricSearch(aa,oa,nxLyrQuery,!0,pa)},className:`flex items-center gap-2`,children:[(0,$.jsx)(`input`,{type:`text`,value:nxLyrQuery,onChange:e=>nxSetLyrQuery(e.target.value),placeholder:`Artist - Song title`,className:`min-h-[36px] min-w-0 flex-1 rounded-xl border border-zinc-700 bg-black/40 px-3 text-xs text-zinc-100 focus:border-cyan-400 focus:outline-none`}),(0,$.jsx)(`button`,{type:`submit`,disabled:nxLyrBusy||!nxLyrQuery.trim(),className:`min-h-[36px] shrink-0 rounded-xl bg-cyan-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-cyan-400 disabled:opacity-50`,children:nxLyrBusy?`...`:`Match`})]})' +
    ']}),(0,$.jsx)(`div`,{className:`steady-scroll min-h-0 flex-1 overflow-y-auto p-5`,children:Wr===`lyrics`?';
  if (!html.includes(pStripOrig)) throw new Error('Missing Step 85 PC status/retry strip anchor');
  html = html.replace(pStripOrig, pStripPatch);

  const pEmptyBtnsOrig =
    'className:`mt-5 flex items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>qr(!0),className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold`,style:{backgroundColor:X.accent,color:X.accentContrastText},children:[(0,$.jsx)(St,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Add Lyrics`})]}),';
  const pEmptyBtnsPatch =
    'className:`mt-5 flex flex-wrap items-center justify-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,disabled:nxLyrBusy||!aa,onClick:()=>nxRunLyricSearch(aa,oa,``,!0,pa),className:`flex min-h-[38px] items-center gap-1.5 rounded-xl bg-cyan-500 px-4 text-xs font-semibold text-zinc-950 hover:bg-cyan-400 disabled:opacity-50`,children:[(0,$.jsx)(Ft,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:nxLyrBusy?`Matching...`:`Search Online`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>qr(!0),className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold`,style:{backgroundColor:X.accent,color:X.accentContrastText},children:[(0,$.jsx)(St,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Add Lyrics`})]}),';
  if (!html.includes(pEmptyBtnsOrig)) throw new Error('Missing Step 85 PC empty Search Online button anchor');
  html = html.replace(pEmptyBtnsOrig, pEmptyBtnsPatch);

  const pLineClickOrig = 'onClick:()=>{e.timeSec!==null&&B(e.timeSec)}';
  const pLineClickPatch = 'onClick:()=>{e.timeSec!==null&&(nxLyrSyncTap?nxSyncTapLine(aa,pa,e.timeSec,!0):B(e.timeSec))}';
  if (!html.includes(pLineClickOrig)) throw new Error('Missing Step 85 PC line click anchor');
  html = html.replace(pLineClickOrig, pLineClickPatch);

  // Step 86: Frame-accurate steady lyric sync (eliminates ~300ms timeupdate lag with rAF clock reading live audio.currentTime + steady scroll)
  const steadyLyricHelpers = `
var __nxCachedMainAudio=null;
function __nxReadLiveAudioSec(fallbackSec,tickRef,isPlaying){
  let mainAud=__nxCachedMainAudio;
  try{
    if(typeof document!='undefined'){
      if(!mainAud||!mainAud.isConnected||mainAud.classList.contains('nv2m-result-audio')||!(mainAud.currentSrc||mainAud.getAttribute('src'))){
        mainAud=null;
        let list=document.querySelectorAll('audio');
        for(let i=0;i<list.length;i++){
          let a=list[i];
          if(!a||a.classList.contains('nv2m-result-audio'))continue;
          if(!(a.currentSrc||a.getAttribute('src')))continue;
          if(!a.paused){mainAud=a;break;}
          if(!mainAud)mainAud=a;
        }
        __nxCachedMainAudio=mainAud;
      }
      if(mainAud&&mainAud.readyState>=1&&isFinite(mainAud.currentTime)){
        if(!mainAud.paused||!isPlaying)return mainAud.currentTime;
      }
    }
  }catch{}
  let base=tickRef&&typeof tickRef.t==='number'?tickRef.t:(Number(fallbackSec)||0);
  if(!isPlaying)return base;
  let now=typeof performance!='undefined'?performance.now():Date.now();
  let refMs=tickRef&&tickRef.ms?tickRef.ms:now;
  let elapsed=Math.min(0.35,Math.max(0,(now-refMs)/1000));
  let rate=1;
  try{
    if(mainAud&&isFinite(mainAud.playbackRate)&&mainAud.playbackRate>0)rate=mainAud.playbackRate;
  }catch{}
  return base+elapsed*rate;
}
function __nxCenterLyricLine(el){
  if(!el)return;
  try{
    let box=el.closest('.steady-scroll');
    if(!box||box.scrollHeight<=box.clientHeight+4){el.scrollIntoView({behavior:'smooth',block:'center'});return;}
    let er=el.getBoundingClientRect();
    let br=box.getBoundingClientRect();
    let target=box.scrollTop+(er.top-br.top)-(br.height/2)+(er.height/2);
    let maxTop=Math.max(0,box.scrollHeight-box.clientHeight);
    let clamped=Math.min(maxTop,Math.max(0,target));
    let dist=Math.abs(clamped-box.scrollTop);
    if(dist<4)return;
    box.scrollTo({top:clamped,behavior:dist>260?'auto':'smooth'});
  }catch{
    try{el.scrollIntoView({behavior:'smooth',block:'center'})}catch{}
  }
}
`;
  const steadyHelperAnchor = 'function __nxAudioFmtLabel(';
  if (!html.includes(steadyHelperAnchor)) throw new Error('Missing Step 86 helper anchor');
  html = html.replace(steadyHelperAnchor, steadyLyricHelpers + steadyHelperAnchor);

  const seOrig = 'function SE(e,t){let n=-1;for(let r=0;r<e.length;r++){let i=e[r].timeSec;i!==null&&t+.15>=i&&(n=r)}return n}';
  const sePatch = 'function SE(e,t){let n=-1;for(let r=0;r<e.length;r++){let i=e[r].timeSec;i!==null&&t+.04>=i&&(n=r)}return n}';
  if (!html.includes(seOrig)) throw new Error('Missing Step 86 SE anchor');
  html = html.replace(seOrig, sePatch);

  const syncStateOrig = '[nxLyrSyncTap,nxSetLyrSyncTap]=(0,L.useState)(!1),ei=(0,L.useRef)(null)';
  const syncStatePatch = '[nxLyrSyncTap,nxSetLyrSyncTap]=(0,L.useState)(!1),[nxLiveIdx,nxSetLiveIdx]=(0,L.useState)({m:-1,p:-1}),nxTickRef=(0,L.useRef)({t:0,ms:0}),ei=(0,L.useRef)(null)';
  if (!html.includes(syncStateOrig)) throw new Error('Missing Step 86 state anchor');
  html = html.replace(syncStateOrig, syncStatePatch);

  const syncTapDeltaOrig = 'let delta=f-lineSec;let next=__nxShiftLrcText(rawTxt,delta);';
  const syncTapDeltaPatch = 'let delta=__nxReadLiveAudioSec(f,nxTickRef.current,d)-lineSec;let next=__nxShiftLrcText(rawTxt,delta);';
  if (!html.includes(syncTapDeltaOrig)) throw new Error('Missing Step 86 Sync Tap delta anchor');
  html = html.replace(syncTapDeltaOrig, syncTapDeltaPatch);

  const mobFaOrig = 'fa=(0,L.useMemo)(()=>!Mr||Pr||Mr.id!==u||!da.hasTimestamps?-1:SE(da.lines,f),[Mr,Pr,u,da,f]);(0,L.useEffect)(()=>{fa>=0&&Ur.current&&Ur.current.scrollIntoView({behavior:`smooth`,block:`center`})},[fa]),';
  const mobFaPatch =
    'nxMobSyncOn=!!(Mr&&!Pr&&Mr.id===u&&da.hasTimestamps),' +
    'fa=nxMobSyncOn?nxLiveIdx.m:-1;' +
    '(0,L.useEffect)(()=>{nxTickRef.current={t:Number(f)||0,ms:typeof performance<`u`?performance.now():Date.now()}},[f]),' +
    '(0,L.useEffect)(()=>{fa>=0&&Ur.current&&__nxCenterLyricLine(Ur.current)},[fa]),';
  if (!html.includes(mobFaOrig)) throw new Error('Missing Step 86 mobile fa anchor');
  html = html.replace(mobFaOrig, mobFaPatch);

  const pcHaOrig = 'ha=(0,L.useMemo)(()=>!rn||!Kn||Wr!==`lyrics`||Kr||!ma.hasTimestamps?-1:SE(ma.lines,f),[rn,Kn,Wr,Kr,ma,f]);(0,L.useEffect)(()=>{ha>=0&&ti.current&&ti.current.scrollIntoView({behavior:`smooth`,block:`center`})},[ha]);';
  const pcHaPatch =
    'nxPcSyncOn=!!((rn&&Kn&&Wr===`lyrics`&&!Kr&&ma.hasTimestamps)||(Kn&&nxArtLyrics&&ma.hasTimestamps)),' +
    'ha=nxPcSyncOn?nxLiveIdx.p:-1;' +
    '(0,L.useEffect)(()=>{ha>=0&&ti.current&&__nxCenterLyricLine(ti.current)},[ha]),' +
    '(0,L.useEffect)(()=>{if(!nxMobSyncOn&&!nxPcSyncOn)return;let alive=!0,lastM=-2,lastP=-2;let _api=window.__NX_LYR_STYLE__;let run=()=>{if(!alive)return;let off=_api&&_api.getOffset?_api.getOffset(u):0;let cur=Math.max(0,__nxReadLiveAudioSec(f,nxTickRef.current,d)+off);let nm=nxMobSyncOn?SE(da.lines,cur):-1;let np=nxPcSyncOn?SE(ma.lines,cur):-1;if(nm!==lastM||np!==lastP){lastM=nm,lastP=np,nxSetLiveIdx(prev=>prev.m===nm&&prev.p===np?prev:{m:nm,p:np})}};run();if(!d)return;let ivId=setInterval(run,120);return()=>{alive=!1,clearInterval(ivId)}},[d,u,nxMobSyncOn,nxPcSyncOn,da,ma,nxLyrOffVer]),' +
    '(0,L.useEffect)(()=>{if(d||(!nxMobSyncOn&&!nxPcSyncOn))return;let _api=window.__NX_LYR_STYLE__;let off=_api&&_api.getOffset?_api.getOffset(u):0;let cur=Math.max(0,__nxReadLiveAudioSec(f,nxTickRef.current,!1)+off);let nm=nxMobSyncOn?SE(da.lines,cur):-1;let np=nxPcSyncOn?SE(ma.lines,cur):-1;nxSetLiveIdx(prev=>prev.m===nm&&prev.p===np?prev:{m:nm,p:np})},[f,d,u,nxMobSyncOn,nxPcSyncOn,da,ma,nxLyrOffVer]);';
  if (!html.includes(pcHaOrig)) throw new Error('Missing Step 86 PC ha anchor');
  html = html.replace(pcHaOrig, pcHaPatch);

  const mobBtnTransOrig = 'className:`flex w-full items-baseline gap-2.5 rounded-xl px-3 py-2 text-left transition-colors ${n?`bg-amber-500/20 text-white`:';
  const mobBtnTransPatch = 'className:`flex w-full items-baseline gap-2.5 rounded-xl px-3 py-2 text-left transition-colors duration-75 ${n?`bg-amber-500/20 text-white`:';
  if (!html.includes(mobBtnTransOrig)) throw new Error('Missing Step 86 mobile row transition anchor');
  html = html.replace(mobBtnTransOrig, mobBtnTransPatch);

  const pcBtnTransOrig = 'className:`flex w-full items-baseline gap-3 rounded-xl px-3 py-2 text-left transition-colors ${n?`bg-white/15`:';
  const pcBtnTransPatch = 'className:`flex w-full items-baseline gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-75 ${n?`bg-white/15`:';
  if (!html.includes(pcBtnTransOrig)) throw new Error('Missing Step 86 PC row transition anchor');
  html = html.replace(pcBtnTransOrig, pcBtnTransPatch);

  // Step 87: Live synced lyrics overlay inside the Now Playing album artwork (mobile & desktop studio) with 1-tap toggle
  const artStateOrig = '[nxLiveIdx,nxSetLiveIdx]=(0,L.useState)({m:-1,p:-1}),';
  const artStatePatch =
    '[nxLiveIdx,nxSetLiveIdx]=(0,L.useState)({m:-1,p:-1}),[nxArtLyrics,nxSetArtLyrics]=(0,L.useState)(()=>{try{return localStorage.getItem(`nexus_artwork_lyrics_v1`)!==`0`}catch{return!0}}),';
  if (!html.includes(artStateOrig)) throw new Error('Missing Step 87 artState anchor');
  html = html.replace(artStateOrig, artStatePatch);

  const artHelperAnchor = 'let ga=()=>{ee(';
  const artHelperPatch =
    'let nxToggleArtLyrics=()=>nxSetArtLyrics(prev=>{let next=!prev;try{localStorage.setItem(`nexus_artwork_lyrics_v1`,next?`1`:`0`)}catch{}return next}),' +
    'nxRenderArtLyrics=isPc=>{if(!aa||!ma||!ma.lines||ma.lines.length===0)return null;' +
      'let openLyr=()=>isPc?Gr(`lyrics`):Fi(aa,!1);' +
      'if(!nxArtLyrics)return(0,$.jsxs)(`button`,{type:`button`,onClick:e=>{e.stopPropagation(),nxToggleArtLyrics()},title:`Show lyrics on artwork`,className:`absolute right-2.5 bottom-2.5 z-20 flex items-center gap-1 rounded-full border border-white/20 bg-black/75 px-2.5 py-1 text-[10px] font-semibold text-white/90 hover:bg-black/90`,children:[(0,$.jsx)(Be,{className:`h-3 w-3`,style:{color:X.accentLight}}),(0,$.jsx)(`span`,{children:`Lyrics`})]});' +
      'let nonEmpty=ma.lines.map((ln,i)=>({ln,i})).filter(x=>x.ln&&x.ln.text&&x.ln.text.trim());' +
      'if(!nonEmpty.length)return null;' +
      'let curPos=-1,prevTxt=``,curTxt=``,nextTxt=``;' +
      'if(ma.hasTimestamps){' +
        'let actIdx=nxLiveIdx.p;' +
        'curPos=nonEmpty.findIndex(x=>x.i===actIdx);' +
        'if(curPos>=0){prevTxt=curPos>0?nonEmpty[curPos-1].ln.text:``;curTxt=nonEmpty[curPos].ln.text;nextTxt=curPos+1<nonEmpty.length?nonEmpty[curPos+1].ln.text:``;}' +
        'else{curTxt=``;nextTxt=nonEmpty[0].ln.text;}' +
      '}' +
      'return(0,$.jsxs)(`div`,{onClick:openLyr,role:`button`,tabIndex:0,"aria-label":`Open full lyrics`,onKeyDown:e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),openLyr())},className:`absolute inset-0 z-10 flex cursor-pointer flex-col justify-end bg-gradient-to-t from-black/90 via-black/55 to-black/15 p-4 text-center select-none`,children:[' +
        '(0,$.jsxs)(`button`,{type:`button`,onClick:e=>{e.stopPropagation(),nxToggleArtLyrics()},title:`Hide lyrics on artwork`,className:`absolute right-2.5 top-2.5 z-20 flex items-center gap-1 rounded-full border border-white/20 bg-black/70 px-2.5 py-1 text-[10px] font-semibold text-white/85 hover:bg-black/90`,children:[(0,$.jsx)(`span`,{children:`Hide`})]}),' +
        'ma.hasTimestamps?(0,$.jsxs)(`div`,{className:`flex flex-col items-center justify-end gap-1.5 pb-1`,children:[' +
          'prevTxt&&(0,$.jsx)(`p`,{className:`max-w-full truncate text-[12px] font-medium text-white/55`,children:prevTxt}),' +
          'curTxt?(0,$.jsx)(`p`,{className:`max-w-full text-[17px] sm:text-[18px] font-bold leading-snug text-white transition-colors duration-75`,style:{textShadow:`0 2px 10px rgba(0,0,0,0.95), 0 0 18px rgba(0,0,0,0.65)`},children:curTxt}):(0,$.jsx)(`p`,{className:`font-mono text-[11px] uppercase tracking-widest text-white/60`,style:{color:X.accentLight},children:`♪`}),' +
          'nextTxt&&(0,$.jsx)(`p`,{className:`max-w-full line-clamp-2 text-[12px] font-medium text-white/65`,style:{textShadow:`0 1px 6px rgba(0,0,0,0.85)`},children:nextTxt})' +
        ']}):(0,$.jsx)(`div`,{className:`flex flex-col items-center justify-end pb-1`,children:(0,$.jsx)(`p`,{className:`max-w-full line-clamp-4 whitespace-pre-line text-[13px] font-medium leading-relaxed text-white/90`,style:{textShadow:`0 2px 8px rgba(0,0,0,0.9)`},children:nonEmpty.slice(0,4).map(x=>x.ln.text).join(`\\n`)})})' +
      ']})};' +
    'let ga=()=>{ee(';
  if (!html.includes(artHelperAnchor)) throw new Error('Missing Step 87 artHelper anchor');
  html = html.replace(artHelperAnchor, artHelperPatch);

  const pcArtOrig =
    '(0,$.jsx)(`div`,{className:`nexus-hud-np-art aspect-square w-full max-w-[300px] xl:max-w-[340px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`nexus-hud-np-c2 h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`nexus-hud-np-c2 mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})}),';
  const pcArtPatch =
    '(0,$.jsxs)(`div`,{className:`nexus-hud-np-art relative aspect-square w-full max-w-[300px] xl:max-w-[340px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:[!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`nexus-hud-np-c2 h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`nexus-hud-np-c2 mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]}),nxRenderArtLyrics(!0)]}),';
  if (!html.includes(pcArtOrig)) throw new Error('Missing Step 87 PC artwork anchor');
  html = html.replace(pcArtOrig, pcArtPatch);

  const mobArtOrig =
    '(0,$.jsx)(`div`,{className:`nexus-hud-np-art aspect-square w-full max-w-[300px] sm:max-w-[330px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`nexus-hud-np-c2 h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`nexus-hud-np-c2 mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})}),';
  const mobArtPatch =
    '(0,$.jsxs)(`div`,{className:`nexus-hud-np-art relative aspect-square w-full max-w-[300px] sm:max-w-[330px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:[!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`nexus-hud-np-c2 h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`nexus-hud-np-c2 mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]}),nxRenderArtLyrics(!1)]}),';
  if (!html.includes(mobArtOrig)) throw new Error('Missing Step 87 mobile artwork anchor');
  html = html.replace(mobArtOrig, mobArtPatch);

  // Step 88: Add dedicated GIF picker, animated GIF preview badge, and internal GIFs filter tab in Modify Audio Artwork & Tags (oD)
  const gifOdStateOrig =
    'nxCoverBusy,nxSetCoverBusy]=(0,L.useState)(!1),[nxFileName,nxSetFileName]=(0,L.useState)(``),';
  const gifOdStatePatch =
    'nxCoverBusy,nxSetCoverBusy]=(0,L.useState)(!1),[nxIsGif,nxSetIsGif]=(0,L.useState)(!1),[nxPicTab,nxSetPicTab]=(0,L.useState)(`all`),nxGifRef=(0,L.useRef)(null),[nxFileName,nxSetFileName]=(0,L.useState)(``),';
  if (!html.includes(gifOdStateOrig)) throw new Error('Missing Step 88 oD state anchor');
  html = html.replace(gifOdStateOrig, gifOdStatePatch);

  const gifOdInitResetOrig = 'nxSetImgErr(!1),nxSetCoverBusy(!1);';
  const gifOdInitResetPatch =
    'nxSetImgErr(!1),nxSetCoverBusy(!1),nxSetPicTab(`all`),nxSetIsGif(!!(n.coverBlob&&String(n.coverBlob.type||``).toLowerCase()===`image/gif`));';
  if (!html.includes(gifOdInitResetOrig)) throw new Error('Missing Step 88 oD init reset anchor');
  html = html.replace(gifOdInitResetOrig, gifOdInitResetPatch);

  const gifOdEeStartOrig =
    'nxSetImgErr(!1),nxSetCoverBusy(!0);let __fastUrl=``;';
  const gifOdEeStartPatch =
    'nxSetImgErr(!1),nxSetCoverBusy(!0),nxSetIsGif(String(e&&e.type||``).toLowerCase()===`image/gif`||/\\.gif$/i.test(String(e&&e.name||``)));let __fastUrl=``;';
  if (!html.includes(gifOdEeStartOrig)) throw new Error('Missing Step 88 oD ee gif detect anchor');
  html = html.replace(gifOdEeStartOrig, gifOdEeStartPatch);

  const gifOdEeNormOrig =
    'C(__blob);try{let __cleanUrl=URL.createObjectURL(__blob);x(__cleanUrl)}catch{}';
  const gifOdEeNormPatch =
    'C(__blob),nxSetIsGif(String(__blob&&__blob.type||``).toLowerCase()===`image/gif`);try{let __cleanUrl=URL.createObjectURL(__blob);x(__cleanUrl)}catch{}';
  if (!html.includes(gifOdEeNormOrig)) throw new Error('Missing Step 88 oD ee norm gif anchor');
  html = html.replace(gifOdEeNormOrig, gifOdEeNormPatch);

  const gifOdPreviewOrig =
    '(0,$.jsx)(`div`,{className:`relative h-32 w-32 shrink-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 flex items-center justify-center`,children:b&&!nxImgErr?(0,$.jsx)(`img`,{src:b,alt:c,referrerPolicy:`no-referrer`,onError:()=>nxSetImgErr(!0),className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-10 w-10 text-zinc-600`})}),';
  const gifOdPreviewPatch =
    '(0,$.jsxs)(`div`,{className:`relative h-32 w-32 shrink-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 flex items-center justify-center`,children:[b&&!nxImgErr?(0,$.jsx)(`img`,{src:b,alt:c,referrerPolicy:`no-referrer`,onError:()=>nxSetImgErr(!0),className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-10 w-10 text-zinc-600`}),b&&!nxImgErr&&nxIsGif&&(0,$.jsx)(`span`,{className:`absolute left-1.5 bottom-1.5 rounded border border-emerald-400/50 bg-black/80 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-emerald-300`,children:`GIF`})]}),';
  if (!html.includes(gifOdPreviewOrig)) throw new Error('Missing Step 88 oD preview badge anchor');
  html = html.replace(gifOdPreviewOrig, gifOdPreviewPatch);

  const gifOdBtnsOrig =
    'children:[(0,$.jsx)(tt,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Pick Photo / Art from Phone`})]}),';
  const gifOdBtnsPatch =
    'children:[(0,$.jsx)(tt,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Pick Photo / Art from Phone`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=nxGifRef.current)==null?void 0:e.click()},className:`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-4 py-2 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25 transition-colors`,children:[(0,$.jsx)(`span`,{className:`rounded border border-emerald-400/50 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-emerald-300`,children:`GIF`}),(0,$.jsx)(`span`,{children:`Pick GIF Artwork`})]}),';
  if (!html.includes(gifOdBtnsOrig)) throw new Error('Missing Step 88 oD Pick GIF button anchor');
  html = html.replace(gifOdBtnsOrig, gifOdBtnsPatch);

  const gifOdRmOrig =
    'nxSetImgErr(!1),x(void 0),C(null)';
  const gifOdRmPatch =
    'nxSetImgErr(!1),nxSetIsGif(!1),x(void 0),C(null)';
  if (!html.includes(gifOdRmOrig)) throw new Error('Missing Step 88 oD remove gif reset anchor');
  html = html.replace(gifOdRmOrig, gifOdRmPatch);

  const gifOdFileInputOrig =
    '(0,$.jsx)(`input`,{ref:o,type:`file`,accept:`image/*`,className:`hidden`,onChange:e=>{var t;let n=(t=e.target.files)==null?void 0:t[0];n&&ee(n),e.target.value=``}})]}),';
  const gifOdFileInputPatch =
    '(0,$.jsx)(`input`,{ref:o,type:`file`,accept:`image/*`,className:`hidden`,onChange:e=>{var t;let n=(t=e.target.files)==null?void 0:t[0];n&&ee(n),e.target.value=``}}),(0,$.jsx)(`input`,{ref:nxGifRef,type:`file`,accept:`image/gif,.gif`,className:`hidden`,onChange:e=>{var t;let n=(t=e.target.files)==null?void 0:t[0];n&&ee(n),e.target.value=``}})]}),';
  if (!html.includes(gifOdFileInputOrig)) throw new Error('Missing Step 88 oD gif file input anchor');
  html = html.replace(gifOdFileInputOrig, gifOdFileInputPatch);

  const gifOdInternalOrig =
    'O&&r.length>0&&(0,$.jsxs)(`div`,{className:`rounded-xl border border-zinc-800 bg-zinc-950 p-3`,children:[(0,$.jsx)(`p`,{className:`mb-2 text-xs text-zinc-400`,children:`Select any image from your connected internal storage:`}),(0,$.jsx)(`div`,{className:`grid max-h-40 grid-cols-4 gap-2 overflow-y-auto steady-scroll`,children:r.slice(0,40).map(e=>(0,$.jsx)(sD,{entry:e,onSelect:()=>M(e)},e.id))})]}),';
  const gifOdInternalPatch =
    'O&&r.length>0&&(()=>{let __gifs=r.filter(x=>String(x.extension||``).toLowerCase()===`gif`||/\\.gif$/i.test(x.name||``)),__shown=nxPicTab===`gif`?__gifs:r;return(0,$.jsxs)(`div`,{className:`rounded-xl border border-zinc-800 bg-zinc-950 p-3`,children:[(0,$.jsxs)(`div`,{className:`mb-2 flex items-center justify-between gap-2`,children:[(0,$.jsx)(`p`,{className:`text-xs text-zinc-400`,children:nxPicTab===`gif`?`Select any GIF from internal storage:`:`Select any image from internal storage:`}),__gifs.length>0&&(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetPicTab(`all`),className:`rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${nxPicTab===`all`?`border-violet-500/60 bg-violet-500/20 text-violet-200`:`border-zinc-700 text-zinc-400 hover:bg-zinc-800`}`,children:[`All (`,r.length,`)`]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetPicTab(`gif`),className:`rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${nxPicTab===`gif`?`border-emerald-500/60 bg-emerald-500/20 text-emerald-200`:`border-zinc-700 text-zinc-400 hover:bg-zinc-800`}`,children:[`GIFs (`,__gifs.length,`)`]})]})]}),(0,$.jsx)(`div`,{className:`grid max-h-40 grid-cols-4 gap-2 overflow-y-auto steady-scroll`,children:__shown.slice(0,80).map(e=>(0,$.jsx)(sD,{entry:e,onSelect:()=>M(e)},e.id))})]})})(),';
  if (!html.includes(gifOdInternalOrig)) throw new Error('Missing Step 88 oD internal picker anchor');
  html = html.replace(gifOdInternalOrig, gifOdInternalPatch);

  // Step 89: Fix Modify Audio Artwork & Tags (oD) modal sizing & touch scrolling + compact side-by-side Photo/GIF picker so everything fits & scrolls smoothly
  const fitOdShellOrig =
    'className:`fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4`,role:`dialog`,"aria-modal":`true`,"aria-label":`Modify audio artwork and tags`,children:(0,$.jsxs)(`div`,{className:`steady-scroll max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-zinc-800 bg-[#121215] text-zinc-100 sm:rounded-2xl`,children:[(0,$.jsxs)(`div`,{className:`sticky top-0 z-10 flex items-center justify-between border-b border-zinc-800 bg-[#121215]/95 px-5 py-3.5 backdrop-blur-md`,children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Modify Audio Artwork & Tags`}),(0,$.jsx)(`button`,{type:`button`,onClick:i,className:`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white`,"aria-label":`Close`,children:(0,$.jsx)(nn,{className:`h-5 w-5`})})]}),(0,$.jsxs)(`div`,{className:`space-y-5 p-5`,children:[';
  const fitOdShellPatch =
    'className:`fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-black/85 sm:items-center sm:p-4`,onClick:i,role:`dialog`,"aria-modal":`true`,"aria-label":`Modify audio artwork and tags`,children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-zinc-800 bg-[#121215] text-zinc-100 sm:rounded-2xl`,style:{maxHeight:`86vh`},children:[(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center justify-between border-b border-zinc-800 bg-[#121215] px-4 py-3`,children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Modify Artwork & Tags`}),(0,$.jsx)(`button`,{type:`button`,onClick:i,className:`flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-white`,"aria-label":`Close`,children:(0,$.jsx)(nn,{className:`h-5 w-5`})})]}),(0,$.jsxs)(`div`,{className:`steady-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5`,style:{WebkitOverflowScrolling:`touch`,touchAction:`pan-y`,overscrollBehavior:`contain`},children:[';
  if (!html.includes(fitOdShellOrig)) throw new Error('Missing Step 89 oD shell anchor');
  html = html.replace(fitOdShellOrig, fitOdShellPatch);

  const fitOdArtRowOrig =
    '(0,$.jsxs)(`div`,{className:`flex flex-col items-center gap-4 sm:flex-row`,children:[(0,$.jsxs)(`div`,{className:`relative h-32 w-32 shrink-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 flex items-center justify-center`,children:';
  const fitOdArtRowPatch =
    '(0,$.jsxs)(`div`,{className:`flex items-center gap-3`,children:[(0,$.jsxs)(`div`,{className:`relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 flex items-center justify-center`,children:';
  if (!html.includes(fitOdArtRowOrig)) throw new Error('Missing Step 89 oD art row anchor');
  html = html.replace(fitOdArtRowOrig, fitOdArtRowPatch);

  const fitOdBtnsOrig =
    '(0,$.jsxs)(`div`,{className:`flex w-full flex-col gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=o.current)==null?void 0:e.click()},className:`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500 transition-colors`,children:[(0,$.jsx)(tt,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Pick Photo / Art from Phone`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=nxGifRef.current)==null?void 0:e.click()},className:`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-4 py-2 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25 transition-colors`,children:[(0,$.jsx)(`span`,{className:`rounded border border-emerald-400/50 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-emerald-300`,children:`GIF`}),(0,$.jsx)(`span`,{children:`Pick GIF Artwork`})]}),r.length>0&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>k(e=>!e),className:`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-800 transition-colors`,children:(0,$.jsx)(`span`,{children:O?`Hide Internal Photos`:`Choose from Internal Photos (${r.length})`})}),b&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxPickSeqRef.current++,nxCoverWorkRef.current=null,nxSetCoverBusy(!1),nxSetImgErr(!1),nxSetIsGif(!1),x(void 0),C(null)},className:`flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-transparent px-3 py-1.5 text-xs font-medium text-zinc-400 hover:border-red-500/40 hover:text-red-400`,children:[(0,$.jsx)(Xt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Remove Artwork`})]})]}),';
  const fitOdBtnsPatch =
    '(0,$.jsxs)(`div`,{className:`flex min-w-0 flex-1 flex-col gap-1.5`,children:[' +
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=o.current)==null?void 0:e.click()},className:`flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-500 transition-colors`,children:[(0,$.jsx)(tt,{className:`h-3.5 w-3.5 shrink-0`}),(0,$.jsx)(`span`,{children:`Pick Photo / Art`})]}),' +
      '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=nxGifRef.current)==null?void 0:e.click()},className:`flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 transition-colors`,children:[(0,$.jsx)(`span`,{className:`rounded border border-emerald-400/50 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-emerald-300`,children:`GIF`}),(0,$.jsx)(`span`,{children:`Pick GIF Artwork`})]}),' +
      '(r.length>0||b)&&(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[' +
        'r.length>0&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>k(e=>!e),className:`flex min-h-[32px] min-w-0 flex-1 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800`,children:(0,$.jsx)(`span`,{className:`truncate`,children:O?`Hide Photos`:`Internal (${r.length})`})}),' +
        'b&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxPickSeqRef.current++,nxCoverWorkRef.current=null,nxSetCoverBusy(!1),nxSetImgErr(!1),nxSetIsGif(!1),x(void 0),C(null)},className:`flex min-h-[32px] shrink-0 items-center justify-center gap-1 rounded-lg border border-zinc-800 px-2.5 text-[11px] font-medium text-zinc-400 hover:border-red-500/40 hover:text-red-400`,children:[(0,$.jsx)(Xt,{className:`h-3 w-3`}),(0,$.jsx)(`span`,{children:`Remove`})]})' +
      ']})' +
    ']}),';
  if (!html.includes(fitOdBtnsOrig)) throw new Error('Missing Step 89 oD buttons anchor');
  html = html.replace(fitOdBtnsOrig, fitOdBtnsPatch);

  const fitOdFooterSplitOrig =
    'placeholder:`Paste song lyrics or timestamped .lrc lines (e.g. [00:15.20] First line)...`})]})]}),E&&';
  const fitOdFooterSplitPatch =
    'placeholder:`Paste song lyrics or timestamped .lrc lines (e.g. [00:15.20] First line)...`})]})]})]}),(0,$.jsxs)(`div`,{className:`shrink-0 space-y-2 border-t border-zinc-800 bg-[#121215] px-4 py-3`,children:[E&&';
  if (!html.includes(fitOdFooterSplitOrig)) throw new Error('Missing Step 89 oD footer split anchor');
  html = html.replace(fitOdFooterSplitOrig, fitOdFooterSplitPatch);

  // Step 90: Verify actual persisted count in or() (Upload Video / Subtitles) so failed saves never disappear silently after appearing
  const orSaveOrig =
    'let{entries:s,folders:c,fallbackRecords:l}=await d9(o,a);await m7(l);let u=Date.now();for(let e of s){';
  const orSavePatch =
    'window.__NX_LAST_OPFS_ERR__=``;let{entries:s,folders:c,fallbackRecords:l}=await d9(o,a);let __savedCnt=await m7(l);if(__savedCnt===0&&l.length>0){U(`Could not save video(s) to app storage — check free disk space or use Batch Import`);return}let __sIds=new Set(window.__NX_LAST_SAVED_IDS__||[]);let __okS=__savedCnt<l.length&&__sIds.size>0?s.filter(x=>__sIds.has(x.id)):s.slice(0,Math.max(0,__savedCnt));let u=Date.now();for(let e of __okS){';
  if (!html.includes(orSaveOrig)) throw new Error('Missing Step 90 or() save hook');
  html = html.replace(orSaveOrig, orSavePatch);

  const orStateOrig =
    'h(e=>{let t=new Map(e.map(e=>[e.id,e]));for(let e of s)t.set(e.id,e);return Array.from(t.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}),_(e=>Array.from(new Set([...e,...c])).sort(N7));let d={...E,musicAndAudio:!0,allFilesAccess:!0};D(d),await D5(d),k(!1);if(__vo){let __vc=s.filter(x=>x.category===`video`).length,__sc=s.length-__vc;U(__vc>0?`Added ${__vc} video${__vc===1?``:`s`}${__sc>0?` & ${__sc} subtitle${__sc===1?``:`s`}`:``}`:`Added ${__sc} subtitle${__sc===1?``:`s`}`)}else{U(i?`Added ${s.filter(e=>e.category===`audio`).length} audiobook(s)`:a?`Saved ${s.length} file(s) inside "${a}"`:`Saved ${s.length} file(s) keeping folders & dates`)}ir(s,{markAsAudiobook:i})';
  const orStatePatch =
    'h(e=>{let t=new Map(e.map(e=>[e.id,e]));for(let e of __okS)t.set(e.id,e);return Array.from(t.values()).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n})}),_(e=>Array.from(new Set([...e,...c])).sort(N7));let d={...E,musicAndAudio:!0,allFilesAccess:!0};D(d),await D5(d),k(!1);let __miss=l.length-__savedCnt;if(__vo){let __vc=__okS.filter(x=>x.category===`video`).length,__sc=__okS.length-__vc;U((__vc>0?`Added ${__vc} video${__vc===1?``:`s`}${__sc>0?` & ${__sc} subtitle${__sc===1?``:`s`}`:``}`:`Added ${__sc} subtitle${__sc===1?``:`s`}`)+(__miss>0?` · ${__miss} could not be saved`:``))}else{U((i?`Added ${__okS.filter(e=>e.category===`audio`).length} audiobook(s)`:a?`Saved ${__okS.length} file(s) inside "${a}"`:`Saved ${__okS.length} file(s) keeping folders & dates`)+(__miss>0?` · ${__miss} could not be saved`:``))}ir(__okS,{markAsAudiobook:i})';
  if (!html.includes(orStateOrig)) throw new Error('Missing Step 90 or() state/toast hook');
  html = html.replace(orStateOrig, orStatePatch);

  // Step 91: Harden web/WebView resume after long pauses (AudioContext 'interrupted' + stale HTML5 audio reload retry)
  const bcOrig =
    'function BC(e){if(!e)return;let t=IC.get(e);t&&t.ctx.state===`suspended`&&t.ctx.resume().catch(()=>{})}';
  const bcPatch =
    'function BC(e){if(!e)return;let t=IC.get(e);t&&t.ctx.state!==`running`&&t.ctx.resume().catch(()=>{})}';
  if (!html.includes(bcOrig)) throw new Error('Missing Step 91 BC() hook');
  html = html.replace(bcOrig, bcPatch);

  const vrPlayOrig =
    'r>0&&t.muted&&(t.muted=!1),t.volume=a,await t.play(),i>0&&r>a?_r(a,r,i):t.volume=r';
  const vrPlayPatch =
    'r>0&&t.muted&&(t.muted=!1),t.volume=a;try{await t.play()}catch(__pe){if(__pe instanceof DOMException&&(__pe.name===`NotAllowedError`||__pe.name===`AbortError`))throw __pe;let __ct=t.currentTime||0;t.src&&(t.load(),__ct>0&&(t.currentTime=__ct));await t.play()}i>0&&r>a?_r(a,r,i):t.volume=r';
  if (!html.includes(vrPlayOrig)) throw new Error('Missing Step 91 vr() play retry hook');
  html = html.replace(vrPlayOrig, vrPlayPatch);

  // Step 92: Edge-docked circular ▲/▼ fast-scroll thumb handle + non-destructive scroll lag refinements
  // 92a. Add loading:'lazy',decoding:'async' to scrollable list thumbnail <img> tags (leaving main Now Playing art eager)
  const lazyImgTargets = [
    'src:e.coverUrl,alt:e.label,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:n,alt:e,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:t.coverUrl,alt:t.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:n.thumbnailUrl,alt:t.name,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:t.thumbnailUrl,alt:e.name,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:i.coverUrl,alt:s,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:o.thumbnailUrl,alt:s,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:n.coverUrl,alt:e.name,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:s.thumbnailUrl,alt:e.name,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:m.coverUrl,alt:m.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:n.coverUrl,alt:n.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:i,alt:e.name,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
    'src:n,alt:e.name,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`',
  ];
  let lazyImgPatched = 0;
  for (const target of lazyImgTargets) {
    const withLazy = `loading:\`lazy\`,decoding:\`async\`,${target}`;
    let idx = 0;
    while ((idx = html.indexOf(target, idx)) !== -1) {
      const before = html.slice(Math.max(0, idx - 32), idx);
      if (!before.includes('decoding:')) {
        html = html.slice(0, idx) + withLazy + html.slice(idx + target.length);
        idx += withLazy.length;
        lazyImgPatched++;
      } else {
        idx += target.length;
      }
    }
  }
  console.log(`Step 92a: added lazy/async decoding to ${lazyImgPatched} list thumbnail <img> tags`);

  // 92b. Disconnect Vite's startup modulepreload MutationObserver after page load finishes
  //      so it stops firing on every React DOM insertion across long scrollable lists forever.
  const moOrig =
    'new MutationObserver(e=>{for(let t of e)if(t.type===`childList`)for(let e of t.addedNodes)e.tagName===`LINK`&&e.rel===`modulepreload`&&n(e)}).observe(document,{childList:!0,subtree:!0});';
  const moPatch =
    'let __nxMpMo=new MutationObserver(e=>{for(let t of e)if(t.type===`childList`)for(let e of t.addedNodes)e.tagName===`LINK`&&e.rel===`modulepreload`&&n(e)});__nxMpMo.observe(document,{childList:!0,subtree:!0});let __nxMpStop=()=>{try{__nxMpMo.disconnect()}catch{}};document.readyState===`complete`?setTimeout(__nxMpStop,4e3):window.addEventListener(`load`,()=>setTimeout(__nxMpStop,4e3),{once:!0});';
  if (!html.includes(moOrig)) throw new Error('Missing Step 92b modulepreload MutationObserver hook');
  html = html.replace(moOrig, moPatch);

  // 92c. Inject active-scroll compositor optimization CSS + edge-docked circular ▲/▼ fast-scroll handle styles
  const fastScrollStyle = `<style id="nx-fast-scroll-style">
.steady-scroll{overflow-anchor:auto}
html.nx-scrolling .backdrop-blur,
html.nx-scrolling .backdrop-blur-sm,
html.nx-scrolling .backdrop-blur-md,
html.nx-scrolling .backdrop-blur-xl,
html.nx-scrolling .backdrop-filter{
  -webkit-backdrop-filter:none!important;
  backdrop-filter:none!important;
}
html.nx-scrolling .nexus-hud-mini{
  filter:none!important;
}
html.nx-scrolling .nexus-hud-row,
html.nx-scrolling .lightweight-row{
  transition:none!important;
}
html.nx-scrolling .animate-pulse,
html.nx-scrolling .animate-ping,
html.nx-scrolling .animate-bounce,
html.nx-scrolling .universe-ai-breathe{
  animation-play-state:paused!important;
}
#nx-fast-scroll{
  position:fixed;
  top:0;
  right:-8px;
  z-index:46;
  width:38px;
  height:38px;
  padding:0 7px 0 0;
  margin:0;
  border-radius:9999px;
  border:1px solid rgba(255,255,255,0.13);
  background:#2b2c30;
  color:#c8c9ce;
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  box-shadow:0 3px 12px rgba(0,0,0,0.48),inset 0 1px 0 rgba(255,255,255,0.06);
  opacity:0;
  pointer-events:none;
  transform:translate3d(16px,0,0);
  transition:opacity 180ms ease,right 140ms ease,background-color 120ms ease,border-color 120ms ease,box-shadow 140ms ease;
  will-change:transform,opacity;
  touch-action:none;
  -webkit-user-select:none;
  user-select:none;
  -webkit-tap-highlight-color:transparent;
  cursor:grab;
}
#nx-fast-scroll::before{
  content:"";
  position:absolute;
  inset:-10px;
  border-radius:9999px;
}
#nx-fast-scroll.nx-fs-visible{
  opacity:0.95;
  pointer-events:auto;
}
#nx-fast-scroll.nx-fs-dragging{
  opacity:1;
  pointer-events:auto;
  right:-2px;
  background:#37383e;
  border-color:rgba(255,255,255,0.3);
  color:#f4f4f6;
  cursor:grabbing;
  box-shadow:0 5px 18px rgba(0,0,0,0.62),0 0 0 2px rgba(255,255,255,0.10);
}
#nx-fast-scroll svg.nx-fs-ico-std{
  display:block;
  width:10px;
  height:14px;
  pointer-events:none;
  flex-shrink:0;
}
#nx-fast-scroll svg.nx-fs-ico-cyber{
  display:none;
  width:24px;
  height:34px;
  pointer-events:none;
  flex-shrink:0;
}
/* Cyberpunk brushed-metal neon-yellow beveled ▲/▼ handle */
html[data-nx-hud="on"] #nx-fast-scroll,
html[data-nx-preset="cyber"] #nx-fast-scroll,
html[data-nx-theme="cyberpunk-2077"] #nx-fast-scroll{
  right:0;
  width:30px;
  height:44px;
  padding:0 1px 0 2px;
  border-radius:7px 0 0 7px;
  border:1px solid rgba(var(--nx-c1-rgb,255,214,0),0.58);
  border-right:none;
  background:
    repeating-linear-gradient(180deg,rgba(255,255,255,0.04) 0px,rgba(255,255,255,0.04) 1px,rgba(0,0,0,0.16) 1px,rgba(0,0,0,0.16) 2px),
    linear-gradient(180deg,#090908 0%,#1a1814 50%,#090908 100%);
  box-shadow:
    -2px 0 14px rgba(0,0,0,0.72),
    -1px 0 10px rgba(var(--nx-c1-rgb,255,210,0),0.26),
    inset 0 1px 0 rgba(255,244,170,0.22),
    inset 0 -1px 0 rgba(255,200,0,0.14);
}
html[data-nx-hud="on"] #nx-fast-scroll::before,
html[data-nx-preset="cyber"] #nx-fast-scroll::before,
html[data-nx-theme="cyberpunk-2077"] #nx-fast-scroll::before{
  inset:-10px -2px -10px -12px;
  border-radius:10px;
}
html[data-nx-hud="on"] #nx-fast-scroll svg.nx-fs-ico-std,
html[data-nx-preset="cyber"] #nx-fast-scroll svg.nx-fs-ico-std,
html[data-nx-theme="cyberpunk-2077"] #nx-fast-scroll svg.nx-fs-ico-std{
  display:none;
}
html[data-nx-hud="on"] #nx-fast-scroll svg.nx-fs-ico-cyber,
html[data-nx-preset="cyber"] #nx-fast-scroll svg.nx-fs-ico-cyber,
html[data-nx-theme="cyberpunk-2077"] #nx-fast-scroll svg.nx-fs-ico-cyber{
  display:block;
}
html[data-nx-hud="on"] #nx-fast-scroll.nx-fs-dragging,
html[data-nx-preset="cyber"] #nx-fast-scroll.nx-fs-dragging,
html[data-nx-theme="cyberpunk-2077"] #nx-fast-scroll.nx-fs-dragging{
  right:0;
  width:32px;
  border-color:rgba(var(--nx-c1-rgb,255,230,0),0.92);
  background:
    repeating-linear-gradient(180deg,rgba(255,240,140,0.06) 0px,rgba(255,240,140,0.06) 1px,rgba(0,0,0,0.14) 1px,rgba(0,0,0,0.14) 2px),
    linear-gradient(180deg,#11100b 0%,#262010 50%,#11100b 100%);
  box-shadow:
    -3px 0 18px rgba(0,0,0,0.82),
    -1px 0 14px rgba(var(--nx-c1-rgb,255,220,0),0.56),
    inset 0 1px 0 rgba(255,250,200,0.35);
}
</style>`;

  const fsHeadCloseIdx = html.lastIndexOf('</head>');
  if (fsHeadCloseIdx === -1) throw new Error('Missing </head> for Step 92c style injection');
  html = html.slice(0, fsHeadCloseIdx) + fastScrollStyle + html.slice(fsHeadCloseIdx);

  // 92d. Inject lightweight passive fast-scroll thumb controller & html.nx-scrolling coordinator
  const fastScrollScript = `<script id="nx-fast-scroll-script">
(()=>{
  if(window.__nxFastScrollInit)return;
  window.__nxFastScrollInit=true;
  var root=document.documentElement;
  var HANDLE_H=38;
  function getHandleH(){
    var h=root.getAttribute('data-nx-hud');
    var p=root.getAttribute('data-nx-preset');
    var t=root.getAttribute('data-nx-theme');
    return(h==='on'||p==='cyber'||t==='cyberpunk-2077')?44:HANDLE_H;
  }
  var MIN_OVERFLOW=140;
  var MIN_CONTAINER_H=220;
  var MIN_CONTAINER_W=220;
  var HIDE_MS=1800;
  var SCROLL_IDLE_MS=160;
  var activeEl=null;
  var btn=null;
  var hideTimer=0;
  var scrollIdleTimer=0;
  var rafPos=0;
  var rafScroll=0;
  var pendingScrollTop=null;
  var dragging=false;
  var movedDuringDrag=false;
  var activePointerId=null;
  var dragStartY=0;
  var dragStartTop=0;
  var trackTop=0;
  var trackBottom=0;
  var lastTapTime=0;
  var lastTapDir=0;

  function isExcludedContainer(el){
    if(!el||el.nodeType!==1)return true;
    if(el===document.body||el===document.documentElement)return true;
    if(el.closest&&el.closest('#nexus-vid-player,.nexus-vid-fs,[data-nx-no-fastscroll]'))return true;
    return false;
  }

  function isScrollableCandidate(el){
    if(isExcludedContainer(el))return false;
    var sh=el.scrollHeight,ch=el.clientHeight,cw=el.clientWidth;
    if(ch<MIN_CONTAINER_H||cw<MIN_CONTAINER_W)return false;
    if(sh-ch<MIN_OVERFLOW)return false;
    if(el.offsetParent===null&&getComputedStyle(el).position!=='fixed')return false;
    if(el.classList&&el.classList.contains('steady-scroll'))return true;
    var oy=getComputedStyle(el).overflowY;
    return oy==='auto'||oy==='scroll'||oy==='overlay';
  }

  function ensureBtn(){
    if(btn&&btn.isConnected)return btn;
    btn=document.createElement('button');
    btn.id='nx-fast-scroll';
    btn.type='button';
    btn.setAttribute('aria-label','Fast scroll handle');
    btn.innerHTML=
      '<svg class="nx-fs-ico-std" viewBox="0 0 14 20" fill="currentColor" aria-hidden="true"><polygon points="7,1 13,8 1,8"/><polygon points="1,12 13,12 7,19"/></svg>'+
      '<svg class="nx-fs-ico-cyber" viewBox="0 0 28 40" aria-hidden="true">'+
        '<defs>'+
          '<linearGradient id="nxFsCyGradUp" x1="0" y1="0" x2="0" y2="1">'+
            '<stop offset="0%" stop-color="#fff89e"/>'+
            '<stop offset="48%" stop-color="#ffdd00"/>'+
            '<stop offset="100%" stop-color="#f59e0b"/>'+
          '</linearGradient>'+
          '<linearGradient id="nxFsCyGradDn" x1="0" y1="1" x2="0" y2="0">'+
            '<stop offset="0%" stop-color="#fff89e"/>'+
            '<stop offset="48%" stop-color="#ffdd00"/>'+
            '<stop offset="100%" stop-color="#f59e0b"/>'+
          '</linearGradient>'+
        '</defs>'+
        '<polygon points="14,1.2 26.8,14.8 1.2,14.8" fill="rgba(42,30,0,0.92)" stroke="#ffd400" stroke-width="1" stroke-linejoin="round"/>'+
        '<polygon points="14,3.4 24.1,13.6 3.9,13.6" fill="rgba(255,214,0,0.32)"/>'+
        '<polygon points="14,4.8 22.3,12.8 5.7,12.8" fill="url(#nxFsCyGradUp)" stroke="#fffce0" stroke-width="0.85" stroke-linejoin="round"/>'+
        '<polygon points="1.2,25.2 26.8,25.2 14,38.8" fill="rgba(42,30,0,0.92)" stroke="#ffd400" stroke-width="1" stroke-linejoin="round"/>'+
        '<polygon points="3.9,26.4 24.1,26.4 14,36.6" fill="rgba(255,214,0,0.32)"/>'+
        '<polygon points="5.7,27.2 22.3,27.2 14,35.2" fill="url(#nxFsCyGradDn)" stroke="#fffce0" stroke-width="0.85" stroke-linejoin="round"/>'+
      '</svg>';
    bindHandleEvents(btn);
    document.body.appendChild(btn);
    return btn;
  }

  function computeTrackBounds(el){
    var rect=el.getBoundingClientRect();
    var vh=window.innerHeight||document.documentElement.clientHeight||640;
    var hh=getHandleH();
    var top=Math.max(58,rect.top+12);
    var bot=Math.min(vh-76,rect.bottom-12);
    if(bot-top<hh+24){
      top=Math.max(16,rect.top+6);
      bot=Math.min(vh-16,rect.bottom-6);
    }
    trackTop=top;
    trackBottom=Math.max(top,bot-hh);
  }

  function updateHandlePosition(){
    rafPos=0;
    if(!activeEl||!activeEl.isConnected||!isScrollableCandidate(activeEl)){
      hideHandleImmediate();
      return;
    }
    var b=ensureBtn();
    computeTrackBounds(activeEl);
    var maxScroll=Math.max(1,activeEl.scrollHeight-activeEl.clientHeight);
    var pct=Math.max(0,Math.min(1,activeEl.scrollTop/maxScroll));
    var y=trackTop+pct*(trackBottom-trackTop);
    var x=b.classList.contains('nx-fs-visible')||dragging?0:18;
    b.style.transform='translate3d('+x+'px,'+y.toFixed(1)+'px,0)';
  }

  function schedulePos(){
    if(!rafPos)rafPos=requestAnimationFrame(updateHandlePosition);
  }

  function setScrollingActive(on){
    if(on){
      if(!root.classList.contains('nx-scrolling'))root.classList.add('nx-scrolling');
      if(scrollIdleTimer)clearTimeout(scrollIdleTimer);
      if(!dragging){
        scrollIdleTimer=setTimeout(function(){
          scrollIdleTimer=0;
          if(!dragging)root.classList.remove('nx-scrolling');
        },SCROLL_IDLE_MS);
      }
    }else{
      if(scrollIdleTimer){clearTimeout(scrollIdleTimer);scrollIdleTimer=0;}
      root.classList.remove('nx-scrolling');
    }
  }

  function showHandle(el){
    activeEl=el;
    var b=ensureBtn();
    if(!b.classList.contains('nx-fs-visible'))b.classList.add('nx-fs-visible');
    schedulePos();
    if(hideTimer)clearTimeout(hideTimer);
    if(!dragging){
      hideTimer=setTimeout(function(){
        hideTimer=0;
        if(!dragging&&btn){
          btn.classList.remove('nx-fs-visible');
          schedulePos();
        }
      },HIDE_MS);
    }
  }

  function hideHandleImmediate(){
    if(hideTimer){clearTimeout(hideTimer);hideTimer=0;}
    if(btn){
      btn.classList.remove('nx-fs-visible');
      btn.classList.remove('nx-fs-dragging');
    }
    if(!dragging)activeEl=null;
  }

  function flushPendingScroll(){
    rafScroll=0;
    if(pendingScrollTop===null||!activeEl||!activeEl.isConnected)return;
    activeEl.scrollTop=pendingScrollTop;
    pendingScrollTop=null;
    updateHandlePosition();
  }

  function applyDragAt(clientY){
    if(!activeEl||!activeEl.isConnected)return;
    var span=Math.max(1,trackBottom-trackTop);
    var deltaY=clientY-dragStartY;
    var maxScroll=Math.max(1,activeEl.scrollHeight-activeEl.clientHeight);
    var startPct=Math.max(0,Math.min(1,dragStartTop/maxScroll));
    var nextPct=Math.max(0,Math.min(1,startPct+deltaY/span));
    pendingScrollTop=nextPct*maxScroll;
    if(!rafScroll)rafScroll=requestAnimationFrame(flushPendingScroll);
  }

  function finishDrag(clientY){
    if(!dragging)return;
    dragging=false;
    if(btn)btn.classList.remove('nx-fs-dragging');
    if(!movedDuringDrag&&activeEl&&activeEl.isConnected&&typeof clientY==='number'){
      var rect=btn.getBoundingClientRect();
      var dir=clientY<rect.top+rect.height*0.5?-1:1;
      var now=Date.now();
      var isDouble=dir===lastTapDir&&now-lastTapTime<340;
      lastTapTime=now;lastTapDir=dir;
      var targetTop=isDouble?(dir<0?0:activeEl.scrollHeight):(activeEl.scrollTop+dir*Math.max(220,activeEl.clientHeight*0.82));
      try{activeEl.scrollTo({top:targetTop,behavior:'smooth'})}catch(e){activeEl.scrollTop=targetTop}
    }
    setScrollingActive(true);
    if(activeEl)showHandle(activeEl);
  }

  function bindHandleEvents(el){
    el.addEventListener('pointerdown',function(e){
      if(!activeEl||!activeEl.isConnected)return;
      if(e.button!==undefined&&e.button!==0&&e.pointerType==='mouse')return;
      e.preventDefault();
      e.stopPropagation();
      dragging=true;
      movedDuringDrag=false;
      activePointerId=e.pointerId;
      dragStartY=e.clientY;
      dragStartTop=activeEl.scrollTop;
      computeTrackBounds(activeEl);
      if(hideTimer){clearTimeout(hideTimer);hideTimer=0;}
      el.classList.add('nx-fs-visible','nx-fs-dragging');
      setScrollingActive(true);
      try{el.setPointerCapture(e.pointerId)}catch(err){}
    });
    el.addEventListener('pointermove',function(e){
      if(!dragging||(activePointerId!==null&&e.pointerId!==activePointerId))return;
      if(Math.abs(e.clientY-dragStartY)>5)movedDuringDrag=true;
      if(!movedDuringDrag)return;
      e.preventDefault();
      applyDragAt(e.clientY);
    });
    function onEnd(e){
      if(!dragging||(activePointerId!==null&&e.pointerId!==activePointerId))return;
      try{el.releasePointerCapture(e.pointerId)}catch(err){}
      activePointerId=null;
      finishDrag(e.clientY);
    }
    el.addEventListener('pointerup',onEnd);
    el.addEventListener('pointercancel',onEnd);
  }

  document.addEventListener('scroll',function(e){
    var target=e&&e.target;
    if(!target||target.nodeType!==1)return;
    setScrollingActive(true);
    if(dragging&&target===activeEl){
      schedulePos();
      return;
    }
    if(isScrollableCandidate(target)){
      showHandle(target);
    }
  },{passive:true,capture:true});

  window.addEventListener('resize',function(){
    if(activeEl&&btn&&btn.classList.contains('nx-fs-visible'))schedulePos();
  },{passive:true});

  document.addEventListener('click',function(e){
    if(dragging)return;
    if(activeEl&&(!activeEl.isConnected||activeEl.scrollHeight-activeEl.clientHeight<MIN_OVERFLOW)){
      hideHandleImmediate();
    }
  },{passive:true,capture:true});
})();
</script>`;

  const fsBodyCloseIdx = html.lastIndexOf('</body>');
  if (fsBodyCloseIdx === -1) throw new Error('Missing </body> for Step 92d script injection');
  html = html.slice(0, fsBodyCloseIdx) + fastScrollScript + html.slice(fsBodyCloseIdx);

  // Step 93: Bidirectionally sync saved server URL (nexus_server_url_v1) with PDF natural voices (Arthur/Clara/Victor)
  const sT93Orig =
    'async function sT(e){if(typeof navigator<`u`&&navigator.onLine===!1)return!1;let t=rT(e);if(!t&&!eT()&&!nT()&&!tT())return!0;let __c=[];if(t)__c.push(t);else{if(typeof window<`u`&&Array.isArray(window.__NEXUS_SERVER_CANDIDATES__))for(let u of window.__NEXUS_SERVER_CANDIDATES__){let nu=rT(u);nu&&!__c.includes(nu)&&__c.push(nu)}if(typeof window<`u`&&window.__NEXUS_SERVER_URL__){let nu=rT(window.__NEXUS_SERVER_URL__);nu&&!__c.includes(nu)&&__c.push(nu)}let dz=rT(Zw);dz&&!__c.includes(dz)&&__c.push(dz)}for(let base of __c){let n=`${base}/api/health`,r=$w.get(n),i=r!=null&&r.ok?12e4:1e4;if(r&&Date.now()-r.checkedAt<i){if(r.ok){try{window.__NEXUS_ACTIVE_TTS_BASE__=base}catch{}return!0}continue}let a=new AbortController,o=setTimeout(()=>a.abort(),4500);try{let resp=await fetch(n,{method:`GET`,signal:a.signal});if(clearTimeout(o),!resp.ok||!(resp.headers.get(`content-type`)||``).includes(`application/json`)){$w.set(n,{ok:!1,checkedAt:Date.now()});continue}let data=await resp.json(),ok=!!(data.ok&&data.hasGeminiKey);if($w.set(n,{ok,checkedAt:Date.now()}),ok){try{window.__NEXUS_ACTIVE_TTS_BASE__=base}catch{}return!0}}catch{clearTimeout(o),$w.set(n,{ok:!1,checkedAt:Date.now()})}}return!1}';
  const sT93Patch =
    'function __nxSavedSrv(){try{return typeof localStorage<`u`?rT(localStorage.getItem(`nexus_server_url_v1`)||``):``}catch{return``}}async function sT(e){if(typeof navigator<`u`&&navigator.onLine===!1)return!1;let t=rT(e);if(!t&&!eT()&&!nT()&&!tT())return!0;let __c=[],__add=u=>{let nu=rT(u);nu&&!__c.includes(nu)&&__c.push(nu)};if(t)__add(t);let __sv=__nxSavedSrv();if(__sv)__add(__sv);if(typeof window<`u`&&Array.isArray(window.__NEXUS_SERVER_CANDIDATES__))for(let u of window.__NEXUS_SERVER_CANDIDATES__)__add(u);if(typeof window<`u`&&window.__NEXUS_SERVER_URL__)__add(window.__NEXUS_SERVER_URL__);__add(Zw);for(let base of __c){let n=`${base}/api/health`,r=$w.get(n),i=r!=null&&r.ok?12e4:1e4;if(r&&Date.now()-r.checkedAt<i){if(r.ok){try{window.__NEXUS_ACTIVE_TTS_BASE__=base}catch{}return!0}continue}let a=new AbortController,o=setTimeout(()=>a.abort(),4500);try{let resp=await fetch(n,{method:`GET`,signal:a.signal});if(clearTimeout(o),!resp.ok||!(resp.headers.get(`content-type`)||``).includes(`application/json`)){$w.set(n,{ok:!1,checkedAt:Date.now()});continue}let data=await resp.json(),ok=!!(data.ok&&data.hasGeminiKey);if($w.set(n,{ok,checkedAt:Date.now()}),ok){try{window.__NEXUS_ACTIVE_TTS_BASE__=base}catch{}return!0}}catch{clearTimeout(o),$w.set(n,{ok:!1,checkedAt:Date.now()})}}return!1}';
  if (!html.includes(sT93Orig)) throw new Error('Missing Step 93 sT() hook');
  html = html.replace(sT93Orig, sT93Patch);

  const iT93Orig =
    'function iT(e){let t=rT(e);if(t)return`${t}/api/tts`;if(eT()||nT()||tT()){let ab=typeof window<`u`&&window.__NEXUS_ACTIVE_TTS_BASE__?rT(window.__NEXUS_ACTIVE_TTS_BASE__):``,w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${ab||w||Zw}/api/tts`}return`/api/tts`}';
  const iT93Patch =
    'function iT(e){let t=rT(e);if(t)return`${t}/api/tts`;if(eT()||nT()||tT()){let ab=typeof window<`u`&&window.__NEXUS_ACTIVE_TTS_BASE__?rT(window.__NEXUS_ACTIVE_TTS_BASE__):``,sv=__nxSavedSrv(),w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${ab||sv||w||Zw}/api/tts`}return`/api/tts`}';
  if (!html.includes(iT93Orig)) throw new Error('Missing Step 93 iT() hook');
  html = html.replace(iT93Orig, iT93Patch);

  const aT93Orig =
    'function aT(e){let t=rT(e);if(t)return`${t}/api/health`;if(eT()||nT()||tT()){let w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${w||Zw}/api/health`}return`/api/health`}';
  const aT93Patch =
    'function aT(e){let t=rT(e);if(t)return`${t}/api/health`;if(eT()||nT()||tT()){let sv=__nxSavedSrv(),w=typeof window<`u`&&window.__NEXUS_SERVER_URL__?rT(window.__NEXUS_SERVER_URL__):``;return`${sv||w||Zw}/api/health`}return`/api/health`}';
  if (!html.includes(aT93Orig)) throw new Error('Missing Step 93 aT() hook');
  html = html.replace(aT93Orig, aT93Patch);

  const saveTts93Orig =
    'onSaveTtsServerUrl:e=>{Gt(e),l7(e),U(e?`Saved Cloud TTS Server URL`:`Restored default Cloud TTS Server`)}';
  const saveTts93Patch =
    'onSaveTtsServerUrl:e=>{let __nu=rT(e);Gt(__nu),l7(__nu),oT();try{window.__NEXUS_ACTIVE_TTS_BASE__=``;__nu?localStorage.setItem(`nexus_server_url_v1`,__nu):localStorage.removeItem(`nexus_server_url_v1`)}catch{}U(__nu?`Saved published server URL for natural voices`:`Restored default voice server URL`)}';
  if (!html.includes(saveTts93Orig)) throw new Error('Missing Step 93 onSaveTtsServerUrl hook');
  html = html.replace(saveTts93Orig, saveTts93Patch);

  const msg93Orig =
    'Natural voice server unreachable (publish the app for Arthur/Clara/Victor in the downloaded APK/HTML) — using phone voice.';
  const msg93Patch =
    'Natural voice server unreachable — paste your published app URL in PDF → Voices or Server Connection (using phone voice for now).';
  if (!html.includes(msg93Orig)) throw new Error('Missing Step 93 unreachable message hook');
  html = html.replace(msg93Orig, msg93Patch);

  // Step 94: Lyrics Customization Studio (Cyberpunk, Blade Runner, Roman, Classic, Mono, Modern + Colors/Glow/Size/Backdrop/Position) + Complete Artwork Live Lyrics + HUD-safe visibility
  const lyrStyleCss = `<style id="nexus-lyric-style-css">
.nx-lyr-overlay,.nx-lyr-fs-wrap,.nx-lyr-fs-inner,.nx-lyr-line-box{
  opacity:1!important;
  visibility:visible!important;
}
.nx-lyr-overlay{
  position:absolute;inset:0;z-index:22;display:flex;flex-direction:column;justify-content:flex-end;
  padding:16px 18px 18px;text-align:center;user-select:none;cursor:pointer;pointer-events:auto;
}
.nx-lyr-fs-wrap{
  position:relative;z-index:15;flex:1 1 auto;min-height:132px;display:flex;flex-direction:column;
  width:100%;padding:10px 8px;pointer-events:none;user-select:none;
}
.nx-lyr-fs-inner{
  pointer-events:auto;display:flex;flex-direction:column;align-items:center;gap:8px;
  max-width:100%;margin:0 auto;padding:12px 16px;border-radius:16px;text-align:center;
  transition:transform 180ms ease,padding 180ms ease,background-color 180ms ease,border-color 180ms ease;
}
.nx-lyr-ctrl-chip{
  display:inline-flex;align-items:center;gap:4px;border-radius:9999px;
  border:1px solid rgba(255,255,255,0.22);background:rgba(5,8,14,0.78);
  color:rgba(255,255,255,0.92);font-size:10px;font-weight:700;line-height:1;
  padding:5px 9px;cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease,transform 100ms ease;
}
.nx-lyr-ctrl-chip:hover{background:rgba(15,23,42,0.92);border-color:rgba(255,255,255,0.42);}
.nx-lyr-ctrl-chip:active{transform:scale(0.95);}
.nx-lyr-fs-top-btn{
  display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:38px;
  padding:0 11px;border-radius:9999px;border:1px solid rgba(255,255,255,0.2);
  background:rgba(6,10,16,0.68);color:rgba(255,255,255,0.9);font-size:11px;font-weight:700;
  cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease,transform 100ms ease;
}
.nx-lyr-fs-top-btn:hover{background:rgba(14,20,30,0.88);border-color:rgba(255,255,255,0.42);}
.nx-lyr-fs-top-btn:active{transform:scale(0.95);}
.nx-lyr-fs-top-btn[data-active="true"]{border-color:var(--nx-lyr-accent,#22d3ee);color:var(--nx-lyr-accent,#22d3ee);}
.nx-lyr-active-rule{height:1px;width:54%;max-width:190px;margin:2px auto;pointer-events:none;border-radius:9999px;}
.nx-lyr-modal-bg{
  position:fixed;inset:0;z-index:95;display:flex;align-items:flex-end;justify-content:center;
  background:rgba(0,0,0,0.82);padding:0;
}
@media(min-width:640px){.nx-lyr-modal-bg{align-items:center;padding:16px;}}
.nx-lyr-modal-card{
  width:100%;max-width:460px;max-height:88dvh;display:flex;flex-direction:column;
  border-radius:22px 22px 0 0;border:1px solid rgba(255,255,255,0.14);
  background:#0d1016;color:#f4f4f5;box-shadow:0 20px 44px rgba(0,0,0,0.82);overflow:hidden;
  contain:layout style paint;
}
@media(min-width:640px){.nx-lyr-modal-card{border-radius:20px;}}
.nx-lyr-fs-inner,.nx-lyr-line-box{contain:layout style;}
.nx-lyr-style-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}
@media(min-width:420px){.nx-lyr-style-grid{grid-template-columns:repeat(3,minmax(0,1fr));}}
.nx-lyr-style-btn{
  display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between;gap:4px;
  padding:10px 10px 9px;border-radius:12px;border:1px solid rgba(255,255,255,0.14);
  background:rgba(255,255,255,0.035);color:#e4e4e7;text-align:left;cursor:pointer;
}
.nx-lyr-style-btn:hover{background:rgba(255,255,255,0.075);}
.nx-lyr-style-btn:active{transform:scale(0.97);}
.nx-lyr-style-btn[data-active="true"]{border-color:var(--nx-lyr-sel,#22d3ee);background:rgba(34,211,238,0.12);}
.nx-lyr-swatch{
  width:28px;height:28px;border-radius:9999px;border:2px solid rgba(255,255,255,0.22);
  cursor:pointer;flex-shrink:0;
}
.nx-lyr-swatch:active{transform:scale(0.9);}
.nx-lyr-swatch[data-active="true"]{border-color:#ffffff;box-shadow:0 0 0 2px rgba(255,255,255,0.35);}
.nx-lyr-seg-btn{
  flex:1 1 0%;min-height:34px;border-radius:10px;border:1px solid rgba(255,255,255,0.14);
  background:rgba(255,255,255,0.03);color:#d4d4d8;font-size:11px;font-weight:700;cursor:pointer;
}
.nx-lyr-seg-btn[data-active="true"]{border-color:#22d3ee;background:rgba(34,211,238,0.18);color:#ffffff;}
html[data-nx-console="on"] .nexus-hud-np-art-svg{pointer-events:none!important;}
html[data-nx-console="on"] .nx-lyr-overlay{padding:22px 24px 24px!important;}
html[data-nx-console="on"] .nx-lyr-fs-wrap,html[data-nx-hud="on"] .nx-lyr-fs-wrap,
html[data-nx-console="on"] .nx-lyr-overlay,html[data-nx-hud="on"] .nx-lyr-overlay{
  display:flex!important;opacity:1!important;visibility:visible!important;
}
@keyframes nxLyrCurIn{
  0%{opacity:0.25;transform:translate3d(0,8px,0);}
  100%{opacity:1;transform:translate3d(0,0,0);}
}
@keyframes nxLyrPrevIn{
  0%{opacity:0.2;transform:translate3d(0,5px,0);}
  100%{opacity:0.55;transform:translate3d(0,0,0);}
}
@keyframes nxLyrNextIn{
  0%{opacity:0.25;transform:translate3d(0,6px,0);}
  100%{opacity:0.65;transform:translate3d(0,0,0);}
}
@keyframes nxLyrRuleGrow{
  0%{transform:scaleX(0.35);opacity:0.4;}
  100%{transform:scaleX(1);opacity:1;}
}
.nx-lyr-anim-cur{animation:nxLyrCurIn 220ms ease-out both;}
.nx-lyr-anim-prev{animation:nxLyrPrevIn 200ms ease-out both;}
.nx-lyr-anim-next{animation:nxLyrNextIn 220ms ease-out both;}
.nx-lyr-rule-anim{animation:nxLyrRuleGrow 240ms ease-out both;transform-origin:center;}
.nx-lyr-prog-track{
  width:72%;max-width:220px;height:2px;margin-top:4px;border-radius:9999px;
  background:rgba(255,255,255,0.16);overflow:hidden;pointer-events:none;
}
.nx-lyr-prog-fill{
  width:100%;height:100%;border-radius:9999px;transform-origin:left center;
  transition:transform 220ms linear;
}
</style>`;

  const lyrStyleHeadIdx = html.indexOf('</head>');
  if (lyrStyleHeadIdx === -1) throw new Error('Missing </head> for Step 94 CSS');
  html = html.slice(0, lyrStyleHeadIdx) + lyrStyleCss + html.slice(lyrStyleHeadIdx);

  const lyrHelpersJs = `<script id="nexus-lyric-style-js">
(function(){
  var KEY = 'nexus_lyric_style_v1';
  var DEF = {
    fontStyle: 'default',
    color: '#ffffff',
    size: 'md',
    glow: 'soft',
    backdrop: 'subtle',
    position: 'center',
    uppercase: 'auto',
    italic: false
  };
  var STYLES = [
    { id: 'default', name: 'Modern', sample: 'Neon Sky', font: "'Outfit','DM Sans',system-ui,sans-serif", track: '0.01em', upper: false, weight: 700, desc: 'Clean studio', dualGlow: '', rule: '' },
    { id: 'cyberpunk', name: 'Cyberpunk', sample: 'NIGHT CITY', font: "'Orbitron','JetBrains Mono',sans-serif", track: '0.08em', upper: true, weight: 800, desc: 'Neon chrome', dualGlow: '#22d3ee', rule: 'cyber' },
    { id: 'blade-runner', name: 'Blade Runner', sample: 'TEARS IN RAIN', font: "'JetBrains Mono','Orbitron',monospace", track: '0.13em', upper: true, weight: 600, desc: '2049 noir', dualGlow: '#f59e0b', rule: 'blade' },
    { id: 'roman', name: 'Roman', sample: 'IMPERIUM', font: "'Cinzel','Cormorant Garamond',Georgia,serif", track: '0.12em', upper: true, weight: 700, desc: 'Imperial serif', dualGlow: '#eab308', rule: 'roman' },
    { id: 'classic', name: 'Classic', sample: 'Velvet Verse', font: "'Cormorant Garamond',Georgia,serif", track: '0.02em', upper: false, weight: 700, desc: 'Editorial poetic', dualGlow: '', rule: '' },
    { id: 'mono', name: 'Mono', sample: 'track_01.lrc', font: "'JetBrains Mono',ui-monospace,monospace", track: '0.03em', upper: false, weight: 600, desc: 'Terminal sheet', dualGlow: '', rule: 'mono' }
  ];
  var COLORS = [
    { hex: '#ffffff', name: 'White' },
    { hex: '#ffe600', name: 'Cyber Yellow' },
    { hex: '#22d3ee', name: 'Neon Cyan' },
    { hex: '#f59e0b', name: 'Blade Amber' },
    { hex: '#eab308', name: 'Roman Gold' },
    { hex: '#ff2a85', name: 'Neon Rose' },
    { hex: '#34d399', name: 'Emerald' },
    { hex: '#c084fc', name: 'Violet' },
    { hex: '#93c5fd', name: 'Ice Blue' }
  ];
  function hexRgb(hex){
    var h = String(hex || '#ffffff').replace('#','').trim();
    if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return '255,255,255';
    return parseInt(h.slice(0,2),16)+','+parseInt(h.slice(2,4),16)+','+parseInt(h.slice(4,6),16);
  }
  function sanitizeHex(hex){
    var h = String(hex || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(h)) return h.toLowerCase();
    return DEF.color;
  }
  var _styleTimer = 0;
  var _styleCache = null;
  function load(){
    if (_styleCache) return Object.assign({}, _styleCache);
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) { _styleCache = Object.assign({}, DEF); return Object.assign({}, DEF); }
      var p = JSON.parse(raw) || {};
      var validStyle = STYLES.some(function(s){return s.id === p.fontStyle;}) ? p.fontStyle : DEF.fontStyle;
      var validSize = (p.size==='sm'||p.size==='md'||p.size==='lg'||p.size==='xl') ? p.size : DEF.size;
      var validGlow = (p.glow==='off'||p.glow==='soft'||p.glow==='strong') ? p.glow : DEF.glow;
      var validBg = (p.backdrop==='none'||p.backdrop==='subtle'||p.backdrop==='dark') ? p.backdrop : DEF.backdrop;
      var validPos = (p.position==='upper'||p.position==='center'||p.position==='lower') ? p.position : DEF.position;
      var validCase = (p.uppercase==='auto'||p.uppercase==='on'||p.uppercase==='off') ? p.uppercase : DEF.uppercase;
      _styleCache = {
        fontStyle: validStyle,
        color: sanitizeHex(p.color),
        size: validSize,
        glow: validGlow,
        backdrop: validBg,
        position: validPos,
        uppercase: validCase,
        italic: !!p.italic
      };
      return Object.assign({}, _styleCache);
    } catch (e) {
      _styleCache = Object.assign({}, DEF);
      return Object.assign({}, DEF);
    }
  }
  function save(cfg){
    _styleCache = Object.assign({}, cfg);
    if (_styleTimer) clearTimeout(_styleTimer);
    _styleTimer = setTimeout(function(){
      _styleTimer = 0;
      try { localStorage.setItem(KEY, JSON.stringify(_styleCache)); } catch (e) {}
    }, 180);
  }
  function presetOf(id){
    for (var i=0;i<STYLES.length;i++) if (STYLES[i].id===id) return STYLES[i];
    return STYLES[0];
  }
  function textShadow(cfg, pr, isActive){
    var rgb = hexRgb(cfg.color);
    if (!isActive) return '0 1px 4px rgba(0,0,0,0.88)';
    if (cfg.glow === 'off') return '0 1px 6px rgba(0,0,0,0.95)';
    var alt = pr.dualGlow ? hexRgb(pr.dualGlow) : rgb;
    if (cfg.glow === 'strong') {
      if (pr.id === 'cyberpunk') return '0 1px 6px rgba(0,0,0,0.95), -1px 0 0 rgba(34,211,238,0.6), 0 0 10px rgba('+rgb+',0.88), 0 0 16px rgba('+alt+',0.52)';
      if (pr.id === 'blade-runner') return '0 1px 6px rgba(0,0,0,0.95), 0 0 12px rgba('+rgb+',0.88), 0 0 18px rgba(245,158,11,0.5)';
      if (pr.id === 'roman') return '0 2px 6px rgba(0,0,0,0.95), 0 0 12px rgba('+rgb+',0.72)';
      return '0 1px 6px rgba(0,0,0,0.95), 0 0 12px rgba('+rgb+',0.82)';
    }
    if (pr.id === 'cyberpunk') return '0 1px 5px rgba(0,0,0,0.94), 0 0 7px rgba('+rgb+',0.55)';
    if (pr.id === 'blade-runner') return '0 1px 5px rgba(0,0,0,0.94), 0 0 8px rgba('+rgb+',0.48)';
    if (pr.id === 'roman') return '0 1px 5px rgba(0,0,0,0.94), 0 0 7px rgba('+rgb+',0.4)';
    return '0 1px 5px rgba(0,0,0,0.94), 0 0 7px rgba('+rgb+',0.42)';
  }
  function fontSizeFor(cfg, isActive, ctx){
    var map = {
      card: { sm: [14,10.5], md: [16.5,11.5], lg: [19,12.5], xl: [21,13.5] },
      fs:   { sm: [18,12.5], md: [22,14], lg: [27,15.5], xl: [32,17] },
      sheet:{ sm: [13,12.5], md: [15,14], lg: [17.5,15.5], xl: [20,17] },
      prev: { sm: [15,11], md: [18,12], lg: [21,13], xl: [24,14] }
    };
    var row = (map[ctx] || map.card)[cfg.size] || [16.5,11.5];
    var base = isActive ? row[0] : row[1];
    if (cfg.fontStyle === 'cyberpunk') base *= 0.88;
    else if (cfg.fontStyle === 'blade-runner') base *= 0.88;
    else if (cfg.fontStyle === 'roman') base *= 0.94;
    else if (cfg.fontStyle === 'classic') base *= 1.08;
    else if (cfg.fontStyle === 'mono') base *= 0.9;
    return base.toFixed(1) + 'px';
  }
  function lineCss(cfg, isActive, ctx){
    var pr = presetOf(cfg.fontStyle);
    var rgb = hexRgb(cfg.color);
    var upper = cfg.uppercase === 'on' ? 'uppercase' : cfg.uppercase === 'off' ? 'none' : (pr.upper ? 'uppercase' : 'none');
    var color = isActive ? cfg.color : (ctx === 'sheet' ? 'rgba('+rgb+',0.58)' : 'rgba(255,255,255,0.68)');
    if (!isActive && ctx === 'sheet' && cfg.color.toLowerCase() === '#ffffff') color = 'rgba(228,228,231,0.72)';
    return {
      fontFamily: pr.font,
      letterSpacing: isActive ? pr.track : '0.02em',
      textTransform: upper,
      fontStyle: cfg.italic ? 'italic' : (pr.id === 'classic' && isActive ? 'italic' : 'normal'),
      fontWeight: isActive ? pr.weight : 500,
      fontSize: fontSizeFor(cfg, isActive, ctx),
      color: color,
      textShadow: ctx === 'sheet' && !isActive ? 'none' : textShadow(cfg, pr, isActive),
      lineHeight: pr.id === 'cyberpunk' || pr.id === 'blade-runner' ? '1.38' : '1.32'
    };
  }
  function cardBg(cfg){
    if (cfg.backdrop === 'none') return 'linear-gradient(to top, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.08) 45%, rgba(0,0,0,0) 100%)';
    if (cfg.backdrop === 'dark') return 'linear-gradient(to top, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.68) 55%, rgba(0,0,0,0.28) 100%)';
    return 'linear-gradient(to top, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.42) 52%, rgba(0,0,0,0.06) 100%)';
  }
  function fsBoxStyle(cfg){
    var rgb = hexRgb(cfg.color);
    if (cfg.backdrop === 'none') return { background: 'transparent', border: '1px solid transparent', boxShadow: 'none' };
    if (cfg.backdrop === 'dark') return { background: 'rgba(4,6,12,0.78)', border: '1px solid rgba('+rgb+',0.28)', boxShadow: '0 10px 32px rgba(0,0,0,0.55)' };
    return { background: 'rgba(4,6,12,0.44)', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 8px 24px rgba(0,0,0,0.28)' };
  }
  function ruleBg(cfg){
    var pr = presetOf(cfg.fontStyle);
    var rgb = hexRgb(cfg.color);
    if (pr.id === 'cyberpunk') return 'linear-gradient(90deg, transparent, #22d3ee 28%, rgba('+rgb+',0.95) 50%, #ff2a85 72%, transparent)';
    if (pr.id === 'blade-runner') return 'linear-gradient(90deg, transparent, rgba(245,158,11,0.85) 35%, rgba('+rgb+',0.95) 50%, rgba(34,211,238,0.85) 65%, transparent)';
    if (pr.id === 'roman') return 'linear-gradient(90deg, transparent, rgba('+rgb+',0.9), transparent)';
    return '';
  }
  var OFF_KEY = 'nexus_lyric_offsets_v1';
  var _offCache = null;
  var _offTimer = 0;
  function loadOffsets(){
    if (_offCache) return _offCache;
    try {
      var raw = localStorage.getItem(OFF_KEY);
      var obj = raw ? JSON.parse(raw) : {};
      _offCache = obj && typeof obj === 'object' ? obj : {};
    } catch (e) { _offCache = {}; }
    return _offCache;
  }
  function getOffset(trackId){
    if (!trackId) return 0;
    var v = Number(loadOffsets()[String(trackId)]);
    return isFinite(v) ? Math.max(-30, Math.min(30, v)) : 0;
  }
  function setOffset(trackId, sec){
    if (!trackId) return 0;
    var map = loadOffsets();
    var v = Math.round(Math.max(-30, Math.min(30, Number(sec) || 0)) * 100) / 100;
    if (Math.abs(v) < 0.01) { delete map[String(trackId)]; v = 0; }
    else map[String(trackId)] = v;
    if (_offTimer) clearTimeout(_offTimer);
    _offTimer = setTimeout(function(){
      _offTimer = 0;
      try { localStorage.setItem(OFF_KEY, JSON.stringify(_offCache)); } catch (e) {}
    }, 180);
    return v;
  }
  window.__NX_LYR_STYLE__ = {
    DEF: DEF,
    STYLES: STYLES,
    COLORS: COLORS,
    load: load,
    save: save,
    getOffset: getOffset,
    setOffset: setOffset,
    presetOf: presetOf,
    hexRgb: hexRgb,
    lineCss: lineCss,
    cardBg: cardBg,
    fsBoxStyle: fsBoxStyle,
    ruleBg: ruleBg
  };
})();
</script>`;

  const lyrJsHeadIdx = html.indexOf('</head>');
  if (lyrJsHeadIdx === -1) throw new Error('Missing </head> for Step 94 JS');
  html = html.slice(0, lyrJsHeadIdx) + lyrHelpersJs + html.slice(lyrJsHeadIdx);

  // 94a. Add nxLyrStyle & nxLyrStyleOpen state right beside nxArtLyrics
  const st94Orig =
    '[nxArtLyrics,nxSetArtLyrics]=(0,L.useState)(()=>{try{return localStorage.getItem(`nexus_artwork_lyrics_v1`)!==`0`}catch{return!0}}),';
  const st94Patch =
    st94Orig +
    '[nxLyrStyle,nxSetLyrStyle]=(0,L.useState)(()=>window.__NX_LYR_STYLE__?window.__NX_LYR_STYLE__.load():{fontStyle:`default`,color:`#ffffff`,size:`md`,glow:`soft`,backdrop:`subtle`,position:`center`,uppercase:`auto`,italic:!1}),' +
    '[nxLyrStyleOpen,nxSetLyrStyleOpen]=(0,L.useState)(!1),' +
    '[nxLyrOffVer,nxSetLyrOffVer]=(0,L.useState)(0),';
  if (!html.includes(st94Orig)) throw new Error('Missing Step 94 state anchor');
  html = html.replace(st94Orig, st94Patch);

  // 94b. Upgrade nxRenderArtLyrics + add nxRenderFsLyrics + nxUpdateLyrStyle + nxRenderLyrStyleModal
  const helper94Start = html.indexOf('let nxToggleArtLyrics=()=>nxSetArtLyrics');
  const helper94End = html.indexOf('let ga=()=>{ee(', helper94Start);
  if (helper94Start === -1 || helper94End === -1) throw new Error('Missing Step 94 helper range');
  const helper94Patch =
    'let nxUpdateLyrStyle=patch=>nxSetLyrStyle(prev=>{let next={...prev,...patch};window.__NX_LYR_STYLE__&&window.__NX_LYR_STYLE__.save(next);return next}),' +
    'nxResetLyrStyle=()=>{let d=window.__NX_LYR_STYLE__?{...window.__NX_LYR_STYLE__.DEF}:{fontStyle:`default`,color:`#ffffff`,size:`md`,glow:`soft`,backdrop:`subtle`,position:`center`,uppercase:`auto`,italic:!1};window.__NX_LYR_STYLE__&&window.__NX_LYR_STYLE__.save(d),nxSetLyrStyle(d)},' +
    'nxLyrApi=window.__NX_LYR_STYLE__,' +
    'nxLyrPr=nxLyrApi?nxLyrApi.presetOf(nxLyrStyle.fontStyle):{id:`default`,name:`Modern`,rule:``},' +
    'nxLyrSheetCss=isAct=>nxLyrApi?nxLyrApi.lineCss(nxLyrStyle,isAct,`sheet`):{},' +
    'nxToggleArtLyrics=()=>nxSetArtLyrics(prev=>{let next=!prev;try{localStorage.setItem(`nexus_artwork_lyrics_v1`,next?`1`:`0`)}catch{}return next}),' +
    'nxNonEmptyMemo=(0,L.useMemo)(()=>{let list=[],idxMap=Object.create(null);if(ma&&ma.lines){for(let i=0;i<ma.lines.length;i++){let ln=ma.lines[i];if(ln&&ln.text&&ln.text.trim()){idxMap[i]=list.length;list.push(ln.text)}}}return{list,idxMap}},[ma]),' +
    'nxGetOffset=()=>nxLyrApi&&nxLyrApi.getOffset&&aa?nxLyrApi.getOffset(aa.id):0,' +
    'nxNudgeOffset=delta=>{if(!aa||!nxLyrApi||!nxLyrApi.setOffset)return;let cur=nxLyrApi.getOffset(aa.id),next=delta===0?0:cur+delta;let saved=nxLyrApi.setOffset(aa.id,next);nxSetLyrOffVer(v=>v+1);if(ma&&ma.hasTimestamps){let adj=Math.max(0,__nxReadLiveAudioSec(f,nxTickRef.current,d)+saved),np=SE(ma.lines,adj);nxSetLiveIdx(prev=>prev.p===np?prev:{...prev,p:np})}},' +
    'nxGetLyricSlice=()=>{if(!aa||!nxNonEmptyMemo.list.length)return null;let list=nxNonEmptyMemo.list,idxMap=nxNonEmptyMemo.idxMap,rawSec=__nxReadLiveAudioSec(f,nxTickRef.current,d),offSec=nxGetOffset(),curSec=Math.max(0,rawSec+offSec),dur=sa>0?sa:(Number(aa.duration)||0),scale=dur>0?Math.max(0,Math.min(1,rawSec/dur)):0,curPos=-1,prevTxt=``,curTxt=``,nextTxt=``;if(ma.hasTimestamps){let actIdx=nxLiveIdx.p;if(actIdx<0&&curSec>0)actIdx=SE(ma.lines,curSec);if(Math.abs(offSec)>0.01)actIdx=SE(ma.lines,curSec);curPos=actIdx>=0&&idxMap[actIdx]!==void 0?idxMap[actIdx]:-1;if(curPos>=0){prevTxt=curPos>0?list[curPos-1]:``;curTxt=list[curPos];nextTxt=curPos+1<list.length?list[curPos+1]:``}else{curTxt=``;nextTxt=list[0]}}else{if(dur>0){let introPad=Math.min(14,dur*0.1),outroPad=Math.min(10,dur*0.07),span=Math.max(1,dur-introPad-outroPad);if(curSec<introPad){curPos=-1;prevTxt=``;curTxt=``;nextTxt=list[0]}else{let prog=Math.max(0,Math.min(0.9999,(curSec-introPad)/span));curPos=Math.min(list.length-1,Math.floor(prog*list.length));prevTxt=curPos>0?list[curPos-1]:``;curTxt=list[curPos];nextTxt=curPos+1<list.length?list[curPos+1]:``}}else{curPos=0;prevTxt=``;curTxt=list[0];nextTxt=list.length>1?list[1]:``}}return{list,hasTs:!!ma.hasTimestamps,offSec,curPos,scale,prevTxt,curTxt,nextTxt}},' +
    'nxRenderArtLyrics=isPc=>{if(!nxArtLyrics)return null;let sl=nxGetLyricSlice();if(!sl)return null;let openLyr=()=>{isPc?Gr(`lyrics`):Fi(aa,!1)};let rule=nxLyrApi?nxLyrApi.ruleBg(nxLyrStyle):``;let rk=String(aa.id||``)+`-`+String(sl.curPos)+`-`+String(nxLyrOffVer);return(0,$.jsxs)(`div`,{onClick:e=>{e.stopPropagation(),openLyr()},role:`button`,tabIndex:0,"aria-label":`Open full lyrics`,onKeyDown:e=>{(e.key===`Enter`||e.key===` `)&&(e.preventDefault(),e.stopPropagation(),openLyr())},className:`nx-lyr-overlay`,style:{background:nxLyrApi?nxLyrApi.cardBg(nxLyrStyle):`linear-gradient(to top,rgba(0,0,0,0.85),transparent)`},children:[(0,$.jsxs)(`div`,{className:`nx-lyr-line-box flex flex-col items-center justify-end gap-1.5 pb-1`,children:[sl.prevTxt&&(0,$.jsx)(`p`,{className:`nx-lyr-anim-prev max-w-full truncate`,style:{...(nxLyrApi?nxLyrApi.lineCss(nxLyrStyle,!1,`card`):{}),opacity:0.55},children:sl.prevTxt},`cp-`+rk),sl.curTxt?(0,$.jsxs)($.Fragment,{children:[rule&&nxLyrPr.id===`roman`&&(0,$.jsx)(`span`,{className:`nx-lyr-active-rule nx-lyr-rule-anim`,style:{background:rule}},`cr1-`+rk),(0,$.jsx)(`p`,{className:`nx-lyr-anim-cur max-w-full break-words`,style:nxLyrApi?nxLyrApi.lineCss(nxLyrStyle,!0,`card`):{},children:nxLyrPr.id===`mono`?`▸ `+sl.curTxt:sl.curTxt},`cc-`+rk),rule&&(0,$.jsx)(`span`,{className:`nx-lyr-active-rule nx-lyr-rule-anim`,style:{background:rule}},`cr2-`+rk)]}):(0,$.jsx)(`p`,{className:`font-mono text-[11px] uppercase tracking-widest`,style:{color:nxLyrStyle.color,opacity:0.75},children:`♪`}),sl.nextTxt&&(0,$.jsx)(`p`,{className:`nx-lyr-anim-next max-w-full line-clamp-2`,style:{...(nxLyrApi?nxLyrApi.lineCss(nxLyrStyle,!1,`card`):{}),opacity:0.65},children:sl.nextTxt},`cn-`+rk),sl.scale>0&&(0,$.jsx)(`div`,{className:`nx-lyr-prog-track`,children:(0,$.jsx)(`div`,{className:`nx-lyr-prog-fill`,style:{transform:`scaleX(`+sl.scale.toFixed(4)+`)`,backgroundColor:nxLyrStyle.color}})})]})]})},' +
    'nxRenderFsLyrics=()=>{if(!nxArtLyrics)return null;let sl=nxGetLyricSlice();if(!sl)return null;let posCls=nxLyrStyle.position===`upper`?`justify-start pt-4`:nxLyrStyle.position===`lower`?`justify-end pb-4`:`justify-center`;let rule=nxLyrApi?nxLyrApi.ruleBg(nxLyrStyle):``;let boxSt=nxLyrApi?nxLyrApi.fsBoxStyle(nxLyrStyle):{};let rk=String(aa.id||``)+`-`+String(sl.curPos)+`-`+String(nxLyrOffVer);return(0,$.jsx)(`div`,{className:`nx-lyr-fs-wrap ${posCls}`,children:(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`nx-lyr-fs-inner`,style:boxSt,children:[sl.prevTxt&&(0,$.jsx)(`p`,{className:`nx-lyr-anim-prev max-w-full line-clamp-2`,style:{...(nxLyrApi?nxLyrApi.lineCss(nxLyrStyle,!1,`fs`):{}),opacity:0.54},children:sl.prevTxt},`fp-`+rk),sl.curTxt?(0,$.jsxs)($.Fragment,{children:[rule&&(nxLyrPr.id===`roman`||nxLyrPr.id===`blade-runner`)&&(0,$.jsx)(`span`,{className:`nx-lyr-active-rule nx-lyr-rule-anim`,style:{background:rule}},`fr1-`+rk),(0,$.jsx)(`p`,{className:`nx-lyr-anim-cur max-w-full break-words`,style:nxLyrApi?nxLyrApi.lineCss(nxLyrStyle,!0,`fs`):{},children:nxLyrPr.id===`mono`?`▸ `+sl.curTxt:sl.curTxt},`fc-`+rk),rule&&(0,$.jsx)(`span`,{className:`nx-lyr-active-rule nx-lyr-rule-anim`,style:{background:rule}},`fr2-`+rk)]}):(0,$.jsx)(`p`,{className:`font-mono text-sm uppercase tracking-[0.25em]`,style:{color:nxLyrStyle.color,opacity:0.8},children:`♪`}),sl.nextTxt&&(0,$.jsx)(`p`,{className:`nx-lyr-anim-next max-w-full line-clamp-2`,style:{...(nxLyrApi?nxLyrApi.lineCss(nxLyrStyle,!1,`fs`):{}),opacity:0.62},children:sl.nextTxt},`fn-`+rk),sl.scale>0&&(0,$.jsx)(`div`,{className:`nx-lyr-prog-track`,children:(0,$.jsx)(`div`,{className:`nx-lyr-prog-fill`,style:{transform:`scaleX(`+sl.scale.toFixed(4)+`)`,backgroundColor:nxLyrStyle.color}})})]})})},' +
    'nxRenderLyrStyleModal=()=>{if(!nxLyrStyleOpen||!nxLyrApi)return null;let sl=nxGetLyricSlice(),pvPrev=(sl&&sl.prevTxt)||`In the neon rain we stand`,pvCur=(sl&&sl.curTxt)||(sl&&sl.list&&sl.list[0])||nxLyrPr.sample||`Lost inside the midnight signal`,pvNext=(sl&&sl.nextTxt)||`Echoes fading through the haze`,rule=nxLyrApi.ruleBg(nxLyrStyle),acc=nxLyrStyle.color,offVal=nxGetOffset(),offLbl=(offVal>0?`+`:``)+offVal.toFixed(1)+`s`;return(0,$.jsx)(`div`,{className:`nx-lyr-modal-bg`,onClick:e=>{e.stopPropagation(),nxSetLyrStyleOpen(!1)},role:`dialog`,"aria-modal":`true`,"aria-label":`Lyrics Style Studio`,children:(0,$.jsxs)(`div`,{className:`nx-lyr-modal-card`,onClick:e=>e.stopPropagation(),children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between border-b border-white/10 px-4 py-3`,children:[(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`h3`,{className:`text-sm font-bold tracking-wide text-white`,children:`Lyrics Style Studio`}),(0,$.jsx)(`p`,{className:`text-[11px] text-zinc-400`,children:`Writing style, color, glow & timing sync`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrStyleOpen(!1),"aria-label":`Close style studio`,className:`flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-4 w-4`})})]}),(0,$.jsxs)(`div`,{className:`steady-scroll flex-1 space-y-4 overflow-y-auto px-4 py-3.5`,children:[(0,$.jsxs)(`div`,{className:`relative flex min-h-[118px] flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl border border-white/15 p-4 text-center`,style:{background:`radial-gradient(circle at 50% 35%, rgba(${nxLyrApi.hexRgb(acc)},0.22), rgba(5,8,14,0.96) 72%)`},children:[(0,$.jsx)(`p`,{className:`max-w-full truncate`,style:{...nxLyrApi.lineCss(nxLyrStyle,!1,`prev`),opacity:0.55},children:pvPrev}),rule&&(nxLyrPr.id===`roman`||nxLyrPr.id===`blade-runner`)&&(0,$.jsx)(`span`,{className:`nx-lyr-active-rule`,style:{background:rule}}),(0,$.jsx)(`p`,{className:`max-w-full break-words`,style:nxLyrApi.lineCss(nxLyrStyle,!0,`prev`),children:nxLyrPr.id===`mono`?`▸ `+pvCur:pvCur}),rule&&(0,$.jsx)(`span`,{className:`nx-lyr-active-rule`,style:{background:rule}}),(0,$.jsx)(`p`,{className:`max-w-full truncate`,style:{...nxLyrApi.lineCss(nxLyrStyle,!1,`prev`),opacity:0.65},children:pvNext})]}),aa&&(0,$.jsxs)(`div`,{className:`space-y-1.5 rounded-xl border border-white/12 bg-white/[0.04] p-3`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between`,children:[(0,$.jsx)(`span`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Timing vs Singer`}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] font-bold`,style:{color:offVal!==0?acc:`#a1a1aa`},children:offLbl})]}),(0,$.jsx)(`p`,{className:`text-[10px] text-zinc-400`,children:`Lyrics too fast? Tap − to wait for the singer.`}),(0,$.jsx)(`div`,{className:`flex flex-wrap gap-1 pt-0.5`,children:[[-2,`-2s`],[-1,`-1s`],[-0.5,`-.5s`],[0,`0s`],[0.5,`+.5s`],[1,`+1s`],[2,`+2s`]].map(([dl,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxNudgeOffset(dl),"data-active":dl===0&&Math.abs(offVal)<0.01?`true`:`false`,className:`nx-lyr-seg-btn`,style:{minHeight:`32px`,fontSize:`10px`},children:lbl},String(dl)))})]}),(0,$.jsxs)(`div`,{className:`space-y-2`,children:[(0,$.jsx)(`div`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Writing Style`}),(0,$.jsx)(`div`,{className:`nx-lyr-style-grid`,children:nxLyrApi.STYLES.map(st=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({fontStyle:st.id}),"data-active":nxLyrStyle.fontStyle===st.id?`true`:`false`,className:`nx-lyr-style-btn`,style:{"--nx-lyr-sel":acc},children:[(0,$.jsx)(`span`,{className:`w-full truncate text-[12px] leading-tight`,style:{fontFamily:st.font,letterSpacing:st.track,textTransform:st.upper?`uppercase`:`none`,fontWeight:st.weight,color:nxLyrStyle.fontStyle===st.id?acc:`#f4f4f5`},children:st.name}),(0,$.jsx)(`span`,{className:`text-[10px] text-zinc-400`,children:st.desc})]},st.id))})]}),(0,$.jsxs)(`div`,{className:`space-y-2`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between`,children:[(0,$.jsx)(`span`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Lyric Color`}),(0,$.jsx)(`span`,{className:`font-mono text-[10px] uppercase text-zinc-300`,children:nxLyrStyle.color})]}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2`,children:[nxLyrApi.COLORS.map(c=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({color:c.hex}),title:c.name,"aria-label":c.name,"data-active":nxLyrStyle.color.toLowerCase()===c.hex.toLowerCase()?`true`:`false`,className:`nx-lyr-swatch`,style:{backgroundColor:c.hex,"--sw-col":c.hex}},c.hex)),(0,$.jsxs)(`label`,{title:`Custom color picker`,className:`relative flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-2.5 text-[10px] font-bold text-white hover:bg-white/15`,children:[(0,$.jsx)(`span`,{children:`Custom`}),(0,$.jsx)(`input`,{type:`color`,value:nxLyrStyle.color,onChange:e=>nxUpdateLyrStyle({color:e.target.value}),className:`h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0`})]})]})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-3`,children:[(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsx)(`div`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Text Size`}),(0,$.jsx)(`div`,{className:`flex gap-1`,children:[[`sm`,`S`],[`md`,`M`],[`lg`,`L`],[`xl`,`XL`]].map(([id,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({size:id}),"data-active":nxLyrStyle.size===id?`true`:`false`,className:`nx-lyr-seg-btn`,children:lbl},id))})]}),(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsx)(`div`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Neon Glow`}),(0,$.jsx)(`div`,{className:`flex gap-1`,children:[[`off`,`Off`],[`soft`,`Soft`],[`strong`,`Max`]].map(([id,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({glow:id}),"data-active":nxLyrStyle.glow===id?`true`:`false`,className:`nx-lyr-seg-btn`,children:lbl},id))})]})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-3`,children:[(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsx)(`div`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Letter Case`}),(0,$.jsx)(`div`,{className:`flex gap-1`,children:[[`auto`,`Auto`],[`on`,`ABC`],[`off`,`Abc`]].map(([id,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({uppercase:id}),"data-active":nxLyrStyle.uppercase===id?`true`:`false`,className:`nx-lyr-seg-btn`,children:lbl},id))})]}),(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsx)(`div`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Slant`}),(0,$.jsxs)(`div`,{className:`flex gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({italic:!1}),"data-active":!nxLyrStyle.italic?`true`:`false`,className:`nx-lyr-seg-btn`,children:`Normal`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({italic:!0}),"data-active":nxLyrStyle.italic?`true`:`false`,className:`nx-lyr-seg-btn italic`,children:`Italic`})]})]})]}),(0,$.jsxs)(`div`,{className:`grid grid-cols-2 gap-3`,children:[(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsx)(`div`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Backdrop`}),(0,$.jsx)(`div`,{className:`flex gap-1`,children:[[`none`,`None`],[`subtle`,`Soft`],[`dark`,`Dark`]].map(([id,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({backdrop:id}),"data-active":nxLyrStyle.backdrop===id?`true`:`false`,className:`nx-lyr-seg-btn`,children:lbl},id))})]}),(0,$.jsxs)(`div`,{className:`space-y-1.5`,children:[(0,$.jsx)(`div`,{className:`text-[10px] font-bold uppercase tracking-widest text-zinc-400`,children:`Art Position`}),(0,$.jsx)(`div`,{className:`flex gap-1`,children:[[`upper`,`Top`],[`center`,`Mid`],[`lower`,`Low`]].map(([id,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxUpdateLyrStyle({position:id}),"data-active":nxLyrStyle.position===id?`true`:`false`,className:`nx-lyr-seg-btn`,children:lbl},id))})]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxToggleArtLyrics(),className:`flex w-full items-center justify-between rounded-xl border border-white/15 bg-white/5 px-3.5 py-2.5 text-left text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:[(0,$.jsx)(`span`,{children:`Show lyrics on Artwork & Complete Artwork`}),(0,$.jsx)(`span`,{className:`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${nxArtLyrics?`bg-cyan-500/25 text-cyan-200 border border-cyan-400/50`:`bg-zinc-800 text-zinc-400 border border-zinc-700`}`,children:nxArtLyrics?`ON`:`OFF`})]})]}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2 border-t border-white/10 px-4 py-3`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:nxResetLyrStyle,className:`min-h-[38px] rounded-xl border border-white/15 px-3.5 text-xs font-semibold text-zinc-300 hover:bg-white/10`,children:`Reset`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrStyleOpen(!1),className:`min-h-[38px] flex-1 rounded-xl px-4 text-xs font-bold text-zinc-950`,style:{backgroundColor:acc},children:`Done`})]})]})})};';
  html = html.slice(0, helper94Start) + helper94Patch + html.slice(helper94End);

  // 94c. Complete Artwork (Jn) — place nxRenderFsLyrics() OUTSIDE the Yn-controlled HUD container so tapping HUD NEVER hides lyrics!
  const fsSpaceOrig = '(0,$.jsx)(`div`,{className:`min-h-[120px] flex-1`}),';
  const fsSpacePatch = 'nxRenderFsLyrics()||(0,$.jsx)(`div`,{className:`min-h-[120px] flex-1`}),';
  if (!html.includes(fsSpaceOrig)) throw new Error('Missing Step 94 Jn spacer anchor');
  html = html.replace(fsSpaceOrig, fsSpacePatch);

  // 94d. Put Artwork Lyrics toggle & Lyrics Style & Color inside the three-dots menu (Rn) and Complete Artwork menu (er) instead of floating over artwork
  const fsMenuLyrOrig =
    'type:`button`,onClick:()=>{tr(!1),Fi(aa,!1)},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Be,{className:`h-4 w-4 text-amber-300`}),(0,$.jsx)(`span`,{children:`Lyrics`})]}),';
  const fsMenuLyrPatch =
    fsMenuLyrOrig +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),nxToggleArtLyrics()},className:`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-2.5`,children:[(0,$.jsx)(Be,{className:`h-4 w-4 text-cyan-300`}),(0,$.jsx)(`span`,{children:`Artwork Lyrics`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold ${nxArtLyrics?`text-cyan-300`:`text-zinc-500`}`,children:nxArtLyrics?`ON`:`OFF`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),nxSetLyrStyleOpen(!0)},className:`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-2.5`,children:[(0,$.jsx)(St,{className:`h-4 w-4`,style:{color:nxLyrStyle.color}}),(0,$.jsx)(`span`,{children:`Lyrics Style & Color`})]}),(0,$.jsx)(`span`,{className:`truncate text-[10px] font-semibold`,style:{color:nxLyrStyle.color},children:nxLyrPr.name})]}),';
  if (!html.includes(fsMenuLyrOrig)) throw new Error('Missing Step 94d Complete Artwork menu Lyrics anchor');
  html = html.replace(fsMenuLyrOrig, fsMenuLyrPatch);

  const dotsMenuLyrOrig =
    'className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Be,{className:`h-4 w-4 text-amber-400`}),(0,$.jsx)(`span`,{children:(qt=Y(Ln).lyrics)!=null&&qt.trim()?`Lyrics (View / Edit)`:`Add Lyrics`})]}),';
  const dotsMenuLyrPatch =
    dotsMenuLyrOrig +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxToggleArtLyrics(),Rn(null)},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(Be,{className:`h-4 w-4 text-cyan-400`}),(0,$.jsx)(`span`,{children:`Artwork Lyrics`})]}),(0,$.jsx)(`span`,{className:`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${nxArtLyrics?`border-cyan-400/50 bg-cyan-500/20 text-cyan-200`:`border-zinc-700 bg-zinc-800 text-zinc-400`}`,children:nxArtLyrics?`ON`:`OFF`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Rn(null),nxSetLyrStyleOpen(!0)},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(St,{className:`h-4 w-4`,style:{color:nxLyrStyle.color}}),(0,$.jsx)(`span`,{children:`Lyrics Style & Color`})]}),(0,$.jsxs)(`span`,{className:`flex items-center gap-1.5 text-xs font-semibold`,style:{color:nxLyrStyle.color},children:[(0,$.jsx)(`span`,{className:`inline-block h-2.5 w-2.5 rounded-full border border-white/30`,style:{backgroundColor:nxLyrStyle.color}}),(0,$.jsx)(`span`,{children:nxLyrPr.name})]})]}),';
  if (!html.includes(dotsMenuLyrOrig)) throw new Error('Missing Step 94d three-dots menu Lyrics anchor');
  html = html.replace(dotsMenuLyrOrig, dotsMenuLyrPatch);

  // 94e. Add Style button to Mobile Lyrics modal toolbar
  const mobToolOrig =
    'title:`Import .lrc or .txt lyrics file`,children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`.lrc`})]}),';
  const mobToolPatch =
    mobToolOrig +
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrStyleOpen(!0),title:`Customize lyric style & color`,className:`flex h-9 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold whitespace-nowrap hover:bg-white/10`,style:{borderColor:`rgba(${nxLyrApi?nxLyrApi.hexRgb(nxLyrStyle.color):`255,255,255`},0.45)`,color:nxLyrStyle.color,backgroundColor:`rgba(255,255,255,0.04)`},children:(0,$.jsx)(`span`,{children:`Style`})}),';
  if (!html.includes(mobToolOrig)) throw new Error('Missing Step 94 mobile toolbar anchor');
  html = html.replace(mobToolOrig, mobToolPatch);

  // 94f. Add Style button to PC Lyrics panel toolbar
  const pcToolOrig =
    'title:`Import .lrc or .txt`,children:[(0,$.jsx)(Zt,{className:`h-3 w-3`}),(0,$.jsx)(`span`,{children:`.lrc`})]}),';
  const pcToolPatch =
    pcToolOrig +
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetLyrStyleOpen(!0),title:`Customize lyric style & color`,className:`flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-semibold whitespace-nowrap hover:bg-white/10`,style:{borderColor:`rgba(${nxLyrApi?nxLyrApi.hexRgb(nxLyrStyle.color):`255,255,255`},0.45)`,color:nxLyrStyle.color,backgroundColor:`rgba(255,255,255,0.04)`},children:(0,$.jsx)(`span`,{children:`Style`})}),';
  if (!html.includes(pcToolOrig)) throw new Error('Missing Step 94 PC toolbar anchor');
  html = html.replace(pcToolOrig, pcToolPatch);

  // 94g. Apply chosen writing style & color to Mobile Lyrics modal lines (synced & plain)
  const mobLineOrig =
    'className:`flex w-full items-baseline gap-2.5 rounded-xl px-3 py-2 text-left transition-colors duration-75 ${n?`bg-amber-500/20 text-white`:`text-zinc-300 hover:bg-zinc-900/90 hover:text-white`}`,children:[(0,$.jsx)(`span`,{className:`shrink-0 font-mono text-[11px] tabular-nums ${n?`font-semibold text-amber-300`:`text-zinc-500`}`,children:Ni(e.timeSec)}),(0,$.jsx)(`span`,{className:`text-sm leading-relaxed ${n?`font-semibold text-white`:`text-zinc-200`}`,children:e.text})]}';
  const mobLinePatch =
    'className:`flex w-full items-baseline gap-2.5 rounded-xl px-3 py-2 text-left transition-colors duration-75 ${n?`border-l-2`:`hover:bg-zinc-900/90`}`,style:n?{backgroundColor:`rgba(${nxLyrApi?nxLyrApi.hexRgb(nxLyrStyle.color):`255,255,255`},0.14)`,borderColor:nxLyrStyle.color}:void 0,children:[(0,$.jsx)(`span`,{className:`shrink-0 font-mono text-[11px] tabular-nums`,style:{color:n?nxLyrStyle.color:`#71717a`,fontWeight:n?700:400},children:Ni(e.timeSec)}),(0,$.jsx)(`span`,{className:`leading-relaxed break-words`,style:nxLyrSheetCss(n),children:n&&nxLyrPr.id===`mono`?`▸ `+e.text:e.text})]}';
  if (!html.includes(mobLineOrig)) throw new Error('Missing Step 94 mobile synced line anchor');
  html = html.replace(mobLineOrig, mobLinePatch);

  const mobPlainOrig = 'className:`px-2 py-0.5 text-[15px] leading-relaxed text-zinc-200`,children:e.text}';
  const mobPlainPatch = 'className:`px-2 py-1 leading-relaxed break-words`,style:nxLyrSheetCss(!0),children:e.text}';
  if (!html.includes(mobPlainOrig)) throw new Error('Missing Step 94 mobile plain line anchor');
  html = html.replace(mobPlainOrig, mobPlainPatch);

  // 94h. Apply chosen writing style & color to PC Lyrics panel lines (synced & plain)
  const pcLineOrig =
    'className:`flex w-full items-baseline gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-75 ${n?`bg-white/15`:`hover:bg-white/10`}`,children:[(0,$.jsx)(`span`,{className:`shrink-0 font-mono text-[11px] tabular-nums`,style:{color:n?X.accentLight:Z.mutedText},children:Ni(e.timeSec)}),(0,$.jsx)(`span`,{className:`text-[15px] leading-relaxed ${n?`font-semibold`:`opacity-80`}`,style:{color:Z.text},children:e.text})]}';
  const pcLinePatch =
    'className:`flex w-full items-baseline gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-75 ${n?`border-l-2`:`hover:bg-white/10`}`,style:n?{backgroundColor:`rgba(${nxLyrApi?nxLyrApi.hexRgb(nxLyrStyle.color):`255,255,255`},0.16)`,borderColor:nxLyrStyle.color}:void 0,children:[(0,$.jsx)(`span`,{className:`shrink-0 font-mono text-[11px] tabular-nums`,style:{color:n?nxLyrStyle.color:Z.mutedText,fontWeight:n?700:400},children:Ni(e.timeSec)}),(0,$.jsx)(`span`,{className:`leading-relaxed break-words`,style:nxLyrSheetCss(n),children:n&&nxLyrPr.id===`mono`?`▸ `+e.text:e.text})]}';
  if (!html.includes(pcLineOrig)) throw new Error('Missing Step 94 PC synced line anchor');
  html = html.replace(pcLineOrig, pcLinePatch);

  const pcPlainOrig = 'className:`px-2 py-0.5 text-[15px] leading-relaxed`,style:{color:Z.text},children:e.text}';
  const pcPlainPatch = 'className:`px-2 py-1 leading-relaxed break-words`,style:nxLyrSheetCss(!0),children:e.text}';
  if (!html.includes(pcPlainOrig)) throw new Error('Missing Step 94 PC plain line anchor');
  html = html.replace(pcPlainOrig, pcPlainPatch);

  // 94i. Mount the Lyrics Style Studio modal cleanly above Now Playing, Complete Artwork & Lyrics sheets
  const modalMountOrig = '(0,$.jsx)(uE,{entry:ni,videoPlaylist:na,';
  const modalMountPatch = 'nxRenderLyrStyleModal(),(0,$.jsx)(uE,{entry:ni,videoPlaylist:na,';
  if (!html.includes(modalMountOrig)) throw new Error('Missing Step 94 modal mount anchor');
  html = html.replace(modalMountOrig, modalMountPatch);

  // Step 95: Full Notepad & To-do experience alongside Artists & Albums (no mic, localStorage + Backup safe)
  const notesCss = `<style id="nexus-notes-css">
.nx-np-root{display:flex;flex-direction:column;height:100%;min-height:0;background:#000000;color:#f4f4f5;position:relative;}
.nx-np-scroll{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;}
.nx-np-header-btn{display:inline-flex;align-items:center;gap:8px;font-size:24px;font-weight:700;letter-spacing:-0.02em;color:#f4f4f5;background:transparent;border:0;padding:4px 0;cursor:pointer;}
.nx-np-search-wrap{display:flex;align-items:center;gap:10px;border-radius:16px;background:#1a1a1c;padding:11px 14px;border:1px solid rgba(255,255,255,0.04);}
.nx-np-search{flex:1;min-width:0;background:transparent;border:0;outline:none;color:#f4f4f5;font-size:15px;}
.nx-np-search::placeholder{color:#8e8e93;}
.nx-np-card{display:flex;align-items:center;justify-content:space-between;gap:14px;width:100%;border-radius:20px;background:#1a1a1c;padding:18px 18px;text-align:left;border:1px solid rgba(255,255,255,0.04);cursor:pointer;transition:background-color 120ms ease;}
.nx-np-card:active,.nx-np-card:hover{background:#232327;}
.nx-np-thumb{width:64px;height:64px;border-radius:14px;object-fit:cover;flex-shrink:0;background:#0d0d0f;border:1px solid rgba(255,255,255,0.08);}
.nx-np-folder-menu{position:absolute;left:16px;top:52px;z-index:45;min-width:210px;max-width:290px;border-radius:16px;background:#1f1f23;border:1px solid rgba(255,255,255,0.12);box-shadow:0 16px 40px rgba(0,0,0,0.75);padding:6px;overflow:hidden;}
.nx-np-menu-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;border-radius:11px;padding:10px 12px;font-size:14px;color:#e4e4e7;text-align:left;background:transparent;border:0;cursor:pointer;}
.nx-np-menu-item:hover,.nx-np-menu-item[data-active="true"]{background:rgba(59,130,246,0.16);color:#93c5fd;}
.nx-np-fab{position:absolute;right:20px;bottom:78px;z-index:35;width:58px;height:58px;border-radius:9999px;background:#2a2a2e;color:#3b82f6;display:flex;align-items:center;justify-content:center;border:1px solid rgba(255,255,255,0.08);box-shadow:0 10px 28px rgba(0,0,0,0.65);cursor:pointer;transition:transform 120ms ease,background-color 120ms ease;}
.nx-np-fab:active{transform:scale(0.93);background:#34343a;}
.nx-np-botbar{display:flex;align-items:center;justify-content:space-around;height:62px;flex-shrink:0;background:#0a0a0c;border-top:1px solid rgba(255,255,255,0.07);}
.nx-np-bottab{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-width:96px;padding:6px 12px;font-size:11px;font-weight:600;color:#8e8e93;background:transparent;border:0;cursor:pointer;}
.nx-np-bottab[data-active="true"]{color:#3b82f6;}
.nx-np-editor{position:fixed;inset:0;z-index:94;display:flex;flex-direction:column;background:#141414;color:#f4f4f5;contain:layout style paint;}
.nx-np-ed-top{display:flex;align-items:center;justify-content:space-between;height:56px;padding:0 10px 0 8px;flex-shrink:0;}
.nx-np-ed-ic{display:flex;align-items:center;justify-content:center;width:42px;height:42px;border-radius:9999px;color:#e4e4e7;background:transparent;border:0;cursor:pointer;}
.nx-np-ed-ic:disabled{opacity:0.32;cursor:default;}
.nx-np-ed-ic:not(:disabled):active,.nx-np-ed-ic:not(:disabled):hover{background:rgba(255,255,255,0.09);}
.nx-np-folder-pill{display:inline-flex;align-items:center;gap:7px;border-radius:9999px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.03);padding:6px 14px;font-size:13px;font-weight:500;color:#d4d4d8;cursor:pointer;}
.nx-np-title{width:100%;background:transparent;border:0;outline:none;color:#ffffff;font-size:26px;font-weight:600;line-height:1.25;padding:6px 0 4px;caret-color:#3b82f6;}
.nx-np-title::placeholder{color:#71717a;}
.nx-np-body{width:100%;min-height:240px;flex:1;background:transparent;border:0;outline:none;resize:none;color:#e4e4e7;line-height:1.6;padding:8px 0 28px;caret-color:#3b82f6;}
.nx-np-body::placeholder{color:#71717a;}
.nx-np-toolbar{display:flex;align-items:center;justify-content:space-around;height:58px;flex-shrink:0;background:#141414;border-top:1px solid rgba(255,255,255,0.07);padding-bottom:env(safe-area-inset-bottom,0px);}
.nx-np-tool{display:flex;align-items:center;justify-content:center;width:48px;height:44px;border-radius:12px;color:#d4d4d8;background:transparent;border:0;cursor:pointer;}
.nx-np-tool:hover,.nx-np-tool:active,.nx-np-tool[data-active="true"]{color:#3b82f6;background:rgba(59,130,246,0.12);}
.nx-np-subbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 16px;background:#1c1c1f;border-top:1px solid rgba(255,255,255,0.09);flex-shrink:0;}
.nx-np-seg{border-radius:10px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.04);color:#d4d4d8;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;}
.nx-np-seg[data-active="true"]{border-color:#3b82f6;background:rgba(59,130,246,0.22);color:#93c5fd;}
.nx-np-todo-row{display:flex;align-items:center;gap:12px;border-radius:18px;background:#1a1a1c;padding:14px 16px;border:1px solid rgba(255,255,255,0.04);}
.nx-np-chk{width:22px;height:22px;border-radius:9999px;border:2px solid #71717a;display:flex;align-items:center;justify-content:center;flex-shrink:0;background:transparent;cursor:pointer;color:#ffffff;padding:0;}
.nx-np-chk[data-done="true"]{background:#3b82f6;border-color:#3b82f6;}
.nx-np-menu-bg{position:fixed;inset:0;z-index:96;background:transparent;}
.nx-np-ed-menu{position:fixed;right:12px;top:52px;z-index:97;min-width:196px;border-radius:16px;background:#1f1f23;border:1px solid rgba(255,255,255,0.14);box-shadow:0 16px 40px rgba(0,0,0,0.8);padding:6px;}
.nx-np-media-sec{margin-bottom:14px;display:flex;flex-direction:column;gap:8px;}
.nx-np-media-hdr{display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#8e8e93;padding:0 2px;}
.nx-np-media-row{display:flex;align-items:center;gap:11px;border-radius:14px;background:#1f1f23;border:1px solid rgba(255,255,255,0.07);padding:8px 10px;transition:background-color 120ms ease,border-color 120ms ease;}
.nx-np-media-row[data-playing="true"]{border-color:rgba(59,130,246,0.55);background:rgba(59,130,246,0.12);}
.nx-np-media-play{display:flex;min-width:0;flex:1;align-items:center;gap:11px;background:transparent;border:0;padding:0;text-align:left;cursor:pointer;color:inherit;}
.nx-np-mthumb{width:44px;height:44px;border-radius:10px;background:#0d0d0f;border:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0;position:relative;color:#a1a1aa;}
.nx-np-mthumb-vid{width:62px;height:40px;border-radius:9px;}
.nx-np-mthumb img{width:100%;height:100%;object-fit:cover;display:block;}
.nx-np-mthumb-ov{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.36);color:#ffffff;}
.nx-np-media-rm{display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:transparent;border:0;color:#8e8e93;cursor:pointer;flex-shrink:0;font-size:18px;line-height:1;}
.nx-np-media-rm:hover,.nx-np-media-rm:active{background:rgba(255,255,255,0.09);color:#f4f4f5;}
.nx-np-picker-bg{position:fixed;inset:0;z-index:98;background:rgba(0,0,0,0.72);display:flex;align-items:flex-end;justify-content:center;}
@media (min-width:640px){.nx-np-picker-bg{align-items:center;padding:20px;}}
.nx-np-picker{width:100%;max-width:560px;height:82vh;max-height:700px;display:flex;flex-direction:column;border-radius:24px 24px 0 0;background:#161618;border:1px solid rgba(255,255,255,0.12);overflow:hidden;color:#f4f4f5;}
@media (min-width:640px){.nx-np-picker{border-radius:24px;height:76vh;}}
.nx-np-ptabs{display:flex;gap:6px;padding:4px;border-radius:14px;background:#0d0d0f;border:1px solid rgba(255,255,255,0.06);}
.nx-np-ptab{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;border-radius:10px;padding:8px 10px;font-size:13px;font-weight:600;color:#a1a1aa;background:transparent;border:0;cursor:pointer;}
.nx-np-ptab[data-active="true"]{background:#252529;color:#ffffff;}
.nx-np-prow{display:flex;align-items:center;gap:11px;width:100%;border-radius:14px;padding:9px 10px;background:transparent;border:1px solid transparent;text-align:left;cursor:pointer;color:inherit;}
.nx-np-prow:hover,.nx-np-prow:active{background:rgba(255,255,255,0.06);}
.nx-np-prow[data-added="true"]{background:rgba(59,130,246,0.12);border-color:rgba(59,130,246,0.34);}
.nx-np-pchk{width:26px;height:26px;border-radius:9999px;border:1.5px solid #52525b;display:flex;align-items:center;justify-content:center;flex-shrink:0;color:#d4d4d8;font-size:15px;font-weight:600;}
.nx-np-pchk[data-added="true"]{background:#3b82f6;border-color:#3b82f6;color:#ffffff;}
</style>`;
  const notesHeadIdx = html.indexOf('</head>');
  if (notesHeadIdx === -1) throw new Error('Missing </head> for Step 95 Notes CSS');
  html = html.slice(0, notesHeadIdx) + notesCss + html.slice(notesHeadIdx);

  const notesJs = `<script id="nexus-notes-js">
(function(){
  var KEY = 'nexus_player_notes_v1';
  var TODO_KEY = 'nexus_player_todos_v1';
  var FOLD_KEY = 'nexus_player_note_folders_v1';
  var _cache = null, _todoCache = null, _foldCache = null;
  var _t1 = 0, _t2 = 0;

  function normSongs(arr, legacyId, legacyTitle, legacyArtist){
    var seen = {};
    var out = [];
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length && out.length < 30; i++) {
        var sg = arr[i];
        if (!sg || typeof sg.id !== 'string' || !sg.id || seen[sg.id]) continue;
        seen[sg.id] = 1;
        out.push({
          id: sg.id,
          title: typeof sg.title === 'string' ? sg.title : '',
          artist: typeof sg.artist === 'string' ? sg.artist : '',
          duration: typeof sg.duration === 'number' && isFinite(sg.duration) && sg.duration > 0 ? sg.duration : 0
        });
      }
    }
    if (!out.length && typeof legacyId === 'string' && legacyId) {
      out.push({
        id: legacyId,
        title: typeof legacyTitle === 'string' ? legacyTitle : '',
        artist: typeof legacyArtist === 'string' ? legacyArtist : '',
        duration: 0
      });
    }
    return out;
  }
  function normVideos(arr){
    var seen = {};
    var out = [];
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length && out.length < 30; i++) {
        var vd = arr[i];
        if (!vd || typeof vd.id !== 'string' || !vd.id || seen[vd.id]) continue;
        seen[vd.id] = 1;
        out.push({
          id: vd.id,
          title: typeof vd.title === 'string' ? vd.title : '',
          folder: typeof vd.folder === 'string' ? vd.folder : '',
          duration: typeof vd.duration === 'number' && isFinite(vd.duration) && vd.duration > 0 ? vd.duration : 0
        });
      }
    }
    return out;
  }
  function normNote(n){
    var legacyId = typeof n.trackId === 'string' ? n.trackId : '';
    var legacyTitle = typeof n.trackTitle === 'string' ? n.trackTitle : '';
    var legacyArtist = typeof n.trackArtist === 'string' ? n.trackArtist : '';
    var songs = normSongs(n.songs, legacyId, legacyTitle, legacyArtist);
    var videos = normVideos(n.videos);
    return {
      id: n.id,
      title: typeof n.title === 'string' ? n.title : '',
      body: typeof n.body === 'string' ? n.body : '',
      folder: (typeof n.folder === 'string' && n.folder.trim()) ? n.folder.trim() : 'Untitled',
      pinned: !!n.pinned,
      images: Array.isArray(n.images) ? n.images.filter(function(u){ return typeof u === 'string' && u.length > 0; }).slice(0, 4) : [],
      checklist: Array.isArray(n.checklist) ? n.checklist.filter(function(c){ return c && typeof c.id === 'string'; }).map(function(c){
        return { id: c.id, text: typeof c.text === 'string' ? c.text : '', done: !!c.done };
      }) : [],
      songs: songs,
      videos: videos,
      reminderAt: typeof n.reminderAt === 'number' && n.reminderAt > 0 ? n.reminderAt : 0,
      fontSize: n.fontSize === 'sm' || n.fontSize === 'lg' ? n.fontSize : 'md',
      fontFamily: n.fontFamily === 'serif' || n.fontFamily === 'mono' ? n.fontFamily : 'sans',
      trackId: songs[0] ? songs[0].id : '',
      trackTitle: songs[0] ? songs[0].title : '',
      trackArtist: songs[0] ? songs[0].artist : '',
      createdAt: typeof n.createdAt === 'number' ? n.createdAt : Date.now(),
      updatedAt: typeof n.updatedAt === 'number' ? n.updatedAt : Date.now()
    };
  }
  function fmtDur(sec){
    if (!sec || !isFinite(sec) || sec <= 0) return '';
    var s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    var p = function(v){ return v < 10 ? '0' + v : String(v); };
    return h > 0 ? h + ':' + p(m) + ':' + p(r) : m + ':' + p(r);
  }
  function load(){
    if (_cache) return _cache;
    try {
      var raw = localStorage.getItem(KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      _cache = Array.isArray(parsed) ? parsed.filter(function(n){ return n && typeof n.id === 'string'; }).map(normNote) : [];
    } catch (e) { _cache = []; }
    return _cache;
  }
  function loadTodos(){
    if (_todoCache) return _todoCache;
    try {
      var raw = localStorage.getItem(TODO_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      _todoCache = Array.isArray(parsed) ? parsed.filter(function(t){ return t && typeof t.id === 'string'; }).map(function(t){
        return {
          id: t.id,
          text: typeof t.text === 'string' ? t.text : '',
          done: !!t.done,
          createdAt: typeof t.createdAt === 'number' ? t.createdAt : Date.now(),
          updatedAt: typeof t.updatedAt === 'number' ? t.updatedAt : Date.now()
        };
      }) : [];
    } catch (e) { _todoCache = []; }
    return _todoCache;
  }
  function loadFolders(){
    if (_foldCache) return _foldCache;
    try {
      var raw = localStorage.getItem(FOLD_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      var set = { 'Untitled': 1 };
      var out = ['Untitled'];
      if (Array.isArray(parsed)) parsed.forEach(function(f){
        var nm = String(f || '').trim();
        if (nm && !set[nm]) { set[nm] = 1; out.push(nm); }
      });
      load().forEach(function(n){
        if (n.folder && !set[n.folder]) { set[n.folder] = 1; out.push(n.folder); }
      });
      _foldCache = out;
    } catch (e) { _foldCache = ['Untitled']; }
    return _foldCache;
  }
  function flush(){
    if (_t1) { clearTimeout(_t1); _t1 = 0; }
    if (_t2) { clearTimeout(_t2); _t2 = 0; }
    if (_cache) try { localStorage.setItem(KEY, JSON.stringify(_cache)); } catch (e) {}
    if (_todoCache) try { localStorage.setItem(TODO_KEY, JSON.stringify(_todoCache)); } catch (e) {}
    if (_foldCache) try { localStorage.setItem(FOLD_KEY, JSON.stringify(_foldCache)); } catch (e) {}
  }
  function save(list, imm){
    _cache = Array.isArray(list) ? list : [];
    if (imm) { flush(); return; }
    if (_t1) clearTimeout(_t1);
    _t1 = setTimeout(function(){ _t1 = 0; try { localStorage.setItem(KEY, JSON.stringify(_cache)); } catch (e) {} }, 180);
  }
  function saveTodos(list, imm){
    _todoCache = Array.isArray(list) ? list : [];
    if (imm) { flush(); return; }
    if (_t2) clearTimeout(_t2);
    _t2 = setTimeout(function(){ _t2 = 0; try { localStorage.setItem(TODO_KEY, JSON.stringify(_todoCache)); } catch (e) {} }, 180);
  }
  function saveFolders(list){
    var set = { 'Untitled': 1 };
    var out = ['Untitled'];
    (list || []).forEach(function(f){ var nm = String(f || '').trim(); if (nm && !set[nm]) { set[nm] = 1; out.push(nm); } });
    _foldCache = out;
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(_foldCache)); } catch (e) {}
    return _foldCache;
  }
  function makeId(p){ return (p || 'n_') + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7); }
  function sortNotes(list){
    return list.slice().sort(function(a, b){
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }
  function fmtListDate(ts){
    if (!ts) return '';
    var d = new Date(ts), now = new Date();
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) {
      var h = d.getHours(), m = d.getMinutes(), ap = h >= 12 ? 'PM' : 'AM';
      h = h % 12; if (h === 0) h = 12;
      return h + ':' + (m < 10 ? '0' + m : m) + ' ' + ap;
    }
    var mo = d.getMonth() + 1, da = d.getDate();
    if (d.getFullYear() === now.getFullYear()) return mo + '/' + da;
    return mo + '/' + da + '/' + d.getFullYear();
  }
  function fmtFullDate(ts){
    var d = new Date(ts || Date.now());
    var mo = d.getMonth() + 1, da = d.getDate(), yr = d.getFullYear();
    var h = d.getHours(), m = d.getMinutes(), ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12; if (h === 0) h = 12;
    return mo + '/' + da + '/' + yr + ', ' + h + ':' + (m < 10 ? '0' + m : m) + ' ' + ap;
  }
  function toDatetimeLocal(ts){
    if (!ts) return '';
    var d = new Date(ts);
    var p = function(n){ return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function compressImage(file, cb){
    try {
      var rd = new FileReader();
      rd.onload = function(){
        var img = new Image();
        img.onload = function(){
          var maxDim = 720, w = img.naturalWidth || img.width || 1, h = img.naturalHeight || img.height || 1;
          var sc = Math.min(1, maxDim / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
          var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
          var ctx = cv.getContext('2d');
          if (!ctx) { cb(''); return; }
          ctx.drawImage(img, 0, 0, cw, ch);
          var out = '';
          try { out = cv.toDataURL('image/jpeg', 0.72); } catch (e) { out = ''; }
          cb(out);
        };
        img.onerror = function(){ cb(''); };
        img.src = String(rd.result || '');
      };
      rd.onerror = function(){ cb(''); };
      rd.readAsDataURL(file);
    } catch (e) { cb(''); }
  }
  function fontCss(sz, fam){
    var px = sz === 'sm' ? '14px' : sz === 'lg' ? '19px' : '16px';
    var ff = fam === 'serif' ? '"Cormorant Garamond", Georgia, serif' : fam === 'mono' ? '"JetBrains Mono", monospace' : 'inherit';
    return { fontSize: px, fontFamily: ff };
  }
  try {
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  } catch (e) {}
  window.__NX_NOTES__ = {
    KEY: KEY, TODO_KEY: TODO_KEY, FOLD_KEY: FOLD_KEY,
    load: load, save: save,
    loadTodos: loadTodos, saveTodos: saveTodos,
    loadFolders: loadFolders, saveFolders: saveFolders,
    flush: flush, makeId: makeId, sortNotes: sortNotes,
    fmtListDate: fmtListDate, fmtFullDate: fmtFullDate, fmtDur: fmtDur,
    toDatetimeLocal: toDatetimeLocal, compressImage: compressImage,
    fontCss: fontCss
  };
})();
</script>`;
  const notesJsIdx = html.indexOf('</head>');
  html = html.slice(0, notesJsIdx) + notesJs + html.slice(notesJsIdx);

  // 95a. Add 'notes' to tab carousel CE and backup keys x7
  const nCeOrig = 'var CE=[`videos`,`songs`,`audiobooks`,`most-played`,`recent`,`library`,`folders`,`artists`,`albums`],';
  const nCePatch = 'var CE=[`videos`,`songs`,`audiobooks`,`most-played`,`recent`,`library`,`folders`,`artists`,`albums`,`notes`],';
  if (!html.includes(nCeOrig)) throw new Error('Missing Step 95 CE anchor');
  html = html.replace(nCeOrig, nCePatch);

  const x7Orig = '`symphony_video_sort_v1`]';
  const x7Patch = '`symphony_video_sort_v1`,`nexus_player_notes_v1`,`nexus_player_todos_v1`,`nexus_player_note_folders_v1`]';
  if (!html.includes(x7Orig)) throw new Error('Missing Step 95 x7 backup anchor');
  html = html.replace(x7Orig, x7Patch);

  // 95b. Add Notepad & To-do state hooks
  const nStateOrig = '[nxLyrOffVer,nxSetLyrOffVer]=(0,L.useState)(0),';
  const nStatePatch =
    nStateOrig +
    '[nxNotes,nxSetNotes]=(0,L.useState)(()=>window.__NX_NOTES__?window.__NX_NOTES__.sortNotes(window.__NX_NOTES__.load()):[]),' +
    '[nxTodos,nxSetTodos]=(0,L.useState)(()=>window.__NX_NOTES__?window.__NX_NOTES__.loadTodos():[]),' +
    '[nxNoteFolders,nxSetNoteFolders]=(0,L.useState)(()=>window.__NX_NOTES__?window.__NX_NOTES__.loadFolders():[`Untitled`]),' +
    '[nxNpView,nxSetNpView]=(0,L.useState)(`notes`),' +
    '[nxNoteFolder,nxSetNoteFolder]=(0,L.useState)(`__ALL__`),' +
    '[nxNoteFoldMenu,nxSetNoteFoldMenu]=(0,L.useState)(!1),' +
    '[nxNewFoldOpen,nxSetNewFoldOpen]=(0,L.useState)(!1),' +
    '[nxNewFoldName,nxSetNewFoldName]=(0,L.useState)(``),' +
    '[nxNoteQuery,nxSetNoteQuery]=(0,L.useState)(``),' +
    '[nxTodoInput,nxSetTodoInput]=(0,L.useState)(``),' +
    '[nxTodoAdding,nxSetTodoAdding]=(0,L.useState)(!1),' +
    '[nxNoteEdit,nxSetNoteEdit]=(0,L.useState)(null),' +
    '[nxNoteUndo,nxSetNoteUndo]=(0,L.useState)([]),' +
    '[nxNoteRedo,nxSetNoteRedo]=(0,L.useState)([]),' +
    '[nxNoteEdTool,nxSetNoteEdTool]=(0,L.useState)(``),' +
    '[nxNoteEdMenu,nxSetNoteEdMenu]=(0,L.useState)(!1),' +
    '[nxNoteDelArm,nxSetNoteDelArm]=(0,L.useState)(!1),' +
    '[nxNoteSavedAt,nxSetNoteSavedAt]=(0,L.useState)(0),' +
    '[nxNotePickOpen,nxSetNotePickOpen]=(0,L.useState)(!1),' +
    '[nxNotePickTab,nxSetNotePickTab]=(0,L.useState)(`songs`),' +
    '[nxNotePickQ,nxSetNotePickQ]=(0,L.useState)(``),' +
    'nxNoteImgRef=(0,L.useRef)(null),';
  if (!html.includes(nStateOrig)) throw new Error('Missing Step 95 state anchor');
  html = html.replace(nStateOrig, nStatePatch);

  // 95c. Add Notepad & To-do helpers + renderers (zero lag, real undo/redo, songs & videos, zero mic)
  const nHelpOrig = 'let nxUpdateLyrStyle=patch=>';
  const nHelpPatch =
    'let nxNpApi=window.__NX_NOTES__,' +
    'nxNoteHasContent=d=>!!((d.title&&d.title.trim())||(d.body&&d.body.trim())||(d.images&&d.images.length)||(d.checklist&&d.checklist.length)||(d.songs&&d.songs.length)||(d.videos&&d.videos.length)),' +
    'nxSnapNote=d=>({title:d.title||``,body:d.body||``,checklist:Array.isArray(d.checklist)?d.checklist.map(c=>({...c})):[],songs:Array.isArray(d.songs)?d.songs.map(sg=>({...sg})):[],videos:Array.isArray(d.videos)?d.videos.map(vd=>({...vd})):[]}),' +
    'nxPersistNotes=(next,imm)=>{let sorted=nxNpApi?nxNpApi.sortNotes(next):next;nxNpApi&&nxNpApi.save(sorted,!!imm),nxSetNotes(sorted),nxSetNoteSavedAt(Date.now())},' +
    'nxPersistTodos=(next,imm)=>{nxNpApi&&nxNpApi.saveTodos(next,!!imm),nxSetTodos(next)},' +
    'nxAddNoteFolder=name=>{let nm=String(name||``).trim();if(!nm)return``;let list=nxNpApi?nxNpApi.saveFolders([...nxNoteFolders,nm]):Array.from(new Set([...nxNoteFolders,nm]));nxSetNoteFolders(list),nxSetNewFoldName(``),nxSetNewFoldOpen(!1);return nm},' +
    'nxOpenNewNote=()=>{let now=Date.now(),defFold=nxNoteFolder!==`__ALL__`?nxNoteFolder:`Untitled`;let draft={id:nxNpApi?nxNpApi.makeId(`n_`):`n_`+now,title:``,body:``,folder:defFold,pinned:!1,images:[],checklist:[],songs:[],videos:[],reminderAt:0,fontSize:`md`,fontFamily:`sans`,trackId:``,trackTitle:``,trackArtist:``,createdAt:now,updatedAt:now,__isNew:!0};nxSetNoteUndo([]),nxSetNoteRedo([]),nxSetNoteEdTool(``),nxSetNoteEdMenu(!1),nxSetNoteDelArm(!1),nxSetNoteFoldMenu(!1),nxSetNotePickOpen(!1),nxSetNotePickQ(``),nxSetNoteEdit(draft)},' +
    'nxOpenNote=note=>{nxSetNoteUndo([]),nxSetNoteRedo([]),nxSetNoteEdTool(``),nxSetNoteEdMenu(!1),nxSetNoteDelArm(!1),nxSetNoteFoldMenu(!1),nxSetNotePickOpen(!1),nxSetNotePickQ(``),nxSetNoteEdit({...note,images:Array.isArray(note.images)?[...note.images]:[],checklist:Array.isArray(note.checklist)?note.checklist.map(c=>({...c})):[],songs:Array.isArray(note.songs)?note.songs.map(sg=>({...sg})):[],videos:Array.isArray(note.videos)?note.videos.map(vd=>({...vd})):[],__isNew:!1})},' +
    'nxCommitNoteDraft=(draft,imm)=>{if(!draft)return;if(!nxNoteHasContent(draft)&&draft.__isNew)return;let sList=Array.isArray(draft.songs)?draft.songs:[],vList=Array.isArray(draft.videos)?draft.videos:[];let firstS=sList[0];let clean={id:draft.id,title:draft.title||``,body:draft.body||``,folder:draft.folder||`Untitled`,pinned:!!draft.pinned,images:Array.isArray(draft.images)?draft.images:[],checklist:Array.isArray(draft.checklist)?draft.checklist:[],songs:sList,videos:vList,reminderAt:draft.reminderAt||0,fontSize:draft.fontSize||`md`,fontFamily:draft.fontFamily||`sans`,trackId:firstS?firstS.id:``,trackTitle:firstS?firstS.title:``,trackArtist:firstS?firstS.artist:``,createdAt:draft.createdAt||Date.now(),updatedAt:Date.now()};nxSetNotes(prev=>{let idx=prev.findIndex(x=>x.id===clean.id);let next=idx>=0?prev.map(x=>x.id===clean.id?clean:x):[clean,...prev];let sorted=nxNpApi?nxNpApi.sortNotes(next):next;nxNpApi&&nxNpApi.save(sorted,!!imm);return sorted}),nxSetNoteSavedAt(Date.now())},' +
    'nxPatchNoteDraft=(patch,imm,recHist)=>{nxSetNoteEdit(prev=>{if(!prev)return null;if(recHist){nxSetNoteUndo(h=>[...h.slice(-24),nxSnapNote(prev)]),nxSetNoteRedo([])}let merged={...prev,...patch,updatedAt:Date.now()};let hasC=nxNoteHasContent(merged);merged.__isNew=hasC?!1:prev.__isNew;nxCommitNoteDraft(merged,imm);return merged})},' +
    'nxDoNoteUndo=()=>{if(!nxNoteEdit||!nxNoteUndo.length)return;let prevSnap=nxNoteUndo[nxNoteUndo.length-1],curSnap=nxSnapNote(nxNoteEdit);nxSetNoteUndo(h=>h.slice(0,-1)),nxSetNoteRedo(h=>[...h.slice(-24),curSnap]),nxPatchNoteDraft(prevSnap,!0,!1)},' +
    'nxDoNoteRedo=()=>{if(!nxNoteEdit||!nxNoteRedo.length)return;let nextSnap=nxNoteRedo[nxNoteRedo.length-1],curSnap=nxSnapNote(nxNoteEdit);nxSetNoteRedo(h=>h.slice(0,-1)),nxSetNoteUndo(h=>[...h.slice(-24),curSnap]),nxPatchNoteDraft(nextSnap,!0,!1)},' +
    'nxCloseNoteEdit=()=>{if(nxNoteEdit){nxCommitNoteDraft(nxNoteEdit,!0)}nxNpApi&&nxNpApi.flush&&nxNpApi.flush(),nxSetNoteEdTool(``),nxSetNoteEdMenu(!1),nxSetNoteDelArm(!1),nxSetNotePickOpen(!1),nxSetNotePickQ(``),nxSetNoteEdit(null)},' +
    'nxDeleteNote=id=>{let next=nxNotes.filter(note=>note.id!==id);nxPersistNotes(next,!0),nxSetNoteEdMenu(!1),nxSetNoteDelArm(!1),nxSetNotePickOpen(!1),nxSetNoteEdit(null)},' +
    'nxPickNoteImages=files=>{if(!files||!files.length||!nxNpApi||!nxNoteEdit)return;let room=Math.max(0,4-((nxNoteEdit.images&&nxNoteEdit.images.length)||0));if(room<=0)return;Array.from(files).slice(0,room).forEach(f=>{nxNpApi.compressImage(f,dataUrl=>{if(!dataUrl)return;nxSetNoteEdit(prev=>{if(!prev)return null;let imgs=[...(prev.images||[]),dataUrl].slice(0,4);let next={...prev,images:imgs,updatedAt:Date.now(),__isNew:!1};nxCommitNoteDraft(next,!0);return next})})})},' +
    'nxAddNoteCheckItem=()=>{nxSetNoteEdit(prev=>{if(!prev)return null;let id=nxNpApi?nxNpApi.makeId(`c_`):`c_`+Date.now();let list=[...(prev.checklist||[]),{id,text:``,done:!1}];let next={...prev,checklist:list,updatedAt:Date.now(),__isNew:!1};nxCommitNoteDraft(next,!0);return next})},' +
    'nxToggleNoteSong=sgEntry=>{if(!sgEntry||!nxNoteEdit)return;let mt=Y(sgEntry);let cur=Array.isArray(nxNoteEdit.songs)?nxNoteEdit.songs:[];let exists=cur.some(x=>x.id===sgEntry.id);let nextList=exists?cur.filter(x=>x.id!==sgEntry.id):[...cur,{id:sgEntry.id,title:mt.title||sgEntry.name.replace(/\\.[^.]+$/,``),artist:(mt.artist&&mt.artist!==`<unknown>`)?mt.artist:``,duration:mt.duration||0}].slice(0,30);nxPatchNoteDraft({songs:nextList},!0,!0)},' +
    'nxToggleNoteVideo=vdEntry=>{if(!vdEntry||!nxNoteEdit)return;let vm=n[vdEntry.id];let cur=Array.isArray(nxNoteEdit.videos)?nxNoteEdit.videos:[];let exists=cur.some(x=>x.id===vdEntry.id);let fld=(vdEntry.folderPath&&vdEntry.folderPath.split(`/`).pop())||(vdEntry.extension||``).toUpperCase()||`Video`;let dur=(vm&&vm.duration>0?vm.duration:0)||vdEntry.durationSec||0;let nextList=exists?cur.filter(x=>x.id!==vdEntry.id):[...cur,{id:vdEntry.id,title:vdEntry.name.replace(/\\.[^.]+$/,``),folder:fld,duration:dur}].slice(0,30);nxPatchNoteDraft({videos:nextList},!0,!0)},' +
    'nxPlayNoteSong=(sgId,listIds)=>{if(!sgId||!wa||!wa._nxPlay)return;if(aa&&aa.id===sgId&&wa._nxToggle){wa._nxToggle();return}let qIds=(Array.isArray(listIds)&&listIds.length)?listIds.filter(id=>!!Li[id]):ia;if(!Li[sgId])return;wa._nxPlay(sgId,qIds.length?qIds:ia)},' +
    'nxPlayNoteVideo=vdId=>{let liveVd=Ta[vdId];if(!liveVd)return;nxCloseNoteEdit(),ri(liveVd)},' +
    'nxAddTodo=()=>{let txt=nxTodoInput.trim();if(!txt)return;let now=Date.now(),id=nxNpApi?nxNpApi.makeId(`t_`):`t_`+now;let next=[{id,text:txt,done:!1,createdAt:now,updatedAt:now},...nxTodos];nxPersistTodos(next,!0),nxSetTodoInput(``),nxSetTodoAdding(!1)},' +
    'nxToggleTodo=id=>{let next=nxTodos.map(td=>td.id===id?{...td,done:!td.done,updatedAt:Date.now()}:td);nxPersistTodos(next,!0)},' +
    'nxDeleteTodo=id=>{let next=nxTodos.filter(td=>td.id!==id);nxPersistTodos(next,!0)},' +
    'nxFoldSvg=(sz=13)=>(0,$.jsx)(`svg`,{width:sz,height:sz,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`,className:`shrink-0`,children:(0,$.jsx)(`path`,{d:`M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z`})}),' +
    'nxMusicSvg=(sz=18)=>(0,$.jsxs)(`svg`,{width:sz,height:sz,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.9,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:6,cy:18,r:3}),(0,$.jsx)(`circle`,{cx:18,cy:16,r:3})]}),' +
    'nxVidSvg=(sz=18)=>(0,$.jsxs)(`svg`,{width:sz,height:sz,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.9,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`rect`,{x:2.5,y:5,width:14,height:14,rx:2.5}),(0,$.jsx)(`polygon`,{points:`16.5 9.5 21.5 6.5 21.5 17.5 16.5 14.5`,fill:`currentColor`,stroke:`none`})]}),' +
    'nxGetNoteThumb=note=>{if(note.images&&note.images[0])return note.images[0];if(Array.isArray(note.songs)){for(let k=0;k<note.songs.length;k++){let live=Li[note.songs[k].id];if(live){let mt=Y(live);if(mt&&mt.coverUrl)return mt.coverUrl}}}if(Array.isArray(note.videos)){for(let k=0;k<note.videos.length;k++){let vm=n[note.videos[k].id];if(vm&&vm.coverUrl)return vm.coverUrl}}return``},' +
    'nxRenderNotesTab=()=>{let q=nxNoteQuery.trim().toLowerCase();let activeTitle=nxNoteFolder===`__ALL__`?`All Notes`:nxNoteFolder;let filteredNotes=nxNotes.filter(note=>{if(nxNoteFolder!==`__ALL__`&&(note.folder||`Untitled`)!==nxNoteFolder)return!1;if(!q)return!0;let ck=(note.checklist||[]).map(c=>c.text).join(` `);let sgQ=(note.songs||[]).map(x=>x.title+` `+x.artist).join(` `);let vdQ=(note.videos||[]).map(x=>x.title+` `+x.folder).join(` `);return(note.title+` `+note.body+` `+ck+` `+sgQ+` `+vdQ+` `+(note.folder||``)+` `+(note.trackTitle||``)).toLowerCase().includes(q)});let filteredTodos=nxTodos.filter(td=>!q||td.text.toLowerCase().includes(q));let todoSorted=[...filteredTodos.filter(td=>!td.done),...filteredTodos.filter(td=>td.done)];return(0,$.jsxs)(`div`,{className:`nx-np-root`,children:[(0,$.jsx)(`div`,{className:`nx-np-scroll steady-scroll`,children:(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-4xl px-6 pt-4 pb-28 space-y-4`:`mx-auto max-w-2xl px-4 pt-3.5 pb-28 space-y-3.5`,children:[nxNpView===`notes`?(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`div`,{className:`relative flex items-center justify-between`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetNoteFoldMenu(v=>!v),className:`nx-np-header-btn`,children:[(0,$.jsx)(`span`,{children:activeTitle}),(0,$.jsx)(`svg`,{width:18,height:18,viewBox:`0 0 24 24`,fill:`currentColor`,className:`text-zinc-400`,children:(0,$.jsx)(`path`,{d:`M7 10l5 5 5-5z`})})]}),nxNoteFoldMenu&&(0,$.jsxs)(`div`,{className:`nx-np-folder-menu`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetNoteFolder(`__ALL__`),nxSetNoteFoldMenu(!1)},"data-active":nxNoteFolder===`__ALL__`?`true`:`false`,className:`nx-np-menu-item`,children:[(0,$.jsx)(`span`,{children:`All Notes`}),(0,$.jsx)(`span`,{className:`font-mono text-xs text-zinc-500`,children:nxNotes.length})]}),nxNoteFolders.map(fl=>(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetNoteFolder(fl),nxSetNoteFoldMenu(!1)},"data-active":nxNoteFolder===fl?`true`:`false`,className:`nx-np-menu-item`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-2 truncate`,children:[nxFoldSvg(14),(0,$.jsx)(`span`,{className:`truncate`,children:fl})]}),(0,$.jsx)(`span`,{className:`font-mono text-xs text-zinc-500`,children:nxNotes.filter(note=>(note.folder||`Untitled`)===fl).length})]},fl)),(0,$.jsx)(`div`,{className:`my-1 border-t border-white/10`}),nxNewFoldOpen?(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5 p-1`,children:[(0,$.jsx)(`input`,{type:`text`,value:nxNewFoldName,onChange:ev=>nxSetNewFoldName(ev.target.value),onKeyDown:ev=>{if(ev.key===`Enter`){let nm=nxAddNoteFolder(nxNewFoldName);nm&&(nxSetNoteFolder(nm),nxSetNoteFoldMenu(!1))}},placeholder:`Folder name`,className:`min-w-0 flex-1 rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white outline-none`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{let nm=nxAddNoteFolder(nxNewFoldName);nm&&(nxSetNoteFolder(nm),nxSetNoteFoldMenu(!1))},className:`rounded-lg bg-blue-500 px-2.5 py-1.5 text-xs font-semibold text-white`,children:`Add`})]}):(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetNewFoldOpen(!0),className:`nx-np-menu-item text-blue-400`,children:(0,$.jsx)(`span`,{children:`+ New folder`})})]})]}),(0,$.jsxs)(`div`,{className:`nx-np-search-wrap`,children:[(0,$.jsxs)(`svg`,{width:18,height:18,viewBox:`0 0 24 24`,fill:`none`,stroke:`#8e8e93`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`shrink-0`,children:[(0,$.jsx)(`circle`,{cx:11,cy:11,r:7}),(0,$.jsx)(`line`,{x1:20,y1:20,x2:16.2,y2:16.2})]}),(0,$.jsx)(`input`,{type:`search`,value:nxNoteQuery,onChange:ev=>nxSetNoteQuery(ev.target.value),placeholder:`Search`,className:`nx-np-search`})]}),filteredNotes.length===0?(0,$.jsxs)(`div`,{className:`py-20 text-center`,children:[(0,$.jsx)(`p`,{className:`text-base font-medium text-zinc-400`,children:q?`No matching notes`:`No notes yet`}),(0,$.jsx)(`p`,{className:`mt-1 text-xs text-zinc-500`,children:q?`Try another search word`:`Tap + to start writing`})]}):(0,$.jsx)(`div`,{className:`space-y-3`,children:filteredNotes.map(note=>{let titleTxt=(note.title&&note.title.trim())||(note.body&&note.body.trim().split(/\\r?\\n/)[0])||(note.checklist&&note.checklist[0]&&note.checklist[0].text)||(note.songs&&note.songs[0]&&note.songs[0].title)||(note.videos&&note.videos[0]&&note.videos[0].title)||`Untitled`;let thumb=nxGetNoteThumb(note);let dateTxt=nxNpApi?nxNpApi.fmtListDate(note.updatedAt):``;let sgCnt=note.songs?note.songs.length:0;let vdCnt=note.videos?note.videos.length:0;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxOpenNote(note),className:`nx-np-card`,children:[(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 space-y-2`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[note.pinned&&(0,$.jsx)(`span`,{className:`text-xs text-amber-400`,children:`★`}),(0,$.jsx)(`p`,{className:`truncate text-[17px] font-medium text-zinc-100`,children:titleTxt})]}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2 text-[13px] text-zinc-400`,children:[(0,$.jsx)(`span`,{children:dateTxt}),note.reminderAt>0&&(0,$.jsx)(`span`,{className:`text-[11px] text-blue-400`,children:`⏰`}),note.checklist&&note.checklist.length>0&&(0,$.jsxs)(`span`,{className:`text-[11px] text-zinc-400`,children:[`☑ `,note.checklist.filter(c=>c.done).length,`/`,note.checklist.length]}),sgCnt>0&&(0,$.jsxs)(`span`,{className:`text-[11px] text-blue-300`,children:[`♪ `,sgCnt]}),vdCnt>0&&(0,$.jsxs)(`span`,{className:`text-[11px] text-sky-300`,children:[`▶ `,vdCnt]})]}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5 text-[12px] text-zinc-500`,children:[nxFoldSvg(12),(0,$.jsx)(`span`,{className:`truncate`,children:note.folder||`Untitled`})]})]}),thumb&&(0,$.jsx)(`img`,{src:thumb,alt:``,className:`nx-np-thumb`,loading:`lazy`,decoding:`async`})]},note.id)})})]}):(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between`,children:[(0,$.jsx)(`h2`,{className:`text-[24px] font-bold tracking-tight text-zinc-100`,children:`To-do`}),(0,$.jsxs)(`span`,{className:`font-mono text-xs text-zinc-500`,children:[nxTodos.filter(td=>!td.done).length,` left`]})]}),(0,$.jsxs)(`div`,{className:`nx-np-search-wrap`,children:[(0,$.jsxs)(`svg`,{width:18,height:18,viewBox:`0 0 24 24`,fill:`none`,stroke:`#8e8e93`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`shrink-0`,children:[(0,$.jsx)(`circle`,{cx:11,cy:11,r:7}),(0,$.jsx)(`line`,{x1:20,y1:20,x2:16.2,y2:16.2})]}),(0,$.jsx)(`input`,{type:`search`,value:nxNoteQuery,onChange:ev=>nxSetNoteQuery(ev.target.value),placeholder:`Search to-do`,className:`nx-np-search`})]}),nxTodoAdding&&(0,$.jsxs)(`div`,{className:`flex items-center gap-2 rounded-2xl border border-blue-500/40 bg-[#1a1a1c] p-2.5`,children:[(0,$.jsx)(`input`,{type:`text`,autoFocus:!0,value:nxTodoInput,onChange:ev=>nxSetTodoInput(ev.target.value),onKeyDown:ev=>{ev.key===`Enter`&&nxAddTodo(),ev.key===`Escape`&&nxSetTodoAdding(!1)},placeholder:`Add a to-do item...`,className:`min-w-0 flex-1 bg-transparent px-2 text-sm text-white outline-none`}),(0,$.jsx)(`button`,{type:`button`,onClick:nxAddTodo,className:`rounded-xl bg-blue-500 px-3.5 py-2 text-xs font-bold text-white`,children:`Add`})]}),todoSorted.length===0&&!nxTodoAdding?(0,$.jsxs)(`div`,{className:`py-20 text-center`,children:[(0,$.jsx)(`p`,{className:`text-base font-medium text-zinc-400`,children:`No to-do items`}),(0,$.jsx)(`p`,{className:`mt-1 text-xs text-zinc-500`,children:`Tap + to add one`})]}):(0,$.jsx)(`div`,{className:`space-y-2.5`,children:todoSorted.map(td=>(0,$.jsxs)(`div`,{className:`nx-np-todo-row`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxToggleTodo(td.id),"data-done":td.done?`true`:`false`,"aria-label":td.done?`Mark undone`:`Mark done`,className:`nx-np-chk`,children:td.done&&(0,$.jsx)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:3,strokeLinecap:`round`,strokeLinejoin:`round`,children:(0,$.jsx)(`polyline`,{points:`20 6 9 17 4 12`})})}),(0,$.jsx)(`span`,{onClick:()=>nxToggleTodo(td.id),className:`min-w-0 flex-1 cursor-pointer break-words text-[15px] ${td.done?`line-through text-zinc-500`:`text-zinc-100`}`,children:td.text}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxDeleteTodo(td.id),"aria-label":`Delete to-do`,className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-white/10 hover:text-zinc-200`,children:`×`})]},td.id))})]})]})}),(0,$.jsxs)(`div`,{className:`nx-np-botbar`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetNpView(`notes`),nxSetTodoAdding(!1)},"data-active":nxNpView===`notes`?`true`:`false`,className:`nx-np-bottab`,children:[(0,$.jsxs)(`svg`,{width:22,height:22,viewBox:`0 0 24 24`,fill:nxNpView===`notes`?`currentColor`:`none`,stroke:`currentColor`,strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`rect`,{x:4,y:3,width:16,height:18,rx:3}),(0,$.jsx)(`line`,{x1:8,y1:9,x2:16,y2:9,stroke:nxNpView===`notes`?`#0a0a0c`:`currentColor`,strokeWidth:2}),(0,$.jsx)(`line`,{x1:8,y1:13,x2:14,y2:13,stroke:nxNpView===`notes`?`#0a0a0c`:`currentColor`,strokeWidth:2})]}),(0,$.jsx)(`span`,{children:`Notes`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetNpView(`todo`),nxSetNoteFoldMenu(!1)},"data-active":nxNpView===`todo`?`true`:`false`,className:`nx-np-bottab`,children:[(0,$.jsxs)(`svg`,{width:22,height:22,viewBox:`0 0 24 24`,fill:nxNpView===`todo`?`currentColor`:`none`,stroke:`currentColor`,strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`circle`,{cx:12,cy:12,r:9}),(0,$.jsx)(`polyline`,{points:`8.5 12.5 11 15 15.5 9.5`,stroke:nxNpView===`todo`?`#0a0a0c`:`currentColor`,strokeWidth:2.1,fill:`none`})]}),(0,$.jsx)(`span`,{children:`To-do`})]})]}),an===`notes`&&!nxNoteEdit&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxNpView===`notes`?nxOpenNewNote():nxSetTodoAdding(!0)},"aria-label":nxNpView===`notes`?`New note`:`New to-do`,className:`nx-np-fab`,children:(0,$.jsxs)(`svg`,{width:26,height:26,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2.4,strokeLinecap:`round`,children:[(0,$.jsx)(`line`,{x1:12,y1:5,x2:12,y2:19}),(0,$.jsx)(`line`,{x1:5,y1:12,x2:19,y2:12})]})})]})},' +
    'nxRenderNotePicker=()=>{if(!nxNotePickOpen||!nxNoteEdit)return null;let dr=nxNoteEdit;let pq=nxNotePickQ.trim().toLowerCase();let addedS=new Set((dr.songs||[]).map(x=>x.id));let addedV=new Set((dr.videos||[]).map(x=>x.id));let allSongs=Array.isArray(e)?e:[];let allVids=Array.isArray(t)?t:[];let matchSongs=nxNotePickTab===`songs`?allSongs.filter(sg=>{if(!pq)return!0;let mt=Y(sg);return((mt.title||``)+` `+(mt.artist||``)+` `+(mt.album||``)+` `+(sg.name||``)).toLowerCase().includes(pq)}):[];let matchVids=nxNotePickTab===`videos`?allVids.filter(vd=>{if(!pq)return!0;return((vd.name||``)+` `+(vd.folderPath||``)).toLowerCase().includes(pq)}):[];let cap=120;let shownS=matchSongs.slice(0,cap),shownV=matchVids.slice(0,cap);return(0,$.jsx)(`div`,{className:`nx-np-picker-bg`,onClick:()=>{nxSetNotePickOpen(!1),nxSetNotePickQ(``)},children:(0,$.jsxs)(`div`,{className:`nx-np-picker`,onClick:ev=>ev.stopPropagation(),children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between px-4 pt-4 pb-3`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`h3`,{className:`text-[17px] font-bold text-white`,children:`Add to note`}),(0,$.jsxs)(`p`,{className:`text-[11px] text-zinc-400`,children:[addedS.size,` song`,addedS.size===1?``:`s`,` · `,addedV.size,` video`,addedV.size===1?``:`s`,` attached`]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxSetNotePickOpen(!1),nxSetNotePickQ(``)},className:`rounded-full bg-blue-500 px-4 py-1.5 text-xs font-bold text-white`,children:`Done`})]}),(0,$.jsx)(`div`,{className:`px-4 pb-3`,children:(0,$.jsxs)(`div`,{className:`nx-np-ptabs`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetNotePickTab(`songs`),"data-active":nxNotePickTab===`songs`?`true`:`false`,className:`nx-np-ptab`,children:[nxMusicSvg(15),(0,$.jsxs)(`span`,{children:[`Songs (`,allSongs.length,`)`]})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetNotePickTab(`videos`),"data-active":nxNotePickTab===`videos`?`true`:`false`,className:`nx-np-ptab`,children:[nxVidSvg(15),(0,$.jsxs)(`span`,{children:[`Videos (`,allVids.length,`)`]})]})]})}),(0,$.jsx)(`div`,{className:`px-4 pb-2.5`,children:(0,$.jsxs)(`div`,{className:`nx-np-search-wrap`,children:[(0,$.jsxs)(`svg`,{width:17,height:17,viewBox:`0 0 24 24`,fill:`none`,stroke:`#8e8e93`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`shrink-0`,children:[(0,$.jsx)(`circle`,{cx:11,cy:11,r:7}),(0,$.jsx)(`line`,{x1:20,y1:20,x2:16.2,y2:16.2})]}),(0,$.jsx)(`input`,{type:`search`,value:nxNotePickQ,onChange:ev=>nxSetNotePickQ(ev.target.value),placeholder:nxNotePickTab===`songs`?`Search songs`:`Search videos`,className:`nx-np-search`})]})}),(0,$.jsxs)(`div`,{className:`steady-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4 space-y-1`,children:[nxNotePickTab===`songs`?(shownS.length===0?(0,$.jsx)(`p`,{className:`py-14 text-center text-sm text-zinc-500`,children:allSongs.length?`No matching songs`:`No songs in your library yet`}):(0,$.jsxs)($.Fragment,{children:[shownS.map(sg=>{let mt=Y(sg);let isAdd=addedS.has(sg.id);let durT=nxNpApi?nxNpApi.fmtDur(mt.duration||0):``;let art=mt.artist&&mt.artist!==`<unknown>`?mt.artist:``;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxToggleNoteSong(sg),"data-added":isAdd?`true`:`false`,className:`nx-np-prow`,children:[(0,$.jsx)(`div`,{className:`nx-np-mthumb`,children:mt.coverUrl?(0,$.jsx)(`img`,{src:mt.coverUrl,alt:``,loading:`lazy`,decoding:`async`}):nxMusicSvg(18)}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-[14px] font-medium text-zinc-100`,children:mt.title||sg.name.replace(/\\.[^.]+$/,``)}),(0,$.jsx)(`p`,{className:`truncate text-[12px] text-zinc-400`,children:[art,durT].filter(Boolean).join(` · `)||`Audio`})]}),(0,$.jsx)(`span`,{className:`nx-np-pchk`,"data-added":isAdd?`true`:`false`,children:isAdd?`✓`:`+`})]},sg.id)}),matchSongs.length>cap&&(0,$.jsxs)(`p`,{className:`py-2 text-center text-[11px] text-zinc-500`,children:[`Showing first `,cap,` of `,matchSongs.length,` — search to narrow`]})]})):(shownV.length===0?(0,$.jsx)(`p`,{className:`py-14 text-center text-sm text-zinc-500`,children:allVids.length?`No matching videos`:`No videos in your library yet`}):(0,$.jsxs)($.Fragment,{children:[shownV.map(vd=>{let vm=n[vd.id];let isAdd=addedV.has(vd.id);let dur=(vm&&vm.duration>0?vm.duration:0)||vd.durationSec||0;let durT=nxNpApi?nxNpApi.fmtDur(dur):``;let fld=(vd.folderPath&&vd.folderPath.split(`/`).pop())||(vd.extension||``).toUpperCase()||`Video`;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxToggleNoteVideo(vd),"data-added":isAdd?`true`:`false`,className:`nx-np-prow`,children:[(0,$.jsxs)(`div`,{className:`nx-np-mthumb nx-np-mthumb-vid`,children:[vm&&vm.coverUrl?(0,$.jsx)(`img`,{src:vm.coverUrl,alt:``,loading:`lazy`,decoding:`async`}):nxVidSvg(18),(0,$.jsx)(`span`,{className:`nx-np-mthumb-ov`,children:(0,$.jsx)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`currentColor`,children:(0,$.jsx)(`polygon`,{points:`6 4 20 12 6 20`})})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-[14px] font-medium text-zinc-100`,children:vd.name.replace(/\\.[^.]+$/,``)}),(0,$.jsx)(`p`,{className:`truncate text-[12px] text-zinc-400`,children:[fld,durT].filter(Boolean).join(` · `)})]}),(0,$.jsx)(`span`,{className:`nx-np-pchk`,"data-added":isAdd?`true`:`false`,children:isAdd?`✓`:`+`})]},vd.id)}),matchVids.length>cap&&(0,$.jsxs)(`p`,{className:`py-2 text-center text-[11px] text-zinc-500`,children:[`Showing first `,cap,` of `,matchVids.length,` — search to narrow`]})]}))]})]})})},' +
    'nxRenderNoteEditor=()=>{if(!nxNoteEdit)return null;let dr=nxNoteEdit;let fontSt=nxNpApi?nxNpApi.fontCss(dr.fontSize,dr.fontFamily):{fontSize:`16px`};let fullDt=nxNpApi?nxNpApi.fmtFullDate(dr.updatedAt||dr.createdAt):``;let drSongs=Array.isArray(dr.songs)?dr.songs:[];let drVideos=Array.isArray(dr.videos)?dr.videos:[];let drSongIds=drSongs.map(x=>x.id);let linkedHere=!!(aa&&drSongs.some(x=>x.id===aa.id));let mediaCnt=drSongs.length+drVideos.length;return(0,$.jsxs)(`div`,{className:`nx-np-editor`,role:`dialog`,"aria-modal":`true`,"aria-label":`Notepad`,children:[(0,$.jsxs)(`div`,{className:`nx-np-ed-top`,children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:nxCloseNoteEdit,"aria-label":`Back to notes`,className:`nx-np-ed-ic`,children:(0,$.jsxs)(`svg`,{width:22,height:22,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`line`,{x1:19,y1:12,x2:5,y2:12}),(0,$.jsx)(`polyline`,{points:`12 19 5 12 12 5`})]})}),(0,$.jsx)(`span`,{className:`text-[18px] font-semibold text-zinc-100`,children:`Notes`})]}),(0,$.jsxs)(`div`,{className:`flex items-center gap-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,disabled:!nxNoteUndo.length,onClick:nxDoNoteUndo,"aria-label":`Undo`,title:`Undo`,className:`nx-np-ed-ic`,children:(0,$.jsxs)(`svg`,{width:20,height:20,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.9,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`polyline`,{points:`9 14 4 9 9 4`}),(0,$.jsx)(`path`,{d:`M20 20v-7a4 4 0 0 0-4-4H4`})]})}),(0,$.jsx)(`button`,{type:`button`,disabled:!nxNoteRedo.length,onClick:nxDoNoteRedo,"aria-label":`Redo`,title:`Redo`,className:`nx-np-ed-ic`,children:(0,$.jsxs)(`svg`,{width:20,height:20,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.9,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`polyline`,{points:`15 14 20 9 15 4`}),(0,$.jsx)(`path`,{d:`M4 20v-7a4 4 0 0 1 4-4h12`})]})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetNoteEdMenu(v=>!v),"aria-label":`Note options`,className:`nx-np-ed-ic`,children:(0,$.jsxs)(`svg`,{width:19,height:19,viewBox:`0 0 24 24`,fill:`currentColor`,children:[(0,$.jsx)(`circle`,{cx:12,cy:5,r:1.8}),(0,$.jsx)(`circle`,{cx:12,cy:12,r:1.8}),(0,$.jsx)(`circle`,{cx:12,cy:19,r:1.8})]})})]})]}),nxNoteEdMenu&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(`div`,{className:`nx-np-menu-bg`,onClick:()=>nxSetNoteEdMenu(!1)}),(0,$.jsxs)(`div`,{className:`nx-np-ed-menu`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxPatchNoteDraft({pinned:!dr.pinned},!0,!1),nxSetNoteEdMenu(!1)},className:`nx-np-menu-item`,children:(0,$.jsx)(`span`,{children:dr.pinned?`★ Unpin note`:`☆ Pin note`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxSetNotePickTab(`songs`),nxSetNotePickOpen(!0),nxSetNoteEdMenu(!1)},className:`nx-np-menu-item`,children:(0,$.jsx)(`span`,{children:`♪ Add songs`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxSetNotePickTab(`videos`),nxSetNotePickOpen(!0),nxSetNoteEdMenu(!1)},className:`nx-np-menu-item`,children:(0,$.jsx)(`span`,{children:`▶ Add videos`})}),aa&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxToggleNoteSong(aa),nxSetNoteEdMenu(!1)},className:`nx-np-menu-item`,children:(0,$.jsx)(`span`,{children:linkedHere?`Remove playing song`:`Add playing song`})}),!dr.__isNew&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(`div`,{className:`my-1 border-t border-white/10`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxNoteDelArm?nxDeleteNote(dr.id):nxSetNoteDelArm(!0)},className:`nx-np-menu-item text-rose-400`,children:(0,$.jsx)(`span`,{children:nxNoteDelArm?`Tap again to delete`:`Delete note`})})]})]})]}),(0,$.jsxs)(`div`,{className:`steady-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-2`,children:[(0,$.jsxs)(`div`,{className:`relative pb-4`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetNoteEdTool(tp=>tp===`folder`?``:`folder`),className:`nx-np-folder-pill`,children:[nxFoldSvg(14),(0,$.jsx)(`span`,{children:dr.folder||`Untitled`}),(0,$.jsx)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`currentColor`,children:(0,$.jsx)(`path`,{d:`M7 10l5 5 5-5z`})})]}),nxNoteEdTool===`folder`&&(0,$.jsxs)(`div`,{className:`mt-2 w-60 rounded-2xl border border-white/12 bg-[#1f1f23] p-1.5 shadow-xl`,children:[nxNoteFolders.map(fl=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>{nxPatchNoteDraft({folder:fl},!0,!1),nxSetNoteEdTool(``)},"data-active":(dr.folder||`Untitled`)===fl?`true`:`false`,className:`nx-np-menu-item`,children:(0,$.jsx)(`span`,{className:`truncate`,children:fl})},fl)),(0,$.jsxs)(`div`,{className:`mt-1 flex items-center gap-1.5 border-t border-white/10 p-1.5`,children:[(0,$.jsx)(`input`,{type:`text`,value:nxNewFoldName,onChange:ev=>nxSetNewFoldName(ev.target.value),onKeyDown:ev=>{if(ev.key===`Enter`){let nm=nxAddNoteFolder(nxNewFoldName);nm&&(nxPatchNoteDraft({folder:nm},!0,!1),nxSetNoteEdTool(``))}},placeholder:`New folder`,className:`min-w-0 flex-1 rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-xs text-white outline-none`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{let nm=nxAddNoteFolder(nxNewFoldName);nm&&(nxPatchNoteDraft({folder:nm},!0,!1),nxSetNoteEdTool(``))},className:`rounded-lg bg-blue-500 px-2 py-1 text-xs font-semibold text-white`,children:`Add`})]})]})]}),(0,$.jsx)(`input`,{type:`text`,value:dr.title,onChange:ev=>nxPatchNoteDraft({title:ev.target.value},!1,!0),placeholder:`Title`,className:`nx-np-title`}),(0,$.jsxs)(`div`,{className:`mb-4 flex flex-wrap items-center gap-2 text-[12px] text-zinc-500`,children:[(0,$.jsx)(`span`,{children:fullDt}),dr.reminderAt>0&&(0,$.jsxs)(`span`,{className:`inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-medium text-blue-300`,children:[`⏰ `,nxNpApi?nxNpApi.fmtFullDate(dr.reminderAt):``,(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxPatchNoteDraft({reminderAt:0},!0,!1),className:`ml-1 text-blue-200 hover:text-white`,children:`×`})]})]}),dr.images&&dr.images.length>0&&(0,$.jsx)(`div`,{className:`mb-4 grid gap-2.5 ${dr.images.length>1?`grid-cols-2`:`grid-cols-1`}`,children:dr.images.map((src,idx)=>(0,$.jsxs)(`div`,{className:`relative overflow-hidden rounded-2xl border border-white/10 bg-black`,children:[(0,$.jsx)(`img`,{src,alt:``,className:`max-h-72 w-full object-contain`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{let imgs=dr.images.filter((_,k)=>k!==idx);nxPatchNoteDraft({images:imgs},!0,!1)},"aria-label":`Remove image`,className:`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-sm text-white hover:bg-black`,children:`×`})]},idx))}),drSongs.length>0&&(0,$.jsxs)(`div`,{className:`nx-np-media-sec`,children:[(0,$.jsxs)(`div`,{className:`nx-np-media-hdr`,children:[(0,$.jsxs)(`span`,{children:[`Songs · `,drSongs.length]}),drSongs.length>1&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{let firstAvail=drSongs.find(x=>!!Li[x.id]);firstAvail&&nxPlayNoteSong(firstAvail.id,drSongIds)},className:`text-[11px] font-semibold normal-case tracking-normal text-blue-400 hover:text-blue-300`,children:`▶ Play all`})]}),drSongs.map(sg=>{let live=Li[sg.id];let mt=live?Y(live):null;let titleTxt=(mt&&mt.title)||sg.title||`Song`;let artTxt=(mt&&mt.artist&&mt.artist!==`<unknown>`?mt.artist:``)||sg.artist||``;let durT=nxNpApi?nxNpApi.fmtDur((mt&&mt.duration)||sg.duration||0):``;let isCur=!!(aa&&aa.id===sg.id);return(0,$.jsxs)(`div`,{className:`nx-np-media-row`,"data-playing":isCur?`true`:`false`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxPlayNoteSong(sg.id,drSongIds),className:`nx-np-media-play`,disabled:!live,children:[(0,$.jsxs)(`div`,{className:`nx-np-mthumb`,children:[mt&&mt.coverUrl?(0,$.jsx)(`img`,{src:mt.coverUrl,alt:``,loading:`lazy`,decoding:`async`}):nxMusicSvg(17),isCur&&(0,$.jsx)(`span`,{className:`nx-np-mthumb-ov`,children:d?(0,$.jsx)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`currentColor`,children:[(0,$.jsx)(`rect`,{x:6,y:5,width:4,height:14,rx:1}),(0,$.jsx)(`rect`,{x:14,y:5,width:4,height:14,rx:1})]}):(0,$.jsx)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`currentColor`,children:(0,$.jsx)(`polygon`,{points:`6 4 20 12 6 20`})})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-[14px] font-medium ${isCur?`text-blue-300`:live?`text-zinc-100`:`text-zinc-500`}`,children:titleTxt}),(0,$.jsx)(`p`,{className:`truncate text-[12px] text-zinc-400`,children:live?([isCur?(d?`Playing`:`Paused`):``,artTxt,durT].filter(Boolean).join(` · `)||`Audio`):`File not found`})]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxPatchNoteDraft({songs:drSongs.filter(x=>x.id!==sg.id)},!0,!0),"aria-label":`Remove song`,className:`nx-np-media-rm`,children:`×`})]},sg.id)})]}),drVideos.length>0&&(0,$.jsxs)(`div`,{className:`nx-np-media-sec`,children:[(0,$.jsxs)(`div`,{className:`nx-np-media-hdr`,children:[(0,$.jsxs)(`span`,{children:[`Videos · `,drVideos.length]})]}),drVideos.map(vd=>{let live=Ta[vd.id];let vm=live?n[vd.id]:null;let titleTxt=live?live.name.replace(/\\.[^.]+$/,``):(vd.title||`Video`);let dur=(vm&&vm.duration>0?vm.duration:0)||(live&&live.durationSec)||vd.duration||0;let durT=nxNpApi?nxNpApi.fmtDur(dur):``;return(0,$.jsxs)(`div`,{className:`nx-np-media-row`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxPlayNoteVideo(vd.id),className:`nx-np-media-play`,disabled:!live,children:[(0,$.jsxs)(`div`,{className:`nx-np-mthumb nx-np-mthumb-vid`,children:[vm&&vm.coverUrl?(0,$.jsx)(`img`,{src:vm.coverUrl,alt:``,loading:`lazy`,decoding:`async`}):nxVidSvg(17),(0,$.jsx)(`span`,{className:`nx-np-mthumb-ov`,children:(0,$.jsx)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`currentColor`,children:(0,$.jsx)(`polygon`,{points:`6 4 20 12 6 20`})})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-[14px] font-medium ${live?`text-zinc-100`:`text-zinc-500`}`,children:titleTxt}),(0,$.jsx)(`p`,{className:`truncate text-[12px] text-zinc-400`,children:live?([vd.folder||`Video`,durT].filter(Boolean).join(` · `)):`File not found`})]})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxPatchNoteDraft({videos:drVideos.filter(x=>x.id!==vd.id)},!0,!0),"aria-label":`Remove video`,className:`nx-np-media-rm`,children:`×`})]},vd.id)})]}),dr.checklist&&dr.checklist.length>0&&(0,$.jsxs)(`div`,{className:`mb-3 space-y-2`,children:[dr.checklist.map(item=>(0,$.jsxs)(`div`,{className:`flex items-center gap-2.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{let ck=dr.checklist.map(c=>c.id===item.id?{...c,done:!c.done}:c);nxPatchNoteDraft({checklist:ck},!0,!0)},"data-done":item.done?`true`:`false`,className:`nx-np-chk`,children:item.done&&(0,$.jsx)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:3,strokeLinecap:`round`,strokeLinejoin:`round`,children:(0,$.jsx)(`polyline`,{points:`20 6 9 17 4 12`})})}),(0,$.jsx)(`input`,{type:`text`,value:item.text,onChange:ev=>{let ck=dr.checklist.map(c=>c.id===item.id?{...c,text:ev.target.value}:c);nxPatchNoteDraft({checklist:ck},!1,!0)},placeholder:`Checklist item`,className:`min-w-0 flex-1 bg-transparent text-[15px] outline-none ${item.done?`line-through text-zinc-500`:`text-zinc-100`}`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{let ck=dr.checklist.filter(c=>c.id!==item.id);nxPatchNoteDraft({checklist:ck},!0,!0)},className:`px-1.5 text-zinc-500 hover:text-zinc-200`,children:`×`})]},item.id)),(0,$.jsx)(`button`,{type:`button`,onClick:nxAddNoteCheckItem,className:`text-xs font-semibold text-blue-400 hover:text-blue-300`,children:`+ Add item`})]}),(0,$.jsx)(`textarea`,{value:dr.body,onChange:ev=>nxPatchNoteDraft({body:ev.target.value},!1,!0),placeholder:`Note something down`,className:`nx-np-body`,style:fontSt})]}),nxNoteEdTool===`aa`&&(0,$.jsxs)(`div`,{className:`nx-np-subbar`,children:[(0,$.jsx)(`div`,{className:`flex items-center gap-1.5`,children:[[`sm`,`S`],[`md`,`M`],[`lg`,`L`]].map(([id,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxPatchNoteDraft({fontSize:id},!0,!1),"data-active":(dr.fontSize||`md`)===id?`true`:`false`,className:`nx-np-seg`,children:lbl},id))}),(0,$.jsx)(`div`,{className:`flex items-center gap-1.5`,children:[[`sans`,`Sans`],[`serif`,`Serif`],[`mono`,`Mono`]].map(([id,lbl])=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxPatchNoteDraft({fontFamily:id},!0,!1),"data-active":(dr.fontFamily||`sans`)===id?`true`:`false`,className:`nx-np-seg`,children:lbl},id))})]}),nxNoteEdTool===`rem`&&(0,$.jsxs)(`div`,{className:`nx-np-subbar`,children:[(0,$.jsx)(`input`,{type:`datetime-local`,value:nxNpApi?nxNpApi.toDatetimeLocal(dr.reminderAt):``,onChange:ev=>{let ms=ev.target.value?new Date(ev.target.value).getTime():0;nxPatchNoteDraft({reminderAt:isFinite(ms)?ms:0},!0,!1)},className:`min-w-0 flex-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white outline-none`}),dr.reminderAt>0&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxPatchNoteDraft({reminderAt:0},!0,!1),className:`nx-np-seg text-rose-300`,children:`Clear`})]}),(0,$.jsx)(`input`,{ref:nxNoteImgRef,type:`file`,accept:`image/*`,multiple:!0,className:`hidden`,onChange:ev=>{nxPickNoteImages(ev.target.files),ev.target.value=``}}),(0,$.jsxs)(`div`,{className:`nx-np-toolbar`,children:[(0,$.jsx)(`button`,{type:`button`,title:`Add image`,"aria-label":`Add image`,onClick:()=>{nxNoteImgRef.current&&nxNoteImgRef.current.click()},className:`nx-np-tool`,children:(0,$.jsxs)(`svg`,{width:22,height:22,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`rect`,{x:3,y:4,width:18,height:16,rx:2}),(0,$.jsx)(`circle`,{cx:8.5,cy:9.5,r:1.5}),(0,$.jsx)(`path`,{d:`M21 15l-5-5L5 20`})]})}),(0,$.jsx)(`button`,{type:`button`,title:`Add songs & videos`,"aria-label":`Add songs and videos`,"data-active":nxNotePickOpen||mediaCnt>0?`true`:`false`,onClick:()=>{nxSetNoteEdTool(``),nxSetNotePickOpen(!0)},className:`nx-np-tool`,children:nxMusicSvg(21)}),(0,$.jsx)(`button`,{type:`button`,title:`Text style`,"aria-label":`Text style`,"data-active":nxNoteEdTool===`aa`?`true`:`false`,onClick:()=>nxSetNoteEdTool(tp=>tp===`aa`?``:`aa`),className:`nx-np-tool`,children:(0,$.jsx)(`span`,{className:`text-[18px] font-medium leading-none`,children:`Aa`})}),(0,$.jsx)(`button`,{type:`button`,title:`Add checklist`,"aria-label":`Add checklist`,onClick:nxAddNoteCheckItem,className:`nx-np-tool`,children:(0,$.jsxs)(`svg`,{width:22,height:22,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`circle`,{cx:12,cy:12,r:9}),(0,$.jsx)(`polyline`,{points:`8.5 12.5 11 15 15.5 9.5`})]})}),(0,$.jsx)(`button`,{type:`button`,title:`Set reminder`,"aria-label":`Set reminder`,"data-active":nxNoteEdTool===`rem`||dr.reminderAt>0?`true`:`false`,onClick:()=>nxSetNoteEdTool(tp=>tp===`rem`?``:`rem`),className:`nx-np-tool`,children:(0,$.jsxs)(`svg`,{width:22,height:22,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,$.jsx)(`circle`,{cx:12,cy:13,r:8}),(0,$.jsx)(`path`,{d:`M12 9v4l2.5 1.5`}),(0,$.jsx)(`path`,{d:`M5 3L2 6M22 6l-3-3`})]})})]}),nxRenderNotePicker()]})};' +
    'let nxUpdateLyrStyle=patch=>';
  if (!html.includes(nHelpOrig)) throw new Error('Missing Step 95 helper anchor');
  html = html.replace(nHelpOrig, nHelpPatch);

  // 95d. Add Notes tab button right alongside Artists and Albums
  const tabItemOrig = '{id:`artists`,label:`Artists`},{id:`albums`,label:`Albums`}].map(e=>{';
  const tabItemPatch = '{id:`artists`,label:`Artists`},{id:`albums`,label:`Albums`},{id:`notes`,label:`Notes`,count:nxNotes.length>0?nxNotes.length:void 0}].map(e=>{';
  if (!html.includes(tabItemOrig)) throw new Error('Missing Step 95 tab bar anchor');
  html = html.replace(tabItemOrig, tabItemPatch);

  // 95e. Append Notes carousel slide right after Albums (CE[9] === 'notes')
  const albumsEndOrig = '(0,$.jsx)(Oe,{className:`h-4 w-4 text-zinc-500`})]})]},e)})})})]})})),!nxSO&&(Ca.pickMode';
  const albumsEndPatch =
    '(0,$.jsx)(Oe,{className:`h-4 w-4 text-zinc-500`})]})]},e)})})}),' +
    '(0,$.jsx)(`div`,{className:`h-full w-full shrink-0 overflow-hidden ${aa?rn?`pb-20`:`pb-16`:``}`,children:Math.abs(qi-9)<=1&&nxRenderNotesTab()})' +
    ']})})),!nxSO&&(Ca.pickMode';
  if (!html.includes(albumsEndOrig)) throw new Error('Missing Step 95 Albums end anchor');
  html = html.replace(albumsEndOrig, albumsEndPatch);

  // 95f. Mount full-screen Notepad editor cleanly above player sheets
  const nMountOrig = 'nxRenderLyrStyleModal(),(0,$.jsx)(uE,{entry:ni,videoPlaylist:na,';
  const nMountPatch = 'nxRenderLyrStyleModal(),nxRenderNoteEditor(),(0,$.jsx)(uE,{entry:ni,videoPlaylist:na,';
  if (!html.includes(nMountOrig)) throw new Error('Missing Step 95 modal mount anchor');
  html = html.replace(nMountOrig, nMountPatch);

  fs.writeFileSync(outputHtmlPath, html, 'utf8');
  console.log(
    `Built ${outputHtmlPath} (${(html.length / 1024 / 1024).toFixed(2)} MB)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
