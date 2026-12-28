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

  var privacyMode = false;

  function setPrivacyMode(enabled) {
    privacyMode = Boolean(enabled);
  }

  function isPrivacyMode() {
    return privacyMode;
  }

  function formatDisplay(paise, opts) {
    if (privacyMode) return '\u20B9\u2022\u2022\u2022\u2022\u2022';
    return formatPaise(paise, opts);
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

  // Safe shunting-yard arithmetic evaluator (no eval / Function) for inline math like "120+45*2".
  function evalAmountExpression(input) {
    if (input === null || input === undefined) return null;
    var s = String(input).trim();
    if (!s) return null;
    // Strip currency symbols, commas, and normalize unicode minus/times/divide.
    s = s.replace(/\u20B9/g, '')
      .replace(/^(?:rs\.?|inr)\s*/i, '')
      .replace(/,/g, '')
      .replace(/\u2212/g, '-')
      .replace(/[\u00D7xX]/g, '*')
      .replace(/\u00F7/g, '/')
      .replace(/\s+/g, '');
    if (!s) return null;
    // Fast path: plain number without operators
    if (/^[+-]?\d*(\.\d*)?$/.test(s)) {
      var plain = parseRupeesToPaise(s);
      return plain === null ? null : { paise: plain, isExpression: false };
    }
    if (!/^[\d+\-*/().]+$/.test(s)) return null;

    var tokens = [];
    var i = 0;
    while (i < s.length) {
      var ch = s[i];
      if ((ch >= '0' && ch <= '9') || ch === '.') {
        var numStr = '';
        var dotSeen = false;
        while (i < s.length && ((s[i] >= '0' && s[i] <= '9') || s[i] === '.')) {
          if (s[i] === '.') {
            if (dotSeen) return null;
            dotSeen = true;
          }
          numStr += s[i++];
        }
        if (numStr === '.') return null;
        var numVal = Number(numStr);
        if (!Number.isFinite(numVal)) return null;
        tokens.push({ t: 'num', v: numVal });
        continue;
      }
      if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
        var prev = tokens[tokens.length - 1];
        if ((ch === '+' || ch === '-') && (!prev || prev.t === 'op' || prev.t === 'lp')) {
          if (ch === '-') tokens.push({ t: 'num', v: 0 }, { t: 'op', v: '-' });
        } else {
          tokens.push({ t: 'op', v: ch });
        }
        i++;
        continue;
      }
      if (ch === '(') { tokens.push({ t: 'lp' }); i++; continue; }
      if (ch === ')') { tokens.push({ t: 'rp' }); i++; continue; }
      return null;
    }

    var prec = { '+': 1, '-': 1, '*': 2, '/': 2 };
    var out = [];
    var ops = [];
    for (var k = 0; k < tokens.length; k++) {
      var tok = tokens[k];
      if (tok.t === 'num') out.push(tok);
      else if (tok.t === 'op') {
        while (ops.length > 0 && ops[ops.length - 1].t === 'op' && prec[ops[ops.length - 1].v] >= prec[tok.v]) {
          out.push(ops.pop());
        }
        ops.push(tok);
      } else if (tok.t === 'lp') {
        ops.push(tok);
      } else if (tok.t === 'rp') {
        var found = false;
        while (ops.length > 0) {
          var top = ops.pop();
          if (top.t === 'lp') { found = true; break; }
          out.push(top);
        }
        if (!found) return null;
      }
    }
    while (ops.length > 0) {
      var rem = ops.pop();
      if (rem.t === 'lp' || rem.t === 'rp') return null;
      out.push(rem);
    }

    var stack = [];
    for (var m = 0; m < out.length; m++) {
      var node = out[m];
      if (node.t === 'num') {
        stack.push(node.v);
      } else {
        if (stack.length < 2) return null;
        var b = stack.pop();
        var a = stack.pop();
        var r;
        if (node.v === '+') r = a + b;
        else if (node.v === '-') r = a - b;
        else if (node.v === '*') r = a * b;
        else if (node.v === '/') {
          if (b === 0) return null;
          r = a / b;
        }
        if (!Number.isFinite(r)) return null;
        stack.push(r);
      }
    }
    if (stack.length !== 1) return null;
    var paise = Math.round(stack[0] * 100);
    if (!Number.isSafeInteger(paise) || paise <= 0 || paise > 100000000000) return null;
    return { paise: paise, isExpression: true };
  }

  function formatCompactAxis(paise) {
    if (privacyMode) return '\u2022\u2022';
    var rupees = Math.round(Math.abs(Number(paise) || 0) / 100);
    if (rupees === 0) return '\u20B90';
    if (rupees >= 10000000) return '\u20B9' + (rupees / 10000000).toFixed(rupees >= 100000000 ? 0 : 1).replace(/\.0$/, '') + 'Cr';
    if (rupees >= 100000) return '\u20B9' + (rupees / 100000).toFixed(rupees >= 1000000 ? 0 : 1).replace(/\.0$/, '') + 'L';
    if (rupees >= 1000) return '\u20B9' + (rupees / 1000).toFixed(rupees >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return '\u20B9' + rupees;
  }

  var TAG_DOT_COLORS = [
    '#2F6F4E', '#3B6E8C', '#8C5B32', '#6C567B',
    '#4A7C59', '#B06A42', '#526D82', '#7D6B4F',
    '#4F6D7A', '#8F5B68'
  ];

  function getTagColor(name) {
    var s = String(name || '').trim().toLowerCase();
    var h = 0;
    for (var i = 0; i < s.length; i++) {
      h = ((h << 5) - h) + s.charCodeAt(i);
      h |= 0;
    }
    return TAG_DOT_COLORS[Math.abs(h) % TAG_DOT_COLORS.length];
  }

  var ACCOUNT_KINDS = [
    { value: 'bank', label: 'Bank' },
    { value: 'upi', label: 'UPI' },
    { value: 'cash', label: 'Cash' },
    { value: 'credit', label: 'Credit Card' },
    { value: 'wallet', label: 'Wallet' },
    { value: 'other', label: 'Other' }
  ];

  function accountKindLabel(kind) {
    for (var i = 0; i < ACCOUNT_KINDS.length; i++) {
      if (ACCOUNT_KINDS[i].value === kind) return ACCOUNT_KINDS[i].label;
    }
    return 'Account';
  }

  function accountKindIcon(kind) {
    if (kind === 'cash') {
      return '<svg class="icon-14 acct-kind-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg>';
    }
    if (kind === 'credit') {
      return '<svg class="icon-14 acct-kind-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>';
    }
    if (kind === 'upi') {
      return '<svg class="icon-14 acct-kind-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/></svg>';
    }
    if (kind === 'wallet') {
      return '<svg class="icon-14 acct-kind-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 6v12a2 2 0 0 0 2 2h15"/></svg>';
    }
    // bank / other
    return '<svg class="icon-14 acct-kind-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18M4 10h16M5 10v7M9.5 10v7M14.5 10v7M19 10v7M12 3 3 8h18L12 3z"/></svg>';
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

  function addDays(dateStr, deltaDays) {
    var d = parseDateStr(dateStr);
    if (!d) return String(dateStr || '');
    d.setUTCDate(d.getUTCDate() + (Number(deltaDays) || 0));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function daysBetweenDates(fromDateStr, toDateStr) {
    var a = parseDateStr(fromDateStr);
    var b = parseDateStr(toDateStr);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function advanceRecurringDate(dateStr, frequency, anchorDay) {
    var d = parseDateStr(dateStr);
    if (!d) return String(dateStr || '');
    var y = d.getUTCFullYear();
    var m = d.getUTCMonth(); // 0-indexed
    var day = Math.max(1, Math.min(31, parseInt(anchorDay, 10) || d.getUTCDate()));

    if (frequency === 'weekly') {
      d.setUTCDate(d.getUTCDate() + 7);
      return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    }
    if (frequency === 'yearly') {
      var ny = y + 1;
      var maxYDay = new Date(Date.UTC(ny, m + 1, 0)).getUTCDate();
      return ny + '-' + pad2(m + 1) + '-' + pad2(Math.min(day, maxYDay));
    }
    // Default: monthly
    var target = new Date(Date.UTC(y, m + 1, 1));
    var ty = target.getUTCFullYear();
    var tm = target.getUTCMonth();
    var maxMDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
    return ty + '-' + pad2(tm + 1) + '-' + pad2(Math.min(day, maxMDay));
  }

  function getMonthsForYear(year) {
    var y = parseInt(year, 10) || istNowParts().year;
    var out = [];
    for (var m = 1; m <= 12; m++) {
      out.push(y + '-' + pad2(m));
    }
    return out;
  }

  function getMonthsForFiscalYear(startYear) {
    var y = parseInt(startYear, 10) || istNowParts().year;
    var out = [];
    for (var i = 0; i < 12; i++) {
      var d = new Date(Date.UTC(y, 3 + i, 1)); // April (index 3) through March next year
      out.push(d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1));
    }
    return out;
  }

  function getFiscalYearStart(monthStr) {
    var parts = String(monthStr || '').split('-');
    var y = parseInt(parts[0], 10) || istNowParts().year;
    var m = parseInt(parts[1], 10) || 1;
    return m >= 4 ? y : y - 1;
  }

  function formatShortMonth(monthStr) {
    var parts = String(monthStr || '').split('-');
    var m = parseInt(parts[1], 10);
    if (!m || m < 1 || m > 12) return String(monthStr || '');
    return MONTHS_SHORT[m - 1];
  }

  function formatShortMonthYear(monthStr) {
    var parts = String(monthStr || '').split('-');
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    if (!y || !m || m < 1 || m > 12) return String(monthStr || '');
    return MONTHS_SHORT[m - 1] + ' ' + String(y).slice(-2);
  }

  function formatFiscalYearLabel(startYear) {
    var y = parseInt(startYear, 10) || istNowParts().year;
    return 'FY ' + y + '\u2013' + String(y + 1).slice(-2);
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
    ACCOUNT_KINDS: ACCOUNT_KINDS,
    accountKindLabel: accountKindLabel,
    accountKindIcon: accountKindIcon,
    getTagColor: getTagColor,
    formatCompactAxis: formatCompactAxis,
    evalAmountExpression: evalAmountExpression,
    uuid: uuid,
    setPrivacyMode: setPrivacyMode,
    isPrivacyMode: isPrivacyMode,
    formatDisplay: formatDisplay,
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
    addDays: addDays,
    daysBetweenDates: daysBetweenDates,
    advanceRecurringDate: advanceRecurringDate,
    getMonthsForYear: getMonthsForYear,
    getMonthsForFiscalYear: getMonthsForFiscalYear,
    getFiscalYearStart: getFiscalYearStart,
    formatShortMonth: formatShortMonth,
    formatShortMonthYear: formatShortMonthYear,
    formatFiscalYearLabel: formatFiscalYearLabel,
    escapeHtml: escapeHtml
  };
})(window);
