/* Reportly demo — state, CSV parsing, report rendering, PDF export.
   Everything runs in the browser. No network requests, no storage. */
(function () {
  "use strict";

  var D = window.REPORTLY.data;
  var KEYS = D.MONTH_KEYS;
  var byId = function (id) { return document.getElementById(id); };

  var state = {
    source: "preset",        // "preset" | "csv"
    presetId: "plumbing",
    client: "",
    agency: "",
    month: "2026-10",
    color: "#1f6f4a",
    comment: "",
    series: [],
    tableBase: null,         // preset tables anchored to one month
    csv: null,               // { queries, pages, totals, name, rows }
    csvPrev: null
  };

  /* ---------------- helpers ---------------- */

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtInt(n) { return Math.round(n || 0).toLocaleString("en-US"); }

  function fmtImp(n) {
    n = n || 0;
    if (n >= 10000) {
      var k = n / 1000;
      return (k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")) + "k";
    }
    return fmtInt(n);
  }

  function fmtCtr(n) { return (n || 0).toFixed(2) + "%"; }
  function fmtPos(n) { return n ? Number(n).toFixed(1) : "–"; }

  function initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "A";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function slug(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "sample";
  }

  function hexToRgb(hex) {
    var h = String(hex).replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var num = parseInt(h, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }

  function softColor(hex) {
    var c = hexToRgb(hex);
    var mix = function (v) { return Math.round(v + (255 - v) * 0.92); };
    return "rgb(" + mix(c.r) + "," + mix(c.g) + "," + mix(c.b) + ")";
  }

  function readableOn(hex) {
    var c = hexToRgb(hex);
    var lum = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
    return lum > 0.68 ? "#0b1220" : "#ffffff";
  }

  function normalizeHex(value) {
    var v = String(value || "").trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(v)) v = v[0] + v[0] + v[1] + v[1] + v[2] + v[2];
    if (!/^[0-9a-fA-F]{6}$/.test(v)) return null;
    return "#" + v.toLowerCase();
  }

  function prevMonthKey(key) {
    var p = D.parseKey(key);
    if (!p) return null;
    var y = p.m === 1 ? p.y - 1 : p.y;
    var m = p.m === 1 ? 12 : p.m - 1;
    return y + "-" + D.pad(m);
  }

  function niceCeil(value) {
    if (!value || value <= 0) return 1;
    var exp = Math.pow(10, Math.floor(Math.log10(value)));
    var steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (var i = 0; i < steps.length; i++) {
      var candidate = steps[i] * exp;
      if (value <= candidate) return candidate;
    }
    return 10 * exp;
  }

  function toast(message) {
    var el = byId("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("is-on");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("is-on"); }, 3200);
  }

  function announce(message) {
    var el = byId("liveStatus");
    if (el) el.textContent = message;
  }

  /* ---------------- state loading ---------------- */

  function loadPreset(id, options) {
    var preset = D.presets[id] || D.presets.plumbing;
    options = options || {};
    state.source = "preset";
    state.presetId = preset.id;
    state.client = preset.client;
    state.agency = preset.agency;
    state.color = preset.color;
    state.comment = preset.comment;
    state.series = preset.series.map(function (d) { return Object.assign({}, d); });
    var baseKey = "2026-10";
    var base = state.series[KEYS.indexOf(baseKey)];
    state.tableBase = {
      key: baseKey,
      clicks: base.clicks,
      position: base.position,
      queries: preset.queries.map(function (r) { return Object.assign({}, r); }),
      pages: preset.pages.map(function (r) { return Object.assign({}, r); })
    };
    state.csv = null;
    state.csvPrev = null;
    if (!options.keepMonth) state.month = baseKey;
    syncInputs();
    updateStatus();
    render();
    announce("Sample data loaded for " + preset.client);
  }

  function syncInputs() {
    byId("clientName").value = state.client;
    byId("agencyName").value = state.agency;
    byId("reportMonth").value = state.month;
    byId("brandColor").value = state.color;
    byId("brandHex").value = state.color.toUpperCase();
    byId("comment").value = state.comment;
    updateCounter();
    Array.prototype.forEach.call(document.querySelectorAll(".preset-btn"), function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-preset") === state.presetId && state.source === "preset" ? "true" : "false");
    });
  }

  function updateStatus(message, isError) {
    var box = byId("dataStatus");
    var text = byId("dataStatusText");
    box.classList.toggle("is-error", !!isError);
    box.classList.toggle("is-csv", !isError && state.source === "csv");
    if (message) {
      text.innerHTML = message;
      return;
    }
    if (state.source === "csv" && state.csv) {
      text.innerHTML = "Imported <b>" + esc(state.csv.name) + "</b> · " + fmtInt(state.csv.totals.clicks) + " clicks from " + fmtInt(state.csv.rows) + " rows";
    } else {
      var preset = D.presets[state.presetId];
      text.innerHTML = "Sample data · <b>" + esc(preset.client) + "</b> · " + preset.queries.length + " queries, " + preset.pages.length + " pages";
    }
  }

  /* ---------------- CSV parsing ---------------- */

  function detectDelimiter(text) {
    var first = text.split(/\r?\n/).find(function (line) { return line.trim().length > 0; });
    if (!first) return ",";
    var counts = { ",": 0, "\t": 0, ";": 0 };
    Object.keys(counts).forEach(function (d) {
      counts[d] = first.split(d).length - 1;
    });
    return Object.keys(counts).reduce(function (a, b) { return counts[b] > counts[a] ? b : a; }, ",");
  }

  function parseRows(text, delimiter) {
    var rows = [];
    var row = [];
    var field = "";
    var quoted = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += c;
      } else if (c === '"') {
        quoted = true;
      } else if (c === delimiter) {
        row.push(field); field = "";
      } else if (c === "\n") {
        row.push(field); rows.push(row); row = []; field = "";
      } else if (c !== "\r") {
        field += c;
      }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function num(value) {
    var n = Number(String(value == null ? "" : value).replace(/[%\s,\u00a0]/g, ""));
    return isFinite(n) ? n : 0;
  }

  function parseCsv(text, name) {
    var clean = text.replace(/^\uFEFF/, "");
    var delimiter = detectDelimiter(clean);
    var rows = parseRows(clean, delimiter);
    if (!rows.length) throw new Error("That file is empty.");

    var headerIndex = -1;
    var map = null;
    for (var r = 0; r < Math.min(rows.length, 6) && headerIndex < 0; r++) {
      var cells = rows[r].map(function (c) { return String(c).trim().toLowerCase(); });
      if (cells.some(function (c) { return /^(clicks|click)$/.test(c); })) {
        headerIndex = r;
        map = { label: -1, clicks: -1, impressions: -1, ctr: -1, position: -1 };
        cells.forEach(function (c, i) {
          if (/^(clicks|click)$/.test(c)) map.clicks = i;
          else if (/^(impressions|impression)$/.test(c)) map.impressions = i;
          else if (/^(ctr|click through rate|click-through rate)$/.test(c)) map.ctr = i;
          else if (/^(position|average position|avg\.? position|avg position)$/.test(c)) map.position = i;
          else if (/^(top queries|top pages|queries|query|search query|pages|page|landing page)$/.test(c)) map.label = i;
        });
      }
    }

    if (!map || map.clicks < 0) {
      throw new Error("No Clicks column found. In Search Console: Performance → Export → CSV.");
    }
    if (map.label < 0) {
      map.label = rows[headerIndex].findIndex(function (_, i) {
        return i !== map.clicks && i !== map.impressions && i !== map.ctr && i !== map.position;
      });
    }

    var header = rows[headerIndex].map(function (c) { return String(c).trim().toLowerCase(); });
    var kind = header.some(function (c) { return /^(top pages|pages|page|landing page)$/.test(c); }) ? "pages" : "queries";
    var merged = new Map();
    var totalClicks = 0;
    var totalImpressions = 0;
    var positionWeight = 0;
    var counted = 0;

    for (var i = headerIndex + 1; i < rows.length; i++) {
      var cells2 = rows[i];
      if (!cells2 || !cells2.length) continue;
      var label = String(cells2[map.label] == null ? "" : cells2[map.label]).trim();
      if (!label) continue;
      var clicks = num(cells2[map.clicks]);
      if (map.clicks >= cells2.length) continue;
      var impressions = map.impressions >= 0 ? num(cells2[map.impressions]) : 0;
      if (!impressions && map.ctr >= 0) {
        var rawCtr = num(cells2[map.ctr]);
        var rate = String(cells2[map.ctr]).indexOf("%") >= 0 || rawCtr > 1 ? rawCtr / 100 : rawCtr;
        if (rate > 0) impressions = Math.round(clicks / rate);
      }
      if (!clicks && !impressions) continue;
      var position = map.position >= 0 ? num(cells2[map.position]) : 0;

      var existing = merged.get(label);
      if (existing) {
        existing.clicks += clicks;
        existing.impressions += impressions;
        existing.positions += position * (impressions || 1);
        existing.weight += impressions || 1;
      } else {
        merged.set(label, { label: label, clicks: clicks, impressions: impressions, positions: position * (impressions || 1), weight: impressions || 1 });
      }
      totalClicks += clicks;
      totalImpressions += impressions;
      if (position > 0) { positionWeight += position * (impressions || 1); counted += impressions || 1; }
    }

    var list = Array.from(merged.values()).map(function (row) {
      return {
        label: row.label,
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: row.impressions ? +((row.clicks / row.impressions) * 100).toFixed(2) : 0,
        position: row.weight ? +(row.positions / row.weight).toFixed(1) : 0
      };
    }).sort(function (a, b) { return b.clicks - a.clicks; });

    if (!list.length) throw new Error("No rows with clicks or impressions in that file.");

    return {
      name: name,
      kind: kind,
      rows: list.length,
      list: list,
      totals: {
        clicks: totalClicks,
        impressions: totalImpressions,
        ctr: totalImpressions ? +((totalClicks / totalImpressions) * 100).toFixed(2) : 0,
        position: counted ? +(positionWeight / counted).toFixed(1) : 0
      }
    };
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { reject(new Error("That file could not be read.")); };
      reader.readAsText(file);
    });
  }

  function applyCsv(parsed, isPrevious) {
    if (isPrevious) {
      state.csvPrev = parsed;
      if (state.source === "csv" && state.csv) rebuildCsvSeries();
      toast("Compared against " + parsed.name);
      updateStatus();
      render();
      return;
    }

    state.source = "csv";
    state.csv = parsed;
    state.tableBase = null;
    state.csvPrev = state.csvPrev && state.csvPrev.kind === parsed.kind ? state.csvPrev : null;
    rebuildCsvSeries();
    updateStatus();
    render();
    announce("Imported " + parsed.name + ": " + parsed.rows + " rows, " + fmtInt(parsed.totals.clicks) + " clicks");
    toast("Parsed " + fmtInt(parsed.rows) + " rows · " + fmtInt(parsed.totals.clicks) + " clicks");
  }

  function rebuildCsvSeries() {
    var cur = {
      key: state.month,
      clicks: state.csv.totals.clicks,
      impressions: state.csv.totals.impressions,
      ctr: state.csv.totals.ctr,
      position: state.csv.totals.position
    };
    if (state.csvPrev) {
      state.series = [{
        key: prevMonthKey(state.month),
        clicks: state.csvPrev.totals.clicks,
        impressions: state.csvPrev.totals.impressions,
        ctr: state.csvPrev.totals.ctr,
        position: state.csvPrev.totals.position
      }, cur];
    } else {
      state.series = [cur];
    }
  }

  /* ---------------- view model ---------------- */

  function visibleSeries() {
    if (state.source === "csv") return state.series.slice();
    var index = -1;
    state.series.forEach(function (d, i) { if (d.key === state.month) index = i; });
    if (index < 0) index = state.series.length - 1;
    return state.series.slice(Math.max(0, index - 5), index + 1);
  }

  function tablesForView(cur, prev) {
    if (state.source === "csv") {
      var prevMap = new Map();
      if (state.csvPrev) state.csvPrev.list.forEach(function (r) { prevMap.set(r.label, r.clicks); });
      var attach = function (rows) {
        return rows.map(function (r) {
          return Object.assign({}, r, { delta: prevMap.has(r.label) ? r.clicks - prevMap.get(r.label) : null });
        });
      };
      return {
        queries: state.csv.kind === "queries" ? attach(state.csv.list.slice(0, 8)) : [],
        pages: state.csv.kind === "pages" ? attach(state.csv.list.slice(0, 6)) : []
      };
    }

    var base = state.tableBase;
    var factor = base.clicks ? cur.clicks / base.clicks : 1;
    var prevFactor = prev && base.clicks ? prev.clicks / base.clicks : null;
    var shift = cur.position - base.position;

    var scale = function (rows, limit) {
      return rows.slice(0, limit).map(function (r) {
        var clicks = Math.max(0, Math.round(r.clicks * factor));
        var impressions = Math.max(clicks, Math.round(r.impressions * factor));
        var prevClicks = prevFactor == null ? null : Math.round(r.clicks * prevFactor);
        return {
          label: r.label,
          clicks: clicks,
          impressions: impressions,
          ctr: impressions ? +((clicks / impressions) * 100).toFixed(2) : 0,
          position: Math.max(1, +(r.position + shift).toFixed(1)),
          delta: prevClicks == null ? null : clicks - prevClicks
        };
      });
    };
    return { queries: scale(base.queries, 8), pages: scale(base.pages, 6) };
  }

  /* ---------------- rendering ---------------- */

  function arrow(direction) {
    if (direction === "up") return '<svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M5 8.2V1.8M1.8 5L5 1.8 8.2 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (direction === "down") return '<svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M5 1.8v6.4M1.8 5L5 8.2 8.2 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return '<svg width="9" height="9" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M2 5h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  }

  function deltaBadge(kind, cur, prev, prevLabel) {
    if (prev == null || !isFinite(prev)) {
      return '<span class="rep__delta flat">' + arrow("flat") + 'First month</span>';
    }
    if (kind === "position") {
      var diff = cur - prev;
      var better = diff < -0.05;
      var worse = diff > 0.05;
      if (!better && !worse) {
        return '<span class="rep__delta flat">' + arrow("flat") + 'No change <small>vs ' + esc(prevLabel) + '</small></span>';
      }
      var cls2 = better ? "up" : "down";
      return '<span class="rep__delta ' + cls2 + '">' + arrow(better ? "down" : "up") +
        Math.abs(diff).toFixed(1) + ' <small>vs ' + esc(prevLabel) + '</small></span>';
    }
    if (kind === "ctr") {
      var pts = cur - prev;
      var c2 = pts > 0.005 ? "up" : pts < -0.005 ? "down" : "flat";
      return '<span class="rep__delta ' + c2 + '">' + arrow(pts > 0 ? "up" : pts < 0 ? "down" : "flat") +
        (pts >= 0 ? "+" : "") + pts.toFixed(2) + ' pts <small>vs ' + esc(prevLabel) + '</small></span>';
    }
    var pct = prev ? ((cur - prev) / prev) * 100 : 0;
    var c3 = pct > 0.05 ? "up" : pct < -0.05 ? "down" : "flat";
    return '<span class="rep__delta ' + c3 + '">' + arrow(pct > 0 ? "up" : pct < 0 ? "down" : "flat") +
      (pct >= 0 ? "+" : "") + pct.toFixed(1) + '% <small>vs ' + esc(prevLabel) + '</small></span>';
  }

  function chartHtml(series) {
    if (!series.length) return '<div class="chart__empty">No data yet.</div>';
    var W = 600;
    var H = 200;
    var padX = 12;
    var padTop = 14;
    var padBottom = 12;
    var innerW = W - padX * 2;
    var innerH = H - padTop - padBottom;

    var maxClicks = Math.max.apply(null, series.map(function (d) { return d.clicks; }));
    var topClicks = niceCeil(maxClicks);

    var x = function (i) {
      if (series.length === 1) return W / 2;
      return padX + (innerW * i) / (series.length - 1);
    };
    var yC = function (v) { return padTop + innerH * (1 - v / topClicks); };

    var clickPts = series.map(function (d, i) { return [x(i), yC(d.clicks)]; });

    function smooth(pts) {
      if (pts.length === 1) return "";
      var d = "M" + pts[0][0].toFixed(1) + "," + pts[0][1].toFixed(1);
      for (var i = 0; i < pts.length - 1; i++) {
        var p0 = pts[i - 1] || pts[i];
        var p1 = pts[i];
        var p2 = pts[i + 1];
        var p3 = pts[i + 2] || p2;
        var c1x = p1[0] + (p2[0] - p0[0]) / 6;
        var c1y = p1[1] + (p2[1] - p0[1]) / 6;
        var c2x = p2[0] - (p3[0] - p1[0]) / 6;
        var c2y = p2[1] - (p3[1] - p1[1]) / 6;
        d += " C" + c1x.toFixed(1) + "," + c1y.toFixed(1) + " " + c2x.toFixed(1) + "," + c2y.toFixed(1) + " " + p2[0].toFixed(1) + "," + p2[1].toFixed(1);
      }
      return d;
    }

    var linePath = smooth(clickPts);
    var areaPath = "";
    if (clickPts.length > 1) {
      areaPath = linePath + " L" + clickPts[clickPts.length - 1][0].toFixed(1) + "," + (H - padBottom) +
        " L" + clickPts[0][0].toFixed(1) + "," + (H - padBottom) + " Z";
    }

    var grid = "";
    for (var g = 0; g <= 2; g++) {
      var gy = padTop + (innerH * g) / 2;
      grid += '<line x1="' + padX + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padX) + '" y2="' + gy.toFixed(1) + '" stroke="#eef0f5" stroke-width="1"/>';
    }

    var hits = series.map(function (d, i) {
      return '<g><circle cx="' + clickPts[i][0].toFixed(1) + '" cy="' + clickPts[i][1].toFixed(1) + '" r="10" fill="transparent">' +
        '<title>' + esc(D.monthLabel(d.key)) + ": " + fmtInt(d.clicks) + " clicks, " + fmtInt(d.impressions) + " impressions</title></circle>" +
        '<circle cx="' + clickPts[i][0].toFixed(1) + '" cy="' + clickPts[i][1].toFixed(1) + '" r="' + (i === series.length - 1 ? 4 : 2.8) + '" fill="var(--brand)" stroke="#ffffff" stroke-width="1.6"/></g>';
    }).join("");

    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Clicks and impressions for the last ' + series.length + ' months">' +
      grid +
      '<defs><linearGradient id="repArea" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="var(--brand)" stop-opacity="0.20"/>' +
      '<stop offset="100%" stop-color="var(--brand)" stop-opacity="0.015"/></linearGradient></defs>' +
      (areaPath ? '<path d="' + areaPath + '" fill="url(#repArea)"/>' : "") +
      (linePath ? '<path d="' + linePath + '" fill="none" stroke="var(--brand)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' : "") +
      hits +
      (series.length === 1 ? '<circle cx="' + clickPts[0][0].toFixed(1) + '" cy="' + clickPts[0][1].toFixed(1) + '" r="4" fill="var(--brand)" stroke="#fff" stroke-width="1.6"/>' : "") +
      "</svg>";

    var xLabels = series.map(function (d) { return "<span>" + esc(D.monthShort(d.key)) + "</span>"; }).join("");

    return '<div class="chart">' +
      '<div class="chart__y chart__y--l"><span>' + fmtImp(topClicks) + '</span><span>' + fmtImp(topClicks / 2) + '</span><span>0</span></div>' +
      '<div class="chart__plot">' + svg + '</div>' +
      '<div class="chart__y chart__y--r" aria-hidden="true"></div>' +
      '</div>' +
      '<div class="chart__x">' + xLabels + '</div>';
  }

  function tableHtml(title, firstHeader, rows) {
    if (!rows.length) return "";
    var body = rows.map(function (r) {
      var deltaClass = r.delta == null ? "none" : r.delta > 0 ? "up" : r.delta < 0 ? "down" : "none";
      var deltaText = r.delta == null ? "–" : (r.delta > 0 ? "+" : "") + fmtInt(r.delta);
      return "<tr>" +
        '<td title="' + esc(r.label) + '">' + esc(r.label) + "</td>" +
        "<td>" + fmtInt(r.clicks) + "</td>" +
        "<td>" + fmtImp(r.impressions) + "</td>" +
        "<td>" + fmtCtr(r.ctr) + "</td>" +
        '<td class="pos">' + fmtPos(r.position) + "</td>" +
        '<td class="d ' + deltaClass + '">' + deltaText + "</td>" +
        "</tr>";
    }).join("");
    return '<section class="rep__table">' +
      "<h3>" + esc(title) + "</h3>" +
      "<table><thead><tr>" +
      '<th scope="col">' + esc(firstHeader) + "</th>" +
      '<th scope="col">Clicks</th><th scope="col">Impr.</th><th scope="col">CTR</th><th scope="col">Avg. pos.</th><th scope="col">&Delta; clicks</th>' +
      "</tr></thead><tbody>" + body + "</tbody></table></section>";
  }

  function build() {
    var series = visibleSeries();
    if (!series.length) return;
    var cur = series[series.length - 1];
    var prev = series.length > 1 ? series[series.length - 2] : null;
    var prevLabel = prev ? D.monthShort(prev.key) : "";
    var period = D.monthLabel(cur.key) || "—";
    var tables = tablesForView(cur, prev);
    var agency = (state.agency || "").trim() || "Your Agency";
    var client = (state.client || "").trim() || "Client name";
    var mark = initials(agency);
    var reportId = "RPT-" + cur.key.replace("-", "") + "-" + initials(client);
    var comment = (state.comment || "").trim();

    var kpis = [
      { label: "Clicks", value: fmtInt(cur.clicks), badge: deltaBadge("count", cur.clicks, prev ? prev.clicks : null, prevLabel) },
      { label: "Impressions", value: fmtImp(cur.impressions), badge: deltaBadge("count", cur.impressions, prev ? prev.impressions : null, prevLabel) },
      { label: "Avg. CTR", value: fmtCtr(cur.ctr), badge: deltaBadge("ctr", cur.ctr, prev ? prev.ctr : null, prevLabel) },
      { label: "Avg. position", value: fmtPos(cur.position), badge: deltaBadge("position", cur.position, prev ? prev.position : null, prevLabel) }
    ];

    return '<header class="rep__head">' +
      '<div class="rep__brand">' +
      '<span class="rep__logo" style="background:' + esc(state.color) + ";color:" + readableOn(state.color) + '">' + esc(mark) + "</span>" +
      "<div><p class=\"rep__agency\">" + esc(agency) + '</p><p class="rep__kind">Monthly SEO performance report</p></div>' +
      "</div>" +
      '<div class="rep__meta"><p class="rep__client">' + esc(client) + '</p><p class="rep__period">' + esc(period) + '</p><p>Source: Google Search Console</p></div>' +
      "</header>" +
      '<div class="rep__rule" aria-hidden="true"></div>' +
      '<section class="rep__kpis" aria-label="Key metrics">' +
      kpis.map(function (k) {
        return '<div class="rep__kpi"><span class="label">' + k.label + '</span><b class="value">' + k.value + "</b>" + k.badge + "</div>";
      }).join("") +
      "</section>" +
      '<section class="rep__chartcard">' +
      '<div class="rep__chart-head"><div><h3>Organic search performance</h3><p>' + series.length + '-month trend · Google Search Console</p></div>' +
      '<div class="rep__total"><b>' + fmtInt(cur.clicks) + "</b><span>clicks this month</span></div></div>" +
      chartHtml(series) +
      "</section>" +
      '<section class="rep__note' + (comment ? "" : " is-empty") + '">' +
      "<h3>What happened this month</h3>" +
      "<p>" + (comment ? esc(comment) : "No commentary yet. Write two sentences in the panel and they appear here.") + "</p>" +
      '<p class="rep__sign">— ' + esc(agency) + "</p></section>" +
      tableHtml("Top queries", "Query", tables.queries) +
      tableHtml("Top pages", "Page", tables.pages) +
      '<footer class="rep__foot"><span>Prepared by ' + esc(agency) + " · Confidential</span><span>" + esc(reportId) + " · Source: Google Search Console</span></footer>";
  }

  function render() {
    var rep = byId("report");
    if (!rep) return;
    rep.style.setProperty("--brand", state.color);
    rep.style.setProperty("--brand-soft", softColor(state.color));
    rep.innerHTML = build();
  }

  /* ---------------- inputs ---------------- */

  function updateCounter() {
    var el = byId("comment");
    var counter = byId("commentCount");
    if (!el || !counter) return;
    counter.textContent = String(el.value.length);
    counter.parentNode.classList.toggle("is-near", el.value.length > 540);
  }

  function setColor(value, fromPicker) {
    var hex = normalizeHex(value);
    if (!hex) return false;
    state.color = hex;
    byId("brandColor").value = hex;
    byId("brandHex").value = hex.toUpperCase();
    byId("brandHex").removeAttribute("aria-invalid");
    if (!fromPicker) byId("brandHex").setAttribute("aria-invalid", "false");
    render();
    return true;
  }

  function bind() {
    byId("clientName").addEventListener("input", function (e) {
      state.client = e.target.value;
      render();
    });
    byId("agencyName").addEventListener("input", function (e) {
      state.agency = e.target.value;
      render();
    });
    byId("comment").addEventListener("input", function (e) {
      state.comment = e.target.value;
      updateCounter();
      render();
    });
    byId("reportMonth").addEventListener("change", function (e) {
      var value = e.target.value;
      if (state.source === "csv") {
        state.month = value;
        rebuildCsvSeries();
      } else if (KEYS.indexOf(value) >= 0) {
        state.month = value;
      } else {
        state.month = KEYS[KEYS.length - 1];
        e.target.value = state.month;
        toast("Data is available from January 2025 to December 2026.");
      }
      render();
    });

    byId("brandColor").addEventListener("input", function (e) { setColor(e.target.value, true); });
    byId("brandHex").addEventListener("input", function (e) {
      var hex = normalizeHex(e.target.value);
      if (hex) {
        state.color = hex;
        byId("brandColor").value = hex;
        e.target.removeAttribute("aria-invalid");
        render();
      } else {
        e.target.setAttribute("aria-invalid", "true");
      }
    });
    byId("brandHex").addEventListener("blur", function (e) {
      var hex = normalizeHex(e.target.value);
      e.target.value = (hex || state.color).toUpperCase();
      e.target.removeAttribute("aria-invalid");
    });

    Array.prototype.forEach.call(document.querySelectorAll(".swatches button"), function (btn) {
      btn.addEventListener("click", function () { setColor(btn.getAttribute("data-color"), false); });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".preset-btn"), function (btn) {
      btn.addEventListener("click", function () {
        loadPreset(btn.getAttribute("data-preset"), { keepMonth: false });
        toast("Loaded " + D.presets[btn.getAttribute("data-preset")].label + " sample");
      });
    });

    var dropzone = byId("dropzone");
    var fileInput = byId("csvInput");
    fileInput.addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (file) importFile(file);
      e.target.value = "";
    });
    ["dragenter", "dragover"].forEach(function (type) {
      dropzone.addEventListener(type, function (e) { e.preventDefault(); dropzone.classList.add("is-over"); });
    });
    ["dragleave", "drop"].forEach(function (type) {
      dropzone.addEventListener(type, function (e) { e.preventDefault(); dropzone.classList.remove("is-over"); });
    });
    dropzone.addEventListener("drop", function (e) {
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) importFile(file);
    });
    dropzone.addEventListener("click", function () { fileInput.click(); });

    byId("prevCsvInput").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      readFile(file).then(function (text) {
        var parsed = parseCsv(text, file.name);
        applyCsv(parsed, true);
      }).catch(function (err) {
        dropzone.classList.add("is-error");
        updateStatus(esc(err.message), true);
        toast(err.message);
        setTimeout(function () { dropzone.classList.remove("is-error"); }, 2400);
      });
      e.target.value = "";
    });

    byId("downloadSample").addEventListener("click", downloadSample);
    byId("downloadSampleTop").addEventListener("click", downloadSample);
    byId("exportPdfTop").addEventListener("click", exportPdf);
    byId("mobileExport").addEventListener("click", exportPdf);

    var panelBody = byId("panelBody");
    var panelToggle = byId("panelToggle");
    panelToggle.addEventListener("click", function () {
      var open = panelToggle.getAttribute("aria-expanded") === "true";
      panelToggle.setAttribute("aria-expanded", open ? "false" : "true");
      panelToggle.textContent = open ? "Edit" : "Done";
      panelBody.classList.toggle("is-collapsed", open);
    });
    byId("mobileEdit").addEventListener("click", function () {
      panelBody.classList.remove("is-collapsed");
      panelToggle.setAttribute("aria-expanded", "true");
      panelToggle.textContent = "Done";
      byId("panel").scrollIntoView({ behavior: "smooth", block: "start" });
    });

    window.addEventListener("beforeprint", function () {
      document.title = (state.client || "Client") + " — " + (D.monthLabel(state.month) || "") + " SEO report";
    });
    window.addEventListener("afterprint", function () {
      document.title = "Report builder — Reportly demo";
    });
  }

  function importFile(file) {
    readFile(file).then(function (text) {
      var parsed = parseCsv(text, file.name);
      applyCsv(parsed, false);
    }).catch(function (err) {
      var dropzone = byId("dropzone");
      dropzone.classList.add("is-error");
      updateStatus(esc(err.message), true);
      toast(err.message);
      setTimeout(function () { dropzone.classList.remove("is-error"); }, 2600);
    });
  }

  function csvCell(value) {
    var s = String(value);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function sampleRows() {
    var series = visibleSeries();
    var cur = series[series.length - 1];
    var prev = series.length > 1 ? series[series.length - 2] : null;
    var tables = tablesForView(cur, prev);
    var rows = tables.pages.length ? tables.pages : tables.queries;
    return { rows: rows, kind: tables.pages.length ? "pages" : "queries" };
  }

  function downloadSample() {
    var picked = sampleRows();
    var header = picked.kind === "pages" ? "Top pages" : "Top queries";
    var lines = [header + ",Clicks,Impressions,CTR,Position"];
    picked.rows.forEach(function (r) {
      lines.push([csvCell(r.label), r.clicks, r.impressions, r.ctr.toFixed(2) + "%", r.position.toFixed(1)].join(","));
    });
    var blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "search-console-" + picked.kind + "-" + slug(state.client) + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
    toast("Sample CSV downloaded — drop it back in to test the parser.");
  }

  function exportPdf() {
    window.print();
  }

  /* ---------------- boot ---------------- */

  function boot() {
    bind();
    var params = new URLSearchParams(window.location.search);
    var preset = params.get("preset");
    loadPreset(D.presets[preset] ? preset : "plumbing");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
