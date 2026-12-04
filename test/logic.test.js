"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../ui/logic.js");

test("exitCode reads the code from docker's status", () => {
  assert.equal(L.exitCode("Exited (255) 3 weeks ago"), 255);
  assert.equal(L.exitCode("Exited (0) 2 seconds ago"), 0);
  assert.equal(L.exitCode("Up 36 minutes"), null);
  assert.equal(L.exitCode(undefined), null);
});

test("failing means it should be running and is not", () => {
  assert.match(L.failure({ state: "exited", status: "Exited (1) 2 hours ago", restartPolicy: "always" }), /code 1/);
  assert.match(L.failure({ state: "exited", status: "Exited (3) 2 hours ago", restartPolicy: "on-failure" }), /code 3/);
  assert.equal(L.failure({ state: "exited", status: "Exited (1) 2 hours ago", restartPolicy: "no" }), null);
  assert.equal(L.failure({ state: "exited", status: "Exited (255) 3 weeks ago", restartPolicy: null }), null);
  assert.equal(L.failure({ state: "exited", status: "Exited (0) 2 hours ago", restartPolicy: "always" }), null);
  assert.match(L.failure({ state: "running", status: "Up 3 minutes (unhealthy)", health: "unhealthy" }), /nhealthy/);
  assert.match(L.failure({ state: "restarting", status: "Restarting (1) 5 seconds ago" }), /restart/i);
  assert.equal(L.failure({ state: "running", status: "Up 3 minutes", health: "healthy" }), null);
  assert.equal(L.failure({ state: "created", status: "Created" }), null);
  // docker stop: SIGTERM (143) or SIGKILL after the timeout (137), Ctrl-C (130).
  [130, 137, 143].forEach((code) =>
    assert.equal(L.failure({ state: "exited", status: "Exited (" + code + ") 1 hour ago", restartPolicy: "unless-stopped" }), null, String(code)));
});

test("secret-looking names are recognised by whole segments", () => {
  ["WORDPRESS_DB_PASSWORD", "AUTH_KEY", "API_KEY", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "DB_PASS",
   "MYSQL_ROOT_PASSWORD", "CREDENTIALS", "PRIVATE_KEY", "apiKey", "SECRET"].forEach((k) =>
    assert.equal(L.isSecretKey(k), true, k));
  ["PATH", "TZ", "KEYBOARD_LAYOUT", "PASSENGER_APP", "HOSTNAME", "MONKEY"].forEach((k) =>
    assert.equal(L.isSecretKey(k), false, k));
});

test("a password inside a URL is masked", () => {
  assert.deepEqual(L.maskURLPassword("mysql://wp:pw@mysql80/braschi"),
    { text: "mysql://wp:••••@mysql80/braschi", masked: true });
  assert.deepEqual(L.maskURLPassword("redis://:s3cr3t@cache:6379"), { text: "redis://:••••@cache:6379", masked: true });
  assert.deepEqual(L.maskURLPassword("http://example.com/a:b@c"), { text: "http://example.com/a:b@c", masked: false });
  assert.deepEqual(L.maskURLPassword("plain"), { text: "plain", masked: false });
});

test("log lines give their time and level", () => {
  assert.deepEqual(L.parseLogLine("2026-10-12 09:46:06,364 INFO Set uid to user 0"),
    { time: "09:46:06", level: "info", body: "Set uid to user 0" });
  assert.deepEqual(L.parseLogLine("2026-12-04T09:38:12.123456789Z WARN slow query"),
    { time: "09:38:12", level: "warn", body: "slow query" });
  assert.deepEqual(L.parseLogLine("2026/12/04 09:38:12 [error] 7#7: connect() failed"),
    { time: "09:38:12", level: "error", body: "7#7: connect() failed" });
  assert.deepEqual(L.parseLogLine("[WARN] disk almost full"), { time: null, level: "warn", body: "disk almost full" });
  assert.equal(L.parseLogLine('time="2026-12-04T09:38:12Z" level=warning msg="x"').level, "warn");
  assert.equal(L.parseLogLine("ERROR: boom").level, "error");
  assert.equal(L.parseLogLine("[04-Dec-2026 09:38:12] NOTICE: fpm is running").time, "09:38:12");
  assert.deepEqual(L.parseLogLine("hello world"), { time: null, level: null, body: "hello world" });
  assert.deepEqual(L.parseLogLine(""), { time: null, level: null, body: "" });
  // A word inside the text is not a level.
  assert.equal(L.parseLogLine("user info updated").level, null);
});

test("sparkline points span the box", () => {
  assert.equal(L.sparkPoints([0, 50, 100], 100, 20), "0,20 50,10 100,0");
  assert.equal(L.sparkPoints([5], 100, 20), "0,10 100,10");
  assert.equal(L.sparkPoints([], 100, 20), "");
  assert.equal(L.sparkPoints([3, 3], 10, 20), "0,10 10,10");
});

test("times read like a person says them", () => {
  const now = new Date(2026, 11, 4, 10, 14, 0);
  assert.equal(L.relTime(new Date(2026, 11, 4, 9, 38, 0).toISOString(), now), "36 min ago");
  assert.equal(L.relTime(new Date(2026, 11, 4, 10, 13, 50).toISOString(), now), "just now");
  assert.equal(L.relTime(new Date(2026, 11, 4, 8, 0, 0).toISOString(), now), "2 hours ago");
  assert.equal(L.relTime(new Date(2026, 10, 13, 8, 0, 0).toISOString(), now), "3 weeks ago");
  assert.equal(L.relTime("0001-01-01T00:00:00Z", now), null);
  assert.equal(L.dayTime(new Date(2026, 11, 4, 9, 38, 0).toISOString(), now), "today 09:38");
  assert.equal(L.dayTime(new Date(2026, 11, 3, 18, 2, 0).toISOString(), now), "yesterday 18:02");
  assert.equal(L.dayTime(new Date(2026, 9, 12, 9, 46, 0).toISOString(), now), "12 Oct 09:46");
  assert.equal(L.dayTime(new Date(2025, 9, 12, 9, 46, 0).toISOString(), now), "12 Oct 2025 09:46");
});

test("a compose container is called by its service", () => {
  assert.equal(L.serviceName({ name: "forkettario-app-1", compose: { project: "forkettario", service: "app" } }), "app");
  assert.equal(L.serviceName({ name: "pantheon-proxy", compose: null }), "pantheon-proxy");
});
