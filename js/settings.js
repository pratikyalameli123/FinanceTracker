export function createSettings({ F, S, L, view, el, Notif, getRecurringBills, renderSyncQueue, renderNotificationSettings }) {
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
      reorderToggle.textContent = view.tagsReorderMode ? 'Done' : 'Reorder';
    }
    var tagsEl = el('settings-tags-list');
    if (tags.length === 0) {
      view.tagsReorderMode = false;
      tagsEl.innerHTML = '<p class="body-sm text-muted">No tags yet. Create tags here or directly while adding a transaction.</p>';
    } else if (view.tagsReorderMode) {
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

  return renderSettings;
}
