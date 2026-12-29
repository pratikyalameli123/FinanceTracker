/* ==========================================================================
   FILE: js/ledger.js
   Pure finance calculations: balances, ordered tags (first = main), summaries
   ========================================================================== */
(function (global) {
  'use strict';

  // Keep a bounded set of computed values per store. The revision changes
  // before subscribers run, including on remote merges, undo and sign-out.
  var derived = new WeakMap();
  function memo(store, key, compute) {
    if (!store.getRevision) return compute();
    var revision = store.getRevision();
    var entry = derived.get(store);
    if (!entry || entry.revision !== revision) {
      entry = { revision: revision, values: new Map() };
      derived.set(store, entry);
    }
    var values = entry.values;
    if (!values.has(key)) {
      var result = compute();
      if (values.size >= 24) values.delete(values.keys().next().value);
      values.set(key, result);
    }
    return values.get(key);
  }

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
    return new Map(memo(store, 'balances', function () {
      return calculateBalances(store);
    }));
  }

  function calculateBalances(store) {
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

  // Keep only the newest entries. Insert after equal keys to match stable sort.
  function getRecentTransactions(store, limit) {
    return memo(store, 'recent:' + limit, function () {
      return calculateRecentTransactions(store, limit);
    });
  }

  function calculateRecentTransactions(store, limit) {
    var recent = [];
    var count = 0;
    store.getRows('finance_transactions').forEach(function (tx) {
      if (tx.deleted_at) return;
      count++;
      if (limit <= 0) return;
      if (recent.length === limit && sortTransactionsDesc(tx, recent[limit - 1]) >= 0) return;
      var lo = 0;
      var hi = recent.length;
      while (lo < hi) {
        var mid = (lo + hi) >>> 1;
        if (sortTransactionsDesc(tx, recent[mid]) < 0) hi = mid;
        else lo = mid + 1;
      }
      recent.splice(lo, 0, tx);
      if (recent.length > limit) recent.pop();
    });
    return { rows: recent, hasMore: count > limit };
  }

  function getTransactionsForDate(store, dateStr) {
    return getActiveTransactions(store)
      .filter(function (tx) { return tx.occurred_on === dateStr; })
      .sort(sortTransactionsDesc);
  }

  function summarizeDay(store, dateStr) {
    return memo(store, 'day:' + dateStr, function () {
      return buildDay(store, dateStr);
    });
  }

  function buildDay(store, dateStr) {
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
    return memo(store, 'month:' + monthStr, function () {
      return buildMonth(store, monthStr);
    });
  }

  function buildMonth(store, monthStr) {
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
      var txAllTags = tx.type === 'transfer' ? [] : getTransactionTags(store, tx.id);
      if (tx.type === 'income') {
        incomePaise += amt;
        var incMain = txAllTags.length > 0 ? txAllTags[0] : null;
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
        var main = txAllTags.length > 0 ? txAllTags[0] : null;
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

  function get30DayDailyAverage(store, todayStr, format) {
    return memo(store, 'average:' + todayStr, function () {
      return calculate30DayDailyAverage(store, todayStr, format);
    });
  }

  function calculate30DayDailyAverage(store, todayStr, format) {
    var startStr = format.addDays(todayStr, -29);
    var txs = getActiveTransactions(store);
    var total = 0;
    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      if (tx.type !== 'expense') continue;
      if (tx.occurred_on >= startStr && tx.occurred_on <= todayStr) {
        total += Number(tx.amount_paise) || 0;
      }
    }
    return Math.round(total / 30);
  }

  function computeMonthOverMonthDeltas(store, monthStr, format, curSummary) {
    var prevMonth = format.shiftMonth(monthStr, -1);
    var prevSum = summarizeMonth(store, prevMonth);
    var expensePct = prevSum.expensePaise > 0
      ? Math.round(((curSummary.expensePaise - prevSum.expensePaise) / prevSum.expensePaise) * 100)
      : null;
    var byTagPct = {};
    prevSum.byTagMap.forEach(function (prevEntry, key) {
      if (prevEntry.amountPaise <= 0) return;
      var curEntry = curSummary.byTagMap.get(key);
      var curAmt = curEntry ? curEntry.amountPaise : 0;
      byTagPct[key] = Math.round(((curAmt - prevEntry.amountPaise) / prevEntry.amountPaise) * 100);
    });
    return {
      prevMonth: prevMonth,
      prevExpensePaise: prevSum.expensePaise,
      expensePct: expensePct,
      byTagPct: byTagPct
    };
  }

  function findDuplicateCandidates(store, draft) {
    if (!draft || !draft.amountPaise || !draft.date || !draft.accountId) return [];
    var targetAmt = Number(draft.amountPaise);
    var txs = getActiveTransactions(store);
    var out = [];
    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      if (tx.occurred_on !== draft.date) continue;
      if (Number(tx.amount_paise) !== targetAmt) continue;
      if (draft.excludeId && tx.id === draft.excludeId) continue;
      if (tx.type === draft.type && tx.account_id === draft.accountId) {
        out.push(tx);
      }
    }
    return out;
  }

  function getAccountUsageCount(store, accountId) {
    if (!accountId) return 0;
    var txs = getActiveTransactions(store);
    var count = 0;
    for (var i = 0; i < txs.length; i++) {
      if (txs[i].account_id === accountId || txs[i].to_account_id === accountId) count++;
    }
    return count;
  }

  function getTagUsageCount(store, tagId) {
    if (!tagId) return 0;
    var links = store.getRows('finance_transaction_tags');
    var seenTx = new Set();
    for (var i = 0; i < links.length; i++) {
      var l = links[i];
      if (l.deleted_at || l.tag_id !== tagId) continue;
      var tx = store.getById('finance_transactions', l.transaction_id);
      if (tx && !tx.deleted_at) seenTx.add(l.transaction_id);
    }
    return seenTx.size;
  }

  function searchAllTransactions(store, query, format, limit) {
    var q = String(query || '').trim().toLowerCase();
    var maxItems = limit || 12;
    if (!q) return [];
    var txs = getActiveTransactions(store).slice().sort(sortTransactionsDesc);
    var out = [];
    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      var acct = store.getById('finance_accounts', tx.account_id);
      var toAcct = tx.to_account_id ? store.getById('finance_accounts', tx.to_account_id) : null;
      var tags = getTransactionTags(store, tx.id).map(function (t) { return t.name; }).join(' ');
      var haystack = [
        tx.description || '',
        acct ? acct.name : '',
        toAcct ? toAcct.name : '',
        tx.type || '',
        tx.type === 'transfer' ? '' : format.paymentModeLabel(tx.payment_mode || 'upi'),
        tags,
        tx.occurred_on || '',
        format.paiseToInputString(tx.amount_paise)
      ].join(' ').toLowerCase();
      if (haystack.indexOf(q) !== -1) {
        out.push(tx);
        if (out.length >= maxItems) break;
      }
    }
    return out;
  }

  function getMonthHeatmapCells(monthStr, dailySeries) {
    var parts = String(monthStr || '').split('-');
    var y = parseInt(parts[0], 10) || 2026;
    var m = parseInt(parts[1], 10) || 1;
    // Monday-first weekday offset (0=Mon .. 6=Sun)
    var firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    var offset = (firstDow + 6) % 7;
    var maxDaily = 0;
    for (var i = 0; i < dailySeries.length; i++) {
      if (dailySeries[i].expensePaise > maxDaily) maxDaily = dailySeries[i].expensePaise;
    }
    var cells = [];
    for (var pad = 0; pad < offset; pad++) cells.push({ empty: true });
    for (var j = 0; j < dailySeries.length; j++) {
      var pt = dailySeries[j];
      var level = 0;
      if (pt.expensePaise > 0 && maxDaily > 0) {
        var ratio = pt.expensePaise / maxDaily;
        if (ratio >= 0.75) level = 4;
        else if (ratio >= 0.45) level = 3;
        else if (ratio >= 0.2) level = 2;
        else level = 1;
      }
      cells.push({ empty: false, day: pt.day, date: pt.date, expensePaise: pt.expensePaise, level: level });
    }
    return cells;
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

  // Single-pass O(N) period summary across all 12 months (avoids 12 full scans).
  function summarizePeriod(store, monthsList, format) {
    return memo(store, 'period:' + monthsList.join(','), function () {
      return buildPeriod(store, monthsList, format);
    });
  }

  function buildPeriod(store, monthsList, format) {
    var byMonth = {};
    var months = [];
    for (var mi = 0; mi < monthsList.length; mi++) {
      var mk = monthsList[mi];
      var pt = {
        month: mk,
        shortLabel: format.formatShortMonth(mk),
        incomePaise: 0,
        expensePaise: 0,
        transferPaise: 0,
        netPaise: 0,
        savingsRatePct: null,
        txCount: 0
      };
      byMonth[mk] = pt;
      months.push(pt);
    }

    var totalIncomePaise = 0;
    var totalExpensePaise = 0;
    var totalTransferPaise = 0;
    var byTagMap = new Map();
    var byPaymentMode = { upi: 0, cash: 0, card: 0 };

    var allTxs = getActiveTransactions(store);
    for (var i = 0; i < allTxs.length; i++) {
      var tx = allTxs[i];
      var mKey = String(tx.occurred_on || '').slice(0, 7);
      var bucket = byMonth[mKey];
      if (!bucket) continue;
      var amt = Number(tx.amount_paise) || 0;
      bucket.txCount += 1;

      if (tx.type === 'income') {
        bucket.incomePaise += amt;
        totalIncomePaise += amt;
      } else if (tx.type === 'expense') {
        bucket.expensePaise += amt;
        totalExpensePaise += amt;
        var pm = (tx.payment_mode === 'cash' || tx.payment_mode === 'card') ? tx.payment_mode : 'upi';
        byPaymentMode[pm] += amt;
        var main = getMainTag(store, tx.id);
        var key = main ? main.tagId : '__untagged__';
        var label = main ? main.name : 'Untagged';
        var existing = byTagMap.get(key) || {
          tagId: main ? main.tagId : null,
          name: label,
          amountPaise: 0,
          count: 0,
          pct: 0
        };
        existing.amountPaise += amt;
        existing.count += 1;
        byTagMap.set(key, existing);
      } else if (tx.type === 'transfer') {
        bucket.transferPaise += amt;
        totalTransferPaise += amt;
      }
    }

    var highestSpendMonth = null;
    var bestSavingMonth = null;
    var activeMonthsCount = 0;
    var nowParts = format.istNowParts();
    var elapsedMonths = 0;

    for (var j = 0; j < months.length; j++) {
      var point = months[j];
      point.netPaise = point.incomePaise - point.expensePaise;
      point.savingsRatePct = point.incomePaise > 0
        ? Math.round((point.netPaise / point.incomePaise) * 100)
        : null;
      if (point.month <= nowParts.month) elapsedMonths += 1;
      if (point.expensePaise > 0 || point.incomePaise > 0) activeMonthsCount += 1;
      if (point.expensePaise > 0 && (!highestSpendMonth || point.expensePaise > highestSpendMonth.expensePaise)) {
        highestSpendMonth = point;
      }
      if ((point.incomePaise > 0 || point.expensePaise > 0) && (!bestSavingMonth || point.netPaise > bestSavingMonth.netPaise)) {
        bestSavingMonth = point;
      }
    }

    var spendingByTag = Array.from(byTagMap.values()).map(function (row) {
      row.pct = totalExpensePaise > 0 ? Math.round((row.amountPaise / totalExpensePaise) * 100) : 0;
      return row;
    }).sort(function (a, b) {
      if (b.amountPaise !== a.amountPaise) return b.amountPaise - a.amountPaise;
      return a.name.localeCompare(b.name);
    });

    var totalNetPaise = totalIncomePaise - totalExpensePaise;
    var overallSavingsRatePct = totalIncomePaise > 0
      ? Math.round((totalNetPaise / totalIncomePaise) * 100)
      : null;
    var denom = elapsedMonths > 0 ? elapsedMonths : Math.max(1, activeMonthsCount);
    var avgMonthlySpendPaise = denom > 0 ? Math.round(totalExpensePaise / denom) : 0;

    return {
      months: months,
      totalIncomePaise: totalIncomePaise,
      totalExpensePaise: totalExpensePaise,
      totalTransferPaise: totalTransferPaise,
      totalNetPaise: totalNetPaise,
      overallSavingsRatePct: overallSavingsRatePct,
      avgMonthlySpendPaise: avgMonthlySpendPaise,
      highestSpendMonth: highestSpendMonth,
      bestSavingMonth: bestSavingMonth,
      byPaymentMode: byPaymentMode,
      spendingByTag: spendingByTag
    };
  }

  function getDescriptionSuggestions(store, txType, query, limit) {
    var maxItems = limit || 6;
    var q = String(query || '').trim().toLowerCase();
    var txs = getActiveTransactions(store)
      .filter(function (tx) { return tx.type === txType && String(tx.description || '').trim(); })
      .sort(sortTransactionsDesc);

    var byKey = new Map();
    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      var desc = String(tx.description || '').trim();
      var key = desc.toLowerCase();
      if (q && key.indexOf(q) === -1) continue;
      if (byKey.has(key)) {
        byKey.get(key).count += 1;
        continue;
      }
      var acct = store.getById('finance_accounts', tx.account_id);
      var toAcct = tx.to_account_id ? store.getById('finance_accounts', tx.to_account_id) : null;
      var activeTags = getTransactionTags(store, tx.id).filter(function (t) { return !t.archived; });
      byKey.set(key, {
        description: desc,
        accountId: (acct && !acct.deleted_at) ? acct.id : '',
        accountName: (acct && !acct.deleted_at) ? acct.name : '',
        toAccountId: (toAcct && !toAcct.deleted_at) ? toAcct.id : '',
        paymentMode: (tx.payment_mode === 'cash' || tx.payment_mode === 'card') ? tx.payment_mode : 'upi',
        tagIds: activeTags.map(function (t) { return t.tagId; }),
        tagNames: activeTags.map(function (t) { return t.name; }),
        count: 1,
        lastOccurredOn: tx.occurred_on || ''
      });
    }

    var results = Array.from(byKey.values());
    results.sort(function (a, b) {
      if (q) {
        var aStarts = a.description.toLowerCase().indexOf(q) === 0 ? 1 : 0;
        var bStarts = b.description.toLowerCase().indexOf(q) === 0 ? 1 : 0;
        if (bStarts !== aStarts) return bStarts - aStarts;
      }
      if (b.count !== a.count) return b.count - a.count;
      return a.lastOccurredOn < b.lastOccurredOn ? 1 : (a.lastOccurredOn > b.lastOccurredOn ? -1 : 0);
    });
    return results.slice(0, maxItems);
  }

  function summarizeBudgets(store, monthStr, rolloverConfig) {
    var prevMonth = null;
    var prevMonthSum = null;
    var enabledByTag = (rolloverConfig && rolloverConfig.enabledByTag) || {};
    var active = getActiveBudgetsForMonth(store, monthStr);
    var monthSum = active.length ? summarizeMonth(store, monthStr) : null;
    var totalBaseBudgetedPaise = 0;
    var totalRolloverPaise = 0;
    var totalBudgetedPaise = 0;
    var totalSpentAgainstBudgetsPaise = 0;
    var overCount = 0;
    var warningCount = 0;

    var items = active.map(function (b) {
      var tag = store.getById('finance_tags', b.tag_id);
      var tagName = tag ? tag.name : 'Unknown tag';
      var spentEntry = monthSum.byTagMap.get(b.tag_id);
      var spentPaise = spentEntry ? spentEntry.amountPaise : 0;
      var baseLimitPaise = Number(b.limit_paise) || 0;
      var rolloverEnabled = Boolean(enabledByTag[b.tag_id]);
      var rolloverPaise = 0;

      if (rolloverEnabled) {
        if (!prevMonth) {
          var parts = String(monthStr || '').split('-');
          var py = parseInt(parts[0], 10) || 2026;
          var pm = parseInt(parts[1], 10) || 1;
          var pd = new Date(Date.UTC(py, pm - 2, 1));
          prevMonth = pd.getUTCFullYear() + '-' + (pd.getUTCMonth() + 1 < 10 ? '0' + (pd.getUTCMonth() + 1) : String(pd.getUTCMonth() + 1));
          prevMonthSum = summarizeMonth(store, prevMonth);
        }
        var prevBudget = findBudgetRow(store, b.tag_id, prevMonth);
        if (prevBudget && !prevBudget.deleted_at) {
          var prevLimit = Number(prevBudget.limit_paise) || 0;
          var prevSpentEntry = prevMonthSum.byTagMap.get(b.tag_id);
          var prevSpent = prevSpentEntry ? prevSpentEntry.amountPaise : 0;
          if (prevLimit > prevSpent) rolloverPaise = prevLimit - prevSpent;
        }
      }

      var limitPaise = baseLimitPaise + rolloverPaise;
      var pct = limitPaise > 0 ? Math.round((spentPaise / limitPaise) * 100) : 0;
      var isOver = spentPaise > limitPaise;
      var isWarning = !isOver && pct >= 80;
      var status = isOver ? 'over' : (isWarning ? 'warning' : 'ok');
      var diff = limitPaise - spentPaise;

      totalBaseBudgetedPaise += baseLimitPaise;
      totalRolloverPaise += rolloverPaise;
      totalBudgetedPaise += limitPaise;
      totalSpentAgainstBudgetsPaise += spentPaise;
      if (isOver) overCount += 1;
      else if (isWarning) warningCount += 1;

      return {
        id: b.id,
        tagId: b.tag_id,
        tagName: tagName,
        archivedTag: Boolean(tag && tag.deleted_at),
        month: b.month,
        baseLimitPaise: baseLimitPaise,
        rolloverEnabled: rolloverEnabled,
        rolloverPaise: rolloverPaise,
        limitPaise: limitPaise,
        spentPaise: spentPaise,
        pct: pct,
        remainingPaise: diff > 0 ? diff : 0,
        overByPaise: diff < 0 ? -diff : 0,
        isOver: isOver,
        isWarning: isWarning,
        status: status,
        pending: store.isPending('finance_budgets', b.id)
      };
    }).sort(function (a, b) {
      if (a.isOver !== b.isOver) return a.isOver ? -1 : 1;
      if (a.isWarning !== b.isWarning) return a.isWarning ? -1 : 1;
      if (b.pct !== a.pct) return b.pct - a.pct;
      return a.tagName.localeCompare(b.tagName);
    });

    var overallPct = totalBudgetedPaise > 0
      ? Math.round((totalSpentAgainstBudgetsPaise / totalBudgetedPaise) * 100)
      : 0;

    return {
      month: monthStr,
      items: items,
      totalBaseBudgetedPaise: totalBaseBudgetedPaise,
      totalRolloverPaise: totalRolloverPaise,
      totalBudgetedPaise: totalBudgetedPaise,
      totalSpentPaise: totalSpentAgainstBudgetsPaise,
      overallPct: overallPct,
      overCount: overCount,
      warningCount: warningCount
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

  function buildCsv(store, format, opts) {
    opts = opts || {};
    var txs;
    if (Array.isArray(opts.transactions)) {
      txs = opts.transactions.slice().sort(sortTransactionsDesc);
    } else {
      txs = getActiveTransactions(store).slice();
      if (opts.fromDate) {
        txs = txs.filter(function (tx) { return (tx.occurred_on || '') >= opts.fromDate; });
      }
      if (opts.toDate) {
        txs = txs.filter(function (tx) { return (tx.occurred_on || '') <= opts.toDate; });
      }
      txs.sort(sortTransactionsDesc);
    }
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

  function buildBackupJson(store, extras) {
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
    var out = {
      app: 'paisawise',
      version: 1,
      exportedAt: new Date().toISOString(),
      counts: counts,
      totalRecords: total,
      data: data
    };
    if (extras && typeof extras === 'object') {
      out.localPrefs = extras;
    }
    return out;
  }

  function getDueRecurringBills(bills, todayStr) {
    if (!Array.isArray(bills)) return [];
    return bills
      .filter(function (b) { return b && b.active !== false && b.next_due_on && b.next_due_on <= todayStr; })
      .sort(function (a, b) {
        if (a.next_due_on !== b.next_due_on) return a.next_due_on < b.next_due_on ? -1 : 1;
        return String(a.title || '').localeCompare(String(b.title || ''));
      });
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
    getRecentTransactions: getRecentTransactions,
    getTransactionsForDate: getTransactionsForDate,
    getTransactionsForMonth: getTransactionsForMonth,
    summarizeDay: summarizeDay,
    summarizeMonth: summarizeMonth,
    summarizePeriod: summarizePeriod,
    get30DayDailyAverage: get30DayDailyAverage,
    computeMonthOverMonthDeltas: computeMonthOverMonthDeltas,
    findDuplicateCandidates: findDuplicateCandidates,
    getAccountUsageCount: getAccountUsageCount,
    getTagUsageCount: getTagUsageCount,
    searchAllTransactions: searchAllTransactions,
    getMonthHeatmapCells: getMonthHeatmapCells,
    getDescriptionSuggestions: getDescriptionSuggestions,
    groupTransactionsByDay: groupTransactionsByDay,
    findBudgetRow: findBudgetRow,
    getActiveBudgetsForMonth: getActiveBudgetsForMonth,
    summarizeBudgets: summarizeBudgets,
    buildCsv: buildCsv,
    buildBackupJson: buildBackupJson,
    getDueRecurringBills: getDueRecurringBills,
    sortTransactionsDesc: sortTransactionsDesc
  };
})(window);
