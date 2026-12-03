#!/usr/bin/env node
/**
 * check-checks-sync.mjs — **分叉基线与意外漂移**仪表盘（2026-12-03 起语义变更）
 *
 * 背景：本脚本原用于"核对两侧 gate 覆盖是否一致"。**2026-12-03 两条线正式分家**：
 * 上游 = pi 技能 + 插件（活树 `~/.agents/skills/design-mode`、`~/.pi/agent/tools/lib`），
 * 本仓 = 独立智能体（自己的 skills/ 与 plugins/）。分家后**覆盖差异是常态、不是缺陷**。
 * 因此本脚本的用途改为：
 *   · 记录分叉基线（两侧各有什么，见 KNOWN_DIVERGENCE 与整模块清单）；
 *   · 只对**未登记的**差异报警（❌ + 退出 1）——那才是真正的意外（谁动了覆盖却没记录）。
 * 不要求互相追债：不催上游补 25/55/DR-T1/EM-18/KS-15/HC-10，也不催本仓补 TOK-1~7；
 * 等真机出现"这边拦住了、那边没拦"的具体证据再按证据搬。
 *
 * 布局适配：**2026-11 起上游把实现搬到 `tools/lib/*.mjs`**（`extensions/design-router/checks/`
 * 只剩测试与 fixtures），所以本脚本优先读 `<pi>/tools/lib`，退回旧布局（实现就在 checks/，`.ts`）。
 * 只比"覆盖了哪些 gate / 规则族"，不比阈值行为（行为一致性只能靠两侧各自测试锁住）。
 *
 * 同时做两件技能侧的核对：
 *   ① **技能树指纹对账**：`skills/design-references/` 的内容指纹在各副本（DSH 仓库 / 平台副本）必须相同
 *      ——"资源目录必须一致"的机械保证（manifest.designReferencesHash 就是同一个值）；路由短名单有意分叉，不参与。
 *   ② **技能根绑定**（2026-12-03 M4）：设计 Agent 从 DSH 默认用户根 `~/.dsh/skills/` 解析
 *      `design-references` 与 `hallmark`（该目录下指向本仓的软链）。此前用预设 `customSkillDirs` 写死绝对路径，
 *      换机/移仓库会**静默**失效——所以把绑定放进这里核对：断了就报红，不等你发现。
 *
 * 用法：
 *   node plugins/design-router/scripts/check-checks-sync.mjs
 *   node plugins/design-router/scripts/check-checks-sync.mjs /path/to/my-pi-skills/extensions/design-router/checks
 *
 * 退出码：0 = 全部一致；1 = 存在差异（CI 可挂）
 */
import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { skillTreeHash } from "./skill-hash.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DSH_CHECKS = join(HERE, "../checks");
// 默认 ~/my-pi-skills（可用 PI_SKILLS_CHECKS 环境变量或显式路径参数覆盖）
const PI_CHECKS =
  process.env.PI_SKILLS_CHECKS ||
  process.argv[2] ||
  join(homedir(), "my-pi-skills", "extensions", "design-router", "checks");

/**
 * 已承认的分叉差异（语义：**已承认、不待消除**；不是"待还的债"）。
 * 登记会腐烂：某条两侧重新一致后会报"登记过期"，届时删除该条即可。
 */
const KNOWN_DIVERGENCE = {
  // DSH 侧先行、上游待跟进（2026-12-03 Gemini 对照审计 + 恢复轮）
  "25": "DSH 先行：hallmark gate 25 正文行宽 45–75ch（上游 tools/lib/layout.mjs 待补）",
  "55": "DSH 先行：hallmark gate 55 全大写显示字号 line-height<1.0（上游待补）",
  "DR-T1": "DSH 先行：正文字号档位 / 微字号（上游待补）",
  "EM-18": "DSH 先行：装饰性无限循环动画（上游 motion 待补）",
  "KS-15": "DSH 先行：文案 em dash（上游 kill-slop 待补）",
  "HC-10": "DSH 先行：交付机器层 tokens.css 一致性（上游 handoff 待补；分家后不追债）",
  // 上游侧先行、DSH 待移植
  "TOK-1": "上游有、本仓无的 token 域检查（design-tokens 等模块）；分家后不追债，按真机证据再决定是否搬",
  "TOK-2": "同上",
  "TOK-3": "同上",
  "TOK-4": "同上",
  "TOK-5": "同上",
  "TOK-7": "同上",
};

