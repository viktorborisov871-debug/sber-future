const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn } = require("node:child_process");
const out = process.env.SBER_SCREENSHOTS;
const apiOrigin = "http://127.0.0.1:8000";

async function withFastApi(check, { app = "mock_api:app", appDir = __dirname, env = {} } = {}) {
  const server = spawn(process.env.SBER_PYTHON || "python", [
    "-m", "uvicorn", app,
    // Avoid Proactor accept failures when the test reuses port 8000 on Windows.
    ...(process.platform === "win32" ? ["--loop", "asyncio:SelectorEventLoop"] : []),
    "--no-use-colors", "--no-access-log", "--app-dir", appDir, "--host", "127.0.0.1", "--port", "8000",
  ], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...env } });
  let output = "";
  const stopped = new Promise((resolve) => server.once("close", resolve));
  const ready = new Promise((resolve, reject) => {
    server.stderr.on("data", (chunk) => {
      output += chunk;
      if (output.includes("Uvicorn running on " + apiOrigin)) resolve();
    });
    server.once("error", reject);
    server.once("close", (code) =>
      reject(new Error("FastAPI завершился с кодом " + code + ": " + output)),
    );
  });
  let timeout;
  try {
    await Promise.race([
      ready,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("FastAPI не запустился: " + output)), 10_000);
      }),
    ]);
    await check();
  } catch (error) {
    console.error(output);
    throw error;
  } finally {
    clearTimeout(timeout);
    server.kill();
    await stopped;
  }
}

