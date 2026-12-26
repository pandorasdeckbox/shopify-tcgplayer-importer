import { normalizeBestBuyImageUrl } from './image.js';
import { ProductSourceInputError, parseProductSourceUrl } from './product-source.js';
import {
  normalizePriceToDollarsAndCents,
  normalizeProductSku,
  sanitizeDescriptionHtml,
} from './tcgplayer.js';

const MAX_PRODUCT_PAGE_BYTES = 5 * 1024 * 1024;
const BESTBUY_REQUEST_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36',
};
const PRODUCT_SCHEMA_SCRIPTS = /<script\b(?=[^>]*\btype\s*=\s*["']application\/ld\+json["'])[^>]*>([\s\S]*?)<\/script\s*>/gi;
const PRODUCT_IMAGE_TAGS = /<img\b[^>]*>/gi;
const HTML_ENTITIES = {
  '&quot;': '"',
  '&#34;': '"',
  '&#x22;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};

export class BestBuyFetchError extends Error {
  statusCode = 502;

  constructor(message = 'Could not retrieve product details from Best Buy', options = {}) {
    super(message, options);
    this.name = 'BestBuyFetchError';
  }
}

function decodeHtmlEntities(value) {
  return String(value || '').replace(
    /&quot;|&#34;|&#x22;|&#39;|&#x27;|&lt;|&gt;|&amp;/gi,
    entity => HTML_ENTITIES[entity.toLowerCase()] || entity,
  );
}

function getAttribute(tag, attributeName) {
  const escapedName = attributeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = tag.match(new RegExp(`\\b${escapedName}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i'));
  return match ? decodeHtmlEntities(match[2]) : '';
}

function readAnalyticsProduct(html) {
  const tag = html.match(/<meta\b(?=[^>]*\bname\s*=\s*["']analytics-metadata["'])[^>]*>/i)?.[0];
  const content = tag ? getAttribute(tag, 'content') : '';
  if (!content) return null;
  try {
    return JSON.parse(content)?.product || null;
  } catch {
    return null;
  }
}

function collectProductNodes(value, products) {
  if (!value || typeof value !== 'object') return;
  const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
  if (types.includes('Product')) products.push(value);
  if (Array.isArray(value)) {
    for (const entry of value) collectProductNodes(entry, products);
  } else {
    for (const entry of Object.values(value)) collectProductNodes(entry, products);
  }
}

function readStructuredProduct(html) {
  const products = [];
  for (const match of html.matchAll(PRODUCT_SCHEMA_SCRIPTS)) {
    try {
      collectProductNodes(JSON.parse(match[1]), products);
    } catch {
      continue;
    }
  }
  return products.find(product => typeof product.name === 'string' && product.name.trim()) || null;
}

function imageValueUrl(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return value.url || value.contentUrl || '';
}

function getProductImageUrls(html, product) {
  const urls = [];
  const seen = new Set();
  const addUrl = value => {
    const normalized = normalizeBestBuyImageUrl(value);
    if (normalized && !seen.has(normalized) && urls.length < 3) {
      seen.add(normalized);
      urls.push(normalized);
    }
  };

  const structuredImages = Array.isArray(product.image) ? product.image : [product.image];
  for (const image of structuredImages) addUrl(imageValueUrl(image));

  for (const match of html.matchAll(PRODUCT_IMAGE_TAGS)) {
    const tag = match[0];
    for (const attribute of ['src', 'data-src', 'data-original', 'srcset']) {
      const value = getAttribute(tag, attribute);
      if (!value) continue;
      const firstSource = attribute === 'srcset'
        ? value.split(',')[0].trim().split(/\s+/)[0]
        : value;
      addUrl(firstSource);
      if (urls.length === 3) return urls;
    }
  }
  return urls;
}

function getBrand(product, analyticsProduct) {
  const brand = analyticsProduct?.brand || product.brand?.name || product.brand;
  return typeof brand === 'string' ? brand.trim() : '';
}

async function readPageHtml(response) {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_PRODUCT_PAGE_BYTES) {
    throw new BestBuyFetchError('Best Buy returned a product page that is too large to import');
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    const html = await response.text();
    if (Buffer.byteLength(html) > MAX_PRODUCT_PAGE_BYTES) {
      throw new BestBuyFetchError('Best Buy returned a product page that is too large to import');
    }
    return html;
  }

  const chunks = [];
  let byteLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    byteLength += value.byteLength;
    if (byteLength > MAX_PRODUCT_PAGE_BYTES) {
      await reader.cancel();
      throw new BestBuyFetchError('Best Buy returned a product page that is too large to import');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function getOfferPrice(product) {
  const offers = Array.isArray(product.offers) ? product.offers : [product.offers];
  for (const offer of offers) {
    if (offer?.price !== undefined) return offer.price;
    if (offer?.lowPrice !== undefined) return offer.lowPrice;
    if (offer?.priceSpecification?.price !== undefined) return offer.priceSpecification.price;
  }
  return undefined;
}

export async function fetchBestBuyProduct({
  url,
  fetchImpl = globalThis.fetch,
  timeoutMs = 12_000,
}) {
  const source = parseProductSourceUrl(url);
  if (!source || source.type !== 'bestbuy') {
    throw new ProductSourceInputError('Enter a valid HTTPS Best Buy product URL');
  }

  let response;
  try {
    response = await fetchImpl(source.url, {
      headers: BESTBUY_REQUEST_HEADERS,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new BestBuyFetchError('Could not connect to Best Buy. Try again shortly.', { cause: error });
  }
  if (!response.ok) {
    throw new BestBuyFetchError(`Best Buy product lookup failed (${response.status})`);
  }
  if (response.url) {
    const finalSource = parseProductSourceUrl(response.url);
    if (!finalSource || finalSource.type !== 'bestbuy' || finalSource.productId !== source.productId) {
      throw new BestBuyFetchError('Best Buy redirected to a different product page');
    }
  }

  let html;
  try {
    html = await readPageHtml(response);
  } catch (error) {
    if (error instanceof BestBuyFetchError) throw error;
    throw new BestBuyFetchError('Best Buy returned an unreadable product page', { cause: error });
  }

  const analyticsProduct = readAnalyticsProduct(html);
  const structuredProduct = readStructuredProduct(html);
  const sku = normalizeProductSku(
    'bestbuy',
    analyticsProduct?.skuId ?? structuredProduct?.sku,
  );
  const title = String(structuredProduct?.name || '').trim().replace(/\s+/g, ' ');
  const rawDescription = structuredProduct?.description;
  let descriptionHtml;
  try {
    descriptionHtml = sanitizeDescriptionHtml(rawDescription);
  } catch {
    throw new BestBuyFetchError('Best Buy returned an invalid product description');
  }
  let price;
  try {
    price = normalizePriceToDollarsAndCents(analyticsProduct?.price ?? getOfferPrice(structuredProduct || {}));
  } catch {
    throw new BestBuyFetchError('Best Buy did not return a valid product price');
  }

  const returnedProductId = String(analyticsProduct?.bsin || '').toUpperCase();
  if (
    (returnedProductId && returnedProductId !== source.productId)
    || !sku
    || !title
    || !descriptionHtml
  ) {
    throw new BestBuyFetchError('Best Buy did not return the required title, SKU, description, or product ID');
  }

  return {
    sourceType: 'bestbuy',
    sourceProductId: source.productId,
    sourceUrl: source.url,
    imageUrls: getProductImageUrls(html, structuredProduct || {}),
    sku,
    title,
    descriptionHtml,
    vendor: getBrand(structuredProduct || {}, analyticsProduct),
    productLineName: '',
    setName: '',
    price,
  };
}
