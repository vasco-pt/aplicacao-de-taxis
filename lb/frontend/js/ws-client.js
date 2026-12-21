(function () {
  const RECONNECT_BASE_MS = 1000;
  const RECONNECT_MAX_MS = 30000;
  const RECONNECT_FACTOR = 2;

  let ws = null;
  let reconnectDelay = RECONNECT_BASE_MS;
  let reconnectTimer = null;
  let active = false;
  const listeners = {};

  function getToken() {
    try {
      const raw = localStorage.getItem('ptir-taxi-session');
      if (!raw) return null;
      return JSON.parse(raw).token || null;
    } catch {
      return null;
    }
  }

  function connect() {
    active = true;
    if (ws && ws.readyState === WebSocket.OPEN) return;

    const token = getToken();
    if (!token) return;

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/api/ws?token=${encodeURIComponent(token)}`);

    ws.onopen = () => {
      reconnectDelay = RECONNECT_BASE_MS;
      dispatch('ws:connected', {});
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        dispatch(msg.event, msg.data);
      } catch (_) {}
    };

    ws.onclose = () => {
      dispatch('ws:disconnected', {});
      if (active) scheduleReconnect();
    };

    ws.onerror = () => ws.close();
  }

  function disconnect() {
    active = false;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    reconnectDelay = RECONNECT_BASE_MS;
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * RECONNECT_FACTOR, RECONNECT_MAX_MS);
  }

  function dispatch(event, data) {
    (listeners[event] || []).forEach(fn => fn(data));
    (listeners['*'] || []).forEach(fn => fn(event, data));
  }

  window.WsClient = { connect, disconnect, on };

  function on(event, fn) {
    (listeners[event] = listeners[event] || []).push(fn);
  }
})();
