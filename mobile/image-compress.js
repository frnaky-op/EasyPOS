(function (root, factory) {
  const compressor = factory();
  if (typeof module === 'object' && module.exports) module.exports = compressor;
  if (root) root.EasyPOSImages = compressor;
})(typeof window === 'undefined' ? null : window, function () {
  const UPLOAD_LIMIT = 2 * 1024 * 1024;
  const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];
  const QUALITIES = [.82, .72, .62, .5];
  // Product photos become JPEG on white; logos stay WebP/PNG to keep transparency.
  const PRESETS = {
    product: { name: 'product', type: 'image/jpeg', maxSide: 1200, targetBytes: 300 * 1024 },
    logo: { name: 'logo', type: 'image/webp', maxSide: 800, targetBytes: 200 * 1024 },
  };

  function fitWithin(width, height, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
    return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Photo illisible.')); };
      image.src = url;
    });
  }

  function encode(image, size, type, quality) {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    if (type === 'image/jpeg') {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size.width, size.height);
    }
    context.drawImage(image, 0, 0, size.width, size.height);
    return new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Photo illisible.')), type, quality));
  }

  async function compressImage(file, presetName = 'product') {
    const preset = PRESETS[presetName];
    const image = await loadImage(file);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    let best = null;
    // Lower the quality first, then the dimensions, until the target is met.
    search: for (const shrink of [1, .75, .5]) {
      const size = fitWithin(width, height, preset.maxSide * shrink);
      for (const quality of QUALITIES) {
        const blob = await encode(image, size, preset.type, quality);
        if (!best || blob.size < best.size) best = blob;
        if (best.size <= preset.targetBytes) break search;
      }
    }
    const originalFits = ACCEPTED.includes(file.type) && Math.max(width, height) <= preset.maxSide;
    const keepOriginal = originalFits && file.size <= best.size;
    const size = keepOriginal ? file.size : best.size;
    if (size > UPLOAD_LIMIT) throw new Error('Photo trop volumineuse. Choisissez une autre image.');
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[best.type];
    return {
      file: keepOriginal ? file : new File([best], `${preset.name}.${extension}`, { type: best.type }),
      originalSize: file.size,
      size,
      compressed: !keepOriginal,
    };
  }

  function describe(result, translate = text => text) {
    return result.compressed && result.size < result.originalSize
      ? `${translate('Image compressée :')} ${formatBytes(result.originalSize)} → ${formatBytes(result.size)}`
      : `${translate('Image prête :')} ${formatBytes(result.size)}`;
  }

  return { compressImage, describe, fitWithin, formatBytes };
});
