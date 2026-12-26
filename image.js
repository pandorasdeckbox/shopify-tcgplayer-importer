import sharp from 'sharp';

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 40_000_000;
const PLACEHOLDER_TEXT = 'Image coming soon';
const PLACEHOLDER_GLYPHS = {
  I: { advance: 46, paths: ['M6 6 H42', 'M24 6 V54', 'M6 54 H42'] },
  a: {
    advance: 46,
    paths: [
      'M42 22 V55',
      'M42 38 C42 28 35 21 25 21 C14 21 6 29 6 39 C6 49 14 55 25 55 C35 55 42 48 42 38 Z',
    ],
  },
  c: {
    advance: 46,
    paths: ['M42 28 C38 23 32 21 25 21 C14 21 6 29 6 39 C6 49 14 55 25 55 C32 55 38 53 42 49'],
  },
  e: {
    advance: 46,
    paths: [
      'M7 38 H43',
      'M42 34 C40 26 34 21 25 21 C14 21 6 29 6 39 C6 49 14 55 25 55 C32 55 38 52 42 47',
    ],
  },
  g: {
    advance: 46,
    paths: [
      'M42 38 C42 28 35 21 25 21 C14 21 6 29 6 39 C6 49 14 55 25 55 C35 55 42 48 42 38 Z',
      'M42 30 V56 C42 65 35 69 25 67 C18 66 13 64 9 60',
    ],
  },
  i: { advance: 20, paths: ['M9 22 V55', 'M9 7 V8'] },
  m: {
    advance: 68,
    paths: [
      'M6 55 V22',
      'M6 37 C6 27 12 21 21 21 C31 21 35 28 35 38 V55',
      'M35 38 C35 28 41 21 50 21 C60 21 64 28 64 38 V55',
    ],
  },
  n: {
    advance: 46,
    paths: ['M6 55 V22', 'M6 38 C6 28 13 21 24 21 C36 21 42 28 42 38 V55'],
  },
  o: {
    advance: 46,
    paths: ['M25 21 C14 21 6 29 6 39 C6 49 14 55 25 55 C36 55 44 49 44 39 C44 29 36 21 25 21 Z'],
  },
  s: {
    advance: 46,
    paths: ['M41 28 C37 24 31 22 24 22 C14 22 8 27 8 33 C8 39 14 42 24 44 C34 47 41 49 41 55 C41 62 34 65 24 65 C16 65 10 63 6 59'],
  },
};
const PLACEHOLDER_SPACE_ADVANCE = 20;
const PLACEHOLDER_SCALE = 1;
const PLACEHOLDER_MIN_Y = 6;
const PLACEHOLDER_MAX_Y = 69;

export class ProductImageError extends Error {
  statusCode = 502;

  constructor(message = 'Could not prepare the product image') {
    super(message);
    this.name = 'ProductImageError';
  }
}

function productImageUrl(productId) {
  if (!/^[1-9][0-9]{0,19}$/.test(String(productId))) {
    throw new ProductImageError('The TCGplayer product ID is invalid');
  }
  return `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_in_1000x1000.jpg`;
}

export function normalizeBestBuyImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let parsed;
  try {
    parsed = new URL(value.trim(), 'https://www.bestbuy.com');
  } catch {
    return null;
  }
  const pathname = parsed.pathname.replace(/;[^/]*$/, '');
  if (
    parsed.protocol !== 'https:'
    || parsed.hostname !== 'pisces.bbystatic.com'
    || parsed.port
    || parsed.username
    || parsed.password
    || !/^\/image2\/BestBuy_US\/images\/products\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(pathname)
  ) {
    return null;
  }
  return `https://pisces.bbystatic.com${pathname}`;
}

function imageFilename(sourceType, productId, imageIndex) {
  if (sourceType === 'tcgplayer') return `tcgplayer-${productId}.jpg`;
  return `bestbuy-${productId}-${imageIndex}.jpg`;
}

