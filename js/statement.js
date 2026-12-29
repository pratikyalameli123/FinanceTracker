const F = window.FinanceFormat;
function csv(text) {
  const rows = [];
  let row = [],
    field = '',
    quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
      row.push(field.trim());
      field = '';
      if (c !== ',') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted) throw Error('Unclosed quotation mark in CSV.');
  return rows;
}
export function parseStatement(text, history, account, mainTag) {
  const [header, ...rows] = csv(text.replace(/^\uFEFF/, ''));
  if (!header || !rows.length || rows.length > 2000)
    throw Error('Choose a CSV with a header and 1–2,000 transactions.');
  const names = header.map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
  const col = (...options) => names.findIndex((h) => options.includes(h));
  const date = col('date', 'transactiondate', 'txndate', 'occurredon'),
    desc = col('description', 'particulars', 'narration', 'details', 'remarks');
  const debit = col('debit', 'withdrawal', 'withdrawalamt', 'debitamount', 'debitinr'),
    credit = col('credit', 'deposit', 'depositamt', 'creditamount', 'creditinr');
  const amount = col('amount', 'amountinr'),
    type = col('type', 'drcr', 'transactiontype', 'creditdebit');
  if (date < 0 || desc < 0 || (amount < 0 && debit < 0 && credit < 0))
    throw Error('Expected Date, Description and either Debit/Credit or Amount columns.');
  const signature = (t) => [t.occurred_on, t.type, t.amount_paise].join('|');
  const seen = new Set(history.filter((t) => t.account_id === account).map(signature));
  const known = new Map();
  for (const tx of history.slice().sort(window.FinanceLedger.sortTransactionsDesc)) {
    const key = tx.description?.trim().toLowerCase();
    if (key && !known.has(key)) known.set(key, mainTag(tx.id)?.tagId);
  }
  function money(s) {
    if (!s || s === '-') return 0;
    if (!/^(?:₹|INR\s*)?[+-]?(?:\d+|\d{1,3}(?:,\d{2,3})*,\d{3})(?:\.\d{1,2})?$/i.test(s)) throw Error();
    const value = F.parseRupeesToPaise(s, { allowNegative: true, allowZero: true });
    if (value === null) throw Error();
    return value;
  }
  return rows.map((cells, i) => {
    try {
      if (cells.length !== header.length || !cells[desc] || cells[desc].length > 200) throw Error();
      const d = cells[date].replaceAll('/', '-');
      const day = d.replace(/^(\d\d)-(\d\d)-(\d{4})$/, '$3-$2-$1');
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || new Date(day).toISOString().slice(0, 10) !== day) throw Error();
      let value;
      if (debit >= 0 || credit >= 0) {
        const a = money(cells[debit]),
          b = money(cells[credit]);
        if (a < 0 || b < 0 || Boolean(a) === Boolean(b)) throw Error();
        value = b - a;
      } else {
        value = money(cells[amount]);
        if (type >= 0 && cells[type]) {
          if (/^(debit|dr|expense|withdrawal)$/i.test(cells[type])) value = -Math.abs(value);
          else if (!/^(cr|credit|income|deposit)$/i.test(cells[type]) || value < 0) throw Error();
        }
      }
      if (!value) throw Error();
      const tx = {
        account_id: account,
        occurred_on: day,
        occurred_at: F.istDateTimeToIso(day, '12:00'),
        type: value < 0 ? 'expense' : 'income',
        description: cells[desc],
        amount_paise: Math.abs(value)
      };
      const key = signature(tx),
        duplicate = seen.has(key);
      seen.add(key);
      return { tx, duplicate, tag: known.get(cells[desc].toLowerCase()) };
    } catch {
      return { error: 'Row ' + (i + 2) + ' skipped. Check date, amount, columns and description.' };
    }
  });
}
export function entriesFor(rows, uid) {
  const entries = [],
    now = new Date().toISOString();
  const make = () => ({ id: F.uuid(), user_id: uid, created_at: now, updated_at: now, deleted_at: null });
  for (const row of rows) {
    const record = { ...make(), ...row.tx, payment_mode: row.mode, to_account_id: null };
    entries.push({ table: 'finance_transactions', record });
    if (row.tag)
      entries.push({
        table: 'finance_transaction_tags',
        record: {
          ...make(),
          transaction_id: record.id,
          tag_id: row.tag,
          position: 0
        }
      });
  }
  return entries;
}
