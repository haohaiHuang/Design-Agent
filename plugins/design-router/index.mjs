/**
 * design-router — design-references 确定性能力 × DSH 插件
 *
 * 定位：把 design-references 的确定性层（registry 查询、机器化检查）从"模型读
 * markdown 后自己 grep"升级为确定性工具。由 my-agent 预设挂载（相对路径）。
 *
 * 工具清单（10 个）：design_lookup / design_route / design_search / design_diversity / design_tokens /
 * design_audit / design_contrast / design_handoff_check（8 个只读）
 * + design_quality / design_gap（各含 1 个写入动作：只写本地日志
 * ~/.dsh/design-router-quality.json、~/.dsh/design-router-gaps.json，不入 git、不碰工作区）。
 *
 * 移植自 my-pi-skills extensions/design-router（pi extension → DSH Cordis 插件）：
 *   - 去掉 pi 专属的 before_agent_start 注入、/design-router 命令、design_research
 *     （DSH 用 web_search + 台账退化链）、hallmark_study_fetch（DSH 用 dembrandt/defuddle）
 *   - 不依赖 @deepseek-ai/dsh-tools（工作区模块解析不到 dsh 安装目录），
 *     直接用完整 JSON Schema 构造工具定义（与 dsh-tool 注册的 schema 同构）
 */
import { readFileSync, statSync, readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, extname, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

import { runTypographyChecks } from "./checks/typography.mjs";
import { runLayoutChecks } from "./checks/layout.mjs";
import { runA11yChecks } from "./checks/a11y.mjs";
import { runCopyChecks } from "./checks/copy.mjs";
import { runContrastChecks, runNonTextContrastChecks } from "./checks/contrast.mjs";
import { runCheatChecks } from "./checks/cheat.mjs";
import { runKillSlopChecks } from "./checks/kill-slop.mjs";
import { runAssetChecks } from "./checks/assets.mjs";
import { runMotionChecks } from "./checks/motion.mjs";
import { renderDesignTokens, findAssetsDir, BUCKETS as TOKEN_BUCKETS } from "./scripts/design-tokens.mjs";
import { formatEvidence, readEvidence } from "./checks/evidence.mjs";
import { runHandoffChecks } from "./checks/handoff.mjs";

const name = "design-router";
const inject = ["tools"];

// ---------- 快照（T6：证据接进 lookup/route，路径必须真实存在） ----------
/** assets 未安装时返回 null：lookup/route 照常工作，只是没有快照可展示 */
function resolveAssetsDir() {
  try {
    return findAssetsDir();
  } catch {
    return null;
  }
}
/** 缺失资源的汇总提示：只报 slug，绝不输出路径（EVD-5） */
function missingEvidenceNote(missing) {
  const head = missing.slice(0, 8).join("、");
  const more = missing.length > 8 ? ` 等 ${missing.length} 个` : "";
  return `🟡 EVD-5 快照未覆盖：${missing.length} 个资源暂无快照（${head}${more}），不输出路径；用 scripts/design-evidence.mjs 按质量≥良采集。`;
}

// ---------- registry 加载 ----------
function loadRegistry() {
  try {
    const here = fileURLToPath(new URL("./data/registry.json", import.meta.url));
    return JSON.parse(readFileSync(here, "utf8"));
  } catch {
    return { resources: [], routes: {}, logoExtra: {} };
  }
}

// ---------- 质量日志（本地 ~/.dsh/design-router-quality.json，不入 git）----------
// 路径可用环境变量 DSH_DESIGN_ROUTER_QUALITY_LOG 覆盖（测试隔离用）；默认 ~/.dsh。
const QUALITY_RANK = { 优: 4, 良: 3, 中: 2, 未评估: 1, 差: 0 };

function qualityLogPath() {
  return process.env.DSH_DESIGN_ROUTER_QUALITY_LOG || join(homedir(), ".dsh", "design-router-quality.json");
}

function loadQualityLog() {
  try {
    const p = qualityLogPath();
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : { version: 1, entries: {} };
  } catch {
    return { version: 1, entries: {} };
  }
}

function saveQualityLog(log) {
  try {
    const p = qualityLogPath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(log, null, 2));
    return true;
  } catch {
    return false;
  }
}

/** 某资源的历史质量：优先取日志记录，无则回退 registry 静态字段 */
function resourceQuality(slug, registry) {
  const log = loadQualityLog();
  const entry = log.entries[slug];
  if (entry && entry.quality) return entry.quality;
  const res = registry?.resources.find((r) => r.slug === slug);
  return res?.quality || "未评估";
}

// ---------- 资源缺口日志（本地 ~/.dsh/design-router-gaps.json，不入 git）----------
// 存在理由：lookup 无命中时现在的做法是退化到 web_search，但退化过程与结果都不留痕——
// 下一轮同样的问题还是从零开始，registry 也不会因为「真的缺这一类」而长大。
// 这里只做一件事：把缺口结构化记下来（关键词/分支/环节/替代做法/最后能否交付）。
// 它**不会**自动写回 registry，也不碰工作区。
const GAP_MAX_ENTRIES = 500;

function gapLogPath() {
  return process.env.DSH_DESIGN_ROUTER_GAP_LOG || join(homedir(), ".dsh", "design-router-gaps.json");
}

function loadGapLog() {
  try {
    const p = gapLogPath();
    const j = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
    return j && Array.isArray(j.entries) ? j : { version: 1, entries: [] };
  } catch {
    return { version: 1, entries: [] };
  }
}

function saveGapLog(log) {
  try {
    const p = gapLogPath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(log, null, 2));
    return true;
  } catch {
    return false;
  }
}

// ---------- audit 文件收集 ----------
const AUDIT_EXTS = [".html", ".htm", ".css", ".scss", ".js", ".jsx", ".ts", ".tsx", ".vue"];

function collectFiles(target) {
  const abs = resolve(target);
  const out = [];
  const walk = (p) => {
    let st;
    try {
      st = statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const e of readdirSync(p)) {
        if (e === "node_modules" || e.startsWith(".")) continue;
        walk(join(p, e));
      }
    } else if (AUDIT_EXTS.includes(extname(p).toLowerCase())) {
      out.push(p);
    }
  };
  walk(abs);
  return out;
}

/**
 * 剥离注释后再扫描。
 *
 * 为什么需要：注释里写规范说明（如「不编造 50,000+」「删掉 transition: all」）本来是好事，
 * 但原实现把注释当正文 → 注释写得越规范越被判违规（gate 46 / KS-14 / gate 10 均实测命中过）。
 * 用等长空格替换注释内容以**保持行号不变**，location 仍准确。
 *
 * 只剥 HTML 注释与 CSS 块注释；JS 的 `//` 不剥（会误伤 https:// 这类字符串）。
 */
