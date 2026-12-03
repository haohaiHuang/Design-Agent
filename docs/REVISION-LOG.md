# REVISION-LOG — 设计代理修订记录

本文件记录每次对设计代理（design-references 工作流）的修订点，供下次用 DSH 修订时直接定位、不需要从零读全部 skill 文件。

**修订方式**：每节说明「改了哪个文件、哪个位置、改成什么、为什么」。改完本仓库后同时同步 pi 版对应文件（见每节「pi 版同步」），或反之。

---

## 2026-12-03 · M4：技能根去掉绝对路径（来源：pi 侧风险）＋ 绑定进校验面

**背景**：pi 指出 M0 的 `customSkillDirs: /Users/huanghaohai/…/skills` 是硬编码绝对路径——换机 / 移仓库会**静默失效**，症状与 M0 修复前一样（技能不在目录里，没人报错）；并类比 `cca8abf`（`{{cwd}}` 在 0.2.1 未注册）。它还指出：`check-checks-sync.mjs` 本来就会扫"副本在哪"，但 `customSkillDirs` 不在扫描里。

**我的评估**：风险真实，但严重度要修正两点——① 这台机器的安装本来就被绝对路径钉死（profile `package.json` 全是 `link:/…`），仓库一挪插件先挂且**是响的**；② 真正的漏洞在**测量面**：没人核对这个绑定，所以"静默"不是路径造成的，是没人查造成的。

### 改动 1：技能根改走 DSH 默认用户根（预设里不再有绝对路径）

- 机器侧：`~/.dsh/skills/design-references` → 本仓 `skills/design-references`；`hallmark` 同理（软链，单源不漂移）。
  `~/.dsh/skills` 是 `skill-filesystem` 的 `user-dsh` 默认根，任何预设都能用到；**预设内不写 `customSkillDirs`**。
- 预设：删掉 `config.customSkillDirs`，留一段注释说明"为什么刻意不写"与断链的症状。
- 为什么不用 DSH 自带的 `!!js createRequire(baseUrl).resolve(...)` 自解析：`baseUrl` 在预设 bundle 的 patch 里指向什么**没有文档化**（`composition-reference.md` 只说 evaluated against the Loader context），猜错的后果是预设**挂载失败**——比现在的静默失效更糟，且本地无法证伪（要重启 + 开新会话）。默认根方案不依赖任何解析语义。

### 改动 2：把绑定放进校验面（`scripts/check-checks-sync.mjs`）

新增「技能根绑定」段：逐个验 `~/.dsh/skills/<name>` 是否存在、`realpath` 后是否含 `SKILL.md`、是否指向本仓（软链）或与本仓树指纹相同（副本）；任何一项不满足 → ❌ + 退出 1，并给出修复命令。这样断链会**在校验时炸**，而不是等你某天发现技能加载不到。

### 改动 3：persona 让"技能加载不到"变响（`presets/design-agent-preset/cordis.patch.yml`）

「依赖分层」的方法层下加一条：`skill("design-references")` / `skill("hallmark")` **加载失败必须立刻停下并明说「技能未加载」**，不得凭记忆继续、不得假装已按技能流程执行。理由：静默失败最坏的结果不是少一个文件，是 agent **照着记忆**跑完整个流程还声称合规。

### 改动 4：README 双语（维护段 + 安装命令）

技真源改为默认根软链；给出 `ln -sfn` 安装命令与 4 处平台副本的 rsync 命令；注明两项都有机器核对。

### 为什么（判据）

§2-② 判断真实性：绑定错了而没人报，等于整条"判断为真"链断裂；§3-③ 显式结构 > DRY：不为此引入跨仓抽象，直接用"默认根 + 软链 + 校验段"三件事闭环。

### 怎么验证

- `node plugins/design-router/scripts/check-checks-sync.mjs <pi>/extensions/design-router/checks` → **退出码 0**，技能根段两行 ✅（design-references / hallmark → 本仓（软链））。
- 软链生效的即时证据：建立软链后，本会话注入的技能目录**立即出现 `design-references`**（此前目录里没有它）。
- 插件测试 **35/35**；预设 `cordis.patch.yml` YAML 解析合法。

### 遗留 / 边界

- `~/.dsh/skills` 的软链属**机器侧安装状态**，不入仓库（与 4 处平台副本同性质）；换机后按 README 维护段两行命令重建。
- 未选 `!!js` 自解析（理由见改动 1）；若将来 `baseUrl` 语义被文档化，可再评估。
- **pi 指出的叙述引用保留**：14 处 `my-pi-skills` 出现在头注释 / `index.mjs:12` 的"移植自" / `registry.json` 的 source 字段 / `docs/cross-repo/` / 本文件——那是出处记录，改掉等于伪造出处。与 `14fba46` 的「历史不改写」一致。

---

