#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDirectory = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const simulatorBinary = require.resolve(
  `@evenrealities/sim-${process.platform}-${process.arch}/bin/${process.platform === 'win32' ? 'evenhub-simulator.exe' : 'evenhub-simulator'}`,
);
const serverPort = await availablePort();
const automationPort = await availablePort();
const appUrl = `http://127.0.0.1:${serverPort}`;
const automationUrl = `http://127.0.0.1:${automationPort}`;

const vite = spawn(process.execPath, [
  path.join('node_modules', 'vite', 'bin', 'vite.js'),
  '--host', '127.0.0.1',
  '--port', String(serverPort),
  '--strictPort',
], { cwd: appDirectory, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let simulator = null;

try {
  await waitForHttp(appUrl, 20_000);
  simulator = spawn(simulatorBinary, [appUrl, '--automation-port', String(automationPort), '--no-glow'], {
    cwd: appDirectory,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  await waitForHttp(`${automationUrl}/api/ping`, 25_000);

  const glasses = await waitForBytes(`${automationUrl}/api/screenshot/glasses`, 30_000);
  const webview = await waitForBytes(`${automationUrl}/api/screenshot/webview`, 30_000);
  const consoleResponse = await fetch(`${automationUrl}/api/console`);
  if (!consoleResponse.ok) throw new Error(`模拟器控制台读取失败：HTTP ${consoleResponse.status}`);
  const consoleData = await consoleResponse.json();
  const entries = Array.isArray(consoleData.entries) ? consoleData.entries : [];
  const failures = entries.filter(entry => /uncaught|unhandled|failed to fetch|\berror\b/i.test(String(entry.message ?? '')));

  if (glasses.byteLength < 1_000) throw new Error('G2 framebuffer 截图异常小，可能没有完成渲染');
  if (webview.byteLength < 1_000) throw new Error('手机 WebView 截图异常小，可能没有完成加载');
  if (failures.length > 0) throw new Error(`模拟器控制台发现 ${failures.length} 条异常`);

  console.log(`模拟器冒烟通过：G2 ${glasses.byteLength} bytes，手机 ${webview.byteLength} bytes，控制台异常 0`);
} finally {
  simulator?.kill();
  vite.kill();
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The process is still booting.
    }
    await delay(250);
  }
  throw new Error(`等待服务超时：${new URL(url).pathname}`);
}

async function waitForBytes(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = '连接失败';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      lastStatus = `HTTP ${response.status}`;
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
    } catch {
      lastStatus = '连接失败';
    }
    await delay(250);
  }
  throw new Error(`等待截图就绪超时：${new URL(url).pathname}（最后状态 ${lastStatus}）`);
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}
