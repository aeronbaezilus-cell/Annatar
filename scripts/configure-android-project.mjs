import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const androidDir = path.join(rootDir, 'android');
const appSrcMain = path.join(androidDir, 'app/src/main');
const appResDir = path.join(appSrcMain, 'res');
const appJavaRoot = path.join(appSrcMain, 'java');
const manifestPath = path.join(appSrcMain, 'AndroidManifest.xml');
const buildGradlePath = path.join(androidDir, 'app/build.gradle');
const iconStageDir = path.join(rootDir, 'www/icons');

function findMainActivityPath(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivityPath(full);
      if (found) return found;
    } else if (entry.name === 'MainActivity.java') {
      return full;
    }
  }
  return null;
}

function patchManifest() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }
  let xml = fs.readFileSync(manifestPath, 'utf8');

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.READ_MEDIA_AUDIO',
    'android.permission.READ_MEDIA_VIDEO',
    'android.permission.READ_MEDIA_IMAGES',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.MANAGE_EXTERNAL_STORAGE',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    'android.permission.WAKE_LOCK',
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  ];

  const missingPerms = permissions
    .filter((perm) => !xml.includes(`android:name="${perm}"`))
    .map((perm) => {
      if (perm === 'android.permission.READ_EXTERNAL_STORAGE') {
        return `    <uses-permission android:name="${perm}" android:maxSdkVersion="32" />`;
      }
      if (perm === 'android.permission.WRITE_EXTERNAL_STORAGE') {
        return `    <uses-permission android:name="${perm}" android:maxSdkVersion="29" />`;
      }
      return `    <uses-permission android:name="${perm}" />`;
    });

  if (missingPerms.length > 0) {
    xml = xml.replace('<application', `${missingPerms.join('\n')}\n\n    <application`);
  }

  // Ensure existing legacy storage permissions also declare Android 14 maxSdkVersion cleanly
  xml = xml.replace(
    /<uses-permission android:name="android\.permission\.READ_EXTERNAL_STORAGE"\s*\/>/,
    '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
  );
  xml = xml.replace(
    /<uses-permission android:name="android\.permission\.WRITE_EXTERNAL_STORAGE"\s*\/>/,
    '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />',
  );

  if (!xml.includes('android:usesCleartextTraffic=')) {
    xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
  }
  if (!xml.includes('android:requestLegacyExternalStorage=')) {
    xml = xml.replace('<application', '<application\n        android:requestLegacyExternalStorage="true"');
  }
  if (!xml.includes('android:hardwareAccelerated=')) {
    xml = xml.replace('<application', '<application\n        android:hardwareAccelerated="true"');
  }
  if (!xml.includes('android:largeHeap=')) {
    xml = xml.replace('<application', '<application\n        android:largeHeap="true"');
  }

  if (!xml.includes('android:name=".MediaNotificationService"')) {
    const serviceDecl = [
      '        <service',
      '            android:name=".MediaNotificationService"',
      '            android:exported="false"',
      '            android:stopWithTask="false"',
      '            android:foregroundServiceType="mediaPlayback" />',
    ].join('\n');
    xml = xml.replace('</application>', `${serviceDecl}\n    </application>`);
  }

  if (!xml.includes('android:name=".LockScreenActivity"')) {
    const lockActDecl = [
      '        <activity',
      '            android:name=".LockScreenActivity"',
      '            android:exported="false"',
      '            android:excludeFromRecents="true"',
      '            android:launchMode="singleTop"',
      '            android:taskAffinity=""',
      '            android:screenOrientation="portrait"',
      '            android:showOnLockScreen="true"',
      '            android:showWhenLocked="true"',
      '            android:turnScreenOn="false"',
      '            android:theme="@android:style/Theme.Black.NoTitleBar.Fullscreen" />',
    ].join('\n');
    xml = xml.replace('</application>', `${lockActDecl}\n    </application>`);
  }

  if (!xml.includes('android:launchMode=')) {
    xml = xml.replace(
      '<activity',
      '<activity\n            android:launchMode="singleTask"',
    );
  }
  if (!xml.includes('android:windowSoftInputMode=')) {
    xml = xml.replace(
      '<activity',
      '<activity\n            android:windowSoftInputMode="adjustResize"',
    );
  }

  if (!xml.includes('<!-- NEXUS_MAIN_FILE_OPENER -->')) {
    const openerFilters = `        <!-- NEXUS_MAIN_FILE_OPENER -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="audio/*" />
                <data android:mimeType="application/ogg" />
                <data android:mimeType="video/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:host="*" />
                <data android:mimeType="*/*" />
                <data android:pathPattern=".*\\\\.pdf" />
                <data android:pathPattern=".*\\\\.PDF" />
                <data android:pathPattern=".*\\\\.mkv" />
                <data android:pathPattern=".*\\\\.MKV" />
                <data android:pathPattern=".*\\\\.mp4" />
                <data android:pathPattern=".*\\\\.MP4" />
                <data android:pathPattern=".*\\\\.mp3" />
                <data android:pathPattern=".*\\\\.MP3" />
                <data android:pathPattern=".*\\\\.m4a" />
                <data android:pathPattern=".*\\\\.M4A" />
                <data android:pathPattern=".*\\\\.flac" />
                <data android:pathPattern=".*\\\\.FLAC" />
                <data android:pathPattern=".*\\\\.wav" />
                <data android:pathPattern=".*\\\\.ogg" />
                <data android:pathPattern=".*\\\\.OGG" />
                <data android:pathPattern=".*\\\\.oga" />
                <data android:pathPattern=".*\\\\.OGA" />
                <data android:pathPattern=".*\\\\.opus" />
                <data android:pathPattern=".*\\\\.avi" />
                <data android:pathPattern=".*\\\\.mov" />
                <data android:pathPattern=".*\\\\.webm" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="audio/*" />
                <data android:mimeType="application/ogg" />
                <data android:mimeType="video/*" />
            </intent-filter>`;
    xml = xml.replace('</activity>', `${openerFilters}\n        </activity>`);
  }

  if (!xml.includes('android.intent.action.TTS_SERVICE')) {
    const ttsQuery = [
      '    <queries>',
      '        <intent>',
      '            <action android:name="android.intent.action.TTS_SERVICE" />',
      '        </intent>',
      '    </queries>',
    ].join('\n');
    if (xml.includes('</queries>')) {
      xml = xml.replace(
        '</queries>',
        '        <intent>\n            <action android:name="android.intent.action.TTS_SERVICE" />\n        </intent>\n    </queries>',
      );
    } else {
      xml = xml.replace('<application', `${ttsQuery}\n\n    <application`);
    }
  }

  if (!xml.includes('android.speech.RecognitionService')) {
    const recQuery = [
      '    <queries>',
      '        <intent>',
      '            <action android:name="android.speech.RecognitionService" />',
      '        </intent>',
      '    </queries>',
    ].join('\n');
    if (xml.includes('</queries>')) {
      xml = xml.replace(
        '</queries>',
        '        <intent>\n            <action android:name="android.speech.RecognitionService" />\n        </intent>\n    </queries>',
      );
    } else {
      xml = xml.replace('<application', `${recQuery}\n\n    <application`);
    }
  }

  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('Patched AndroidManifest.xml with media playback service, TTS service query, file opener intents, and storage permissions.');
}

function patchDrawables() {
  const drawableDir = path.join(appResDir, 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });

  const staleBatman = path.join(drawableDir, 'batman_cover.jpg');
  if (fs.existsSync(staleBatman)) {
    fs.rmSync(staleBatman, { force: true });
  }

  const vectors = {
    'ic_nexus_notif.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M8,5v14l11,-7z"/>
</vector>
`,
    'ic_media_heart_outline.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#00000000"
        android:strokeColor="#FFFFFF"
        android:strokeWidth="1.9"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:pathData="M19,14c1.49,-1.46 3,-3.21 3,-5.5A5.5,5.5 0 0,0 16.5,3c-1.76,0 -3,0.5 -4.5,2 -1.5,-1.5 -2.74,-2 -4.5,-2A5.5,5.5 0 0,0 2,8.5c0,2.3 1.5,4.05 3,5.5l7,7Z"/>
</vector>
`,
    'ic_media_heart_filled.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M19,14c1.49,-1.46 3,-3.21 3,-5.5A5.5,5.5 0 0,0 16.5,3c-1.76,0 -3,0.5 -4.5,2 -1.5,-1.5 -2.74,-2 -4.5,-2A5.5,5.5 0 0,0 2,8.5c0,2.3 1.5,4.05 3,5.5l7,7Z"/>
</vector>
`,
    'ic_media_prev.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,6h2v12H6zm3.5,6l8.5,6V6z"/>
</vector>
`,
    'ic_media_play.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M8,5v14l11,-7z"/>
</vector>
`,
    'ic_media_pause.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,19h4V5H6v14zm8,-14v14h4V5h-4z"/>
</vector>
`,
    'ic_media_next.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,18l8.5,-6L6,6v12zM16,6v12h2V6h-2z"/>
</vector>
`,
    'ic_media_stop.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M19,6.41L17.59,5 12,10.59 6.41,5 5,6.41 10.59,12 5,17.59 6.41,19 12,13.41 17.59,19 19,17.59 13.41,12z"/>
</vector>
`,
  };

  for (const [name, content] of Object.entries(vectors)) {
    fs.writeFileSync(path.join(drawableDir, name), content, 'utf8');
  }
}

function patchIconsAndTheme() {
  const densities = [
    { dir: 'mipmap-mdpi', icon: 'icon-48.png', fg: 'fg-108.png' },
    { dir: 'mipmap-hdpi', icon: 'icon-72.png', fg: 'fg-162.png' },
    { dir: 'mipmap-xhdpi', icon: 'icon-96.png', fg: 'fg-216.png' },
    { dir: 'mipmap-xxhdpi', icon: 'icon-144.png', fg: 'fg-324.png' },
    { dir: 'mipmap-xxxhdpi', icon: 'icon-192.png', fg: 'fg-432.png' },
  ];

  for (const d of densities) {
    const targetDir = path.join(appResDir, d.dir);
    fs.mkdirSync(targetDir, { recursive: true });
    const srcIcon = path.join(iconStageDir, d.icon);
    const srcFg = path.join(iconStageDir, d.fg);
    if (fs.existsSync(srcIcon)) {
      fs.copyFileSync(srcIcon, path.join(targetDir, 'ic_launcher.png'));
      fs.copyFileSync(srcIcon, path.join(targetDir, 'ic_launcher_round.png'));
    }
    if (fs.existsSync(srcFg)) {
      fs.copyFileSync(srcFg, path.join(targetDir, 'ic_launcher_foreground.png'));
    }
  }

  const anydpiDir = path.join(appResDir, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveIconXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveIconXml, 'utf8');

  const valuesDir = path.join(appResDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });

  const bgColorXml = path.join(valuesDir, 'ic_launcher_background.xml');
  fs.writeFileSync(
    bgColorXml,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#09090b</color>\n</resources>\n`,
    'utf8',
  );

  const stringsXmlPath = path.join(valuesDir, 'strings.xml');
  if (fs.existsSync(stringsXmlPath)) {
    let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
    stringsXml = stringsXml
      .replace(/<string name="app_name">[^<]*<\/string>/, '<string name="app_name">NEXUS #1</string>')
      .replace(
        /<string name="title_activity_main">[^<]*<\/string>/,
        '<string name="title_activity_main">NEXUS #1</string>',
      );
    fs.writeFileSync(stringsXmlPath, stringsXml, 'utf8');
  }

  const stylesXmlPath = path.join(valuesDir, 'styles.xml');
  if (fs.existsSync(stylesXmlPath)) {
    let stylesXml = fs.readFileSync(stylesXmlPath, 'utf8');
    if (!stylesXml.includes('android:windowBackground')) {
      stylesXml = stylesXml.replace(
        '</style>',
        '        <item name="android:windowBackground">#09090b</item>\n        <item name="android:statusBarColor">#09090b</item>\n        <item name="android:navigationBarColor">#09090b</item>\n    </style>',
      );
    }
    fs.writeFileSync(stylesXmlPath, stylesXml, 'utf8');
  }

  console.log('Configured Batman app cover launcher icons and OLED dark system theme.');
}

