import test from 'node:test'
import assert from 'node:assert/strict'

import { createGcj02Coordinate } from '../app/src/geo/coordinate.js'
import {
  Maneuver,
  createRoute,
  createStep,
} from '../app/src/amap/route-model.js'
import { createHudRouteModel } from '../app/src/hud/route-geometry-model.js'
import { HUD_ROUTE_GEOMETRY_DEFAULTS } from '../app/src/hud/route-geometry-constants.js'
import { buildHudRouteGeometry } from '../app/src/hud/route-geometry-pipeline.js'

const EARTH_RADIUS_M = 6_371_000
const REFERENCE = Object.freeze({ lng: 116.3, lat: 30 })

function coordinateAt(eastM, northM, reference = REFERENCE) {
  const latitudeRadians = reference.lat * Math.PI / 180
  const lat = reference.lat + northM / EARTH_RADIUS_M * 180 / Math.PI
  const lng = reference.lng
    + eastM / (EARTH_RADIUS_M * Math.cos(latitudeRadians)) * 180 / Math.PI
  return createGcj02Coordinate(lng, lat)
}

function positionAt(eastM, northM, overrides = {}, reference = REFERENCE) {
  const coordinate = coordinateAt(eastM, northM, reference)
  return {
    ...coordinate,
    timestamp: overrides.timestamp ?? 1_000,
    accuracyM: overrides.accuracyM ?? 3,
  }
}

function makeStep(index, maneuver, instruction, points) {
  return createStep({
    index,
    instruction,
    orientation: '',
    roadName: '',
    distanceM: 0,
    durationS: 0,
    action: '',
    assistantAction: '',
    walkType: '',
    polyline: points.map(([eastM, northM]) => coordinateAt(eastM, northM)),
    maneuver,
  })
}

function makeModel(steps) {
  return createHudRouteModel(createRoute({
    totalDistanceM: 0,
    totalDurationS: 0,
    polyline: steps.flatMap((step) => step.polyline),
    steps,
  }))
}

function near(actual, expected, tolerance = 1) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  )
}

function assertInsideSafeArea(point, config = HUD_ROUTE_GEOMETRY_DEFAULTS) {
  assert.ok(point.hudX >= config.safeMarginPx - 0.001)
  assert.ok(point.hudX <= config.viewportWidthPx - config.safeMarginPx + 0.001)
  assert.ok(point.hudY >= config.safeMarginPx - 0.001)
  assert.ok(point.hudY <= config.viewportHeightPx - config.safeMarginPx + 0.001)
}

test('直线：投影到最近线段、计算进度，并让 HUD Y 轴向下而路线前方朝上', () => {
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '直行', [[0, 0], [0, 100], [0, 200], [0, 500]]),
  ])

  const output = buildHudRouteGeometry(model, positionAt(3, 100))

  near(output.progress.rawAlongM, 100)
  near(output.progress.alongM, 100)
  near(output.progress.offRouteDistanceM, 3)
  near(output.bearing, 0, 0.2)
  near(output.window.startAlongM, 70)
  near(output.window.endAlongM, 500)
  assert.equal(output.progress.stepIndex, 0)
  assert.equal(output.currentMarker.xM, 0)
  assert.equal(output.currentMarker.yM, 0)
  assert.equal(output.bounds.hud.yAxis, 'down')
  assert.ok(output.routePath.at(-1).hudY < output.routePath[0].hudY)
  output.routePath.forEach((point) => assertInsideSafeArea(point))
  assertInsideSafeArea(output.currentMarker)
})

test('GPS 抖动：显示进度最多只回退集中配置的容差', () => {
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '直行', [[0, 0], [0, 200]]),
  ])
  const first = buildHudRouteGeometry(model, positionAt(0, 100))
  const jittered = buildHudRouteGeometry(model, positionAt(0, 85), {
    previousProgress: first.progress,
  })

  near(jittered.progress.rawAlongM, 85)
  near(
    jittered.progress.alongM,
    100 - HUD_ROUTE_GEOMETRY_DEFAULTS.progressRollbackToleranceM,
  )
  const repeatedJitter = buildHudRouteGeometry(model, positionAt(0, 85), {
    previousProgress: jittered.progress,
  })
  near(repeatedJitter.progress.alongM, jittered.progress.alongM)
  near(repeatedJitter.progress.maxAlongM, 100)
  assert.equal(jittered.progress.stepIndex, 0)
})

test('左转：局部窗口延伸过下一关键转弯，step 连续确认后才切换', () => {
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '沿道路直行', [[0, 0], [0, 100]]),
    makeStep(1, Maneuver.LEFT, '左转', [[0, 100], [-100, 100]]),
  ])
  const beforeTurn = buildHudRouteGeometry(model, positionAt(0, 60))

  assert.equal(beforeTurn.nextTurnMarker.stepIndex, 1)
  assert.equal(beforeTurn.nextTurnMarker.maneuver, Maneuver.LEFT)
  near(beforeTurn.nextTurnMarker.routeAlongM, 100)
  assert.ok(beforeTurn.window.endAlongM >= 130)
  assert.ok(beforeTurn.window.endAlongM <= 140.1)

  const nearTurn = buildHudRouteGeometry(model, positionAt(0, 90))
  const firstAfterTurn = buildHudRouteGeometry(model, positionAt(-10, 100), {
    previousProgress: nearTurn.progress,
  })
  assert.equal(firstAfterTurn.progress.stepIndex, 0)
  assert.equal(firstAfterTurn.progress.candidateStepIndex, 1)
  assert.equal(firstAfterTurn.progress.stepSwitchConfirmationCount, 1)

  const confirmed = buildHudRouteGeometry(model, positionAt(-12, 100), {
    previousProgress: firstAfterTurn.progress,
  })
  assert.equal(confirmed.progress.stepIndex, 1)
  assert.equal(confirmed.progress.stepSwitchConfirmationCount, 0)
})

