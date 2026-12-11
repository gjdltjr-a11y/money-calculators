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

  /* ------------------------------------------------- 5. 전세대출 이자 */
  function initJeonse() {
    var form = document.getElementById('jeonseForm');
    if (!form) return;

    var amountEl = document.getElementById('jAmount');
    var rateEl = document.getElementById('jRate');
    var termEl = document.getElementById('jTerm');
    var unitEl = document.getElementById('jUnit');
    var methodEl = document.getElementById('jMethod');
    var guaranteeEl = document.getElementById('jGuarantee');

    var out = {
      label: document.getElementById('jPrimaryLabel'),
      primary: document.getElementById('jPrimary'),
      sub: document.getElementById('jSub'),
      interest: document.getElementById('jInterest'),
      interestLabel: document.getElementById('jInterestLabel'),
      monthlyLabel: document.getElementById('jMonthlyLabel'),
      guarantee: document.getElementById('jGuaranteeAmt'),
      monthly: document.getElementById('jMonthlyTotal'),
      totalInterest: document.getElementById('jTotalInterest'),
      totalGuarantee: document.getElementById('jTotalGuarantee'),
      totalCost: document.getElementById('jTotalCost'),
      note: document.getElementById('jNote')
    };

    attachNumeric(amountEl, false);
    attachNumeric(rateEl, true);
    attachNumeric(termEl, false);
    attachNumeric(guaranteeEl, true);

    function months() {
      var v = parseNum(termEl);
      var m = unitEl.value === 'year' ? Math.round(v * 12) : Math.round(v);
      return Math.min(600, Math.max(1, m || 1));
    }

    function render() {
      var res = C.jeonseLoan({
        principal: parseNum(amountEl),
        annualRatePct: parseNum(rateEl),
        months: months(),
        method: methodEl.value,
        guaranteeRatePct: parseNum(guaranteeEl)
      });

      var equalMode = res.method === 'equal';
      out.label.textContent = equalMode ? '매월 상환액 (원리금+보증료)' : '매월 이자 (보증료 포함)';
      out.primary.textContent = won(res.monthlyPayment);
      out.sub.textContent = equalMode
        ? '원리금 ' + won(res.equalMonthly) + ' + 보증료 ' + won(res.monthlyGuarantee) + ' · ' + res.months + '개월'
        : '이자 ' + won(res.monthlyInterest) + ' + 보증료 ' + won(res.monthlyGuarantee) + ' · ' + res.months + '개월';

      out.interest.textContent = won(res.monthlyInterest);
      out.guarantee.textContent = won(res.monthlyGuarantee);
      out.monthly.textContent = won(res.monthlyPayment);
      if (equalMode) {
        out.interestLabel.textContent = '첫 달 이자';
        out.monthlyLabel.textContent = '월 상환액 (원리금+보증료)';
      } else {
        out.interestLabel.textContent = '월 이자';
        out.monthlyLabel.textContent = '월 합계 (이자+보증료)';
      }
      out.totalInterest.textContent = won(res.totalInterest);
      out.totalGuarantee.textContent = won(res.totalGuarantee);
      out.totalCost.textContent = won(res.totalCost);

      var note;
      if (equalMode) {
        note = '같은 조건을 만기일시(이자만)로 갚으면 매월 ' + won(res.interestOnlyMonthly) +
          ', 기간 총이자 ' + won(res.interestOnlyTotalInterest) + '입니다. 원금을 나눠 갚으면 총이자는 줄지만 매월 부담이 커집니다.';
      } else {
        note = '같은 조건을 원리금균등으로 갚으면 매월 ' + won(res.equalMonthly) +
          ', 기간 총이자 ' + won(res.equalTotalInterest) + '입니다. 전세대출은 만기에 원금을 한 번에 갚는 만기일시가 일반적입니다.';
      }
      note += ' 보증료율을 0으로 두면 이자만 계산합니다.';
      out.note.textContent = note;
    }

    [unitEl, methodEl].forEach(function (el) { onChange(el, render); });
    [amountEl, rateEl, termEl, guaranteeEl].forEach(function (el) { onChange(el, render); });

    render();
    document.addEventListener('langchange', render);
  }

  /* ------------------------------------------------- 6. 전월세 전환 */
  function initRent() {
    var form = document.getElementById('rentForm');
    if (!form) return;

    var depositEl = document.getElementById('rDeposit');
    var rentEl = document.getElementById('rRent');
    var newDepositEl = document.getElementById('rNewDeposit');
    var rateEl = document.getElementById('rRate');
    var baseEl = document.getElementById('rBase');

    var out = {
      primary: document.getElementById('rPrimary'),
      sub: document.getElementById('rSub'),
      delta: document.getElementById('rDelta'),
      per10m: document.getElementById('rPer10m'),
      now: document.getElementById('rNow'),
      next: document.getElementById('rNext'),
      diff: document.getElementById('rDiff'),
      cap: document.getElementById('rCap'),
      note: document.getElementById('rNote'),
      warn: document.getElementById('rWarn'),
      table: document.getElementById('rTableBody')
    };

    attachNumeric(depositEl, false);
    attachNumeric(rentEl, false);
    attachNumeric(newDepositEl, false);
    attachNumeric(rateEl, true);
    attachNumeric(baseEl, true);

    function render() {
      var res = C.rentConversion({
        deposit: parseNum(depositEl),
        monthlyRent: parseNum(rentEl),
        newDeposit: parseNum(newDepositEl),
        annualRatePct: parseNum(rateEl),
        baseRatePct: parseNum(baseEl)
      });

      out.primary.textContent = won(res.newRent);
      out.sub.textContent = '보증금 ' + won(res.deposit) + ' → ' + won(res.newDeposit) +
        ' · 전환율 ' + pct(res.annualRatePct / 100, 2);

      var d = res.monthlyDelta;
      out.delta.textContent = (d > 0 ? '+' : '') + won(d);
      out.per10m.textContent = won(res.per10m);
      out.now.textContent = won(res.twoYearNow);
      out.next.textContent = won(res.twoYearNew);
      out.diff.textContent = (res.twoYearDiff > 0 ? '+' : '') + won(res.twoYearDiff);

      out.cap.textContent = pct(res.legalCap / 100, 2) + ' (기준금리 ' + pct(res.baseRatePct / 100, 2) + ' + 2%p)';

      var note;
      if (res.overCap) {
        note = '입력한 전환율이 법정 상한(' + pct(res.legalCap / 100, 2) + ')을 넘습니다. 주택임대차보호법 제7조의2에 따라 상한을 넘는 월세 전환은 효력이 없습니다.';
      } else if (res.depositDiff > 0) {
        note = '보증금을 ' + won(res.depositDiff) + ' 낮추는 대신 월세가 ' + won(Math.abs(d)) + ' 오릅니다. 보증금 1,000만 원당 월세는 ' + won(res.per10m) + '입니다.';
      } else if (res.depositDiff < 0) {
        note = '보증금을 ' + won(-res.depositDiff) + ' 올리는 대신 월세가 ' + won(Math.abs(d)) + ' 내려갑니다.';
      } else {
        note = '보증금과 월세가 같으면 변화가 없습니다. 바꿀 보증금을 다르게 입력해 보세요.';
      }
      note += ' 2년 총액은 보증금과 월세만 더한 값이라, 보증금에 붙는 이자(기회비용)는 빼고 비교한 금액입니다.';
      out.note.textContent = note;

      if (out.warn) {
        out.warn.hidden = !res.overCap;
        out.warn.textContent = res.overCap
          ? '⚠ 전환율 ' + pct(res.annualRatePct / 100, 2) + '은 법정 상한 ' + pct(res.legalCap / 100, 2) + '을 넘습니다.'
          : '';
      }

      out.table.innerHTML = res.options.map(function (o, i) {
        var now = i === 0 ? ' class="is-now"' : '';
        var label = o.cut === 0 ? '그대로 (' + won(o.deposit) + ')' : won(o.deposit);
        return '<tr' + now + '><td>' + label + '</td><td>' + won(o.monthlyRent) + '</td><td>' + won(o.twoYear) + '</td></tr>';
      }).join('');
    }

    [depositEl, rentEl, newDepositEl, rateEl, baseEl].forEach(function (el) { onChange(el, render); });

    render();
    document.addEventListener('langchange', render);
  }

  /* ------------------------------------------------------- 7. 부가세 */
  function initVat() {
    var form = document.getElementById('vatForm');
    if (!form) return;

    var typeEl = document.getElementById('vType');
    var salesEl = document.getElementById('vSales');
    var purchasesEl = document.getElementById('vPurchases');
    var salesBasisEl = document.getElementById('vSalesBasis');
    var purchBasisEl = document.getElementById('vPurchBasis');
    var sectorWrap = document.getElementById('vSectorWrap');
    var sectorEl = document.getElementById('vSector');

    var out = {
      label: document.getElementById('vPrimaryLabel'),
      primary: document.getElementById('vPrimary'),
      sub: document.getElementById('vSub'),
      supply: document.getElementById('vSupply'),
      output: document.getElementById('vOutput'),
      purchaseSupply: document.getElementById('vPurchaseSupply'),
      inputLabel: document.getElementById('vInputLabel'),
      input: document.getElementById('vInput'),
      net: document.getElementById('vNet'),
      netLabel: document.getElementById('vNetLabel'),
      effective: document.getElementById('vEffective'),
      note: document.getElementById('vNote')
    };

    attachNumeric(salesEl, false);
    attachNumeric(purchasesEl, false);

    function sync() {
      sectorWrap.hidden = typeEl.value !== 'simplified';
      out.inputLabel.textContent = typeEl.value === 'simplified' ? '매입 공제 (0.5%)' : '매입세액';
    }

    function render() {
      var res = C.vat({
        type: typeEl.value,
        sales: parseNum(salesEl),
        purchases: parseNum(purchasesEl),
        salesInclusive: salesBasisEl.value === 'inclusive',
        purchasesInclusive: purchBasisEl.value === 'inclusive',
        sector: sectorEl.value
      });

      out.primary.textContent = won(res.finalPayable);
      out.label.textContent = res.type === 'simplified' ? '예상 납부세액 (간이과세)' : '예상 납부세액 (일반과세)';
      out.supply.textContent = won(res.supply) + (res.type === 'simplified' ? ' (공급대가)' : ' (공급가액)');
      out.output.textContent = won(res.outputTax);
      out.purchaseSupply.textContent = won(res.purchaseSupply);
      out.input.textContent = won(res.inputTax);
      out.net.textContent = (res.payable < 0 ? '−' : '') + won(Math.abs(res.payable));
      out.netLabel.textContent = res.exempt ? '차감 금액 (면제 전 계산값)' : '차감 금액 (매출−매입)';
      out.effective.textContent = pct(res.effectiveRate, 2);

      var subBits = [res.type === 'simplified' ? '업종 부가율 ' + pct(res.sectorRate, 0) : '세율 10%'];
      if (res.type === 'simplified') subBits.push('실효 ' + pct(res.sectorRate * 0.1, 1));
      out.sub.textContent = subBits.join(' · ');

      var note;
      if (res.type === 'simplified') {
        note = '간이과세자는 매출 공급대가 × 업종별 부가율 × 10%에서 매입세금계산서 공급대가의 0.5%를 뺍니다. 납부세액이 마이너스여도 환급되지 않습니다.';
        if (res.exempt) {
          note += ' 과세기간 공급대가가 4,800만 원 미만이라 납부의무가 면제되는 금액입니다(가산세 제외).';
        }
      } else if (res.refund > 0) {
        note = '매입세액이 매출세액보다 커서 ' + won(res.refund) + '이 환급 대상입니다. 다만 환급은 다음 과세기간으로 이월되거나 세금계산서 요건을 갖춘 매입분만 인정됩니다.';
      } else {
        note = '일반과세자는 매출세액에서 매입세액을 뺀 금액을 냅니다. 세금계산서를 받지 못한 매입은 공제되지 않으니 발급 여부를 확인하세요.';
      }
      note += ' 신고·납부 기한을 넘기면 무신고 10%·납부불성실 하루 0.022% 가산세가 붙습니다.';
      out.note.textContent = note;
    }

    typeEl.addEventListener('change', function () { sync(); render(); });
    [salesBasisEl, purchBasisEl, sectorEl].forEach(function (el) { onChange(el, render); });
    [salesEl, purchasesEl].forEach(function (el) { onChange(el, render); });

    sync();
    render();
    document.addEventListener('langchange', render);
  }

  /* -------------------------------------------------- 8. 월급 실수령 */
  function initSalary() {
    var form = document.getElementById('salForm');
    if (!form) return;

    var modeEl = document.getElementById('sMode');
    var amountEl = document.getElementById('sAmount');
    var amountLabel = document.getElementById('sAmountLabel');
    var amountUnit = document.getElementById('sAmountUnit');
    var dependentsEl = document.getElementById('sDependents');
    var childrenEl = document.getElementById('sChildren');
    var nonTaxableEl = document.getElementById('sNonTaxable');

    var out = {
      primary: document.getElementById('sPrimary'),
      sub: document.getElementById('sSub'),
      gross: document.getElementById('sGross'),
      pension: document.getElementById('sPension'),
      health: document.getElementById('sHealth'),
      care: document.getElementById('sCare'),
      employment: document.getElementById('sEmployment'),
      incomeTax: document.getElementById('sIncomeTax'),
      localTax: document.getElementById('sLocalTax'),
      deduction: document.getElementById('sDeduction'),
      annual: document.getElementById('sAnnual'),
      note: document.getElementById('sNote')
    };

    attachNumeric(amountEl, false);
    attachNumeric(nonTaxableEl, false);

    var lastMode = modeEl.value;

    function sync() {
      var yearly = modeEl.value === 'annual';
      amountLabel.textContent = yearly ? '연봉 (세전)' : '월급 (세전)';
      amountUnit.textContent = '원';
    }

    function render() {
      var yearly = modeEl.value === 'annual';
      var gross = yearly ? parseNum(amountEl) / 12 : parseNum(amountEl);
      var res = C.netSalary({
        monthlySalary: gross,
        nonTaxable: parseNum(nonTaxableEl),
        dependents: parseInt(dependentsEl.value, 10) || 0,
        children: parseInt(childrenEl.value, 10) || 0
      });

      out.primary.textContent = won(res.net);
      out.sub.textContent = '월 실수령 기준 · 연간 약 ' + won(res.annualNet);
      out.gross.textContent = won(res.monthlySalary);
      out.pension.textContent = '−' + won(res.pension);
      out.health.textContent = '−' + won(res.health);
      out.care.textContent = '−' + won(res.care);
      out.employment.textContent = '−' + won(res.employment);
      out.incomeTax.textContent = '−' + won(res.incomeTax);
      out.localTax.textContent = '−' + won(res.localTax);
      out.deduction.textContent = '−' + won(res.totalDeduction) + ' (' + pct(res.deductionRate, 1) + ')';
      out.annual.textContent = won(res.annualNet);

      out.note.textContent = '국민연금·건강보험·장기요양·고용보험은 2026년 근로자 부담률(국민연금 4.75%, 건강보험 3.595%, 장기요양 건강보험료의 13.14%, 고용보험 0.9%)로 계산했습니다. 소득세는 연말정산 기준으로 추정한 값이라, 회사가 매달 떼는 간이세액표 금액과 차이가 있을 수 있습니다(연말정산에서 정산).';
    }

    modeEl.addEventListener('change', function () {
      var v = parseNum(amountEl);
      if (modeEl.value === 'monthly' && lastMode === 'annual') v = Math.round(v / 12);
      else if (modeEl.value === 'annual' && lastMode === 'monthly') v = Math.round(v * 12);
      amountEl.value = fmtInput(v, false);
      lastMode = modeEl.value;
      sync();
      render();
    });
    [dependentsEl, childrenEl].forEach(function (el) { onChange(el, render); });
    [amountEl, nonTaxableEl].forEach(function (el) { onChange(el, render); });

    sync();
    render();
    document.addEventListener('langchange', render);
  }

  /* ------------------------------------------------- 9. 연말정산 환급 */
  function initYearEnd() {
    var form = document.getElementById('ytsForm');
    if (!form) return;

    var grossEl = document.getElementById('yGross');
    var prepaidEl = document.getElementById('yPrepaid');
    var dependentsEl = document.getElementById('yDependents');
    var childrenEl = document.getElementById('yChildren');
    var creditCardEl = document.getElementById('yCreditCard');
    var debitCardEl = document.getElementById('yDebitCard');
    var pensionEl = document.getElementById('yPension');
    var medicalEl = document.getElementById('yMedical');
    var educationEl = document.getElementById('yEducation');
    var rentEl = document.getElementById('yRent');

    var out = {
      label: document.getElementById('yPrimaryLabel'),
      primary: document.getElementById('yPrimary'),
      sub: document.getElementById('ySub'),
      earned: document.getElementById('yEarned'),
      deduction: document.getElementById('yDeduction'),
      taxBase: document.getElementById('yTaxBase'),
      calculated: document.getElementById('yCalculated'),
      credits: document.getElementById('yCredits'),
      determined: document.getElementById('yDetermined'),
      total: document.getElementById('yTotal'),
      prepaid: document.getElementById('yPrepaidOut'),
      effective: document.getElementById('yEffective'),
      note: document.getElementById('yNote')
    };

    [grossEl, prepaidEl, creditCardEl, debitCardEl, pensionEl, medicalEl, educationEl, rentEl].forEach(function (el) {
      attachNumeric(el, false);
    });

    function render() {
      var res = C.yearEndTax({
        grossSalary: parseNum(grossEl),
        prepaid: parseNum(prepaidEl),
        dependents: parseInt(dependentsEl.value, 10) || 0,
        children: parseInt(childrenEl.value, 10) || 0,
        creditCard: parseNum(creditCardEl),
        debitCard: parseNum(debitCardEl),
        pension: parseNum(pensionEl),
        medical: parseNum(medicalEl),
        education: parseNum(educationEl),
        rent: parseNum(rentEl)
      });

      var refund = res.refund;
      out.label.textContent = refund >= 0 ? '예상 환급액 (국세+지방세)' : '예상 추가 납부액 (국세+지방세)';
      out.primary.textContent = won(Math.abs(refund));
      out.sub.textContent = '결정세액 ' + won(res.totalTax) + ' · 기납부 ' + won(res.prepaid);

      out.earned.textContent = '−' + won(res.earnedDeduction);
      out.deduction.textContent = '−' + won(res.deductionTotal);
      out.taxBase.textContent = won(res.taxBase);
      out.calculated.textContent = won(res.calculatedTax);
      out.credits.textContent = '−' + won(res.creditTotal);
      out.determined.textContent = won(res.determinedTax);
      out.total.textContent = won(res.totalTax);
      out.prepaid.textContent = won(res.prepaid);
      out.effective.textContent = pct(res.effectiveRate, 2);

      var bits = [];
      if (res.workCredit) bits.push('근로소득세액공제 ' + won(res.workCredit));
      if (res.childCredit) bits.push('자녀세액공제 ' + won(res.childCredit));
      if (res.pensionCredit) bits.push('연금계좌 ' + won(res.pensionCredit));
      if (res.medicalCredit) bits.push('의료비 ' + won(res.medicalCredit));
      if (res.eduCredit) bits.push('교육비 ' + won(res.eduCredit));
      if (res.rentCredit) bits.push('월세 ' + won(res.rentCredit));
      if (res.standardCredit) bits.push('표준세액공제 ' + won(res.standardCredit));

      var note = '세액공제 내역: ' + (bits.length ? bits.join(' · ') : '없음') + '.';
      if (!res.prepaid) {
        note += ' 기납부 세액을 넣으면 환급·추납액이 계산됩니다.';
      }
      note += ' 근로소득공제·인적공제(1인 150만 원)·4대보험료·신용카드 소득공제·연금계좌·의료비·교육비·월세 세액공제만 반영한 간단 계산입니다. 4대보험료는 총급여로 자동 추정했습니다.';
      out.note.textContent = note;
    }

    [dependentsEl, childrenEl].forEach(function (el) { onChange(el, render); });
    [grossEl, prepaidEl, creditCardEl, debitCardEl, pensionEl, medicalEl, educationEl, rentEl].forEach(function (el) {
      onChange(el, render);
    });

    render();
    document.addEventListener('langchange', render);
  }

  function boot() {
    initTabs();
    initFee();
    initAcq();
    initLoan();
    initSavings();
    initJeonse();
    initRent();
    initVat();
    initSalary();
    initYearEnd();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
