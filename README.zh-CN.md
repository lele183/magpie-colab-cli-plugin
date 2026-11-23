<img src="assets/icon.svg" width="64" height="64" alt="">

# Magpie Colab CLI 多账号路由与故障切换插件

[English](README.md)

为多个独立 Google Colab CLI 账号汇聚 **Compute Units（CU，计算单元）** 余量，跳过耗尽或异常账号，按顺序故障切换，支持冷却恢复和事件状态输出。

插件使用 Magpie 官方 v1 插件协议，提供两个计算工具及 `colab-cli` 账号用量 provider。Colab 是计算服务，provider 的模型列表为空；执行任务走工具入口。路由保留上次成功账号，失败后按配置顺序选择下一个健康账号。

**执行默认关闭**。插件只向已存在的具名会话提交代码，没有创建运行时、申请 GPU、生产部署或远端 Git push 入口。

## 环境与兼容性

- 开发和测试：Node.js 22+；Magpie 在其自己的 Bun 插件宿主中加载插件。
- 已在 **Magpie 0.1.4685** 上验证本地安装、账号引用注册与 CU 上报，验证日期为 **2026 年 11 月 23 日**。
- 本机 Windows PowerShell 实测环境为 **Node.js 22.19.0 / Magpie 0.1.4682**。Windows 账号目录须位于支持 ACL 的 NTFS 文件系统且归当前用户所有；插件通过 Windows PowerShell 检查 ACL，新建目录设置私有 ACL，已有目录向其他身份开放访问时拒绝使用（SYSTEM、Administrators 除外）。POSIX 系统保留 `0700` 检查。
- 真实使用需自行安装 Google 官方 [`colab` CLI](https://github.com/googlecolab/google-colab-cli)，具备 `--auth adc`、`--config`、`usage` 和 `exec --session`。开发过程**未安装或调用真实 Colab CLI**；适配依据为[调研记录](docs/RESEARCH.md)中固定版本的官方源码。
- 操作者提前为各账号建立独立 ADC 认证。插件自身不打开或解析凭证文件；后续真实使用时由官方 CLI 在隔离配置内自行认证。

无 npm 依赖、无安装脚本。安装、mock 测试、读取缓存状态均不需要 Google 凭证。

**真实计算的平台限制**：Google 官方 Colab CLI 当前只支持 Linux/macOS，尚不支持 Windows。这里的 Windows 验证覆盖 Magpie 宿主与 fake CLI；真实账号在 Linux/macOS 或 WSL 中的 Linux Magpie/Colab 环境另行验收，当前没有原生 Windows 到 WSL 的执行桥。详见[正式版安装、搜索发现与多账号验收指引](docs/INSTALL-AND-ACCEPTANCE.zh-CN.md)，其中包含本地一步安装、发布途径、独立 ADC 和零 CU/429 切换步骤。

## 本地安装

在本仓库执行：

```sh
npm test
npm run check
magpie plugin add "$PWD"
magpie plugin options "$PWD" "$(cat examples/options.json)"
magpie plugin list --json
```

设置 options 前，请编辑不含秘密的示例配置，为每个账号指定自己有权限使用的绝对目录。`/srv/magpie-colab/accounts/...` 只是示例，安装不会创建这些账号目录；也可使用当前用户 HOME 下的独立子目录。既有账号目录必须属于当前用户，POSIX 权限为 `0700`，Windows 使用私有 ACL；目录不能相同、互相嵌套或经过符号链接。

请保留仓库目录。Magpie 可安装本地包目录，入口还会导入 `src/` 中的模块。真实宿主确认的工具名称为：

- `magpie-colab-cli-plugin_status`
- `magpie-colab-cli-plugin_execute`

工具前缀来自包名。

Windows JSON 配置请使用带盘符的绝对路径，例如 `C:\\ColabProfiles\\research-a`。`colabExecutable` 使用原生 `colab.exe` 或 JavaScript 入口的绝对路径；插件明确拒绝 `.cmd`/`.bat` 包装器，子进程不经过命令 shell。JavaScript 由宿主 Node/Bun 解释执行，因此测试不依赖 POSIX 可执行位、shebang 或 Git 的 `fileMode`。

可在 PowerShell 执行 `npm run test:magpie` 复现隔离验证。脚本将 `HOME`、`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、XDG 和临时目录全部指向新建测试目录，使用本机 `magpie.com`，测试含空格路径，并启动专用回环端口的临时 gateway 调用刷新/缓存状态工具，结束后停止该 gateway 并删除测试目录。Magpie 不在 `PATH` 时可用 `MAGPIE_TEST_EXECUTABLE` 指定绝对路径。首次运行可能下载 Bun 插件宿主到测试缓存；Colab 始终为 fake CLI。

## 独立认证与账号注册

官方 CLI 当前 OAuth 方式使用固定的系统 keyring service/username；**仅修改 HOME 不能隔离 keyring**。本插件固定使用 `--auth adc`，逐账号设置显式 `GOOGLE_APPLICATION_CREDENTIALS` 路径，并清除除 `PATH` 和 Windows 系统目录外的继承环境。Windows 的 `USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`TEMP` 和 `TMP` 也指向账号私有目录。执行时 `CLOUDSDK_CONFIG` 指向 `.config/gcloud-runtime`，显式 ADC 则保留在 `.config/gcloud`；两个路径必须不同，因为 Google Auth 对 SDK 默认 ADC 路径有特殊分支，文件缺失时可能继续发现机器凭证。使用不同的显式路径后，ADC 缺失会在回退发现前直接失败。

下面是操作者自行执行的**手工认证示例**，会启动 Google 登录流程；每个账号分别使用不同目录、不同 Google 身份。本次开发没有执行这些真实登录命令：

```sh
profile_home=/srv/magpie-colab/accounts/research-a
install -d -m 700 "$profile_home" "$profile_home/.config" "$profile_home/.config/gcloud"
env -i PATH="$PATH" HOME="$profile_home" \
  XDG_CONFIG_HOME="$profile_home/.config" \
  CLOUDSDK_CONFIG="$profile_home/.config/gcloud" \
  gcloud auth application-default login \
  --scopes=openid,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/colaboratory
```

不要把 Google Token 粘贴到 Magpie 或 options。插件不读取凭证验证 Google 身份，操作者需确保不同目录登录了期望的不同账号。

随后重复注册不含秘密的账号 ID：

```sh
magpie plugin login colab-cli
# 在提示中输入 research-a。
magpie plugin login colab-cli
# 在提示中输入 research-b。
magpie quota colab-cli --json
```

插件借助宿主 OAuth hook 保存多个**账号引用**，结果中只有 profile ID 和空的 access/refresh 字段；此步骤不会发起 Google OAuth。真正的 Google 登录由 `gcloud`/Colab 负责。Magpie 的订阅发现功能需要开启，`MAGPIE_NO_ACCOUNTS=1` 同样会隐藏插件订阅的用量。

## 余量与健康状态

运行着包含此插件的 Magpie gateway 时：

```sh
magpie tool magpie-colab-cli-plugin_status --json
magpie tool magpie-colab-cli-plugin_status --refresh true --json
```

不带 refresh 时只读缓存，无子进程和网络请求。refresh 有限并发调用各账号的 `colab ... usage`；冷却中的账号继续休息，不会因强制刷新被提前启用。`auth.usage` 按需查询对应单个账号。插件没有常驻后台轮询定时器。

解析的是官方当前真实输出格式：

```text
Current balance: 25.00 compute units
Usage rate: 1.00/hr
Active assignments: 1
```

每个账号状态包含余额、每小时消耗率、活动分配数、检查时间、可用性、是否过期、失败类别、冷却截止时间、执行成功数和失败数。汇总字段：

| 字段 | 含义 |
|---|---|
| `currentAccount` | 上次执行成功的账号 |
| `totalKnownComputeUnits` | 最近已知 CU 余额之和，包括过期与冷却账号，不代表均可立即使用 |
| `availableComputeUnits` | 健康、余额新鲜且超过保留阈值的账号 CU 之和 |
| `unknownAccounts` | 从未成功取得余额的账号数 |
| `events` | 最近 100 条带序号、时间的选择、尝试、冷却与恢复事件 |

未知余额不会伪装成 0 或虚构额度。CU 是剩余余额，不是百分比；Magpie 的通用字段可能自行补入默认 `used`/`remaining`，本服务应读取 `windows[].balance`、`unit: "CU"` 和 `display`。

## 执行与故障切换

真实执行前，操作者需在各账号中提前准备**相同本地会话名称**的运行时，并在明确允许使用这些运行时后设置 `allowExecution: true`。插件不创建会话。修改 options 后，如 gateway 未重载插件，请自行重载或重启。

工具参数示例：

```json
{
  "session": "prepared-session",
  "code": "print(sum(range(10)))",
  "replaySafe": true
}
```

通过已有 gateway 调用：

```sh
magpie tool magpie-colab-cli-plugin_execute \
  --session prepared-session \
  --code 'print(sum(range(10)))' \
  --replaySafe true --json
```

执行规则：

1. 检查余量缓存，跳过余额未知、CU 小于等于 `minComputeUnits` 或仍在冷却的账号。
2. 首次从配置中的首个账号开始；后续优先保留上次成功账号，再依次向后并环绕。
3. 遇到 CU 耗尽、429/quota、认证失效、临时服务错误时记录冷却。已提交的任务只有显式 `replaySafe: true` 才会在下个健康账号重新执行，每个账号每次请求最多尝试一次。
4. 冷却到期后重新探测，余额正常则恢复。恢复的账号不会抢占当前成功账号。
5. 成功返回账号 ID、尝试列表和 stdout；全部不可用时返回 `error`、尝试列表与状态快照。

提交代码前的预检查可以直接跳过故障账号。提交后，进程失败或超时并不能证明远端没有开始运行，因此 `replaySafe` 默认是 `false`，只应为可安全重复的幂等任务开启。Python/业务代码错误不会被当成额度耗尽，也不会自动重复执行。普通 CLI 错误由 Magpie 工具错误机制呈现。

故障切换是向另一个账号的已准备会话重新提交同一份代码，**不迁移内存、文件、GPU、检查点或 notebook 状态，也不保证恰好执行一次**。代码经 stdin 传输，不读取本地代码文件、不经过 shell。成功 stdout 会作为结果返回，请避免让远端代码打印敏感数据。

## 配置

完整示例见 [examples/options.json](examples/options.json)。未知配置字段会被拒绝，配置不接受凭证。

| 配置项 | 默认值 | 含义 |
|---|---|---|
| `accounts` | `[]` | 最多 32 个按顺序排列的 `{id, home}`；唯一小写账号 ID |
| `colabExecutable` | `colab` | 通过 PATH 查找，或指定可执行文件绝对路径 |
| `allowExecution` | `false` | 操作者明确允许在已有运行时执行 |
| `minComputeUnits` | `0` | 余额必须严格大于此阈值 |
| `pollIntervalMs` | `30000` | 按需余量缓存时长；`0` 表示不缓存 |
| `probeTimeoutMs` | `8000` | 单次余量子进程超时，最大 45000 |
| `executionTimeoutMs` | `30000` | 单次执行子进程超时，最大 45000 |
| `pollConcurrency` | `4` | 余量查询并发数，范围 1–8 |
| `cooldownMs` | `30000` | 临时服务错误或未知查询错误的休息时间 |
| `quotaCooldownMs` | `300000` | CU 耗尽/限流后的休息时间 |
| `authCooldownMs` | `900000` | 认证失效后的休息时间 |
| `maxCooldownMs` | `86400000` | 含 `Retry-After` 的冷却上限，需覆盖所有基础冷却时间 |

时间均为整数毫秒。每个 hook 总预算 50 秒，低于 Magpie 文档的一分钟限制；执行在插件实例中串行，账号探测去重并限制并发。冷却、当前账号、事件历史仅存在于单个插件宿主进程内存，宿主重启会重置；独立 CLI/宿主进程不共享路由状态。

零付费 CU 账号默认不参加路由，即使仍可能使用免费 CPU。余额精度受官方 CLI 两位小数输出限制。

工具作用于 options 指定的整个账号组。Magpie 语言模型路由组、模型账号 allowlist 不会进一步筛选此计算工具中的账号；共享 gateway 应通过工具访问控制或独立 gateway/configuration 隔离授权范围。

## 无凭证验证

```sh
npm test
npm run check
npm run test:coverage
npm pack --dry-run
# 可选：要求本机有 Magpie，并允许下载其 Bun 宿主。
npm run test:magpie
```

单元与子进程测试使用 mock/fake CLI，不访问 Google 服务、凭证内容或真实运行时。覆盖多账号余量汇聚、并发轮询、缓存、零/负/未知余额、quota/auth/临时异常切换、冷却恢复、粘性路由、重放许可、取消、超时、输出上限、目录与环境隔离、过期查询竞态等。

可选宿主验收脚本会创建并清理临时 HOME/config，在里面安装本地插件，注册两个合成账号，只用 fake CLI 验证两个 CU 用量卡片，不修改日常 Magpie 配置。普通 quota loader 只在空的测试 HOME 中运行，其中的账号引用完全由测试生成。

另见[接口调研与设计](docs/RESEARCH.md)、[验证记录](docs/VALIDATION.md)及[向 Magpie 提交的清单](docs/SUBMISSION.md)。

## Git 与提交状态

本仓库已创建初始提交，开发分支为 `feat/colab-cli-multi-account`，功能、测试、文档分别原子提交。repo-local 开发身份为 `Magpie Plugin Developer <magpie-plugin-dev@example.invalid>`；之后以个人身份提交前可修改：

```sh
git config --local user.name "Your Name"
git config --local user.email "you@example.com"
```

未执行远端 push、社区提交或 npm 发布。采用 MIT 许可证，发布前请核对提交清单。
