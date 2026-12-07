import React, { useEffect, useRef, useState } from 'react';
import { ThemeConfig } from '../theme/themeStyles';
import { MOTION } from '../utils/motionTokens';

const KEY = 'somnacare_splash_shown';

/** 四主题月色：受光渐变亮色 / 暗部深色 / 极光双色 */
export const MOON_THEMES: Record<string, { lit: string; deep: string; aur1: string; aur2: string }> = {
  midnight: { lit: '#a8e6ff', deep: '#2563eb', aur1: '#2d529e', aur2: '#9db4ff' },
  pure_dark: { lit: '#f1f5f9', deep: '#475569', aur1: '#1e293b', aur2: '#94a3b8' },
  warm_amber: { lit: '#fff7e0', deep: '#f59e0b', aur1: '#92400e', aur2: '#fcd34d' },
  serene_blue: { lit: '#ccfbf1', deep: '#0891b2', aur1: '#155e75', aur2: '#67e8f9' },
};

/** 文字从左到右映现：上浮 + 裁剪双动画（transform 定位会被 splash-rise 覆盖，一律用 left 定位） */
const RISE_LTR: React.CSSProperties = {
  animation: 'splash-rise 500ms ease-out both, splash-ltr 900ms ease-out 180ms both',
};

export interface SplashSceneProps {
  theme: ThemeConfig;
  /** bedtime：标语区替换为就寝提醒文案 + 好的/无视按钮（文字布局在月亮环右下侧） */
  variant?: 'splash' | 'bedtime';
  /** bedtime 专用：主文案（如"夜深喽，该睡了"/"晚安💤"/"随便你🙄"） */
  message?: string;
  /** bedtime 专用：副文案（可省） */
  subMessage?: string;
  /** bedtime 专用：显示操作按钮 */
  showActions?: boolean;
  onGood?: () => void;
  onIgnore?: () => void;
}

/**
 * 品牌动画场景（开屏与到点提醒共用同一实现）：
 * 1. 一滴水落入湖面，涟漪扩散；
 * 2. 镜头拉远，月亮顺时针渲染成形（主题色渐变）；
 * 3. 极光条带浮现于月亮后方，水面倒影波纹与文字随之出现。
 * 开屏：文字为宣传词"懂睡眠，更懂你"，3.5s 自动淡出；
 * 到点提醒：文字为"夜深喽，该睡了"（从左到右映现，位于月亮右下侧），
 *           无宣传词；"好的/无视"按钮 + 晚安💤 / 随便你🙄 回应。
 */
