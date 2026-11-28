function validPrice(value, required = false) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!text && !required) return null;
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(text) ? Number(text).toFixed(2) : undefined;
}

function priceHistory(existing, purchasePrice, sellingPrice, source = 'product') {
  const previous = Array.isArray(existing?.priceHistory) ? existing.priceHistory : [];
  const buy = purchasePrice ?? validPrice(existing?.purchasePrice);
  const sell = sellingPrice ?? validPrice(existing?.price, true);
  const unchanged = existing && buy === validPrice(existing.purchasePrice) &&
    sell === validPrice(existing.price, true);
  if (unchanged && previous.length) return previous;
  const at = new Date().toISOString();
  const baseline = existing && !previous.length ? [{ at, purchasePrice: validPrice(existing.purchasePrice),
    sellingPrice: validPrice(existing.price, true), source: 'baseline' }] : [];
  return unchanged ? baseline : [...previous, ...baseline, { at, purchasePrice: buy, sellingPrice: sell, source }];
}

function pricingTimeline(product, receipts = []) {
  const entries = (product.priceHistory || []).map(entry => ({ ...entry }));
  for (const receipt of receipts) {
    for (const line of receipt.lines || []) {
      if (Number(line.productId) !== Number(product._id)) continue;
      entries.push({ at: receipt.postedAt || receipt.receivedAt, purchasePrice: Number(line.unitCost).toFixed(2),
        sellingPrice: null, source: 'receiving', quantity: line.quantity, reference: receipt.reference });
    }
  }
  return entries.filter(entry => entry.at).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

module.exports = { validPrice, priceHistory, pricingTimeline };
