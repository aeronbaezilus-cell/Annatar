import type http from 'http';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import { WebSocketServer, WebSocket, type RawData } from 'ws';

const LIVE_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe-live';
const MAX_CONCURRENT_SESSIONS = 12;
const MAX_MESSAGE_BYTES = 256 * 1024;
const IDLE_TIMEOUT_MS = 180_000;
const HEARTBEAT_INTERVAL_MS = 25_000;

let cachedLiveAi: GoogleGenAI | null = null;
let cachedKey = '';

// Live API (BidiGenerateContent) requires v1beta (@google/genai >= 3.0 defaults to v1).
function getLiveAiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedLiveAi || cachedKey !== apiKey) {
    cachedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }
  return cachedLiveAi;
}

function normalizeLanguageCodes(raw: string | null): string[] {
  const clean = String(raw || '').trim();
  if (!clean || clean.toLowerCase() === 'auto') return [];
  // Keep valid BCP-47 tags only (e.g. en-US, es-ES, ja-JP)
  if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,2}$/.test(clean)) return [];
  return [clean];
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore closed socket race
  }
}

function extractErrorMessage(err: unknown): { code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Live caption error');
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(raw)) {
    return { code: 'auth', message: 'Server API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.' };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return { code: 'quota', message: 'Daily/minute caption quota reached — switching to device captions.' };
  }
  return { code: 'upstream', message: 'Live AI caption connection dropped — switching to device captions.' };
}

export function isLiveCaptionsServerAvailable(): boolean {
  return Boolean((process.env.GEMINI_API_KEY || '').trim());
}

export function getLiveCaptionsModel(): string {
  return LIVE_TRANSCRIBE_MODEL;
}

export interface LiveCaptionsWsHandle {
  closeAll: () => void;
}

