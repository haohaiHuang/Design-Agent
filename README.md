# Design-Agent — DSH Design Agent workspace

[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-dsh-blue)](https://github.com/deepseek-ai/deepseek-harness)
[![Topics: dsh](https://img.shields.io/badge/plugin-dsh-4B9CD3)](https://github.com/topics/dsh)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A fully reproducible package for a **design agent on [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness)**: the `my-agent` preset, the `design-references` routing skill (DSH-adapted), and the `design-router` deterministic-tool plugin. Built by upgrading an existing HTML-based design agent with the [design-references](https://github.com/haohaiHuang/my-pi-skills/tree/main/skills/design-references) methodology.

> ⚠️ **What this package reproduces: the machinery, not the content.** The routing, discipline, and tools are fully self-contained (clone → `cp -RL` → run). But the *reference library* is personal — several primary-level resources point at `~/Desktop/Design/...` and `~/resources/design-references.md`, private assets that do not ship with the repo. On a fresh machine those degrade to the fallback chain (`web_search` + `dembrandt` + the bundled hallmark discipline). If you want the full personal reference set, copy those directories yourself; without them the package still works, as a "hallmark discipline + web research" design agent. See [One-shot reproduction](#one-shot-reproduction-fresh-machine) for what ships vs. what you bring.

> 🇨🇳 中文版见 [README.zh.md](README.zh.md)

## What's inside

| Component | Role |
| --- | --- |
| [`plugins/design-router/`](plugins/design-router/) | Deterministic-tool Cordis plugin (10 tools: 8 read-only + 2 local-log writers, zero external runtime deps) |
| [`presets/my-agent/`](presets/my-agent/) | DSH agent preset (`agent.cordis.yml` + `preset.yml`): three-layer routing persona (stage → branch → phase) with per-phase confirmation gates |
| [`skills/design-references/`](skills/design-references/) | Stage/branch routing skill (stage triage → A product / B content / C general → five phases), DSH-adapted |
| [`skills/hallmark/`](skills/hallmark/) | Anti-AI-slop execution skill (MIT upstream copy from [nutlope/hallmark](https://github.com/nutlope/hallmark); `site/` theme tokens & examples bundled in-skill, self-contained) |

> **DSH version requirement: `0.1.5-rc.1` or later.** The persona plugin schema changed in
> 0.1.5 (`text` → `prefix` + `suffix`); a preset still using `text:` fails to mount with
> `$.prefix missing required value`. This repo's preset is on the 0.1.5 schema and also uses
> two rows introduced in 0.1.5: `present` (`dsh-tool-present`, deliverable declaration) and
> `command-goal` (`/goal` command).

## ⚠️ DSH 0.2.0+ (desktop app): presets are no longer scanned from a directory

**0.2.0 replaced the preset mechanism.** In 0.1.x a preset was a directory
(`~/.dsh/.agent-presets/<id>/agent.cordis.yml`) that `@deepseek-ai/dsh-agent-presets` **scanned and discovered**.
In 0.2.0 there is `@deepseek-ai/dsh-agent-preset-registry` whose config accepts **only** `default` /
`selectedDefault` — **no roots, no directory discovery** — and every preset is now **one row in the profile
composition**: `@deepseek-ai/dsh-agent-preset` with an inline `plugins:` list (`id` + `plugins` are required).

Consequence: after upgrading to the desktop app (0.2.0-rc.2), a custom preset sitting in
`~/.dsh/.agent-presets/` **silently disappears from the picker** — nothing is broken, the directory is simply
no longer read.

### Migrating a preset to 0.2.0

`docs/migrate-preset-0.2.0.mjs` converts the directory format into a root-level `insert` patch:

```bash
# 1. 只生成 patch（检查用）
node docs/migrate-preset-0.2.0.mjs \
  --src presets/my-agent/agent.cordis.yml \
  --id design-agent --name "设计 Agent" \
  --plugin "$PWD/plugins/design-router/index.mjs" \
  --out /tmp/design-agent-patch.yml

# 2. 写入某个 profile 的 patch 层（自动备份为 .bak.<时间戳>）
node docs/migrate-preset-0.2.0.mjs --src presets/my-agent/agent.cordis.yml \
  --plugin "$PWD/plugins/design-router/index.mjs" \
  --append ~/.dsh/profiles/desktop/cordis.patch.yml
```

Then **fully quit and reopen** the app; the preset appears in the new-session preset list.

Two things that change with the inline format:

### Equivalent route: the bundle layer (what this machine uses)

The recipe above writes the `insert` row into a profile's **user layer** (`cordis.patch.yml`).
The same row can live in a **bundle layer** instead — see [`presets/design-agent-preset/`](presets/design-agent-preset/):
an installable bundle (`Plugins → Add plugin`) whose plugin row uses the **package name**
`@local/dsh-design-router`, so the bundle contains **no machine absolute path** and can be copied across
machines (cost: the plugin package is installed separately).

| | Bundle layer (`presets/design-agent-preset/`) | Profile user layer (`docs/migrate-preset-0.2.0.mjs`) |
| --- | --- | --- |
| Install | Plugins → Add plugin ×2 (preset + `plugins/design-router`) | script `--append <profile>/cordis.patch.yml` |
| Plugin reference | package name (no absolute path, portable) | script rewrites it to an absolute path |
| Best for | multi-machine reuse, versioned with the repo | single machine, no bundle install |

Both are the same `insert` row — **do not use both** (two rows for the same `preset-<id>` duplicate the composition).

1. **The plugin row must use an absolute path.** An inline preset has no "preset directory", so
   `./plugins/design-router/index.mjs` would resolve against the *profile* directory. The migration script
   rewrites it to the absolute repo path (override with `--plugin`).
2. **The desktop profile is Electron-managed.** `~/.dsh/profiles/desktop/cordis.patch.yml` also receives
   app-written settings; if a settings change ever rewrites that file, re-run the `--append` command
   (it is idempotent-safe in the sense that it appends — remove the previous block first if duplicated).

> The legacy directory `~/.dsh/.agent-presets/my-agent/` can be kept as a reference; 0.2.0 ignores it.

### Troubleshooting: the preset still does not appear in the picker

A preset whose rows fail to mount is registered as **broken** and the picker hides it — the usual cause is a
row naming a package that **the running DSH version no longer ships**. That is exactly what happened on the
0.1.5 → 0.2.0 jump:

| 0.1.5 row | 0.2.0 replacement |
| --- | --- |
| `@deepseek-ai/dsh-workflow-worker-thread` | `@deepseek-ai/dsh-workflow-ptc` (same `provider: spawn` role) |

One dead reference is enough to take the whole preset off the list. To check a preset against the installed
app (this build lives in `app.asar`, so read it through Electron's own runtime):

```bash
APP="/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
ASAR="/Applications/DeepSeek Harness.app/Contents/Resources/app.asar"
# 1) 列出该版本实际带的包
ELECTRON_RUN_AS_NODE=1 "$APP" -e "console.log(require('fs').readdirSync('$ASAR/dsh/node_modules/@deepseek-ai').join('\n'))" \
  | sort > /tmp/dsh-pkgs.txt
# 2) 抽出预设引用的包名并比对
grep -oE "name: '@deepseek-ai/[a-z0-9/-]*'" presets/my-agent/agent.cordis.yml \
  | grep -oE "@deepseek-ai/[a-z0-9/-]*" | sed 's|@deepseek-ai/||' | sort -u | grep -v / > /tmp/preset-pkgs.txt
comm -23 /tmp/preset-pkgs.txt /tmp/dsh-pkgs.txt     # 输出即"本版本没有的包"
```

Two further checks that catch the other failure modes:

```bash
# A) 组合是否真的包含你的预设（把 desktop profile 复制成非保留名就能 dump）
cp -R ~/.dsh/profiles/desktop ~/.dsh/profiles/dtest
dsh --profile dtest --dump-config | grep -n preset-design-agent   # 之后记得 rm -rf dtest
# B) 逐行 config 是否符合本版本 schema（捕获 0.1.5 persona text→prefix 那类漂移）
dsh --profile web --dump-config-schema > /tmp/schema.json         # 再用 jsonschema 校验 plugins 列表
```

## plugins/design-router — deterministic tools

Ported from [my-pi-skills](https://github.com/haohaiHuang/my-pi-skills) `extensions/design-router` (pi extension → DSH Cordis plugin). Mounted by the `my-agent` preset via a **relative-path row** in `agent.cordis.yml` (the preset's `plugins/` is a relative symlink to the repo-root `plugins/`, expanded by `cp -RL` on install — no absolute paths needed):

```yaml
- id: design-router
  name: './plugins/design-router/index.mjs'
```

### Tools

| Tool | Purpose | Phase |
| --- | --- | --- |
| `design_lookup <branch> <stage>` | Query the design-resource registry (R/C/E/V 3-D index + fallback chain + sources; output tags style buckets) | "What do I consult at this step?" |
| `design_search <keywords>` | Free-text search over the 110 resources (scored on name / slug / scenarios / source / style bucket). `design_lookup` requires you to name a branch first, and a wrong branch hides a whole batch; this finds by word and then routes. Zero hits = a real gap | Phase 1 entry |
| `design_route <need>` | Map need keywords to recommended style-bucket combos (primary must-check + secondary on-demand) + per-bucket representative resources | Phase 1 research (anti-homogeneity routing) |
| `design_diversity <c1> <c2> <c3>` | Machine check of 3 candidates' difference (hue family / font tone / source bucket), PASS/FAIL | Before presenting candidates in Phase 1 (anti-homogeneity check) |
| `design_quality <report\|query>` | Record/query source-quality signals (extraction success / rework rate / reachability — objective, not taste-based); local log, not in git | Record after Phase 4 / consume for downranking in Phase 1 |
| `design_audit <target>` | Machine slop gates (hallmark machine subset) + interfaces CS-* 8 rules + phase-4 scans (incl. `DR-4` weight/radius, `DR-5` comment self-destruct & undefined vars, `DR-6` non-text contrast per WCAG 1.4.11) + inherited-contrast. Strips comments before scanning, resolves one level of `var()`, reads same-dir linked stylesheets, honours inline `slop-ignore: <reason>` waivers | Phase 4 verification |
| `design_contrast <target>` | WCAG 2.1 + APCA-approx contrast | Phase 4 verification |
| `design_handoff_check <designs dir>` | Handoff consistency gates HC-1~HC-10: reachable refs / cross-file numbers / recomputable contrast / tool attribution / evidence freshness / undefined tokens / acceptance self-consistency / blind assertions / **implementation mapping table** (§5's element → implementation table must be checkable, evidence as `file:line`) / **machine-layer consistency** (a dev-bound handoff must ship `designs/tokens.css`; prose `--x: value` must match it, and every token the prototype uses must be in it) | Before `present` |
| `design_gap <report\|list>` | Structured record of resource gaps: when lookup misses or falls back to web_search, record what was missing, what was used instead, and whether it shipped; `list` aggregates by keyword. **Local log only; never auto-writes the registry** | Phase 1 fallback / wrap-up review |

### Deliverables (`5.handoff`)

- **Prose layer** (for people and devs): `DECISION.md` (§1–4, plus §5 dev handoff spec when handing to development) / `constraints.md` (≤10 sourced rules) / `assets.md` (inherited assets + conflicts).
- **Machine layer** (since 2026-12-03): a **dev-bound** handoff additionally ships `designs/tokens.css` — `:root` with every token (color / type / size / spacing / radius / shadow / motion duration & easing), named exactly as in `constraints.md`; `DECISION.md` §5 references `var(--x)` and no longer hand-copies numbers. Prose specs are ambiguous; code-shaped tokens are the executable source of truth.
- **Before delivery** run `design_handoff_check`: HC-10 verifies prose and machine layer agree, and that every token the prototype uses is in the layer.
- **Iterating on an existing project/page**: run the existing-context interception first — URL screenshot / current DOM structure / existing token files; if unavailable, mark the handoff as *not verified against the live site* and downgrade conclusions to generic advice.

### Intentional differences from the pi version

- **Removed** `design_research` (DSH uses the ledger-grep + refero probe + `web_search` fallback chain)
- **Removed** `hallmark_study_fetch` (DSH uses `dembrandt` / `defuddle` instead)
- **Removed** `before_agent_start` injection and the `/design-router` command (DSH's skill-loading mechanism already covers routing)
- **No dependency on `@deepseek-ai/dsh-tools`** (a workspace module cannot resolve the dsh install directory); tool definitions are built with plain JSON Schema — zero external runtime deps

### Layout

```
plugins/design-router/
├── index.mjs          # Plugin entry: registers 10 tools (8 read-only + 2 local-log writers)
├── checks/            # Ported checkers (TS→JS): a11y/assets/cheat/contrast/copy/evidence/handoff/kill-slop/layout/motion/typography/types
│   └── kill-slop.test.mjs  # KS-* regression test (node checks/kill-slop.test.mjs)
└── data/
    └── registry.json  # Data form of registry.md (110 resources × 9 branch routes)
```

### Machine-gate coverage

`design_audit` runs seven checker modules and returns a gate-numbered punch list:

| Family | Gates | Source |
| --- | --- | --- |
| Hallmark slop | 1/2/10/14/19/24/25/26/27/30/33/34/37/38a/39/40/41/46/47/50/51/55 | hallmark `slop-test.md` (machine subset) |
| interfaces CS-* | CS-1…CS-8 | interfaces.dev cheat-sheet |
| Motion EM-* | EM-2/3/5 (EM-1/7/8 map to gates 10/14/27) | emilkowalski/skills |
| kill-ai-slop KS-* | KS-03/04/05/08/14 | kill-ai-slop transcription |
| Asset layer DR-A* | DR-A1/DR-A2 | Anshu asset-layer gates (brand logo/image presence) |
| design-references phase 4 | DR-4 (font-weight / radius off-scale) | design-references workflow.md |

### Maintenance

- `registry.md` is the **source of truth** (this repo's `skills/design-references/references/registry.md`); after editing it, run `node plugins/design-router/scripts/build-registry.mjs` to regenerate `data/registry.json` (+ `data/manifest.json` version metadata). **Never hand-edit registry.json.**
- **Skill source of truth = this repo's `skills/design-references/`** (independent since the 2026-12-03 split from pi). The design Agent resolves it from DSH's **default user root** `~/.dsh/skills/`, where symlinks point at this repo — **no absolute path in the preset** (a hardcoded path rots silently when the repo moves):
  `mkdir -p ~/.dsh/skills && for s in design-references hallmark; do ln -sfn "$PWD/skills/$s" ~/.dsh/skills/$s; done`
- After editing the skill, copy it to every platform copy:
  `for d in ~/.workbuddy ~/.codex ~/.claude ~/.trae; do rsync -a --delete skills/design-references/ "$d/skills/design-references/"; done`
- Both are machine-checked: the skill-root binding section of `node plugins/design-router/scripts/check-checks-sync.mjs <pi>/extensions/design-router/checks` verifies the symlinks exist, point at this repo, and have not drifted (❌ exit 1 otherwise).
- Checkers have forked from pi (pi's live tree is `~/.pi/agent/tools/lib`); this repo no longer chases upstream gates.
  `node plugins/design-router/scripts/check-checks-sync.mjs <pi>/extensions/design-router/checks` is a **fork-baseline dashboard**: acknowledged differences live in `KNOWN_DIVERGENCE` (⚠️); only **unregistered** differences fail with ❌ exit 1.

## One-shot reproduction (fresh machine)

The repo reproduces the **machinery**: plugin + preset + DSH-adapted skills are all in-repo (reference-library *content* is personal — see the warning at the top).

```bash
# ── Ships with the repo (clone → run) ──
# 1. Skills (design-references is DSH-adapted; hallmark is an MIT upstream copy)
cp -R skills/design-references ~/.agents/skills/
cp -R skills/hallmark ~/.agents/skills/

# 2. Preset (cp -RL expands the relative plugins symlink in presets/my-agent/
#    into a self-contained copy — after install the preset no longer depends on
#    the repo path, so it can be copied around or migrated freely)
mkdir -p ~/.dsh/.agent-presets
cp -RL presets/my-agent ~/.dsh/.agent-presets/

# 3. Plugin source (keep it under the repo-root plugins/ for git management)
#    The preset references it via the RELATIVE path './plugins/design-router/index.mjs':
#    presets/my-agent/plugins is a relative symlink to the repo-root plugins/,
#    which cp -RL expands to a real directory — no path edits needed on any machine.

# 4. External deps (soft deps — missing ones degrade gracefully)
npm install -g dembrandt        # URL → design tokens (phase-1 candidate verification)
# defuddle: npm install -g defuddle
# npm install -g @open-pencil/cli   # Optional: read/convert/verify .fig/.pen design files (falls back to Figma-family skills / manual review)

# ── Bring your own (personal picks; absence degrades to the fallback chain) ──
# 5. Machine-local assets (ledger + kami/zine/logo-generator reference libs)
#    Without them the package still runs — as a "hallmark discipline + web_search/dembrandt"
#    design agent — but the candidate pool loses your personal picks.
```

**Note**: the preset's plugin row uses a **relative path** (`./plugins/design-router/index.mjs`,
with `presets/my-agent/plugins` as a relative symlink expanded by `cp -RL`), so a fresh
machine just copies the preset directory — **no path edits required**. If you'd rather
avoid symlinks, copy `plugins/design-router/` into `presets/my-agent/plugins/` and use
plain `cp -R` (same result, just a second copy).

> ⚠️ **When plugin changes take effect**: the preset's **persona text is read per session** — create a new session after saving,
> no restart needed. But `plugins/design-router/` is a Cordis plugin **mounted once per process** (ESM imports once),
> so after changing the plugin you must **restart the `dsh web` process** for it to be reloaded. Re-install with
> `cp -RL presets/my-agent ~/.dsh/.agent-presets/` and then restart; re-installing without restarting keeps running the old checkers.

## Dependency layers (read this when deploying)

Rule of thumb: **judgement ships with the repo, tools belong to the machine, output formats are installed on demand.** The repo states *what is needed and what happens when it is missing*; which machine has what is recorded in `my-skills-inventory`, not here.

| Layer | Contents | When missing |
| --- | --- | --- |
| **Method (ships with the repo)** | `skills/design-references`, `skills/hallmark`, `plugins/design-router`, the preset itself | Not "a plugin is missing" — the agent is incomplete. Follow "one-click reproduce" above |
| **Execution capability (machine must install)** | any screenshot-capable browser (ego-browser / tabbit / Chrome headless — **any one**), `vision-cli`, `dembrandt`, `defuddle`, `pdftoppm` / `pdftotext` | **You may skip the render, but you must not claim "render verified" — mark it "not verified"** and state the evidence level in the handoff |
| **Format adapters (optional)** | kami (docs / PDF layout), guizang-ppt-skill (slide decks), huashu-design (hi-fi prototypes / motion, **format only**), orange-line-illustration (editorial illustration) | Hand-write HTML → Chrome `--print-to-pdf`; **declare the downgrade** (e.g. `.pptx` → HTML deck) |

Principle: **reference capabilities and formats, never skill names.** Names change, capabilities don't. A format adapter owns the output format only — it must never take over design judgement; any hard gate that would change the judgement flow is not adopted.

### Installing execution capability (examples)

```bash
# Render verification: any one of these
#   Chrome (system) / chrome-headless-shell (Playwright cache) / ego-browser / tabbit
ln -sf ~/.local/bin/ego-browser /opt/homebrew/bin/ego-browser   # if not already on PATH

# Direct image reading (the critic sub-agent reads screenshots)
ln -sf ~/.local/bin/vision-cli /opt/homebrew/bin/vision-cli

# Reference-site token extraction
npm install -g dembrandt

# PDF artifact checks: pdftoppm / pdftotext / pdfinfo (poppler)
```

> Screenshot channel, try in order: `chrome-headless-shell` → iframe preview shell → `ego-browser Page.printToPDF + pdftoppm`.
> Known trap: headless Chrome enforces a minimum window width (`--window-size=375` yields innerWidth 500), so narrow shots are a wider layout cropped to 375.

## Verified (re-runnable verification entry points)

Full verdicts and evidence for 18 real-machine cases, 8 post-fix re-runs and 3 back-port samples live in
[`docs/test-results.md`](docs/test-results.md); fixtures and the case list in [`docs/test-plan.md`](docs/test-plan.md)
and [`docs/test-fixtures/`](docs/test-fixtures/).

Cross-repo protocols (what must match upstream, what is intentionally divergent) and past work slices are archived in
[`docs/cross-repo/`](docs/cross-repo/); one command reconciles gate coverage plus **every** skill-copy fingerprint:
`node plugins/design-router/scripts/check-checks-sync.mjs <upstream>/extensions/design-router/checks`.

```bash
node plugins/design-router/index.test.mjs                                  # plugin unit tests (incl. 8 false-positive regressions)
node plugins/design-router/scripts/check-checks-sync.mjs <pi-checks-dir>   # gate-coverage parity with the pi version
cd <my-pi-skills>/extensions/design-router/checks && node run-tests.mjs    # upstream checker suite (runs under Node)
```

### Repository structure

```
├── plugins/design-router/     # Deterministic-tool plugin (10 tools, zero runtime deps)
├── presets/my-agent/          # DSH preset (agent.cordis.yml + preset.yml)
├── skills/
│   ├── design-references/     # Routing skill (DSH-adapted)
│   └── hallmark/              # Anti-AI-slop skill (MIT upstream copy, incl. site/ theme assets)
├── README.md                  # English (primary)
└── README.zh.md               # 中文
```

## Third-party content & license attribution

This repo bundles the following third-party content (upstream licenses/attribution preserved):

| Content | Source | License | Location |
| --- | --- | --- | --- |
| hallmark skill + `site/` theme tokens & examples | [nutlope/hallmark](https://github.com/nutlope/hallmark) | MIT (full text in [`skills/hallmark/LICENSE`](skills/hallmark/LICENSE)) | `skills/hallmark/` |
| External design resources referenced by the registry (kami/zine/logo-generator, etc.) | respective upstream repos | link-only references (not vendored; source URLs in [`registry.md`](skills/design-references/references/registry.md)) | — |

Everything else (`plugins/`, `presets/`, `skills/design-references/`) is original to this repo and licensed under the [MIT License](LICENSE) (Copyright © 2026 haohaiHuang).

## Related

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — the harness this runs on (`dsh`, everything is a plugin)
- [my-pi-skills](https://github.com/haohaiHuang/my-pi-skills) — upstream skills repo (design-references / skill-router / vision)
- [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) — curated DSH plugin list
