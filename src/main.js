(function () {
  function init() {
    const canvas = document.getElementById('gameCanvas');
    const ui = {
      btnPause: document.getElementById('btnPause'),
      hudMoves: document.getElementById('hudMoves'),
      hudStreak: document.getElementById('hudStreak'),
      vipBanner: document.getElementById('vipBanner'),
      btnCancelVip: document.getElementById('btnCancelVip'),
      btnPowerVip: document.getElementById('btnPowerVip'),
      btnPowerOrganize: document.getElementById('btnPowerOrganize'),
      btnPowerShuffle: document.getElementById('btnPowerShuffle'),
      toast: document.getElementById('toast'),
      overlayMenu: document.getElementById('overlayMenu'),
      menuLevel: document.getElementById('menuLevel'),
      menuBest: document.getElementById('menuBest'),
      menuCompleted: document.getElementById('menuCompleted'),
      btnMenuPlay: document.getElementById('btnMenuPlay'),
      btnMenuHowTo: document.getElementById('btnMenuHowTo'),
      btnMenuMute: document.getElementById('btnMenuMute'),
      menuIconSoundOn: document.getElementById('menuIconSoundOn'),
      menuIconSoundOff: document.getElementById('menuIconSoundOff'),
      menuMuteLabel: document.getElementById('menuMuteLabel'),
      overlayHowTo: document.getElementById('overlayHowTo'),
      btnHowToClose: document.getElementById('btnHowToClose'),
      overlayPause: document.getElementById('overlayPause'),
      pauseTitle: document.getElementById('pauseTitle'),
      pauseBest: document.getElementById('pauseBest'),
      pauseCompleted: document.getElementById('pauseCompleted'),
      pauseLevel: document.getElementById('pauseLevel'),
      btnPauseResume: document.getElementById('btnPauseResume'),
      btnPauseMute: document.getElementById('btnPauseMute'),
      iconSoundOn: document.getElementById('iconSoundOn'),
      iconSoundOff: document.getElementById('iconSoundOff'),
      muteLabel: document.getElementById('muteLabel'),
      btnPauseRestart: document.getElementById('btnPauseRestart'),
      btnPauseMenu: document.getElementById('btnPauseMenu'),
      btnPauseReset: document.getElementById('btnPauseReset'),
      overlayWin: document.getElementById('overlayWin'),
      winEyebrow: document.getElementById('winEyebrow'),
      winTitle: document.getElementById('winTitle'),
      winRank: document.getElementById('winRank'),
      winScore: document.getElementById('winScore'),
      winCaption: document.getElementById('winCaption'),
      statStreak: document.getElementById('statStreak'),
      statMoves: document.getElementById('statMoves'),
      statPassengers: document.getElementById('statPassengers'),
      statTime: document.getElementById('statTime'),
      btnContinue: document.getElementById('btnContinue'),
      overlayLose: document.getElementById('overlayLose'),
      btnLoseOrganize: document.getElementById('btnLoseOrganize'),
      btnLoseVip: document.getElementById('btnLoseVip'),
      btnLoseRestart: document.getElementById('btnLoseRestart'),
    };

    window.lastCallGame = new window.LastCall.Game(canvas, ui);

    // Registro do Service Worker para modo 100% Offline (PWA)
    if (
      'serviceWorker' in navigator &&
      (window.location.protocol === 'https:' || window.location.protocol === 'http:')
    ) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js').catch(() => {});
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
