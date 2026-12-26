import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBestBuyProduct, BestBuyFetchError } from '../bestbuy.js';
import { ProductSourceInputError, parseProductSourceUrl } from '../product-source.js';
import { normalizeDraftFields } from '../tcgplayer.js';

const bestBuyUrl = 'https://www.bestbuy.com/product/kayou-my-little-pony-trading-card-game-gift-box-2-hearths-warming-eve/CZSRTVZJLX';
const imageUrls = [
  'https://pisces.bbystatic.com/image2/BestBuy_US/images/products/first-image.jpg',
  'https://pisces.bbystatic.com/image2/BestBuy_US/images/products/second-image.jpg;maxHeight=128;maxWidth=56?format=webp',
  'https://pisces.bbystatic.com/image2/BestBuy_US/images/products/third-image.jpg',
  'https://pisces.bbystatic.com/image2/BestBuy_US/images/products/fourth-image.jpg',
];

function createProductPage() {
  const analytics = {
    product: {
      skuId: '6693661',
      bsin: 'CZSRTVZJLX',
      price: '119.99',
      brand: 'Kayou',
    },
  };
  const structuredProduct = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: "Kayou - My Little Pony Trading Card Game Gift Box 2 - Hearth's Warming Eve",
    sku: '6693661',
    description: 'This gift box arrives with warmth and wonder.',
    image: [{ '@type': 'ImageObject', url: imageUrls[0] }],
  };
  const analyticsContent = JSON.stringify(analytics).replaceAll('"', '&quot;');
  const imageTags = imageUrls.map(url => `<img src="${url}" alt="Product image">`).join('');
  return [
    `<meta name="analytics-metadata" content="${analyticsContent}">`,
    `<script type="application/ld+json">${JSON.stringify(structuredProduct)}</script>`,
    imageTags,
  ].join('');
}

test('accepts only supported HTTPS product URLs and extracts Best Buy listing IDs', () => {
  assert.deepEqual(parseProductSourceUrl(bestBuyUrl), {
    type: 'bestbuy',
    productId: 'CZSRTVZJLX',
    url: bestBuyUrl,
  });
  assert.deepEqual(parseProductSourceUrl('https://tcgplayer.com/product/123456/'), {
    type: 'tcgplayer',
    productId: '123456',
    url: 'https://www.tcgplayer.com/product/123456/',
  });
  assert.equal(parseProductSourceUrl('http://www.bestbuy.com/product/item/CZSRTVZJLX'), null);
  assert.equal(parseProductSourceUrl('https://www.bestbuy.com.evil.example/product/item/CZSRTVZJLX'), null);
  assert.equal(parseProductSourceUrl('https://www.bestbuy.com/site/item/CZSRTVZJLX'), null);
});

test('fetches Best Buy product metadata and limits gallery images to the first three', async () => {
  let requestedUrl;
  let requestedOptions;
  const product = await fetchBestBuyProduct({
    url: `${bestBuyUrl}?ref=share`,
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestedOptions = options;
      return new Response(createProductPage(), {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    },
  });

  assert.equal(requestedUrl, bestBuyUrl);
  assert.equal(requestedOptions.redirect, 'manual');
  assert.match(requestedOptions.headers.Accept, /text\/html/);
  assert.match(requestedOptions.headers['User-Agent'], /Mozilla\/5\.0.*Chrome\/\d+/);
  assert.equal(requestedOptions.headers['Accept-Language'], 'en-US,en;q=0.9');
  assert.equal(requestedOptions.headers['Sec-Fetch-Mode'], 'navigate');
  assert.equal(requestedOptions.headers['Upgrade-Insecure-Requests'], '1');
  assert.equal(product.sourceType, 'bestbuy');
  assert.equal(product.sourceProductId, 'CZSRTVZJLX');
  assert.equal(product.sourceUrl, bestBuyUrl);
  assert.equal(product.sku, 'BESTBUY6693661');
  assert.equal(product.title, "Kayou - My Little Pony Trading Card Game Gift Box 2 - Hearth's Warming Eve");
  assert.equal(product.price, '119.99');
  assert.equal(product.vendor, 'Kayou');
  assert.equal(product.descriptionHtml, 'This gift box arrives with warmth and wonder.');
  assert.deepEqual(product.imageUrls, imageUrls.slice(0, 3).map(url => url.split(';')[0].split('?')[0]));
});

test('uses Best Buy price cents and page SKU when normalizing draft fields', () => {
  const fields = normalizeDraftFields({
    sourceUrl: bestBuyUrl,
    title: 'Edited Best Buy product',
    sku: '6693661',
    price: '119.99',
    descriptionHtml: '<p>Description</p>',
  });
  assert.equal(fields.sourceType, 'bestbuy');
  assert.equal(fields.sourceProductId, 'CZSRTVZJLX');
  assert.equal(fields.sourceUrl, bestBuyUrl);
  assert.equal(fields.price, '119.99');
  assert.equal(fields.sku, 'BESTBUY6693661');
  assert.equal(normalizeDraftFields({
    sourceUrl: bestBuyUrl,
    title: 'Edited Best Buy product',
    sku: 'BESTBUY6693661',
    price: '119.99',
    descriptionHtml: '<p>Description</p>',
  }).sku, 'BESTBUY6693661');
  assert.throws(
    () => normalizeDraftFields({
      sourceUrl: bestBuyUrl,
      title: 'Edited Best Buy product',
      sku: '',
      price: '119.99',
      descriptionHtml: '<p>Description</p>',
    }),
  );
  assert.throws(
    () => normalizeDraftFields({
      sourceUrl: bestBuyUrl,
      title: 'Edited Best Buy product',
      sku: '6693661',
      price: '119.999',
      descriptionHtml: '<p>Description</p>',
    }),
  );
});

test('surfaces blocked and unsupported Best Buy page requests', async () => {
  await assert.rejects(
    fetchBestBuyProduct({
      url: bestBuyUrl,
      fetchImpl: async () => new Response('blocked', { status: 403 }),
    }),
    BestBuyFetchError,
  );
  await assert.rejects(
    fetchBestBuyProduct({
      url: 'https://example.com/product/item/CZSRTVZJLX',
      fetchImpl: async () => {
        throw new Error('Unexpected fetch');
      },
    }),
    ProductSourceInputError,
  );
});

test('preserves network failures as causes for server diagnostics', async () => {
  const timeoutError = new Error('The operation was aborted due to timeout');
  timeoutError.name = 'TimeoutError';

  await assert.rejects(
    fetchBestBuyProduct({
      url: bestBuyUrl,
      fetchImpl: async () => {
        throw timeoutError;
      },
    }),
    error => {
      assert.ok(error instanceof BestBuyFetchError);
      assert.equal(error.cause, timeoutError);
      return true;
    },
  );
});
