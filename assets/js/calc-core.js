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

  /* ------------------------------------------------------------------ *
   * 5) 전세대출 (이자·보증료)
   * ------------------------------------------------------------------ */

  /**
   * @param {Object} o
   * @param {number} o.principal          대출금액
   * @param {number} o.annualRatePct      연 이자율(%)
   * @param {number} o.months             기간(개월)
   * @param {'interestOnly'|'equal'} [o.method]  만기일시(이자만) / 원리금균등
   * @param {number} [o.guaranteeRatePct] 보증료율(연 %)
   */
  function jeonseLoan(o) {
    o = o || {};
    var P = isPositiveNumber(o.principal) ? o.principal : 0;
    var annual = isFinite(o.annualRatePct) ? Math.max(0, o.annualRatePct) : 0;
    var months = Math.max(1, Math.round(isPositiveNumber(o.months) ? o.months : 12));
    var guaranteePct = isFinite(o.guaranteeRatePct) ? Math.max(0, o.guaranteeRatePct) : 0;
    var method = o.method === 'equal' ? 'equal' : 'interestOnly';

    var r = annual / 12 / 100;
    var gr = guaranteePct / 12 / 100;

    var monthlyInterest = P * r;
    var monthlyGuarantee = P * gr;

    // 같은 조건을 원리금균등으로 갚았을 때
    var equalPlan = loan({ principal: P, annualRatePct: annual, months: months, method: 'equal' });

    var totalInterest = method === 'equal' ? equalPlan.totalInterest : Math.round(monthlyInterest * months);
    var totalGuarantee = Math.round(monthlyGuarantee * months);
    var monthlyPayment = method === 'equal'
      ? Math.round(equalPlan.monthlyFirst + monthlyGuarantee)
      : Math.round(monthlyInterest + monthlyGuarantee);

    return {
      principal: P,
      annualRatePct: annual,
      months: months,
      method: method,
      guaranteeRatePct: guaranteePct,
      monthlyInterest: Math.round(monthlyInterest),
      monthlyGuarantee: Math.round(monthlyGuarantee),
      monthlyPayment: monthlyPayment,
      annualInterest: Math.round(monthlyInterest * 12),
      totalInterest: totalInterest,
      totalGuarantee: totalGuarantee,
      totalCost: totalInterest + totalGuarantee,
      equalMonthly: Math.round(equalPlan.monthlyFirst),
      equalTotalInterest: equalPlan.totalInterest,
      equalTotalPayment: equalPlan.totalPayment,
      interestOnlyMonthly: Math.round(monthlyInterest + monthlyGuarantee),
      interestOnlyTotalInterest: Math.round(monthlyInterest * months)
    };
  }

  /* ------------------------------------------------------------------ *
   * 6) 전월세 전환 (보증금 ↔ 월세)
   * ------------------------------------------------------------------ */

  var DEFAULT_BASE_RATE = 3.25; // 한국은행 기준금리 (2026.11.26 인상, 2026.12 기준)
  var RENT_CONVERSION_MARGIN = 2.0; // 주택임대차보호법 시행령 — 기준금리 + 2%p

  /**
   * 보증금을 낮추면 그만큼 월세가 올라간다. (보증금 차액 × 전환율 ÷ 12)
   * @param {Object} o
   * @param {number} o.deposit        현재 보증금
   * @param {number} o.monthlyRent    현재 월세
   * @param {number} o.newDeposit     바꿀 보증금
   * @param {number} o.annualRatePct  전환율(연 %)
   * @param {number} [o.baseRatePct]  기준금리(연 %)
   */
  function rentConversion(o) {
    o = o || {};
    var deposit = isPositiveNumber(o.deposit) ? o.deposit : 0;
    var rent = isPositiveNumber(o.monthlyRent) ? o.monthlyRent : 0;
    var newDeposit = isFinite(o.newDeposit) ? Math.max(0, o.newDeposit) : 0;
    var rate = isFinite(o.annualRatePct) ? Math.max(0, o.annualRatePct) : 0;
    var baseRate = isFinite(o.baseRatePct) ? Math.max(0, o.baseRatePct) : DEFAULT_BASE_RATE;

    var r = rate / 100;
    var legalCap = baseRate + RENT_CONVERSION_MARGIN;

    var diff = deposit - newDeposit;           // 보증금을 낮춘 금액(음수면 올린 것)
    var monthlyDelta = diff * r / 12;          // 그만큼 붙는(빠지는) 월세
    var newRent = Math.max(0, rent + monthlyDelta);

    var twoYearNow = deposit + rent * 24;
    var twoYearNew = newDeposit + newRent * 24;
    var per10m = 10000000 * r / 12;

    // 보증금을 얼마나 낮추면 월세가 얼마가 되는지 비교표
    var cuts = [0, 5000000, 10000000, 20000000, 30000000];
    var options = [];
    for (var i = 0; i < cuts.length; i++) {
      var cut = Math.min(cuts[i], deposit);
      var d = deposit - cut;
      var mr = rent + cut * r / 12;
      options.push({
        cut: cut,
        deposit: d,
        monthlyRent: Math.round(mr),
        twoYear: Math.round(d + mr * 24)
      });
    }

    return {
      deposit: deposit,
      monthlyRent: rent,
      newDeposit: newDeposit,
      annualRatePct: rate,
      baseRatePct: baseRate,
      legalCap: legalCap,
      overCap: rate > legalCap + 1e-9,
      depositDiff: diff,
      monthlyDelta: Math.round(monthlyDelta),
      newRent: Math.round(newRent),
      per10m: Math.round(per10m),
      twoYearNow: Math.round(twoYearNow),
      twoYearNew: Math.round(twoYearNew),
      twoYearDiff: Math.round(twoYearNew - twoYearNow),
      options: options
    };
  }

  /* ------------------------------------------------------------------ *
   * 7) 부가가치세
   * ------------------------------------------------------------------ */

  // 간이과세자 업종별 부가가치율 (부가가치세법 시행령 제111조②)
  var SIMPLE_VAT_SECTORS = [
    { key: 'retail', rate: 0.15, label: '소매업·음식점업' },
    { key: 'manufacture', rate: 0.20, label: '제조업·농림어업' },
    { key: 'lodging', rate: 0.25, label: '숙박업' },
    { key: 'construction', rate: 0.30, label: '건설업·운수창고업·정보통신업' },
    { key: 'finance', rate: 0.40, label: '금융·보험·전문과학기술·부동산' },
    { key: 'other', rate: 0.30, label: '그 밖의 서비스업' }
  ];
  var SIMPLE_VAT_EXEMPT_LIMIT = 48000000; // 과세기간 공급대가 4,800만 원 미만 — 납부의무 면제

  /**
   * @param {Object} o
   * @param {'general'|'simplified'} o.type
   * @param {number} o.sales            매출액
   * @param {number} [o.purchases]      매입액(세금계산서 수취분)
   * @param {boolean} [o.salesInclusive]     매출액이 부가세 포함인지 (기본 true)
   * @param {boolean} [o.purchasesInclusive] 매입액이 부가세 포함인지 (기본 true)
   * @param {string} [o.sector]         간이과세 업종 키
   */
  function vat(o) {
    o = o || {};
    var type = o.type === 'simplified' ? 'simplified' : 'general';
    var sales = isPositiveNumber(o.sales) ? o.sales : 0;
    var purchases = isPositiveNumber(o.purchases) ? o.purchases : 0;
    var salesIncl = o.salesInclusive !== false;
    var purchIncl = o.purchasesInclusive !== false;
    var sectorRate = 0.15;
    if (type === 'simplified') {
      for (var i = 0; i < SIMPLE_VAT_SECTORS.length; i++) {
        if (SIMPLE_VAT_SECTORS[i].key === o.sector) { sectorRate = SIMPLE_VAT_SECTORS[i].rate; break; }
      }
    }

    if (type === 'general') {
      var supply = salesIncl ? sales / 1.1 : sales;
      var purchaseSupply = purchIncl ? purchases / 1.1 : purchases;
      var outputTax = floorWon(supply * 0.1);
      var inputTax = floorWon(purchaseSupply * 0.1);
      var payable = outputTax - inputTax;
      return {
        type: type,
        sales: sales,
        salesInclusive: salesIncl,
        supply: Math.round(supply),
        outputTax: outputTax,
        purchases: purchases,
        purchaseSupply: Math.round(purchaseSupply),
        inputTax: inputTax,
        payable: payable,
        finalPayable: Math.max(0, payable),
        refund: Math.max(0, -payable),
        exempt: false,
        sectorRate: 0,
        effectiveRate: supply > 0 ? Math.max(0, payable) / supply : 0
      };
    }

    // 간이과세자: 공급대가 × 업종별 부가가치율 × 10% − 매입 공급대가 × 0.5%
    var salesTotal = salesIncl ? sales : sales * 1.1;
    var purchaseTotal = purchIncl ? purchases : purchases * 1.1;
    var grossTax = floorWon(salesTotal * sectorRate * 0.1);
    var purchaseCredit = floorWon(purchaseTotal * 0.005);
    var net = grossTax - purchaseCredit;
    var exempt = salesTotal < SIMPLE_VAT_EXEMPT_LIMIT;

    return {
      type: type,
      sales: sales,
      salesInclusive: salesIncl,
      supply: Math.round(salesTotal),
      outputTax: grossTax,
      purchases: purchases,
      purchaseSupply: Math.round(purchaseTotal),
      inputTax: purchaseCredit,
      payable: net,
      finalPayable: exempt ? 0 : Math.max(0, net),
      refund: 0,
      exempt: exempt,
      sectorRate: sectorRate,
      effectiveRate: salesTotal > 0 ? (exempt ? 0 : Math.max(0, net)) / salesTotal : 0
    };
  }

  /* ------------------------------------------------------------------ *
   * 8) 4대보험 (2026년 근로자 부담)
   * ------------------------------------------------------------------ */

  var INSURANCE_2026 = {
    pension: 0.0475,          // 국민연금 9.5% 중 근로자 4.75%
    health: 0.03595,          // 건강보험 7.19% 중 근로자 3.595%
    longTermCareOfHealth: 0.1314, // 장기요양 = 건강보험료의 13.14%
    employment: 0.009,        // 고용보험 실업급여 1.8% 중 근로자 0.9%
    pensionBaseMin: 410000,   // 기준소득월액 하한 (2026.7~2027.6)
    pensionBaseMax: 6590000   // 기준소득월액 상한
  };

  /** 월 보수(비과세 제외) 기준 4대보험 근로자 부담 */
  function monthlyInsurance(monthlyTaxable) {
    var base = Math.max(0, Math.floor((isFinite(monthlyTaxable) ? monthlyTaxable : 0) / 1000) * 1000);
    var pensionBase = Math.min(Math.max(base, INSURANCE_2026.pensionBaseMin), INSURANCE_2026.pensionBaseMax);
    var pension = floorWon(pensionBase * INSURANCE_2026.pension);
    var health = floorWon(base * INSURANCE_2026.health);
    var care = floorWon(health * INSURANCE_2026.longTermCareOfHealth);
    var employment = floorWon(base * INSURANCE_2026.employment);
    return {
      pension: pension,
      health: health,
      care: care,
      employment: employment,
      total: pension + health + care + employment
    };
  }

  /* ------------------------------------------------------------------ *
   * 9) 근로소득세 (2026년 귀속)
   * ------------------------------------------------------------------ */

  /** 근로소득공제 — 구간별 70·40·15·5·2%, 한도 2,000만 원 */
  function earnedIncomeDeduction(gross) {
    if (gross <= 5000000) return gross * 0.7;
    if (gross <= 15000000) return 3500000 + (gross - 5000000) * 0.4;
    if (gross <= 45000000) return 7500000 + (gross - 15000000) * 0.15;
    if (gross <= 100000000) return 12000000 + (gross - 45000000) * 0.05;
    return Math.min(20000000, 14750000 + (gross - 100000000) * 0.02);
  }

  /** 기본세율 6~45% (소득세법 제55조) */
  function basicIncomeTax(base) {
    if (base <= 14000000) return base * 0.06;
    if (base <= 50000000) return base * 0.15 - 1260000;
    if (base <= 88000000) return base * 0.24 - 5760000;
    if (base <= 150000000) return base * 0.35 - 15440000;
    if (base <= 300000000) return base * 0.38 - 19940000;
    if (base <= 500000000) return base * 0.40 - 25940000;
    if (base <= 1000000000) return base * 0.42 - 35940000;
    return base * 0.45 - 65940000;
  }

  /** 신용카드 등 소득공제 — 총급여 25% 초과분, 신용 15%·체크/현금 30%, 기본한도 */
  function cardDeduction(gross, creditUse, debitUse, children) {
    var credit = isPositiveNumber(creditUse) ? creditUse : 0;
    var debit = isPositiveNumber(debitUse) ? debitUse : 0;
    var kids = Math.max(0, parseInt(children, 10) || 0);
    var total = credit + debit;
    var excess = Math.max(0, total - gross * 0.25);
    var u1 = Math.min(credit, excess);
    var u2 = Math.min(debit, excess - u1);
    var raw = u1 * 0.15 + u2 * 0.30;
    var limit = gross <= 70000000
      ? Math.min(4000000, 3000000 + kids * 500000)
      : Math.min(3000000, 2500000 + kids * 250000);
    return Math.min(raw, limit);
  }

  /**
   * 연말정산 간단 계산 (2026년 귀속)
   * @param {Object} o
   * @param {number} o.grossSalary       총급여(연)
   * @param {number} [o.dependents]      부양가족 수(본인 제외)
   * @param {number} [o.children]        자녀 수(부양가족에 포함)
   * @param {number} [o.insuranceAnnual] 4대보험 근로자 부담 연간 합계
   * @param {number} [o.creditCard]      신용카드 사용액
   * @param {number} [o.debitCard]       체크카드·현금영수증 사용액
   * @param {number} [o.pension]         연금저축+IRP 납입액
   * @param {number} [o.medical]         의료비
   * @param {number} [o.education]       교육비
   * @param {number} [o.rent]            월세액(연)
   * @param {number} [o.prepaid]         기납부 세액(국세+지방세)
   */
  function yearEndTax(o) {
    o = o || {};
    var gross = isPositiveNumber(o.grossSalary) ? o.grossSalary : 0;
    var children = Math.max(0, parseInt(o.children, 10) || 0);
    // 자녀는 부양가족에 포함되므로, 부양가족 수가 자녀 수보다 작게 들어와도 자녀 수까지는 인정한다.
    var dependents = Math.max(children, Math.max(0, parseInt(o.dependents, 10) || 0));
    var insurance;
    if (isFinite(o.insuranceAnnual)) {
      insurance = Math.max(0, o.insuranceAnnual);
    } else {
      // 입력이 없으면 총급여로 4대보험료(근로자 부담)를 추정해 소득공제에 넣는다.
      insurance = monthlyInsurance(gross / 12).total * 12;
    }

    var earnedDeduction = earnedIncomeDeduction(gross);
    var earnedIncome = Math.max(0, gross - earnedDeduction);

    var personal = 1500000 * (1 + dependents);
    var card = cardDeduction(gross, o.creditCard, o.debitCard, children);
    var deductionTotal = Math.min(earnedIncome, personal + insurance + card);
    var taxBase = Math.max(0, Math.floor((earnedIncome - deductionTotal) / 1000) * 1000);
    var calculated = floorWon(basicIncomeTax(taxBase));

    // 근로소득세액공제
    var workCalc = calculated <= 1300000
      ? calculated * 0.55
      : 715000 + (calculated - 1300000) * 0.3;
    var workLimit;
    if (gross <= 33000000) workLimit = 740000;
    else if (gross <= 70000000) workLimit = Math.max(660000, 740000 - (gross - 33000000) * 0.008);
    else if (gross <= 120000000) workLimit = Math.max(500000, 660000 - (gross - 70000000) * 0.5);
    else workLimit = Math.max(200000, 500000 - (gross - 120000000) * 0.5);
    var workCredit = Math.max(0, Math.min(workCalc, workLimit));

    // 자녀세액공제
    var childCredit = 0;
    if (children === 1) childCredit = 250000;
    else if (children === 2) childCredit = 550000;
    else if (children >= 3) childCredit = 550000 + (children - 2) * 400000;

    // 연금계좌 세액공제 (연금저축 600만 + IRP 합산 900만 한도)
    var pensionIn = isPositiveNumber(o.pension) ? o.pension : 0;
    var pensionTarget = Math.min(pensionIn, 9000000);
    var pensionCredit = pensionTarget * (gross <= 55000000 ? 0.15 : 0.12);

    // 의료비 (총급여 3% 초과분, 일반 700만 한도, 15%)
    var medicalIn = isPositiveNumber(o.medical) ? o.medical : 0;
    var medicalCredit = Math.min(Math.max(0, medicalIn - gross * 0.03), 7000000) * 0.15;

    // 교육비 (취학 전·초·중·고 자녀 1명당 300만 한도, 15%)
    var eduIn = isPositiveNumber(o.education) ? o.education : 0;
    var eduCredit = Math.min(eduIn, 3000000 * Math.max(1, children)) * 0.15;

    // 월세 세액공제 (무주택 세대주, 1,000만 한도)
    var rentIn = isPositiveNumber(o.rent) ? o.rent : 0;
    var rentCredit = Math.min(rentIn, 10000000) * (gross <= 55000000 ? 0.17 : 0.15);

    var specialCredits = pensionCredit + medicalCredit + eduCredit + rentCredit;
    var standardCredit = specialCredits < 130000
      ? Math.min(130000, calculated)
      : 0;
    var creditTotal = Math.min(calculated, workCredit + childCredit + specialCredits + standardCredit);
    var determined = Math.max(0, calculated - creditTotal);
    var local = floorWon(determined * 0.1);

    var prepaid = isFinite(o.prepaid) ? Math.max(0, o.prepaid) : 0;
    var totalTax = determined + local;

    return {
      grossSalary: gross,
      dependents: dependents,
      children: children,
      insuranceAnnual: insurance,
      earnedDeduction: Math.round(earnedDeduction),
      earnedIncome: Math.round(earnedIncome),
      personal: personal,
      cardDeduction: Math.round(card),
      deductionTotal: Math.round(deductionTotal),
      taxBase: taxBase,
      calculatedTax: calculated,
      workCredit: Math.round(workCredit),
      childCredit: childCredit,
      pensionCredit: Math.round(pensionCredit),
      medicalCredit: Math.round(medicalCredit),
      eduCredit: Math.round(eduCredit),
      rentCredit: Math.round(rentCredit),
      specialCredits: Math.round(specialCredits),
      standardCredit: Math.round(standardCredit),
      creditTotal: Math.round(creditTotal),
      determinedTax: determined,
      localTax: local,
      totalTax: totalTax,
      prepaid: prepaid,
      refund: prepaid - totalTax, // 양수면 환급, 음수면 추가 납부
      effectiveRate: gross > 0 ? totalTax / gross : 0
    };
  }

  /**
   * 월급 실수령액 (2026년 4대보험 + 연말정산 기준 소득세 추정)
   * @param {Object} o
   * @param {number} o.monthlySalary   세전 월급 (또는 연봉÷12)
   * @param {number} [o.nonTaxable]    월 비과세액 (식대 등)
   * @param {number} [o.dependents]    부양가족 수(본인 제외)
   * @param {number} [o.children]      자녀 수
   */
  function netSalary(o) {
    o = o || {};
    var monthly = isPositiveNumber(o.monthlySalary) ? o.monthlySalary : 0;
    var nonTaxable = isFinite(o.nonTaxable) ? Math.max(0, Math.min(o.nonTaxable, monthly)) : 0;
    var taxableMonthly = Math.max(0, monthly - nonTaxable);

    var ins = monthlyInsurance(taxableMonthly);
    var insuranceAnnual = ins.total * 12;

    var tax = yearEndTax({
      grossSalary: taxableMonthly * 12,
      dependents: o.dependents,
      children: o.children,
      insuranceAnnual: insuranceAnnual,
      prepaid: 0
    });

    var monthlyIncomeTax = Math.round(tax.determinedTax / 12);
    var monthlyLocalTax = Math.round(tax.localTax / 12);
    var totalDeduction = ins.total + monthlyIncomeTax + monthlyLocalTax;
    var net = monthly - totalDeduction;

    return {
      monthlySalary: monthly,
      nonTaxable: nonTaxable,
      taxableMonthly: taxableMonthly,
      pension: ins.pension,
      health: ins.health,
      care: ins.care,
      employment: ins.employment,
      insuranceTotal: ins.total,
      incomeTax: monthlyIncomeTax,
      localTax: monthlyLocalTax,
      totalDeduction: totalDeduction,
      net: net,
      annualNet: Math.round(net * 12),
      deductionRate: monthly > 0 ? totalDeduction / monthly : 0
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
    jeonseLoan: jeonseLoan,
    rentConversion: rentConversion,
    vat: vat,
    yearEndTax: yearEndTax,
    netSalary: netSalary,
    monthlyInsurance: monthlyInsurance,
    earnedIncomeDeduction: earnedIncomeDeduction,
    basicIncomeTax: basicIncomeTax,
    DEFAULT_TAX_RATE: DEFAULT_TAX_RATE,
    DEFAULT_BASE_RATE: DEFAULT_BASE_RATE,
    RENT_CONVERSION_MARGIN: RENT_CONVERSION_MARGIN,
    SIMPLE_VAT_SECTORS: SIMPLE_VAT_SECTORS,
    SIMPLE_VAT_EXEMPT_LIMIT: SIMPLE_VAT_EXEMPT_LIMIT,
    INSURANCE_2026: INSURANCE_2026,
    tables: { SALE: SALE_TABLE, LEASE: LEASE_TABLE }
  };
});
