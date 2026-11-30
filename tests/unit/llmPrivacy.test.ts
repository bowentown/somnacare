import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAnalysisPrompts } from '../../src/features/coach/utils/clinicalAnalysisPrompt';
import { maskProfileSecrets, unmaskProfileSecrets } from '../../src/shared/utils/secretMask';
import { isSafeLlmEndpoint } from '../../src/shared/utils/llmCompat';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('LLM 提示词隐私剥离与落盘密钥掩码', () => {
  it('buildAnalysisPrompts 彻底剥离 aiConfig 与全部 API 密钥，同时保留健康上下文', () => {
    const DEEPSEEK_KEY = 'sk-SECRET-deepseek';
    const CUSTOM_KEY = 'ck-SECRET-custom';
    const profile = {
      name: '私密真名张三',
      age: 30,
      targetDurationHours: 8,
      alarms: [{ id: 'a1', time: '07:00', label: '私人医院复查备注', enabled: true, repeatDays: [] }],
      eyeCare: { enabled: true, warmStrength: 40 },
      aiConfig: {
        provider: 'deepseek' as const,
        deepseekApiKey: DEEPSEEK_KEY,
        customApiKey: CUSTOM_KEY,
        customBaseUrl: 'https://api.deepseek.com',
        deepseekModel: 'deepseek-flash',
      },
    };
    const logs = [{ date: '2026-10-20', bedtime: '23:30', wakeTime: '07:30', durationMinutes: 480 }];

    const { systemPrompt, userPrompt } = buildAnalysisPrompts(logs as any, profile as any);
    const blob = systemPrompt + '\n' + userPrompt;

    expect(blob).not.toContain(DEEPSEEK_KEY);
    expect(blob).not.toContain(CUSTOM_KEY);
    expect(blob).not.toContain('aiConfig');
    // 严格白名单：绝不外发真实姓名、私人闹钟备注与护眼配置
    expect(blob).not.toContain('私密真名张三');
    expect(blob).not.toContain('私人医院复查备注');
    expect(blob).not.toContain('eyeCare');
    expect(blob).toContain('"age":30');
    expect(blob).toContain('"targetDurationHours":8');
    expect(blob).toContain('2026-10-20');
    expect(blob).toContain('23:30');
    expect(systemPrompt.length).toBeGreaterThan(1000);
    expect(systemPrompt).toContain('JSON');

    // 传输层 HTTPS 二次校验：放行 https 与本机调试，拒绝公网明文 http
    expect(isSafeLlmEndpoint('https://api.deepseek.com/chat/completions')).toBe(true);
    expect(isSafeLlmEndpoint('http://127.0.0.1:11434/v1/chat/completions')).toBe(true);
    expect(isSafeLlmEndpoint('http://localhost:11434/v1/chat/completions')).toBe(true);
    expect(isSafeLlmEndpoint('http://evil.example.com/v1/chat/completions')).toBe(false);
    expect(isSafeLlmEndpoint('javascript:alert(1)')).toBe(false);
  });

  it('UserProfile 不新增 aiConfig 之外的凭据字段（防黑名单遗漏）', () => {
    const typesSrc = readFileSync(join(ROOT, 'src/shared/types/sleep.ts'), 'utf-8');
    const start = typesSrc.indexOf('export interface UserProfile');
    const body = typesSrc.slice(typesSrc.indexOf('{', start), typesSrc.indexOf('\n}', start));
    const fields = [...body.matchAll(/^\s{2}([A-Za-z]\w*)\??:/gm)].map((m) => m[1]);
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.filter((f) => /token|secret|apikey|credential/i.test(f))).toEqual([]);
  });

  it('secretMask：落盘掩码不含明文且往返还原一致，兼容旧明文输入', () => {
    const rawProfile = {
      name: '鱼片',
      age: 30,
      targetBedtime: '23:30',
      targetWakeTime: '07:30',
      targetDurationHours: 8,
      smartAlarmEnabled: false,
      smartWakeWindowMinutes: 20,
      soundDetectionSensitivity: 'medium' as const,
      brightnessLevel: 100,
      warmthFilter: false,
      aiConfig: {
        provider: 'deepseek' as const,
        deepseekApiKey: 'sk-plain-secret-key',
        customApiKey: 'ck-another-secret',
      },
    };

    const masked = maskProfileSecrets(rawProfile);
    const serialized = JSON.stringify(masked);
    expect(serialized).not.toContain('sk-plain-secret-key');
    expect(serialized).not.toContain('ck-another-secret');
    expect(masked.aiConfig?.deepseekApiKey).toMatch(/^obv1:/);

    const restored = unmaskProfileSecrets(masked);
    expect(restored.aiConfig?.deepseekApiKey).toBe('sk-plain-secret-key');
    expect(restored.aiConfig?.customApiKey).toBe('ck-another-secret');

    // 旧明文兼容：非 obv1: 前缀原样返回
    const legacy = unmaskProfileSecrets(rawProfile);
    expect(legacy.aiConfig?.deepseekApiKey).toBe('sk-plain-secret-key');

    // P0-6 回归：非 ASCII / 中文 / 代理对 Emoji 密钥往返严格对称且不回退明文
    const unicodeProfile = {
      ...rawProfile,
      aiConfig: {
        provider: 'custom' as const,
        deepseekApiKey: 'sk-中文密钥-极光睡眠',
        customApiKey: 'key-🌙🐋-surrogate-Ω',
      },
    };
    const maskedUnicode = maskProfileSecrets(unicodeProfile);
    expect(maskedUnicode.aiConfig?.deepseekApiKey).toMatch(/^obv1:/);
    expect(maskedUnicode.aiConfig?.customApiKey).toMatch(/^obv1:/);
    expect(JSON.stringify(maskedUnicode)).not.toContain('中文密钥');
    expect(JSON.stringify(maskedUnicode)).not.toContain('surrogate');
    const restoredUnicode = unmaskProfileSecrets(maskedUnicode);
    expect(restoredUnicode.aiConfig?.deepseekApiKey).toBe('sk-中文密钥-极光睡眠');
    expect(restoredUnicode.aiConfig?.customApiKey).toBe('key-🌙🐋-surrogate-Ω');
  });
});