## 2026-12-03 · 与 pi 分家（M0–M3）

**背景**：用户宣布「Design agent 和 pi 要分家了」。pi 侧给出 M1/M2/M3（findAssetsDir 收敛、对账脚本改语义、平台副本收敛）与 N1/N2（历史不改写、互不追债）。我核对了它的事实（全部属实），另发现一条它没看到的、**当时就是坏的**：**技能根本加载不到**——`~/.agents/skills/` 里只剩 pi 改名后的 `design-mode`，`~/.dsh/skills/` 里也没有，而 persona 第一条硬要求是"第一动作必须加载 `design-references`"。加上 `hallmark` 当时也是从 pi 的活树读的，所以补了 M0 并排在第一位。执行顺序 **M0 → M1 → M3 → M2**。

> **目的级变更备案（AGENTS.md §3.B.5）**：与上游的关系（谁是方法论真源、同步方向）属目的级，用户已明确宣布分家；§4 事实基线随之改写，§5 记 v1.1。

### 改动 M0：技能根绑定到本仓（`presets/design-agent-preset/cordis.patch.yml`）

`skill-filesystem` 行加 `config.customSkillDirs: [<本仓>/skills]`。效果：`design-references` 与 `hallmark` 都从本仓解析（`customSkillDirs` 优先级高于用户根），不再依赖 `~/.agents/skills`；保留 `includeDefaultRoots` 以免误伤项目级/用户级技能。**这条是分家里唯一"原本就是坏的"**——不修，persona 第一步永远是空操作。

### 改动 M1：桶契约候选收敛（`scripts/design-tokens.mjs`）

`findAssetsDir()` 候选从「env → `~/.agents/skills/…` → 本仓 → `~/.pi/agent/skills/…`」改为「**env → 本仓**」。理由：后两条自 pi 改名后就永久 MISS，且"先猜外部再兜底自己"的顺序本身就是错的设计。错误文案同步改成与逻辑一致（不再说"先装 design-references skill"）；删掉不再使用的 `homedir` 导入；**补一条主路径测试**（不注入 `DESIGN_ASSETS_DIR` 也能命中本仓 assets）——原测试两处都注入 env，主路径零覆盖。

### 改动 M2：对账脚本改「分叉基线仪表盘」（`scripts/check-checks-sync.mjs`）

- 头注释写死分叉日与用途：分家后覆盖差异是常态，本脚本只对**未登记**的差异报警。
- `KNOWN_GAPS` → `KNOWN_DIVERGENCE`，语义改为"**已承认、不待消除**"；补登 `HC-10`（上一轮加闸门时漏登，正是它把脚本报成 ❌）。
- 未登记差异仍 ❌ + 退出 1（只留给真正的意外：谁动了覆盖却没记录）。
- TOK-* 与整模块缺口的措辞改为"上游有、本仓无（分家后不追债）"，不再写"整块待移植"。

### 改动 M3：平台副本收敛 + 技能基线升级

- 先做三方比对，发现一个反直觉事实：**本仓的 `SKILL.md` / `references/workflow.md` 比 4 份平台副本旧**——副本已是"依赖分层版"（技能名解耦、自评四维），`workflow.md` 还含 HC-9 的七类字段与实现映射表；本仓停在旧版（仍点名 `design-md-skill`/`kami`，§5 只有六类字段）。pi 的 `design-mode` 是它自己的重构方向（playbooks/、anti-patterns.md），不是本仓该跟的线。
- 处理：**采用副本为基线**（`cp` 两件到本仓）→ 去掉分家前遗留的「（pi）」标注 → `rsync -a --delete` 同步 4 处平台副本 → `build-registry.mjs` 重生成 manifest。
- 结果：5 处技能树指纹统一 `sha256:a6d8e74072a426b1`（本仓 + workbuddy/codex/claude/trae-work）；`~/.pi/agent/skills` 与 `~/.agents/skills` 两处副本已不存在（不依赖它们）。

### 改动 4：文档同步

- `AGENTS.md`：§4 事实基线改写为"两条线各自自立、互不依赖互不追债"，§5 记 v1.1。
- `README.zh.md` / `README.md`「维护」段：技能真源改本仓、给出平台副本同步命令、说明对账脚本已改"分叉基线"语义。
- `docs/cross-repo/README.md`：基线表更新到新指纹与"5 处一致"；契约表加一行「2026-12-03 分家——本表转为历史契约记录」。

### 为什么（判据）

§2-② 判断真实性：技能与桶契约若不能从本仓独立解析，"判断为真"就是空话（agent 第一步加载不到技能，后面全是猜）。§1-③ 边界不破：全程只读 pi 的活树，未改、未删、未依赖其路径存在。§2-③ 显式结构 > DRY：不做跨仓抽象，两边各自留副本，用登记表管差异。

### 怎么验证

