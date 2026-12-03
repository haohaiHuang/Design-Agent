/**
 * design-router 工具测试（node --test）
 *
 * 覆盖：插件注册、fixture 审计、默认字体 gate 触发、需求路由、候选差异度、
 * 质量日志边界（写入仅限 ~/.dsh 本地日志）。
 *
 * 运行：node --test plugins/design-router/index.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const plugin = await import(join(here, "index.mjs"));

/** 注册插件并返回按名索引的工具表 */
function tools() {
  const reg = [];
  plugin.apply({ tools: { register: (d) => reg.push(d) } });
  return Object.fromEntries(reg.map((t) => [t.name, t]));
}

test("注册 10 个工具，8 只读 + 2 写入（design_quality / design_gap）", () => {
  const byName = tools();
  const names = Object.keys(byName).sort();
  assert.deepEqual(names, [
    "design_audit",
    "design_contrast",
    "design_diversity",
    "design_gap",
    "design_handoff_check",
    "design_lookup",
    "design_quality",
    "design_route",
    "design_search",
    "design_tokens",
  ]);
  // 两个写入工具的 description 都必须声明本地日志边界，且不碰工作区
  assert.match(byName.design_quality.description, /写入边界|~\/\.dsh\/design-router-quality\.json/);
  assert.match(byName.design_gap.description, /~\/\.dsh\/design-router-gaps\.json/);
  assert.match(byName.design_gap.description, /不会自动写回 registry/);
});

test("design_tokens 主路径：不注入 DESIGN_ASSETS_DIR 也能命中本仓 assets（2026-12-03 分家）", async () => {
  const { design_tokens } = tools();
  const saved = process.env.DESIGN_ASSETS_DIR;
  delete process.env.DESIGN_ASSETS_DIR;
  try {
    const text = await design_tokens.execute({ bucket: "editorial" });
    assert.match(text, /--bg:/, "不注入 env 时应从本仓 skills/design-references/assets 命中");
    assert.doesNotMatch(text, /找不到桶契约目录/, "不该退化到报错");
  } finally {
    if (saved !== undefined) process.env.DESIGN_ASSETS_DIR = saved;
  }
});

test("design_tokens 按桶取契约（≤120 行）且未知桶列出 8 个可选项", async () => {
  const { design_tokens } = tools();
  const text = await design_tokens.execute({ bucket: "editorial" });
  assert.ok(text.split("\n").length <= 120, `输出 ${text.split("\n").length} 行，超 TOK-8 预算`);
  assert.match(text, /四要素/);
  assert.match(text, /\.ds-btn/);
  assert.match(text, /--bg:/);
  const bad = await design_tokens.execute({ bucket: "brutalist" });
  assert.match(bad, /未知桶/);
  for (const b of ["minimal", "darktech", "editorial", "bold", "warmpaper", "liquid", "dataviz", "retro"]) {
    assert.ok(bad.includes(b), `未知桶提示缺 ${b}`);
  }
});

test("fixture 03-maple-bakery 可被 design_audit 审计且输出格式正确", async (t) => {
  const { design_audit } = tools();
  // 该 fixture 在仓库里（plugins/../../skills/hallmark/…）；装到预设目录后仓库根不存在
  // （skills 在 ~/.agents/skills），此时跳过而不是误报失败。
  const candidates = [
    join(here, "..", "..", "skills", "hallmark", "site", "_tests", "03-maple-bakery"),
    join(here, "..", "..", "..", "..", "agents", "skills", "hallmark", "site", "_tests", "03-maple-bakery"),
  ];
  const target = candidates.find((c) => existsSync(c));
  if (!target) {
    t.skip("仓库外的安装副本里没有 hallmark fixture，跳过");
    return;
  }
  const out = await design_audit.execute({ target });
  assert.match(out, /检出 \d+ 项（error \d+ \/ warn \d+ \/ info \d+）/);
  assert.match(out, /\[gate \d+\]/);
});