function stripComments(content, kind) {
  const blank = (s) => s.replace(/[^\n]/g, " ");
  let out = content;
  if (kind === "html") {
    out = out.replace(/<!--[\s\S]*?-->/g, (m) => blank(m));
  }
  if (kind === "html" || kind === "css") {
    // 未闭合的 `/*`（如注释定界符自毁）会一直吃到文件尾——与浏览器行为一致，也顺带暴露该缺陷
    out = out.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (m) => blank(m));
  }
  return out;
}

/** 解析 HTML 里 <link rel="stylesheet" href="...">（同目录/相对路径，深度 1），读回内容 */
function readLinkedCss(absPath, content) {
  const parts = [];
  const seen = new Set();
  for (const m of content.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) continue;
    const href = tag.match(/href\s*=\s*["']([^"']+)["']/i);
    if (!href) continue;
    const url = href[1].trim();
    if (/^(https?:)?\/\//i.test(url) || url.startsWith("data:")) continue; // 远程/内联不取
    const p = resolve(dirname(absPath), url.split(/[?#]/)[0]);
    if (seen.has(p)) continue;
    seen.add(p);
    try {
      parts.push(stripComments(readFileSync(p, "utf8"), "css"));
    } catch {
      // 读不到就跳过：目标目录之外或已删除的外链样式表不参与判定
    }
  }
  return parts.join("\n");
}

function readAuditFiles(paths) {
  return paths
    .map((p) => {
      try {
        const raw = readFileSync(p, "utf8");
        const ext = extname(p).toLowerCase();
        const kind = ext === ".html" || ext === ".htm" ? "html" : ext === ".css" || ext === ".scss" ? "css" : "other";
        const f = { path: p, raw, content: stripComments(raw, kind), kind };
        if (kind === "html") f.linkedCss = readLinkedCss(p, raw);
        return f;
      } catch {
        return null;
      }
    })
    .filter((f) => f !== null);
}

/** 读目标文件/目录 → { files, paths, error }（两工具共用，错误文案统一） */
function readTargetFiles(target) {
  const abs = resolve(target);
  let paths;
  try {
    paths = collectFiles(abs);
  } catch (e) {
    return { files: [], paths: [], error: `无法读取 ${target}：${e.message}` };
  }
  if (paths.length === 0) return { files: [], paths: [], error: `目标下无前端文件（html/css/js/tsx/vue）：${target}` };
  return { files: readAuditFiles(paths), paths };
}

const VISUAL_GATES_NOTE =
  "以下 gates 需视觉/上下文判定，机器无法覆盖，请模型按 hallmark references/slop-test.md 自查：6（hero 居中）、8（结构指纹）、28/29/31（enrichment）、32（diversification knob）、35/36（装饰/基线）、44/45（hero 折叠/无意义装饰）、52-54（响应式 section-head/radio/eyebrow 列）、56（sticky 重叠）、57（studied-DNA 丢弃）。";

/**
 * 行内豁免标记：`slop-ignore: <理由>` / `deslop-ignore: <理由>`（必须带理由，空理由不算）。
 *
 * 用途：产物里**刻意保留**的缺陷需要正式出口——例如"引用证据 / 现状复现 / 正误对照"块里
 * 故意展示原来的 13px 圆角、渐变按钮、编造指标。剥离注释只解决注释内的说明，
 * 解决不了可见正文里的反例。标记可写在 CSS 注释、HTML 注释或该行行尾。
 * 生效范围：① 标记所在行；② 若该行在 `{ ... }` 块内，则整个块。
 */
const IGNORE_MARK_RE = /(?:slop|deslop)-ignore\s*:\s*[^\s*\-][^\n]*/i;

function ignoreWindow(text, lineNo) {
  const lines = text.split("\n");
  const idx = lineNo - 1;
  if (idx < 0 || idx >= lines.length) return "";
  // ① 起点：先向上吃连续注释行（标记常写在被标注规则的正上方），再吃紧邻的块首 `{`
  let start = idx;
  let j = idx - 1;
  while (j >= 0 && /^\s*(\/\*|\*|\/\/|<!--)/.test(lines[j])) { start = j; j--; }
  if (j >= 0 && /\{/.test(lines[j])) start = j;
  const hasOpen = lines.slice(start, idx + 1).some((l) => /\{/.test(l));
  // ② 终点：块内则吃到配对的 `}`（有上限，避免跨文件吞太多）
  let end = idx;
  if (hasOpen) {
    for (let i = idx; i < lines.length && i <= idx + 60; i++) {
      if (/\}/.test(lines[i])) { end = i; break; }
    }
  }
  return lines.slice(start, end + 1).join("\n");
}

function applyIgnores(findings, files) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  return findings.filter((f) => {
    const m = /^(.*?)(?::(\d+))?$/.exec(f.location || "");
    if (!m || !m[2]) return true;                 // 文件级命中不豁免（要豁免请放到具体行）
    const file = byPath.get(m[1]);
    if (!file) return true;
    const text = file.raw ?? file.content;
    return !IGNORE_MARK_RE.test(ignoreWindow(text, parseInt(m[2], 10)));
  });
}

function formatFindings(findings, showVisualNote) {
  if (findings.length === 0) {
    return "✅ 机器化检查通过：未检出文本可判定的 slop 项。\n\n" + (showVisualNote ? VISUAL_GATES_NOTE : "");
  }
  const bySeverity = { error: 0, warn: 0, info: 0 };
  for (const f of findings) bySeverity[f.severity]++;
  const lines = [`检出 ${findings.length} 项（error ${bySeverity.error} / warn ${bySeverity.warn} / info ${bySeverity.info}）：`, ""];
  const SEV_ORDER = { error: -1, warn: 0, info: 1 };
  const sorted = [...findings].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.gate.localeCompare(b.gate));
  for (const f of sorted) {
    const icon = f.severity === "error" ? "🔴" : f.severity === "warn" ? "🟡" : "🔵";
    lines.push(`${icon} [gate ${f.gate}] ${f.message}  ${f.location}`);
  }
  lines.push("", "机器只覆盖文本可判定项；视觉/上下文类见下：", VISUAL_GATES_NOTE);
  return lines.join("\n");
}

/** 工具定义构造：完整 JSON Schema 形式（parameters 顶层 required 数组） */
function defineToolDef({ name: toolName, description, parameters, execute }) {
  return {
    name: toolName,
    description,
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(parameters).map(([key, spec]) => [
          key,
          { type: spec.type, ...(spec.description ? { description: spec.description } : {}) },
        ]),
      ),
      required: Object.entries(parameters).filter(([, spec]) => spec.required).map(([key]) => key),
    },
    output: {
      schema: { type: "string" },
      render: (_args, value) => [{ type: "text", text: String(value) }],
    },
    async execute(args, exec) {
      return execute(args, exec);
    },
  };
}

