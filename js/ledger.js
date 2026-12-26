/* ==========================================================================
   FILE: js/ledger.js
   Pure finance calculations: balances, ordered tags (first = main), summaries
   ========================================================================== */
(function (global) {
  'use strict';

  function sortByOrderThenName(a, b) {
    var oa = Number(a.sort_order) || 0;
    var ob = Number(b.sort_order) || 0;
    if (oa !== ob) return oa - ob;
    return String(a.name || '').localeCompare(String(b.name || ''));
  }

  function getActiveAccounts(store) {
    return store.getRows('finance_accounts')
      .filter(function (a) { return !a.deleted_at; })
      .sort(sortByOrderThenName);
  }

  function getActiveTags(store) {
    return store.getRows('finance_tags')
      .filter(function (t) { return !t.deleted_at; })
      .sort(sortByOrderThenName);
  }

  function findAccountByName(store, name, excludeId) {
    var key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    var rows = getActiveAccounts(store);
    for (var i = 0; i < rows.length; i++) {
      if (excludeId && rows[i].id === excludeId) continue;
      if (String(rows[i].name || '').trim().toLowerCase() === key) return rows[i];
    }
    return null;
  }

  function findTagByName(store, name, excludeId) {
    var key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    var rows = getActiveTags(store);
    for (var i = 0; i < rows.length; i++) {
      if (excludeId && rows[i].id === excludeId) continue;
      if (String(rows[i].name || '').trim().toLowerCase() === key) return rows[i];
    }
    return null;
  }

  function getActiveTransactions(store) {
    return store.getRows('finance_transactions')
      .filter(function (t) { return !t.deleted_at; });
  }

  function computeAllAccountBalances(store) {
    var balances = new Map();
    var accounts = store.getRows('finance_accounts');
    for (var i = 0; i < accounts.length; i++) {
      balances.set(accounts[i].id, Number(accounts[i].opening_balance_paise) || 0);
    }
    var txs = getActiveTransactions(store);
    for (var j = 0; j < txs.length; j++) {
      var tx = txs[j];
      var amt = Number(tx.amount_paise) || 0;
      if (tx.type === 'income') {
        if (balances.has(tx.account_id)) balances.set(tx.account_id, balances.get(tx.account_id) + amt);
      } else if (tx.type === 'expense') {
        if (balances.has(tx.account_id)) balances.set(tx.account_id, balances.get(tx.account_id) - amt);
      } else if (tx.type === 'transfer') {
        if (balances.has(tx.account_id)) balances.set(tx.account_id, balances.get(tx.account_id) - amt);
        if (tx.to_account_id && balances.has(tx.to_account_id)) {
          balances.set(tx.to_account_id, balances.get(tx.to_account_id) + amt);
        }
      }
    }
    return balances;
  }

  function computeAccountBalance(store, accountId) {
    var map = computeAllAccountBalances(store);
    return map.has(accountId) ? map.get(accountId) : 0;
  }

  function getTxTagLinksAll(store, txId) {
    if (typeof store.getTxTagLinks === 'function') {
      return store.getTxTagLinks(txId);
    }
    return store.getRows('finance_transaction_tags')
      .filter(function (link) { return link.transaction_id === txId; });
  }

  // Returns active tags ordered by position ASC; index 0 is the MAIN tag.
  function getTransactionTags(store, txId) {
    var links = getTxTagLinksAll(store, txId)
      .filter(function (link) { return !link.deleted_at; })
      .sort(function (a, b) {
        var pa = Number(a.position) || 0;
        var pb = Number(b.position) || 0;
        if (pa !== pb) return pa - pb;
        return String(a.updated_at || '').localeCompare(String(b.updated_at || ''));
      });

    var result = [];
    for (var i = 0; i < links.length; i++) {
      var tag = store.getById('finance_tags', links[i].tag_id);
      if (!tag) continue;
      result.push({
        linkId: links[i].id,
        tagId: tag.id,
        name: tag.name,
        position: i,
        isMain: i === 0,
        archived: Boolean(tag.deleted_at)
      });
    }
    return result;
  }

  function getMainTag(store, txId) {
    var tags = getTransactionTags(store, txId);
    return tags.length > 0 ? tags[0] : null;
  }

  function isTransactionPending(store, txId) {
    if (store.isPending('finance_transactions', txId)) return true;
    var links = getTxTagLinksAll(store, txId);
    for (var i = 0; i < links.length; i++) {
      if (store.isPending('finance_transaction_tags', links[i].id)) return true;
    }
    return false;
  }

  function sortTransactionsDesc(a, b) {
    if (a.occurred_on !== b.occurred_on) {
      return a.occurred_on < b.occurred_on ? 1 : -1;
    }
    var ta = Date.parse(a.occurred_at) || 0;
    var tb = Date.parse(b.occurred_at) || 0;
    if (ta !== tb) return tb - ta;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  }

  function getTransactionsForDate(store, dateStr) {
    return getActiveTransactions(store)
      .filter(function (tx) { return tx.occurred_on === dateStr; })
      .sort(sortTransactionsDesc);
  }

  function summarizeDay(store, dateStr) {
    var txs = getTransactionsForDate(store, dateStr);
    var spentPaise = 0;
    var incomePaise = 0;
    var transferPaise = 0;
    var byTagMap = new Map();

    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      var amt = Number(tx.amount_paise) || 0;
      if (tx.type === 'expense') {
        spentPaise += amt;
        // Only the FIRST (main) tag counts in breakdowns and budgets.
        var main = getMainTag(store, tx.id);
        var key = main ? main.tagId : '__untagged__';
        var label = main ? main.name : 'Untagged';
        var existing = byTagMap.get(key) || { tagId: main ? main.tagId : null, name: label, amountPaise: 0, count: 0 };
        existing.amountPaise += amt;
        existing.count += 1;
        byTagMap.set(key, existing);
      } else if (tx.type === 'income') {
        incomePaise += amt;
      } else if (tx.type === 'transfer') {
        transferPaise += amt;
      }
    }

    var byMainTag = Array.from(byTagMap.values()).sort(function (a, b) {
      if (b.amountPaise !== a.amountPaise) return b.amountPaise - a.amountPaise;
      return a.name.localeCompare(b.name);
    });

    return {
      transactions: txs,
      count: txs.length,
      spentPaise: spentPaise,
      incomePaise: incomePaise,
      transferPaise: transferPaise,
      byMainTag: byMainTag
    };
  }

  function getTransactionsForMonth(store, monthStr) {
    var prefix = monthStr + '-';
    return getActiveTransactions(store)
      .filter(function (tx) { return String(tx.occurred_on || '').indexOf(prefix) === 0; })
      .sort(sortTransactionsDesc);
  }

  function summarizeMonth(store, monthStr) {
    var txs = getTransactionsForMonth(store, monthStr);
    var incomePaise = 0;
    var expensePaise = 0;
    var transferPaise = 0;
    var largestExpense = null;
    var byTagMap = new Map();
    var allMainTagIds = new Set();
    var byPaymentMode = { upi: 0, cash: 0, card: 0 };
    var dailyExpenseMap = new Map();
    var accountIdsInMonth = new Set();

    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      var amt = Number(tx.amount_paise) || 0;
      if (tx.account_id) accountIdsInMonth.add(tx.account_id);
      if (tx.to_account_id) accountIdsInMonth.add(tx.to_account_id);
      if (tx.type === 'income') {
        incomePaise += amt;
        var incMain = getMainTag(store, tx.id);
        if (incMain) allMainTagIds.add(incMain.tagId);
      } else if (tx.type === 'expense') {
        expensePaise += amt;
        var pm = (tx.payment_mode === 'cash' || tx.payment_mode === 'card') ? tx.payment_mode : 'upi';
        byPaymentMode[pm] += amt;
        if (tx.occurred_on) {
          dailyExpenseMap.set(tx.occurred_on, (dailyExpenseMap.get(tx.occurred_on) || 0) + amt);
        }
        if (!largestExpense || amt > (Number(largestExpense.amount_paise) || 0)) {
          largestExpense = tx;
        }
        // Only the FIRST (main) tag counts in spending percentages and budgets.
        var main = getMainTag(store, tx.id);
        var key = main ? main.tagId : '__untagged__';
        var label = main ? main.name : 'Untagged';
        if (main) allMainTagIds.add(main.tagId);
        var entry = byTagMap.get(key) || {
          tagId: main ? main.tagId : null,
          name: label,
          amountPaise: 0,
          count: 0,
          pct: 0
        };
        entry.amountPaise += amt;
        entry.count += 1;
        byTagMap.set(key, entry);
      } else if (tx.type === 'transfer') {
        transferPaise += amt;
      }
    }

    var spendingByTag = Array.from(byTagMap.values()).map(function (row) {
      row.pct = expensePaise > 0 ? Math.round((row.amountPaise / expensePaise) * 100) : 0;
      return row;
    }).sort(function (a, b) {
      if (b.amountPaise !== a.amountPaise) return b.amountPaise - a.amountPaise;
      return a.name.localeCompare(b.name);
    });

    var mParts = String(monthStr || '').split('-');
    var mYear = parseInt(mParts[0], 10) || 2026;
    var mNum = parseInt(mParts[1], 10) || 1;
    var daysInMonth = new Date(Date.UTC(mYear, mNum, 0)).getUTCDate();
    var dailySeries = [];
    var peakDay = null;
    for (var day = 1; day <= daysInMonth; day++) {
      var ds = mYear + '-' + (mNum < 10 ? '0' + mNum : mNum) + '-' + (day < 10 ? '0' + day : day);
      var dayAmt = dailyExpenseMap.get(ds) || 0;
      var point = { day: day, date: ds, expensePaise: dayAmt };
      dailySeries.push(point);
      if (dayAmt > 0 && (!peakDay || dayAmt > peakDay.expensePaise)) {
        peakDay = point;
      }
    }

    return {
      month: monthStr,
      daysInMonth: daysInMonth,
      transactions: txs,
      incomePaise: incomePaise,
      expensePaise: expensePaise,
      transferPaise: transferPaise,
      netPaise: incomePaise - expensePaise,
      topCategory: spendingByTag.length > 0 ? spendingByTag[0] : null,
      largestExpense: largestExpense,
      byPaymentMode: byPaymentMode,
      dailySeries: dailySeries,
      peakDay: peakDay,
      spendingByTag: spendingByTag,
      byTagMap: byTagMap,
      mainTagIds: allMainTagIds,
      accountIdsInMonth: accountIdsInMonth
    };
  }

  function groupTransactionsByDay(transactions) {
    var map = new Map();
    for (var i = 0; i < transactions.length; i++) {
      var tx = transactions[i];
      var d = tx.occurred_on || '';
      var group = map.get(d);
      if (!group) {
        group = { date: d, expensePaise: 0, incomePaise: 0, transactions: [] };
        map.set(d, group);
      }
      var amt = Number(tx.amount_paise) || 0;
      if (tx.type === 'expense') group.expensePaise += amt;
      else if (tx.type === 'income') group.incomePaise += amt;
      group.transactions.push(tx);
    }
    return Array.from(map.values()).sort(function (a, b) {
      return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0);
    });
  }

  function findBudgetRow(store, tagId, monthStr) {
    var rows = store.getRows('finance_budgets');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].tag_id === tagId && rows[i].month === monthStr) return rows[i];
    }
    return null;
  }

  function getActiveBudgetsForMonth(store, monthStr) {
    return store.getRows('finance_budgets')
      .filter(function (b) { return !b.deleted_at && b.month === monthStr; });
  }

  function summarizeBudgets(store, monthStr) {
    var monthSum = summarizeMonth(store, monthStr);
    var active = getActiveBudgetsForMonth(store, monthStr);
    var totalBudgetedPaise = 0;
    var totalSpentAgainstBudgetsPaise = 0;
    var overCount = 0;

    var items = active.map(function (b) {
      var tag = store.getById('finance_tags', b.tag_id);
      var tagName = tag ? tag.name : 'Unknown tag';
      var spentEntry = monthSum.byTagMap.get(b.tag_id);
      var spentPaise = spentEntry ? spentEntry.amountPaise : 0;
      var limitPaise = Number(b.limit_paise) || 0;
      var pct = limitPaise > 0 ? Math.round((spentPaise / limitPaise) * 100) : 0;
      var isOver = spentPaise > limitPaise;
      var diff = limitPaise - spentPaise;

      totalBudgetedPaise += limitPaise;
      totalSpentAgainstBudgetsPaise += spentPaise;
      if (isOver) overCount += 1;

      return {
        id: b.id,
        tagId: b.tag_id,
        tagName: tagName,
        archivedTag: Boolean(tag && tag.deleted_at),
        month: b.month,
        limitPaise: limitPaise,
        spentPaise: spentPaise,
        pct: pct,
        remainingPaise: diff > 0 ? diff : 0,
        overByPaise: diff < 0 ? -diff : 0,
        isOver: isOver,
        pending: store.isPending('finance_budgets', b.id)
      };
    }).sort(function (a, b) {
      if (a.isOver !== b.isOver) return a.isOver ? -1 : 1;
      if (b.pct !== a.pct) return b.pct - a.pct;
      return a.tagName.localeCompare(b.tagName);
    });

    var overallPct = totalBudgetedPaise > 0
      ? Math.round((totalSpentAgainstBudgetsPaise / totalBudgetedPaise) * 100)
      : 0;

    return {
      month: monthStr,
      items: items,
      totalBudgetedPaise: totalBudgetedPaise,
      totalSpentPaise: totalSpentAgainstBudgetsPaise,
      overallPct: overallPct,
      overCount: overCount
    };
  }

  function csvEscapeText(val) {
    var s = String(val === null || val === undefined ? '' : val);
    // Neutralize spreadsheet formula injection even after leading whitespace.
    if (/^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function buildCsv(store, format) {
    var txs = getActiveTransactions(store).slice().sort(sortTransactionsDesc);
    var header = [
      'Date (IST)', 'Time (IST)', 'Type', 'Payment Mode',
      'Description', 'Amount (INR)', 'Account', 'To Account',
      'Main Tag', 'All Tags'
    ];
    var lines = [header.join(',')];

    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      var acct = store.getById('finance_accounts', tx.account_id);
      var toAcct = tx.to_account_id ? store.getById('finance_accounts', tx.to_account_id) : null;
      var tags = getTransactionTags(store, tx.id);
      var mainTag = tags.length > 0 ? tags[0].name : '';
      var allTags = tags.map(function (t) { return t.name; }).join('; ');
      var amtStr = format.paiseToInputString(tx.amount_paise);
      var timeStr = tx.occurred_at ? format.toIstTime(tx.occurred_at) : '';
      var modeStr = tx.type === 'transfer' ? '' : format.paymentModeLabel(tx.payment_mode || 'upi');

      lines.push([
        csvEscapeText(tx.occurred_on || ''),
        csvEscapeText(timeStr),
        csvEscapeText(tx.type || ''),
        csvEscapeText(modeStr),
        csvEscapeText(tx.description || ''),
        amtStr,
        csvEscapeText(acct ? acct.name : ''),
        csvEscapeText(toAcct ? toAcct.name : ''),
        csvEscapeText(mainTag),
        csvEscapeText(allTags)
      ].join(','));
    }

    return lines.join('\r\n');
  }

  function buildBackupJson(store) {
    var tables = store.SYNC_TABLES;
    var data = {};
    var counts = {};
    var total = 0;
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i];
      var rows = store.getRows(t).filter(function (r) { return r && !r.deleted_at; });
      data[t] = rows;
      counts[t] = rows.length;
      total += rows.length;
    }
    return {
      app: 'paisawise',
      version: 1,
      exportedAt: new Date().toISOString(),
      counts: counts,
      totalRecords: total,
      data: data
    };
  }

  global.FinanceLedger = {
    getActiveAccounts: getActiveAccounts,
    getActiveTags: getActiveTags,
    findAccountByName: findAccountByName,
    findTagByName: findTagByName,
    getActiveTransactions: getActiveTransactions,
    computeAllAccountBalances: computeAllAccountBalances,
    computeAccountBalance: computeAccountBalance,
    getTxTagLinksAll: getTxTagLinksAll,
    getTransactionTags: getTransactionTags,
    getMainTag: getMainTag,
    isTransactionPending: isTransactionPending,
    getTransactionsForDate: getTransactionsForDate,
    getTransactionsForMonth: getTransactionsForMonth,
    summarizeDay: summarizeDay,
    summarizeMonth: summarizeMonth,
    groupTransactionsByDay: groupTransactionsByDay,
    findBudgetRow: findBudgetRow,
    getActiveBudgetsForMonth: getActiveBudgetsForMonth,
    summarizeBudgets: summarizeBudgets,
    buildCsv: buildCsv,
    buildBackupJson: buildBackupJson,
    sortTransactionsDesc: sortTransactionsDesc
  };
})(window);
