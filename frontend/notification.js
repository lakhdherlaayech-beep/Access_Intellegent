// frontend/notifications.js
// Polling notifications - global script for all pages.
// Safe to include in any HTML page: <script src="/notifications.js"></script>

(() => {
  const POLL_MS = 1600;
  const POPUP_TTL = 6000;
  let lastLogId = 0;

  // create container for stacked notifications
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.top = '1rem';
  container.style.right = '1rem';
  container.style.zIndex = 9999;
  container.style.display = 'flex';
  container.style.flexDirection = 'column';
  container.style.gap = '0.6rem';
  document.addEventListener('DOMContentLoaded', () => {
    document.body.appendChild(container);
  });

  async function fetchLogs() {
    try {
      const res = await fetch('/api/access-logs?limit=6');
      if (!res.ok) return null;
      const json = await res.json();
      // support various backend shapes:
      // { success:true, logs: [...] } or [...] or { rows: [...] } 
      if (!json) return null;
      if (Array.isArray(json)) return json;
      if (json.logs && Array.isArray(json.logs)) return json.logs;
      if (json.rows && Array.isArray(json.rows)) return json.rows;
      // fallback: if object contains id keys, return as single element
      return Array.isArray(json) ? json : [];
    } catch (e) {
      // silent fail (no console spam in prod)
      // console.error('notif error', e);
      return null;
    }
  }

  function createPopup(log) {
    const box = document.createElement('div');
    box.style.minWidth = '300px';
    box.style.maxWidth = '360px';
    box.style.borderRadius = '12px';
    box.style.boxShadow = '0 8px 30px rgba(0,0,0,0.18)';
    box.style.color = 'white';
    box.style.padding = '12px 14px';
    box.style.fontFamily = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto';
    box.style.backdropFilter = 'saturate(120%) blur(2px)';
    box.style.opacity = '0';
    box.style.transform = 'translateY(-8px)';
    box.style.transition = 'opacity .22s ease, transform .22s ease';

    const isOk = String(log.status || '').toLowerCase() === 'success' || String(log.status || '').toLowerCase() === 'authorized';
    box.style.background = isOk ? 'linear-gradient(90deg,#16a34a,#059669)' : 'linear-gradient(90deg,#ef4444,#dc2626)';

    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.fontSize = '15px';
    title.innerText = isOk ? '✅ Accès autorisé' : '⛔ Accès refusé';

    const name = document.createElement('div');
    name.style.marginTop = '6px';
    name.style.fontSize = '14px';
    name.innerText = `👤 ${log.employeeName || 'Inconnu'}`;

    const door = document.createElement('div');
    door.style.marginTop = '6px';
    door.style.fontSize = '13px';
    door.style.opacity = '0.95';
    door.innerText = `🚪 Porte : ${log.door || log.location || log.deviceId || 'Non définie'}`;

    const meta = document.createElement('div');
    meta.style.marginTop = '8px';
    meta.style.fontSize = '12px';
    meta.style.opacity = '0.9';
    meta.innerText = new Date(log.timestamp || Date.now()).toLocaleTimeString();

    box.appendChild(title);
    box.appendChild(name);
    box.appendChild(door);
    box.appendChild(meta);

    container.prepend(box);

    // animate in
    requestAnimationFrame(() => {
      box.style.opacity = '1';
      box.style.transform = 'translateY(0)';
    });

    // remove after TTL
    setTimeout(() => {
      box.style.opacity = '0';
      box.style.transform = 'translateY(-8px)';
      setTimeout(() => box.remove(), 260);
    }, POPUP_TTL);
  }

  async function poll() {
    const logs = await fetchLogs();
    if (!logs) return;
    // logs likely sorted newest first; normalize sort by id ascending
    const arr = logs.slice().sort((a, b) => (a.id || 0) - (b.id || 0));
    for (const l of arr) {
      const id = l.id || 0;
      if (id > lastLogId) {
        lastLogId = id;
        createPopup(l);
      }
    }
  }

  // start polling after DOM ready
  document.addEventListener('DOMContentLoaded', () => {
    // initial run
    poll();
    setInterval(poll, POLL_MS);
  });
})();