// ---------- 工具注册 ----------
function apply(ctx) {
  const registry = loadRegistry();

  // ---- design_lookup ----
  ctx.tools.register(defineToolDef({
    name: "design_lookup",
    description:
      "查询 design-references 资源注册表（R调研源/C约束模板/E执行工具/V校验标准 × 主/次/兜底层级），按分支×环节返回资源+退化链+精确来源。命中的资源若已有快照，额外输出 evidence 的 META 真实路径（capturedAt >90 天标 stale；缺失只 warn、绝不输出不存在的路径）。分支 A1/A2/A3/B1/B2/B3/C1/C2/C3，环节 1调研/2约束/3产出/4校验。设计任务流程中需要'这一步该查什么资源'时使用。",
    parameters: {
      branch: { type: "string", required: true, description: "场景分支：A1(APP)/A2(网页)/A3(Mac)/B1(海报)/B2(杂志插图)/B3(PPT)/C1(组件素材)/C2(动效)/C3(文档排版)" },
      stage: { type: "number", required: true, description: "五环节：1 调研 / 2 约束 / 3 产出 / 4 校验（0 意图澄清无资源）" },
    },
    async execute(args) {
      const branch = String(args.branch).toUpperCase();
      const stage = Number(args.stage);
      if (!registry.routes[branch]) {
        return `未知分支 ${branch}。可选：${Object.keys(registry.routes).join(", ")}`;
      }
      if (stage < 1 || stage > 4) {
        return "stage 需为 1-4（0 意图澄清无资源调用）";
      }
      // 只合并通用质量清单（hallmark / cheat）；logoExtra 是任务相关池，绝不在此按 stage 无条件拼入，
      // 否则它会泄漏进全部 9 个分支的那一环节（design_lookup 签名里没有任务参数，判不了）。
      // ponytail: 收窄而非按任务分流——logo 任务由 design_route 专项段供源，环节 1 硬步骤① 已保证先调它。
      const slugs = [
        ...(registry.routes[branch][stage] || []),
        ...(registry.hallmarkExtra?.[stage] || []),
        ...(registry.cheatExtra?.[stage] || []),
      ];
      const hits = slugs
        .flatMap((slug) => registry.resources.filter((r) => r.slug === slug));
      if (hits.length === 0) {
        return `分支 ${branch} × 环节 ${stage}：无注册资源（登记空白区，见 registry.md）。该环节走退化链人工执行。`;
      }
      // 按质量排序（优→良→未评估→中→差），差质沉底且标注
      const sorted = [...hits].sort((a, b) => {
        const qa = QUALITY_RANK[resourceQuality(a.slug, registry)] ?? 0;
        const qb = QUALITY_RANK[resourceQuality(b.slug, registry)] ?? 0;
        return qb - qa;
      });
      const bucketName = (b) => (b && registry.buckets?.[b] ? `[桶 ${b} · ${registry.buckets[b].split("：")[0]}]` : "");
      const qualityTag = (r) => {
        const q = resourceQuality(r.slug, registry);
        if (q === "差") return "⚠️ 质量差（历史低质，最后兜底）";
        if (q === "中") return "🟡 质量中（提取部分失败）";
        if (q === "优") return "⭐ 质量优";
        return "";
      };
      const lines = [`## ${branch} · 环节 ${stage} 资源`, ""];
      // T6：命中的资源若已有快照，输出**真实存在**的 META 路径（EVD-5）；没有就不带字段
      const assetsDir = resolveAssetsDir();
      const evidence = [];
      const missing = [];
      for (const r of sorted) {
        const block = [
          `### ${r.name} ${bucketName(r.bucket)} ${qualityTag(r)}`,
          `- 角色: ${r.role} · 形态: ${r.form} · 层级: ${r.level}`,
          `- 适用: ${r.scenarios}`,
          `- 退化链: ${r.fallback}`,
          `- 来源: ${r.source}`,
        ];
        if (assetsDir) {
          const ev = readEvidence(assetsDir, r.slug || "");
          if (ev.ok) {
            evidence.push(ev);
            block.push(`- 快照: ${formatEvidence(ev)}`);
          } else {
            missing.push(r.slug || "(无 slug)");
          }
        }
        block.push("");
        lines.push(...block);
      }
      if (!assetsDir) {
        lines.push("🟡 快照不可用：未找到 design-references/assets（EVD-5：不输出路径）", "");
      } else if (missing.length) {
        lines.push(missingEvidenceNote(missing), "");
      }
      if (stage === 1) {
        const buckets = [...new Set(hits.map((r) => r.bucket).filter(Boolean))];
        lines.push(
          "## 环节 1 多样性硬规则（反同质化，必守）",
          "1. **3 个候选必须来自 ≥2 个不同风格桶**（上表 [桶 X] 标注），且来源资源两两不同。",
          `2. 本环节命中的风格桶：${buckets.length ? buckets.join(" / ") : "无（本分支资源未打桶，需用 design_route 按需求特征定位桶组合）"}。`,
          "3. refero 等真实产品库只能贡献 1 个候选；其余候选从其他桶取（zine/kami/hallmark 主题等）。",
          "4. 每个候选标注「来源桶 + 来源资源 + 证据」；候选间色相/字体气质/布局骨架至少两维不同。",
          "5. 拿不准该去哪几个桶 → 调 `design_route <需求特征>` 返回推荐桶组合。",
          "6. 3 候选产出后 → 调 `design_diversity <c1> <c2> <c3>` 机器校验差异度，不达标回炉重选。",
          "7. 质量标注：⭐优/（空）良/🟡中/⚠️差——候选优先从优/良源取，差源最后兜底。",
          "",
        );
      }
      lines.push("铁律：参考必须转译成约束（环节2），不'看一眼'就产出。用户精选资产优先于外部参考。");
      return lines.join("\n");
    },
  }));

  // ---- design_search（资源自由文本检索；lookup 是「按分支×环节取」，本工具是「按词找」）----
  // 存在理由：110 条资源只有 branch×stage 一种入口。需求跨分支（"带数据表格的品牌官网首页"）时
  // 得先猜分支再查，漏查是结构性的——猜错分支就永远看不到那批资源。
  ctx.tools.register(defineToolDef({
    name: "design_search",
    description:
      "在 registry 的 110 条资源里做自由文本检索（只读）：按 名称 / slug / 适用场景 / 来源 / 风格桶 打分排序。用于「我知道要什么，但不确定该走哪个分支」时——design_lookup 必须给分支与环节，猜错分支就会漏掉整批资源；本工具按词找，再由此跳到对应分支。命中为空是真缺口，用 design_gap 记一条。",
    parameters: {
      query: { type: "string", required: true, description: "检索词，用需求里的词（如「仪表盘 暗色」「海报 丝网印刷」「字体 衬线」）；多个词用空格分开" },
      limit: { type: "number", required: false, description: "返回条数上限，默认 8" },
    },
    async execute(args) {
      const q = String(args.query || "").trim();
      if (!q) return "❌ 需要 query（用需求里的词，如「仪表盘 暗色」）";
      const limit = Math.min(Math.max(Number(args.limit) || 8, 1), 20);
      const tokens = q.toLowerCase().split(/[\s,，、|/]+/).filter(Boolean);
      const bucketLabel = (b) => {
        const v = registry.buckets?.[b];
        return v ? String(v).split("：")[0] : "";
      };
      const score = (r, t) => {
        const slug = String(r.slug || "").toLowerCase();
        const name = String(r.name || "").toLowerCase();
        const scen = String(r.scenarios || "").toLowerCase();
        const src = String(r.source || "").toLowerCase();
        const bucket = bucketLabel(r.bucket).toLowerCase();
        const meta = [r.role, r.form, r.level].join(" ").toLowerCase();
        let s = 0;
        if (slug === t) s += 100;
        else if (slug.includes(t)) s += 55;
        if (name.includes(t)) s += 45;
        if (scen.includes(t)) s += 18;
        if (bucket.includes(t)) s += 14;
        if (src.includes(t)) s += 10;
        if (meta.includes(t)) s += 5;
        return s;
      };
      const scored = registry.resources
        .map((r) => ({ r, s: tokens.reduce((acc, t) => acc + score(r, t), 0) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s);
      // AND 优先：命中全部关键词的排前面；只命中部分词的降级为「弱相关」
      const strong = scored.filter((x) => tokens.every((t) => score(x.r, t) > 0));
      const weak = scored.filter((x) => !strong.includes(x));
      const picked = (strong.length ? strong : weak).slice(0, limit);
      if (picked.length === 0) {
        return (
          `未命中「${q}」。\n` +
          "→ 这是真缺口：用 `design_gap` action=report 记一条（query=" +
          q +
          "），再看是不是该走 web_search 退化链。"
        );
      }
      const lines = [
        `## 检索「${q}」：${strong.length ? `${strong.length} 条命中` : `${weak.length} 条弱相关（没有资源同时命中全部词）`}，显示 ${picked.length} 条`,
        "",
      ];
      for (const { r } of picked) {
        const qtag = resourceQuality(r.slug, registry);
        const mark = qtag === "优" ? "⭐" : qtag === "差" ? "⚠️" : qtag === "中" ? "🟡" : "";
        lines.push(
          `### ${r.name} ${r.bucket ? `[桶 ${r.bucket} · ${bucketLabel(r.bucket) || "—"}]` : ""} ${mark}`.trim(),
          `- slug: \`${r.slug || "(无)"}\` · 角色 ${r.role || "—"} · 形态 ${r.form || "—"} · 层级 ${r.level || "—"}`,
          `- 适用: ${r.scenarios || "—"}`,
          `- 来源: ${r.source || "—"}`,
          "",
        );
      }
      lines.push(
        weak.length && strong.length === 0 ? "⚠️ 以上是弱相关：没有资源同时命中全部关键词，确认是否被拆成了两类需求。" : "",
        "下一步：确定场景分支后，用 `design_lookup <分支> <环节>` 取该环节的完整清单（含退化链与快照）；",
        "候选要进 `design_diversity` 校验差异度；本次检索若无满意结果，`design_gap` 记一条缺口。",
      );
      return lines.filter((l) => l !== "").join("\n");
    },
  }));

  // ---- design_route（需求特征 → 推荐风格桶组合）----
  ctx.tools.register(defineToolDef({
    name: "design_route",
    description:
      "按需求特征（品类/气质/内容类型关键词）返回推荐风格桶组合（主桶必查 + 次桶按需）+ 每桶代表资源。有快照的桶代表标 ⚡快照 并单列 evidence 真实路径（环节 1 可直接展示、不启浏览器；缺失不输出路径）。环节 1 调研前必调：先把需求特征翻译成 2-4 个关键词，再查该去哪些桶检索。关键词不在路由表时返回全部 8 桶 + 各桶代表，由你按需求挑 2-3 桶。",
    parameters: {
      query: { type: "string", required: true, description: "需求特征关键词（如：SaaS 落地页 / AI 对话界面 / 数据仪表盘 / 品牌海报 / 文档博客）。可逗号分隔多个。" },
    },
    async execute(args) {
      const q = String(args.query || "").toLowerCase();
      const lines = ["## design_route · 需求 → 风格桶组合", ""];
      let matched = null;
      for (const [pattern, route] of Object.entries(registry.routing || {})) {
        if (pattern.split("|").some((k) => q.includes(k.trim()))) {
          matched = { pattern, route };
          break;
        }
      }
      // T6：快照按「本次组合列出的桶」取，只保留真实存在的路径（EVD-5）
      const listedBuckets = matched ? [...matched.route.primary, ...matched.route.secondary] : Object.keys(registry.buckets || {});
      const assetsDir = resolveAssetsDir();
      const evidenceBySlug = new Map();
      if (assetsDir) {
        for (const b of listedBuckets) {
          for (const r of registry.resources.filter((x) => x.bucket === b)) {
            if (!r.slug || evidenceBySlug.has(r.slug)) continue;
            const ev = readEvidence(assetsDir, r.slug);
            if (ev.ok) evidenceBySlug.set(r.slug, ev);
          }
        }
      }
      const snapshotSection = () => {
        lines.push("", "### 快照（环节 1 可直接展示，零浏览器）");
        const snapshots = [...evidenceBySlug.values()];
        if (snapshots.length) {
          for (const ev of snapshots) lines.push(`- ${ev.slug} → ${formatEvidence(ev)}`);
          lines.push(`（${snapshots.length} 个桶代表有快照；其余未采集，不输出路径——EVD-5）`);
        } else if (!assetsDir) {
          lines.push("- 快照不可用：未找到 design-references/assets（EVD-5：不输出路径）");
        } else {
          lines.push("- 本组合暂无快照（EVD-5：不输出路径）；先用 scripts/design-evidence.mjs 采集，或用 design_lookup <branch> 1 查已有快照。");
        }
      };
      const bucketRep = (b) => {
        // 桶代表：排除差质源（rank 0），其余按质量排序（优→良→未评估→中）
        const allReps = registry.resources.filter((r) => r.bucket === b);
        const reps = allReps
          .filter((r) => (QUALITY_RANK[resourceQuality(r.slug, registry)] ?? 1) > 0)
          .sort((a, b2) => (QUALITY_RANK[resourceQuality(b2.slug, registry)] ?? 1) - (QUALITY_RANK[resourceQuality(a.slug, registry)] ?? 1))
          .map((r) => `${r.slug}${evidenceBySlug.has(r.slug) ? " ⚡快照" : ""}`);
        const degraded = allReps.filter((r) => (QUALITY_RANK[resourceQuality(r.slug, registry)] ?? 1) === 0).map((r) => r.slug);
        const note = registry.bucketNotes?.[b] ? `｜查询指引: ${registry.bucketNotes[b]}` : "";
        const health = allReps.length === 0 ? "🔴 空桶" : allReps.length === 1 ? "🟡 弱桶" : "🟢 健康";
        const degradedNote = degraded.length ? `（⚠️ ${degraded.length} 个差质源已降权）` : "";
        const repNote = reps.length ? `代表: ${reps.slice(0, 4).join(", ")}` : "（无可用源，走查询指引）";
        return `${repNote}${degradedNote}${note}｜${health}`;
      };
      const bucketLine = (b) => {
        const allReps = registry.resources.filter((r) => r.bucket === b);
        return `- **[${b}]** ${registry.buckets?.[b] ?? ""} ${bucketRep(b)}`;
      };
      if (matched) {
        const { pattern, route } = matched;
        lines.push(`匹配模式: ${pattern}`, "");
        lines.push("### 主桶（必查，各取 ≥1 候选源）");
        for (const b of route.primary) lines.push(bucketLine(b));
        lines.push("", "### 次桶（按需，增强候选多样性）");
        for (const b of route.secondary) lines.push(bucketLine(b));
        // 任务相关池只在本入口（design_route，按 routing.extra 判任务）消费：读全部键，按该资源服务的环节标注。
        // 不取子集——取子集（曾只读键 2）会让其它键的成员变成「登记后无人调用」，logo-quality-floor 就曾因此失可达。
        if (route.extra === "logo") {
          const logoHits = Object.entries(registry.logoExtra)
            .sort(([a], [b]) => Number(a) - Number(b))
            .flatMap(([stage, slugs]) =>
              slugs.flatMap((slug) => {
                const r = registry.resources.find((x) => x.slug === slug);
                return r ? [{ r, stage }] : [];
              }),
            );
          if (logoHits.length) {
            lines.push("", "### 专项资源（logo 任务必查）");
            for (const { r, stage } of logoHits) {
              lines.push(`- **${r.name}**（${r.form}·${r.level}·环节 ${stage}） ${r.source}`);
            }
          }
        }
        snapshotSection();
        lines.push("", "铁律：3 候选来自 ≥2 桶；refero 类真实产品库每桶只算 1 个候选。");
      } else {
        lines.push(`未命中路由表（关键词: ${q || "空"}）。返回全部 8 桶：`, "");
        for (const [b, desc] of Object.entries(registry.buckets || {})) {
          lines.push(`- **[${b}]** ${desc} ${bucketRep(b)}`);
        }
        snapshotSection();
        lines.push("", "按需求气质挑 2-3 个桶（主）+ 1-2 个次桶，再回 design_lookup 查各桶资源。");
      }
      return lines.join("\n");
    },
  }));

  // ---- design_quality（质量信号记录/查询）----
  ctx.tools.register(defineToolDef({
    name: "design_quality",
    description:
      "记录或查询参考来源的质量信号（客观、非审美）：dembrandt/defuddle 提取是否成功、候选是否'未验证'、环节 4 回炉次数、网站可达性。质量档：优（多次验证一次通过）/ 良（验证成功）/ 中（提取部分失败或未验证）/ 差（多次回炉或不可达）。动作 report 在任务收尾（环节 4 后）记录；query 在环节 1 查历史。**写入边界**：本工具是 design-router 唯一带写入动作的工具——仅写本地 `~/.dsh/design-router-quality.json`（mkdirSync + writeFileSync），不入 git、不碰工作区/其他路径。",
    parameters: {
      action: { type: "string", required: true, description: "report（记录信号）或 query（查历史）" },
      slug: { type: "string", required: true, description: "资源 slug（如 refero-design / zine-style-library）。query 时可用 'all' 查全部" },
      quality: { type: "string", required: false, description: "report 时必填：优 / 良 / 中 / 差" },
      reason: { type: "string", required: false, description: "report 时可选：信号依据（提取失败/未验证/回炉次数/不可达）" },
    },
    async execute(args) {
      const action = String(args.action || "").toLowerCase();
      const slug = String(args.slug || "").toLowerCase();
      const log = loadQualityLog();
      if (action === "report") {
        const q = String(args.quality || "");
        if (!["优", "良", "中", "差"].includes(q)) {
          return "❌ report 需 quality ∈ {优, 良, 中, 差}";
        }
        const res = registry.resources.find((r) => r.slug === slug);
        if (!res) return `❌ 未知 slug: ${slug}（可用 design_lookup 查合法 slug）`;
        const prev = log.entries[slug];
        const entry = {
          quality: q,
          reason: args.reason || "",
          at: new Date().toISOString(),
          count: (prev?.count || 0) + 1,
        };
        log.entries[slug] = entry;
        const ok = saveQualityLog(log);
        return `${ok ? "✅ 已记录" : "⚠️ 写入失败"}: ${slug} → ${q}（${entry.reason || "无理由"}，累计 ${entry.count} 次）\n日志: ${qualityLogPath()}`;
      }
      // query
      if (slug === "all") {
        const lines = ["## design_quality · 全部来源质量", ""];
        for (const [s, e] of Object.entries(log.entries || {})) {
          lines.push(`- ${s}: ${e.quality}（${e.reason || "无理由"}，${e.count} 次，${e.at?.slice(0, 10) || "?"}）`);
        }
        lines.push("", `共 ${Object.keys(log.entries || {}).length} 个来源有记录。` + (Object.keys(log.entries || {}).length === 0 ? "尚无记录——任务收尾时用 design_quality report 写入。" : ""));
        return lines.join("\n");
      }
      const e = log.entries[slug];
      const res = registry.resources.find((r) => r.slug === slug);
      if (!res && !e) return `❌ 未知 slug: ${slug}`;
      const q = e?.quality || res?.quality || "未评估";
      return `## ${slug} 质量\n- 当前: ${q}${e ? `（${e.reason || "无理由"}，累计 ${e.count} 次，最近 ${e.at?.slice(0, 10) || "?"}）` : "（无历史记录，registry 默认）"}\n- 档位说明: ${registry.qualityLevels?.[q] || "见 registry.md"}`;
    },
  }));

  // ---- design_gap（资源缺口结构化记录；只写本地缺口日志）----
  ctx.tools.register(defineToolDef({
    name: "design_gap",
    description:
      "记录 / 查看「参考资源缺口」（只写本地 ~/.dsh/design-router-gaps.json，不入 git、不碰工作区）。用途：design_lookup 无命中、或只能退化到 web_search 时，把**缺什么**结构化留下——关键词、场景分支、环节、当时的替代做法、最后能不能交付。为什么需要：退化链现在不留痕，同一类需求下轮仍从零开始，registry 也无从知道该补什么。**本工具不会自动写回 registry**；是否补资源由人看 `list` 的聚合结果决定。action=report 时 query 必填；action=list 时按关键词聚合，看重复出现的就是真缺口。",
    parameters: {
      action: { type: "string", required: true, description: "report（记录缺口）或 list（聚合查看）" },
      query: { type: "string", required: false, description: "report 必填：当时要找什么（用需求里的词，别写成结论，如「仪表盘 暗色 组件库」）" },
      branch: { type: "string", required: false, description: "可选：场景分支 A1/A2/A3/B1/B2/B3/C1/C2/C3" },
      stage: { type: "string", required: false, description: "可选：环节 1调研 / 2约束 / 3产出 / 4校验" },
      fallback: { type: "string", required: false, description: "可选：改用了什么替代（web_search / 直接凭经验写 / 换桶…）" },
      resolved: { type: "string", required: false, description: "可选：这轮最后交付了吗——yes / no；留空表示还没结论，收尾时补" },
      note: { type: "string", required: false, description: "可选：一句话补充（为什么没命中、缺的是资源还是索引）" },
    },
    async execute(args) {
      const action = String(args.action || "").toLowerCase();
      const log = loadGapLog();
      if (action === "report") {
        const query = String(args.query || "").trim();
        if (!query) return "❌ report 需要 query：当时要找什么（用需求里的词）";
        const resolvedRaw = String(args.resolved || "").toLowerCase();
        const resolved = resolvedRaw === "yes" ? true : resolvedRaw === "no" ? false : null;
        const entry = {
          at: new Date().toISOString(),
          query,
          branch: String(args.branch || "").toUpperCase(),
          stage: String(args.stage || ""),
          fallback: String(args.fallback || ""),
          resolved,
          note: String(args.note || ""),
        };
        log.entries.push(entry);
        if (log.entries.length > GAP_MAX_ENTRIES) log.entries = log.entries.slice(-GAP_MAX_ENTRIES);
        const ok = saveGapLog(log);
        const same = log.entries.filter((e) => e.query === query).length;
        return (
          `${ok ? "✅ 已记录缺口" : "⚠️ 写入失败"}: ${query}` +
          `（分支 ${entry.branch || "—"} · 环节 ${entry.stage || "—"} · 替代 ${entry.fallback || "—"}）\n` +
          `同一关键词累计 ${same} 次；日志 ${gapLogPath()}\n` +
          (resolved === null ? "提示：这轮交付后回来补 resolved=yes/no，否则分不清「真缺」和「找到了但没复访」。" : "")
        );
      }
      if (action === "list") {
        const entries = log.entries || [];
        if (entries.length === 0) {
          return "（无缺口记录）lookup 无命中 / 退化到 web_search 时用 design_gap action=report 记一条，收尾再聚合看哪类真缺。";
        }
        const byQuery = new Map();
        for (const e of entries) {
          const k = (e.query || "").toLowerCase();
          const cur = byQuery.get(k) || { query: e.query, count: 0, resolved: 0, unresolved: 0, branches: new Set(), last: "" };
          cur.count++;
          if (e.resolved === true) cur.resolved++;
          else if (e.resolved === false) cur.unresolved++;
          if (e.branch) cur.branches.add(e.branch);
          if (e.at > cur.last) cur.last = e.at;
          byQuery.set(k, cur);
        }
        const rows = [...byQuery.values()].sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : -1));
        const lines = [
          `## 资源缺口聚合（${entries.length} 条记录 / ${rows.length} 个关键词）`,
          "",
          "次数最高的是最值得补进 registry 的；`未结` 高的说明退化链在反复发生。",
          "",
        ];
        for (const r of rows.slice(0, 15)) {
          lines.push(
            `- **${r.query}** ×${r.count}｜分支 ${[...r.branches].join("/") || "—"}｜` +
              `已交付 ${r.resolved} / 未交付 ${r.unresolved}｜最近 ${r.last.slice(0, 10)}`,
          );
        }
        const recent = entries.slice(-5).reverse();
        lines.push("", "### 最近 5 条", "");
        for (const e of recent) {
          lines.push(
            `- ${e.at.slice(0, 10)} ${e.query}（${e.branch || "—"} · ${e.stage || "—"}）替代：${e.fallback || "—"}` +
              (e.note ? ` · ${e.note}` : ""),
          );
        }
        lines.push("", `日志: ${gapLogPath()}（本地，不入 git）`);
        return lines.join("\n");
      }
      return "❌ action 需为 report 或 list";
    },
  }));

  // ---- design_diversity（候选差异度机器检查）----
  ctx.tools.register(defineToolDef({
    name: "design_diversity",
    description:
      "对 3 个候选的 token 草稿做机器化差异度检查（反同质化）：色相族（暖/冷/中性/多色）、字体气质（衬线/无衬线/等宽/展示）、布局骨架关键词。返回两两差异报告 + PASS/FAIL。用于环节 1 候选展示前必调——3 个候选色相族、字体气质、布局骨架至少两维不同，且来源桶/来源资源不同，否则 FAIL 回炉。",
    parameters: {
      c1: { type: "string", required: true, description: "候选1 的 token 草稿（色/字/距/质感 + 来源桶 + 来源资源，如：色#4F46E5系/Inter/间距4pt/极简 | 桶minimal/refero）" },
      c2: { type: "string", required: true, description: "候选2 的 token 草稿" },
      c3: { type: "string", required: true, description: "候选3 的 token 草稿" },
    },
    async execute(args) {
      const { c1, c2, c3 } = args;
      const cands = [
        { label: "c1", text: String(c1 || "") },
        { label: "c2", text: String(c2 || "") },
        { label: "c3", text: String(c3 || "") },
      ];
      // 色相族：优先解析 hex 算 HSL 色相，其次关键词兜底
      const WARM = ["橙", "橘", "红", "褐", "暖", "焦糖", "amber", "orange", "red", "brown", "cream", "象牙", "墨蓝"];
      const COOL = ["蓝", "青", "冷", "navy", "blue", "cyan", "teal", "石墨"];
      const NEUTRAL = ["灰", "白", "黑", "米", "neutral", "gray", "white", "black", "beige", "暖纸"];
      const hexToHueFamily = (hex) => {
        const m = /#([0-9a-f]{6})/i.exec(hex);
        if (!m) return null;
        const n = parseInt(m[1], 16);
        const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const l = (max + min) / 2 / 255;
        if (l < 0.15) return "中性(暗)";
        if (l > 0.85) return "中性(亮)";
        const d = max - min;
        if (d === 0) return "中性";
        let h;
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
        if (h < 20 || h >= 340) return "暖(红)";
        if (h < 60) return "暖(橙黄)";
        if (h < 170) return "冷(绿青)";
        if (h < 260) return "冷(蓝紫)";
        return "暖(紫红)";
      };
      const hueFamily = (t) => {
        const lower = t.toLowerCase();
        const hexMatch = /#[0-9a-f]{6}/i.exec(lower);
        if (hexMatch) return hexToHueFamily(hexMatch[0]);
        const score = { 暖: 0, 冷: 0, 中性: 0 };
        for (const k of WARM) if (lower.includes(k.toLowerCase())) score["暖"]++;
        for (const k of COOL) if (lower.includes(k.toLowerCase())) score["冷"]++;
        for (const k of NEUTRAL) if (lower.includes(k.toLowerCase())) score["中性"]++;
        const max = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
        return max[1] > 0 ? max[0] : "未识别";
      };
      // 字体气质
      const fontTone = (t) => {
        const lower = t.toLowerCase();
        // 「无衬线」「sans-serif」里的 serif 不是衬线信号：先摘掉这层否定再判（T8）
        const masked = lower.replace(/无衬线|sans[\s-]*serif/g, "");
        if (/(衬线|宋体|georgia|times|serif)/.test(masked)) return "衬线";
        if (/(mono|等宽|jetbrains|monospace|consolas)/.test(lower)) return "等宽";
        if (/(display|展示|grotesk|黑体|无衬线|sans|inter|roboto|space grotesk|plus jakarta|noto sans)/.test(lower)) return "无衬线/展示";
        return "未识别";
      };
      // 来源桶/资源
      const src = (t) => {
        const m = t.match(/桶\s*([a-z]+)/i) || t.match(/\[桶\s*([a-z]+)\]/i) || t.match(/(minimal|editorial|darktech|bold|warmpaper|liquid|dataviz|retro)/i);
        return m ? m[1].toLowerCase() : "未标注";
      };
      const profiles = cands.map((c) => ({
        ...c,
        hue: hueFamily(c.text),
        font: fontTone(c.text),
        src: src(c.text),
      }));
      const lines = ["## design_diversity · 候选差异度检查", ""];
      lines.push("| 候选 | 色相族 | 字体气质 | 来源桶/资源 |");
      lines.push("| --- | --- | --- | --- |");
      for (const p of profiles) lines.push(`| ${p.label} | ${p.hue} | ${p.font} | ${p.src} |`);
      // 两两对比
      const pairs = [
        [0, 1, "c1↔c2"],
        [0, 2, "c1↔c3"],
        [1, 2, "c2↔c3"],
      ];
      const dims = ["hue", "font"];
      const issues = [];
      lines.push("", "### 两两差异");
      for (const [i, j, label] of pairs) {
        const a = profiles[i], b = profiles[j];
        const diff = dims.filter((d) => a[d] !== b[d]);
        const srcDiff = a.src !== b.src;
        const dimNote = diff.length === 0 ? "⚠️ 色相与字体全部相同" : `色相${diff.includes("hue") ? "异" : "同"} · 字体${diff.includes("font") ? "异" : "同"}`;
        lines.push(`- ${label}: ${dimNote} · 来源${srcDiff ? "异" : "同⚠️"}`);
        if (diff.length === 0 || !srcDiff) {
          issues.push(`${label} ${diff.length === 0 ? "色相/字体全同" : "来源相同"}`);
        }
      }
      const pass = issues.length === 0;
      lines.push("", pass
        ? "✅ PASS：3 候选在色相/字体上互有差异且来源不同，满足反同质化要求。布局骨架差异请人工核对（本工具不覆盖）。"
        : `❌ FAIL：${issues.join("；")}。回炉——换掉同质候选，确保 ≥2 个不同风格桶且色相/字体至少两维不同。`);
      return lines.join("\n");
    },
  }));

  // ---- design_tokens（环节 2：按桶取契约片段，assets 不进上下文） ----
  ctx.tools.register(defineToolDef({
    name: "design_tokens",
    description:
      "按风格桶取精简 token 契约（≤120 行）：签名一句 + 四要素（字体对/色派/留白档/标志手法）+ 变量表 + .ds-btn/.ds-card/.ds-field 三个可复制组件。assets/ 不进上下文——环节 2 定约束时用本工具取片段，禁止直接读 assets/tokens/*.css。未知桶会报错并列出 8 个可选项。",
    parameters: {
      bucket: { type: "string", required: true, description: `风格桶：${TOKEN_BUCKETS.join("/")}` },
      parts: { type: "string", description: "要取哪些组，逗号分隔：color,type,space,shape,motion,components（省略=全量）" },
    },
    async execute(args) {
      try {
        return renderDesignTokens(String(args.bucket ?? ""), {
          parts: args.parts ? String(args.parts).split(/[,，\s]+/).filter(Boolean) : undefined,
        });
      } catch (e) {
        return e.message;
      }
    },
  }));

  // ---- design_audit ----
  ctx.tools.register(defineToolDef({
    name: "design_audit",
    description:
      "对目标文件/目录跑设计反模式机器检查（只读不改）：Hallmark 可机器化 slop gates（1/2/10/14/19/24/25/26/27/30/33/34/37/38a/39/40/41/46/47/50/51/55）+ interfaces CS-* 8 条 + 动效 EM-* 子集（EM-2 入场 scale(0) / EM-3 UI 用 ease-in / EM-5 时长>300ms / EM-17 will-change 用在非合成属性 / EM-18 装饰性无限循环；EM-1 由 gate 10、EM-7 由 gate 14、EM-8 由 gate 27 覆盖）+ kill-ai-slop KS-* 子集（KS-15 em dash 文案 / KS-03 cozy 暖洗色 / KS-04 默认语义彩虹 / KS-05 单色状态框 / KS-08 衬线乱入 UI / KS-14 AI 文案腔）+ 资产层 DR-A1/DR-A2（品牌 logo/图片资产缺失与占位）+ design-references 环节4 扫描（字重/圆角/渐变/emoji）。返回带 gate 号的 punch list。用于环节4 校验。",
    parameters: {
      target: { type: "string", required: true, description: "文件或目录路径（目录会递归收集 html/css/js/tsx/vue 等）" },
    },
    async execute(args) {
      const { files, paths, error } = readTargetFiles(args.target);
      if (error) return error;
      // 资产层检查需要目标的绝对路径（用于在磁盘上核对引用的资产是否存在）
      const targetAbs = resolve(args.target);
      const findings = [
        ...runTypographyChecks(files),
        ...runLayoutChecks(files),
        ...runA11yChecks(files),
        ...runCopyChecks(files),
        ...runContrastChecks(files),
        ...runNonTextContrastChecks(files),
        ...runCheatChecks(files),
        ...runKillSlopChecks(files),
        ...runAssetChecks(files, targetAbs),
        ...runMotionChecks(files),
      ];
      const isPage = files.some((f) => f.kind === "html");
      const kept = applyIgnores(findings, files);
      const ignored = findings.length - kept.length;
      const text = formatFindings(kept, isPage);
      const ignoreNote = ignored ? `\n（另有 ${ignored} 项被 \`slop-ignore\` 标记豁免，已核对该行/块确有理由）` : "";
      return `${text}${ignoreNote}\n\n扫描 ${paths.length} 个文件：${paths.slice(0, 8).join(", ")}${paths.length > 8 ? " …" : ""}`;
    },
  }));

  // ---- design_contrast ----
  ctx.tools.register(defineToolDef({
    name: "design_contrast",
    description:
      "对目标 CSS/HTML 计算 color/background 配对对比度（WCAG 2.1 为主 + APCA 近似参考），含继承链配对（.card 背景 + .card h2 文字）。检出 <4.5:1 的文本对（大字/图标按 3:1 人工放宽）与 ink-on-ink（文字≈填充）。支持 hex/rgb/hsl/oklch/一层 CSS 变量。",
    parameters: {
      target: { type: "string", required: true, description: "CSS/HTML 文件或目录路径" },
    },
    async execute(args) {
      const { files, paths, error } = readTargetFiles(args.target);
      if (error) return error;
      const findings = runContrastChecks(files);
      if (findings.length === 0) {
        return "✅ 未检出低于 4.5:1 的显式 color/background 配对（或无可配对声明，需人工核对继承链）。";
      }
      const lines = [`检出 ${findings.length} 项对比度问题：`, ""];
      for (const f of findings) lines.push(`${f.severity === "error" ? "🔴" : "🔵"} [gate ${f.gate}] ${f.message}  ${f.location}`);
      return lines.join("\n");
    },
  }));

  // ---- design_handoff_check（交付物一致性机械核对；HC-*）----
  // 存在理由见 checks/handoff.mjs 头部：真机上出现过「文书冻结、原型继续迭代、
  // 最后仍声明交付完成」→ 第三方开发照着文档会写出与原型相反的实现。
  ctx.tools.register(defineToolDef({
    name: "design_handoff_check",
    description:
      "交付物一致性机械核对（只读不改，HC-1~HC-10）：检查 designs/ 下的文书与参考原型是否自洽——① 引用路径是否可达（含裸文件名/包外引用）② 文书 vs 原型的色值/字号 clamp/字距/时长是否互斥 ③ 文书引用的对比度数字能否用其自身令牌复算 ④ §7 是否把本 Agent 的 DSH 工具当 shell 命令用而未标归属/替代法 ⑤ **证据新鲜度**：文书/取证是否早于原型最后改动（真机实测过：报告早 7 分钟却被当「修复后实测」）⑥ **未定义令牌**：被 var() 引用却任何地方都没定义（照此产出无效 CSS）⑦ **验收自洽性**：把 §7 里「`模式` → 0 处」这类验收抽出来实跑到视觉基准上，基准自己命中 = 基准过不了自己的验收（真机实测：`999px` 被 `.skip{left:-9999px}` 命中）⑧ **反向断言**：要求为 0 的模式先在**改前项目**上跑——命中 0 说明这条验收查不到任何东西（真机实测：验收写 `transition: all`〔带空格〕而项目里是 `transition:all .3s`）⑨ **实现映射表**：写了 §5 就必须有一张 markdown 表，表头含「元素 / 目标项目已有实现 / 等价实现 / 状态 / 证据」，每行证据写成 `文件:行号` 且真实可达（行号不得越界），状态列非空；两个实现列都空 is error，声称「项目已有」而项目里搜不到是 warn。**调用时机：调用 present 声明交付物之前必跑；有 error 级就先修再 present。**⑩ 转开发的交付是否带机器层 `designs/tokens.css`（数值真源）：叙述层写的 `--x: value` 要与它同值，原型用到的令牌要都进它（缺则 warn）。",
    parameters: {
      target: { type: "string", required: true, description: "designs 目录绝对路径（工作区根的 designs/）" },
      project: { type: "string", required: false, description: "原项目目录（默认取 designs 的同级 project/），用于解析令牌与路径可达性" },
    },
    async execute(args) {
      const dir = resolve(String(args.target || ""));
      const findings = runHandoffChecks({
        designsDir: dir,
        projectDir: args.project ? resolve(String(args.project)) : undefined,
      });
      if (findings.length === 0) {
        return "✅ 交付物自洽：引用路径可达、文书与原型数值无冲突、对比度可复算、验收命令已标归属。";
      }
      const errs = findings.filter((f) => f.severity === "error").length;
      const lines = [
        `检出 ${findings.length} 项交付物一致性问题（error ${errs}）：`,
        "",
      ];
      for (const f of findings) {
        lines.push(`${f.severity === "error" ? "🔴" : "🔵"} [${f.gate}] ${f.message}  ${f.location}`);
      }
      lines.push("");
      lines.push(
        errs > 0
          ? "⚠️ 有 error：**先修完再 present**（文书与原型必须一致，否则开发会写出与原型相反的实现）。"
          : "⚠️ 无 error 级，但 warn 项要在交付说明里交代清楚。",
      );
      return lines.join("\n");
    },
  }));
}

export { name, inject, apply };
