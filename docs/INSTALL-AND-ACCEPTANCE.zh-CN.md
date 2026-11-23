# 正式版安装、插件发现与多账号验收

核查日期：2026-11-23。Windows 兼容修复 commit：`4007a39`。本机 Magpie：`0.1.4682`；提交后 `npm test` 为 83/83 通过。

## 先区分两层兼容性

Windows 原生 Magpie 已完成本地安装、工具注册、两个合成账号 CU 上报、临时 gateway 状态查询和本地 mock 子进程验证。

但 Google 官方 Colab CLI 的当前 README 和本项目固定的源码版本都明确只支持 Linux/macOS，尚不支持 Windows。因此，Windows 插件宿主通过测试不等于真实 Colab CLI 已获得 Windows 支持。不能直接承诺“Windows 安装插件后即可登录真实账号并运行”。

真实多账号流程应在 Linux/macOS，或 WSL 中的 **Linux Magpie + Linux Colab CLI** 内进行；WSL 路径尚未在此次任务中运行验收。当前插件没有 Windows 到 WSL 的命令、路径和环境转换桥；不能将 `colabExecutable` 简单设为 `wsl.exe`，也不能把 Windows profile 路径当作 Linux profile 使用。

## 一、Plugins 搜索框实际搜索什么

本结论来自与本机一致的 `v0.1.4682` 源码和官方文档；未对正式运行中的 GUI 发起请求、修改配置或读取其认证数据。

| 入口 | 实际来源和规则 | 本地仓库是否会自动出现 |
|---|---|---|
| Plugins 搜索 | `/api/plugins/search?q=...` 调用 npm 搜索：`<query> opencode`，并搜索 `keywords:pi-package <query>` | 不会扫描磁盘 |
| OpenCode 搜索结果 | 包名/keywords 合起来须包含 `opencode`，且包含 `auth`、`plugin`、`provider` 至少一个；每个 npm 查询取 30 条 | 本项目 keywords 已符合；还需要发布和 npm 索引收录 |
| 社区推荐目录 | `magpie-community/plugins` 的 `registry.json`，本地有内置/缓存副本，正常至多六小时获取一次 | 必须由目录维护者合入条目 |
| Discover 中的 GitHub 非官方插件 | GitHub `magpie-plugin` topic 的公开仓库，要求仓库根目录有可加载的 `package.json` 和入口 | 仅在本地或私有仓库中不会出现 |
| Add a plugin / 选择插件文件夹 | 直接接收本地目录、文件、npm spec 或 Git spec；与搜索不同 | 可立即安装本地路径 |

GitHub 非官方目录在此版本优先读取 `usemagpie.ai/api/plugins/tagged`，再读社区 `dist/tagged.json`，都失败才直接搜索 GitHub。生成目录约每半小时更新，客户端另有十分钟缓存；不能承诺添加 topic 后十分钟内必定出现。GitHub 搜索会排除 fork 和 archived 仓库，且会检查真正可加载的入口。

支持自定义来源，但不必为本地安装配置它们：

- `magpie plugin registry <http(s)-url>` 或 Discover 的 npm registry 设置：更换 npm 兼容注册表。注册表不支持搜索时会尝试公共 npm 搜索。
- `MAGPIE_PLUGIN_MARKET=<url>`：替换社区目录；`off` 使用内置目录。
- `MAGPIE_PLUGIN_CATALOG=<url>`：优先使用指定的 GitHub 非官方聚合目录；`off` 改用 GitHub。它不等于注册本地文件夹。
- 这些配置应在独立宿主中测试。本任务没有修改正式 Magpie 的这些设置。

本次直接向公共 npm 请求 `magpie-colab-cli-plugin` 得到 HTTP 404，搜索结果没有这个包；读取社区 `registry.json` 也没有 Colab 条目。本地 Git commit 不会自动发布或索引。

## 二、怎样让别人搜索到

