// Portal SDK wrapper with ad hooks, auto-mute/pause callbacks, and safe local no-ops.
import { configureBridgeStorage, STORAGE_KEYS } from './core/storage';

type AdCallbacks = { adStarted?: () => void; adFinished?: () => void; adError?: (e: unknown) => void };
type SDK = {
  init: () => Promise<void>;
  game: {
    loadingStart(): void; loadingStop(): void;
    gameplayStart(): void; gameplayStop(): void;
    happytime(): void;
    settings?: { muteAudio?: boolean };
    addSettingsChangeListener?: (cb: (s: { muteAudio?: boolean }) => void) => void;
  };
  ad?: { requestAd(type: 'midgame' | 'rewarded', cb?: AdCallbacks): void };
};

type GamePixSDK = {
  events: { on(event: 'pause' | 'resume' | 'authChanged', cb: () => void): unknown };
  lifecycle: { loading(percentage: number): unknown; loaded(): Promise<unknown>; gameStart(): boolean };
  ads: { interstitial(): Promise<{ success: boolean }>; reward(): Promise<{ success: boolean }> };
  happyMoment(type?: string): void;
};

type RookieSDK = {
  init(opts: { game: string; test?: boolean }): Promise<unknown>;
  game: { loaded(): unknown; gameplayStart(): unknown; gameplayStop(): unknown };
  scores: { submit(opts: { score: number }): Promise<unknown> };
};

type PlaygamaBridge = {
  initialize(): Promise<void>;
  setGameLoadingProgress(percent: number): void;
  EVENT_NAME: Record<string, string>;
  platform: {
    language: string;
    isAudioEnabled: boolean;
    sendMessage(message: string, params?: Record<string, unknown>): void;
    on(event: string, cb: (value: boolean) => void): void;
  };
  advertisement: {
    showInterstitial(placement?: string): void;
    showRewarded(placement?: string): void;
    on(event: string, cb: (state: string) => void): void;
  };
  storage: {
    get(keys: string[]): Promise<unknown[]>;
    set(keys: string[], values: unknown[]): Promise<unknown>;
  };
};

type WavedashSDK = {
  init(): void;
  updateLoadProgressZeroToOne(progress: number): void;
};

declare global {
  interface Window {
    CrazyGames?: { SDK: SDK };
    GamePix?: GamePixSDK;
    rg?: RookieSDK;
    bridge?: PlaygamaBridge;
    Wavedash?: WavedashSDK;
  }
}

type PlatformName = 'generic' | 'crazygames' | 'wavedash' | 'gamepix' | 'playgama' | 'rookiegamers' | 'opengame';
const PLATFORM = (import.meta.env.VITE_PLATFORM || 'generic') as PlatformName;

let sdk: SDK | null = null;
let gamepix: GamePixSDK | null = null;
let rookie: RookieSDK | null = null;
let playgama: PlaygamaBridge | null = null;
let wavedash: WavedashSDK | null = null;
let openGame: typeof import('@opengamehq/sdk').og | null = null;
let gameplayActive = false;
let onAdPause: ((paused: boolean) => void) | null = null;
let onMuteSetting: ((muted: boolean) => void) | null = null;
let hostMuted = false;
let hostPaused = false;
let interstitialResolver: ((ok: boolean) => void) | null = null;
let rewardedResolver: ((ok: boolean) => void) | null = null;

function loadScript(src: string, timeout: number) {
  return new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    const t = setTimeout(() => reject(new Error('timeout')), timeout);
    s.onload = () => { clearTimeout(t); resolve(); };
    s.onerror = () => { clearTimeout(t); reject(new Error('load failed')); };
    document.head.appendChild(s);
  });
}

const call = (fn: (s: SDK) => void) => { try { if (sdk) fn(sdk); } catch (e) { console.warn('CrazyGames SDK', e); } };

function setHostPaused(paused: boolean) {
  if (hostPaused === paused) return;
  hostPaused = paused;
  onAdPause?.(paused);
}

