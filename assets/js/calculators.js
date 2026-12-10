/* calculators.js — 화면과 계산 로직 연결 */
(function () {
  'use strict';

  var C = window.CalcCore;
  if (!C) return;

  var numFmt = new Intl.NumberFormat('en-US'); // 자릿수 구분은 언어와 무관하게 동일
  var lang = function () { return (window.I18N && window.I18N.lang) || 'ko'; };

  function t(ko, en) { return lang() === 'en' ? en : ko; }

  function won(n) {
    var v = Math.round(n || 0);
    return numFmt.format(v) + t('원', ' KRW');
  }

  function pct(rate, digits) {
    var v = rate * 100;
    var d = digits === undefined ? (Math.abs(v % 1) < 1e-9 ? 0 : 2) : digits;
    return (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).toString() + '%';
  }

  function parseNum(el) {
    if (!el) return 0;
    var raw = String(el.value || '').replace(/[^0-9.]/g, '');
    var dots = raw.split('.');
    if (dots.length > 2) raw = dots.shift() + '.' + dots.join('');
    var v = parseFloat(raw);
    return isFinite(v) ? v : 0;
  }

  function fmtInput(v, allowDecimal) {
    if (!isFinite(v)) return '';
    if (allowDecimal) {
      var parts = String(v).split('.');
      return numFmt.format(parseFloat(parts[0] || '0')) + (parts.length > 1 ? '.' + parts.slice(1).join('') : '');
    }
    return numFmt.format(Math.round(v));
  }

  /** 숫자 입력칸: 입력하는 동안 천 단위 쉼표를 넣는다 */
  function attachNumeric(el, allowDecimal) {
    if (!el) return;
    el.addEventListener('input', function () {
      var caretFromEnd = el.value.length - (el.selectionStart || 0);
      var raw = String(el.value).replace(/[^0-9.]/g, '');
      if (!allowDecimal) raw = raw.replace(/\./g, '');
      if (allowDecimal) {
        var i = raw.indexOf('.');
        if (i !== -1) raw = raw.slice(0, i + 1) + raw.slice(i + 1).replace(/\./g, '');
      }
      var formatted = fmtInput(raw === '' || raw === '.' ? 0 : parseFloat(raw), allowDecimal);
      if (raw === '' || raw === '.') formatted = '';
      el.value = formatted;
      var pos = Math.max(0, el.value.length - caretFromEnd);
      try { el.setSelectionRange(pos, pos); } catch (e) { /* noop */ }
      el.dispatchEvent(new CustomEvent('valuechange', { bubbles: true }));
    });
    el.addEventListener('blur', function () {
      if (el.value === '') el.value = fmtInput(0, allowDecimal);
    });
  }

  function onChange(el, fn) {
    if (!el) return;
    el.addEventListener('input', fn);
    el.addEventListener('change', fn);
    el.addEventListener('valuechange', fn);
  }

  /* ------------------------------------------------------------------ 탭 */
  function initTabs() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"][data-tab]'));
    if (!tabs.length) return;
    var panels = Array.prototype.slice.call(document.querySelectorAll('[data-panel]'));

    function select(name) {
      tabs.forEach(function (tab) {
        var on = tab.dataset.tab === name;
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
        tab.tabIndex = on ? 0 : -1;
      });
      panels.forEach(function (p) {
        p.hidden = p.dataset.panel !== name;
      });
    }

    tabs.forEach(function (tab, idx) {
      tab.addEventListener('click', function () { select(tab.dataset.tab); });
      tab.addEventListener('keydown', function (e) {
        var next = null;
        if (e.key === 'ArrowRight') next = tabs[(idx + 1) % tabs.length];
        if (e.key === 'ArrowLeft') next = tabs[(idx - 1 + tabs.length) % tabs.length];
        if (next) {
          e.preventDefault();
          select(next.dataset.tab);
          next.focus();
        }
      });
    });

    // 해시로 특정 탭을 열 수 있게 (#panel-acq 등)
    if (location.hash === '#panel-acq') select('acq');
  }

  /* ------------------------------------------------------- 1. 중개보수 */
  function initFee() {
    var form = document.getElementById('feeForm');
    if (!form) return;

    var typeEl = document.getElementById('feeType');
    var priceWrap = document.getElementById('feePriceWrap');
    var priceEl = document.getElementById('feePrice');
    var depositWrap = document.getElementById('feeDepositWrap');
    var depositEl = document.getElementById('feeDeposit');
    var rentWrap = document.getElementById('feeRentWrap');
    var rentEl = document.getElementById('feeRent');
    var vatEl = document.getElementById('feeVat');

    var out = {
      primary: document.getElementById('feePrimary'),
      sub: document.getElementById('feeSub'),
      base: document.getElementById('feeBase'),
      rate: document.getElementById('feeRate'),
      limit: document.getElementById('feeLimit'),
      vat: document.getElementById('feeVatAmt'),
      total: document.getElementById('feeTotal'),
      note: document.getElementById('feeNote')
    };

    attachNumeric(priceEl, false);
    attachNumeric(depositEl, false);
    attachNumeric(rentEl, false);

    function isLease() { return typeEl.value === 'lease'; }

    function syncFields() {
      priceWrap.hidden = isLease();
      depositWrap.hidden = !isLease();
      rentWrap.hidden = !isLease();
    }

    function render() {
      var res = C.brokerageFee({
        tradeType: typeEl.value,
        price: parseNum(priceEl),
        deposit: parseNum(depositEl),
        monthlyRent: parseNum(rentEl),
        vat: vatEl.checked
      });

      out.primary.textContent = won(res.fee);
      out.base.textContent = won(res.baseAmount);
      out.rate.textContent = pct(res.rate, 1);
      out.limit.textContent = res.limit === null ? t('없음', 'none') : won(res.limit);
      out.vat.textContent = won(res.vatAmount);
      out.total.textContent = won(res.total);

      var sub = t('거래금액 ', 'Transaction ') + won(res.baseAmount) + ' · ' +
        t('상한요율 ', 'cap ') + pct(res.rate, 1);
      if (!isLease() && typeEl.value === 'sale' && res.limit !== null && res.cappedByLimit) {
        sub += t(' · 한도액 적용', ' · cap applied');
      }
      if (isLease() && parseNum(rentEl) > 0) {
        var factor = C.leaseBaseAmount(parseNum(depositEl), parseNum(rentEl)) ===
          parseNum(depositEl) + parseNum(rentEl) * 100 ? 100 : 70;
        sub += t(' (보증금 + 월세×', ' (deposit + rent×') + factor + ')';
      }
      out.sub.textContent = sub;

      var note;
      if (typeEl.value === 'nonResidential') {
        note = t('주택 외 중개보수는 0.9% 이내에서 협의로 정합니다. 이 금액은 0.9%를 적용한 최대치입니다.',
          'For non-residential property the fee is negotiated within 0.9%. This is the 0.9% maximum.');
      } else if (res.cappedByLimit) {
        note = t('상한요율로 계산한 금액이 한도액을 넘어 한도액까지만 표시했습니다. 실제 금액은 이 안에서 협의해 정합니다.',
          'The rate-based amount exceeded the statutory cap, so the cap is shown. The actual fee is agreed within this limit.');
      } else {
        note = t('상한요율은 최대치입니다. 실제 중개보수는 이 금액 안에서 협의해 정합니다.',
          'The cap is a maximum. The actual fee is agreed within this amount.');
      }
      if (vatEl.checked) {
        note += t(' 부가세 10%를 포함한 합계로 계산했습니다.', ' VAT of 10% is included.');
      }
      out.note.textContent = note;
    }

    typeEl.addEventListener('change', function () { syncFields(); render(); });
    onChange(vatEl, render);
    onChange(priceEl, render);
    onChange(depositEl, render);
    onChange(rentEl, render);

    syncFields();
    render();
    document.addEventListener('langchange', render);
  }

  /* --------------------------------------------------------- 2. 취득세 */
  function initAcq() {
    var form = document.getElementById('acqForm');
    if (!form) return;

    var priceEl = document.getElementById('acqPrice');
    var housesEl = document.getElementById('acqHouses');
    var regulatedEl = document.getElementById('acqRegulated');
    var over85El = document.getElementById('acqOver85');
    var reliefEl = document.getElementById('acqRelief');

    var out = {
      primary: document.getElementById('acqPrimary'),
      sub: document.getElementById('acqSub'),
      rate: document.getElementById('acqRate'),
      tax: document.getElementById('acqTax'),
      deductRow: document.getElementById('acqDeductRow'),
      deduct: document.getElementById('acqDeduct'),
      edu: document.getElementById('acqEdu'),
      ruralRow: document.getElementById('acqRuralRow'),
      rural: document.getElementById('acqRural'),
      total: document.getElementById('acqTotal')
    };

    attachNumeric(priceEl, false);

    function render() {
      var res = C.acquisitionTax({
        price: parseNum(priceEl),
        houses: parseInt(housesEl.value, 10),
        regulated: regulatedEl.checked,
        areaOver85: over85El.checked,
        relief: reliefEl.value
      });

      out.primary.textContent = won(res.total);
      out.total.textContent = won(res.total);
      out.rate.textContent = pct(res.rate, 2).replace(/\.00%$/, '%').replace(/(\.\d)0%$/, '$1%');
      out.tax.textContent = won(res.tax);
      out.edu.textContent = won(res.eduTax);

      var subBits = [t('취득세율 ', 'Rate ') + out.rate.textContent];
      if (res.surcharge) subBits.push(t('중과 ' + res.surcharge + '%', 'surcharge ' + res.surcharge + '%'));
      subBits.push(t('실효 ', 'effective ') + pct(res.effectiveRate, 2));
      out.sub.textContent = subBits.join(' · ');

      out.deductRow.hidden = res.relief === 'none' || res.deduction === 0;
      out.deduct.textContent = '−' + won(res.deduction);
      out.ruralRow.hidden = !over85El.checked;
      out.rural.textContent = won(res.ruralTax);

      if (res.relief !== 'none' && parseNum(priceEl) > 1200000000) {
        out.sub.textContent += t(' · 12억 초과로 감면 대상이 아닙니다', ' · not eligible: over 1.2B KRW');
      }
    }

    [housesEl, regulatedEl, over85El, reliefEl].forEach(function (el) { onChange(el, render); });
    onChange(priceEl, render);

    render();
    document.addEventListener('langchange', render);
  }

  /* ------------------------------------------------------------ 3. 대출 */
  function initLoan() {
    var form = document.getElementById('loanForm');
    if (!form) return;

    var amountEl = document.getElementById('loanAmount');
    var rateEl = document.getElementById('loanRate');
    var termEl = document.getElementById('loanTerm');
    var unitEl = document.getElementById('loanTermUnit');
    var methodEl = document.getElementById('loanMethod');

    var out = {
      label: document.getElementById('loanMonthlyLabel'),
      monthly: document.getElementById('loanMonthly'),
      range: document.getElementById('loanRange'),
      principal: document.getElementById('loanPrincipalOut'),
      interest: document.getElementById('loanInterestOut'),
      total: document.getElementById('loanTotalOut'),
      avg: document.getElementById('loanAvgOut'),
      caption: document.getElementById('loanScheduleCaption'),
      body: document.getElementById('loanScheduleBody')
    };

    attachNumeric(amountEl, false);
    attachNumeric(rateEl, true);
    attachNumeric(termEl, false);

    function months() {
      var t0 = parseNum(termEl) || 0;
      var m = unitEl.value === 'year' ? Math.round(t0 * 12) : Math.round(t0);
      return Math.min(600, Math.max(1, m));
    }

    function renderSchedule(res) {
      var rows = [];
      var perYear = res.months > 24;
      var chunk = perYear ? 12 : 1;
      var data = res.schedule;
      var i = 0;
      while (i < data.length) {
        var slice = data.slice(i, i + chunk);
        var last = slice[slice.length - 1];
        rows.push({
          label: perYear
            ? t((i / 12 + 1) + '년차', 'Year ' + (i / 12 + 1))
            : t((i + 1) + '개월', 'Month ' + (i + 1)),
          payment: slice.reduce(function (s, x) { return s + x.payment; }, 0),
          interest: slice.reduce(function (s, x) { return s + x.interest; }, 0),
          principal: slice.reduce(function (s, x) { return s + x.principal; }, 0),
          balance: last.balance
        });
        i += chunk;
      }

      out.caption.textContent = perYear
        ? t('연도별 상환 요약 (12개월 합계)', 'Yearly summary (12-month totals)')
        : t('월별 상환 내역', 'Monthly schedule');

      out.body.innerHTML = rows.map(function (r) {
        return '<tr><td>' + r.label + '</td><td>' + won(r.payment) + '</td><td>' + won(r.interest) +
          '</td><td>' + won(r.principal) + '</td><td>' + won(r.balance) + '</td></tr>';
      }).join('');
    }

    function render() {
      var method = methodEl.value;
      var res = C.loan({
        principal: parseNum(amountEl),
        annualRatePct: parseNum(rateEl),
        months: months(),
        method: method
      });

      out.principal.textContent = won(res.principal);
      out.interest.textContent = won(res.totalInterest);
      out.total.textContent = won(res.totalPayment);
      out.avg.textContent = won(res.monthlyAverage);

      if (method === 'interestOnly') {
        out.label.textContent = t('매월 이자', 'Monthly interest');
        out.monthly.textContent = won(res.monthlyFirst);
        out.range.textContent = t('만기 회차 상환액 ', 'Final payment ') + won(res.monthlyLast) +
          t(' (원금 포함)', ' (principal included)');
      } else if (method === 'principal') {
        out.label.textContent = t('첫 달 상환액', 'First payment');
        out.monthly.textContent = won(res.monthlyFirst);
        out.range.textContent = t('마지막 달 ', 'Last payment ') + won(res.monthlyLast) +
          t(' · 매달 원금이 같아 상환액이 줄어듭니다', ' · payments decrease as principal is repaid');
      } else {
        out.label.textContent = t('매월 상환액', 'Monthly payment');
        out.monthly.textContent = won(res.monthlyFirst);
        out.range.textContent = t('첫 달 ', 'First ') + won(res.monthlyFirst) + t(' · 마지막 달 ', ' · last ') +
          won(res.monthlyLast);
      }

      renderSchedule(res);
    }

    [unitEl, methodEl].forEach(function (el) { onChange(el, render); });
    onChange(amountEl, render);
    onChange(rateEl, render);
    onChange(termEl, render);

    render();
    document.addEventListener('langchange', render);
  }

  /* ------------------------------------------------------- 4. 예금·적금 */
  function initSavings() {
    var form = document.getElementById('savForm');
    if (!form) return;

    var modeEl = document.getElementById('savMode');
    var principalWrap = document.getElementById('savPrincipalWrap');
    var principalEl = document.getElementById('savPrincipal');
    var monthlyWrap = document.getElementById('savMonthlyWrap');
    var monthlyEl = document.getElementById('savMonthly');
    var rateEl = document.getElementById('savRate');
    var termEl = document.getElementById('savTerm');
    var compoundEl = document.getElementById('savCompound');
    var taxEl = document.getElementById('savTax');

    var out = {
      maturity: document.getElementById('savMaturity'),
      sub: document.getElementById('savSub'),
      principal: document.getElementById('savPrincipalOut'),
      gross: document.getElementById('savGross'),
      tax: document.getElementById('savTaxOut'),
      net: document.getElementById('savNet'),
      total: document.getElementById('savTotal')
    };

    attachNumeric(principalEl, false);
    attachNumeric(monthlyEl, false);
    attachNumeric(rateEl, true);
    attachNumeric(termEl, false);

    function syncFields() {
      var inst = modeEl.value === 'installment';
      principalWrap.hidden = inst;
      monthlyWrap.hidden = !inst;
    }

    function render() {
      var res = C.savings({
        mode: modeEl.value,
        principal: parseNum(principalEl),
        monthly: parseNum(monthlyEl),
        annualRatePct: parseNum(rateEl),
        months: parseNum(termEl),
        compound: compoundEl.value,
        taxRatePct: parseFloat(taxEl.value)
      });

      out.maturity.textContent = won(res.maturityAmount);
      out.total.textContent = won(res.maturityAmount);
      out.principal.textContent = won(res.totalPrincipal);
      out.gross.textContent = won(res.grossInterest);
      out.tax.textContent = won(res.tax);
      out.net.textContent = won(res.netInterest);
      out.sub.textContent = t('세후 이자 ', 'After-tax interest ') + won(res.netInterest) +
        ' · ' + res.months + t('개월', ' months');
    }

    modeEl.addEventListener('change', function () { syncFields(); render(); });
    [compoundEl, taxEl].forEach(function (el) { onChange(el, render); });
    onChange(principalEl, render);
    onChange(monthlyEl, render);
    onChange(rateEl, render);
    onChange(termEl, render);

    syncFields();
    render();
    document.addEventListener('langchange', render);
  }

  function boot() {
    initTabs();
    initFee();
    initAcq();
    initLoan();
    initSavings();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
