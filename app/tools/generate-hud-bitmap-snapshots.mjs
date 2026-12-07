#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { createCanvas } from '@napi-rs/canvas';

import {
  encodeHudBitmapPng,
  renderHudBitmap,
  renderHudImageTestFrame,
  renderHudRouteLayerBitmap,
} from '../src/hud/bitmap-renderer.js';
import { loadHudBitmapFixtures, buildHudBitmapFixture } from './hud-bitmap-fixtures.mjs';

const appDirectory = fileURLToPath(new URL('..', import.meta.url));
const repositoryDirectory = fileURLToPath(new URL('../..', import.meta.url));
const evidenceDirectory = `${repositoryDirectory}\\docs\\evidence\\v0.1.2\\hud-bitmap`;
const testResultsDirectory = `${evidenceDirectory}\\test-results`;
const canvasFactory = (width, height) => createCanvas(width, height);
const scenarios = await loadHudBitmapFixtures();

await mkdir(testResultsDirectory, { recursive: true });
const snapshots = [];
const frameTimesMs = [];
const encodeTimesMs = [];
const memoryBefore = process.memoryUsage();

for (const scenario of scenarios) {
  const fixture = buildHudBitmapFixture(scenario);
  for (let warmup = 0; warmup < 5; warmup += 1) {
    renderHudBitmap(fixture.frame, { canvasFactory });
  }
  const runs = [];
  let rendered;
  for (let run = 0; run < 40; run += 1) {
    const startedAt = performance.now();
    rendered = renderHudBitmap(fixture.frame, { canvasFactory });
    const durationMs = performance.now() - startedAt;
    runs.push(durationMs);
    frameTimesMs.push(durationMs);
  }
  const encodeRuns = [];
  let png;
  for (let run = 0; run < 10; run += 1) {
    const startedAt = performance.now();
    png = await encodeHudBitmapPng(rendered);
    const durationMs = performance.now() - startedAt;
    encodeRuns.push(durationMs);
    encodeTimesMs.push(durationMs);
  }
  await writeFile(`${evidenceDirectory}\\${scenario.id}.png`, png);
  snapshots.push({
    id: scenario.id,
    label: scenario.label,
    width: rendered.width,
    height: rendered.height,
    pngBytes: png.byteLength,
    pngSha256: sha256(png),
    rgbaBytes: rendered.rawRgbaByteLength,
    rgbaSha256: sha256(rendered.pixels),
    gray8Bytes: rendered.gray8ByteLength,
    gray4Bytes: rendered.gray4ByteLength,
    meanFrameMs: mean(runs),
    p95FrameMs: percentile(runs, 0.95),
    meanPngEncodeMs: mean(encodeRuns),
    p95PngEncodeMs: percentile(encodeRuns, 0.95),
    frameSignatureSha256: sha256(new TextEncoder().encode(fixture.frame.signature)),
  });
}

const memoryAfter = process.memoryUsage();
const fixedTestFrame = renderHudImageTestFrame({ canvasFactory });
const fixedTestFramePng = await encodeHudBitmapPng(fixedTestFrame);
await writeFile(`${evidenceDirectory}\\sdk-fixed-test-frame.png`, fixedTestFramePng);
const routeLayerFixture = buildHudBitmapFixture(
  scenarios.find(scenario => scenario.id === 'left-turn'),
);
const routeLayer = renderHudRouteLayerBitmap(routeLayerFixture.frame, { canvasFactory });
const routeLayerPng = await encodeHudBitmapPng(routeLayer);
await writeFile(`${evidenceDirectory}\\sdk-route-layer-left-turn.png`, routeLayerPng);
const metrics = {
  generatedAt: new Date().toISOString(),
  runtime: process.version,
  workingDirectory: '<repository>/app',
  logicalCanvas: { width: 576, height: 288 },
  sdkAudit: {
    installedSdk: '0.0.12',
    imageContainerMaxUnits: { width: 288, height: 144 },
    bridgeIntegrated: true,
    imageContainer: { xPosition: 0, yPosition: 72, width: 288, height: 144 },
    featureDefault: 'off',
  },
  performance: {
    samples: frameTimesMs.length,
    meanFrameMs: mean(frameTimesMs),
    p95FrameMs: percentile(frameTimesMs, 0.95),
    maximumFrameMs: Math.max(...frameTimesMs),
    meanPngEncodeMs: mean(encodeTimesMs),
    p95PngEncodeMs: percentile(encodeTimesMs, 0.95),
    estimatedMeanRenderAndEncodeMs: Number((mean(frameTimesMs) + mean(encodeTimesMs)).toFixed(3)),
  },
  memory: {
    rgbaFrameBytes: 576 * 288 * 4,
    gray8FrameBytes: 576 * 288,
    gray4FrameBytes: 576 * 288 / 2,
    measuredRssDeltaBytes: memoryAfter.rss - memoryBefore.rss,
    measuredExternalDeltaBytes: memoryAfter.external - memoryBefore.external,
  },
  refreshPolicy: {
    signatureDeduplication: true,
    minimumFrameIntervalMs: 500,
    maximumRecommendedHz: 2,
    locationCallbackTriggersUnconditionalRender: false,
  },
  sdkFrames: [
    {
      id: 'fixed-test-frame',
      width: fixedTestFrame.width,
      height: fixedTestFrame.height,
      pngBytes: fixedTestFramePng.byteLength,
      pngSha256: sha256(fixedTestFramePng),
      rgbaSha256: sha256(fixedTestFrame.pixels),
    },
    {
      id: 'route-layer-left-turn',
      width: routeLayer.width,
      height: routeLayer.height,
      pngBytes: routeLayerPng.byteLength,
      pngSha256: sha256(routeLayerPng),
      rgbaSha256: sha256(routeLayer.pixels),
    },
  ],
  snapshots,
};

await writeFile(
  `${testResultsDirectory}\\pixel-snapshots.json`,
  `${JSON.stringify(metrics, null, 2)}\n`,
  'utf8',
);
process.stdout.write(`${JSON.stringify(metrics, null, 2)}\n`);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function mean(values) {
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3));
}

function percentile(values, percentileValue) {
  const sorted = [...values].sort((left, right) => left - right);
  return Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * percentileValue))].toFixed(3));
}
