/* Armazenamento: IndexedDB (local, sempre) + Google Drive (opcional, após login).
 * No Drive o app cria a pasta "Controle de Investimentos" e guarda lá o arquivo de dados e as planilhas da B3 importadas.
 * Escopo mínimo: drive.file (o app só enxerga o que ele mesmo criou). */
(function (root) {
  // ---------- IndexedDB ----------
  const DB = 'investimentos-app', STORE = 'kv';
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  // Se o navegador travar o IndexedDB (modo privado/restrições), não deixa o app esperando para sempre
  const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Armazenamento local não respondeu (' + what + ')')), ms))]);
  const Local = {
    async get(k) { const db = await withTimeout(idb(), 4000, 'abrir'); return new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
    async set(k, v) { const db = await withTimeout(idb(), 4000, 'abrir'); return new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); },
    async del(k) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); },
  };

  // ---------- Google ----------
  // O mesmo cliente OAuth do app da farmácia funciona aqui se este app for publicado na mesma origem
  // (https://mlvasc.github.io). Pode trocar em Ajustes.
  const DEFAULT_CLIENT_ID = '383103391203-gge22o26bfng3rbabcdko8b0ic4kaj5e.apps.googleusercontent.com';
  const SCOPES = 'https://www.googleapis.com/auth/drive.file openid email profile';
  const FOLDER_NAME = 'Controle de Investimentos';
  const DATA_FILE = 'investimentos-dados.json';

  const G = {
    clientId: () => localStorage.getItem('inv_client_id') || DEFAULT_CLIENT_ID,
    setClientId: (id) => { if (id) localStorage.setItem('inv_client_id', id.trim()); else localStorage.removeItem('inv_client_id'); G._client = null; },
    token: null, expiry: 0, user: null, _client: null, _pending: null,

    restore() {
      try {
        const t = JSON.parse(localStorage.getItem('inv_gtoken') || 'null');
        if (t && t.expiry > Date.now() + 60000) { G.token = t.token; G.expiry = t.expiry; G.user = t.user || null; }
      } catch (e) { /* ignora */ }
      return !!G.token;
    },
    persist() { try { localStorage.setItem('inv_gtoken', JSON.stringify({ token: G.token, expiry: G.expiry, user: G.user })); } catch (e) { /* ok */ } },
    signedIn() { return !!G.token && Date.now() < G.expiry - 30000; },

    client() {
      if (G._client) return G._client;
      if (!root.google || !google.accounts || !google.accounts.oauth2) throw new Error('A biblioteca de login do Google não carregou. Algum bloqueador de anúncios, VPN ou rede pode estar bloqueando accounts.google.com.');
      G._client = google.accounts.oauth2.initTokenClient({
        client_id: G.clientId(), scope: SCOPES,
        callback: (resp) => {
          const p = G._pending; G._pending = null;
          if (!p) return;
          if (resp.error) { p.reject(new Error(resp.error_description || resp.error)); return; }
          const granted = (resp.scope || '').split(' ');
          if (!granted.some((s) => s.endsWith('/drive.file'))) { p.reject(new Error('O Google não concedeu acesso ao Drive. Entre de novo e marque a permissão de arquivos.')); return; }
          G.token = resp.access_token; G.expiry = Date.now() + resp.expires_in * 1000;
          G.persist();
          p.resolve(G.token);
        },
        error_callback: (err) => {
          const p = G._pending; G._pending = null;
          if (!p) return;
          const t = err && err.type;
          p.reject(new Error(t === 'popup_failed_to_open' ? 'O navegador bloqueou a janela de login. Permita pop-ups para este site e tente de novo.'
            : t === 'popup_closed' ? 'A janela de login foi fechada antes de terminar.' : 'Login não concluído' + (t ? ' (' + t + ')' : '') + '.'));
        },
      });
      return G._client;
    },

    // interactive=true abre a janela do Google; false tenta renovar em silêncio
    ensure(interactive) {
      if (G.signedIn()) return Promise.resolve(G.token);
      return new Promise((resolve, reject) => {
        let c; try { c = G.client(); } catch (e) { reject(e); return; }
        G._pending = { resolve, reject };
        c.requestAccessToken({ prompt: interactive ? 'consent' : '' });
      });
    },

    async signIn() {
      await G.ensure(true);
      try {
        const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + G.token } });
        if (r.ok) { const u = await r.json(); G.user = { name: u.name, email: u.email, picture: u.picture }; G.persist(); }
      } catch (e) { /* perfil é opcional */ }
      return G.user;
    },
    signOut() {
      try { if (G.token && root.google) google.accounts.oauth2.revoke(G.token, () => {}); } catch (e) { /* ok */ }
      G.token = null; G.expiry = 0; G.user = null; localStorage.removeItem('inv_gtoken');
    },
  };

  // ---------- Drive ----------
  async function api(path, opts, interactive) {
    const token = await G.ensure(!!interactive);
    const r = await fetch(path, Object.assign({}, opts, { headers: Object.assign({ Authorization: 'Bearer ' + token }, (opts && opts.headers) || {}) }));
    if (!r.ok) {
      let msg = r.status + '';
      try { const j = await r.json(); msg = (j.error && (j.error.message || j.error)) || msg; } catch (e) { /* ok */ }
      if (r.status === 401) { G.token = null; G.expiry = 0; G.persist(); }
      throw new Error('Google Drive: ' + msg);
    }
    return r;
  }
  const q = (s) => encodeURIComponent(s);
  const Drive = {
    async findOne(name, parent, mime) {
      let query = "name='" + name.replace(/'/g, "\\'") + "' and trashed=false";
      if (parent) query += " and '" + parent + "' in parents";
      if (mime) query += " and mimeType='" + mime + "'";
      const r = await api('https://www.googleapis.com/drive/v3/files?fields=files(id,name,modifiedTime,webViewLink)&pageSize=5&q=' + q(query));
      return (await r.json()).files[0] || null;
    },
    async ensureFolder(name, parent) {
      const mime = 'application/vnd.google-apps.folder';
      const f = await Drive.findOne(name, parent, mime);
      if (f) return f;
      const r = await api('https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: mime, parents: parent ? [parent] : undefined }),
      });
      return r.json();
    },
    async upload(name, blob, mime, parent, existingId) {
      const meta = existingId ? { name } : { name, parents: parent ? [parent] : undefined };
      const boundary = '-------inv' + Math.random().toString(36).slice(2);
      const head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: ' + mime + '\r\n\r\n';
      const body = new Blob([head, blob, '\r\n--' + boundary + '--']);
      const url = existingId
        ? 'https://www.googleapis.com/upload/drive/v3/files/' + existingId + '?uploadType=multipart&fields=id,name,modifiedTime,webViewLink'
        : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,webViewLink';
      const r = await api(url, { method: existingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
      return r.json();
    },
    async download(id) { const r = await api('https://www.googleapis.com/drive/v3/files/' + id + '?alt=media'); return r.text(); },
  };

  // ---------- Sincronização do estado ----------
  const Sync = {
    meta() { try { return JSON.parse(localStorage.getItem('inv_drive_meta') || '{}'); } catch (e) { return {}; } },
    setMeta(m) { localStorage.setItem('inv_drive_meta', JSON.stringify(Object.assign(Sync.meta(), m))); },

    async folder() {
      const m = Sync.meta();
      if (m.folderId) return { id: m.folderId, link: m.folderLink };
      const f = await Drive.ensureFolder(FOLDER_NAME);
      Sync.setMeta({ folderId: f.id, folderLink: f.webViewLink });
      return { id: f.id, link: f.webViewLink };
    },

    // Procura os dados no Drive. Retorna { state, modifiedTime } ou null
    async pull() {
      const folder = await Sync.folder();
      const f = await Drive.findOne(DATA_FILE, folder.id);
      if (!f) return null;
      Sync.setMeta({ fileId: f.id });
      const txt = await Drive.download(f.id);
      return { state: JSON.parse(txt), modifiedTime: f.modifiedTime };
    },

    async push(state) {
      const folder = await Sync.folder();
      const m = Sync.meta();
      let fileId = m.fileId;
      if (!fileId) { const f = await Drive.findOne(DATA_FILE, folder.id); fileId = f && f.id; }
      state.meta = state.meta || {};
      state.meta.savedAt = new Date().toISOString();
      const blob = new Blob([JSON.stringify(state)], { type: 'application/json' });
      const res = await Drive.upload(DATA_FILE, blob, 'application/json', folder.id, fileId);
      Sync.setMeta({ fileId: res.id, lastPush: state.meta.savedAt, fileLink: res.webViewLink });
      return res;
    },

    // guarda a planilha original da B3 na subpasta "Importações B3"
    async archiveFile(file) {
      const folder = await Sync.folder();
      const sub = await Drive.ensureFolder('Importações B3', folder.id);
      return Drive.upload(file.name, file, file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sub.id);
    },
  };

  root.Local = Local; root.Google = G; root.Drive = Drive; root.DriveSync = Sync;
})(typeof window !== 'undefined' ? window : globalThis);
