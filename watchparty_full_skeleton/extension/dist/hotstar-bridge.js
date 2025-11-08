// hotstar-bridge.js (injected into page context)
// Minimal bridge that listens for postMessage RPC and attempts to control the page's <video> or player.

(function () {
  if (window.__WATCHPARTY_HOTSTAR_BRIDGE__) return;
  const BRIDGE = { id: 'wp-hotstar-bridge-' + Math.random().toString(36).slice(2, 8), listeners: new Map() };
  window.__WATCHPARTY_HOTSTAR_BRIDGE__ = BRIDGE;

  // Basic strategies to find the underlying video or player.
  function findVideoElement() {
    try {
      // 1) direct <video>
      const v1 = document.querySelector('video');
      if (v1) return v1;
    } catch (e) {}
    // 2) shadow DOM search
    function shadowQuery(root) {
      try {
        const vids = root.querySelectorAll ? root.querySelectorAll('video') : [];
        if (vids && vids.length) return vids[0];
      } catch (e) {}
      try {
        const children = Array.from(root.children || []);
        for (const ch of children) {
          if (ch.shadowRoot) {
            const res = shadowQuery(ch.shadowRoot);
            if (res) return res;
          }
        }
      } catch (e) {}
      return null;
    }
    try {
      const s = shadowQuery(document);
      if (s) return s;
    } catch (e) {}
    // 3) best-effort global player objects
    try {
      if (window.player && window.player.getVideoElement) {
        try { return window.player.getVideoElement(); } catch (e) {}
      }
      if (window.__PLAYER__ && window.__PLAYER__.video) {
        try { return window.__PLAYER__.video; } catch (e) {}
      }
    } catch (e) {}
    return null;
  }

  function getCurrentTime(playerObj) {
    if (!playerObj) return 0;
    try {
      if (playerObj instanceof HTMLVideoElement) return playerObj.currentTime;
      // If playerObj is a wrapper {player:...}
      if (playerObj.player && typeof playerObj.player.getCurrentTime === 'function') return playerObj.player.getCurrentTime();
      if (playerObj.currentTime !== undefined) return playerObj.currentTime;
    } catch (e) {}
    return 0;
  }

  function play(playerObj) {
    try {
      if (playerObj instanceof HTMLVideoElement) return playerObj.play();
      if (playerObj.player && typeof playerObj.player.play === 'function') return playerObj.player.play();
    } catch (e) {}
  }

  function pause(playerObj) {
    try {
      if (playerObj instanceof HTMLVideoElement) return playerObj.pause();
      if (playerObj.player && typeof playerObj.player.pause === 'function') return playerObj.player.pause();
    } catch (e) {}
  }

  function seek(playerObj, t) {
    try {
      if (playerObj instanceof HTMLVideoElement) { playerObj.currentTime = t; return; }
      if (playerObj.player && typeof playerObj.player.seek === 'function') { playerObj.player.seek(t); return; }
      if (playerObj.player && typeof playerObj.player.setCurrentTime === 'function') { playerObj.player.setCurrentTime(t); return; }
    } catch (e) {}
  }

  // Resolve: return either the video element or a custom candidate object
  function resolvePlayer() {
    const vid = findVideoElement();
    if (vid) return vid;
    // fallback: try to find a playable global object heuristically
    try {
      for (const k in window) {
        try {
          const v = window[k];
          if (v && typeof v === 'object') {
            if (typeof v.play === 'function' && typeof v.pause === 'function') return v;
          }
        } catch (e) {}
      }
    } catch (e) {}
    return null;
  }

  // Listen for RPC from content script
  window.addEventListener('message', (ev) => {
    if (!ev.data || ev.data.__WATCHPARTY_HOTSTAR_CMD__ !== true) return;
    const { id, cmd, args } = ev.data;
    (async () => {
      try {
        if (cmd === 'resolve') {
          const p = resolvePlayer();
          window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, ok: !!p });
          return;
        }
        const p = resolvePlayer();
        if (!p) {
          window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, error: 'player-not-found' });
          return;
        }
        if (cmd === 'getTime') {
          const t = getCurrentTime(p);
          window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, time: t });
          return;
        }
        if (cmd === 'play') {
          await play(p);
          window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, ok: true });
          return;
        }
        if (cmd === 'pause') {
          await pause(p);
          window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, ok: true });
          return;
        }
        if (cmd === 'seek') {
          const t = (args && args[0]) ? args[0] : 0;
          await seek(p, t);
          window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, ok: true });
          return;
        }
        if (cmd === 'listen') {
          try {
            // Best-effort: if video element, attach events
            if (p instanceof HTMLVideoElement) {
              const onPlay = () => window.postMessage({ __WATCHPARTY_HOTSTAR_EVENT__: true, event: 'play', time: p.currentTime });
              const onPause = () => window.postMessage({ __WATCHPARTY_HOTSTAR_EVENT__: true, event: 'pause', time: p.currentTime });
              const onSeeked = () => window.postMessage({ __WATCHPARTY_HOTSTAR_EVENT__: true, event: 'seek', time: p.currentTime });
              p.addEventListener('play', onPlay);
              p.addEventListener('pause', onPause);
              p.addEventListener('seeked', onSeeked);
              BRIDGE.listeners.set('video', { onPlay, onPause, onSeeked });
              window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, ok: true });
              return;
            }
            // If custom player with 'on' or similar
            if (p && typeof p.on === 'function') {
              try {
                p.on('play', () => window.postMessage({ __WATCHPARTY_HOTSTAR_EVENT__: true, event: 'play', time: getCurrentTime(p) }));
                p.on('pause', () => window.postMessage({ __WATCHPARTY_HOTSTAR_EVENT__: true, event: 'pause', time: getCurrentTime(p) }));
                p.on('seek', () => window.postMessage({ __WATCHPARTY_HOTSTAR_EVENT__: true, event: 'seek', time: getCurrentTime(p) }));
                BRIDGE.listeners.set('custom', true);
                window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, ok: true });
                return;
              } catch (e) {}
            }
          } catch (e) {
            console.warn('hotstar bridge listen error', e);
          }
          window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, error: 'listen-failed' });
          return;
        }

        window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, error: 'unknown-cmd' });

      } catch (err) {
        window.postMessage({ __WATCHPARTY_HOTSTAR_RESP__: true, id, error: String(err) });
      }
    })();
  });

  // announce ready
  window.postMessage({ __WATCHPARTY_HOTSTAR_BRIDGE_READY__: true, id: BRIDGE.id });
})();
