const F = window.FinanceFormat;
export const kinds = ['goal', 'owed', 'owe', 'card', 'loan', 'template', 'asset', 'liability'];
export function restorePlans(rows, accounts, tags) {
  const ids = new Set();
  const price = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 100000000000;
  const day = (n) => Number.isInteger(n) && n >= 1 && n <= 31;
  const date = (value) =>
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    new Date(value).toISOString().slice(0, 10) === value;
  const map = (dict, id) => (Object.hasOwn(dict, id) ? dict[id] : id);
  function requireValid(condition) {
    if (!condition) throw Error('Invalid planner item');
  }
  return rows.map((item) => {
    const { id, kind, name, amount, paid, monthly, remaining, account, tag, mode, type, cycle } = item;
    requireValid(typeof id === 'string' && /^[\w-]{1,80}$/.test(id) && !ids.has(id));
    ids.add(id);
    if (kind === 'snapshot') {
      requireValid(Number.isSafeInteger(item.net) && date(item.date));
      return { id, kind, name: item.date, date: item.date, net: item.net };
    }
    requireValid(kinds.includes(kind) && typeof name === 'string' && name.trim() && name.length <= 200);
    requireValid(price(amount) && amount > 0 && price(paid) && paid <= amount);
    if (item.date) requireValid(date(item.date));
    if (kind === 'loan') {
      requireValid(date(item.date) && day(item.day) && price(monthly) && monthly > 0);
      requireValid(
        Number.isInteger(remaining) &&
          remaining >= 0 &&
          remaining <= 600 &&
          (remaining === 0) === (paid === amount)
      );
    }
    if (kind === 'goal') requireValid(price(monthly));
    if (kind === 'card') requireValid(day(item.day) && day(cycle));
    if (kind === 'template' || kind === 'card') requireValid(typeof account === 'string' && account);
    if (kind === 'template') {
      requireValid(
        ['upi', 'cash', 'card'].includes(mode) &&
          ['expense', 'income'].includes(type) &&
          typeof tag === 'string'
      );
    }
    return {
      id,
      kind,
      name,
      amount,
      paid,
      monthly,
      remaining,
      date: item.date || '',
      day: item.day,
      cycle,
      mode,
      type,
      emergency: item.emergency === true,
      account: map(accounts, account),
      tag: map(tags, tag)
    };
  });
}

export function split(total, names) {
  const base = Math.floor(total / (names.length + 1));
  if (!base) throw Error('Amount too small to split.');
  // The person who paid keeps any indivisible paise in their share.
  return names.map((name) => ({ kind: 'owed', id: F.uuid(), name, amount: base, paid: 0 }));
}

export function smart(text, accounts, tags, history, getTag) {
  let words = text.trim().split(/\s+/);
  const i = words.findIndex((w) => /^₹?\d[\d,]*(\.\d{1,2})?$/.test(w));
  const amountPaise = i < 0 ? null : F.parseRupeesToPaise(words.splice(i, 1)[0]);
  if (!amountPaise) throw Error('Include a positive amount, for example Coffee 120 cash.');
  const type = /^(income|received|\+)$/i.test(words[0]) ? 'income' : 'expense';
  if (type === 'income') words.shift();
  let mode, account, tag;
  const description = words
    .filter((w) => {
      if (/^(upi|cash|card)$/i.test(w)) {
        mode = w.toLowerCase();
        return false;
      }
      if (w.startsWith('@') || w.startsWith('#')) {
        const isTag = w[0] === '#';
        const row = (isTag ? tags : accounts).find(
          (x) => x.name.toLowerCase() === w.slice(1).replaceAll('_', ' ').toLowerCase()
        );
        if (!row) throw Error('Unknown ' + (isTag ? 'tag' : 'account') + ' ' + w);
        if (isTag) tag = row.id;
        else account = row.id;
        return false;
      }
      return true;
    })
    .join(' ');
  if (!description || description.length > 200) throw Error('Include a short description.');
  const match = history
    .filter((t) => t.type === type && t.description?.toLowerCase() === description.toLowerCase())
    .sort(window.FinanceLedger.sortTransactionsDesc)[0];
  const kind = mode === 'card' ? 'credit' : mode;
  const fallback = accounts.find((a) => a.kind === kind);
  const previous = accounts.find((a) => a.id === match?.account_id);
  account ||= (fallback || previous || accounts[0])?.id;
  tag ||=
    tags.find((t) => t.name.toLowerCase() === description.toLowerCase())?.id ||
    (match && getTag(match.id)?.tagId);
  return {
    type,
    description,
    amountPaise,
    paymentMode: mode || match?.payment_mode || 'upi',
    accountId: account,
    tagIds: tag ? [tag] : []
  };
}

