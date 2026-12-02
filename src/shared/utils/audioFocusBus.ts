/**
 * 轻量零依赖音频焦点互斥总线：
 * 让「自由音乐」与「白噪音混音台（audioSynth）」双向互斥暂停，同时避免静态 import
 * 把 audioSynth 拉进主包（维持 verify-bundle 懒加载边界）。
 */
export type AudioChannel = 'soundscape' | 'music';

type FocusListener = (claimedBy: AudioChannel) => void;

const listeners = new Set<FocusListener>();

export function claimAudioFocus(channel: AudioChannel): void {
  for (const fn of listeners) {
    try {
      fn(channel);
    } catch {
      // 单个监听异常不影响主播放链路
    }
  }
}

export function onAudioFocusClaimed(listener: FocusListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
