/**
 * 护栏：主题对比度（WCAG AA ≥ 4.5:1）。
 * 覆盖：
 *  1. accentFg 在 accentBg / hover 底上的对比度；
 *  2. 选中 chip 的 accentText 叠在 accentHex@10% over cardInnerBg；
 *  3. 四套主题真实 textPrimary / textSecondary / textMuted 在 cardBg 上的对比度，
 *     以及 navActiveText / navInactiveText 在 navBg 上的对比度（自动合成 /alpha 透明度）；
 *  4. 调用点扫描：accentBg + 硬编码 text-white 与已知不达标低对比 hex。
 *
 * 颜色来源：直接从 src/index.css 的 @theme { --color-* } 解析，与实际构建产物单一真相源对齐；
 * 颜色映射缺失必须报错，禁止静默跳过。
 */
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join as j2, relative as r2 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_THEMES } from '../src/shared/theme/themeStyles.ts';

function loadCssPalette(): Record<string, string> {
  const cssPath = fileURLToPath(new URL('../src/index.css', import.meta.url));
  const css = readFileSync(cssPath, 'utf-8');
  const map: Record<string, string> = {
    white: '#ffffff',
    black: '#000000',
  };
  for (const m of css.matchAll(/--color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    map[m[1]] = m[2].toLowerCase();
  }
  if (Object.keys(map).length < 10) {
    throw new Error('对比度护栏未能从 src/index.css 解析出 @theme --color-* 调色板');
  }
  return map;
}

const PALETTE = loadCssPalette();

const parseColorClass = (cls: string): { hex: string; alpha: number } => {
  const token = cls.replace(/^(hover:|active:|focus:|focus-visible:)+/, '').split(' ')[0];
  let alpha = 1;
  const alphaBracket = token.match(/\/\[([0-9.]+)\]$/);
  const alphaPct = token.match(/\/([0-9]+)$/);
  if (alphaBracket) alpha = Number(alphaBracket[1]);
  else if (alphaPct) alpha = Number(alphaPct[1]) / 100;
  const baseToken = token.replace(/\/(\[[0-9.]+\]|[0-9]+)$/, '');

  const custom = baseToken.match(/\[#([0-9a-fA-F]{6})\]/);
  if (custom) return { hex: '#' + custom[1].toLowerCase(), alpha };
  const name = baseToken.replace(/^(bg|text|border)-/, '');
  const hit = PALETTE[name];
  if (!hit) throw new Error(`对比度护栏缺少 CSS 颜色定义: ${cls}（请在 src/index.css @theme 补充 --color-${name}）`);
  return { hex: hit, alpha };
};

const hex = (cls: string): string => parseColorClass(cls).hex;

const lum = (hexStr: string): number => {
  const n = hexStr.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (fgHex: string, bgHex: string): number => {
  const [l1, l2] = [lum(fgHex), lum(bgHex)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
};

/** 前景 hex 以 alpha 叠在底色上后的有效色 */
const over = (fgHex: string, alpha: number, bgHex: string): string => {
  const p = (h: string) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16));
  const [f, b] = [p(fgHex), p(bgHex)];
  const mix = f.map((c, i) => Math.round(c * alpha + b[i] * (1 - alpha)));
  return '#' + mix.map((c) => c.toString(16).padStart(2, '0')).join('');
};

const effectiveOver = (cls: string, bgHex: string): string => {
  const parsed = parseColorClass(cls);
  return parsed.alpha < 1 ? over(parsed.hex, parsed.alpha, bgHex) : parsed.hex;
};

const problems: string[] = [];
for (const [name, theme] of Object.entries(APP_THEMES)) {
  const bg = hex(theme.accentBg.split(' ')[0]);
  const hover = hex(theme.accentBg.split(' ')[1] ?? theme.accentBg.split(' ')[0]);
  const fg = hex(theme.accentFg);
  const c1 = contrast(fg, bg);
  const c2 = contrast(fg, hover);
  console.log(`  ${name}: accentFg/accentBg=${c1.toFixed(2)}:1  /hover=${c2.toFixed(2)}:1`);
  if (c1 < 4.5) problems.push(`${name}: accentFg 在 accentBg 上 ${c1.toFixed(2)}:1 < 4.5`);
  if (c2 < 4.5) problems.push(`${name}: accentFg 在 hover 底上 ${c2.toFixed(2)}:1 < 4.5`);

  // 选中 chip 模式：accentText 叠在 accentHex@10% over cardInnerBg
  const innerBg = hex(theme.cardInnerBg);
  const chipBg = over(theme.accentHex, 0.10, innerBg);
  const chipFg = effectiveOver(theme.accentText, chipBg);
  const c3 = contrast(chipFg, chipBg);
  console.log(`  ${name}: chip(accentText/accentHex@10% over innerBg)=${c3.toFixed(2)}:1`);
  if (c3 < 4.5) problems.push(`${name}: chip 文字(innerBg 底) ${c3.toFixed(2)}:1 < 4.5`);

  // 四套主题真实文字层级（含 /alpha 半透明色在 cardBg / navBg 上的有效合成色）
  const cardBg = hex(theme.cardBg);
  const cPri = contrast(effectiveOver(theme.textPrimary, cardBg), cardBg);
  const cSec = contrast(effectiveOver(theme.textSecondary, cardBg), cardBg);
  const cMut = contrast(effectiveOver(theme.textMuted, cardBg), cardBg);
  const navBg = hex(theme.navBg);
  const navActiveSurface = effectiveOver(theme.navActiveBg, navBg);
  const cNavAct = contrast(effectiveOver(theme.navActiveText, navActiveSurface), navActiveSurface);
  const cNavInact = contrast(effectiveOver(theme.navInactiveText, navBg), navBg);
  console.log(
    `  ${name}: text(pri=${cPri.toFixed(2)} sec=${cSec.toFixed(2)} mut=${cMut.toFixed(2)}) nav(act=${cNavAct.toFixed(2)} inact=${cNavInact.toFixed(2)})`,
  );
  if (cPri < 4.5) problems.push(`${name}: textPrimary 在 cardBg 上 ${cPri.toFixed(2)}:1 < 4.5`);
  if (cSec < 4.5) problems.push(`${name}: textSecondary 在 cardBg 上 ${cSec.toFixed(2)}:1 < 4.5`);
  if (cMut < 4.5) problems.push(`${name}: textMuted 在 cardBg 上 ${cMut.toFixed(2)}:1 < 4.5`);
  if (cNavAct < 4.5) problems.push(`${name}: navActiveText 在 navActiveBg 上 ${cNavAct.toFixed(2)}:1 < 4.5`);
  if (cNavInact < 4.5) problems.push(`${name}: navInactiveText 在 navBg 上 ${cNavInact.toFixed(2)}:1 < 4.5`);
}
// ── 调用点扫描：那个曾经的缺陷（accentBg + 硬编码白字）发生在调用处，
// 只算主题对象自身永远拦不住它 ──
{
  const SRC2 = fileURLToPath(new URL('../src', import.meta.url)).replace(/\/$/, '');
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
    const p2 = j2(d, n);
    return statSync(p2).isDirectory() ? walk(p2) : (p2.endsWith('.tsx') ? [p2] : []);
  });
  for (const f of walk(SRC2)) {
    const src = readFileSync(f, 'utf-8');
    for (const m of src.matchAll(/className=\{`([^`]+)`\}/g)) {
      const chunk = m[1];
      if (chunk.includes('accentBg') && /(?<![-:a-z])text-white(?![-a-z])/.test(chunk)) {
        problems.push(`${r2(SRC2, f)}:${src.slice(0, m.index).split('\n').length} 调用点 accentBg 与硬编码 text-white 同现（前景色必须走 accentFg）`);
      }
    }
  }
}

// 调用点扫描 #2：已知不达标的硬编码 hex 文字色（第 22 轮 #3——
// 类名清扫 text-slate-500 漏掉了等价 hex 形式）
{
  const BAD_HEX = ['text-[#475569]', 'text-[#64748b]'];
  const walk2 = (d: string): string[] => readdirSync(d).flatMap((n) => {
    const p = j2(d, n);
    return statSync(p).isDirectory() ? walk2(p) : (/\.tsx?$/.test(n) ? [p] : []);
  });
  for (const f of walk2(fileURLToPath(new URL('../src', import.meta.url)))) {
    const t = readFileSync(f, 'utf-8');
    for (const bad of BAD_HEX) {
      if (t.includes(bad)) {
        problems.push(`${f.split('/').pop()}: 硬编码 ${bad}（实测 <4.5:1，改 text-slate-400）`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error('✗ 对比度护栏：');
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log('✓ verify-contrast：5 类检查全部达标（基于 src/index.css 真实色板：accentFg/accentBg+hover、选中 chip on innerBg、四主题 text/nav 层级含透明合成、调用点 accentBg+白字扫描、禁语 hex 扫描；AA 4.5:1）');
