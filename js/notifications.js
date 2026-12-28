/* ==========================================================================
   FILE: js/notifications.js
   Editable 5 daily IST reminders, 1st-of-month summary, and in-app banners.
   ========================================================================== */
(function (global) {
  'use strict';

  var F = global.FinanceFormat;
  var S = global.FinanceStore;
  var L = global.FinanceLedger;
  var Sync = global.FinanceSync;

  var DEFAULT_REMINDERS = [
    { slot_number: 1, time_ist: '09:00', label: 'Morning' },
    { slot_number: 2, time_ist: '13:00', label: 'Lunch' },
    { slot_number: 3, time_ist: '16:00', label: 'Afternoon' },
    { slot_number: 4, time_ist: '19:00', label: 'Evening' },
    { slot_number: 5, time_ist: '21:30', label: 'Night' }
  ];

  var DEFAULT_SUMMARY_TIME = '09:00';
  var CHECK_INTERVAL_MS = 60000;

  var timerId = null;
  var onBannerChange = function () {};
  var defaultsEnsuredFor = '';

  function getUserId() {
    var session = Sync.getSession();
    return session && session.user ? session.user.id : '';
  }

  function timeToMinutes(hhmm) {
    var m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
    if (!m) return -1;
    var h = parseInt(m[1], 10);
    var min = parseInt(m[2], 10);
    if (h < 0 || h > 23 || min < 0 || min > 59) return -1;
    return h * 60 + min;
  }

  function getSettingsRow() {
    var userId = getUserId();
    var rows = S.getRows('finance_settings');
    var fallback = null;
    for (var i = 0; i < rows.length; i++) {
      if (userId && rows[i].user_id !== userId) continue;
      if (!rows[i].deleted_at) return rows[i];
      if (!fallback) fallback = rows[i];
    }
    return fallback;
  }

  function getReminderRows() {
    var userId = getUserId();
    var bySlot = {};
    var rows = S.getRows('finance_reminders');
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (userId && r.user_id !== userId) continue;
      bySlot[r.slot_number] = r;
    }
    var out = [];
    for (var s = 1; s <= 5; s++) {
      if (bySlot[s] && !bySlot[s].deleted_at) {
        out.push(bySlot[s]);
      } else {
        var def = DEFAULT_REMINDERS[s - 1];
        out.push({
          id: null,
          user_id: userId,
          slot_number: s,
          time_ist: def.time_ist,
          enabled: true,
          label: def.label,
          virtual: true
        });
      }
    }
    return out;
  }

  function findExistingReminderBySlot(slotNumber) {
    var userId = getUserId();
    var rows = S.getRows('finance_reminders');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slot_number === slotNumber && (!userId || rows[i].user_id === userId)) {
        return rows[i];
      }
    }
    return null;
  }

  // Seed default settings + 5 daily reminders ONLY after initial sync completes
  // so a fresh device doesn't overwrite already-saved server preferences.
  function ensureDefaults() {
    var userId = getUserId();
    if (!userId || defaultsEnsuredFor === userId) return Promise.resolve();
    var nowIso = new Date().toISOString();
    var entries = [];

    var existingSettings = getSettingsRow();
    if (!existingSettings || existingSettings.deleted_at) {
      entries.push({
        table: 'finance_settings',
        record: {
          id: existingSettings ? existingSettings.id : F.uuid(),
          user_id: userId,
          reminders_enabled: true,
          monthly_summary_enabled: true,
          monthly_summary_time: DEFAULT_SUMMARY_TIME,
          timezone: 'Asia/Kolkata',
          last_dismissed_summary_month: existingSettings ? existingSettings.last_dismissed_summary_month : null,
          created_at: existingSettings ? existingSettings.created_at : nowIso,
          updated_at: nowIso,
          deleted_at: null
        }
      });
    }

    for (var s = 1; s <= 5; s++) {
      var prev = findExistingReminderBySlot(s);
      if (!prev || prev.deleted_at) {
        var def = DEFAULT_REMINDERS[s - 1];
        entries.push({
          table: 'finance_reminders',
          record: {
            id: prev ? prev.id : F.uuid(),
            user_id: userId,
            slot_number: s,
            time_ist: def.time_ist,
            enabled: true,
            label: def.label,
            created_at: prev ? prev.created_at : nowIso,
            updated_at: nowIso,
            deleted_at: null
          }
        });
      }
    }

    defaultsEnsuredFor = userId;
    if (entries.length === 0) return Promise.resolve();
    return S.putManyLocalAndQueue(entries).then(function () {
      Sync.schedulePush(800);
    });
  }

  function updateSettings(patch) {
    var userId = getUserId();
    if (!userId) return Promise.resolve();
    var nowIso = new Date().toISOString();
    var cur = getSettingsRow();
    var record = {
      id: cur ? cur.id : F.uuid(),
      user_id: userId,
      reminders_enabled: cur ? Boolean(cur.reminders_enabled) : true,
      monthly_summary_enabled: cur ? Boolean(cur.monthly_summary_enabled) : true,
      monthly_summary_time: (cur && cur.monthly_summary_time) ? cur.monthly_summary_time : DEFAULT_SUMMARY_TIME,
      timezone: 'Asia/Kolkata',
      last_dismissed_summary_month: cur ? (cur.last_dismissed_summary_month || null) : null,
      created_at: cur ? cur.created_at : nowIso,
      updated_at: nowIso,
      deleted_at: null
    };
    Object.assign(record, patch || {});
    return S.putLocalAndQueue('finance_settings', record).then(function () {
      Sync.schedulePush(500);
      notifyBannerChange();
    });
  }

  function updateReminderSlot(slotNumber, patch) {
    var userId = getUserId();
    if (!userId) return Promise.resolve();
    var nowIso = new Date().toISOString();
    var def = DEFAULT_REMINDERS[slotNumber - 1];
    var cur = findExistingReminderBySlot(slotNumber);
    var record = {
      id: cur ? cur.id : F.uuid(),
      user_id: userId,
      slot_number: slotNumber,
      time_ist: (cur && cur.time_ist) ? cur.time_ist : def.time_ist,
      enabled: cur ? Boolean(cur.enabled) : true,
      label: (cur && cur.label !== undefined) ? cur.label : def.label,
      created_at: cur ? cur.created_at : nowIso,
      updated_at: nowIso,
      deleted_at: null
    };
    Object.assign(record, patch || {});
    return S.putLocalAndQueue('finance_reminders', record).then(function () {
      Sync.schedulePush(500);
      notifyBannerChange();
    });
  }

  /* ------------------------------------------------------------------------
     In-App Reminder & Monthly Summary Banners
     ------------------------------------------------------------------------ */

  function dismissedKey() {
    return 'finance.dismissedSlots:' + getUserId();
  }

  function getDismissedSlots(dateStr) {
    try {
      var raw = localStorage.getItem(dismissedKey());
      var parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || parsed.date !== dateStr || !Array.isArray(parsed.slots)) return [];
      return parsed.slots;
    } catch (e) {
      return [];
    }
  }

  function dismissReminderSlot(dateStr, slotNumber) {
    var list = getDismissedSlots(dateStr);
    if (list.indexOf(slotNumber) === -1) list.push(slotNumber);
    try {
      localStorage.setItem(dismissedKey(), JSON.stringify({ date: dateStr, slots: list }));
    } catch (e) {}
    notifyBannerChange();
  }

  function dismissMonthlySummary(monthStr) {
    return updateSettings({ last_dismissed_summary_month: monthStr });
  }

  function getActiveBanner() {
    var userId = getUserId();
    if (!userId) return null;

    var now = F.istNowParts();
    var settings = getSettingsRow();
    var summaryEnabled = settings ? settings.monthly_summary_enabled !== false : true;
    var summaryTime = (settings && settings.monthly_summary_time) || DEFAULT_SUMMARY_TIME;
    var summaryMin = timeToMinutes(summaryTime);

    // 1. Monthly summary banner on the 1st of the month (IST)
    if (summaryEnabled && now.day === 1 && now.minuteOfDay >= summaryMin) {
      var prevMonth = F.shiftMonth(now.month, -1);
      var dismissedMonth = settings ? settings.last_dismissed_summary_month : null;
      if (dismissedMonth !== prevMonth) {
        var mSum = L.summarizeMonth(S, prevMonth);
        var rolloverCfg = S.getMeta('budget_rollover:' + userId, null);
        var bSum = L.summarizeBudgets(S, prevMonth, rolloverCfg);
        var parts = [
          'Spent ' + F.formatDisplay(mSum.expensePaise),
          'Income ' + F.formatDisplay(mSum.incomePaise),
          'Net ' + F.formatDisplay(mSum.netPaise, { showPlus: true })
        ];
        if (mSum.topCategory) {
          parts.push('Top: ' + mSum.topCategory.name);
        }
        if (bSum.overCount > 0) {
          parts.push(bSum.overCount + ' over budget');
        }
        return {
          kind: 'monthly_summary',
          month: prevMonth,
          title: F.formatMonthLabel(prevMonth) + ' summary',
          body: parts.join(' \u00B7 ')
        };
      }
    }

    // 2. Daily reminder banner (fires even if user already logged today)
    var remindersEnabled = settings ? settings.reminders_enabled !== false : true;
    if (!remindersEnabled) return null;

    var slots = getReminderRows();
    var dismissed = getDismissedSlots(now.date);
    var dueSlot = null;

    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      if (!s.enabled) continue;
      var slotMin = timeToMinutes(s.time_ist);
      if (slotMin < 0 || slotMin > now.minuteOfDay) continue;
      if (dismissed.indexOf(s.slot_number) !== -1) continue;
      if (!dueSlot || slotMin >= timeToMinutes(dueSlot.time_ist)) {
        dueSlot = s;
      }
    }

    if (!dueSlot) return null;
    var label = dueSlot.label ? dueSlot.label + ' check-in' : 'Daily check-in';
    return {
      kind: 'daily_reminder',
      date: now.date,
      slotNumber: dueSlot.slot_number,
      title: label + ' (' + F.formatTime12(dueSlot.time_ist) + ' IST)',
      body: 'Log any recent expenses, income, or transfers to keep balances accurate.'
    };
  }

  function notifyBannerChange() {
    onBannerChange(getActiveBanner());
  }

  function start(opts) {
    opts = opts || {};
    if (typeof opts.onBannerChange === 'function') {
      onBannerChange = opts.onBannerChange;
    }
    if (timerId) clearInterval(timerId);
    timerId = setInterval(function () {
      if (document.visibilityState === 'visible') {
        notifyBannerChange();
      }
    }, CHECK_INTERVAL_MS);
    notifyBannerChange();
  }

  function reset() {
    defaultsEnsuredFor = '';
    notifyBannerChange();
  }

  global.FinanceNotifications = {
    DEFAULT_REMINDERS: DEFAULT_REMINDERS,
    start: start,
    reset: reset,
    ensureDefaults: ensureDefaults,
    getSettingsRow: getSettingsRow,
    getReminderRows: getReminderRows,
    updateSettings: updateSettings,
    updateReminderSlot: updateReminderSlot,
    getActiveBanner: getActiveBanner,
    dismissReminderSlot: dismissReminderSlot,
    dismissMonthlySummary: dismissMonthlySummary,
    notifyBannerChange: notifyBannerChange
  };
})(window);
