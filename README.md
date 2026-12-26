# TCGplayer & Best Buy Product Importer

Public, multi-store Shopify app scaffold for importing a product from a
TCGplayer or Best Buy product page. Start an import from the app's home page,
or open a Shopify product details page and use **More actions → Import from
TCGplayer or Best Buy**. Paste a product URL, review/edit the imported fields,
and explicitly create a separate Draft product.

TCGplayer imports include the product name, description, Market Price, and
product image. The URL's numeric product ID is the default variant SKU, and
Market Price is floored to whole USD dollars. Best Buy imports use the listing's
title, description, displayed price, brand, SKU, and up to the first three
product images from its gallery. Staff can optionally enter the recommended
per-item cost and UPC/GTIN/barcode; cost is stored for profit reporting, while
barcodes help Google identify products. New products track inventory with zero
available at all active locations and overselling disabled. Valid GTIN-format
numeric barcodes are saved as GTIN, and recognizable ISBNs as ISBN. Other values
remain untyped rather than guessing between source-assigned types. Images are
contained within 880 × 880 pixels on 1000 × 1000 white canvases. If a source
image is unavailable, the importer generates and uploads a placeholder labeled
“Image coming soon”; replace it with product artwork when available.

The preview finds similar products in the current Shopify catalog using the
product title and TCGplayer's game and set breadcrumb data when available.
It suggests the most common vendor, category, product type, theme template,
tags, and sales channels. For Best Buy products, the page's brand is prefilled
as the vendor when available; otherwise catalog suggestions are used.
Category, product type, and theme template are prefilled from catalog matches
but remain editable; suggested tags and channels can be adjusted before
creation. Channel selections are inherited from similar products, while the
new product remains Draft and hidden from buyers until activated.

The TCGplayer import pipeline uses its public product-details endpoint and
image CDN rather than scraping the rendered page. Best Buy product details and
gallery images are read from its public product page. These source formats and
endpoints may change; if required product details cannot be fetched or parsed,
the importer surfaces an error instead of creating a partially populated
product. Confirm your rights and both retailers' terms before distributing this
app or reusing their product content.

## Stack

- Node.js 22, Express, Shopify Admin GraphQL API
- Embedded app home with TCGplayer and Best Buy URL import workflows
- Shopify Admin UI action extension at
  `admin.product-details.action.render` (the Product Details More actions menu)
- Shopify public OAuth with expiring offline tokens and refresh-token rotation
- PostgreSQL in production; SQLite for local development
- Railway-compatible web service

## Development setup

1. Use Node.js 22 and install dependencies with `npm ci`.
2. Create an app in Shopify Dev Dashboard under your Partner organization. In
   the distribution card, choose **Public distribution** if this app is meant
   for App Store review. Shopify says this choice cannot be changed later.
3. Configure the app's public URL, OAuth callback, `read_products`,
   `write_products`, `read_locations`, `read_inventory`, `write_inventory`,
   `read_publications`, and `write_publications` scopes, and the Admin action
   extension in the Dev Dashboard / Shopify CLI configuration.
   The production app URL must not contain the word `Shopify`.
4. Copy `.env.example` to `.env` and set `SHOPIFY_API_KEY`,
   `SHOPIFY_API_SECRET`, `APP_URL`, and a local `SQLITE_PATH`. `APP_URL` is the
   public origin (no `/app` suffix); it must be reachable over HTTPS for
   Shopify OAuth and extension API calls.
5. Run `npm run dev` for the web service. Use a public HTTPS tunnel for local
   development and set the matching `APP_URL` and OAuth callback URL.
6. Run `npm run shopify:dev` to preview the app and extension on a development
   store. The app must be installed with all product, inventory, location, and
   publication scopes.

The OAuth callback is `${APP_URL}/auth/callback`. The product action calls the
same app origin using Shopify's signed OpenID Connect ID token; the backend
validates the token and refreshes the store's expiring offline access token
before calling Shopify. If the app has no saved session after install or
reinstall, its bootstrap page loads App Bridge and starts OAuth with a
top-level navigation rather than assigning `window.top.location` inside the
sandboxed iframe.

## Tests and checks

```sh
npm test
npm run lint
npm run shopify:deploy
```

`npm run shopify:deploy` requires a linked Shopify CLI app and an authenticated
Partner account. No Shopify credentials or store access are included in this
repository.

## Local PostgreSQL development

The local server defaults to `postgresql:///tcgplayer_importer_local?host=/tmp`.
Homebrew PostgreSQL on macOS uses the `/tmp` Unix socket; peer authentication
ties database access to the current macOS account without a stored DB password.
Create that database before starting the server. Keep local credentials in the
ignored `.env` file and do not copy Railway environment variables into it.
Non-production configuration rejects database URLs that do not use the local
PostgreSQL Unix socket.

The PostgreSQL integration test is opt-in and accepts only the local
`tcgplayer_importer_test` database:

```sh
createdb tcgplayer_importer_test
SHOPIFY_IMPORTER_TEST_DATABASE_URL=postgresql:///tcgplayer_importer_test?host=/tmp npm test
```

The tests use no live Shopify, TCGplayer, Best Buy, or other external API calls.

## Production and App Store launch

Deploy this repository as a Railway web service with a PostgreSQL database.
Set `NODE_ENV=production`, `APP_URL`, `SHOPIFY_API_KEY`,
`SHOPIFY_API_SECRET`, and `DATABASE_URL`; Railway supplies `PORT`. Update
`client_id` in `shopify.app.toml` to the Shopify Dev Dashboard Client ID. The
app and callback URLs are configured for
`https://tcgpimporter.pandorasdeckbox.com`; keep these in sync with the Dev
Dashboard if the domain changes. Then run `npm run shopify:deploy`.

The app requires `read_products` to find similar catalog items,
`read_locations`, `read_inventory`, and `write_inventory` to track inventory
and set available quantities to zero at active locations, and `read_publications` and
`write_publications` to suggest and apply sales-channel selections. New
products are configured to deny overselling. Reauthorize existing
installations after adding these scopes. Shopify may return only a `write_*`
scope because it also grants the matching `read_*` access; the OAuth scope
check treats that write grant as satisfying its corresponding read scope.

The app subscribes to `app/uninstalled` and Shopify's three mandatory privacy
compliance topics. It stores only the shop domain and OAuth tokens, not
customer records. Webhook handlers accept the root paths and the `/app`
application-URL-prefixed paths, verify `X-Shopify-Hmac-Sha256` against the raw
request body, and return `401` for invalid signatures. Before App Store review,
complete the Partner listing,
privacy policy, support/emergency contact information, automated checks, and
Shopify review submission. The app's use of TCGplayer and Best Buy product
descriptions and artwork should be disclosed and supported by appropriate
permissions.
