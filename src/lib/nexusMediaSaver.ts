/**
 * Native Android Gallery / Music / Downloads Saver with chunked streaming.
 * Uses InternalStoragePlugin's MediaStore streaming methods on Android APK
 * so large 4K PNGs, GIFs, and MP3s never hit WebView download failures or RAM spikes
 * on Tecno Spark Go 1. Falls back to standard <a download> on Web/PC.
 */

export type PublicSaveTarget = 'auto' | 'gallery' | 'music' | 'downloads';

export interface SaveMediaOptions {
  target?: PublicSaveTarget;
  subfolder?: string;
  mimeType?: string;
  onProgress?: (pct: number) => void;
}

export interface SaveMediaResult {
  ok: boolean;
  nativeSaved: boolean;
  locationLabel: string;
  path?: string;
  uri?: string;
  cancelled?: boolean;
  needsAllFilesAccess?: boolean;
  error?: string;
}

interface NativeInternalStorageSaver {
  // Tier 1 (APK v1.0.13+): Scoped MediaStore streaming
  beginPublicMediaSave?: (args: {
    fileName: string;
    mimeType: string;
    target: string;
    subfolder: string;
  }) => Promise<{ sessionId: string; locationLabel?: string }>;
  appendPublicMediaChunk?: (args: {
    sessionId: string;
    base64Chunk: string;
  }) => Promise<void>;
  finishPublicMediaSave?: (args: {
    sessionId: string;
  }) => Promise<{ ok?: boolean; uri?: string; path?: string; locationLabel?: string }>;
  cancelPublicMediaSave?: (args: { sessionId: string }) => Promise<void>;

  // Tier 2 (Older APKs v1.0.12 and earlier): Direct folder streaming + MediaScanner
  beginNativeFileWrite?: () => Promise<{ sessionId?: string }>;
  appendNativeFileChunk?: (args: {
    sessionId: string;
    base64Chunk: string;
  }) => Promise<{ ok?: boolean }>;
  commitNativeFileWriteToFolder?: (args: {
    sessionId: string;
    folderRelativePath: string;
    fileName: string;
    preserveLastModifiedMs: number;
  }) => Promise<{
    written?: boolean;
    needsAllFilesAccess?: boolean;
    absolutePath?: string;
    relativePath?: string;
    folderPath?: string;
  }>;
  cancelNativeFileWrite?: (args: { sessionId: string }) => Promise<void>;
}

const CHUNK_BYTES = 192 * 1024; // 192 KB raw (multiple of 3 -> clean base64 chunks, ~256 KB string)

export function isCapacitorNative(): boolean {
  try {
    const cap = (window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean };
    }).Capacitor;
    return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  } catch {
    return false;
  }
}

function getNativePlugin(): NativeInternalStorageSaver | null {
  try {
    if (!isCapacitorNative()) return null;
    const cap = (window as unknown as {
      Capacitor?: { Plugins?: { InternalStorage?: NativeInternalStorageSaver } };
    }).Capacitor;
    return cap?.Plugins?.InternalStorage || null;
  } catch {
    return null;
  }
}

function hasPublicMediaSaver(plugin: NativeInternalStorageSaver | null): boolean {
  return Boolean(
    plugin &&
      typeof plugin.beginPublicMediaSave === 'function' &&
      typeof plugin.appendPublicMediaChunk === 'function' &&
      typeof plugin.finishPublicMediaSave === 'function',
  );
}

function hasLegacyFolderWriter(plugin: NativeInternalStorageSaver | null): boolean {
  return Boolean(
    plugin &&
      typeof plugin.beginNativeFileWrite === 'function' &&
      typeof plugin.appendNativeFileChunk === 'function' &&
      typeof plugin.commitNativeFileWriteToFolder === 'function',
  );
}

export function isNativeMediaSaverAvailable(): boolean {
  const plugin = getNativePlugin();
  return hasPublicMediaSaver(plugin) || hasLegacyFolderWriter(plugin);
}

function inferMimeType(filename: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'wav':
      return 'audio/wav';
    case 'mp4':
      return 'video/mp4';
    default:
      return 'application/octet-stream';
  }
}

function resolveTarget(mimeType: string, requested: PublicSaveTarget): 'gallery' | 'music' | 'downloads' {
  if (requested !== 'auto') return requested;
  if (mimeType.startsWith('image/')) return 'gallery';
  if (mimeType.startsWith('audio/')) return 'music';
  return 'downloads';
}

function resolveFolderRelativePath(
  target: 'gallery' | 'music' | 'downloads',
  subfolder: string,
): string {
  if (target === 'gallery') return `Pictures/${subfolder}`;
  if (target === 'music') return `Music/${subfolder}`;
  return `Download/${subfolder}`;
}

function resolveDefaultLocationLabel(
  target: 'gallery' | 'music' | 'downloads',
  subfolder: string,
): string {
  if (target === 'gallery') return `Gallery · Pictures/${subfolder}`;
  if (target === 'music') return `Music · Music/${subfolder}`;
  return `Downloads/${subfolder}`;
}

function sanitizeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim();
  return cleaned || `nexus_media_${Date.now()}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  const step = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + step));
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

function triggerWebDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }, 4000);
}

async function tryNativeShareSaveSheet(
  blob: Blob,
  safeName: string,
  mimeType: string,
): Promise<'shared' | 'cancelled' | 'unavailable'> {
  try {
    const nav = navigator as Navigator & {
      canShare?: (data: { files?: File[] }) => boolean;
    };
    if (typeof nav.share !== 'function') return 'unavailable';
    const file =
      blob instanceof File && blob.name === safeName
        ? blob
        : new File([blob], safeName, { type: mimeType });
    if (typeof nav.canShare === 'function' && !nav.canShare({ files: [file] })) {
      return 'unavailable';
    }
    await nav.share({ files: [file], title: safeName });
    return 'shared';
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return 'cancelled';
    return 'unavailable';
  }
}

export async function saveBlobToDevice(
  blob: Blob,
  filename: string,
  opts: SaveMediaOptions = {},
): Promise<SaveMediaResult> {
  const safeName = sanitizeFileName(filename);
  const mimeType = inferMimeType(safeName, opts.mimeType || blob.type);
  const target = resolveTarget(mimeType, opts.target || 'auto');
  const subfolder = (opts.subfolder || 'NEXUS Media').trim() || 'NEXUS Media';
  const defaultLoc = resolveDefaultLocationLabel(target, subfolder);
  const folderRel = resolveFolderRelativePath(target, subfolder);

  const onNativeApp = isCapacitorNative();
  const plugin = getNativePlugin();
  let lastError = '';
  let needsAllFilesAccess = false;

  // Tier 1: v1.0.13+ MediaStore chunked streaming
  if (plugin && hasPublicMediaSaver(plugin)) {
    let sessionId = '';
    try {
      const started = await plugin.beginPublicMediaSave!({
        fileName: safeName,
        mimeType,
        target,
        subfolder,
      });
      sessionId = started.sessionId;
      const total = Math.max(1, blob.size);
      let offset = 0;

      while (offset < blob.size) {
        const end = Math.min(blob.size, offset + CHUNK_BYTES);
        const sliceBuf = await blob.slice(offset, end).arrayBuffer();
        const b64 = bytesToBase64(new Uint8Array(sliceBuf));
        await plugin.appendPublicMediaChunk!({ sessionId, base64Chunk: b64 });
        offset = end;
        opts.onProgress?.(Math.min(98, Math.round((offset / total) * 100)));
      }

      const finished = await plugin.finishPublicMediaSave!({ sessionId });
      opts.onProgress?.(100);
      return {
        ok: true,
        nativeSaved: true,
        locationLabel: finished.locationLabel || started.locationLabel || defaultLoc,
        path: finished.path,
        uri: finished.uri,
      };
    } catch (err) {
      if (sessionId && plugin.cancelPublicMediaSave) {
        try {
          await plugin.cancelPublicMediaSave({ sessionId });
        } catch {
          // ignore
        }
      }
      lastError = err instanceof Error ? err.message : 'MediaStore save failed';
    }
  }

  // Tier 2: Older APK fallback (commitNativeFileWriteToFolder + automatic MediaScanner)
  if (plugin && hasLegacyFolderWriter(plugin)) {
    let sessionId = '';
    try {
      const started = await plugin.beginNativeFileWrite!();
      sessionId = started?.sessionId || '';
      if (!sessionId) throw new Error('Could not open temporary file for saving.');

      const total = Math.max(1, blob.size);
      let offset = 0;
      while (offset < blob.size) {
        const end = Math.min(blob.size, offset + CHUNK_BYTES);
        const sliceBuf = await blob.slice(offset, end).arrayBuffer();
        const b64 = bytesToBase64(new Uint8Array(sliceBuf));
        const chunkRes = await plugin.appendNativeFileChunk!({ sessionId, base64Chunk: b64 });
        if (chunkRes && chunkRes.ok === false) {
          throw new Error('Could not write image chunk to phone storage.');
        }
        offset = end;
        opts.onProgress?.(Math.min(96, Math.round((offset / total) * 100)));
      }

      const committed = await plugin.commitNativeFileWriteToFolder!({
        sessionId,
        folderRelativePath: folderRel,
        fileName: safeName,
        preserveLastModifiedMs: 0,
      });
      sessionId = '';

      if (committed && committed.written) {
        opts.onProgress?.(100);
        return {
          ok: true,
          nativeSaved: true,
          locationLabel: committed.folderPath ? `Gallery · ${committed.folderPath}` : defaultLoc,
          path: committed.relativePath || committed.absolutePath,
        };
      }
      if (committed && committed.needsAllFilesAccess) {
        needsAllFilesAccess = true;
        lastError = 'Allow All Files access in Settings → Storage & Permissions to save straight to Gallery.';
      } else {
        lastError = 'Phone storage declined direct folder write.';
      }
    } catch (err) {
      if (sessionId && plugin.cancelNativeFileWrite) {
        try {
          await plugin.cancelNativeFileWrite({ sessionId });
        } catch {
          // ignore
        }
      }
      lastError = err instanceof Error ? err.message : lastError || 'Native folder write failed';
    }
  }

  // Tier 3: Android native Save/Share sheet fallback (works even if scoped storage denies direct writes)
  if (onNativeApp) {
    const shareOutcome = await tryNativeShareSaveSheet(blob, safeName, mimeType);
    if (shareOutcome === 'shared') {
      opts.onProgress?.(100);
      return {
        ok: true,
        nativeSaved: true,
        locationLabel: 'Share / Save sheet',
      };
    }
    if (shareOutcome === 'cancelled') {
      return {
        ok: false,
        nativeSaved: false,
        cancelled: true,
        locationLabel: '',
        error: 'Save cancelled',
      };
    }
    return {
      ok: false,
      nativeSaved: false,
      needsAllFilesAccess,
      locationLabel: '',
      error:
        lastError ||
        'Could not save directly on this APK. Allow All Files access in Settings → Storage & Permissions, or tap Share.',
    };
  }

  // Tier 4: Standard Web / Electron PC fallback
  triggerWebDownload(blob, safeName);
  opts.onProgress?.(100);
  return {
    ok: true,
    nativeSaved: false,
    locationLabel: 'Downloads',
  };
}
