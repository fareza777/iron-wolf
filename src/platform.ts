// Thin CrazyGames SDK v3 wrapper; every call is a safe no-op when the SDK is unavailable.
type SDK = {
  init: () => Promise<void>;
  game: { loadingStart(): void; loadingStop(): void; gameplayStart(): void; gameplayStop(): void; happytime(): void };
};
declare global { interface Window { CrazyGames?: { SDK: SDK } } }

let sdk: SDK | null = null;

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
  async init() {
    try {
      await loadScript('https://sdk.crazygames.com/crazygames-sdk-v3.js', 4000);
      await window.CrazyGames!.SDK.init();
      sdk = window.CrazyGames!.SDK;
    } catch { sdk = null; }
  },
  loadingStart: () => call((s) => s.game.loadingStart()),
  loadingStop: () => call((s) => s.game.loadingStop()),
  gameplayStart: () => call((s) => s.game.gameplayStart()),
  gameplayStop: () => call((s) => s.game.gameplayStop()),
  happytime: () => call((s) => s.game.happytime()),
};
