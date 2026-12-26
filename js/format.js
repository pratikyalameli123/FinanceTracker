/* ==========================================================================
   FILE: js/format.js
   Integer paise <-> INR formatting, IST date/time helpers, safe escaping
   ========================================================================== */
(function (global) {
  'use strict';

  var IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30

  var inrIntFmt = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0
  });

  var inrDecFmt = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  var MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var PAYMENT_MODES = [
    { value: 'upi', label: 'UPI' },
    { value: 'cash', label: 'Cash' },
    { value: 'card', label: 'Card' }
  ];

  function paymentModeLabel(mode) {
    for (var i = 0; i < PAYMENT_MODES.length; i++) {
      if (PAYMENT_MODES[i].value === mode) return PAYMENT_MODES[i].label;
    }
    return 'UPI';
  }

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function formatPaise(paise, opts) {
    opts = opts || {};
    var n = Math.round(Number(paise) || 0);
    var isNeg = n < 0;
    var abs = Math.abs(n);
    var rupees = Math.floor(abs / 100);
    var rem = abs % 100;
    var numStr;

    if (opts.alwaysDecimals || rem !== 0) {
      numStr = inrDecFmt.format(abs / 100);
    } else {
      numStr = inrIntFmt.format(rupees);
    }

    var prefix = opts.omitSymbol ? '' : '\u20B9';
    var sign = '';
    if (isNeg) {
      sign = '\u2212';
    } else if (opts.showPlus && n > 0) {
      sign = '+';
    }
    return sign + prefix + numStr;
  }

  function parseRupeesToPaise(input, opts) {
    opts = opts || {};
    if (input === null || input === undefined) return null;
    var s = String(input).trim();
    if (!s) return null;

    s = s.replace(/\u20B9/g, '').replace(/^(?:rs\.?|inr)\s*/i, '').replace(/,/g, '').replace(/\s+/g, '');
    s = s.replace(/^\u2212/, '-');

    var neg = false;
    if (s.charAt(0) === '-') {
      if (!opts.allowNegative) return null;
      neg = true;
      s = s.slice(1);
    } else if (s.charAt(0) === '+') {
      s = s.slice(1);
    }

    if (!/^\d*(\.\d{0,2})?$/.test(s) || s === '' || s === '.') {
      return null;
    }

    var parts = s.split('.');
    var whole = parts[0] ? parseInt(parts[0], 10) : 0;
    var fracStr = parts[1] || '';
    if (fracStr.length === 1) fracStr += '0';
    var frac = fracStr ? parseInt(fracStr, 10) : 0;

    if (!Number.isFinite(whole) || !Number.isFinite(frac)) return null;
    var total = whole * 100 + frac;
    if (!Number.isSafeInteger(total)) return null;
    // Cap at ₹100 crore (100,000,000,000 paise) to catch pasted phone/UTR numbers.
    if (total > 100000000000) return null;

    if (total === 0 && !opts.allowZero) return null;
    return neg ? -total : total;
  }

  function paiseToInputString(paise) {
    var n = Math.round(Number(paise) || 0);
    if (n === 0) return '0';
    var isNeg = n < 0;
    var abs = Math.abs(n);
    var whole = Math.floor(abs / 100);
    var rem = abs % 100;
    var out = rem === 0 ? String(whole) : whole + '.' + (rem < 10 ? '0' + rem : String(rem));
    return isNeg ? '-' + out : out;
  }

  function pad2(num) {
    return num < 10 ? '0' + num : String(num);
  }

  function toIstShiftedDate(dateInput) {
    var ms = dateInput instanceof Date ? dateInput.getTime() : Date.parse(dateInput);
    if (!Number.isFinite(ms)) ms = Date.now();
    return new Date(ms + IST_OFFSET_MS);
  }

  function istNowParts() {
    var d = toIstShiftedDate(new Date());
    var year = d.getUTCFullYear();
    var monthNum = d.getUTCMonth() + 1;
    var day = d.getUTCDate();
    var hour = d.getUTCHours();
    var minute = d.getUTCMinutes();
    return {
      year: year,
      monthNum: monthNum,
      day: day,
      hour: hour,
      minute: minute,
      minuteOfDay: hour * 60 + minute,
      date: year + '-' + pad2(monthNum) + '-' + pad2(day),
      month: year + '-' + pad2(monthNum),
      time: pad2(hour) + ':' + pad2(minute)
    };
  }

  function toIstDate(iso) {
    var d = toIstShiftedDate(iso);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function toIstTime(iso) {
    var d = toIstShiftedDate(iso);
    return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
  }

  function formatTime12(val) {
    var hhmm = '';
    if (typeof val === 'string' && /^\d{2}:\d{2}$/.test(val)) {
      hhmm = val;
    } else if (val) {
      hhmm = toIstTime(val);
    } else {
      return '';
    }
    var parts = hhmm.split(':');
    var h = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    var period = h >= 12 ? 'PM' : 'AM';
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return pad2(h12) + ':' + pad2(m) + ' ' + period;
  }

  function parseDateStr(dateStr) {
    var parts = String(dateStr || '').split('-');
    if (parts.length !== 3) return null;
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    var day = parseInt(parts[2], 10);
    if (!y || !m || !day) return null;
    return new Date(Date.UTC(y, m - 1, day));
  }

  function formatFullDate(dateStr) {
    var d = parseDateStr(dateStr);
    if (!d) return String(dateStr || '');
    return WEEKDAYS[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  }

  function formatShortDayHeading(dateStr, todayStr) {
    var d = parseDateStr(dateStr);
    if (!d) return String(dateStr || '');
    var shortPart = d.getUTCDate() + ' ' + MONTHS_SHORT[d.getUTCMonth()];
    var todayObj = todayStr ? parseDateStr(todayStr) : null;
    if (todayObj) {
      if (dateStr === todayStr) return 'Today, ' + shortPart;
      var diffDays = Math.round((todayObj.getTime() - d.getTime()) / 86400000);
      if (diffDays === 1) return 'Yesterday, ' + shortPart;
      if (d.getUTCFullYear() !== todayObj.getUTCFullYear()) {
        return WEEKDAYS_SHORT[d.getUTCDay()] + ', ' + shortPart + ' ' + d.getUTCFullYear();
      }
    }
    return WEEKDAYS_SHORT[d.getUTCDay()] + ', ' + shortPart;
  }

  function istDateTimeToIso(dateStr, timeStr) {
    var safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') ? dateStr : istNowParts().date;
    var safeTime = /^\d{2}:\d{2}$/.test(timeStr || '') ? timeStr : istNowParts().time;
    var ms = Date.parse(safeDate + 'T' + safeTime + ':00+05:30');
    if (!Number.isFinite(ms)) return new Date().toISOString();
    return new Date(ms).toISOString();
  }

  function formatMonthLabel(monthStr) {
    var parts = String(monthStr || '').split('-');
    if (parts.length !== 2) return String(monthStr || '');
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    if (!y || m < 1 || m > 12) return String(monthStr || '');
    return MONTHS[m - 1] + ' ' + y;
  }

  function shiftMonth(monthStr, delta) {
    var parts = String(monthStr || '').split('-');
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10) - 1;
    var d = new Date(Date.UTC(y, m + delta, 1));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1);
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  global.FinanceFormat = {
    PAYMENT_MODES: PAYMENT_MODES,
    paymentModeLabel: paymentModeLabel,
    uuid: uuid,
    formatPaise: formatPaise,
    parseRupeesToPaise: parseRupeesToPaise,
    paiseToInputString: paiseToInputString,
    istNowParts: istNowParts,
    toIstDate: toIstDate,
    toIstTime: toIstTime,
    formatTime12: formatTime12,
    formatFullDate: formatFullDate,
    formatShortDayHeading: formatShortDayHeading,
    istDateTimeToIso: istDateTimeToIso,
    formatMonthLabel: formatMonthLabel,
    shiftMonth: shiftMonth,
    escapeHtml: escapeHtml
  };
})(window);
