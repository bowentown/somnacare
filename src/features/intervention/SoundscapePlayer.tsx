import React, { useState, useEffect } from 'react';
import { Volume2, Play, Pause, Timer, Music2, Wind } from 'lucide-react';
import { sleepAudio } from './utils/audioSynth';
import { onAudioFocusClaimed } from '../../shared/utils/audioFocusBus';
import { SoundscapeTrack } from '../../shared/types/sleep';
import { ThemeConfig } from '../../shared/theme/themeStyles';
import { BreathingExercise } from './BreathingExercise';
import { BottomSheet } from '../../shared/ui';

const TRACKS: SoundscapeTrack[] = [
  {
    id: 'rain',
    name: '窗畔细雨',
    category: 'nature',
    description: '柔和雨滴敲打玻璃与屋檐，天然声学掩蔽',
    soundType: 'rain',
    accentColor: 'from-blue-900/50 to-indigo-950/60',
  },
  {
    id: 'ocean',
    name: '深海潮汐',
    category: 'nature',
    description: '0.12Hz缓慢浪涌起伏，同步心肺静息节律',
    soundType: 'ocean',
    accentColor: 'from-teal-950/60 to-cyan-900/40',
  },
  {
    id: 'forest',
    name: '夜风竹林',
    category: 'nature',
    description: '微风轻拂竹叶与远处夏蝉，恬静乡村夜色',
    soundType: 'forest',
    accentColor: 'from-emerald-950/60 to-teal-900/40',
  },
  {
    id: 'whitenoise',
    name: '粉红噪音',
    category: 'noise',
    description: '能量均匀衰减的护眠声谱，隔绝突发杂音',
    soundType: 'whitenoise',
    accentColor: 'from-purple-950/60 to-indigo-950/50',
  },
  {
    id: 'bowl',
    name: '灵修颂钵',
    category: 'meditation',
    description: '432Hz 低频钵音，舒缓背景音帮助放松',
    soundType: 'bowl',
    accentColor: 'from-amber-950/60 to-orange-950/40',
  },
  {
    id: 'thunder',
    name: '雷雨敲窗',
    category: 'weather',
    description: '闷雨幕与远处滚雷，天然声学掩蔽',
    soundType: 'thunder',
    accentColor: 'from-slate-900/70 to-blue-950/60',
  },
  {
    id: 'campfire',
    name: '篝火余温',
    category: 'nature',
    description: '柴火噼啪与低频暖噪，围炉冬夜',
    soundType: 'campfire',
    accentColor: 'from-orange-950/60 to-red-950/50',
  },
  {
    id: 'wind',
    name: '山谷夜风',
    category: 'nature',
    description: '缓慢阵风的低吟与远山回声',
    soundType: 'wind',
    accentColor: 'from-cyan-950/60 to-slate-900/50',
  },
  {
    id: 'brown',
    name: '深棕噪音',
    category: 'noise',
    description: '比粉噪更低沉厚重，掩蔽低频杂音',
    soundType: 'brown',
    accentColor: 'from-stone-900/70 to-neutral-950/60',
  },
];

// 预设混音（BetterSleep 式多层叠加）：[音效, 音量]
const PRESET_MIXES: { name: string; desc: string; layers: Array<[SoundscapeTrack['soundType'], number]> }[] = [
  { name: '轻雨伴眠', desc: '细雨 + 粉噪掩蔽', layers: [['rain', 0.6], ['whitenoise', 0.25]] },
  { name: '雷雨敲窗', desc: '雨幕 + 远雷沉浸', layers: [['thunder', 0.55]] },
  { name: '海浪夜林', desc: '潮汐 + 竹林夜风', layers: [['ocean', 0.55], ['forest', 0.3]] },
  { name: '篝火夜话', desc: '篝火 + 山谷夜风', layers: [['campfire', 0.6], ['wind', 0.22]] },
];

