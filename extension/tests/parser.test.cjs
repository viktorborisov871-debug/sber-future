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

test("Карточка DNS, маршрут и ограничения API", () => {
  const product = { "@type": "Product", name: "Монитор", offers: { price: 18000 } };
  const doc = {
    querySelectorAll: (s) =>
      s.startsWith("script") ? [{ textContent: JSON.stringify(product) }] : [],
    querySelector: () => null,
  };
  const loc = { hostname: "www.dns-shop.ru", pathname: "/product/abc/" };
  assert.equal(extract(doc, loc).store, "dns");
  assert.equal(extract(doc, { ...loc, pathname: "/product/" }), null);
  assert.equal(extract(doc, { ...loc, hostname: "notdns-shop.ru" }), null);
  for (const price of [0, 10000001, 42.321]) {
    product.offers.price = price;
    assert.equal(extract(doc, loc), null);
  }
  product.offers.price = 18000;
  for (const name of ["   ", {}, "a".repeat(501)]) {
    product.name = name;
    assert.equal(extract(doc, loc), null);
  }
});