/** 提取 gate / 规则族标识（排除注释与类型定义） */
function extractIds(content) {
  const numeric = new Set();
  const prefixed = new Set();
  for (const line of content.split("\n")) {
    const s = line.trim();
    if (s.startsWith("//") || s.startsWith("*") || s.startsWith("/*")) continue;
    if (/^\s*(interface|type|export interface|export type)\b/.test(s)) continue;
    for (const m of s.matchAll(/["']([A-Z]{2,3}-[A-Z]?\d+[a-z]?)["']/g)) prefixed.add(m[1]);
    const m2 = s.match(/gate[\s:]*["']?(\d+)[a-z-]*["']?/i) || s.match(/["']gate\s+(\d+)["']/i);
    if (m2) numeric.add(m2[1]);
  }
  return { numeric, prefixed };
}

/** 扫一个目录里的实现文件（排除测试/运行器/桩），合并标识集合与文件清单 */
function scanDir(dir) {
  const numeric = new Set();
  const prefixed = new Set();
  const modules = [];
  for (const f of readdirSync(dir)) {
    if (!/\.(mjs|ts)$/.test(f)) continue;
    if (/\.test\.(mjs|ts)$/.test(f) || /^run-tests\./.test(f) || /^pi-harness\./.test(f) || /^render-static\./.test(f)) continue;
    const content = readFileSync(join(dir, f), "utf8");
    const ids = extractIds(content);
    for (const n of ids.numeric) numeric.add(n);
    for (const x of ids.prefixed) prefixed.add(x);
    modules.push(f.replace(/\.(mjs|ts)$/, ""));
  }
  return { numeric, prefixed, modules };
}

function checkDir(label, dir, base) {
  if (!existsSync(dir)) {
    console.log(`⚠️  ${label} 目录不存在: ${dir}`);
    return null;
  }
  const out = {};
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".ts") && !f.endsWith(".mjs")) continue;
    // 排除测试与运行器：它们扫描的 gate 号取决于测试怎么写（如 kill-slop.test 顺带断言
    // typography 的 gate 1/38），与"检查器覆盖"无关 —— 早先它会报出两条假差异。
    if (/\.test\.(ts|mjs)$/.test(f) || /^run-tests\./.test(f)) continue;
    const content = readFileSync(join(dir, f), "utf8");
    const gates = extractGates(content);
    const name = f.replace(/\.(ts|mjs)$/, "");
    if (gates.length) out[name] = gates;
  }
  return out;
}

// 上游实现目录：优先 <pi>/tools/lib（2026-11 起的布局），否则退回 checks/ 旧布局
const PI_LIB = (() => {
  const cand = join(PI_CHECKS, "..", "..", "..", "tools", "lib");
  return existsSync(cand) ? cand : PI_CHECKS;
})();
const dsh = scanDir(DSH_CHECKS);
const pi = scanDir(PI_LIB);
console.log(`上游实现目录: ${PI_LIB}`);
let fail = 0;

// ① 规则族 / 数字 gate 的集合差异
const onlyDsh = [...dsh.numeric].filter((x) => !pi.numeric.has(x)).concat([...dsh.prefixed].filter((x) => !pi.prefixed.has(x))).sort();
const onlyPi = [...pi.numeric].filter((x) => !dsh.numeric.has(x)).concat([...pi.prefixed].filter((x) => !dsh.prefixed.has(x))).sort();
const unregistered = [];
for (const id of onlyDsh) {
  if (KNOWN_DIVERGENCE[id]) console.log(`⚠️  ${id}: ${KNOWN_DIVERGENCE[id]}`);
  else unregistered.push(`DSH 独有 ${id}`);
}
for (const id of onlyPi) {
  if (KNOWN_DIVERGENCE[id]) console.log(`⚠️  ${id}: ${KNOWN_DIVERGENCE[id]}`);
  else unregistered.push(`上游独有 ${id}`);
}
const stale = Object.keys(KNOWN_DIVERGENCE).filter((id) => !onlyDsh.includes(id) && !onlyPi.includes(id));
for (const id of stale) console.log(`⚠️  登记过期：${id} 两侧已一致，请从 KNOWN_DIVERGENCE 删除`);
if (!onlyDsh.length && !onlyPi.length) console.log(`✅ 覆盖集合一致（DSH ${dsh.numeric.size}+${dsh.prefixed.size} / 上游 ${pi.numeric.size}+${pi.prefixed.size}）`);
fail += unregistered.length + stale.length;
for (const u of unregistered) console.log(`❌ 未登记覆盖差异（意外，请登记到 KNOWN_DIVERGENCE 或确认是否该同步）：${u}`);
if (stale.length) console.log(`❌ ${stale.length} 条登记过期`);

// ② 模块清单差异（上游有、DSH 没有的检查模块 → 整块未移植）
const onlyPiModules = pi.modules.filter((m) => !dsh.modules.includes(m));
const onlyDshModules = dsh.modules.filter((m) => !pi.modules.includes(m));
if (onlyPiModules.length) console.log(`⚠️  上游有、本仓无的模块（已承认差异，分家后不追债）：${onlyPiModules.join(", ")}`);
if (onlyDshModules.length) console.log(`ℹ️  DSH 有、上游无的模块（DSH 自有扩展）：${onlyDshModules.join(", ")}`);

console.log("");

// ---------- 技能树指纹对账（所有存在的副本必须相同）----------
// 平台目录约定取自上游 `docs/skill-sync-map.md`（pi 的规范路径是 ~/.pi/agent/skills，不是 ~/.pi/skills）。
const SKILL_COPIES = [
  ["DSH 仓库", join(HERE, "../../../skills/design-references")],              // plugins/design-router/scripts → 仓库根
  ["pi 仓库", join(PI_CHECKS, "../../../skills/design-references")],           // <pi>/extensions/design-router/checks → <pi>
  ["pi", join(homedir(), ".pi", "agent", "skills", "design-references")],
  ["共享层", join(homedir(), ".agents", "skills", "design-references")],
  ["workbuddy", join(homedir(), ".workbuddy", "skills", "design-references")],
  ["codex", join(homedir(), ".codex", "skills", "design-references")],
  ["claude", join(homedir(), ".claude", "skills", "design-references")],
  ["trae-ide", join(homedir(), ".trae-cn", "skills", "design-references")],
  ["trae-work", join(homedir(), ".trae", "skills", "design-references")],
];

console.log("\n技能树指纹（skills/design-references 全树，各副本必须一致）：");
const hashes = [];
const missing = [];
for (const [label, dir] of SKILL_COPIES) {
  if (!existsSync(dir)) {
    missing.push(label);
    continue;
  }
  const h = skillTreeHash(dir);
  hashes.push([label, h]);
  console.log(`  ${label.padEnd(12)} ${h}`);
}
const uniq = new Set(hashes.map(([, h]) => h));
if (hashes.length === 0) {
  fail++;
  console.log("  ❌ 一个技能副本都没找到——检查路径或参数");
} else if (uniq.size === 1) {
  console.log(`✅ ${hashes.length} 处技能副本内容一致${missing.length ? `（未安装：${missing.join(" / ")}）` : ""}。`);
} else {
  fail++;
  console.log(`❌ 技能副本内容不一致（${uniq.size} 种指纹）——资源目录必须一致：改 registry.md 后整文件复制到其余副本。`);
  const byHash = {};
  for (const [label, h] of hashes) (byHash[h] ||= []).push(label);
  for (const [h, labels] of Object.entries(byHash)) console.log(`   ${h}: ${labels.join(", ")}`);
}

// ---------- 技能根绑定（DSH 默认用户根；M4）----------
console.log("\n技能根绑定（设计 Agent 从 ~/.dsh/skills/ 解析技能）：");
const REPO_SKILLS = join(HERE, "../../../skills");
const BOUND = ["design-references", "hallmark"];
const bindProblems = [];
for (const name of BOUND) {
  const link = join(homedir(), ".dsh", "skills", name);
  const repoDir = join(REPO_SKILLS, name);
  if (!existsSync(link)) {
    bindProblems.push(`${name}: ~/.dsh/skills/${name} 不存在（安装步骤未做：ln -sfn <本仓>/skills/${name} ~/.dsh/skills/${name}）`);
    continue;
  }
  let real = "";
  try { real = realpathSync(link); } catch { real = ""; }
  if (!existsSync(join(real, "SKILL.md"))) {
    bindProblems.push(`${name}: 软链目标是 ${real || "(解析失败)"}，但里面没有 SKILL.md（仓库挪了？）`);
    continue;
  }
  const sameTree = real === repoDir || skillTreeHash(real) === skillTreeHash(repoDir);
  if (!sameTree) {
    bindProblems.push(`${name}: 指向 ${real}，与本仓 ${repoDir} 内容不同（副本漂移，需重新同步）`);
    continue;
  }
  console.log(`  ✅ ${name.padEnd(18)} → ${real === repoDir ? "本仓（软链）" : real}`);
}
if (bindProblems.length) {
  fail += bindProblems.length;
  console.log(`  ❌ 技能根绑定有问题 ${bindProblems.length} 项——症状与 M0 修复前相同（技能静默加载不到）：`);
  for (const p of bindProblems) console.log(`     · ${p}`);
}

console.log("");
if (fail) process.exit(1);
