/* ==========================================================================
   FILE: js/sync.js
   Supabase Auth (same project as reference apps) + Outbox Push + Delta Pull
   Note: Never uses service_role in frontend code.
   ========================================================================== */
(function (global) {
  'use strict';

  var SUPABASE_URL = 'https://guqxxjtljodtbvmegizg.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_hqE8CojYTDw_0vquuoV3vg_BSuCeBU2';

  var SESSION_STORAGE_KEY = 'finance.session';
  var PUSH_DEBOUNCE_MS = 1500;
  var FOCUS_COOLDOWN_MS = 30000;
  var PULL_PAGE_SIZE = 1000;
  var CURSOR_OVERLAP_MS = 5000;

  var ON_CONFLICT_BY_TABLE = {
    finance_accounts: 'id',
    finance_tags: 'id',
    finance_transactions: 'id',
    finance_transaction_tags: 'transaction_id,tag_id',
    finance_budgets: 'user_id,tag_id,month',
    finance_reminders: 'user_id,slot_number',
    finance_settings: 'user_id'
  };

  var refreshPromise = null;
  var syncPromise = null;
  var queuedSyncAgain = false;
  var pushTimer = null;
  var lastFocusSyncAt = 0;
  var listeners = [];
  var state = 'idle'; // 'idle' | 'syncing' | 'synced' | 'offline' | 'error'
  var lastError = '';
  var lastSyncedAt = '';
  var lastItemErrors = new Map();

  function readSession() {
    try {
      var raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.access_token || !parsed.user || !parsed.user.id) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function writeSession(session) {
    try {
      if (!session) {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      } else {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      }
    } catch (e) {}
  }

  function normalizeSession(raw) {
    if (!raw || !raw.access_token || !raw.refresh_token || !raw.user || !raw.user.id) {
      throw new Error('Unexpected authentication response from Supabase.');
    }
    var expiresIn = Number(raw.expires_in) || 3600;
    return {
      access_token: raw.access_token,
      refresh_token: raw.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + expiresIn,
      user: {
        id: raw.user.id,
        email: raw.user.email || ''
      }
    };
  }

  function isNetworkError(err) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    return Boolean(err && err.name === 'TypeError');
  }

  function getStatus() {
    var session = readSession();
    var pendingCount = global.FinanceStore ? global.FinanceStore.getPendingCount() : 0;
    var offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || state === 'offline';
    return {
      signedIn: Boolean(session),
      userId: session ? session.user.id : '',
      email: session ? session.user.email : '',
      state: offline ? 'offline' : state,
      offline: offline,
      pendingCount: pendingCount,
      lastSyncedAt: lastSyncedAt,
      error: lastError
    };
  }

  function emitStatus() {
    var snap = getStatus();
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](snap); } catch (e) {}
    }
  }

  function onStatusChange(fn) {
    if (typeof fn === 'function') listeners.push(fn);
  }

  function refreshSession() {
    var session = readSession();
    if (!session || !session.refresh_token) {
      return Promise.resolve({ ok: false, expired: true });
    }
    if (refreshPromise) return refreshPromise;

    refreshPromise = fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY
      },
      body: JSON.stringify({ refresh_token: session.refresh_token })
    }).then(function (resp) {
      if (!resp.ok) {
        if (resp.status === 400 || resp.status === 401) {
          writeSession(null);
          state = 'error';
          lastError = 'Session expired. Please sign in again.';
          emitStatus();
          return { ok: false, expired: true };
        }
        return { ok: false, network: true, status: resp.status };
      }
      return resp.json().then(function (payload) {
        var normalized = normalizeSession(payload);
        writeSession(normalized);
        return { ok: true, token: normalized.access_token };
      });
    }).catch(function () {
      return { ok: false, network: true };
    }).then(function (res) {
      refreshPromise = null;
      return res;
    }, function () {
      refreshPromise = null;
      return { ok: false, network: true };
    });

    return refreshPromise;
  }

  function getValidAccessToken() {
    var session = readSession();
    if (!session || !session.access_token) {
      return Promise.resolve({ ok: false, expired: true });
    }
    var nowSec = Math.floor(Date.now() / 1000);
    if (session.expires_at && session.expires_at - nowSec > 60) {
      return Promise.resolve({ ok: true, token: session.access_token });
    }
    return refreshSession();
  }

  function createHttpError(message, status) {
    var err = new Error(message);
    err.status = status;
    return err;
  }

  function withTokenRetry(fn) {
    return getValidAccessToken().then(function (authRes) {
      if (!authRes.ok) return authRes;
      return fn(authRes.token).then(function (value) {
        return { ok: true, value: value };
      }).catch(function (err) {
        if (err && err.status === 401) {
          return refreshSession().then(function (refRes) {
            if (!refRes.ok) return refRes;
            return fn(refRes.token).then(function (retryVal) {
              return { ok: true, value: retryVal };
            });
          });
        }
        throw err;
      });
    });
  }

  function parseErrorPayload(resp) {
    return resp.text().catch(function () { return ''; }).then(function (txt) {
      if (!txt) return 'Request failed (' + resp.status + ')';
      try {
        var obj = JSON.parse(txt);
        return obj.message || obj.error_description || obj.msg || obj.details || txt;
      } catch (e) {
        return txt;
      }
    });
  }

  function sanitizePayloadForPush(payload) {
    var clean = Object.assign({}, payload);
    // Let Postgres trigger maintain updated_at on the server clock.
    delete clean.updated_at;
    return clean;
  }

  function upsertRow(token, item, preferKeepalive) {
    var conflict = ON_CONFLICT_BY_TABLE[item.table] || 'id';
    var url = SUPABASE_URL + '/rest/v1/' + item.table + '?on_conflict=' + encodeURIComponent(conflict);
    var bodyStr = JSON.stringify(sanitizePayloadForPush(item.payload));
    var useKeepalive = Boolean(
      (preferKeepalive || (typeof document !== 'undefined' && document.visibilityState === 'hidden'))
      && bodyStr.length < 60000
    );

    return fetch(url, {
      method: 'POST',
      keepalive: useKeepalive,
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + token,
        Prefer: 'resolution=merge-duplicates,return=representation'
      },
      body: bodyStr
    }).then(function (resp) {
      if (!resp.ok) {
        return parseErrorPayload(resp).then(function (msg) {
          throw createHttpError(msg, resp.status);
        });
      }
      return resp.json().then(function (rows) {
        return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      });
    });
  }

  function fetchTableDelta(token, table, sinceIso) {
    var allRows = [];

    function fetchPage(offset) {
      var query = '?select=*&order=updated_at.asc,id.asc&limit=' + PULL_PAGE_SIZE + '&offset=' + offset;
      if (sinceIso) {
        query += '&updated_at=gte.' + encodeURIComponent(sinceIso);
      }
      var url = SUPABASE_URL + '/rest/v1/' + table + query;
      return fetch(url, {
        method: 'GET',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: 'Bearer ' + token
        }
      }).then(function (resp) {
        if (!resp.ok) {
          return parseErrorPayload(resp).then(function (msg) {
            throw createHttpError(msg, resp.status);
          });
        }
        return resp.json().then(function (rows) {
          if (!Array.isArray(rows)) return allRows;
          for (var i = 0; i < rows.length; i++) allRows.push(rows[i]);
          if (rows.length === PULL_PAGE_SIZE) {
            return fetchPage(offset + PULL_PAGE_SIZE);
          }
          return allRows;
        });
      });
    }

    return fetchPage(0);
  }

  function isDependencyFailed(item, failedAccounts, failedTags, failedTxs) {
    var p = item.payload || {};
    if (item.table === 'finance_transactions') {
      return failedAccounts.has(p.account_id) || (p.to_account_id && failedAccounts.has(p.to_account_id));
    }
    if (item.table === 'finance_transaction_tags') {
      return failedTxs.has(p.transaction_id) || failedTags.has(p.tag_id);
    }
    if (item.table === 'finance_budgets') {
      return failedTags.has(p.tag_id);
    }
    return false;
  }

  function recordFailedId(item, failedAccounts, failedTags, failedTxs) {
    if (item.table === 'finance_accounts') failedAccounts.add(item.id);
    else if (item.table === 'finance_tags') failedTags.add(item.id);
    else if (item.table === 'finance_transactions') failedTxs.add(item.id);
  }

  function getItemError(key) {
    return lastItemErrors.get(key) || '';
  }

  function getDependentOutboxCount(targetItem) {
    if (!targetItem || !global.FinanceStore) return 0;
    var items = global.FinanceStore.getOutboxSorted();
    var count = 0;
    for (var i = 0; i < items.length; i++) {
      var other = items[i];
      if (!other || other.key === targetItem.key) continue;
      var p = other.payload || {};
      if (targetItem.table === 'finance_accounts' && other.table === 'finance_transactions'
        && (p.account_id === targetItem.id || p.to_account_id === targetItem.id)) {
        count++;
      } else if (targetItem.table === 'finance_tags'
        && ((other.table === 'finance_transaction_tags' && p.tag_id === targetItem.id)
          || (other.table === 'finance_budgets' && p.tag_id === targetItem.id))) {
        count++;
      } else if (targetItem.table === 'finance_transactions'
        && other.table === 'finance_transaction_tags' && p.transaction_id === targetItem.id) {
        count++;
      }
    }
    return count;
  }

  function fetchRowById(token, table, id) {
    var url = SUPABASE_URL + '/rest/v1/' + table + '?id=eq.' + encodeURIComponent(id) + '&select=*&limit=1';
    return fetch(url, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + token
      }
    }).then(function (resp) {
      if (!resp.ok) {
        return parseErrorPayload(resp).then(function (msg) {
          throw createHttpError(msg, resp.status);
        });
      }
      return resp.json().then(function (rows) {
        return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      });
    });
  }

  function pushOutbox(preferKeepalive) {
    var store = global.FinanceStore;
    var items = store.getOutboxSorted();
    var activeKeys = new Set();
    for (var a = 0; a < items.length; a++) activeKeys.add(items[a].key);
    lastItemErrors.forEach(function (_v, k) {
      if (!activeKeys.has(k)) lastItemErrors.delete(k);
    });
    var needsResync = false;
    var failedAccounts = new Set();
    var failedTags = new Set();
    var failedTxs = new Set();
    var errors = [];
    var abortError = null;
    var chain = Promise.resolve();

    items.forEach(function (item) {
      chain = chain.then(function () {
        if (abortError) return;
        if (isDependencyFailed(item, failedAccounts, failedTags, failedTxs)) {
          recordFailedId(item, failedAccounts, failedTags, failedTxs);
          lastItemErrors.set(item.key, 'Waiting for parent record to sync');
          return;
        }
        return withTokenRetry(function (token) {
          return upsertRow(token, item, preferKeepalive);
        }).then(function (res) {
          if (!res.ok) {
            if (res.network) {
              abortError = new TypeError('Network unavailable');
            } else {
              abortError = createHttpError('Session expired', 401);
            }
            return;
          }
          lastItemErrors.delete(item.key);
          return store.acknowledgeOutboxItem(item.key, item.queuedAt, res.value, item.table).then(function (ack) {
            if (ack && ack.keptNewer) needsResync = true;
          });
        }).catch(function (err) {
          if (isNetworkError(err)) {
            abortError = err;
            return;
          }
          var msg = err.message || ('Failed to sync ' + item.table);
          recordFailedId(item, failedAccounts, failedTags, failedTxs);
          lastItemErrors.set(item.key, msg);
          errors.push(msg);
        });
      });
    });

    return chain.then(function () {
      if (abortError) throw abortError;
      return { needsResync: needsResync, errors: errors };
    });
  }

  function retryOutboxItem(key) {
    var store = global.FinanceStore;
    var item = store.getOutboxItem(key);
    if (!item) return Promise.resolve({ ok: false, error: 'Item no longer pending.' });
    if (!readSession()) return Promise.resolve({ ok: false, error: 'Please sign in first.' });
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      state = 'offline';
      emitStatus();
      return Promise.resolve({ ok: false, error: 'You are offline.' });
    }
    if (syncPromise) {
      return Promise.resolve({ ok: false, error: 'Sync already in progress.' });
    }

    state = 'syncing';
    emitStatus();

    syncPromise = withTokenRetry(function (token) {
      return upsertRow(token, item, false);
    }).then(function (res) {
      if (!res.ok) {
        throw res.network ? new TypeError('Network unavailable') : createHttpError('Session expired', 401);
      }
      lastItemErrors.delete(key);
      return store.acknowledgeOutboxItem(item.key, item.queuedAt, res.value, item.table).then(function () {
        if (store.getPendingCount() === 0 || lastItemErrors.size === 0) {
          state = 'synced';
          lastError = '';
        } else {
          state = 'error';
        }
        emitStatus();
        return { ok: true };
      });
    }).catch(function (err) {
      var msg = (err && err.message) ? err.message : ('Failed to sync ' + item.table);
      if (isNetworkError(err)) {
        state = 'offline';
        lastError = '';
      } else {
        state = 'error';
        lastError = msg;
        lastItemErrors.set(key, msg);
      }
      emitStatus();
      return { ok: false, error: msg };
    }).then(function (out) {
      syncPromise = null;
      return out;
    }, function (err) {
      syncPromise = null;
      throw err;
    });

    return syncPromise;
  }

  function discardOutboxItem(key) {
    var store = global.FinanceStore;
    var item = store.getOutboxItem(key);
    if (!item) return Promise.resolve({ ok: false, error: 'Item no longer pending.' });
    if (syncPromise) {
      return Promise.resolve({ ok: false, error: 'Sync already in progress.' });
    }

    var isOnline = Boolean(readSession() && (typeof navigator === 'undefined' || navigator.onLine !== false));
    var fetchPromise = isOnline
      ? withTokenRetry(function (token) {
        return fetchRowById(token, item.table, item.id);
      }).then(function (res) {
        return { fetched: Boolean(res && res.ok), row: (res && res.ok) ? res.value : null };
      }).catch(function () {
        return { fetched: false, row: null };
      })
      : Promise.resolve({ fetched: false, row: null });

    return fetchPromise.then(function (serverRes) {
      var finalize = serverRes.fetched
        ? store.removeOutboxAndReplace(key, item.table, item.id, serverRes.row)
        : store.removeOutboxAndReplace(key, null, null, null).then(function () {
          return store.setMeta('cursor:' + item.table, '');
        });
      return finalize.then(function () {
        lastItemErrors.delete(key);
        if (lastItemErrors.size === 0 && isOnline && (store.getPendingCount() === 0 || state === 'error')) {
          state = 'synced';
          lastError = '';
        }
        emitStatus();
        return { ok: true, revertedFromServer: serverRes.fetched };
      });
    });
  }

  function pullOneTable(table) {
    var store = global.FinanceStore;
    var cursorKey = 'cursor:' + table;
    var rawCursor = store.getMeta(cursorKey, '');
    var sinceIso = '';
    if (rawCursor) {
      var cursorMs = Date.parse(rawCursor);
      if (Number.isFinite(cursorMs)) {
        sinceIso = new Date(Math.max(0, cursorMs - CURSOR_OVERLAP_MS)).toISOString();
      }
    }
    return withTokenRetry(function (token) {
      return fetchTableDelta(token, table, sinceIso);
    }).then(function (res) {
      if (!res.ok) {
        if (res.network) throw new TypeError('Network unavailable');
        throw createHttpError('Session expired', 401);
      }
      var rows = res.value;
      var maxUpdated = rawCursor;
      for (var i = 0; i < rows.length; i++) {
        var u = rows[i] && rows[i].updated_at;
        if (u && (!maxUpdated || Date.parse(u) > Date.parse(maxUpdated))) {
          maxUpdated = u;
        }
      }
      return store.applyRemoteRows(table, rows).then(function () {
        if (maxUpdated && maxUpdated !== rawCursor) {
          return store.setMeta(cursorKey, maxUpdated);
        }
      });
    });
  }

  function pullAllDeltas() {
    var tables = global.FinanceStore.SYNC_TABLES;
    // Pull all independent tables in parallel for ~8x faster mobile sync.
    var tasks = tables.map(function (table) {
      return pullOneTable(table).then(
        function () { return { ok: true, table: table }; },
        function (err) { return { ok: false, table: table, err: err }; }
      );
    });

    return Promise.all(tasks).then(function (results) {
      var networkErr = null;
      var authErr = null;
      var otherErrors = [];
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (r.ok) continue;
        if (isNetworkError(r.err)) {
          if (!networkErr) networkErr = r.err;
        } else if (r.err && r.err.status === 401) {
          if (!authErr) authErr = r.err;
        } else {
          otherErrors.push((r.err && r.err.message) ? r.err.message : ('Failed to load ' + r.table));
        }
      }
      if (authErr) throw authErr;
      if (networkErr) throw networkErr;
      return { errors: otherErrors };
    });
  }

  function syncNow(opts) {
    opts = opts || {};
    var session = readSession();
    if (!session) return Promise.resolve({ ok: false, action: 'signed_out' });

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      state = 'offline';
      lastError = '';
      emitStatus();
      return Promise.resolve({ ok: false, action: 'offline' });
    }

    if (opts.keepalive && global.FinanceStore.getPendingCount() === 0) {
      return Promise.resolve({ ok: true, action: 'noop' });
    }

    if (syncPromise) {
      if (opts.requeue) queuedSyncAgain = true;
      return syncPromise;
    }

    state = 'syncing';
    lastError = '';
    emitStatus();

    syncPromise = pushOutbox(Boolean(opts.keepalive))
      .then(function (pushRes) {
        if (opts.keepalive) {
          return { pushErrors: pushRes.errors || [], pullErrors: [], needsResync: pushRes.needsResync };
        }
        return pullAllDeltas().then(function (pullRes) {
          return {
            pushErrors: pushRes.errors || [],
            pullErrors: pullRes.errors || [],
            needsResync: pushRes.needsResync
          };
        });
      })
      .then(function (summary) {
        var allErrors = summary.pushErrors.concat(summary.pullErrors);
        if (!opts.keepalive) {
          lastSyncedAt = new Date().toISOString();
        }
        var metaPromise = (!opts.keepalive)
          ? global.FinanceStore.setMeta('lastSyncedAt', lastSyncedAt)
          : Promise.resolve();
        return metaPromise.then(function () {
          if (allErrors.length > 0) {
            state = 'error';
            lastError = allErrors[0];
            emitStatus();
            return { ok: false, action: 'partial_error', error: lastError };
          }
          state = 'synced';
          lastError = '';
          emitStatus();
          if (summary.needsResync) {
            queuedSyncAgain = true;
          }
          return { ok: true, action: 'synced' };
        });
      })
      .catch(function (err) {
        if (isNetworkError(err)) {
          state = 'offline';
          lastError = '';
        } else {
          state = 'error';
          lastError = (err && err.message) ? err.message : 'Sync failed';
        }
        emitStatus();
        return { ok: false, action: state, error: lastError };
      })
      .then(function (result) {
        syncPromise = null;
        if (queuedSyncAgain) {
          queuedSyncAgain = false;
          if (readSession() && (typeof navigator === 'undefined' || navigator.onLine !== false)
              && global.FinanceStore.getPendingCount() > 0 && result.action !== 'offline') {
            schedulePush(250);
          }
        }
        return result;
      }, function (err) {
        syncPromise = null;
        queuedSyncAgain = false;
        throw err;
      });

    return syncPromise;
  }

  function schedulePush(delayMs) {
    if (pushTimer) clearTimeout(pushTimer);
    emitStatus();
    if (!readSession()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      state = 'offline';
      emitStatus();
      return;
    }
    pushTimer = setTimeout(function () {
      pushTimer = null;
      syncNow({ requeue: true });
    }, typeof delayMs === 'number' ? delayMs : PUSH_DEBOUNCE_MS);
  }

  function syncOnFocus() {
    if (!readSession()) return;
    var now = Date.now();
    if (now - lastFocusSyncAt < FOCUS_COOLDOWN_MS) return;
    lastFocusSyncAt = now;
    return syncNow();
  }

  function signIn(email, password) {
    var cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password) {
      return Promise.reject(new Error('Enter both email and password.'));
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return Promise.reject(new Error('You are offline. Connect to the internet to sign in.'));
    }

    return fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY
      },
      body: JSON.stringify({ email: cleanEmail, password: password })
    }).catch(function (err) {
      if (isNetworkError(err)) {
        throw new Error('Could not reach Supabase. Check your connection.');
      }
      throw err;
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (payload) {
        if (!resp.ok) {
          throw new Error(payload.error_description || payload.msg || 'Invalid email or password.');
        }
        var normalized = normalizeSession(payload);
        var prevUserId = global.FinanceStore.getMeta('userId', '');
        var switchPromise = (prevUserId && prevUserId !== normalized.user.id)
          ? global.FinanceStore.clearUserData()
          : Promise.resolve();

        return switchPromise.then(function () {
          writeSession(normalized);
          return global.FinanceStore.setMeta('userId', normalized.user.id);
        }).then(function () {
          emitStatus();
          return normalized;
        });
      });
    });
  }

  function signOut() {
    if (pushTimer) {
      clearTimeout(pushTimer);
      pushTimer = null;
    }
    queuedSyncAgain = false;
    var session = readSession();
    var token = session && session.access_token;
    writeSession(null);
    state = 'idle';
    lastError = '';
    lastSyncedAt = '';
    lastItemErrors.clear();

    return global.FinanceStore.clearUserData().then(function () {
      emitStatus();
      if (token) {
        fetch(SUPABASE_URL + '/auth/v1/logout', {
          method: 'POST',
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: 'Bearer ' + token
          }
        }).catch(function () {});
      }
    });
  }

  function init() {
    lastSyncedAt = global.FinanceStore.getMeta('lastSyncedAt', '');
    global.FinanceStore.subscribe(function (reason) {
      if (reason === 'local_write' || reason === 'outbox_ack' || reason === 'outbox_discard' || reason === 'cleared') {
        emitStatus();
      }
    });
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('online', function () {
        lastFocusSyncAt = Date.now();
        syncNow({ requeue: true });
      });
      global.addEventListener('offline', function () {
        state = 'offline';
        emitStatus();
      });
      global.addEventListener('focus', function () {
        syncOnFocus();
      });
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
          if (pushTimer) {
            clearTimeout(pushTimer);
            pushTimer = null;
            syncNow({ keepalive: true });
          }
        } else if (document.visibilityState === 'visible') {
          syncOnFocus();
        }
      });
    }
    emitStatus();
    if (readSession()) {
      lastFocusSyncAt = Date.now();
      return syncNow();
    }
    return Promise.resolve({ ok: false, action: 'signed_out' });
  }

  global.FinanceSync = {
    getSession: readSession,
    getStatus: getStatus,
    onStatusChange: onStatusChange,
    init: init,
    signIn: signIn,
    signOut: signOut,
    syncNow: syncNow,
    schedulePush: schedulePush,
    syncOnFocus: syncOnFocus,
    getItemError: getItemError,
    getDependentOutboxCount: getDependentOutboxCount,
    retryOutboxItem: retryOutboxItem,
    discardOutboxItem: discardOutboxItem
  };
})(window);
