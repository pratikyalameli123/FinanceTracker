/* ==========================================================================
   FILE: js/app.js
   Main app controller: Auth gate, routing, theme, Today & Settings views
   ========================================================================== */
(function (global) {
  'use strict';

  var F = global.FinanceFormat;
  var S = global.FinanceStore;
  var L = global.FinanceLedger;
  var Sync = global.FinanceSync;
  var Forms = global.FinanceForms;
  var Notif = global.FinanceNotifications;

  var THEME_KEY = 'finance.theme';
  var activePage = 'today';
  var selectedMonth = F.istNowParts().month;
  var monthTagFilter = 'all'; // 'all' | '__untagged__' | tagId
  var monthAccountFilter = 'all'; // 'all' | accountId
  var monthSearchQuery = '';
  var cachedMonthSummary = null;
  var monthSearchTimer = null;
  var activeBanner = null;
  var deferredInstallPrompt = null;
  var toastTimer = null;
  var renderScheduled = false;

  var MOON_ICON = '<svg class="icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  var SUN_ICON = '<svg class="icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  var EYE_ICON = '<svg class="icon-18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF_ICON = '<svg class="icon-18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/></svg>';

  function el(id) {
    return document.getElementById(id);
  }

  function showToast(msg) {
    var toast = el('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.hidden = true;
    }, 2600);
  }

  /* ------------------------------------------------------------------------
     Theme
     ------------------------------------------------------------------------ */

  function isDark() {
    return document.documentElement.classList.contains('dark');
  }

  function syncThemeUI() {
    var dark = isDark();
    var metaTheme = el('meta-theme-color');
    if (metaTheme) metaTheme.setAttribute('content', dark ? '#111111' : '#FAFAF9');
    var slots = document.querySelectorAll('.theme-icon-slot');
    for (var i = 0; i < slots.length; i++) {
      slots[i].innerHTML = dark ? SUN_ICON : MOON_ICON;
    }
    var choiceBtns = document.querySelectorAll('[data-theme-choice]');
    for (var j = 0; j < choiceBtns.length; j++) {
      var choice = choiceBtns[j].getAttribute('data-theme-choice');
      choiceBtns[j].classList.toggle('is-active', dark ? choice === 'dark' : choice === 'light');
    }
  }

  function setTheme(mode) {
    document.documentElement.classList.toggle('dark', mode === 'dark');
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) {}
    syncThemeUI();
  }

  function toggleTheme() {
    setTheme(isDark() ? 'light' : 'dark');
  }

  /* ------------------------------------------------------------------------
     Sync UI
     ------------------------------------------------------------------------ */

  function renderSyncStatus(status) {
    var dotClass = 'sync-dot';
    var shortLabel = 'Synced';
    var detailLabel = 'Up to date';

    if (status.state === 'syncing') {
      dotClass += ' is-syncing';
      shortLabel = 'Syncing...';
      detailLabel = 'Syncing with Supabase...';
    } else if (status.offline) {
      dotClass += ' is-offline';
      shortLabel = status.pendingCount > 0 ? status.pendingCount + ' pending' : 'Offline';
      detailLabel = status.pendingCount > 0
        ? 'Offline — ' + status.pendingCount + ' change' + (status.pendingCount === 1 ? '' : 's') + ' queued locally'
        : 'Offline — changes will save locally';
    } else if (status.state === 'error') {
      dotClass += ' is-error';
      shortLabel = status.pendingCount > 0 ? status.pendingCount + ' pending' : 'Sync error';
      detailLabel = status.error || 'Sync failed. Tap Sync now to retry.';
    } else if (status.pendingCount > 0) {
      dotClass += ' is-pending';
      shortLabel = status.pendingCount + ' pending';
      detailLabel = status.pendingCount + ' change' + (status.pendingCount === 1 ? '' : 's') + ' waiting to sync';
    } else if (status.lastSyncedAt) {
      detailLabel = 'Synced at ' + F.formatTime12(status.lastSyncedAt) + ' IST';
    } else if (status.state === 'idle') {
      shortLabel = 'Ready';
      detailLabel = 'Not synced yet';
    }

    el('sidebar-sync-dot').className = dotClass;
    el('sidebar-sync-label').textContent = shortLabel;
    el('mobile-sync-dot').className = dotClass;
    el('mobile-sync-label').textContent = shortLabel;
    el('settings-sync-detail').textContent = detailLabel;

    var banner = el('offline-banner');
    var retryBtn = el('banner-retry-sync-btn');
    if (status.offline) {
      banner.hidden = false;
      banner.className = 'banner banner-warning';
      retryBtn.hidden = true;
      el('offline-banner-text').textContent = status.pendingCount > 0
        ? 'Offline — ' + status.pendingCount + ' change' + (status.pendingCount === 1 ? '' : 's') + ' saved locally'
        : 'Offline — changes saved locally';
    } else if (status.state === 'error') {
      banner.hidden = false;
      banner.className = 'banner banner-danger';
      retryBtn.hidden = false;
      el('offline-banner-text').textContent = status.error || 'Sync failed. Your changes are saved locally.';
    } else {
      banner.hidden = true;
      retryBtn.hidden = true;
    }
  }

  /* ------------------------------------------------------------------------
     Navigation & Auth Gate
     ------------------------------------------------------------------------ */

  function showAuthView(signedIn) {
    el('view-login').hidden = signedIn;
    el('app-shell').hidden = !signedIn;
    if (signedIn) {
      var session = Sync.getSession();
      el('settings-email-label').textContent = session ? 'Signed in as ' + session.user.email : '';
      el('settings-session-note').textContent = session ? session.user.email : 'Signed in';
      renderAll();
    }
  }

  function navigate(page) {
    activePage = page;
    var pages = document.querySelectorAll('.page');
    for (var i = 0; i < pages.length; i++) {
      pages[i].hidden = pages[i].getAttribute('data-page') !== page;
    }
    var navBtns = document.querySelectorAll('[data-nav]');
    for (var j = 0; j < navBtns.length; j++) {
      navBtns[j].classList.toggle('is-active', navBtns[j].getAttribute('data-nav') === page);
    }
    var fab = el('mobile-fab');
    if (fab) {
      fab.classList.toggle('is-hidden-on-page', page === 'settings');
    }
    if (page === 'today') renderToday();
    else if (page === 'month') renderMonth();
    else if (page === 'budgets') renderBudgets();
    else if (page === 'settings') renderSettings();
  }

  /* ------------------------------------------------------------------------
     Render: Today View
     ------------------------------------------------------------------------ */

  function renderTransactionRow(tx) {
    var tags = L.getTransactionTags(S, tx.id);
    var acct = S.getById('finance_accounts', tx.account_id);
    var toAcct = tx.to_account_id ? S.getById('finance_accounts', tx.to_account_id) : null;
    var pending = L.isTransactionPending(S, tx.id);

    var typeLabel = tx.type === 'income' ? 'Income' : (tx.type === 'transfer' ? 'Transfer' : 'Expense');
    var fallbackTitle = tx.type === 'transfer'
      ? 'Transfer'
      : (tags.length > 0 ? tags[0].name : typeLabel);
    var title = tx.description || fallbackTitle;

    var acctText = acct ? acct.name : 'Unknown account';
    if (tx.type === 'transfer' && toAcct) {
      acctText = acctText + ' \u2192 ' + toAcct.name;
    }
    var modeText = tx.type !== 'transfer' ? F.paymentModeLabel(tx.payment_mode || 'upi') : '';

    var tagsHtml = tags.map(function (t) {
      return '<span class="tx-tag-pill' + (t.isMain ? ' is-main' : '') + '"'
        + (t.isMain ? ' title="Main tag (counts in budgets &amp; %)"' : '')
        + '>'
        + F.escapeHtml(t.name)
        + '</span>';
    }).join('');

    var timeLabel = tx.occurred_at ? F.formatTime12(tx.occurred_at) : '';
    var amtClass = 'tx-amount tabular-nums';
    var amtStr = F.formatPaise(tx.amount_paise);
    if (tx.type === 'income') {
      amtClass += ' is-income';
      amtStr = '+' + amtStr;
    } else if (tx.type === 'transfer') {
      amtClass += ' is-transfer';
    } else {
      amtStr = '\u2212' + amtStr;
    }

    return '<button type="button" class="tx-row" data-edit-tx="' + F.escapeHtml(tx.id) + '">'
      + '<div class="tx-row-left">'
      + '<span class="tx-title">' + F.escapeHtml(title) + '</span>'
      + (pending ? '<span class="sync-pending-chip">Sync pending</span>' : '')
      + '<div class="tx-account-line">'
      + '<span class="tx-type-badge is-' + F.escapeHtml(tx.type) + '">' + F.escapeHtml(typeLabel) + '</span>'
      + '<span class="tx-account-name">' + F.escapeHtml(acctText) + '</span>'
      + (modeText ? '<span class="tx-mode-text">\u00B7 ' + F.escapeHtml(modeText) + '</span>' : '')
      + tagsHtml
      + (timeLabel ? '<span class="tx-time-inline tabular-nums mobile-only">\u00B7 ' + F.escapeHtml(timeLabel) + '</span>' : '')
      + '</div>'
      + '</div>'
      + '<div class="tx-row-right">'
      + (timeLabel ? '<span class="tx-time tabular-nums desktop-only">' + F.escapeHtml(timeLabel) + '</span>' : '')
      + '<span class="' + amtClass + '">' + F.escapeHtml(amtStr) + '</span>'
      + '</div>'
      + '</button>';
  }

  function renderToday() {
    var todayStr = F.istNowParts().date;
    el('today-date-label').textContent = F.formatFullDate(todayStr);

    var summary = L.summarizeDay(S, todayStr);
    el('today-spent-total').textContent = F.formatPaise(summary.spentPaise);
    el('today-count-desktop').textContent = String(summary.count);
    el('today-count-mobile').textContent = summary.count + (summary.count === 1 ? ' entry' : ' entries');

    var extra = el('today-extra-totals');
    var extras = [];
    if (summary.incomePaise > 0) {
      extras.push('<span class="extra-income tabular-nums">Income ' + F.escapeHtml(F.formatPaise(summary.incomePaise, { showPlus: true })) + '</span>');
    }
    if (summary.transferPaise > 0) {
      extras.push('<span class="tabular-nums">Transfers ' + F.escapeHtml(F.formatPaise(summary.transferPaise)) + '</span>');
    }
    if (extras.length > 0) {
      extra.hidden = false;
      extra.innerHTML = extras.join('');
    } else {
      extra.hidden = true;
      extra.innerHTML = '';
    }

    var byTagCard = el('today-by-tag-card');
    var byTagList = el('today-by-tag-list');
    if (summary.byMainTag.length === 0) {
      byTagCard.hidden = true;
      byTagList.innerHTML = '';
    } else {
      byTagCard.hidden = false;
      byTagList.innerHTML = summary.byMainTag.map(function (row) {
        return '<li class="breakdown-item">'
          + '<span class="breakdown-item-name">' + F.escapeHtml(row.name) + '</span>'
          + '<span class="breakdown-item-amount tabular-nums">' + F.escapeHtml(F.formatPaise(row.amountPaise)) + '</span>'
          + '</li>';
      }).join('');
    }

    var accounts = L.getActiveAccounts(S);
    var balCard = el('today-balances-card');
    var balList = el('today-balances-list');
    if (accounts.length === 0) {
      balCard.hidden = true;
      balList.innerHTML = '';
    } else {
      var balanceMap = L.computeAllAccountBalances(S);
      balCard.hidden = false;
      var totalPaise = 0;
      var rowsHtml = accounts.map(function (a) {
        var bal = balanceMap.has(a.id) ? balanceMap.get(a.id) : 0;
        totalPaise += bal;
        return '<li class="breakdown-item">'
          + '<span class="breakdown-item-name">' + F.escapeHtml(a.name) + '</span>'
          + '<span class="breakdown-item-amount tabular-nums' + (bal < 0 ? ' text-danger' : '') + '">'
          + F.escapeHtml(F.formatPaise(bal))
          + '</span>'
          + '</li>';
      }).join('');
      if (accounts.length > 1) {
        rowsHtml += '<li class="breakdown-item breakdown-item-total">'
          + '<span class="breakdown-item-name">Total</span>'
          + '<span class="breakdown-item-amount tabular-nums' + (totalPaise < 0 ? ' text-danger' : '') + '">'
          + F.escapeHtml(F.formatPaise(totalPaise))
          + '</span>'
          + '</li>';
      }
      balList.innerHTML = rowsHtml;
    }

    var container = el('today-tx-container');
    var allActive = L.getActiveTransactions(S).slice().sort(L.sortTransactionsDesc);

    if (allActive.length === 0) {
      if (accounts.length === 0) {
        container.innerHTML = '<div class="card empty-state-card">'
          + '<p class="title-md">Set up your first account</p>'
          + '<p class="body-sm text-muted">Add a bank, UPI, cash, or credit card account with its opening balance to start logging transactions.</p>'
          + '<button type="button" class="btn-primary btn-sm" id="today-add-account-cta">Add account</button>'
          + '</div>';
      } else {
        container.innerHTML = '<div class="card empty-state-card">'
          + '<p class="title-md">Nothing logged yet</p>'
          + '<p class="body-sm text-muted">Tap Add transaction (or press N on desktop) to record an expense, income, or transfer.</p>'
          + '<button type="button" class="btn-primary btn-sm" id="today-add-tx-cta">Add transaction</button>'
          + '</div>';
      }
      return;
    }

    var RECENT_LIMIT = 50;
    var recent = allActive.slice(0, RECENT_LIMIT);
    var hasMore = allActive.length > RECENT_LIMIT;
    var groups = L.groupTransactionsByDay(recent);

    var html = '';
    if (summary.transactions.length === 0) {
      html += '<div class="card empty-state-card today-empty-inline">'
        + '<p class="title-md">Nothing logged today yet</p>'
        + '<p class="body-sm text-muted">Tap Add transaction (or press N on desktop) to record today\'s entries. Recent transactions are shown below.</p>'
        + '<button type="button" class="btn-primary btn-sm" id="today-add-tx-cta">Add transaction</button>'
        + '</div>';
    }

    html += groups.map(function (g) {
      var headRight = g.expensePaise > 0
        ? F.formatPaise(g.expensePaise)
        : (g.incomePaise > 0 ? '+' + F.formatPaise(g.incomePaise) : '');
      return '<div class="day-group">'
        + '<div class="day-group-head">'
        + '<span>' + F.escapeHtml(F.formatShortDayHeading(g.date, todayStr)) + '</span>'
        + (headRight ? '<span class="tabular-nums">' + F.escapeHtml(headRight) + '</span>' : '')
        + '</div>'
        + '<div class="card tx-list-card">'
        + g.transactions.map(renderTransactionRow).join('')
        + '</div>'
        + '</div>';
    }).join('');

    if (hasMore) {
      html += '<div class="today-more-wrap">'
        + '<button type="button" class="btn-outline btn-sm" id="today-view-all-month">View all in Month</button>'
        + '</div>';
    }

    container.innerHTML = html;
  }

  /* ------------------------------------------------------------------------
     Render: Month View
     ------------------------------------------------------------------------ */

  function renderMonthList(summary) {
    if (!summary) return;
    var todayStr = F.istNowParts().date;
    var q = String(monthSearchQuery || '').trim().toLowerCase();
    var filtered = summary.transactions.filter(function (tx) {
      if (monthTagFilter !== 'all') {
        if (tx.type === 'transfer') return false;
        var main = L.getMainTag(S, tx.id);
        var txKey = main ? main.tagId : '__untagged__';
        if (txKey !== monthTagFilter) return false;
      }
      if (monthAccountFilter !== 'all') {
        if (tx.account_id !== monthAccountFilter && tx.to_account_id !== monthAccountFilter) {
          return false;
        }
      }
      if (q) {
        var acct = S.getById('finance_accounts', tx.account_id);
        var toAcct = tx.to_account_id ? S.getById('finance_accounts', tx.to_account_id) : null;
        var tags = L.getTransactionTags(S, tx.id).map(function (t) { return t.name; }).join(' ');
        var haystack = [
          tx.description || '',
          acct ? acct.name : '',
          toAcct ? toAcct.name : '',
          tx.type || '',
          tx.type === 'transfer' ? '' : F.paymentModeLabel(tx.payment_mode || 'upi'),
          tags
        ].join(' ').toLowerCase();
        if (haystack.indexOf(q) === -1) return false;
      }
      return true;
    });

    var container = el('month-tx-container');
    if (summary.transactions.length === 0) {
      container.innerHTML = '<div class="card empty-state-card">'
        + '<p class="title-md">No transactions in ' + F.escapeHtml(F.formatMonthLabel(selectedMonth)) + '</p>'
        + '<p class="body-sm text-muted">Switch months or tap Add transaction to record an entry.</p>'
        + '</div>';
      return;
    }

    if (filtered.length === 0) {
      container.innerHTML = '<div class="card empty-state-card">'
        + '<p class="title-md">No matching entries</p>'
        + '<p class="body-sm text-muted">Try clearing the tag filter or search term.</p>'
        + '</div>';
      return;
    }

    var groups = L.groupTransactionsByDay(filtered);
    container.innerHTML = groups.map(function (g) {
      var headRight = g.expensePaise > 0
        ? F.formatPaise(g.expensePaise)
        : (g.incomePaise > 0 ? '+' + F.formatPaise(g.incomePaise) : '');
      return '<div class="day-group">'
        + '<div class="day-group-head">'
        + '<span>' + F.escapeHtml(F.formatShortDayHeading(g.date, todayStr)) + '</span>'
        + (headRight ? '<span class="tabular-nums">' + F.escapeHtml(headRight) + '</span>' : '')
        + '</div>'
        + '<div class="card tx-list-card">'
        + g.transactions.map(renderTransactionRow).join('')
        + '</div>'
        + '</div>';
    }).join('');
  }

  function renderMonth() {
    el('month-heading-label').textContent = F.formatMonthLabel(selectedMonth);

    var summary = L.summarizeMonth(S, selectedMonth);
    cachedMonthSummary = summary;
    el('month-income-total').textContent = F.formatPaise(summary.incomePaise);
    el('month-expense-total').textContent = F.formatPaise(summary.expensePaise);

    var netStrip = el('month-net-strip');
    if (summary.incomePaise > 0 || summary.expensePaise > 0 || summary.transferPaise > 0) {
      netStrip.hidden = false;
      var netClass = summary.netPaise > 0 ? 'is-positive' : (summary.netPaise < 0 ? 'is-negative' : '');
      var rows = [
        '<div class="stat-highlight-row">'
        + '<span class="stat-highlight-label">Net</span>'
        + '<span class="stat-highlight-val tabular-nums ' + netClass + '">'
        + '<span class="stat-highlight-amt">' + F.escapeHtml(F.formatPaise(summary.netPaise, { showPlus: true })) + '</span>'
        + '</span></div>'
      ];
      if (summary.topCategory) {
        rows.push(
          '<div class="stat-highlight-row">'
          + '<span class="stat-highlight-label">Most spent on</span>'
          + '<span class="stat-highlight-val tabular-nums">'
          + '<span class="stat-highlight-name">' + F.escapeHtml(summary.topCategory.name) + '</span>'
          + '<span class="stat-highlight-amt">\u00B7 ' + F.escapeHtml(F.formatPaise(summary.topCategory.amountPaise)) + ' (' + summary.topCategory.pct + '%)</span>'
          + '</span></div>'
        );
      }
      if (summary.largestExpense) {
        var le = summary.largestExpense;
        var leMain = L.getMainTag(S, le.id);
        var leName = le.description || (leMain ? leMain.name : 'Expense');
        rows.push(
          '<div class="stat-highlight-row">'
          + '<span class="stat-highlight-label">Largest expense</span>'
          + '<span class="stat-highlight-val tabular-nums">'
          + '<span class="stat-highlight-name">' + F.escapeHtml(leName) + '</span>'
          + '<span class="stat-highlight-amt">\u00B7 ' + F.escapeHtml(F.formatPaise(le.amount_paise)) + '</span>'
          + '</span></div>'
        );
      }
      if (summary.transferPaise > 0) {
        rows.push(
          '<div class="stat-highlight-row">'
          + '<span class="stat-highlight-label">Transfers</span>'
          + '<span class="stat-highlight-val tabular-nums">'
          + '<span class="stat-highlight-amt">' + F.escapeHtml(F.formatPaise(summary.transferPaise)) + '</span>'
          + '</span></div>'
        );
      }
      netStrip.innerHTML = rows.join('');
    } else {
      netStrip.hidden = true;
      netStrip.innerHTML = '';
    }

    var byTagCard = el('month-by-tag-card');
    var byTagList = el('month-by-tag-list');
    if (summary.spendingByTag.length === 0) {
      byTagCard.hidden = true;
      byTagList.innerHTML = '';
    } else {
      byTagCard.hidden = false;
      byTagList.innerHTML = summary.spendingByTag.map(function (row) {
        return '<div class="progress-row">'
          + '<div class="progress-row-head">'
          + '<span class="progress-row-name">' + F.escapeHtml(row.name) + '</span>'
          + '<span class="progress-row-val tabular-nums">' + row.pct + '% \u00B7 ' + F.escapeHtml(F.formatPaise(row.amountPaise)) + '</span>'
          + '</div>'
          + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, row.pct) + '%"></div></div>'
          + '</div>';
      }).join('');
    }

    // Monthly overview (Income vs Total spent + pure CSS daily spend bars)
    var overviewCard = el('month-overview-card');
    if (summary.expensePaise === 0 && summary.incomePaise === 0) {
      overviewCard.hidden = true;
    } else {
      overviewCard.hidden = false;
      var nowParts = F.istNowParts();
      var elapsedDays = selectedMonth === nowParts.month
        ? Math.max(1, nowParts.day)
        : (selectedMonth < nowParts.month ? summary.daysInMonth : 1);
      var avgPaise = selectedMonth > nowParts.month
        ? 0
        : Math.round(summary.expensePaise / elapsedDays);
      el('month-avg-label').textContent = selectedMonth > nowParts.month
        ? 'Upcoming month'
        : ('Avg ' + F.formatPaise(avgPaise) + '/day');

      var maxCompare = Math.max(summary.incomePaise, summary.expensePaise, 1);
      el('month-compare-bars').innerHTML = ''
        + '<div class="progress-row">'
        + '<div class="progress-row-head"><span class="progress-row-name">Income</span>'
        + '<span class="progress-row-val tabular-nums">' + F.escapeHtml(F.formatPaise(summary.incomePaise)) + '</span></div>'
        + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.round((summary.incomePaise / maxCompare) * 100) + '%"></div></div>'
        + '</div>'
        + '<div class="progress-row">'
        + '<div class="progress-row-head"><span class="progress-row-name">Total spent</span>'
        + '<span class="progress-row-val tabular-nums">' + F.escapeHtml(F.formatPaise(summary.expensePaise)) + '</span></div>'
        + '<div class="progress-track"><div class="progress-fill is-over" style="width:' + Math.round((summary.expensePaise / maxCompare) * 100) + '%"></div></div>'
        + '</div>';

      var maxDaily = summary.peakDay ? summary.peakDay.expensePaise : 0;
      el('month-daily-chart').innerHTML = summary.dailySeries.map(function (pt) {
        var hPct = maxDaily > 0 && pt.expensePaise > 0
          ? Math.max(8, Math.round((pt.expensePaise / maxDaily) * 100))
          : 2;
        var cls = 'daily-bar'
          + (pt.expensePaise > 0 ? ' has-spend' : '')
          + (summary.peakDay && pt.date === summary.peakDay.date ? ' is-peak' : '')
          + (pt.date === nowParts.date ? ' is-today' : '');
        var tip = pt.day + ' ' + F.formatMonthLabel(selectedMonth).split(' ')[0] + ': ' + F.formatPaise(pt.expensePaise);
        return '<div class="' + cls + '" style="height:' + hPct + '%" title="' + F.escapeHtml(tip) + '"></div>';
      }).join('');

      el('month-peak-label').textContent = summary.peakDay
        ? ('Peak day: ' + F.formatShortDayHeading(summary.peakDay.date, nowParts.date) + ' \u00B7 ' + F.formatPaise(summary.peakDay.expensePaise))
        : 'No expenses logged this month';
    }

    // By payment mode (UPI / Cash / Card)
    var modeCard = el('month-mode-card');
    var modeList = el('month-mode-list');
    if (summary.expensePaise === 0) {
      modeCard.hidden = true;
      modeList.innerHTML = '';
    } else {
      modeCard.hidden = false;
      var modes = ['upi', 'card', 'cash'].map(function (k) {
        var amt = summary.byPaymentMode[k] || 0;
        var pct = Math.round((amt / summary.expensePaise) * 100);
        return { key: k, label: F.paymentModeLabel(k), amt: amt, pct: pct };
      }).filter(function (m) { return m.amt > 0; })
        .sort(function (a, b) { return b.amt - a.amt; });
      modeList.innerHTML = modes.map(function (m) {
        return '<div class="progress-row">'
          + '<div class="progress-row-head">'
          + '<span class="progress-row-name">' + F.escapeHtml(m.label) + '</span>'
          + '<span class="progress-row-val tabular-nums">' + m.pct + '% \u00B7 ' + F.escapeHtml(F.formatPaise(m.amt)) + '</span>'
          + '</div>'
          + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, m.pct) + '%"></div></div>'
          + '</div>';
      }).join('');
    }

    // Account filter dropdown
    var acctSel = el('month-account-filter');
    if (acctSel) {
      var activeAccounts = L.getActiveAccounts(S);
      var acctSeen = {};
      var acctOpts = '<option value="all">All accounts</option>';
      activeAccounts.forEach(function (a) {
        acctSeen[a.id] = true;
        acctOpts += '<option value="' + F.escapeHtml(a.id) + '">' + F.escapeHtml(a.name) + '</option>';
      });
      summary.accountIdsInMonth.forEach(function (aid) {
        if (!acctSeen[aid]) {
          var oldA = S.getById('finance_accounts', aid);
          if (oldA) {
            acctSeen[aid] = true;
            acctOpts += '<option value="' + F.escapeHtml(oldA.id) + '">' + F.escapeHtml(oldA.name) + ' (archived)</option>';
          }
        }
      });
      if (monthAccountFilter !== 'all' && !acctSeen[monthAccountFilter]) {
        monthAccountFilter = 'all';
      }
      acctSel.innerHTML = acctOpts;
      acctSel.value = monthAccountFilter;
    }

    // Build filter chips from tags used as main tag this month (+ active filter fallback).
    var filterRow = el('month-tag-filters');
    var chipItems = [{ key: 'all', label: 'All' }];
    var seenTags = {};
    summary.spendingByTag.forEach(function (row) {
      var k = row.tagId || '__untagged__';
      if (!seenTags[k]) {
        seenTags[k] = true;
        chipItems.push({ key: k, label: row.name });
      }
    });
    summary.mainTagIds.forEach(function (tid) {
      if (!seenTags[tid]) {
        var tagObj = S.getById('finance_tags', tid);
        if (tagObj) {
          seenTags[tid] = true;
          chipItems.push({ key: tid, label: tagObj.name });
        }
      }
    });

    if (monthTagFilter !== 'all' && !seenTags[monthTagFilter]) {
      monthTagFilter = 'all';
    }

    filterRow.innerHTML = chipItems.map(function (c) {
      return '<button type="button" class="filter-chip' + (monthTagFilter === c.key ? ' is-active' : '') + '"'
        + ' role="tab" aria-selected="' + (monthTagFilter === c.key ? 'true' : 'false') + '"'
        + ' data-month-filter="' + F.escapeHtml(c.key) + '">'
        + F.escapeHtml(c.label)
        + '</button>';
    }).join('');

    renderMonthList(summary);
  }

  /* ------------------------------------------------------------------------
     Render: Budgets View
     ------------------------------------------------------------------------ */

  function renderBudgets() {
    el('budgets-subtitle').textContent = F.formatMonthLabel(selectedMonth) + ' \u00B7 Monthly tag limits';

    var summary = L.summarizeBudgets(S, selectedMonth);
    el('budgets-total-limit').textContent = F.formatPaise(summary.totalBudgetedPaise);
    el('budgets-total-spent').textContent = F.formatPaise(summary.totalSpentPaise) + ' (' + summary.overallPct + '%)';

    var overEl = el('budgets-over-count');
    overEl.textContent = summary.overCount + (summary.overCount === 1 ? ' tag' : ' tags');
    overEl.classList.toggle('text-danger', summary.overCount > 0);

    var container = el('budgets-list-container');
    if (summary.items.length === 0) {
      var prevMonth = F.shiftMonth(selectedMonth, -1);
      var prevHasBudgets = L.getActiveBudgetsForMonth(S, prevMonth).length > 0;
      container.innerHTML = '<div class="card empty-state-card">'
        + '<p class="title-md">No budgets set for ' + F.escapeHtml(F.formatMonthLabel(selectedMonth)) + '</p>'
        + '<p class="body-sm text-muted">Set monthly spending limits per main tag to track progress and over-budget alerts.</p>'
        + '<div class="budgets-header-actions">'
        + '<button type="button" class="btn-primary btn-sm" id="budgets-empty-add">Add budget</button>'
        + (prevHasBudgets
          ? '<button type="button" class="btn-outline btn-sm" id="budgets-copy-prev">Copy from ' + F.escapeHtml(F.formatMonthLabel(prevMonth)) + '</button>'
          : '')
        + '</div>'
        + '</div>';
      return;
    }

    var nowIst = F.istNowParts();
    var isCurrentMonth = selectedMonth === nowIst.month;
    var daysLeftInMonth = 0;
    if (isCurrentMonth) {
      var bmParts = selectedMonth.split('-');
      var totalDays = new Date(Date.UTC(parseInt(bmParts[0], 10), parseInt(bmParts[1], 10), 0)).getUTCDate();
      daysLeftInMonth = Math.max(1, totalDays - nowIst.day + 1);
    }

    container.innerHTML = summary.items.map(function (b) {
      var barW = Math.min(100, b.pct);
      var footText = b.isOver
        ? 'Over budget by ' + F.formatPaise(b.overByPaise)
        : F.formatPaise(b.remainingPaise) + ' remaining';
      var pacingHtml = (!b.isOver && isCurrentMonth && b.remainingPaise > 0)
        ? '<span class="budget-pacing tabular-nums">' + F.escapeHtml(F.formatPaise(Math.floor(b.remainingPaise / daysLeftInMonth))) + '/day left (' + daysLeftInMonth + 'd)</span>'
        : '';
      return '<button type="button" class="card budget-card' + (b.isOver ? ' is-over' : '') + '" data-edit-budget="' + F.escapeHtml(b.id) + '">'
        + '<div class="budget-card-head">'
        + '<div class="budget-card-title">'
        + '<span class="title-md">' + F.escapeHtml(b.tagName) + (b.archivedTag ? ' (archived)' : '') + (b.pending ? ' <span class="sync-pending-chip">Pending</span>' : '') + '</span>'
        + '<span class="body-sm text-muted tabular-nums">' + F.escapeHtml(F.formatPaise(b.spentPaise)) + ' of ' + F.escapeHtml(F.formatPaise(b.limitPaise)) + '</span>'
        + '</div>'
        + '<span class="budget-pct-pill tabular-nums' + (b.isOver ? ' is-over' : '') + '">' + b.pct + '% used</span>'
        + '</div>'
        + '<div class="progress-track progress-track-lg"><div class="progress-fill' + (b.isOver ? ' is-over' : '') + '" style="width:' + barW + '%"></div></div>'
        + '<div class="budget-card-foot' + (b.isOver ? ' is-over' : '') + '">'
        + '<span class="tabular-nums">' + F.escapeHtml(footText) + '</span>'
        + pacingHtml
        + '</div>'
        + '</button>';
    }).join('');
  }

  /* ------------------------------------------------------------------------
     Render: Settings View
     ------------------------------------------------------------------------ */

  function renderSettings() {
    var accounts = L.getActiveAccounts(S);
    var acctEl = el('settings-accounts-list');
    if (accounts.length === 0) {
      acctEl.innerHTML = '<p class="body-sm text-muted">No accounts yet. Add your first account with its opening balance.</p>';
    } else {
      var balanceMap = L.computeAllAccountBalances(S);
      acctEl.innerHTML = '<div class="account-list">' + accounts.map(function (a) {
        var bal = balanceMap.has(a.id) ? balanceMap.get(a.id) : 0;
        var pending = S.isPending('finance_accounts', a.id);
        return '<button type="button" class="account-row" data-edit-account="' + F.escapeHtml(a.id) + '">'
          + '<div class="account-row-left">'
          + '<span class="account-row-name">' + F.escapeHtml(a.name) + (pending ? ' <span class="sync-pending-chip">Pending</span>' : '') + '</span>'
          + '<span class="account-row-sub">Opening ' + F.escapeHtml(F.formatPaise(a.opening_balance_paise)) + '</span>'
          + '</div>'
          + '<span class="account-row-balance tabular-nums">' + F.escapeHtml(F.formatPaise(bal)) + '</span>'
          + '</button>';
      }).join('') + '</div>';
    }

    var tags = L.getActiveTags(S);
    var tagsEl = el('settings-tags-list');
    if (tags.length === 0) {
      tagsEl.innerHTML = '<p class="body-sm text-muted">No tags yet. Create tags here or directly while adding a transaction.</p>';
    } else {
      tagsEl.innerHTML = '<div class="tag-manage-grid">' + tags.map(function (t) {
        return '<button type="button" class="tag-chip-btn" data-edit-tag="' + F.escapeHtml(t.id) + '">'
          + '<span>' + F.escapeHtml(t.name) + '</span>'
          + '</button>';
      }).join('') + '</div>';
    }

    renderNotificationSettings();
  }

  function renderInAppBanner(banner) {
    activeBanner = banner || null;
    var wrap = el('inapp-banner');
    if (!wrap) return;
    if (!activeBanner || !Sync.getSession()) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    el('inapp-banner-title').textContent = activeBanner.title;
    el('inapp-banner-body').textContent = activeBanner.body;
    el('inapp-banner-primary').textContent = activeBanner.kind === 'monthly_summary'
      ? 'View month'
      : 'Add transaction';
  }

  function renderNotificationSettings() {
    if (!Notif) return;
    var settings = Notif.getSettingsRow();
    var master = el('reminders-master-toggle');
    var sumToggle = el('monthly-summary-toggle');
    var sumTime = el('monthly-summary-time');
    if (master) master.checked = settings ? settings.reminders_enabled !== false : true;
    if (sumToggle) sumToggle.checked = settings ? settings.monthly_summary_enabled !== false : true;
    if (sumTime && document.activeElement !== sumTime) {
      sumTime.value = (settings && settings.monthly_summary_time) || '09:00';
    }

    var listEl = el('reminders-slots-list');
    if (listEl && !(listEl.children.length === 5 && listEl.contains(document.activeElement))) {
      var slots = Notif.getReminderRows();
      listEl.innerHTML = slots.map(function (s) {
        var name = s.label || ('Reminder ' + s.slot_number);
        return '<div class="reminder-slot-row">'
          + '<span class="reminder-slot-label">' + F.escapeHtml(name) + '</span>'
          + '<div class="reminder-slot-controls">'
          + '<input type="time" class="input input-sm tabular-nums reminder-time-input" value="' + F.escapeHtml(s.time_ist) + '" data-reminder-time="' + s.slot_number + '" aria-label="' + F.escapeHtml(name) + ' reminder time">'
          + '<label class="switch switch-sm" aria-label="Toggle ' + F.escapeHtml(name) + ' reminder">'
          + '<input type="checkbox" data-reminder-enabled="' + s.slot_number + '"' + (s.enabled ? ' checked' : '') + '>'
          + '<span class="switch-track"></span>'
          + '</label>'
          + '</div>'
          + '</div>';
      }).join('');
    }
  }

  function renderActivePage() {
    if (!Sync.getSession()) return;
    if (activePage === 'today') renderToday();
    else if (activePage === 'month') renderMonth();
    else if (activePage === 'budgets') renderBudgets();
    else if (activePage === 'settings') renderSettings();
  }

  function renderAll() {
    if (!Sync.getSession()) return;
    renderActivePage();
    renderSyncStatus(Sync.getStatus());
  }

  function scheduleRender() {
    if (renderScheduled) return;
    renderScheduled = true;
    var raf = global.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    raf(function () {
      renderScheduled = false;
      renderActivePage();
    });
  }

  /* ------------------------------------------------------------------------
     Event Binding & Boot
     ------------------------------------------------------------------------ */

  function bindEvents() {
    // Theme toggles
    el('login-theme-toggle').addEventListener('click', toggleTheme);
    el('sidebar-theme-btn').addEventListener('click', toggleTheme);
    el('mobile-theme-btn').addEventListener('click', toggleTheme);
    var themeBtns = document.querySelectorAll('.js-theme-toggle');
    for (var i = 0; i < themeBtns.length; i++) {
      themeBtns[i].addEventListener('click', toggleTheme);
    }
    var choiceBtns = document.querySelectorAll('[data-theme-choice]');
    for (var j = 0; j < choiceBtns.length; j++) {
      choiceBtns[j].addEventListener('click', function () {
        setTheme(this.getAttribute('data-theme-choice'));
      });
    }

    // Login password show/hide
    el('login-password-toggle').addEventListener('click', function () {
      var input = el('login-password');
      var showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      this.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      this.innerHTML = showing ? EYE_ICON : EYE_OFF_ICON;
    });

    // Login submit
    el('login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var errEl = el('login-error');
      var btn = el('login-submit');
      errEl.hidden = true;
      errEl.textContent = '';

      var email = el('login-email').value;
      var password = el('login-password').value;
      btn.disabled = true;
      btn.textContent = 'Signing in...';

      Sync.signIn(email, password).then(function () {
        el('login-password').value = '';
        showAuthView(true);
        return Sync.syncNow();
      }).then(function (syncRes) {
        return (syncRes && syncRes.ok && Notif) ? Notif.ensureDefaults() : undefined;
      }).then(function () {
        if (Notif) Notif.notifyBannerChange();
        renderAll();
      }).catch(function (err) {
        errEl.hidden = false;
        errEl.textContent = err && err.message ? err.message : 'Sign in failed.';
      }).then(function () {
        btn.disabled = false;
        btn.textContent = 'Sign in';
      });
    });

    // Navigation
    var navBtns = document.querySelectorAll('[data-nav]');
    for (var k = 0; k < navBtns.length; k++) {
      navBtns[k].addEventListener('click', function () {
        navigate(this.getAttribute('data-nav'));
      });
    }

    // Add transaction triggers
    el('sidebar-add-btn').addEventListener('click', function () {
      Forms.openTxDrawer();
    });
    el('mobile-fab').addEventListener('click', function () {
      Forms.openTxDrawer();
    });

    // Delegated clicks inside Today
    el('today-tx-container').addEventListener('click', function (e) {
      var row = e.target.closest('[data-edit-tx]');
      if (row) {
        Forms.openTxDrawer({ txId: row.getAttribute('data-edit-tx') });
        return;
      }
      if (e.target.closest('#today-add-account-cta')) {
        navigate('settings');
        Forms.openAccountModal(null);
        return;
      }
      if (e.target.closest('#today-add-tx-cta')) {
        Forms.openTxDrawer();
        return;
      }
      if (e.target.closest('#today-view-all-month')) {
        navigate('month');
      }
    });

    // Month switcher (shared by Month & Budgets)
    var prevBtns = document.querySelectorAll('.js-month-prev');
    for (var mp = 0; mp < prevBtns.length; mp++) {
      prevBtns[mp].addEventListener('click', function () {
        selectedMonth = F.shiftMonth(selectedMonth, -1);
        monthTagFilter = 'all';
        renderActivePage();
      });
    }
    var nextBtns = document.querySelectorAll('.js-month-next');
    for (var mn = 0; mn < nextBtns.length; mn++) {
      nextBtns[mn].addEventListener('click', function () {
        selectedMonth = F.shiftMonth(selectedMonth, 1);
        monthTagFilter = 'all';
        renderActivePage();
      });
    }

    // Month filters, search (debounced, list-only re-render), and row clicks
    el('month-tag-filters').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-month-filter]');
      if (!chip) return;
      monthTagFilter = chip.getAttribute('data-month-filter');
      var chips = this.querySelectorAll('.filter-chip');
      for (var c = 0; c < chips.length; c++) {
        var active = chips[c].getAttribute('data-month-filter') === monthTagFilter;
        chips[c].classList.toggle('is-active', active);
        chips[c].setAttribute('aria-selected', active ? 'true' : 'false');
      }
      renderMonthList(cachedMonthSummary || L.summarizeMonth(S, selectedMonth));
    });
    el('month-search-input').addEventListener('input', function () {
      monthSearchQuery = this.value;
      if (monthSearchTimer) clearTimeout(monthSearchTimer);
      monthSearchTimer = setTimeout(function () {
        monthSearchTimer = null;
        renderMonthList(cachedMonthSummary || L.summarizeMonth(S, selectedMonth));
      }, 120);
    });
    el('month-account-filter').addEventListener('change', function () {
      monthAccountFilter = this.value || 'all';
      renderMonthList(cachedMonthSummary || L.summarizeMonth(S, selectedMonth));
    });
    el('month-tx-container').addEventListener('click', function (e) {
      var row = e.target.closest('[data-edit-tx]');
      if (row) Forms.openTxDrawer({ txId: row.getAttribute('data-edit-tx') });
    });

    // Budgets actions
    el('add-budget-btn').addEventListener('click', function () {
      Forms.openBudgetModal({ month: selectedMonth });
    });
    el('budgets-list-container').addEventListener('click', function (e) {
      var card = e.target.closest('[data-edit-budget]');
      if (card) {
        Forms.openBudgetModal({ budgetId: card.getAttribute('data-edit-budget') });
        return;
      }
      if (e.target.closest('#budgets-empty-add')) {
        Forms.openBudgetModal({ month: selectedMonth });
        return;
      }
      if (e.target.closest('#budgets-copy-prev')) {
        Forms.copyBudgetsFromPreviousMonth(selectedMonth);
      }
    });

    // CSV export
    el('export-csv-btn').addEventListener('click', function () {
      var txs = L.getActiveTransactions(S);
      if (txs.length === 0) {
        showToast('No transactions to export yet');
        return;
      }
      var csv = '\uFEFF' + L.buildCsv(S, F);
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'paisawise-transactions-' + F.istNowParts().date + '.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      showToast('Exported ' + txs.length + ' transaction' + (txs.length === 1 ? '' : 's'));
    });

    // Full JSON backup export
    el('export-json-btn').addEventListener('click', function () {
      var backup = L.buildBackupJson(S);
      if (backup.totalRecords === 0) {
        showToast('No data to back up yet');
        return;
      }
      var blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8;' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'paisawise-backup-' + F.istNowParts().date + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      showToast('Backed up ' + backup.totalRecords + ' records');
    });

    // Full JSON backup import / restore
    el('import-json-btn').addEventListener('click', function () {
      el('import-json-input').click();
    });
    el('import-json-input').addEventListener('change', function () {
      var file = this.files && this.files[0];
      this.value = '';
      if (!file) return;
      var session = Sync.getSession();
      var userId = session && session.user ? session.user.id : '';
      if (!userId) return;

      var reader = new FileReader();
      reader.onload = function () {
        var parsed;
        try {
          parsed = JSON.parse(String(reader.result || ''));
        } catch (err) {
          showToast('Invalid JSON backup file');
          return;
        }
        if (!parsed || !parsed.data || typeof parsed.data !== 'object') {
          showToast('Unrecognized backup format');
          return;
        }
        var nowIso = new Date().toISOString();
        var entries = [];
        var skipped = 0;

        var accountIdMap = {};
        var tagIdMap = {};
        var seenAcctNames = {};
        var seenTagNames = {};
        var knownAccountIds = new Set(S.getRows('finance_accounts').map(function (a) { return a.id; }));
        var knownTagIds = new Set(S.getRows('finance_tags').map(function (t) { return t.id; }));
        var knownTxIds = new Set(S.getRows('finance_transactions').map(function (x) { return x.id; }));
        var timeRe = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
        var dateRe = /^\d{4}-\d{2}-\d{2}$/;
        var monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;

        // 1. Accounts (dedupe by active name to avoid 23505 conflicts)
        var rawAccts = Array.isArray(parsed.data.finance_accounts) ? parsed.data.finance_accounts : [];
        rawAccts.forEach(function (row) {
          if (!row || typeof row !== 'object' || !row.id) { skipped++; return; }
          var cleanName = String(row.name || '').trim();
          if (!cleanName) { skipped++; return; }
          var acctKey = cleanName.toLowerCase();
          var byName = !row.deleted_at ? (seenAcctNames[acctKey] || L.findAccountByName(S, cleanName)) : null;
          var targetId = byName ? (typeof byName === 'string' ? byName : byName.id) : row.id;
          accountIdMap[row.id] = targetId;
          knownAccountIds.add(targetId);
          if (!row.deleted_at && !seenAcctNames[acctKey]) seenAcctNames[acctKey] = targetId;
          if (!byName) {
            entries.push({
              table: 'finance_accounts',
              record: Object.assign({}, row, {
                id: targetId,
                user_id: userId,
                name: cleanName.slice(0, 80),
                kind: (['bank', 'cash', 'credit', 'upi', 'wallet', 'other'].indexOf(row.kind) !== -1) ? row.kind : 'upi',
                opening_balance_paise: Math.round(Number(row.opening_balance_paise) || 0),
                updated_at: nowIso,
                deleted_at: row.deleted_at || null
              })
            });
          }
        });

        // 2. Tags (dedupe by active name)
        var rawTags = Array.isArray(parsed.data.finance_tags) ? parsed.data.finance_tags : [];
        rawTags.forEach(function (row) {
          if (!row || typeof row !== 'object' || !row.id) { skipped++; return; }
          var cleanName = String(row.name || '').trim();
          if (!cleanName) { skipped++; return; }
          var tagKey = cleanName.toLowerCase();
          var byName = !row.deleted_at ? (seenTagNames[tagKey] || L.findTagByName(S, cleanName)) : null;
          var targetId = byName ? (typeof byName === 'string' ? byName : byName.id) : row.id;
          tagIdMap[row.id] = targetId;
          knownTagIds.add(targetId);
          if (!row.deleted_at && !seenTagNames[tagKey]) seenTagNames[tagKey] = targetId;
          if (!byName) {
            entries.push({
              table: 'finance_tags',
              record: Object.assign({}, row, {
                id: targetId,
                user_id: userId,
                name: cleanName.slice(0, 60),
                updated_at: nowIso,
                deleted_at: row.deleted_at || null
              })
            });
          }
        });

        // 3. Transactions (validate constraints & remapped FK IDs)
        var rawTxs = Array.isArray(parsed.data.finance_transactions) ? parsed.data.finance_transactions : [];
        rawTxs.forEach(function (row) {
          if (!row || typeof row !== 'object' || !row.id) { skipped++; return; }
          var txType = row.type;
          var amt = Math.round(Number(row.amount_paise) || 0);
          var acctId = accountIdMap[row.account_id] || row.account_id;
          var toAcctId = row.to_account_id ? (accountIdMap[row.to_account_id] || row.to_account_id) : null;
          if (['expense', 'income', 'transfer'].indexOf(txType) === -1 || amt <= 0 || !knownAccountIds.has(acctId)) {
            skipped++; return;
          }
          if (txType === 'transfer' && (!toAcctId || toAcctId === acctId || !knownAccountIds.has(toAcctId))) {
            skipped++; return;
          }
          if (txType !== 'transfer') toAcctId = null;
          var mode = (row.payment_mode === 'cash' || row.payment_mode === 'card') ? row.payment_mode : 'upi';
          var occurredOn = dateRe.test(String(row.occurred_on || '')) ? row.occurred_on : F.istNowParts().date;
          knownTxIds.add(row.id);
          entries.push({
            table: 'finance_transactions',
            record: Object.assign({}, row, {
              id: row.id,
              user_id: userId,
              type: txType,
              amount_paise: amt,
              description: String(row.description || '').slice(0, 200),
              account_id: acctId,
              to_account_id: toAcctId,
              payment_mode: mode,
              occurred_on: occurredOn,
              occurred_at: row.occurred_at || F.istDateTimeToIso(occurredOn, '12:00'),
              updated_at: nowIso,
              deleted_at: row.deleted_at || null
            })
          });
        });

        // 4. Transaction tags
        var rawLinks = Array.isArray(parsed.data.finance_transaction_tags) ? parsed.data.finance_transaction_tags : [];
        rawLinks.forEach(function (row) {
          if (!row || typeof row !== 'object' || !row.id || !row.transaction_id || !row.tag_id) { skipped++; return; }
          var mappedTag = tagIdMap[row.tag_id] || row.tag_id;
          if (!knownTxIds.has(row.transaction_id) || !knownTagIds.has(mappedTag)) { skipped++; return; }
          var curL = L.getTxTagLinksAll(S, row.transaction_id).find(function (l) { return l.tag_id === mappedTag; });
          entries.push({
            table: 'finance_transaction_tags',
            record: Object.assign({}, row, {
              id: curL ? curL.id : row.id,
              user_id: userId,
              tag_id: mappedTag,
              position: Math.max(0, Math.round(Number(row.position) || 0)),
              updated_at: nowIso,
              deleted_at: row.deleted_at || null
            })
          });
        });

        // 5. Budgets
        var rawBudgets = Array.isArray(parsed.data.finance_budgets) ? parsed.data.finance_budgets : [];
        rawBudgets.forEach(function (row) {
          if (!row || typeof row !== 'object' || !row.id || !row.tag_id || !monthRe.test(String(row.month || ''))) {
            skipped++; return;
          }
          var mappedTag = tagIdMap[row.tag_id] || row.tag_id;
          var lim = Math.round(Number(row.limit_paise) || 0);
          if (!knownTagIds.has(mappedTag) || lim <= 0) { skipped++; return; }
          var curB = L.findBudgetRow(S, mappedTag, row.month);
          entries.push({
            table: 'finance_budgets',
            record: Object.assign({}, row, {
              id: curB ? curB.id : row.id,
              user_id: userId,
              tag_id: mappedTag,
              limit_paise: lim,
              updated_at: nowIso,
              deleted_at: row.deleted_at || null
            })
          });
        });

        // 6. Reminders
        var rawRems = Array.isArray(parsed.data.finance_reminders) ? parsed.data.finance_reminders : [];
        rawRems.forEach(function (row) {
          var slot = Math.round(Number(row && row.slot_number) || 0);
          if (!row || !row.id || slot < 1 || slot > 5 || !timeRe.test(String(row.time_ist || ''))) {
            skipped++; return;
          }
          var curRem = S.getRows('finance_reminders').find(function (r) { return r.slot_number === slot; });
          entries.push({
            table: 'finance_reminders',
            record: Object.assign({}, row, {
              id: curRem ? curRem.id : row.id,
              user_id: userId,
              slot_number: slot,
              label: String(row.label || '').slice(0, 60),
              enabled: Boolean(row.enabled),
              updated_at: nowIso,
              deleted_at: row.deleted_at || null
            })
          });
        });

        // 7. Settings
        var rawSets = Array.isArray(parsed.data.finance_settings) ? parsed.data.finance_settings : [];
        rawSets.forEach(function (row) {
          if (!row || !row.id) { skipped++; return; }
          var curSet = Notif ? Notif.getSettingsRow() : null;
          var sumTime = timeRe.test(String(row.monthly_summary_time || '')) ? row.monthly_summary_time : '09:00';
          var dismissedM = row.last_dismissed_summary_month && monthRe.test(String(row.last_dismissed_summary_month))
            ? row.last_dismissed_summary_month : null;
          entries.push({
            table: 'finance_settings',
            record: Object.assign({}, row, {
              id: curSet ? curSet.id : row.id,
              user_id: userId,
              reminders_enabled: Boolean(row.reminders_enabled),
              monthly_summary_enabled: Boolean(row.monthly_summary_enabled),
              monthly_summary_time: sumTime,
              timezone: 'Asia/Kolkata',
              last_dismissed_summary_month: dismissedM,
              updated_at: nowIso,
              deleted_at: row.deleted_at || null
            })
          });
        });

        if (entries.length === 0) {
          showToast(skipped > 0 ? 'No valid records found in backup' : 'No records found in backup');
          return;
        }
        var msg = 'Restore ' + entries.length + ' record' + (entries.length === 1 ? '' : 's')
          + (skipped > 0 ? ' (' + skipped + ' invalid/duplicate skipped)' : '')
          + ' and sync to your account?';
        var ok = global.confirm(msg);
        if (!ok) return;
        S.putManyLocalAndQueue(entries).then(function () {
          showToast('Restored ' + entries.length + ' records');
          Sync.schedulePush(200);
        }).catch(function (err) {
          showToast((err && err.message) ? err.message : 'Restore failed');
        });
      };
      reader.onerror = function () {
        showToast('Could not read file');
      };
      reader.readAsText(file);
    });

    // Install app prompt (Android / desktop Chrome)
    global.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      var card = el('settings-install-card');
      if (card) card.hidden = false;
    });
    global.addEventListener('appinstalled', function () {
      deferredInstallPrompt = null;
      var card = el('settings-install-card');
      if (card) card.hidden = true;
      showToast('Paisawise installed');
    });
    el('install-app-btn').addEventListener('click', function () {
      if (!deferredInstallPrompt) return;
      var promptEvt = deferredInstallPrompt;
      deferredInstallPrompt = null;
      promptEvt.prompt();
      promptEvt.userChoice.then(function () {
        var card = el('settings-install-card');
        if (card) card.hidden = true;
      }).catch(function () {});
    });

    // Settings actions
    el('add-account-btn').addEventListener('click', function () {
      Forms.openAccountModal(null);
    });
    el('settings-accounts-list').addEventListener('click', function (e) {
      var row = e.target.closest('[data-edit-account]');
      if (row) Forms.openAccountModal(row.getAttribute('data-edit-account'));
    });
    el('add-tag-btn').addEventListener('click', function () {
      Forms.openTagModal(null);
    });
    el('settings-tags-list').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-edit-tag]');
      if (chip) Forms.openTagModal(chip.getAttribute('data-edit-tag'));
    });

    // Manual sync buttons
    function triggerSync() {
      Sync.syncNow().then(function (res) {
        if (res && res.ok) showToast('Synced');
        else if (res && res.action === 'offline') showToast('Offline — saved locally');
        else if (res && res.error) showToast(res.error);
      });
    }
    el('sidebar-sync-btn').addEventListener('click', triggerSync);
    el('mobile-sync-pill').addEventListener('click', triggerSync);
    el('settings-sync-now-btn').addEventListener('click', triggerSync);
    el('banner-retry-sync-btn').addEventListener('click', triggerSync);

    // In-app reminder / monthly summary banner
    el('inapp-banner-primary').addEventListener('click', function () {
      if (!activeBanner) return;
      if (activeBanner.kind === 'monthly_summary') {
        selectedMonth = activeBanner.month;
        monthTagFilter = 'all';
        navigate('month');
        if (Notif) Notif.dismissMonthlySummary(activeBanner.month);
      } else {
        Forms.openTxDrawer();
      }
    });
    el('inapp-banner-dismiss').addEventListener('click', function () {
      if (!activeBanner || !Notif) return;
      if (activeBanner.kind === 'monthly_summary') {
        Notif.dismissMonthlySummary(activeBanner.month);
      } else {
        Notif.dismissReminderSlot(activeBanner.date, activeBanner.slotNumber);
      }
    });

    // Notification settings
    el('reminders-master-toggle').addEventListener('change', function () {
      if (!Notif) return;
      Notif.updateSettings({ reminders_enabled: this.checked });
      showToast(this.checked ? 'Daily reminders enabled' : 'Daily reminders paused');
    });
    el('reminders-slots-list').addEventListener('change', function (e) {
      if (!Notif) return;
      var timeInput = e.target.closest('[data-reminder-time]');
      if (timeInput) {
        var slotNum = parseInt(timeInput.getAttribute('data-reminder-time'), 10);
        if (/^\d{2}:\d{2}$/.test(timeInput.value)) {
          Notif.updateReminderSlot(slotNum, { time_ist: timeInput.value });
          showToast('Reminder updated to ' + F.formatTime12(timeInput.value) + ' IST');
        } else {
          var savedSlot = Notif.getReminderRows().find(function (r) { return r.slot_number === slotNum; });
          if (savedSlot) timeInput.value = savedSlot.time_ist;
          showToast('Pick a valid time');
        }
        return;
      }
      var toggle = e.target.closest('[data-reminder-enabled]');
      if (toggle) {
        var tSlot = parseInt(toggle.getAttribute('data-reminder-enabled'), 10);
        Notif.updateReminderSlot(tSlot, { enabled: toggle.checked });
      }
    });
    el('monthly-summary-toggle').addEventListener('change', function () {
      if (!Notif) return;
      Notif.updateSettings({ monthly_summary_enabled: this.checked });
    });
    el('monthly-summary-time').addEventListener('change', function () {
      if (!Notif) return;
      if (/^\d{2}:\d{2}$/.test(this.value)) {
        Notif.updateSettings({ monthly_summary_time: this.value });
        showToast('Monthly summary time updated');
      } else {
        var curSet = Notif.getSettingsRow();
        this.value = (curSet && curSet.monthly_summary_time) || '09:00';
        showToast('Pick a valid time');
      }
    });

    // Sign out
    el('signout-btn').addEventListener('click', function () {
      var pending = S.getPendingCount();
      if (pending > 0) {
        var proceed = global.confirm(
          'You have ' + pending + ' unsynced change' + (pending === 1 ? '' : 's')
          + '. Signing out clears local data on this device. Sign out anyway?'
        );
        if (!proceed) return;
      }
      Sync.signOut().then(function () {
        cachedMonthSummary = null;
        monthSearchQuery = '';
        monthTagFilter = 'all';
        monthAccountFilter = 'all';
        el('month-search-input').value = '';
        if (Notif) Notif.reset();
        renderInAppBanner(null);
        Forms.closeTxDrawer();
        navigate('today');
        showAuthView(false);
        showToast('Signed out');
      });
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', function (e) {
      if (!Sync.getSession()) return;
      if (e.key === 'Escape') {
        if (Forms.closeTopmost()) e.preventDefault();
        return;
      }
      if (Forms.isAnyOpen()) return;
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) {
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        Forms.openTxDrawer();
      }
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var host = global.location && global.location.hostname;
    var proto = global.location && global.location.protocol;
    var isLocal = host === 'localhost' || host === '127.0.0.1';
    if (proto !== 'https:' && !isLocal) return;

    var hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.register('sw.js').catch(function () {});
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController) {
        showToast('App updated — reload for the latest version');
      }
      hadController = true;
    });
  }

  function requestPersistentStorage() {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(function () {});
    }
  }

  function boot() {
    syncThemeUI();
    Forms.init({
      onToast: showToast,
      onNavigate: navigate
    });
    bindEvents();
    registerServiceWorker();
    requestPersistentStorage();

    S.open().then(function () {
      S.subscribe(function () {
        scheduleRender();
      });
      Sync.onStatusChange(function (status) {
        renderSyncStatus(status);
        if (!status.signedIn && el('view-login').hidden) {
          showAuthView(false);
        }
      });

      var session = Sync.getSession();
      showAuthView(Boolean(session));
      var lastRenderedDate = F.istNowParts().date;
      if (Notif) {
        Notif.start({
          onBannerChange: function (banner) {
            renderInAppBanner(banner);
            // Auto-refresh Today view if tab stays open across IST midnight.
            var curDate = F.istNowParts().date;
            if (curDate !== lastRenderedDate) {
              lastRenderedDate = curDate;
              renderActivePage();
            }
          }
        });
      }
      return Sync.init().then(function (res) {
        if (session && res && res.ok && Notif) {
          return Notif.ensureDefaults();
        }
      }).then(function () {
        if (Notif) Notif.notifyBannerChange();
      });
    }).catch(function (err) {
      showAuthView(false);
      var errEl = el('login-error');
      errEl.hidden = false;
      errEl.textContent = (err && err.message) ? err.message : 'Failed to initialize local storage.';
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