export const endMonth = (month) => F.addDays(F.shiftMonth(month, 1) + '-01', -1);
export const dueDate = (month, day) =>
  month + '-' + String(Math.min(day, Number(endMonth(month).slice(-2)))).padStart(2, '0');
export function payments(plans, bills, balances, until, today) {
  const rows = [];
  function add(name, date, amount, type) {
    if (amount > 0 && date && date <= until) rows.push({ name, date, amount, type });
  }
  for (const bill of bills) {
    if (bill.active === false) continue;
    let date = bill.next_due_on;
    for (let i = 0; date && date <= until && i < 1000; i++) {
      add(bill.title, date, Number(bill.amount_paise), bill.type === 'income' ? 'income' : 'bill');
      const next = F.advanceRecurringDate(date, bill.frequency, bill.due_day);
      if (next <= date) break;
      date = next;
    }
  }
  for (const r of plans) {
    if (r.kind === 'loan') {
      for (let i = 0; i < r.remaining; i++) {
        const date = dueDate(F.shiftMonth(r.date.slice(0, 7), i), r.day);
        if (date > until) break;
        add(r.name, date, r.monthly, 'EMI');
      }
    }
    if (r.kind === 'owe') add(r.name, r.date, r.amount - r.paid, 'repayment');
    if (r.kind === 'owed') add(r.name, r.date, r.amount - r.paid, 'income');
    if (r.kind === 'card') {
      let month = today.slice(0, 7);
      if (dueDate(month, r.day) < today) month = F.shiftMonth(month, 1);
      add(r.name, dueDate(month, r.day), -(balances.get(r.account) || 0), 'card estimate');
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

export function range(rows, from, to, mainTag) {
  let income = 0,
    spent = 0,
    count = 0;
  const categories = new Map();
  for (const tx of rows) {
    if (tx.occurred_on < from || tx.occurred_on > to || tx.type === 'transfer') continue;
    count++;
    if (tx.type === 'income') income += Number(tx.amount_paise);
    else {
      const name = mainTag(tx.id)?.name || 'Untagged';
      spent += Number(tx.amount_paise);
      categories.set(name, (categories.get(name) || 0) + Number(tx.amount_paise));
    }
  }
  return {
    income,
    spent,
    count,
    net: income - spent,
    categories: [...categories].sort((a, b) => b[1] - a[1])
  };
}

export function makeReport(S, L, plans, bills, from, to) {
  const history = L.getActiveTransactions(S);
  const mainTag = (id) => L.getMainTag(S, id);
  const fmt = (n) => F.formatDisplay(n);
  const due = (until) => payments(plans, bills, L.computeAllAccountBalances(S), until, F.istNowParts().date);
  const data = range(history, from, to, mainTag),
    days = F.daysBetweenDates(from, to) + 1;
  const before = range(history, F.addDays(from, -days), F.addDays(from, -1), mainTag);
  const next = due(F.addDays(to, 30)).filter((r) => r.date > to && r.type !== 'income');
  return {
    count: data.count,
    from,
    to,
    lines: [
      ['Income', fmt(data.income)],
      ['Expenses', fmt(data.spent)],
      ['Net savings', fmt(data.net)],
      ['Previous ' + days + ' days · expenses', fmt(before.spent)],
      ['Change in spending', fmt(data.spent - before.spent)],
      ['Spending by main tag', data.categories.length ? '' : 'None'],
      ...data.categories.map(([name, value]) => [name, fmt(value)]),
      ['Open payments in the next 30 days', next.length ? '' : 'None'],
      ...next.map((r) => [r.date + ' · ' + r.name, fmt(r.amount)])
    ]
  };
}
