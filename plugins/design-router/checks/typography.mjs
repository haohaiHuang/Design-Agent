/**
 * checks/typography.mjs — 字体纪律检查（移植自 design-router checks/typography.ts）
 *
 * 覆盖 hallmark gate 1 / 37 / 38a + design-references 环节4 字重扫描 + DR-T1（正文字号档位 / 微字号，2026-12-03）。
 * 全部为文本可判定；视觉/上下文类判定不在本模块。
 */
import { loc, grepLines, collectCssVars, resolveVar } from "./types.mjs";
// CSS 提取/解析与动效模块共用（源码在 motion.mjs，移植自上游 motion.ts）
import { extractCss, parseCss } from "./motion.mjs";

const DEFAULT_FONTS = /\b(Inter|Roboto|Open Sans|Poppins|Lato|Arial|Helvetica|Times New Roman|Space Grotesk|Manrope|Plus Jakarta Sans|Geist|Sora|DM Sans)\b/i;

export function runTypographyChecks(files) {
  const findings = [];
  const vars = collectCssVars(files);

  for (const f of files) {
    const c = f.content;

    // ---- gate 1: 默认 AI 字体 ----
    for (const ln of grepLines(c, /font-family\s*:/i)) {
      const line = c.split("\n")[ln - 1];
      const m = line.match(/font-family\s*:\s*([^;]+)/i);
      if (m && DEFAULT_FONTS.test(m[1])) {
        findings.push({
          gate: "1",
          rule: "default-font",
          severity: "warn",
          message: `默认字体被直接使用：${m[1].trim()}。换成设计令牌 var(--font-*) 或品牌字体。`,
          location: loc(f.path, ln),
        });
      }
    }

    // ---- gate 37: 字体家族数 > 3 ----
    const families = new Set();
    for (const ln of grepLines(c, /font-family\s*:/i)) {
      const line = c.split("\n")[ln - 1];
      const m = line.match(/font-family\s*:\s*([^;]+)/i);
      if (!m) continue;
      // 忽略 var() 引用（令牌）
      if (m[1].includes("var(")) continue;
      const names = m[1]
        .split(",")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter((s) => s && !s.startsWith("var("));
      for (const n of names) families.add(n);
    }
    if (families.size > 3) {
      findings.push({
        gate: "37",
        rule: "font-family-count",
        severity: "error",
        message: `${families.size} 个字体家族（2+1 规则上限 3）：${[...families].join(" / ")}。拆掉一个回 body 或 display；数字对齐用 \`font-variant-numeric: tabular-nums\`，不要为数字再上第三个等宽族。`,
        location: loc(f.path),
      });
    }

    // ---- gate 38a: 标题斜体 ----
    // 标题选择器 + font-style: italic 同规则块；或 <em>/<i> 出现在标题标签内
    const headingSelectorRe = /(^|,|\.|:)\s*[\w.-]*?(h[1-6]|title|hero|display|heading|wordmark|stat|masthead)[\w.-]*$/i;
    const blocks = c.split(/}/);
    blocks.forEach((block, bi) => {
      const sel = (block.split("{")[0] || "").trim();
      if (headingSelectorRe.test(sel) && /font-style\s*:\s*italic/i.test(block)) {
        findings.push({
          gate: "38a",
          rule: "italic-heading",
          severity: "error",
          message: `标题选择器 ${sel.trim().slice(0, 60)} 使用 font-style: italic。标题必须 roman（font-style: normal），强调用字重/强调色/下划线。`,
          location: loc(f.path, bi + 1),
        });
      }
    });
    const emInHeading = c.match(/<(h[1-6])[^>]*>[\s\S]{0,200}?<(em|i)\b/i);
    if (emInHeading) {
      findings.push({
        gate: "38a",
        rule: "italic-in-heading",
        severity: "error",
        message: `标题 <${emInHeading[1]}> 内使用了 <${emInHeading[2]}> 斜体强调词。正文斜体只允许在段落文本中。`,
        location: loc(f.path),
      });
    }

    // ---- DR 环节4: 字重扫描（700/600/450 需约束允许，默认告警） ----
    // var(--font-weight-*) 先解析一层：token 引用是约束集要求，不对令牌本身报警；
    // 解析出 700/600/450 仍报（令牌值才是真值）。
    for (const ln of grepLines(c, /font-weight\s*:\s*([^;}]+)/i)) {
      const line = c.split("\n")[ln - 1];
      const vm = line.match(/font-weight\s*:\s*([^;}]+)/i);
      if (!vm) continue;
      let value = vm[1].trim();
      if (value.includes("var(")) {
        const resolved = resolveVar(value, vars);
        if (resolved === null) continue; // 解析不出 → 跳过，不误报
        value = String(resolved).trim();
      }
      if (!/^(700|600|450)\b/.test(value)) continue;
      findings.push({
        gate: "DR-4",
        rule: "font-weight-heavy",
        severity: "info",
        message: `字重 700/600/450 出现（Kami 约束常禁加粗，除非约束集明确允许）。`,
        location: loc(f.path, ln),
      });
    }
    // ---- DR-T1: 正文字号档位 > 3（2026-12-03 新增，来源 Gemini frontend-design 对照）----
    // 设计 Agent 最稳定的 AI 结构特征之一：每段各发明 20/22/24px 中间档。
    // 正文最多 3 档；标题/显示/品牌字豁免；令牌（var()）不计数；密集数据表允许第 4 档，但要在约束集里写明。
    {
      const css = extractCss(c, f.path, f.kind);
      if (css) {
        const EXEMPT_SEL = /(^|[\s,.#:>])(h[1-6]|hero|display|title|wordmark|masthead|brand|stat|lede|lead)/i;
        const MICRO_SEL = /meta|caption|footnote|legal|note|hint|badge|tag|label|axis|legend|table|td|th|chart|tooltip|sup|sub|kbd|code|pre/i;
        const sizes = new Map();
        const microTiny = [];
        for (const r of parseCss(css).rules) {
          if (EXEMPT_SEL.test(r.selector)) continue;
          const m = r.decls.match(/(?:^|[;{\s])font-size\s*:\s*([\d.]+)(px|rem)\b/i);
          if (!m) continue;
          const px = m[2].toLowerCase() === "rem" ? Number(m[1]) * 16 : Number(m[1]);
          if (!Number.isFinite(px) || px <= 0) continue;
          const rounded = Math.round(px * 100) / 100;
          if (!sizes.has(rounded)) sizes.set(rounded, r.selector.slice(0, 36));
          if (px < 13 && !MICRO_SEL.test(r.selector)) microTiny.push(`${rounded}px@${r.selector.slice(0, 28)}`);
        }
        if (sizes.size > 3) {
          const list = [...sizes.keys()].sort((a, b) => a - b);
          findings.push({
            gate: "DR-T1",
            rule: "type-scale-steps",
            severity: "warn",
            message: `正文出现 ${sizes.size} 档字号（${list.join(" / ")}px；标题/显示/品牌字豁免，令牌不计数）。正文最多 3 档——差异交给字重、字体与颜色；密集数据表可保留第 4 档，但要在约束集里写明。`,
            location: loc(f.path),
          });
        }
        if (microTiny.length) {
          findings.push({
            gate: "DR-T1",
            rule: "micro-type",
            severity: "info",
            message: `非微文案上下文出现 <13px 字号 ${microTiny.length} 处（${microTiny.slice(0, 3).join("、")}${microTiny.length > 3 ? " …" : ""}）：首屏 <13px 读起来像注释；微文案（meta/caption/table/axis）豁免。`,
            location: loc(f.path),
          });
        }
      }
    }

  }

  return findings;
}
