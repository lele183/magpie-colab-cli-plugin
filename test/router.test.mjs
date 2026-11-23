import assert from "node:assert/strict";
import test from "node:test";
import { normalizeOptions } from "../src/config.mjs";
import { ColabError } from "../src/colab.mjs";
import { AccountRouter } from "../src/router.mjs";

function fixture(options = {}) {
  let time = 10_000;
  const config = normalizeOptions({
    accounts: ["a", "b", "c"].map((id) => ({ id, home: `/mock/${id}` })),
    allowExecution: true, cooldownMs: 100, quotaCooldownMs: 200, authCooldownMs: 300,
    ...options,
  });
  const balances = { a: 10, b: 20, c: 30 };
  const usageErrors = {};
  const executeErrors = {};
  const calls = { usage: [], execute: [] };
  const cli = {
    async usage(account) {
      calls.usage.push(account.id);
      if (usageErrors[account.id]) throw usageErrors[account.id];
      return { balance: balances[account.id], consumptionRateHourly: 1, activeAssignments: 0 };
    },
    async execute(account) {
      calls.execute.push(account.id);
      if (executeErrors[account.id]) throw executeErrors[account.id];
      return { output: "mock execution result" };
    },
  };
  const router = new AccountRouter(config, cli, { now: () => time });
  return { router, cli, balances, usageErrors, executeErrors, calls, advance: (duration) => { time += duration; } };
}

const job = { code: "print(1)", session: "prepared-session", replaySafe: true };

test("poll all balances with TTL and bounded concurrency", async () => {
  const context = fixture({ pollConcurrency: 2 });
  let inFlight = 0;
  let highest = 0;
  context.cli.usage = async () => {
    inFlight += 1;
    highest = Math.max(highest, inFlight);
    await new Promise((resolve) => setImmediate(resolve));
    inFlight -= 1;
    return { balance: 7 };
  };
  const result = await context.router.refresh();
  assert.equal(highest, 2);
  assert.equal(result.availableComputeUnits, 21);
  assert.equal(result.unknownAccounts, 0);
  await context.router.refresh();
  context.advance(30_000);
  await context.router.refresh();
  assert.equal(context.router.snapshot().accounts.every((account) => account.available), true);
});

test("usage cache and forced polling preserve account isolation", async () => {
  const context = fixture();
  await context.router.refresh();
  await context.router.refresh();
  assert.deepEqual(context.calls.usage, ["a", "b", "c"]);
  const result = await context.router.usage("b");
  assert.equal(result.user, "b");
  assert.equal(result.windows[0].balance, 20);
  assert.equal(result.windows[0].unit, "CU");
  assert.equal(result.windows[0].used, undefined);
  await context.router.refresh({ force: true });
  assert.equal(context.calls.usage.length, 6);
});

test("zero polling interval disables caching without hiding a freshly observed balance", async () => {
  const context = fixture({ pollIntervalMs: 0 });
  assert.equal((await context.router.refresh()).availableComputeUnits, 60);
  await context.router.refresh();
  assert.equal(context.calls.usage.length, 6);
});

test("unknown CU is reported as unknown, never as a zero balance", async () => {
  const context = fixture();
  context.usageErrors.a = new ColabError("auth");
  const usage = await context.router.usage("a");
  assert.equal(usage.balance, undefined);
  assert.deepEqual(usage.windows, []);
  assert.equal(context.router.snapshot().unknownAccounts, 3);
});

test("usage polling is demand driven and stale readings stop counting as available", async () => {
  const context = fixture();
  await context.router.refresh();
  context.advance(30_001);
  assert.equal(context.calls.usage.length, 3);
  assert.equal(context.router.snapshot().availableComputeUnits, 0);
  assert.equal(context.router.snapshot().totalKnownComputeUnits, 60);
  await context.router.refresh();
  assert.equal(context.router.snapshot().availableComputeUnits, 60);
});

