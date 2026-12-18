const test = require("node:test");
const assert = require("node:assert/strict");
const { money, extract } = require("../parser.js");
test("Рубли, неизвестная цена и неоднозначные суммы", () => {
  assert.equal(money("10 999,50 ₽"), 10999.5);
  for (const price of ["от 900 ₽", "800 ₽ 900 ₽", "1 000 ₽/мес", null])
    assert.equal(money(price), null);
});
test("Категория JSON-LD и отсутствие цены страховки", () => {
  const data = {
    "@type": "Product",
    name: "Монитор",
    category: { name: "Мониторы" },
    offers: { priceCurrency: "RUB", price: 7000 },
  };
  const doc = {
    querySelectorAll: (s) =>
      s.startsWith("script") ? [{ textContent: JSON.stringify(data) }] : [],
    querySelector: () => null,
  };
  const location = { hostname: "www.ozon.ru", pathname: "/product/item" };
  const product = extract(doc, location);
  assert.equal(product.category, "Мониторы");
  assert.equal(product.store_insurance_price, null);
  data.offers = { lowPrice: 5000, highPrice: 9000 };
  assert.equal(extract(doc, location), null);
});
