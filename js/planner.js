import { makeReport, smart, split, payments, range, endMonth, dueDate } from './planning.js';

const pages = {
  overview: 'Overview',
  goals: 'Goals',
  shared: 'Split & track',
  debts: 'Cards & loans',
  calendar: 'Calendar',
  worth: 'Net worth',
  reports: 'Reports',
  templates: 'Templates',
  bank: 'Bank CSV',
  tools: 'Backups & PIN'
};

export function open(ctx, tab, entry) {
  const { F, S, L, Sync, Forms, uid, key, getRecurringBills, getBudgetRollover, showToast, backupNotice } =
    ctx;
  const dialog = document.getElementById('planner');
  const esc = F.escapeHtml,
    fmt = (n) => F.formatDisplay(n),
    now = F.istNowParts(),
    today = now.date,
    month = now.month;
  const accounts = () => L.getActiveAccounts(S),
    tags = () => L.getActiveTags(S);
  const txs = () => L.getActiveTransactions(S),
    mainTag = (id) => L.getMainTag(S, id);
  const plans = () => S.getMeta(key, []),
    items = (kind) => plans().filter((x) => x.kind === kind);
  const sum = (rows, get) => rows.reduce((a, x) => a + get(x), 0);
  const button = (label, action, id = '', primary = false) =>
    `<button type="button" class="btn-${primary ? 'primary' : 'outline'} btn-sm" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
  const panel = (title, content) => `<section class="pw-panel"><h3>${esc(title)}</h3>${content}</section>`;
  const line = (label, value) =>
    `<div class="pw-row pw-line"><span>${esc(label)}</span><b class="tabular-nums">${esc(value)}</b></div>`;
  const stat = (label, value) =>
    `<div class="pw-stat">${esc(label)}<b class="tabular-nums">${esc(value)}</b></div>`;
  const grid = (body) => `<div class="pw-grid">${body}</div>`;
  const actions = (body) => `<div class="pw-actions">${body}</div>`;
  const note = (t) => `<p>${esc(t)}</p>`;
  const field = (label, name, type = 'text', value = '', attrs = 'required') =>
    `<label>${esc(label)}<input class="input" name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
  const money = (label, name, value = '', optional = false) =>
    field(
      label + ' (₹)',
      name,
      'text',
      value,
      (optional ? '' : 'required ') + 'inputmode="decimal" maxlength="16"'
    );
  const select = (label, name, choices, value = '', required = true) =>
    `<label>${esc(label)}<select class="input" name="${name}" ${required ? 'required' : ''}>${choices.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(value) ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
  const form = (type, body, submit = 'Save') =>
    `<form data-form="${type}" class="pw-stack">${body}<div><button class="btn-primary btn-sm">${esc(submit)}</button></div></form>`;
  const progress = (amount, total) =>
    `<progress value="${Math.min(amount, total)}" max="${total}" aria-label="Progress"></progress>`;
  const nameField = (label) => field(label, 'name', 'text', '', 'required maxlength="100"');
  const dayField = (label, name, max = 31) =>
    field(label, name, 'number', '', `required min="1" max="${max}"`);
  const accountOptions = () => accounts().map((a) => [a.id, a.name]);
  const tagOptions = () => [['', 'No tag'], ...tags().map((t) => [t.id, t.name])];
  const modes = [
    ['upi', 'UPI'],
    ['cash', 'Cash'],
    ['card', 'Card']
  ];
  const remove = (r) => button('Remove', 'remove', r.id);
  const due = (until) => payments(plans(), getRecurringBills(), L.computeAllAccountBalances(S), until, today);
  const local = note(
    'Plans stay on this device and are included in JSON backups. Tracking a payment here does not post a transaction. Record money movements in your accounts separately.'
  );
  let selected = month,
    from = month + '-01',
    to = today,
    statement = [],
    sourceRevision,
    report,
    active = true;
  if (tab === 'monthly') {
    tab = 'reports';
    from = F.shiftMonth(month, -1) + '-01';
    to = F.addDays(month + '-01', -1);
  }
  const valid = () => active && Sync.getSession()?.user.id === uid;
  function review(opts) {
    dialog.close();
    Forms.openTxDrawer(opts);
    document.getElementById('quick-entry').reset();
  }
  function parseQuick(text) {
    return smart(text, accounts(), tags(), txs(), mainTag);
  }
  if (entry) {
    try {
      review(parseQuick(entry));
      return;
    } catch (err) {
      showToast(err.message);
      return;
    }
  }
  function overview() {
    const current = range(txs(), month + '-01', today, mainTag);
    const last = F.shiftMonth(month, -1);
    const prev = range(txs(), last + '-01', dueDate(last, now.day), mainTag);
    const commitments = sum(
      due(endMonth(month)).filter((x) => !['income', 'card estimate'].includes(x.type)),
      (x) => x.amount
    );
    const savings = sum(items('goal'), (x) => Math.min(x.monthly, x.amount - x.paid));
    const available = current.net - commitments - savings;
    const days = F.daysBetweenDates(today, endMonth(month)) + 1;
    const budget = L.summarizeBudgets(S, month, getBudgetRollover());
    const avg = L.get30DayDailyAverage(S, today, F);
    const reserve = sum(
      items('goal').filter((x) => x.emergency),
      (x) => x.paid
    );
    const observations = [];
    const old = new Map(prev.categories);
    for (const [name, value] of current.categories) {
      const prior = old.get(name) || 0;
      if (value > prior)
        observations.push(
          name + ' spending is up ' + fmt(value - prior) + ' compared with the same part of last month.'
        );
    }
    const peak = txs()
      .filter((t) => t.type === 'expense' && t.occurred_on >= month + '-01' && t.occurred_on <= today)
      .sort((a, b) => b.amount_paise - a.amount_paise)[0];
    if (peak && avg && peak.amount_paise > 3 * avg)
      observations.unshift(
        (peak.description || 'Largest expense') + ' was more than three times your 30-day daily average.'
      );
    for (const b of budget.items) {
      const projected = Math.round((b.spentPaise * (now.day + days - 1)) / now.day);
      if (projected > b.limitPaise)
        observations.unshift(
          b.tagName + ' is on pace to exceed its budget by ' + fmt(projected - b.limitPaise) + '.'
        );
    }
    const bills = getRecurringBills().filter((b) => b.active !== false && b.type !== 'income');
    const history = bills.length ? txs().sort(L.sortTransactionsDesc) : [];
    for (const bill of bills) {
      const recent = history
        .filter((t) => t.type === 'expense' && t.description?.toLowerCase() === bill.title.toLowerCase())
        .slice(0, 2);
      if (recent.length === 2 && +recent[0].amount_paise > +recent[1].amount_paise)
        observations.unshift(
          bill.title +
            ' increased by ' +
            fmt(recent[0].amount_paise - recent[1].amount_paise) +
            ' between the last two matching entries.'
        );
    }
    return (
      panel(
        F.formatMonthLabel(month) + ' · through today',
        grid(
          stat('Remaining after plans', fmt(available)) +
            stat('Per remaining day', fmt(Math.max(0, Math.floor(available / days))))
        ) +
          line('Income received', fmt(current.income)) +
          line('Spending', fmt(current.spent)) +
          line('Open payments through month end', fmt(commitments)) +
          line('Monthly savings targets', fmt(savings)) +
          note(
            'Income less spending, open payments and savings targets, divided across remaining days including today. Card payment estimates are excluded to avoid counting purchases twice.'
          ) +
          actions(button('Review payments', 'tab', 'calendar') + button('Set a goal', 'tab', 'goals'))
      ) +
      panel(
        'Financial health',
        line(
          'Savings rate · net income ÷ income',
          current.income ? Math.round((100 * current.net) / current.income) + '%' : 'No income'
        ) +
          line(
            'Budgets within limit',
            budget.items.length
              ? budget.items.length - budget.overCount + ' of ' + budget.items.length
              : 'None set'
          ) +
          line(
            'Emergency savings ÷ 30-day spending',
            avg ? (reserve / (30 * avg)).toFixed(1) + ' months' : 'No spending'
          ) +
          line(
            'Scheduled monthly EMIs',
            fmt(
              sum(
                items('loan').filter((x) => x.remaining),
                (x) => x.monthly
              )
            )
          )
      ) +
      panel(
        'Spending insights',
        observations.slice(0, 6).map(note).join('') || note('No increases detected for this period.')
      )
    );
  }

  function goals() {
    return (
      panel(
        'New savings goal',
        form(
          'goal',
          grid(
            nameField('Goal') +
              money('Target', 'amount') +
              money('Already saved', 'paid', '', true) +
              money('Monthly target', 'monthly', '', true) +
              field('Target date', 'date', 'date', '', '') +
              select('Purpose', 'purpose', [
                ['standard', 'Personal goal'],
                ['reserve', 'Emergency fund']
              ])
          ),
          'Create goal'
        ) + local
      ) +
      items('goal')
        .map((r) =>
          panel(
            r.name,
            line(r.date ? 'Target ' + r.date : 'Progress', fmt(r.paid) + ' / ' + fmt(r.amount)) +
              progress(r.paid, r.amount) +
              line('Monthly target', fmt(r.monthly)) +
              adjust(r, 'Update saved total') +
              remove(r)
          )
        )
        .join('')
    );
  }
  function adjust(r, label) {
    return form(
      'update',
      field('', 'id', 'hidden', r.id, '') +
        grid(money(label, 'paid', F.paiseToInputString(r.paid))) +
        (r.kind === 'loan'
          ? grid(
              field('Remaining payments', 'remaining', 'number', r.remaining, 'required min="0" max="600"') +
                field('Next due', 'date', 'date', r.date)
            )
          : ''),
      'Update'
    );
  }
  function shared() {
    const rows = plans().filter((x) => ['owe', 'owed'].includes(x.kind));
    return (
      panel(
        'Personal balances',
        grid(
          stat('To collect', fmt(sum(items('owed'), (x) => x.amount - x.paid))) +
            stat('To repay', fmt(sum(items('owe'), (x) => x.amount - x.paid)))
        ) + local
      ) +
      panel(
        'Split a bill you paid',
        form(
          'split',
          grid(
            nameField('Bill name') +
              money('Total bill', 'amount') +
              field(
                'Others, separated by commas',
                'names',
                'text',
                '',
                'required maxlength="250" placeholder="Asha, Dev"'
              ) +
              field('Due date', 'date', 'date', '', '')
          ) + note('Split equally with you. Any leftover paise stay in your share.'),
          'Review split'
        )
      ) +
      panel(
        'Track a loan between people',
        form(
          'person',
          grid(
            select('Direction', 'kind', [
              ['owed', 'I lent money'],
              ['owe', 'I borrowed money']
            ]) +
              nameField('Person or note') +
              money('Amount', 'amount') +
              field('Due date', 'date', 'date', '', '')
          ),
          'Add balance'
        )
      ) +
      rows
        .map((r) =>
          panel(
            r.name,
            line(r.kind === 'owed' ? 'They owe you' : 'You owe', fmt(r.amount - r.paid)) +
              note((r.date ? 'Due ' + r.date + ' · ' : '') + 'Original ' + fmt(r.amount)) +
              adjust(r, 'Total repaid') +
              remove(r)
          )
        )
        .join('')
    );
  }

  function debts() {
    const balances = L.computeAllAccountBalances(S);
    const cards = accounts().filter(
      (a) => a.kind === 'credit' && !items('card').some((r) => r.account === a.id)
    );
    return (
      panel(
        'Credit cards',
        local +
          (cards.length
            ? form(
                'card',
                grid(
                  select(
                    'Credit account',
                    'account',
                    cards.map((a) => [a.id, a.name])
                  ) +
                    money('Limit', 'amount') +
                    dayField('Statement day', 'cycle') +
                    dayField('Payment day', 'day')
                ),
                'Track card'
              )
            : note('Add a Credit Card account in Settings to link another card.'))
      ) +
      items('card')
        .map((r) => {
          const used = Math.max(0, -balances.get(r.account));
          if (!balances.has(r.account)) return panel(r.name, note('Account unavailable') + remove(r));
          const next = (d) => dueDate(dueDate(month, d) < today ? F.shiftMonth(month, 1) : month, d);
          return panel(
            r.name,
            grid(stat('Outstanding', fmt(used)) + stat('Available limit', fmt(r.amount - used))) +
              line('Next statement', next(r.cycle)) +
              line('Next payment date', next(r.day)) +
              note(
                'Estimated from the negative account balance. Check your card statement for the actual bill.'
              ) +
              remove(r)
          );
        })
        .join('') +
      panel(
        'Track a loan',
        form(
          'loan',
          grid(
            nameField('Loan name') +
              money('Outstanding principal', 'amount') +
              money('Monthly EMI', 'monthly') +
              dayField('Remaining EMIs', 'remaining', 600) +
              field('Next due', 'date', 'date', today)
          ),
          'Add loan'
        )
      ) +
      items('loan')
        .map((r) =>
          panel(
            r.name,
            line('Principal outstanding', fmt(r.amount - r.paid)) +
              line('Remaining payments', r.remaining + ' × ' + fmt(r.monthly)) +
              line('Scheduled total', fmt(r.remaining * r.monthly)) +
              (r.remaining
                ? line('Next EMI', r.date) + button('Record EMI', 'emi', r.id)
                : note('Schedule complete')) +
              adjust(r, 'Principal repaid since adding loan') +
              remove(r)
          )
        )
        .join('')
    );
  }

  function calendar() {
    const events = due(endMonth(selected));
    const rows = events.filter((x) => x.date.startsWith(selected));
    const late = selected === month ? events.filter((x) => x.date < month + '-01') : [];
    let cells = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<b>${d}</b>`).join('');
    cells += '<span></span>'.repeat(new Date(selected + '-01T00:00:00Z').getUTCDay());
    for (let i = 1; i <= Number(endMonth(selected).slice(-2)); i++) {
      const date = dueDate(selected, i),
        has = rows.some((x) => x.date === date);
      cells += `<button type="button" data-action="day" data-id="${date}" class="${has ? 'has-event' : ''} ${date === today ? 'today' : ''}" ${has ? '' : 'disabled'}>${i}</button>`;
    }
    const list = (rows) =>
      rows
        .map(
          (r) =>
            `<div data-date="${esc(r.date)}">${line(r.date + ' · ' + r.name, fmt(r.amount))}<small>${esc(r.type)}</small></div>`
        )
        .join('');
    return (
      panel(
        'Payment calendar',
        `<div class="pw-row">${button('Previous', 'prev')}<b>${esc(F.formatMonthLabel(selected))}</b>${button('Next', 'next')}</div>
      <div class="pw-calendar">${cells}</div>` +
          note(
            'Highlighted days have scheduled payments. Card estimates use the current outstanding balance for the next due date only.'
          ) +
          actions(button('New recurring bill', 'bill') + button('Cards & loans', 'tab', 'debts'))
      ) +
      panel('Scheduled this month', list(rows) || note('No scheduled payments.')) +
      (late.length ? panel('Earlier open payments', list(late)) : '')
    );
  }
  function worthValues() {
    const balances = L.computeAllAccountBalances(S);
    const values = accounts().map((a) => [a.name, balances.get(a.id) || 0]);
    for (const r of plans()) {
      if (['asset', 'liability', 'owed', 'owe', 'loan'].includes(r.kind))
        values.push([
          r.name,
          (r.amount - (r.paid || 0)) * (r.kind === 'asset' || r.kind === 'owed' ? 1 : -1)
        ]);
    }
    return values;
  }
  function netWorth() {
    return sum(worthValues(), (x) => x[1]);
  }
  function worth() {
    const values = worthValues();
    const assets = sum(values, (x) => Math.max(x[1], 0)),
      debts = sum(values, (x) => Math.max(-x[1], 0));
    return (
      panel(
        'Net worth',
        stat('Assets less liabilities', fmt(assets - debts)) +
          grid(line('Assets', fmt(assets)) + line('Liabilities', fmt(debts))) +
          values.map((x) => line(x[0], fmt(x[1]))).join('') +
          note(
            'Includes active accounts, outstanding personal balances, loan principal and manual items. Avoid entering the same debt or asset twice. Goals do not add extra assets.'
          ) +
          button('Save today’s snapshot', 'snapshot')
      ) +
      panel(
        'History',
        items('snapshot')
          .sort((a, b) => b.date.localeCompare(a.date))
          .map((r) => line(r.date, fmt(r.net)))
          .join('') || note('Save a snapshot to start tracking changes.')
      ) +
      panel(
        'Other assets and debts',
        form(
          'manual',
          grid(
            select('Type', 'kind', [
              ['asset', 'Asset'],
              ['liability', 'Liability']
            ]) +
              nameField('Name') +
              money('Value', 'amount')
          )
        ) +
          plans()
            .filter((r) => ['asset', 'liability'].includes(r.kind))
            .map((r) => actions(esc(r.name) + remove(r)))
            .join('') +
          local
      )
    );
  }
  function reports() {
    report = makeReport(S, L, plans(), getRecurringBills(), from, to);
    return (
      panel(
        'Financial report',
        actions(button('This month', 'current') + button('Last month', 'previous')) +
          form(
            'period',
            grid(field('From', 'from', 'date', from) + field('Through', 'to', 'date', to)),
            'Apply dates'
          )
      ) +
      panel(
        from + ' — ' + to,
        note(report.count + ' income and expense entries · transfers excluded') +
          report.lines
            .map(([label, value]) => (value ? line(label, value) : `<h3>${esc(label)}</h3>`))
            .join('') +
          actions(button('Download PDF', 'pdf', '', true) + button('Export CSV', 'csv'))
      )
    );
  }
  function templates() {
    return (
      panel(
        'Quick entry',
        form(
          'quick',
          field(
            'Description, amount and optional details',
            'entry',
            'text',
            '',
            'required placeholder="Coffee 120 cash #Food @Wallet" maxlength="200"'
          ) +
            note(
              'Use @ for an account and # for a tag. Replace spaces in names with underscores. Start with “income” for a deposit. Review suggestions before saving.'
            ),
          'Review transaction'
        )
      ) +
      panel(
        'Saved templates',
        items('template')
          .map(
            (r) =>
              `<div class="pw-row">${button(r.name + ' · ' + fmt(r.amount), 'use', r.id)}${remove(r)}</div>`
          )
          .join('') || note('Create a template for a frequent payment.')
      ) +
      panel(
        'New template',
        form(
          'template',
          grid(
            nameField('Description') +
              money('Amount', 'amount') +
              select('Type', 'type', [
                ['expense', 'Expense'],
                ['income', 'Income']
              ]) +
              select('Account', 'account', accountOptions()) +
              select('Payment mode', 'mode', modes) +
              select('Main tag', 'tag', tagOptions(), '', false)
          ),
          'Save template'
        ) + local
      )
    );
  }
  function bank() {
    return (
      panel(
        'Reconcile accounts',
        accounts()
          .map(
            (a) =>
              `<div class="pw-row">${button(a.name, 'reconcile', a.id)}<b>${fmt(L.computeAccountBalance(S, a.id))}</b></div>`
          )
          .join('') +
          note(
            'Choose an account to enter the actual balance, compare it with the ledger and review an adjustment.'
          )
      ) +
      panel(
        'Import bank CSV',
        note(
          'Use Date, Description, Debit and Credit columns, or a signed Amount column (negative for expenses). Dates can be YYYY-MM-DD or DD/MM/YYYY. Skip internal transfers. Up to 2,000 rows per file.'
        ) +
          form(
            'statement',
            grid(
              select('Account', 'account', accountOptions()) +
                select('Payment mode', 'mode', modes) +
                field('Statement file', 'file', 'file', '', 'required accept=".csv,text/csv"')
            ),
            'Preview statement'
          )
      )
    );
  }
  function preview() {
    const validRows = statement.filter((x) => x.tx);
    return panel(
      'Review statement',
      note(
        validRows.length +
          ' valid entries. Possible duplicates match date, direction and amount in this account. They start unchecked. Review tags and exclude transfers before saving.'
      ) +
        form(
          'import',
          statement
            .map((r, i) =>
              r.error
                ? note(r.error)
                : `<div class="pw-line pw-stack">
        <label class="pw-check"><input type="checkbox" name="row" value="${i}" ${r.duplicate ? '' : 'checked'}>
        ${esc(r.tx.occurred_on + ' · ' + r.tx.description + ' · ' + r.tx.type + ' ' + fmt(r.tx.amount_paise))}${r.duplicate ? ' · Possible duplicate' : ''}</label>
        ${select('Main tag', 'tag' + i, tagOptions(), r.tag, false)}</div>`
            )
            .join(''),
          'Import selected'
        ) +
        button('Cancel', 'tab', 'bank')
    );
  }
  function tools() {
    const locked = window.PaisaGate.enabled();
    const password = (label, name, required) =>
      field(
        label,
        name,
        'password',
        '',
        `${required ? 'required' : ''} inputmode="numeric" pattern="[0-9]{6,12}" maxlength="12" autocomplete="off"`
      );
    return (
      panel(
        'JSON backup',
        note('Last export requested on this device · ' + S.getMeta('export:' + uid, 'Never')) +
          note(
            'Check your downloads to confirm the file was saved. Backups contain financial details, including local plans. Keep them private.'
          ) +
          button('Export JSON', 'backup') +
          note('Last saved export checked · ' + S.getMeta('checked:' + uid, 'Never')) +
          form(
            'verify',
            field(
              'Check the latest downloaded backup',
              'file',
              'file',
              '',
              'required accept=".json,application/json"'
            ),
            'Check file'
          ) +
          form(
            'reminder',
            select(
              'Remind me on Today',
              'interval',
              [
                [7, 'Weekly'],
                [30, 'Every 30 days'],
                [90, 'Every 90 days'],
                [0, 'Off']
              ],
              S.getMeta('backupDays:' + uid, 30)
            ),
            'Save reminder'
          )
      ) +
      panel(
        'Device PIN · ' + (locked ? 'On' : 'Off'),
        note(
          'Locks this browser on reload and when you switch away. This privacy screen does not encrypt stored data. Keep your PIN safe. There is no PIN recovery.'
        ) +
          (locked ? button('Lock now', 'lock') : '') +
          form(
            'pin',
            (locked ? password('Current PIN', 'current', true) : '') +
              password('New PIN · 6–12 digits', 'next', !locked) +
              password('Confirm new PIN', 'confirm', !locked) +
              (locked ? note('Leave both new fields empty to remove the PIN.') : ''),
            locked ? 'Update screen lock' : 'Enable PIN'
          )
      )
    );
  }

  const views = { overview, goals, shared, debts, calendar, worth, reports, templates, bank, tools };
  function draw(page = tab, body) {
    if (!valid()) return;
    tab = page;
    dialog.innerHTML = `<header><div class="pw-row"><h2 class="title-md">${esc(pages[tab])}</h2>${button('Close', 'close')}</div>
      <nav aria-label="Planner tools">${Object.entries(pages)
        .map(([id, title]) => button(title, 'tab', id, id === tab))
        .join('')}</nav>
      <div role="alert"></div></header><main>${body ?? views[tab]()}</main>`;
    dialog.scrollTop = 0;
    const nav = dialog.querySelector('nav');
    const focus = nav.querySelector('.btn-primary');
    focus.setAttribute('aria-current', 'page');
    nav.scrollLeft = focus.offsetLeft - nav.clientWidth / 2;
  }
  function amount(value, optional = false) {
    if (optional && !value) return 0;
    const n = F.parseRupeesToPaise(value, { allowZero: optional });
    if (n === null) throw Error('Enter a valid rupee amount with up to two decimal places.');
    return n;
  }
  async function save(rows) {
    if (!valid()) return;
    await S.setMeta(key, rows);
    draw();
  }
  function add(row) {
    return save([...plans(), { id: F.uuid(), paid: 0, ...row }]);
  }
  function update(id, patch) {
    return save(plans().map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }
  function get(id) {
    return plans().find((x) => x.id === id);
  }
  function fail(err) {
    if (!dialog.open) {
      showToast(err.message);
      return;
    }
    dialog.querySelector('[role=alert]').textContent = err.message;
  }
  dialog.onclose = () => {
    active = false;
    statement = [];
    dialog.replaceChildren();
    dialog.onclick = dialog.onsubmit = dialog.onclose = null;
  };
  dialog.onclick = async (e) => {
    const b = e.target.closest('button[data-action]');
    if (!b || !valid()) return;
    const { action, id } = b.dataset,
      r = get(id);
    try {
      if (action === 'close') return dialog.close();
      if (action === 'tab') {
        if (F.isPrivacyMode() && id !== 'tools') throw Error('Show amounts to open this section.');
        statement = [];
        draw(id);
        return;
      }
      if (action === 'remove' && confirm('Remove ' + r.name + ' from this planner?'))
        await save(plans().filter((x) => x.id !== id));
      if (action === 'prev' || action === 'next') {
        selected = F.shiftMonth(selected, action === 'prev' ? -1 : 1);
        draw();
      }
      if (action === 'day')
        dialog.querySelector('[data-date="' + id + '"]')?.scrollIntoView({ block: 'center' });
      if (action === 'bill') {
        dialog.close();
        Forms.openBillModal(null);
      }
      if (action === 'use') {
        if (!accounts().some((a) => a.id === r.account)) throw Error('Template account is unavailable.');
        review({
          description: r.name,
          type: r.type,
          amountPaise: r.amount,
          accountId: r.account,
          paymentMode: r.mode,
          tagIds: r.tag ? [r.tag] : []
        });
      }
      if (action === 'reconcile') {
        dialog.close();
        Forms.openAccountModal(id);
        document.getElementById('account-reconcile-toggle').click();
        setTimeout(() => document.getElementById('account-actual-balance').focus(), 80);
      }
      if (action === 'emi') {
        const value = prompt('Principal portion of this EMI in rupees, excluding interest');
        if (value === null) return;
        const principal = amount(value, true);
        if (principal > r.monthly || principal + r.paid > r.amount)
          throw Error('Principal exceeds the EMI or balance.');
        if (r.remaining === 1 && principal + r.paid !== r.amount)
          throw Error('The final installment must clear the remaining principal.');
        await update(id, {
          paid: r.paid + principal,
          remaining: r.remaining - 1,
          date: dueDate(F.shiftMonth(r.date.slice(0, 7), 1), r.day)
        });
      }
      if (action === 'snapshot') {
        const net = netWorth();
        await save([
          ...plans().filter((x) => x.kind !== 'snapshot' || x.date !== today),
          { id: F.uuid(), kind: 'snapshot', name: today, date: today, net }
        ]);
      }
      if (action === 'current' || action === 'previous') {
        from = (action === 'current' ? month : F.shiftMonth(month, -1)) + '-01';
        to = action === 'current' ? today : F.addDays(month + '-01', -1);
        draw();
      }
      if (action === 'pdf') {
        const pdf = await import('./monthly-pdf.js');
        const output = report;
        const blob = await (ctx.preparedPdf(output) || pdf.build(output));
        if (valid() && !window.document.getElementById('pin-gate').open) pdf.download(output, blob);
      }
      if (action === 'csv') {
        const rows = txs().filter(
          (t) => t.occurred_on >= from && t.occurred_on <= to && t.type !== 'transfer'
        );
        if (!rows.length) throw Error('No entries in this range.');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(
          new Blob([L.buildCsv(S, F, { transactions: rows })], { type: 'text/csv;charset=utf-8' })
        );
        link.download = 'paisawise-' + from + '-' + to + '.csv';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
      if (action === 'backup') {
        dialog.close();
        document.getElementById('export-json-btn').click();
      }
      if (action === 'lock') {
        dialog.close();
        window.PaisaGate.lock();
      }
    } catch (err) {
      fail(err);
    }
  };

  dialog.onsubmit = async (e) => {
    e.preventDefault();
    if (!valid()) return;
    const f = e.target,
      kind = f.dataset.form,
      fields = new FormData(f),
      v = Object.fromEntries(fields);
    const submit = f.querySelector('button:not([type])');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const name = v.name?.trim();
      if (v.name !== undefined && !name) throw Error('Enter a name.');
      if (kind === 'quick') review(parseQuick(v.entry));
      if (kind === 'template')
        await add({
          kind,
          name,
          amount: amount(v.amount),
          type: v.type,
          mode: v.mode,
          account: v.account,
          tag: v.tag
        });
      if (kind === 'goal') {
        const total = amount(v.amount),
          paid = amount(v.paid, true);
        if (paid > total) throw Error('Savings exceed the target.');
        await add({
          kind,
          name,
          amount: total,
          paid,
          date: v.date,
          monthly: amount(v.monthly, true),
          emergency: v.purpose === 'reserve'
        });
      }
      if (kind === 'split') {
        const names = v.names
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean);
        if (!names.length || names.some((n) => n.length > 80) || new Set(names).size !== names.length)
          throw Error('Enter distinct names up to 80 characters each.');
        const total = amount(v.amount),
          rows = split(total, names);
        if (
          confirm(
            'Your share ' +
              fmt(total - sum(rows, (x) => x.amount)) +
              ' · ' +
              names.join(', ') +
              ' owe ' +
              fmt(rows[0].amount) +
              ' each. Save?'
          )
        ) {
          await save([...plans(), ...rows.map((r) => ({ ...r, name: r.name + ' · ' + name, date: v.date }))]);
        }
      }
      if (kind === 'manual' || kind === 'person')
        await add({ kind: v.kind, name, amount: amount(v.amount), date: v.date || '' });
      if (kind === 'card') {
        const a = accounts().find((a) => a.id === v.account && a.kind === 'credit');
        if (!a) throw Error('Choose a credit card account.');
        await add({
          kind,
          name: a.name,
          account: a.id,
          day: +v.day,
          cycle: +v.cycle,
          amount: amount(v.amount)
        });
      }
      if (kind === 'loan')
        await add({
          kind,
          name,
          amount: amount(v.amount),
          monthly: amount(v.monthly),
          remaining: +v.remaining,
          date: v.date,
          day: Number(v.date.slice(-2))
        });
      if (kind === 'update') {
        const r = get(v.id),
          paid = amount(v.paid, true);
        if (paid > r.amount) throw Error('Total exceeds original amount.');
        const patch = { paid };
        if (r.kind === 'loan') {
          if ((+v.remaining === 0) !== (paid === r.amount))
            throw Error('Principal and remaining installments must reach zero together.');
          Object.assign(patch, {
            remaining: +v.remaining,
            date: v.date,
            day: v.date === r.date ? r.day : Number(v.date.slice(-2))
          });
        }
        await update(v.id, patch);
      }
      if (kind === 'period') {
        if (v.from > v.to) throw Error('Start date must be before or equal to end date.');
        from = v.from;
        to = v.to;
        draw();
      }
      if (kind === 'reminder') {
        await S.setMeta('backupDays:' + uid, +v.interval);
        backupNotice();
        dialog.close();
        showToast('Backup reminder saved');
      }
      if (kind === 'verify') {
        const backup = JSON.parse(await v.file.text());
        if (!valid() || !f.isConnected) return;
        if (
          backup.app !== 'paisawise' ||
          !backup.exportedAt ||
          backup.exportedAt !== S.getMeta('exportTime:' + uid, '') ||
          !S.SYNC_TABLES.every(
            (t) => Array.isArray(backup.data?.[t]) && backup.data[t].length === backup.counts?.[t]
          )
        ) {
          throw Error('Choose the latest complete JSON export from this device.');
        }
        await S.setMeta('checked:' + uid, S.getMeta('export:' + uid, ''));
        draw();
      }
      if (kind === 'pin') {
        if (v.next !== v.confirm) throw Error('PINs do not match.');
        await window.PaisaGate.configure(v.current, v.next);
        dialog.close();
        showToast(v.next ? 'PIN enabled' : 'PIN removed');
      }
      if (kind === 'statement') {
        if (v.file.size > 3000000) throw Error('Choose a CSV smaller than 3 MB.');
        const { parseStatement } = await import('./statement.js');
        const text = await v.file.text();
        if (!valid() || !f.isConnected) return;
        sourceRevision = S.getRevision();
        statement = parseStatement(text, txs(), v.account, mainTag).map((row) => ({ ...row, mode: v.mode }));
        draw('bank', preview());
      }
      if (kind === 'import') {
        const { entriesFor } = await import('./statement.js');
        const rows = fields.getAll('row').map((i) => ({ ...statement[i], tag: v['tag' + i] }));
        if (!rows.length) throw Error('Select at least one valid entry.');
        if (!valid() || !f.isConnected) return;
        if (sourceRevision !== S.getRevision())
          throw Error('Ledger changed. Preview the CSV again before importing.');
        if (!confirm('Save ' + rows.length + ' transactions and queue them for sync?')) return;
        await S.putManyLocalAndQueue(entriesFor(rows, uid));
        Sync.schedulePush(200);
        dialog.close();
        showToast('Imported ' + rows.length + ' transactions');
      }
    } catch (err) {
      fail(err);
    } finally {
      submit.disabled = false;
    }
  };
  if (F.isPrivacyMode() && tab !== 'tools') {
    showToast('Show amounts to open your planner.');
    return;
  }
  dialog.showModal();
  draw();
}
