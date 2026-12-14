/* site.js — 공통 동작: 언어 전환, 연락처, 광고 슬롯, 무료 체크리스트 신청 */
(function () {
  'use strict';

  var CFG = window.SITE_CONFIG || {};
  var STORE_KEY = 'moneycalc.lang';

  function readStoredLang() {
    try { return localStorage.getItem(STORE_KEY); } catch (e) { return null; }
  }
  function storeLang(lang) {
    try { localStorage.setItem(STORE_KEY, lang); } catch (e) { /* 저장 못 해도 동작은 유지 */ }
  }

  function initialLang() {
    var fromUrl = new URLSearchParams(location.search).get('lang');
    if (fromUrl === 'en' || fromUrl === 'ko') return fromUrl;
    var stored = readStoredLang();
    if (stored === 'en' || stored === 'ko') return stored;
    // 브라우저 언어가 영어권이고 한국어가 아니면 영어로 시작
    var nav = (navigator.language || 'ko').toLowerCase();
    return nav.indexOf('ko') === 0 ? 'ko' : (nav.indexOf('en') === 0 ? 'en' : 'ko');
  }

  function initLang() {
    if (!window.I18N) return;
    document.querySelectorAll('.lang-switch button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var lang = btn.getAttribute('data-lang');
        I18N.apply(lang);
        storeLang(lang);
        var url = new URL(location.href);
        url.searchParams.set('lang', lang);
        history.replaceState(null, '', url.toString());
      });
    });
    I18N.apply(initialLang());
  }

  function initContact() {
    var email = (CFG.contactEmail || '').trim();
    if (!email) return;
    var link = document.getElementById('contactEmailLink');
    if (link) {
      link.textContent = email;
      link.setAttribute('href', 'mailto:' + email);
    }
    document.querySelectorAll('[data-contact-email]').forEach(function (el) {
      el.textContent = email;
    });
  }

  function initAds() {
    var client = (CFG.adsenseClient || '').trim();
    if (!client) {                            // 게시자 ID가 없으면 빈 광고 자리를 숨긴다
      document.querySelectorAll('.ad-slot').forEach(function (box) { box.hidden = true; });
      return;
    }
    if (!/^ca-pub-\d{16}$/.test(client)) return;

    if (!document.querySelector('script[src*="adsbygoogle.js"]')) {  // <head>에 정적 스니펫이 있으면 그대로 쓴다
      var script = document.createElement('script');
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(client);
      document.head.appendChild(script);
    }

    var slots = CFG.adsenseSlots || {};
    document.querySelectorAll('.ad-slot[data-ad-slot]').forEach(function (box) {
      var key = box.getAttribute('data-ad-slot');
      var slotId = slots[key];
      if (!slotId) { box.hidden = true; return; }   // 슬롯 ID가 없으면 빈 광고 자리를 숨긴다
      var ins = document.createElement('ins');
      ins.className = 'adsbygoogle';
      ins.style.display = 'block';
      ins.setAttribute('data-ad-client', client);
      ins.setAttribute('data-ad-slot', String(slotId));
      ins.setAttribute('data-ad-format', 'auto');
      ins.setAttribute('data-full-width-responsive', 'true');
      box.textContent = '';
      box.appendChild(ins);
      box.setAttribute('data-filled', 'true');
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    });
  }

  function initAffiliates() {
    var slots = CFG.affiliateSlots || {};
    document.querySelectorAll('.affiliate-slot[data-affiliate]').forEach(function (box) {
      var item = slots[box.getAttribute('data-affiliate')];
      if (!item || !item.href || !item.label) return;   // 값이 없으면 자리를 비워 둔다
      box.textContent = '';
      var link = document.createElement('a');
      link.href = item.href;
      link.rel = 'noopener sponsored';
      link.target = '_blank';
      link.textContent = item.label;
      box.appendChild(link);
      if (item.note) {
        var note = document.createElement('small');
        note.textContent = item.note;
        box.appendChild(note);
      }
      box.hidden = false;
    });
  }

  /* 무료 체크리스트 신청 폼 — 구글 폼(formResponse)으로 바로 보내고, 신청 직후 체크리스트를 연다 */
  function initLeadForm() {
    var form = document.getElementById('leadForm');
    if (!form) return;
    var msg = document.getElementById('leadMsg');
    var fields = document.getElementById('leadFields');
    var done = document.getElementById('leadDone');
    var email = form.querySelector('input[type="email"]');
    var consent = form.querySelector('input[type="checkbox"]');

    function fail(text) {
      if (msg) { msg.textContent = text; msg.classList.remove('ok'); }
    }

    form.addEventListener('submit', function (ev) {
      var value = email ? email.value.trim() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
        ev.preventDefault();
        fail('이메일 주소를 정확히 입력해 주세요.');
        if (email) email.focus();
        return;
      }
      if (!consent || !consent.checked) {
        ev.preventDefault();
        fail('개인정보 수집·이용에 동의해 주세요.');
        if (consent) consent.focus();
        return;
      }
      if (email) email.value = value;
      /* 기본 동작(iframe 으로 POST)은 그대로 두고, 화면만 체크리스트 안내로 바꾼다 */
      if (msg) { msg.textContent = '신청을 보내고 있어요…'; msg.classList.add('ok'); }
      window.setTimeout(function () {
        if (fields) fields.hidden = true;
        if (done) {
          done.hidden = false;
          var open = done.querySelector('a');
          if (open) open.focus();
        }
        if (msg) { msg.textContent = ''; msg.classList.remove('ok'); }
      }, 650);
    });
  }

  function init() {
    document.documentElement.setAttribute('data-js', 'on');
    initLang();
    initContact();
    initAds();
    initAffiliates();
    initLeadForm();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