### 方案 A：发布独立 npm 包

1. 确认 npm 包名使用权、许可证和实际 Colab CLI 兼容范围，补充真实的 `repository`、`homepage`、`bugs`；不虚构仓库 URL。
2. 保留现有 `opencode`、`opencode-plugin`、`magpie-plugin` keywords、`main`/`exports` 和双语说明。
3. 完成发布验收后，由获授权的发布者执行 npm 发布。本任务没有登录 npm、发布包或读取 npm 凭据。
4. 等 npm 搜索收录后，在 Plugins 输入包名或 `colab`。结果仍受 npm 排序、搜索条数、网络和镜像索引影响。
5. 发布后的直接安装命令为 `magpie plugin add npm:magpie-colab-cli-plugin`。当前尚不能用它代替本地路径安装。

独立 npm 包不要求先向 Magpie 仓库提交 PR，也不会自动获得社区审核标记。

### 方案 B：进入社区目录，或发布 GitHub 非官方插件

进入维护者管理的目录，需要向 `magpie-community/plugins` 提交 `registry.json` 条目的 PR。独立发布的包不自行设置 `community: true`；获社区接纳、合入和分发是另一件事。若贡献源码到社区 monorepo，按其当前包命名/发布流程执行，不自行占用 `@magpie-community` scope。

不发布 npm 也可以：将完整可加载源码提交到公开 GitHub 仓库，在仓库 About 中添加 `magpie-plugin` topic，等待非官方目录收录。此时支持 `magpie plugin add github:OWNER/REPO#COMMIT` 直接安装；`OWNER/REPO#COMMIT` 必须替换为真实仓库和提交。

## 三、发布前在本机正式版直接安装

用户在正常 PowerShell 中自行执行的一步命令：

```powershell
magpie plugin add "D:\Code\magpie-colab-cli-plugin"
```

UI 路径为 **Plugins → Add a plugin → 输入上述绝对目录或选择插件文件夹 → 安装**。搜索框里搜不到不影响这个入口。目录按原位置加载，应保留仓库和 `src`，不要只复制 `index.mjs`。

安装后在 **Plugins → Installed → Colab CLI Accounts → Options** 配置账号列表。也可使用 `magpie plugin options <同一绝对路径> <JSON>`；Windows PowerShell 5.1 的原生命令 JSON 引号处理较易出错，优先使用 UI 的 Options 编辑器或 Node `spawnSync` 参数数组。

原生 Windows 配置的目录写作 `C:\\ColabProfiles\\research-a` 这样的 JSON 路径。保持 `allowExecution: false`。配置保存后若运行中的宿主尚未重新加载，在 Installed 中关闭再开启这个插件。它是计算工具插件，模型列表为空，不会出现可选 Colab 聊天模型。

本任务仅提供上述正式安装操作，未替用户执行该命令、修改正式 options 或重启正式宿主。

原生 Windows 可无 Google 凭据复现已完成的验收：

```powershell
Set-Location "D:\Code\magpie-colab-cli-plugin"
npm run test:magpie
node --test --test-name-pattern="full plugin flow" test/plugin.test.mjs
```

第一条测试脚本使用真实本机 Magpie 和 fake Colab，隔离配置并验证双账号各 25 CU、gateway 总计 50 CU。第二条运行完整插件 hook/假子进程测试：`mock-empty` 为零 CU、`mock-quota` 在执行时返回 429、`mock-healthy` 成功；断言尝试列表为 `["mock-quota","mock-healthy"]`，最后账号为 `mock-healthy`。后者验证插件切换逻辑，不冒充真实 Google 429，也不修改正式插件配置。

## 四、真实 Google 多账号：受支持平台的操作指引

