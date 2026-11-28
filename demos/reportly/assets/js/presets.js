/* Reportly demo — sample clients.
   All sample data is synthetic. No real business or person is represented. */
window.REPORTLY = window.REPORTLY || {};
(function (ns) {
  "use strict";

  var MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var KEYS = [];
  for (var y = 2025; y <= 2026; y++) {
    for (var m = 1; m <= 12; m++) KEYS.push(y + "-" + (m < 10 ? "0" + m : m));
  }

  function parseKey(key) {
    var parts = String(key || "").split("-");
    var year = parseInt(parts[0], 10);
    var month = parseInt(parts[1], 10);
    if (!year || !month || month < 1 || month > 12) return null;
    return { y: year, m: month };
  }

  function monthLabel(key) {
    var p = parseKey(key);
    return p ? MONTH_NAMES[p.m - 1] + " " + p.y : "";
  }

  function monthShort(key) {
    var p = parseKey(key);
    return p ? MONTH_SHORT[p.m - 1] : "";
  }

  function pad(n) { return n < 10 ? "0" + n : String(n); }

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Deterministic 24-month series, anchored so the end month is the
     latest month in KEYS. Values are synthetic but internally consistent:
     CTR is always derived from clicks and impressions. */
  function buildSeries(cfg) {
    var endIndex = KEYS.indexOf("2026-10");
    var rand = mulberry32(cfg.seed);
    return KEYS.map(function (key, i) {
      var p = parseKey(key);
      var t = i - endIndex;
      var seasonal = 1 + 0.055 * Math.sin(((p.m - 1) / 12) * Math.PI * 2 + 1.1);
      var noise = 1 + (rand() - 0.5) * 0.05;
      var clicks = Math.max(20, Math.round(cfg.base * Math.pow(1 + cfg.growth, t) * seasonal * noise));
      var impressions = Math.max(clicks, Math.round((clicks / (cfg.ctr / 100)) * (1 + (rand() - 0.5) * 0.06)));
      // Skip a random value so the two draws do not move in lockstep.
      rand();
      var position = Math.max(1, +(cfg.position - t * 0.055 + (rand() - 0.5) * 0.32).toFixed(1));
      return {
        key: key,
        clicks: clicks,
        impressions: impressions,
        ctr: +((clicks / impressions) * 100).toFixed(2),
        position: position
      };
    });
  }

  /* Rows are [label, clicks, ctrPercent, averagePosition].
     Impressions are derived so the table is internally consistent. */
  function rowsToTable(rows) {
    return rows.map(function (r) {
      var impressions = Math.max(0, Math.round(r[1] / (r[2] / 100)));
      return {
        label: r[0],
        clicks: r[1],
        impressions: impressions,
        ctr: +r[2].toFixed(2),
        position: r[3]
      };
    });
  }

  var PRESETS = {
    plumbing: {
      id: "plumbing",
      label: "Plumbing",
      client: "Northgate Plumbing & Drain",
      agency: "Fieldwork Digital",
      color: "#1f6f4a",
      series: buildSeries({ base: 1284, growth: 0.034, ctr: 4.09, position: 9.8, seed: 8137 }),
      comment:
        "Emergency pages did the heavy lifting this month. The service-page rewrite pushed three emergency-intent queries into the top five, and clicks from them are up 38% since September — those are the visitors who call.\n\nThe sewer line cost guide is still sitting at 8.4. Two internal links from the service pages should move it, and that is the first thing on next month's list.",
      queries: rowsToTable([
        ["emergency plumber portland", 218, 6.4, 3.2],
        ["water heater repair near me", 164, 5.1, 4.8],
        ["drain cleaning cost", 121, 3.8, 6.1],
        ["24 hour plumber portland", 96, 5.2, 4.1],
        ["sewer line replacement cost", 78, 2.9, 8.4],
        ["burst pipe repair", 64, 4.4, 5.7],
        ["hydro jetting service", 52, 2.6, 9.2],
        ["plumber near me open now", 47, 3.1, 7.8],
        ["water heater installation cost", 41, 2.2, 10.6],
        ["main water line repair", 34, 3.4, 6.9]
      ]),
      pages: rowsToTable([
        ["/emergency-plumbing/", 412, 4.8, 4.2],
        ["/services/water-heaters/", 268, 5.6, 5.1],
        ["/services/drain-cleaning/", 214, 3.2, 7.9],
        ["/blog/sewer-line-replacement-cost/", 146, 2.4, 11.3],
        ["/", 98, 1.9, 14.2],
        ["/service-areas/portland/", 76, 2.2, 12.6],
        ["/services/hydro-jetting/", 58, 2.8, 9.4],
        ["/about/", 22, 1.4, 18.1]
      ])
    },

    dental: {
      id: "dental",
      label: "Dental",
      client: "Brightwater Dental Studio",
      agency: "Harbor Lane Studio",
      color: "#0e7490",
      series: buildSeries({ base: 1462, growth: 0.028, ctr: 2.62, position: 8.4, seed: 2209 }),
      comment:
        "The South Austin location page is doing what we built it for: \"dentist near me\" impressions are up 24% and the page now takes 61% of new-patient clicks. Whitening and Invisalign queries both improved position without a content change, which suggests the internal linking pass is working.\n\nNext month: shorten the meta descriptions on the four service pages still under 3% CTR. That is the cheapest remaining win in the account.",
      queries: rowsToTable([
        ["dentist near me", 312, 4.2, 3.4],
        ["teeth whitening austin", 188, 5.8, 2.9],
        ["emergency dentist austin", 154, 6.1, 3.1],
        ["invisalign cost austin", 126, 3.4, 5.6],
        ["dental implants austin", 118, 2.8, 6.2],
        ["pediatric dentist austin", 92, 4.0, 4.7],
        ["dentist open saturday austin", 74, 3.6, 5.2],
        ["teeth cleaning near me", 66, 2.7, 7.8],
        ["cosmetic dentist austin", 51, 2.4, 8.1]
      ]),
      pages: rowsToTable([
        ["/", 486, 3.1, 4.8],
        ["/services/invisalign/", 264, 4.4, 3.9],
        ["/services/teeth-whitening/", 212, 4.9, 3.5],
        ["/locations/south-austin/", 186, 3.2, 6.1],
        ["/blog/dental-implant-cost/", 132, 2.1, 9.8],
        ["/new-patients/", 96, 2.6, 7.4],
        ["/services/emergency-dentistry/", 84, 3.8, 4.9],
        ["/team/", 18, 1.2, 16.4]
      ])
    },

    saas: {
      id: "saas",
      label: "SaaS",
      client: "Loopfeed",
      agency: "Northline Growth",
      color: "#4338ca",
      series: buildSeries({ base: 3120, growth: 0.047, ctr: 2.4, position: 9.1, seed: 5514 }),
      comment:
        "Comparison pages were the story. Loopfeed vs Canny moved from position 7 to 3 and now takes 612 clicks, most of them from \"canny alternative\" searches.\n\nThe NPS template slipped after we moved it under /templates — worth a redirect check before it costs more than the move gained. Overall CTR is up 0.4 points on flat impressions, which is the meta-description work finally paying off.",
      queries: rowsToTable([
        ["customer feedback software", 486, 3.8, 4.2],
        ["nps survey tool", 342, 4.4, 3.6],
        ["product feedback board", 288, 2.9, 5.4],
        ["customer feedback management", 236, 2.2, 7.1],
        ["churn reduction tools", 174, 3.1, 6.3],
        ["feature request tracker", 158, 2.6, 8.2],
        ["in-app survey software", 142, 2.0, 9.6],
        ["canny alternative", 118, 5.2, 3.1],
        ["customer feedback examples", 96, 1.8, 11.2]
      ]),
      pages: rowsToTable([
        ["/", 742, 2.6, 6.8],
        ["/compare/loopfeed-vs-canny/", 612, 4.7, 3.2],
        ["/product/feedback-board/", 486, 3.4, 4.6],
        ["/blog/customer-feedback-examples/", 318, 2.2, 9.1],
        ["/pricing/", 264, 3.9, 5.3],
        ["/templates/nps-survey/", 208, 1.9, 11.4],
        ["/compare/loopfeed-vs-userpulse/", 164, 4.1, 4.4],
        ["/customers/", 92, 1.6, 12.8]
      ])
    }
  };

  ns.data = {
    MONTH_KEYS: KEYS,
    monthLabel: monthLabel,
    monthShort: monthShort,
    parseKey: parseKey,
    pad: pad,
    presets: PRESETS,
    buildSeries: buildSeries,
    rowsToTable: rowsToTable,
    indexOfMonth: function (key) { return KEYS.indexOf(key); }
  };
})(window.REPORTLY);
