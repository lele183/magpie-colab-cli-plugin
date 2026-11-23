import { normalizeOptions } from "./src/config.mjs";
import { ColabCli } from "./src/colab.mjs";
import { AccountRouter } from "./src/router.mjs";

const PROVIDER = "colab-cli";

function budget(context = {}) {
  const timeout = AbortSignal.timeout(50_000);
  return context.abort ? AbortSignal.any([context.abort, timeout]) : timeout;
}

export const ColabCliPlugin = async (_input, options) => {
  const config = normalizeOptions(options);
  const router = new AccountRouter(config, new ColabCli(config));
  return {
    config: async (settings) => {
      settings.provider ??= {};
      settings.provider[PROVIDER] ??= { name: "Colab CLI Accounts", models: {} };
    },
    auth: {
      provider: PROVIDER,
      maxConcurrency: 1,
      methods: [{
        type: "oauth",
        label: "Register an existing Colab profile (no Google secrets)",
        prompts: [{
          type: "text",
          key: "profileId",
          message: "Configured Colab profile ID",
        }],
        async authorize(inputs) {
          const profile = config.accounts.find((account) => account.id === inputs?.profileId?.trim());
          if (!profile) {
            return { type: "failed", error: "Enter a profile ID from the plugin's accounts options" };
          }
          return {
            url: "",
            method: "auto",
            instructions: "Registers only this profile's name. Authenticate ADC separately in its isolated directory.",
            async callback() {
              return {
                type: "success", access: "", refresh: "", expires: 0,
                accountId: profile.id, profileId: profile.id,
              };
            },
          };
        },
      }],
      loader: async () => ({
        fetch: async () => Response.json(
          { error: { message: "Colab provides compute tools; call the execute tool", type: "unsupported_operation" } },
          { status: 501 },
        ),
      }),
      async usage(getAuth) {
        const auth = await getAuth();
        const id = auth?.profileId;
        if (!config.accounts.some((account) => account.id === id)) {
          return { error: "Configure and register a Colab profile ID", windows: [], signIn: "kept" };
        }
        return router.usage(id, { signal: budget() });
      },
    },
    tool: {
      status: {
        description: "Inspect configured Colab profiles, compute-unit balances, cooldowns and failover events. Refresh only queries usage; it never creates a runtime.",
        args: {
          type: "object",
          properties: { refresh: { type: "boolean", description: "Poll balances now; active cooldowns remain in force" } },
          additionalProperties: false,
        },
        async execute(args = {}, context) {
          return JSON.stringify(args.refresh
            ? await router.refresh({ force: true, signal: budget(context) })
            : router.snapshot());
        },
      },
      execute: {
        description: "Execute Python on an EXISTING named Colab session. Requires operator option allowExecution. Accounts are isolated; each needs its own session with this name. replaySafe explicitly permits rerunning an idempotent job after an ambiguous remote failure.",
        args: {
          type: "object",
          properties: {
            code: { type: "string", minLength: 1, maxLength: 131072 },
            session: { type: "string", pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$" },
            replaySafe: { type: "boolean", default: false },
          },
          required: ["code", "session"],
          additionalProperties: false,
        },
        async execute(args, context) {
          return JSON.stringify(await router.execute(args, { signal: budget(context) }));
        },
      },
    },
  };
};