- 插件测试 **35/35**（34 → 35：新增"不注入 env 也能命中本仓 assets"）。
- `findAssetsDir()` 不注入 env 实测命中 `/…/Design-Agent/skills/design-references/assets`。
- 对账脚本**退出码 0**：已承认差异全为 ⚠️（25/55/DR-T1/EM-18/HC-10/KS-15 + TOK-1~5/TOK-7 + 6 个模块），5 处技能副本同指纹。
- 预设 `cordis.patch.yml` YAML 解析合法。

### 分家后契约（写死，防再问）

1. 技能真源 = 本仓 `skills/design-references/`（由 preset `customSkillDirs` 绑定）；改动后整份复制到 4 处平台副本。
2. 桶契约 = 本仓 `skills/design-references/assets/`；要复用外部 token 桶只能 `DESIGN_ASSETS_DIR` 显式指定。
3. 插件 = 本仓 `plugins/design-router/`；pi 的活树（`~/.agents/skills/design-mode`、`~/.pi/agent/tools/lib`）只读不依赖。
4. **互不追债**：不催 pi 补 25/55/DR-T1/EM-18/HC-10/KS-15，也不催本仓补 TOK-1~7；等真机出现"这边拦住、那边没拦"的具体证据再按证据搬（N2）。
5. **编号空间自立**：同一 gate 号在两仓可指不同语义，跨仓比号无意义；两份 slop-test.md 各在各自仓内自洽。不为假想冲突提前改号。
6. 历史不改写（N1）：`docs/cross-repo/` 的切片、本文件的「pi 版同步」段、README 的"上游仓库"链接保留为"曾从 pi 分支出来"的事实记录。

### pi 侧

无需 pi 动作。若 pi 想把本仓这几条闸门搬过去，DSH 实现可逐段照抄；本仓不要求、也不等待。

---

## 2026-12-03 · 机器层交付（tokens.css）+ 现网拦截（来源：《如何构建一套确定性的设计与前端生成工作流》）

**背景**：用户拿来一篇方法论文章（AGUI 落地：适用边界 / 业务组件沉淀 / Codebase 作真源 / 六阶段链路 / 逆向搭建）。对照结论：它的**六阶段里我们已经覆盖五阶段**（确定性脚本检查有 `design_audit` + `HC-*`，比它细；单轮止损在 persona 里已写死"同一产物各工具最多 2 轮，第 3 轮要先合"；异常状态补全在环节 3 交互/内容规格里；"轻量样式表 + 组件片段库"其实已有 —— 桶契约 `assets/tokens/<bucket>.css` × 8，各 37 变量 + `.ds-btn/.ds-card/.ds-field`）。真缺口两条：**① 输出物只有叙述层，没有机器可读的数值真源**（用户点名的那条）② **存量迭代没有"现网拦截"硬步骤**。第三条（页面骨架模板库）属共享资产，交上游。

> **目的级变更备案（AGENTS.md §3.B.1）**：加机器层交付物会改「交付物构成」，已按协议停下询问，用户裁定 **A**（只给"转开发"的形态加，L0/L1 轻请求不加重交付）。

### 改动 1：HC-10 机器层一致性（`checks/handoff.mjs`）

- 新增 **HC-10**（三条子规则）：① `designs/tokens.css` 存在时，叙述层（DECISION/constraints）里写的 `--x: value` 必须与它**同名同值**，否则 error（开发按哪份实现取决于先看哪个文件）；② 原型 `var(--x)` 用到、别处有定义、但没进 tokens.css 的令牌 → warn（HC-6 只管"全库未定义"，两者不重叠）；③ 声明了开发交接（§5 / 实现映射表）却没有 tokens.css → warn。
- 文案归一化：文书里的写法常带 markdown 包裹（`` `--r: 12px` ``），先剥掉反引号/引号/句末标点再比——首版真机验证时就报了这个假阳，已修。
- `index.mjs`：`design_handoff_check` 描述改 HC-1~HC-10 并补第 ⑩ 条。

### 改动 2：persona 机器层交付纪律（`presets/design-agent-preset/cordis.patch.yml`）

在「`5.handoff` 双形态」后新增一段：**要交给开发的产物**除叙述层外必须产 `designs/tokens.css`（`:root` 写全部 token：色/字体/字号/间距/圆角/阴影/动效时长与缓动），命名与 `constraints.md` 一致，`DECISION.md` §5 只引用 `var(--x)`、不再手抄数值；**改现有产物时不新建 token 文件**（沿用原项目路径，硬边界：不改原项目）；交付前跑 `design_handoff_check`。

### 改动 3：persona 现网拦截（同文件，「四条硬性串联规则」后补第 5 条）

