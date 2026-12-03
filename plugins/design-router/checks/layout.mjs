/**
 * checks/layout.mjs — 布局/视觉纪律检查（移植自 design-router checks/layout.ts）
 *
 * 覆盖 hallmark gate 2 / 10 / 14 / 24 / 25 / 34 / 50 / 51 / 55 + design-references 环节4 圆角/渐变扫描。
 * （2026-12-03：EM-* 段已删除——动效 gate 全部由 checks/motion.mjs 承担，此前两处重复输出同一违规。）
 * 全部为文本可判定；渲染类（gate 6/35/36/44/45）不在本模块。
 */
import { loc, grepLines, pageText, collectCssVars, propValueSpan, resolveVar, isSrOnlyIdiom } from "./types.mjs";
// CSS 提取/解析与动效模块共用（源码在 motion.mjs，移植自上游 motion.ts）
import { extractCss, parseCss, kfSteps, ACCORDION_SEL } from "./motion.mjs";

const SPACING_OK = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 96, 128, 160, 192];
const RADIUS_OK = new Set([0, 2, 4, 6, 8, 12, 16, 24, 32, 999, 9999]);

export function runLayoutChecks(files) {
  const findings = [];
  const isPage = files.some((f) => f.kind === "html" || /\.html?$/.test(f.path));
  const vars = collectCssVars(files);

  for (const f of files) {
    const c = f.content;

    // ---- gate 2: 渐变（含 gradient-text）----
    for (const ln of grepLines(c, /(linear|radial|conic)-gradient|background-clip\s*:\s*text/i)) {
      const line = c.split("\n")[ln - 1];
      const isText = /background-clip\s*:\s*text/i.test(line) || /background-image[^;]*(linear|radial|conic)-gradient/i.test(line);
      findings.push({
        gate: "2",
        rule: "gradient",
        severity: isText ? "error" : "warn",
        message: isText
          ? "渐变文字（background-clip: text + gradient）。任何流派都禁止渐变文字。"
          : "检测到渐变。无流派允许渐变文字；背景渐变需有约束集背书。",
        location: loc(f.path, ln),
      });
    }

    // ---- gate 10: transition: all ----
    for (const ln of grepLines(c, /transition\s*:\s*all|transition-all/i)) {
      findings.push({
        gate: "10",
        rule: "transition-all",
        severity: "warn",
        message: "transition: all / transition-all。必须指定具体属性（如 transition: color .2s）。",
        location: loc(f.path, ln),
      });
    }

    // ---- gate 14: 动画布局属性 ----
    // 走 motion.ts 的 CSS 解析（而非裸正则），掉两个漏报：
    //   ① 只认 `transition-property:`，漏掉 `transition: width .2s` 简写
    //   ② `@keyframes ... \{([^}]*)\}` 只吃到第一帧，`to` 帧里的布局属性全漏
    // 另加 craft 段豁免：height 用于 accordion 是允许的。`(?<!border-)` 防 `border-left-color` 误报。
    {
      const css14 = extractCss(c, f.path, f.kind);
      if (css14) {
        const { rules: rs14, keyframes: kf14 } = parseCss(css14);
        const LAYOUT_PROPS = /(?<!border-)\b(width|height|top|left|margin|padding)\b/i;
        const push14 = (what        , line        ) =>
          findings.push({
            gate: "14",
            rule: "animate-layout-prop",
            severity: "warn",
            message: `${what}（width/height/top/left/margin/padding 触发 layout 与整层 repaint）。改动画 transform/opacity（clip-path 可豁免）。`,
            location: loc(f.path, line),
          });
        for (const r of rs14) {
          const decl =
            (r.decls.match(/(?:^|[;{\s])transition\s*:\s*([^;}]+)/i)?.[1] ?? "") +
            " " +
            (r.decls.match(/transition-property\s*:\s*([^;}]+)/i)?.[1] ?? "");
          const hit = decl.match(LAYOUT_PROPS);
          if (!hit) continue;
          if (hit[1].toLowerCase() === "height" && ACCORDION_SEL.test(r.selector)) continue; // height 仅 accordion
          push14(`<${r.selector}> 过渡动画布局属性 ${hit[1]}`, r.line);
        }
        for (const kf of kf14) {
          const hit = kfSteps(kf.body).map((s) => s.decls).join(" ").match(LAYOUT_PROPS);
          if (!hit) continue;
          if (hit[1].toLowerCase() === "height" && ACCORDION_SEL.test(kf.name)) continue;
          push14(`动画 <${kf.name}> 帧内动画布局属性 ${hit[1]}`, kf.line);
        }
      }
    }

    // ---- gate 24: 非 4pt 间距 ----
    // 只判定 padding / gap / margin **自身的值片段**（原先按整行抓所有 Npx，会把同一行
    // border:1px 的 1px 算成间距违规）；sr-only 惯用法（width/height:1px + 隐藏）整行豁免。
    for (const prop of ["padding", "gap", "margin"]) {
      for (const ln of grepLines(c, new RegExp(`(?:^|[;{\\s])${prop}\\s*:`, "i"))) {
        const line = c.split("\n")[ln - 1];
        if (isSrOnlyIdiom(line)) continue;
        const span = propValueSpan(line, prop);
        if (!span) continue;
        const vals = span.match(/(\d{1,3})px/g);
        if (!vals) continue;
        const bad = vals.filter((v) => {
          const n = parseInt(v);
          return n !== 0 && !SPACING_OK.includes(n);
        });
        if (bad.length) {
          findings.push({
            gate: "24",
            rule: "off-scale-spacing",
            severity: "warn",
            message: `间距值不在 4pt 刻度上：${bad.join(", ")}（--space-* 令牌或多 4 倍数）。`,
            location: loc(f.path, ln),
          });
        }
      }
    }

    // ---- gate 34: 缺 overflow-x: clip（页面级，html/body；含外链样式表）----
    if (f.kind === "html" && !/overflow-x\s*:\s*clip/i.test(pageText(f))) {
      findings.push({
        gate: "34",
        rule: "missing-overflow-x-clip",
        severity: "error",
        message: "页面未见 overflow-x: clip（html 和 body 都要，用 clip 不用 hidden）。320-1920px 无水平滚动是硬要求。",
        location: loc(f.path),
      });
    }

    // ---- gate 50: grid 1fr 无 minmax 且含图片 ----
    if (f.kind !== "html" && /<img|<picture/i.test(c)) {
      for (const ln of grepLines(c, /grid-template-columns\s*:[^;]*\b1fr\b/i)) {
        const line = c.split("\n")[ln - 1];
        if (!/minmax\(0\s*,\s*1fr\)/.test(line)) {
          findings.push({
            gate: "50",
            rule: "grid-track-plain-1fr",
            severity: "warn",
            message: "含图片的 grid 轨道用了裸 1fr（应 minmax(0, 1fr)），手机上会被图片固有宽度撑破。",
            location: loc(f.path, ln),
          });
        }
      }
    }

    // ---- gate 51: display 标题缺 overflow-wrap（页面级，含外链样式表）----
    const pageC = f.kind === "html" ? pageText(f) : c;
    const hasDisplayHead = /(h1|hero|display|title)[\w-]*\s*[,{]/i.test(pageC);
    if (hasDisplayHead && !/overflow-wrap\s*:\s*anywhere/.test(pageC)) {
      findings.push({
        gate: "51",
        rule: "missing-overflow-wrap",
        severity: "warn",
        message: "存在 display 级标题但未见 overflow-wrap: anywhere（长词/连字符会溢出视口）。",
        location: loc(f.path),
      });
    }

    // ---- DR 环节4: 圆角档位扫描 ----
    for (const ln of grepLines(c, /border-radius\s*:\s*([^;]+)/i)) {
      const line = c.split("\n")[ln - 1];
      const m = line.match(/border-radius\s*:\s*([^;]+)/i);
      if (!m) continue;
      const vals = m[1].split(/\s+/).map((v) => v.trim());
      const bad = vals.filter((v) => {
        if (v.endsWith("%")) return false;
        // 解析一层 var(--x)：token 引用是约束集要求，不能反过来判它档位异常；
        // 解析不出（链式 var/无 fallback）则跳过，不误报。
        const resolved = v.includes("var(") ? resolveVar(v, vars) : v;
        if (resolved === null) return false;
        const n = parseFloat(resolved);
        if (Number.isNaN(n)) return false;
        return !RADIUS_OK.has(n);
      });
      if (bad.length) {
        findings.push({
          gate: "DR-4",
          rule: "radius-off-scale",
          severity: "info",
          message: `border-radius 档位异常：${bad.join(", ")}（常见档位 0/2/4/8/12/16/24/999）。`,
          location: loc(f.path, ln),
        });
      }
    }

    // ---- DR-5: 注释定界符自毁 / 未定义的 CSS 变量（渲染核对才能发现的静态盲区）----
    // 实测教训：注释里再写一个 `/*` 会让第一个 `*/` 提前闭合，把后面的 `:root` 一起吞掉，
    // 全页令牌失效（标题回退 Times、按钮透明），而所有文本类检查都看不出来。
    if (f.kind === "html" || f.kind === "css") {
      const raw = f.raw ?? c;
      const opens = (raw.match(/\/\*/g) || []).length;
      const closes = (raw.match(/\*\//g) || []).length;
      if (opens > closes) {
        findings.push({
          gate: "DR-5",
          rule: "comment-unterminated",
          severity: "error",
          message: `CSS 注释定界符未闭合（/* ${opens} 个 vs */ ${closes} 个）：注释会一直吃到文件尾，其后的 :root 与规则全部失效——渲染核对才能发现，静态扫描看不见。`,
          location: loc(f.path),
        });
      }
    }
    for (const ln of grepLines(c, /var\(\s*--[a-z0-9-]+/i)) {
      const line = c.split("\n")[ln - 1];
      for (const m of line.matchAll(/var\(\s*--([a-z0-9-]+)\s*(,)?/gi)) {
        const name = m[1].toLowerCase();
        if (vars.has(name) || m[2]) continue; // 已定义或有 fallback → 合法
        findings.push({
          gate: "DR-5",
          rule: "undefined-css-var",
          severity: "warn",
          message: `引用了未定义的 CSS 变量 --${name}（且无 fallback）：该条声明会整条失效，渲染结果与代码意图不一致。`,
          location: loc(f.path, ln),
        });
      }
    }


    // ---- gate 25: 正文容器行宽超出 45–75ch 可读区间（只认显式 ch，避免误报）----
    // 2026-12-03 新增（hallmark gate 25 此前既不在机器集、也不在视觉自查清单）。
    {
      const css25 = extractCss(c, f.path, f.kind);
      if (css25) {
        for (const r of parseCss(css25).rules) {
          const m = r.decls.match(/(?:^|[;{\s])max-width\s*:\s*(\d{1,3})ch\b/i);
          if (!m) continue;
          const n = Number(m[1]);
          if (n >= 45 && n <= 75) continue;
          findings.push({
            gate: "25",
            rule: "prose-measure",
            severity: "warn",
            message: `<${r.selector.slice(0, 40)}> 正文行宽 ${n}ch（可读区间 45–75ch）：低于 45ch 读起来顿挫，高于 75ch 眼睛丢行。`,
            location: loc(f.path, r.line),
          });
        }
      }
    }

    // ---- gate 55: 全大写标题 + line-height < 1.0（换行会撞字帽）----
    {
      const css55 = extractCss(c, f.path, f.kind);
      if (css55) {
        const DISPLAY_SEL = /(^|[\s,.#:>])(h1|h2|h3|hero|display|title|wordmark|masthead|stat)/i;
        for (const r of parseCss(css55).rules) {
          if (!DISPLAY_SEL.test(r.selector)) continue;
          if (!/(?:^|[;{\s])text-transform\s*:\s*uppercase/i.test(r.decls)) continue;
          const lh = r.decls.match(/(?:^|[;{\s])line-height\s*:\s*(\d*\.?\d+)/i);
          if (!lh) continue;
          const v = Number(lh[1]);
          if (!(v > 0 && v < 1)) continue;
          findings.push({
            gate: "55",
            rule: "allcaps-tight-leading",
            severity: "warn",
            message: `<${r.selector.slice(0, 40)}> 全大写显示字号配 line-height ${lh[1]}（< 1.0）：换行时字帽会相撞。至少 1.0–1.05，或改用小号大写字母。`,
            location: loc(f.path, r.line),
          });
        }
      }
    }

  }

  return findings;
}
