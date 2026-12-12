const { render, on } = window.RacelandiaUI;
// Team finances: the server owns every amount, category, balance and payroll checkpoint.
let regional;
const views = new WeakMap();
async function dateTools(asset) {
  if (!regional) regional=(async()=>{
    if (!window.mvmOS?.dateTimePicker) await new Promise((resolve,reject)=>{
      const s=document.createElement('script');s.src=asset('/datetime-picker.js');s.onload=resolve;s.onerror=reject;document.head.appendChild(s);
    });
    const picker=window.mvmOS.dateTimePicker;await picker.ready();return picker;
  })().catch(e=>{regional=null;throw e;});
  return regional;
}

const TABS = [
  ['overview', 'ap_fin_overview'], ['sponsors', 'ap_sponsors'],
  ['activity', 'ap_fin_activity'], ['loan', 'ap_fin_loan'],
];

export async function paint(host, context) {
  if (views.has(host)) return views.get(host)(context);
  let picker;
  try {
    picker = await dateTools(context.asset);
  } catch (_) {
    render(host, `<div class="ap-empty">${context.esc(context.t('ap_error'))}</div>`);
    return;
  }
  if (views.has(host)) return views.get(host)(context);

  let c = context;
  const { t, esc, money } = c;
  const date = epoch => picker.format(picker.fromEpoch(epoch), { type: 'datetime' });
  const metric = (key, value) => `<div><span>${esc(t(key))}</span><b>${value}</b></div>`;
  const moneyMetric = (key, value) => metric(key, money(value));
  let tab = c.initialTab || 'overview', category = '', cursor = null, rows = [], state, revision = 0;
  let term, cash = null, quote, message = '', pending = false;
  const tabButton = key => host.querySelector(`[data-fin-tab="${key}"]`);

  render(host, `${c.heading()}
    <div class="ap-subtabs" role="tablist" aria-label="${esc(t('ap_finances'))}" data-ui-scroll="finances">
      ${TABS.map(([key, label]) => `<button type="button" role="tab" id="ap-fin-tab-${key}" aria-controls="ap-fin-panel"
        data-fin-tab="${key}">${esc(t(label))}</button>`).join('')}
    </div>
    <div class="ap-statspg ap-finance-page" id="ap-fin-panel" role="tabpanel" tabindex="0"></div>`);
  const panel = host.querySelector('#ap-fin-panel');

  function selectTab(key, reveal = false) {
    tab = key;
    draw();
    const button = tabButton(key);
    button.focus({ preventScroll: true });
    if (reveal) button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    host.scrollTop = 0;
  }

  for (const [key] of TABS) on(tabButton(key), 'click', () => selectTab(key));
  on(host.querySelector('[data-ui-scroll="finances"]'), 'keydown', event => {
    const index = TABS.findIndex(([key]) => key === event.target.dataset.finTab);
    if (index < 0) return;
    const next = {
      ArrowLeft: (index + TABS.length - 1) % TABS.length,
      ArrowRight: (index + 1) % TABS.length, Home: 0, End: TABS.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(TABS[next][0], true);
  });

  function overview(f) {
    const daily = f.daily_drivers + f.daily_staff + f.daily_track + f.daily_crew + f.daily_specialists + (f.loan.active?.next_payment.payment ?? 0);
    return `<div class="ap-card"><div class="ap-cond ap-cond4">${moneyMetric('ap_fin_balance',f.balance)}${moneyMetric('ap_fin_income',f.income)}${moneyMetric('ap_fin_expenses',f.expenses)}${moneyMetric('ap_fin_daily',daily)}</div><p class="ap-hint">${esc(t('ap_finance_tracking',{time:date(f.tracking_since)}))}</p></div>
      <div class="ap-garage"><div class="ap-col"><div class="ap-card"><h2>${esc(t('ap_fin_contracts'))}</h2><p class="ap-hint">${esc(t('ap_fin_payroll_hint'))}</p>
      ${f.pilots.map(p=>`<div class="ap-fin-contract"><span><b>${esc(p.name)}</b><small>${esc(t('ap_overall'))} ${p.overall} · ${esc(t(p.age_days!=null?'ap_age_days':'ap_age',{n:p.age,d:p.age_days}))}</small></span><b>${money(p.salary)}<small>${esc(t('ap_per_day'))}</small></b></div>`).join('')||`<p class="ap-hint">${esc(t('ap_need_driver'))}</p>`}</div></div>
      <div class="ap-col"><div class="ap-card"><h2>${esc(t('ap_fin_operations'))}</h2><div class="ap-fin-contract"><span><b>${esc(t('ap_fin_staff'))}</b><small>${esc(t('ap_fin_staff_count',{mechanics:f.mechanics,engineers:f.engineers}))}</small></span><b>${money(f.daily_staff)}<small>${esc(t('ap_per_day'))}</small></b></div>
      <div class="ap-fin-contract"><span><b>${esc(t('ap_fin_crew'))}</b></span><b>${money(f.daily_crew||0)}<small>${esc(t('ap_per_day'))}</small></b></div>
      <div class="ap-fin-contract"><span><b>${esc(t('ap_fin_specialists'))}</b></span><b>${money(f.daily_specialists||0)}<small>${esc(t('ap_per_day'))}</small></b></div>
      <div class="ap-fin-contract"><span><b>${esc(t('ap_fin_track'))}</b></span><b>${money(f.daily_track)}<small>${esc(t('ap_per_day'))}</small></b></div></div></div></div>
      `;
  }

  function activity(f) {
    return `<div class="ap-card"><div class="ap-bar"><h2>${esc(t('ap_fin_activity'))}</h2><button class="ap-btn ap-sm ap-ghost" data-fin-refresh>${esc(t('ap_fin_refresh'))}</button></div>
      <label class="ap-fin-filter">${esc(t('ap_fin_category'))}<select data-fin-category><option value="">${esc(t('ap_fin_all'))}</option>${f.categories.map(k=>`<option value="${esc(k)}" ${k===category?'selected':''}>${esc(t('ap_fin_'+k))}</option>`).join('')}</select></label>
      <div class="ap-fin-ledger">${rows.map(r=>`<div class="ap-fin-entry"><span class="ap-fin-symbol ${r.amount<0?'expense':'income'}" aria-hidden="true">${r.amount<0?'↗':'↙'}</span><span><b>${esc(t('ap_fin_'+r.category))}</b><small>${esc(date(r.detail.due_at ?? r.at))}${r.detail.name?' · '+esc(r.detail.name):''}${r.detail.part?' · '+esc(t('ap_part_'+r.detail.part)):''}${r.detail.compound?' · '+esc(t('ap_c_'+r.detail.compound)):''}${r.detail.qty?' ×'+r.detail.qty:''}${r.detail.number?' · '+esc(t('ap_car_number',{n:r.detail.number})):''}${r.category==='loan_installment'? ' · '+esc(t('ap_loan_principal'))+' '+money(r.detail.principal)+' · '+esc(t('ap_loan_interest'))+' '+money(r.detail.interest):''}${r.category==='hall_upgrade'?' · '+esc(t('ap_hall_'+r.detail.hall)):''}</small></span><span class="ap-fin-amount"><b>${r.amount>0?'+':''}${money(r.amount)}</b><small>${esc(t('ap_fin_balance'))}: ${money(r.balance)}</small></span></div>`).join('')||`<p class="ap-hint">${esc(t('ap_fin_empty'))}</p>`}</div>
      ${cursor?`<button class="ap-btn ap-ghost" data-fin-more>${esc(t('ap_fin_more'))}</button>`:''}</div>`;
  }

  const rate = value => new Intl.NumberFormat(window.mvmOS?.lang, { style: 'percent' }).format(value / 100);
  const split = (key, row) => `<tr><th scope="row">${esc(t(key))}</th><td>${money(row.payment)}</td><td>${money(row.principal)}</td><td>${money(row.interest)}</td></tr>`;

  function loanPanel(f) {
    const { active, offers, minimum, annual_rate: annualRate, expenses } = f.loan;
    const offer = offers.find(item => item.days === term) || offers.find(item => item.days === 90) || offers[0];
    term = offer.days;
    const eligible = offer.max_cash >= minimum;
    return `${active ? `<div class="ap-card"><h2>${esc(t('ap_fin_loan'))}</h2>
      <div class="ap-cond ap-cond4">
        ${moneyMetric('ap_loan_remaining', active.principal)}
        ${moneyMetric('ap_loan_daily_payment', active.next_payment.payment)}
        ${metric('ap_loan_rate', rate(active.annual_rate))}
        ${metric('ap_loan_next', esc(date(active.next_due)))}</div>
        <p class="ap-hint">${esc(t('ap_loan_principal'))} ${money(active.next_payment.principal)} · ${esc(t('ap_loan_interest'))} ${money(active.next_payment.interest)}</p>
        <button class="ap-btn ap-ghost" data-loan-payoff ${pending || f.balance < active.principal ? 'disabled' : ''}>${esc(t('ap_loan_payoff'))}</button>
        ${f.balance < active.principal ? `<p class="ap-hint">${esc(t('ap_no_budget'))}</p>` : ''}
      </div>` : ''}
      <div class="ap-card">
        <h2>${esc(t(active ? 'ap_loan_refinance' : 'ap_fin_loan'))}</h2>
        <p class="ap-hint">${esc(t('ap_loan_estimate'))}</p>
        <form data-loan-form class="ap-fin-loan-form">
          <label>${esc(t('ap_loan_term'))}<select data-loan-term ${pending ? 'disabled' : ''}>
            ${offers.map(item => `<option value="${item.days}" ${item.days === term ? 'selected' : ''}>${esc(t('ap_loan_days', { n: item.days }))}</option>`).join('')}
          </select></label>
          ${eligible ? `<label>${esc(t('ap_loan_cash'))}<input type="number" inputmode="numeric" data-loan-cash required
            min="${minimum}" max="${offer.max_cash}" value="${esc(cash ?? minimum)}" ${pending ? 'disabled' : ''}></label>` : ''}
          <div class="ap-cond ap-cond4">
            ${moneyMetric('ap_loan_expected', offer.expected_daily)}
            ${moneyMetric('ap_loan_expected_expenses', offer.expected_expenses ?? expenses)}
            ${moneyMetric('ap_loan_max', eligible ? offer.max_cash : 0)}
            ${metric('ap_loan_rate', rate(annualRate))}
          </div>
          ${eligible ? `<button class="ap-btn ap-ghost" ${pending ? 'disabled' : ''}>${esc(t('ap_loan_quote'))}</button>` :
            `<p class="ap-hint">${esc(t('ap_loan_no_offer'))}</p>`}
        </form>
        ${quote ? `<section data-loan-quote tabindex="-1" aria-labelledby="ap-loan-schedule">
          ${active ? `<p class="ap-hint">${esc(t('ap_loan_refinance_hint', { amount: money(quote.old_principal) }))}</p>` : ''}
          <div class="ap-cond ap-cond4">${moneyMetric('ap_loan_daily_payment', quote.first.payment)}${moneyMetric('ap_loan_principal', quote.principal)}
            ${moneyMetric('ap_loan_interest', quote.interest)}${moneyMetric('ap_loan_total', quote.total)}</div>
          <h3 id="ap-loan-schedule">${esc(t('ap_loan_schedule'))}</h3>
          <div class="ap-scroll"><table class="ap-table">
            <thead><tr><th></th><th>${esc(t('ap_loan_daily_payment'))}</th><th>${esc(t('ap_loan_principal'))}</th><th>${esc(t('ap_loan_interest'))}</th></tr></thead>
            <tbody>${split('ap_loan_first', quote.first)}${split('ap_loan_last', quote.last)}</tbody>
          </table></div>
          <button type="button" class="ap-btn" data-loan-accept ${pending ? 'disabled' : ''}>${esc(t(active ? 'ap_loan_refinance' : 'ap_loan_accept'))}</button></section>` : ''}
        <p role="status" class="ap-hint" data-loan-message>${esc(message ? t(message) : '')}</p>
      </div>`;
  }

  async function loanRequest(action, data) {
    if (pending) return;
    pending = true;
    message = '';
    draw();
    try {
      const result = await c.api('/finances/loan/' + action, data);
      if (!result.ok) {
        const error = result.d.error;
        message = { loan_terms: 'ap_loan_terms', loan_changed: 'ap_loan_changed', budget: 'ap_no_budget' }[error] || 'ap_error';
        quote = null;
        if (error === 'loan_changed' || error === 'budget') await load();
      } else if (action === 'quote') {
        quote = result.d;
      } else {
        quote = null;
        cash = null;
        c.updateBalance(result.d.balance);
        await load();
      }
    } catch (_) {
      message = 'ap_error';
    } finally {
      pending = false;
      if (host.isConnected && tab === 'loan') {
        draw();
        if (action === 'quote' && !message) {
          const result = panel.querySelector('[data-loan-quote]');
          result?.focus({ preventScroll: true });
          result?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
    }
  }

  function bindLoan() {
    on(panel.querySelector('[data-loan-term]'), 'change', event => {
      term = Number(event.target.value);
      const maximum = state.loan.offers.find(item => item.days === term).max_cash;
      cash = maximum >= state.loan.minimum && Number(cash) > maximum ? String(maximum) : cash;
      quote = null;
      message = '';
      draw();
    });
    on(panel.querySelector('[data-loan-cash]'), 'input', event => {
      cash = event.target.value;
      if (quote || message) {
        quote = null;
        message = '';
        draw();
      }
    });
    on(panel.querySelector('[data-loan-form]'), 'submit', event => {
      event.preventDefault();
      const input = panel.querySelector('[data-loan-cash]');
      if (input) loanRequest('quote', { days: term, cash: input.valueAsNumber });
    });
    on(panel.querySelector('[data-loan-accept]'), 'click', () => {
      if (quote) loanRequest('take', { days: quote.days, cash: quote.cash, key: quote.key });
    });
    on(panel.querySelector('[data-loan-payoff]'), 'click', async () => {
      const { id, principal } = state.loan.active;
      if (await c.confirm(t('ap_loan_payoff_confirm', { amount: money(principal) }))) {
        await loanRequest('payoff', { id, principal });
      }
    });
  }

  function draw() {
    for (const [key] of TABS) {
      const button = tabButton(key);
      const selected = key === tab;
      button.classList.toggle('on', selected);
      button.tabIndex = selected ? 0 : -1;
      button.setAttribute('aria-selected', selected);
    }
    panel.setAttribute('aria-labelledby', tabButton(tab).id);
    if (!state) return;
    if (tab === 'overview') render(panel, overview(state));
    if (tab === 'sponsors') {
      render(panel, '<div data-sponsors data-ui-preserve></div>');
      const container = panel.firstElementChild;
      import(c.asset('/apps/racelandia-2/sponsors.js')).then(mod => {
        if (panel.contains(container)) mod.paint(container, state.sponsors, { ...c, date, reload: () => load() });
      }).catch(() => {
        if (panel.contains(container)) render(container, `<p class="ap-hint">${esc(t('ap_error'))}</p>`);
      });
    }
    if (tab === 'activity') {
      render(panel, activity(state));
      on(panel.querySelector('[data-fin-category]'), 'change', event => { category = event.target.value; load(); });
      on(panel.querySelector('[data-fin-refresh]'), 'click', () => load());
      on(panel.querySelector('[data-fin-more]'), 'click', event => { event.currentTarget.disabled = true; load(true); });
    }
    if (tab === 'loan') {
      render(panel, loanPanel(state));
      bindLoan();
    }
  }

  async function load(more = false) {
    const seq = ++revision;
    const query = new URLSearchParams();
    if (category) query.set('category', category);
    if (more && cursor) query.set('before', cursor);
    try {
      const response = await c.api('/finances?' + query.toString());
      if (seq !== revision || !host.isConnected) return;
      if (!response.ok) throw new Error(t('ap_error'));
      state = response.d;
      c.updateBalance(state.balance);
      rows = more ? rows.concat(state.ledger) : state.ledger;
      cursor = state.next_before;
      draw();
    } catch (_) {
      if (seq === revision && host.isConnected) {
        render(panel, `<p class="ap-hint">${esc(t('ap_error'))}</p>
          <button class="ap-btn ap-ghost" data-fin-retry>${esc(t('ap_fin_refresh'))}</button>`);
        on(panel.querySelector('[data-fin-retry]'), 'click', () => load());
      }
    }
  }

  views.set(host, async next => {
    c = next;
    if (c.initialTab) tab = c.initialTab;
    await load();
  });
  draw();
  await load();
}