function createPlaceholderSvg() {
  const paths = [];
  let cursor = 0;
  for (const character of PLACEHOLDER_TEXT) {
    if (character === ' ') {
      cursor += PLACEHOLDER_SPACE_ADVANCE;
      continue;
    }

    const glyph = PLACEHOLDER_GLYPHS[character];
    for (const path of glyph.paths) paths.push(`<path d="${path}" transform="translate(${cursor} 0)"/>`);
    cursor += glyph.advance;
  }

  const left = (1000 - cursor * PLACEHOLDER_SCALE) / 2;
  const top = (1000 - (PLACEHOLDER_MAX_Y - PLACEHOLDER_MIN_Y) * PLACEHOLDER_SCALE) / 2
    - PLACEHOLDER_MIN_Y * PLACEHOLDER_SCALE;
  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000">
      <rect width="100%" height="100%" fill="#ffffff"/>
      <g fill="none" stroke="#616a75" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"
        transform="translate(${left} ${top}) scale(${PLACEHOLDER_SCALE})">
        ${paths.join('')}
      </g>
    </svg>
  `);
}

async function createPlaceholderProductImage(productId, imageUrl, sourceType, imageIndex) {
  let buffer;
  try {
    buffer = await sharp(createPlaceholderSvg()).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
  } catch {
    throw new ProductImageError('Could not generate the placeholder product image');
  }

  return {
    buffer,
    filename: imageFilename(sourceType, productId, imageIndex),
    mimeType: 'image/jpeg',
    width: 1000,
    height: 1000,
    sourceUrl: imageUrl,
    isPlaceholder: true,
  };
}

export async function normalizeProductImage({
  productId,
  sourceType = 'tcgplayer',
  imageUrl: suppliedImageUrl,
  imageIndex = 1,
  fetchImpl = globalThis.fetch,
  timeoutMs = 12_000,
}) {
  if (
    sourceType === 'bestbuy'
    && (
      !/^[A-Za-z0-9]{8,32}$/.test(String(productId))
      || !Number.isInteger(imageIndex)
      || imageIndex < 1
      || imageIndex > 3
    )
  ) {
    throw new ProductImageError('The Best Buy product image reference is invalid');
  }
  if (sourceType !== 'bestbuy' && sourceType !== 'tcgplayer') {
    throw new ProductImageError('The product image source is not supported');
  }
  const imageUrl = sourceType === 'bestbuy'
    ? normalizeBestBuyImageUrl(suppliedImageUrl)
    : productImageUrl(productId);
  if (sourceType === 'bestbuy' && suppliedImageUrl && !imageUrl) {
    throw new ProductImageError('Best Buy did not provide a supported product image URL');
  }
  const usePlaceholder = () => createPlaceholderProductImage(
    productId,
    imageUrl || '',
    sourceType,
    imageIndex,
  );
  if (!imageUrl) return usePlaceholder();
  let response;
  try {
    response = await fetchImpl(imageUrl, {
      headers: { Accept: 'image/jpeg,image/png,image/webp' },
      ...(sourceType === 'bestbuy' ? { redirect: 'manual' } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return usePlaceholder();
  }

  if (!response.ok) {
    return usePlaceholder();
  }
  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
    return usePlaceholder();
  }

  let source;
  try {
    source = Buffer.from(await response.arrayBuffer());
  } catch {
    return usePlaceholder();
  }
  if (!source.length || source.length > MAX_SOURCE_BYTES) {
    return usePlaceholder();
  }

  try {
    const resized = await sharp(source, { limitInputPixels: MAX_SOURCE_PIXELS })
      .rotate()
      .resize({ width: 880, height: 880, fit: 'inside' })
      .png()
      .toBuffer({ resolveWithObject: true });
    const left = Math.floor((1000 - resized.info.width) / 2);
    const top = Math.floor((1000 - resized.info.height) / 2);
    const buffer = await sharp({
      create: {
        width: 1000,
        height: 1000,
        channels: 3,
        background: { r: 255, g: 255, b: 255 },
      },
    })
      .composite([{ input: resized.data, left, top }])
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer();

    return {
      buffer,
      filename: imageFilename(sourceType, productId, imageIndex),
      mimeType: 'image/jpeg',
      width: 1000,
      height: 1000,
      sourceUrl: imageUrl,
      isPlaceholder: false,
    };
  } catch {
    return usePlaceholder();
  }
}
