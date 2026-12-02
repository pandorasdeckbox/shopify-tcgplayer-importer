import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { normalizeProductImage, ProductImageError } from '../image.js';

test('creates a 1000x1000 white-canvas JPEG with artwork contained in 880x880', async () => {
  const source = await sharp({
    create: {
      width: 1000,
      height: 1000,
      channels: 3,
      background: { r: 210, g: 25, b: 35 },
    },
  }).jpeg().toBuffer();

  let requestedUrl;
  const image = await normalizeProductImage({
    productId: '711385',
    fetchImpl: async url => {
      requestedUrl = url;
      return new Response(source, {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    },
  });

  assert.equal(requestedUrl, 'https://tcgplayer-cdn.tcgplayer.com/product/711385_in_1000x1000.jpg');
  assert.equal(image.width, 1000);
  assert.equal(image.height, 1000);
  assert.equal(image.mimeType, 'image/jpeg');
  assert.equal(image.filename, 'tcgplayer-711385.jpg');
  assert.equal(image.isPlaceholder, false);

  const { data, info } = await sharp(image.buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 1000);
  assert.equal(info.height, 1000);
  const pixel = (x, y) => {
    const index = (y * info.width + x) * info.channels;
    return [...data.subarray(index, index + 3)];
  };
  assert.ok(pixel(5, 5).every(value => value > 245));
  assert.ok(pixel(50, 500).every(value => value > 245));
  assert.ok(pixel(500, 500)[0] > 170);
  assert.ok(pixel(60, 500)[0] < 250);
});

test('rejects invalid IDs', async () => {
  await assert.rejects(normalizeProductImage({ productId: 'https://example.com' }), ProductImageError);
});

test('generates a centered placeholder when the image download fails', async () => {
  const image = await normalizeProductImage({
    productId: '710648',
    fetchImpl: async () => new Response('blocked', { status: 403 }),
  });

  assert.equal(image.isPlaceholder, true);
  assert.equal(image.width, 1000);
  assert.equal(image.height, 1000);
  assert.equal(image.mimeType, 'image/jpeg');

  const { data, info } = await sharp(image.buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let darkCenterPixels = 0;
  for (let y = 400; y < 600; y += 1) {
    for (let x = 100; x < 900; x += 1) {
      const index = (y * info.width + x) * info.channels;
      if (data[index] < 150 && data[index + 1] < 150 && data[index + 2] < 150) {
        darkCenterPixels += 1;
      }
    }
  }
  assert.ok(darkCenterPixels > 100, 'placeholder text should be visible in the center');

  const unsupportedImage = await normalizeProductImage({
    productId: '710648',
    fetchImpl: async () => new Response('blocked', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  });
  assert.equal(unsupportedImage.isPlaceholder, true);
});
