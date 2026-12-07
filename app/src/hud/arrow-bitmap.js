const ROTATION_BY_KEY = Object.freeze({
  straight: 0,
  left: -90,
  right: 90,
  'slight-left': -45,
  'slight-right': 45,
  crosswalk: 0,
  stairs: 0,
  unknown: 0,
});

export function createArrowBitmapBase64(arrowKey, documentImpl = globalThis.document) {
  const canvas = documentImpl?.createElement?.('canvas');
  if (!canvas) return '';
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (!context) return '';

  context.clearRect(0, 0, 64, 64);
  context.strokeStyle = '#000000';
  context.fillStyle = '#000000';
  context.lineWidth = 7;
  context.lineCap = 'square';
  context.lineJoin = 'miter';
  context.save();
  context.translate(32, 32);

  if (arrowKey === 'arrive') {
    context.beginPath();
    context.moveTo(-19, 1);
    context.lineTo(-5, 16);
    context.lineTo(21, -16);
    context.stroke();
  } else if (arrowKey === 'rerouting') {
    for (const x of [-16, 0, 16]) {
      context.beginPath();
      context.arc(x, 0, 4, 0, Math.PI * 2);
      context.fill();
    }
  } else if (arrowKey === 'error') {
    context.fillRect(-4, -22, 8, 31);
    context.fillRect(-4, 17, 8, 8);
  } else if (arrowKey === 'uturn') {
    context.beginPath();
    context.moveTo(17, 23);
    context.lineTo(17, -6);
    context.arc(0, -6, 17, 0, Math.PI, true);
    context.lineTo(-17, 10);
    context.stroke();
    context.beginPath();
    context.moveTo(-27, 3);
    context.lineTo(-17, 16);
    context.lineTo(-7, 3);
    context.fill();
  } else {
    const rotation = ROTATION_BY_KEY[arrowKey] ?? 0;
    context.rotate(rotation * Math.PI / 180);
    context.beginPath();
    context.moveTo(0, 25);
    context.lineTo(0, -18);
    context.stroke();
    context.beginPath();
    context.moveTo(-13, -8);
    context.lineTo(0, -25);
    context.lineTo(13, -8);
    context.fill();
  }
  context.restore();

  return canvas.toDataURL('image/png').split(',')[1] ?? '';
}