export const SplashScene: React.FC<SplashSceneProps> = ({
  theme,
  variant = 'splash',
  message,
  subMessage,
  showActions = false,
  onGood,
  onIgnore,
}) => {
  const mc = MOON_THEMES[theme.id] ?? MOON_THEMES.midnight;
  const CIRC = 2 * Math.PI * 62;
  const isBedtime = variant === 'bedtime';

  return (
    <div
      className="absolute inset-0 overflow-hidden"
      style={{ background: 'linear-gradient(180deg, #060b1a 0%, #03060f 100%)' }}
    >
      {/* 第三步：极光条带（月亮后方浮现）。全屏 14px 模糊很贵：提为合成层后
          模糊纹理只光栅化一次，800ms 淡入走 GPU（第 72 轮流畅度） */}
      <div
        className="absolute inset-0"
        style={{
          opacity: 0,
          willChange: 'opacity',
          transform: 'translateZ(0)',
          animation: 'splash-aurora-in 800ms ease-out 1500ms both',
          background: `repeating-linear-gradient(97deg, transparent 0 14px, ${mc.aur2}22 14px 22px, transparent 22px 40px), linear-gradient(180deg, transparent 8%, ${mc.aur1}30 45%, transparent 85%)`,
          filter: 'blur(14px)',
        }}
      />

      {/* 第一步：水滴落入湖面 */}
      <div
        className="absolute left-1/2 top-[38%] rounded-full"
        style={{
          width: 13,
          height: 13,
          marginLeft: -6.5,
          marginTop: -6.5,
          background: mc.lit,
          boxShadow: `0 0 16px ${mc.lit}`,
          animation: 'splash-drop 620ms cubic-bezier(0.55,0,1,0.45) both',
        }}
      />
      {/* 涟漪 */}
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="absolute left-1/2 top-[38%] rounded-full"
          style={{
            width: 150,
            height: 150,
            marginLeft: -75,
            marginTop: -75,
            border: `1.5px solid ${mc.lit}`,
            willChange: 'transform, opacity',
            animation: `splash-ripple 950ms ease-out ${430 + i * 170}ms both`,
          }}
        />
      ))}

      {/* 第二步：月亮顺时针渲染 + 镜头拉远（scale 动画提为合成层） */}
      <div
        className="absolute left-1/2 top-[38%]"
        style={{
          transform: 'translate(-50%,-50%)',
          willChange: 'transform',
          animation: 'splash-zoom 1500ms ease-out 500ms both',
        }}
      >
        <svg width="230" height="230" viewBox="0 0 200 200">
          <defs>
            <linearGradient id="splashMoonGrad" x1="0" y1="1" x2="0.55" y2="0">
              <stop offset="0%" stopColor={mc.lit} />
              <stop offset="100%" stopColor={mc.deep} />
            </linearGradient>
            <mask id="splashBiteMask">
              <rect width="200" height="200" fill="white" />
              <circle cx="139" cy="76" r="56" fill="black" />
            </mask>
          </defs>
          {/* 顺时针描边 */}
          <circle
            cx="100"
            cy="100"
            r="62"
            fill="none"
            stroke={mc.lit}
            strokeWidth="2.5"
            strokeDasharray={CIRC}
            strokeDashoffset={CIRC}
            transform="rotate(-90 100 100)"
            opacity="0.85"
            style={{ animation: 'splash-draw 850ms ease-in-out 600ms both' }}
          />
          {/* 渐变填充（描边完成后浮现） */}
          <g mask="url(#splashBiteMask)">
            <circle
              cx="100"
              cy="100"
              r="62"
              fill="url(#splashMoonGrad)"
              opacity="0"
              style={{ animation: 'splash-fill 480ms ease-out 1300ms both' }}
            />
          </g>
        </svg>
      </div>

      {/* 第三步：月亮下方的水面倒影波纹 */}
      <div
        className="absolute"
        style={{
          left: 'calc(50% - 115px)',
          top: 'calc(38% + 118px)',
          opacity: 0,
          animation: 'splash-rise 650ms ease-out 1950ms both',
        }}
      >
        <svg width="230" height="44" viewBox="0 0 230 44">
          {(
            [
              [6, 105, 0.6],
              [14, 84, 0.52],
              [22, 96, 0.45],
              [30, 66, 0.38],
              [38, 78, 0.3],
              [45, 46, 0.22],
            ] as Array<[number, number, number]>
          ).map(([y, rx, o], i) => (
            <ellipse key={i} cx="115" cy={y} rx={rx / 2} ry="2" fill={mc.lit} opacity={o} />
          ))}
        </svg>
      </div>

      {/* 到点提醒操作按钮：屏幕下方居中（不贴最底）。入场动画（2.3s 延迟）
          完成前 pointerEvents 关闭——透明不挡命中测试，不关的话手指落在
          底栏区域会凭空触发「好的」直接开始监测（第 73 轮审计） */}
      {isBedtime && showActions && (
        <BedtimeActions
          mcLit={mc.lit}
          onGood={onGood}
          onIgnore={onIgnore}
        />
      )}

      {/* 文字区：开屏=宣传词居中；到点提醒=水波下方居中（主文案从左到右映现） */}
      {isBedtime ? (
        <div
          className="absolute left-0 right-0 flex flex-col items-center gap-4"
          style={{
            top: 'calc(38% + 178px)',
            opacity: 0,
            animation: 'splash-rise 520ms ease-out 2050ms both',
          }}
        >
          <h2
            className="text-2xl font-black text-white tracking-wide whitespace-nowrap"
            style={RISE_LTR}
          >
            {message}
          </h2>
          {subMessage && (
            <p
              className="text-[11px] text-slate-400 tracking-wider"
              style={{ ...RISE_LTR, animationDelay: '240ms' }}
            >
              {subMessage}
            </p>
          )}
        </div>
      ) : (
        <div
          className="absolute left-0 right-0 flex flex-col items-center"
          style={{
            // 与倒影波纹留出呼吸空间（第 83 轮视觉巡检：此前只隔 6px，
            // 文字像粘在波纹上；小屏上涟漪还会出界被裁成两道竖弧）
            top: 'calc(38% + 184px)',
            opacity: 0,
            animation: 'splash-rise 560ms ease-out 760ms both',
          }}
        >
          {/* 文字涟漪（第 82 轮恢复，第 83 轮修正）：椭圆圈以文字落脚点
              为中心荡开，宽度受视口约束（min(76vw, 290px)）——固定 250px
              在 360px 小屏会左右出界，被裁成两道贴边竖弧，毫无涟漪感。
              只动 transform/opacity，合成器友好 */}
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="absolute left-1/2 rounded-[50%] pointer-events-none"
              style={{
                width: 'min(76vw, 290px)',
                height: 64,
                marginLeft: 'calc(min(76vw, 290px) / -2)',
                marginTop: 18,            // 椭圆中心压在文字基线下方 → 涟漪从落脚点荡开
                border: `1px solid ${mc.lit}`,
                willChange: 'transform, opacity',
                animation: `splash-slogan-ripple 1300ms ease-out ${880 + i * 180}ms both`,
              }}
            />
          ))}
          {/* 大字 + 逐字浮现：纯白 + 主题色光晕（第 84 轮真机返工：
              background-clip:text 渐变字与 filter 合成在部分旧 WebView 内核
              上会把文字渲染丢掉——真机"文字不显现"的根因。纯色 + text-shadow
              是所有内核都稳妥的画法） */}
          <h1
            className="relative text-[22px] font-black whitespace-nowrap"
            style={{
              letterSpacing: '0.38em',
              color: '#ffffff',
              textShadow: `0 0 16px ${mc.lit}99, 0 2px 12px rgba(0,0,0,0.45)`,
            }}
          >
            {'懂睡眠，更懂你'.split('').map((ch, i) => (
              <span
                key={i}
                className="inline-block"
                style={{ animation: `splash-rise 560ms ease-out ${860 + i * 90}ms both` }}
              >
                {ch}
              </span>
            ))}
          </h1>
        </div>
      )}
    </div>
  );
};