对象是**已有项目 / 已有页面**时，先取现网证据（URL 截图 / 现有 DOM 结构 / 现有 token 或主题文件）再谈改版；拿不到 → 交接里注明「未核对现网」，结论降级为通用建议，**不得**声称已对齐现网。

### 改动 4：README 双语同步（顺带修陈旧事实）

`README.zh.md` / `README.md`：① `design_handoff_check` 行改 HC-1~HC-10 并补机器层说明；② 新增「交付物（`5.handoff`）」小节（叙述层三件套 / 机器层 tokens.css / 交付前跑 HC-10 / 存量迭代先做现网拦截）；③ 顺带修正陈旧事实——英文 README 的工具数（7 → 10）、`checks/` 文件清单（补 evidence/handoff/motion）、`registry.json` 注释（91 → 110 资源）、Hallmark 闸门清单补 25/55。

### 为什么（判据）

§2-② 判断真实性：纯文本规范有二义性、长上下文会被模型遗忘，代码形态的 token 才是开发能直接用的真源；也让"文书说了、产物没做"从"靠人眼"变成"机器可报"。§2-① 可执行性：现网拦截直接决定改版建议能不能落地。

### 怎么验证

- 插件测试 **34/34**（32 → 34：HC-10 两组用例：同值不报 / 漂移报 error / 缺机器层 warn / 未进机器层 warn）。
- 手工四情形（真文件）：一致无报；文书 `--r: 8px` vs tokens.css `--r: 12px` → HC-10 error 且点名 `--r`；缺 tokens.css 但 DECISION 有 §5 → warn；`--muted` 只在 DECISION 定义 → warn。
- YAML：预设 `cordis.patch.yml` 解析合法，persona 里含 tokens.css 与现网拦截两段。

### pi 版同步（交给 pi 读）

1. **HC-10 同步**：上游 `tools/lib/handoff.mjs` 加同名检查（三段子规则与 DSH 一致；归一化坑同样要处理 markdown 反引号）。
2. **本仓侧无共享件改动**（persona 与 checks 均为 DSH 自有）——技能树指纹不变，本轮**不需要**重装平台副本。
3. **共享资产待补（只有上游能改）**，三条按优先级：
   - **页面骨架模板库**（文章 §3.3，我们最缺）：`assets/skeletons/` 收 3–5 个 B 端经典骨架（顶导+侧栏+主内容 / 双栏对比 / 左树右表 / 看板栅格 / 分步表单），每片带 slot 注释 + 引用桶 token；registry 加一行（C 约束模板·次），并让 `design_route` 按业务类型推荐骨架——现在是每次重算网格。
   - **业务级片段**（文章 §2.1）：桶契约里补 3 个高频片段（KPI 带 / 筛选区 / 空态面板），把"原子组件"抬到"业务组件"。
   - **演进原则**（文章 §4）：加 gate 前先问"它拦的是真实发生过的错吗"；先沉淀 3–5 个高频片段与骨架，再按业务域路由规则——防 Harness 过重。
4. **已覆盖、别重复造**（供 pi 复核）：确定性脚本检查（`design_audit` + `HC-*` 强于文章的 JS 检查清单）、单轮止损（persona「各自最多 2 轮」）、异常状态补全（环节 3 交互/内容规格 + ui-quickfix 全状态）、桶契约 token + 片段库、`0.assets` 资产盘点（对应"Codebase 作真源"）、0→1 定位（视觉基准 + 交接材料，不写生产代码）。

---

## 2026-12-03 · Gemini frontend-design 对照审计（+ 恢复 interim 合并丢失的检查器）

**背景**：用户拿来一份 Google Gemini 的 `gemini-frontend-design` SKILL.md（Apache-2.0）问有没有值得吸收的。对照结论：它的绝大部分已被 hallmark 58 gates + 本仓 checks 覆盖，而且我们更严（首屏构图有 `poster-compositions.md` 的 32 构图与落地页子集；渲染核对有环节 4「1c」三件套：iframe 375 壳、截图非空、计算样式快照）。真正值得拿的是 5 条机器可判纪律。审计过程另外暴露两件更要紧的事：① 上游 2026-11 把实现搬到 `tools/lib/*.mjs` 后，本仓 checks 被 interim 合并**退回旧版**（a11y 丢了 DR-A3~A8、layout 的 gate 14 退回只认 `transition-property:`、cheat 的 CS-2 退回与 DR-A4 重叠的粗版，对应测试一起消失）；② layout.mjs 与 motion.mjs 同时实现 EM-2/3/5，同一违规报两次。

### 改动 1：新增 5 条机器闸门（对照的有效增量）

