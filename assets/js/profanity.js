/* Yanfa3 — the one place the app asks "is this word blocked?".
   The word list itself is profanity.global.js (window.ProfanityFilter), loaded
   before this file. Swap that file and every call site keeps working; if it is
   missing or throws, the small list below still catches the worst of it. */

(function () {
  'use strict';

  var FALLBACK = ['كلب', 'حمار', 'غبي', 'حقير', 'خرا', 'زفت', 'fuck', 'shit', 'bitch', 'idiot'];

  function engine() {
    var f = window.ProfanityFilter;
    return (f && typeof f.findProfanity === 'function') ? f : null;
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function fallbackHas(text) {
    var t = String(text || '').toLowerCase();
    return FALLBACK.some(function (w) { return t.indexOf(w) !== -1; });
  }

  function fallbackMask(text) {
    var out = String(text || '');
    FALLBACK.forEach(function (w) {
      out = out.replace(new RegExp(escapeRe(w), 'gi'), function (m) {
        return new Array(m.length + 1).join('*');
      });
    });
    return out;
  }

  function has(text) {
    if (!text) return false;
    var f = engine();
    if (f) { try { return f.containsProfanity(text); } catch (e) { /* fall through */ } }
    return fallbackHas(text);
  }

  function mask(text) {
    if (!text) return '';
    var f = engine();
    if (f) { try { return f.maskProfanity(text); } catch (e) { /* fall through */ } }
    return fallbackMask(text);
  }

  window.Yanfa3Filter = {
    has: has,
    mask: mask,
    ready: function () { return !!engine(); },
    words: function () { var f = engine(); return f ? f.PROFANITY.length : FALLBACK.length; }
  };
})();