export function attachLiveCaptionsWebSocket(httpServer: http.Server): LiveCaptionsWsHandle {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
  });

  const activeSockets = new Set<WebSocket>();
  let activeSessions = 0;

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws/live-captions') return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs: WebSocket, req: http.IncomingMessage) => {
    activeSockets.add(clientWs);

    const ai = getLiveAiClient();
    if (!ai) {
      safeSend(clientWs, {
        type: 'error',
        code: 'no-key',
        message: 'Live AI captions require a server Gemini API key.',
      });
      clientWs.close(1011, 'No server API key');
      activeSockets.delete(clientWs);
      return;
    }

    if (activeSessions >= MAX_CONCURRENT_SESSIONS) {
      safeSend(clientWs, {
        type: 'error',
        code: 'busy',
        message: 'Caption server is busy right now — try again in a moment.',
      });
      clientWs.close(1013, 'Server busy');
      activeSockets.delete(clientWs);
      return;
    }

    activeSessions += 1;

    let languageCodes: string[] = [];
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      languageCodes = normalizeLanguageCodes(url.searchParams.get('lang'));
    } catch {
      languageCodes = [];
    }

    let closed = false;
    let isAlive = true;
    let idleTimer: NodeJS.Timeout | null = null;
    let lastActivityMs = Date.now();
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;

    const resetIdleTimer = () => {
      lastActivityMs = Date.now();
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (closed) return;
        safeSend(clientWs, { type: 'status', state: 'idle-timeout' });
        cleanup(1000, 'Idle timeout');
      }, IDLE_TIMEOUT_MS);
    };

    const heartbeatTimer = setInterval(() => {
      if (closed) return;
      if (!isAlive || Date.now() - lastActivityMs > IDLE_TIMEOUT_MS) {
        cleanup(1000, 'Heartbeat timeout');
        return;
      }
      isAlive = false;
      try {
        clientWs.ping();
      } catch {
        cleanup(1006, 'Ping failed');
      }
    }, HEARTBEAT_INTERVAL_MS);

    const cleanup = (code?: number, reason?: string) => {
      if (closed) return;
      closed = true;
      activeSessions = Math.max(0, activeSessions - 1);
      activeSockets.delete(clientWs);
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      clearInterval(heartbeatTimer);
      if (liveSession) {
        const s = liveSession;
        liveSession = null;
        try {
          s.close();
        } catch {
          // ignore
        }
      }
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        try {
          clientWs.close(code ?? 1000, reason ?? 'Closed');
        } catch {
          // ignore
        }
      }
    };

    clientWs.on('pong', () => {
      isAlive = true;
    });

    resetIdleTimer();

    const sessionPromise = ai.live
      .connect({
        model: LIVE_TRANSCRIBE_MODEL,
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes,
          },
        },
        callbacks: {
          onopen: () => {
            if (!closed) {
              safeSend(clientWs, {
                type: 'ready',
                model: LIVE_TRANSCRIBE_MODEL,
                lang: languageCodes[0] || 'auto',
              });
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (closed) return;
            const content = message.serverContent;
            const interimText = content?.interimInputTranscription?.text;
            if (typeof interimText === 'string' && interimText.trim()) {
              safeSend(clientWs, { type: 'interim', text: interimText });
            }
            const finalText = content?.inputTranscription?.text;
            if (typeof finalText === 'string' && finalText.trim()) {
              safeSend(clientWs, { type: 'final', text: finalText });
            }
          },
          onerror: (ev: unknown) => {
            if (closed) return;
            const { code, message } = extractErrorMessage(ev);
            safeSend(clientWs, { type: 'error', code, message });
            cleanup(1011, code);
          },
          onclose: () => {
            if (!closed) {
              safeSend(clientWs, { type: 'status', state: 'closed' });
              cleanup(1000, 'Upstream closed');
            }
          },
        },
      })
      .then((session) => {
        if (closed) {
          try {
            session.close();
          } catch {
            // ignore
          }
          return null;
        }
        liveSession = session;
        return session;
      })
      .catch((err) => {
        if (!closed) {
          const { code, message } = extractErrorMessage(err);
          safeSend(clientWs, { type: 'error', code, message });
          cleanup(1011, code);
        }
        return null;
      });

    clientWs.on('message', (data: RawData, isBinary: boolean) => {
      if (closed) return;
      isAlive = true;

      if (isBinary) {
        const buf = Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.isBuffer(data)
            ? data
            : Buffer.from(data as ArrayBuffer);
        if (buf.length === 0 || buf.length > MAX_MESSAGE_BYTES) return;
        resetIdleTimer();
        const b64 = buf.toString('base64');
        void sessionPromise.then((session) => {
          if (!session || closed) return;
          try {
            session.sendRealtimeInput({
              audio: { data: b64, mimeType: 'audio/pcm;rate=16000' },
            });
          } catch {
            // ignore send race during teardown
          }
        });
        return;
      }

      try {
        const msg = JSON.parse(data.toString()) as {
          type?: string;
          audio?: string;
          data?: string;
        };
        if (msg.type === 'stop') {
          cleanup(1000, 'Client stop');
          return;
        }
        if (msg.type === 'ping') {
          safeSend(clientWs, { type: 'pong' });
          return;
        }
        const b64 = typeof msg.data === 'string' ? msg.data : typeof msg.audio === 'string' ? msg.audio : '';
        if (b64) {
          resetIdleTimer();
          void sessionPromise.then((session) => {
            if (!session || closed) return;
            try {
              session.sendRealtimeInput({
                audio: { data: b64, mimeType: 'audio/pcm;rate=16000' },
              });
            } catch {
              // ignore send race during teardown
            }
          });
        }
      } catch {
        // ignore malformed control frame
      }
    });

    clientWs.on('close', () => cleanup(1000, 'Client disconnected'));
    clientWs.on('error', () => cleanup(1011, 'Socket error'));
  });

  return {
    closeAll: () => {
      for (const ws of Array.from(activeSockets)) {
        try {
          ws.close(1001, 'Server shutting down');
        } catch {
          // ignore
        }
      }
      activeSockets.clear();
      try {
        wss.close();
      } catch {
        // ignore
      }
    },
  };
}
