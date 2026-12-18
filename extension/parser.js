/* Read-only product extraction; do not infer missing prices. */
(function (root) {
  "use strict";
  function money(value) {
    if (typeof value === "number")
      return Number.isFinite(value) && value > 0 ? value : null;
    const s = String(value ?? "")
      .trim()
      .replace(/[\s\u00a0\u202f]/g, "")
      .replace(/(?:₽|руб\.?|RUB)$/i, "")
      .replace(",", ".");
    if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
    const n = Number(s);
    return n > 0 && Number.isFinite(n) ? n : null;
  }
  function storeFor(host) {
    return /(^|\.)ozon\.ru$/i.test(host)
      ? "ozon"
      : /(^|\.)dns-shop\.ru$/i.test(host)
        ? "dns"
        : null;
  }
  function products(value, out = []) {
    if (Array.isArray(value)) value.forEach((v) => products(v, out));
    else if (value && typeof value === "object") {
      const types = [].concat(value["@type"] || []);
      if (types.some((t) => /(?:^|\/)Product$/.test(t))) out.push(value);
      if (value["@graph"]) products(value["@graph"], out);
      if (value.mainEntity) products(value.mainEntity, out);
    }
    return out;
  }
  function structured(doc) {
    for (const script of doc.querySelectorAll(
      'script[type="application/ld+json"]',
    )) {
      try {
        for (const p of products(JSON.parse(script.textContent))) {
          if (typeof p.name !== "string" || !p.name.trim()) continue;
          const offers = [].concat(p.offers || []);
          for (const o of offers) {
            if (o.priceCurrency && o.priceCurrency !== "RUB") continue;
            const price = money(
              o.price ?? (o.lowPrice === o.highPrice ? o.lowPrice : null),
            );
            if (price)
              return {
                name: p.name,
                price,
                category: Array.isArray(p.category)
                  ? p.category.join(" / ")
                  : p.category,
              };
          }
        }
      } catch (_) {
        /* invalid JSON-LD is not a product */
      }
    }
    return null;
  }
  function first(doc, selectors) {
    for (const selector of selectors) {
      const el = doc.querySelector(selector);
      if (el) {
        const value = el.getAttribute("content") || el.textContent;
        if (value?.trim()) return value.trim();
      }
    }
    return "";
  }
  function firstPrice(doc, selectors) {
    for (const selector of selectors) {
      const el = doc.querySelector(selector);
      const n = money(el?.getAttribute("content") || el?.textContent);
      if (n !== null) return n;
    }
    return null;
  }
  function insurancePrice(doc) {
    // Only a clearly labelled, single-price insurance row. Ambiguity is unavailable.
    const prices = new Set();
    for (const el of doc.querySelectorAll(
      '[data-widget*="insurance" i], [class*="insurance" i], [data-widget*="warranty" i], [class*="insurance" i] label',
    )) {
      const t = (el.innerText || el.textContent || "").trim();
      if (t.length > 200 || !/(страхов|страхован)/i.test(t)) continue;
      if (/от\s*\d|в месяц|\/\s*мес/i.test(t)) continue;
      const matches = [
        ...t.matchAll(
          /(\d[\d \u00a0\u202f]*(?:[.,]\d{1,2})?)\s*(?:₽|руб\.?)/gi,
        ),
      ];
      if (matches.length === 1) {
        const n = money(matches[0][1]);
        if (n && n <= 10_000_000) prices.add(n);
      }
    }
    return prices.size === 1 ? [...prices][0] : null;
  }
  function extract(doc, loc) {
    const store = storeFor(loc.hostname);
    if (!store || !/^\/product\/[^/]+/i.test(loc.pathname)) return null;
    const data = structured(doc);
    const name =
      data?.name ||
      first(
        doc,
        store === "ozon"
          ? [
              '[data-widget="webProductHeading"] h1',
              "h1",
              'meta[property="og:title"]',
            ]
          : ["h1.product-card__title", "h1", 'meta[property="og:title"]'],
      );
    const currency = first(doc, [
      'meta[property="product:price:currency"]',
      '[itemprop="priceCurrency"]',
    ]);
    if (!data && currency && currency !== "RUB") return null;
    const price =
      data?.price ??
      firstPrice(
        doc,
        store === "ozon"
          ? [
              'meta[property="product:price:amount"]',
              '[itemprop="price"]',
              '[data-widget="webPrice"] [data-testid="price"]',
            ]
          : [
              'meta[property="product:price:amount"]',
              '[itemprop="price"]',
              ".product-buy__price",
            ],
      );
    if (!name || name.trim().length > 500 || !price || price > 10_000_000 ||
        Number(price.toFixed(2)) !== price)
      return null;
    const category =
      (typeof data?.category === "string"
        ? data.category.trim()
        : data?.category?.name) ||
      first(doc, [
        'meta[property="product:category"]',
        '[itemprop="category"]',
      ]) ||
      null;
    return {
      store,
      product_name: String(name).trim(),
      product_price: price,
      category: typeof category === "string" && category.trim().length <= 500 ? category.trim() || null : null,
      store_insurance_price: insurancePrice(doc),
    };
  }
  const api = { money, storeFor, products, extract };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SberFutureParser = api;
})(globalThis);