test('右转：下一步标记正确，保持纵横比后转弯分支位于画面右侧', () => {
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '向北直行', [[0, 0], [0, 100]]),
    makeStep(1, Maneuver.RIGHT, '右转', [[0, 100], [80, 100]]),
  ])

  const output = buildHudRouteGeometry(model, positionAt(0, 40))

  assert.equal(output.nextTurnMarker.maneuver, Maneuver.RIGHT)
  assert.ok(output.routePath.at(-1).xM > output.nextTurnMarker.xM)
  near(
    output.scale.pixelsPerMeter,
    1 / output.scale.metersPerPixel,
    1e-9,
  )
  assert.equal(output.scale.preserveAspectRatio, true)
})

test('S 弯：几何简化保留显著转折点和确定的绘制顺序', () => {
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '沿弯道前行', [
      [0, 0], [0, 30], [15, 55], [30, 80], [15, 105], [0, 130], [0, 170],
    ]),
  ])

  const first = buildHudRouteGeometry(model, positionAt(0, 10))
  const second = buildHudRouteGeometry(model, positionAt(0, 10))

  assert.deepEqual(first.routePath, second.routePath)
  assert.ok(first.routePath.length >= 4)
  assert.ok(first.routePath.some((point) => point.preserveReason === 'geometry-turn'))
  assert.ok(first.routePath.every((point, index, points) => (
    index === 0 || point.routeAlongM >= points[index - 1].routeAlongM
  )))
})

test('掉头：重叠线段使用上一帧进度选择正确的返程分支', () => {
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '向前', [[0, 0], [0, 100]]),
    makeStep(1, Maneuver.UTURN, '掉头', [[0, 100], [0, 50], [0, 0]]),
  ])

  const output = buildHudRouteGeometry(model, positionAt(0, 80), {
    previousProgress: {
      alongM: 118,
      stepIndex: 1,
      candidateStepIndex: null,
      stepSwitchConfirmationCount: 0,
    },
  })

  near(output.progress.rawAlongM, 120)
  assert.equal(output.progress.projectedStepIndex, 1)
  assert.equal(output.progress.stepIndex, 1)
})

test('短路线：窗口被路线端点夹紧，缩放有限且所有点位于安全区', () => {
  const model = makeModel([
    makeStep(0, Maneuver.ARRIVE, '到达终点', [[0, 0], [0, 8]]),
  ])

  const output = buildHudRouteGeometry(model, positionAt(0, 2))

  near(output.window.startAlongM, 0)
  near(output.window.endAlongM, 8)
  assert.equal(output.routePath.length, 2)
  assert.ok(Number.isFinite(output.scale.pixelsPerMeter))
  assert.ok(output.scale.pixelsPerMeter > 0)
  output.routePath.forEach((point) => assertInsideSafeArea(point))
})

test('噪声点：RDP 去除小幅直线噪声但不删除 step 边界', () => {
  const noisyStraight = Array.from({ length: 11 }, (_, index) => [
    index % 2 === 0 ? 0.25 : -0.25,
    index * 10,
  ])
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '直行', noisyStraight),
    makeStep(1, Maneuver.LEFT, '左转', [[0.25, 100], [-30, 100]]),
  ])

  const output = buildHudRouteGeometry(model, positionAt(0, 20))

  assert.ok(output.simplification.outputPointCount < output.simplification.inputPointCount)
  assert.ok(output.routePath.some((point) => point.preserveReason === 'step-boundary'))
  assert.equal(output.nextTurnMarker.stepIndex, 1)
})

test('路线外当前位置：报告偏离距离、冻结稳定进度，并仍绘制实际当前位置标记', () => {
  const model = makeModel([
    makeStep(0, Maneuver.STRAIGHT, '直行', [[0, 0], [0, 250]]),
  ])
  const previous = buildHudRouteGeometry(model, positionAt(0, 100))
  const output = buildHudRouteGeometry(model, positionAt(60, 130), {
    previousProgress: previous.progress,
  })

  near(output.progress.rawAlongM, 130)
  near(output.progress.offRouteDistanceM, 60)
  near(output.progress.alongM, previous.progress.alongM)
  assert.equal(output.progress.isOffRoute, true)
  near(output.bearing, previous.bearing)
  assert.equal(output.currentMarker.xM, 0)
  assert.equal(output.currentMarker.yM, 0)
  assert.ok(Math.abs(output.progress.projectedPoint.xM) > 50)
  assertInsideSafeArea(output.currentMarker)
})

test('米制转换：高纬度的经度差按参考纬度修正，不把经纬度直接拉伸', () => {
  const highLatitudeReference = { lng: 116.3, lat: 60 }
  const points = [
    coordinateAt(0, 0, highLatitudeReference),
    coordinateAt(100, 0, highLatitudeReference),
  ]
  const model = makeModel([
    createStep({
      index: 0,
      instruction: '向东直行',
      orientation: '',
      roadName: '',
      distanceM: 100,
      durationS: 60,
      action: '',
      assistantAction: '',
      walkType: '',
      polyline: points,
      maneuver: Maneuver.STRAIGHT,
    }),
  ])

  const output = buildHudRouteGeometry(
    model,
    { ...points[0], timestamp: 1_000, accuracyM: 3 },
  )

  near(output.progress.totalLengthM, 100, 0.2)
  near(output.bearing, 90, 0.2)
})
