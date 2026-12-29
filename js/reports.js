export function createReports({ F, S, L, view, el, renderTransactionRow }) {
  function syncPeriodViewUI() {
    var isYear = view.periodViewMode === 'year';
    el('month-period-switcher').hidden = isYear;
    el('year-period-switcher').hidden = !isYear;
    el('month-view-container').hidden = isYear;
    el('year-view-container').hidden = !isYear;
    var viewBtns = document.querySelectorAll('[data-period-view]');
    for (var i = 0; i < viewBtns.length; i++) {
      viewBtns[i].classList.toggle('is-active', viewBtns[i].getAttribute('data-period-view') === view.periodViewMode);
    }
    var basisBtns = document.querySelectorAll('[data-year-basis]');
    for (var j = 0; j < basisBtns.length; j++) {
      basisBtns[j].classList.toggle('is-active', basisBtns[j].getAttribute('data-year-basis') === view.yearBasis);
    }
  }

  function getFilteredMonthTransactions(summary) {
    if (!summary) return [];
    var q = String(view.monthSearchQuery || '').trim().toLowerCase();
    return summary.transactions.filter(function (tx) {
      if (view.monthTypeFilter !== 'all' && tx.type !== view.monthTypeFilter) {
        return false;
      }
      if (view.monthTagFilter !== 'all') {
        if (tx.type === 'transfer') return false;
        var main = L.getMainTag(S, tx.id);
        var txKey = main ? main.tagId : '__untagged__';
        if (txKey !== view.monthTagFilter) return false;
      }
      if (view.monthAccountFilter !== 'all') {
        if (tx.account_id !== view.monthAccountFilter && tx.to_account_id !== view.monthAccountFilter) {
          return false;
        }
      }
      if (view.monthModeFilter !== 'all') {
        if (tx.type === 'transfer') return false;
        var txMode = (tx.payment_mode === 'cash' || tx.payment_mode === 'card') ? tx.payment_mode : 'upi';
        if (txMode !== view.monthModeFilter) return false;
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
    return view.monthTagFilter !== 'all'
      || view.monthTypeFilter !== 'all'
      || view.monthAccountFilter !== 'all'
      || view.monthModeFilter !== 'all'
      || Boolean(String(view.monthSearchQuery || '').trim());
  }

  function syncModeFilterUI() {
    var modeSel = el('month-mode-filter');
    if (modeSel) modeSel.value = view.monthModeFilter;
    var typeSel = el('month-type-filter');
    if (typeSel) typeSel.value = view.monthTypeFilter;
    var modeBtns = document.querySelectorAll('#month-mode-list [data-month-mode]');
    for (var i = 0; i < modeBtns.length; i++) {
      var active = modeBtns[i].getAttribute('data-month-mode') === view.monthModeFilter;
      modeBtns[i].classList.toggle('is-active', active);
      modeBtns[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    var tagBars = document.querySelectorAll('#month-by-tag-list [data-month-tag-bar]');
    for (var j = 0; j < tagBars.length; j++) {
      var tActive = tagBars[j].getAttribute('data-month-tag-bar') === view.monthTagFilter;
      tagBars[j].classList.toggle('is-active', tActive);
      tagBars[j].setAttribute('aria-pressed', tActive ? 'true' : 'false');
    }
    var chartBtns = document.querySelectorAll('#month-chart-mode-toggle [data-chart-mode]');
    for (var c = 0; c < chartBtns.length; c++) {
      chartBtns[c].classList.toggle('is-active', chartBtns[c].getAttribute('data-chart-mode') === view.monthChartMode);
    }
  }

  function renderDailyReadout(dateStr) {
    var readout = el('month-daily-readout');
    if (!readout || !view.cachedMonthSummary) return;
    var nowParts = F.istNowParts();
    var target = dateStr
      ? view.cachedMonthSummary.dailySeries.find(function (p) { return p.date === dateStr; })
      : null;
    if (!target) {
      readout.textContent = view.monthChartMode === 'heatmap' ? 'Tap a day to inspect spend' : 'Hover or tap a bar to inspect';
      return;
    }
    readout.textContent = F.formatShortDayHeading(target.date, nowParts.date) + ' \u00B7 ' + F.formatDisplay(target.expensePaise);
  }

  function renderYearChartReadout(monthKey) {
    var readout = el('year-chart-readout');
    if (!readout || !view.cachedYearSummary) return;
    var pt = monthKey
      ? view.cachedYearSummary.months.find(function (m) { return m.month === monthKey; })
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
        if (view.monthTagFilter !== 'all') {
          var activeTagObj = view.monthTagFilter === '__untagged__' ? null : S.getById('finance_tags', view.monthTagFilter);
          filterTags.push('Tag: ' + (view.monthTagFilter === '__untagged__' ? 'Untagged' : (activeTagObj ? activeTagObj.name : 'tag')));
        }
        if (view.monthTypeFilter !== 'all') {
          filterTags.push('Type: ' + view.monthTypeFilter.charAt(0).toUpperCase() + view.monthTypeFilter.slice(1));
        }
        if (view.monthModeFilter !== 'all') {
          filterTags.push('Mode: ' + F.paymentModeLabel(view.monthModeFilter));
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
        + '<p class="title-md">No transactions in ' + F.escapeHtml(F.formatMonthLabel(view.selectedMonth)) + '</p>'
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
    var monthsList = view.yearBasis === 'fy'
      ? F.getMonthsForFiscalYear(view.selectedFyStart)
      : F.getMonthsForYear(view.selectedYear);
    var heading = view.yearBasis === 'fy'
      ? F.formatFiscalYearLabel(view.selectedFyStart)
      : String(view.selectedYear);
    el('year-heading-label').textContent = heading;

    var pSum = L.summarizePeriod(S, monthsList, F);
    view.cachedYearSummary = pSum;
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
        + (pt.month === view.selectedYearBarMonth ? ' is-selected' : '') + '"'
        + ' data-inspect-month="' + F.escapeHtml(pt.month) + '" aria-label="' + F.escapeHtml(F.formatMonthLabel(pt.month)) + '">'
        + '<span class="year-bar-pair">'
        + '<span class="year-bar is-income' + (pt.incomePaise > 0 ? '' : ' is-empty') + '" style="height:' + incH + '%"></span>'
        + '<span class="year-bar is-expense' + (pt.expensePaise > 0 ? '' : ' is-empty') + '" style="height:' + expH + '%"></span>'
        + '</span>'
        + '<span class="year-bar-label">' + F.escapeHtml(pt.shortLabel) + '</span>'
        + '</button>';
    }).join('');
    renderYearChartReadout(view.selectedYearBarMonth && pSum.months.some(function (m) { return m.month === view.selectedYearBarMonth; }) ? view.selectedYearBarMonth : '');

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
    if (view.periodViewMode === 'year') {
      renderYear();
      return;
    }

    el('month-heading-label').textContent = F.formatMonthLabel(view.selectedMonth);

    var summary = L.summarizeMonth(S, view.selectedMonth);
    view.cachedMonthSummary = summary;
    var mom = L.computeMonthOverMonthDeltas(S, view.selectedMonth, F, summary);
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
        var isActive = view.monthTagFilter === key;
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
      var elapsedDays = view.selectedMonth === nowParts.month
        ? Math.max(1, nowParts.day)
        : (view.selectedMonth < nowParts.month ? summary.daysInMonth : 1);
      var avgPaise = view.selectedMonth > nowParts.month
        ? 0
        : Math.round(summary.expensePaise / elapsedDays);
      el('month-avg-label').textContent = view.selectedMonth > nowParts.month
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
      el('month-daily-chart-wrap').hidden = view.monthChartMode !== 'bars';
      el('month-heatmap-wrap').hidden = view.monthChartMode !== 'heatmap';

      el('month-daily-chart').innerHTML = summary.dailySeries.map(function (pt) {
        var hPct = maxDaily > 0 && pt.expensePaise > 0
          ? Math.max(8, Math.round((pt.expensePaise / maxDaily) * 100))
          : 2;
        var cls = 'daily-bar'
          + (pt.expensePaise > 0 ? ' has-spend' : '')
          + (summary.peakDay && pt.date === summary.peakDay.date ? ' is-peak' : '')
          + (pt.date === nowParts.date ? ' is-today' : '')
          + (pt.date === view.selectedDailyDate ? ' is-selected' : '');
        return '<button type="button" class="' + cls + '" style="height:' + hPct + '%" data-inspect-day="' + F.escapeHtml(pt.date) + '" aria-label="Day ' + pt.day + '"></button>';
      }).join('');

      var heatCells = L.getMonthHeatmapCells(view.selectedMonth, summary.dailySeries);
      el('month-heatmap-grid').innerHTML = heatCells.map(function (cell) {
        if (cell.empty) return '<span class="heatmap-cell is-pad" aria-hidden="true"></span>';
        return '<button type="button" class="heatmap-cell lvl-' + cell.level
          + (cell.date === nowParts.date ? ' is-today' : '')
          + (cell.date === view.selectedDailyDate ? ' is-selected' : '') + '"'
          + ' data-inspect-day="' + F.escapeHtml(cell.date) + '" aria-label="Day ' + cell.day + '">'
          + '<span>' + cell.day + '</span></button>';
      }).join('');

      renderDailyReadout(view.selectedDailyDate && summary.dailySeries.some(function (p) { return p.date === view.selectedDailyDate; }) ? view.selectedDailyDate : '');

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
        var isActive = view.monthModeFilter === m.key;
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
      if (view.monthAccountFilter !== 'all' && !acctSeen[view.monthAccountFilter]) {
        view.monthAccountFilter = 'all';
      }
      acctSel.innerHTML = acctOpts;
      acctSel.value = view.monthAccountFilter;
    }

    if (view.monthTagFilter !== 'all') {
      var validTag = summary.spendingByTag.some(function (row) {
        return (row.tagId || '__untagged__') === view.monthTagFilter;
      });
      if (!validTag) view.monthTagFilter = 'all';
    }

    renderMonthList(summary);
  }

  return { renderMonth, renderYear, renderDailyReadout, renderYearChartReadout, renderMonthList, getFilteredMonthTransactions, hasActiveMonthFilters, syncModeFilterUI };
}
