export function locationErrorMessage(error) {
  if (typeof error?.message === 'string' && error?.name === 'AppLocationError') return error.message;
  if (error?.code === 1) return '系统定位未授权，请在手机设置中允许 Even Realities 使用定位';
  if (error?.code === 2) return 'Even App bridge 暂时无法取得定位，请到开阔处重试';
  if (error?.code === 3) return 'Even App 定位超时，请到开阔处重试';
  return 'Even App bridge 定位失败，请重启 Even App 后重试';
}

export function planningErrorMessage(error) {
  const message = String(error?.message || '');
  if (/Key|权限/.test(message)) return message;
  if (/网络|HTTP|服务/.test(message)) return `路线失败：${message}`;
  return message || '步行路线规划失败，请稍后重试';
}
