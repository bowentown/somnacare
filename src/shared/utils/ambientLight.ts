import type { ThemeMode } from '../theme/themeStyles';

/**
 * 主题和谐环境光系统（v1.46.1）：
 * - 按当前主题色系（极光午夜 / 暖琥珀 / 静谧深海 / 深空纯黑）与早/午/暮/夜 4 个时段
 *   计算和谐不突兀的顶部柔和天光漫射与极光带；
 * - 不再在暖琥珀等暖色主题里强叠冷粉紫；关闭 ambientLightEnabled 时整层平滑淡出至 opacity: 0。
 */
export type AmbientSkyPhase = 'morning' | 'day' | 'dusk' | 'night';

export interface AmbientSkySpec {
  id: AmbientSkyPhase;
  label: string;
  topGlow: string;
  bottomGlow: string;
  auroraGradient: string;
}

const PHASE_LABELS: Record<AmbientSkyPhase, string> = {
  morning: '晨曦',
  day: '晴昼',
  dusk: '暮光',
  night: '静夜',
};

interface PaletteStop {
  topA: string;
  topB: string;
  bottom: string;
  aurora: string;
}

const THEME_AMBIENT_PALETTES: Record<ThemeMode, Record<AmbientSkyPhase, PaletteStop>> = {
  midnight: {
    morning: {
      topA: 'rgba(251, 176, 114, 0.24)',
      topB: 'rgba(129, 140, 248, 0.11)',
      bottom: 'rgba(251, 146, 60, 0.12)',
      aurora: 'linear-gradient(100deg, transparent 10%, #fb923c 38%, #818cf8 66%, transparent 90%)',
    },
    day: {
      topA: 'rgba(99, 179, 237, 0.22)',
      topB: 'rgba(129, 140, 248, 0.11)',
      bottom: 'rgba(56, 189, 248, 0.12)',
      aurora: 'linear-gradient(100deg, transparent 10%, #38bdf8 38%, #818cf8 66%, transparent 90%)',
    },
    dusk: {
      topA: 'rgba(192, 132, 252, 0.24)',
      topB: 'rgba(129, 140, 248, 0.12)',
      bottom: 'rgba(167, 139, 250, 0.14)',
      aurora: 'linear-gradient(100deg, transparent 10%, #c084fc 36%, #818cf8 66%, transparent 90%)',
    },
    night: {
      topA: 'rgba(129, 140, 248, 0.26)',
      topB: 'rgba(45, 212, 191, 0.10)',
      bottom: 'rgba(99, 102, 241, 0.14)',
      aurora: 'linear-gradient(100deg, transparent 10%, #818cf8 38%, #2dd4bf 64%, transparent 90%)',
    },
  },
  warm_amber: {
    morning: {
      topA: 'rgba(253, 210, 128, 0.26)',
      topB: 'rgba(245, 158, 11, 0.11)',
      bottom: 'rgba(251, 191, 36, 0.14)',
      aurora: 'linear-gradient(100deg, transparent 10%, #fcd34d 38%, #f59e0b 66%, transparent 90%)',
    },
    day: {
      topA: 'rgba(251, 191, 36, 0.22)',
      topB: 'rgba(217, 119, 6, 0.10)',
      bottom: 'rgba(245, 158, 11, 0.12)',
      aurora: 'linear-gradient(100deg, transparent 10%, #fbbf24 38%, #d97706 66%, transparent 90%)',
    },
    dusk: {
      topA: 'rgba(251, 146, 60, 0.27)',
      topB: 'rgba(234, 88, 12, 0.12)',
      bottom: 'rgba(245, 158, 11, 0.15)',
      aurora: 'linear-gradient(100deg, transparent 10%, #fb923c 36%, #f59e0b 66%, transparent 90%)',
    },
    night: {
      topA: 'rgba(217, 119, 6, 0.26)',
      topB: 'rgba(180, 83, 9, 0.11)',
      bottom: 'rgba(245, 158, 11, 0.13)',
      aurora: 'linear-gradient(100deg, transparent 10%, #f59e0b 38%, #b45309 68%, transparent 90%)',
    },
  },
  serene_blue: {
    morning: {
      topA: 'rgba(125, 211, 252, 0.24)',
      topB: 'rgba(45, 212, 191, 0.10)',
      bottom: 'rgba(56, 189, 248, 0.13)',
      aurora: 'linear-gradient(100deg, transparent 10%, #7dd3fc 38%, #2dd4bf 66%, transparent 90%)',
    },
    day: {
      topA: 'rgba(56, 189, 248, 0.24)',
      topB: 'rgba(14, 165, 233, 0.10)',
      bottom: 'rgba(56, 189, 248, 0.13)',
      aurora: 'linear-gradient(100deg, transparent 10%, #38bdf8 38%, #0ea5e9 66%, transparent 90%)',
    },
    dusk: {
      topA: 'rgba(96, 165, 250, 0.24)',
      topB: 'rgba(45, 212, 191, 0.12)',
      bottom: 'rgba(56, 189, 248, 0.14)',
      aurora: 'linear-gradient(100deg, transparent 10%, #60a5fa 38%, #2dd4bf 66%, transparent 90%)',
    },
    night: {
      topA: 'rgba(56, 189, 248, 0.22)',
      topB: 'rgba(30, 64, 175, 0.14)',
      bottom: 'rgba(14, 165, 233, 0.12)',
      aurora: 'linear-gradient(100deg, transparent 10%, #38bdf8 38%, #3b82f6 66%, transparent 90%)',
    },
  },
  pure_dark: {
    morning: {
      topA: 'rgba(226, 232, 240, 0.16)',
      topB: 'rgba(148, 163, 184, 0.06)',
      bottom: 'rgba(203, 213, 225, 0.08)',
      aurora: 'linear-gradient(100deg, transparent 12%, #cbd5e1 44%, #94a3b8 68%, transparent 90%)',
    },
    day: {
      topA: 'rgba(203, 213, 225, 0.15)',
      topB: 'rgba(148, 163, 184, 0.06)',
      bottom: 'rgba(148, 163, 184, 0.08)',
      aurora: 'linear-gradient(100deg, transparent 12%, #e2e8f0 44%, #94a3b8 68%, transparent 90%)',
    },
    dusk: {
      topA: 'rgba(212, 212, 216, 0.17)',
      topB: 'rgba(161, 161, 170, 0.07)',
      bottom: 'rgba(161, 161, 170, 0.09)',
      aurora: 'linear-gradient(100deg, transparent 12%, #d4d4d8 44%, #71717a 68%, transparent 90%)',
    },
    night: {
      topA: 'rgba(161, 161, 170, 0.18)',
      topB: 'rgba(113, 113, 122, 0.07)',
      bottom: 'rgba(148, 163, 184, 0.08)',
      aurora: 'linear-gradient(100deg, transparent 12%, #a1a1aa 44%, #52525b 68%, transparent 90%)',
    },
  },
};

export function getAmbientSkyPhase(hour: number): AmbientSkyPhase {
  if (hour >= 5 && hour < 9) return 'morning';
  if (hour >= 9 && hour < 17) return 'day';
  if (hour >= 17 && hour < 21) return 'dusk';
  return 'night';
}

export function getAmbientSkySpec(hour: number, themeId: ThemeMode = 'midnight'): AmbientSkySpec {
  const phase = getAmbientSkyPhase(hour);
  const palette = (THEME_AMBIENT_PALETTES[themeId] ?? THEME_AMBIENT_PALETTES.midnight)[phase];
  return {
    id: phase,
    label: PHASE_LABELS[phase],
    topGlow: `radial-gradient(ellipse 92% 40% at 50% -8%, ${palette.topA} 0%, ${palette.topB} 46%, transparent 78%)`,
    bottomGlow: `radial-gradient(ellipse 74% 32% at 84% 102%, ${palette.bottom} 0%, transparent 72%)`,
    auroraGradient: palette.aurora,
  };
}
