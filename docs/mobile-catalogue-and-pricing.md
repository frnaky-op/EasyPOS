# Mobile catalogue and product pricing

## Add a product without a manufacturer code

In **Catalogue → New product**, tap **Generate a QR code for this product**. EasyPOS proposes a unique internal code beginning with `EP` and shows its QR image. Complete the product name, category, purchase price, selling price, and stock, then save. The code remains on the product record. Open the product later to see its QR again. On desktop, the product sheet can download the QR as a PNG for printing.

## Purchase and selling prices

New product forms request both an initial purchase price and a selling price. Older products can still be edited without an initial purchase price. The product sheet shows a price chart with product price changes and the unit costs recorded in supplier receipts. Existing records are not rewritten.

## Product photos

Phone and desktop forms resize selected photos to at most 1400 pixels on the longest side and encode them as JPEG before upload. The server still enforces a 2 MB limit. Phone product images load as they approach the screen and are stored in a bounded local cache. Replacing a photo changes its image URL version, so the new image is fetched instead of the previous cached image.

## Suppliers on mobile

The mobile supplier dropdown uses the desktop supplier directory. Choose a listed supplier or **Enter another supplier**. A new name becomes available in the directory after the product is saved.