const SoundscapePlayerInner: React.FC<{ theme: ThemeConfig; onClose: () => void }> = ({ theme, onClose }) => {
  const [active, setActive] = useState<Record<string, number>>({});
  const [showBreath, setShowBreath] = useState(false);
  const [timerMinutes, setTimerMinutes] = useState<number | null>(30);
  // 定时关闭按"墙钟截止时刻"计算（第 81 轮审计 P1）：此前每秒 -1 计数，
  // 息屏后 WebView 计时器冻结，30 分钟到点停不下（整夜播放或恢复后乱停）。
  // 截止时刻 + 每秒对账 Date.now()，恢复可见时立即补结算
  const [timerDeadline, setTimerDeadline] = useState<number | null>(null);
  const [timerRemainingSeconds, setTimerRemainingSeconds] = useState<number | null>(null);
  const isPlaying = Object.keys(active).length > 0;

  useEffect(() => {
    if (!isPlaying || timerDeadline === null) return;
    const stopNow = () => {
      sleepAudio.stopAllLayers(true);
      setActive({});
      setTimerDeadline(null);
      setTimerRemainingSeconds(null);
    };
    let interval: number | undefined;
    const tick = (): boolean => {
      const remain = Math.round((timerDeadline - Date.now()) / 1000);
      if (remain <= 0) {
        stopNow();
        return true;
      }
      setTimerRemainingSeconds(remain);
      return false;
    };
    if (tick()) return;
    interval = window.setInterval(() => {
      if (tick() && interval !== undefined) clearInterval(interval);
    }, 1000);
    // 回到前台/解锁：计时器冻结期间到过的点在此刻立即补结算
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (interval !== undefined) clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isPlaying, timerDeadline]);

  // 关闭混音器面板会卸载本组件——此前音频整夜继续播、30 分钟定时关闭随组件
  // 一起消失且重开后永不恢复。把截止时刻提到引擎层（模块单例），组件卸载
  // 时先停掉全部音层，重开面板时从引擎读回剩余时间恢复倒计时
  useEffect(() => {
    const unsub = onAudioFocusClaimed((channel) => {
      if (channel === 'music') {
        setActive({});
        setTimerDeadline(null);
        setTimerRemainingSeconds(null);
      }
    });
    return () => {
      unsub();
      sleepAudio.stopAllLayers(true);
    };
  }, []);

  const toggleLayer = (track: SoundscapeTrack) => {
    if (active[track.soundType] !== undefined) {
      sleepAudio.stopLayer(track.soundType);
      const remainingCount = Object.keys(active).length - 1;
      setActive((prev) => {
        const next = { ...prev };
        delete next[track.soundType];
        return next;
      });
      if (remainingCount <= 0) {
        setTimerDeadline(null);
        setTimerRemainingSeconds(null);
      }
    } else {
      sleepAudio.startLayer(track.soundType, 0.6);
      setActive((prev) => ({ ...prev, [track.soundType]: 0.6 }));
      if (timerMinutes && timerDeadline === null) {
        setTimerDeadline(Date.now() + timerMinutes * 60000);
        setTimerRemainingSeconds(timerMinutes * 60);
      }
    }
  };

  const setLayerVol = (type: string, v: number) => {
    sleepAudio.setLayerVolume(type as SoundscapeTrack['soundType'], v);
    setActive((prev) => ({ ...prev, [type]: v }));
  };

  const applyMix = (mix: typeof PRESET_MIXES[number]) => {
    sleepAudio.stopAllLayers(true);
    const next: Record<string, number> = {};
    for (const [type, vol] of mix.layers) {
      sleepAudio.startLayer(type, vol);
      next[type] = vol;
    }
    setActive(next);
    if (timerMinutes) {
      setTimerDeadline(Date.now() + timerMinutes * 60000);
      setTimerRemainingSeconds(timerMinutes * 60);
    }
  };

  const handleSetTimer = (mins: number | null) => {
    setTimerMinutes(mins);
    if (mins && isPlaying) {
      setTimerDeadline(Date.now() + mins * 60000);
      setTimerRemainingSeconds(mins * 60);
    } else {
      setTimerDeadline(null);
      setTimerRemainingSeconds(null);
    }
  };

  return (
    <>
      <BottomSheet
        open={true}
        onClose={onClose}
        title="助眠音景混音器"
        ariaLabel="白噪音伴眠"
        subtitle="多层叠加 · 实时合成"
        closeLabel="关闭"
        zIndexClass="z-[150]"
        theme={theme}
        headerIcon={
          <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardInnerBorder}`}>
            <Music2 className="w-4 h-4" />
          </div>
        }
        headerRight={
          <button
            type="button"
            onClick={() => setShowBreath(true)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-teal-500/15 border border-teal-500/35 text-teal-300 text-[11px] font-medium cursor-pointer active:scale-95 transition-transform"
          >
            <Wind className="w-3 h-3" />
            呼吸放松
          </button>
        }
      >
        <div className="space-y-4" data-no-swipe>
          {/* 预设混音 */}
          <div className="grid grid-cols-2 gap-2">
            {PRESET_MIXES.map((m) => (
              <button
                key={m.name}
                type="button"
                onClick={() => applyMix(m)}
                className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} hover:border-white/15 rounded-2xl p-3 text-left cursor-pointer active:scale-[0.97] transition-transform`}
              >
                <span className="text-[12px] font-semibold text-white block">{m.name}</span>
                <span className="text-[10px] text-slate-400 leading-tight block mt-0.5">{m.desc}</span>
              </button>
            ))}
      </div>

      {/* Soundscape Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
        {TRACKS.map((t) => {
          const layerVol = active[t.soundType];
          const isOn = layerVol !== undefined;
          return (
            <div
              key={t.id}
              className={`rounded-2xl border transition-transform transition-colors p-3 ${
                isOn
                  ? 'bg-gradient-to-r ' + t.accentColor + ' ' + theme.accentBorder
                  : `${theme.cardInnerBg} ${theme.cardInnerBorder}`
              }`}
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => toggleLayer(t)}
                  className="flex items-center gap-2.5 flex-1 text-left cursor-pointer min-w-0"
                >
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform ${
                      isOn ? theme.accentBg.split(' ')[0] + ' ' + theme.accentFg : 'bg-white/5 text-slate-300'
                    }`}
                  >
                    {isOn ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-white">{t.name}</span>
                      {t.category === 'meditation' && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">脑波</span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400 line-clamp-1">{t.description}</p>
                  </div>
                </button>
                {isOn && (
                  <div className="flex items-center gap-2 shrink-0 ml-2" data-no-swipe>
                    <Volume2 className="w-3.5 h-3.5 text-slate-400" />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={layerVol}
                      onChange={(e) => setLayerVol(t.soundType, Number(e.target.value))}
                      className="w-20 h-6 accent-white bg-transparent cursor-pointer [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:bg-white/10 [&::-webkit-slider-runnable-track]:rounded-lg [&::-webkit-slider-thumb]:-mt-1"
                      aria-label={`${t.name}音量`}
                    />
                    <span className="text-[10px] font-display text-slate-300 w-8 text-right tabular-nums">
                      {Math.round(layerVol * 100)}%
                    </span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 定时关闭 */}
      <div className={`${theme.cardInnerBg} rounded-xl p-3 border ${theme.cardInnerBorder} flex items-center justify-between text-xs text-slate-300`}>
        <div className="flex items-center gap-1.5">
          <Timer className={`w-3.5 h-3.5 ${theme.accentText}`} />
          <span className="text-[11px] font-bold text-slate-200">定时关闭</span>
          {timerRemainingSeconds !== null && (
            <span className="text-[11px] font-display text-slate-400 ml-1 tabular-nums">
              {Math.floor(timerRemainingSeconds / 60)}:{String(timerRemainingSeconds % 60).padStart(2, '0')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {[15, 30, 45, 60].map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => handleSetTimer(timerMinutes === mins ? null : mins)}
              className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                timerMinutes === mins
                  ? theme.accentBg.split(' ')[0] + ' ' + theme.accentFg
                  : 'bg-white/5 text-slate-400'
              }`}
            >
              {mins}m
            </button>
          ))}
        </div>
      </div>

      {isPlaying && (
        <button
          type="button"
          onClick={() => {
            sleepAudio.stopAllLayers(true);
            setActive({});
            setTimerDeadline(null);
            setTimerRemainingSeconds(null);
          }}
          className={`w-full py-3 rounded-2xl ${theme.accentBg} ${theme.accentFg} text-xs font-semibold cursor-pointer active:scale-[0.98] transition-transform`}
        >
          全部停止
        </button>
      )}
        </div>
      </BottomSheet>
      <BottomSheet
        open={showBreath}
        onClose={() => setShowBreath(false)}
        title="4-7-8 呼吸放松"
        ariaLabel="呼吸练习"
        closeLabel="关闭呼吸练习"
        zIndexClass="z-[160]"
        theme={theme}
      >
        <BreathingExercise />
      </BottomSheet>
    </>
  );
};

// SoundscapePlayerInner 自身已通过单层 createPortal 挂载到 document.body（消除嵌套双 Portal）
export const SoundscapePlayer: React.FC<{ theme: ThemeConfig; onClose: () => void }> = ({ theme, onClose }) => (
  <SoundscapePlayerInner theme={theme} onClose={onClose} />
);