function patchNativeMediaPlugin() {
  const mainActivityFile = findMainActivityPath(appJavaRoot);
  if (!mainActivityFile) {
    throw new Error(`MainActivity.java not found under ${appJavaRoot}`);
  }
  const javaPkgDir = path.dirname(mainActivityFile);
  const mainSrc = fs.readFileSync(mainActivityFile, 'utf8');
  const pkgMatch = mainSrc.match(/package\s+([a-zA-Z0-9_.]+)\s*;/);
  const pkgName = pkgMatch ? pkgMatch[1] : 'com.nexus1.mediaplayer';

  const serviceJava = `package ${pkgName};

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.MediaMetadataRetriever;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.app.KeyguardManager;
import android.content.SharedPreferences;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONObject;

public class MediaNotificationService extends Service {
    public static final String CHANNEL_ID = "nexus_media_playback";
    public static final int NOTIFICATION_ID = 1091;
    private static final String PREFS_NAME = "nexus_bg_audio_state";

    public static final String ACTION_UPDATE_MEDIA = "${pkgName}.ACTION_UPDATE_MEDIA";
    public static final String ACTION_UPDATE_POSITION = "${pkgName}.ACTION_UPDATE_POSITION";
    public static final String ACTION_CLEAR_MEDIA = "${pkgName}.ACTION_CLEAR_MEDIA";

    public static final String ACTION_NATIVE_PLAY = "${pkgName}.ACTION_NATIVE_PLAY";
    public static final String ACTION_NATIVE_SYNC_QUEUE = "${pkgName}.ACTION_NATIVE_SYNC_QUEUE";
    public static final String ACTION_NATIVE_PAUSE = "${pkgName}.ACTION_NATIVE_PAUSE";
    public static final String ACTION_NATIVE_RESUME = "${pkgName}.ACTION_NATIVE_RESUME";
    public static final String ACTION_NATIVE_SEEK = "${pkgName}.ACTION_NATIVE_SEEK";
    public static final String ACTION_NATIVE_VOLUME = "${pkgName}.ACTION_NATIVE_VOLUME";
    public static final String ACTION_NATIVE_RATE = "${pkgName}.ACTION_NATIVE_RATE";
    public static final String ACTION_NATIVE_FAV = "${pkgName}.ACTION_NATIVE_FAV";

    public static final String ACTION_FAVORITE = "${pkgName}.MEDIA_FAVORITE";
    public static final String ACTION_PREV = "${pkgName}.MEDIA_PREV";
    public static final String ACTION_PLAY_PAUSE = "${pkgName}.MEDIA_PLAY_PAUSE";
    public static final String ACTION_NEXT = "${pkgName}.MEDIA_NEXT";
    public static final String ACTION_STOP = "${pkgName}.MEDIA_STOP";

    public static volatile boolean isServiceForeground = false;
    public static volatile boolean isNativeEngineActive = false;
    private static volatile MediaNotificationService runningInstance = null;
    private static volatile String pendingArtworkBase64 = null;
    private static final AtomicLong artworkSeq = new AtomicLong(0L);
    private static final ConcurrentHashMap<Long, String> artworkQueue = new ConcurrentHashMap<>();
    private static volatile boolean cachedLowRam = false;

    private static class QueueEntry {
        String id;
        String absolutePath;
        String url;
        String title;
        String artist;
        String album;
        long durationMs;
        boolean isFavorite;
    }

    public static long enqueuePendingArtwork(String artworkBase64) {
        pendingArtworkBase64 = artworkBase64;
        if (artworkBase64 == null || artworkBase64.isEmpty()) {
            return -1L;
        }
        long id = artworkSeq.incrementAndGet();
        int cap = cachedLowRam ? 2 : 8;
        if (artworkQueue.size() >= cap) {
            artworkQueue.clear();
        }
        artworkQueue.put(id, artworkBase64);
        return id;
    }

    public static void setPendingArtwork(String artworkBase64) {
        pendingArtworkBase64 = artworkBase64;
    }

    public static JSObject getStaticPlaybackState() {
        MediaNotificationService svc = runningInstance;
        if (svc == null) {
            JSObject out = new JSObject();
            out.put("active", false);
            out.put("playing", false);
            out.put("trackId", "");
            out.put("title", "");
            out.put("artist", "");
            out.put("album", "");
            out.put("positionMs", 0L);
            out.put("durationMs", 0L);
            out.put("playbackRate", 1.0);
            out.put("queueIndex", 0);
            out.put("isFavorite", false);
            return out;
        }
        return svc.buildStateObject(false, false);
    }

    private MediaSession mediaSession;
    private NotificationManager notificationManager;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private PowerManager.WakeLock playbackWakeLock;
    private MediaPlayer nativePlayer;
    private FileInputStream activeFis;
    private boolean nativePrepared = false;
    private boolean nativePlayingWanted = false;
    private boolean pausedByFocusLoss = false;
    private boolean pausedByBtDisconnect = false;
    private long pendingSeekMs = 0L;
    private float currentVolume = 1.0f;
    private boolean noisyReceiverRegistered = false;
    public static final String BT_PREFS_NAME = "nexus_bt_playback";
    private volatile boolean keepPlayingOnBtConnect = true;
    private volatile boolean keepPlayingOnBtDisconnect = false;
    private boolean btCallbackRegistered = false;
    private boolean lastBtOutputConnected = false;
    private long btRegisteredAtMs = 0L;

    private final List<QueueEntry> queueItems = new ArrayList<>();
    private int queueIndex = 0;
    private String repeatMode = "off";
    private boolean shuffleMode = false;
    private final Random rng = new Random();
    private final ExecutorService artExec = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private int playGeneration = 0;

    private Bitmap defaultCoverBitmap;
    private Bitmap currentArtBitmap;
    private String lastArtDataUrl = null;

    private String currentTrackId = "";
    private String currentTitle = "NEXUS #1";
    private String currentArtist = "<unknown>";
    private String currentAlbum = "NEXUS #1";
    private boolean currentPlaying = false;
    private boolean currentFavorite = false;
    private long currentDurationMs = 0L;
    private long currentPositionMs = 0L;
    private float currentRate = 1.0f;
    private long lastPausedAtMs = 0L;
    private int errorRetryCount = 0;
    private int stalePlayTicks = 0;
    private int tickPersistCounter = 0;
    private volatile String currentLyricsText = "";
    private volatile String currentLyricsTrackId = "";
    private volatile byte[] currentArtRawBytes = null;
    private volatile String currentArtRawMime = "";
    private boolean screenReceiverRegistered = false;

    public static final String LOCK_PREFS_NAME = "nexus_lock_screen";

    private final BroadcastReceiver screenStateReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String act = intent.getAction();
            if (!Intent.ACTION_SCREEN_ON.equals(act)) return;
            try {
                SharedPreferences prefs = context.getSharedPreferences(LOCK_PREFS_NAME, Context.MODE_PRIVATE);
                if (!prefs.getBoolean("enabled", false)) return;
                if (!currentPlaying && !nativePrepared && (currentTrackId == null || currentTrackId.isEmpty()) && "NEXUS #1".equals(currentTitle)) {
                    return;
                }
                boolean hideIfPaused1m = prefs.getBoolean("hideIfPausedOver1Min", true);
                if (hideIfPaused1m && !currentPlaying && lastPausedAtMs > 0L && (System.currentTimeMillis() - lastPausedAtMs) > 60000L) {
                    return;
                }
                boolean hideIfUnlocked = prefs.getBoolean("hideIfAlreadyUnlocked", true);
                if (hideIfUnlocked) {
                    KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
                    if (km != null && !km.isKeyguardLocked()) {
                        return;
                    }
                }
                Intent ls = new Intent(context, LockScreenActivity.class);
                ls.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                context.startActivity(ls);
            } catch (Throwable ignored) {}
        }
    };

    public static MediaNotificationService getRunningInstance() {
        return runningInstance;
    }

    public static void setLockScreenLyrics(String trackId, String lyrics) {
        MediaNotificationService svc = runningInstance;
        if (svc != null) {
            svc.currentLyricsTrackId = trackId != null ? trackId : "";
            svc.currentLyricsText = lyrics != null ? lyrics : "";
        }
    }

    public static void enqueuePendingPlaylistAdd(Context ctx, String playlistId, String trackId) {
        if (ctx == null || playlistId == null || playlistId.isEmpty() || trackId == null || trackId.isEmpty()) return;
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(LOCK_PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString("pending_pl_adds", "[]");
            JSONArray arr = new JSONArray(raw);
            JSONObject obj = new JSONObject();
            obj.put("playlistId", playlistId);
            obj.put("trackId", trackId);
            arr.put(obj);
            prefs.edit().putString("pending_pl_adds", arr.toString()).apply();
        } catch (Throwable ignored) {}
    }

    public String getLockTitle() { return currentTitle; }
    public String getLockArtist() { return currentArtist; }
    public String getLockAlbum() { return currentAlbum; }
    public String getLockTrackId() { return currentTrackId; }
    public boolean isLockPlaying() { return currentPlaying; }
    public boolean isLockFavorite() { return currentFavorite; }
    public long getLockDurationMs() { return currentDurationMs; }
    public long getLockPositionMs() { return currentPositionMs; }
    public String getLockLyrics() {
        if (currentLyricsTrackId != null && !currentLyricsTrackId.isEmpty() && currentTrackId != null && !currentTrackId.isEmpty() && !currentLyricsTrackId.equals(currentTrackId)) {
            return "";
        }
        return currentLyricsText != null ? currentLyricsText : "";
    }
    public byte[] getLockRawArtBytes() { return currentArtRawBytes; }
    public String getLockRawArtMime() { return currentArtRawMime; }
    public Bitmap getLockArtBitmap() { return currentArtBitmap != null ? currentArtBitmap : defaultCoverBitmap; }
    public int getLockQueueIndex() { return queueIndex; }
    public List<QueueEntry> getLockQueueSnapshot() {
        synchronized (queueItems) {
            return new ArrayList<>(queueItems);
        }
    }
    public void lockTogglePlayPause() {
        if (isNativeEngineActive || findActiveQueueEntry() != null) {
            if (currentPlaying) pauseNativePlayback();
            else resumeNativePlayback();
        } else {
            MediaNotificationPlugin.emitMediaAction(currentPlaying ? "pause" : "play", -1L);
        }
    }
    public void lockPrev() {
        if (isNativeEngineActive || !queueItems.isEmpty()) skipPreviousNative();
        else MediaNotificationPlugin.emitMediaAction("previous", -1L);
    }
    public void lockNext() {
        if (isNativeEngineActive || !queueItems.isEmpty()) skipNextNative(false);
        else MediaNotificationPlugin.emitMediaAction("next", -1L);
    }
    public void lockSeekTo(long posMs) {
        long clamped = Math.max(0L, currentDurationMs > 0L ? Math.min(currentDurationMs, posMs) : posMs);
        currentPositionMs = clamped;
        if (isNativeEngineActive) seekNative(clamped);
        else {
            updatePlaybackStateOnly();
            MediaNotificationPlugin.emitMediaAction("seekto", clamped);
        }
    }
    public void lockSeekDelta(long deltaMs) {
        lockSeekTo(currentPositionMs + deltaMs);
    }
    public void lockToggleFavorite() {
        toggleFavoriteNativeOrEmit();
    }
    public void lockPlayQueueIndex(int idx) {
        synchronized (queueItems) {
            if (idx < 0 || idx >= queueItems.size()) return;
            queueIndex = idx;
            QueueEntry q = queueItems.get(idx);
            if (isNativeEngineActive) {
                startNativeEntry(q.id, q.absolutePath, q.url, q.title, q.artist, q.album, q.durationMs, 0L, currentRate, currentVolume, q.isFavorite, null);
            } else {
                MediaNotificationPlugin.emitMediaAction("next", -1L);
            }
        }
    }

    public static void applyBluetoothConfig(Context ctx, boolean keepOnConnect, boolean keepOnDisconnect) {
        if (ctx != null) {
            try {
                SharedPreferences bp = ctx.getSharedPreferences(BT_PREFS_NAME, Context.MODE_PRIVATE);
                bp.edit()
                    .putBoolean("keepOnConnect", keepOnConnect)
                    .putBoolean("keepOnDisconnect", keepOnDisconnect)
                    .apply();
            } catch (Throwable ignored) {}
        }
        MediaNotificationService svc = runningInstance;
        if (svc != null) {
            svc.keepPlayingOnBtConnect = keepOnConnect;
            svc.keepPlayingOnBtDisconnect = keepOnDisconnect;
            if (!keepOnConnect) {
                svc.pausedByBtDisconnect = false;
            }
        }
    }

    private void loadBluetoothConfig() {
        try {
            SharedPreferences bp = getSharedPreferences(BT_PREFS_NAME, Context.MODE_PRIVATE);
            keepPlayingOnBtConnect = bp.getBoolean("keepOnConnect", true);
            keepPlayingOnBtDisconnect = bp.getBoolean("keepOnDisconnect", false);
        } catch (Throwable ignored) {
            keepPlayingOnBtConnect = true;
            keepPlayingOnBtDisconnect = false;
        }
    }

    private static boolean isBluetoothAudioOutput(AudioDeviceInfo info) {
        if (info == null || !info.isSink()) return false;
        int t = info.getType();
        // 26 = TYPE_BLE_HEADSET (API 31), 27 = TYPE_BLE_SPEAKER (API 31), 30 = TYPE_BLE_BROADCAST (API 33)
        return t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
            || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
            || t == 26
            || t == 27
            || t == 30;
    }

    private boolean isAnyBluetoothOutputConnected() {
        if (audioManager == null) return false;
        try {
            AudioDeviceInfo[] outs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            if (outs == null) return false;
            for (AudioDeviceInfo d : outs) {
                if (isBluetoothAudioOutput(d)) return true;
            }
        } catch (Throwable ignored) {}
        return false;
    }

    private void handleBluetoothDisconnect() {
        if (keepPlayingOnBtDisconnect) {
            pausedByBtDisconnect = false;
            return;
        }
        if (isNativeEngineActive && currentPlaying) {
            pauseNativePlayback();
            pausedByBtDisconnect = true;
        } else if (!isNativeEngineActive) {
            pausedByBtDisconnect = true;
            MediaNotificationPlugin.emitMediaAction("pause", -1L);
        }
    }

    private void handleBluetoothConnect() {
        if (!keepPlayingOnBtConnect) {
            pausedByBtDisconnect = false;
            if (isNativeEngineActive && currentPlaying) {
                pauseNativePlayback();
            } else if (!isNativeEngineActive) {
                MediaNotificationPlugin.emitMediaAction("pause", -1L);
            }
        } else if (pausedByBtDisconnect) {
            pausedByBtDisconnect = false;
            if (isNativeEngineActive && !currentPlaying) {
                resumeNativePlayback();
            } else if (!isNativeEngineActive) {
                MediaNotificationPlugin.emitMediaAction("play", -1L);
            }
        }
    }

    private final AudioDeviceCallback btDeviceCallback = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
            boolean hasBt = false;
            if (addedDevices != null) {
                for (AudioDeviceInfo d : addedDevices) {
                    if (isBluetoothAudioOutput(d)) {
                        hasBt = true;
                        break;
                    }
                }
            }
            if (!hasBt) return;
            boolean prev = lastBtOutputConnected;
            lastBtOutputConnected = true;
            // Ignore initial registration callback fired immediately by Android
            if ((SystemClock.elapsedRealtime() - btRegisteredAtMs) < 1200L) return;
            if (!prev) {
                handleBluetoothConnect();
            }
        }

        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
            boolean hadBt = false;
            if (removedDevices != null) {
                for (AudioDeviceInfo d : removedDevices) {
                    if (isBluetoothAudioOutput(d)) {
                        hadBt = true;
                        break;
                    }
                }
            }
            if (!hadBt) return;
            boolean stillConnected = isAnyBluetoothOutputConnected();
            boolean prev = lastBtOutputConnected;
            lastBtOutputConnected = stillConnected;
            if ((SystemClock.elapsedRealtime() - btRegisteredAtMs) < 1200L) return;
            if (prev && !stillConnected) {
                handleBluetoothDisconnect();
            }
        }
    };

    private void registerBluetoothCallback() {
        if (btCallbackRegistered || audioManager == null) return;
        try {
            lastBtOutputConnected = isAnyBluetoothOutputConnected();
            btRegisteredAtMs = SystemClock.elapsedRealtime();
            audioManager.registerAudioDeviceCallback(btDeviceCallback, mainHandler);
            btCallbackRegistered = true;
        } catch (Throwable ignored) {}
    }

    private void unregisterBluetoothCallback() {
        if (!btCallbackRegistered || audioManager == null) return;
        try {
            audioManager.unregisterAudioDeviceCallback(btDeviceCallback);
        } catch (Throwable ignored) {}
        btCallbackRegistered = false;
    }

    private final BroadcastReceiver noisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                if (keepPlayingOnBtDisconnect) {
                    pausedByBtDisconnect = false;
                    return;
                }
                if (isNativeEngineActive && currentPlaying) {
                    pauseNativePlayback();
                    pausedByBtDisconnect = true;
                } else {
                    pausedByBtDisconnect = true;
                    MediaNotificationPlugin.emitMediaAction("pause", -1L);
                }
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        if (!isNativeEngineActive) return;
        switch (focusChange) {
            case AudioManager.AUDIOFOCUS_LOSS:
                pausedByFocusLoss = false;
                pauseNativePlayback();
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                if (currentPlaying) {
                    pausedByFocusLoss = true;
                    pauseNativePlayback();
                }
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                applyPlayerVolume(currentVolume * 0.25f);
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                applyPlayerVolume(currentVolume);
                if (pausedByFocusLoss) {
                    pausedByFocusLoss = false;
                    resumeNativePlayback();
                }
                break;
            default:
                break;
        }
    };

    private final Runnable progressTickRunnable = new Runnable() {
        @Override
        public void run() {
            if (!isNativeEngineActive || !currentPlaying) return;
            try {
                if (nativePlayer != null && nativePrepared) {
                    if (nativePlayer.isPlaying()) {
                        stalePlayTicks = 0;
                        currentPositionMs = Math.max(0L, nativePlayer.getCurrentPosition());
                        long dur = nativePlayer.getDuration();
                        if (dur > 0L) currentDurationMs = dur;
                        updatePlaybackStateOnly();
                        emitState(false, false);
                        if (++tickPersistCounter >= 10) {
                            tickPersistCounter = 0;
                            persistQueueToPrefs(null);
                        }
                    } else if (nativePlayingWanted) {
                        stalePlayTicks++;
                        if (stalePlayTicks >= 2 && errorRetryCount < 2) {
                            stalePlayTicks = 0;
                            errorRetryCount++;
                            if (rebuildNativeFromCurrentPosition()) return;
                        }
                    }
                } else if (nativePlayingWanted && nativePlayer == null && errorRetryCount < 2) {
                    errorRetryCount++;
                    if (rebuildNativeFromCurrentPosition()) return;
                }
            } catch (Throwable ignored) {
                if (nativePlayingWanted && errorRetryCount < 2) {
                    errorRetryCount++;
                    if (rebuildNativeFromCurrentPosition()) return;
                }
            }
            mainHandler.postDelayed(this, 1000L);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        runningInstance = this;
        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                playbackWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NEXUS1:MediaPlaybackWakeLock");
                playbackWakeLock.setReferenceCounted(false);
            }
        } catch (Throwable ignored) {}
        createChannel();
        loadDefaultCover();
        restoreQueueFromPrefs();

        mediaSession = new MediaSession(this, "NEXUS1MediaSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                if (isNativeEngineActive || findActiveQueueEntry() != null) resumeNativePlayback();
                else MediaNotificationPlugin.emitMediaAction("play", -1L);
            }

            @Override
            public void onPause() {
                if (isNativeEngineActive) pauseNativePlayback();
                else MediaNotificationPlugin.emitMediaAction("pause", -1L);
            }

            @Override
            public void onSkipToPrevious() {
                if (isNativeEngineActive || !queueItems.isEmpty()) skipPreviousNative();
                else MediaNotificationPlugin.emitMediaAction("previous", -1L);
            }

            @Override
            public void onSkipToNext() {
                if (isNativeEngineActive || !queueItems.isEmpty()) skipNextNative(false);
                else MediaNotificationPlugin.emitMediaAction("next", -1L);
            }

            @Override
            public void onSeekTo(long pos) {
                currentPositionMs = Math.max(0L, pos);
                if (isNativeEngineActive) seekNative(currentPositionMs);
                else {
                    updatePlaybackStateOnly();
                    MediaNotificationPlugin.emitMediaAction("seekto", currentPositionMs);
                }
            }

            @Override
            public void onStop() {
                handleStopCompletely();
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                if ("favorite".equals(action)) {
                    toggleFavoriteNativeOrEmit();
                } else if ("stop".equals(action)) {
                    handleStopCompletely();
                }
            }
        });
        mediaSession.setActive(true);
        loadBluetoothConfig();
        registerBluetoothCallback();
        registerScreenStateReceiver();
    }

    private void registerScreenStateReceiver() {
        if (screenReceiverRegistered) return;
        try {
            IntentFilter sf = new IntentFilter();
            sf.addAction(Intent.ACTION_SCREEN_ON);
            sf.addAction(Intent.ACTION_SCREEN_OFF);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(screenStateReceiver, sf, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(screenStateReceiver, sf);
            }
            screenReceiverRegistered = true;
        } catch (Throwable ignored) {}
    }

    private void unregisterScreenStateReceiver() {
        if (!screenReceiverRegistered) return;
        try {
            unregisterReceiver(screenStateReceiver);
        } catch (Throwable ignored) {}
        screenReceiverRegistered = false;
    }

    private void registerNoisyReceiver() {
        if (noisyReceiverRegistered) return;
        try {
            IntentFilter f = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(noisyReceiver, f, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(noisyReceiver, f);
            }
            noisyReceiverRegistered = true;
        } catch (Throwable ignored) {}
    }

    private void unregisterNoisyReceiver() {
        if (!noisyReceiverRegistered) return;
        try {
            unregisterReceiver(noisyReceiver);
        } catch (Throwable ignored) {}
        noisyReceiverRegistered = false;
    }

    private void requestNativeAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(focusListener)
                    .build();
                audioManager.requestAudioFocus(focusRequest);
            } else {
                audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
        } catch (Throwable ignored) {}
    }

    private void abandonNativeAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
                focusRequest = null;
            } else {
                audioManager.abandonAudioFocus(focusListener);
            }
        } catch (Throwable ignored) {}
    }

    private void createChannel() {
        if (notificationManager == null) return;
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "Media Playback Controls",
            NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Lockscreen and notification player controls for NEXUS #1");
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        notificationManager.createNotificationChannel(ch);
    }

    private boolean isLowRamDevice() {
        try {
            ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
            boolean low = am != null && am.isLowRamDevice();
            cachedLowRam = low;
            return low;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private int getMaxArtworkSize() {
        return isLowRamDevice() ? 256 : 512;
    }

    private int calculateInSampleSize(int rawW, int rawH, int targetSize) {
        int inSampleSize = 1;
        int minDim = Math.min(rawW, rawH);
        while ((minDim / (inSampleSize * 2)) >= targetSize) {
            inSampleSize *= 2;
        }
        return Math.max(1, inSampleSize);
    }

    private void loadDefaultCover() {
        try {
            int size = Math.min(256, Math.max(128, getMaxArtworkSize()));
            Bitmap bmp = Bitmap.createBitmap(size, size, isLowRamDevice() ? Bitmap.Config.RGB_565 : Bitmap.Config.ARGB_8888);
            android.graphics.Canvas c = new android.graphics.Canvas(bmp);
            c.drawColor(android.graphics.Color.rgb(11, 12, 16));
            android.graphics.Paint ring = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            ring.setStyle(android.graphics.Paint.Style.STROKE);
            ring.setStrokeWidth(size * 0.022f);
            ring.setColor(android.graphics.Color.rgb(39, 42, 54));
            c.drawCircle(size * 0.5f, size * 0.5f, size * 0.34f, ring);
            android.graphics.Paint note = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            note.setStyle(android.graphics.Paint.Style.STROKE);
            note.setStrokeCap(android.graphics.Paint.Cap.ROUND);
            note.setStrokeJoin(android.graphics.Paint.Join.ROUND);
            note.setStrokeWidth(size * 0.052f);
            note.setColor(android.graphics.Color.rgb(113, 113, 122));
            c.drawLine(size * 0.43f, size * 0.64f, size * 0.43f, size * 0.36f, note);
            c.drawLine(size * 0.43f, size * 0.36f, size * 0.66f, size * 0.31f, note);
            c.drawLine(size * 0.66f, size * 0.31f, size * 0.66f, size * 0.57f, note);
            note.setStyle(android.graphics.Paint.Style.FILL);
            c.drawCircle(size * 0.375f, size * 0.65f, size * 0.068f, note);
            c.drawCircle(size * 0.605f, size * 0.58f, size * 0.068f, note);
            defaultCoverBitmap = bmp;
        } catch (Throwable ignored) {}
    }

    private Bitmap cropSquareBitmap(Bitmap src, int targetSize) {
        if (src == null) return null;
        int w = src.getWidth();
        int h = src.getHeight();
        int sq = Math.min(w, h);
        int x = Math.max(0, (w - sq) / 2);
        int y = Math.max(0, (h - sq) / 2);
        Bitmap cropped = Bitmap.createBitmap(src, x, y, sq, sq);
        if (sq == targetSize) return cropped;
        Bitmap scaled = Bitmap.createScaledBitmap(cropped, targetSize, targetSize, true);
        if (scaled != cropped && !cropped.isRecycled()) {
            cropped.recycle();
        }
        return scaled;
    }

    private Bitmap decodeArtworkBytes(byte[] bytes, String cacheKey) {
        if (bytes == null || bytes.length == 0) {
            currentArtRawBytes = null;
            currentArtRawMime = "";
            return defaultCoverBitmap;
        }
        try {
            boolean isGif = bytes.length >= 6 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8';
            if (isGif && bytes.length <= 6 * 1024 * 1024) {
                currentArtRawBytes = bytes;
                currentArtRawMime = "image/gif";
            } else {
                currentArtRawBytes = null;
                currentArtRawMime = "";
            }
            int targetSize = getMaxArtworkSize();
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                return defaultCoverBitmap;
            }
            BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
            decodeOpts.inSampleSize = calculateInSampleSize(bounds.outWidth, bounds.outHeight, targetSize);
            if (isLowRamDevice()) {
                decodeOpts.inPreferredConfig = Bitmap.Config.RGB_565;
            }
            Bitmap decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, decodeOpts);
            if (decoded != null) {
                Bitmap sq = cropSquareBitmap(decoded, targetSize);
                if (sq != decoded && !decoded.isRecycled()) decoded.recycle();
                lastArtDataUrl = cacheKey;
                return sq;
            }
        } catch (OutOfMemoryError oom) {
            return defaultCoverBitmap;
        } catch (Throwable ignored) {}
        return defaultCoverBitmap;
    }

    private Bitmap decodeArtwork(String base64OrDataUrl) {
        if (base64OrDataUrl == null || base64OrDataUrl.isEmpty()) {
            lastArtDataUrl = null;
            return defaultCoverBitmap;
        }
        if (Objects.equals(lastArtDataUrl, base64OrDataUrl) && currentArtBitmap != null && !currentArtBitmap.isRecycled()) {
            return currentArtBitmap;
        }
        try {
            String clean = base64OrDataUrl;
            int commaIdx = clean.indexOf(',');
            if (clean.startsWith("data:") && commaIdx > 0) {
                clean = clean.substring(commaIdx + 1);
            }
            byte[] bytes = Base64.decode(clean.trim(), Base64.DEFAULT);
            return decodeArtworkBytes(bytes, base64OrDataUrl);
        } catch (OutOfMemoryError oom) {
            return defaultCoverBitmap;
        } catch (Throwable ignored) {}
        return defaultCoverBitmap;
    }

    private void loadArtworkFromPathAsync(final String absPath, final int gen) {
        if (absPath == null || absPath.isEmpty()) return;
        artExec.execute(() -> {
            MediaMetadataRetriever mmr = null;
            try {
                mmr = new MediaMetadataRetriever();
                mmr.setDataSource(absPath);
                byte[] pic = mmr.getEmbeddedPicture();
                final Bitmap bmp = (pic != null && pic.length > 0) ? decodeArtworkBytes(pic, absPath) : defaultCoverBitmap;
                mainHandler.post(() -> {
                    if (gen != playGeneration) return;
                    currentArtBitmap = bmp != null ? bmp : defaultCoverBitmap;
                    updateMetadataOnly();
                    postForegroundNotification();
                });
            } catch (Throwable ignored) {
            } finally {
                if (mmr != null) {
                    try { mmr.release(); } catch (Throwable ignored) {}
                }
            }
        });
    }

    private void parseQueueJson(String queueJson) {
        if (queueJson == null || queueJson.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(queueJson);
            synchronized (queueItems) {
                queueItems.clear();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    QueueEntry q = new QueueEntry();
                    q.id = o.optString("id", "");
                    q.absolutePath = o.optString("absolutePath", "");
                    q.url = o.optString("url", "");
                    q.title = o.optString("title", "NEXUS #1");
                    q.artist = o.optString("artist", "<unknown>");
                    q.album = o.optString("album", "NEXUS #1");
                    q.durationMs = Math.max(0L, o.optLong("durationMs", 0L));
                    q.isFavorite = o.optBoolean("isFavorite", false);
                    if (!q.id.isEmpty()) queueItems.add(q);
                }
            }
        } catch (Throwable ignored) {}
    }

    private void persistQueueToPrefs(String queueJson) {
        try {
            SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            SharedPreferences.Editor ed = sp.edit()
                .putString("trackId", currentTrackId != null ? currentTrackId : "")
                .putString("title", currentTitle != null ? currentTitle : "NEXUS #1")
                .putString("artist", currentArtist != null ? currentArtist : "<unknown>")
                .putString("album", currentAlbum != null ? currentAlbum : "NEXUS #1")
                .putLong("durationMs", Math.max(0L, currentDurationMs))
                .putLong("positionMs", Math.max(0L, currentPositionMs))
                .putInt("queueIndex", queueIndex)
                .putString("repeatMode", repeatMode != null ? repeatMode : "off")
                .putBoolean("shuffleMode", shuffleMode)
                .putBoolean("isFavorite", currentFavorite)
                .putFloat("rate", currentRate)
                .putFloat("volume", currentVolume)
                .putBoolean("hasActiveTrack", isNativeEngineActive || (currentTrackId != null && !currentTrackId.isEmpty()));
            if (queueJson != null && !queueJson.isEmpty()) {
                ed.putString("queueJson", queueJson);
            }
            ed.apply();
        } catch (Throwable ignored) {}
    }

    private void restoreQueueFromPrefs() {
        try {
            SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String qj = sp.getString("queueJson", "");
            if (qj != null && !qj.isEmpty()) parseQueueJson(qj);
            queueIndex = Math.max(0, sp.getInt("queueIndex", 0));
            repeatMode = sp.getString("repeatMode", "off");
            shuffleMode = sp.getBoolean("shuffleMode", false);
            currentRate = Math.max(0.25f, Math.min(3.0f, sp.getFloat("rate", 1.0f)));
            currentVolume = Math.max(0f, Math.min(1f, sp.getFloat("volume", 1.0f)));
            currentFavorite = sp.getBoolean("isFavorite", false);
            String savedId = sp.getString("trackId", "");
            if (savedId != null && !savedId.isEmpty()) {
                currentTrackId = savedId;
                currentTitle = sp.getString("title", currentTitle);
                currentArtist = sp.getString("artist", currentArtist);
                currentAlbum = sp.getString("album", currentAlbum);
                currentDurationMs = Math.max(0L, sp.getLong("durationMs", 0L));
                currentPositionMs = Math.max(0L, sp.getLong("positionMs", 0L));
            }
        } catch (Throwable ignored) {}
    }

    private QueueEntry findActiveQueueEntry() {
        synchronized (queueItems) {
            if (queueItems.isEmpty()) return null;
            if (currentTrackId != null && !currentTrackId.isEmpty()) {
                for (int i = 0; i < queueItems.size(); i++) {
                    QueueEntry q = queueItems.get(i);
                    if (q != null && currentTrackId.equals(q.id)) {
                        queueIndex = i;
                        return q;
                    }
                }
            }
            if (queueIndex >= 0 && queueIndex < queueItems.size()) {
                return queueItems.get(queueIndex);
            }
            queueIndex = 0;
            return queueItems.get(0);
        }
    }

    private boolean rebuildNativeFromCurrentPosition() {
        QueueEntry q = findActiveQueueEntry();
        if (q == null) return false;
        boolean hasPath = q.absolutePath != null && !q.absolutePath.isEmpty();
        boolean hasUrl = q.url != null && !q.url.isEmpty();
        if (!hasPath && !hasUrl) return false;
        String title = (currentTitle != null && !currentTitle.isEmpty() && !"NEXUS #1".equals(currentTitle)) ? currentTitle : q.title;
        String artist = (currentArtist != null && !currentArtist.isEmpty()) ? currentArtist : q.artist;
        String album = (currentAlbum != null && !currentAlbum.isEmpty()) ? currentAlbum : q.album;
        long dur = currentDurationMs > 0L ? currentDurationMs : q.durationMs;
        long pos = Math.max(0L, currentPositionMs);
        if (dur > 0L && pos >= dur - 1000L) pos = 0L;
        return startNativeEntry(
            q.id,
            q.absolutePath,
            q.url,
            title,
            artist,
            album,
            dur,
            pos,
            currentRate,
            currentVolume,
            currentFavorite || q.isFavorite,
            null
        );
    }

    private void releaseNativePlayerOnly() {
        mainHandler.removeCallbacks(progressTickRunnable);
        nativePrepared = false;
        if (nativePlayer != null) {
            try { nativePlayer.setOnPreparedListener(null); } catch (Throwable ignored) {}
            try { nativePlayer.setOnCompletionListener(null); } catch (Throwable ignored) {}
            try { nativePlayer.setOnErrorListener(null); } catch (Throwable ignored) {}
            try { nativePlayer.stop(); } catch (Throwable ignored) {}
            try { nativePlayer.reset(); } catch (Throwable ignored) {}
            try { nativePlayer.release(); } catch (Throwable ignored) {}
            nativePlayer = null;
        }
        if (activeFis != null) {
            try { activeFis.close(); } catch (Throwable ignored) {}
            activeFis = null;
        }
    }

    private void applyPlayerVolume(float vol) {
        float v = Math.max(0f, Math.min(1f, vol));
        try {
            if (nativePlayer != null) {
                nativePlayer.setVolume(v, v);
            }
        } catch (Throwable ignored) {}
    }

    private void applyPlayerRate(float rate, boolean allowOnlyWhenPlaying) {
        float r = Math.max(0.25f, Math.min(3.0f, rate));
        currentRate = r;
        if (Build.VERSION.SDK_INT < 23 || nativePlayer == null || !nativePrepared) return;
        try {
            if (allowOnlyWhenPlaying && !nativePlayer.isPlaying()) return;
            PlaybackParams pp = nativePlayer.getPlaybackParams();
            pp.setSpeed(r);
            nativePlayer.setPlaybackParams(pp);
        } catch (Throwable ignored) {}
    }

    private boolean startNativeEntry(String id, String absPath, String url, String title, String artist, String album, long durMs, long seekMs, float rate, float vol, boolean fav, String artB64) {
        final int gen = ++playGeneration;
        releaseNativePlayerOnly();
        isNativeEngineActive = true;
        currentTrackId = id != null ? id : "";
        currentTitle = (title != null && !title.isEmpty()) ? title : "NEXUS #1";
        currentArtist = (artist != null && !artist.isEmpty()) ? artist : "<unknown>";
        currentAlbum = (album != null && !album.isEmpty()) ? album : "NEXUS #1";
        currentDurationMs = Math.max(0L, durMs);
        currentPositionMs = Math.max(0L, seekMs);
        pendingSeekMs = currentPositionMs;
        currentRate = Math.max(0.25f, Math.min(3.0f, rate));
        currentVolume = Math.max(0f, Math.min(1f, vol));
        currentFavorite = fav;
        nativePlayingWanted = true;
        currentPlaying = true;
        pausedByFocusLoss = false;
        pausedByBtDisconnect = false;
        stalePlayTicks = 0;
        tickPersistCounter = 0;

        if (artB64 != null && !artB64.isEmpty()) {
            currentArtBitmap = decodeArtwork(artB64);
        } else {
            currentArtBitmap = defaultCoverBitmap;
            if (absPath != null && !absPath.isEmpty()) {
                loadArtworkFromPathAsync(absPath, gen);
            }
        }
        if (currentArtBitmap == null) currentArtBitmap = defaultCoverBitmap;

        if (mediaSession != null && !mediaSession.isActive()) {
            mediaSession.setActive(true);
        }
        requestNativeAudioFocus();
        registerNoisyReceiver();
        updateWakeLock(true);
        updateMetadataOnly();
        updatePlaybackStateOnly();
        postForegroundNotification();

        try {
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
            );
            mp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mp.setVolume(currentVolume, currentVolume);

            boolean sourceSet = false;
            if (absPath != null && !absPath.isEmpty()) {
                File f = new File(absPath);
                if (f.exists() && f.isFile() && f.canRead()) {
                    activeFis = new FileInputStream(f);
                    mp.setDataSource(activeFis.getFD());
                    sourceSet = true;
                }
            }
            if (!sourceSet && url != null && !url.isEmpty()) {
                mp.setDataSource(url);
                sourceSet = true;
            }
            if (!sourceSet) {
                releaseNativePlayerOnly();
                return false;
            }

            mp.setOnPreparedListener(player -> {
                if (gen != playGeneration) return;
                nativePrepared = true;
                errorRetryCount = 0;
                stalePlayTicks = 0;
                long dur = 0L;
                try { dur = player.getDuration(); } catch (Throwable ignored) {}
                if (dur > 0L) currentDurationMs = dur;
                if (pendingSeekMs >= 500L && (currentDurationMs <= 0L || pendingSeekMs < currentDurationMs - 1500L)) {
                    try { player.seekTo((int) Math.min(Integer.MAX_VALUE, pendingSeekMs)); } catch (Throwable ignored) {}
                }
                pendingSeekMs = 0L;
                if (nativePlayingWanted) {
                    try {
                        applyPlayerVolume(currentVolume);
                        player.start();
                        currentPlaying = true;
                        if (Math.abs(currentRate - 1.0f) > 0.01f) {
                            applyPlayerRate(currentRate, true);
                        }
                    } catch (Throwable ignored) {}
                    mainHandler.removeCallbacks(progressTickRunnable);
                    mainHandler.postDelayed(progressTickRunnable, 1000L);
                } else {
                    currentPlaying = false;
                }
                updateMetadataOnly();
                updatePlaybackStateOnly();
                postForegroundNotification();
                emitState(false, false);
            });

            mp.setOnCompletionListener(player -> {
                if (gen != playGeneration) return;
                errorRetryCount = 0;
                emitState(true, false);
                skipNextNative(true);
            });

            mp.setOnErrorListener((player, what, extra) -> {
                if (gen != playGeneration) return true;
                nativePrepared = false;
                if (nativePlayingWanted && errorRetryCount < 1) {
                    errorRetryCount++;
                    mainHandler.postDelayed(() -> {
                        if (gen == playGeneration && nativePlayingWanted) {
                            if (!rebuildNativeFromCurrentPosition()) {
                                currentPlaying = false;
                                emitState(false, true);
                                updatePlaybackStateOnly();
                                postForegroundNotification();
                            }
                        }
                    }, 250L);
                    return true;
                }
                currentPlaying = false;
                emitState(false, true);
                updatePlaybackStateOnly();
                postForegroundNotification();
                return true;
            });

            nativePlayer = mp;
            mp.prepareAsync();
            persistQueueToPrefs(null);
            emitState(false, false);
            return true;
        } catch (Throwable t) {
            releaseNativePlayerOnly();
            return false;
        }
    }

    private void pauseNativePlayback() {
        nativePlayingWanted = false;
        currentPlaying = false;
        pausedByBtDisconnect = false;
        stalePlayTicks = 0;
        lastPausedAtMs = System.currentTimeMillis();
        mainHandler.removeCallbacks(progressTickRunnable);
        try {
            if (nativePlayer != null && nativePrepared) {
                try {
                    long pos = nativePlayer.getCurrentPosition();
                    if (pos >= 0L) currentPositionMs = pos;
                } catch (Throwable ignored) {}
                if (nativePlayer.isPlaying()) {
                    nativePlayer.pause();
                }
            }
        } catch (Throwable ignored) {}
        persistQueueToPrefs(null);
        updateWakeLock(false);
        updatePlaybackStateOnly();
        postForegroundNotification();
        emitState(false, false);
    }

    private void resumeNativePlayback() {
        nativePlayingWanted = true;
        pausedByFocusLoss = false;
        pausedByBtDisconnect = false;
        stalePlayTicks = 0;
        lastPausedAtMs = 0L;
        if (mediaSession != null && !mediaSession.isActive()) {
            try { mediaSession.setActive(true); } catch (Throwable ignored) {}
        }
        requestNativeAudioFocus();
        registerNoisyReceiver();
        updateWakeLock(true);
        boolean resumedDirectly = false;
        try {
            if (nativePlayer != null && nativePrepared) {
                applyPlayerVolume(currentVolume);
                if (!nativePlayer.isPlaying()) {
                    nativePlayer.start();
                }
                resumedDirectly = nativePlayer.isPlaying();
                if (resumedDirectly) {
                    if (Math.abs(currentRate - 1.0f) > 0.01f) {
                        applyPlayerRate(currentRate, true);
                    }
                    mainHandler.removeCallbacks(progressTickRunnable);
                    mainHandler.postDelayed(progressTickRunnable, 1000L);
                }
            }
        } catch (Throwable ignored) {
            resumedDirectly = false;
        }
        if (resumedDirectly) {
            errorRetryCount = 0;
            currentPlaying = true;
            updatePlaybackStateOnly();
            postForegroundNotification();
            emitState(false, false);
            return;
        }
        // After long pauses (minutes, hours, or days), Android may reclaim the idle MediaPlayer,
        // AudioTrack, file descriptor, or service process — rebuild and re-prepare at currentPositionMs.
        errorRetryCount = 0;
        if (rebuildNativeFromCurrentPosition()) {
            return;
        }
        nativePlayingWanted = false;
        currentPlaying = false;
        updateWakeLock(false);
        updatePlaybackStateOnly();
        postForegroundNotification();
        emitState(false, false);
        MediaNotificationPlugin.emitMediaAction("play", -1L);
    }

    private void seekNative(long posMs) {
        currentPositionMs = Math.max(0L, posMs);
        try {
            if (nativePlayer != null && nativePrepared) {
                nativePlayer.seekTo((int) Math.min(Integer.MAX_VALUE, currentPositionMs));
            } else {
                pendingSeekMs = currentPositionMs;
            }
        } catch (Throwable ignored) {}
        persistQueueToPrefs(null);
        updatePlaybackStateOnly();
        emitState(false, false);
    }

    private void skipNextNative(boolean autoAdvance) {
        synchronized (queueItems) {
            if (queueItems.isEmpty()) {
                if (autoAdvance) pauseNativePlayback();
                return;
            }
            if (autoAdvance && "one".equals(repeatMode)) {
                seekNative(0L);
                resumeNativePlayback();
                return;
            }
            int nextIdx = queueIndex + 1;
            if (shuffleMode && queueItems.size() > 1) {
                int cand = queueIndex;
                for (int tries = 0; tries < 6 && cand == queueIndex; tries++) {
                    cand = rng.nextInt(queueItems.size());
                }
                nextIdx = cand;
            } else if (nextIdx >= queueItems.size()) {
                if (autoAdvance && "off".equals(repeatMode)) {
                    pauseNativePlayback();
                    return;
                }
                nextIdx = 0;
            }
            queueIndex = nextIdx;
            QueueEntry q = queueItems.get(queueIndex);
            startNativeEntry(q.id, q.absolutePath, q.url, q.title, q.artist, q.album, q.durationMs, 0L, currentRate, currentVolume, q.isFavorite, null);
        }
    }

    private void skipPreviousNative() {
        if (currentPositionMs > 3000L) {
            seekNative(0L);
            return;
        }
        synchronized (queueItems) {
            if (queueItems.isEmpty()) return;
            queueIndex = queueIndex > 0 ? queueIndex - 1 : queueItems.size() - 1;
            QueueEntry q = queueItems.get(queueIndex);
            startNativeEntry(q.id, q.absolutePath, q.url, q.title, q.artist, q.album, q.durationMs, 0L, currentRate, currentVolume, q.isFavorite, null);
        }
    }

    private void toggleFavoriteNativeOrEmit() {
        if (isNativeEngineActive) {
            currentFavorite = !currentFavorite;
            synchronized (queueItems) {
                if (queueIndex >= 0 && queueIndex < queueItems.size()) {
                    queueItems.get(queueIndex).isFavorite = currentFavorite;
                }
            }
            updatePlaybackStateOnly();
            postForegroundNotification();
            emitState(false, false);
        }
        MediaNotificationPlugin.emitMediaAction("favorite", -1L);
    }

    private JSObject buildStateObject(boolean completed, boolean error) {
        JSObject obj = new JSObject();
        obj.put("active", isNativeEngineActive);
        obj.put("playing", currentPlaying);
        obj.put("trackId", currentTrackId);
        obj.put("title", currentTitle);
        obj.put("artist", currentArtist);
        obj.put("album", currentAlbum);
        obj.put("positionMs", currentPositionMs);
        obj.put("durationMs", currentDurationMs);
        obj.put("playbackRate", (double) currentRate);
        obj.put("queueIndex", queueIndex);
        obj.put("isFavorite", currentFavorite);
        if (completed) obj.put("completed", true);
        if (error) obj.put("error", true);
        return obj;
    }

    private void emitState(boolean completed, boolean error) {
        MediaNotificationPlugin.emitNativePlaybackState(buildStateObject(completed, error));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        String act = intent.getAction();
        if (ACTION_FAVORITE.equals(act)) {
            toggleFavoriteNativeOrEmit();
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_PREV.equals(act)) {
            if (isNativeEngineActive || !queueItems.isEmpty()) skipPreviousNative();
            else MediaNotificationPlugin.emitMediaAction("previous", -1L);
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_PLAY_PAUSE.equals(act)) {
            if (isNativeEngineActive || findActiveQueueEntry() != null) {
                if (currentPlaying) pauseNativePlayback();
                else resumeNativePlayback();
            } else {
                MediaNotificationPlugin.emitMediaAction(currentPlaying ? "pause" : "play", -1L);
            }
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_NEXT.equals(act)) {
            if (isNativeEngineActive || !queueItems.isEmpty()) skipNextNative(false);
            else MediaNotificationPlugin.emitMediaAction("next", -1L);
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(act)) {
            handleStopCompletely();
            return START_NOT_STICKY;
        }
        if (ACTION_CLEAR_MEDIA.equals(act)) {
            stopServiceAndNotification();
            return START_NOT_STICKY;
        }
        if (ACTION_NATIVE_PLAY.equals(act)) {
            String qj = intent.getStringExtra("queueJson");
            if (qj != null && !qj.isEmpty()) {
                parseQueueJson(qj);
            }
            queueIndex = Math.max(0, intent.getIntExtra("queueIndex", 0));
            String rm = intent.getStringExtra("repeatMode");
            if (rm != null && !rm.isEmpty()) repeatMode = rm;
            shuffleMode = intent.getBooleanExtra("shuffle", shuffleMode);
            long artToken = intent.getLongExtra("artToken", -1L);
            String art = artToken > 0L ? artworkQueue.remove(artToken) : null;
            if (art == null && intent.getBooleanExtra("hasPendingArt", false)) {
                art = pendingArtworkBase64;
            }
            boolean ok = startNativeEntry(
                intent.getStringExtra("id"),
                intent.getStringExtra("absolutePath"),
                intent.getStringExtra("url"),
                intent.getStringExtra("title"),
                intent.getStringExtra("artist"),
                intent.getStringExtra("album"),
                intent.getLongExtra("durationMs", 0L),
                intent.getLongExtra("positionMs", 0L),
                intent.getFloatExtra("playbackRate", 1.0f),
                intent.getFloatExtra("volume", 1.0f),
                intent.getBooleanExtra("isFavorite", false),
                art
            );
            if (ok && qj != null) persistQueueToPrefs(qj);
            return START_STICKY;
        }
        if (ACTION_NATIVE_SYNC_QUEUE.equals(act)) {
            String qj = intent.getStringExtra("queueJson");
            if (qj != null && !qj.isEmpty()) {
                parseQueueJson(qj);
                persistQueueToPrefs(qj);
            }
            queueIndex = Math.max(0, intent.getIntExtra("queueIndex", queueIndex));
            String rm = intent.getStringExtra("repeatMode");
            if (rm != null && !rm.isEmpty()) repeatMode = rm;
            shuffleMode = intent.getBooleanExtra("shuffle", shuffleMode);
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_NATIVE_PAUSE.equals(act)) {
            pauseNativePlayback();
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_NATIVE_RESUME.equals(act)) {
            resumeNativePlayback();
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_NATIVE_SEEK.equals(act)) {
            seekNative(intent.getLongExtra("positionMs", 0L));
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_NATIVE_VOLUME.equals(act)) {
            currentVolume = Math.max(0f, Math.min(1f, intent.getFloatExtra("volume", currentVolume)));
            applyPlayerVolume(currentVolume);
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_NATIVE_RATE.equals(act)) {
            float r = intent.getFloatExtra("rate", currentRate);
            applyPlayerRate(r, true);
            updatePlaybackStateOnly();
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_NATIVE_FAV.equals(act)) {
            currentFavorite = intent.getBooleanExtra("isFavorite", currentFavorite);
            synchronized (queueItems) {
                if (queueIndex >= 0 && queueIndex < queueItems.size()) {
                    queueItems.get(queueIndex).isFavorite = currentFavorite;
                }
            }
            updatePlaybackStateOnly();
            postForegroundNotification();
            return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
        }
        if (ACTION_UPDATE_POSITION.equals(act)) {
            if (isNativeEngineActive) return START_STICKY;
            boolean nextPlaying = intent.getBooleanExtra("isPlaying", currentPlaying);
            currentDurationMs = Math.max(0L, intent.getLongExtra("durationMs", currentDurationMs));
            currentPositionMs = Math.max(0L, intent.getLongExtra("positionMs", currentPositionMs));
            currentRate = intent.getFloatExtra("playbackRate", currentRate);
            boolean stateChanged = nextPlaying != currentPlaying;
            if (!nextPlaying && currentPlaying) {
                lastPausedAtMs = System.currentTimeMillis();
            } else if (nextPlaying) {
                lastPausedAtMs = 0L;
            }
            currentPlaying = nextPlaying;
            updateWakeLock(currentPlaying);
            updateMetadataOnly();
            updatePlaybackStateOnly();
            if (stateChanged || (currentPlaying && !isServiceForeground)) {
                postForegroundNotification();
            }
            return START_NOT_STICKY;
        }
        if (ACTION_UPDATE_MEDIA.equals(act)) {
            if (isNativeEngineActive) {
                boolean fav = intent.getBooleanExtra("isFavorite", currentFavorite);
                currentFavorite = fav;
                updatePlaybackStateOnly();
                postForegroundNotification();
                return START_STICKY;
            }
            currentTitle = intent.getStringExtra("title");
            if (currentTitle == null || currentTitle.isEmpty()) currentTitle = "NEXUS #1";
            currentArtist = intent.getStringExtra("artist");
            if (currentArtist == null || currentArtist.isEmpty()) currentArtist = "<unknown>";
            currentAlbum = intent.getStringExtra("album");
            if (currentAlbum == null || currentAlbum.isEmpty()) currentAlbum = "NEXUS #1";
            currentPlaying = intent.getBooleanExtra("isPlaying", false);
            currentFavorite = intent.getBooleanExtra("isFavorite", false);
            currentDurationMs = Math.max(0L, intent.getLongExtra("durationMs", 0L));
            currentPositionMs = Math.max(0L, intent.getLongExtra("positionMs", 0L));
            currentRate = intent.getFloatExtra("playbackRate", 1.0f);

            long artToken = intent.getLongExtra("artToken", -1L);
            String art = artToken > 0L ? artworkQueue.remove(artToken) : null;
            if (art == null && intent.getBooleanExtra("hasPendingArt", false)) {
                art = pendingArtworkBase64;
            }
            if (art == null && intent.hasExtra("artworkBase64")) {
                art = intent.getStringExtra("artworkBase64");
            }
            currentArtBitmap = decodeArtwork(art);
            if (currentArtBitmap == null) currentArtBitmap = defaultCoverBitmap;

            if (mediaSession != null && !mediaSession.isActive()) {
                mediaSession.setActive(true);
            }
            updateWakeLock(currentPlaying);
            updateMetadataOnly();
            updatePlaybackStateOnly();
            postForegroundNotification();
            return START_NOT_STICKY;
        }
        return isNativeEngineActive ? START_STICKY : START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (isNativeEngineActive) {
            persistQueueToPrefs(null);
            if (currentPlaying || nativePrepared) {
                try {
                    postForegroundNotification();
                } catch (Throwable ignored) {}
                return;
            }
        }
        super.onTaskRemoved(rootIntent);
    }

    private void updateWakeLock(boolean active) {
        try {
            if (playbackWakeLock == null) return;
            if (active) {
                if (!playbackWakeLock.isHeld()) {
                    playbackWakeLock.acquire();
                }
            } else {
                if (playbackWakeLock.isHeld()) {
                    playbackWakeLock.release();
                }
            }
        } catch (Throwable ignored) {}
    }

    private void handleStopCompletely() {
        MediaNotificationPlugin.emitMediaAction("stop", -1L);
        stopServiceAndNotification();
    }

    private void stopServiceAndNotification() {
        currentPlaying = false;
        nativePlayingWanted = false;
        isNativeEngineActive = false;
        isServiceForeground = false;
        releaseNativePlayerOnly();
        abandonNativeAudioFocus();
        unregisterNoisyReceiver();
        pausedByBtDisconnect = false;
        updateWakeLock(false);
        emitState(false, false);
        try {
            if (mediaSession != null) {
                PlaybackState stopped = new PlaybackState.Builder()
                    .setState(PlaybackState.STATE_STOPPED, 0L, 0f, SystemClock.elapsedRealtime())
                    .setActions(0L)
                    .build();
                mediaSession.setPlaybackState(stopped);
                mediaSession.setActive(false);
            }
        } catch (Throwable ignored) {}
        try {
            stopForeground(Service.STOP_FOREGROUND_REMOVE);
        } catch (Throwable ignored) {}
        try {
            if (notificationManager != null) {
                notificationManager.cancel(NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {}
        stopSelf();
    }

    private void updateMetadataOnly() {
        if (mediaSession == null) return;
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);
        Bitmap art = currentArtBitmap != null ? currentArtBitmap : defaultCoverBitmap;
        if (art != null && !art.isRecycled()) {
            meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        }
        mediaSession.setMetadata(meta.build());
    }

    private void updatePlaybackStateOnly() {
        if (mediaSession == null) return;
        long actions = PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS
            | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_STOP;
        int state = currentPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        float speed = currentPlaying ? Math.max(0.25f, currentRate) : 0f;

        PlaybackState.Builder pb = new PlaybackState.Builder()
            .setActions(actions)
            .setState(state, currentPositionMs, speed, SystemClock.elapsedRealtime());

        pb.addCustomAction(
            new PlaybackState.CustomAction.Builder(
                "favorite",
                currentFavorite ? "Unfavorite" : "Favorite",
                currentFavorite ? R.drawable.ic_media_heart_filled : R.drawable.ic_media_heart_outline
            ).build()
        );
        pb.addCustomAction(
            new PlaybackState.CustomAction.Builder(
                "stop",
                "Stop",
                R.drawable.ic_media_stop
            ).build()
        );
        mediaSession.setPlaybackState(pb.build());
    }

    private PendingIntent makeActionPendingIntent(String action, int reqCode) {
        Intent i = new Intent(this, MediaNotificationService.class);
        i.setAction(action);
        return PendingIntent.getService(
            this,
            reqCode,
            i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private PendingIntent makeLaunchPendingIntent() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            this,
            2001,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void postForegroundNotification() {
        if (mediaSession == null) return;
        Bitmap art = currentArtBitmap != null ? currentArtBitmap : defaultCoverBitmap;

        Notification.Action favAction = new Notification.Action.Builder(
            Icon.createWithResource(this, currentFavorite ? R.drawable.ic_media_heart_filled : R.drawable.ic_media_heart_outline),
            currentFavorite ? "Unfavorite" : "Favorite",
            makeActionPendingIntent(ACTION_FAVORITE, 101)
        ).build();

        Notification.Action prevAction = new Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_media_prev),
            "Previous",
            makeActionPendingIntent(ACTION_PREV, 102)
        ).build();

        Notification.Action playPauseAction = new Notification.Action.Builder(
            Icon.createWithResource(this, currentPlaying ? R.drawable.ic_media_pause : R.drawable.ic_media_play),
            currentPlaying ? "Pause" : "Play",
            makeActionPendingIntent(ACTION_PLAY_PAUSE, 103)
        ).build();

        Notification.Action nextAction = new Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_media_next),
            "Next",
            makeActionPendingIntent(ACTION_NEXT, 104)
        ).build();

        Notification.Action stopAction = new Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_media_stop),
            "Stop",
            makeActionPendingIntent(ACTION_STOP, 105)
        ).build();

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_nexus_notif)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setSubText(currentAlbum)
            .setContentIntent(makeLaunchPendingIntent())
            .setDeleteIntent(makeActionPendingIntent(ACTION_CLEAR_MEDIA, 106))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(currentPlaying)
            .addAction(favAction)
            .addAction(prevAction)
            .addAction(playPauseAction)
            .addAction(nextAction)
            .addAction(stopAction)
            .setStyle(
                new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(1, 2, 3)
            );

        if (art != null && !art.isRecycled()) {
            builder.setLargeIcon(art);
        }

        Notification notif = builder.build();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(
                    NOTIFICATION_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
            } else {
                startForeground(NOTIFICATION_ID, notif);
            }
            isServiceForeground = true;
        } catch (Throwable ignored) {
            try {
                if (notificationManager != null) {
                    notificationManager.notify(NOTIFICATION_ID, notif);
                }
            } catch (Throwable ignored2) {}
        }
    }

    @Override
    public void onDestroy() {
        if (isNativeEngineActive) {
            try {
                if (nativePlayer != null && nativePrepared) {
                    long pos = nativePlayer.getCurrentPosition();
                    if (pos >= 0L) currentPositionMs = pos;
                }
            } catch (Throwable ignored) {}
            persistQueueToPrefs(null);
        }
        runningInstance = null;
        isServiceForeground = false;
        releaseNativePlayerOnly();
        abandonNativeAudioFocus();
        unregisterNoisyReceiver();
        unregisterBluetoothCallback();
        unregisterScreenStateReceiver();
        updateWakeLock(false);
        try { artExec.shutdownNow(); } catch (Throwable ignored) {}
        try {
            if (mediaSession != null) {
                mediaSession.setActive(false);
                mediaSession.release();
            }
        } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
`;

  const pluginJava = `package ${pkgName};

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.media.AudioManager;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.audiofx.AudioEffect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.util.ArrayList;

@CapacitorPlugin(
    name = "MediaNotification"
)
public class MediaNotificationPlugin extends Plugin {
    private static WeakReference<MediaNotificationPlugin> activeInstance = new WeakReference<>(null);

    private AudioManager audioManager;
    private boolean askedNotifPerm = false;
    private ContentObserver volumeObserver;
    private final Handler speechMainHandler = new Handler(Looper.getMainLooper());
    private SpeechRecognizer speechRecognizer = null;
    private boolean speechDesired = false;
    private String speechLang = "auto";
    private int speechErrors = 0;
    private boolean speechPermRetried = false;

    public static void noteUserInteraction() {
    }

    public static void emitMediaAction(String action, long positionMs) {
        MediaNotificationPlugin instance = activeInstance.get();
        if (instance == null) return;
        JSObject obj = new JSObject();
        obj.put("action", action);
        if (positionMs >= 0L) {
            obj.put("positionMs", positionMs);
        }
        try {
            instance.notifyListeners("mediaAction", obj);
        } catch (Throwable ignored) {}
    }

    public static void emitNativePlaybackState(JSObject state) {
        MediaNotificationPlugin instance = activeInstance.get();
        if (instance == null || state == null) return;
        try {
            instance.notifyListeners("nativePlaybackState", state);
        } catch (Throwable ignored) {}
    }

    private void clearKeepScreenOnRecursive(View v) {
        if (v == null) return;
        try {
            if (v.getKeepScreenOn()) {
                v.setKeepScreenOn(false);
            }
            if (v instanceof ViewGroup) {
                ViewGroup vg = (ViewGroup) v;
                for (int i = 0; i < vg.getChildCount(); i++) {
                    clearKeepScreenOnRecursive(vg.getChildAt(i));
                }
            }
        } catch (Throwable ignored) {}
    }

    private void enforceNaturalScreenTimeoutOnViews() {
        if (getActivity() == null) return;
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                clearKeepScreenOnRecursive(getActivity().getWindow().getDecorView());
            } catch (Throwable ignored) {}
        });
    }

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        volumeObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
            @Override
            public void onChange(boolean selfChange) {
                super.onChange(selfChange);
                notifySystemVolume();
            }
        };
        try {
            getContext().getContentResolver().registerContentObserver(
                Settings.System.CONTENT_URI,
                true,
                volumeObserver
            );
        } catch (Throwable ignored) {}
    }

    @Override
    protected void handleOnDestroy() {
        activeInstance = new WeakReference<>(null);
        speechDesired = false;
        destroyNativeSpeechOnMain();
        if (volumeObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(volumeObserver);
            } catch (Throwable ignored) {}
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void noteUserInteraction(PluginCall call) {
        noteUserInteraction();
        call.resolve();
    }

    private void ensureNotificationPermissionIfNeeded() {
        if (askedNotifPerm || Build.VERSION.SDK_INT < 33) return;
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            askedNotifPerm = true;
            if (getActivity() != null) {
                ActivityCompat.requestPermissions(
                    getActivity(),
                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                    9011
                );
            }
        }
    }

    private void startSvc(Intent i, boolean foreground) {
        Context ctx = getContext();
        try {
            if (foreground && !MediaNotificationService.isServiceForeground) {
                ContextCompat.startForegroundService(ctx, i);
            } else {
                ctx.startService(i);
            }
        } catch (Throwable t) {
            try {
                ctx.startService(i);
            } catch (Throwable ignored) {}
        }
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        ensureNotificationPermissionIfNeeded();
        JSObject res = new JSObject();
        boolean granted = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED;
        res.put("granted", granted);
        call.resolve(res);
    }

    @PluginMethod
    public void nativePlayTrack(PluginCall call) {
        Context ctx = getContext();
        ensureNotificationPermissionIfNeeded();
        enforceNaturalScreenTimeoutOnViews();
        String absPath = call.getString("absolutePath", "");
        String url = call.getString("url", "");
        if ((absPath == null || absPath.isEmpty()) && (url == null || url.isEmpty())) {
            JSObject r = new JSObject();
            r.put("started", false);
            call.resolve(r);
            return;
        }
        Intent i = new Intent(ctx, MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_PLAY);
        i.putExtra("id", call.getString("id", ""));
        i.putExtra("absolutePath", absPath);
        i.putExtra("url", url);
        i.putExtra("title", call.getString("title", "NEXUS #1"));
        i.putExtra("artist", call.getString("artist", "<unknown>"));
        i.putExtra("album", call.getString("album", "NEXUS #1"));
        i.putExtra("isFavorite", Boolean.TRUE.equals(call.getBoolean("isFavorite", false)));
        Number dur = call.getDouble("durationMs", 0.0);
        Number pos = call.getDouble("positionMs", 0.0);
        Number rate = call.getDouble("playbackRate", 1.0);
        Number vol = call.getDouble("volume", 1.0);
        i.putExtra("durationMs", dur != null ? dur.longValue() : 0L);
        i.putExtra("positionMs", pos != null ? pos.longValue() : 0L);
        i.putExtra("playbackRate", rate != null ? rate.floatValue() : 1.0f);
        i.putExtra("volume", vol != null ? vol.floatValue() : 1.0f);
        i.putExtra("queueJson", call.getString("queueJson", ""));
        i.putExtra("queueIndex", call.getInt("queueIndex", 0));
        i.putExtra("repeatMode", call.getString("repeatMode", "off"));
        i.putExtra("shuffle", Boolean.TRUE.equals(call.getBoolean("shuffle", false)));
        String art = call.getString("artworkBase64", null);
        long artToken = MediaNotificationService.enqueuePendingArtwork(art);
        i.putExtra("artToken", artToken);
        i.putExtra("hasPendingArt", art != null && !art.isEmpty());
        startSvc(i, true);
        JSObject r = new JSObject();
        r.put("started", true);
        call.resolve(r);
    }

    @PluginMethod
    public void nativeSyncQueue(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_SYNC_QUEUE);
        i.putExtra("queueJson", call.getString("queueJson", ""));
        i.putExtra("queueIndex", call.getInt("queueIndex", 0));
        i.putExtra("repeatMode", call.getString("repeatMode", "off"));
        i.putExtra("shuffle", Boolean.TRUE.equals(call.getBoolean("shuffle", false)));
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void nativePause(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_PAUSE);
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void nativeResume(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_RESUME);
        startSvc(i, true);
        call.resolve();
    }

    @PluginMethod
    public void nativeSeek(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_SEEK);
        Number pos = call.getDouble("positionMs", 0.0);
        i.putExtra("positionMs", pos != null ? pos.longValue() : 0L);
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void nativeSetVolume(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_VOLUME);
        Number vol = call.getDouble("volume", 1.0);
        i.putExtra("volume", vol != null ? vol.floatValue() : 1.0f);
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void nativeSetPlaybackRate(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_RATE);
        Number rate = call.getDouble("rate", 1.0);
        i.putExtra("rate", rate != null ? rate.floatValue() : 1.0f);
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void nativeSetFavorite(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_NATIVE_FAV);
        i.putExtra("isFavorite", Boolean.TRUE.equals(call.getBoolean("isFavorite", false)));
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void nativeStop(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_CLEAR_MEDIA);
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void getNativePlaybackState(PluginCall call) {
        call.resolve(MediaNotificationService.getStaticPlaybackState());
    }

    @PluginMethod
    public void isBatteryOptimizationIgnored(PluginCall call) {
        boolean ignored = true;
        try {
            if (Build.VERSION.SDK_INT >= 23) {
                PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                ignored = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
            }
        } catch (Throwable ignoredErr) {
            ignored = false;
        }
        JSObject res = new JSObject();
        res.put("ignored", ignored);
        call.resolve(res);
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        boolean requested = false;
        boolean ignored = false;
        try {
            if (Build.VERSION.SDK_INT >= 23 && getActivity() != null) {
                PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                ignored = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
                if (!ignored) {
                    Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    i.setData(Uri.parse("package:" + getContext().getPackageName()));
                    if (i.resolveActivity(getContext().getPackageManager()) != null) {
                        getActivity().startActivity(i);
                        requested = true;
                    } else {
                        Intent fb = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                        if (fb.resolveActivity(getContext().getPackageManager()) != null) {
                            getActivity().startActivity(fb);
                            requested = true;
                        }
                    }
                }
            }
        } catch (Throwable ignoredErr) {}
        JSObject res = new JSObject();
        res.put("requested", requested);
        res.put("ignored", ignored);
        call.resolve(res);
    }

    @PluginMethod
    public void updateLockScreenPrefs(PluginCall call) {
        try {
            JSObject data = call.getData();
            if (data != null) {
                android.content.SharedPreferences.Editor ed = getContext()
                    .getSharedPreferences(MediaNotificationService.LOCK_PREFS_NAME, Context.MODE_PRIVATE)
                    .edit();
                if (data.has("enabled")) ed.putBoolean("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)));
                if (data.has("backgroundMode")) ed.putString("backgroundMode", call.getString("backgroundMode", "album-art"));
                if (data.has("swipeTrackChange")) ed.putBoolean("swipeTrackChange", Boolean.TRUE.equals(call.getBoolean("swipeTrackChange", true)));
                if (data.has("showQueueAndLyrics")) ed.putBoolean("showQueueAndLyrics", Boolean.TRUE.equals(call.getBoolean("showQueueAndLyrics", true)));
                if (data.has("showSeekButtons")) ed.putBoolean("showSeekButtons", Boolean.TRUE.equals(call.getBoolean("showSeekButtons", true)));
                if (data.has("showAddToPlaylistWhenPlaying")) ed.putBoolean("showAddToPlaylistWhenPlaying", Boolean.TRUE.equals(call.getBoolean("showAddToPlaylistWhenPlaying", true)));
                if (data.has("hideIfPausedOver1Min")) ed.putBoolean("hideIfPausedOver1Min", Boolean.TRUE.equals(call.getBoolean("hideIfPausedOver1Min", true)));
                if (data.has("hideIfAlreadyUnlocked")) ed.putBoolean("hideIfAlreadyUnlocked", Boolean.TRUE.equals(call.getBoolean("hideIfAlreadyUnlocked", true)));
                if (data.has("keepScreenOnLockScreen")) ed.putBoolean("keepScreenOnLockScreen", Boolean.TRUE.equals(call.getBoolean("keepScreenOnLockScreen", true)));
                if (data.has("keepScreenOnLyrics")) ed.putBoolean("keepScreenOnLyrics", Boolean.TRUE.equals(call.getBoolean("keepScreenOnLyrics", false)));
                ed.apply();
            }
        } catch (Throwable ignoredErr) {}
        call.resolve();
    }

    @PluginMethod
    public void setLockScreenWallpaper(PluginCall call) {
        JSObject res = new JSObject();
        try {
            String b64 = call.getString("base64", "");
            String mime = call.getString("mimeType", "image/jpeg");
            if (b64 == null || b64.isEmpty()) {
                res.put("saved", false);
                call.resolve(res);
                return;
            }
            byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            java.io.File out = new java.io.File(getContext().getFilesDir(), "nexus_lock_wallpaper.dat");
            try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out, false)) {
                fos.write(bytes);
                fos.flush();
            }
            getContext()
                .getSharedPreferences(MediaNotificationService.LOCK_PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString("wallpaperMime", mime != null ? mime : "image/jpeg")
                .apply();
            res.put("saved", true);
        } catch (Throwable ignoredErr) {
            res.put("saved", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void clearLockScreenWallpaper(PluginCall call) {
        try {
            java.io.File out = new java.io.File(getContext().getFilesDir(), "nexus_lock_wallpaper.dat");
            if (out.exists()) out.delete();
            getContext()
                .getSharedPreferences(MediaNotificationService.LOCK_PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .remove("wallpaperMime")
                .apply();
        } catch (Throwable ignoredErr) {}
        call.resolve();
    }

    @PluginMethod
    public void setLockScreenLyrics(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String lyrics = call.getString("lyrics", "");
        MediaNotificationService.setLockScreenLyrics(trackId, lyrics);
        call.resolve();
    }

    @PluginMethod
    public void syncPlaylistsForLockScreen(PluginCall call) {
        try {
            com.getcapacitor.JSArray arr = call.getArray("playlists");
            if (arr != null) {
                getContext()
                    .getSharedPreferences(MediaNotificationService.LOCK_PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString("synced_playlists", arr.toString())
                    .apply();
            }
        } catch (Throwable ignoredErr) {}
        call.resolve();
    }

    @PluginMethod
    public void openNativeLockScreenPreview(PluginCall call) {
        JSObject res = new JSObject();
        try {
            Intent ls = new Intent(getContext(), LockScreenActivity.class);
            ls.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            getContext().startActivity(ls);
            res.put("opened", true);
        } catch (Throwable ignoredErr) {
            res.put("opened", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void consumePendingLockScreenPlaylistAdds(PluginCall call) {
        JSObject res = new JSObject();
        com.getcapacitor.JSArray items = new com.getcapacitor.JSArray();
        try {
            android.content.SharedPreferences prefs = getContext()
                .getSharedPreferences(MediaNotificationService.LOCK_PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString("pending_pl_adds", "[]");
            org.json.JSONArray arr = new org.json.JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o != null) {
                    JSObject item = new JSObject();
                    item.put("playlistId", o.optString("playlistId", ""));
                    item.put("trackId", o.optString("trackId", ""));
                    items.put(item);
                }
            }
            if (arr.length() > 0) {
                prefs.edit().putString("pending_pl_adds", "[]").apply();
            }
        } catch (Throwable ignoredErr) {}
        res.put("items", items);
        call.resolve(res);
    }

    @PluginMethod
    public void updateMedia(PluginCall call) {
        Context ctx = getContext();
        boolean playing = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        enforceNaturalScreenTimeoutOnViews();
        if (playing) {
            ensureNotificationPermissionIfNeeded();
        }
        Intent i = new Intent(ctx, MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_UPDATE_MEDIA);
        i.putExtra("title", call.getString("title", "NEXUS #1"));
        i.putExtra("artist", call.getString("artist", "<unknown>"));
        i.putExtra("album", call.getString("album", "NEXUS #1"));
        i.putExtra("isPlaying", playing);
        i.putExtra("isFavorite", Boolean.TRUE.equals(call.getBoolean("isFavorite", false)));
        Number dur = call.getDouble("durationMs", 0.0);
        Number pos = call.getDouble("positionMs", 0.0);
        Number rate = call.getDouble("playbackRate", 1.0);
        i.putExtra("durationMs", dur != null ? dur.longValue() : 0L);
        i.putExtra("positionMs", pos != null ? pos.longValue() : 0L);
        i.putExtra("playbackRate", rate != null ? rate.floatValue() : 1.0f);
        String art = call.getString("artworkBase64", null);
        long artToken = MediaNotificationService.enqueuePendingArtwork(art);
        i.putExtra("artToken", artToken);
        i.putExtra("hasPendingArt", art != null && !art.isEmpty());
        startSvc(i, true);
        call.resolve();
    }

    @PluginMethod
    public void updatePosition(PluginCall call) {
        boolean playing = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_UPDATE_POSITION);
        i.putExtra("isPlaying", playing);
        Number dur = call.getDouble("durationMs", 0.0);
        Number pos = call.getDouble("positionMs", 0.0);
        Number rate = call.getDouble("playbackRate", 1.0);
        i.putExtra("durationMs", dur != null ? dur.longValue() : 0L);
        i.putExtra("positionMs", pos != null ? pos.longValue() : 0L);
        i.putExtra("playbackRate", rate != null ? rate.floatValue() : 1.0f);
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void clearMedia(PluginCall call) {
        Intent i = new Intent(getContext(), MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_CLEAR_MEDIA);
        startSvc(i, false);
        call.resolve();
    }

    @PluginMethod
    public void configureMediaController(PluginCall call) {
        boolean preferHw = Boolean.TRUE.equals(call.getBoolean("preferHardwareDecoder", true));
        String mode = call.getString("decoderMode", preferHw ? "HW" : "SW");
        if (preferHw && getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
                    View wv = getBridge() != null ? getBridge().getWebView() : null;
                    if (wv != null && wv.getLayerType() != View.LAYER_TYPE_HARDWARE) {
                        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                    }
                } catch (Throwable ignored) {}
            });
        }
        JSArray decoders4K = new JSArray();
        boolean hevcHw = false;
        boolean h264Hw = false;
        String preferredHevc = "";
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (info.isEncoder()) continue;
                String name = info.getName();
                String low = name.toLowerCase(java.util.Locale.US);
                boolean isHw = Build.VERSION.SDK_INT >= 29
                    ? (info.isHardwareAccelerated() && !info.isSoftwareOnly())
                    : (!low.startsWith("omx.google.") && !low.startsWith("c2.android."));
                if (!isHw) continue;
                if (low.contains("hevc") || low.contains("h265") || low.contains("hevcdec")) {
                    hevcHw = true;
                    if (preferredHevc.isEmpty()) preferredHevc = name;
                    decoders4K.put(name);
                } else if (low.contains("av1") || low.contains("vp9")) {
                    decoders4K.put(name);
                } else if (low.contains("avc") || low.contains("h264")) {
                    h264Hw = true;
                }
            }
        } catch (Throwable ignored) {}
        JSObject res = new JSObject();
        res.put("controllerConfigured", true);
        res.put("preferHardwareDecoder", preferHw);
        res.put("decoderMode", mode);
        res.put("hevcHardwareSupported", hevcHw);
        res.put("h264HardwareSupported", h264Hw);
        res.put("preferredHevcDecoder", preferredHevc);
        res.put("supports4kHardwareDecoding", hevcHw || decoders4K.length() > 0);
        res.put("preferred4kDecoder", !preferredHevc.isEmpty() ? preferredHevc : (decoders4K.length() > 0 ? decoders4K.optString(0, "") : ""));
        res.put("decoders4K", decoders4K);
        call.resolve(res);
    }

    @PluginMethod
    public void setAudioFocusConfig(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void setBluetoothConfig(PluginCall call) {
        boolean keepOnConnect = Boolean.TRUE.equals(call.getBoolean("keepOnConnect", true));
        boolean keepOnDisconnect = Boolean.TRUE.equals(call.getBoolean("keepOnDisconnect", false));
        MediaNotificationService.applyBluetoothConfig(getContext(), keepOnConnect, keepOnDisconnect);
        JSObject res = new JSObject();
        res.put("keepOnConnect", keepOnConnect);
        res.put("keepOnDisconnect", keepOnDisconnect);
        call.resolve(res);
    }

    @PluginMethod
    public void getBluetoothConfig(PluginCall call) {
        SharedPreferences bp = getContext().getSharedPreferences(MediaNotificationService.BT_PREFS_NAME, Context.MODE_PRIVATE);
        boolean keepOnConnect = bp.getBoolean("keepOnConnect", true);
        boolean keepOnDisconnect = bp.getBoolean("keepOnDisconnect", false);
        JSObject res = new JSObject();
        res.put("keepOnConnect", keepOnConnect);
        res.put("keepOnDisconnect", keepOnDisconnect);
        call.resolve(res);
    }

    private void notifySystemVolume() {
        if (audioManager == null) return;
        int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        boolean muted = cur == 0 || audioManager.isStreamMute(AudioManager.STREAM_MUSIC);
        JSObject obj = new JSObject();
        obj.put("isMuted", muted);
        obj.put("ratio", (double) cur / (double) max);
        try {
            notifyListeners("systemVolume", obj);
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void getSystemVolume(PluginCall call) {
        if (audioManager == null) {
            JSObject obj = new JSObject();
            obj.put("isMuted", false);
            obj.put("ratio", 1.0);
            call.resolve(obj);
            return;
        }
        int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        boolean muted = cur == 0 || audioManager.isStreamMute(AudioManager.STREAM_MUSIC);
        JSObject obj = new JSObject();
        obj.put("isMuted", muted);
        obj.put("ratio", (double) cur / (double) max);
        call.resolve(obj);
    }

    @PluginMethod
    public void openSystemEqualizer(PluginCall call) {
        JSObject res = new JSObject();
        try {
            Intent intent = new Intent(AudioEffect.ACTION_DISPLAY_AUDIO_EFFECT_CONTROL_PANEL);
            intent.putExtra(AudioEffect.EXTRA_PACKAGE_NAME, getContext().getPackageName());
            intent.putExtra(AudioEffect.EXTRA_CONTENT_TYPE, AudioEffect.CONTENT_TYPE_MUSIC);
            if (getActivity() != null) {
                getActivity().startActivityForResult(intent, 9012);
                res.put("opened", true);
            } else {
                res.put("opened", false);
            }
        } catch (ActivityNotFoundException | SecurityException e) {
            res.put("opened", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void setFloatingOverlay(PluginCall call) {
        JSObject res = new JSObject();
        res.put("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        call.resolve(res);
    }

    @PluginMethod
    public void showBackupNotification(PluginCall call) {
        Context ctx = getContext();
        String title = call.getString("title", "Auto-backup saved");
        String body = call.getString("body", "A new NEXUS #1 backup has been downloaded.");
        JSObject res = new JSObject();
        try {
            ensureNotificationPermissionIfNeeded();
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                res.put("shown", false);
                call.resolve(res);
                return;
            }
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                res.put("shown", false);
                call.resolve(res);
                return;
            }
            String channelId = "nexus_auto_backup";
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                    channelId,
                    "Scheduled Backups",
                    NotificationManager.IMPORTANCE_DEFAULT
                );
                ch.setDescription("Alerts when your automatic 10-day NEXUS #1 backup finishes so you can delete the old file.");
                nm.createNotificationChannel(ch);
            }
            Intent launch = new Intent(ctx, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(
                ctx,
                2091,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, channelId)
                : new Notification.Builder(ctx);
            b.setSmallIcon(R.drawable.ic_nexus_notif)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi);
            nm.notify(2091, b.build());
            res.put("shown", true);
        } catch (Throwable ignored) {
            res.put("shown", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void showMonthlyRecapNotification(PluginCall call) {
        Context ctx = getContext();
        String title = call.getString("title", "Monthly Player Recap");
        String body = call.getString("body", "Tap to view your listening hours, top folder, and added songs this month.");
        JSObject res = new JSObject();
        try {
            ensureNotificationPermissionIfNeeded();
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                res.put("shown", false);
                call.resolve(res);
                return;
            }
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                res.put("shown", false);
                call.resolve(res);
                return;
            }
            String channelId = "nexus_monthly_recap";
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(
                    channelId,
                    "Monthly Listening Recap",
                    NotificationManager.IMPORTANCE_DEFAULT
                );
                ch.setDescription("End-of-month reminder showing your hours in the player, top folder, and added songs.");
                nm.createNotificationChannel(ch);
            }
            Intent launch = new Intent(ctx, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(
                ctx,
                2092,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, channelId)
                : new Notification.Builder(ctx);
            b.setSmallIcon(R.drawable.ic_nexus_notif)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi);
            nm.notify(2092, b.build());
            res.put("shown", true);
        } catch (Throwable ignored) {
            res.put("shown", false);
        }
        call.resolve(res);
    }

    private boolean hasRecordAudioPermission() {
        return false;
    }

    private JSObject buildVoicePermStatus() {
        JSObject res = new JSObject();
        res.put("granted", false);
        res.put("state", "unsupported");
        res.put("speechAvailable", false);
        return res;
    }

    @PluginMethod
    public void checkVoicePermission(PluginCall call) {
        call.resolve(buildVoicePermStatus());
    }

    @PluginMethod
    public void requestVoicePermission(PluginCall call) {
        call.resolve(buildVoicePermStatus());
    }

    @PermissionCallback
    private void onVoicePermResult(PluginCall call) {
        call.resolve(buildVoicePermStatus());
    }

    @PluginMethod
    public void openVoiceAppSettings(PluginCall call) {
        JSObject res = new JSObject();
        boolean opened = false;
        try {
            if (getActivity() != null) {
                Intent i = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(i);
                opened = true;
            }
        } catch (Throwable ignored) {}
        res.put("opened", opened);
        call.resolve(res);
    }

    private void destroyNativeSpeechOnMain() {
        speechMainHandler.post(() -> {
            if (speechRecognizer != null) {
                try {
                    speechRecognizer.cancel();
                } catch (Throwable ignored) {}
                try {
                    speechRecognizer.destroy();
                } catch (Throwable ignored) {}
                speechRecognizer = null;
            }
        });
    }

    private void startRecognizerCycle() {
        speechMainHandler.post(() -> {
            if (!speechDesired || !hasRecordAudioPermission()) return;
            Context ctx = getContext();
            try {
                if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
                    JSObject errObj = new JSObject();
                    errObj.put("error", "not-available");
                    notifyListeners("liveCaptionError", errObj);
                    return;
                }
                if (speechRecognizer != null) {
                    try { speechRecognizer.destroy(); } catch (Throwable ignored) {}
                    speechRecognizer = null;
                }
                SpeechRecognizer sr = SpeechRecognizer.createSpeechRecognizer(ctx);
                sr.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {
                        speechErrors = 0;
                        speechPermRetried = false;
                    }
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}
                    @Override
                    public void onError(int error) {
                        if (!speechDesired) return;
                        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                            if (hasRecordAudioPermission()) {
                                if (!speechPermRetried) {
                                    speechPermRetried = true;
                                    speechMainHandler.postDelayed(() -> startRecognizerCycle(), 300L);
                                    return;
                                }
                                speechDesired = false;
                                JSObject errObj = new JSObject();
                                errObj.put("error", "speech-service-not-allowed");
                                notifyListeners("liveCaptionError", errObj);
                                return;
                            }
                            speechDesired = false;
                            JSObject errObj = new JSObject();
                            errObj.put("error", "not-allowed");
                            notifyListeners("liveCaptionError", errObj);
                            return;
                        }
                        if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                            speechMainHandler.postDelayed(() -> startRecognizerCycle(), 1200L);
                            return;
                        }
                        speechErrors++;
                        if (speechErrors >= 6) {
                            speechDesired = false;
                            JSObject errObj = new JSObject();
                            errObj.put("error", "speech-error-" + error);
                            notifyListeners("liveCaptionError", errObj);
                            return;
                        }
                        speechMainHandler.postDelayed(() -> startRecognizerCycle(), 400L * speechErrors);
                    }
                    @Override
                    public void onResults(Bundle results) {
                        speechErrors = 0;
                        ArrayList<String> list = results != null
                            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        if (list != null && !list.isEmpty()) {
                            String txt = list.get(0);
                            if (txt != null && !txt.trim().isEmpty()) {
                                JSObject ev = new JSObject();
                                ev.put("text", txt.trim());
                                ev.put("isFinal", true);
                                notifyListeners("liveCaptionResult", ev);
                            }
                        }
                        if (speechDesired) {
                            speechMainHandler.postDelayed(() -> startRecognizerCycle(), 600L);
                        }
                    }
                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        ArrayList<String> list = partialResults != null
                            ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        if (list != null && !list.isEmpty()) {
                            String txt = list.get(0);
                            if (txt != null && !txt.trim().isEmpty()) {
                                JSObject ev = new JSObject();
                                ev.put("text", txt.trim());
                                ev.put("isFinal", false);
                                notifyListeners("liveCaptionResult", ev);
                            }
                        }
                    }
                    @Override public void onEvent(int eventType, Bundle params) {}
                });
                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 10000L);
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 10000L);
                if (speechLang != null && !speechLang.isEmpty() && !"auto".equalsIgnoreCase(speechLang)) {
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLang);
                }
                speechRecognizer = sr;
                sr.startListening(intent);
            } catch (Throwable t) {
                JSObject errObj = new JSObject();
                errObj.put("error", "start-failed");
                notifyListeners("liveCaptionError", errObj);
            }
        });
    }

    @PluginMethod
    public void startNativeSpeech(PluginCall call) {
        speechLang = call.getString("lang", "auto");
        if (!hasRecordAudioPermission()) {
            JSObject r = new JSObject();
            r.put("started", false);
            r.put("reason", "not-allowed");
            call.resolve(r);
            return;
        }
        boolean avail = false;
        try {
            avail = SpeechRecognizer.isRecognitionAvailable(getContext());
        } catch (Throwable ignored) {}
        if (!avail) {
            JSObject r = new JSObject();
            r.put("started", false);
            r.put("reason", "not-available");
            call.resolve(r);
            return;
        }
        speechDesired = true;
        speechErrors = 0;
        speechPermRetried = false;
        startRecognizerCycle();
        JSObject r = new JSObject();
        r.put("started", true);
        call.resolve(r);
    }

    @PluginMethod
    public void stopNativeSpeech(PluginCall call) {
        speechDesired = false;
        destroyNativeSpeechOnMain();
        JSObject r = new JSObject();
        r.put("stopped", true);
        call.resolve(r);
    }
}
`;

  const internalStorageJava = `package ${pkgName};

import android.Manifest;
import android.app.ActivityManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(
    name = "InternalStorage",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "video", strings = { Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "images", strings = { Manifest.permission.READ_MEDIA_IMAGES }),
        @Permission(
            alias = "legacy",
            strings = {
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            }
        )
    }
)
public class InternalStoragePlugin extends Plugin {
    private static final ExecutorService SCAN_EXEC = Executors.newSingleThreadExecutor();
    private static final ExecutorService META_EXEC = Executors.newFixedThreadPool(2);
    private static final ExecutorService HTTP_EXEC = Executors.newCachedThreadPool();
    private static final Map<String, File> WRITE_SESSIONS = new HashMap<>();
    private static final String LOOPBACK_TOKEN = UUID.randomUUID().toString();
    private static final Pattern RANGE_PATTERN = Pattern.compile("bytes=(\\\\d*)-(\\\\d*)");
    private static ServerSocket loopbackServer = null;
    private static volatile int loopbackPort = -1;
    private static volatile Intent pendingExternalIntent = null;
    private static volatile boolean pendingOpenAllFilesOnResult = false;

    public static synchronized void queueIncomingIntent(Intent intent) {
        if (intent == null) return;
        String act = intent.getAction();
        if (Intent.ACTION_VIEW.equals(act) || Intent.ACTION_SEND.equals(act)) {
            pendingExternalIntent = new Intent(intent);
        }
    }

    private static final Set<String> AUDIO_EXTS = new HashSet<>(Arrays.asList(
        "mp3", "m4a", "m4b", "aac", "wav", "flac", "fla", "ogg", "oga", "opus", "wma", "alac", "aiff", "aif",
        "amr", "mid", "midi", "mka", "3ga", "caf", "mp2", "ac3", "eac3", "dts", "weba"
    ));
    private static final Set<String> VIDEO_EXTS = new HashSet<>(Arrays.asList(
        "mp4", "mkv", "webm", "mov", "avi", "m4v", "ts", "m2ts", "mts", "flv", "wmv",
        "3gp", "mpg", "mpeg", "vob", "ogv", "rmvb", "divx", "xvid", "hevc"
    ));
    private static final Set<String> PDF_EXTS = new HashSet<>(Arrays.asList("pdf"));
    private static final Set<String> IMAGE_EXTS = new HashSet<>(Arrays.asList(
        "jpg", "jpeg", "png", "webp", "gif", "bmp"
    ));
    private static final Set<String> SUB_EXTS = new HashSet<>(Arrays.asList(
        "srt", "vtt", "ass", "ssa"
    ));

    private boolean hasBasicAudioPermission() {
        if (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()) {
            return true;
        }
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_MEDIA_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasVideoPermission() {
        if (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()) {
            return true;
        }
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_MEDIA_VIDEO)
                == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isLowRamDevice() {
        try {
            ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            return am != null && am.isLowRamDevice();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean safeIsExternalStorageManager() {
        if (Build.VERSION.SDK_INT < 30) return false;
        try {
            return Environment.isExternalStorageManager();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean safeCanDrawOverlays() {
        try {
            return Settings.canDrawOverlays(getContext());
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean hasAllFilesPermission() {
        if (Build.VERSION.SDK_INT >= 30) {
            return safeIsExternalStorageManager();
        }
        Context ctx = getContext();
        return hasBasicAudioPermission()
            && ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void launchAllFilesSettings() {
        if (Build.VERSION.SDK_INT < 30 || getActivity() == null) return;
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
            i.setData(Uri.parse("package:" + getContext().getPackageName()));
            if (i.resolveActivity(getContext().getPackageManager()) != null) {
                getActivity().startActivity(i);
                return;
            }
        } catch (Throwable ignored) {}
        try {
            Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
            if (fallback.resolveActivity(getContext().getPackageManager()) != null) {
                getActivity().startActivity(fallback);
            }
        } catch (Throwable ignored) {}
    }

    private JSObject buildPermissionStatus() {
        JSObject res = new JSObject();
        boolean lowRam = isLowRamDevice();
        res.put("granted", hasBasicAudioPermission());
        res.put("videoGranted", hasVideoPermission());
        res.put("allFilesGranted", hasAllFilesPermission());
        res.put("overlayGranted", safeCanDrawOverlays());
        res.put("sdkInt", Build.VERSION.SDK_INT);
        res.put("isLowRam", lowRam);
        res.put("isAndroidGo", lowRam);
        return res;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestManageAllFilesAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            launchAllFilesSettings();
        } else if (!hasBasicAudioPermission()) {
            pendingOpenAllFilesOnResult = true;
            if (Build.VERSION.SDK_INT >= 33) {
                requestPermissionForAliases(new String[] { "audio", "images", "video" }, call, "onStoragePermsResult");
            } else {
                requestPermissionForAlias("legacy", call, "onStoragePermsResult");
            }
            return;
        }
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestVideoPermissions(PluginCall call) {
        boolean openAllFiles = Boolean.TRUE.equals(call.getBoolean("openAllFilesSettings", false)) && !isLowRamDevice();
        pendingOpenAllFilesOnResult = openAllFiles;
        if (!hasVideoPermission() || !hasBasicAudioPermission()) {
            if (Build.VERSION.SDK_INT >= 33) {
                requestPermissionForAliases(new String[] { "audio", "images", "video" }, call, "onStoragePermsResult");
            } else {
                requestPermissionForAlias("legacy", call, "onStoragePermsResult");
            }
            return;
        }
        if (openAllFiles && Build.VERSION.SDK_INT >= 30 && !safeIsExternalStorageManager()) {
            launchAllFilesSettings();
        }
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestAllStoragePermissions(PluginCall call) {
        // On Android Go / low-RAM devices (e.g., Tecno Spark Go 1 Android 14 Go), avoid auto-launching
        // All Files Access because Go edition often restricts that settings screen; READ_MEDIA_* works normally.
        boolean openAllFiles = Boolean.TRUE.equals(call.getBoolean("openAllFilesSettings", true)) && !isLowRamDevice();
        boolean includeVideos = Boolean.TRUE.equals(call.getBoolean("includeVideos", false));
        pendingOpenAllFilesOnResult = openAllFiles;
        if (!hasBasicAudioPermission() || (includeVideos && !hasVideoPermission())) {
            if (Build.VERSION.SDK_INT >= 33) {
                String[] aliases = includeVideos
                    ? new String[] { "audio", "images", "video" }
                    : new String[] { "audio", "images" };
                requestPermissionForAliases(aliases, call, "onStoragePermsResult");
            } else {
                requestPermissionForAlias("legacy", call, "onStoragePermsResult");
            }
            return;
        }
        if (openAllFiles && Build.VERSION.SDK_INT >= 30 && !safeIsExternalStorageManager()) {
            launchAllFilesSettings();
        }
        call.resolve(buildPermissionStatus());
    }

    @PermissionCallback
    private void onStoragePermsResult(PluginCall call) {
        if (pendingOpenAllFilesOnResult && !isLowRamDevice() && Build.VERSION.SDK_INT >= 30 && !safeIsExternalStorageManager()) {
            pendingOpenAllFilesOnResult = false;
            launchAllFilesSettings();
        }
        pendingOpenAllFilesOnResult = false;
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        if (!Settings.canDrawOverlays(getContext())) {
            try {
                Intent i = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(i);
            } catch (Throwable ignored) {}
        }
        JSObject res = new JSObject();
        res.put("overlayGranted", Settings.canDrawOverlays(getContext()));
        call.resolve(res);
    }

    @PluginMethod
    public void requestHardwareAcceleration(PluginCall call) {
        boolean preferHw = Boolean.TRUE.equals(call.getBoolean("preferHighRes", true));
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if (preferHw) {
                        getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
                        View wv = getBridge() != null ? getBridge().getWebView() : null;
                        if (wv != null && wv.getLayerType() != View.LAYER_TYPE_HARDWARE) {
                            wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                        }
                    }
                } catch (Throwable ignored) {}
            });
        }
        JSArray decoders4K = new JSArray();
        boolean hevcHw = false;
        boolean h264Hw = false;
        String preferredHevc = "";
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (info.isEncoder()) continue;
                String name = info.getName();
                String low = name.toLowerCase(Locale.US);
                boolean isHw = Build.VERSION.SDK_INT >= 29
                    ? (info.isHardwareAccelerated() && !info.isSoftwareOnly())
                    : (!low.startsWith("omx.google.") && !low.startsWith("c2.android."));
                if (!isHw) continue;
                if (low.contains("hevc") || low.contains("h265") || low.contains("hevcdec")) {
                    hevcHw = true;
                    if (preferredHevc.isEmpty()) preferredHevc = name;
                    decoders4K.put(name);
                } else if (low.contains("av1") || low.contains("vp9")) {
                    decoders4K.put(name);
                } else if (low.contains("avc") || low.contains("h264")) {
                    h264Hw = true;
                }
            }
        } catch (Throwable ignored) {}
        JSObject res = new JSObject();
        res.put("requested", true);
        res.put("preferHighRes", preferHw);
        res.put("windowHardwareAccelerated", true);
        res.put("webViewHardwareAccelerated", true);
        res.put("layerTypeHardware", true);
        res.put("keepScreenOnApplied", false);
        res.put("hevcHardwareSupported", hevcHw);
        res.put("h264HardwareSupported", h264Hw);
        res.put("preferredHevcDecoder", preferredHevc);
        res.put("supports4kHardwareDecoding", hevcHw || decoders4K.length() > 0);
        res.put("decoders4K", decoders4K);
        res.put("preferredDecoder", !preferredHevc.isEmpty() ? preferredHevc : (decoders4K.length() > 0 ? decoders4K.optString(0, "") : ""));
        call.resolve(res);
    }

    private static String fileExt(String name) {
        int dot = name.lastIndexOf('.');
        return dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.US) : "";
    }

    private static boolean isSupportedExtension(String ext, boolean includeVideos, boolean includeAllFiles) {
        if (AUDIO_EXTS.contains(ext) || PDF_EXTS.contains(ext) || IMAGE_EXTS.contains(ext) || SUB_EXTS.contains(ext)) {
            return true;
        }
        if (VIDEO_EXTS.contains(ext)) {
            return includeVideos || includeAllFiles;
        }
        return includeAllFiles;
    }

    private static String guessMime(String name, String fallbackMime) {
        String ext = fileExt(name);
        if ("ogg".equals(ext) || "oga".equals(ext)) return "audio/ogg";
        if ("opus".equals(ext)) return "audio/opus";
        if ("flac".equals(ext) || "fla".equals(ext)) return "audio/flac";
        if ("m4a".equals(ext) || "m4b".equals(ext)) return "audio/mp4";
        if (!ext.isEmpty()) {
            String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if ("application/ogg".equalsIgnoreCase(m) || "application/x-ogg".equalsIgnoreCase(m)) {
                return "audio/ogg";
            }
            if (m != null && !m.isEmpty()) return m;
        }
        if (fallbackMime != null && ("application/ogg".equalsIgnoreCase(fallbackMime) || "application/x-ogg".equalsIgnoreCase(fallbackMime))) {
            return "audio/ogg";
        }
        return fallbackMime != null ? fallbackMime : "";
    }

    private static boolean shouldSkipPath(String absPath, String rootPath) {
        String rel = absPath.startsWith(rootPath) ? absPath.substring(rootPath.length()) : absPath;
        if (rel.startsWith("/")) rel = rel.substring(1);
        String[] parts = rel.split("/");
        for (int i = 0; i < parts.length; i++) {
            String p = parts[i];
            if (p.isEmpty()) continue;
            if (p.startsWith(".")) return true;
            if (i == 0 && "Android".equals(p)) return true;
        }
        return false;
    }

    private void walkDirectory(
        File dir,
        String rootPath,
        boolean includeVideos,
        boolean includeAllFiles,
        int depth,
        Set<String> visitedDirs,
        Map<String, JSObject> filesByPath,
        Set<String> foldersSet
    ) {
        if (dir == null || !dir.isDirectory() || !dir.canRead() || depth > 14 || filesByPath.size() >= 30000) return;
        String dirAbs = dir.getAbsolutePath();
        if (!dirAbs.equals(rootPath) && shouldSkipPath(dirAbs, rootPath)) return;
        try {
            String canon = dir.getCanonicalPath();
            if (!visitedDirs.add(canon)) return;
        } catch (Throwable ignored) {}

        File[] children = dir.listFiles();
        if (children == null) return;

        for (File f : children) {
            if (filesByPath.size() >= 30000) break;
            String abs = f.getAbsolutePath();
            if (shouldSkipPath(abs, rootPath)) continue;
            if (f.isDirectory()) {
                String relDir = abs.startsWith(rootPath + "/") ? abs.substring(rootPath.length() + 1) : f.getName();
                if (!relDir.isEmpty()) foldersSet.add(relDir);
                walkDirectory(f, rootPath, includeVideos, includeAllFiles, depth + 1, visitedDirs, filesByPath, foldersSet);
            } else if (f.isFile()) {
                String name = f.getName();
                String ext = fileExt(name);
                if (!isSupportedExtension(ext, includeVideos, includeAllFiles)) continue;
                String rel = abs.startsWith(rootPath + "/") ? abs.substring(rootPath.length() + 1) : name;
                int lastSlash = rel.lastIndexOf('/');
                String folderPath = lastSlash > 0 ? rel.substring(0, lastSlash) : "";
                if (!folderPath.isEmpty()) foldersSet.add(folderPath);

                JSObject item = new JSObject();
                item.put("name", name);
                item.put("relativePath", rel);
                item.put("folderPath", folderPath);
                item.put("absolutePath", abs);
                item.put("size", f.length());
                item.put("lastModified", f.lastModified());
                item.put("mimeType", guessMime(name, ""));
                if (!includeVideos && VIDEO_EXTS.contains(ext)) {
                    item.put("filesManagerOnly", true);
                }
                filesByPath.put(abs, item);
            }
        }
    }

    private void queryMediaStore(
        Uri contentUri,
        boolean isAudio,
        String rootPath,
        Map<String, JSObject> filesByPath,
        Set<String> foldersSet
    ) {
        ContentResolver cr = getContext().getContentResolver();
        String[] cols = isAudio
            ? new String[] {
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.Audio.AudioColumns.DURATION
            }
            : new String[] {
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.Video.VideoColumns.DURATION,
                MediaStore.Video.VideoColumns.WIDTH,
                MediaStore.Video.VideoColumns.HEIGHT
            };
        try (Cursor c = cr.query(contentUri, cols, null, null, null)) {
            if (c == null) return;
            int idxPath = c.getColumnIndex(MediaStore.MediaColumns.DATA);
            int idxName = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int idxSize = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int idxMod = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int idxMime = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int idxDur = c.getColumnIndex(isAudio ? MediaStore.Audio.AudioColumns.DURATION : MediaStore.Video.VideoColumns.DURATION);
            int idxW = isAudio ? -1 : c.getColumnIndex(MediaStore.Video.VideoColumns.WIDTH);
            int idxH = isAudio ? -1 : c.getColumnIndex(MediaStore.Video.VideoColumns.HEIGHT);

            while (c.moveToNext()) {
                String abs = idxPath >= 0 ? c.getString(idxPath) : null;
                if (abs == null || abs.isEmpty()) continue;
                File disk = new File(abs);
                if (!disk.exists() || !disk.isFile()) continue;
                if (shouldSkipPath(abs, rootPath)) continue;

                String name = disk.getName();
                if (name == null || name.isEmpty()) name = idxName >= 0 ? c.getString(idxName) : "track";
                String rel = abs.startsWith(rootPath + "/") ? abs.substring(rootPath.length() + 1) : name;
                int lastSlash = rel.lastIndexOf('/');
                String folderPath = lastSlash > 0 ? rel.substring(0, lastSlash) : "";
                if (!folderPath.isEmpty()) foldersSet.add(folderPath);

                long size = disk.length() > 0 ? disk.length() : (idxSize >= 0 ? c.getLong(idxSize) : 0L);
                long mod = disk.lastModified() > 0 ? disk.lastModified() : ((idxMod >= 0 ? c.getLong(idxMod) : 0L) * 1000L);
                String mime = guessMime(name, idxMime >= 0 ? c.getString(idxMime) : "");

                JSObject item = filesByPath.get(abs);
                if (item == null) {
                    item = new JSObject();
                    item.put("name", name);
                    item.put("relativePath", rel);
                    item.put("folderPath", folderPath);
                    item.put("absolutePath", abs);
                    item.put("size", size);
                    item.put("lastModified", mod);
                    item.put("mimeType", mime);
                    filesByPath.put(abs, item);
                }
                if (idxDur >= 0) {
                    long durMs = c.getLong(idxDur);
                    if (durMs > 0) item.put("durationSec", durMs / 1000.0);
                }
                if (!isAudio && idxW >= 0 && idxH >= 0) {
                    int vw = c.getInt(idxW);
                    int vh = c.getInt(idxH);
                    if (vw > 0 && vh > 0) {
                        item.put("videoWidth", vw);
                        item.put("videoHeight", vh);
                        item.put("is4k", Math.max(vw, vh) >= 3800 || Math.min(vw, vh) >= 2100);
                    }
                }
            }
        } catch (Throwable ignored) {}
    }

    private void queryMediaStoreFilesAudio(
        String rootPath,
        Map<String, JSObject> filesByPath,
        Set<String> foldersSet
    ) {
        ContentResolver cr = getContext().getContentResolver();
        Uri filesUri = MediaStore.Files.getContentUri("external");
        String[] cols = new String[] {
            MediaStore.MediaColumns.DATA,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.MIME_TYPE
        };
        String sel =
            MediaStore.MediaColumns.MIME_TYPE + "='application/ogg' OR " +
            MediaStore.MediaColumns.MIME_TYPE + "='application/x-ogg' OR " +
            MediaStore.MediaColumns.MIME_TYPE + " LIKE 'audio/%' OR " +
            "LOWER(" + MediaStore.MediaColumns.DATA + ") LIKE '%.ogg' OR " +
            "LOWER(" + MediaStore.MediaColumns.DATA + ") LIKE '%.oga' OR " +
            "LOWER(" + MediaStore.MediaColumns.DATA + ") LIKE '%.opus'";
        try (Cursor c = cr.query(filesUri, cols, sel, null, null)) {
            if (c == null) return;
            int idxPath = c.getColumnIndex(MediaStore.MediaColumns.DATA);
            int idxName = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int idxSize = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int idxMod = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int idxMime = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);

            while (c.moveToNext()) {
                String abs = idxPath >= 0 ? c.getString(idxPath) : null;
                if (abs == null || abs.isEmpty()) continue;
                File disk = new File(abs);
                if (!disk.exists() || !disk.isFile()) continue;
                if (shouldSkipPath(abs, rootPath)) continue;

                String name = disk.getName();
                if (name == null || name.isEmpty()) name = idxName >= 0 ? c.getString(idxName) : "track";
                String ext = fileExt(name);
                if (VIDEO_EXTS.contains(ext)) continue;
                String rawMime = idxMime >= 0 ? c.getString(idxMime) : "";
                String lowMime = rawMime != null ? rawMime.toLowerCase(Locale.US) : "";
                boolean isAudio = AUDIO_EXTS.contains(ext)
                    || lowMime.startsWith("audio/")
                    || "application/ogg".equals(lowMime)
                    || "application/x-ogg".equals(lowMime);
                if (!isAudio) continue;

                String rel = abs.startsWith(rootPath + "/")
                    ? abs.substring(rootPath.length() + 1)
                    : (disk.getParentFile() != null ? disk.getParentFile().getName() + "/" + name : name);
                int lastSlash = rel.lastIndexOf('/');
                String folderPath = lastSlash > 0 ? rel.substring(0, lastSlash) : "";
                if (!folderPath.isEmpty()) foldersSet.add(folderPath);

                long size = disk.length() > 0 ? disk.length() : (idxSize >= 0 ? c.getLong(idxSize) : 0L);
                long mod = disk.lastModified() > 0 ? disk.lastModified() : ((idxMod >= 0 ? c.getLong(idxMod) : 0L) * 1000L);
                String mime = guessMime(name, rawMime);

                if (!filesByPath.containsKey(abs)) {
                    JSObject item = new JSObject();
                    item.put("name", name);
                    item.put("relativePath", rel);
                    item.put("folderPath", folderPath);
                    item.put("absolutePath", abs);
                    item.put("size", size);
                    item.put("lastModified", mod);
                    item.put("mimeType", mime);
                    filesByPath.put(abs, item);
                }
            }
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void scanInternalStorage(PluginCall call) {
        final boolean includeVideos = Boolean.TRUE.equals(call.getBoolean("includeVideos", false));
        final boolean includeAllFiles = Boolean.TRUE.equals(call.getBoolean("includeAllFiles", true));
        SCAN_EXEC.execute(() -> {
            boolean permitted = hasBasicAudioPermission() || (includeVideos && hasVideoPermission());
            if (!permitted) {
                JSObject denied = new JSObject();
                denied.put("rootName", "Internal Storage");
                denied.put("permissionGranted", false);
                denied.put("allFilesGranted", hasAllFilesPermission());
                denied.put("files", new JSArray());
                denied.put("folders", new JSArray());
                call.resolve(denied);
                return;
            }
            File rootDir = Environment.getExternalStorageDirectory();
            String rootPath = rootDir != null ? rootDir.getAbsolutePath() : "/storage/emulated/0";
            Map<String, JSObject> filesByPath = new LinkedHashMap<>();
            Set<String> foldersSet = new HashSet<>();
            Set<String> visitedDirs = new HashSet<>();

            if (rootDir != null && rootDir.exists()) {
                walkDirectory(rootDir, rootPath, includeVideos, includeAllFiles, 0, visitedDirs, filesByPath, foldersSet);
            }
            queryMediaStore(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, rootPath, filesByPath, foldersSet);
            queryMediaStoreFilesAudio(rootPath, filesByPath, foldersSet);
            if (includeVideos) {
                queryMediaStore(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, false, rootPath, filesByPath, foldersSet);
            }

            Map<String, JSObject> dedupedByTitle = new LinkedHashMap<>();
            for (JSObject item : filesByPath.values()) {
                String iName = item.optString("name", "");
                String iMime = item.optString("mimeType", "").toLowerCase();
                String base = iName.trim().replaceFirst("\\\\.[a-zA-Z0-9]{1,8}$", "").trim().toLowerCase().replaceAll("\\\\s+", " ");
                String cat = "other";
                if (iMime.startsWith("video/") || iName.toLowerCase().matches(".*\\\\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|ogv|ogm|ogx|ts|m2ts|mts|mpg|mpeg|3gp)$")) {
                    cat = "video";
                } else if (iMime.startsWith("audio/") || iMime.equals("application/ogg") || iMime.equals("application/x-ogg") || iName.toLowerCase().matches(".*\\\\.(mp3|m4a|m4b|aac|ogg|oga|opus|flac|fla|wav|wma|weba|mka|amr|alac|aiff|aif|mp2|ac3|eac3|dts|caf)$")) {
                    cat = "audio";
                } else if (iMime.equals("application/pdf") || iName.toLowerCase().endsWith(".pdf")) {
                    cat = "pdf";
                }
                if (base.isEmpty() || "other".equals(cat)) {
                    dedupedByTitle.put(item.optString("absolutePath", iName), item);
                    continue;
                }
                String titleKey = cat + ":" + base;
                JSObject existing = dedupedByTitle.get(titleKey);
                if (existing == null) {
                    dedupedByTitle.put(titleKey, item);
                } else {
                    boolean existingHasDur = existing.optDouble("durationSec", 0.0) > 0.0;
                    boolean newHasDur = item.optDouble("durationSec", 0.0) > 0.0;
                    if (!existingHasDur && newHasDur) {
                        dedupedByTitle.put(titleKey, item);
                    }
                }
            }
            JSArray filesArr = new JSArray();
            for (JSObject item : dedupedByTitle.values()) {
                filesArr.put(item);
            }
            JSArray foldersArr = new JSArray();
            for (String f : foldersSet) {
                foldersArr.put(f);
            }

            JSObject res = new JSObject();
            res.put("rootName", "Internal Storage");
            res.put("permissionGranted", true);
            res.put("allFilesGranted", hasAllFilesPermission());
            res.put("files", filesArr);
            res.put("folders", foldersArr);
            call.resolve(res);
        });
    }

    private String encodeArtworkDataUrl(byte[] embedded) {
        if (embedded == null || embedded.length == 0) return null;
        try {
            boolean lowRam = isLowRamDevice();
            int targetMax = lowRam ? 384 : 640;
            int maxBytes = lowRam ? 131072 : 262144;
            int jpegQuality = lowRam ? 78 : 85;
            boolean isGifHeader = embedded.length >= 6
                && embedded[0] == 'G' && embedded[1] == 'I' && embedded[2] == 'F'
                && embedded[3] == '8';
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(embedded, 0, embedded.length, opts);
            if (isGifHeader || "image/gif".equalsIgnoreCase(opts.outMimeType)) {
                if (embedded.length <= 6 * 1024 * 1024) {
                    return "data:image/gif;base64," + Base64.encodeToString(embedded, Base64.NO_WRAP);
                }
            }
            int maxDim = Math.max(opts.outWidth, opts.outHeight);
            if (maxDim > targetMax || embedded.length > maxBytes) {
                opts.inJustDecodeBounds = false;
                opts.inSampleSize = maxDim > targetMax ? Math.max(1, maxDim / targetMax) : 1;
                if (lowRam) {
                    opts.inPreferredConfig = Bitmap.Config.RGB_565;
                }
                Bitmap bmp = BitmapFactory.decodeByteArray(embedded, 0, embedded.length, opts);
                if (bmp != null) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    bmp.compress(Bitmap.CompressFormat.JPEG, jpegQuality, out);
                    bmp.recycle();
                    return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                }
            }
            String mime = opts.outMimeType != null && opts.outMimeType.startsWith("image/") ? opts.outMimeType : "image/jpeg";
            return "data:" + mime + ";base64," + Base64.encodeToString(embedded, Base64.NO_WRAP);
        } catch (OutOfMemoryError oom) {
            return null;
        } catch (Throwable ignored) {
            return null;
        }
    }

    @PluginMethod
    public void getAudioMetadata(PluginCall call) {
        final String absPath = call.getString("absolutePath", "");
        if (absPath == null || absPath.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        META_EXEC.execute(() -> {
            MediaMetadataRetriever mmr = new MediaMetadataRetriever();
            java.io.FileInputStream fis = null;
            JSObject res = new JSObject();
            try {
                try {
                    mmr.setDataSource(absPath);
                } catch (Throwable directErr) {
                    fis = new java.io.FileInputStream(absPath);
                    mmr.setDataSource(fis.getFD());
                }
                String title = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                String artist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                if (artist == null || artist.trim().isEmpty()) {
                    artist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST);
                }
                String album = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
                String genre = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE);
                String yearStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR);
                String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);

                if (title != null && !title.trim().isEmpty()) res.put("title", title.trim());
                if (artist != null && !artist.trim().isEmpty()) res.put("artist", artist.trim());
                if (album != null && !album.trim().isEmpty()) res.put("album", album.trim());
                if (genre != null && !genre.trim().isEmpty()) res.put("genre", genre.trim());
                if (yearStr != null && !yearStr.trim().isEmpty()) {
                    try {
                        String digits = yearStr.replaceAll("[^0-9]", "");
                        if (digits.length() >= 4) res.put("year", Integer.parseInt(digits.substring(0, 4)));
                    } catch (Throwable ignored) {}
                }
                if (durStr != null && !durStr.isEmpty()) {
                    try {
                        long ms = Long.parseLong(durStr.trim());
                        if (ms > 0) res.put("durationSec", ms / 1000.0);
                    } catch (Throwable ignored) {}
                }
                String artUrl = encodeArtworkDataUrl(mmr.getEmbeddedPicture());
                if (artUrl != null) res.put("artworkDataUrl", artUrl);
            } catch (Throwable ignored) {
            } finally {
                try { if (fis != null) fis.close(); } catch (Throwable ignored) {}
                try { mmr.release(); } catch (Throwable ignored) {}
            }
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getVideoMetadata(PluginCall call) {
        final String absPath = call.getString("absolutePath", "");
        final boolean skipThumb = Boolean.TRUE.equals(call.getBoolean("skipThumbnail", false));
        if (absPath == null || absPath.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        META_EXEC.execute(() -> {
            MediaMetadataRetriever mmr = new MediaMetadataRetriever();
            java.io.FileInputStream fis = null;
            JSObject res = new JSObject();
            try {
                try {
                    mmr.setDataSource(absPath);
                } catch (Throwable directErr) {
                    fis = new java.io.FileInputStream(absPath);
                    mmr.setDataSource(fis.getFD());
                }
                String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                String wStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                String hStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                if (durStr != null) {
                    long ms = Long.parseLong(durStr.trim());
                    if (ms > 0) res.put("durationSec", ms / 1000.0);
                }
                if (wStr != null) res.put("videoWidth", Integer.parseInt(wStr.trim()));
                if (hStr != null) res.put("videoHeight", Integer.parseInt(hStr.trim()));
                if (!skipThumb) {
                    Bitmap frame = mmr.getFrameAtTime(1500000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if (frame != null) {
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        frame.compress(Bitmap.CompressFormat.JPEG, 82, out);
                        frame.recycle();
                        res.put("artworkDataUrl", "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
                    }
                }
            } catch (Throwable ignored) {
            } finally {
                try { if (fis != null) fis.close(); } catch (Throwable ignored) {}
                try { mmr.release(); } catch (Throwable ignored) {}
            }
            call.resolve(res);
        });
    }

    private boolean triggerMediaScanSync(String[] paths, String[] mimes) {
        if (paths == null || paths.length == 0) return false;
        final CountDownLatch latch = new CountDownLatch(paths.length);
        final AtomicBoolean anyOk = new AtomicBoolean(false);
        try {
            MediaScannerConnection.scanFile(getContext(), paths, mimes, (path, uri) -> {
                if (uri != null) anyOk.set(true);
                latch.countDown();
            });
            latch.await(4000, TimeUnit.MILLISECONDS);
        } catch (Throwable ignored) {}
        try {
            ContentResolver cr = getContext().getContentResolver();
            cr.notifyChange(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(MediaStore.Audio.Artists.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(MediaStore.Audio.Genres.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(Uri.parse("content://media/external/audio/albumart"), null);
            cr.notifyChange(MediaStore.Files.getContentUri("external"), null);
        } catch (Throwable ignored) {}
        return anyOk.get();
    }

    private Uri findMediaStoreUriForPath(String absPath) {
        if (absPath == null || absPath.isEmpty()) return null;
        ContentResolver cr = getContext().getContentResolver();
        Uri[] tables = new Uri[] {
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Files.getContentUri("external")
        };
        for (Uri table : tables) {
            try (Cursor c = cr.query(
                table,
                new String[] { MediaStore.MediaColumns._ID },
                MediaStore.MediaColumns.DATA + "=?",
                new String[] { absPath },
                null
            )) {
                if (c != null && c.moveToFirst()) {
                    long id = c.getLong(0);
                    return Uri.withAppendedPath(table, String.valueOf(id));
                }
            } catch (Throwable ignored) {}
        }
        return null;
    }

    private void copyStreamToFile(InputStream in, File dst) throws Exception {
        try (FileOutputStream fos = new FileOutputStream(dst, false)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            try { fos.getFD().sync(); } catch (Throwable ignored) {}
        }
    }

    private File resolveSafeStorageTarget(String folderRel, String name) {
        File root = Environment.getExternalStorageDirectory();
        if (root == null) return null;
        try {
            String rootCanon = root.getCanonicalPath();
            File base = (folderRel == null || folderRel.trim().isEmpty()) ? root : new File(root, folderRel.trim());
            File target = (name == null || name.isEmpty()) ? base : new File(base, name);
            String targetCanon = target.getCanonicalPath();
            if (!targetCanon.equals(rootCanon) && !targetCanon.startsWith(rootCanon + File.separator)) {
                return null;
            }
            return target;
        } catch (Throwable ignored) {
            return null;
        }
    }

    @PluginMethod
    public void deleteFileAtPath(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        SCAN_EXEC.execute(() -> {
            boolean deleted = false;
            if (abs != null && !abs.isEmpty()) {
                try {
                    File f = new File(abs);
                    deleted = !f.exists() || f.delete();
                } catch (Throwable ignored) {}
                if (!deleted) {
                    try {
                        Uri uri = findMediaStoreUriForPath(abs);
                        if (uri != null) {
                            int rows = getContext().getContentResolver().delete(uri, null, null);
                            deleted = rows > 0 || !new File(abs).exists();
                        }
                    } catch (Throwable ignored) {}
                }
                if (deleted) {
                    try {
                        getContext().getContentResolver().delete(
                            MediaStore.Files.getContentUri("external"),
                            MediaStore.MediaColumns.DATA + "=?",
                            new String[] { abs }
                        );
                    } catch (Throwable ignored) {}
                    triggerMediaScanSync(new String[] { abs }, null);
                }
            }
            JSObject res = new JSObject();
            res.put("deleted", deleted);
            res.put("needsAllFilesAccess", !deleted && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void renameFileAtPath(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final String rawNewName = call.getString("newName", "");
        final long reqMtimeMs = call.getDouble("lastModifiedMs", 0.0).longValue();
        SCAN_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean renamed = false;
            String cleanName = rawNewName == null ? "" : rawNewName.replace("/", "").replace("\\\\", "").trim();
            if (abs != null && !abs.isEmpty() && !cleanName.isEmpty() && !".".equals(cleanName) && !"..".equals(cleanName)) {
                File src = new File(abs);
                File parent = src.getParentFile();
                if (src.exists() && parent != null) {
                    File dst = new File(parent, cleanName);
                    long mtime = reqMtimeMs > 0L ? reqMtimeMs : src.lastModified();
                    try {
                        if (dst.getAbsolutePath().equals(src.getAbsolutePath())) {
                            renamed = true;
                        } else {
                            renamed = src.renameTo(dst);
                        }
                    } catch (Throwable ignored) {}
                    if (!renamed && !src.getAbsolutePath().equals(dst.getAbsolutePath())) {
                        try (FileInputStream fis = new FileInputStream(src)) {
                            copyStreamToFile(fis, dst);
                            if (dst.exists() && dst.length() == src.length()) {
                                if (mtime > 0L) dst.setLastModified(mtime);
                                src.delete();
                                renamed = true;
                            }
                        } catch (Throwable ignored) {}
                    }
                    if (renamed) {
                        if (mtime > 0L) dst.setLastModified(mtime);
                        triggerMediaScanSync(
                            dst.getAbsolutePath().equals(src.getAbsolutePath())
                                ? new String[] { dst.getAbsolutePath() }
                                : new String[] { src.getAbsolutePath(), dst.getAbsolutePath() },
                            dst.getAbsolutePath().equals(src.getAbsolutePath())
                                ? new String[] { guessMime(dst.getName(), null) }
                                : new String[] { null, guessMime(dst.getName(), null) }
                        );
                        if (mtime > 0L) {
                            try { dst.setLastModified(mtime); } catch (Throwable ignored) {}
                            try {
                                Uri filesUri = MediaStore.Files.getContentUri("external");
                                ContentValues dv = new ContentValues();
                                dv.put(MediaStore.MediaColumns.DATE_MODIFIED, mtime / 1000L);
                                getContext().getContentResolver().update(
                                    filesUri,
                                    dv,
                                    MediaStore.MediaColumns.DATA + "=?",
                                    new String[] { dst.getAbsolutePath() }
                                );
                            } catch (Throwable ignored) {}
                        }
                        File root = Environment.getExternalStorageDirectory();
                        String rootPath = root != null ? root.getAbsolutePath() : "/storage/emulated/0";
                        String newAbs = dst.getAbsolutePath();
                        String rel = newAbs.startsWith(rootPath + "/") ? newAbs.substring(rootPath.length() + 1) : dst.getName();
                        int slash = rel.lastIndexOf('/');
                        res.put("newAbsolutePath", newAbs);
                        res.put("newRelativePath", rel);
                        res.put("newFolderPath", slash > 0 ? rel.substring(0, slash) : "");
                        res.put("lastModified", mtime > 0L ? mtime : dst.lastModified());
                    }
                }
            }
            res.put("renamed", renamed);
            res.put("needsAllFilesAccess", !renamed && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void setFileLastModified(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final long targetMs = call.getDouble("lastModifiedMs", 0.0).longValue();
        SCAN_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean updated = false;
            if (abs != null && !abs.isEmpty() && targetMs > 0L) {
                File dest = new File(abs);
                if (dest.exists() && dest.isFile()) {
                    try {
                        updated = dest.setLastModified(targetMs);
                    } catch (Throwable ignored) {}
                    try {
                        Uri filesUri = MediaStore.Files.getContentUri("external");
                        ContentValues dv = new ContentValues();
                        dv.put(MediaStore.MediaColumns.DATE_MODIFIED, targetMs / 1000L);
                        int rows = getContext().getContentResolver().update(
                            filesUri,
                            dv,
                            MediaStore.MediaColumns.DATA + "=?",
                            new String[] { dest.getAbsolutePath() }
                        );
                        if (rows > 0) updated = true;
                    } catch (Throwable ignored) {}
                    triggerMediaScanSync(
                        new String[] { dest.getAbsolutePath() },
                        new String[] { guessMime(dest.getName(), null) }
                    );
                    try {
                        if (dest.setLastModified(targetMs)) updated = true;
                    } catch (Throwable ignored) {}
                    try {
                        Uri filesUri = MediaStore.Files.getContentUri("external");
                        ContentValues dv = new ContentValues();
                        dv.put(MediaStore.MediaColumns.DATE_MODIFIED, targetMs / 1000L);
                        getContext().getContentResolver().update(
                            filesUri,
                            dv,
                            MediaStore.MediaColumns.DATA + "=?",
                            new String[] { dest.getAbsolutePath() }
                        );
                    } catch (Throwable ignored) {}
                    res.put("lastModified", updated ? targetMs : dest.lastModified());
                }
            }
            res.put("updated", updated);
            res.put("needsAllFilesAccess", !updated && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void moveFileAtPath(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final String targetRel = call.getString("targetFolderRelativePath", "");
        SCAN_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean moved = false;
            if (abs != null && !abs.isEmpty()) {
                File src = new File(abs);
                File targetDir = resolveSafeStorageTarget(targetRel, "");
                if (src.exists() && src.isFile() && targetDir != null) {
                    if (!targetDir.exists()) targetDir.mkdirs();
                    File dst = new File(targetDir, src.getName());
                    if (dst.getAbsolutePath().equals(src.getAbsolutePath())) {
                        moved = true;
                    } else if (!dst.exists()) {
                        long mtime = src.lastModified();
                        try {
                            moved = src.renameTo(dst);
                        } catch (Throwable ignored) {}
                        if (!moved) {
                            try (FileInputStream fis = new FileInputStream(src)) {
                                copyStreamToFile(fis, dst);
                                if (dst.exists() && dst.length() == src.length()) {
                                    if (mtime > 0L) dst.setLastModified(mtime);
                                    src.delete();
                                    moved = true;
                                }
                            } catch (Throwable ignored) {}
                        }
                        if (moved) {
                            if (mtime > 0L) dst.setLastModified(mtime);
                            triggerMediaScanSync(
                                new String[] { src.getAbsolutePath(), dst.getAbsolutePath() },
                                new String[] { null, guessMime(dst.getName(), null) }
                            );
                        }
                    }
                    if (moved) {
                        File root = Environment.getExternalStorageDirectory();
                        String rootPath = root != null ? root.getAbsolutePath() : "/storage/emulated/0";
                        String newAbs = dst.getAbsolutePath();
                        String rel = newAbs.startsWith(rootPath + "/") ? newAbs.substring(rootPath.length() + 1) : dst.getName();
                        int slash = rel.lastIndexOf('/');
                        res.put("newAbsolutePath", newAbs);
                        res.put("newRelativePath", rel);
                        res.put("newFolderPath", slash > 0 ? rel.substring(0, slash) : "");
                    }
                }
            }
            res.put("moved", moved);
            res.put("needsAllFilesAccess", !moved && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void createFolderAtPath(PluginCall call) {
        String parentRel = call.getString("parentRelativePath", "");
        String rawName = call.getString("folderName", "");
        String folderName = rawName == null ? "" : rawName.replace("/", "").replace("\\\\", "").trim();
        boolean created = false;
        if (!folderName.isEmpty() && !".".equals(folderName) && !"..".equals(folderName)) {
            File target = resolveSafeStorageTarget(parentRel, folderName);
            if (target != null) {
                try {
                    created = target.exists() || target.mkdirs();
                } catch (Throwable ignored) {}
            }
        }
        JSObject res = new JSObject();
        res.put("created", created);
        res.put("needsAllFilesAccess", !created && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
        call.resolve(res);
    }

    @PluginMethod
    public void saveTextFileToDownloads(PluginCall call) {
        final String rawName = call.getString("fileName", "nexus-1-backup.json");
        final String cleanName = (rawName == null || rawName.trim().isEmpty())
            ? "nexus-1-backup.json"
            : new File(rawName.trim()).getName();
        final String content = call.getString("content", "");
        final String sessionId = call.getString("sessionId", "");
        final String mimeType = call.getString("mimeType", "application/json");
        final File chunkTmp;
        if (sessionId != null && !sessionId.isEmpty()) {
            synchronized (WRITE_SESSIONS) {
                chunkTmp = WRITE_SESSIONS.remove(sessionId);
            }
        } else {
            chunkTmp = null;
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            String lastErr = "";
            byte[] payloadBytes = null;
            try {
                if (chunkTmp != null && chunkTmp.exists()) {
                    try (FileInputStream fis = new FileInputStream(chunkTmp);
                         ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
                        payloadBytes = bos.toByteArray();
                    } finally {
                        chunkTmp.delete();
                    }
                } else if (content != null) {
                    payloadBytes = content.getBytes(StandardCharsets.UTF_8);
                }
            } catch (Throwable readErr) {
                lastErr = readErr.getMessage() != null ? readErr.getMessage() : "Failed to prepare backup data";
            }
            if (payloadBytes == null || payloadBytes.length == 0) {
                res.put("saved", false);
                res.put("error", lastErr.isEmpty() ? "Empty backup data" : lastErr);
                call.resolve(res);
                return;
            }
            if (Build.VERSION.SDK_INT >= 29) {
                String stamp = new java.text.SimpleDateFormat("HHmmss", Locale.US).format(new java.util.Date());
                int dot = cleanName.lastIndexOf('.');
                String altName = dot > 0 ? cleanName.substring(0, dot) + "-" + stamp + cleanName.substring(dot) : (cleanName + "-" + stamp);
                String[] names = new String[] { cleanName, altName };
                String[] mimes = new String[] {
                    mimeType != null && !mimeType.isEmpty() ? mimeType : "application/json",
                    "application/octet-stream",
                    "text/plain"
                };
                ContentResolver cr = getContext().getContentResolver();
                for (String candName : names) {
                    for (String candMime : mimes) {
                        try {
                            ContentValues cv = new ContentValues();
                            cv.put(MediaStore.Downloads.DISPLAY_NAME, candName);
                            cv.put(MediaStore.Downloads.MIME_TYPE, candMime);
                            cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                            if (uri != null) {
                                try (OutputStream os = cr.openOutputStream(uri, "wt")) {
                                    if (os != null) {
                                        os.write(payloadBytes);
                                        os.flush();
                                    }
                                }
                                res.put("saved", true);
                                res.put("location", "Downloads/" + candName);
                                call.resolve(res);
                                return;
                            }
                        } catch (Throwable msErr) {
                            if (msErr.getMessage() != null) lastErr = msErr.getMessage();
                        }
                    }
                }
            }
            File[] dirCandidates = new File[] {
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
                getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            };
            for (File dir : dirCandidates) {
                if (dir == null) continue;
                try {
                    if (dir.exists() || dir.mkdirs()) {
                        File out = new File(dir, cleanName);
                        try (FileOutputStream fos = new FileOutputStream(out)) {
                            fos.write(payloadBytes);
                            fos.flush();
                        }
                        if (out.exists() && out.length() > 0) {
                            res.put("saved", true);
                            res.put("location", out.getAbsolutePath());
                            call.resolve(res);
                            return;
                        }
                    }
                } catch (Throwable dirErr) {
                    if (dirErr.getMessage() != null) lastErr = dirErr.getMessage();
                }
            }
            res.put("saved", false);
            res.put("error", lastErr.isEmpty() ? "Storage permission denied" : lastErr);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void shareTextFile(PluginCall call) {
        final String rawName = call.getString("fileName", "nexus-1-backup.json");
        final String cleanName = (rawName == null || rawName.trim().isEmpty())
            ? "nexus-1-backup.json"
            : new File(rawName.trim()).getName();
        final String content = call.getString("content", "");
        final String mimeType = call.getString("mimeType", "application/json");
        JSObject res = new JSObject();
        try {
            File dir = new File(getContext().getCacheDir(), "backups");
            if (!dir.exists()) dir.mkdirs();
            File out = new File(dir, cleanName);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write((content != null ? content : "").getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "application/json");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_SUBJECT, cleanName);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(send, "Export NEXUS #1 Backup");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            res.put("shared", true);
        } catch (Throwable err) {
            res.put("shared", false);
            res.put("error", err.getMessage() != null ? err.getMessage() : "Share failed");
        }
        call.resolve(res);
    }

    @PluginMethod
    public void shareMediaFiles(PluginCall call) {
        final String itemsJson = call.getString("itemsJson", "[]");
        final String title = call.getString("title", "");
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            try {
                File shareDir = new File(getContext().getCacheDir(), "shared");
                if (!shareDir.exists()) shareDir.mkdirs();
                try {
                    long cutoff = System.currentTimeMillis() - 7200000L;
                    File[] oldFiles = shareDir.listFiles();
                    if (oldFiles != null) {
                        for (File of : oldFiles) {
                            if (of.isFile() && of.lastModified() < cutoff) of.delete();
                        }
                    }
                } catch (Throwable ignored) {}

                org.json.JSONArray arr = new org.json.JSONArray(itemsJson != null && !itemsJson.isEmpty() ? itemsJson : "[]");
                java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
                java.util.ArrayList<String> mimes = new java.util.ArrayList<>();
                String firstName = "";

                for (int idx = 0; idx < arr.length(); idx++) {
                    org.json.JSONObject item = arr.optJSONObject(idx);
                    if (item == null) continue;
                    String abs = item.optString("absolutePath", "");
                    String sid = item.optString("sessionId", "");
                    String rawName = item.optString("fileName", "shared-file");
                    String cleanName = (rawName == null || rawName.trim().isEmpty())
                        ? ("shared-file-" + idx)
                        : new File(rawName.trim()).getName();
                    String mime = item.optString("mimeType", "");
                    File target = null;

                    if (sid != null && !sid.isEmpty()) {
                        File tmp;
                        synchronized (WRITE_SESSIONS) {
                            tmp = WRITE_SESSIONS.remove(sid);
                        }
                        if (tmp != null && tmp.exists() && tmp.length() > 0) {
                            File dst = new File(shareDir, cleanName);
                            if (dst.exists()) {
                                int dot = cleanName.lastIndexOf('.');
                                String alt = dot > 0
                                    ? cleanName.substring(0, dot) + "_" + idx + cleanName.substring(dot)
                                    : (cleanName + "_" + idx);
                                dst = new File(shareDir, alt);
                            }
                            if (!tmp.renameTo(dst)) {
                                try (FileInputStream fis = new FileInputStream(tmp)) {
                                    copyStreamToFile(fis, dst);
                                }
                                tmp.delete();
                            }
                            target = dst;
                        }
                    } else if (abs != null && !abs.isEmpty()) {
                        File f = new File(abs);
                        if (f.exists() && f.isFile()) {
                            target = f;
                            if (cleanName.equals("shared-file")) cleanName = f.getName();
                        }
                    }

                    if (target == null || !target.exists()) continue;

                    Uri uri = null;
                    try {
                        uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", target);
                    } catch (Throwable fpErr) {
                        try {
                            Uri msUri = findMediaStoreUriForPath(target.getAbsolutePath());
                            if (msUri != null) uri = msUri;
                        } catch (Throwable ignored) {}
                        if (uri == null && target.length() <= 268435456L) {
                            try {
                                File copyDst = new File(shareDir, cleanName);
                                try (FileInputStream fis = new FileInputStream(target)) {
                                    copyStreamToFile(fis, copyDst);
                                }
                                uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", copyDst);
                            } catch (Throwable ignored) {}
                        }
                    }

                    if (uri != null) {
                        uris.add(uri);
                        String gMime = (mime != null && !mime.isEmpty() && !"application/octet-stream".equals(mime))
                            ? mime
                            : guessMime(cleanName, "application/octet-stream");
                        mimes.add(gMime != null && !gMime.isEmpty() ? gMime : "*/*");
                        if (firstName.isEmpty()) firstName = cleanName;
                    }
                }

                if (uris.isEmpty()) {
                    res.put("shared", false);
                    res.put("error", "No readable files to share");
                    call.resolve(res);
                    return;
                }

                String resolvedMime = mimes.get(0);
                if (mimes.size() > 1) {
                    boolean allAudio = true;
                    boolean allVideo = true;
                    boolean allImage = true;
                    for (String mm : mimes) {
                        String lm = mm != null ? mm.toLowerCase(Locale.US) : "";
                        if (!lm.startsWith("audio/")) allAudio = false;
                        if (!lm.startsWith("video/")) allVideo = false;
                        if (!lm.startsWith("image/")) allImage = false;
                    }
                    resolvedMime = allAudio ? "audio/*" : allVideo ? "video/*" : allImage ? "image/*" : "*/*";
                }

                String chooserTitle = (title != null && !title.trim().isEmpty())
                    ? title.trim()
                    : (uris.size() == 1 ? ("Sharing " + firstName) : ("Sharing " + uris.size() + " files"));

                Intent send;
                if (uris.size() == 1) {
                    send = new Intent(Intent.ACTION_SEND);
                    send.setType(resolvedMime);
                    send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
                    send.putExtra(Intent.EXTRA_SUBJECT, firstName);
                    send.setClipData(android.content.ClipData.newRawUri(firstName, uris.get(0)));
                } else {
                    send = new Intent(Intent.ACTION_SEND_MULTIPLE);
                    send.setType(resolvedMime);
                    send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
                    android.content.ClipData clip = android.content.ClipData.newRawUri(chooserTitle, uris.get(0));
                    for (int ci = 1; ci < uris.size(); ci++) {
                        clip.addItem(new android.content.ClipData.Item(uris.get(ci)));
                    }
                    send.setClipData(clip);
                }
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                Intent chooser = Intent.createChooser(send, chooserTitle);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
                res.put("shared", true);
                res.put("count", uris.size());
            } catch (Throwable err) {
                res.put("shared", false);
                res.put("error", err.getMessage() != null ? err.getMessage() : "Share failed");
            }
            call.resolve(res);
        });
    }

    @PluginMethod
    public void openVideoExternal(PluginCall call) {
        String abs = call.getString("absolutePath", "");
        JSObject res = new JSObject();
        try {
            File f = new File(abs);
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "video/*");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            res.put("opened", true);
        } catch (Throwable ignored) {
            res.put("opened", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void beginNativeFileWrite(PluginCall call) {
        String id = UUID.randomUUID().toString();
        try {
            File tmp = File.createTempFile("nxw_" + id, ".tmp", getContext().getCacheDir());
            synchronized (WRITE_SESSIONS) {
                WRITE_SESSIONS.put(id, tmp);
            }
            JSObject res = new JSObject();
            res.put("sessionId", id);
            call.resolve(res);
        } catch (Throwable t) {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void appendNativeFileChunk(PluginCall call) {
        String id = call.getString("sessionId", "");
        String b64 = call.getString("base64Chunk", "");
        File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.get(id);
        }
        boolean ok = false;
        if (tmp != null && b64 != null) {
            try (FileOutputStream fos = new FileOutputStream(tmp, true)) {
                fos.write(Base64.decode(b64, Base64.DEFAULT));
                ok = true;
            } catch (Throwable ignored) {}
        }
        JSObject res = new JSObject();
        res.put("ok", ok);
        call.resolve(res);
    }

    @PluginMethod
    public void commitNativeFileWritePreservingDate(PluginCall call) {
        final String id = call.getString("sessionId", "");
        final String abs = call.getString("absolutePath", "");
        final long preserveMs = call.getDouble("preserveLastModifiedMs", 0.0).longValue();
        final String tagTitle = call.getString("title", null);
        final String tagArtist = call.getString("artist", null);
        final String tagAlbum = call.getString("album", null);
        final String tagGenre = call.getString("genre", null);
        final Integer tagYear = call.getInt("year", 0);
        final File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.remove(id);
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean written = false;
            String method = "none";
            String errorMsg = "";

            if (tmp != null && tmp.exists() && tmp.length() > 0 && abs != null && !abs.isEmpty()) {
                File dest = new File(abs);
                final long preWriteMtimeMs = (dest.exists() && dest.lastModified() > 0L) ? dest.lastModified() : 0L;
                final ContentResolver crPre = getContext().getContentResolver();
                final Uri preAudioUri = findMediaStoreUriForPath(dest.getAbsolutePath());
                long preDateAddedSec = 0L;
                long preDateModSec = 0L;
                long preAlbumId = 0L;
                if (preAudioUri != null) {
                    try (Cursor ac = crPre.query(
                        preAudioUri,
                        new String[] {
                            MediaStore.MediaColumns.DATE_ADDED,
                            MediaStore.MediaColumns.DATE_MODIFIED,
                            MediaStore.Audio.Media.ALBUM_ID
                        },
                        null,
                        null,
                        null
                    )) {
                        if (ac != null && ac.moveToFirst()) {
                            preDateAddedSec = ac.getLong(0);
                            preDateModSec = ac.getLong(1);
                            preAlbumId = ac.getLong(2);
                        }
                    } catch (Throwable ignored) {}
                }
                long baseOrigMs = preWriteMtimeMs;
                if (baseOrigMs <= 0L && preDateModSec > 0L) {
                    baseOrigMs = preDateModSec * 1000L;
                }
                final long keepMs = (preserveMs > 0L && (baseOrigMs <= 0L || preserveMs <= baseOrigMs + 5000L))
                    ? preserveMs
                    : (baseOrigMs > 0L ? baseOrigMs : preserveMs);
                final long keepDateModSec = keepMs > 0L ? (keepMs / 1000L) : 0L;
                final long keepDateAddedSec = (preDateAddedSec > 0L && keepDateModSec > 0L)
                    ? Math.min(preDateAddedSec, keepDateModSec)
                    : (preDateAddedSec > 0L ? preDateAddedSec : keepDateModSec);
                File parent = dest.getParentFile();
                if (parent != null && !parent.exists()) {
                    try { parent.mkdirs(); } catch (Throwable ignored) {}
                }

                // Method 1A: Safe in-place overwrite with cache backup (preserves exact inode, MediaStore _ID, and DATE_ADDED!)
                if (dest.exists() && dest.isFile()) {
                    File bak = null;
                    try {
                        bak = File.createTempFile("nxbak_", ".tmp", getContext().getCacheDir());
                        try (FileInputStream origIn = new FileInputStream(dest)) {
                            copyStreamToFile(origIn, bak);
                        }
                        if (bak.exists() && bak.length() == dest.length()) {
                            try (FileInputStream fis = new FileInputStream(tmp)) {
                                copyStreamToFile(fis, dest);
                            }
                            if (dest.exists() && dest.length() == tmp.length()) {
                                written = true;
                                method = "direct-inplace";
                                if (keepMs > 0L) {
                                    try { dest.setLastModified(keepMs); } catch (Throwable ignored) {}
                                }
                            } else {
                                try (FileInputStream restoreIn = new FileInputStream(bak)) {
                                    copyStreamToFile(restoreIn, dest);
                                }
                                if (keepMs > 0L) {
                                    try { dest.setLastModified(keepMs); } catch (Throwable ignored) {}
                                }
                            }
                        }
                    } catch (Throwable inPlaceErr) {
                        errorMsg = inPlaceErr.getMessage() != null ? inPlaceErr.getMessage() : "In-place write denied";
                    } finally {
                        if (bak != null && bak.exists()) bak.delete();
                    }
                }

                // Method 1B: Same-filesystem atomic stage + swap fallback
                if (!written && parent != null && parent.exists()) {
                    String tag = UUID.randomUUID().toString().substring(0, 8);
                    File stage = new File(parent, "." + dest.getName() + ".nxtmp_" + tag);
                    File oldBak = new File(parent, "." + dest.getName() + ".nxold_" + tag);
                    try {
                        try (FileInputStream fis = new FileInputStream(tmp)) {
                            copyStreamToFile(fis, stage);
                        }
                        if (stage.exists() && stage.length() == tmp.length()) {
                            if (keepMs > 0L) {
                                try { stage.setLastModified(keepMs); } catch (Throwable ignored) {}
                            }
                            boolean movedOld = false;
                            if (dest.exists()) {
                                movedOld = dest.renameTo(oldBak);
                            }
                            if (!dest.exists() && stage.renameTo(dest)) {
                                written = true;
                                method = "direct-swap";
                                if (movedOld && oldBak.exists()) oldBak.delete();
                            } else {
                                if (movedOld && oldBak.exists() && !dest.exists()) {
                                    oldBak.renameTo(dest);
                                }
                                try (FileInputStream fis = new FileInputStream(tmp)) {
                                    copyStreamToFile(fis, dest);
                                    if (dest.exists() && dest.length() == tmp.length()) {
                                        written = true;
                                        method = "direct-overwrite";
                                    }
                                }
                            }
                        }
                    } catch (Throwable directErr) {
                        if (errorMsg.isEmpty()) {
                            errorMsg = directErr.getMessage() != null ? directErr.getMessage() : "Direct storage write denied";
                        }
                    } finally {
                        if (stage.exists()) stage.delete();
                        if (oldBak.exists() && dest.exists()) oldBak.delete();
                    }
                }

                // Method 2: MediaStore ContentResolver fallback when direct java.io.File write is restricted
                if (!written) {
                    Uri mediaUri = preAudioUri != null ? preAudioUri : findMediaStoreUriForPath(abs);
                    if (mediaUri != null) {
                        ContentResolver cr = getContext().getContentResolver();
                        for (String mode : new String[] { "rwt", "wt" }) {
                            if (written) break;
                            try (OutputStream os = cr.openOutputStream(mediaUri, mode);
                                 FileInputStream fis = new FileInputStream(tmp)) {
                                if (os != null) {
                                    byte[] buf = new byte[65536];
                                    int n;
                                    while ((n = fis.read(buf)) > 0) {
                                        os.write(buf, 0, n);
                                    }
                                    os.flush();
                                    written = true;
                                    method = "mediastore-" + mode;
                                }
                            } catch (Throwable msErr) {
                                String cn = msErr.getClass().getSimpleName();
                                if (cn.contains("RecoverableSecurityException")) {
                                    errorMsg = "Android denied modifying this audio file without All Files Access.";
                                } else if (errorMsg.isEmpty() && msErr.getMessage() != null) {
                                    errorMsg = msErr.getMessage();
                                }
                            }
                        }
                    }
                }

                // Refresh Android MediaStore tags & album-art thumbnail cache WITHOUT ever changing the phone's file date/time to "now"
                boolean rescanned = false;
                if (written) {
                    final ContentResolver cr = getContext().getContentResolver();
                    final Uri audioUri = preAudioUri != null ? preAudioUri : findMediaStoreUriForPath(dest.getAbsolutePath());
                    final long finalSize = dest.length();

                    // Step 1: Invalidate cached MediaStore album art thumbnail so other apps show the new cover immediately
                    if (preAlbumId > 0L) {
                        Uri artUri = Uri.parse("content://media/external/audio/albumart/" + preAlbumId);
                        try { cr.delete(artUri, null, null); } catch (Throwable ignored) {}
                        try { cr.notifyChange(artUri, null); } catch (Throwable ignored) {}
                    } else if (audioUri != null) {
                        try (Cursor ac = cr.query(
                            audioUri,
                            new String[] { MediaStore.Audio.Media.ALBUM_ID },
                            null,
                            null,
                            null
                        )) {
                            if (ac != null && ac.moveToFirst()) {
                                long albumId = ac.getLong(0);
                                if (albumId > 0L) {
                                    Uri artUri = Uri.parse("content://media/external/audio/albumart/" + albumId);
                                    try { cr.delete(artUri, null, null); } catch (Throwable ignored) {}
                                    try { cr.notifyChange(artUri, null); } catch (Throwable ignored) {}
                                }
                            }
                        } catch (Throwable ignored) {}
                    }

                    // Step 2: Keep original mtime on disk, and reset SIZE=0L in MediaStore so MediaScanner re-parses artwork/tags without touching DATE_MODIFIED to "now"
                    if (keepMs > 0L) {
                        try { dest.setLastModified(keepMs); } catch (Throwable ignored) {}
                    }
                    if (audioUri != null) {
                        try {
                            ContentValues pre = new ContentValues();
                            pre.put(MediaStore.MediaColumns.SIZE, 0L);
                            if (keepDateModSec > 0L) {
                                pre.put(MediaStore.MediaColumns.DATE_MODIFIED, keepDateModSec);
                            }
                            if (keepDateAddedSec > 0L) {
                                pre.put(MediaStore.MediaColumns.DATE_ADDED, keepDateAddedSec);
                            }
                            cr.update(audioUri, pre, null, null);
                        } catch (Throwable ignored) {}
                    }

                    rescanned = triggerMediaScanSync(
                        new String[] { dest.getAbsolutePath() },
                        new String[] { guessMime(dest.getName(), null) }
                    );

                    // Step 3: Push edited tags AND lock original DATE_MODIFIED / DATE_ADDED / SIZE back into MediaStore
                    try {
                        if (keepMs > 0L) {
                            try { dest.setLastModified(keepMs); } catch (Throwable ignored) {}
                        }
                        Uri refreshedUri = findMediaStoreUriForPath(dest.getAbsolutePath());
                        if (refreshedUri != null) {
                            ContentValues cv = new ContentValues();
                            cv.put(MediaStore.MediaColumns.SIZE, finalSize);
                            if (keepDateModSec > 0L) {
                                cv.put(MediaStore.MediaColumns.DATE_MODIFIED, keepDateModSec);
                            }
                            if (keepDateAddedSec > 0L) {
                                cv.put(MediaStore.MediaColumns.DATE_ADDED, keepDateAddedSec);
                            }
                            if (tagTitle != null && !tagTitle.trim().isEmpty()) {
                                cv.put(MediaStore.Audio.Media.TITLE, tagTitle.trim());
                            }
                            if (tagArtist != null && !tagArtist.trim().isEmpty() && !"<unknown>".equals(tagArtist.trim())) {
                                cv.put(MediaStore.Audio.Media.ARTIST, tagArtist.trim());
                            }
                            if (tagAlbum != null && !tagAlbum.trim().isEmpty()) {
                                cv.put(MediaStore.Audio.Media.ALBUM, tagAlbum.trim());
                            }
                            if (tagYear != null && tagYear >= 1900 && tagYear <= 2099) {
                                cv.put(MediaStore.Audio.Media.YEAR, tagYear);
                            }
                            if (Build.VERSION.SDK_INT >= 30 && tagGenre != null && !tagGenre.trim().isEmpty()) {
                                cv.put(MediaStore.Audio.Media.GENRE, tagGenre.trim());
                            }
                            cr.update(refreshedUri, cv, null, null);
                        }
                    } catch (Throwable ignored) {}

                    // Step 4: Restore original file date on disk & MediaStore.Files
                    if (keepMs > 0L) {
                        try { dest.setLastModified(keepMs); } catch (Throwable ignored) {}
                        try {
                            Uri filesUri = MediaStore.Files.getContentUri("external");
                            ContentValues dv = new ContentValues();
                            dv.put(MediaStore.MediaColumns.SIZE, finalSize);
                            if (keepDateModSec > 0L) {
                                dv.put(MediaStore.MediaColumns.DATE_MODIFIED, keepDateModSec);
                            }
                            if (keepDateAddedSec > 0L) {
                                dv.put(MediaStore.MediaColumns.DATE_ADDED, keepDateAddedSec);
                            }
                            cr.update(
                                filesUri,
                                dv,
                                MediaStore.MediaColumns.DATA + "=?",
                                new String[] { dest.getAbsolutePath() }
                            );
                        } catch (Throwable ignored) {}

                        // Step 5: Delayed guard against async MediaProvider/FUSE inotify overwriting DATE_MODIFIED after write
                        final File guardDest = dest;
                        final long guardKeepMs = keepMs;
                        final long guardModSec = keepDateModSec;
                        final long guardAddSec = keepDateAddedSec;
                        final long guardSize = finalSize;
                        final String guardPath = dest.getAbsolutePath();
                        try {
                            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                                META_EXEC.execute(() -> {
                                    try {
                                        if (guardDest.exists() && Math.abs(guardDest.lastModified() - guardKeepMs) > 2000L) {
                                            try { guardDest.setLastModified(guardKeepMs); } catch (Throwable ignored) {}
                                        }
                                        ContentResolver gcr = getContext().getContentResolver();
                                        Uri gUri = findMediaStoreUriForPath(guardPath);
                                        if (gUri != null) {
                                            ContentValues gcv = new ContentValues();
                                            gcv.put(MediaStore.MediaColumns.SIZE, guardSize);
                                            if (guardModSec > 0L) gcv.put(MediaStore.MediaColumns.DATE_MODIFIED, guardModSec);
                                            if (guardAddSec > 0L) gcv.put(MediaStore.MediaColumns.DATE_ADDED, guardAddSec);
                                            gcr.update(gUri, gcv, null, null);
                                        }
                                        Uri fUri = MediaStore.Files.getContentUri("external");
                                        ContentValues gdv = new ContentValues();
                                        gdv.put(MediaStore.MediaColumns.SIZE, guardSize);
                                        if (guardModSec > 0L) gdv.put(MediaStore.MediaColumns.DATE_MODIFIED, guardModSec);
                                        if (guardAddSec > 0L) gdv.put(MediaStore.MediaColumns.DATE_ADDED, guardAddSec);
                                        gcr.update(fUri, gdv, MediaStore.MediaColumns.DATA + "=?", new String[] { guardPath });
                                    } catch (Throwable ignored) {}
                                });
                            }, 1200L);
                        } catch (Throwable ignored) {}
                    }

                    // Step 6: Notify albums/artists/genres/albumart observers
                    try {
                        cr.notifyChange(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(MediaStore.Audio.Artists.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(MediaStore.Audio.Genres.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(Uri.parse("content://media/external/audio/albumart"), null);
                    } catch (Throwable ignored) {}

                    res.put("size", finalSize);
                    res.put("lastModified", keepMs > 0L ? keepMs : dest.lastModified());
                }

                res.put("mediaStoreRescanned", rescanned);
                if (tmp.exists()) tmp.delete();
            }

            boolean needsAllFiles = !written && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager();
            res.put("written", written);
            res.put("method", method);
            res.put("needsAllFilesAccess", needsAllFiles);
            if (!written && !errorMsg.isEmpty()) {
                res.put("error", errorMsg);
            }
            call.resolve(res);
        });
    }

    @PluginMethod
    public void commitNativeFileWriteToFolder(PluginCall call) {
        final String id = call.getString("sessionId", "");
        final String folderRel = call.getString("folderRelativePath", "");
        final String rawName = call.getString("fileName", "");
        final long preserveMs = call.getDouble("preserveLastModifiedMs", 0.0).longValue();
        final File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.remove(id);
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean written = false;
            String cleanName = rawName == null ? "" : rawName.replace("/", "").replace("\\\\", "").trim();
            if (tmp != null && tmp.exists() && !cleanName.isEmpty() && !".".equals(cleanName) && !"..".equals(cleanName)) {
                File dest = resolveSafeStorageTarget(folderRel, cleanName);
                if (dest != null) {
                    File parent = dest.getParentFile();
                    if (parent != null && !parent.exists()) {
                        try { parent.mkdirs(); } catch (Throwable ignored) {}
                    }
                    try (FileInputStream fis = new FileInputStream(tmp)) {
                        copyStreamToFile(fis, dest);
                        if (dest.exists()) {
                            if (preserveMs > 0L) dest.setLastModified(preserveMs);
                            triggerMediaScanSync(
                                new String[] { dest.getAbsolutePath() },
                                new String[] { guessMime(dest.getName(), null) }
                            );
                            written = true;
                            File root = Environment.getExternalStorageDirectory();
                            String rootPath = root != null ? root.getAbsolutePath() : "/storage/emulated/0";
                            String newAbs = dest.getAbsolutePath();
                            String rel = newAbs.startsWith(rootPath + "/") ? newAbs.substring(rootPath.length() + 1) : dest.getName();
                            int slash = rel.lastIndexOf('/');
                            res.put("absolutePath", newAbs);
                            res.put("relativePath", rel);
                            res.put("folderPath", slash > 0 ? rel.substring(0, slash) : "");
                            res.put("size", dest.length());
                            res.put("lastModified", dest.lastModified());
                        }
                    } catch (Throwable ignored) {}
                }
                if (tmp.exists()) tmp.delete();
            }
            res.put("written", written);
            res.put("needsAllFilesAccess", !written && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void cancelNativeFileWrite(PluginCall call) {
        String id = call.getString("sessionId", "");
        File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.remove(id);
        }
        if (tmp != null && tmp.exists()) tmp.delete();
        call.resolve();
    }

    private static synchronized int ensureLoopbackServer() {
        if (loopbackServer != null && !loopbackServer.isClosed() && loopbackPort > 0) {
            return loopbackPort;
        }
        try {
            final ServerSocket ss = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
            loopbackServer = ss;
            loopbackPort = ss.getLocalPort();
            Thread acceptThread = new Thread(() -> {
                while (!ss.isClosed()) {
                    try {
                        Socket client = ss.accept();
                        HTTP_EXEC.execute(() -> handleLoopbackClient(client));
                    } catch (Throwable ignored) {
                        if (ss.isClosed()) break;
                    }
                }
            }, "nexus-loopback-range");
            acceptThread.setDaemon(true);
            acceptThread.start();
            return loopbackPort;
        } catch (Throwable ignored) {
            return -1;
        }
    }

    private static Map<String, String> parseQueryParams(String rawQuery) {
        Map<String, String> map = new HashMap<>();
        if (rawQuery == null || rawQuery.isEmpty()) return map;
        for (String pair : rawQuery.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            try {
                String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                map.put(k, v);
            } catch (Throwable ignored) {}
        }
        return map;
    }

    private static void sendSimpleResponse(OutputStream out, String statusLine, String extraHeaders) {
        try {
            StringBuilder sb = new StringBuilder();
            sb.append(statusLine).append("\\r\\n");
            sb.append("Access-Control-Allow-Origin: *\\r\\n");
            sb.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\\r\\n");
            sb.append("Access-Control-Allow-Headers: Range, Content-Type\\r\\n");
            sb.append("Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\\r\\n");
            if (extraHeaders != null) sb.append(extraHeaders);
            sb.append("Connection: close\\r\\n\\r\\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();
        } catch (Throwable ignored) {}
    }

    private static void handleLoopbackClient(Socket sock) {
        try (Socket s = sock) {
            s.setSoTimeout(30000);
            BufferedReader br = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.US_ASCII));
            OutputStream out = s.getOutputStream();
            String reqLine = br.readLine();
            if (reqLine == null || reqLine.isEmpty()) return;

            String rangeHeader = null;
            String line;
            while ((line = br.readLine()) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String hdr = line.substring(0, colon).trim().toLowerCase(Locale.US);
                    if ("range".equals(hdr)) {
                        rangeHeader = line.substring(colon + 1).trim();
                    }
                }
            }

            String[] parts = reqLine.split(" ");
            String method = parts.length > 0 ? parts[0].toUpperCase(Locale.US) : "GET";
            String target = parts.length > 1 ? parts[1] : "/";

            if ("OPTIONS".equals(method)) {
                sendSimpleResponse(out, "HTTP/1.1 204 No Content", "Access-Control-Max-Age: 86400\\r\\n");
                return;
            }
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendSimpleResponse(out, "HTTP/1.1 405 Method Not Allowed", "Content-Length: 0\\r\\n");
                return;
            }

            int qIdx = target.indexOf('?');
            String rawQuery = qIdx >= 0 ? target.substring(qIdx + 1) : "";
            Map<String, String> params = parseQueryParams(rawQuery);
            String token = params.get("token");
            String filePath = params.get("path");

            if (!LOOPBACK_TOKEN.equals(token) || filePath == null || filePath.isEmpty()) {
                sendSimpleResponse(out, "HTTP/1.1 403 Forbidden", "Content-Length: 0\\r\\n");
                return;
            }

            File f = new File(filePath);
            if (!f.exists() || !f.isFile()) {
                sendSimpleResponse(out, "HTTP/1.1 404 Not Found", "Content-Length: 0\\r\\n");
                return;
            }

            long fileLen = f.length();
            String mime = guessMime(f.getName(), "application/octet-stream");
            if (mime == null || mime.isEmpty()) mime = "application/octet-stream";

            long start = 0L;
            long end = fileLen > 0 ? fileLen - 1 : -1L;
            boolean isPartial = false;

            if (rangeHeader != null && fileLen > 0) {
                Matcher m = RANGE_PATTERN.matcher(rangeHeader);
                if (m.find()) {
                    String sPart = m.group(1);
                    String ePart = m.group(2);
                    if ((sPart == null || sPart.isEmpty()) && ePart != null && !ePart.isEmpty()) {
                        long suffix = Long.parseLong(ePart);
                        start = Math.max(0L, fileLen - suffix);
                        end = fileLen - 1L;
                        isPartial = true;
                    } else if (sPart != null && !sPart.isEmpty()) {
                        start = Long.parseLong(sPart);
                        end = (ePart != null && !ePart.isEmpty())
                            ? Math.min(fileLen - 1L, Long.parseLong(ePart))
                            : (fileLen - 1L);
                        isPartial = true;
                    }
                }
            }

            if (fileLen > 0 && (start < 0 || start >= fileLen || end < start)) {
                sendSimpleResponse(
                    out,
                    "HTTP/1.1 416 Range Not Satisfiable",
                    "Content-Range: bytes */" + fileLen + "\\r\\nContent-Length: 0\\r\\n"
                );
                return;
            }

            long contentLen = fileLen > 0 ? (end - start + 1L) : 0L;
            StringBuilder hdr = new StringBuilder();
            hdr.append(isPartial ? "HTTP/1.1 206 Partial Content\\r\\n" : "HTTP/1.1 200 OK\\r\\n");
            hdr.append("Access-Control-Allow-Origin: *\\r\\n");
            hdr.append("Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\\r\\n");
            hdr.append("Accept-Ranges: bytes\\r\\n");
            hdr.append("Content-Type: ").append(mime).append("\\r\\n");
            hdr.append("Content-Length: ").append(contentLen).append("\\r\\n");
            if (isPartial && fileLen > 0) {
                hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(fileLen).append("\\r\\n");
            }
            hdr.append("Cache-Control: no-store\\r\\n");
            hdr.append("Connection: close\\r\\n\\r\\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

            if ("GET".equals(method) && contentLen > 0) {
                try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                    raf.seek(start);
                    byte[] buf = new byte[65536];
                    long remaining = contentLen;
                    while (remaining > 0) {
                        int want = (int) Math.min(buf.length, remaining);
                        int read = raf.read(buf, 0, want);
                        if (read <= 0) break;
                        out.write(buf, 0, read);
                        remaining -= read;
                    }
                }
            }
            out.flush();
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void getNativeStreamUrl(PluginCall call) {
        String abs = call.getString("absolutePath", "");
        if (abs == null || abs.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        File f = new File(abs);
        if (!f.exists() || !f.isFile()) {
            call.resolve(new JSObject());
            return;
        }
        int port = ensureLoopbackServer();
        if (port <= 0) {
            call.resolve(new JSObject());
            return;
        }
        try {
            String url = "http://127.0.0.1:" + port + "/media?token=" + URLEncoder.encode(LOOPBACK_TOKEN, "UTF-8")
                + "&path=" + URLEncoder.encode(f.getAbsolutePath(), "UTF-8");
            JSObject res = new JSObject();
            res.put("url", url);
            res.put("size", f.length());
            res.put("mimeType", guessMime(f.getName(), "application/octet-stream"));
            call.resolve(res);
        } catch (Throwable t) {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void readFileRange(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final long offset = Math.max(0L, call.getDouble("offset", 0.0).longValue());
        final int length = Math.max(1, Math.min(4 * 1024 * 1024, call.getInt("length", 65536)));
        if (abs == null || abs.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            File f = new File(abs);
            if (!f.exists() || !f.isFile()) {
                call.resolve(res);
                return;
            }
            long fileLen = f.length();
            res.put("size", fileLen);
            if (offset >= fileLen) {
                res.put("base64", "");
                res.put("bytesRead", 0);
                call.resolve(res);
                return;
            }
            int toRead = (int) Math.min((long) length, fileLen - offset);
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                raf.seek(offset);
                byte[] buf = new byte[toRead];
                int totalRead = 0;
                while (totalRead < toRead) {
                    int n = raf.read(buf, totalRead, toRead - totalRead);
                    if (n <= 0) break;
                    totalRead += n;
                }
                res.put("base64", Base64.encodeToString(buf, 0, totalRead, Base64.NO_WRAP));
                res.put("bytesRead", totalRead);
            } catch (Throwable ignored) {}
            call.resolve(res);
        });
    }

    @PluginMethod
    public void consumePendingExternalFile(PluginCall call) {
        final Intent intent;
        synchronized (InternalStoragePlugin.class) {
            intent = pendingExternalIntent;
            pendingExternalIntent = null;
        }
        if (intent == null) {
            call.resolve(new JSObject());
            return;
        }
        SCAN_EXEC.execute(() -> {
            JSObject out = new JSObject();
            try {
                String act = intent.getAction();
                Uri uri = Intent.ACTION_SEND.equals(act)
                    ? intent.getParcelableExtra(Intent.EXTRA_STREAM)
                    : intent.getData();
                if (uri == null) {
                    call.resolve(out);
                    return;
                }
                String displayName = null;
                long reportedSize = 0L;
                String mime = intent.getType();
                ContentResolver cr = getContext().getContentResolver();
                if (mime == null || mime.isEmpty() || "*/*".equals(mime)) {
                    try { mime = cr.getType(uri); } catch (Throwable ignored) {}
                }

                if ("file".equalsIgnoreCase(uri.getScheme()) && uri.getPath() != null) {
                    File direct = new File(uri.getPath());
                    if (direct.exists() && direct.isFile()) {
                        JSObject fObj = new JSObject();
                        fObj.put("name", direct.getName());
                        fObj.put("type", guessMime(direct.getName(), mime));
                        fObj.put("size", direct.length());
                        fObj.put("lastModified", direct.lastModified());
                        fObj.put("absolutePath", direct.getAbsolutePath());
                        out.put("file", fObj);
                        call.resolve(out);
                        return;
                    }
                }

                String dataPath = null;
                try (Cursor c = cr.query(uri, null, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        int nIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        int sIdx = c.getColumnIndex(OpenableColumns.SIZE);
                        int dIdx = c.getColumnIndex("_data");
                        if (nIdx >= 0) displayName = c.getString(nIdx);
                        if (sIdx >= 0) reportedSize = c.getLong(sIdx);
                        if (dIdx >= 0) dataPath = c.getString(dIdx);
                    }
                } catch (Throwable ignored) {}

                if (dataPath != null && !dataPath.isEmpty()) {
                    File direct = new File(dataPath);
                    if (direct.exists() && direct.isFile() && direct.canRead()) {
                        JSObject fObj = new JSObject();
                        fObj.put("name", displayName != null && !displayName.isEmpty() ? displayName : direct.getName());
                        fObj.put("type", guessMime(direct.getName(), mime));
                        fObj.put("size", direct.length());
                        fObj.put("lastModified", direct.lastModified());
                        fObj.put("absolutePath", direct.getAbsolutePath());
                        out.put("file", fObj);
                        call.resolve(out);
                        return;
                    }
                }

                if (displayName == null || displayName.trim().isEmpty()) {
                    String lastSeg = uri.getLastPathSegment();
                    displayName = (lastSeg != null && !lastSeg.isEmpty()) ? lastSeg : "external_media";
                }
                displayName = displayName.replaceAll("[\\\\/:*?\\"<>|]", "_");

                File cacheRoot = new File(getContext().getCacheDir(), "nexus_ext");
                if (!cacheRoot.exists()) cacheRoot.mkdirs();
                File cached = new File(cacheRoot, System.currentTimeMillis() + "_" + displayName);
                try (InputStream is = cr.openInputStream(uri);
                     FileOutputStream fos = new FileOutputStream(cached)) {
                    if (is != null) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = is.read(buf)) > 0) {
                            fos.write(buf, 0, n);
                        }
                    }
                }
                if (cached.exists() && cached.length() > 0) {
                    JSObject fObj = new JSObject();
                    fObj.put("name", displayName);
                    fObj.put("type", guessMime(displayName, mime));
                    fObj.put("size", cached.length() > 0 ? cached.length() : reportedSize);
                    fObj.put("lastModified", System.currentTimeMillis());
                    fObj.put("absolutePath", cached.getAbsolutePath());
                    out.put("file", fObj);
                }
            } catch (Throwable ignored) {}
            call.resolve(out);
        });
    }

    @PluginMethod
    public void openDefaultAppSettings(PluginCall call) {
        JSObject res = new JSObject();
        boolean opened = false;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                Intent i = new Intent(
                    Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(i);
                opened = true;
            }
        } catch (Throwable ignored) {}
        if (!opened) {
            try {
                Intent i = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(i);
                opened = true;
            } catch (Throwable ignored) {}
        }
        res.put("opened", opened);
        call.resolve(res);
    }

    private static final class PendingPublicSave {
        final String target;
        final String subfolder;
        final String fileName;
        final String mimeType;
        final OutputStream out;
        final Uri mediaUri;
        final File legacyFile;
        final String locationLabel;

        PendingPublicSave(
            String target,
            String subfolder,
            String fileName,
            String mimeType,
            OutputStream out,
            Uri mediaUri,
            File legacyFile,
            String locationLabel
        ) {
            this.target = target;
            this.subfolder = subfolder;
            this.fileName = fileName;
            this.mimeType = mimeType;
            this.out = out;
            this.mediaUri = mediaUri;
            this.legacyFile = legacyFile;
            this.locationLabel = locationLabel;
        }
    }

    private final java.util.concurrent.ConcurrentHashMap<String, PendingPublicSave> publicSaveSessions =
        new java.util.concurrent.ConcurrentHashMap<>();

    @PluginMethod
    public void beginPublicMediaSave(PluginCall call) {
        final String rawName = call.getString("fileName", "nexus_media_" + System.currentTimeMillis());
        final String fileName = rawName.replaceAll("[\\\\\\\\/:*?\\"<>|\\\\p{Cntrl}]+", "_").trim();
        final String mimeType = call.getString("mimeType", "application/octet-stream");
        final String target = call.getString("target", "downloads");
        final String rawSub = call.getString("subfolder", "NEXUS Media");
        final String subfolder = (rawSub == null || rawSub.trim().isEmpty())
            ? "NEXUS Media"
            : rawSub.replaceAll("[\\\\\\\\/:*?\\"<>|\\\\p{Cntrl}]+", "_").trim();

        SCAN_EXEC.execute(() -> {
            try {
                Context ctx = getContext();
                String safeTarget = target == null ? "downloads" : target.toLowerCase(java.util.Locale.US);
                String rootDir;
                Uri collection;
                String labelPrefix;
                if ("gallery".equals(safeTarget)) {
                    rootDir = Environment.DIRECTORY_PICTURES;
                    collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                    labelPrefix = "Gallery";
                } else if ("music".equals(safeTarget)) {
                    rootDir = Environment.DIRECTORY_MUSIC;
                    collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                    labelPrefix = "Music";
                } else {
                    rootDir = Environment.DIRECTORY_DOWNLOADS;
                    collection = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? MediaStore.Downloads.EXTERNAL_CONTENT_URI
                        : MediaStore.Files.getContentUri("external");
                    labelPrefix = "Downloads";
                }
                String relPath = rootDir + "/" + subfolder + "/";
                String locationLabel = labelPrefix + " · " + rootDir + "/" + subfolder;
                String sessionId = java.util.UUID.randomUUID().toString();

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver cr = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, relPath);
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    Uri uri = cr.insert(collection, values);
                    if (uri == null) {
                        call.reject("Could not create destination file in " + labelPrefix);
                        return;
                    }
                    OutputStream os = cr.openOutputStream(uri, "w");
                    if (os == null) {
                        try { cr.delete(uri, null, null); } catch (Throwable ignored) {}
                        call.reject("Could not open output stream for " + labelPrefix);
                        return;
                    }
                    publicSaveSessions.put(
                        sessionId,
                        new PendingPublicSave(safeTarget, subfolder, fileName, mimeType, os, uri, null, locationLabel)
                    );
                } else {
                    File baseDir = Environment.getExternalStoragePublicDirectory(rootDir);
                    File destDir = new File(baseDir, subfolder);
                    if (!destDir.exists() && !destDir.mkdirs()) {
                        call.reject("Could not create folder " + destDir.getAbsolutePath());
                        return;
                    }
                    File outFile = new File(destDir, fileName);
                    if (outFile.exists()) {
                        int dot = fileName.lastIndexOf('.');
                        String stem = dot > 0 ? fileName.substring(0, dot) : fileName;
                        String ext = dot > 0 ? fileName.substring(dot) : "";
                        outFile = new File(destDir, stem + "_" + System.currentTimeMillis() + ext);
                    }
                    OutputStream os = new FileOutputStream(outFile);
                    publicSaveSessions.put(
                        sessionId,
                        new PendingPublicSave(safeTarget, subfolder, outFile.getName(), mimeType, os, null, outFile, locationLabel)
                    );
                }

                JSObject res = new JSObject();
                res.put("sessionId", sessionId);
                res.put("locationLabel", locationLabel);
                call.resolve(res);
            } catch (Throwable err) {
                call.reject("Save start failed: " + err.getMessage());
            }
        });
    }

    @PluginMethod
    public void appendPublicMediaChunk(PluginCall call) {
        final String sessionId = call.getString("sessionId", "");
        final String base64Chunk = call.getString("base64Chunk", "");
        if (sessionId == null || sessionId.isEmpty()) {
            call.reject("Missing sessionId");
            return;
        }
        final PendingPublicSave sess = publicSaveSessions.get(sessionId);
        if (sess == null) {
            call.reject("Save session expired");
            return;
        }
        SCAN_EXEC.execute(() -> {
            try {
                if (base64Chunk != null && !base64Chunk.isEmpty()) {
                    byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                    sess.out.write(bytes);
                }
                call.resolve();
            } catch (Throwable err) {
                call.reject("Chunk write failed: " + err.getMessage());
            }
        });
    }

    @PluginMethod
    public void finishPublicMediaSave(PluginCall call) {
        final String sessionId = call.getString("sessionId", "");
        final PendingPublicSave sess = publicSaveSessions.remove(sessionId);
        if (sess == null) {
            call.reject("Save session not found");
            return;
        }
        SCAN_EXEC.execute(() -> {
            try {
                sess.out.flush();
                sess.out.close();
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("locationLabel", sess.locationLabel);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && sess.mediaUri != null) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    getContext().getContentResolver().update(sess.mediaUri, done, null, null);
                    res.put("uri", sess.mediaUri.toString());
                } else if (sess.legacyFile != null) {
                    MediaScannerConnection.scanFile(
                        getContext(),
                        new String[] { sess.legacyFile.getAbsolutePath() },
                        new String[] { sess.mimeType },
                        null
                    );
                    res.put("path", sess.legacyFile.getAbsolutePath());
                }
                call.resolve(res);
            } catch (Throwable err) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && sess.mediaUri != null) {
                    try { getContext().getContentResolver().delete(sess.mediaUri, null, null); } catch (Throwable ignored) {}
                } else if (sess.legacyFile != null && sess.legacyFile.exists()) {
                    try { sess.legacyFile.delete(); } catch (Throwable ignored) {}
                }
                call.reject("Save finish failed: " + err.getMessage());
            }
        });
    }

    @PluginMethod
    public void cancelPublicMediaSave(PluginCall call) {
        final String sessionId = call.getString("sessionId", "");
        final PendingPublicSave sess = publicSaveSessions.remove(sessionId);
        if (sess != null) {
            SCAN_EXEC.execute(() -> {
                try { sess.out.close(); } catch (Throwable ignored) {}
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && sess.mediaUri != null) {
                    try { getContext().getContentResolver().delete(sess.mediaUri, null, null); } catch (Throwable ignored) {}
                } else if (sess.legacyFile != null && sess.legacyFile.exists()) {
                    try { sess.legacyFile.delete(); } catch (Throwable ignored) {}
                }
            });
        }
        call.resolve();
    }
}
`;

  const lockScreenJava = `package ${pkgName};

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Typeface;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextClock;
import android.widget.TextView;
import android.widget.Toast;
import java.io.File;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Lightweight native Lock-Screen Activity shown above the system lock-screen.
 * Uses pure Android Views (zero WebView) so it opens instantaneously even on
 * low-RAM Android 14 Go Edition devices (e.g. Tecno Spark Go 1), and supports
 * animated GIF wallpapers & album art via ImageDecoder + AnimatedImageDrawable.
 */
public class LockScreenActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private ImageView bgImage;
    private View scrimView;
    private TextView titleView;
    private TextView artistView;
    private TextView albumView;
    private TextView remTimeView;
    private TextView durTimeView;
    private SeekBar seekBar;
    private ImageButton queueBtn;
    private ImageButton lyricsBtn;
    private ImageButton rewBtn;
    private ImageButton ffBtn;
    private ImageButton favBtn;
    private ImageButton playBtn;
    private ImageButton rightBtn;
    private Drawable activeAnimDrawable = null;
    private String lastBgKey = "";
    private boolean userSeeking = false;
    private boolean rightIsAddToPlaylist = false;
    private float downY = 0f;
    private float downX = 0f;
    private boolean lyricsDialogOpen = false;

    private boolean optSwipe = true;
    private boolean optQueueLyrics = true;
    private boolean optSeekBtns = true;
    private boolean optAddToPlaylist = true;
    private boolean optKeepOnLock = true;
    private boolean optKeepOnLyrics = false;
    private String optBgMode = "album-art";

    private final Runnable refreshTick = new Runnable() {
        @Override
        public void run() {
            refreshUi();
            handler.postDelayed(this, 600L);
        }
    };

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(false);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        loadPrefs();
        applyKeepScreenOn(optKeepOnLock);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        bgImage = new ImageView(this);
        bgImage.setScaleType(ImageView.ScaleType.CENTER_CROP);
        root.addView(bgImage, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        scrimView = new View(this);
        GradientDrawable scrim = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { 0x88000000, 0x55000000, 0xBB000000, 0xE6000000 }
        );
        scrimView.setBackground(scrim);
        root.addView(scrimView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(20), dp(42), dp(20), dp(24));

        // Top bar: Queue | Clock + Date | Lyrics
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.TOP | Gravity.CENTER_VERTICAL);

        queueBtn = makeIconBtn(R.drawable.ic_media_prev, dp(44));
        queueBtn.setVisibility(optQueueLyrics ? View.VISIBLE : View.INVISIBLE);
        queueBtn.setOnClickListener(v -> showQueueDialog());

        LinearLayout clockCol = new LinearLayout(this);
        clockCol.setOrientation(LinearLayout.VERTICAL);
        clockCol.setGravity(Gravity.CENTER_HORIZONTAL);
        TextClock clock = new TextClock(this);
        clock.setFormat12Hour("h:mm a");
        clock.setFormat24Hour("HH:mm");
        clock.setTextColor(0xF2FFFFFF);
        clock.setTextSize(TypedValue.COMPLEX_UNIT_SP, 38);
        clock.setTypeface(Typeface.create("sans-serif-light", Typeface.NORMAL));
        clockCol.addView(clock, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextClock dateClock = new TextClock(this);
        dateClock.setFormat12Hour("MMM d, EEE");
        dateClock.setFormat24Hour("MMM d, EEE");
        dateClock.setTextColor(0xCCFFFFFF);
        dateClock.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        LinearLayout.LayoutParams dLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dLp.topMargin = dp(6);
        clockCol.addView(dateClock, dLp);

        lyricsBtn = makeIconBtn(R.drawable.ic_media_heart_outline, dp(44));
        lyricsBtn.setVisibility(optQueueLyrics ? View.VISIBLE : View.INVISIBLE);
        lyricsBtn.setOnClickListener(v -> showLyricsDialog());

        topBar.addView(queueBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));
        topBar.addView(clockCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        topBar.addView(lyricsBtn, new LinearLayout.LayoutParams(dp(44), dp(44)));
        content.addView(topBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Flexible spacer
        content.addView(new View(this), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // Title
        titleView = new TextView(this);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 21);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleView.setGravity(Gravity.CENTER_HORIZONTAL);
        titleView.setShadowLayer(8f, 0f, 2f, 0xAA000000);
        content.addView(titleView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Rewind | Artist + Album | Fast-forward
        LinearLayout metaRow = new LinearLayout(this);
        metaRow.setOrientation(LinearLayout.HORIZONTAL);
        metaRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams mLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        mLp.topMargin = dp(8);

        rewBtn = makeTextBtn("<<", 18);
        rewBtn.setVisibility(optSeekBtns ? View.VISIBLE : View.INVISIBLE);
        rewBtn.setOnClickListener(v -> {
            MediaNotificationService svc = MediaNotificationService.getRunningInstance();
            if (svc != null) svc.lockSeekDelta(-10000L);
            refreshUi();
        });

        LinearLayout artistCol = new LinearLayout(this);
        artistCol.setOrientation(LinearLayout.VERTICAL);
        artistCol.setGravity(Gravity.CENTER_HORIZONTAL);
        artistView = new TextView(this);
        artistView.setTextColor(0xDDFFFFFF);
        artistView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        artistView.setSingleLine(true);
        artistView.setEllipsize(TextUtils.TruncateAt.END);
        artistView.setGravity(Gravity.CENTER_HORIZONTAL);
        albumView = new TextView(this);
        albumView.setTextColor(0xAAFFFFFF);
        albumView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        albumView.setSingleLine(true);
        albumView.setEllipsize(TextUtils.TruncateAt.END);
        albumView.setGravity(Gravity.CENTER_HORIZONTAL);
        artistCol.addView(artistView);
        artistCol.addView(albumView);

        ffBtn = makeTextBtn(">>", 18);
        ffBtn.setVisibility(optSeekBtns ? View.VISIBLE : View.INVISIBLE);
        ffBtn.setOnClickListener(v -> {
            MediaNotificationService svc = MediaNotificationService.getRunningInstance();
            if (svc != null) svc.lockSeekDelta(10000L);
            refreshUi();
        });

        metaRow.addView(rewBtn, new LinearLayout.LayoutParams(dp(48), dp(44)));
        metaRow.addView(artistCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        metaRow.addView(ffBtn, new LinearLayout.LayoutParams(dp(48), dp(44)));
        content.addView(metaRow, mLp);

        // SeekBar row
        LinearLayout seekRow = new LinearLayout(this);
        seekRow.setOrientation(LinearLayout.HORIZONTAL);
        seekRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sLp.topMargin = dp(20);

        remTimeView = new TextView(this);
        remTimeView.setTextColor(0xEEFFFFFF);
        remTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        remTimeView.setMinWidth(dp(44));
        remTimeView.setGravity(Gravity.CENTER);

        seekBar = new SeekBar(this);
        seekBar.setMax(1000);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) {
                if (!fromUser) return;
                MediaNotificationService svc = MediaNotificationService.getRunningInstance();
                long dur = svc != null ? svc.getLockDurationMs() : 0L;
                long pos = (long) ((progress / 1000.0) * dur);
                remTimeView.setText("-" + formatMs(Math.max(0L, dur - pos)));
            }
            @Override
            public void onStartTrackingTouch(SeekBar sb) { userSeeking = true; }
            @Override
            public void onStopTrackingTouch(SeekBar sb) {
                userSeeking = false;
                MediaNotificationService svc = MediaNotificationService.getRunningInstance();
                if (svc != null) {
                    long dur = svc.getLockDurationMs();
                    svc.lockSeekTo((long) ((sb.getProgress() / 1000.0) * dur));
                }
                refreshUi();
            }
        });

        durTimeView = new TextView(this);
        durTimeView.setTextColor(0xEEFFFFFF);
        durTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        durTimeView.setMinWidth(dp(44));
        durTimeView.setGravity(Gravity.CENTER);

        seekRow.addView(remTimeView);
        seekRow.addView(seekBar, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        seekRow.addView(durTimeView);
        content.addView(seekRow, sLp);

        // Main transport controls row
        LinearLayout ctrlRow = new LinearLayout(this);
        ctrlRow.setOrientation(LinearLayout.HORIZONTAL);
        ctrlRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cLp.topMargin = dp(22);

        favBtn = makeIconBtn(R.drawable.ic_media_heart_outline, dp(48));
        favBtn.setOnClickListener(v -> {
            MediaNotificationService svc = MediaNotificationService.getRunningInstance();
            if (svc != null) svc.lockToggleFavorite();
            refreshUi();
        });
        ImageButton prevBtn = makeIconBtn(R.drawable.ic_media_prev, dp(52));
        prevBtn.setOnClickListener(v -> {
            MediaNotificationService svc = MediaNotificationService.getRunningInstance();
            if (svc != null) svc.lockPrev();
            refreshUi();
        });
        playBtn = makeIconBtn(R.drawable.ic_media_pause, dp(64));
        playBtn.setOnClickListener(v -> {
            MediaNotificationService svc = MediaNotificationService.getRunningInstance();
            if (svc != null) svc.lockTogglePlayPause();
            refreshUi();
        });
        ImageButton nextBtn = makeIconBtn(R.drawable.ic_media_next, dp(52));
        nextBtn.setOnClickListener(v -> {
            MediaNotificationService svc = MediaNotificationService.getRunningInstance();
            if (svc != null) svc.lockNext();
            refreshUi();
        });
        rightBtn = makeTextBtn("+", 26);
        rightBtn.setOnClickListener(v -> {
            if (rightIsAddToPlaylist) showPlaylistDialog();
            else finish();
        });

        // Swap top icons to crisp text badges for zero missing drawable risk
        queueBtn.setImageDrawable(null);
        TextView qTxt = new TextView(this);
        qTxt.setText("≡");
        qTxt.setTextColor(Color.WHITE);
        qTxt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        qTxt.setGravity(Gravity.CENTER);
        qTxt.setVisibility(optQueueLyrics ? View.VISIBLE : View.INVISIBLE);
        qTxt.setOnClickListener(v -> showQueueDialog());

        lyricsBtn.setImageDrawable(null);
        TextView lTxt = new TextView(this);
        lTxt.setText("▤");
        lTxt.setTextColor(Color.WHITE);
        lTxt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        lTxt.setGravity(Gravity.CENTER);
        lTxt.setVisibility(optQueueLyrics ? View.VISIBLE : View.INVISIBLE);
        lTxt.setOnClickListener(v -> showLyricsDialog());

        topBar.removeAllViews();
        topBar.addView(qTxt, new LinearLayout.LayoutParams(dp(44), dp(44)));
        topBar.addView(clockCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        topBar.addView(lTxt, new LinearLayout.LayoutParams(dp(44), dp(44)));

        ctrlRow.addView(favBtn, new LinearLayout.LayoutParams(0, dp(52), 1f));
        ctrlRow.addView(prevBtn, new LinearLayout.LayoutParams(0, dp(52), 1f));
        ctrlRow.addView(playBtn, new LinearLayout.LayoutParams(0, dp(64), 1f));
        ctrlRow.addView(nextBtn, new LinearLayout.LayoutParams(0, dp(52), 1f));
        ctrlRow.addView(rightBtn, new LinearLayout.LayoutParams(0, dp(52), 1f));
        content.addView(ctrlRow, cLp);

        // Footer: Unlock/Close button | #NEXUS #1
        LinearLayout footer = new LinearLayout(this);
        footer.setOrientation(LinearLayout.HORIZONTAL);
        footer.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams fLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        fLp.topMargin = dp(26);

        TextView unlockBtn = new TextView(this);
        unlockBtn.setText("🔒");
        unlockBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        unlockBtn.setGravity(Gravity.CENTER);
        unlockBtn.setOnClickListener(v -> finish());

        TextView brandTxt = new TextView(this);
        brandTxt.setText("▶ #NEXUS #1");
        brandTxt.setTextColor(0xBBFFFFFF);
        brandTxt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        brandTxt.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);

        footer.addView(unlockBtn, new LinearLayout.LayoutParams(dp(48), dp(44)));
        footer.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        footer.addView(brandTxt, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44)));
        content.addView(footer, fLp);

        root.addView(content, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Swipe up (next song) / swipe down (previous song)
        root.setOnTouchListener((v, ev) -> {
            if (!optSwipe) return false;
            if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) {
                downY = ev.getY();
                downX = ev.getX();
                return false;
            }
            if (ev.getActionMasked() == MotionEvent.ACTION_UP) {
                float dy = ev.getY() - downY;
                float dx = Math.abs(ev.getX() - downX);
                if (Math.abs(dy) > dp(90) && Math.abs(dy) > dx * 1.4f) {
                    MediaNotificationService svc = MediaNotificationService.getRunningInstance();
                    if (svc != null) {
                        if (dy < 0) svc.lockNext();
                        else svc.lockPrev();
                        refreshUi();
                    }
                    return true;
                }
            }
            return false;
        });

        setContentView(root);
        refreshUi();
    }

    private ImageButton makeIconBtn(int resId, int sizePx) {
        ImageButton b = new ImageButton(this);
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setImageResource(resId);
        b.setColorFilter(Color.WHITE);
        b.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        b.setPadding(dp(8), dp(8), dp(8), dp(8));
        b.setMinimumWidth(sizePx);
        b.setMinimumHeight(sizePx);
        return b;
    }

    private ImageButton makeTextBtn(String label, int spSize) {
        Bitmap bmp = Bitmap.createBitmap(dp(48), dp(44), Bitmap.Config.ARGB_8888);
        android.graphics.Canvas c = new android.graphics.Canvas(bmp);
        android.graphics.Paint p = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        p.setColor(Color.WHITE);
        p.setTextSize(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, spSize, getResources().getDisplayMetrics()));
        p.setTypeface(Typeface.DEFAULT_BOLD);
        p.setTextAlign(android.graphics.Paint.Align.CENTER);
        float y = (c.getHeight() / 2f) - ((p.descent() + p.ascent()) / 2f);
        c.drawText(label, c.getWidth() / 2f, y, p);
        ImageButton b = new ImageButton(this);
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setImageBitmap(bmp);
        b.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        return b;
    }

    private void loadPrefs() {
        SharedPreferences prefs = getSharedPreferences(MediaNotificationService.LOCK_PREFS_NAME, Context.MODE_PRIVATE);
        optBgMode = prefs.getString("backgroundMode", "album-art");
        optSwipe = prefs.getBoolean("swipeTrackChange", true);
        optQueueLyrics = prefs.getBoolean("showQueueAndLyrics", true);
        optSeekBtns = prefs.getBoolean("showSeekButtons", true);
        optAddToPlaylist = prefs.getBoolean("showAddToPlaylistWhenPlaying", true);
        optKeepOnLock = prefs.getBoolean("keepScreenOnLockScreen", true);
        optKeepOnLyrics = prefs.getBoolean("keepScreenOnLyrics", false);
    }

    private void applyKeepScreenOn(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void stopActiveAnim() {
        if (activeAnimDrawable != null && Build.VERSION.SDK_INT >= 28 && activeAnimDrawable instanceof AnimatedImageDrawable) {
            try { ((AnimatedImageDrawable) activeAnimDrawable).stop(); } catch (Throwable ignored) {}
        }
        activeAnimDrawable = null;
    }

    private void setBackgroundFromBytesOrBitmap(byte[] rawBytes, Bitmap fallbackBmp) {
        stopActiveAnim();
        if (rawBytes != null && rawBytes.length > 0 && Build.VERSION.SDK_INT >= 28) {
            try {
                ImageDecoder.Source src = ImageDecoder.createSource(java.nio.ByteBuffer.wrap(rawBytes));
                Drawable d = ImageDecoder.decodeDrawable(src);
                bgImage.setImageDrawable(d);
                bgImage.setVisibility(View.VISIBLE);
                if (d instanceof AnimatedImageDrawable) {
                    activeAnimDrawable = d;
                    ((AnimatedImageDrawable) d).start();
                }
                return;
            } catch (Throwable ignored) {}
        }
        if (fallbackBmp != null && !fallbackBmp.isRecycled()) {
            bgImage.setImageBitmap(fallbackBmp);
            bgImage.setVisibility(View.VISIBLE);
        } else {
            bgImage.setVisibility(View.GONE);
        }
    }

    private void updateBackground(MediaNotificationService svc) {
        if ("amoled-black".equals(optBgMode)) {
            if (!"amoled".equals(lastBgKey)) {
                lastBgKey = "amoled";
                stopActiveAnim();
                bgImage.setVisibility(View.GONE);
                scrimView.setBackgroundColor(Color.BLACK);
            }
            return;
        }
        if ("wallpaper".equals(optBgMode)) {
            File wp = new File(getFilesDir(), "nexus_lock_wallpaper.dat");
            if (wp.exists()) {
                String key = "wp:" + wp.length() + ":" + wp.lastModified();
                if (!key.equals(lastBgKey)) {
                    lastBgKey = key;
                    stopActiveAnim();
                    if (Build.VERSION.SDK_INT >= 28) {
                        try {
                            ImageDecoder.Source src = ImageDecoder.createSource(wp);
                            Drawable d = ImageDecoder.decodeDrawable(src);
                            bgImage.setImageDrawable(d);
                            bgImage.setVisibility(View.VISIBLE);
                            if (d instanceof AnimatedImageDrawable) {
                                activeAnimDrawable = d;
                                ((AnimatedImageDrawable) d).start();
                            }
                            return;
                        } catch (Throwable ignored) {}
                    }
                    Bitmap bm = BitmapFactory.decodeFile(wp.getAbsolutePath());
                    setBackgroundFromBytesOrBitmap(null, bm);
                }
                return;
            }
        }
        String tid = svc != null ? svc.getLockTrackId() : "";
        byte[] raw = svc != null ? svc.getLockRawArtBytes() : null;
        String key = "art:" + tid + ":" + (raw != null ? raw.length : 0);
        if (!key.equals(lastBgKey)) {
            lastBgKey = key;
            setBackgroundFromBytesOrBitmap(raw, svc != null ? svc.getLockArtBitmap() : null);
        }
    }

    private void refreshUi() {
        MediaNotificationService svc = MediaNotificationService.getRunningInstance();
        String title = svc != null ? svc.getLockTitle() : "NEXUS #1";
        String artist = svc != null ? svc.getLockArtist() : "<unknown>";
        String album = svc != null ? svc.getLockAlbum() : "NEXUS #1";
        boolean playing = svc != null && svc.isLockPlaying();
        boolean fav = svc != null && svc.isLockFavorite();
        long dur = svc != null ? svc.getLockDurationMs() : 0L;
        long pos = svc != null ? svc.getLockPositionMs() : 0L;

        titleView.setText(title);
        artistView.setText(artist);
        albumView.setText(album);
        favBtn.setImageResource(fav ? R.drawable.ic_media_heart_filled : R.drawable.ic_media_heart_outline);
        favBtn.setColorFilter(fav ? 0xFFF43F5E : Color.WHITE);
        playBtn.setImageResource(playing ? R.drawable.ic_media_pause : R.drawable.ic_media_play);

        if (!userSeeking) {
            int p = dur > 0L ? (int) Math.min(1000L, Math.max(0L, (pos * 1000L) / dur)) : 0;
            seekBar.setProgress(p);
            remTimeView.setText("-" + formatMs(Math.max(0L, dur - pos)));
            durTimeView.setText(formatMs(dur));
        }

        boolean showAdd = playing && optAddToPlaylist;
        if (showAdd != rightIsAddToPlaylist) {
            rightIsAddToPlaylist = showAdd;
            ImageButton nb = makeTextBtn(showAdd ? "+" : "×", showAdd ? 26 : 24);
            rightBtn.setImageDrawable(nb.getDrawable());
        }
        updateBackground(svc);
    }

    private void showQueueDialog() {
        MediaNotificationService svc = MediaNotificationService.getRunningInstance();
        if (svc == null) return;
        List<String> labels = new java.util.ArrayList<>();
        try {
            Method m = svc.getClass().getMethod("getLockQueueSnapshot");
            List<?> q = (List<?>) m.invoke(svc);
            if (q != null) {
                for (Object item : q) {
                    java.lang.reflect.Field tf = item.getClass().getDeclaredField("title");
                    tf.setAccessible(true);
                    Object tv = tf.get(item);
                    labels.add(tv != null ? String.valueOf(tv) : "Song");
                }
            }
        } catch (Throwable ignored) {}
        if (labels.isEmpty()) {
            Toast.makeText(this, "Queue is empty", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] arr = labels.toArray(new String[0]);
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Currently playing queue")
            .setSingleChoiceItems(arr, svc.getLockQueueIndex(), (d, which) -> {
                svc.lockPlayQueueIndex(which);
                d.dismiss();
                refreshUi();
            })
            .setNegativeButton("Close", null)
            .show();
    }

    private void showLyricsDialog() {
        MediaNotificationService svc = MediaNotificationService.getRunningInstance();
        String lyr = svc != null ? svc.getLockLyrics() : "";
        if (lyr == null || lyr.trim().isEmpty()) lyr = "No lyrics saved for this song yet.";
        ScrollView sv = new ScrollView(this);
        TextView tv = new TextView(this);
        tv.setText(lyr);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        tv.setLineSpacing(dp(6), 1f);
        tv.setPadding(dp(20), dp(14), dp(20), dp(20));
        sv.addView(tv);
        lyricsDialogOpen = true;
        if (optKeepOnLyrics) applyKeepScreenOn(true);
        AlertDialog dlg = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle(svc != null ? svc.getLockTitle() : "Lyrics")
            .setView(sv)
            .setPositiveButton("Close", null)
            .create();
        dlg.setOnDismissListener(d -> {
            lyricsDialogOpen = false;
            applyKeepScreenOn(optKeepOnLock);
        });
        dlg.show();
    }

    private void showPlaylistDialog() {
        MediaNotificationService svc = MediaNotificationService.getRunningInstance();
        if (svc == null || svc.getLockTrackId() == null || svc.getLockTrackId().isEmpty()) return;
        SharedPreferences prefs = getSharedPreferences(MediaNotificationService.LOCK_PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString("synced_playlists", "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            if (arr.length() == 0) {
                Toast.makeText(this, "No playlists yet — create one in the app", Toast.LENGTH_SHORT).show();
                return;
            }
            String[] names = new String[arr.length()];
            String[] ids = new String[arr.length()];
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                names[i] = o != null ? o.optString("name", "Playlist") : "Playlist";
                ids[i] = o != null ? o.optString("id", "") : "";
            }
            new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Add to playlist")
                .setItems(names, (d, which) -> {
                    MediaNotificationService.enqueuePendingPlaylistAdd(this, ids[which], svc.getLockTrackId());
                    Toast.makeText(this, "Added to \\"" + names[which] + "\\"", Toast.LENGTH_SHORT).show();
                })
                .setNegativeButton("Cancel", null)
                .show();
        } catch (Throwable ignored) {}
    }

    private String formatMs(long ms) {
        long sec = Math.max(0L, ms / 1000L);
        return String.format(Locale.US, "%d:%02d", sec / 60L, sec % 60L);
    }

    @Override
    protected void onResume() {
        super.onResume();
        loadPrefs();
        applyKeepScreenOn(optKeepOnLock || (lyricsDialogOpen && optKeepOnLyrics));
        handler.removeCallbacks(refreshTick);
        handler.post(refreshTick);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(refreshTick);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(refreshTick);
        stopActiveAnim();
        super.onDestroy();
    }
}
`;

  const textToSpeechJava = `package ${pkgName};

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

@CapacitorPlugin(name = "TextToSpeech")
public class TextToSpeechPlugin extends Plugin {
    private static final long INIT_TIMEOUT_MS = 8000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object initLock = new Object();
    private final List<InitWaiter> waiters = new ArrayList<>();
    private final Map<String, PluginCall> pendingCalls = new ConcurrentHashMap<>();
    private final AtomicInteger utteranceSeq = new AtomicInteger(1);

    private volatile TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile boolean initInProgress = false;
    private final List<Voice> cachedVoices = Collections.synchronizedList(new ArrayList<>());

    private interface InitWaiter {
        void onReady(TextToSpeech engine);
        void onFailure(String message);
    }

    private void ensureTtsReady(InitWaiter waiter) {
        synchronized (initLock) {
            if (ttsReady && tts != null) {
                waiter.onReady(tts);
                return;
            }
            waiters.add(waiter);
            if (initInProgress) {
                return;
            }
            initInProgress = true;
        }

        mainHandler.post(() -> {
            final Context appCtx = getContext() != null ? getContext().getApplicationContext() : null;
            if (appCtx == null) {
                failInit("Android context unavailable for Text-to-Speech.");
                return;
            }

            final Runnable timeoutTask = () -> {
                boolean timedOut;
                synchronized (initLock) {
                    timedOut = initInProgress && !ttsReady;
                }
                if (timedOut) {
                    failInit("Android Speech engine timed out starting up. Check Google Speech Services or tap Install Android HD Voices.");
                }
            };
            mainHandler.postDelayed(timeoutTask, INIT_TIMEOUT_MS);

            try {
                final TextToSpeech[] holder = new TextToSpeech[1];
                holder[0] = new TextToSpeech(appCtx, status -> {
                    mainHandler.removeCallbacks(timeoutTask);
                    if (status == TextToSpeech.SUCCESS && holder[0] != null) {
                        configureEngine(holder[0]);
                        List<InitWaiter> toNotify;
                        synchronized (initLock) {
                            tts = holder[0];
                            ttsReady = true;
                            initInProgress = false;
                            toNotify = new ArrayList<>(waiters);
                            waiters.clear();
                        }
                        refreshVoiceCache(holder[0]);
                        for (InitWaiter w : toNotify) {
                            try {
                                w.onReady(holder[0]);
                            } catch (Throwable ignored) {}
                        }
                    } else {
                        try {
                            if (holder[0] != null) holder[0].shutdown();
                        } catch (Throwable ignored) {}
                        failInit("Android Speech engine could not initialize (status " + status + "). Install or enable Speech Services by Google.");
                    }
                });
            } catch (Throwable err) {
                mainHandler.removeCallbacks(timeoutTask);
                failInit("Android Speech engine error: " + (err.getMessage() != null ? err.getMessage() : err.toString()));
            }
        });
    }

    private void failInit(String message) {
        List<InitWaiter> toNotify;
        synchronized (initLock) {
            ttsReady = false;
            initInProgress = false;
            toNotify = new ArrayList<>(waiters);
            waiters.clear();
        }
        for (InitWaiter w : toNotify) {
            try {
                w.onFailure(message);
            } catch (Throwable ignored) {}
        }
    }

    private void configureEngine(TextToSpeech engine) {
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            engine.setAudioAttributes(attrs);
        } catch (Throwable ignored) {}

        try {
            engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String utteranceId) {}

                @Override
                public void onDone(String utteranceId) {
                    PluginCall call = utteranceId != null ? pendingCalls.remove(utteranceId) : null;
                    if (call != null) {
                        call.resolve();
                    }
                }

                @Override
                public void onStop(String utteranceId, boolean interrupted) {
                    PluginCall call = utteranceId != null ? pendingCalls.remove(utteranceId) : null;
                    if (call != null) {
                        call.resolve();
                    }
                }

                @Override
                @Deprecated
                public void onError(String utteranceId) {
                    PluginCall call = utteranceId != null ? pendingCalls.remove(utteranceId) : null;
                    if (call != null) {
                        call.reject("Speech synthesis failed for this page.");
                    }
                }

                @Override
                public void onError(String utteranceId, int errorCode) {
                    PluginCall call = utteranceId != null ? pendingCalls.remove(utteranceId) : null;
                    if (call != null) {
                        call.reject("Speech synthesis error (code " + errorCode + ").");
                    }
                }
            });
        } catch (Throwable ignored) {}
    }

    private List<Voice> refreshVoiceCache(TextToSpeech engine) {
        List<Voice> list = new ArrayList<>();
        try {
            Set<Voice> raw = engine.getVoices();
            if (raw != null) {
                for (Voice v : raw) {
                    if (v != null) {
                        list.add(v);
                    }
                }
            }
        } catch (Throwable ignored) {}

        Collections.sort(list, new Comparator<Voice>() {
            @Override
            public int compare(Voice a, Voice b) {
                boolean aLocal = !a.isNetworkConnectionRequired();
                boolean bLocal = !b.isNetworkConnectionRequired();
                if (aLocal != bLocal) return aLocal ? -1 : 1;
                int aq = a.getQuality();
                int bq = b.getQuality();
                if (aq != bq) return Integer.compare(bq, aq);
                String al = a.getLocale() != null ? a.getLocale().toLanguageTag() : "";
                String bl = b.getLocale() != null ? b.getLocale().toLanguageTag() : "";
                int lc = al.compareToIgnoreCase(bl);
                if (lc != 0) return lc;
                String an = a.getName() != null ? a.getName() : "";
                String bn = b.getName() != null ? b.getName() : "";
                return an.compareToIgnoreCase(bn);
            }
        });

        synchronized (cachedVoices) {
            cachedVoices.clear();
            cachedVoices.addAll(list);
        }
        return list;
    }

    private void resolveAllPending() {
        List<PluginCall> calls = new ArrayList<>(pendingCalls.values());
        pendingCalls.clear();
        for (PluginCall c : calls) {
            try {
                c.resolve();
            } catch (Throwable ignored) {}
        }
    }

    private Locale parseLocale(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return Locale.getDefault();
        }
        String normalized = raw.trim().replace('_', '-');
        try {
            Locale loc = Locale.forLanguageTag(normalized);
            if (loc != null && loc.getLanguage() != null && !loc.getLanguage().isEmpty()) {
                return loc;
            }
        } catch (Throwable ignored) {}
        return Locale.US;
    }

    @PluginMethod
    public void speak(PluginCall call) {
        final String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }
        final String lang = call.getString("lang", "en-US");
        final float rate = Math.max(0.1f, Math.min(4.0f, call.getFloat("rate", 1.0f)));
        final float pitch = Math.max(0.1f, Math.min(4.0f, call.getFloat("pitch", 1.0f)));
        final float volume = Math.max(0.0f, Math.min(1.0f, call.getFloat("volume", 1.0f)));
        final int queueStrategy = call.getInt("queueStrategy", TextToSpeech.QUEUE_FLUSH);

        Integer parsedVoiceIndex = null;
        String parsedVoiceName = null;
        try {
            if (call.getData() != null && call.getData().has("voice") && !call.getData().isNull("voice")) {
                Object rawVoice = call.getData().opt("voice");
                if (rawVoice instanceof Number) {
                    parsedVoiceIndex = ((Number) rawVoice).intValue();
                } else if (rawVoice instanceof String) {
                    parsedVoiceName = (String) rawVoice;
                }
            }
        } catch (Throwable ignored) {}

        final Integer voiceIndex = parsedVoiceIndex;
        final String voiceName = parsedVoiceName;

        ensureTtsReady(new InitWaiter() {
            @Override
            public void onReady(TextToSpeech engine) {
                mainHandler.post(() -> {
                    try {
                        engine.setSpeechRate(rate);
                        engine.setPitch(pitch);

                        boolean voiceApplied = false;
                        List<Voice> voices;
                        synchronized (cachedVoices) {
                            voices = new ArrayList<>(cachedVoices);
                        }
                        if (voices.isEmpty()) {
                            voices = refreshVoiceCache(engine);
                        }

                        if (voiceIndex != null && voiceIndex >= 0 && voiceIndex < voices.size()) {
                            try {
                                int res = engine.setVoice(voices.get(voiceIndex));
                                voiceApplied = (res == TextToSpeech.SUCCESS);
                            } catch (Throwable ignored) {}
                        } else if (voiceName != null && !voiceName.isEmpty()) {
                            for (Voice v : voices) {
                                if (voiceName.equals(v.getName())) {
                                    try {
                                        int res = engine.setVoice(v);
                                        voiceApplied = (res == TextToSpeech.SUCCESS);
                                    } catch (Throwable ignored) {}
                                    break;
                                }
                            }
                        }

                        if (!voiceApplied) {
                            Locale targetLocale = parseLocale(lang);
                            int langRes = engine.setLanguage(targetLocale);
                            if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                                engine.setLanguage(Locale.getDefault());
                            }
                        }

                        if (queueStrategy == TextToSpeech.QUEUE_FLUSH) {
                            resolveAllPending();
                        }

                        String utteranceId = "nexus-tts-" + utteranceSeq.getAndIncrement();
                        pendingCalls.put(utteranceId, call);

                        Bundle params = new Bundle();
                        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume);
                        params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, utteranceId);

                        int maxLen = TextToSpeech.getMaxSpeechInputLength();
                        String speakText = text.length() > maxLen && maxLen > 100
                            ? text.substring(0, maxLen)
                            : text;

                        int result = engine.speak(speakText, queueStrategy, params, utteranceId);
                        if (result == TextToSpeech.ERROR) {
                            pendingCalls.remove(utteranceId);
                            call.reject("Android Speech engine could not speak this text.");
                        }
                    } catch (Throwable err) {
                        call.reject("Speech playback failed: " + (err.getMessage() != null ? err.getMessage() : err.toString()));
                    }
                });
            }

            @Override
            public void onFailure(String message) {
                call.reject(message);
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        resolveAllPending();
        final TextToSpeech engine = tts;
        if (engine != null) {
            mainHandler.post(() -> {
                try {
                    engine.stop();
                } catch (Throwable ignored) {}
                call.resolve();
            });
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void getSupportedLanguages(PluginCall call) {
        ensureTtsReady(new InitWaiter() {
            @Override
            public void onReady(TextToSpeech engine) {
                JSArray arr = new JSArray();
                Set<String> seen = new LinkedHashSet<>();
                try {
                    Set<Locale> locales = engine.getAvailableLanguages();
                    if (locales != null) {
                        List<String> tags = new ArrayList<>();
                        for (Locale loc : locales) {
                            if (loc != null) {
                                String tag = loc.toLanguageTag();
                                if (tag != null && !tag.isEmpty() && !"und".equals(tag)) {
                                    tags.add(tag);
                                }
                            }
                        }
                        Collections.sort(tags, String::compareToIgnoreCase);
                        seen.addAll(tags);
                    }
                } catch (Throwable ignored) {}
                if (seen.isEmpty()) {
                    seen.add(Locale.getDefault().toLanguageTag());
                }
                for (String tag : seen) {
                    arr.put(tag);
                }
                JSObject ret = new JSObject();
                ret.put("languages", arr);
                call.resolve(ret);
            }

            @Override
            public void onFailure(String message) {
                call.reject(message);
            }
        });
    }

    @PluginMethod
    public void getSupportedVoices(PluginCall call) {
        ensureTtsReady(new InitWaiter() {
            @Override
            public void onReady(TextToSpeech engine) {
                List<Voice> voices = refreshVoiceCache(engine);
                Voice defaultVoice = null;
                try {
                    defaultVoice = engine.getDefaultVoice();
                } catch (Throwable ignored) {}
                String defaultName = defaultVoice != null ? defaultVoice.getName() : "";

                JSArray arr = new JSArray();
                for (Voice v : voices) {
                    JSObject item = new JSObject();
                    String name = v.getName() != null ? v.getName() : "Android Voice";
                    String langTag = v.getLocale() != null ? v.getLocale().toLanguageTag() : Locale.getDefault().toLanguageTag();
                    item.put("voiceURI", name);
                    item.put("name", name);
                    item.put("lang", langTag);
                    item.put("localService", !v.isNetworkConnectionRequired());
                    item.put("default", !defaultName.isEmpty() && defaultName.equals(name));
                    arr.put(item);
                }
                JSObject ret = new JSObject();
                ret.put("voices", arr);
                call.resolve(ret);
            }

            @Override
            public void onFailure(String message) {
                call.reject(message);
            }
        });
    }

    @PluginMethod
    public void isLanguageSupported(PluginCall call) {
        final String lang = call.getString("lang", "en-US");
        ensureTtsReady(new InitWaiter() {
            @Override
            public void onReady(TextToSpeech engine) {
                boolean supported = false;
                try {
                    int res = engine.isLanguageAvailable(parseLocale(lang));
                    supported = res >= TextToSpeech.LANG_AVAILABLE;
                } catch (Throwable ignored) {}
                JSObject ret = new JSObject();
                ret.put("supported", supported);
                call.resolve(ret);
            }

            @Override
            public void onFailure(String message) {
                JSObject ret = new JSObject();
                ret.put("supported", false);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void openInstall(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Android context unavailable.");
            return;
        }
        Intent[] candidates = new Intent[] {
            new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA),
            new Intent("com.android.settings.TTS_SETTINGS"),
            new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS),
        };
        for (Intent intent : candidates) {
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(intent);
                    call.resolve();
                    return;
                }
            } catch (Throwable ignored) {}
        }
        call.reject("Could not open Android Text-to-Speech settings on this device.");
    }

    @Override
    protected void handleOnDestroy() {
        resolveAllPending();
        final TextToSpeech engine = tts;
        tts = null;
        ttsReady = false;
        if (engine != null) {
            try {
                engine.stop();
            } catch (Throwable ignored) {}
            try {
                engine.shutdown();
            } catch (Throwable ignored) {}
        }
        super.handleOnDestroy();
    }
}
`;

  fs.writeFileSync(path.join(javaPkgDir, 'MediaNotificationService.java'), serviceJava, 'utf8');
  fs.writeFileSync(path.join(javaPkgDir, 'MediaNotificationPlugin.java'), pluginJava, 'utf8');
  fs.writeFileSync(path.join(javaPkgDir, 'InternalStoragePlugin.java'), internalStorageJava, 'utf8');
  fs.writeFileSync(path.join(javaPkgDir, 'LockScreenActivity.java'), lockScreenJava, 'utf8');
  fs.writeFileSync(path.join(javaPkgDir, 'TextToSpeechPlugin.java'), textToSpeechJava, 'utf8');

  let updatedMain = mainSrc;
  if (!updatedMain.includes('import android.app.ActivityManager;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.app.ActivityManager;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.content.Context;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.content.Context;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.os.Build;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.os.Build;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.webkit.JavascriptInterface;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.webkit.JavascriptInterface;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.webkit.WebSettings;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.webkit.WebSettings;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.content.Intent;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.content.Intent;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.graphics.Color;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.graphics.Color;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.view.View;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.view.View;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.view.WindowManager;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.view.WindowManager;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.activity.OnBackPressedCallback;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.activity.OnBackPressedCallback;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.core.graphics.Insets;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.core.graphics.Insets;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.core.view.ViewCompat;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.core.view.ViewCompat;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.core.view.WindowInsetsCompat;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.core.view.WindowInsetsCompat;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('registerPlugin(InternalStoragePlugin.class)')) {
    updatedMain = updatedMain.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(InternalStoragePlugin.class);\n        super.onCreate(savedInstanceState);',
    );
  }
  if (!updatedMain.includes('registerPlugin(MediaNotificationPlugin.class)')) {
    updatedMain = updatedMain.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(MediaNotificationPlugin.class);\n        super.onCreate(savedInstanceState);',
    );
  }
  if (!updatedMain.includes('registerPlugin(TextToSpeechPlugin.class)')) {
    updatedMain = updatedMain.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(TextToSpeechPlugin.class);\n        super.onCreate(savedInstanceState);',
    );
  }
  if (!updatedMain.includes('__NEXUS_BACK_HANDLER__')) {
    const backHook = [
      'super.onCreate(savedInstanceState);',
      '        try {',
      '            View rootContent = findViewById(android.R.id.content);',
      '            if (rootContent != null) {',
      '                rootContent.setBackgroundColor(Color.parseColor("#09090b"));',
      '                ViewCompat.setOnApplyWindowInsetsListener(rootContent, (v, windowInsets) -> {',
      '                    Insets insets = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());',
      '                    v.setPadding(insets.left, insets.top, insets.right, insets.bottom);',
      '                    return WindowInsetsCompat.CONSUMED;',
      '                });',
      '                ViewCompat.requestApplyInsets(rootContent);',
      '            }',
      '        } catch (Throwable ignored) {}',
      '        InternalStoragePlugin.queueIncomingIntent(getIntent());',
      '        try {',
      '            if (bridge != null && bridge.getWebView() != null) {',
      '                WebSettings ws = bridge.getWebView().getSettings();',
      '                ws.setDomStorageEnabled(true);',
      '                ws.setDatabaseEnabled(true);',
      '                ws.setAllowFileAccess(true);',
      '                ws.setMediaPlaybackRequiresUserGesture(false);',
      '                ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);',
      '                ws.setTextZoom(100);',
      '                ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);',
      '                final boolean lowRam = am != null && am.isLowRamDevice();',
      '                bridge.getWebView().addJavascriptInterface(new Object() {',
      '                    @JavascriptInterface',
      '                    public boolean isLowRamDevice() { return lowRam; }',
      '                    @JavascriptInterface',
      '                    public int getSdkInt() { return Build.VERSION.SDK_INT; }',
      '                    @JavascriptInterface',
      '                    public String getManufacturer() { return Build.MANUFACTURER != null ? Build.MANUFACTURER : ""; }',
      '                    @JavascriptInterface',
      '                    public String getModel() { return Build.MODEL != null ? Build.MODEL : ""; }',
      '                }, "NexusDevice");',
      '            }',
      '        } catch (Throwable ignored) {}',
      '        try { getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); } catch (Throwable ignored) {}',
      '        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {',
      '            @Override',
      '            public void handleOnBackPressed() {',
      '                if (bridge != null && bridge.getWebView() != null) {',
      '                    bridge.getWebView().evaluateJavascript("(function(){try{return window.__NEXUS_BACK_HANDLER__&&window.__NEXUS_BACK_HANDLER__()?\'1\':\'0\'}catch(e){return \'0\'}})()", value -> {',
      '                        if (!"\\"1\\"".equals(value) && !"1".equals(value)) {',
      '                            runOnUiThread(() -> moveTaskToBack(true));',
      '                        }',
      '                    });',
      '                    return;',
      '                }',
      '                moveTaskToBack(true);',
      '            }',
      '        });',
    ].join('\n');
    updatedMain = updatedMain.replace('super.onCreate(savedInstanceState);', backHook);
  }
  if (!updatedMain.includes('MediaNotificationPlugin.noteUserInteraction()')) {
    const lifeHooks = [
      '    @Override',
      '    protected void onNewIntent(Intent intent) {',
      '        super.onNewIntent(intent);',
      '        setIntent(intent);',
      '        InternalStoragePlugin.queueIncomingIntent(intent);',
      '        try {',
      '            if (bridge != null && bridge.getWebView() != null) {',
      '                bridge.getWebView().evaluateJavascript("try{window.dispatchEvent(new CustomEvent(\'nexus-external-file\'))}catch(e){}", null);',
      '            }',
      '        } catch (Throwable ignored) {}',
      '    }',
      '',
      '    @Override',
      '    public void onResume() {',
      '        super.onResume();',
      '        try {',
      '            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);',
      '            if (bridge != null && bridge.getWebView() != null) {',
      '                bridge.getWebView().setKeepScreenOn(false);',
      '                ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);',
      '                if (am != null && am.isLowRamDevice()) {',
      '                    bridge.getWebView().evaluateJavascript("try{document.documentElement.setAttribute(\'data-nx-lowram\',\'true\')}catch(e){}", null);',
      '                }',
      '            }',
      '        } catch (Throwable ignored) {}',
      '    }',
      '',
      '    @Override',
      '    public void onTrimMemory(int level) {',
      '        super.onTrimMemory(level);',
      '        if (level >= TRIM_MEMORY_RUNNING_LOW) {',
      '            try {',
      '                if (bridge != null && bridge.getWebView() != null) {',
      '                    bridge.getWebView().clearCache(false);',
      '                }',
      '            } catch (Throwable ignored) {}',
      '        }',
      '    }',
      '',
      '    @Override',
      '    public void onUserInteraction() {',
      '        super.onUserInteraction();',
      '        MediaNotificationPlugin.noteUserInteraction();',
      '    }',
      '}',
    ].join('\n');
    const lastBrace = updatedMain.lastIndexOf('}');
    if (lastBrace !== -1) {
      updatedMain = updatedMain.slice(0, lastBrace) + lifeHooks + updatedMain.slice(lastBrace + 1);
    }
  }
  if (updatedMain !== mainSrc) {
    fs.writeFileSync(mainActivityFile, updatedMain, 'utf8');
  }

  console.log(`Injected InternalStoragePlugin, MediaNotificationPlugin, TextToSpeechPlugin & MediaNotificationService in ${pkgName}.`);
}

