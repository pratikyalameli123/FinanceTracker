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
  var PRIVACY_KEY = 'finance.privacy';
  var CHART_MODE_KEY = 'finance.chartMode';
  var activePage = 'today';
  var selectedMonth = F.istNowParts().month;
  var monthTagFilter = 'all'; // 'all' | '__untagged__' | tagId
  var monthTypeFilter = 'all'; // 'all' | 'expense' | 'income' | 'transfer'
  var monthAccountFilter = 'all'; // 'all' | accountId
  var monthModeFilter = 'all'; // 'all' | 'upi' | 'card' | 'cash'
  var monthChartMode = 'bars'; // 'bars' | 'heatmap'
  var monthSearchQuery = '';
  var periodViewMode = 'month'; // 'month' | 'year'
  var yearBasis = 'calendar'; // 'calendar' | 'fy'
  var selectedYear = F.istNowParts().year;
  var selectedFyStart = F.getFiscalYearStart(F.istNowParts().month);
  var cachedMonthSummary = null;
  var cachedYearSummary = null;
  var selectedDailyDate = '';
  var hoveredDailyDate = '';
  var selectedYearBarMonth = '';
  var hoveredYearBarMonth = '';
  var tagsReorderMode = false;
  var cmdkItems = [];
  var cmdkActiveIdx = 0;
  var monthSearchTimer = null;
  var activeBanner = null;
  var deferredInstallPrompt = null;
  var toastTimer = null;
  var toastActionFn = null;
  var renderScheduled = false;
  var privacyMasked = false;
  var queueDiscardArmedKey = '';
  var pendingQuickAdd = false;

  try {
    monthChartMode = localStorage.getItem(CHART_MODE_KEY) === 'heatmap' ? 'heatmap' : 'bars';
  } catch (e) {}

  try {
    pendingQuickAdd = new URLSearchParams(global.location.search).get('action') === 'add';
  } catch (e) {}
  try {
    privacyMasked = localStorage.getItem(PRIVACY_KEY) === '1';
  } catch (e) {}
  F.setPrivacyMode(privacyMasked);

  var MOON_ICON = '<svg class="icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  var SUN_ICON = '<svg class="icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  var EYE_ICON = '<svg class="icon-18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF_ICON = '<svg class="icon-18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/></svg>';

  function el(id) {
    return document.getElementById(id);
  }

  function showToast(msg, opts) {
    var toast = el('toast');
    var textEl = el('toast-text');
    var actionBtn = el('toast-action-btn');
    if (!toast) return;
    opts = opts || {};
    if (textEl) textEl.textContent = msg;
    else toast.textContent = msg;
    toastActionFn = (opts.actionLabel && typeof opts.onAction === 'function') ? opts.onAction : null;
    if (actionBtn) {
      if (toastActionFn) {
        actionBtn.textContent = opts.actionLabel;
        actionBtn.hidden = false;
      } else {
        actionBtn.hidden = true;
        actionBtn.textContent = '';
      }
    }
    toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    var ms = typeof opts.durationMs === 'number' ? opts.durationMs : 2600;
    toastTimer = setTimeout(function () {
      toast.hidden = true;
      toastActionFn = null;
      if (actionBtn) actionBtn.hidden = true;
    }, ms);
  }

  function downloadCsv(csvContent, filename, countLabel) {
    var blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('Exported ' + countLabel);
  }

  /* ------------------------------------------------------------------------
     Local Prefs (Recurring Bills & Budget Rollover — zero DB schema changes)
     ------------------------------------------------------------------------ */

  function getCurrentUserId() {
    var session = Sync.getSession();
    return session && session.user ? session.user.id : '';
  }

  function getRecurringBills() {
    var uid = getCurrentUserId();
    if (!uid) return [];
    var rows = S.getMeta('recurring_bills:' + uid, []);
    return Array.isArray(rows) ? rows : [];
  }

  function saveRecurringBills(bills) {
    var uid = getCurrentUserId();
    if (!uid) return Promise.resolve();
    var clean = Array.isArray(bills) ? bills : [];
    return S.setMeta('recurring_bills:' + uid, clean).then(function () {
      renderActivePage();
    });
  }

  function advanceRecurringBill(billId) {
    var bills = getRecurringBills().slice();
    var idx = bills.findIndex(function (b) { return b.id === billId; });
    if (idx === -1) return Promise.resolve(null);
    var cur = bills[idx];
    var prev = { prevDueOn: cur.next_due_on, prevLastLoggedOn: cur.last_logged_on || null };
    var todayStr = F.istNowParts().date;
    var nextDue = F.advanceRecurringDate(cur.next_due_on || todayStr, cur.frequency || 'monthly', cur.due_day);
    bills[idx] = Object.assign({}, cur, {
      next_due_on: nextDue,
      last_logged_on: todayStr,
      updated_at: new Date().toISOString()
    });
    return saveRecurringBills(bills).then(function () { return prev; });
  }

  function restoreRecurringBillSchedule(billId, prevDueOn, prevLastLoggedOn) {
    var bills = getRecurringBills().slice();
    var idx = bills.findIndex(function (b) { return b.id === billId; });
    if (idx === -1) return Promise.resolve();
    bills[idx] = Object.assign({}, bills[idx], {
      next_due_on: prevDueOn,
      last_logged_on: prevLastLoggedOn,
      updated_at: new Date().toISOString()
    });
    return saveRecurringBills(bills);
  }

  function getBudgetRollover() {
    var uid = getCurrentUserId();
    if (!uid) return { enabledByTag: {} };
    var cfg = S.getMeta('budget_rollover:' + uid, null);
    if (!cfg || typeof cfg !== 'object') return { enabledByTag: {} };
    return {
      enabledByTag: (cfg.enabledByTag && typeof cfg.enabledByTag === 'object') ? cfg.enabledByTag : {}
    };
  }

  function setBudgetRolloverTag(tagId, enabled) {
    var uid = getCurrentUserId();
    if (!uid || !tagId) return Promise.resolve();
    var cur = getBudgetRollover();
    var nextMap = Object.assign({}, cur.enabledByTag);
    if (enabled) nextMap[tagId] = true;
    else delete nextMap[tagId];
    return S.setMeta('budget_rollover:' + uid, { enabledByTag: nextMap }).then(function () {
      renderActivePage();
    });
  }

  /* ------------------------------------------------------------------------
     Privacy Mask Toggle
     ------------------------------------------------------------------------ */

  function syncPrivacyUI() {
    var slots = document.querySelectorAll('.privacy-icon-slot');
    for (var i = 0; i < slots.length; i++) {
      slots[i].innerHTML = privacyMasked ? EYE_OFF_ICON : EYE_ICON;
    }
    var label = privacyMasked ? 'Show amounts' : 'Hide amounts';
    var btns = document.querySelectorAll('.js-privacy-toggle');
    for (var j = 0; j < btns.length; j++) {
      btns[j].setAttribute('aria-label', label);
      btns[j].setAttribute('title', label);
      btns[j].setAttribute('aria-pressed', privacyMasked ? 'true' : 'false');
    }
    var sideLabel = el('sidebar-privacy-label');
    if (sideLabel) sideLabel.textContent = label;
  }

  function togglePrivacy() {
    privacyMasked = !privacyMasked;
    F.setPrivacyMode(privacyMasked);
    try { localStorage.setItem(PRIVACY_KEY, privacyMasked ? '1' : '0'); } catch (e) {}
    syncPrivacyUI();
    if (Notif) Notif.notifyBannerChange();
    renderActivePage();
  }

  function consumePendingQuickAdd() {
    if (!pendingQuickAdd || !Sync.getSession()) return;
    pendingQuickAdd = false;
    try {
      var url = new URL(global.location.href);
      if (url.searchParams.has('action')) {
        url.searchParams.delete('action');
        global.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch (e) {}
    Forms.openTxDrawer();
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

    renderSyncQueue();
  }

  function formatOutboxItemTitle(item) {
    var tableLabels = {
      finance_accounts: 'Account',
      finance_tags: 'Tag',
      finance_transactions: 'Transaction',
      finance_transaction_tags: 'Tag link',
      finance_budgets: 'Budget',
      finance_reminders: 'Reminder',
      finance_settings: 'Settings'
    };
    var p = item.payload || {};
    var kind = tableLabels[item.table] || item.table;
    var detail = '';
    if (item.table === 'finance_transactions') {
      detail = (p.description || (p.type ? p.type.charAt(0).toUpperCase() + p.type.slice(1) : 'Entry'))
        + (p.amount_paise ? ' \u00B7 ' + F.formatDisplay(p.amount_paise) : '');
    } else if (item.table === 'finance_accounts' || item.table === 'finance_tags') {
      detail = p.name || '';
    } else if (item.table === 'finance_budgets') {
      detail = p.month || '';
    } else if (item.table === 'finance_reminders') {
      detail = p.label || ('Slot ' + (p.slot_number || ''));
    } else if (item.table === 'finance_settings') {
      detail = 'Preferences';
    } else if (item.table === 'finance_transaction_tags') {
      var tObj = p.tag_id ? S.getById('finance_tags', p.tag_id) : null;
      detail = tObj ? tObj.name : '';
    }
    if (p.deleted_at) detail = detail ? detail + ' (deleted)' : 'Deleted';
    return detail ? kind + ': ' + detail : kind;
  }

  function renderSyncQueue() {
    var summaryEl = el('sync-queue-summary');
    var listEl = el('sync-queue-list');
    if (!summaryEl || !listEl) return;
    var items = S.getOutboxSorted();
    var count = items.length;
    var hasErr = items.some(function (it) { return Boolean(Sync.getItemError(it.key)); });
    var syncMeta = el('settings-group-sync-meta');
    if (syncMeta) syncMeta.textContent = count > 0 ? (count + ' pending') : 'Up to date';
    summaryEl.textContent = 'Pending queue (' + count + ')' + (hasErr ? ' \u00B7 Error' : '');
    summaryEl.classList.toggle('is-error', hasErr);

    if (count === 0) {
      queueDiscardArmedKey = '';
      listEl.innerHTML = '<p class="body-xs text-muted">No pending changes.</p>';
      return;
    }

    // Skip rebuilding queue DOM while Settings isn't visible or panel is collapsed.
    var detailsEl = el('sync-queue-details');
    if (activePage !== 'settings' && (!detailsEl || !detailsEl.open)) {
      return;
    }

    listEl.innerHTML = items.map(function (item) {
      var errMsg = Sync.getItemError(item.key);
      var armed = queueDiscardArmedKey === item.key;
      var qTime = item.queuedAt ? F.formatTime12(new Date(item.queuedAt).toISOString()) : '';
      var depCount = Sync.getDependentOutboxCount(item);
      return '<div class="sync-queue-item">'
        + '<div class="sync-queue-item-info">'
        + '<span class="sync-queue-item-title">' + F.escapeHtml(formatOutboxItemTitle(item)) + '</span>'
        + (qTime ? '<span class="body-xs text-muted tabular-nums">Queued ' + F.escapeHtml(qTime) + '</span>' : '')
        + (errMsg ? '<span class="body-xs text-danger">' + F.escapeHtml(errMsg) + '</span>' : '')
        + (armed && depCount > 0 ? '<span class="body-xs text-warning">Note: ' + depCount + ' linked pending change' + (depCount === 1 ? '' : 's') + ' depend on this item.</span>' : '')
        + '</div>'
        + '<div class="sync-queue-item-actions">'
        + '<button type="button" class="btn-outline btn-xs" data-queue-retry="' + F.escapeHtml(item.key) + '">Retry</button>'
        + '<button type="button" class="' + (armed ? 'btn-danger' : 'btn-danger-outline') + ' btn-xs" data-queue-discard="' + F.escapeHtml(item.key) + '">'
        + (armed ? 'Confirm' : 'Discard') + '</button>'
        + '</div>'
        + '</div>';
    }).join('');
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
      var dotColor = F.getTagColor(t.name);
      return '<span class="tx-tag-pill' + (t.isMain ? ' is-main' : '') + '"'
        + (t.isMain ? ' title="Main tag (counts in budgets &amp; %)"' : '')
        + '>'
        + '<span class="tag-dot" style="background:' + dotColor + '" aria-hidden="true"></span>'
        + F.escapeHtml(t.name)
        + '</span>';
    }).join('');

    var timeLabel = tx.occurred_at ? F.formatTime12(tx.occurred_at) : '';
    var amtClass = 'tx-amount tabular-nums';
    var amtStr = F.formatDisplay(tx.amount_paise);
    if (tx.type === 'income') {
      amtClass += ' is-income';
      if (!F.isPrivacyMode()) amtStr = '+' + amtStr;
    } else if (tx.type === 'transfer') {
      amtClass += ' is-transfer';
    } else {
      if (!F.isPrivacyMode()) amtStr = '\u2212' + amtStr;
    }

    return '<div class="tx-row-wrap">'
      + '<button type="button" class="tx-row" data-edit-tx="' + F.escapeHtml(tx.id) + '">'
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
      + '</button>'
      + '<button type="button" class="tx-repeat-icon-btn desktop-only" data-repeat-tx="' + F.escapeHtml(tx.id) + '" title="Repeat today" aria-label="Repeat transaction today">'
      + '<svg class="icon-14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>'
      + '</button>'
      + '</div>';
  }

  function renderToday() {
    var todayStr = F.istNowParts().date;
    el('today-date-label').textContent = F.formatFullDate(todayStr);

    var summary = L.summarizeDay(S, todayStr);
    el('today-spent-total').textContent = F.formatDisplay(summary.spentPaise);
    el('today-count-desktop').textContent = String(summary.count);
    el('today-count-mobile').textContent = summary.count + (summary.count === 1 ? ' entry' : ' entries');

    var extra = el('today-extra-totals');
    var extras = [];
    if (summary.incomePaise > 0) {
      extras.push('<span class="extra-income tabular-nums">Income ' + F.escapeHtml(F.formatDisplay(summary.incomePaise, { showPlus: true })) + '</span>');
    }
    if (summary.transferPaise > 0) {
      extras.push('<span class="tabular-nums">Transfers ' + F.escapeHtml(F.formatDisplay(summary.transferPaise)) + '</span>');
    }
    if (extras.length > 0) {
      extra.hidden = false;
      extra.innerHTML = extras.join('');
    } else {
      extra.hidden = true;
      extra.innerHTML = '';
    }

    // Today pacing: 30d daily average + safe-to-spend daily budget pace
    var pacingEl = el('today-pacing-wrap');
    if (pacingEl) {
      var nowIst = F.istNowParts();
      var avg30 = L.get30DayDailyAverage(S, todayStr, F);
      var bSumCur = L.summarizeBudgets(S, nowIst.month, getBudgetRollover());
      var pParts = [];
      if (avg30 > 0) {
        pParts.push('<div class="pacing-meta-row"><span class="body-xs text-muted">30d daily avg</span><span class="body-xs tabular-nums">' + F.escapeHtml(F.formatDisplay(avg30)) + '</span></div>');
      }
      if (bSumCur.totalBudgetedPaise > 0) {
        var mParts = nowIst.month.split('-');
        var totalDays = new Date(Date.UTC(parseInt(mParts[0], 10), parseInt(mParts[1], 10), 0)).getUTCDate();
        var daysLeft = Math.max(1, totalDays - nowIst.day + 1);
        var remTotal = Math.max(0, bSumCur.totalBudgetedPaise - bSumCur.totalSpentPaise + summary.spentPaise);
        var safePerDay = Math.floor(remTotal / daysLeft);
        var pctToday = safePerDay > 0 ? Math.min(100, Math.round((summary.spentPaise / safePerDay) * 100)) : (summary.spentPaise > 0 ? 100 : 0);
        var isOverSafe = summary.spentPaise > safePerDay && safePerDay >= 0;
        var fillCls = isOverSafe ? ' is-over' : (pctToday >= 80 ? ' is-warning' : '');
        pParts.push(
          '<div class="pacing-meta-row">'
          + '<span class="body-xs text-muted">Safe today (' + daysLeft + 'd left)</span>'
          + '<span class="body-xs tabular-nums' + (isOverSafe && !F.isPrivacyMode() ? ' text-danger' : '') + '">'
          + F.escapeHtml(F.formatDisplay(safePerDay)) + '/day</span></div>'
          + '<div class="progress-track"><div class="progress-fill' + fillCls + '" style="width:' + pctToday + '%"></div></div>'
        );
      }
      if (pParts.length > 0) {
        pacingEl.hidden = false;
        pacingEl.innerHTML = pParts.join('');
      } else {
        pacingEl.hidden = true;
        pacingEl.innerHTML = '';
      }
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
          + '<span class="breakdown-item-name"><span class="tag-dot" style="background:' + F.getTagColor(row.name) + '" aria-hidden="true"></span>' + F.escapeHtml(row.name) + '</span>'
          + '<span class="breakdown-item-amount tabular-nums">' + F.escapeHtml(F.formatDisplay(row.amountPaise)) + '</span>'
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
        return '<li>'
          + '<button type="button" class="breakdown-item breakdown-item-btn" data-jump-account="' + F.escapeHtml(a.id) + '">'
          + '<span class="breakdown-item-name">' + F.accountKindIcon(a.kind) + F.escapeHtml(a.name) + '</span>'
          + '<span class="breakdown-item-right">'
          + '<span class="breakdown-item-amount tabular-nums' + (bal < 0 && !F.isPrivacyMode() ? ' text-danger' : '') + '">'
          + F.escapeHtml(F.formatDisplay(bal))
          + '</span>'
          + '<svg class="icon-14 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>'
          + '</span>'
          + '</button>'
          + '</li>';
      }).join('');
      if (accounts.length > 1) {
        rowsHtml += '<li class="breakdown-item breakdown-item-total">'
          + '<span class="breakdown-item-name">Total</span>'
          + '<span class="breakdown-item-amount tabular-nums' + (totalPaise < 0 && !F.isPrivacyMode() ? ' text-danger' : '') + '">'
          + F.escapeHtml(F.formatDisplay(totalPaise))
          + '</span>'
          + '</li>';
      }
      balList.innerHTML = rowsHtml;
    }

    // Due recurring bills card (calm one-tap logging)
    var dueCard = el('today-bills-due-card');
    if (dueCard) {
      var dueBills = L.getDueRecurringBills(getRecurringBills(), todayStr);
      if (dueBills.length === 0) {
        dueCard.hidden = true;
        dueCard.innerHTML = '';
      } else {
        dueCard.hidden = false;
        dueCard.innerHTML = '<div class="settings-card-head">'
          + '<h2 class="title-md">Bills due (' + dueBills.length + ')</h2>'
          + '<span class="body-xs text-muted">One-tap log</span>'
          + '</div>'
          + '<div class="bills-due-list">'
          + dueBills.map(function (b) {
            var overdueDays = F.daysBetweenDates(b.next_due_on, todayStr);
            var dueLabel = overdueDays <= 0 ? 'Due today' : ('Overdue ' + overdueDays + 'd');
            var acct = b.account_id ? S.getById('finance_accounts', b.account_id) : null;
            var acctMissing = !acct || Boolean(acct.deleted_at);
            var metaParts = [dueLabel];
            metaParts.push(acctMissing ? 'Account missing' : acct.name);
            metaParts.push(F.paymentModeLabel(b.payment_mode || 'upi'));
            return '<div class="bill-due-row">'
              + '<div class="bill-due-info">'
              + '<span class="bill-due-title">' + F.escapeHtml(b.title) + '</span>'
              + '<span class="body-xs ' + (overdueDays > 0 || acctMissing ? 'text-warning' : 'text-muted') + '">' + F.escapeHtml(metaParts.join(' \u00B7 ')) + '</span>'
              + '</div>'
              + '<div class="bill-due-right">'
              + '<span class="bill-due-amount tabular-nums' + (b.type === 'income' ? ' text-accent' : '') + '">'
              + F.escapeHtml(F.formatDisplay(b.amount_paise)) + '</span>'
              + '<div class="bill-due-actions">'
              + (acctMissing
                ? '<button type="button" class="btn-outline btn-xs" data-bill-manage="' + F.escapeHtml(b.id) + '">Fix</button>'
                : '<button type="button" class="btn-primary btn-xs" data-bill-log="' + F.escapeHtml(b.id) + '">Log</button>')
              + '<button type="button" class="btn-outline btn-xs" data-bill-edit="' + F.escapeHtml(b.id) + '">Edit</button>'
              + '<button type="button" class="btn-outline btn-xs" data-bill-skip="' + F.escapeHtml(b.id) + '">Skip</button>'
              + '</div>'
              + '</div>'
              + '</div>';
          }).join('')
          + '</div>';
      }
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
        ? F.formatDisplay(g.expensePaise)
        : (g.incomePaise > 0 ? (F.isPrivacyMode() ? F.formatDisplay(g.incomePaise) : '+' + F.formatPaise(g.incomePaise)) : '');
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
     Render: Month & Year / Indian FY View
     ------------------------------------------------------------------------ */

  function syncPeriodViewUI() {
    var isYear = periodViewMode === 'year';
    el('month-period-switcher').hidden = isYear;
    el('year-period-switcher').hidden = !isYear;
    el('month-view-container').hidden = isYear;
    el('year-view-container').hidden = !isYear;
    var viewBtns = document.querySelectorAll('[data-period-view]');
    for (var i = 0; i < viewBtns.length; i++) {
      viewBtns[i].classList.toggle('is-active', viewBtns[i].getAttribute('data-period-view') === periodViewMode);
    }
    var basisBtns = document.querySelectorAll('[data-year-basis]');
    for (var j = 0; j < basisBtns.length; j++) {
      basisBtns[j].classList.toggle('is-active', basisBtns[j].getAttribute('data-year-basis') === yearBasis);
    }
  }

  function getFilteredMonthTransactions(summary) {
    if (!summary) return [];
    var q = String(monthSearchQuery || '').trim().toLowerCase();
    return summary.transactions.filter(function (tx) {
      if (monthTypeFilter !== 'all' && tx.type !== monthTypeFilter) {
        return false;
      }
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
      if (monthModeFilter !== 'all') {
        if (tx.type === 'transfer') return false;
        var txMode = (tx.payment_mode === 'cash' || tx.payment_mode === 'card') ? tx.payment_mode : 'upi';
        if (txMode !== monthModeFilter) return false;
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
  }

  function hasActiveMonthFilters() {
    return monthTagFilter !== 'all'
      || monthTypeFilter !== 'all'
      || monthAccountFilter !== 'all'
      || monthModeFilter !== 'all'
      || Boolean(String(monthSearchQuery || '').trim());
  }

  function syncModeFilterUI() {
    var modeSel = el('month-mode-filter');
    if (modeSel) modeSel.value = monthModeFilter;
    var typeSel = el('month-type-filter');
    if (typeSel) typeSel.value = monthTypeFilter;
    var modeBtns = document.querySelectorAll('#month-mode-list [data-month-mode]');
    for (var i = 0; i < modeBtns.length; i++) {
      var active = modeBtns[i].getAttribute('data-month-mode') === monthModeFilter;
      modeBtns[i].classList.toggle('is-active', active);
      modeBtns[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    var tagBars = document.querySelectorAll('#month-by-tag-list [data-month-tag-bar]');
    for (var j = 0; j < tagBars.length; j++) {
      var tActive = tagBars[j].getAttribute('data-month-tag-bar') === monthTagFilter;
      tagBars[j].classList.toggle('is-active', tActive);
      tagBars[j].setAttribute('aria-pressed', tActive ? 'true' : 'false');
    }
    var chartBtns = document.querySelectorAll('#month-chart-mode-toggle [data-chart-mode]');
    for (var c = 0; c < chartBtns.length; c++) {
      chartBtns[c].classList.toggle('is-active', chartBtns[c].getAttribute('data-chart-mode') === monthChartMode);
    }
  }

  function renderDailyReadout(dateStr) {
    var readout = el('month-daily-readout');
    if (!readout || !cachedMonthSummary) return;
    var nowParts = F.istNowParts();
    var target = dateStr
      ? cachedMonthSummary.dailySeries.find(function (p) { return p.date === dateStr; })
      : null;
    if (!target) {
      readout.textContent = monthChartMode === 'heatmap' ? 'Tap a day to inspect spend' : 'Hover or tap a bar to inspect';
      return;
    }
    readout.textContent = F.formatShortDayHeading(target.date, nowParts.date) + ' \u00B7 ' + F.formatDisplay(target.expensePaise);
  }

  function renderYearChartReadout(monthKey) {
    var readout = el('year-chart-readout');
    if (!readout || !cachedYearSummary) return;
    var pt = monthKey
      ? cachedYearSummary.months.find(function (m) { return m.month === monthKey; })
      : null;
    if (!pt) {
      readout.innerHTML = '<span>Tap or hover a month to inspect</span>';
      return;
    }
    var rateStr = pt.savingsRatePct === null ? '\u2014' : (pt.savingsRatePct + '%');
    readout.innerHTML = '<span><strong>' + F.escapeHtml(F.formatShortMonthYear(pt.month)) + '</strong>'
      + ' \u00B7 In ' + F.escapeHtml(F.formatDisplay(pt.incomePaise))
      + ' \u00B7 Spent ' + F.escapeHtml(F.formatDisplay(pt.expensePaise))
      + ' \u00B7 Rate ' + F.escapeHtml(rateStr) + '</span>'
      + '<button type="button" class="btn-text-accent btn-xs" data-open-month="' + F.escapeHtml(pt.month) + '">Open</button>';
  }

  function renderMonthList(summary) {
    if (!summary) return;
    var todayStr = F.istNowParts().date;
    var filtered = getFilteredMonthTransactions(summary);
    var filtersActive = hasActiveMonthFilters();

    var countEl = el('month-filter-count');
    var clearBtn = el('month-clear-filters-btn');
    if (countEl) {
      if (summary.transactions.length === 0) {
        countEl.textContent = '';
      } else if (filtersActive) {
        var filterTags = ['Showing ' + filtered.length + ' of ' + summary.transactions.length];
        if (monthTagFilter !== 'all') {
          var activeTagObj = monthTagFilter === '__untagged__' ? null : S.getById('finance_tags', monthTagFilter);
          filterTags.push('Tag: ' + (monthTagFilter === '__untagged__' ? 'Untagged' : (activeTagObj ? activeTagObj.name : 'tag')));
        }
        if (monthTypeFilter !== 'all') {
          filterTags.push('Type: ' + monthTypeFilter.charAt(0).toUpperCase() + monthTypeFilter.slice(1));
        }
        if (monthModeFilter !== 'all') {
          filterTags.push('Mode: ' + F.paymentModeLabel(monthModeFilter));
        }
        countEl.textContent = filterTags.join(' \u00B7 ');
      } else {
        countEl.textContent = summary.transactions.length + (summary.transactions.length === 1 ? ' entry' : ' entries');
      }
    }
    if (clearBtn) clearBtn.hidden = !filtersActive;
    syncModeFilterUI();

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
        + '<p class="body-sm text-muted">Try clearing the active filters or search term.</p>'
        + '</div>';
      return;
    }

    var groups = L.groupTransactionsByDay(filtered);
    container.innerHTML = groups.map(function (g) {
      var headRight = g.expensePaise > 0
        ? F.formatDisplay(g.expensePaise)
        : (g.incomePaise > 0 ? (F.isPrivacyMode() ? F.formatDisplay(g.incomePaise) : '+' + F.formatPaise(g.incomePaise)) : '');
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

  function renderYear() {
    syncPeriodViewUI();
    var monthsList = yearBasis === 'fy'
      ? F.getMonthsForFiscalYear(selectedFyStart)
      : F.getMonthsForYear(selectedYear);
    var heading = yearBasis === 'fy'
      ? F.formatFiscalYearLabel(selectedFyStart)
      : String(selectedYear);
    el('year-heading-label').textContent = heading;

    var pSum = L.summarizePeriod(S, monthsList, F);
    cachedYearSummary = pSum;
    el('year-income-total').textContent = F.formatDisplay(pSum.totalIncomePaise);
    el('year-expense-total').textContent = F.formatDisplay(pSum.totalExpensePaise);

    var netStrip = el('year-net-strip');
    if (pSum.totalIncomePaise > 0 || pSum.totalExpensePaise > 0 || pSum.totalTransferPaise > 0) {
      netStrip.hidden = false;
      var netClass = !F.isPrivacyMode()
        ? (pSum.totalNetPaise > 0 ? 'is-positive' : (pSum.totalNetPaise < 0 ? 'is-negative' : ''))
        : '';
      var rows = [
        '<div class="stat-highlight-row">'
        + '<span class="stat-highlight-label">Net</span>'
        + '<span class="stat-highlight-val tabular-nums ' + netClass + '">'
        + '<span class="stat-highlight-amt">' + F.escapeHtml(F.formatDisplay(pSum.totalNetPaise, { showPlus: true })) + '</span>'
        + '</span></div>',
        '<div class="stat-highlight-row">'
        + '<span class="stat-highlight-label">Savings rate</span>'
        + '<span class="stat-highlight-val tabular-nums">'
        + '<span class="stat-highlight-amt">' + (pSum.overallSavingsRatePct === null ? '\u2014' : (pSum.overallSavingsRatePct + '%')) + '</span>'
        + '</span></div>',
        '<div class="stat-highlight-row">'
        + '<span class="stat-highlight-label">Avg monthly spend</span>'
        + '<span class="stat-highlight-val tabular-nums">'
        + '<span class="stat-highlight-amt">' + F.escapeHtml(F.formatDisplay(pSum.avgMonthlySpendPaise)) + '</span>'
        + '</span></div>'
      ];
      if (pSum.highestSpendMonth) {
        rows.push(
          '<div class="stat-highlight-row">'
          + '<span class="stat-highlight-label">Highest spend</span>'
          + '<span class="stat-highlight-val tabular-nums">'
          + '<span class="stat-highlight-name">' + F.escapeHtml(F.formatShortMonthYear(pSum.highestSpendMonth.month)) + '</span>'
          + '<span class="stat-highlight-amt">\u00B7 ' + F.escapeHtml(F.formatDisplay(pSum.highestSpendMonth.expensePaise)) + '</span>'
          + '</span></div>'
        );
      }
      if (pSum.bestSavingMonth) {
        rows.push(
          '<div class="stat-highlight-row">'
          + '<span class="stat-highlight-label">Best net month</span>'
          + '<span class="stat-highlight-val tabular-nums">'
          + '<span class="stat-highlight-name">' + F.escapeHtml(F.formatShortMonthYear(pSum.bestSavingMonth.month)) + '</span>'
          + '<span class="stat-highlight-amt">\u00B7 ' + F.escapeHtml(F.formatDisplay(pSum.bestSavingMonth.netPaise, { showPlus: true })) + '</span>'
          + '</span></div>'
        );
      }
      netStrip.innerHTML = rows.join('');
    } else {
      netStrip.hidden = true;
      netStrip.innerHTML = '';
    }

    var modeCard = el('year-mode-card');
    var modeList = el('year-mode-list');
    if (pSum.totalExpensePaise === 0) {
      modeCard.hidden = true;
      modeList.innerHTML = '';
    } else {
      modeCard.hidden = false;
      var yModes = ['upi', 'card', 'cash'].map(function (k) {
        var amt = pSum.byPaymentMode[k] || 0;
        var pct = Math.round((amt / pSum.totalExpensePaise) * 100);
        return { label: F.paymentModeLabel(k), amt: amt, pct: pct };
      }).filter(function (m) { return m.amt > 0; })
        .sort(function (a, b) { return b.amt - a.amt; });
      modeList.innerHTML = yModes.map(function (m) {
        return '<div class="progress-row">'
          + '<div class="progress-row-head"><span class="progress-row-name">' + F.escapeHtml(m.label) + '</span>'
          + '<span class="progress-row-val tabular-nums">' + m.pct + '% \u00B7 ' + F.escapeHtml(F.formatDisplay(m.amt)) + '</span></div>'
          + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, m.pct) + '%"></div></div>'
          + '</div>';
      }).join('');
    }

    var tagCard = el('year-by-tag-card');
    var tagList = el('year-by-tag-list');
    if (pSum.spendingByTag.length === 0) {
      tagCard.hidden = true;
      tagList.innerHTML = '';
    } else {
      tagCard.hidden = false;
      tagList.innerHTML = pSum.spendingByTag.slice(0, 8).map(function (row) {
        return '<div class="progress-row">'
          + '<div class="progress-row-head"><span class="progress-row-name"><span class="tag-dot" style="background:' + F.getTagColor(row.name) + '" aria-hidden="true"></span>' + F.escapeHtml(row.name) + '</span>'
          + '<span class="progress-row-val tabular-nums">' + row.pct + '% \u00B7 ' + F.escapeHtml(F.formatDisplay(row.amountPaise)) + '</span></div>'
          + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, row.pct) + '%"></div></div>'
          + '</div>';
      }).join('');
    }

    var maxBar = 0;
    pSum.months.forEach(function (pt) {
      if (pt.incomePaise > maxBar) maxBar = pt.incomePaise;
      if (pt.expensePaise > maxBar) maxBar = pt.expensePaise;
    });
    var axisMax = maxBar > 0 ? maxBar : 0;
    var yAxis = el('year-chart-axis');
    if (yAxis) {
      yAxis.innerHTML = '<span>' + F.escapeHtml(F.formatCompactAxis(axisMax)) + '</span>'
        + '<span>' + F.escapeHtml(F.formatCompactAxis(Math.round(axisMax / 2))) + '</span>'
        + '<span>' + F.escapeHtml(F.formatCompactAxis(0)) + '</span>';
    }
    var safeMaxBar = Math.max(maxBar, 1);
    var curMonthStr = F.istNowParts().month;
    el('year-bar-chart').innerHTML = pSum.months.map(function (pt) {
      var incH = pt.incomePaise > 0 ? Math.max(4, Math.round((pt.incomePaise / safeMaxBar) * 100)) : 2;
      var expH = pt.expensePaise > 0 ? Math.max(4, Math.round((pt.expensePaise / safeMaxBar) * 100)) : 2;
      return '<button type="button" class="year-bar-col'
        + (pt.month === curMonthStr ? ' is-current' : '')
        + (pt.month === selectedYearBarMonth ? ' is-selected' : '') + '"'
        + ' data-inspect-month="' + F.escapeHtml(pt.month) + '" aria-label="' + F.escapeHtml(F.formatMonthLabel(pt.month)) + '">'
        + '<span class="year-bar-pair">'
        + '<span class="year-bar is-income' + (pt.incomePaise > 0 ? '' : ' is-empty') + '" style="height:' + incH + '%"></span>'
        + '<span class="year-bar is-expense' + (pt.expensePaise > 0 ? '' : ' is-empty') + '" style="height:' + expH + '%"></span>'
        + '</span>'
        + '<span class="year-bar-label">' + F.escapeHtml(pt.shortLabel) + '</span>'
        + '</button>';
    }).join('');
    renderYearChartReadout(selectedYearBarMonth && pSum.months.some(function (m) { return m.month === selectedYearBarMonth; }) ? selectedYearBarMonth : '');

    el('year-months-list').innerHTML = pSum.months.map(function (pt) {
      var rateStr = pt.savingsRatePct === null ? '\u2014' : (pt.savingsRatePct + '%');
      var rateClass = '';
      if (pt.savingsRatePct !== null) {
        rateClass = pt.savingsRatePct >= 20 ? 'text-accent' : (pt.savingsRatePct < 0 ? 'text-danger' : '');
      }
      return '<button type="button" class="year-month-row' + (pt.txCount === 0 ? ' is-empty' : '') + '" data-open-month="' + F.escapeHtml(pt.month) + '">'
        + '<span class="year-month-name">' + F.escapeHtml(F.formatShortMonthYear(pt.month)) + '</span>'
        + '<span class="year-month-nums tabular-nums">'
        + '<span class="text-accent">' + F.escapeHtml(F.formatDisplay(pt.incomePaise)) + '</span>'
        + '<span>' + F.escapeHtml(F.formatDisplay(pt.expensePaise)) + '</span>'
        + '</span>'
        + '<span class="year-month-rate tabular-nums ' + rateClass + '">' + F.escapeHtml(rateStr) + '</span>'
        + '</button>';
    }).join('');
  }

  function renderMonth() {
    syncPeriodViewUI();
    if (periodViewMode === 'year') {
      renderYear();
      return;
    }

    el('month-heading-label').textContent = F.formatMonthLabel(selectedMonth);

    var summary = L.summarizeMonth(S, selectedMonth);
    cachedMonthSummary = summary;
    var mom = L.computeMonthOverMonthDeltas(S, selectedMonth, F, summary);
    el('month-income-total').textContent = F.formatDisplay(summary.incomePaise);
    el('month-expense-total').textContent = F.formatDisplay(summary.expensePaise);

    var deltaChip = el('month-expense-delta');
    if (deltaChip) {
      if (mom.expensePct === null || summary.expensePaise === 0) {
        deltaChip.hidden = true;
      } else {
        var dArrow = mom.expensePct > 0 ? '\u2191 ' : (mom.expensePct < 0 ? '\u2193 ' : '');
        deltaChip.hidden = false;
        deltaChip.textContent = dArrow + Math.abs(mom.expensePct) + '% vs ' + F.formatShortMonth(mom.prevMonth);
        deltaChip.className = 'delta-chip tabular-nums' + (mom.expensePct > 0 ? ' is-up' : (mom.expensePct < 0 ? ' is-down' : ''));
      }
    }

    var netStrip = el('month-net-strip');
    if (summary.incomePaise > 0 || summary.expensePaise > 0 || summary.transferPaise > 0) {
      netStrip.hidden = false;
      var netClass = !F.isPrivacyMode()
        ? (summary.netPaise > 0 ? 'is-positive' : (summary.netPaise < 0 ? 'is-negative' : ''))
        : '';
      var rows = [
        '<div class="stat-highlight-row">'
        + '<span class="stat-highlight-label">Net</span>'
        + '<span class="stat-highlight-val tabular-nums ' + netClass + '">'
        + '<span class="stat-highlight-amt">' + F.escapeHtml(F.formatDisplay(summary.netPaise, { showPlus: true })) + '</span>'
        + '</span></div>'
      ];
      if (summary.topCategory) {
        rows.push(
          '<div class="stat-highlight-row">'
          + '<span class="stat-highlight-label">Most spent on</span>'
          + '<span class="stat-highlight-val tabular-nums">'
          + '<span class="stat-highlight-name">' + F.escapeHtml(summary.topCategory.name) + '</span>'
          + '<span class="stat-highlight-amt">\u00B7 ' + F.escapeHtml(F.formatDisplay(summary.topCategory.amountPaise)) + ' (' + summary.topCategory.pct + '%)</span>'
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
          + '<span class="stat-highlight-amt">\u00B7 ' + F.escapeHtml(F.formatDisplay(le.amount_paise)) + '</span>'
          + '</span></div>'
        );
      }
      if (summary.transferPaise > 0) {
        rows.push(
          '<div class="stat-highlight-row">'
          + '<span class="stat-highlight-label">Transfers</span>'
          + '<span class="stat-highlight-val tabular-nums">'
          + '<span class="stat-highlight-amt">' + F.escapeHtml(F.formatDisplay(summary.transferPaise)) + '</span>'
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
        var key = row.tagId || '__untagged__';
        var isActive = monthTagFilter === key;
        var tDelta = mom.byTagPct[key];
        var dHtml = '';
        if (typeof tDelta === 'number' && tDelta !== 0) {
          dHtml = '<span class="tag-delta ' + (tDelta > 0 ? 'is-up' : 'is-down') + '">'
            + (tDelta > 0 ? '\u2191' : '\u2193') + Math.abs(tDelta) + '%</span>';
        }
        return '<button type="button" class="progress-row progress-row-btn' + (isActive ? ' is-active' : '') + '"'
          + ' data-month-tag-bar="' + F.escapeHtml(key) + '" aria-pressed="' + (isActive ? 'true' : 'false') + '">'
          + '<div class="progress-row-head">'
          + '<span class="progress-row-name"><span class="tag-dot" style="background:' + F.getTagColor(row.name) + '" aria-hidden="true"></span>' + F.escapeHtml(row.name) + dHtml + '</span>'
          + '<span class="progress-row-val tabular-nums">' + row.pct + '% \u00B7 ' + F.escapeHtml(F.formatDisplay(row.amountPaise)) + '</span>'
          + '</div>'
          + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, row.pct) + '%"></div></div>'
          + '</button>';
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
        : ('Avg ' + F.formatDisplay(avgPaise) + '/day');

      var maxCompare = Math.max(summary.incomePaise, summary.expensePaise, 1);
      el('month-compare-bars').innerHTML = ''
        + '<div class="progress-row">'
        + '<div class="progress-row-head"><span class="progress-row-name">Income</span>'
        + '<span class="progress-row-val tabular-nums">' + F.escapeHtml(F.formatDisplay(summary.incomePaise)) + '</span></div>'
        + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.round((summary.incomePaise / maxCompare) * 100) + '%"></div></div>'
        + '</div>'
        + '<div class="progress-row">'
        + '<div class="progress-row-head"><span class="progress-row-name">Total spent</span>'
        + '<span class="progress-row-val tabular-nums">' + F.escapeHtml(F.formatDisplay(summary.expensePaise)) + '</span></div>'
        + '<div class="progress-track"><div class="progress-fill is-over" style="width:' + Math.round((summary.expensePaise / maxCompare) * 100) + '%"></div></div>'
        + '</div>';

      var maxDaily = summary.peakDay ? summary.peakDay.expensePaise : 0;
      var dAxis = el('month-daily-axis');
      if (dAxis) {
        dAxis.innerHTML = '<span>' + F.escapeHtml(F.formatCompactAxis(maxDaily)) + '</span>'
          + '<span>' + F.escapeHtml(F.formatCompactAxis(Math.round(maxDaily / 2))) + '</span>'
          + '<span>' + F.escapeHtml(F.formatCompactAxis(0)) + '</span>';
      }
      el('month-daily-chart-wrap').hidden = monthChartMode !== 'bars';
      el('month-heatmap-wrap').hidden = monthChartMode !== 'heatmap';

      el('month-daily-chart').innerHTML = summary.dailySeries.map(function (pt) {
        var hPct = maxDaily > 0 && pt.expensePaise > 0
          ? Math.max(8, Math.round((pt.expensePaise / maxDaily) * 100))
          : 2;
        var cls = 'daily-bar'
          + (pt.expensePaise > 0 ? ' has-spend' : '')
          + (summary.peakDay && pt.date === summary.peakDay.date ? ' is-peak' : '')
          + (pt.date === nowParts.date ? ' is-today' : '')
          + (pt.date === selectedDailyDate ? ' is-selected' : '');
        return '<button type="button" class="' + cls + '" style="height:' + hPct + '%" data-inspect-day="' + F.escapeHtml(pt.date) + '" aria-label="Day ' + pt.day + '"></button>';
      }).join('');

      var heatCells = L.getMonthHeatmapCells(selectedMonth, summary.dailySeries);
      el('month-heatmap-grid').innerHTML = heatCells.map(function (cell) {
        if (cell.empty) return '<span class="heatmap-cell is-pad" aria-hidden="true"></span>';
        return '<button type="button" class="heatmap-cell lvl-' + cell.level
          + (cell.date === nowParts.date ? ' is-today' : '')
          + (cell.date === selectedDailyDate ? ' is-selected' : '') + '"'
          + ' data-inspect-day="' + F.escapeHtml(cell.date) + '" aria-label="Day ' + cell.day + '">'
          + '<span>' + cell.day + '</span></button>';
      }).join('');

      renderDailyReadout(selectedDailyDate && summary.dailySeries.some(function (p) { return p.date === selectedDailyDate; }) ? selectedDailyDate : '');

      el('month-peak-label').textContent = summary.peakDay
        ? ('Peak day: ' + F.formatShortDayHeading(summary.peakDay.date, nowParts.date) + ' \u00B7 ' + F.formatDisplay(summary.peakDay.expensePaise))
        : 'No expenses logged this month';
    }

    // By payment mode (UPI / Cash / Card) — clickable to filter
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
        var isActive = monthModeFilter === m.key;
        return '<button type="button" class="progress-row progress-row-btn' + (isActive ? ' is-active' : '') + '"'
          + ' data-month-mode="' + F.escapeHtml(m.key) + '" aria-pressed="' + (isActive ? 'true' : 'false') + '">'
          + '<div class="progress-row-head">'
          + '<span class="progress-row-name">' + F.escapeHtml(m.label) + '</span>'
          + '<span class="progress-row-val tabular-nums">' + m.pct + '% \u00B7 ' + F.escapeHtml(F.formatDisplay(m.amt)) + '</span>'
          + '</div>'
          + '<div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, m.pct) + '%"></div></div>'
          + '</button>';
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

    if (monthTagFilter !== 'all') {
      var validTag = summary.spendingByTag.some(function (row) {
        return (row.tagId || '__untagged__') === monthTagFilter;
      });
      if (!validTag) monthTagFilter = 'all';
    }

    renderMonthList(summary);
  }

  /* ------------------------------------------------------------------------
     Render: Budgets View
     ------------------------------------------------------------------------ */

  function renderBudgets() {
    el('budgets-subtitle').textContent = F.formatMonthLabel(selectedMonth) + ' \u00B7 Monthly tag limits';

    var summary = L.summarizeBudgets(S, selectedMonth, getBudgetRollover());
    el('budgets-total-limit').textContent = F.formatDisplay(summary.totalBudgetedPaise);
    el('budgets-total-spent').textContent = F.formatDisplay(summary.totalSpentPaise) + ' (' + summary.overallPct + '%)';

    var warnRow = el('budgets-warning-row');
    if (warnRow) {
      warnRow.hidden = summary.warningCount === 0;
      el('budgets-warning-count').textContent = summary.warningCount + (summary.warningCount === 1 ? ' tag' : ' tags');
    }

    var rolloverRow = el('budgets-rollover-row');
    if (rolloverRow) {
      rolloverRow.hidden = summary.totalRolloverPaise === 0;
      el('budgets-rollover-total').textContent = F.formatDisplay(summary.totalRolloverPaise, { showPlus: true });
    }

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
      var stateCls = b.isOver ? ' is-over' : (b.isWarning ? ' is-warning' : '');
      var footText = b.isOver
        ? 'Over budget by ' + F.formatDisplay(b.overByPaise)
        : (b.isWarning
          ? F.formatDisplay(b.remainingPaise) + ' remaining \u00B7 Approaching limit'
          : F.formatDisplay(b.remainingPaise) + ' remaining');
      var pacingHtml = (!b.isOver && isCurrentMonth && b.remainingPaise > 0)
        ? '<span class="budget-pacing tabular-nums">' + F.escapeHtml(F.formatDisplay(Math.floor(b.remainingPaise / daysLeftInMonth))) + '/day left (' + daysLeftInMonth + 'd)</span>'
        : '';
      var rolloverHint = b.rolloverPaise > 0
        ? '<span class="body-xs text-muted tabular-nums">Base ' + F.escapeHtml(F.formatDisplay(b.baseLimitPaise)) + ' + ' + F.escapeHtml(F.formatDisplay(b.rolloverPaise)) + ' rollover</span>'
        : (b.rolloverEnabled ? '<span class="body-xs text-muted">Rollover on</span>' : '');
      return '<button type="button" class="card budget-card' + stateCls + '" data-edit-budget="' + F.escapeHtml(b.id) + '">'
        + '<div class="budget-card-head">'
        + '<div class="budget-card-title">'
        + '<span class="title-md">' + F.escapeHtml(b.tagName) + (b.archivedTag ? ' (archived)' : '') + (b.pending ? ' <span class="sync-pending-chip">Pending</span>' : '') + '</span>'
        + '<span class="body-sm text-muted tabular-nums">' + F.escapeHtml(F.formatDisplay(b.spentPaise)) + ' of ' + F.escapeHtml(F.formatDisplay(b.limitPaise)) + '</span>'
        + rolloverHint
        + '</div>'
        + '<span class="budget-pct-pill tabular-nums' + stateCls + '">' + b.pct + '% used</span>'
        + '</div>'
        + '<div class="progress-track progress-track-lg"><div class="progress-fill' + stateCls + '" style="width:' + barW + '%"></div></div>'
        + '<div class="budget-card-foot' + stateCls + '">'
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
      acctEl.innerHTML = '<div class="account-list">' + accounts.map(function (a, idx) {
        var bal = balanceMap.has(a.id) ? balanceMap.get(a.id) : 0;
        var pending = S.isPending('finance_accounts', a.id);
        return '<div class="account-row-wrap">'
          + '<button type="button" class="account-row" data-edit-account="' + F.escapeHtml(a.id) + '">'
          + '<div class="account-row-left">'
          + '<span class="account-row-name">' + F.accountKindIcon(a.kind) + F.escapeHtml(a.name) + (pending ? ' <span class="sync-pending-chip">Pending</span>' : '') + '</span>'
          + '<span class="account-row-sub">' + F.escapeHtml(F.accountKindLabel(a.kind)) + ' \u00B7 Opening ' + F.escapeHtml(F.formatDisplay(a.opening_balance_paise)) + '</span>'
          + '</div>'
          + '<span class="account-row-balance tabular-nums">' + F.escapeHtml(F.formatDisplay(bal)) + '</span>'
          + '</button>'
          + (accounts.length > 1
            ? '<div class="reorder-btns">'
              + '<button type="button" class="reorder-btn" data-move-account="' + F.escapeHtml(a.id) + '" data-move-dir="-1" aria-label="Move up"' + (idx === 0 ? ' disabled' : '') + '>&uarr;</button>'
              + '<button type="button" class="reorder-btn" data-move-account="' + F.escapeHtml(a.id) + '" data-move-dir="1" aria-label="Move down"' + (idx === accounts.length - 1 ? ' disabled' : '') + '>&darr;</button>'
              + '</div>'
            : '')
          + '</div>';
      }).join('') + '</div>';
    }

    var tags = L.getActiveTags(S);
    var reorderToggle = el('tags-reorder-toggle');
    if (reorderToggle) {
      reorderToggle.hidden = tags.length < 2;
      reorderToggle.textContent = tagsReorderMode ? 'Done' : 'Reorder';
    }
    var tagsEl = el('settings-tags-list');
    if (tags.length === 0) {
      tagsReorderMode = false;
      tagsEl.innerHTML = '<p class="body-sm text-muted">No tags yet. Create tags here or directly while adding a transaction.</p>';
    } else if (tagsReorderMode) {
      tagsEl.innerHTML = '<div class="account-list">' + tags.map(function (t, idx) {
        return '<div class="account-row-wrap">'
          + '<div class="tag-reorder-name"><span class="tag-dot" style="background:' + F.getTagColor(t.name) + '" aria-hidden="true"></span><span>' + F.escapeHtml(t.name) + '</span></div>'
          + '<div class="reorder-btns">'
          + '<button type="button" class="reorder-btn" data-move-tag="' + F.escapeHtml(t.id) + '" data-move-dir="-1" aria-label="Move up"' + (idx === 0 ? ' disabled' : '') + '>&uarr;</button>'
          + '<button type="button" class="reorder-btn" data-move-tag="' + F.escapeHtml(t.id) + '" data-move-dir="1" aria-label="Move down"' + (idx === tags.length - 1 ? ' disabled' : '') + '>&darr;</button>'
          + '</div>'
          + '</div>';
      }).join('') + '</div>';
    } else {
      tagsEl.innerHTML = '<div class="tag-manage-grid">' + tags.map(function (t) {
        return '<button type="button" class="tag-chip-btn" data-edit-tag="' + F.escapeHtml(t.id) + '">'
          + '<span class="tag-dot" style="background:' + F.getTagColor(t.name) + '" aria-hidden="true"></span>'
          + '<span>' + F.escapeHtml(t.name) + '</span>'
          + '</button>';
      }).join('') + '</div>';
    }

    var bills = getRecurringBills().slice().sort(function (a, b) {
      return String(a.next_due_on || '').localeCompare(String(b.next_due_on || ''));
    });
    var billsEl = el('settings-bills-list');
    if (billsEl) {
      if (bills.length === 0) {
        billsEl.innerHTML = '<p class="body-sm text-muted">No recurring bills yet. Add rent, utilities, broadband, or subscriptions.</p>';
      } else {
        billsEl.innerHTML = '<div class="account-list">' + bills.map(function (b) {
          var acct = b.account_id ? S.getById('finance_accounts', b.account_id) : null;
          var freqLabel = b.frequency === 'weekly' ? 'Weekly' : (b.frequency === 'yearly' ? 'Yearly' : 'Monthly');
          var sub = freqLabel + ' \u00B7 Next ' + (b.next_due_on || '') + (acct && !acct.deleted_at ? ' \u00B7 ' + acct.name : '');
          return '<button type="button" class="account-row" data-edit-bill="' + F.escapeHtml(b.id) + '">'
            + '<div class="account-row-left">'
            + '<span class="account-row-name">' + F.escapeHtml(b.title) + (b.active === false ? ' <span class="sync-pending-chip">Paused</span>' : '') + '</span>'
            + '<span class="account-row-sub">' + F.escapeHtml(sub) + '</span>'
            + '</div>'
            + '<span class="account-row-balance tabular-nums' + (b.type === 'income' ? ' text-accent' : '') + '">'
            + F.escapeHtml(F.formatDisplay(b.amount_paise)) + '</span>'
            + '</button>';
        }).join('') + '</div>';
      }
    }

    // Update collapsible accordion summary meta labels
    var dataMeta = el('settings-group-data-meta');
    if (dataMeta) {
      dataMeta.textContent = accounts.length + ' acct \u00B7 ' + tags.length + ' tags \u00B7 ' + bills.length + ' bills';
    }
    var remMeta = el('settings-group-reminders-meta');
    if (remMeta && Notif) {
      var nSet = Notif.getSettingsRow();
      var onSlots = Notif.getReminderRows().filter(function (s) { return s.enabled; }).length;
      remMeta.textContent = (!nSet || nSet.reminders_enabled !== false) ? (onSlots + ' daily slots') : 'Paused';
    }
    var syncMeta = el('settings-group-sync-meta');
    if (syncMeta) {
      var pCount = S.getPendingCount();
      syncMeta.textContent = pCount > 0 ? (pCount + ' pending') : 'Up to date';
    }

    var fromEl = el('export-range-from');
    var toEl = el('export-range-to');
    if (fromEl && !fromEl.value) {
      var nowP = F.istNowParts();
      fromEl.value = nowP.month + '-01';
      if (toEl && !toEl.value) toEl.value = nowP.date;
    }

    renderSyncQueue();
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

  function reorderEntities(table, activeRows, id, dir) {
    var idx = activeRows.findIndex(function (r) { return r.id === id; });
    var targetIdx = idx + dir;
    if (idx === -1 || targetIdx < 0 || targetIdx >= activeRows.length) return;
    var ordered = activeRows.slice();
    var tmp = ordered[idx];
    ordered[idx] = ordered[targetIdx];
    ordered[targetIdx] = tmp;
    var nowIso = new Date().toISOString();
    var entries = [];
    for (var i = 0; i < ordered.length; i++) {
      if ((Number(ordered[i].sort_order) || 0) !== i) {
        entries.push({
          table: table,
          record: Object.assign({}, ordered[i], { sort_order: i, updated_at: nowIso })
        });
      }
    }
    if (entries.length === 0) return;
    S.putManyLocalAndQueue(entries).then(function () {
      Sync.schedulePush();
    }).catch(function () {
      showToast('Could not reorder');
    });
  }

  /* ------------------------------------------------------------------------
     Global Search & Command Palette (Ctrl+K) + Shortcuts Modal (?)
     ------------------------------------------------------------------------ */

  function getCmdkActions(q) {
    var actions = [
      { kind: 'action', id: 'add_tx', title: 'Add transaction', meta: 'Shortcut: N', run: function () { Forms.openTxDrawer(); } },
      { kind: 'action', id: 'nav_today', title: 'Go to Today', meta: 'Tab 1', run: function () { navigate('today'); } },
      { kind: 'action', id: 'nav_month', title: 'Go to Month', meta: 'Tab 2', run: function () { periodViewMode = 'month'; navigate('month'); } },
      { kind: 'action', id: 'nav_year', title: 'Go to Year / FY trends', meta: '12-month view', run: function () { periodViewMode = 'year'; navigate('month'); } },
      { kind: 'action', id: 'nav_budgets', title: 'Go to Budgets', meta: 'Tab 3', run: function () { navigate('budgets'); } },
      { kind: 'action', id: 'nav_settings', title: 'Go to Settings', meta: 'Tab 4', run: function () { navigate('settings'); } },
      { kind: 'action', id: 'toggle_privacy', title: privacyMasked ? 'Show amounts' : 'Hide amounts', meta: 'Shortcut: P', run: togglePrivacy },
      { kind: 'action', id: 'toggle_theme', title: isDark() ? 'Switch to Light theme' : 'Switch to Dark theme', meta: 'Appearance', run: toggleTheme },
      { kind: 'action', id: 'sync_now', title: 'Sync now', meta: 'Supabase', run: function () { Sync.syncNow(); showToast('Syncing...'); } },
      { kind: 'action', id: 'shortcuts', title: 'Keyboard shortcuts', meta: 'Shortcut: ?', run: openShortcutsModal }
    ];
    if (!q) return actions;
    var ql = q.toLowerCase();
    return actions.filter(function (a) {
      return (a.title + ' ' + a.meta).toLowerCase().indexOf(ql) !== -1;
    });
  }

  function highlightCmdk() {
    var btns = el('cmdk-results').querySelectorAll('[data-cmdk-idx]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', i === cmdkActiveIdx);
      if (i === cmdkActiveIdx && typeof btns[i].scrollIntoView === 'function') {
        btns[i].scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function renderCmdkResults(rawQuery) {
    var q = String(rawQuery || '').trim();
    var txMatches = q ? L.searchAllTransactions(S, q, F, 12) : [];
    var actions = getCmdkActions(q);
    cmdkItems = [];
    var html = '';

    if (txMatches.length > 0) {
      html += '<div class="cmdk-group-label">Transactions</div>';
      txMatches.forEach(function (tx) {
        var idx = cmdkItems.length;
        cmdkItems.push({ kind: 'tx', txId: tx.id });
        var acct = S.getById('finance_accounts', tx.account_id);
        var tags = L.getTransactionTags(S, tx.id).map(function (t) { return t.name; }).join(', ');
        var title = tx.description || (tx.type === 'transfer' ? 'Transfer' : (tags || tx.type));
        var meta = [tx.occurred_on || '', acct ? acct.name : '', tags].filter(Boolean).join(' \u00B7 ');
        var amt = F.formatDisplay(tx.amount_paise);
        if (!F.isPrivacyMode()) {
          if (tx.type === 'income') amt = '+' + amt;
          else if (tx.type === 'expense') amt = '\u2212' + amt;
        }
        html += '<button type="button" class="cmdk-item" role="option" data-cmdk-idx="' + idx + '">'
          + '<span class="cmdk-item-left">'
          + '<span class="cmdk-item-title">' + F.escapeHtml(title) + '</span>'
          + '<span class="cmdk-item-meta">' + F.escapeHtml(meta) + '</span>'
          + '</span>'
          + '<span class="cmdk-item-amt tabular-nums' + (tx.type === 'income' ? ' text-accent' : '') + '">' + F.escapeHtml(amt) + '</span>'
          + '</button>';
      });
    }

    if (actions.length > 0) {
      html += '<div class="cmdk-group-label">Quick actions</div>';
      actions.forEach(function (a) {
        var idx = cmdkItems.length;
        cmdkItems.push(a);
        html += '<button type="button" class="cmdk-item" role="option" data-cmdk-idx="' + idx + '">'
          + '<span class="cmdk-item-left">'
          + '<span class="cmdk-item-title">' + F.escapeHtml(a.title) + '</span>'
          + '<span class="cmdk-item-meta">' + F.escapeHtml(a.meta) + '</span>'
          + '</span>'
          + '</button>';
      });
    }

    if (!html) {
      html = '<p class="body-sm text-muted cmdk-empty">No matching transactions or actions.</p>';
    }
    cmdkActiveIdx = 0;
    el('cmdk-results').innerHTML = html;
    highlightCmdk();
  }

  function openCmdk() {
    closeShortcutsModal();
    el('cmdk-backdrop').hidden = false;
    el('cmdk-input').value = '';
    renderCmdkResults('');
    document.body.classList.add('has-modal-open');
    setTimeout(function () { el('cmdk-input').focus(); }, 20);
  }

  function closeCmdk() {
    var box = el('cmdk-backdrop');
    if (!box || box.hidden) return false;
    box.hidden = true;
    document.body.classList.toggle('has-modal-open', Forms.isAnyOpen() && window.innerWidth < 1440);
    return true;
  }

  function runCmdkItem(idx) {
    var item = cmdkItems[idx];
    if (!item) return;
    closeCmdk();
    if (item.kind === 'tx') Forms.openTxDrawer({ txId: item.txId });
    else if (typeof item.run === 'function') item.run();
  }

  function openShortcutsModal() {
    closeCmdk();
    el('shortcuts-modal-backdrop').hidden = false;
    document.body.classList.add('has-modal-open');
  }

  function closeShortcutsModal() {
    var box = el('shortcuts-modal-backdrop');
    if (!box || box.hidden) return false;
    box.hidden = true;
    document.body.classList.toggle('has-modal-open', Forms.isAnyOpen() && window.innerWidth < 1440);
    return true;
  }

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

    // Privacy mask toggles
    var privBtns = document.querySelectorAll('.js-privacy-toggle');
    for (var pb = 0; pb < privBtns.length; pb++) {
      privBtns[pb].addEventListener('click', togglePrivacy);
    }

    // Toast Undo / action button
    var toastActionBtn = el('toast-action-btn');
    if (toastActionBtn) {
      toastActionBtn.addEventListener('click', function () {
        var fn = toastActionFn;
        toastActionFn = null;
        if (toastTimer) clearTimeout(toastTimer);
        el('toast').hidden = true;
        this.hidden = true;
        if (typeof fn === 'function') fn();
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
        consumePendingQuickAdd();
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

    // Add transaction & global search / shortcuts triggers
    el('sidebar-add-btn').addEventListener('click', function () {
      Forms.openTxDrawer();
    });
    el('sidebar-search-btn').addEventListener('click', openCmdk);
    el('mobile-search-btn').addEventListener('click', openCmdk);
    el('sidebar-shortcuts-btn').addEventListener('click', openShortcutsModal);
    el('mobile-fab').addEventListener('click', function () {
      Forms.openTxDrawer();
    });

    // Global Search modal events
    el('cmdk-close').addEventListener('click', closeCmdk);
    el('cmdk-backdrop').addEventListener('click', function (e) {
      if (e.target === this) closeCmdk();
    });
    el('cmdk-input').addEventListener('input', function () {
      renderCmdkResults(this.value);
    });
    el('cmdk-input').addEventListener('keydown', function (e) {
      if (cmdkItems.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        cmdkActiveIdx = (cmdkActiveIdx + 1) % cmdkItems.length;
        highlightCmdk();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        cmdkActiveIdx = cmdkActiveIdx <= 0 ? cmdkItems.length - 1 : cmdkActiveIdx - 1;
        highlightCmdk();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        runCmdkItem(cmdkActiveIdx);
      }
    });
    el('cmdk-results').addEventListener('click', function (e) {
      var opt = e.target.closest('[data-cmdk-idx]');
      if (!opt) return;
      runCmdkItem(parseInt(opt.getAttribute('data-cmdk-idx'), 10));
    });

    // Shortcuts legend modal events
    el('shortcuts-modal-close').addEventListener('click', closeShortcutsModal);
    el('shortcuts-modal-backdrop').addEventListener('click', function (e) {
      if (e.target === this) closeShortcutsModal();
    });

    // Today: clickable Account balances -> jump to Month filtered to account
    el('today-balances-list').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-jump-account]');
      if (!btn) return;
      monthAccountFilter = btn.getAttribute('data-jump-account') || 'all';
      monthTagFilter = 'all';
      monthModeFilter = 'all';
      monthSearchQuery = '';
      el('month-search-input').value = '';
      periodViewMode = 'month';
      navigate('month');
    });

    // Today: Due recurring bills one-tap Log / Edit / Skip / Fix
    el('today-bills-due-card').addEventListener('click', function (e) {
      var logBtn = e.target.closest('[data-bill-log]');
      if (logBtn) {
        var bId = logBtn.getAttribute('data-bill-log');
        var bill = getRecurringBills().find(function (b) { return b.id === bId; });
        if (!bill) return;
        var uid = getCurrentUserId();
        if (!uid) return;
        var acct = S.getById('finance_accounts', bill.account_id);
        if (!acct || acct.deleted_at) {
          Forms.openBillModal(bill.id);
          return;
        }
        var now = F.istNowParts();
        var nowIso = new Date().toISOString();
        var txId = F.uuid();
        var txRecord = {
          id: txId,
          user_id: uid,
          type: bill.type === 'income' ? 'income' : 'expense',
          amount_paise: bill.amount_paise,
          description: bill.title,
          account_id: bill.account_id,
          to_account_id: null,
          payment_mode: (bill.payment_mode === 'cash' || bill.payment_mode === 'card') ? bill.payment_mode : 'upi',
          occurred_on: now.date,
          occurred_at: F.istDateTimeToIso(now.date, now.time),
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null
        };
        var entries = [{ table: 'finance_transactions', record: txRecord }];
        var activeTagSet = {};
        L.getActiveTags(S).forEach(function (t) { activeTagSet[t.id] = true; });
        var validTags = (Array.isArray(bill.tag_ids) ? bill.tag_ids : []).filter(function (tid) { return activeTagSet[tid]; });
        var linkRecords = [];
        for (var ti = 0; ti < validTags.length; ti++) {
          var linkRec = {
            id: F.uuid(),
            user_id: uid,
            transaction_id: txId,
            tag_id: validTags[ti],
            position: ti,
            created_at: nowIso,
            updated_at: nowIso,
            deleted_at: null
          };
          linkRecords.push(linkRec);
          entries.push({ table: 'finance_transaction_tags', record: linkRec });
        }
        S.putManyLocalAndQueue(entries).then(function () {
          return advanceRecurringBill(bill.id);
        }).then(function (prevSched) {
          Sync.schedulePush();
          var undone = false;
          showToast('Logged ' + bill.title, {
            durationMs: 5500,
            actionLabel: 'Undo',
            onAction: function () {
              if (undone) return;
              undone = true;
              var uIso = new Date().toISOString();
              var undoEntries = [{
                table: 'finance_transactions',
                record: Object.assign({}, txRecord, { updated_at: uIso, deleted_at: uIso })
              }];
              linkRecords.forEach(function (lr) {
                undoEntries.push({
                  table: 'finance_transaction_tags',
                  record: Object.assign({}, lr, { updated_at: uIso, deleted_at: uIso })
                });
              });
              S.putManyLocalAndQueue(undoEntries).then(function () {
                if (prevSched) return restoreRecurringBillSchedule(bill.id, prevSched.prevDueOn, prevSched.prevLastLoggedOn);
              }).then(function () {
                Sync.schedulePush();
                showToast('Undid ' + bill.title);
              });
            }
          });
        }).catch(function (err) {
          showToast((err && err.message) ? err.message : 'Could not log bill');
        });
        return;
      }
      var editBtn = e.target.closest('[data-bill-edit]');
      if (editBtn) {
        var eb = getRecurringBills().find(function (b) { return b.id === editBtn.getAttribute('data-bill-edit'); });
        if (!eb) return;
        Forms.openTxDrawer({
          billId: eb.id,
          type: eb.type === 'income' ? 'income' : 'expense',
          amountPaise: eb.amount_paise,
          description: eb.title,
          accountId: eb.account_id,
          paymentMode: eb.payment_mode || 'upi',
          tagIds: eb.tag_ids || []
        });
        return;
      }
      var skipBtn = e.target.closest('[data-bill-skip]');
      if (skipBtn) {
        var sb = getRecurringBills().find(function (b) { return b.id === skipBtn.getAttribute('data-bill-skip'); });
        if (!sb) return;
        advanceRecurringBill(sb.id).then(function (prevSched) {
          var undone = false;
          showToast('Skipped ' + sb.title + ' for this cycle', {
            durationMs: 5500,
            actionLabel: 'Undo',
            onAction: function () {
              if (undone || !prevSched) return;
              undone = true;
              restoreRecurringBillSchedule(sb.id, prevSched.prevDueOn, prevSched.prevLastLoggedOn).then(function () {
                showToast('Restored due date');
              });
            }
          });
        });
        return;
      }
      var fixBtn = e.target.closest('[data-bill-manage]');
      if (fixBtn) {
        Forms.openBillModal(fixBtn.getAttribute('data-bill-manage'));
      }
    });

    // Delegated clicks inside Today
    el('today-tx-container').addEventListener('click', function (e) {
      var repBtn = e.target.closest('[data-repeat-tx]');
      if (repBtn) {
        Forms.openTxDrawer({ repeatFromTxId: repBtn.getAttribute('data-repeat-tx') });
        return;
      }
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

    // Month / Year period switcher and basis toggle
    var periodBtns = document.querySelectorAll('[data-period-view]');
    for (var pv = 0; pv < periodBtns.length; pv++) {
      periodBtns[pv].addEventListener('click', function () {
        periodViewMode = this.getAttribute('data-period-view') === 'year' ? 'year' : 'month';
        renderMonth();
      });
    }
    var basisBtns = document.querySelectorAll('[data-year-basis]');
    for (var yb = 0; yb < basisBtns.length; yb++) {
      basisBtns[yb].addEventListener('click', function () {
        yearBasis = this.getAttribute('data-year-basis') === 'fy' ? 'fy' : 'calendar';
        renderYear();
      });
    }
    var prevYearBtns = document.querySelectorAll('.js-year-prev');
    for (var pyb = 0; pyb < prevYearBtns.length; pyb++) {
      prevYearBtns[pyb].addEventListener('click', function () {
        if (yearBasis === 'fy') selectedFyStart -= 1;
        else selectedYear -= 1;
        renderYear();
      });
    }
    var nextYearBtns = document.querySelectorAll('.js-year-next');
    for (var nyb = 0; nyb < nextYearBtns.length; nyb++) {
      nextYearBtns[nyb].addEventListener('click', function () {
        if (yearBasis === 'fy') selectedFyStart += 1;
        else selectedYear += 1;
        renderYear();
      });
    }
    el('year-view-container').addEventListener('click', function (e) {
      var mBtn = e.target.closest('[data-open-month]');
      if (mBtn) {
        selectedMonth = mBtn.getAttribute('data-open-month');
        monthTagFilter = 'all';
        monthModeFilter = 'all';
        monthTypeFilter = 'all';
        periodViewMode = 'month';
        renderMonth();
        return;
      }
      var inspectBtn = e.target.closest('[data-inspect-month]');
      if (inspectBtn) {
        selectedYearBarMonth = inspectBtn.getAttribute('data-inspect-month');
        var allCols = el('year-bar-chart').querySelectorAll('[data-inspect-month]');
        for (var i = 0; i < allCols.length; i++) {
          allCols[i].classList.toggle('is-selected', allCols[i].getAttribute('data-inspect-month') === selectedYearBarMonth);
        }
        renderYearChartReadout(selectedYearBarMonth);
      }
    });
    el('year-bar-chart').addEventListener('mouseover', function (e) {
      var col = e.target.closest('[data-inspect-month]');
      if (!col) return;
      var mk = col.getAttribute('data-inspect-month');
      if (mk === hoveredYearBarMonth) return;
      hoveredYearBarMonth = mk;
      renderYearChartReadout(mk);
    });
    el('year-export-csv-btn').addEventListener('click', function () {
      var monthsList = yearBasis === 'fy'
        ? F.getMonthsForFiscalYear(selectedFyStart)
        : F.getMonthsForYear(selectedYear);
      var fromDate = monthsList[0] + '-01';
      var lastMParts = monthsList[11].split('-');
      var lastDay = new Date(Date.UTC(parseInt(lastMParts[0], 10), parseInt(lastMParts[1], 10), 0)).getUTCDate();
      var toDate = monthsList[11] + '-' + (lastDay < 10 ? '0' + lastDay : lastDay);
      var txs = L.getActiveTransactions(S).filter(function (tx) {
        return tx.occurred_on >= fromDate && tx.occurred_on <= toDate;
      });
      if (txs.length === 0) {
        showToast('No transactions in this period');
        return;
      }
      var slug = yearBasis === 'fy' ? ('FY' + selectedFyStart + '-' + String(selectedFyStart + 1).slice(-2)) : String(selectedYear);
      downloadCsv(L.buildCsv(S, F, { transactions: txs }), 'paisawise-' + slug + '.csv', txs.length + ' transaction' + (txs.length === 1 ? '' : 's'));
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
    el('month-type-filter').addEventListener('change', function () {
      monthTypeFilter = this.value || 'all';
      renderMonthList(cachedMonthSummary || L.summarizeMonth(S, selectedMonth));
    });
    el('month-mode-filter').addEventListener('change', function () {
      monthModeFilter = this.value || 'all';
      renderMonthList(cachedMonthSummary || L.summarizeMonth(S, selectedMonth));
    });
    el('month-mode-list').addEventListener('click', function (e) {
      var modeBtn = e.target.closest('[data-month-mode]');
      if (!modeBtn) return;
      var m = modeBtn.getAttribute('data-month-mode');
      monthModeFilter = monthModeFilter === m ? 'all' : m;
      renderMonthList(cachedMonthSummary || L.summarizeMonth(S, selectedMonth));
    });
    el('month-by-tag-list').addEventListener('click', function (e) {
      var tagBtn = e.target.closest('[data-month-tag-bar]');
      if (!tagBtn) return;
      var k = tagBtn.getAttribute('data-month-tag-bar');
      monthTagFilter = monthTagFilter === k ? 'all' : k;
      renderMonthList(cachedMonthSummary || L.summarizeMonth(S, selectedMonth));
    });
    var chartModeBtns = document.querySelectorAll('#month-chart-mode-toggle [data-chart-mode]');
    for (var cm = 0; cm < chartModeBtns.length; cm++) {
      chartModeBtns[cm].addEventListener('click', function () {
        var nextMode = this.getAttribute('data-chart-mode') === 'heatmap' ? 'heatmap' : 'bars';
        if (nextMode === monthChartMode) return;
        monthChartMode = nextMode;
        try { localStorage.setItem(CHART_MODE_KEY, monthChartMode); } catch (e) {}
        el('month-daily-chart-wrap').hidden = monthChartMode !== 'bars';
        el('month-heatmap-wrap').hidden = monthChartMode !== 'heatmap';
        syncModeFilterUI();
        renderDailyReadout(selectedDailyDate);
      });
    }
    function handleInspectDay(target, fromHover) {
      var dayBtn = target.closest('[data-inspect-day]');
      if (!dayBtn) return;
      var dStr = dayBtn.getAttribute('data-inspect-day');
      if (fromHover && dStr === hoveredDailyDate) return;
      hoveredDailyDate = dStr;
      if (!fromHover) {
        selectedDailyDate = dStr;
        var selNodes = el('month-overview-card').querySelectorAll('[data-inspect-day]');
        for (var i = 0; i < selNodes.length; i++) {
          selNodes[i].classList.toggle('is-selected', selNodes[i].getAttribute('data-inspect-day') === selectedDailyDate);
        }
      }
      renderDailyReadout(dStr);
    }
    el('month-overview-card').addEventListener('click', function (e) { handleInspectDay(e.target, false); });
    el('month-daily-chart').addEventListener('mouseover', function (e) { handleInspectDay(e.target, true); });
    var syncQueueDetails = el('sync-queue-details');
    if (syncQueueDetails) {
      syncQueueDetails.addEventListener('toggle', function () {
        if (this.open) renderSyncQueue();
      });
    }
    el('month-clear-filters-btn').addEventListener('click', function () {
      monthTagFilter = 'all';
      monthTypeFilter = 'all';
      monthAccountFilter = 'all';
      monthModeFilter = 'all';
      monthSearchQuery = '';
      el('month-search-input').value = '';
      el('month-account-filter').value = 'all';
      el('month-type-filter').value = 'all';
      renderMonth();
    });
    el('month-export-csv-btn').addEventListener('click', function () {
      var summary = cachedMonthSummary || L.summarizeMonth(S, selectedMonth);
      var filtered = getFilteredMonthTransactions(summary);
      if (filtered.length === 0) {
        showToast('No matching transactions to export');
        return;
      }
      var suffix = hasActiveMonthFilters() ? '-filtered' : '';
      downloadCsv(
        L.buildCsv(S, F, { transactions: filtered }),
        'paisawise-' + selectedMonth + suffix + '.csv',
        filtered.length + ' transaction' + (filtered.length === 1 ? '' : 's')
      );
    });
    el('month-tx-container').addEventListener('click', function (e) {
      var repBtn = e.target.closest('[data-repeat-tx]');
      if (repBtn) {
        Forms.openTxDrawer({ repeatFromTxId: repBtn.getAttribute('data-repeat-tx') });
        return;
      }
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

    // CSV export (all active transactions)
    el('export-csv-btn').addEventListener('click', function () {
      var txs = L.getActiveTransactions(S);
      if (txs.length === 0) {
        showToast('No transactions to export yet');
        return;
      }
      downloadCsv(
        L.buildCsv(S, F),
        'paisawise-transactions-' + F.istNowParts().date + '.csv',
        txs.length + ' transaction' + (txs.length === 1 ? '' : 's')
      );
    });

    // Date-range CSV export
    el('export-range-csv-btn').addEventListener('click', function () {
      var fromDate = el('export-range-from').value;
      var toDate = el('export-range-to').value;
      if (!fromDate || !toDate) {
        showToast('Pick both From and To dates');
        return;
      }
      if (fromDate > toDate) {
        showToast('From date must be before To date');
        return;
      }
      var txs = L.getActiveTransactions(S).filter(function (tx) {
        return tx.occurred_on >= fromDate && tx.occurred_on <= toDate;
      });
      if (txs.length === 0) {
        showToast('No transactions in that date range');
        return;
      }
      downloadCsv(
        L.buildCsv(S, F, { transactions: txs }),
        'paisawise-' + fromDate + '-to-' + toDate + '.csv',
        txs.length + ' transaction' + (txs.length === 1 ? '' : 's')
      );
    });

    // Full JSON backup export (includes local recurring bills & budget rollover)
    el('export-json-btn').addEventListener('click', function () {
      var localPrefs = {
        recurringBills: getRecurringBills(),
        budgetRollover: getBudgetRollover()
      };
      var backup = L.buildBackupJson(S, localPrefs);
      var hasLocal = localPrefs.recurringBills.length > 0
        || Object.keys(localPrefs.budgetRollover.enabledByTag || {}).length > 0;
      if (backup.totalRecords === 0 && !hasLocal) {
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

        var hasLocalPrefs = Boolean(parsed.localPrefs && typeof parsed.localPrefs === 'object');
        if (entries.length === 0 && !hasLocalPrefs) {
          showToast(skipped > 0 ? 'No valid records found in backup' : 'No records found in backup');
          return;
        }
        var msg = 'Restore ' + entries.length + ' record' + (entries.length === 1 ? '' : 's')
          + (skipped > 0 ? ' (' + skipped + ' invalid/duplicate skipped)' : '')
          + ' and sync to your account?';
        var ok = global.confirm(msg);
        if (!ok) return;
        S.putManyLocalAndQueue(entries).then(function () {
          var prefTasks = [];
          if (hasLocalPrefs && Array.isArray(parsed.localPrefs.recurringBills)) {
            var restoredBills = parsed.localPrefs.recurringBills.filter(function (b) {
              return b && b.id && String(b.title || '').trim() && Number(b.amount_paise) > 0;
            }).map(function (b) {
              var mappedAcct = accountIdMap[b.account_id] || b.account_id;
              var mappedTags = Array.isArray(b.tag_ids)
                ? b.tag_ids.map(function (tid) { return tagIdMap[tid] || tid; }).filter(function (tid) { return knownTagIds.has(tid); })
                : [];
              return Object.assign({}, b, {
                account_id: mappedAcct,
                tag_ids: mappedTags,
                frequency: (b.frequency === 'weekly' || b.frequency === 'yearly') ? b.frequency : 'monthly',
                payment_mode: (b.payment_mode === 'cash' || b.payment_mode === 'card') ? b.payment_mode : 'upi'
              });
            });
            prefTasks.push(S.setMeta('recurring_bills:' + userId, restoredBills));
          }
          if (hasLocalPrefs && parsed.localPrefs.budgetRollover && parsed.localPrefs.budgetRollover.enabledByTag) {
            var nextRollMap = {};
            var srcRoll = parsed.localPrefs.budgetRollover.enabledByTag;
            Object.keys(srcRoll).forEach(function (rawTagId) {
              if (!srcRoll[rawTagId]) return;
              var mapped = tagIdMap[rawTagId] || rawTagId;
              if (knownTagIds.has(mapped)) nextRollMap[mapped] = true;
            });
            prefTasks.push(S.setMeta('budget_rollover:' + userId, { enabledByTag: nextRollMap }));
          }
          return Promise.all(prefTasks);
        }).then(function () {
          renderActivePage();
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
      var moveBtn = e.target.closest('[data-move-account]');
      if (moveBtn) {
        reorderEntities('finance_accounts', L.getActiveAccounts(S), moveBtn.getAttribute('data-move-account'), parseInt(moveBtn.getAttribute('data-move-dir'), 10));
        return;
      }
      var row = e.target.closest('[data-edit-account]');
      if (row) Forms.openAccountModal(row.getAttribute('data-edit-account'));
    });
    el('tags-reorder-toggle').addEventListener('click', function () {
      tagsReorderMode = !tagsReorderMode;
      renderSettings();
    });
    el('add-tag-btn').addEventListener('click', function () {
      Forms.openTagModal(null);
    });
    el('settings-tags-list').addEventListener('click', function (e) {
      var moveBtn = e.target.closest('[data-move-tag]');
      if (moveBtn) {
        reorderEntities('finance_tags', L.getActiveTags(S), moveBtn.getAttribute('data-move-tag'), parseInt(moveBtn.getAttribute('data-move-dir'), 10));
        return;
      }
      var chip = e.target.closest('[data-edit-tag]');
      if (chip) Forms.openTagModal(chip.getAttribute('data-edit-tag'));
    });
    el('add-bill-btn').addEventListener('click', function () {
      Forms.openBillModal(null);
    });
    el('settings-bills-list').addEventListener('click', function (e) {
      var row = e.target.closest('[data-edit-bill]');
      if (row) Forms.openBillModal(row.getAttribute('data-edit-bill'));
    });

    // Sync queue inspector Retry / Discard
    el('sync-queue-list').addEventListener('click', function (e) {
      var retryBtn = e.target.closest('[data-queue-retry]');
      if (retryBtn) {
        var rKey = retryBtn.getAttribute('data-queue-retry');
        retryBtn.disabled = true;
        Sync.retryOutboxItem(rKey).then(function (res) {
          retryBtn.disabled = false;
          if (res && res.ok) showToast('Synced item');
          else showToast((res && res.error) ? res.error : 'Retry failed');
        });
        return;
      }
      var discBtn = e.target.closest('[data-queue-discard]');
      if (discBtn) {
        var dKey = discBtn.getAttribute('data-queue-discard');
        if (queueDiscardArmedKey !== dKey) {
          queueDiscardArmedKey = dKey;
          renderSyncQueue();
          return;
        }
        queueDiscardArmedKey = '';
        discBtn.disabled = true;
        Sync.discardOutboxItem(dKey).then(function (res) {
          if (res && res.ok) {
            showToast(res.revertedFromServer ? 'Change discarded & reverted' : 'Removed from queue');
          } else {
            showToast((res && res.error) ? res.error : 'Could not discard');
          }
          renderSyncQueue();
          renderActivePage();
        });
      }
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
        cachedYearSummary = null;
        monthSearchQuery = '';
        monthTagFilter = 'all';
        monthTypeFilter = 'all';
        monthAccountFilter = 'all';
        monthModeFilter = 'all';
        periodViewMode = 'month';
        tagsReorderMode = false;
        selectedDailyDate = '';
        selectedYearBarMonth = '';
        queueDiscardArmedKey = '';
        el('month-search-input').value = '';
        el('month-mode-filter').value = 'all';
        el('month-type-filter').value = 'all';
        closeCmdk();
        closeShortcutsModal();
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
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (el('cmdk-backdrop').hidden) openCmdk();
        else closeCmdk();
        return;
      }
      if (e.key === 'Escape') {
        if (closeCmdk() || closeShortcutsModal() || Forms.closeTopmost()) e.preventDefault();
        return;
      }
      if (!el('cmdk-backdrop').hidden || !el('shortcuts-modal-backdrop').hidden || Forms.isAnyOpen()) return;
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        Forms.openTxDrawer();
      } else if (e.key === '/') {
        e.preventDefault();
        if (activePage === 'month' && periodViewMode === 'month') el('month-search-input').focus();
        else openCmdk();
      } else if (e.key === '[') {
        if (activePage === 'month' && periodViewMode === 'year') {
          if (yearBasis === 'fy') selectedFyStart -= 1; else selectedYear -= 1;
          renderYear();
        } else if (activePage === 'month' || activePage === 'budgets') {
          selectedMonth = F.shiftMonth(selectedMonth, -1);
          monthTagFilter = 'all';
          renderActivePage();
        }
      } else if (e.key === ']') {
        if (activePage === 'month' && periodViewMode === 'year') {
          if (yearBasis === 'fy') selectedFyStart += 1; else selectedYear += 1;
          renderYear();
        } else if (activePage === 'month' || activePage === 'budgets') {
          selectedMonth = F.shiftMonth(selectedMonth, 1);
          monthTagFilter = 'all';
          renderActivePage();
        }
      } else if (e.key === '1') {
        navigate('today');
      } else if (e.key === '2') {
        navigate('month');
      } else if (e.key === '3') {
        navigate('budgets');
      } else if (e.key === '4') {
        navigate('settings');
      } else if (e.key === 'p' || e.key === 'P') {
        togglePrivacy();
      } else if (e.key === '?') {
        e.preventDefault();
        openShortcutsModal();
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
    syncPrivacyUI();
    Forms.init({
      onToast: showToast,
      onNavigate: navigate,
      getRecurringBills: getRecurringBills,
      saveRecurringBills: saveRecurringBills,
      advanceRecurringBill: advanceRecurringBill,
      getBudgetRollover: getBudgetRollover,
      setBudgetRolloverTag: setBudgetRolloverTag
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
      if (session) consumePendingQuickAdd();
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