- **KS-15 文案 em dash**（`checks/kill-slop.mjs`）：`ui-quickfix.md` 的 Hard Rules 早就写了「禁 em dash（U+2014）」，但一直没有机器闸门。只看**可见文案**（剥 style/script/注释/标签），warn 级；CSS 注释里的分隔线不计。顺带把 `elevate` / `reimagine` / `revolutionize` 补进 KS-14 词表（英文 AI 腔词表此前缺这三个）。
- **gate 25 正文行宽**（`checks/layout.mjs`）：`max-width: Nch` 落在 45–75 之外才报——只认显式 `ch`，避免误报。
- **gate 55 全大写 + 紧行高**（`checks/layout.mjs`）：显示字号 `text-transform: uppercase` 且 `line-height < 1.0` → 换行时字帽相撞。
- **DR-T1 正文字号档位**（`checks/typography.mjs`）：正文最多 3 档（标题/显示/品牌字豁免，`var()` 令牌不计数）；附带 `<13px` 的 info 级提示（微文案豁免）。这是 Gemini 那份里最有价值的一条：AI 生成页面最稳定的结构特征之一就是每段各发明 20/22/24px 中间档。
- **EM-18 装饰性无限循环**（`checks/motion.mjs`）：`animation … infinite`；加载/骨架/进度/环境氛围类豁免。
- **gate 37 提示补 remedy**：数字对齐用 `font-variant-numeric: tabular-nums`，不要为数字再上第三个等宽族。**家族上限仍保留我们的 2+1，不降到 Gemini 的 ≤2**——降到 2 会误杀 editorial / terminal 方向（判据 §2-②：判断要对，不能为对齐一份外部 skill 牺牲方向表达能力）。

### 改动 2：恢复 interim 合并丢失的检查器（回归修复）

| 文件 | 恢复内容 | 为什么必须修 |
| --- | --- | --- |
| `checks/a11y.mjs` | 整文件换成上游 `tools/lib/a11y.mjs`（208 行）：DR-A3/A4/A5/A7/A8 回归；DR-A4 是**元素级**（`openTags` + 否定式后顾正则，minified 单行不漏、Vue `@click` 不漏、`data-onclick` 不误报） | 5 条可达性检查整族消失，属 §2-①直接受损 |
| `checks/layout.mjs` gate 14 | 换回上游 parseCss 版：`transition:` 简写也认、`(?<!border-)` 守卫、accordion 的 height 豁免、`@keyframes` 逐帧 | 旧版只认 `transition-property:`，最常见的 `transition: width .3s` 全漏 |
| `checks/cheat.mjs` CS-2 | 换回上游「仅 `role="button"`」版 | 粗版把 `<div onclick>` 也收进来，与 DR-A4 同一行双报 |
| `checks/layout.mjs` | **删除重复的 EM-2/3/5 段**（动效 gate 统一由 `motion.mjs` 承担） | 同一违规报两次（实测 longhand `transition-timing-function: ease-in` 出 2 条 EM-3） |
| `index.test.mjs` | 补回三组被一起丢掉的回归测试（DR-A 家族 / CS-2-与-DR-A4 分工 / gate 14 简写），EM 测试改为 motion.mjs 的方向感知形式 | 没有测试锁住，下次合并还会再丢 |

### 改动 3：对账脚本适配上游新布局

`scripts/check-checks-sync.mjs`：上游实现已移到 `tools/lib/*.mjs`（`extensions/design-router/checks/` 只剩测试与 fixtures），脚本改为「优先读 `<pi>/tools/lib`，否则退回 checks 旧布局」，按**集合**比覆盖，并新增 ① 已登记差异表 `KNOWN_GAPS`（两侧一致后会报"登记过期"要求删除，防登记腐烂）② 上游有 / DSH 无的**整模块清单**。

### 为什么（判据）

按 §2：这轮服务 ① 交付物可执行性与 ② 判断真实性——机器闸门是"判断为真"的最低成本手段，恢复丢失的检查器是①的直接回归修复。③（显式结构 > DRY）体现在：宁可让 DSH 与上游各留一份相近实现，也不为此做跨仓重构；④（整洁）不参与本轮取舍。

### 怎么验证

- 插件测试 **32/32**（29 → 32：新增 5 闸门相关的 4 组 + 3 组恢复）。
- 行为抽查（真文件）：minified 单行 DR-A4 命中 / Vue `@click` 命中 / `data-onclick` 不报；CS-2 与 DR-A4 不重叠；`transition: width` 命中 gate 14 而 `border-width`、accordion height 不报；文案 em dash 命中而 CSS 注释不报；`.skeleton` 的无限循环被 EM-18 豁免。
- 对账脚本：覆盖差异全部落登记表（DSH 先行 5 条：25 / 55 / DR-T1 / EM-18 / KS-15；上游先行 7 条：TOK-1~5、TOK-7）；整模块缺口 6 个（design-tokens / study / tokens / trigger / value-check / value-domain）。

### pi 版同步（本节即交给 pi 的升级履历）