test("exhausted and negative balances are skipped before dispatch", async () => {
  const context = fixture();
  context.balances.a = 0;
  context.balances.b = -1;
  const result = await context.router.execute(job);
  assert.equal(result.accountId, "c");
  assert.deepEqual(context.calls.execute, ["c"]);
  assert.equal(context.router.snapshot().accounts[0].failureKind, "quota");
});

test("minimum reserve excludes accounts at the threshold", async () => {
  const context = fixture({ minComputeUnits: 10 });
  assert.equal((await context.router.execute(job)).accountId, "b");
});

for (const kind of ["quota", "auth", "transient"]) {
  test(`${kind} failure retries next healthy account and holds failed profile in cooldown`, async () => {
    const context = fixture();
    context.executeErrors.a = new ColabError(kind);
    const result = await context.router.execute(job);
    assert.equal(result.accountId, "b");
    assert.deepEqual(result.attempts, ["a", "b"]);
    assert.equal(context.router.snapshot().events.some((event) => event.type === "failover" && event.accountId === "b"), true);
    const failed = context.router.snapshot().accounts[0];
    assert.equal(failed.failureKind, kind);
    assert.ok(failed.cooldownUntil > 10_000);
    await context.router.refresh({ force: true });
    assert.equal(context.calls.usage.filter((id) => id === "a").length, 1);
    assert.equal((await context.router.execute(job)).accountId, "b");
  });
}

test("successful routing remains sticky across calls", async () => {
  const context = fixture();
  context.balances.a = 0;
  await context.router.execute(job);
  context.advance(300);
  context.balances.a = 40;
  assert.equal((await context.router.execute(job)).accountId, "b");
  assert.equal(context.router.snapshot().accounts[0].status, "healthy");
});

test("cooldown expiry triggers a new probe and allows account recovery", async () => {
  const context = fixture();
  context.usageErrors.a = new ColabError("auth");
  await context.router.refresh();
  assert.equal((await context.router.usage("a")).signIn, "expired");
  context.advance(301);
  assert.equal(context.router.snapshot().accounts[0].status, "needs-probe");
  delete context.usageErrors.a;
  await context.router.refresh();
  assert.equal(context.router.snapshot().accounts[0].status, "healthy");
  assert.equal((await context.router.usage("a")).signIn, "kept");
});

test("Retry-After sets rest period and is capped", async () => {
  const context = fixture({ maxCooldownMs: 1000 });
  context.executeErrors.a = new ColabError("quota", 5000);
  await context.router.execute(job);
  assert.equal(context.router.snapshot().accounts[0].cooldownUntil, 11_000);
});

test("post-dispatch retries require explicit replaySafe, preflight skips do not", async () => {
  const context = fixture();
  context.executeErrors.a = new ColabError("quota");
  await assert.rejects(context.router.execute({ ...job, replaySafe: false }), /replaySafe/);
  assert.deepEqual(context.calls.execute, ["a"]);
  context.executeErrors.b = undefined;
  assert.equal((await context.router.execute({ ...job, replaySafe: false })).accountId, "b");
});

test("user code errors do not penalize account or replay", async () => {
  const context = fixture();
  context.executeErrors.a = new ColabError("command");
  await assert.rejects(context.router.execute(job), { kind: "command" });
  assert.deepEqual(context.calls.execute, ["a"]);
  assert.equal(context.router.snapshot().accounts[0].status, "healthy");
});

test("local installation failures fail closed without rotating accounts", async () => {
  const context = fixture();
  context.usageErrors.a = new ColabError("local");
  await assert.rejects(context.router.execute(job), { kind: "local" });
  assert.deepEqual(context.calls.execute, []);
});

