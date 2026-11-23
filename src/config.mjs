import { homedir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";

const fields = new Set([
  "accounts", "colabExecutable", "allowExecution", "minComputeUnits",
  "pollIntervalMs", "probeTimeoutMs", "executionTimeoutMs",
  "cooldownMs", "quotaCooldownMs", "authCooldownMs", "maxCooldownMs",
  "pollConcurrency",
]);

function integer(value, fallback, name, minimum, maximum) {
  const result = value ?? fallback;
  if (!Number.isInteger(result) || result < minimum || result > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return result;
}

export function overlaps(first, second) {
  const child = relative(first, second);
  return child === "" || (child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child));
}

export function normalizeOptions(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new Error("Plugin options must be an object");
  }
  if (Object.keys(options).some((field) => !fields.has(field))) {
    throw new Error("Unknown plugin option; see examples/options.json");
  }
  const accounts = options.accounts ?? [];
  if (!Array.isArray(accounts) || accounts.length > 32) {
    throw new Error("accounts must be an array of at most 32 profiles");
  }
  const seen = new Set();
  const normalized = accounts.map((account) => {
    if (!account || typeof account !== "object" || Array.isArray(account) ||
        Object.keys(account).some((field) => !["id", "home"].includes(field))) {
      throw new Error("Each account accepts only id and home");
    }
    if (!/^[a-z][a-z0-9_-]{0,47}$/.test(account.id) || seen.has(account.id)) {
      throw new Error("Account IDs must be unique lowercase profile names");
    }
    if (typeof account.home !== "string" || !isAbsolute(account.home)) {
      throw new Error("Each account home must be an absolute path");
    }
    const home = resolve(account.home);
    if (overlaps(home, resolve(homedir()))) {
      throw new Error("Account home must not contain the host user's home");
    }
    seen.add(account.id);
    return Object.freeze({ id: account.id, home });
  });
  for (const [index, account] of normalized.entries()) {
    if (normalized.slice(index + 1).some((other) =>
      overlaps(account.home, other.home) || overlaps(other.home, account.home))) {
      throw new Error("Account homes must be distinct and must not nest");
    }
  }
  const colabExecutable = options.colabExecutable ?? "colab";
  if (typeof colabExecutable !== "string" ||
      !(colabExecutable === "colab" || isAbsolute(colabExecutable))) {
    throw new Error("colabExecutable must be colab or an absolute executable path");
  }
  if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(colabExecutable)) {
    throw new Error("Windows requires a native executable or JavaScript file, not a .cmd/.bat shell wrapper");
  }
  if (options.allowExecution !== undefined && typeof options.allowExecution !== "boolean") {
    throw new Error("allowExecution must be boolean");
  }
  const minComputeUnits = options.minComputeUnits ?? 0;
  if (!Number.isFinite(minComputeUnits) || minComputeUnits < 0) {
    throw new Error("minComputeUnits must be a nonnegative finite number");
  }
  const config = {
    accounts: Object.freeze(normalized),
    colabExecutable,
    allowExecution: options.allowExecution ?? false,
    minComputeUnits,
    pollIntervalMs: integer(options.pollIntervalMs, 30_000, "pollIntervalMs", 0, 3_600_000),
    probeTimeoutMs: integer(options.probeTimeoutMs, 8_000, "probeTimeoutMs", 1, 45_000),
    executionTimeoutMs: integer(options.executionTimeoutMs, 30_000, "executionTimeoutMs", 1, 45_000),
    cooldownMs: integer(options.cooldownMs, 30_000, "cooldownMs", 1, 86_400_000),
    quotaCooldownMs: integer(options.quotaCooldownMs, 300_000, "quotaCooldownMs", 1, 86_400_000),
    authCooldownMs: integer(options.authCooldownMs, 900_000, "authCooldownMs", 1, 86_400_000),
    maxCooldownMs: integer(options.maxCooldownMs, 86_400_000, "maxCooldownMs", 1, 604_800_000),
    pollConcurrency: integer(options.pollConcurrency, 4, "pollConcurrency", 1, 8),
  };
  if (Math.max(config.cooldownMs, config.quotaCooldownMs, config.authCooldownMs) > config.maxCooldownMs) {
    throw new Error("maxCooldownMs must cover all configured cooldowns");
  }
  return Object.freeze(config);
}