1. **移植本轮 5 条闸门**到上游 `tools/lib/`（逻辑与 DSH 同，DSH 实现可直接照抄）：`layout.mjs` 加 gate 25 / 55、`typography.mjs` 加 DR-T1 + gate 37 remedy、`motion.mjs` 加 EM-18、`kill-slop.mjs` 加 KS-15 + KS-14 三个新词。
2. **共享件待补（只有上游能改）**：`references/workflow.md` 环节 4 的视觉自查清单只列了 15 条 hallmark gate，而机器集 20 条 + 视觉 15 条之外仍有 20 余条**无人认领**（3 三张等宽卡片 / 4 卡片套卡片 / 5 彩色侧条 / 42 nav 指纹 / 43 footer 指纹 / 48 token 越权 / 49 两行可点 / 22 零色度 / 23 强调面积 / 11–18 微交互 / 20–21 宏结构、stamp / 25 已机器化（2026-12-03）/ 38 outlier 次数 / 55 已机器化）——请补齐清单，并补三条**决策规则**：首屏格式适配表（内容型 / 工作台型：新闻、博客、文档、**仪表盘**、工具、简历 → 不开 100vh 营销 hero，直接进内容；hero-led 页面支撑文案 ≤25 词、一个主 CTA、底部禁 3–4 列 KPI 条）、"下折不许掉进通用三列卡片"（野心要带到页脚）、文案直给四条（标题说收益不说参数 / 不堆形容词 / 不要第四面墙——别在页面里谈论自己怎么设计 / 删 elevate·reimagine 类词）。
3. **已知冲突裁定（我方结论，供参照）**：字体族保留 **2+1**（不降到 ≤2）；动效时长保留 **300ms 上限**（240–300 可不报）；装饰性 badge/chip **不做机器闸门**（`kill-slop.mjs` 头注释已裁"badge 轰炸高误报不值机器化"，进视觉自查清单）。
4. **重装平台副本**：仓库的 `SKILL.md` / `references/workflow.md` 比 4 处平台副本（workbuddy / codex / claude / trae-work）新，且 `~/.pi/agent/skills` 与 `~/.agents/skills` 两处副本已不存在——需要跑一次 `--all-platforms` 重装。
5. **DSH 仍落后上游的整模块**（本轮未做，建议下一轮）：`design-tokens` / `study` / `tokens` / `trigger` / `value-check` / `value-domain`（含 TOK-1~7 检查族）。

---

## 2026-11-09 · 依赖分层：判断内化、能力可换名

**背景**：真机验证暴露出设计 Agent 的 persona 点名了 10 个技能，其中 3 个（`mermaid-visualizer` / `excalidraw-diagram` / `json-canvas`）本机根本没装、3 个（`huashu-design` / `baoyu-design` / `kami`）链路里没有调用点。判断：**依赖外部技能 = 把演化权交给上游**，技能停更/改名/下架时能力被静默降级。改为「判断归我、手段借人、形态换名」。

### 改动

- **persona**：`## 技能层级（谁在什么时候用）` 整段替换为 `## 依赖分层`——方法层（随仓库，判断本体）/ 执行能力（机器需装，缺失必须标「未核对」，不得声称已验证）/ 形态适配（可选装，缺失声明形态降级）。**引用能力与形态，不引用技能名**；素材一律经 `design_lookup` / `design_search`，persona 不再背名单。
- **删掉的耦合**：3 个幽灵技能名；`huashu 5 维自评` 改为自己的 critic 四维（方向保真 / 执行质量 / AI 味残留 / 克制度）自评降级；`截图用 ego-browser` 改为「任一能截图的浏览器」；预设 description 去掉「执行层 baoyu-design、huashu-design、kami」。
- **README 双语**：「环境前置」改为「依赖分层」——写入三层边界与缺失义务，并注明机器状态记 `my-skills-inventory`，不在本仓。
- **Inventory**：新增 `design/dsh-design-agent-deps.md` + `design/deps-check.sh`（只读探测本机缺什么），契约留在本仓 README，Inventory 只记状态。

**为什么**：`{{cwd}}` 与「执行层技能」是同一类病——文档承诺大于实现，换机才炸。判断必须可版本化、可测试；能力与形态允许换实现。

**怎么验证**：`yq` 解析三个预设文件合法；插件测试 25 + 22 全绿；`deps-check.sh` 实跑 18 行状态；persona 内 `grep` 已无 `mermaid/excalidraw/json-canvas/baoyu/kami/huashu` 字样。

## 2026-11-09 · 交接物 + Agent 接口补强（来源：astryx 评估）

**背景**：评估 Meta 开源的 astryx 能否接进设计 Agent。结论是只取两样：**交接物的「元素 → 实现物」映射**、**Agent 接口的「缺什么就记下来」**；不引入 React 组件库（会破坏单文件交付与非生产代码边界）。

### 改动 1：§5 增「实现映射表」+ HC-9 机械核对

