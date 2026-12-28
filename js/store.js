/* ==========================================================================
   FILE: js/store.js
   IndexedDB local store + atomic offline mutation outbox
   ========================================================================== */
(function (global) {
  'use strict';

  var DB_NAME = 'paisawise_finance_v1';
  var DB_VERSION = 1;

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

  function open() {
    if (db) return Promise.resolve(db);
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = function (event) {
        var database = event.target.result;
        SYNC_TABLES.forEach(function (name) {
          if (!database.objectStoreNames.contains(name)) {
            database.createObjectStore(name, { keyPath: 'id' });
          }
        });
        if (!database.objectStoreNames.contains('outbox')) {
          database.createObjectStore('outbox', { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta', { keyPath: 'key' });
        }
      };

      req.onsuccess = function (event) {
        db = event.target.result;
        loadAllIntoMemory().then(function () {
          resolve(db);
        }, reject);
      };

      req.onerror = function () {
        reject(req.error || new Error('Failed to open local database.'));
      };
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

  function loadAllIntoMemory() {
    return new Promise(function (resolve, reject) {
      var allStores = SYNC_TABLES.concat(['outbox', 'meta']);
      var tx = db.transaction(allStores, 'readonly');
      var tasks = SYNC_TABLES.map(function (t) {
        return readAllFromStore(tx, t).then(function (rows) {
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

      Promise.all(tasks).then(resolve, reject);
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
    metaMap.set(key, value);
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(['meta'], 'readwrite');
      tx.objectStore('meta').put({ key: key, value: value });
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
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
      var tx = db.transaction(storeNames, 'readwrite');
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
      var tx = db.transaction([table], 'readwrite');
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
      var tx = db.transaction(stores, 'readwrite');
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
      var tx = db.transaction(stores, 'readwrite');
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
    var allStores = SYNC_TABLES.concat(['outbox', 'meta']);
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(allStores, 'readwrite');
      for (var i = 0; i < allStores.length; i++) {
        tx.objectStore(allStores[i]).clear();
      }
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