function patchGradle() {
  if (!fs.existsSync(buildGradlePath)) return;

  const srcKeystore = path.join(__dirname, 'nexus-debug.p12');
  const destKeystore = path.join(androidDir, 'app/nexus-debug.p12');
  if (fs.existsSync(srcKeystore)) {
    fs.copyFileSync(srcKeystore, destKeystore);
  }

  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle
    .replace(/versionCode\s+\d+/, 'versionCode 13')
    .replace(/versionName\s+"[^"]+"/, 'versionName "1.0.13"');

  if (fs.existsSync(destKeystore) && !gradle.includes('nexus-debug.p12')) {
    const signingBlock = `
    signingConfigs {
        debug {
            storeFile file('nexus-debug.p12')
            storeType 'PKCS12'
            storePassword 'nexusdebug'
            keyAlias 'nexusdebug'
            keyPassword 'nexusdebug'
        }
    }
    buildTypes {`;
    gradle = gradle.replace(/\n\s*buildTypes\s*\{/, signingBlock);
    gradle = gradle.replace(
      /(buildTypes\s*\{\s*[\s\S]*?release\s*\{)/,
      'buildTypes {\n        debug {\n            signingConfig signingConfigs.debug\n        }\n        release {',
    );
  }

  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log('Configured versionCode 13 (v1.0.13), universal ABI compatibility, and deterministic debug keystore for in-place APK updates.');
}

function patchFilePaths() {
  const xmlDir = path.join(appResDir, 'xml');
  fs.mkdirSync(xmlDir, { recursive: true });
  const fpPath = path.join(xmlDir, 'file_paths.xml');
  const desired = `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <files-path name="nexus_files" path="." />
    <external-files-path name="nexus_ext_files" path="." />
    <external-cache-path name="nexus_ext_cache" path="." />
    <root-path name="nexus_root" path="." />
</paths>
`;
  fs.writeFileSync(fpPath, desired, 'utf8');
  console.log('Configured res/xml/file_paths.xml for native FileProvider sharing.');
}

function main() {
  if (!fs.existsSync(androidDir)) {
    throw new Error('android/ directory does not exist yet. Run npx cap add android first.');
  }
  patchManifest();
  patchDrawables();
  patchFilePaths();
  patchIconsAndTheme();
  patchNativeMediaPlugin();
  patchGradle();
}

main();