- **文件**：`plugins/design-router/checks/handoff.mjs`（新增 HC-9）、`index.mjs`（`design_handoff_check` 描述）、`presets/*/`（§5 样例里加表头）、`docs/atomic-ops.md`（`5.handoff` 行）
- **改成什么**：写了 §5 的文书必须含表 `元素 | 语义角色 | 目标项目已有实现 | 等价实现 | 状态 | 证据`。HC-9 验：表存在（表头含元素/证据/实现列）、每行两列实现至少一列、状态列非空、证据 `文件:行号` 真实可达且行号不越界；声称「项目已有」而项目里搜不到 → warn。
- **为什么**：HC-2 只核对数值一致，开发拿到「圆角 12 / 内边距 16」还得自己推组件与状态（盲测 A-3「依据不可达」）。
- **边界**：覆盖度（每个可见块有没有行）**不机器判定**——静态解析 HTML 分不清布局容器与可见块，硬判会误报；交 `4.critique`。
- **pi 版同步**：无（HC-9 与预设是 DSH 侧；技能树未动，9 处指纹仍一致）。

### 改动 2：`design_gap`（缺口记录，本地日志）+ 改动 3：`design_search`（按词检索）

- **文件**：`plugins/design-router/index.mjs`、`index.test.mjs`、`README*.md`
- **`design_gap`**：lookup 无命中 / 退化到 web_search 时记录关键词、分支、环节、替代做法、最后能否交付；`list` 按关键词聚合。只写 `~/.dsh/design-router-gaps.json`，**不自动写回 registry**。
- **`design_search`**：在 110 条资源上按 名称/slug/场景/来源/桶 打分检索。补的是结构性漏查——`design_lookup` 必须先给分支，猜错分支会整批漏掉。
- **为什么**：退化链此前不留痕，同类需求下轮仍从零开始，registry 也无从知道该补什么。
- **pi 版同步**：待回灌（pi 版 design-router 尚无这两个工具）。

### 改动 4：persona `suffix` 去掉 `{{cwd}}`（真机验证时暴露）

- **文件**：`presets/my-agent/agent.cordis.yml`、`presets/design-agent-preset/cordis.patch.yml`
- **现象**：2026-11-09 真机，新建「设计 Agent」会话发第一条消息即失败：
  `unknown prompt variable "{{cwd}}" in section "deployment:persona-suffix", registered variables: provider, model`
- **根因**：DSH 0.2.1 的 prompt 变量只注册 `model` / `provider`（`@deepseek-ai/dsh-agent-loop`），
  `dsh-system-prompt` 对未知变量是**硬报错**，不是留空。预设仍按 0.1.5 时代的 `{{cwd}}` 写 suffix。
- **改成什么**：`suffix` 改为无变量文案；头部注释同步更正，写明 0.2.1 的可用变量集合。
- **为什么**：这是"预设装上了、一用就挂"的隐性失败——预设列表看起来正常，报错只在发送后出现。

---

## 2026-09-01 · 动效维度补全（来源：emilkowalski/skills）

**背景**：emilkowalski/skills（github.com/emilkowalski/skills，34k stars）是动效决策框架 + 精确值表（频率分级/缓动决策序/时长表/物理感/反模式清单），100% 原则、0% 参考。设计工作流此前只有 interfaces.dev 的 5 行动效条目（缺决策层与反模式层）。本次不装技能（Skill=工作流/原则封装，与本工作流编排层重复），改为**提炼原则进环节 2 约束 + 环节 4 校验**。

### 改动 1：craft 约束 Animation 条目扩写（5 行 → 5 子块）

- **文件**：`skills/design-references/references/workflow.md`（本仓库）
- **pi 版同步**：`~/.pi/agent/extensions/design-router/inject-map.md` 的「细节级 craft 约束」段（注意：pi 版 craft 约束正文在 inject-map.md，不在 workflow.md）
- **位置**：细节级 craft 约束「Animation」条目
- **改成什么**：原 1 行（按压 scale/cross-fade/切主题禁过渡/will-change/不动画高频）扩为 5 子块：
  - **决策**：频率分级（100+/天禁动画 / tens/天近不可感知 / occasional 标准 / rare 才 delight）+ 目的六词（Feedback/Spatial consistency/State indication/Preventing jarring change/Explanation/仅 rare Delight）
  - **数值**：缓动决策序（进入退出→ease-out、屏内移动→ease-in-out、hover→ease、常速→linear、**UI 禁 ease-in**）+ 强曲线 `--ease-out: cubic-bezier(0.23,1,0.32,1)` + 时长表（按压 100-160ms / tooltip 125-200 / dropdown 150-250 / modal 200-500 / **UI <300ms**）
  - **物理感**：禁 scale(0)（→scale(0.9-0.97)+opacity:0）/ 弹层 origin 在触发器（modal 豁免）/ 按压 scale(0.95-0.98)+160ms ease-out / bounce 0.1-0.3
  - **实现**：只动 transform/opacity（clip-path 第 4 豁免）/ 高频触发用 transition 非 keyframes（可中断）/ 退出与进入对称 / 禁 transition:all / Motion 用完整 transform 字符串
  - **a11y**：reduced-motion 给「更少更缓」非归零 / hover 包 `(hover:hover) and (pointer:fine)` / velocity 判定滑动
