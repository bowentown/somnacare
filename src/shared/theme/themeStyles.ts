export type ThemeMode = 'midnight' | 'pure_dark' | 'warm_amber' | 'serene_blue';

export interface ThemeConfig {
  id: ThemeMode;
  name: string;
  tag: string;
  desc: string;
  // App container
  pageBg: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  // Card styling
  cardBg: string;
  cardBorder: string;
  cardInnerBg: string;
  cardInnerBorder: string;
  /** 悬浮 Dock / 底部抽屉顶层表面 */
  surfaceElevated: string;
  /** 分组列表内部发丝分割线（divide-y 配套） */
  hairlineDivide: string;
  /** 文本选中高亮（Tailwind selection: 类） */
  selectionBg: string;
  /** 强调色边框类（border- 前缀完整类） */
  accentBorder: string;
  // Highlights & accents
  accentColor: string;
  accentBg: string;
  /** accentBg 上的前景色：深底配浅字、浅底配深字。调用处禁止硬编码 text-white */
  accentFg: string;
  accentText: string;
  accentRing: string;
  /** 原始十六进制强调色：供 SVG 描边、图表与氛围光等内联样式使用 */
  accentHex: string;
  /** 键盘焦点样式（完整字面量）：拼接的 focus:${accentBorder} 不会被 Tailwind 生成 */
  focusRing: string;
  // Nav bar
  navBg: string;
  navBorder: string;
  navActiveBg: string;
  navActiveText: string;
  navInactiveText: string;
  // Preview
  dot: string;
}

export const APP_THEMES: Record<ThemeMode, ThemeConfig> = {
  midnight: {
    id: 'midnight',
    name: '极光午夜',
    tag: '深邃经典',
    desc: '黑曜群青底 · 镜面微光阶梯 · 靛蓝高亮',
    pageBg: 'bg-[#06080f]',
    textPrimary: 'text-white',
    textSecondary: 'text-slate-200',
    textMuted: 'text-slate-400',
    cardBg: 'bg-[#0e121d]',
    cardBorder: 'border-white/[0.045]',
    cardInnerBg: 'bg-[#090c14]',
    cardInnerBorder: 'border-white/[0.035]',
    surfaceElevated: 'bg-[#141927]',
    hairlineDivide: 'divide-white/[0.045]',
    accentColor: 'indigo-500',
    accentBg: 'bg-indigo-600 hover:bg-indigo-700',
    accentFg: 'text-white',
    accentText: 'text-indigo-400',
    accentRing: 'ring-indigo-400',
    accentHex: '#818cf8',
    focusRing: 'focus-visible:ring-2 focus-visible:ring-indigo-400',
    selectionBg: 'selection:bg-indigo-500/30',
    accentBorder: 'border-indigo-400',
    navBg: 'bg-[#0e1320]',
    navBorder: 'border-white/[0.065]',
    navActiveBg: 'bg-white/[0.08]',
    navActiveText: 'text-indigo-300',
    navInactiveText: 'text-slate-400',
    dot: 'bg-indigo-400',
  },
  pure_dark: {
    id: 'pure_dark',
    name: '深空纯黑 (OLED)',
    tag: '极致对比与省电',
    desc: '100%纯黑底 · 石墨黑阶梯 · 锐利银白',
    pageBg: 'bg-[#000000]',
    textPrimary: 'text-white',
    textSecondary: 'text-zinc-200',
    textMuted: 'text-zinc-400',
    cardBg: 'bg-[#0d0d10]',
    cardBorder: 'border-white/[0.055]',
    cardInnerBg: 'bg-[#070709]',
    cardInnerBorder: 'border-white/[0.04]',
    surfaceElevated: 'bg-[#141418]',
    hairlineDivide: 'divide-white/[0.05]',
    accentColor: 'indigo-500',
    accentBg: 'bg-zinc-800 hover:bg-zinc-700',
    accentFg: 'text-white',
    accentText: 'text-zinc-200',
    accentRing: 'ring-zinc-500',
    accentHex: '#e4e4e7',
    focusRing: 'focus-visible:ring-2 focus-visible:ring-zinc-500',
    selectionBg: 'selection:bg-zinc-500/30',
    accentBorder: 'border-zinc-500',
    navBg: 'bg-[#101013]',
    navBorder: 'border-white/[0.075]',
    navActiveBg: 'bg-white/[0.09]',
    navActiveText: 'text-white',
    navInactiveText: 'text-zinc-400',
    dot: 'bg-zinc-200',
  },
  warm_amber: {
    id: 'warm_amber',
    name: '琥珀暖夜 (助眠)',
    tag: '褪黑素保护',
    desc: '黑曜浓茶底 · 暖岩阶梯 · 柔金色高光',
    pageBg: 'bg-[#0c0907]',
    textPrimary: 'text-amber-50',
    textSecondary: 'text-amber-200',
    textMuted: 'text-amber-200/65',
    cardBg: 'bg-[#16110d]',
    cardBorder: 'border-amber-200/[0.05]',
    cardInnerBg: 'bg-[#100c09]',
    cardInnerBorder: 'border-amber-200/[0.04]',
    surfaceElevated: 'bg-[#1e1711]',
    hairlineDivide: 'divide-amber-200/[0.05]',
    accentColor: 'amber-500',
    accentBg: 'bg-amber-600 hover:bg-amber-500',
    accentFg: 'text-slate-950',
    accentText: 'text-amber-300',
    accentRing: 'ring-amber-400',
    accentHex: '#f5c26b',
    focusRing: 'focus-visible:ring-2 focus-visible:ring-amber-400',
    selectionBg: 'selection:bg-amber-500/30',
    accentBorder: 'border-amber-400',
    navBg: 'bg-[#17110d]',
    navBorder: 'border-amber-200/[0.07]',
    navActiveBg: 'bg-amber-200/[0.08]',
    navActiveText: 'text-amber-300',
    navInactiveText: 'text-amber-200/55',
    dot: 'bg-amber-400',
  },
  serene_blue: {
    id: 'serene_blue',
    name: '静谧深海 (舒缓)',
    tag: '平静安神',
    desc: '深海墨蓝底 · 冰川阶梯 · 静谧青光',
    pageBg: 'bg-[#040a11]',
    textPrimary: 'text-cyan-50',
    textSecondary: 'text-cyan-200',
    textMuted: 'text-cyan-200/65',
    cardBg: 'bg-[#0b1520]',
    cardBorder: 'border-cyan-200/[0.05]',
    cardInnerBg: 'bg-[#071019]',
    cardInnerBorder: 'border-cyan-200/[0.04]',
    surfaceElevated: 'bg-[#101e2d]',
    hairlineDivide: 'divide-cyan-200/[0.05]',
    accentColor: 'cyan-400',
    accentBg: 'bg-cyan-600 hover:bg-cyan-500',
    accentFg: 'text-slate-950',
    accentText: 'text-cyan-300',
    accentRing: 'ring-cyan-400',
    accentHex: '#67e8f9',
    focusRing: 'focus-visible:ring-2 focus-visible:ring-cyan-400',
    selectionBg: 'selection:bg-cyan-500/30',
    accentBorder: 'border-cyan-400',
    navBg: 'bg-[#0b1622]',
    navBorder: 'border-cyan-200/[0.07]',
    navActiveBg: 'bg-cyan-200/[0.08]',
    navActiveText: 'text-cyan-300',
    navInactiveText: 'text-cyan-200/55',
    dot: 'bg-cyan-400',
  },
};