以下是供用户在 Linux/macOS shell 中执行的步骤；Windows 用户可在安装了 Linux Magpie、Node 和官方 Colab CLI 的 WSL 中参考。不要调用 Windows 的 Magpie 二进制，也不要把私有账号目录放在 `/mnt/c`、`/mnt/d` 等 Windows 挂载盘。此次没有执行 Google 登录、查询或计算。

### 1. 建立独立验收用 Magpie 配置

先确认 `command -v magpie`、`command -v colab`、`command -v gcloud` 和 `node --version` 对应当前系统的实际安装；Colab CLI 版本和输出格式须与项目调研契约核对。

下面以 WSL 的仓库挂载路径为例；普通 Linux/macOS 改成源码所在路径：

```sh
repo=/mnt/d/Code/magpie-colab-cli-plugin
colab_test_home="$HOME/.local/share/magpie-colab-acceptance"
install -d -m 700 "$colab_test_home"
m() {
  env -i PATH="$PATH" HOME="$colab_test_home" \
    XDG_CONFIG_HOME="$colab_test_home/.config" \
    XDG_CACHE_HOME="$colab_test_home/.cache" \
    XDG_DATA_HOME="$colab_test_home/.local/share" \
    MAGPIE_ADDR=127.0.0.1:3499 magpie "$@"
}
m plugin add "$repo"
```

先确认 `3499` 空闲；已占用则修改上面 wrapper 的端口，不停止原有进程。在后续每个终端中保持相同的 `colab_test_home`、`repo` 和 `m` 定义。

生成只含目录、可执行文件和开关的 options：

```sh
options_file="$colab_test_home/options.json"
node --input-type=module - "$colab_test_home" "$(command -v colab)" > "$options_file" <<'JS'
import { join } from "node:path";
const [root, executable] = process.argv.slice(2);
console.log(JSON.stringify({
  colabExecutable: executable,
  allowExecution: false,
  accounts: ["research-a", "research-b"].map((id) => ({
    id, home: join(root, "profiles", id),
  })),
}, null, 2));
JS
m plugin options "$repo" "$(cat "$options_file")"
```

### 2. 每个 profile 分别登录 ADC，再注册别名

在同一个 shell 中执行，每轮在 Google 页面手动选择不同的 Google 账号：

```sh
for id in research-a research-b; do
  profile_home="$colab_test_home/profiles/$id"
  install -d -m 700 "$profile_home" "$profile_home/.config" "$profile_home/.config/gcloud"
  env -i PATH="$PATH" HOME="$profile_home" \
    XDG_CONFIG_HOME="$profile_home/.config" \
    CLOUDSDK_CONFIG="$profile_home/.config/gcloud" \
    gcloud auth application-default login \
      --scopes=openid,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/colaboratory
done
m plugin login colab-cli
m plugin login colab-cli
```

两个 `plugin login` 提示分别输入 `research-a`、`research-b`。这只注册 profile 名称，不代替 Google 登录。不要打开、复制或粘贴 ADC 内容，也不要用 `print-access-token` 验证身份；由用户核对 Google 登录页面所选账号。

Google 登录由 gcloud 写入该 profile 的私有位置；本插件执行时使用显式 ADC 路径，并将运行期 `CLOUDSDK_CONFIG` 指向另一目录，避免缺失凭据时意外发现其他机器凭据。

### 3. 检测各账号 CU

```sh
m quota colab-cli --json
```

检查每个 profile 的 `windows[].balance`、`unit: "CU"` 和 `display`。未知或认证失败不得当作零余额或可用额度。账号发现不能设为关闭；`MAGPIE_NO_ACCOUNTS=1` 会同时隐藏插件账号额度。

在一个终端运行独立验收 gateway：

```sh
m serve
```

另一个具有相同 wrapper 的终端：

```sh
m tool magpie-colab-cli-plugin_status --refresh true --json
m tool magpie-colab-cli-plugin_status --json
```

