/*!
 * calc-core.js — 계산 로직 (UI와 분리된 순수 함수)
 * 머니계산소 / MoneyCalc
 *
 * 기준
 *  - 중개보수: 공인중개사법 시행규칙 제20조·별표1 (2021.10.19 개정, 2026년 현행)
 *  - 취득세: 지방세법 제11조제1항제8호, 제13조의2, 제151조 / 농어촌특별세법 제4·5조
 *            지방세특례제한법 제36조의3(생애최초, 2028.12.31까지)
 *  - 예금·적금: 이자소득세 14% + 지방소득세 1.4% = 15.4%
 *
 * 브라우저에서는 window.CalcCore, Node에서는 module.exports 로 쓴다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CalcCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EPS = 1e-7;

  /** 원 단위 미만 버림(세액·보수는 실제 고지·청구에서 절사) */
  function floorWon(x) {
    return Math.floor(x + EPS);
  }

  /** 반올림(사사오입) — 세율 4자리 계산에 사용 */
  function roundHalfUp(x, digits) {
    var m = Math.pow(10, digits);
    return Math.floor(x * m + 0.5 + EPS) / m;
  }

  function isPositiveNumber(v) {
    return typeof v === 'number' && isFinite(v) && v > 0;
  }

  function clampNumber(v, min, max) {
    if (!isFinite(v)) return min;
    if (v < min) return min;
    if (v > max) return max;
    return v;
  }

  /* ------------------------------------------------------------------ *
   * 1) 중개보수
   * ------------------------------------------------------------------ */

  // 주택 매매·교환 상한요율 (공인중개사법 시행규칙 별표1)
  var SALE_TABLE = [
    { max: 50000000, rate: 0.006, limit: 250000 },
    { max: 200000000, rate: 0.005, limit: 800000 },
    { max: 900000000, rate: 0.004, limit: null },
    { max: 1200000000, rate: 0.005, limit: null },
    { max: 1500000000, rate: 0.006, limit: null },
    { max: Infinity, rate: 0.007, limit: null }
  ];

  // 주택 임대차(전세·월세) 상한요율
  var LEASE_TABLE = [
    { max: 50000000, rate: 0.005, limit: 200000 },
    { max: 100000000, rate: 0.004, limit: 300000 },
    { max: 600000000, rate: 0.003, limit: null },
    { max: 1200000000, rate: 0.004, limit: null },
    { max: 1500000000, rate: 0.005, limit: null },
    { max: Infinity, rate: 0.006, limit: null }
  ];

  var NON_RESIDENTial_CAP = 0.009; // 주택 외: 0.9% 이내에서 협의

  function pickTier(table, amount) {
    for (var i = 0; i < table.length; i++) {
      if (amount < table[i].max) return table[i];
    }
    return table[table.length - 1];
  }

  /** 월세를 포함한 거래금액 (법 제20조⑤1) */
  function leaseBaseAmount(deposit, monthlyRent) {
    var d = isPositiveNumber(deposit) ? deposit : 0;
    var m = isPositiveNumber(monthlyRent) ? monthlyRent : 0;
    var base = d + m * 100;
    if (base < 50000000) base = d + m * 70;
    return base;
  }

  /**
   * @param {Object} o
   * @param {'sale'|'lease'|'nonResidential'} o.tradeType
   * @param {number} [o.price]      매매가
   * @param {number} [o.deposit]    보증금
   * @param {number} [o.monthlyRent] 월세
   * @param {boolean} [o.vat]       일반과세 중개사무소 부가세 10%
   */
  function brokerageFee(o) {
    o = o || {};
    var type = o.tradeType || 'sale';
    var baseAmount, rate, limit, tierIndex = -1, table = null;

    if (type === 'lease') {
      baseAmount = leaseBaseAmount(o.deposit, o.monthlyRent);
      table = LEASE_TABLE;
    } else {
      baseAmount = isPositiveNumber(o.price) ? o.price : 0;
      if (type === 'sale') table = SALE_TABLE;
    }

    if (table) {
      var tier = pickTier(table, baseAmount);
      tierIndex = table.indexOf(tier);
      rate = tier.rate;
      limit = tier.limit;
    } else {
      rate = NON_RESIDENTial_CAP;
      limit = null;
    }

    var rawFee = baseAmount * rate;
    var fee = floorWon(rawFee);
    var cappedByLimit = false;
    if (limit !== null && fee > limit) {
      fee = limit;
      cappedByLimit = true;
    }
    var vatAmount = o.vat ? floorWon(fee * 0.1) : 0;

    return {
      tradeType: type,
      baseAmount: baseAmount,
      rate: rate,
      limit: limit,
      rawFee: rawFee,
      fee: fee,
      cappedByLimit: cappedByLimit,
      vatAmount: vatAmount,
      total: fee + vatAmount,
      tierIndex: tierIndex
    };
  }

  /* ------------------------------------------------------------------ *
   * 2) 취득세
   * ------------------------------------------------------------------ */

  /** 1주택(또는 비조정 2주택) 기본 세율 */
  function housingBaseRate(price) {
    if (price <= 600000000) return 0.01;
    if (price <= 900000000) {
      // (취득가액 × 2/3억원 − 3)% , 소수점 다섯째자리에서 반올림해 넷째자리까지
      var pct = (price / 300000000) * 2 - 3;
      return roundHalfUp(pct, 4) / 100;
    }
    return 0.03;
  }

  /**
   * @param {Object} o
   * @param {number} o.price           취득가액
   * @param {number} [o.houses]        취득 후 세대 주택 수 (1~4, 4 = 4주택 이상)
   * @param {boolean} [o.regulated]    조정대상지역 여부
   * @param {boolean} [o.areaOver85]   전용면적 85㎡ 초과
   * @param {'none'|'first'|'firstSmall'} [o.relief]  감면 종류
   */
  function acquisitionTax(o) {
    o = o || {};
    var price = isPositiveNumber(o.price) ? o.price : 0;
    var houses = Math.min(4, Math.max(1, parseInt(o.houses, 10) || 1));
    var regulated = !!o.regulated;
    var areaOver85 = !!o.areaOver85;
    var relief = o.relief || 'none';

    var baseRate = housingBaseRate(price);
    var rate = baseRate;
    var surcharge = 0; // 8 또는 12
    var rateLabel = 'basic';

    if (relief === 'none') {
      if (houses === 2 && regulated) {
        rate = 0.08; surcharge = 8; rateLabel = 'heavy8';
      } else if (houses === 3) {
        rate = regulated ? 0.12 : 0.08;
        surcharge = regulated ? 12 : 8;
        rateLabel = surcharge === 12 ? 'heavy12' : 'heavy8';
      } else if (houses >= 4) {
        rate = 0.12; surcharge = 12; rateLabel = 'heavy12';
      }
    }
    // 생애최초 감면을 받으면 중과세율을 적용하지 않는다(지방세특례제한법 제36조의3).

    var grossTax = floorWon(price * rate);
    var deduction = 0;
    if (relief === 'first') deduction = 2000000;
    if (relief === 'firstSmall') deduction = 3000000;
    var deducted = Math.min(deduction, grossTax);
    var tax = grossTax - deducted;

    // 지방교육세: 기본 1~3% 구간은 취득세율의 10%, 중과는 취득가액의 0.4%
    var eduRate = surcharge ? 0.004 : rate * 0.1;
    var eduTax = floorWon(price * eduRate);

    // 농어촌특별세: 전용 85㎡ 초과만. 기본 0.2%, 8% 중과 0.6%, 12% 중과 1.0%
    var ruralRate = 0;
    if (areaOver85) {
      if (surcharge === 12) ruralRate = 0.01;
      else if (surcharge === 8) ruralRate = 0.006;
      else ruralRate = 0.002;
    }
    var ruralTax = floorWon(price * ruralRate);

    return {
      price: price,
      houses: houses,
      regulated: regulated,
      areaOver85: areaOver85,
      relief: relief,
      rate: rate,
      baseRate: baseRate,
      rateLabel: rateLabel,
      surcharge: surcharge,
      grossTax: grossTax,
      deduction: deducted,
      tax: tax,
      eduRate: eduRate,
      eduTax: eduTax,
      ruralRate: ruralRate,
      ruralTax: ruralTax,
      total: tax + eduTax + ruralTax,
      effectiveRate: price > 0 ? (tax + eduTax + ruralTax) / price : 0
    };
  }

  /* ------------------------------------------------------------------ *
   * 3) 대출 상환
   * ------------------------------------------------------------------ */

  /**
   * @param {Object} o
   * @param {number} o.principal        대출금액
   * @param {number} o.annualRatePct    연 이자율(%)
   * @param {number} o.months           상환 기간(개월)
   * @param {'equal'|'principal'|'interestOnly'} [o.method]
   */
  function loan(o) {
    o = o || {};
    var P = isPositiveNumber(o.principal) ? o.principal : 0;
    var annual = isFinite(o.annualRatePct) ? Math.max(0, o.annualRatePct) : 0;
    var n = Math.max(1, Math.round(isPositiveNumber(o.months) ? o.months : 1));
    var method = o.method || 'equal';
    var r = annual / 12 / 100;

    var schedule = [];
    var balance = P;
    var totalInterest = 0;
    var totalPayment = 0;
    var monthly = 0;

    if (method === 'equal') {
      if (r === 0) monthly = P / n;
      else monthly = (P * r) / (1 - Math.pow(1 + r, -n));
    }

    for (var m = 1; m <= n; m++) {
      var interest = balance * r;
      var principalPart;
      var payment;

      if (method === 'interestOnly') {
        principalPart = m === n ? balance : 0;
        payment = interest + principalPart;
      } else if (method === 'principal') {
        principalPart = P / n;
        if (m === n) principalPart = balance;
        payment = interest + principalPart;
      } else {
        principalPart = monthly - interest;
        if (m === n) principalPart = balance;
        payment = interest + principalPart;
      }

      balance = balance - principalPart;
      if (Math.abs(balance) < 0.01) balance = 0;

      totalInterest += interest;
      totalPayment += payment;

      schedule.push({
        month: m,
        payment: Math.round(payment),
        interest: Math.round(interest),
        principal: Math.round(principalPart),
        balance: Math.round(balance)
      });
    }

    var monthlyFirst = schedule.length ? schedule[0].payment : 0;
    var monthlyLast = schedule.length ? schedule[schedule.length - 1].payment : 0;

    return {
      principal: P,
      annualRatePct: annual,
      months: n,
      method: method,
      monthlyPayment: monthlyFirst,
      monthlyFirst: monthlyFirst,
      monthlyLast: monthlyLast,
      monthlyAverage: Math.round(totalPayment / n),
      totalInterest: Math.round(totalInterest),
      totalPayment: Math.round(totalPayment),
      schedule: schedule
    };
  }

  /* ------------------------------------------------------------------ *
   * 4) 예금·적금
   * ------------------------------------------------------------------ */

  var DEFAULT_TAX_RATE = 15.4; // 이자소득세 14% + 지방소득세 1.4%

  /**
   * @param {Object} o
   * @param {'deposit'|'installment'} o.mode  예금(거치식) / 적금(적립식)
   * @param {number} [o.principal]      예금 원금
   * @param {number} [o.monthly]        적금 월 납입액
   * @param {number} o.annualRatePct    연 이자율(%)
   * @param {number} o.months           기간(개월)
   * @param {'simple'|'monthly'} [o.compound]  단리 / 월복리
   * @param {number} [o.taxRatePct]     세율(%), 비과세면 0
   */
  function savings(o) {
    o = o || {};
    var mode = o.mode === 'installment' ? 'installment' : 'deposit';
    var months = Math.max(1, Math.round(isPositiveNumber(o.months) ? o.months : 1));
    var annual = isFinite(o.annualRatePct) ? Math.max(0, o.annualRatePct) : 0;
    var compound = o.compound === 'monthly' ? 'monthly' : 'simple';
    var taxRate = isFinite(o.taxRatePct) ? Math.max(0, o.taxRatePct) : DEFAULT_TAX_RATE;
    var i = annual / 12 / 100;

    var totalPrincipal;
    var interest = 0;

    if (mode === 'deposit') {
      var P = isPositiveNumber(o.principal) ? o.principal : 0;
      totalPrincipal = P;
      if (compound === 'simple') {
        interest = P * (annual / 100) * (months / 12);
      } else {
        interest = P * (Math.pow(1 + i, months) - 1);
      }
    } else {
      var M = isPositiveNumber(o.monthly) ? o.monthly : 0;
      totalPrincipal = M * months;
      // 매월 초 납입 가정: k회차 납입금은 (months - k + 1)개월 동안 이자가 붙는다.
      if (compound === 'simple') {
        interest = M * i * ((months * (months + 1)) / 2);
      } else {
        var balance = 0;
        for (var k = 1; k <= months; k++) {
          balance = (balance + M) * (1 + i);
        }
        interest = balance - totalPrincipal;
      }
    }

    var tax = interest * (taxRate / 100);
    var netInterest = interest - tax;

    return {
      mode: mode,
      months: months,
      annualRatePct: annual,
      compound: compound,
      taxRatePct: taxRate,
      totalPrincipal: Math.round(totalPrincipal),
      grossInterest: Math.round(interest),
      tax: Math.round(tax),
      netInterest: Math.round(netInterest),
      maturityAmount: Math.round(totalPrincipal + netInterest)
    };
  }

  /* ------------------------------------------------------------------ */

  return {
    floorWon: floorWon,
    roundHalfUp: roundHalfUp,
    brokerageFee: brokerageFee,
    leaseBaseAmount: leaseBaseAmount,
    acquisitionTax: acquisitionTax,
    housingBaseRate: housingBaseRate,
    loan: loan,
    savings: savings,
    DEFAULT_TAX_RATE: DEFAULT_TAX_RATE,
    tables: { SALE: SALE_TABLE, LEASE: LEASE_TABLE }
  };
});
