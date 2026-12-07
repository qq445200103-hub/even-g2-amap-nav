#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDirectory = fileURLToPath(new URL('..', import.meta.url));
const testsDirectory = path.resolve(appDirectory, '..', 'tests');
const testFiles = (await readdir(testsDirectory))
  .filter(name => name.endsWith('.test.js'))
  .sort()
  .map(name => path.join(testsDirectory, name));

if (testFiles.length === 0) throw new Error('没有找到测试文件');

const child = spawn(process.execPath, ['--test', ...testFiles], {
  cwd: appDirectory,
  stdio: 'inherit',
  windowsHide: true,
});
child.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', code => {
  process.exitCode = code ?? 1;
});
