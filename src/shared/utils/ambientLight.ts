/**
 * 建筑天光环境光系统（v1.46.0）：
 * 彻底修复旧版 0.035 soft-light 在暗色底上像素只偏 1/255 导致肉眼完全无感的缺陷。
 * 随早/午/暮/夜 4 个时段生成清晰可辨、柔和不刺眼的双光源径向建筑天光幕 + 顶栏极光带；
 * 关闭 ambientLightEnabled 时整层平滑淡出至 opacity: 0，开关前后对比一眼立判。
 */
export type AmbientSkyPhase = 'morning' | 'day' | 'dusk' | 'night';

export interface AmbientSkySpec {
  id: AmbientSkyPhase;
  label: string;
  hoursLabel: string;
  topGlow: string;
  bottomGlow: string;
  auroraGradient: string;
  swatchHex: string;
  accentHint: string;
}

export const AMBIENT_SKIES: Record<AmbientSkyPhase, AmbientSkySpec> = {
  morning: {
    id: 'morning',
    label: '晨曦金橘',
    hoursLabel: '05:00–09:00',
    topGlow: 'radial-gradient(ellipse 88% 42% at 50% -6%, rgba(255, 166, 94, 0.30) 0%, rgba(251, 146, 60, 0.11) 46%, transparent 78%)',
    bottomGlow: 'radial-gradient(ellipse 75% 36% at 86% 102%, rgba(253, 186, 116, 0.18) 0%, transparent 72%)',
    auroraGradient: 'linear-gradient(100deg, transparent 8%, #fb923c 36%, #f472b6 58%, transparent 88%)',
    swatchHex: '#fb923c',
    accentHint: '柔和日出琥珀暖光漫过建筑顶沿',
  },
  day: {
    id: 'day',
    label: '晴空青蓝',
    hoursLabel: '09:00–17:00',
    topGlow: 'radial-gradient(ellipse 88% 42% at 50% -6%, rgba(56, 189, 248, 0.26) 0%, rgba(45, 212, 191, 0.11) 48%, transparent 78%)',
    bottomGlow: 'radial-gradient(ellipse 75% 36% at 18% 102%, rgba(56, 189, 248, 0.16) 0%, transparent 72%)',
    auroraGradient: 'linear-gradient(100deg, transparent 8%, #38bdf8 38%, #2dd4bf 62%, transparent 88%)',
    swatchHex: '#38bdf8',
    accentHint: '清澈晴空天青与纪念碑谷水池反光',
  },
  dusk: {
    id: 'dusk',
    label: '暮色玫瑰',
    hoursLabel: '17:00–21:00',
    topGlow: 'radial-gradient(ellipse 88% 44% at 50% -6%, rgba(244, 114, 182, 0.28) 0%, rgba(251, 146, 60, 0.13) 48%, transparent 80%)',
    bottomGlow: 'radial-gradient(ellipse 75% 38% at 84% 102%, rgba(167, 139, 250, 0.20) 0%, transparent 74%)',
    auroraGradient: 'linear-gradient(100deg, transparent 8%, #f472b6 34%, #fb923c 56%, #818cf8 74%, transparent 92%)',
    swatchHex: '#f472b6',
    accentHint: '暮色陶土玫瑰与晚霞紫罗兰渐变',
  },
  night: {
    id: 'night',
    label: '深夜极光',
    hoursLabel: '21:00–05:00',
    topGlow: 'radial-gradient(ellipse 90% 44% at 50% -6%, rgba(129, 140, 248, 0.30) 0%, rgba(139, 92, 246, 0.13) 48%, transparent 80%)',
    bottomGlow: 'radial-gradient(ellipse 75% 36% at 20% 102%, rgba(56, 189, 248, 0.17) 0%, transparent 72%)',
    auroraGradient: 'linear-gradient(100deg, transparent 8%, #818cf8 36%, #2dd4bf 60%, #a78bfa 76%, transparent 92%)',
    swatchHex: '#818cf8',
    accentHint: '深海静谧靛紫极光伴随月石微光',
  },
};

export function getAmbientSkyPhase(hour: number): AmbientSkyPhase {
  if (hour >= 5 && hour < 9) return 'morning';
  if (hour >= 9 && hour < 17) return 'day';
  if (hour >= 17 && hour < 21) return 'dusk';
  return 'night';
}

export function getAmbientSkySpec(hour: number): AmbientSkySpec {
  return AMBIENT_SKIES[getAmbientSkyPhase(hour)];
}
