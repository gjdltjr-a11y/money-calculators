/* print-report.js — 계산 결과를 A4 한 장짜리 PDF·인쇄물로 저장한다.
 *
 * 각 계산기(.calc)의 결과 패널(.result) 아래에 "📄 결과 PDF 저장 · 인쇄" 버튼을 붙이고,
 * 클릭하면 그 계산기의 입력값 + 계산 결과 + 계산 일시를 한 장으로 정리해 인쇄 창을 연다.
 * 인쇄 창에서 대상을 'PDF로 저장'으로 고르면 파일로 남는다.
 * 화면 구조가 달라도 계산기 단위(.calc > form + .result)만 맞으면 동작한다.
 */
(function () {
  'use strict';

  var SITE_NAME = '머니계산소';
  var PRINT_CLASS = 'print-report-mode';
  var reportEl = null;

  function text(el) {
    return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  function el(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  /* 결과 패널과 짝이 맞는 입력 폼 — 탭으로 나뉜 계산기는 같은 패널 안의 폼을 쓴다 */
  function formFor(article, resultEl) {
    var panel = resultEl ? resultEl.closest('.panel') : null;
    if (panel && panel.querySelector('form')) return panel.querySelector('form');
    var body = resultEl ? resultEl.closest('.calc-body') : null;
    if (body && body.querySelector('form')) return body.querySelector('form');
    return article.querySelector('form');
  }

  /* 입력값: <div class="field"> 안의 label + 입력 컨트롤 + 단위 */
  function readInputs(form) {
    var rows = [];
    if (!form) return rows;

    function push(label, value) {
      if (!label) return;
      rows.push({ label: label, value: value || '—' });
    }

    Array.prototype.forEach.call(form.querySelectorAll('.field, label.check'), function (field) {
      var check = field.classList.contains('check') ? field.querySelector('input[type="checkbox"]') : null;
      if (check) {
        var checkLabel = text(field.querySelector('span')) || text(field);
        push(checkLabel, check.checked ? '예' : '아니오');
        return;
      }
      var label = text(field.querySelector('label'));
      var control = field.querySelector('input:not([type="hidden"]):not([type="checkbox"]), select, textarea');
      if (!label || !control) return;
      var value = '';
      if (control.tagName === 'SELECT') {
        value = text(control.options[control.selectedIndex]);
      } else {
        value = String(control.value || '').trim();
        var unit = text(field.querySelector('.input-wrap .unit'));
        var pair = field.querySelector('.input-wrap select');
        if (pair) value += text(pair.options[pair.selectedIndex]);
        if (unit) value += unit;
      }
      push(label, value);
    });
    return rows;
  }

  /* 결과: 큰 숫자(result-primary) + 항목별 표(result-rows) + 안내문(result-note) */
  function readResult(result) {
    var out = { primary: null, rows: [], notes: [] };
    if (!result) return out;

    var primary = result.querySelector('.result-primary');
    if (primary) {
      out.primary = {
        label: text(primary.querySelector('.k')),
        value: text(primary.querySelector('.v')),
        sub: text(primary.querySelector('.sub'))
      };
    }
    Array.prototype.forEach.call(result.querySelectorAll('.result-rows > div'), function (row) {
      var dt = text(row.querySelector('dt'));
      var dd = text(row.querySelector('dd'));
      if (dt && dd) out.rows.push({ label: dt, value: dd, total: row.classList.contains('total') });
    });
    Array.prototype.forEach.call(result.querySelectorAll('.result-note, .result-warn'), function (n) {
      var t = text(n);
      if (t && !n.hidden) out.notes.push(t);
    });
    return out;
  }

  function fmtNow() {
    var d = new Date();
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function reportTitle(article, result) {
    var h3 = article.querySelector('.calc-head h3');
    var base = h3 ? text(h3) : (document.querySelector('h1') ? text(document.querySelector('h1')) : document.title);
    // 탭으로 나뉜 계산기(중개보수/취득세)는 지금 보고 있는 탭 이름을 함께 적는다
    var panel = result ? result.closest('.panel') : null;
    if (panel && panel.id) {
      var tab = document.querySelector('[role="tab"][aria-controls="' + panel.id + '"]');
      var tabName = text(tab);
      if (tabName) base += ' · ' + tabName;
    }
    return base;
  }

  function reportChip(article) {
    return text(article.querySelector('.calc-head .chip'));
  }

  function buildReport(article, resultEl) {
    var result = readResult(resultEl);
    var title = reportTitle(article, resultEl);
    var chip = reportChip(article);
    var inputs = readInputs(formFor(article, resultEl));

    var root = el('div', 'pr-doc');
    root.id = 'printReport';

    var head = el('div', 'pr-head');
    var brand = el('div', 'pr-brand', SITE_NAME + ' — 무료 계산기');
    head.appendChild(brand);
    var when = el('div', 'pr-when', '계산 일시 ' + fmtNow());
    head.appendChild(when);
    root.appendChild(head);

    var h = el('h1', 'pr-title');
    h.appendChild(document.createTextNode(title));
    if (chip) {
      var badge = el('span', 'pr-chip', chip);
      h.appendChild(badge);
    }
    root.appendChild(h);

    if (result.primary && (result.primary.label || result.primary.value)) {
      var box = el('div', 'pr-highlight');
      box.appendChild(el('div', 'pr-highlight-label', result.primary.label));
      box.appendChild(el('div', 'pr-highlight-value', result.primary.value));
      if (result.primary.sub) box.appendChild(el('div', 'pr-highlight-sub', result.primary.sub));
      root.appendChild(box);
    }

    if (inputs.length) {
      root.appendChild(el('h2', 'pr-h2', '입력값'));
      var t1 = el('table', 'pr-table');
      var b1 = el('tbody');
      inputs.forEach(function (row) {
        var tr = el('tr');
        tr.appendChild(el('th', null, row.label));
        tr.appendChild(el('td', null, row.value));
        b1.appendChild(tr);
      });
      t1.appendChild(b1);
      root.appendChild(t1);
    }

    if (result.rows.length) {
      root.appendChild(el('h2', 'pr-h2', '계산 결과'));
      var t2 = el('table', 'pr-table');
      var b2 = el('tbody');
      result.rows.forEach(function (row) {
        var tr = el('tr', row.total ? 'pr-total' : null);
        tr.appendChild(el('th', null, row.label));
        tr.appendChild(el('td', null, row.value));
        b2.appendChild(tr);
      });
      t2.appendChild(b2);
      root.appendChild(t2);
    }

    if (result.notes.length) {
      var note = el('div', 'pr-note');
      result.notes.forEach(function (t) {
        note.appendChild(el('p', null, t));
      });
      root.appendChild(note);
    }

    var foot = el('div', 'pr-foot');
    foot.appendChild(el('p', null,
      '이 계산 결과는 2026년 현행 법령·고시의 표준 요율을 적용한 참고값입니다. 실제 금액은 시·도 조례, 개별 감면, 시가표준액, 금융기관 약정에 따라 달라질 수 있습니다.'));
    foot.appendChild(el('p', null, location.origin + location.pathname + ' · ' + SITE_NAME));
    root.appendChild(foot);

    return root;
  }

  function cleanup() {
    document.documentElement.classList.remove(PRINT_CLASS);
    document.body.classList.remove(PRINT_CLASS);
    if (reportEl && reportEl.parentNode) reportEl.parentNode.removeChild(reportEl);
    reportEl = null;
  }

  function printReport(article, resultEl) {
    cleanup();
    reportEl = buildReport(article, resultEl);
    document.body.appendChild(reportEl);
    document.documentElement.classList.add(PRINT_CLASS);
    document.body.classList.add(PRINT_CLASS);
    void reportEl.offsetHeight; // 레이아웃을 먼저 확정 — iOS·모바일에서 클릭 안에서 바로 인쇄되도록
    try {
      window.print();
    } catch (e) {
      cleanup();
    }
  }

  function addButton(article) {
    Array.prototype.forEach.call(article.querySelectorAll('.result'), function (result) {
      if (result.querySelector('.result-actions')) return;

      var bar = el('div', 'result-actions no-print');
      var btn = el('button', 'btn-pdf');
      btn.type = 'button';
      btn.textContent = '📄 결과 PDF 저장 · 인쇄';
      btn.title = '인쇄 창에서 대상을 "PDF로 저장"으로 고르면 한 장짜리 PDF가 됩니다';
      btn.addEventListener('click', function () { printReport(article, result); });
      bar.appendChild(btn);
      bar.appendChild(el('span', 'result-actions-hint', '인쇄 창에서 대상 ‘PDF로 저장’ 선택'));
      result.appendChild(bar);
    });
  }

  function init() {
    Array.prototype.forEach.call(document.querySelectorAll('.calc'), addButton);
  }

  window.addEventListener('afterprint', function () {
    // 인쇄(또는 PDF 저장)가 끝나면 화면을 원래대로 되돌린다
    window.setTimeout(cleanup, 300);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
