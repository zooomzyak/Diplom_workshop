/* ─────────────────────────────────────────────────────────────────────────
   Общее ядро калькуляторов «Дипломной мастерской».

   Подключается ОБЕИМИ версиями одним тегом:  <script src="/calc-core.js">
     • полный калькулятор  →  /calculator/  (React, calculator/app.js)
     • мини-калькулятор    →  лендинг        (vanilla JS в index.html)

   Здесь живут ОБЩИЕ данные (типы работ, месяцы, промо, URL Apps Script)
   и чистые функции цены. Правишь цифру/формулу здесь — меняется сразу в обеих
   версиях. UI у каждой версии свой и остаётся в своих файлах.

   В браузере кладётся в window.DWCalc; в Node экспортируется через module.exports
   (для юнит-тестов цены).
   ───────────────────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  // 6 основных типов работ. Одни и те же в обоих калькуляторах.
  var WORKS = [
    { key: 'course',     name: 'Курсовая работа',          base: 10000,  complexity: 4,   defaultPages: 35,  minPages: 15,  maxPages: 80,  deadlineUnit: 'days' },
    { key: 'bachelor',   name: 'Бакалаврская ВКР',         base: 15000,  complexity: 12,  defaultPages: 60,  minPages: 30,  maxPages: 120, deadlineUnit: 'days' },
    { key: 'master',     name: 'Магистерская ВКР',         base: 25000,  complexity: 18,  defaultPages: 80,  minPages: 50,  maxPages: 150, deadlineUnit: 'days' },
    { key: 'retraining', name: 'Переподготовка ВКР',       base: 10000,  complexity: 8,   defaultPages: 35,  minPages: 25,  maxPages: 70,  deadlineUnit: 'days' },
    { key: 'phd',        name: 'Кандидатская диссертация', base: 100000, complexity: 100, defaultPages: 150, minPages: 100, maxPages: 250, deadlineUnit: 'months' },
    { key: 'doctor',     name: 'Докторская диссертация',   base: 500000, complexity: 250, defaultPages: 300, minPages: 200, maxPages: 500, deadlineUnit: 'months' }
  ];

  // Месяц оформления заказа и сезонная скидка (%).
  var MONTHS = [
    { num: 1,  name: 'Январь',   short: 'Янв', discount: 0 },
    { num: 2,  name: 'Февраль',  short: 'Фев', discount: 20 },
    { num: 3,  name: 'Март',     short: 'Мар', discount: 20 },
    { num: 4,  name: 'Апрель',   short: 'Апр', discount: 10 },
    { num: 5,  name: 'Май',      short: 'Май', discount: 0 },
    { num: 6,  name: 'Июнь',     short: 'Июн', discount: 0 },
    { num: 7,  name: 'Июль',     short: 'Июл', discount: 20 },
    { num: 8,  name: 'Август',   short: 'Авг', discount: 20 },
    { num: 9,  name: 'Сентябрь', short: 'Сен', discount: 20 },
    { num: 10, name: 'Октябрь',  short: 'Окт', discount: 20 },
    { num: 11, name: 'Ноябрь',   short: 'Ноя', discount: 10 },
    { num: 12, name: 'Декабрь',  short: 'Дек', discount: 0 }
  ];

  var PROMO_CODE = 'DIPLOMA2026';
  var PROMO_DISCOUNT = 10;
  var APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxpMgh7uflqSwuhxEyxYWhNMShGx0IgTlmksWn2j-DQFUz9ZFr3M0GbMkb9GNwat3jK/exec';

  // Работы без сезонной скидки (диссертации: дорогой чек, торг за сезон неуместен).
  var SEASON_FREE_KEYS = ['phd', 'doctor'];
  function isSeasonFree(workKey) {
    return SEASON_FREE_KEYS.indexOf(workKey) !== -1;
  }

  // ── Хелперы вывода ──
  function formatPrice(n) {
    return Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' ');
  }
  function plural(n, forms) {
    var a = Math.abs(n);
    var m10 = a % 10, m100 = a % 100;
    if (m100 >= 11 && m100 <= 14) return forms[2];
    if (m10 === 1) return forms[0];
    if (m10 >= 2 && m10 <= 4) return forms[1];
    return forms[2];
  }

  // ── Формулы цены ──

  // Базовая цена и сложность позиции: ставка × √(объём / дефолт).
  // pages зажимается в [minPages, maxPages] работы. Возвращает {price, complexity, pages}.
  function workPrice(work, pages) {
    var min = work.minPages != null ? work.minPages : 1;
    var max = work.maxPages != null ? work.maxPages : Infinity;
    var p = Math.max(min, Math.min(max, pages));
    var k = Math.sqrt(p / work.defaultPages);
    return { price: work.base * k, complexity: work.complexity * k, pages: p };
  }

  // Наценка за срочность по отношению сложность/срок(в днях).
  // Ступени: <1 комфортно (0%), ≤1.5 ускоренно (+30%), ≤2 интенсивно (+60%), иначе форсированно (+100%).
  // Возвращает {percent, level, label, ratio}.
  function urgency(complexity, daysEff) {
    if (!(complexity > 0 && daysEff > 0)) {
      return { percent: 0, level: 0, label: 'комфортно', ratio: 0 };
    }
    var ratio = complexity / daysEff;
    if (ratio < 1.0)  return { percent: 0,   level: 0, label: 'комфортно',    ratio: ratio };
    if (ratio <= 1.5) return { percent: 30,  level: 1, label: 'ускоренно',    ratio: ratio };
    if (ratio <= 2.0) return { percent: 60,  level: 2, label: 'интенсивно',   ratio: ratio };
    return { percent: 100, level: 3, label: 'форсированно', ratio: ratio };
  }

  // Сезонная скидка (%) за месяц оформления. Для диссертаций всегда 0.
  function seasonDiscount(monthNum, workKey) {
    if (isSeasonFree(workKey)) return 0;
    var m = MONTHS.find(function (x) { return x.num === monthNum; });
    return m ? m.discount : 0;
  }

  // Промокод. Серверный список приоритетнее, иначе локальный DIPLOMA2026.
  // Значение > 100 — разовая скидка в ₽; ≤ 100 — процент.
  // Возвращает {ok, isAmount, discount, amount, raw, code}.
  function resolvePromo(codeRaw, serverPromos) {
    var code = (codeRaw || '').trim().toUpperCase();
    var ok = false, raw = 0;
    if (code) {
      if (serverPromos && Object.keys(serverPromos).length > 0) {
        if (serverPromos[code] !== undefined) { ok = true; raw = Number(serverPromos[code]) || 0; }
      } else if (code === PROMO_CODE) {
        ok = true; raw = PROMO_DISCOUNT;
      }
    }
    var isAmount = raw > 100;
    return {
      ok: ok,
      isAmount: isAmount,
      discount: isAmount ? 0 : raw,  // в процентах
      amount: isAmount ? raw : 0,    // в рублях
      raw: raw,
      code: code
    };
  }

  // Применяет наценку/скидки к сумме. modifier = urgency − season − promoDiscount (%).
  // Возвращает {modifier, finalPrice}.
  function priceWithModifiers(total, urgencyPct, seasonPct, promoDiscount, promoAmount) {
    var modifier = urgencyPct - seasonPct - promoDiscount;
    var finalPrice = Math.max(0, total * (1 + modifier / 100) - (promoAmount || 0));
    return { modifier: modifier, finalPrice: finalPrice };
  }

  var DWCalc = {
    WORKS: WORKS,
    MONTHS: MONTHS,
    PROMO_CODE: PROMO_CODE,
    PROMO_DISCOUNT: PROMO_DISCOUNT,
    APPS_SCRIPT_URL: APPS_SCRIPT_URL,
    SEASON_FREE_KEYS: SEASON_FREE_KEYS,
    isSeasonFree: isSeasonFree,
    formatPrice: formatPrice,
    plural: plural,
    workPrice: workPrice,
    urgency: urgency,
    seasonDiscount: seasonDiscount,
    resolvePromo: resolvePromo,
    priceWithModifiers: priceWithModifiers
  };

  if (typeof window !== 'undefined') window.DWCalc = DWCalc;
  if (typeof module !== 'undefined' && module.exports) module.exports = DWCalc;
})();
