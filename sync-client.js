(function (root) {
  'use strict';
  const fields = ['text', 'word', 'meaning', 'note', 'phonetic', 'definition', 'localHeadword', 'direction',
    'highlightEnabled', 'savedAt', 'examples', 'localSenses', 'dictionarySenses', 'audio', 'sourcePage'];
  const keyFor = (kind, id) => JSON.stringify([kind, id]);
  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
    return JSON.stringify(value);
  }
  const same = (a, b) => canonical(a ?? null) === canonical(b ?? null);
  function flatten(favorites = {}, pages = {}) {
    const entities = {};
    for (const [id, entry] of Object.entries(favorites)) {
      const data = {};
      for (const field of fields) if (entry[field] !== undefined && entry[field] !== null) data[field] = entry[field];
      data.highlightEnabled = entry.highlightEnabled !== false;
      entities[keyFor('favorite', id)] = { kind: 'favorite', id, data, deleted: false };
    }
    for (const [pageUrl, records] of Object.entries(pages)) {
      for (const record of records || []) {
        // Frame document IDs are local to a browser instance and cannot be replayed elsewhere.
        if (record.scope !== 'top') continue;
        const id = pageUrl + '\n' + record.id;
        entities[keyFor('highlight', id)] = { kind: 'highlight', id, deleted: false,
          data: { pageUrl, record: { id: record.id, scope: 'top', anchor: record.anchor, createdAt: record.createdAt } } };
      }
    }
    return entities;
  }
  function merge(base, local, remote) {
    // An unsynced first import is a new local contribution, not an old replica.
    if (!base && !local.deleted && remote.deleted) return { ...remote, deleted: false, data: local.data };
    if (local.deleted || remote.deleted) return { ...remote, data: null, deleted: true };
    if (same(local.data, remote.data)) return remote;
    if (remote.kind === 'highlight') return { ...remote, data: local.data };
    const data = { ...remote.data };
    for (const field of fields) {
      const before = base?.data?.[field], own = local.data?.[field], other = remote.data?.[field];
      if (!same(own, before)) {
        if (field === 'note' && own && other && !same(other, before) && own !== other) {
          data.note = (other + '\n\n' + own).slice(0, 3000);
        } else if (own !== undefined) data[field] = own;
      }
    }
    return { ...remote, data };
  }
  function materialize(entities, originals) {
    let favorites = { ...(originals.favorites || {}) };
    const pages = {};
    for (const [url, records] of Object.entries(originals.pageHighlights || {})) pages[url] = records.filter(r => r.scope !== 'top');
    for (const entity of Object.values(entities)) {
      if (entity.kind === 'favorite') {
        if (entity.deleted) delete favorites[entity.id];
        else Object.defineProperty(favorites, entity.id, { configurable: true, enumerable: true, writable: true,
          value: { ...favorites[entity.id], ...entity.data } });
      } else if (!entity.deleted) {
        const { pageUrl, record } = entity.data;
        (pages[pageUrl] ||= []).push({ ...record, portable: true });
      }
    }
    return { favorites, pageHighlights: Object.fromEntries(Object.entries(pages).filter(([, rows]) => rows.length)) };
  }
  class SyncEngine {
    constructor({ storage, apiUrl, fetcher = fetch, withLock = fn => fn(), alarms, uuid = () => crypto.randomUUID() }) {
      Object.assign(this, { storage, apiUrl, fetcher, withLock, alarms, uuid });
      this.epoch = 0; this.running = null; this.timer = null;
    }
    async request(path, data, token, signal) {
      if (!this.apiUrl || !this.apiUrl.startsWith('https://')) throw new Error('同步服务尚未配置');
      const response = await this.fetcher(this.apiUrl + path, { method: 'POST', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000),
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(data) });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error || '同步服务暂时不可用'), { status: response.status });
      return result;
    }
    async state() {
      const { syncSession: session, syncPrefs = {}, syncStatus = {}, syncState = {} } = await this.storage.get(['syncSession', 'syncPrefs', 'syncStatus', 'syncState']);
      return { user: session?.user || null, auto: syncPrefs.auto !== false, lastSync: syncStatus.lastSync || 0,
        status: syncStatus.status || 'idle', error: syncStatus.error || '', conflicts: syncState.conflicts?.length || 0 };
    }
    async status(patch) {
      const { syncStatus = {} } = await this.storage.get('syncStatus');
      await this.storage.set({ syncStatus: { ...syncStatus, ...patch } });
    }
    async requestCode(email) {
      const result = await this.request('/v1/auth/request-code', { email });
      await this.storage.set({ syncLoginChallenge: { email: email.trim().toLowerCase(), challenge: result.challenge, expiresAt: Date.now() + result.expiresIn * 1000 } });
      return { retryAfter: result.retryAfter };
    }
    async login(email, code) {
      const { syncLoginChallenge: challenge } = await this.storage.get('syncLoginChallenge');
      if (!challenge || challenge.email !== email.trim().toLowerCase() || challenge.expiresAt < Date.now()) throw new Error('请先获取验证码');
      const result = await this.request('/v1/auth/verify', { email, code, challenge: challenge.challenge });
      this.epoch++; this.syncAbort?.abort(); this.running = null;
      await this.withLock(async () => {
        const values = await this.storage.get(['favorites', 'pageHighlights', 'syncOwner', 'syncState', 'syncArchives', 'syncLocalBackup']);
        const owner = result.user.id;
        let syncState = values.syncState || this.empty(owner);
        const patch = { syncSession: result, syncOwner: owner, syncLoginChallenge: null };
        if (values.syncOwner && values.syncOwner !== owner) {
          const archives = { ...(values.syncArchives || {}), [values.syncOwner]: {
            favorites: values.favorites || {}, pageHighlights: values.pageHighlights || {}, state: syncState } };
          const previous = archives[owner];
          Object.assign(patch, { syncArchives: archives, favorites: previous?.favorites || {}, pageHighlights: previous?.pageHighlights || {} });
          syncState = previous?.state || this.empty(owner);
        } else if (!values.syncOwner && !values.syncLocalBackup) {
          patch.syncLocalBackup = { favorites: values.favorites || {}, pageHighlights: values.pageHighlights || {}, savedAt: Date.now() };
        }
        patch.syncState = syncState;
        await this.storage.set(patch);
      });
      await this.capture(); await this.configureAlarm();
      this.sync().catch(() => {});
      return this.state();
    }
    empty(owner) { return { owner, cursor: 0, base: {}, observed: {}, outbox: {}, imports: {}, conflicts: [] }; }
    async logout() {
      this.epoch++; clearTimeout(this.timer); this.syncAbort?.abort(); this.running = null;
      const syncSession = await this.withLock(async () => {
        const values = await this.storage.get('syncSession');
        await this.storage.set({ syncSession: null }); return values.syncSession;
      });
      await this.status({ status: 'idle', error: '' });
      await this.alarms?.clear?.('wordsprout-sync');
      if (syncSession) this.request('/v1/auth/logout', {}, syncSession.token).catch(() => {});
      return this.state();
    }
    async configureAlarm() {
      const state = await this.state();
      if (state.user && state.auto) await this.alarms?.create?.('wordsprout-sync', { periodInMinutes: 5 });
      else await this.alarms?.clear?.('wordsprout-sync');
    }
    async setAuto(auto) {
      await this.storage.set({ syncPrefs: { auto: Boolean(auto) } });
      clearTimeout(this.timer); await this.configureAlarm();
      if (auto) this.sync().catch(() => {});
      return this.state();
    }
    async captureLocked() {
      const values = await this.storage.get(['favorites', 'pageHighlights', 'syncOwner', 'syncState']);
      if (!values.syncOwner) return;
      const state = values.syncState || this.empty(values.syncOwner);
      state.imports ||= {};
      const current = flatten(values.favorites, values.pageHighlights);
      for (const key of new Set([...Object.keys(state.observed), ...Object.keys(current)])) {
        if (same(current[key]?.data, state.observed[key]?.data)) continue;
        const entry = current[key] || { ...state.observed[key], data: null, deleted: true };
        if (!state.base[key] && !entry.deleted) state.imports[key] = true;
        state.outbox[key] = { ...entry, baseRev: state.base[key]?.rev || 0, opId: this.uuid() };
      }
      state.observed = current;
      await this.storage.set({ syncState: state });
    }
    capture() { return this.withLock(() => this.captureLocked()); }
    async changed() {
      await this.capture();
      const state = await this.state();
      if (state.user && state.auto) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.sync().catch(() => {}), 1800);
        this.timer.unref?.();
      }
    }
    sync() {
      if (this.running) return this.running;
      const epoch = this.epoch;
      const running = this.run(epoch).finally(() => { if (this.running === running) this.running = null; });
      this.running = running;
      return running;
    }
    async run(epoch) {
      const abort = new AbortController(); this.syncAbort = abort;
      const { syncSession: session } = await this.storage.get('syncSession');
      if (!session) throw new Error('请先登录');
      if (epoch !== this.epoch) return this.state();
      await this.status({ status: 'syncing', error: '' });
      try {
        await this.capture();
        for (let round = 0; round < 100; round++) {
          if (epoch !== this.epoch) return this.state();
          const { syncState: state } = await this.storage.get('syncState');
          if (epoch !== this.epoch || state.owner !== session.user.id) return this.state();
          const operations = []; let bytes = 0;
          for (const op of Object.values(state.outbox)) {
            const size = new TextEncoder().encode(JSON.stringify(op)).byteLength;
            if (operations.length && bytes + size > 190000) break;
            if (size > 190000) throw new Error('单条收藏过大，请缩短笔记后重试');
            operations.push(op); bytes += size;
            if (operations.length === 20) break;
          }
          const reply = await this.request('/v1/sync', { cursor: state.cursor, operations }, session.token, abort.signal);
          if (epoch !== this.epoch) return this.state();
          await this.withLock(async () => {
            const values = await this.storage.get(['favorites', 'pageHighlights', 'syncSession', 'syncState']);
            if (values.syncSession?.token !== session.token || epoch !== this.epoch) return;
            const next = values.syncState, entities = flatten(values.favorites, values.pageHighlights);
            const sent = new Map(operations.map(op => [op.opId, op]));
            for (const ack of reply.results) {
              const op = sent.get(ack.opId); if (!op) continue;
              const key = keyFor(op.kind, op.id), pending = next.outbox[key];
              if (ack.accepted && pending?.opId === ack.opId) delete next.outbox[key];
              else if (ack.accepted && pending && same(ack.current?.data, op.data) && ack.current.deleted === op.deleted) {
                pending.baseRev = ack.current.rev;
                next.base[key] = ack.current;
              }
            }
            const latest = new Map();
            for (const change of [...reply.changes, ...reply.results.map(result => result.current).filter(Boolean)]) {
              const key = keyFor(change.kind, change.id);
              if (!latest.has(key) || latest.get(key).rev < change.rev) latest.set(key, change);
            }
            const changes = [...latest.values()].sort((a, b) => a.rev - b.rev);
            for (const remote of changes) {
              const key = keyFor(remote.kind, remote.id), previous = next.base[key];
              if (previous?.rev >= remote.rev) continue;
              const pending = next.outbox[key];
              let resolved = remote;
              if (pending) {
                const local = entities[key] || { ...pending, deleted: true, data: null };
                resolved = merge(next.imports?.[key] ? undefined : previous, local, remote);
                if (!same(local.data, remote.data) || local.deleted !== remote.deleted) {
                  next.conflicts = [...next.conflicts, { at: Date.now(), local, remote }].slice(-20);
                }
                if (same(resolved.data, remote.data) && resolved.deleted === remote.deleted) delete next.outbox[key];
                else next.outbox[key] = { ...resolved, baseRev: remote.rev, opId: this.uuid() };
              }
              next.base[key] = remote;
              if (resolved.deleted) delete entities[key]; else entities[key] = resolved;
            }
            // Tombstones must remove pre-existing local favorites too.
            const output = materialize(entities, values);
            for (const [key, remote] of Object.entries(next.base)) {
              if (remote.deleted && !entities[key] && remote.kind === 'favorite') delete output.favorites[remote.id];
            }
            next.observed = flatten(output.favorites, output.pageHighlights);
            next.cursor = reply.cursor;
            await this.storage.set({ ...output, syncState: next });
          });
          const { syncState: after } = await this.storage.get('syncState');
          if (!reply.hasMore && !Object.keys(after.outbox).length) {
            await this.withLock(async () => {
              const { syncState } = await this.storage.get('syncState');
              if (epoch === this.epoch) { syncState.imports = {}; await this.storage.set({ syncState }); }
            });
            if (epoch !== this.epoch) return this.state();
            await this.status({ status: 'idle', error: '', lastSync: Date.now() });
            return this.state();
          }
        }
        throw new Error('数据较多，已保存同步进度，请再次同步');
      } catch (error) {
        if (epoch !== this.epoch) return this.state();
        if (error.status === 401) await this.storage.set({ syncSession: null });
        await this.status({ status: 'error', error: error.status ? error.message : '网络不可用，同步进度已保留，可稍后重试' });
        throw error;
      }
    }
  }
  root.WordSproutSync = { SyncEngine, flatten, merge, canonical, materialize };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.WordSproutSync;
})(globalThis);
