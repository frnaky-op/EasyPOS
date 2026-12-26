const test = require('node:test');
const assert = require('node:assert/strict');
const { describe, fitWithin, formatBytes } = require('../mobile/image-compress');

test('fits images within the limit without enlarging or distorting them', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1200), { width: 1200, height: 900 });
  assert.deepEqual(fitWithin(3000, 4000, 1200), { width: 900, height: 1200 });
  assert.deepEqual(fitWithin(300, 200, 1200), { width: 300, height: 200 });
  assert.deepEqual(fitWithin(9000, 1, 1200), { width: 1200, height: 1 });
});

test('reports the size before and after compression', () => {
  assert.equal(formatBytes(4.2 * 1024 * 1024), '4,2 Mo');
  assert.equal(describe({ compressed: true, originalSize: 4404019, size: 215040 }), 'Image compressée : 4,2 Mo → 210 Ko');
  assert.equal(describe({ compressed: false, originalSize: 20480, size: 20480 }), 'Image prête : 20 Ko');
});
