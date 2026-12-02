import sharp from 'sharp';

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 40_000_000;

export class ProductImageError extends Error {
  statusCode = 502;

  constructor(message = 'Could not prepare the TCGplayer product image') {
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

async function createPlaceholderProductImage(productId, imageUrl) {
  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000">
      <rect width="100%" height="100%" fill="#ffffff"/>
      <text x="50%" y="50%" fill="#616a75" font-family="Arial, Helvetica, sans-serif"
        font-size="56" font-weight="600" text-anchor="middle" dominant-baseline="middle">
        Image coming soon
      </text>
    </svg>
  `);

  let buffer;
  try {
    buffer = await sharp(svg).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
  } catch {
    throw new ProductImageError('Could not generate the placeholder product image');
  }

  return {
    buffer,
    filename: `tcgplayer-${productId}.jpg`,
    mimeType: 'image/jpeg',
    width: 1000,
    height: 1000,
    sourceUrl: imageUrl,
    isPlaceholder: true,
  };
}

export async function normalizeProductImage({
  productId,
  fetchImpl = globalThis.fetch,
  timeoutMs = 12_000,
}) {
  const imageUrl = productImageUrl(productId);
  const usePlaceholder = () => createPlaceholderProductImage(productId, imageUrl);
  let response;
  try {
    response = await fetchImpl(imageUrl, {
      headers: { Accept: 'image/jpeg,image/png,image/webp' },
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
      filename: `tcgplayer-${productId}.jpg`,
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