/** 到点提醒按钮组：入场动画结束才开启命中（onAnimationEnd 精确解锁，无定时器竞态） */
const BedtimeActions: React.FC<{
  mcLit: string;
  onGood?: () => void;
  onIgnore?: () => void;
}> = ({ mcLit, onGood, onIgnore }) => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // 兜底解锁：防止极端无动画环境（animation 被完全禁用）下 onAnimationEnd 不触发导致按钮永久不可点
    const timer = window.setTimeout(() => setReady(true), 2900);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div
      className="absolute left-0 right-0 flex items-center justify-center gap-3.5"
      style={{
        bottom: '9%',
        opacity: 0,
        pointerEvents: ready ? 'auto' : 'none',
        animation: 'splash-rise 520ms ease-out 2300ms both',
      }}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && e.animationName === 'splash-rise') setReady(true);
      }}
    >
      <button
        type="button"
        onClick={onGood}
        className="px-10 py-3 rounded-2xl text-slate-950 text-sm font-black cursor-pointer active:scale-95 transition-transform shadow-lg"
        style={{ background: `linear-gradient(90deg, ${mcLit}, #3b82f6)` }}
      >
        好的
      </button>
      <button
        type="button"
        onClick={onIgnore}
        className="px-10 py-3 rounded-2xl border border-white/15 text-slate-300 text-sm font-bold cursor-pointer active:scale-95 transition-transform hover:border-white/30"
      >
        无视
      </button>
    </div>
  );
};

/**
 * 品牌开屏（冷启动一次，sessionStorage 门控）：
 * 包装 SplashScene(splash)，1.9s 后淡出卸载；点按可跳过。
 */
export const LaunchSplash: React.FC<{ theme: ThemeConfig; ready?: boolean }> = ({ theme, ready = false }) => {
  const [visible, setVisible] = useState(() => {
    try {
      return sessionStorage.getItem(KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [fading, setFading] = useState(false);

  const dismiss = () => {
    try {
      sessionStorage.setItem(KEY, '1');
    } catch {
      // ignore
    }
    setVisible(false);
  };

  const readyRef = useRef(ready);
  readyRef.current = ready;
  useEffect(() => {
    if (!visible) return;
    // 就绪即撤（第 86 轮；第 99 轮放宽）：最短仪式 2600ms——场景元素里
    // 倒影波纹 1950+650ms 才演完、宣传语逐字 860+5×90+560ms 才出齐，
    // 此前的 1200ms 会在文字出场【途中】就开始淡出（用户实测"字都
    // 看不清"的根因）。就绪信号迟迟不来则 3300ms 硬上限兜底（慢设备/
    // 异常时绝不永久卡屏，且 3300+640ms 淡出 < e2e 统一等待的 4200ms）。
    // 点按任意处可跳过不变。
    let armed = false;
    let raf = 0;
    let t2 = 0;
    const start = performance.now();
    const arm = () => {
      if (armed) return;
      armed = true;
      setFading(true);
      t2 = window.setTimeout(dismiss, MOTION.splashFadeMs);
    };
    const tick = () => {
      const elapsed = performance.now() - start;
      if (elapsed >= MOTION.splashMinMs && (readyRef.current || elapsed >= MOTION.splashMaxMs)) {
        arm();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // rAF 停摆兜底（第 88 轮）：后台/降级内核下 rAF 可能不跑——帧驱动后
    // 曾出现开屏 7s 不撤。定时器与 rAF 双路径取先到者
    const fallbackTimer = window.setTimeout(arm, MOTION.splashMaxMs);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t2);
      clearTimeout(fallbackTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!visible) return null;   // 装饰性开屏：不声明为对话框（内部无可聚焦元素，aria-modal 曾把读屏用户锁在画面外）

  return (
    <div
      role="presentation"
      onPointerDown={dismiss}
      className={`fixed inset-0 z-[200] overflow-hidden transition-opacity ${fading ? 'opacity-0' : 'opacity-100'}`}
      style={{ transitionDuration: '640ms', transitionTimingFunction: 'cubic-bezier(0.33, 0, 0.2, 1)' }}
    >
      <SplashScene theme={theme} variant="splash" />
    </div>
  );
};

export default LaunchSplash;
