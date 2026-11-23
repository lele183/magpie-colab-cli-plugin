import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const root = await mkdtemp(join(tmpdir(), "magpie-colab-tests-host-"));
const env = {
  PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
  HOME: root,
  XDG_CONFIG_HOME: join(root, ".config"),
  XDG_CACHE_HOME: join(root, ".cache"),
  XDG_DATA_HOME: join(root, ".local/share"),
};

function command(args, input = "", subscriptions = false) {
  const result = spawnSync("magpie", args, {
    env: { ...env, ...(subscriptions ? {} : { MAGPIE_NO_ACCOUNTS: "1" }) },
    cwd: project,
    input,
    encoding: "utf8",
    timeout: 45_000,
    maxBuffer: 1_048_576,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Isolated Magpie smoke command failed: ${args.slice(0, 2).join(" ")}; install magpie and allow its Bun runtime download`);
  }
  return result.stdout;
}

try {
  const executable = join(project, "test/fixtures/fake-colab.mjs");
  command(["plugin", "add", project]);
  command(["plugin", "options", project, JSON.stringify({
    colabExecutable: executable,
    allowExecution: false,
    accounts: ["mock-a", "mock-b"].map((id) => ({ id, home: join(root, "profiles", id) })),
  })]);
  for (const id of ["mock-a", "mock-b"]) command(["plugin", "login", "colab-cli"], `${id}\n`);
  const inventory = JSON.parse(command(["plugin", "list", "--json"]));
  const provider = inventory.providers.find((candidate) => candidate.id === "colab-cli");
  assert.equal(provider.accounts.length, 2);
  assert.equal(provider.usage, true);
  assert.deepEqual(provider.models, []);
  assert.equal(inventory.loaded[0].tools.length, 2);
  const quotas = JSON.parse(command(["quota", "colab-cli", "--json"], "", true));
  assert.equal(quotas.length, 2);
  for (const quota of quotas) {
    assert.equal(quota.windows[0].balance, 25);
    assert.equal(quota.windows[0].unit, "CU");
  }
  console.log("PASS: isolated Magpie local install, two profile registrations, tools and per-account CU reporting; fake CLI only");
} finally {
  await rm(root, { recursive: true, force: true });
}
