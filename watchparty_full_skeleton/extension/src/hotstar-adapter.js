// hotstar-adapter.js
// Content-side adapter: communicates with the injected page bridge via window.postMessage
(function(){
  const HotstarAdapter = (function () {
    // RPC helper to communicate with the injected bridge
    function rpcCall(cmd, args = []) {
      return new Promise((resolve, reject) => {
        const id = 'wp_' + Math.random().toString(36).slice(2, 9);
        function onResp(ev) {
          if (!ev.data) return;
          if (ev.data.__WATCHPARTY_HOTSTAR_RESP__ && ev.data.id === id) {
            window.removeEventListener('message', onResp);
            if (ev.data.error) reject(ev.data.error);
            else resolve(ev.data);
          }
        }
        window.addEventListener('message', onResp);
        window.postMessage({ __WATCHPARTY_HOTSTAR_CMD__: true, id, cmd, args }, '*');
        // timeout
        setTimeout(() => {
          try { window.removeEventListener('message', onResp); } catch (e) {}
          reject('hotstar-adapter-timeout');
        }, 5000);
      });
    }

    async function isAvailable() {
      try { const res = await rpcCall('resolve'); return !!res.ok; } catch (e) { return false; }
    }

    async function listenEvents(onEvent) {
      try {
        await rpcCall('listen');
      } catch (e) {
        // fallback polling
        console.warn('hotstar-adapter: listen failed, fallback to polling', e);
        let lastTime = null, lastState = null;
        setInterval(async () => {
          try {
            const tRes = await rpcCall('getTime');
            const t = tRes.time || 0;
            if (lastTime === null) lastTime = t;
            if (lastTime !== null) {
              if (t > lastTime + 0.2) { if (lastState !== 'play') onEvent({ event: 'play', time: t }); lastState = 'play'; }
              else { if (lastState !== 'pause') onEvent({ event: 'pause', time: t }); lastState = 'pause'; }
            }
            lastTime = t;
          } catch (e) { /* ignore */ }
        }, 1000);
        return;
      }
      // bridge will post events as __WATCHPARTY_HOTSTAR_EVENT__
      function onMsg(ev) {
        if (!ev.data) return;
        if (ev.data.__WATCHPARTY_HOTSTAR_EVENT__) {
          onEvent({ event: ev.data.event, time: ev.data.time });
        }
      }
      window.addEventListener('message', onMsg);
    }

    return {
      id: 'hotstar-adapter',
      canHandle: (location) => {
        return /(^|\.)hotstar\.com$/.test(location.hostname);
      },
      isAvailable,
      attach: async function (opts = {}) {
        const ok = await isAvailable();
        if (!ok) throw new Error('hotstar-bridge-not-found');
        const adapter = {
          play: () => rpcCall('play'),
          pause: () => rpcCall('pause'),
          seek: (t) => rpcCall('seek', [t]),
          getTime: async () => { const res = await rpcCall('getTime'); return res.time || 0; },
          onEvent: (cb) => listenEvents(cb),
        };
        return adapter;
      }
    };
  })();

  // register into global registry so content script can find it
  window.__WATCHPARTY_ADAPTERS__ = window.__WATCHPARTY_ADAPTERS__ || [];
  window.__WATCHPARTY_ADAPTERS__.push(HotstarAdapter);
})();