function setHostMuted(muted: boolean) {
  hostMuted = muted;
  onMuteSetting?.(muted);
}

async function initCrazyGames() {
  try {
    await loadScript('https://sdk.crazygames.com/crazygames-sdk-v3.js', 3500);
    await window.CrazyGames!.SDK.init();
    sdk = window.CrazyGames!.SDK;
    if (sdk.game.settings?.muteAudio) hostMuted = true;
    sdk.game.addSettingsChangeListener?.((st) => {
      if (typeof st.muteAudio === 'boolean') setHostMuted(st.muteAudio);
    });
  } catch { sdk = null; }
}

function initGamePix() {
  gamepix = window.GamePix ?? null;
  if (!gamepix) return;
  try {
    gamepix.events.on('pause', () => setHostPaused(true));
    gamepix.events.on('resume', () => setHostPaused(false));
  } catch (e) { console.warn('GamePix events', e); }
}

async function initRookieGamers() {
  rookie = window.rg ?? null;
  if (!rookie) return;
  try { await rookie.init({ game: 'iron-wolf' }); } catch (e) { console.warn('RookieGamers init', e); }
}

async function initPlaygama() {
  playgama = window.bridge ?? null;
  if (!playgama) return;
  try {
    await playgama.initialize();
    document.documentElement.dataset.platformLanguage = playgama.platform.language || 'en';
    if (!playgama.platform.isAudioEnabled) hostMuted = true;
    playgama.platform.on(playgama.EVENT_NAME.AUDIO_STATE_CHANGED ?? 'AUDIO_STATE_CHANGED', (enabled) => setHostMuted(!enabled));
    playgama.platform.on(playgama.EVENT_NAME.PAUSE_STATE_CHANGED ?? 'PAUSE_STATE_CHANGED', (paused) => setHostPaused(paused));
    playgama.advertisement.on(playgama.EVENT_NAME.INTERSTITIAL_STATE_CHANGED ?? 'INTERSTITIAL_STATE_CHANGED', (state) => {
      if (!interstitialResolver) return;
      if (state === 'closed') { interstitialResolver(true); interstitialResolver = null; }
      else if (state === 'failed') { interstitialResolver(false); interstitialResolver = null; }
    });
    playgama.advertisement.on(playgama.EVENT_NAME.REWARDED_STATE_CHANGED ?? 'REWARDED_STATE_CHANGED', (state) => {
      if (!rewardedResolver) return;
      if (state === 'rewarded') { rewardedResolver(true); rewardedResolver = null; }
      else if (state === 'closed' || state === 'failed') { rewardedResolver(false); rewardedResolver = null; }
    });
    const saved = await playgama.storage.get(STORAGE_KEYS).catch(() => []);
    if (Array.isArray(saved)) configureBridgeStorage(playgama.storage, STORAGE_KEYS, saved);
  } catch (e) {
    console.warn('Playgama Bridge init', e);
    playgama = null;
  }
}

async function initOpenGame() {
  try {
    const mod = await import('@opengamehq/sdk');
    openGame = mod.og;
    await openGame.init();
    openGame.onPause((paused) => setHostPaused(paused));
    openGame.audio.onHostMute((muted) => setHostMuted(muted));
  } catch (e) {
    console.warn('OpenGame init', e);
    openGame = null;
  }
}

