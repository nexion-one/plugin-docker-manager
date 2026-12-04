// Pure helpers for the panel, tested with node (test/logic.test.js).
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DMLogic = factory();
})(this, function () {
  "use strict";

  // The exit code in docker's status ("Exited (255) 3 weeks ago").
  function exitCode(status) {
    var m = /^Exited \((-?\d+)\)/.exec(String(status || ""));
    return m ? parseInt(m[1], 10) : null;
  }

  var STOP_SIGNALS = [130, 137, 143];

  // Reason a container that should be running is down, or null.
  // Containers stopped by hand or by the daemon going down are just
  // stopped.
  function failure(c) {
    if (c.state === "restarting") return "Restarting over and over";
    if (c.state === "running" && c.health === "unhealthy") return "Unhealthy: its health check fails";
    if (c.state === "exited") {
      var code = exitCode(c.status);
      var policy = c.restartPolicy || "no";
      // 130/137/143: stopped by a signal (docker stop, Ctrl-C). Docker
      // restarts real crashes under always/unless-stopped.
      if (code && policy !== "no" && STOP_SIGNALS.indexOf(code) < 0) {
        var when = String(c.status).replace(/^Exited \(-?\d+\)\s*/, "");
        return "Exited with code " + code + (when ? ", " + when : "") + " · restart policy: " + policy;
      }
    }
    return null;
  }

  // Name segments that mark a value as a secret. PWD is left out: it is
  // the shell's working directory.
  var SECRET_WORDS = ["PASSWORD", "PASSWD", "PASS", "SECRET", "SECRETS", "TOKEN", "TOKENS", "KEY", "KEYS",
    "APIKEY", "CREDENTIAL", "CREDENTIALS", "SALT", "PRIVATE", "AUTH", "SESSION", "COOKIE", "SIGNATURE", "DSN"];

  function isSecretKey(key) {
    var segments = String(key || "")
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toUpperCase()
      .split(/[^A-Z0-9]+/);
    return segments.some(function (s) { return SECRET_WORDS.indexOf(s) >= 0; });
  }

  // "scheme://user:password@host" with the password hidden.
  function maskURLPassword(value) {
    var text = String(value == null ? "" : value);
    var m = /^([a-z][a-z0-9+.-]*:\/\/[^\/:@\s]*:)([^@\/\s]+)(@)/i.exec(text);
    if (!m) return { text: text, masked: false };
    return { text: m[1] + "••••" + m[3] + text.slice(m[0].length), masked: true };
  }

  var LEVELS = {
    TRACE: "debug", DEBUG: "debug", DBG: "debug",
    INFO: "info", NOTICE: "info",
    WARN: "warn", WARNING: "warn",
    ERROR: "error", ERR: "error", FATAL: "error", CRITICAL: "error", CRIT: "error",
    PANIC: "error", EMERG: "error", ALERT: "error"
  };
  var TIME_PATTERNS = [
    // 2026-10-12 09:46:06,364 · 2026-12-04T09:38:12.123Z · 2026/12/04 09:38:12
    /^\[?\d{4}[-\/]\d{2}[-\/]\d{2}[T ](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?\s*/,
    // [04-Dec-2026 09:38:12] (php-fpm)
    /^\[\d{2}-[A-Za-z]{3}-\d{4} (\d{2}:\d{2}:\d{2})(?:\.\d+)?\]\s*/,
    // 09:38:12 or [09:38:12.123]
    /^\[?(\d{2}:\d{2}:\d{2})(?:[.,]\d+)?\]?\s+/
  ];
  var LEVEL_AT_START = /^\[?([A-Za-z]+)\]?:?(?:\s+|$)/;

  // Splits a log line into time, level and message when recognisable.
  function parseLogLine(line) {
    var body = String(line == null ? "" : line), time = null, level = null, m, i;
    for (i = 0; i < TIME_PATTERNS.length; i++) {
      m = TIME_PATTERNS[i].exec(body);
      if (m) { time = m[1]; body = body.slice(m[0].length); break; }
    }
    m = LEVEL_AT_START.exec(body);
    if (m && LEVELS[m[1].toUpperCase()] && (m[1] === m[1].toUpperCase() || m[0].charAt(0) === "[" || /:/.test(m[0]))) {
      level = LEVELS[m[1].toUpperCase()];
      body = body.slice(m[0].length);
    } else {
      // logfmt: time="…" level=warning msg="…"
      var lf = /(?:^|\s)level=("?)([A-Za-z]+)\1(?:\s|$)/.exec(body);
      if (lf && LEVELS[lf[2].toUpperCase()]) {
        level = LEVELS[lf[2].toUpperCase()];
        if (!time) {
          var t = /(?:^|\s)time="?[^"\s]*?(\d{2}:\d{2}:\d{2})/.exec(body);
          if (t) time = t[1];
        }
      }
    }
    return { time: time, level: level, body: body };
  }

  function round1(n) {
    var r = Math.round(n * 10) / 10;
    return String(r);
  }

  // SVG polyline points for samples, scaled between their lowest and
  // highest; a flat series sits in the middle.
  function sparkPoints(samples, width, height) {
    var n = samples ? samples.length : 0;
    if (!n) return "";
    if (n === 1) samples = [samples[0], samples[0]];
    n = samples.length;
    var min = Math.min.apply(null, samples), max = Math.max.apply(null, samples);
    var range = max - min;
    return samples.map(function (v, i) {
      var x = i * width / (n - 1);
      var y = range ? height - (v - min) / range * height : height / 2;
      return round1(x) + "," + round1(y);
    }).join(" ");
  }

  function validDate(iso) {
    if (!iso || /^0001-/.test(iso)) return null;
    var d = new Date(iso);
    return isNaN(d) ? null : d;
  }

  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s") + " ago"; }

  // "36 min ago", "2 hours ago", "3 weeks ago".
  function relTime(iso, now) {
    var d = validDate(iso);
    if (!d) return null;
    var s = Math.max(0, ((now || new Date()) - d) / 1000);
    if (s < 45) return "just now";
    var min = Math.round(s / 60);
    if (min < 60) return min + " min ago";
    var h = Math.round(s / 3600);
    if (h < 24) return plural(h, "hour");
    var days = Math.round(s / 86400);
    if (days < 7) return plural(days, "day");
    if (days < 35) return plural(Math.round(days / 7), "week");
    if (days < 365) return plural(Math.round(days / 30), "month");
    return plural(Math.round(days / 365), "year");
  }

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }

  // "today 09:38", "yesterday 18:02", "12 Oct 09:46", "12 Oct 2025 09:46".
  function dayTime(iso, now) {
    var d = validDate(iso);
    if (!d) return null;
    now = now || new Date();
    var hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    if (sameDay(d, now)) return "today " + hm;
    var y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(d, y)) return "yesterday " + hm;
    var day = d.getDate() + " " + MONTHS[d.getMonth()];
    return (d.getFullYear() === now.getFullYear() ? day : day + " " + d.getFullYear()) + " " + hm;
  }

  // Display name inside its compose group.
  function serviceName(c) {
    return c.compose && c.compose.service ? c.compose.service : c.name;
  }

  return {
    exitCode: exitCode, failure: failure, isSecretKey: isSecretKey, maskURLPassword: maskURLPassword,
    parseLogLine: parseLogLine, sparkPoints: sparkPoints, relTime: relTime, dayTime: dayTime,
    serviceName: serviceName
  };
});
