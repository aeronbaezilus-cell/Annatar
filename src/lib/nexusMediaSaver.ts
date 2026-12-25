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
  error?: string;
}

interface NativeInternalStorageSaver {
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
}

const CHUNK_BYTES = 192 * 1024; // 192 KB raw (multiple of 3 -> clean base64 chunks, ~256 KB string)

function getNativeSaverPlugin(): NativeInternalStorageSaver | null {
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { InternalStorage?: NativeInternalStorageSaver };
      };
    }).Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) {
      return null;
    }
    const plugin = cap.Plugins?.InternalStorage;
    if (
      plugin &&
      typeof plugin.beginPublicMediaSave === 'function' &&
      typeof plugin.appendPublicMediaChunk === 'function' &&
      typeof plugin.finishPublicMediaSave === 'function'
    ) {
      return plugin;
    }
  } catch {
    // ignore
  }
  return null;
}

export function isNativeMediaSaverAvailable(): boolean {
  return getNativeSaverPlugin() !== null;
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

export async function saveBlobToDevice(
  blob: Blob,
  filename: string,
  opts: SaveMediaOptions = {},
): Promise<SaveMediaResult> {
  const safeName = sanitizeFileName(filename);
  const mimeType = inferMimeType(safeName, opts.mimeType || blob.type);
  const target = resolveTarget(mimeType, opts.target || 'auto');
  const subfolder = (opts.subfolder || 'NEXUS Media').trim() || 'NEXUS Media';

  const plugin = getNativeSaverPlugin();
  if (plugin && plugin.beginPublicMediaSave && plugin.appendPublicMediaChunk && plugin.finishPublicMediaSave) {
    let sessionId = '';
    try {
      const started = await plugin.beginPublicMediaSave({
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
        await plugin.appendPublicMediaChunk({ sessionId, base64Chunk: b64 });
        offset = end;
        opts.onProgress?.(Math.min(98, Math.round((offset / total) * 100)));
      }

      const finished = await plugin.finishPublicMediaSave({ sessionId });
      opts.onProgress?.(100);
      const defaultLoc =
        target === 'gallery'
          ? `Gallery · Pictures/${subfolder}`
          : target === 'music'
            ? `Music · Music/${subfolder}`
            : `Downloads/${subfolder}`;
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
      // Fall back to standard download only if native save failed unexpectedly
      const msg = err instanceof Error ? err.message : 'Native save failed';
      return {
        ok: false,
        nativeSaved: false,
        locationLabel: '',
        error: msg,
      };
    }
  }

  // Standard Web / Electron PC fallback
  triggerWebDownload(blob, safeName);
  opts.onProgress?.(100);
  return {
    ok: true,
    nativeSaved: false,
    locationLabel: 'Downloads',
  };
}