test("默认字体（Arial）触发 gate 1", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-test-"));
  try {
    writeFileSync(join(dir, "bad.html"), '<!DOCTYPE html><html><head><style>body{font-family:Arial,sans-serif}</style></head><body><h1>Hi</h1></body></html>');
    const out = await design_audit.execute({ target: join(dir, "bad.html") });
    assert.match(out, /\[gate 1\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("动效 EM-2/3/5 机器 gates 触发（motion.mjs 方向感知实现；旧 layout 朴素实现已删）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-em-"));
  try {
    writeFileSync(
      join(dir, "bad.css"),
      "@keyframes enter { from { transform: scale(0); } to { transform: scale(1); } }\n" +
        // EM-3 走 motion.mjs 的方向感知：识别 transition 进入方向（裸 animation-timing-function 无方向信息，不报）
        ".btn { transition: opacity .2s ease-in; }\n" +
        ".panel { transition-duration: 500ms; }\n",
    );
    const out = await design_audit.execute({ target: dir });
    assert.match(out, /\[gate EM-2\]/);
    assert.match(out, /\[gate EM-3\]/);
    assert.match(out, /\[gate EM-5\]/);
    // 同一违规不得出现两次（2026-12-03 修：layout.mjs 曾保留一份重复的 EM 段）
    assert.equal((out.match(/\[gate EM-3\]/g) || []).length, 1, "EM-3 不应重复输出");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 回归：真机测试暴露的四类误报（见仓库 docs/test-results.md）----

test("回归 F4：注释内容不参与判定（注释里写规范说明不该被判违规）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-f4-"));
  try {
    writeFileSync(
      join(dir, "page.html"),
      `<!DOCTYPE html><html><head><style>
:root { --ink:#0f1011; }
/* 约束10 · 不编造「Trusted by 50,000+」，禁止 transition: all，删掉「一站式」AI 腔 */
body { color: var(--ink); overflow-x: clip; }
h1 { overflow-wrap: anywhere; text-wrap: balance; }
*:focus-visible { outline: 2px solid var(--ink); }
</style></head><body><h1>标题</h1><button>按钮</button></body></html>`,
    );
    const out = await design_audit.execute({ target: join(dir, "page.html") });
    assert.doesNotMatch(out, /\[gate 46\]/, "注释里的 50,000 不该判编造指标");
    assert.doesNotMatch(out, /KS-14/, "注释里的「一站式」不该判 AI 文案腔");
    assert.doesNotMatch(out, /\[gate 10\]/, "注释里的 transition: all 不该判 transition-all");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 F1：var() 引用的圆角不判档位异常，裸值仍判", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-f1-"));
  try {
    writeFileSync(join(dir, "tokens.css"), ":root { --r-md: 12px; }\n.card { border-radius: var(--r-md); }\n");
    const ok = await design_audit.execute({ target: join(dir, "tokens.css") });
    assert.doesNotMatch(ok, /border-radius 档位异常/, "var(--r-md)=12px 在档位内，不该报警");
    writeFileSync(join(dir, "bad.css"), ".card { border-radius: 13px; }\n");
    const bad = await design_audit.execute({ target: join(dir, "bad.css") });
    assert.match(bad, /border-radius 档位异常/, "裸值 13px 仍应报警");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 F3：同一行的 border:1px 与 sr-only 惯用法不判间距违规，真超标仍判", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-f3-"));
  try {
    writeFileSync(
      join(dir, "a.css"),
      ".btn{height:40px;padding:0 16px;border-radius:8px;border:1px solid transparent}\n" +
        ".sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0)}\n",
    );
    const ok = await design_audit.execute({ target: join(dir, "a.css") });
    assert.doesNotMatch(ok, /\[gate 24\]/, "边框 1px 与 sr-only 不该判间距不在 4pt 刻度");
    writeFileSync(join(dir, "b.css"), ".card{padding:13px 7px}\n");
    const bad = await design_audit.execute({ target: join(dir, "b.css") });
    assert.match(bad, /\[gate 24\]/, "真实超标值 13px/7px 仍应报警");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 F2：外链样式表里的规则算数（页面级缺失类检查不误报）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-f2-"));
  try {
    writeFileSync(join(dir, "styles.css"), "html,body{overflow-x:clip}\n*:focus-visible{outline:2px solid #000}\nh1{overflow-wrap:anywhere;text-wrap:balance}\nbody{-webkit-font-smoothing:antialiased}\n");
    writeFileSync(
      join(dir, "page.html"),
      '<!DOCTYPE html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1>标题</h1><button>按钮</button></body></html>',
    );
    const out = await design_audit.execute({ target: join(dir, "page.html") });
    for (const g of ["26", "34", "51", "CS-3", "CS-7"]) {
      assert.doesNotMatch(out, new RegExp(`\\[gate ${g}\\]`), `外链样式表已提供 gate ${g} 所需的规则，不该报缺失`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 CS-4：含字母 p 的类名不是文本元素（.spin/.pill/.input 不误报）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-cs4-"));
  try {
    writeFileSync(join(dir, "a.css"), ".spin{width:14px;height:14px}\n.pill{width:64px;height:24px}\n.input{height:40px}\n");
    const ok = await design_audit.execute({ target: join(dir, "a.css") });
    assert.doesNotMatch(ok, /\[gate CS-4\]/, ".spin/.pill/.input 是装饰或控件，不该判文本元素固定尺寸");
    // 后代/子代组合要能命中（原先只在选择器末尾匹配，`.card p` 永远漏判）
    writeFileSync(join(dir, "b.css"), ".card p{width:100px}\n.hero > h1{height:20px}\n");
    const desc = await design_audit.execute({ target: join(dir, "b.css") });
    assert.match(desc, /\[gate CS-4\]/, "后代/子代选择器里的文本元素应被命中");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 F5/DR-5：注释定界符自毁与未定义变量被抓出", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-dr5-"));
  try {
    // 注释里再写 /* → 第一个 */ 提前闭合，吞掉后面的 :root
    writeFileSync(
      join(dir, "boom.html"),
      '<!DOCTYPE html><html><head><style>\n/* 说明：禁止 /* 嵌套写法\n:root{--ink:#0f1011}\nbody{color:var(--ink)}\n</style></head><body><h1>标题</h1></body></html>',
    );
    const out1 = await design_audit.execute({ target: join(dir, "boom.html") });
    assert.match(out1, /\[gate DR-5\]/, "未闭合注释应报 DR-5");

    rmSync(join(dir, "boom.html"));
    writeFileSync(join(dir, "undef.css"), ".card{color:var(--nope);background:var(--ok)}\n:root{--ok:#fff}\n");
    const out2 = await design_audit.execute({ target: join(dir, "undef.css") });
    assert.match(out2, /--nope/, "未定义且无 fallback 的变量应报 DR-5");
    assert.doesNotMatch(out2, /--ok\b.*未定义/, "已定义变量不该报");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 F6：slop-ignore 标记可豁免该行/该块（且必须带理由）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-f6-"));
  try {
    writeFileSync(
      join(dir, "evidence.html"),
      `<!DOCTYPE html><html><head><style>
:root{--ink:#0f1011}
/* 引用证据：以下是原项目缺陷的复现，slop-ignore: 现状复现，作正误对照用 */
.legacy{font-family:'Inter';border-radius:13px;font-style:italic}
body{color:var(--ink);overflow-x:clip}
h1{overflow-wrap:anywhere;text-wrap:balance}
*:focus-visible{outline:2px solid #000}
</style></head><body><h1>标题</h1></body></html>`,
    );
    const out = await design_audit.execute({ target: join(dir, "evidence.html") });
    assert.doesNotMatch(out, /border-radius 档位异常/, "带 slop-ignore 的块内圆角不该报");
    assert.match(out, /被 `slop-ignore` 标记豁免/, "应报告豁免了几项");

    // 空理由不算豁免
    writeFileSync(join(dir, "no-reason.css"), ".card{border-radius:13px /* slop-ignore: */}\n");
    const out2 = await design_audit.execute({ target: join(dir, "no-reason.css") });
    assert.match(out2, /border-radius 档位异常/, "空理由不应豁免");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 F7/DR-6：控件边界与填充同时失效时报 info（且可 slop-ignore 豁免）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-dr6-"));
  try {
    writeFileSync(
      join(dir, "bad.html"),
      `<!DOCTYPE html><html><head><style>
:root{ --paper:#f5f4ed; --border:#e8e6dc }
body{ background:var(--paper); color:#0f1011 }
input{ background:var(--paper); border:1px solid var(--border); padding:8px 12px }
</style></head><body><h1>t</h1><input></body></html>`,
    );
    const out = await design_audit.execute({ target: join(dir, "bad.html") });
    assert.match(out, /\[gate DR-6\]/, "边界与填充同时 1.1:1 的控件应报 DR-6");
    assert.match(out, /WCAG 1\.4\.11/, "应说明依据");

    // 负例：边界升档到 5:1 → 不报
    writeFileSync(
      join(dir, "good.html"),
      `<!DOCTYPE html><html><head><style>
:root{ --paper:#f5f4ed; --bs:#6b6a64 }
body{ background:var(--paper) }
input{ background:var(--paper); border:1px solid var(--bs) }
</style></head><body><input></body></html>`,
    );
    const out2 = await design_audit.execute({ target: join(dir, "good.html") });
    assert.doesNotMatch(out2, /\[gate DR-6\]/, "边界 5:1 时不该报");

    // 负例：该规则既没边界也没填充（外观继承自基类）→ 不报
    writeFileSync(join(dir, "inherit.css"), ".btn:active{transform:translateY(1px)}\n:root{--bg:#f5f4ed}\nbody{background:var(--bg)}\n");
    const out3 = await design_audit.execute({ target: join(dir, "inherit.css") });
    assert.doesNotMatch(out3, /\[gate DR-6\]/, "未声明边界/填充的规则不该报");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Phase 6 D4 + 池作用域：任务相关池不得泄漏进 design_lookup，且池内每项都要有人消费 ----

test("回归 D4：V（校验标准）类资源不得零挂载", async () => {
  const reg = JSON.parse(readFileSync(join(here, "data", "registry.json"), "utf8"));
  const mounted = new Set([
    ...Object.values(reg.routes).flatMap((st) => Object.values(st).flat()),
    ...Object.values(reg.logoExtra || {}).flat(),
    ...Object.values(reg.hallmarkExtra || {}).flat(),
    ...Object.values(reg.cheatExtra || {}).flat(),
  ]);
  const zero = reg.resources.filter((r) => r.role === "V" && !mounted.has(r.slug)).map((r) => r.slug);
  assert.deepEqual(zero, [], `V 类资源不得零挂载（校验方法不能登记后无人调用）：${zero.join(", ")}`);
});

test("回归 Phase6-池作用域：logoExtra 只在 design_route 消费，36 格 design_lookup 零泄漏", async () => {
  const { design_route, design_lookup } = tools();
  const reg = JSON.parse(readFileSync(join(here, "data", "registry.json"), "utf8"));
  const nameOf = (slug) => reg.resources.find((r) => r.slug === slug)?.name ?? `（缺 slug：${slug}）`;
  const poolNames = Object.values(reg.logoExtra).flat().map(nameOf);

  // ① 键语义：1 调研源 / 2 转译原则 / 4 验收底线
  assert.deepEqual(Object.keys(reg.logoExtra), ["1", "2", "4"], "logoExtra 键应为 1/2/4");
  assert.deepEqual(reg.logoExtra["1"], ["logggos", "logo-archive", "logoinspo", "logosystem", "logobook"], "键 1 应为 5 个 R 调研源");

  // ② 正面：logo 任务从 design_route 拿得到**池内每一项**（取子集会让成员失可达）
  const logo = await design_route.execute({ query: "logo 设计" });
  assert.match(logo, /专项资源（logo 任务必查）/, "design_route(logo) 应含专项资源段");
  const missing = poolNames.filter((n) => !logo.includes(n));
  assert.deepEqual(missing, [], `专项段应列出池内全部 ${poolNames.length} 项，缺：${missing.join(", ")}`);

  // ③ 反面：任务相关池绝不进 design_lookup（9 分支 × 4 环节 = 36 格）
  const leaks = [];
  for (const b of ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3"]) {
    for (const st of [1, 2, 3, 4]) {
      const out = await design_lookup.execute({ branch: b, stage: st });
      for (const n of poolNames) if (out.includes(n)) leaks.push(`${b}·${st}←${n}`);
    }
  }
  assert.deepEqual(leaks, [], `design_lookup 36 格不得含任务相关池：${leaks.join(" | ")}`);

  // ④ 别过度修正：通用质量清单仍按环节合并；D2 环节 4 校验清单成对
  const lk2 = await design_lookup.execute({ branch: "A2", stage: 2 });
  assert.ok(lk2.includes(nameOf("hallmark-anti-patterns")), "环节 2 仍应合并 hallmarkExtra");
  assert.ok(lk2.includes(nameOf("interfaces-cheat-sheet")), "环节 2 仍应合并 cheatExtra");
  const lk4 = await design_lookup.execute({ branch: "A2", stage: 4 });
  assert.ok(lk4.includes(nameOf("kill-ai-slop")) && lk4.includes(nameOf("hallmark-slop-test")), "环节 4 校验清单应成对");

  // ⑤ 有意排除要有守门：logo-background-styles 只在 B1·2（海报），不进 logo 池
  assert.ok(!logo.includes(nameOf("logo-background-styles")), "logo-background-styles 应有意排除出 logo 池");
  assert.ok((reg.routes.B1?.["2"] || []).includes("logo-background-styles"), "logo-background-styles 应仍在 B1·2");
});

test("design_route：SaaS 需求命中路由表并返回主桶", async () => {
  const { design_route } = tools();
  const out = await design_route.execute({ query: "SaaS 落地页" });
  assert.match(out, /匹配模式: saas/);
  assert.match(out, /主桶（必查/);
  assert.match(out, /minimal/);
});

test("design_route：logo 需求命中专项资源", async () => {
  const { design_route } = tools();
  const out = await design_route.execute({ query: "帮我设计一个 logo" });
  assert.match(out, /专项资源（logo 任务必查）/);
  assert.match(out, /Logggos|Logobook|logoinspo/);
});

test("design_diversity：同质候选 FAIL", async () => {
  const { design_diversity } = tools();
  const out = await design_diversity.execute({
    c1: "色#4F46E5系/Inter/间距4pt/极简 | 桶minimal/refero",
    c2: "色#4338CA系/Inter/间距4pt/极简 | 桶minimal/aceternity",
    c3: "色#6366F1系/Inter/间距4pt/极简 | 桶minimal/minimal-gallery",
  });
  assert.match(out, /❌ FAIL/);
});

test("design_diversity：异构候选 PASS", async () => {
  const { design_diversity } = tools();
  const out = await design_diversity.execute({
    c1: "色#4F46E5系/Inter/极简留白 | 桶minimal/refero",
    c2: "色#1B365D墨蓝/衬线宋体/暖纸底 | 桶warmpaper/kami-skeleton",
    c3: "色#FF5C00橙/黑体展示/暗底霓虹 | 桶darktech/hallmark-cobalt",
  });
  assert.match(out, /✅ PASS/);
});

test("T8：design_diversity 字体气质——「无衬线」「黑体」「sans」不被判成「衬线」", async () => {
  const { design_diversity } = tools();
  /** 从表格里取 c1 行的「字体气质」列 */
  const fontToneOf = async (text) => {
    const out = await design_diversity.execute({
      c1: text,
      c2: "色#1B365D墨蓝/衬线宋体/桶warmpaper",
      c3: "色#FF5C00橙/等宽 JetBrains Mono/桶retro",
    });
    const row = out.split("\n").find((line) => line.startsWith("| c1 "));
    return (row ?? "").split("|")[3]?.trim() ?? "（缺行）";
  };
  const cases = [
    ["色#0A0A0A/无衬线/桶darktech", "无衬线/展示"],
    ["色#111111/黑体展示/桶bold", "无衬线/展示"],
    ["色#FDFCF8/衬线大标题/桶editorial", "衬线"],
    ["色#161B22/等宽 IBM Plex Mono/桶dataviz", "等宽"],
    ["色#FFFFFF/Plus Jakarta Sans/桶dataviz", "无衬线/展示"],
    ["字体栈 Inter, sans-serif/桶minimal", "无衬线/展示"],
    ["字体 Playfair Display, serif/桶editorial", "衬线"],
  ];
  for (const [text, want] of cases) {
    const got = await fontToneOf(text);
    assert.equal(got, want, `fontTone「${text}」应为 ${want}，实际 ${got}`);
  }
});

test("design_quality：report 只写本地日志（路径可注入 temp dir，不碰真实 ~/.dsh）", async () => {
  const { design_quality } = tools();
  // 隔离：日志路径指向 temp dir，测试后清理，绝不动真实 ~/.dsh/design-router-quality.json
  const tmp = mkdtempSync(join(tmpdir(), "dr-quality-"));
  const logPath = join(tmp, "quality.json");
  process.env.DSH_DESIGN_ROUTER_QUALITY_LOG = logPath;
  try {
    assert.equal(existsSync(logPath), false, "temp 日志初始不存在");
    const out = await design_quality.execute({ action: "report", slug: "refero-design", quality: "良", reason: "测试" });
    assert.match(out, /✅ 已记录/);
    assert.equal(existsSync(logPath), true, "report 应写入注入的 temp 路径");
    const written = JSON.parse(readFileSync(logPath, "utf8"));
    assert.equal(written.entries["refero-design"].quality, "良");
    // query 读同一注入路径
    const q = await design_quality.execute({ action: "query", slug: "refero-design" });
    assert.match(q, /良/);
  } finally {
    delete process.env.DSH_DESIGN_ROUTER_QUALITY_LOG;
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---- T6：快照接进 lookup / route（stale / 断链 / 路径 100% existsSync）----

const metaPaths = (text) => [...String(text).matchAll(/(\/[^\s（]+META\.json)/g)].map((m) => m[1]);

const staleMeta = (days) => ({
  slug: "linear-dark",
  url: "https://www.shadcn.io/design/linear",
  capturedAt: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
  quality: "优",
  bucket: "darktech",
  shots: ["desktop", "mobile"],
  colors: 1580,
  stale: false,
  humanEdited: false,
  source: "design-evidence 1.0",
});

test("T6：design_lookup/route 输出的 evidence 路径 100% existsSync（EVD-5）", async () => {
  const { design_lookup, design_route } = tools();

  const lk = await design_lookup.execute({ branch: "A2", stage: 1 });
  assert.match(lk, /assets\/evidence\/linear-dark\/META\.json/, "命中 linear-dark 应输出 evidence 路径");
  assert.match(lk, /assets\/evidence\/dembrandt\/META\.json/, "命中 dembrandt 应输出 evidence 路径");
  assert.match(lk, /EVD-5/, "缺失快照要有 warn 且不带路径");
  for (const p of metaPaths(lk)) assert.equal(existsSync(p), true, `幽灵路径：${p}`);

  // 未采集 → 不输出路径：隔离成空 assets 目录，不依赖「真实数据里恰好哪条还没采」
  const emptyAssets = mkdtempSync(join(tmpdir(), "dr-dsh-empty-"));
  try {
    mkdirSync(join(emptyAssets, "tokens"), { recursive: true });
    process.env.DESIGN_ASSETS_DIR = emptyAssets;
    try {
      const none = await design_lookup.execute({ branch: "A2", stage: 1 });
      assert.doesNotMatch(none, /META\.json/, "一条快照都没有时不输出任何路径（禁止幽灵文件）");
      assert.match(none, /EVD-5/, "全缺失时给 EVD-5 汇总");
    } finally {
      delete process.env.DESIGN_ASSETS_DIR;
    }
  } finally {
    rmSync(emptyAssets, { recursive: true, force: true });
  }

  // 36 格全覆盖
  const ghost = [];
  for (const b of ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3"]) {
    for (const st of [1, 2, 3, 4]) {
      const out = await design_lookup.execute({ branch: b, stage: st });
      for (const p of metaPaths(out)) if (!existsSync(p)) ghost.push(`${b}·${st}→${p}`);
    }
  }
  assert.deepEqual(ghost, [], `36 格 lookup 的 evidence 路径必须存在：${ghost.join(", ")}`);

  const rt = await design_route.execute({ query: "SaaS 落地页" });
  assert.match(rt, /assets\/evidence\/linear-dark\/META\.json/, "route 命中 darktech 应输出快照");
  for (const p of metaPaths(rt)) assert.equal(existsSync(p), true, `route 幽灵路径：${p}`);
});

test("T6：91 天 → stale；缺失 → 不带路径 + warn", async () => {
  const { design_lookup } = tools();
  const assets = mkdtempSync(join(tmpdir(), "dr-dsh-assets-"));
  try {
    mkdirSync(join(assets, "tokens"), { recursive: true });
    const dir = join(assets, "evidence", "linear-dark");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "META.json"), JSON.stringify(staleMeta(91)));
    process.env.DESIGN_ASSETS_DIR = assets;
    try {
      const out = await design_lookup.execute({ branch: "A2", stage: 1 });
      assert.match(out, /stale/, "91 天应标 stale");
      assert.match(out, /距今 91 天/, "应说明距今天数");
      assert.ok(out.includes(join(dir, "META.json")), "stale 快照仍输出真实路径");
      assert.doesNotMatch(out, /assets\/evidence\/dembrandt\/META\.json/, "同批缺失的快照不输出路径");
      assert.match(out, /EVD-5/, "缺失时给出 EVD-5 warn");
    } finally {
      delete process.env.DESIGN_ASSETS_DIR;
    }
  } finally {
    rmSync(assets, { recursive: true, force: true });
  }
});

test("design_search：按词检索能跨分支命中，空结果指向 design_gap", async () => {
  const { design_search } = tools();
  const hit = await design_search.execute({ query: "暗色 仪表盘", limit: 5 });
  assert.match(hit, /检索「暗色 仪表盘」/);
  assert.match(hit, /slug: `/, "应输出可用的 slug");
  assert.ok(!/未命中/.test(hit), "常用词组合不该零命中");

  const miss = await design_search.execute({ query: "昆曲 脸谱 文创 包装" });
  assert.match(miss, /未命中/);
  assert.match(miss, /design_gap/, "零命中要指向缺口记录，而不是让模型自己编");

  assert.match(await design_search.execute({ query: "  " }), /需要 query/);
});

test("design_gap：report 写入本地日志、list 按关键词聚合，且不越界写工作区", async () => {
  const { design_gap } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-gap-"));
  const logPath = join(dir, "gaps.json");
  process.env.DSH_DESIGN_ROUTER_GAP_LOG = logPath;
  try {
    const r1 = await design_gap.execute({ action: "report", query: "仪表盘 暗色", branch: "a2", stage: "1", fallback: "web_search" });
    assert.match(r1, /已记录缺口/);
    assert.match(r1, /累计 1 次/);
    await design_gap.execute({ action: "report", query: "仪表盘 暗色", branch: "A2", stage: "1", fallback: "web_search", resolved: "yes" });
    const r3 = await design_gap.execute({ action: "report", query: "竖版海报 丝网", branch: "B1", fallback: "凭经验写", resolved: "no" });
    assert.match(r3, /累计 1 次/);

    assert.ok(existsSync(logPath), "缺口日志应落在本地指定路径");
    const saved = JSON.parse(readFileSync(logPath, "utf8"));
    assert.equal(saved.entries.length, 3);
    assert.equal(saved.entries[1].resolved, true);
    assert.equal(saved.entries[2].resolved, false);

    const list = await design_gap.execute({ action: "list" });
    assert.match(list, /仪表盘 暗色\*\* ×2/);
    assert.match(list, /已交付 1 \/ 未交付 0/);
    assert.match(list, /竖版海报 丝网/);

    assert.match(await design_gap.execute({ action: "report" }), /需要 query/);
    assert.match(await design_gap.execute({ action: "oops" }), /report 或 list/);
  } finally {
    delete process.env.DSH_DESIGN_ROUTER_GAP_LOG;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 2026-12-03（Gemini frontend-design 对照审计）新增闸门 ----

test("回归 KS-15：文案 em dash 命中，代码/注释里不算", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-dash-"));
  const page = (body, css = "") =>
    `<!DOCTYPE html><html><head><style>html{overflow-x:clip}\nbody{font-family:Inter Tight,sans-serif}\n${css}\n</style></head><body>\n${body}\n</body></html>`;
  try {
    writeFileSync(join(dir, "dash.html"), page("<p>第一句——第二句</p>"));
    const a = await design_audit.execute({ target: join(dir, "dash.html") });
    assert.match(a, /\[gate KS-15\]/, `文案 em dash 应命中：\n${a}`);

    // CSS 注释里的分隔线不算文案
    writeFileSync(join(dir, "css-only.html"), page("<p>clean</p>", "/* 分隔 —— 结构说明 */\n.a{color:#111}"));
    const b = await design_audit.execute({ target: join(dir, "css-only.html") });
    assert.doesNotMatch(b, /\[gate KS-15\]/, `CSS 注释里的破折号不该报：\n${b}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 gate 25 / gate 55：正文行宽越界与全大写紧行高", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-2555-"));
  const page = (css) =>
    `<!DOCTYPE html><html><head><style>html{overflow-x:clip}\nbody{font-family:Inter Tight,sans-serif}\n${css}\n</style></head><body><p>x</p></body></html>`;
  try {
    writeFileSync(join(dir, "bad.html"), page(".prose{max-width:92ch}\nh2.hero{text-transform:uppercase;line-height:.92}"));
    const bad = await design_audit.execute({ target: join(dir, "bad.html") });
    assert.match(bad, /\[gate 25\]/, `92ch 应命中行宽 gate：\n${bad}`);
    assert.match(bad, /\[gate 55\]/, `全大写 + 行高 .92 应命中：\n${bad}`);

    writeFileSync(join(dir, "ok.html"), page(".prose{max-width:64ch}\nh2.hero{text-transform:uppercase;line-height:1.05}"));
    const ok = await design_audit.execute({ target: join(dir, "ok.html") });
    assert.doesNotMatch(ok, /\[gate 25\]/, `64ch 在可读区间内不该报：\n${ok}`);
    assert.doesNotMatch(ok, /\[gate 55\]/, `行高 1.05 不该报：\n${ok}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 DR-T1：正文 4 档字号命中、3 档不报（标题/令牌豁免）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-t1-"));
  const page = (css) =>
    `<!DOCTYPE html><html><head><style>html{overflow-x:clip}\nbody{font-family:Inter Tight,sans-serif}\n${css}\n</style></head><body><p>x</p></body></html>`;
  try {
    writeFileSync(join(dir, "four.html"), page(".p1{font-size:15px}.p2{font-size:16px}.p3{font-size:17px}.p4{font-size:18px}"));
    const a = await design_audit.execute({ target: join(dir, "four.html") });
    assert.match(a, /\[gate DR-T1\]/, `4 档字号应命中：\n${a}`);

    writeFileSync(join(dir, "three.html"), page(".p1{font-size:15px}.p2{font-size:16px}.p3{font-size:17px}\nh1{font-size:48px}.hero{font-size:clamp(3rem,6vw,6rem)}"));
    const b = await design_audit.execute({ target: join(dir, "three.html") });
    assert.doesNotMatch(b, /\[gate DR-T1\]/, `3 档 + 标题豁免不该报：\n${b}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("回归 EM-18：装饰性无限循环命中、加载骨架豁免", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-em18-"));
  const page = (css) =>
    `<!DOCTYPE html><html><head><style>html{overflow-x:clip}\nbody{font-family:Inter Tight,sans-serif}\n@media (prefers-reduced-motion: reduce){.orb{animation:none}}\n${css}\n</style></head><body><p>x</p></body></html>`;
  try {
    writeFileSync(join(dir, "orb.html"), page(".orb{animation:float 6s ease-in-out infinite}"));
    const a = await design_audit.execute({ target: join(dir, "orb.html") });
    assert.match(a, /\[gate EM-18\]/, `装饰性无限循环应命中：\n${a}`);

    writeFileSync(join(dir, "skeleton.html"), page(".skeleton{animation:shimmer 1.4s linear infinite}"));
    const b = await design_audit.execute({ target: join(dir, "skeleton.html") });
    assert.doesNotMatch(b, /\[gate EM-18\]/, `骨架屏无限循环应豁免：\n${b}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 2026-12-03 恢复：interim 合并把 DSH 的 checks 退回旧版，以下三组是 Phase 9/10 的成果，重新锁住 ----

test("恢复 DR-A 家族：DR-A3/A4/A7/A8 正例命中、反例静默", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-dra-"));
  const page = (body) =>
    `<!DOCTYPE html><html><head><style>html{overflow-x:clip}\nbody{font-family:Inter Tight,sans-serif}\n:focus-visible{outline:2px solid #4F46E5}\n</style></head><body>\n${body}\n</body></html>`;
  try {
    writeFileSync(
      join(dir, "bad.html"),
      page('<nav><a href="#x">x</a></nav>\n<button><svg viewBox="0 0 24 24"><path d="M0 0"/></svg></button>\n<div onclick="go()">点我</div>\n<span tabindex="3">顺序外</span>'),
    );
    const bad = await design_audit.execute({ target: join(dir, "bad.html") });
    for (const g of ["DR-A3", "DR-A4", "DR-A7", "DR-A8"]) assert.match(bad, new RegExp(`\\[gate ${g}\\]`), `应命中 ${g}`);

    writeFileSync(
      join(dir, "ok.html"),
      page('<a class="skip" href="#main">跳到主内容</a>\n<nav><a href="#x">x</a></nav>\n<button aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M0 0"/></svg></button>\n<div role="button" tabindex="0" onclick="go()">点我</div>\n<main id="main">正文</main>'),
    );
    const ok = await design_audit.execute({ target: join(dir, "ok.html") });
    assert.doesNotMatch(ok, /\[gate DR-A/, `反例不该命中 DR-A：\n${ok}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("恢复 CS-2 与 DR-A4 分工：role=button → CS-2；裸 onclick → DR-A4，不重叠", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-cs2-"));
  const page = (body) =>
    `<!DOCTYPE html><html><head><style>html{overflow-x:clip}\nbody{font-family:Inter Tight,sans-serif}\n:focus-visible{outline:2px solid #4F46E5}\n</style></head><body>\n${body}\n</body></html>`;
  try {
    writeFileSync(join(dir, "role.html"), page('<div role="button" tabindex="0">x</div>'));
    const a = await design_audit.execute({ target: join(dir, "role.html") });
    assert.match(a, /\[gate CS-2\]/);
    assert.doesNotMatch(a, /\[gate DR-A4\]/);

    writeFileSync(join(dir, "bare.html"), page('<div onclick="go()">x</div>'));
    const b = await design_audit.execute({ target: join(dir, "bare.html") });
    assert.match(b, /\[gate DR-A4\]/);
    assert.doesNotMatch(b, /\[gate CS-2\]/);

    // 元素级判定：minified 单行里旁边元素带 tabindex 也不该漏报
    writeFileSync(join(dir, "min.html"), page('<div onclick="go()">x</div><span tabindex="3">y</span>'));
    const c = await design_audit.execute({ target: join(dir, "min.html") });
    assert.match(c, /\[gate DR-A4\]/, `minified 单行不该漏 DR-A4：\n${c}`);
    assert.match(c, /\[gate DR-A8\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("恢复 gate 14：transition 简写也认（含 border- 守卫与 accordion 豁免）", async () => {
  const { design_audit } = tools();
  const dir = mkdtempSync(join(tmpdir(), "dr-g14-"));
  const page = (css) =>
    `<!DOCTYPE html><html><head><style>html{overflow-x:clip}\nbody{font-family:Inter Tight,sans-serif}\n${css}\n</style></head><body><p>x</p></body></html>`;
  try {
    writeFileSync(join(dir, "bad.html"), page(".card{transition:width .3s ease}"));
    assert.match(await design_audit.execute({ target: join(dir, "bad.html") }), /\[gate 14\]/);
    writeFileSync(join(dir, "kf.html"), page("@keyframes grow{from{height:0}to{height:120px}}\n.panel{animation:grow .4s}"));
    assert.match(await design_audit.execute({ target: join(dir, "kf.html") }), /\[gate 14\]/);
    writeFileSync(join(dir, "ok.html"), page(".input{transition:border-width .2s}\n.accordion-panel{transition:height .3s}"));
    assert.doesNotMatch(await design_audit.execute({ target: join(dir, "ok.html") }), /\[gate 14\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 2026-12-03（目的级变更·用户裁定 A）：HC-10 机器层 tokens.css ----

test("HC-10：机器层 tokens.css 与叙述层同值 → 不报；漂移 → error", async () => {
  const { design_handoff_check } = tools();
  const root = mkdtempSync(join(tmpdir(), "dr-hc10-"));
  const designs = join(root, "designs");
  mkdirSync(designs, { recursive: true });
  const proto = `<!DOCTYPE html><html><head><style>:root{--r:12px;--ink:#111827}.card{border-radius:var(--r);color:var(--ink)}</style></head><body><div class="card">x</div></body></html>`;
  const writeAll = (tokenR) => {
    writeFileSync(join(designs, "proto.html"), proto);
    writeFileSync(join(designs, "tokens.css"), `:root { --r: ${tokenR}; --ink: #111827; }\n`);
    writeFileSync(
      join(designs, "DECISION.md"),
      "# DECISION\n\n## 5. 开发交接规格\n\n- 圆角：`--r: 12px`\n- 正文色：`--ink: #111827`\n",
    );
  };
  try {
    writeAll("12px");
    const same = await design_handoff_check.execute({ target: designs });
    assert.doesNotMatch(same, /\[HC-10\]/, `同值不该报 HC-10：\n${same}`);

    writeAll("8px");
    const drift = await design_handoff_check.execute({ target: designs });
    assert.match(drift, /\[HC-10\]/, `数值漂移必须报 HC-10：\n${drift}`);
    assert.match(drift, /--r/, "报错应点名具体令牌");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("HC-10：缺 tokens.css 但声明开发交接 → warn；原型用到未进机器层的令牌 → warn", async () => {
  const { design_handoff_check } = tools();
  const root = mkdtempSync(join(tmpdir(), "dr-hc10b-"));
  const designs = join(root, "designs");
  mkdirSync(designs, { recursive: true });
  try {
    // ① 无 tokens.css，但 DECISION 有 §5
    writeFileSync(join(designs, "DECISION.md"), "# DECISION\n\n## 5. 开发交接规格\n\n- 圆角 12px\n");
    writeFileSync(join(designs, "proto.html"), `<!DOCTYPE html><html><body><p>x</p></body></html>`);
    const absent = await design_handoff_check.execute({ target: designs });
    assert.match(absent, /\[HC-10\]/, `声明了开发交接却缺机器层应 warn：\n${absent}`);

    // ② 有 tokens.css，但原型用的令牌只在 DECISION 里定义（没进机器层）
    writeFileSync(join(designs, "tokens.css"), ":root { --r: 12px; }\n");
    writeFileSync(
      join(designs, "DECISION.md"),
      "# DECISION\n\n## 5. 开发交接规格\n\n- 圆角：`--r: 12px`\n- 次要文字：`--muted: #6b7280`\n",
    );
    writeFileSync(
      join(designs, "proto.html"),
      `<!DOCTYPE html><html><head><style>:root{--r:12px;--muted:#6b7280}.card{border-radius:var(--r);color:var(--muted)}</style></head><body><div class="card">x</div></body></html>`,
    );
    const partial = await design_handoff_check.execute({ target: designs });
    const hc10 = partial.split("\n").filter((l) => /\[HC-10\]/.test(l)).join(" ");
    assert.match(hc10, /--muted|未定义/, `未进机器层的令牌应被点名：\n${partial}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
