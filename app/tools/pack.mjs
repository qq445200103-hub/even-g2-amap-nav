#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUTPUT = 'even-g2-amap-walk-nav-v0.2.0-rc1.ehpk';
const appDirectory = fileURLToPath(new URL('..', import.meta.url));

await auditManifest();

try {
  await access(path.join(appDirectory, OUTPUT));
  throw new Error(`${OUTPUT} 已存在；为避免盲目覆盖，请先核对并移走旧包`);
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

await run(process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build'], {
  VITE_AMAP_KEY: '',
  NODE_ENV: 'production',
});
await auditDist();
await run(process.execPath, [
  path.join('node_modules', '@evenrealities', 'evenhub-cli', 'main.js'),
  'pack',
  'app.json',
  'dist',
  '-o',
  OUTPUT,
]);
try {
  await access(path.join(appDirectory, OUTPUT));
} catch {
  throw new Error('Even Hub CLI 未生成预期的 .ehpk 文件，请检查上方 manifest 校验信息');
}
console.log(`已生成 ${OUTPUT}`);

async function auditManifest() {
  const manifestPath = path.join(appDirectory, 'app.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.package_id !== 'com.xiaoyumi.eveng2.amapwalknav.dev') {
    throw new Error('app.json package_id 与预期不一致，已停止打包');
  }
  if (manifest.version !== '0.2.0') {
    throw new Error('app.json 内部版本不是 0.2.0，已停止打包');
  }
  if (manifest.min_sdk_version !== '0.0.12') {
    throw new Error('app.json 最低 SDK 版本不是 0.0.12，已停止打包');
  }
  const locationPermission = manifest.permissions?.find(permission => permission?.name === 'location');
  if (!locationPermission?.desc) {
    throw new Error('app.json 缺少 location 权限，已停止打包');
  }
  const networkPermission = manifest.permissions?.find(permission => permission?.name === 'network');
  if (!networkPermission?.whitelist?.includes('https://restapi.amap.com')) {
    throw new Error('app.json 缺少高德网络白名单，已停止打包');
  }
  console.log(`清单检查通过：${manifest.package_id}，内部版本 ${manifest.version}，高德网络白名单已包含（未输出任何 Key）`);
}

async function auditDist() {
  const files = await listFiles(path.join(appDirectory, 'dist'));
  const forbiddenPath = files.find(file => /(^|[\\/])(?:\.env(?:\..*)?|node_modules)(?:[\\/]|$)/i.test(file));
  if (forbiddenPath) throw new Error(`构建产物包含禁止路径：${path.relative(appDirectory, forbiddenPath)}`);

  const localKey = await readLocalKey();
  if (!localKey) return;
  for (const file of files) {
    const content = await readFile(file);
    if (content.includes(Buffer.from(localKey))) {
      throw new Error('构建产物包含本机高德 Key，已停止打包');
    }
  }
}

async function readLocalKey() {
  try {
    const envText = await readFile(path.join(appDirectory, '.env.local'), 'utf8');
    const match = envText.match(/^\s*VITE_AMAP_KEY\s*=\s*(.*?)\s*$/m);
    return match?.[1]?.replace(/^["']|["']$/g, '').trim() || '';
  } catch (error) {
    if (error?.code === 'ENOENT') return '';
    throw error;
  }
}

async function listFiles(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await listFiles(target));
    else if (entry.isFile()) result.push(target);
  }
  return result;
}

function run(command, args, extraEnvironment = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: appDirectory,
      env: { ...process.env, ...extraEnvironment },
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', reject);
    child.on('exit', code => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} 执行失败，退出码 ${code}`));
    });
  });
}
