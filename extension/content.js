(() => {
  "use strict";
  const parser = globalThis.SberFutureParser;
  const rub = (n) =>
    typeof n === "number" && Number.isFinite(n)
      ? new Intl.NumberFormat("ru-RU", {
          style: "currency",
          currency: "RUB",
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        }).format(n)
      : "Не определено";
  let product,
    host,
    shadow,
    ui,
    signature = "",
    timer,
    version = 0,
    quoteVersion = 0,
    busy = false,
    closeCheckout;
  const risks = [
    ["damage", "Случайное повреждение"],
    ["liquid", "Попадание жидкости"],
    ["voltage", "Перепад напряжения"],
  ];
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function button(text, cls, fn) {
    const b = el("button", text, cls);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  function artwork(file) {
    const image = el("img", undefined, "art");
    image.alt = "";
    image.src = chrome.runtime.getURL("assets/" + file);
    return image;
  }
  function counter(field) {
    const count = el("div", undefined, "counter");
    const update = () => {
      count.textContent = field.value.length + " / " + field.maxLength;
    };
    field.addEventListener("input", update);
    update();
    return count;
  }
  function selected() {
    return [...ui.risks.querySelectorAll("input:checked")].map((x) => x.value);
  }
  function mode() {
    return ui.mode.value;
  }
  function request(action, payload, selectedMode = mode()) {
    return chrome.runtime
      .sendMessage({
        type: "SBER_FUTURE_REQUEST",
        action,
        payload,
        mode: selectedMode,
      })
      .then((r) => {
        if (!r?.ok) throw new Error(r?.error || "Нет ответа от расширения");
        return r.data;
      });
  }
  function payload() {
    return { ...product, selected_risks: selected() };
  }
  function status(text) {
    ui.status.textContent = text;
  }

  function showTab(name) {
    for (const [key, tab] of Object.entries(ui.nav)) {
      const active = name === key;
      ui[key].hidden = !active;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute("aria-selected", String(active));
    }
    ui.body.scrollTop = 0;
    ui.status.hidden = name === "emergency";
  }
  function resetLab() {
    version++;
    busy = false;
    ui.spinner.hidden = true;
    ui.analyze.disabled = false;
    ui.start.hidden = false;
    ui.result.replaceChildren();
    status("");
  }
  function lifestyle() {
    const chips = el("div", undefined, "chips lifestyle");
    for (const [id, title] of [
      ["daily", "Ношу с собой каждый день"],
      ["family", "Дома есть дети / животные"],
      ["stationary", "Стоит стационарно, без детей и животных"],
    ]) {
      const chip = button(title, "chip", () => {
        if (ui.life.has(id)) ui.life.delete(id);
        else if (ui.life.size < 2) ui.life.add(id);
        else {
          status("Можно выбрать до двух вариантов.");
          return;
        }
        chip.setAttribute("aria-pressed", String(ui.life.has(id)));
        resetLab();
      });
      chip.setAttribute("aria-pressed", "false");
      chips.append(chip);
    }
    return chips;
  }
  function text(value) {
    return typeof value === "string" && value.trim().length > 0;
  }
  function emergencyPanel() {
    const panel = el("section"),
      policy = el("input"),
      incident = el("textarea"),
      result = el("div"),
      notice = el("p", undefined, "status"),
      spinner = el("div", "Получаем помощь…", "spinner");
    let generation = 0;
    spinner.hidden = true;
    notice.setAttribute("role", "status");
    policy.maxLength = 120;
    incident.rows = 3;
    incident.maxLength = 300;
    function reset() {
      generation++;
      result.replaceChildren();
      notice.textContent = "";
      help.disabled = false;
      spinner.hidden = true;
      help.textContent = "Получить помощь";
    }
    const help = button("Получить помощь", "primary", async () => {
      if (!policy.value.trim() || !incident.value.trim()) {
        notice.textContent = "Заполните номер полиса и описание.";
        return;
      }
      reset();
      const token = generation;
      spinner.hidden = false;
      help.disabled = true;
      try {
        const data = await request("emergency", {
          product_name: product.product_name,
          policy_number: policy.value.trim(),
          incident_description: incident.value.trim(),
        });
        if (token !== generation || !panel.isConnected) return;
        const unsafe =
          /(?:включите|отключите|разберите|разбирайте|вскройте|выньте|вытащите|просушите|высушите|потрогайте|подключите|зарядите|возьмите|подойдите|залейте|достаньте|выдерните|прикоснитесь|снимите крышку)/iu;
        if (
          unsafe.test(data?.calm_header) ||
          data?.evidence_checklist?.some?.((item) => unsafe.test(item)) ||
          unsafe.test(data?.ready_claim_text)
        )
          throw Error(
            "Ответ требует проверки безопасности. Обратитесь к специалисту.",
          );
        if (
          !text(data?.calm_header) ||
          !Array.isArray(data.immediate_actions) ||
          data.immediate_actions.length !== 3 ||
          !data.immediate_actions.every(text) ||
          !Array.isArray(data.evidence_checklist) ||
          !data.evidence_checklist.length ||
          !data.evidence_checklist.every(text) ||
          !text(data.ready_claim_text)
        )
          throw Error("Некорректный ответ сервера");
        const steps = el("ol");
        const approved = [
          "Отойдите от повреждённой техники.",
          "Не прикасайтесь к устройству и проводам.",
          "При опасности вызовите 112 из безопасного места.",
        ];
        // Treat external instructions as untrusted. Only reviewed steps are actionable.
        const alternatives = [
          [
            "Отойдите на безопасное расстояние.",
            "Уведите людей из опасной зоны.",
            "Оставайтесь в безопасном месте, не преследуйте подозреваемых.",
          ],
          [
            "Не трогайте повреждённое устройство.",
            "Не включайте устройство.",
            "Заблокируйте доступ к учётным записям с другого устройства.",
          ],
          [
            "При угрозе жизни позвоните 112 из безопасного места.",
            "Дождитесь помощи в безопасном месте.",
            "При подозрении на кражу обратитесь в полицию.",
          ],
        ];
        let safe = true;
        data.immediate_actions.forEach((value, i) => {
          const allowed =
            value === approved[i] || alternatives[i].includes(value);
          if (!allowed) safe = false;
          steps.append(el("li", allowed ? value : approved[i]));
        });
        const draft = el("textarea");
        draft.value = data.ready_claim_text;
        draft.rows = 5;
        draft.setAttribute("aria-label", "Черновик заявления");
        const feedback = el("p");
        feedback.setAttribute("role", "status");
        const copy = button("Скопировать заявление", "primary", async () => {
          try {
            await navigator.clipboard.writeText(draft.value);
            feedback.textContent = "Заявление скопировано";
          } catch {
            draft.focus();
            draft.select();
            feedback.textContent = "Нет доступа к буферу. Нажмите Ctrl+C.";
          }
        });
        draft.oninput = () => {
          feedback.textContent = "";
          copy.disabled = !draft.value.trim();
        };
        result.append(
          el("h3", data.calm_header),
          steps,
          el("h3", "Доказательства"),
        );
        for (const item of data.evidence_checklist) {
          const label = el("label"),
            box = el("input");
          box.type = "checkbox";
          label.append(box, el("span", item));
          result.append(label);
        }
        const claim = el("details", undefined, "draft");
        claim.append(
          el("summary", "Черновик заявления"),
          draft,
          copy,
          feedback,
          el("small", "Заявление не отправляется автоматически."),
        );
        result.append(claim);

        notice.textContent =
          (mode() === "mock" || data.demo
            ? "Mock · учебный пример"
            : "Ответ API") +
          (safe ? "" : " · показаны общие меры безопасности");
        notice.scrollIntoView({ block: "start" });
      } catch (e) {
        if (token === generation) {
          notice.textContent = e.message;
          help.textContent = "Повторить запрос";
        }
      } finally {
        if (token === generation) {
          help.disabled = false;
          spinner.hidden = true;
        }
      }
    });
    panel.append(el("h2", "Опишите, что произошло"));
    for (const [field, title] of [
      [policy, "Номер полиса"],
      [incident, "Что произошло?"],
    ]) {
      const label = el("label", title);
      label.append(field);
      if (field === incident) label.append(counter(field));
      field.oninput = reset;
      panel.append(label);
    }
    panel.append(
      el(
        "p",
        "При дыме или угрозе удара током отойдите, не касайтесь техники и вызовите 112.",
        "muted",
      ),
      help,
      spinner,
      notice,
      result,
    );
    function usePolicy(number) {
      if (!policy.value) {
        policy.value = number;
        reset();
      }
    }
    return { panel, reset, usePolicy };
  }
  function row(parent, label, value) {
    const d = el("div", undefined, "detail");
    d.append(
      el("strong", label),
      el("p", typeof value === "string" && value.trim() ? value : "Нет данных"),
    );
    parent.append(d);
  }
  function isDemo(data) {
    return (
      mode() === "mock" ||
      data.source === "demo_cache" ||
      (data.demo && data.source !== "gigachat_demo_terms")
    );
  }
  function render(data) {
    if (
      !data ||
      !["covered", "not_covered", "partial"].includes(data.verdict) ||
      !text(data.human_explanation) ||
      !text(data.verdict_title) ||
      !text(data.rule_reference)
    )
      throw new Error("Некорректный формат ответа API");
    const result = ui.result;
    result.replaceChildren();
    result.append(
      el("div", data.verdict_title || "Результат", "verdict " + data.verdict),
      el("p", data.human_explanation),
    );
    row(result, "Источник", data.rule_reference);

    const score = data.need_score;
    if (
      text(score?.need_level) &&
      text(score.recommendation_title) &&
      text(score.reasoning)
    ) {
      const card = el("aside", undefined, "score");

      card.dataset.level = score.need_level;
      const levels = { low: "Низкая", medium: "Средняя", high: "Высокая" };
      if (Object.hasOwn(levels, score.need_level)) {
        const scale = el("div", undefined, "scale");
        for (const [key, value] of Object.entries(levels))
          scale.append(
            el("span", value, key === score.need_level ? "current" : ""),
          );
        card.append(
          el("small", "Необходимость защиты"),
          el("h2", levels[score.need_level]),
          scale,
        );
      }
      card.append(
        el("strong", score.recommendation_title),
        el("p", score.reasoning),
      );
      result.prepend(card);
    } else if (ui.life.size)
      result.prepend(el("p", "Оценка необходимости недоступна.", "muted"));
    const c = data.comparison;
    if (
      Number.isFinite(product.store_insurance_price) &&
      c?.store_price === product.store_insurance_price && c.store_price > 0 &&
      Number.isFinite(c.sber_price) && c.sber_price >= 0
    ) {
      const comparison = el("section", undefined, "comparison");
      const maximum = Math.max(c.sber_price, c.store_price);
      if (Number.isFinite(c.savings)) {
        comparison.append(
          artwork("saving.webp"),
          el("small", "Разница в цене"),
          el("strong", rub(c.savings), "saving"),
        );
      }
      const prices = el("div", undefined, "prices");
      for (const [label, amount] of [
        ["Полис Сбера", c.sber_price],
        ["Страховка магазина", c.store_price],
      ]) {
        row(prices, label, rub(amount));
        const track = el("div", undefined, "bartrack");
        const fill = el("div", undefined, "barfill");
        fill.style.width = (amount / maximum) * 100 + "%";
        track.setAttribute("aria-hidden", "true");
        track.append(fill);
        prices.append(track);
      }
      comparison.append(prices);
      if (text(c.summary)) comparison.append(el("p", c.summary));
      result.append(comparison);
    }
    result.append(el("h3", "Подводные камни"));
    for (const [key, title] of Object.entries({
      claim_advice: "Как описать событие",
      activation_terms: "Начало действия",
      franchise: "Франшиза",
      total_loss_and_wear: "Полная гибель и износ",
    })) {
      const item = el("details"),
        value = data.pitfalls?.[key];
      item.append(
        el("summary", title),
        el("p", text(value) ? value : "Нет данных"),
      );
      result.append(item);
    }
    const head = el("div", undefined, "resulthead");
    head.append(
      el(
        "small",
        isDemo(data)
          ? "Демонстрационный расчёт"
          : data.source === "gigachat_demo_terms"
            ? "GigaChat · учебные условия"
            : "Результат анализа",
      ),
      button("Изменить", "edit", () => {
        resetLab();
        ui.body.scrollTop = 0;
        ui.input.focus({ preventScroll: true });
      }),
    );
    result.prepend(head);
    result.append(
      button("Оформить полис", "continue", () => showTab("constructor")),
    );
    ui.start.hidden = true;
    ui.body.scrollTop = 0;
  }
  async function analyze() {
    if (busy) return;
    const situation = ui.input.value.trim();
    if (!situation) {
      status("Опишите ситуацию.");
      ui.input.focus();
      return;
    }
    if (!selected().length) {
      status("Выберите хотя бы один риск в конструкторе.");
      return;
    }
    const v = ++version;
    busy = true;
    ui.analyze.disabled = true;
    ui.start.hidden = false;
    ui.result.replaceChildren();
    ui.spinner.hidden = false;
    status(mode() === "mock" ? "Подготовка демо-ответа…" : "Запрос к серверу…");
    try {
      const data = await request("analyze", {
        ...payload(),
        user_situation: situation,
        ...(ui.life.size ? { user_lifestyle: [...ui.life] } : {}),
      });
      if (v !== version || !ui) return;
      render(data);
      if (!ui.lab.hidden) ui.result.scrollIntoView({ block: "start" });
      status(
        isDemo(data)
          ? "Демонстрационные данные, не ответ GigaChat."
          : data.source === "gigachat_demo_terms"
            ? "Ответ GigaChat по учебным условиям."
            : "Ответ сервера получен.",
      );
    } catch (e) {
      if (v === version && ui) {
        status("Ошибка: " + e.message);
        if (!ui.lab.hidden) ui.status.scrollIntoView({ block: "nearest" });
      }
    } finally {
      if (v === version && ui) {
        busy = false;
        ui.analyze.disabled = false;
        ui.spinner.hidden = true;
      }
    }
  }
  async function calculate() {
    const v = ++quoteVersion;
    ui.pricing.textContent = "";
    ui.quote.textContent = "Расчёт…";
    ui.buy.disabled = true;
    ui.policyPrice = null;
    if (!selected().length) {
      ui.quote.textContent = "Выберите хотя бы один риск";
      return;
    }
    try {
      const data = await request("calculate", {
        product_price: product.product_price,
        selected_risks: selected(),
      });
      if (v !== quoteVersion || !ui) return;
      if (!Number.isFinite(data?.sber_price) || data.sber_price < 0)
        throw new Error("Нет корректной цены");
      if (!Number.isFinite(data.base_price) || data.base_price < 0)
        throw Error("Нет базовой цены");
      ui.pricing.textContent =
        "Базовая цена " +
        rub(data.base_price) +
        " · изменение " +
        rub(data.sber_price - data.base_price);
      ui.policyPrice = data.sber_price;
      ui.quote.textContent = rub(data.sber_price);
      ui.buy.disabled = false;
    } catch (e) {
      if (v === quoteVersion && ui)
        ui.quote.textContent = "Не удалось рассчитать: " + e.message;
    }
  }
  function invalidate() {
    ui.buy.textContent = mode() === "mock" ? "Как получить PDF-полис" : "Застраховать через Сбер ID";
    ui.analyze.textContent =
      mode() === "mock"
        ? "Получить демо-оценку"
        : "Получить оценку от GigaChat";
    resetLab();
    calculate();
  }
  function mount() {
    host = el("div");
    host.id = "sber-future-extension-root";
    host.style.cssText =
      "position:fixed!important;z-index:2147483647!important;";
    document.documentElement.append(host);
    shadow = host.attachShadow({ mode: "open" });
    const css = el("link");
    css.rel = "stylesheet";
    css.href = chrome.runtime.getURL("widget.css");
    shadow.append(css);
    const launch = button("Защита техники", "launch", () => {
      panel.hidden = !panel.hidden;
      launch.setAttribute("aria-expanded", String(!panel.hidden));
      if (!panel.hidden) tabs.querySelector('[aria-selected="true"]').focus();
    });
    launch.prepend(artwork("logo.png"));
    launch.setAttribute("aria-expanded", "false");
    const panel = el("section", undefined, "panel");
    panel.hidden = true;
    panel.setAttribute(
      "aria-label",
      "Sber Future — демонстрационное расширение",
    );
    const header = el("header");
    header.append(
      el("div", "Sber Future", "brand"),
      button("×", "close", () => {
        panel.hidden = true;
        launch.setAttribute("aria-expanded", "false");
        launch.focus();
      }),
    );
    header
      .querySelector(".close")
      .setAttribute("aria-label", "Закрыть помощника");
    header.querySelector(".brand").prepend(artwork("logo.png"));
    panel.append(header);
    panel.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !shadow.querySelector("dialog[open]")) {
        panel.hidden = true;
        launch.setAttribute("aria-expanded", "false");
        launch.focus();
      }
    });
    const body = el("div", undefined, "body");
    panel.append(body);
    const title = el("h2"),
      price = el("p", undefined, "price"),
      storePrice = el("p", undefined, "muted");
    const hero = el("div", undefined, "hero");
    const headline = el("h1", "Подберём защиту для техники");
    hero.append(artwork("lab.webp"), headline, title, price, storePrice);
    const label = el("label", "Источник данных: ", "mode");
    const modeSelect = el("select");
    for (const [v, t] of [
      ["mock", "Демо / Mock"],
      ["api", "Локальный API"],
    ]) {
      const o = el("option", t);
      o.value = v;
      modeSelect.append(o);
    }
    modeSelect.setAttribute("aria-label", "Источник данных");
    label.append(modeSelect);
    header.insertBefore(label, header.lastChild);
    const tabs = el("div", undefined, "tabs");
    tabs.setAttribute("role", "tablist");
    const tabLab = button("Future Lab", "tab", () => showTab("lab")),
      tabConstructor = button("Конструктор", "tab", () =>
        showTab("constructor"),
      );
    for (const b of [tabLab, tabConstructor]) b.setAttribute("role", "tab");
    tabs.append(tabLab, tabConstructor);
    panel.insertBefore(tabs, body);
    const emergency = emergencyPanel();
    const tabEmergency = button("Случилось ЧП", "tab", () =>
      showTab("emergency"),
    );
    tabEmergency.setAttribute("role", "tab");
    tabEmergency.prepend(el("span", "SOS", "sos"));
    tabs.append(tabEmergency);
    const nav = {
      lab: tabLab,
      constructor: tabConstructor,
      emergency: tabEmergency,
    };
    tabs.onkeydown = (e) => {
      const buttons = Object.values(nav),
        i = buttons.indexOf(e.target);
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const next =
          buttons[
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? 2
                : (i + (e.key === "ArrowLeft" ? 2 : 1)) % 3
          ];
        next.click();
        next.focus();
      }
    };
    const lab = el("section");
    const start = el("div"),
      field = el("div", undefined, "field");
    field.append(el("h3", "Как используете устройство?"), lifestyle());
    lab.setAttribute("role", "tabpanel");
    field.append(el("h3", "Опишите ситуацию"));
    const chips = el("div", undefined, "chips"),
      input = el("textarea");
    input.placeholder = "Например, случайно залил ноутбук водой";
    input.setAttribute("aria-label", "Описание страховой ситуации");
    input.maxLength = 300;
    input.rows = 2;
    for (const t of ["Разбил экран", "Залил жидкостью", "Перепад напряжения"]) {
      chips.append(
        button(t, "chip", () => {
          resetLab();
          input.value = t;
          input.dispatchEvent(new Event("input"));
          input.focus();
        }),
      );
    }
    input.addEventListener("input", resetLab);
    const analyzeButton = button("Проверить ситуацию", "primary", analyze),
      spinner = el("div", "Выполняется запрос…", "spinner");
    spinner.hidden = true;
    const result = el("div", undefined, "result");
    field.append(input, counter(input), chips);
    start.append(hero, field, analyzeButton, spinner);
    lab.append(start, result);
    const constructor = el("section");
    constructor.setAttribute("role", "tabpanel");
    const builder = el("div", undefined, "hero builder"),
      builderName = el("p");
    builder.append(
      artwork("builder.webp"),
      el("h1", "Настройте защиту"),
      builderName,
    );
    constructor.append(builder, el("h3", "Страховые риски"));
    const riskBox = el("div", undefined, "risks");
    for (const [id, t] of risks) {
      const l = el("label"),
        c = el("input");
      c.type = "checkbox";
      c.value = id;
      c.checked = true;
      c.addEventListener("change", invalidate);
      l.append(c, el("span", t));
      riskBox.append(l);
    }
    const quote = el("div", undefined, "quote");
    const pricing = el("p", undefined, "muted");
    const buy = button("Застраховать через Сбер ID", "primary", () => {
      if (
        !selected().length ||
        ui.policyPrice === null ||
        signature !== JSON.stringify([location.pathname, product]) ||
        JSON.stringify(parser.extract(document, location)) !==
          JSON.stringify(product)
      ) {
        refresh();
        return;
      }
      const data = {
        ...payload(),
        ...(ui.life.size ? { user_lifestyle: [...ui.life] } : {}),
        policy_price: ui.policyPrice,
        mode: mode(),
      };
      shadow.dispatchEvent(
        new CustomEvent("sber-future:checkout", { detail: data }),
      );
      closeCheckout?.();
      closeCheckout = globalThis.SberFutureCheckout.openCheckout({
        shadow,
        data,
        el,
        button,
        rub,
        request,
        onIssued: emergency.usePolicy,
      });
    });
    buy.disabled = true;
    const total = el("div", undefined, "totalbox");
    total.append(el("small", "Стоимость полиса"), quote, pricing);
    constructor.append(
      riskBox,
      total,
      buy,
      el("p", "Учебный прототип. Реальные полисы не оформляются.", "muted"),
    );
    const st = el("p", undefined, "status");
    st.setAttribute("role", "status");
    st.setAttribute("aria-live", "polite");
    body.append(lab, constructor, emergency.panel, st);
    shadow.append(panel, launch);
    ui = {
      start,
      headline,
      builderName,
      pricing,
      life: new Set(),
      body,
      nav,
      emergency: emergency.panel,
      title,
      price,
      storePrice,
      mode: modeSelect,
      lab,
      constructor,
      tabLab,
      tabConstructor,
      risks: riskBox,
      input,
      analyze: analyzeButton,
      spinner,
      result,
      quote,
      buy,
      status: st,
      policyPrice: null,
    };
    for (const [key, tab] of Object.entries(nav)) {
      ui[key].id = key;
      ui[key].setAttribute("role", "tabpanel");
      tab.id = "tab-" + key;
      tab.setAttribute("aria-controls", key);
      ui[key].setAttribute("aria-labelledby", tab.id);
    }
    modeSelect.addEventListener("change", () => {
      emergency.reset();
      invalidate();
    });
    showTab("lab");
  }
  function refresh() {
    const p = parser.extract(document, location);
    const next = p ? JSON.stringify([location.pathname, p]) : "";
    if (next === signature && (!p || host?.isConnected)) return;
    signature = next;
    closeCheckout?.();
    closeCheckout = undefined;
    version++;
    quoteVersion++;
    busy = false;
    if (!p) {
      host?.remove();
      host = null;
      ui = null;
      product = null;
      return;
    }
    const wasOpen = host?.isConnected && ui && !ui.body.parentElement.hidden;
    const previousMode = ui?.mode.value;
    host?.remove();
    product = p;
    mount();
    if (previousMode) ui.mode.value = previousMode;
    if (wasOpen) shadow.querySelector(".launch").click();
    ui.title.title =
      ui.title.textContent =
      ui.builderName.textContent =
        p.product_name;
    const type = [p.category, p.product_name].join(" ");
    ui.headline.textContent =
      "Подберём защиту для " +
      (/ноутбук/i.test(type)
        ? "ноутбука"
        : /смартфон/i.test(type)
          ? "смартфона"
          : /монитор/i.test(type)
            ? "монитора"
            : "техники");
    ui.price.textContent = rub(p.product_price);
    ui.storePrice.textContent =
      "Страховка магазина: " + rub(p.store_insurance_price);
    invalidate();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  }
  const observer = new MutationObserver((records) => {
    if (records.some((r) => r.target !== host && !host?.contains(r.target)))
      schedule();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["content"],
  });
  window.addEventListener("popstate", schedule);
  setInterval(refresh, 2000);
  refresh();
})();
