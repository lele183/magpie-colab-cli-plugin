import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const root = await mkdtemp(join(tmpdir(), "magpie-colab-tests-host Windows "));
const env = {
  PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
  HOME: root,
  USERPROFILE: root,
  APPDATA: join(root, "AppData", "Roaming"),
  LOCALAPPDATA: join(root, "AppData", "Local"),
  TEMP: join(root, "tmp"),
  TMP: join(root, "tmp"),
  ...(process.platform === "win32" ? {
    SystemRoot: process.env.SystemRoot ?? "C:\\Windows",
    WINDIR: process.env.SystemRoot ?? "C:\\Windows",
    PATHEXT: ".COM;.EXE",
  } : {}),
  XDG_CONFIG_HOME: join(root, ".config"),
  XDG_CACHE_HOME: join(root, ".cache"),
  XDG_DATA_HOME: join(root, ".local/share"),
};
await mkdir(env.TEMP, { recursive: true });
const magpie = process.env.MAGPIE_TEST_EXECUTABLE ?? (process.platform === "win32" ? "magpie.com" : "magpie");
let gateway;

async function startGateway() {
  const reservation = createServer();
  await new Promise((resolve, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", resolve);
  });
  const address = `127.0.0.1:${reservation.address().port}`;
  await new Promise((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
  env.MAGPIE_ADDR = address;
  const executable = process.platform === "win32" ? magpie.replace(/\.com$/i, ".exe") : magpie;
  gateway = spawn(executable, ["serve"], {
    env: { ...env, MAGPIE_NO_ACCOUNTS: "1" },
    cwd: root,
    stdio: "ignore",
    windowsHide: true,
  });
  let failure;
  gateway.on("error", (error) => { failure = error.code; });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (failure || gateway.exitCode !== null) throw new Error(`Isolated gateway stopped: ${failure ?? gateway.exitCode}`);
    const health = spawnSync(magpie, ["healthcheck", "--addr", address], {
      env: { ...env, MAGPIE_NO_ACCOUNTS: "1" }, cwd: root, stdio: "ignore", timeout: 3000, windowsHide: true,
    });
    if (health.status === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Isolated gateway did not become healthy on its dedicated loopback port");
}

function command(args, input = "", subscriptions = false) {
  const result = spawnSync(magpie, args, {
    env: { ...env, ...(subscriptions ? {} : { MAGPIE_NO_ACCOUNTS: "1" }) },
    cwd: root,
    input,
    encoding: "utf8",
    timeout: 45_000,
    maxBuffer: 1_048_576,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Isolated Magpie smoke command failed: ${args.slice(0, 2).join(" ")}; status=${result.status}; ${result.error?.code ?? ""}\n${result.stderr ?? ""}\n${result.stdout ?? ""}`);
  }
  return result.stdout;
}

try {
  console.log(command(["--version"]).trim());
  console.log(command(["data"]).trim());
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
  console.log(`PASS: ${inventory.loaded[0].tools.map((tool) => typeof tool === "string" ? tool : tool.name).join(", ")}; two quota rows at 25 CU each`);
  await startGateway();
  const response = JSON.parse(command(["tool", "magpie-colab-cli-plugin_status", "--refresh", "true", "--json"]));
  assert.equal(response.isError, false);
  const status = JSON.parse(response.content.find((item) => item.type === "text").text);
  assert.equal(status.totalKnownComputeUnits, 50);
  assert.equal(status.availableComputeUnits, 50);
  assert.equal(status.unknownAccounts, 0);
  assert.deepEqual(status.accounts.map((account) => [account.id, account.balance, account.status]), [
    ["mock-a", 25, "healthy"], ["mock-b", 25, "healthy"],
  ]);
  const cachedResponse = JSON.parse(command(["tool", "magpie-colab-cli-plugin_status", "--json"]));
  assert.equal(cachedResponse.isError, false);
  const cached = JSON.parse(cachedResponse.content.find((item) => item.type === "text").text);
  assert.deepEqual(cached.accounts.map((account) => account.checkedAt), status.accounts.map((account) => account.checkedAt));
  console.log("PASS: gateway refreshed status = 50 CU, two healthy profiles; cached status preserves probe timestamps");
  console.log("PASS: isolated Magpie local install, two profile registrations, tools, per-account CU reporting and gateway status invocation; fake CLI only");
} finally {
  if (gateway && gateway.exitCode === null) {
    await new Promise((resolve) => {
      gateway.once("exit", resolve);
      gateway.kill();
    });
  }
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
