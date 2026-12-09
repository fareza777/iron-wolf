// CrazyGames SDK v3 wrapper with ad hooks, auto-mute/pause callbacks, and safe local no-ops.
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
declare global { interface Window { CrazyGames?: { SDK: SDK } } }

let sdk: SDK | null = null;
let gameplayActive = false;
let onAdPause: ((paused: boolean) => void) | null = null;
let onMuteSetting: ((muted: boolean) => void) | null = null;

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

export const crazy = {
  async init(hooks?: { onAdPause?: (paused: boolean) => void; onMuteSetting?: (muted: boolean) => void }) {
    onAdPause = hooks?.onAdPause ?? null;
    onMuteSetting = hooks?.onMuteSetting ?? null;
    try {
      await loadScript('https://sdk.crazygames.com/crazygames-sdk-v3.js', 3500);
      await window.CrazyGames!.SDK.init();
      sdk = window.CrazyGames!.SDK;
      if (sdk.game.settings?.muteAudio) onMuteSetting?.(true);
      sdk.game.addSettingsChangeListener?.((st) => {
        if (typeof st.muteAudio === 'boolean') onMuteSetting?.(st.muteAudio);
      });
    } catch { sdk = null; }
  },
  get available() { return !!sdk; },
  loadingStart: () => call((s) => s.game.loadingStart()),
  loadingStop: () => call((s) => s.game.loadingStop()),
  gameplayStart: () => { if (!gameplayActive) { gameplayActive = true; call((s) => s.game.gameplayStart()); } },
  gameplayStop: () => { if (gameplayActive) { gameplayActive = false; call((s) => s.game.gameplayStop()); } },
  happytime: () => call((s) => s.game.happytime()),
  requestAd(type: 'midgame' | 'rewarded'): Promise<boolean> {
    const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.protocol === 'file:';
    if (!sdk?.ad || isLocal) return Promise.resolve(type === 'rewarded');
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
  },
};