查看 `accounts[].id/balance/status`、`availableComputeUnits`、`unknownAccounts`。`totalKnownComputeUnits` 包含过期/冷却记录，不能视为全部可用余额。状态工具的 JSON 可能封装在 MCP `content[].text` 中，里面才是上述 snapshot。

### 4. 验证耗尽跳过与 429 后切换

先运行前面的无凭据 mock 测试，确认确定性的零余额和 429 分支。不要为了验收耗尽真实 CU 或主动制造远端 429。

真实账号验证只在用户已分别准备好同名 `prepared-session` 的情况下进行；每个 profile 的 session 元数据须由官方 CLI 在自己的 `--config` 路径下管理。当前插件不会创建会话，也不会把账号 A 的运行时、文件或内存迁移给账号 B。

用户决定使用已有会话后，将非秘密 `options.json` 的 `allowExecution` 改为 `true`，重新运行 `m plugin options "$repo" "$(cat "$options_file")"`；若当前验收 gateway 未重载，仅停止并重启这个测试 gateway。然后提交幂等的轻量代码：

```sh
m tool magpie-colab-cli-plugin_execute \
  --session prepared-session --code 'print(1 + 1)' --replaySafe true --json
m tool magpie-colab-cli-plugin_status --json
```

预期判据：

- A 在预检时 CU 为零或不高于 `minComputeUnits`：跳过 A，只向健康 B 提交。`attempts` 不包含未提交代码的 A。
- A 在提交后返回可分类的 429：A 进入 `quota` 冷却，允许幂等重放时尝试 B。执行结果应有 `accountId: "research-b"`、`attempts: ["research-a","research-b"]`，同一 gateway 的状态中有 A 的冷却和切换事件。
- 不设置 `replaySafe: true` 时，提交后错误会停止，不自动重放。未知余额、安装错误、普通 Python 错误及所有账号不可用都有不同处理，不能一概宣称已故障切换。
- 冷却期内即使强制刷新也不提前重试；到期后成功探测才恢复。成功后的选择具有粘性，不会每次随机轮换。
- 状态在单个插件宿主内存中，重启会重置。`magpie quota` 的新 CLI 宿主不共享运行中 gateway 的冷却和事件，应通过同一 gateway 的 `status` 工具验收。

本次交付未执行上述真实账号步骤。Windows 正式 GUI 直接调用 WSL/Linux 计算仍需要另行设计和验证桥接方案。

## 核查依据

- [Magpie 官方插件文档](https://usemagpie.ai/docs/plugins)：安装、发布和列表约定。
- [v0.1.4682 GUI 插件路由](https://github.com/yetone/magpie/blob/v0.1.4682/internal/gui/plugins.go)：搜索、目录、文件夹选择、添加与 options。
- [v0.1.4682 market.go](https://github.com/yetone/magpie/blob/v0.1.4682/internal/plugin/market.go)：npm 查询/过滤、六小时目录缓存、`MAGPIE_PLUGIN_MARKET`。
- [v0.1.4682 github.go](https://github.com/yetone/magpie/blob/v0.1.4682/internal/plugin/github.go) 和 [catalog.go](https://github.com/yetone/magpie/blob/v0.1.4682/internal/plugin/catalog.go)：GitHub topic 与预生成目录。
- [v0.1.4682 registry.go](https://github.com/yetone/magpie/blob/v0.1.4682/internal/plugin/registry.go)：npm registry 设置和回退。
- [社区 registry 与提交规则](https://github.com/magpie-community/plugins#the-market)。
- [Google 官方 Colab CLI README](https://github.com/googlecolab/google-colab-cli)：平台支持、安装方式、ADC scopes 与 CLI 命令。
- [gcloud ADC 登录文档](https://cloud.google.com/sdk/gcloud/reference/auth/application-default/login)。
- 本仓库 `index.mjs`、`src/colab.mjs`、`src/router.mjs`、`test/plugin.test.mjs` 和 `scripts/magpie-smoke.mjs`：实际工具接口与 mock 验收。