- **为什么**：原条目只有「组件级微交互」层，缺「决策框架 + 精确值」层——正是 AI 最常错的地方（ease-in 入场、scale(0)、transition:all、时长 400ms）
- **注意**：interfaces.dev 旧条目按压 200ms 与 emil 160ms 冲突，已统一为 160ms（删 200ms）

### 改动 2：环节 4 新增动效 EM-* 校验（机器子集 + 视觉自查）

- **文件**：`skills/design-references/references/workflow.md`（本仓库，环节 4「四段校验分层」）
- **pi 版同步**：`~/.pi/agent/skills/design-references/references/workflow.md` 同位置 + `~/.pi/agent/extensions/design-router/inject-map.md` 环节 4 表格「①机器层 design_audit（含动效 EM-* 子集）+ 动效视觉自查」
- **位置**：环节 4 四段校验分层 ①机器层 和 ③视觉层
- **改成什么**：机器层加 10 条 grep 可查 gate（EM-1 `transition: all` / EM-2 `scale(0)` 入场 / EM-3 UI `ease-in` / EM-4 内置 ease-out 用于刻意动画 / EM-5 UI >300ms / EM-6 keyframes 用于快速触发元素 / EM-7 动布局属性 / EM-8 缺 reduced-motion / EM-9 hover 无 pointer 门控 / EM-10 锚定弹层 origin:center）；视觉层加 6 条自查（EM-11 频率档匹配 / EM-12 目的命名 / EM-13 crossfade 干净 / EM-14 stagger 节奏 / EM-15 退出对称 / EM-16 慢放验证）
- **为什么**：EM-1/2/3/5/7 现在 grep 就能查，可进 design_audit 机器子集（与 CS-* 并列）；视觉类靠模型自查，与 slop-test 平行不冲突

### 改动 3：环节 2 资源调用补动效约束来源

- **文件**：`skills/design-references/references/workflow.md`（本仓库，环节 2「资源调用」行尾）
- **pi 版同步**：`~/.pi/agent/skills/design-references/references/workflow.md` 同位置
- **改成什么**：在「去 AI 味前置约束」后追加「动效约束（产物含交互/动效时必转译，来源 emilkowalski/skills 动效原则，机器子集 EM-* 已进环节 4 audit）」
- **为什么**：环节 2 约束转译要有明确来源标注（铁律：每条约束标注来源），动效约束作为独立来源挂载

### 本次未做（有意跳过）

- 不装 emilkowalski/skills 的任何 skill（animate/review-animations 等）——Skill=工作流/原则封装，与五环节编排层重复，原则已提炼进约束集 + gates
- 未移植 emil 的 RECIPES.md（按钮/dropdown/toast 实现配方）——那是实现细节，原则层已覆盖；需要具体配方时按需读原仓库

### 后续修订（2026-09-01 追加）：EM-* 机器 gates 已代码级实现

- **文件**：`plugins/design-router/checks/layout.mjs`（本仓库）+ `plugins/design-router/index.mjs`（audit 描述）
- **pi 版同步**：无需（pi 版 extension 未做此步，按需再同步）
- **改成什么**：layout.mjs 新增 EM-2（入场 scale(0)）/ EM-3（UI 用 ease-in）/ EM-5（时长 >300ms）三个独立 gate；EM-1（transition: all）由已有 gate 10 覆盖、EM-7（布局属性动画）由 gate 14 覆盖、EM-8（缺 prefers-reduced-motion）由 a11y.mjs gate 27 覆盖——同语义不重复输出。workflow.md 环节 4 机器层补「机器实现映射」段；design_audit description 更新；测试套件新增 EM-2/3/5 触发用例（8→9 个）
- **为什么**：REVISION-LOG 原「未动 checks/」待办已清——EM-1/2/3/5/7 为纯 grep 型，进 design_audit 与 CS-* 并列，环节 4 机器校验闭环

### 修订验证

- 改动 1/2/3 已在 pi 版 + 本仓库双端落盘（本轮对话完成）
- pi 版 inject-map.md 环节 4 表同步更新（EM-* 子集 + 动效视觉自查）
- EM 机器 gates：本仓库 `ff98f66` 已实现并验证（9/9 测试通过）；pi 版 extension 未同步（本次为 DSH 侧代码级补全）
