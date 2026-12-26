/* ==========================================================================
   FILE: js/ui-forms.js
   Add/Edit Transaction Drawer (multi-tag, first = main) + Account & Tag Modals
   ========================================================================== */
(function (global) {
  'use strict';

  var F = global.FinanceFormat;
  var S = global.FinanceStore;
  var L = global.FinanceLedger;
  var Sync = global.FinanceSync;

  var hooks = {
    onToast: function () {},
    onNavigate: function () {}
  };

  // Drawer state
  var editingTxId = null;
  var txType = 'expense';
  var paymentMode = 'upi';
  var selectedTagIds = [];
  var showInlineTag = false;

  // Account modal state
  var editingAccountId = null;
  var accountDeleteArmed = false;

  // Tag modal state
  var editingTagId = null;
  var tagDeleteArmed = false;

  // Budget modal state
  var editingBudgetId = null;
  var budgetModalMonth = '';
  var budgetDeleteArmed = false;

  // Restore keyboard focus to trigger when closing drawer/modal
  var lastTriggerEl = null;

  function el(id) {
    return document.getElementById(id);
  }

  function showError(id, msg) {
    var node = el(id);
    if (!node) return;
    if (!msg) {
      node.hidden = true;
      node.textContent = '';
    } else {
      node.hidden = false;
      node.textContent = msg;
    }
  }

  function updateBodyLock() {
    var txOpen = !el('tx-drawer').hidden;
    var modalOpen = !el('account-modal-backdrop').hidden
      || !el('tag-modal-backdrop').hidden
      || !el('budget-modal-backdrop').hidden;
    document.body.classList.toggle('has-tx-drawer', txOpen);
    document.body.classList.toggle('has-modal-open', modalOpen || (txOpen && window.innerWidth < 1440));
  }

  function getUserId() {
    var session = Sync.getSession();
    return session && session.user ? session.user.id : '';
  }

  /* ------------------------------------------------------------------------
     Transaction Drawer
     ------------------------------------------------------------------------ */

  function updateBalancePreview() {
    var preview = el('tx-balance-preview');
    if (!preview) return;

    var fromId = el('tx-account').value;
    var toId = el('tx-to-account').value;
    var amountPaise = F.parseRupeesToPaise(el('tx-amount').value);

    if (!fromId || !amountPaise || amountPaise <= 0) {
      preview.hidden = true;
      preview.textContent = '';
      preview.classList.remove('is-negative');
      return;
    }

    var balances = L.computeAllAccountBalances(S);
    // When editing, undo the existing transaction's old effect first so we don't double-count.
    var existing = editingTxId ? S.getById('finance_transactions', editingTxId) : null;
    if (existing && !existing.deleted_at) {
      var oldAmt = Number(existing.amount_paise) || 0;
      if (existing.type === 'expense' && balances.has(existing.account_id)) {
        balances.set(existing.account_id, balances.get(existing.account_id) + oldAmt);
      } else if (existing.type === 'income' && balances.has(existing.account_id)) {
        balances.set(existing.account_id, balances.get(existing.account_id) - oldAmt);
      } else if (existing.type === 'transfer') {
        if (balances.has(existing.account_id)) balances.set(existing.account_id, balances.get(existing.account_id) + oldAmt);
        if (existing.to_account_id && balances.has(existing.to_account_id)) {
          balances.set(existing.to_account_id, balances.get(existing.to_account_id) - oldAmt);
        }
      }
    }

    var parts = [];
    if (amountPaise >= 100000) {
      // Show Indian-grouped amount for >= ₹1,000 to catch accidental extra zeroes.
      parts.push(F.formatPaise(amountPaise));
    }

    var isNeg = false;
    var fromAcct = S.getById('finance_accounts', fromId);
    var fromName = fromAcct ? fromAcct.name : 'Account';
    var fromBase = balances.has(fromId) ? balances.get(fromId) : 0;

    if (txType === 'expense') {
      var afterExp = fromBase - amountPaise;
      isNeg = afterExp < 0;
      parts.push('After this: ' + fromName + ' ' + F.formatPaise(afterExp));
    } else if (txType === 'income') {
      var afterInc = fromBase + amountPaise;
      parts.push('After this: ' + fromName + ' ' + F.formatPaise(afterInc));
    } else if (txType === 'transfer' && toId && toId !== fromId) {
      var toAcct = S.getById('finance_accounts', toId);
      var toName = toAcct ? toAcct.name : 'To account';
      var toBase = balances.has(toId) ? balances.get(toId) : 0;
      var afterFrom = fromBase - amountPaise;
      var afterTo = toBase + amountPaise;
      isNeg = afterFrom < 0;
      parts.push(fromName + ': ' + F.formatPaise(afterFrom) + ' \u00B7 ' + toName + ': ' + F.formatPaise(afterTo));
    }

    if (parts.length === 0) {
      preview.hidden = true;
      preview.textContent = '';
      preview.classList.remove('is-negative');
      return;
    }

    preview.hidden = false;
    preview.textContent = parts.join(' \u00B7 ');
    preview.classList.toggle('is-negative', isNeg);
  }

  function setTxType(nextType) {
    txType = nextType === 'income' || nextType === 'transfer' ? nextType : 'expense';
    var btns = document.querySelectorAll('[data-tx-type]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', btns[i].getAttribute('data-tx-type') === txType);
    }

    var descLabel = el('tx-desc-label');
    var acctLabel = el('tx-account-label');
    var toField = el('tx-to-account-field');
    var tagsSection = el('tx-tags-section');
    var modeField = el('tx-payment-mode-field');
    var modeLabel = modeField ? modeField.querySelector('.field-label') : null;

    if (txType === 'expense') {
      descLabel.textContent = 'Spent on';
      acctLabel.textContent = 'Account';
      toField.hidden = true;
      tagsSection.hidden = false;
      if (modeField) modeField.hidden = false;
      if (modeLabel) modeLabel.textContent = 'Paid via';
    } else if (txType === 'income') {
      descLabel.textContent = 'Received from';
      acctLabel.textContent = 'Account';
      toField.hidden = true;
      tagsSection.hidden = false;
      if (modeField) modeField.hidden = false;
      if (modeLabel) modeLabel.textContent = 'Received via';
    } else {
      descLabel.textContent = 'Note';
      acctLabel.textContent = 'From account';
      toField.hidden = false;
      tagsSection.hidden = true;
      if (modeField) modeField.hidden = true;
    }
    updateBalancePreview();
  }

  function setPaymentMode(nextMode) {
    paymentMode = (nextMode === 'cash' || nextMode === 'card') ? nextMode : 'upi';
    var btns = document.querySelectorAll('[data-payment-mode]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', btns[i].getAttribute('data-payment-mode') === paymentMode);
    }
  }

  function populateAccountSelects(selectedFromId, selectedToId) {
    var accounts = L.getActiveAccounts(S);
    var fromSel = el('tx-account');
    var toSel = el('tx-to-account');
    var notice = el('tx-no-accounts-notice');
    var saveBtn = el('tx-save-btn');

    if (accounts.length === 0) {
      fromSel.innerHTML = '<option value="">No accounts yet</option>';
      toSel.innerHTML = '<option value="">No accounts yet</option>';
      fromSel.disabled = true;
      toSel.disabled = true;
      notice.hidden = false;
      saveBtn.disabled = true;
      return;
    }

    fromSel.disabled = false;
    toSel.disabled = false;
    notice.hidden = true;
    saveBtn.disabled = false;

    var balanceMap = L.computeAllAccountBalances(S);
    var optionsHtml = accounts.map(function (a) {
      var bal = balanceMap.has(a.id) ? balanceMap.get(a.id) : 0;
      return '<option value="' + F.escapeHtml(a.id) + '">'
        + F.escapeHtml(a.name) + ' (' + F.escapeHtml(F.formatPaise(bal)) + ')'
        + '</option>';
    }).join('');

    fromSel.innerHTML = optionsHtml;
    toSel.innerHTML = optionsHtml;

    // Include archived account when editing a historical transaction.
    if (selectedFromId && !accounts.some(function (a) { return a.id === selectedFromId; })) {
      var oldFrom = S.getById('finance_accounts', selectedFromId);
      if (oldFrom) {
        fromSel.insertAdjacentHTML(
          'beforeend',
          '<option value="' + F.escapeHtml(oldFrom.id) + '">' + F.escapeHtml(oldFrom.name) + ' (archived)</option>'
        );
      }
    }
    if (selectedToId && !accounts.some(function (a) { return a.id === selectedToId; })) {
      var oldTo = S.getById('finance_accounts', selectedToId);
      if (oldTo) {
        toSel.insertAdjacentHTML(
          'beforeend',
          '<option value="' + F.escapeHtml(oldTo.id) + '">' + F.escapeHtml(oldTo.name) + ' (archived)</option>'
        );
      }
    }

    fromSel.value = selectedFromId || accounts[0].id;
    if (selectedToId) {
      toSel.value = selectedToId;
    } else if (accounts.length > 1) {
      toSel.value = accounts[0].id === fromSel.value ? accounts[1].id : accounts[0].id;
    } else {
      toSel.value = accounts[0].id;
    }
  }

  function renderTagSelector() {
    var activeTags = L.getActiveTags(S);
    var selectedBar = el('tx-selected-tags');
    var chipGrid = el('tx-tag-chips');
    var inlineRow = el('tx-inline-tag-row');

    // Keep references to archived tags if already attached during edit.
    var displaySelected = selectedTagIds.map(function (id, idx) {
      var t = S.getById('finance_tags', id);
      return t ? { id: t.id, name: t.name, idx: idx, archived: Boolean(t.deleted_at) } : null;
    }).filter(Boolean);

    if (displaySelected.length > 0) {
      selectedBar.hidden = false;
      selectedBar.innerHTML = displaySelected.map(function (item) {
        var isMain = item.idx === 0;
        var label = item.archived ? item.name + ' (archived)' : item.name;
        return '<span class="selected-tag-pill' + (isMain ? ' is-main' : '') + '">'
          + '<span>' + F.escapeHtml(label) + '</span>'
          + (isMain
            ? '<span class="selected-tag-badge">Main</span>'
            : '<button type="button" class="selected-tag-action" data-make-main="' + F.escapeHtml(item.id) + '" title="Set as main tag">Main</button>')
          + '<button type="button" class="selected-tag-action" data-remove-tag="' + F.escapeHtml(item.id) + '" aria-label="Remove ' + F.escapeHtml(item.name) + '">&times;</button>'
          + '</span>';
      }).join('');
    } else {
      selectedBar.hidden = true;
      selectedBar.innerHTML = '';
    }

    var chipsHtml = activeTags.map(function (tag) {
      var idx = selectedTagIds.indexOf(tag.id);
      var isSelected = idx !== -1;
      var isMain = idx === 0;
      var cls = 'tag-select-chip' + (isMain ? ' is-main' : (isSelected ? ' is-selected' : ''));
      return '<button type="button" class="' + cls + '" data-toggle-tag="' + F.escapeHtml(tag.id) + '">'
        + F.escapeHtml(tag.name)
        + '</button>';
    }).join('');

    chipsHtml += '<button type="button" class="tag-select-chip is-add" id="tx-show-inline-tag">+ new tag</button>';
    chipGrid.innerHTML = chipsHtml;
    inlineRow.hidden = !showInlineTag;
  }

  function resetDeleteConfirm() {
    var sec = el('tx-edit-secondary-actions');
    if (sec) sec.hidden = false;
    el('tx-delete-btn').hidden = false;
    el('tx-delete-confirm').hidden = true;
  }

  function repeatCurrentTransaction() {
    if (!editingTxId) return;
    var now = F.istNowParts();
    editingTxId = null;
    resetDeleteConfirm();
    el('tx-drawer-title').textContent = 'Repeat transaction';
    el('tx-save-btn').textContent = 'Save transaction';
    el('tx-delete-row').hidden = true;
    el('tx-date').value = now.date;
    el('tx-time').value = now.time;
    updateBalancePreview();
    hooks.onToast('Ready to save copy for today');
  }

  function openTxDrawer(opts) {
    opts = opts || {};
    var txId = opts.txId || null;
    editingTxId = txId;
    showInlineTag = false;
    showError('tx-form-error', '');
    resetDeleteConfirm();

    var now = F.istNowParts();
    var tx = txId ? S.getById('finance_transactions', txId) : null;

    if (tx) {
      el('tx-drawer-title').textContent = 'Edit transaction';
      el('tx-save-btn').textContent = 'Save changes';
      el('tx-delete-row').hidden = false;
      setTxType(tx.type);
      setPaymentMode(tx.payment_mode || 'upi');
      el('tx-amount').value = F.paiseToInputString(tx.amount_paise);
      el('tx-desc').value = tx.description || '';
      el('tx-date').value = tx.occurred_on || now.date;
      el('tx-time').value = tx.occurred_at ? F.toIstTime(tx.occurred_at) : now.time;
      selectedTagIds = L.getTransactionTags(S, tx.id).map(function (t) { return t.tagId; });
      populateAccountSelects(tx.account_id, tx.to_account_id);
    } else {
      el('tx-drawer-title').textContent = 'Add transaction';
      el('tx-save-btn').textContent = 'Save transaction';
      el('tx-delete-row').hidden = true;
      setTxType(opts.type || 'expense');
      setPaymentMode(opts.paymentMode || 'upi');
      el('tx-amount').value = '';
      el('tx-desc').value = '';
      el('tx-date').value = opts.date || now.date;
      el('tx-time').value = now.time;
      selectedTagIds = [];
      populateAccountSelects(null, null);
    }

    if (!el('tx-drawer').hidden) {
      // Already open (e.g. clicking another tx row on desktop).
    } else if (document.activeElement && document.activeElement !== document.body) {
      lastTriggerEl = document.activeElement;
    }

    renderTagSelector();
    updateBalancePreview();
    el('tx-drawer-backdrop').hidden = false;
    el('tx-drawer').hidden = false;
    updateBodyLock();

    // Auto-focus amount on laptop/desktop only so mobile sheets don't jump mid-animation.
    if (global.innerWidth >= 900) {
      setTimeout(function () {
        var amt = el('tx-amount');
        if (amt && !el('tx-drawer').hidden) amt.focus();
      }, 60);
    }
  }

  function closeTxDrawer() {
    el('tx-drawer-backdrop').hidden = true;
    el('tx-drawer').hidden = true;
    editingTxId = null;
    showInlineTag = false;
    var inlineInput = el('tx-inline-tag-input');
    if (inlineInput) inlineInput.value = '';
    resetDeleteConfirm();
    updateBodyLock();
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      try { lastTriggerEl.focus(); } catch (e) {}
    }
    lastTriggerEl = null;
  }

  function handleInlineTagSave() {
    var input = el('tx-inline-tag-input');
    var name = String(input.value || '').trim();
    if (!name) {
      input.focus();
      return;
    }
    var userId = getUserId();
    if (!userId) return;

    var existing = L.findTagByName(S, name);
    if (existing) {
      if (selectedTagIds.indexOf(existing.id) === -1) {
        selectedTagIds.push(existing.id);
      }
      input.value = '';
      showInlineTag = false;
      renderTagSelector();
      return;
    }

    var nowIso = new Date().toISOString();
    var newTag = {
      id: F.uuid(),
      user_id: userId,
      name: name,
      sort_order: L.getActiveTags(S).length,
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null
    };

    S.putLocalAndQueue('finance_tags', newTag).then(function () {
      selectedTagIds.push(newTag.id);
      input.value = '';
      showInlineTag = false;
      renderTagSelector();
      Sync.schedulePush();
    }).catch(function (err) {
      showError('tx-form-error', err.message || 'Could not create tag.');
    });
  }

  function handleTxSubmit(event) {
    event.preventDefault();
    showError('tx-form-error', '');

    var userId = getUserId();
    if (!userId) {
      showError('tx-form-error', 'Please sign in first.');
      return;
    }

    var amountPaise = F.parseRupeesToPaise(el('tx-amount').value);
    if (!amountPaise || amountPaise <= 0) {
      showError('tx-form-error', 'Enter a valid amount greater than 0.');
      el('tx-amount').focus();
      return;
    }

    var accountId = el('tx-account').value;
    if (!accountId) {
      showError('tx-form-error', 'Add and select an account first.');
      return;
    }

    var toAccountId = null;
    if (txType === 'transfer') {
      toAccountId = el('tx-to-account').value;
      if (!toAccountId || toAccountId === accountId) {
        showError('tx-form-error', 'Pick two different accounts for a transfer.');
        return;
      }
    }

    var dateStr = el('tx-date').value || F.istNowParts().date;
    var timeStr = el('tx-time').value || F.istNowParts().time;
    var desc = String(el('tx-desc').value || '').trim();
    var nowIso = new Date().toISOString();

    var existingTx = editingTxId ? S.getById('finance_transactions', editingTxId) : null;
    var txId = existingTx ? existingTx.id : F.uuid();
    var occurredAt = (existingTx
      && existingTx.occurred_on === dateStr
      && existingTx.occurred_at
      && F.toIstTime(existingTx.occurred_at) === timeStr)
      ? existingTx.occurred_at
      : F.istDateTimeToIso(dateStr, timeStr);

    var txRecord = {
      id: txId,
      user_id: userId,
      type: txType,
      amount_paise: amountPaise,
      description: desc,
      account_id: accountId,
      to_account_id: toAccountId,
      payment_mode: txType === 'transfer' ? 'upi' : paymentMode,
      occurred_on: dateStr,
      occurred_at: occurredAt,
      created_at: existingTx ? existingTx.created_at : nowIso,
      updated_at: nowIso,
      deleted_at: null
    };

    var entries = [{ table: 'finance_transactions', record: txRecord }];

    var desiredTagIds = txType === 'transfer' ? [] : selectedTagIds.slice();
    // Auto-include an unsubmitted inline tag if user typed one and tapped Save.
    if (txType !== 'transfer' && showInlineTag) {
      var pendingTagInput = el('tx-inline-tag-input');
      var pendingTagName = pendingTagInput ? String(pendingTagInput.value || '').trim() : '';
      if (pendingTagName) {
        var matchedTag = L.findTagByName(S, pendingTagName);
        if (matchedTag) {
          if (desiredTagIds.indexOf(matchedTag.id) === -1) desiredTagIds.push(matchedTag.id);
        } else {
          var autoTagId = F.uuid();
          entries.unshift({
            table: 'finance_tags',
            record: {
              id: autoTagId,
              user_id: userId,
              name: pendingTagName,
              sort_order: L.getActiveTags(S).length,
              created_at: nowIso,
              updated_at: nowIso,
              deleted_at: null
            }
          });
          desiredTagIds.push(autoTagId);
        }
        pendingTagInput.value = '';
      }
    }

    // Reconcile finance_transaction_tags (reusing existing link IDs when present).
    var existingLinks = L.getTxTagLinksAll(S, txId);
    var linkByTagId = {};
    for (var i = 0; i < existingLinks.length; i++) {
      linkByTagId[existingLinks[i].tag_id] = existingLinks[i];
    }

    var desiredSet = {};
    for (var j = 0; j < desiredTagIds.length; j++) {
      var tagId = desiredTagIds[j];
      desiredSet[tagId] = true;
      var prevLink = linkByTagId[tagId];
      if (!prevLink || prevLink.deleted_at || prevLink.position !== j) {
        entries.push({
          table: 'finance_transaction_tags',
          record: {
            id: prevLink ? prevLink.id : F.uuid(),
            user_id: userId,
            transaction_id: txId,
            tag_id: tagId,
            position: j,
            created_at: prevLink ? prevLink.created_at : nowIso,
            updated_at: nowIso,
            deleted_at: null
          }
        });
      }
    }

    for (var k = 0; k < existingLinks.length; k++) {
      var oldLink = existingLinks[k];
      if (!desiredSet[oldLink.tag_id] && !oldLink.deleted_at) {
        entries.push({
          table: 'finance_transaction_tags',
          record: Object.assign({}, oldLink, {
            updated_at: nowIso,
            deleted_at: nowIso
          })
        });
      }
    }

    var saveBtn = el('tx-save-btn');
    saveBtn.disabled = true;
    S.putManyLocalAndQueue(entries).then(function () {
      saveBtn.disabled = false;
      closeTxDrawer();
      hooks.onToast(existingTx ? 'Transaction updated' : 'Transaction saved');
      Sync.schedulePush();
    }).catch(function (err) {
      saveBtn.disabled = false;
      showError('tx-form-error', err.message || 'Could not save transaction.');
    });
  }

  function handleTxDelete() {
    if (!editingTxId) return;
    var tx = S.getById('finance_transactions', editingTxId);
    if (!tx) {
      closeTxDrawer();
      return;
    }

    var nowIso = new Date().toISOString();
    var entries = [{
      table: 'finance_transactions',
      record: Object.assign({}, tx, {
        updated_at: nowIso,
        deleted_at: nowIso
      })
    }];

    var links = L.getTxTagLinksAll(S, tx.id);
    for (var i = 0; i < links.length; i++) {
      if (!links[i].deleted_at) {
        entries.push({
          table: 'finance_transaction_tags',
          record: Object.assign({}, links[i], {
            updated_at: nowIso,
            deleted_at: nowIso
          })
        });
      }
    }

    S.putManyLocalAndQueue(entries).then(function () {
      closeTxDrawer();
      hooks.onToast('Transaction deleted');
      Sync.schedulePush();
    }).catch(function (err) {
      showError('tx-form-error', err.message || 'Could not delete transaction.');
    });
  }

  /* ------------------------------------------------------------------------
     Account Modal
     ------------------------------------------------------------------------ */

  function openAccountModal(accountId) {
    editingAccountId = accountId || null;
    accountDeleteArmed = false;
    showError('account-form-error', '');

    var acct = editingAccountId ? S.getById('finance_accounts', editingAccountId) : null;
    var delBtn = el('account-delete-btn');
    delBtn.textContent = 'Delete';
    el('account-save-btn').disabled = false;

    if (acct) {
      el('account-modal-title').textContent = 'Edit account';
      el('account-name').value = acct.name || '';
      el('account-opening').value = F.paiseToInputString(acct.opening_balance_paise);
      delBtn.hidden = false;
    } else {
      el('account-modal-title').textContent = 'Add account';
      el('account-name').value = '';
      el('account-opening').value = '0';
      delBtn.hidden = true;
    }

    el('account-modal-backdrop').hidden = false;
    updateBodyLock();
    setTimeout(function () { el('account-name').focus(); }, 40);
  }

  function closeAccountModal() {
    el('account-modal-backdrop').hidden = true;
    editingAccountId = null;
    accountDeleteArmed = false;
    updateBodyLock();
  }

  function handleAccountSubmit(event) {
    event.preventDefault();
    showError('account-form-error', '');
    var userId = getUserId();
    if (!userId) return;

    var name = String(el('account-name').value || '').trim();
    if (!name) {
      showError('account-form-error', 'Enter an account name.');
      el('account-name').focus();
      return;
    }

    if (L.findAccountByName(S, name, editingAccountId)) {
      showError('account-form-error', 'An account with this name already exists.');
      return;
    }

    var openingPaise = F.parseRupeesToPaise(el('account-opening').value || '0', {
      allowZero: true,
      allowNegative: true
    });
    if (openingPaise === null) {
      showError('account-form-error', 'Enter a valid opening balance (up to 2 decimals).');
      return;
    }

    var nowIso = new Date().toISOString();
    var existing = editingAccountId ? S.getById('finance_accounts', editingAccountId) : null;
    var record = {
      id: existing ? existing.id : F.uuid(),
      user_id: userId,
      name: name,
      kind: existing ? (existing.kind || 'upi') : 'upi',
      opening_balance_paise: openingPaise,
      sort_order: existing ? existing.sort_order : L.getActiveAccounts(S).length,
      created_at: existing ? existing.created_at : nowIso,
      updated_at: nowIso,
      deleted_at: null
    };

    var saveBtn = el('account-save-btn');
    saveBtn.disabled = true;
    S.putLocalAndQueue('finance_accounts', record).then(function () {
      saveBtn.disabled = false;
      closeAccountModal();
      hooks.onToast(existing ? 'Account updated' : 'Account added');
      Sync.schedulePush();
    }).catch(function (err) {
      saveBtn.disabled = false;
      showError('account-form-error', err.message || 'Could not save account.');
    });
  }

  function handleAccountDelete() {
    if (!editingAccountId) return;
    if (!accountDeleteArmed) {
      accountDeleteArmed = true;
      el('account-delete-btn').textContent = 'Confirm delete';
      return;
    }
    var acct = S.getById('finance_accounts', editingAccountId);
    if (!acct) {
      closeAccountModal();
      return;
    }
    var nowIso = new Date().toISOString();
    S.putLocalAndQueue('finance_accounts', Object.assign({}, acct, {
      updated_at: nowIso,
      deleted_at: nowIso
    })).then(function () {
      closeAccountModal();
      hooks.onToast('Account removed');
      Sync.schedulePush();
    }).catch(function (err) {
      showError('account-form-error', err.message || 'Could not delete account.');
    });
  }

  /* ------------------------------------------------------------------------
     Tag Modal
     ------------------------------------------------------------------------ */

  function openTagModal(tagId) {
    editingTagId = tagId || null;
    tagDeleteArmed = false;
    showError('tag-form-error', '');

    var tag = editingTagId ? S.getById('finance_tags', editingTagId) : null;
    var delBtn = el('tag-delete-btn');
    delBtn.textContent = 'Delete';
    el('tag-save-btn').disabled = false;

    if (tag) {
      el('tag-modal-title').textContent = 'Edit tag';
      el('tag-name').value = tag.name || '';
      delBtn.hidden = false;
    } else {
      el('tag-modal-title').textContent = 'New tag';
      el('tag-name').value = '';
      delBtn.hidden = true;
    }

    el('tag-modal-backdrop').hidden = false;
    updateBodyLock();
    setTimeout(function () { el('tag-name').focus(); }, 40);
  }

  function closeTagModal() {
    el('tag-modal-backdrop').hidden = true;
    editingTagId = null;
    tagDeleteArmed = false;
    updateBodyLock();
  }

  function handleTagSubmit(event) {
    event.preventDefault();
    showError('tag-form-error', '');
    var userId = getUserId();
    if (!userId) return;

    var name = String(el('tag-name').value || '').trim();
    if (!name) {
      showError('tag-form-error', 'Enter a tag name.');
      el('tag-name').focus();
      return;
    }

    if (L.findTagByName(S, name, editingTagId)) {
      showError('tag-form-error', 'A tag with this name already exists.');
      return;
    }

    var nowIso = new Date().toISOString();
    var existing = editingTagId ? S.getById('finance_tags', editingTagId) : null;
    var record = {
      id: existing ? existing.id : F.uuid(),
      user_id: userId,
      name: name,
      sort_order: existing ? existing.sort_order : L.getActiveTags(S).length,
      created_at: existing ? existing.created_at : nowIso,
      updated_at: nowIso,
      deleted_at: null
    };

    var saveBtn = el('tag-save-btn');
    saveBtn.disabled = true;
    S.putLocalAndQueue('finance_tags', record).then(function () {
      saveBtn.disabled = false;
      closeTagModal();
      hooks.onToast(existing ? 'Tag updated' : 'Tag added');
      Sync.schedulePush();
    }).catch(function (err) {
      saveBtn.disabled = false;
      showError('tag-form-error', err.message || 'Could not save tag.');
    });
  }

  function handleTagDelete() {
    if (!editingTagId) return;
    if (!tagDeleteArmed) {
      tagDeleteArmed = true;
      el('tag-delete-btn').textContent = 'Confirm delete';
      return;
    }
    var tag = S.getById('finance_tags', editingTagId);
    if (!tag) {
      closeTagModal();
      return;
    }
    var nowIso = new Date().toISOString();
    S.putLocalAndQueue('finance_tags', Object.assign({}, tag, {
      updated_at: nowIso,
      deleted_at: nowIso
    })).then(function () {
      closeTagModal();
      hooks.onToast('Tag removed');
      Sync.schedulePush();
    }).catch(function (err) {
      showError('tag-form-error', err.message || 'Could not delete tag.');
    });
  }

  /* ------------------------------------------------------------------------
     Budget Modal
     ------------------------------------------------------------------------ */

  function openBudgetModal(opts) {
    opts = opts || {};
    editingBudgetId = opts.budgetId || null;
    budgetModalMonth = opts.month || F.istNowParts().month;
    budgetDeleteArmed = false;
    showError('budget-form-error', '');

    var budget = editingBudgetId ? S.getById('finance_budgets', editingBudgetId) : null;
    var tagSel = el('budget-tag');
    var delBtn = el('budget-delete-btn');
    var saveBtn = el('budget-save-btn');
    delBtn.textContent = 'Delete';

    var activeTags = L.getActiveTags(S);
    var optsHtml = activeTags.map(function (t) {
      return '<option value="' + F.escapeHtml(t.id) + '">' + F.escapeHtml(t.name) + '</option>';
    }).join('');

    if (budget) {
      el('budget-modal-title').textContent = 'Edit budget';
      budgetModalMonth = budget.month;
      tagSel.innerHTML = optsHtml;
      if (!activeTags.some(function (t) { return t.id === budget.tag_id; })) {
        var oldTag = S.getById('finance_tags', budget.tag_id);
        if (oldTag) {
          tagSel.insertAdjacentHTML(
            'beforeend',
            '<option value="' + F.escapeHtml(oldTag.id) + '">' + F.escapeHtml(oldTag.name) + ' (archived)</option>'
          );
        }
      }
      tagSel.value = budget.tag_id;
      tagSel.disabled = true;
      el('budget-limit').value = F.paiseToInputString(budget.limit_paise);
      delBtn.hidden = false;
      saveBtn.disabled = false;
    } else {
      el('budget-modal-title').textContent = 'Add budget';
      var existingActiveForMonth = {};
      var curBudgets = L.getActiveBudgetsForMonth(S, budgetModalMonth);
      for (var i = 0; i < curBudgets.length; i++) {
        existingActiveForMonth[curBudgets[i].tag_id] = true;
      }
      var available = activeTags.filter(function (t) { return !existingActiveForMonth[t.id]; });

      if (activeTags.length === 0) {
        tagSel.innerHTML = '<option value="">Create a tag in Settings first</option>';
        tagSel.disabled = true;
        saveBtn.disabled = true;
      } else if (available.length === 0) {
        tagSel.innerHTML = '<option value="">All tags already have a budget</option>';
        tagSel.disabled = true;
        saveBtn.disabled = true;
      } else {
        tagSel.innerHTML = available.map(function (t) {
          return '<option value="' + F.escapeHtml(t.id) + '">' + F.escapeHtml(t.name) + '</option>';
        }).join('');
        tagSel.disabled = false;
        saveBtn.disabled = false;
      }
      el('budget-limit').value = '';
      delBtn.hidden = true;
    }

    el('budget-month-note').textContent = 'Applies to ' + F.formatMonthLabel(budgetModalMonth) + ' (main tag spending only).';
    el('budget-modal-backdrop').hidden = false;
    updateBodyLock();
    setTimeout(function () {
      if (!saveBtn.disabled) el('budget-limit').focus();
    }, 40);
  }

  function closeBudgetModal() {
    el('budget-modal-backdrop').hidden = true;
    editingBudgetId = null;
    budgetDeleteArmed = false;
    updateBodyLock();
  }

  function handleBudgetSubmit(event) {
    event.preventDefault();
    showError('budget-form-error', '');
    var userId = getUserId();
    if (!userId) return;

    var tagId = el('budget-tag').value;
    if (!tagId) {
      showError('budget-form-error', 'Select a tag for this budget.');
      return;
    }

    var limitPaise = F.parseRupeesToPaise(el('budget-limit').value);
    if (!limitPaise || limitPaise <= 0) {
      showError('budget-form-error', 'Enter a valid monthly limit greater than 0.');
      el('budget-limit').focus();
      return;
    }

    var nowIso = new Date().toISOString();
    var existing = editingBudgetId
      ? S.getById('finance_budgets', editingBudgetId)
      : L.findBudgetRow(S, tagId, budgetModalMonth);

    if (!editingBudgetId && existing && !existing.deleted_at) {
      showError('budget-form-error', 'This tag already has a budget for this month.');
      return;
    }

    var record = {
      id: existing ? existing.id : F.uuid(),
      user_id: userId,
      tag_id: tagId,
      month: budgetModalMonth,
      limit_paise: limitPaise,
      created_at: existing ? existing.created_at : nowIso,
      updated_at: nowIso,
      deleted_at: null
    };

    var isEdit = Boolean(editingBudgetId);
    var saveBtn = el('budget-save-btn');
    saveBtn.disabled = true;
    S.putLocalAndQueue('finance_budgets', record).then(function () {
      saveBtn.disabled = false;
      closeBudgetModal();
      hooks.onToast(isEdit ? 'Budget updated' : 'Budget added');
      Sync.schedulePush();
    }).catch(function (err) {
      saveBtn.disabled = false;
      showError('budget-form-error', err.message || 'Could not save budget.');
    });
  }

  function handleBudgetDelete() {
    if (!editingBudgetId) return;
    if (!budgetDeleteArmed) {
      budgetDeleteArmed = true;
      el('budget-delete-btn').textContent = 'Confirm delete';
      return;
    }
    var budget = S.getById('finance_budgets', editingBudgetId);
    if (!budget) {
      closeBudgetModal();
      return;
    }
    var nowIso = new Date().toISOString();
    S.putLocalAndQueue('finance_budgets', Object.assign({}, budget, {
      updated_at: nowIso,
      deleted_at: nowIso
    })).then(function () {
      closeBudgetModal();
      hooks.onToast('Budget deleted');
      Sync.schedulePush();
    }).catch(function (err) {
      showError('budget-form-error', err.message || 'Could not delete budget.');
    });
  }

  function copyBudgetsFromPreviousMonth(targetMonth) {
    var userId = getUserId();
    if (!userId) return;
    var prevMonth = F.shiftMonth(targetMonth, -1);
    var prevBudgets = L.getActiveBudgetsForMonth(S, prevMonth);
    if (prevBudgets.length === 0) {
      hooks.onToast('No budgets found in ' + F.formatMonthLabel(prevMonth));
      return;
    }
    var nowIso = new Date().toISOString();
    var entries = [];
    for (var i = 0; i < prevBudgets.length; i++) {
      var pb = prevBudgets[i];
      var existing = L.findBudgetRow(S, pb.tag_id, targetMonth);
      if (existing && !existing.deleted_at) continue;
      entries.push({
        table: 'finance_budgets',
        record: {
          id: existing ? existing.id : F.uuid(),
          user_id: userId,
          tag_id: pb.tag_id,
          month: targetMonth,
          limit_paise: pb.limit_paise,
          created_at: existing ? existing.created_at : nowIso,
          updated_at: nowIso,
          deleted_at: null
        }
      });
    }
    if (entries.length === 0) {
      hooks.onToast('All previous budgets already exist');
      return;
    }
    S.putManyLocalAndQueue(entries).then(function () {
      hooks.onToast('Copied ' + entries.length + ' budget' + (entries.length === 1 ? '' : 's') + ' from ' + F.formatMonthLabel(prevMonth));
      Sync.schedulePush();
    }).catch(function (err) {
      hooks.onToast(err.message || 'Could not copy budgets');
    });
  }

  function isAnyOpen() {
    return !el('tx-drawer').hidden
      || !el('account-modal-backdrop').hidden
      || !el('tag-modal-backdrop').hidden
      || !el('budget-modal-backdrop').hidden;
  }

  function closeTopmost() {
    if (!el('budget-modal-backdrop').hidden) {
      closeBudgetModal();
      return true;
    }
    if (!el('tag-modal-backdrop').hidden) {
      closeTagModal();
      return true;
    }
    if (!el('account-modal-backdrop').hidden) {
      closeAccountModal();
      return true;
    }
    if (!el('tx-drawer').hidden) {
      closeTxDrawer();
      return true;
    }
    return false;
  }

  function init(nextHooks) {
    hooks = Object.assign(hooks, nextHooks || {});

    // Transaction drawer events
    el('tx-drawer-close').addEventListener('click', closeTxDrawer);
    el('tx-drawer-backdrop').addEventListener('click', closeTxDrawer);
    el('tx-form').addEventListener('submit', handleTxSubmit);
    el('tx-goto-accounts-btn').addEventListener('click', function () {
      closeTxDrawer();
      hooks.onNavigate('settings');
      openAccountModal(null);
    });

    var typeBtns = document.querySelectorAll('[data-tx-type]');
    for (var i = 0; i < typeBtns.length; i++) {
      typeBtns[i].addEventListener('click', function () {
        setTxType(this.getAttribute('data-tx-type'));
      });
    }

    var modeBtns = document.querySelectorAll('[data-payment-mode]');
    for (var m = 0; m < modeBtns.length; m++) {
      modeBtns[m].addEventListener('click', function () {
        setPaymentMode(this.getAttribute('data-payment-mode'));
      });
    }

    // When transferring with 2+ accounts, avoid accidental From === To mismatch.
    el('tx-account').addEventListener('change', function () {
      if (txType === 'transfer') {
        var toSel = el('tx-to-account');
        if (toSel.value === this.value) {
          for (var o = 0; o < toSel.options.length; o++) {
            if (toSel.options[o].value && toSel.options[o].value !== this.value) {
              toSel.value = toSel.options[o].value;
              break;
            }
          }
        }
      }
      updateBalancePreview();
    });
    el('tx-to-account').addEventListener('change', updateBalancePreview);
    el('tx-amount').addEventListener('input', updateBalancePreview);

    el('tx-tag-chips').addEventListener('click', function (e) {
      var addTrigger = e.target.closest('#tx-show-inline-tag');
      if (addTrigger) {
        showInlineTag = true;
        renderTagSelector();
        setTimeout(function () { el('tx-inline-tag-input').focus(); }, 20);
        return;
      }
      var chip = e.target.closest('[data-toggle-tag]');
      if (!chip) return;
      var id = chip.getAttribute('data-toggle-tag');
      var idx = selectedTagIds.indexOf(id);
      if (idx === -1) {
        selectedTagIds.push(id);
      } else {
        selectedTagIds.splice(idx, 1);
      }
      renderTagSelector();
    });

    el('tx-selected-tags').addEventListener('click', function (e) {
      var makeMain = e.target.closest('[data-make-main]');
      if (makeMain) {
        var id = makeMain.getAttribute('data-make-main');
        var idx = selectedTagIds.indexOf(id);
        if (idx > 0) {
          selectedTagIds.splice(idx, 1);
          selectedTagIds.unshift(id);
          renderTagSelector();
        }
        return;
      }
      var rem = e.target.closest('[data-remove-tag]');
      if (rem) {
        var remId = rem.getAttribute('data-remove-tag');
        var remIdx = selectedTagIds.indexOf(remId);
        if (remIdx !== -1) {
          selectedTagIds.splice(remIdx, 1);
          renderTagSelector();
        }
      }
    });

    el('tx-inline-tag-save').addEventListener('click', handleInlineTagSave);
    el('tx-inline-tag-cancel').addEventListener('click', function () {
      showInlineTag = false;
      el('tx-inline-tag-input').value = '';
      renderTagSelector();
    });
    el('tx-inline-tag-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleInlineTagSave();
      }
    });

    el('tx-repeat-btn').addEventListener('click', repeatCurrentTransaction);
    el('tx-delete-btn').addEventListener('click', function () {
      var sec = el('tx-edit-secondary-actions');
      if (sec) sec.hidden = true;
      el('tx-delete-btn').hidden = true;
      el('tx-delete-confirm').hidden = false;
    });
    el('tx-delete-no').addEventListener('click', resetDeleteConfirm);
    el('tx-delete-yes').addEventListener('click', handleTxDelete);

    // Account modal events
    el('account-modal-close').addEventListener('click', closeAccountModal);
    el('account-cancel-btn').addEventListener('click', closeAccountModal);
    el('account-modal-backdrop').addEventListener('click', function (e) {
      if (e.target === this) closeAccountModal();
    });
    el('account-form').addEventListener('submit', handleAccountSubmit);
    el('account-delete-btn').addEventListener('click', handleAccountDelete);

    // Tag modal events
    el('tag-modal-close').addEventListener('click', closeTagModal);
    el('tag-cancel-btn').addEventListener('click', closeTagModal);
    el('tag-modal-backdrop').addEventListener('click', function (e) {
      if (e.target === this) closeTagModal();
    });
    el('tag-form').addEventListener('submit', handleTagSubmit);
    el('tag-delete-btn').addEventListener('click', handleTagDelete);

    // Budget modal events
    el('budget-modal-close').addEventListener('click', closeBudgetModal);
    el('budget-cancel-btn').addEventListener('click', closeBudgetModal);
    el('budget-modal-backdrop').addEventListener('click', function (e) {
      if (e.target === this) closeBudgetModal();
    });
    el('budget-form').addEventListener('submit', handleBudgetSubmit);
    el('budget-delete-btn').addEventListener('click', handleBudgetDelete);

    // Keep body scroll lock in sync when resizing between mobile and widescreen.
    global.addEventListener('resize', updateBodyLock);
  }

  global.FinanceForms = {
    init: init,
    openTxDrawer: openTxDrawer,
    closeTxDrawer: closeTxDrawer,
    openAccountModal: openAccountModal,
    openTagModal: openTagModal,
    openBudgetModal: openBudgetModal,
    copyBudgetsFromPreviousMonth: copyBudgetsFromPreviousMonth,
    isAnyOpen: isAnyOpen,
    closeTopmost: closeTopmost
  };
})(window);