async function run(channel, executablePath) {
  const context = await chromium.launchPersistentContext("", {
    channel: executablePath ? undefined : channel,
    executablePath,
    headless: true,
    viewport: { width: 1120, height: 1000 },
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
    permissions: ["clipboard-read", "clipboard-write"],
  });
  try {
    const cdp = await context.browser().newBrowserCDPSession();
    await cdp.send("Extensions.loadUnpacked", {
      path: path.resolve(__dirname, ".."),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const screenshot = async (name) => {
      if (out) {
        fs.mkdirSync(out, { recursive: true });
        await page.screenshot({
          path: path.join(out, channel + "-" + name + ".png"),
        });
      }
    };
    const widget = page.locator("#sber-future-extension-root");
    const q = (selector) => widget.locator(selector);
    const tab = (name) => q("#tab-" + name).click();
    const product = async (host, name, price, insurance, longPage = false) => {
      await page.route("https://" + host + "/**", (route) =>
        route.fulfill({
          contentType: "text/html; charset=utf-8",
          body:
            (longPage ? '<style>body{height:8000px;min-width:1500px}</style>' : '<!DOCTYPE html>') +
            '<meta charset="utf-8"><style>body{font:18px Arial;background:#fafafa;margin:6%}h1{max-width:45%}</style><small>Тестовая карточка · ' +
            host +
            "</small><h1>" +
            name +
            '</h1><p itemprop="price">' +
            price +
            " ₽</p>" +
            (insurance
              ? '<div class="insurance">Страховка ' + insurance + " ₽</div>"
              : ""),
        }),
      );
      await page.goto("https://" + host + "/product/fixture/");
      await q(".launch").click();
      await q("#lab").waitFor();
    };
    const ozon = {
      host: "www.ozon.ru",
      store: "ozon",
      name: "Ноутбук ASUS Vivobook 15 Intel Core i5 16 ГБ 512 ГБ",
      price: 79990,
      insurance: 6200,
    };
    const dns = {
      host: "www.dns-shop.ru",
      store: "dns",
      name: "Смартфон Samsung",
      price: 39990,
      insurance: null,
    };
    const priceLabel = (price) => price?.toLocaleString("ru-RU");
    const openProduct = ({ host, name, price, insurance }) =>
      product(host, name, priceLabel(price), priceLabel(insurance));
    const analyze = q("#lab .primary");
    const situation = "Уронил технику";
    await withFastApi(async () => {
      for (const fixture of [ozon, dns]) {
        const { store, name, price, insurance } = fixture;
        await openProduct(fixture);
        await q("select").selectOption("api");
        await q("#lab textarea").fill(situation);
        const [response] = await Promise.all([
          context.waitForEvent("response", {
            predicate: (item) => item.url() === apiOrigin + "/api/future-lab/analyze"
              && item.request().method() === "POST"
              && Boolean(item.request().serviceWorker()),
            timeout: 5000,
          }),
          analyze.click(),
        ]);
        assert.equal(response.status(), 200);
        assert.equal(await response.headerValue("access-control-allow-origin"), null);
        assert.deepEqual(response.request().postDataJSON(), {
          store,
          product_name: name,
          product_price: price,
          category: null,
          store_insurance_price: insurance,
          user_situation: situation,
          selected_risks: ["damage", "liquid", "voltage"],
        });
        await widget.getByText("Ответ FastAPI Mock · " + store.toUpperCase()).waitFor();
        if (insurance === null) {
          assert.equal(await q(".comparison").count(), 0);
        } else {
          const prices = (await response.json()).comparison;
          const maximum = Math.max(prices.sber_price, prices.store_price);
          const fractions = await q(".barfill").evaluateAll(bars =>
            bars.map(bar => bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width)
          );
          assert.equal(fractions.length, 2);
          assert.ok(Math.abs(fractions[0] - prices.sber_price / maximum) < 0.001);
          assert.ok(Math.abs(fractions[1] - prices.store_price / maximum) < 0.001);
          await q(".comparison").scrollIntoViewIfNeeded();
          await screenshot("comparison");
        }
        console.log(channel, store, "POST /api/future-lab/analyze ->", response.status());
      }
    });
    await q(".edit").click();
    await analyze.click();
    await q(".status")
      .filter({ hasText: "Локальный API недоступен" })
      .waitFor();
    assert.equal(await q(".verdict").count(), 0);
    await q("select").selectOption("mock");
    await analyze.click();
    await widget.getByText("Демо: требуется проверка").waitFor();
    await page.unrouteAll({ behavior: "wait" });

    await product(ozon.host, ozon.name, priceLabel(ozon.price), priceLabel(ozon.insurance), true);
    assert.equal(await page.evaluate(() => document.compatMode), "BackCompat");
    const drag = async (target, dx, dy) => {
      const rect = await q(target).boundingBox();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
      await page.mouse.up();
    };
    const position = () => q(".panel").boundingBox();
    const before = await position();
    await drag(".brand", -170, -30);
    const moved = await position();
    assert.ok(moved.y >= 0 && Math.abs(before.y - moved.y - 30) < 2);
    assert.ok(Math.abs(before.x - moved.x - 170) < 2);
    await drag(".resize.nw", -95, 110);
    const sized = await position();
    assert.ok(Math.abs(sized.width - moved.width - 95) < 2);
    assert.ok(Math.abs(sized.height - moved.height + 110) < 2);
    await drag(".resize.se", 40, 10);
    const enlarged = await position();
    assert.ok(Math.abs(enlarged.width - sized.width - 40) < 2);
    await q(".close").click();
    await drag(".launch", -180, -100);
    assert.ok(await q(".panel").isHidden());
    await q(".launch").click();
    assert.equal((await position()).width, enlarged.width);
    await page.setViewportSize({ width: 390, height: 650 });
    await page.waitForTimeout(120);
    const small = await widget.boundingBox();
    assert.ok(small.x >= 0 && small.y >= 0 && small.x + small.width <= 390 && small.y + small.height <= 650);
    await page.setViewportSize({ width: 1120, height: 1000 });
    await page.waitForTimeout(100);
    await q(".brand").dblclick();
    assert.equal((await position()).width, before.width);
    await openProduct(ozon);
    // Ozon retains its API choice even after switching DNS to Mock.
    assert.equal(await q("select").inputValue(), "api");
    await q("select").selectOption("mock");
    const life = q(".lifestyle button");
    await life.first().click();
    await life.nth(1).click();
    await life.last().click();
    assert.equal(await q("[aria-pressed=true]").count(), 2);
    await q("#lab textarea").fill("Пролил чай на клавиатуру");
    await q("#lab .primary").click();
    await q("[data-level=high]").waitFor();
    assert.equal(await q("#lab details").count(), 4);
    await screenshot("lab");
    if (out) await q(".panel").screenshot({ path: path.join(out, channel + "-future.png") });
    await q(".edit").click();
    await life.first().click();
    await life.nth(1).click();
    assert.equal(await q(".score").count(), 0);
    assert.equal(await q("[aria-pressed=true]").count(), 0);
    await tab("constructor");
    await q(".risks input").last().uncheck();
    await q(".primary:enabled").last().waitFor({ state: "attached" });
    await q("#constructor .primary:enabled").waitFor();
    assert.match(await q(".quote").innerText(), /4\s399/);
    await screenshot("constructor");
    if (out) await q(".panel").screenshot({ path: path.join(out, channel + "-builder.png") });
    await widget.evaluate((host) =>
      host.shadowRoot.addEventListener(
        "sber-future:checkout",
        (e) => (host.dataset.checkout = JSON.stringify(e.detail)),
      ),
    );
    await q("#constructor .primary").click();
    await q(".checkout-dialog").getByText(/В Mock запросы не отправляются/).waitFor();
    assert.equal(await q(".checkout-dialog .primary").count(), 0);
    const checkout = JSON.parse(await widget.getAttribute("data-checkout"));
    await q(".checkout-dialog").getByText("Закрыть", { exact: true }).click();
    assert.deepEqual(checkout.selected_risks, ["damage", "liquid"]);
    assert.equal(checkout.policy_price, 4399);
    for (const risk of await q(".risks input").all()) await risk.uncheck();
    assert.ok(await q("#constructor .primary").isDisabled());
    await tab("emergency");
    await q("#emergency input").first().fill("TEST-123");
    await q("#emergency textarea").first().fill("Пролил чай на ноутбук");
    await q("#emergency .primary").first().click();
    await q("#emergency ol").waitFor();
    assert.equal(await q("#emergency li").count(), 3);
    assert.equal(await q("#emergency [type=checkbox]:visible").count(), 3);
    await q(".draft summary").click();
    await screenshot("draft");
    await q("#emergency textarea").last().fill("Проверенный текст");
    await q("#emergency .primary").last().click();
    await widget.getByText("Заявление скопировано").waitFor();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      "Проверенный текст",
    );
    await screenshot("emergency");
    await q("#tab-emergency").press("ArrowLeft");
    assert.ok(await q("#constructor").isVisible());
    await page
      .locator("body > h1")
      .evaluate((e) => (e.textContent = "Монитор 24 дюйма"));
    await page
      .locator("[itemprop=price]")
      .evaluate((e) => (e.textContent = "7 000 ₽"));
    await q("h2")
      .getByText("Монитор", { exact: false })
      .or(widget.getByText("Монитор 24 дюйма", { exact: true }))
      .first()
      .waitFor();
    assert.equal(await q("#emergency input").first().inputValue(), "");
    await life.last().click();
    await q("#lab textarea").fill("Перепад напряжения");
    await q("#lab .primary").click();
    await q("[data-level=low]").waitFor();
    await screenshot("monitor");
    await page.evaluate(() => history.pushState({}, "", "/catalog/"));
    await widget.waitFor({ state: "detached" });
    await page.evaluate(() => history.back());
    await q(".launch").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await openProduct(dns);
    await q("#lab textarea").fill("Экран разбит");
    await q("#lab .primary").click();
    await q(".verdict").waitFor();
    assert.equal(await q(".comparison").count(), 0);
    await screenshot("dns");
    await q(".edit").click();
    await life.first().click();
    await life.nth(1).click();
    const server = require("node:http").createServer();
    const calls = [];
    let state = "invalid";
    server.on("request", async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      calls.push({ path: req.url, payload });
      res.setHeader("content-type", "application/json");
      if (req.url.endsWith("/calculate"))
        return res.end(JSON.stringify({ sber_price: 700, base_price: 950 }));
      if (state === "invalid") return res.end("{");
      if (state === "missing") return res.end("{}");
      if (state === "error") {
        res.writeHead(503);
        return res.end("{}");
      }
      await new Promise((resolve) => setTimeout(resolve, 450));
      res.end(
        JSON.stringify(
          req.url.endsWith("/help")
            ? {
                calm_header: "Помощь",
                immediate_actions: [
                  "Отойдите на безопасное расстояние.",
                  "Включите устройство.",
                  "Дождитесь помощи в безопасном месте.",
                ],
                evidence_checklist: ["Чек"],
                ready_claim_text: "Тестовый черновик",
              }
            : {
                verdict: "partial",
                verdict_title: "Тест",
                human_explanation: "Ответ HTTP",
                rule_reference: "Тестовый пункт",
                need_score: {
                  need_level: "medium",
                  recommendation_title: "Средний уровень",
                  reasoning: "Макет",
                },
              },
        ),
      );
    });
    await new Promise((resolve, reject) =>
      server.once("error", reject).listen(8000, "127.0.0.1", resolve),
    );
    try {
      await q("select").selectOption("api");
      await analyze.click();
      await widget.getByText("не в формате JSON", { exact: false }).waitFor();
      assert.equal(await q(".score").count(), 0);
      state = "missing";
      await analyze.click();
      await widget
        .getByText("Некорректный формат ответа", { exact: false })
        .waitFor();
      state = "ok";
      await analyze.click();
      await q("#lab .spinner").waitFor();
      await q("#lab textarea").fill("Другая ситуация");
      await page.waitForTimeout(600);
      assert.equal(await q(".score").count(), 0);
      await analyze.click();
      await q("[data-level=medium]").waitFor();
      const lab = calls.find((c) => c.path.endsWith("/analyze")).payload;
      assert.deepEqual(lab.user_lifestyle, ["daily", "family"]);
      assert.equal(lab.store_insurance_price, null);
      assert.deepEqual(lab.selected_risks, ["damage", "liquid", "voltage"]);
      await tab("emergency");
      await q("#emergency input").first().fill("TEST");
      await q("#emergency textarea").first().fill("Тестовое событие");
      state = "error";
      await q("#emergency .primary").click();
      await widget.getByText("Повторить запрос").waitFor();
      state = "ok";
      await q("#emergency .primary").click();
      await q("#emergency .spinner").waitFor();
      await q("#emergency ol").waitFor();
      assert.equal(
        await widget.getByText("Включите устройство.", { exact: true }).count(),
        0,
      );
      assert.equal(calls.at(-1).path, "/api/emergency/help");
      assert.equal(calls.at(-1).payload.policy_number, "TEST");
    } finally {
      server.closeAllConnections();
      server.close();
    }
    const tempDb = fs.mkdtempSync(path.join(os.tmpdir(), "sber-future-e2e-"));
    try {
      await withFastApi(async () => {
        await page.unrouteAll({ behavior: "wait" });
        for (const [fixture, instant] of [[ozon, false], [dns, true]]) {
          await openProduct(fixture);
          await q("select").selectOption("api");
          await tab("constructor");
          await q("#constructor .primary:enabled").click().catch(async (error) => {
            console.error(await q(".quote").innerText());
            throw error;
          });
          const dialog = q(".checkout-dialog");
          await screenshot("id");
          await dialog.getByRole("button", { name: "Продолжить с демо Сбер ID" }).click();
          const pay = dialog.getByRole("button", { name: /Подтвердить демо SberPay/ });
          await screenshot("pay");
          if (instant) {
            await dialog.getByRole("checkbox").check();
            assert.ok(await pay.isDisabled());
            await dialog.getByRole("button", { name: "Начать демоосмотр" }).click();
            await page.waitForTimeout(1000);await screenshot("inspection");
            await dialog.getByText("Демоосмотр завершён.", { exact: false }).waitFor({ timeout: 20_000 });
          }
          const [issued] = await Promise.all([
            context.waitForEvent("response", {
              predicate: (response) => response.url() === apiOrigin + "/api/policy/issue",
              timeout: 7000,
            }),
            pay.click(),
          ]);
          assert.equal(issued.status(), 200);
          assert.equal(issued.request().postDataJSON().instant_activation, instant);
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            dialog.getByRole("link", { name: "Скачать PDF-полис" }).click(),
          ]);
          await screenshot(instant?"instant":"standard");
          if(out)await download.saveAs(path.join(out,channel+"-"+fixture.store+".pdf"));
          assert.match(download.suggestedFilename(), /^SBER-DEMO-.*\.pdf$/);
          assert.equal(fs.readFileSync(await download.path()).subarray(0, 5).toString(), "%PDF-");
          const policyNumber = await issued.headerValue("x-policy-number");
          await dialog.getByRole("button", { name: "Закрыть" }).click();
          await tab("emergency");
          assert.equal(await q("#emergency input").first().inputValue(), policyNumber);
          if (!instant) {
            await q(".pick-policy").click();
            await q(".policy-dialog").waitFor();
            await page.keyboard.type(policyNumber.slice(-5));
            await page.waitForTimeout(600);
            await page.keyboard.press("Enter");
            await q(".selected-policy strong").waitFor();
            assert.equal(await q(".selected-policy strong").innerText(), fixture.name);
            await q("#emergency textarea").first().fill("Уронил устройство");
            await q(".claim-form .continue").click();
            await q(".claim-result.denied").waitFor();
            assert.match(await q(".claim-result").innerText(), /защита не действовала/);
          }
          console.log(channel, fixture.store, instant ? "instant PDF PASS" : "standard PDF PASS");
        }
      }, {
        app: "app.main:app",
        appDir: path.resolve(__dirname, "../../backend"),
        env: { SBER_POLICY_DB: path.join(tempDb, "policies.sqlite3"), GIGACHAT_CREDENTIALS: "" },
      });
    } finally {
      fs.rmSync(tempDb, { recursive: true, force: true });
    }
    assert.deepEqual(errors, []);
    console.log(channel, "PASS");
  } finally {
    await context.close();
  }
}
(async () => {
  const executablePath = process.env.SBER_BROWSER_EXECUTABLE;
  if (executablePath) await run("chromium", executablePath);
  else for (const channel of ["chrome", "msedge"]) await run(channel);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
