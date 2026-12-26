# Best Buy page to Shopify Draft runbook

Use this short path when the user supplies one Best Buy URL and wants a Draft
with the page data and product images. This is an operator workflow; it does
not require importer code changes.

## Extract the listing

1. Reuse an already-shared browser tab for the URL when possible. Best Buy may
   block direct server-side page requests, so read the rendered page/structured
   data in the browser.
2. From the `Product` JSON-LD record, take `name`, `description`, `image`,
   `brand`, and offer price. Prefer `meta[name="analytics-metadata"]` product
   fields for `skuId`, `price`, and `brand`; use JSON-LD `sku`, offer price,
   and brand only as fallbacks. Use the product brand as Shopify vendor, not
   the marketplace seller.
3. Use the Best Buy page's product identifier from its URL as the image
   normalizer's `productId`. Normalize the page SKU with
   `normalizeProductSku('bestbuy', sku)`; Shopify SKU must be `BESTBUY` plus
   the Best Buy SKU exactly once.
4. Take up to the first three images from the product gallery only. Exclude
   recommendation/related-product images. Pass each URL through
   `normalizeBestBuyImageUrl`, then call `normalizeProductImage` from
   `image.js` with `sourceType: 'bestbuy'` and image indexes 1-3.
5. Require every prepared image to be non-placeholder and 1000 x 1000. The
   existing helper pads artwork onto a white canvas and contains it within
   880 x 880. If an image cannot be prepared, stop and report it rather than
   silently using a placeholder.

## Draft defaults

- Create a separate product with status `DRAFT`; do not publish it.
- Use the page title, sanitized page description, displayed price, brand/vendor,
  prefixed Best Buy SKU, and the prepared gallery images.
- Leave category, product type, theme template, tags, cost, barcode, and sales
  channel selections unset unless the user specifically requests them. Skip
  catalog-similarity and publication-suggestion queries for this fast path.
- The current Best Buy parser does not map the page UPC to Shopify barcode.
  Do not infer or add a barcode unless requested.
- Track inventory, set `inventoryPolicy: DENY`, and activate inventory with
  available quantity zero at the store's active locations.
- Reuse recently verified location IDs for the same store and session. Query
  locations once only when the target store changes or no verified IDs are
  available; do not repeat the location lookup for every item.

## Shopify write sequence

Show the user the extracted title, SKU, price, vendor, image count, and Draft /
zero-inventory behavior, then obtain one explicit confirmation for the complete
write sequence. That confirmation covers image staging and upload, Draft
creation, variant setup, inventory activation, and deleting only this new
Draft if setup fails. Do not ask for separate confirmations for each image or
mutation.

Run `shopify store auth` once before the batch with the narrow scopes needed:

```sh
shopify store auth --store <store>.myshopify.com --scopes write_products,read_products,read_locations,read_inventory,write_inventory
```

Reuse the authenticated CLI session for the whole batch. Only reauthenticate
if the CLI reports missing/expired authorization or required scopes.

Use Shopify Admin API `2026-10` and `shopify store execute` with
`--allow-mutations` for the writes:

1. Call `stagedUploadsCreate` for the prepared JPEG filenames using
   `mimeType: "image/jpeg"`, `httpMethod: "POST"`, and
   `resource: "PRODUCT_IMAGE"`. Batch the up-to-three files in one request.
2. POST each local file to its Shopify-returned staged target with the returned
   form parameters. Keep signed upload URLs and parameters local; do not print
   them.
3. Call `productCreate` with only `title`, `descriptionHtml`, `status: DRAFT`,
   `vendor`, and `media`. Each media entry uses the staged `resourceUrl`, the
   product title as `alt`, and `mediaContentType: IMAGE`.
4. Call `productVariantsBulkUpdate` for the created default variant with the
   exact page price, `inventoryPolicy: DENY`, and
   `inventoryItem: { sku: "BESTBUY<page-sku>", tracked: true }`.
5. Call `inventoryActivate` for each known active location, using a unique
   idempotency key per location. Confirm the returned available quantity is
   zero.

The validated operation shapes are already in `shopify-admin.js`; reuse them
instead of rediscovering or rewriting the GraphQL. If variant or inventory
setup fails after product creation, run the existing `productDelete` cleanup
for that new product only and report both the failure and cleanup result.

## Verify and report

- Confirm `productCreate` returned a Draft and no user errors.
- Confirm the variant response contains the prefixed SKU, exact price,
  `tracked: true`, and `inventoryPolicy: DENY`.
- Confirm image uploads returned HTTP success and zero available inventory
  was returned for every location.
- Delete the temporary image and response files after a successful import.
- Give a concise result with the Shopify Draft link, SKU, price, inventory
  status, and image upload result. Do not claim media processing is `READY`
  unless that status was actually queried.
