export function createRoutePreviewModel(route) {
  if (!route || !Number.isFinite(route.totalDistanceM) || !Number.isFinite(route.totalDurationS)) {
    throw new TypeError('路线预览需要有效的总距离和总时长');
  }

  const distanceText = formatDistance(route.totalDistanceM);
  const durationText = formatDuration(route.totalDurationS);

  return Object.freeze({
    distanceText,
    durationText,
    summary: `步行 ${distanceText} · 预计 ${durationText}`
  });
}

function formatDistance(distanceM) {
  if (distanceM < 1000) return `${Math.round(distanceM)} 米`;
  return `${(distanceM / 1000).toFixed(1)} 公里`;
}

function formatDuration(durationS) {
  const totalMinutes = Math.max(1, Math.ceil(durationS / 60));
  if (totalMinutes < 60) return `${totalMinutes} 分钟`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} 小时` : `${hours} 小时 ${minutes} 分钟`;
}