test("unknown usage, unknown job errors and malformed usage fail without leaking messages", async () => {
  const context = fixture();
  context.usageErrors.a = new Error("synthetic-private-value");
  context.cli.usage = async () => ({ balance: NaN });
  await context.router.refresh();
  assert.equal(context.router.snapshot().availableComputeUnits, 0);
  assert.equal(JSON.stringify(context.router.snapshot()).includes("synthetic-private-value"), false);
  const second = fixture();
  second.executeErrors.a = new Error("synthetic-private-value");
  await assert.rejects(second.router.execute(job), { kind: "command" });
});

test("all unavailable accounts return finite attempts and observable state", async () => {
  const context = fixture();
  for (const id of ["a", "b", "c"]) context.executeErrors[id] = new ColabError("quota");
  const result = await context.router.execute(job);
  assert.deepEqual(result.attempts, ["a", "b", "c"]);
  assert.match(result.error, /No healthy/);
  assert.equal(result.state.availableComputeUnits, 0);
  assert.equal((await context.router.execute(job)).attempts.length, 0);
});

test("empty configuration is inert and clearly unavailable", async () => {
  const context = fixture({ accounts: [] });
  assert.equal((await context.router.execute(job)).state.accounts.length, 0);
  await assert.rejects(context.router.usage("a"), /Unknown configured/);
});

test("execution gate and argument validation run before any subprocess", async () => {
  const blocked = fixture({ allowExecution: false });
  await assert.rejects(blocked.router.execute(job), /disabled/);
  assert.deepEqual(blocked.calls.usage, []);
  const context = fixture();
  for (const invalid of [
    { ...job, code: "" }, { ...job, code: "x".repeat(131073) },
    { ...job, session: "--gpu" }, { ...job, replaySafe: "yes" },
  ]) {
    await assert.rejects(context.router.execute(invalid));
  }
  assert.deepEqual(context.calls.usage, []);
});

test("cancelled requests never change account health or dispatch", async () => {
  const context = fixture();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(context.router.execute(job, { signal: controller.signal }), { kind: "aborted" });
  assert.deepEqual(context.calls.usage, []);
  assert.equal(context.router.snapshot().accounts[0].failures, 0);
});

test("in-flight cancelled probe does not cool down a healthy profile", async () => {
  const context = fixture();
  const controller = new AbortController();
  context.cli.usage = async () => { controller.abort(); throw new ColabError("aborted"); };
  await assert.rejects(context.router.refresh({ signal: controller.signal }), { kind: "aborted" });
  assert.equal(context.router.snapshot().accounts[0].failures, 0);
});

test("concurrent executions serialize and invalidate the successful balance", async () => {
  const context = fixture();
  let running = 0;
  let maximum = 0;
  context.cli.execute = async () => {
    running += 1;
    maximum = Math.max(maximum, running);
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    return { output: "done" };
  };
  await Promise.all([context.router.execute(job), context.router.execute(job)]);
  assert.equal(maximum, 1);
  assert.equal(context.calls.usage.filter((id) => id === "a").length, 2);
  assert.equal(context.router.snapshot().accounts[0].stale, true);
});

test("concurrent usage probes deduplicate per account", async () => {
  const context = fixture();
  await Promise.all([context.router.usage("a"), context.router.usage("a")]);
  assert.deepEqual(context.calls.usage, ["a"]);
});

test("an older successful probe cannot erase a newer dispatch failure", async () => {
  const context = fixture();
  await context.router.refresh();
  let complete;
  context.cli.usage = () => new Promise((resolve) => { complete = resolve; });
  const pending = context.router.poll(context.router.account("a"), { force: true });
  context.router.fail(context.router.states.get("a"), new ColabError("quota"));
  complete({ balance: 100 });
  await pending;
  assert.equal(context.router.snapshot().accounts[0].status, "cooling");
});

test("event log is bounded and snapshots cannot mutate events", () => {
  const context = fixture();
  for (let index = 0; index < 120; index += 1) context.router.record("test", "a");
  const snapshot = context.router.snapshot();
  assert.equal(snapshot.events.length, 100);
  snapshot.events[0].type = "changed";
  assert.equal(context.router.snapshot().events[0].type, "test");
});
