const TCGPLAYER_HOSTS = new Set(['tcgplayer.com', 'www.tcgplayer.com']);
const BESTBUY_HOSTS = new Set(['bestbuy.com', 'www.bestbuy.com']);

export class ProductSourceInputError extends Error {
  statusCode = 400;

  constructor(message = 'Enter a valid HTTPS TCGplayer or Best Buy product URL') {
    super(message);
    this.name = 'ProductSourceInputError';
  }
}

export function parseProductSourceUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch {
    return null;
  }

  if (
    parsed.protocol !== 'https:'
    || parsed.port
    || parsed.username
    || parsed.password
  ) {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (TCGPLAYER_HOSTS.has(hostname)) {
    const match = parsed.pathname.match(/^\/product\/([1-9][0-9]{0,19})(?:\/|$)/);
    if (match) {
      return {
        type: 'tcgplayer',
        productId: match[1],
        url: `https://www.tcgplayer.com/product/${match[1]}/`,
      };
    }
  }

  if (BESTBUY_HOSTS.has(hostname)) {
    const match = parsed.pathname.match(/^\/product\/[^/]+\/([A-Za-z0-9]{8,32})\/?$/);
    if (match) {
      const productId = match[1].toUpperCase();
      return {
        type: 'bestbuy',
        productId,
        url: `https://www.bestbuy.com${parsed.pathname.replace(/\/$/, '')}`,
      };
    }
  }

  return null;
}
