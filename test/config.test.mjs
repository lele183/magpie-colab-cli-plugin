import assert from "node:assert/strict";
import { homedir } from "node:os";
import { parse, resolve } from "node:path";
import test from "node:test";
import { normalizeOptions } from "../src/config.mjs";

test("defaults are inert and execution is disabled", () => {
  const config = normalizeOptions();
  assert.deepEqual(config.accounts, []);
  assert.equal(config.allowExecution, false);
  assert.ok(Object.isFrozen(config));
});

test("account profiles are copied and frozen", () => {
  const input = { accounts: [{ id: "research-a", home: "/tmp/colab-a" }] };
  const config = normalizeOptions(input);
  input.accounts[0].home = "/tmp/changed";
  assert.equal(config.accounts[0].home, resolve("/tmp/colab-a"));
  assert.ok(Object.isFrozen(config.accounts[0]));
});

for (const [description, options] of [
  ["unknown field", { token: "synthetic-test-value" }],
  ["bad object", []],
  ["null options", null],
  ["duplicate ids", { accounts: [{ id: "a", home: "/tmp/a" }, { id: "a", home: "/tmp/b" }] }],
  ["invalid id", { accounts: [{ id: "../escape", home: "/tmp/a" }] }],
  ["relative directory", { accounts: [{ id: "a", home: "./a" }] }],
  ["nested directories", { accounts: [{ id: "a", home: "/tmp/a" }, { id: "b", home: "/tmp/a/b" }] }],
  ["same directory", { accounts: [{ id: "a", home: "/tmp/a" }, { id: "b", home: "/tmp/a/../a" }] }],
  ["host home", { accounts: [{ id: "a", home: homedir() }] }],
  ["host ancestor", { accounts: [{ id: "a", home: parse(homedir()).root }] }],
  ["credential option", { accounts: [{ id: "a", home: "/tmp/a", token: "synthetic-test-value" }] }],
  ["shell executable", { colabExecutable: "colab; echo unexpected" }],
  ["negative threshold", { minComputeUnits: -1 }],
  ["nonfinite threshold", { minComputeUnits: Infinity }],
  ["invalid boolean", { allowExecution: "yes" }],
  ["invalid polling", { pollConcurrency: 0 }],
  ["invalid timeout", { probeTimeoutMs: 50_000 }],
  ["invalid cooldown", { maxCooldownMs: 1 }],
  ["too many profiles", { accounts: Array.from({ length: 33 }, (_, index) => ({ id: `profile-${index}`, home: `/tmp/profile-${index}` })) }],
]) {
  test(`reject ${description}`, () => assert.throws(() => normalizeOptions(options)));
}