export const crazy = {
  async init() {
    if (PLATFORM === 'crazygames') await initCrazyGames();
    else if (PLATFORM === 'gamepix') initGamePix();
    else if (PLATFORM === 'rookiegamers') await initRookieGamers();
    else if (PLATFORM === 'playgama') await initPlaygama();
    else if (PLATFORM === 'opengame') await initOpenGame();
    else if (PLATFORM === 'wavedash') wavedash = window.Wavedash ?? null;
  },
  setHooks(hooks?: { onAdPause?: (paused: boolean) => void; onMuteSetting?: (muted: boolean) => void }) {
    onAdPause = hooks?.onAdPause ?? null;
    onMuteSetting = hooks?.onMuteSetting ?? null;
    if (hostMuted) onMuteSetting?.(true);
    if (hostPaused) onAdPause?.(true);
  },
  get available() { return !!sdk || !!gamepix || !!rookie || !!playgama || !!wavedash || !!openGame; },
  loadingStart: () => {
    call((s) => s.game.loadingStart());
    try {
      gamepix?.lifecycle.loading(0);
      playgama?.setGameLoadingProgress(0);
      wavedash?.updateLoadProgressZeroToOne(0);
    } catch { /* optional platform progress */ }
  },
  loadingProgress: (fraction: number) => {
    const percent = Math.max(0, Math.min(100, Math.round(fraction * 100)));
    try {
      gamepix?.lifecycle.loading(percent);
      playgama?.setGameLoadingProgress(percent);
      wavedash?.updateLoadProgressZeroToOne(Math.max(0, Math.min(1, fraction)));
    } catch { /* optional platform progress */ }
  },
  loadingStop: () => {
    call((s) => s.game.loadingStop());
    try {
      void gamepix?.lifecycle.loaded();
      playgama?.setGameLoadingProgress(100);
      playgama?.platform.sendMessage('game_ready');
      rookie?.game.loaded();
      wavedash?.updateLoadProgressZeroToOne(1);
      wavedash?.init();
      openGame?.ready();
    } catch { /* optional platform readiness */ }
  },
  gameplayStart: () => {
    if (gameplayActive) return;
    gameplayActive = true;
    call((s) => s.game.gameplayStart());
    try {
      gamepix?.lifecycle.gameStart();
      rookie?.game.gameplayStart();
      playgama?.platform.sendMessage('level_started');
    } catch { /* optional platform gameplay */ }
  },
  gameplayStop: () => {
    if (!gameplayActive) return;
    gameplayActive = false;
    call((s) => s.game.gameplayStop());
    try { rookie?.game.gameplayStop(); } catch { /* optional platform gameplay */ }
  },
  happytime: () => {
    call((s) => s.game.happytime());
    try {
      gamepix?.happyMoment('victory');
      playgama?.platform.sendMessage('player_got_achievement');
    } catch { /* optional platform moments */ }
  },
  submitScore: (score: number) => {
    try { void rookie?.scores.submit({ score }); } catch { /* optional leaderboard */ }
  },
  levelEnd: (win: boolean) => {
    try { playgama?.platform.sendMessage(win ? 'level_completed' : 'level_failed'); } catch { /* optional platform lifecycle */ }
  },
  requestAd(type: 'midgame' | 'rewarded'): Promise<boolean> {
    const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.protocol === 'file:';
    if (sdk?.ad) {
      if (isLocal) return Promise.resolve(type === 'rewarded');
      return new Promise<boolean>((resolve) => {
        try {
          sdk!.ad!.requestAd(type, {
            adStarted: () => onAdPause?.(true),
            adFinished: () => { onAdPause?.(false); resolve(true); },
            adError: () => { onAdPause?.(false); resolve(false); },
          });
        } catch {
          onAdPause?.(false);
          resolve(false);
        }
      });
    }
    if (gamepix) {
      const request = type === 'rewarded' ? gamepix.ads.reward : gamepix.ads.interstitial;
      return request.call(gamepix.ads).then((r) => !!r.success).catch(() => false);
    }
    if (playgama) {
      if (type === 'rewarded') {
        if (rewardedResolver) return Promise.resolve(false);
        return new Promise<boolean>((resolve) => {
          rewardedResolver = resolve;
          try { playgama!.advertisement.showRewarded('emergency_revive'); }
          catch { rewardedResolver = null; resolve(false); }
        });
      }
      if (interstitialResolver) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        interstitialResolver = resolve;
        try { playgama!.advertisement.showInterstitial('level_completed'); }
        catch { interstitialResolver = null; resolve(false); }
      });
    }
    return Promise.resolve(type === 'rewarded');
  },
};
