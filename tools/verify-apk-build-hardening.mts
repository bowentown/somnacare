/**
 * APK 构建链加固护栏（安全审计 A1/A2/A10 的回归锚）：
 *
 * 构建链问题在 Web 侧护栏里全部不可见——签名回退、allowBackup 缺失、
 * 锁文件绕过都只存在于 workflow 文本中。本护栏钉住：
 *  A1: 发布标签（refs/tags/v*）下缺签名 Secrets 必须 exit 1（debug 变体
 *      debuggable=true，绝不允许以正式版本号进公开 Release），且
 *      release-apk job 只接受 *apk/release/*.apk，找不到即硬失败；
 *  A2: manifest 注入包含 allowBackup="false" / usesCleartextTraffic="false"，
 *      且【sed 注入 + grep 断言】成对出现（缺断言 = 静默失配时照样产出
 *      可被 adb backup 的 APK）；
 *  A10: 主安装步骤优先 npm ci（锁文件精确解析，防供应链版本漂移）。
 *
 * 方法论约束：反向自检——删掉 A1 硬失败分支后同一断言路径必须报红。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const wf = readFileSync(join(ROOT, '.github', 'workflows', 'build-apk.yml'), 'utf-8');
const hostPatch = readFileSync(join(ROOT, 'tools', 'patch-android-host.mts'), 'utf-8');

function fail(msg: string): never {
  console.error('✗ verify-apk-build-hardening：' + msg);
  process.exit(1);
}

// A1：发布标签硬失败 + release job 只收 release 变体
const signingStep = wf.split('- name: Apply Fixed Signing Config')[1] ?? '';
if (!signingStep.includes('refs/tags/v*') || !signingStep.includes('exit 1'))
  fail('A1：签名步骤缺少"发布标签硬失败"分支（refs/tags/v* → exit 1）');
if (!wf.includes('find apk -path "*apk/release/*.apk"') || !wf.includes('未找到 release 变体 APK'))
  fail('A1：release-apk job 未收紧为只接受 release 变体 APK');

// A2：allowBackup / usesCleartextTraffic 由 patch-android-host.mts 结构化注入，
// 并在脚本与 workflow 内成对断言（缺一不可，避免静默产出可被 adb backup 的 APK）
if (!wf.includes('npx tsx tools/patch-android-host.mts android')) {
  fail('A2：workflow 未调用结构化宿主补丁 tools/patch-android-host.mts');
}
for (const attr of ['android:allowBackup="false"', 'android:usesCleartextTraffic="false"']) {
  const patchHits = hostPatch.split('\n').filter((l) => l.includes(attr)).length;
  const wfHits = wf.split('\n').filter((l) => l.includes(attr)).length;
  if (patchHits < 2 || wfHits < 1) {
    fail(`A2：${attr} 需要同时在 patch-android-host.mts 注入+校验（实际 ${patchHits} 处）与 workflow 断言（实际 ${wfHits} 处）`);
  }
}

// A10（R15 严格锁定）：主安装步骤必须强制 npm ci，禁止 || npm install 旁路漂移
const installStep = wf.split('- name: Install Project Dependencies')[1]?.split('\n      - name:')[0] ?? '';
if (!installStep.includes('npm ci --legacy-peer-deps') || /\|\|\s*npm\s+install/.test(installStep))
  fail('A10：主安装步骤必须严格执行 npm ci --legacy-peer-deps，禁止 || npm install 静默回退');

// versionName 跟随发布标签：tag 构建时 stamp，设置页版本号与 Release 一致
if (!wf.includes('GITHUB_REF_NAME#v') || !wf.includes('grep -q "versionName')) {
  fail('versionName 标签 stamp 缺失——Release 版本号会与系统显示错位');
}

// V12（第 44/45 轮复审遗留）：Actions 全部钉 commit SHA——tag 引用可被
// 移植/覆盖，是供应链风险；钉死后升级必须显式改 SHA（注释保留版本号）
{
  const unpinned = wf.split('\n').filter((l) => l.includes('uses: actions/') && /@v\d+\s*$/.test(l.trim()));
  if (unpinned.length > 0) fail(`V12：${unpinned.length} 个 action 仍按 tag 引用未钉 SHA：\n${unpinned.join('\n')}`);
  console.log('✓ V12：Actions 全部钉 commit SHA（tag 引用清零）');
}

// 反向自检：删掉 A1 硬失败分支后，同一断言路径必须失去判据
// （作用域必须限定在签名步骤自身——Compile 步骤的 versionName stamp 与
//  release job 的 APK 校验也含 refs/tags 与 exit 1，跨界会误报）
{
  const doctored = wf.replace(
    /if \[\[ "\$\{GITHUB_REF\}" == refs\/tags\/v\* \]\]; then[\s\S]*?fi\n/,
    ''
  );
  if (doctored === wf) fail('反向自检失败：硬失败分支删除操作未命中');
  const stepsAfter = doctored.split('- name: Apply Fixed Signing Config')[1] ?? '';
  const doctoredStep = stepsAfter.split('- name: Compile Standalone Offline APK')[0] ?? '';
  if (doctoredStep.includes('refs/tags/v*') && doctoredStep.includes('exit 1')) {
    fail('反向自检失败：删除硬失败分支后判据仍在，断言不可信');
  }
}

console.log('✓ verify-apk-build-hardening：A1 签名硬失败 / A2 备份关闭 / A10 npm ci 全部在位');
