/* ==========================================================================
   FILE: js/store.js
   IndexedDB local store + atomic offline mutation outbox
   ========================================================================== */
(function (global) {
  'use strict';

  var DB_NAME = 'paisawise_finance_v1';
  var DB_VERSION = 2;
  var SNAPSHOTS = 'startup_cache';
  var LARGE_TABLES = ['finance_transactions', 'finance_transaction_tags'];
  var refreshTimers = {};
  var revision = 0;
  var opening = null;

  var SYNC_TABLES = [
    'finance_accounts',
    'finance_tags',
    'finance_transactions',
    'finance_transaction_tags',
    'finance_budgets',
    'finance_reminders',
    'finance_settings'
  ];

  // Push order respects composite foreign keys.
  var PUSH_ORDER = {
    finance_accounts: 1,
    finance_tags: 1,
    finance_transactions: 2,
    finance_transaction_tags: 3,
    finance_budgets: 3,
    finance_reminders: 4,
    finance_settings: 4
  };

  var db = null;
  var cache = {};
  var txTagLinksByTx = new Map(); // transaction_id -> Set<link_id>
  var outboxMap = new Map(); // key = table + ':' + id -> { key, table, id, payload, queuedAt }
  var metaMap = new Map();
  var listeners = [];

  SYNC_TABLES.forEach(function (t) {
    cache[t] = new Map();
  });

  function indexTxTagLink(row) {
    if (!row || !row.id || !row.transaction_id) return;
    var set = txTagLinksByTx.get(row.transaction_id);
    if (!set) {
      set = new Set();
      txTagLinksByTx.set(row.transaction_id, set);
    }
    set.add(row.id);
  }

  function getTxTagLinks(txId) {
    var set = txTagLinksByTx.get(txId);
    if (!set || set.size === 0) return [];
    var linkMap = cache.finance_transaction_tags;
    var out = [];
    set.forEach(function (linkId) {
      var row = linkMap.get(linkId);
      if (row) out.push(row);
    });
    return out;
  }

  function emitChange(reason) {
    revision++;
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](reason || 'change');
      } catch (e) {}
    }
  }

  function subscribe(fn) {
    if (typeof fn === 'function') listeners.push(fn);
  }

  function outboxKey(table, id) {
    return table + ':' + id;
  }

  function open(options) {
    if (opening) return opening;
    opening = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = function (event) {
        var database = event.target.result;
        SYNC_TABLES.forEach(function (name) {
          if (!database.objectStoreNames.contains(name)) {
            database.createObjectStore(name, { keyPath: 'id' });
          }
        });
        if (!database.objectStoreNames.contains(SNAPSHOTS)) {
          database.createObjectStore(SNAPSHOTS);
        }
        var transactions = req.transaction.objectStore('finance_transactions');
        if (!transactions.indexNames.contains('by_date')) {
          transactions.createIndex('by_date', 'occurred_on');
        }
        if (!database.objectStoreNames.contains('outbox')) {
          database.createObjectStore('outbox', { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta', { keyPath: 'key' });
        }
      };

      req.onsuccess = function (event) {
        db = event.target.result;
        db.onversionchange = function () {
          db.close();
          if (options && options.onVersionChange) options.onVersionChange();
        };
        loadAllIntoMemory(options).then(function () {
          resolve(db);
        }, reject);
      };

      req.onblocked = function () {
        if (options && options.onBlocked) options.onBlocked();
      };
      req.onerror = function () {
        reject(req.error || new Error('Failed to open local database.'));
      };
    });
    return opening;
  }

  // Invalidate in the same commit as the records, even in another tab.
  // A new generation also prevents an older reader from repopulating the cache.
  function writeTransaction(stores) {
    var changed = LARGE_TABLES.filter(function (name) { return stores.includes(name); });
    if (!changed.length) return db.transaction(stores, 'readwrite');
    var tx = db.transaction(stores.concat(SNAPSHOTS), 'readwrite');
    invalidateSnapshots(tx, changed);
    tx.addEventListener('complete', function () {
      changed.forEach(scheduleRefresh);
    });
    return tx;
  }

  function invalidateSnapshots(tx, changed) {
    var snapshots = tx.objectStore(SNAPSHOTS);
    changed.forEach(function (name) {
      snapshots.delete(name);
      snapshots.put(Date.now() + '-' + Math.random(), name + ':generation');
    });
  }

  function cacheable(size) {
    return size >= 500 && size <= 50000;
  }

  // Coalesce sync bursts. Read committed rows instead of copying a tab's
  // in-memory state, which may lack edits made in other open tabs.
  function scheduleRefresh(name) {
    clearTimeout(refreshTimers[name]);
    refreshTimers[name] = setTimeout(function () {
      if (!cacheable(cache[name].size)) return;
      try {
        var tx = db.transaction([name, SNAPSHOTS], 'readonly');
        readTable(tx, name).catch(function () {}); // Optional, retry on next open.
      } catch (err) {
        // Closed during an upgrade.
      }
    }, 2000);
  }

  function readKey(store, key) {
    return new Promise(function (resolve, reject) {
      var req = store.get(key);
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  // A single structured clone is much cheaper than thousands of IDB records.
  // Never make a successful read depend on space for this optional copy.
  function saveSnapshot(name, generation, rows) {
    if (!cacheable(rows.length)) return;
    try {
      var tx = db.transaction(SNAPSHOTS, 'readwrite');
      var store = tx.objectStore(SNAPSHOTS);
      var check = store.get(name + ':generation');
      check.onsuccess = function () {
        if (check.result === generation) store.put(rows, name);
      };
    } catch (err) {
      // A version change may already have closed this connection.
    }
  }

  function readTable(tx, name) {
    if (!LARGE_TABLES.includes(name)) return readAllFromStore(tx, name);
    var snapshots = tx.objectStore(SNAPSHOTS);
    return readKey(snapshots, name).then(function (rows) {
      if (Array.isArray(rows)) return rows;
      return readUncached(tx, name);
    });
  }

  function readUncached(tx, name) {
    return Promise.all([
      readKey(tx.objectStore(SNAPSHOTS), name + ':generation'),
      readAllFromStore(tx, name)
    ]).then(function (data) {
      saveSnapshot(name, data[0], data[1]);
      return data[1];
    });
  }

  function readAllFromStore(tx, storeName) {
    return new Promise(function (resolve, reject) {
      var req = tx.objectStore(storeName).getAll();
      req.onsuccess = function () {
        resolve(Array.isArray(req.result) ? req.result : []);
      };
      req.onerror = function () {
        reject(req.error);
      };
    });
  }

  // Read whole days so equal timestamps keep their primary-key tie order.
  // Include the previous month for budget rollover and the 30-day average.
  function readRecent(tx, options) {
    return new Promise(function (resolve, reject) {
      var index = tx.objectStore('finance_transactions').index('by_date');
      var req = index.openKeyCursor(null, 'prev');
      var advanced = false;
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () {
        var cursor = req.result;
        if (!cursor) return resolve([]);
        if (!advanced) {
          advanced = true;
          cursor.advance(64);
          return;
        }
        var start = cursor.key < options.since ? cursor.key : options.since;
        // Skip the preview if it would read a large chunk of history twice.
        var recent = index.getAll(IDBKeyRange.lowerBound(start), 1001);
        recent.onerror = function () { reject(recent.error); };
        recent.onsuccess = function () {
          resolve(recent.result.length > 1000 ? [] : recent.result);
        };
      };
    });
  }

  function loadAllIntoMemory(options) {
    return new Promise(function (resolve, reject) {
      var allStores = SYNC_TABLES.concat(['outbox', 'meta', SNAPSHOTS]);
      var tx = db.transaction(allStores, 'readonly');
      var preview = options && options.onRecent;
      var tasks = SYNC_TABLES.filter(function (t) {
        return !preview || t !== 'finance_transactions';
      }).map(function (t) {
        return readTable(tx, t).then(function (rows) {
          var map = new Map();
          if (t === 'finance_transaction_tags') txTagLinksByTx = new Map();
          for (var i = 0; i < rows.length; i++) {
            if (rows[i] && rows[i].id) {
              map.set(rows[i].id, rows[i]);
              if (t === 'finance_transaction_tags') indexTxTagLink(rows[i]);
            }
          }
          cache[t] = map;
        });
      });

      tasks.push(
        readAllFromStore(tx, 'outbox').then(function (items) {
          var map = new Map();
          for (var i = 0; i < items.length; i++) {
            if (items[i] && items[i].key) map.set(items[i].key, items[i]);
          }
          outboxMap = map;
        })
      );

      tasks.push(
        readAllFromStore(tx, 'meta').then(function (items) {
          var map = new Map();
          for (var i = 0; i < items.length; i++) {
            if (items[i] && items[i].key) map.set(items[i].key, items[i].value);
          }
          metaMap = map;
        })
      );

      var saved;
      if (preview) {
        tasks.push(readKey(tx.objectStore(SNAPSHOTS), 'finance_transactions').then(function (rows) {
          if (Array.isArray(rows)) {
            saved = rows;
            return;
          }
          return readRecent(tx, options).then(function (recent) {
            if (recent.filter(function (r) { return !r.deleted_at; }).length <= 50) return;
            recent.forEach(function (row) { cache.finance_transactions.set(row.id, row); });
          });
        }));
      }

      Promise.all(tasks).then(function () {
        if (!preview) return;
        // Queue the full snapshot in this same transaction before yielding.
        // This preserves unindexed legacy rows and the original iteration order.
        var full = saved ? Promise.resolve(saved) : readUncached(tx, 'finance_transactions');
        if (cache.finance_transactions.size) preview();
        return full.then(function (rows) {
          var map = new Map();
          rows.forEach(function (row) { if (row.id) map.set(row.id, row); });
          cache.finance_transactions = map;
          revision++;
        });
      }).then(resolve, reject);
    });
  }

  function getRows(table) {
    var map = cache[table];
    return map ? Array.from(map.values()) : [];
  }

  function getById(table, id) {
    var map = cache[table];
    return (map && id) ? (map.get(id) || null) : null;
  }

  function isPending(table, id) {
    return outboxMap.has(outboxKey(table, id));
  }

  function getPendingCount() {
    return outboxMap.size;
  }

  function getOutboxItem(key) {
    return outboxMap.get(key) || null;
  }

  function getOutboxSorted() {
    var items = Array.from(outboxMap.values());
    items.sort(function (a, b) {
      var pa = PUSH_ORDER[a.table] || 99;
      var pb = PUSH_ORDER[b.table] || 99;
      if (pa !== pb) return pa - pb;
      return (a.queuedAt || 0) - (b.queuedAt || 0);
    });
    return items;
  }

  function getMeta(key, fallback) {
    return metaMap.has(key) ? metaMap.get(key) : fallback;
  }

  function setMeta(key, value) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(['meta'], 'readwrite');
      tx.objectStore('meta').put({ key: key, value: value });
      tx.oncomplete = function () { metaMap.set(key, value); resolve(); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error || new Error('Local settings could not be saved.')); };
    });
  }

  function putManyLocalAndQueue(entries) {
    if (!entries || entries.length === 0) return Promise.resolve();
    var storeSet = { outbox: true };
    for (var i = 0; i < entries.length; i++) {
      storeSet[entries[i].table] = true;
    }
    var storeNames = Object.keys(storeSet);
    var nowMs = Date.now();
    var nowIso = new Date(nowMs).toISOString();

    var prepared = entries.map(function (entry, idx) {
      var record = Object.assign({}, entry.record);
      if (!record.updated_at) record.updated_at = nowIso;
      if (!record.created_at) record.created_at = record.updated_at;
      var key = outboxKey(entry.table, record.id);
      var outboxItem = {
        key: key,
        table: entry.table,
        id: record.id,
        payload: Object.assign({}, record),
        queuedAt: nowMs + idx
      };
      return { table: entry.table, record: record, key: key, outboxItem: outboxItem };
    });

    return new Promise(function (resolve, reject) {
      var tx = writeTransaction(storeNames);
      var outStore = tx.objectStore('outbox');

      for (var j = 0; j < prepared.length; j++) {
        var p = prepared[j];
        tx.objectStore(p.table).put(p.record);
        outStore.put(p.outboxItem);
      }

      tx.oncomplete = function () {
        for (var k = 0; k < prepared.length; k++) {
          var item = prepared[k];
          cache[item.table].set(item.record.id, item.record);
          if (item.table === 'finance_transaction_tags') indexTxTagLink(item.record);
          outboxMap.set(item.key, item.outboxItem);
        }
        emitChange('local_write');
        resolve();
      };

      tx.onerror = function () {
        reject(tx.error || new Error('Failed to save locally.'));
      };
    });
  }

  function putLocalAndQueue(table, record) {
    return putManyLocalAndQueue([{ table: table, record: record }]);
  }

  function applyRemoteRows(table, rows) {
    if (!rows || rows.length === 0) return Promise.resolve({ applied: 0 });
    var toPut = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || !row.id) continue;
      // Protect unpushed local changes from being overwritten during pull.
      if (outboxMap.has(outboxKey(table, row.id))) continue;
      // Skip rows already identical in memory (common due to 5s cursor overlap).
      var existing = cache[table].get(row.id);
      if (existing
        && existing.updated_at === row.updated_at
        && (existing.deleted_at || null) === (row.deleted_at || null)) {
        continue;
      }
      toPut.push(row);
    }
    if (toPut.length === 0) return Promise.resolve({ applied: 0 });

    return new Promise(function (resolve, reject) {
      var tx = writeTransaction([table]);
      var st = tx.objectStore(table);
      for (var j = 0; j < toPut.length; j++) {
        st.put(toPut[j]);
      }
      tx.oncomplete = function () {
        for (var k = 0; k < toPut.length; k++) {
          cache[table].set(toPut[k].id, toPut[k]);
          if (table === 'finance_transaction_tags') indexTxTagLink(toPut[k]);
        }
        emitChange('remote_pull');
        resolve({ applied: toPut.length });
      };
      tx.onerror = function () {
        reject(tx.error || new Error('Failed to apply remote rows.'));
      };
    });
  }

  function acknowledgeOutboxItem(key, expectedQueuedAt, serverRow, table) {
    var current = outboxMap.get(key);
    var stillSame = Boolean(current && current.queuedAt === expectedQueuedAt);
    var stores = stillSame && serverRow ? ['outbox', table] : ['outbox'];

    if (!stillSame) {
      // Record was edited again while push was in flight; keep newer outbox item.
      return Promise.resolve({ keptNewer: true });
    }

    var localId = current.id;
    var idChanged = Boolean(serverRow && serverRow.id && serverRow.id !== localId);

    return new Promise(function (resolve, reject) {
      var tx = writeTransaction(stores);
      tx.objectStore('outbox').delete(key);
      if (serverRow && serverRow.id) {
        if (idChanged) {
          tx.objectStore(table).delete(localId);
        }
        tx.objectStore(table).put(serverRow);
      }
      tx.oncomplete = function () {
        outboxMap.delete(key);
        if (serverRow && serverRow.id) {
          if (idChanged) {
            cache[table].delete(localId);
            if (table === 'finance_transaction_tags' && serverRow.transaction_id) {
              var oldSet = txTagLinksByTx.get(serverRow.transaction_id);
              if (oldSet) oldSet.delete(localId);
            }
          }
          cache[table].set(serverRow.id, serverRow);
          if (table === 'finance_transaction_tags') indexTxTagLink(serverRow);
        }
        emitChange('outbox_ack');
        resolve({ keptNewer: false });
      };
      tx.onerror = function () {
        reject(tx.error);
      };
    });
  }

  function removeOutboxAndReplace(key, table, localId, serverRow) {
    var hasTable = Boolean(table && cache[table]);
    var stores = hasTable ? ['outbox', table] : ['outbox'];

    return new Promise(function (resolve, reject) {
      var tx = writeTransaction(stores);
      tx.objectStore('outbox').delete(key);
      if (hasTable) {
        if (serverRow && serverRow.id) {
          if (serverRow.id !== localId) tx.objectStore(table).delete(localId);
          tx.objectStore(table).put(serverRow);
        } else if (localId) {
          tx.objectStore(table).delete(localId);
        }
      }
      tx.oncomplete = function () {
        outboxMap.delete(key);
        if (hasTable) {
          if (serverRow && serverRow.id) {
            if (serverRow.id !== localId) {
              cache[table].delete(localId);
            }
            cache[table].set(serverRow.id, serverRow);
            if (table === 'finance_transaction_tags') indexTxTagLink(serverRow);
          } else if (localId) {
            var oldRow = cache[table].get(localId);
            cache[table].delete(localId);
            if (table === 'finance_transaction_tags' && oldRow && oldRow.transaction_id) {
              var oldSet = txTagLinksByTx.get(oldRow.transaction_id);
              if (oldSet) oldSet.delete(localId);
            }
          }
        }
        emitChange('outbox_discard');
        resolve();
      };
      tx.onerror = function () {
        reject(tx.error || new Error('Failed to discard pending change.'));
      };
    });
  }

  function clearUserData() {
    var allStores = SYNC_TABLES.concat(['outbox', 'meta', SNAPSHOTS]);
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(allStores, 'readwrite');
      for (var i = 0; i < allStores.length; i++) {
        tx.objectStore(allStores[i]).clear();
      }
      invalidateSnapshots(tx, LARGE_TABLES);
      tx.oncomplete = function () {
        SYNC_TABLES.forEach(function (t) { cache[t].clear(); });
        txTagLinksByTx.clear();
        outboxMap.clear();
        metaMap.clear();
        emitChange('cleared');
        resolve();
      };
      tx.onerror = function () {
        reject(tx.error);
      };
    });
  }

  global.FinanceStore = {
    SYNC_TABLES: SYNC_TABLES,
    open: open,
    getRevision: function () { return revision; },
    subscribe: subscribe,
    getRows: getRows,
    getById: getById,
    getTxTagLinks: getTxTagLinks,
    isPending: isPending,
    getPendingCount: getPendingCount,
    getOutboxItem: getOutboxItem,
    getOutboxSorted: getOutboxSorted,
    getMeta: getMeta,
    setMeta: setMeta,
    putLocalAndQueue: putLocalAndQueue,
    putManyLocalAndQueue: putManyLocalAndQueue,
    applyRemoteRows: applyRemoteRows,
    acknowledgeOutboxItem: acknowledgeOutboxItem,
    removeOutboxAndReplace: removeOutboxAndReplace,
    clearUserData: clearUserData
  };
})(window);
