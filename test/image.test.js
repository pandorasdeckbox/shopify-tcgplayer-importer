import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { normalizeBestBuyImageUrl, normalizeProductImage, ProductImageError } from '../image.js';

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

test('prepares Best Buy images from its trusted product-image CDN', async () => {
  const source = await sharp({
    create: {
      width: 120,
      height: 80,
      channels: 3,
      background: { r: 40, g: 90, b: 180 },
    },
  }).jpeg().toBuffer();
  let requestedUrl;
  const image = await normalizeProductImage({
    productId: 'CZSRTVZJLX',
    sourceType: 'bestbuy',
    imageIndex: 2,
    imageUrl: 'https://pisces.bbystatic.com/image2/BestBuy_US/images/products/example.jpg;maxHeight=128;maxWidth=56?format=webp',
    fetchImpl: async url => {
      requestedUrl = url;
      return new Response(source, {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    },
  });

  assert.equal(
    requestedUrl,
    'https://pisces.bbystatic.com/image2/BestBuy_US/images/products/example.jpg',
  );
  assert.equal(image.filename, 'bestbuy-CZSRTVZJLX-2.jpg');
  assert.equal(image.sourceUrl, requestedUrl);
  assert.equal(image.isPlaceholder, false);
  assert.equal(
    normalizeBestBuyImageUrl('https://example.com/image.jpg'),
    null,
  );
  await assert.rejects(
    normalizeProductImage({
      productId: 'CZSRTVZJLX',
      sourceType: 'bestbuy',
      imageUrl: 'https://example.com/image.jpg',
    }),
    ProductImageError,
  );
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
  let darkPixels = 0;
  let minX = info.width;
  let maxX = 0;
  let minY = info.height;
  let maxY = 0;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const index = (y * info.width + x) * info.channels;
      if (data[index] < 150 && data[index + 1] < 150 && data[index + 2] < 150) {
        darkPixels += 1;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  assert.ok(darkPixels > 100, 'placeholder text should be visible');
  assert.ok(maxY - minY > 50, 'placeholder text should be large');
  assert.ok(Math.abs((minX + maxX) / 2 - 500) < 5, 'placeholder text should be horizontally centered');
  assert.ok(Math.abs((minY + maxY) / 2 - 500) < 5, 'placeholder text should be vertically centered');

  const unsupportedImage = await normalizeProductImage({
    productId: '710648',
    fetchImpl: async () => new Response('blocked', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  });
  assert.equal(unsupportedImage.isPlaceholder, true);
});
