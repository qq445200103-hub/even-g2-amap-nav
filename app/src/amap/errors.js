export class AmapConfigurationError extends Error {
  constructor(message = '未配置高德 Web 服务 Key，请先在手机端设置') {
    super(message);
    this.name = 'AmapConfigurationError';
  }
}

export class CoordinateConversionError extends Error {
  constructor(message, { code } = {}) {
    super(message);
    this.name = 'CoordinateConversionError';
    this.code = code;
  }
}

export class WalkingRouteError extends Error {
  constructor(message, { code, amapInfo, amapInfocode, httpStatus } = {}) {
    super(message);
    this.name = 'WalkingRouteError';
    this.code = code;
    this.amapInfo = amapInfo;
    this.amapInfocode = amapInfocode;
    this.httpStatus = httpStatus;
  }
}

export class AMapRouteParseError extends Error {
  constructor(message, { code } = {}) {
    super(message);
    this.name = 'AMapRouteParseError';
    this.code = code;
  }
}

export function toSafeError(error) {
  if (error instanceof AmapConfigurationError || error instanceof CoordinateConversionError) {
    return error;
  }

  return new CoordinateConversionError('坐标转换失败，请检查网络后重试', {
    code: 'UNKNOWN'
  });
}

export function formatSafeErrorForLog(error) {
  return {
    name: error?.name || 'Error',
    code: error?.code || 'UNKNOWN',
    message: error?.message || '操作失败'
  };
}
