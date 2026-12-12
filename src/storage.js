(function (LC) {
  const STORAGE_KEY = 'lastcall_premium_save_v2';

  const DEFAULT_DATA = {
    currentLevel: 1,
    bestScore: 0,
    completedLevels: 0,
    muted: false,
  };

  function cloneDefaults() {
    return {
      currentLevel: DEFAULT_DATA.currentLevel,
      bestScore: DEFAULT_DATA.bestScore,
      completedLevels: DEFAULT_DATA.completedLevels,
      muted: DEFAULT_DATA.muted,
    };
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return cloneDefaults();
      const parsed = JSON.parse(raw);
      return {
        currentLevel: Math.max(1, parseInt(parsed.currentLevel, 10) || 1),
        bestScore: Math.max(0, parseInt(parsed.bestScore, 10) || 0),
        completedLevels: Math.max(0, parseInt(parsed.completedLevels, 10) || 0),
        muted: Boolean(parsed.muted),
      };
    } catch (_) {
      return cloneDefaults();
    }
  }

  function save(data) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (_) {
      // Ignora falhas de modo privado/quota sem interromper o jogo
    }
  }

  function reset() {
    const fresh = cloneDefaults();
    save(fresh);
    return fresh;
  }

  LC.Storage = {
    STORAGE_KEY,
    load,
    save,
    reset,
  };
})(typeof window !== 'undefined' ? (window.LastCall = window.LastCall || {}) : (globalThis.LastCall = globalThis.LastCall || {}));
