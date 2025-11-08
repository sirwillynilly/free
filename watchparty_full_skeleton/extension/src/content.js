// content.js
// Main content script for WatchParty extension.
// - Injects UI panel (shadow DOM) into the page
// - Connects to backend WebSocket (wss://<DOMAIN>/ws) for chat & playback sync
// - Integrates LiveKit A/V by requesting a token from the server
// - Attempts to attach site adapters (e.g. Hotstar) if available in window.__WATCHPARTY_ADAPTERS__

import { joinLiveKit } from './livekit-client.js';
import './hotstar-page-inject.js'; // ensures the bridge file is injected into the page context
import './hotstar-adapter.js';     // registers adapter into window.__WATCHPARTY_ADAPTERS__

(function () {
  const STATE = {
    ws: null,
    domain: '',
    room: '',
    name: '',
    isHost: false,
    connected: false,
    video: null,
    suppressEvents: false,
    clientId: Math.random().toString(36).slice(2, 9),
    siteAdapter: null,
    wsPath: '/ws'
  };

  /* ---------------------------
     Build UI (shadow DOM panel)
     --------------------------- */
  const host = document.createElement('div');
  host.id = 'wp-root';
  const shadow = host.attachShadow({ mode: 'open' });

  const panel = document.createElement('div');
  panel.innerHTML = `
    <style>
      .wp{position:fixed; right:12px; bottom:12px; width:360px; max-height:72vh; background:#111;color:#fff;border-radius:12px;z-index:2147483647;font-family:system-ui;padding:10px;box-shadow:0 6px 24px rgba(0,0,0,0.6);}
      .chat{height:160px; overflow:auto; background:#0b0b0b;padding:8px;border-radius:8px; font-size:13px}
      .row{display:flex;gap:8px}
      input, button { font-size:13px; padding:6px; border-radius:6px; border:1px solid #333; background:#121212; color:#fff }
      button { cursor:pointer; }
      .small { font-size:12px; padding:4px 6px; }
      .video-tiles { display:flex; gap:8px; margin-top:8px; flex-wrap:wrap; }
    </style>
    <div class="wp">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <strong>Watch Party</strong>
        <button id="close" class="small">×</button>
      </div>

      <div style="margin-top:8px" class="row">
        <input id="domain" placeholder="server domain (example.com)" style="flex:1"/>
        <button id="connect" class="small">Connect</button>
      </div>

      <div style="margin-top:8px" class="row">
        <input id="room" placeholder="room" style="flex:1"/>
        <button id="join" class="small">Join</button>
      </div>

      <div style="margin-top:8px" class="row">
        <input id="name" placeholder="name" style="flex:1"/>
        <button id="host" class="small">Host</button>
      </div>

      <div id="presence" style="margin-top:8px">0 online</div>

      <div class="chat" id="chat"></div>

      <div style="margin-top:8px" class="row">
        <input id="msg" placeholder="message" style="flex:1"/>
        <button id="send" class="small">Send</button>
      </div>

      <div style="margin-top:8px; display:flex; gap:8px">
        <button id="avjoin" class="small" style="flex:1">Join A/V (LiveKit)</button>
        <button id="openSiteAdapter" class="small">Attach Adapter</button>
      </div>

      <div class="video-tiles" id="videos"></div>
    </div>
  `;

  shadow.appendChild(panel);
  if (!document.body) document.documentElement.appendChild(host); else document.body.appendChild(host);

  const $ = (id) => shadow.getElementById(id);

  function log(type, text) {
    const el = document.createElement('div');
    el.textContent = text;
    el.className = type;
    $('#chat').appendChild(el);
    $('#chat').scrollTop = $('#chat').scrollHeight;
  }

  /* ---------------------
     Video detection + sync
     --------------------- */
  function findVideo() {
    // prefer siteAdapter (which may control the player)
    const video = document.querySelector('video');
    if (video) {
      STATE.video = video;
      attachVideoListeners(video);
    }
  }

  function attachVideoListeners(v) {
    // throttle helpers
    const throttled = (fn, ms) => {
      let t = 0;
      return (...a) => {
        const now = Date.now();
        if (now - t > ms) {
          t = now;
          fn(...a);
        }
      };
    };

    v.addEventListener('play', () => broadcast('play'));
    v.addEventListener('pause', () => broadcast('pause'));
    v.addEventListener('seeking', throttled(() => broadcast('seek'), 200));
    v.addEventListener('timeupdate', throttled(() => broadcast('time'), 1000));
  }

  /* ---------------------
     WebSocket (signaling)
     --------------------- */
  function connectWSS() {
    if (!STATE.domain) { alert('Set server domain first'); return; }
    if (STATE.ws) STATE.ws.close();

    const protocol = (location.protocol === 'https:') ? 'wss' : 'wss'; // always use wss to server
    const url = `${protocol}://${STATE.domain}${STATE.wsPath || '/ws'}`;
    try {
      STATE.ws = new WebSocket(url);
    } catch (e) {
      console.error('WebSocket connect error', e);
      alert('WebSocket connection failed: ' + e.message);
      return;
    }

    STATE.ws.onopen = () => {
      STATE.connected = true;
      $('#presence').textContent = 'connected';
      console.log('WSS open', url);
    };

    STATE.ws.onclose = () => {
      STATE.connected = false;
      $('#presence').textContent = 'disconnected';
      console.log('WSS closed');
    };

    STATE.ws.onerror = (e) => {
      console.warn('WSS error', e);
    };

    STATE.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        handleServerMessage(msg);
      } catch (e) {
        console.warn('invalid ws message', e);
      }
    };
  }

  function send(obj) {
    if (!STATE.ws || STATE.ws.readyState !== 1) return;
    STATE.ws.send(JSON.stringify(obj));
  }

  function handleServerMessage(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'presence') {
      $('#presence').textContent = (msg.count || 0) + ' online';
      return;
    }
    if (msg.type === 'chat') {
      if (msg.clientId !== STATE.clientId) log('other', `${msg.name}: ${msg.text}`);
      return;
    }
    if (msg.type === 'sync') {
      if (msg.clientId === STATE.clientId) return;
      applySync(msg);
      return;
    }
    // other event types can be handled here...
  }

  /* ---------------------
     Join / chat / broadcast
     --------------------- */
  async function attachSiteAdapterIfAny() {
    try {
      if (window.__WATCHPARTY_ADAPTERS__ && window.__WATCHPARTY_ADAPTERS__.length) {
        for (const a of window.__WATCHPARTY_ADAPTERS__) {
          try {
            if (a.canHandle(window.location)) {
              const ok = await a.isAvailable();
              if (ok) {
                STATE.siteAdapter = await a.attach();
                // wire events
                if (STATE.siteAdapter.onEvent) {
                  STATE.siteAdapter.onEvent((ev) => {
                    send({
                      type: 'sync',
                      room: STATE.room,
                      action: ev.event,
                      currentTime: ev.time,
                      clientId: STATE.clientId,
                      name: STATE.name
                    });
                  });
                }
                console.log('Site adapter attached:', a.id);
                return true;
              }
            }
          } catch (e) {
            console.warn('adapter check failed', e);
          }
        }
      }
    } catch (e) {
      console.warn('attachSiteAdapterIfAny', e);
    }
    return false;
  }

  function join() {
    if (!STATE.domain) { alert('Set server domain.'); return; }
    if (!STATE.room) { alert('Set room name.'); return; }
    send({ type: 'join', room: STATE.room, name: STATE.name, clientId: STATE.clientId });
    log('sys', `Joined ${STATE.room}`);
    findVideo();
    attachSiteAdapterIfAny();
  }

  function chat(text) {
    if (!text) return;
    send({ type: 'chat', room: STATE.room, name: STATE.name, text, clientId: STATE.clientId });
    log('me', `Me: ${text}`);
  }

  function broadcast(kind) {
    // If a site adapter exists, we rely on natural site events rather than broadcasting local video element events
    if (STATE.siteAdapter) return;
    if (!STATE.room || !STATE.video) return;
    if (STATE.suppressEvents) return;

    const payload = {
      type: 'sync',
      room: STATE.room,
      clientId: STATE.clientId,
      name: STATE.name,
      action: kind,
      paused: STATE.video.paused,
      currentTime: STATE.video.currentTime,
      playbackRate: STATE.video.playbackRate
    };
    send(payload);
  }

  function applySync(msg) {
    // Try adapter first
    if (STATE.siteAdapter) {
      try {
        if (msg.action === 'play') STATE.siteAdapter.play();
        if (msg.action === 'pause') STATE.siteAdapter.pause();
        if (msg.action === 'seek') STATE.siteAdapter.seek(msg.currentTime);
        return;
      } catch (e) { console.warn('siteAdapter applySync', e); /* fallthrough to direct control */ }
    }

    const v = STATE.video;
    if (!v) return;
    STATE.suppressEvents = true;
    const drift = Math.abs(v.currentTime - msg.currentTime);

    if (msg.action === 'play' && v.paused) v.play().catch(() => {});
    if (msg.action === 'pause' && !v.paused) v.pause();
    if (msg.action === 'seek' || drift > 0.6) v.currentTime = msg.currentTime;
    if (v.playbackRate !== msg.playbackRate) v.playbackRate = msg.playbackRate;

    setTimeout(() => STATE.suppressEvents = false, 150);
  }

  /* ---------------------
     LiveKit A/V join
     --------------------- */
  async function joinAV() {
    if (!STATE.domain) { alert('Set server domain'); return; }
    if (!STATE.room) { alert('Join a room first'); return; }

    try {
      const res = await fetch(`https://${STATE.domain}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identity: STATE.name, room: STATE.room })
      });
      const data = await res.json();
      if (!data.token) { alert('token error'); console.error('token response', data); return; }

      const room = await joinLiveKit(data.token, data.url || (`https://${STATE.domain}:7880`));
      renderExistingParticipants(room);
      room.on('participantConnected', p => attachParticipant(p));
      room.on('participantDisconnected', p => detachParticipant(p));
    } catch (e) {
      console.error('A/V join failed', e);
      alert('A/V join failed: ' + e.message);
    }
  }

  function renderExistingParticipants(room) {
    for (const p of room.participants.values()) {
      attachParticipant(p);
    }
  }

  function attachParticipant(p) {
    const container = $('#videos');
    const elId = 'p_' + p.identity;
    if (container.querySelector('#' + elId)) return;

    const el = document.createElement('div');
    el.id = elId;
    el.style.width = '140px';
    el.style.height = '100px';
    el.style.background = '#222';
    el.style.borderRadius = '6px';
    el.style.overflow = 'hidden';
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
    el.textContent = p.identity;
    container.appendChild(el);

    p.on('trackSubscribed', (track) => {
      try {
        const mediaStream = new MediaStream([track.mediaStreamTrack]);
        const v = document.createElement('video');
        v.autoplay = true;
        v.playsInline = true;
        v.srcObject = mediaStream;
        v.style.width = '100%';
        v.style.height = '100%';
        el.innerHTML = '';
        el.appendChild(v);
      } catch (e) { console.warn('attachParticipant err', e); }
    });
  }

  function detachParticipant(p) {
    const el = $('#videos').querySelector('#p_' + p.identity);
    if (el) el.remove();
  }

  /* ---------------------
     UI event wiring
     --------------------- */
  $('#close').onclick = () => host.remove();
  $('#connect').onclick = () => {
    STATE.domain = $('#domain').value.trim();
    if (!STATE.domain) return alert('Enter server domain');
    connectWSS();
  };
  $('#join').onclick = () => {
    STATE.room = $('#room').value.trim() || 'default';
    STATE.name = $('#name').value.trim() || ('Guest-' + STATE.clientId);
    join();
  };
  $('#send').onclick = () => {
    const t = $('#msg').value.trim();
    if (!t) return;
    $('#msg').value = '';
    chat(t);
  };
  $('#host').onclick = () => {
    STATE.isHost = !STATE.isHost;
    $('#host').textContent = STATE.isHost ? 'Host ✓' : 'Host';
  };
  $('#avjoin').onclick = joinAV;
  $('#openSiteAdapter').onclick = async () => {
    const ok = await attachSiteAdapterIfAny();
    if (ok) alert('Site adapter attached');
    else alert('No site adapter available on this page');
  };

  /* ---------------------
     Listen to popup prefill (open panel)
     --------------------- */
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'WATCHPARTY_OPEN_PANEL') {
      const { domain, room, name } = msg.payload || {};
      $('#domain').value = domain || '';
      $('#room').value = room || '';
      $('#name').value = name || '';
      STATE.domain = domain || STATE.domain;
      STATE.room = room || STATE.room;
      STATE.name = name || STATE.name;
    }
  });

  /* ---------------------
     Initialization
     --------------------- */
  // ensure panel added
  if (!document.body.contains(host)) document.body.appendChild(host);

  // auto-detect and attach video if present
  findVideo();

  // done
})();
