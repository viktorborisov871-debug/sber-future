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
  const modeKey = "sber-future.source";
  let preferredMode;
  try {
    preferredMode = sessionStorage.getItem(modeKey);
  } catch {
    // Keep the in-memory preference if the store blocks session storage.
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
    if (name === "emergency") ui.updateClaimMode();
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
  function policyPicker(onPick, manual) {
    const dialog = el("dialog", undefined, "policy-dialog");
    dialog.setAttribute("aria-label", "Мои демополисы");
    const shell = el("div");
    dialog.append(shell);
    const root = shell.attachShadow({ mode: "closed" });
    const css = el("link");
    css.rel = "stylesheet";
    css.href = chrome.runtime.getURL("widget.css");
    const box = el("section", undefined, "picker");
    const top = el("div", undefined, "picker-line");
    const close = button("Закрыть", "secondary", () => dialog.close());
    top.append(el("strong", "Мои демополисы"), close);
    const search = el("input");
    search.type = "search";
    search.maxLength = 100;
    search.placeholder = "Товар, магазин или часть номера";
    search.setAttribute("aria-label", search.placeholder);
    const note = el("small"), list = el("div"), nav = el("div", undefined, "picker-line");
    note.setAttribute("role", "status");
    let seq = 0, delay, page = 1;
    const prev = button("← Назад", "secondary", () => load(page - 1));
    const next = button("Далее →", "secondary", () => load(page + 1));
    const count = el("span");
    nav.append(prev, count, next);
    box.append(top, search, note, list, nav, button("Ввести номер вручную", "secondary", () => {
      dialog.close();
      manual();
    }));
    root.append(css, box);
    shadow.append(dialog);
    function invalidate() {
      seq++;
      clearTimeout(delay);
      list.replaceChildren();
      nav.hidden = true;
      note.textContent = "Ищем полисы…";
    }
    async function load(n) {
      invalidate();
      const token = seq;
      try {
        const data = await request("policies", {
          store: product.store, product_name: product.product_name, query: search.value.trim(), page: n,
        });
        if (seq !== token || !dialog.open) return;
        page = data.page;
        note.textContent = data.total ? "Найдено полисов · " + data.total :
          search.value ? "Совпадений нет. Попробуйте последние цифры номера." : "На этом компьютере пока нет полисов.";
        for (const item of data.items) {
          const pick = button(undefined, "picker-item", () => {
            dialog.close();
            onPick(item);
          });
          const name = el("strong", item.product_name);
          name.title = item.product_name;
          const caption = el("small", (item.store || "").toUpperCase() + " · " + item.number);
          pick.append(name, caption, el("span", policyTiming(item) + (item.current ? " · Этот товар" : ""), item.status));
          if (Number.isFinite(item.remaining_limit)) pick.append(el("small", balanceText(item)));
          list.append(pick);
        }
        count.textContent = page + " / " + data.pages;
        nav.hidden = data.pages <= 1;
        prev.disabled = page <= 1;
        next.disabled = page >= data.pages;
      } catch (e) {
        if (token === seq) note.textContent = "Список недоступен. Проверьте локальный API или введите номер вручную.";
      }
    }
    search.oninput = () => {
      invalidate();
      delay = setTimeout(() => load(1), 180);
    };
    search.onkeydown = (e) => {
      if (e.key === "Enter" && list.firstChild) list.firstChild.click();
    };
    dialog.onclose = invalidate;
    return (e) => {
      if (!e.isTrusted || mode() !== "api") return;
      search.value = "";
      dialog.showModal();
      search.focus();
      load(1);
    };
  }
  function policyTiming(item) {
    const date = (iso) => iso.split("-").reverse().join(".");
    if (item.status === "pending") return "Начнёт действовать " + date(item.starts);
    if (item.status === "expired") return "Истёк " + date(item.ends);
    return "Действует до " + date(item.ends);
  }
  function balanceText(item) {
    return item.remaining_limit === 0 ? "Лимит исчерпан · 0 ₽" :
      "Остаток по полису — " + rub(item.remaining_limit) + " из " + rub(item.limit);
  }
  function claimForm(policy, incident, insured, updateBalance) {
    const area = el("section", undefined, "claim-form");
    const day = el("input"), cost = el("input"), broken = el("input");
    const output = el("div");
    output.setAttribute("role", "status");
    const hint = el("small", "Для подачи заявления выберите «Локальный API» вверху.");
    const fields = el("div");
    day.type = "date";
    day.value = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date());
    cost.type = "number";
    cost.min = "0.01";
    cost.max = "10000000";
    cost.step = "0.01";
    cost.placeholder = "Если известна, например 12 000";
    broken.type = "checkbox";
    const send = button("Отправить демозаявление", "continue", submit);
    fields.append(el("p", "В заявление войдут номер полиса, товар, описание из поля «Что произошло?» и данные ниже. Черновик и список доказательств остаются у вас.", "muted"));
    for (const [field, caption] of [[day, "Дата события (Москва)"], [cost, "Стоимость ремонта, ₽"]]) {
      const label = el("label", caption);
      label.append(field);
      fields.append(label);
    }
    const diagnosis = el("label");
    diagnosis.append(broken, el("span", "Сервис признал ремонт невозможным"));
    fields.append(diagnosis, el("small", "Только учебные данные. Описание получит GigaChat. Заявление сохраняется на этом компьютере и не уходит страховщику."), send, output);
    area.append(el("h3", "Заявление по полису"), hint, fields);
    let version = 0;
    function reset() {
      version++;
      output.replaceChildren();
      output.className = "";
      send.disabled = false;
      send.textContent = "Отправить демозаявление";
      cost.disabled = broken.checked;
    }
    fields.addEventListener("input", reset);
    function updateMode() {
      fields.hidden = mode() !== "api";
      hint.hidden = !fields.hidden;
    }
    async function submit() {
      reset();
      if (!policy.value.trim() || !incident.value.trim() || !day.value) {
        output.textContent = "Укажите номер полиса, описание и дату события.";
        return;
      }
      if (!broken.checked && !cost.checkValidity()) {
        output.textContent = "Укажите от 0,01 до 10 000 000 ₽ или оставьте поле пустым.";
        return;
      }
      const token = version;
      const repair = broken.checked || !cost.value ? null : cost.valueAsNumber;
      send.disabled = true;
      send.textContent = "Проверяем полис и обстоятельства…";
      try {
        const data = await request("claim", {
          policy_number: policy.value.trim(),
          product_name: insured().product_name,
          store: insured().store || product.store,
          incident_description: incident.value.trim(),
          incident_date: day.value,
          repair_cost: repair,
          irreparable: broken.checked,
        });
        if (token !== version || !area.isConnected) return;
        const titles = {
          approved: "Ремонт одобрен",
          denied: "Отказ в возмещении",
          needs_information: "Нужны уточнения",
          review: "Нужна ручная проверка",
        };
        if (data?.demo !== true || !Object.hasOwn(titles, data.status) ||
            !text(data.claim_number) || !text(data.reason) ||
            (data.status === "approved" && ![repair, data.limit, data.deductible, data.reimbursement].every(Number.isFinite)))
          throw Error("Ответ сервера неполный. Повторите отправку.");
        output.className = "claim-result " + data.status;
        output.append(el("small", "Демо · зарегистрировано " + data.claim_number),
          el("h3", titles[data.status]), el("p", data.reason));
        if (data.status === "approved") {
          output.append(el("strong", "На ремонт — " + rub(data.reimbursement)),
            el("p", "Ремонт " + rub(repair) + " · лимит " + rub(data.limit) + " · франшиза " + rub(data.deductible)),
            el("small", "Учитываем франшизу и ограничиваем возмещение доступным остатком."));
        } else if (data.status === "denied") {
          output.append(el("strong", "Возмещение — 0 ₽"));
        }
        if (Number.isFinite(data.remaining_limit)) {
          output.append(el("p", balanceText(data)));
          updateBalance(data);
        }
        if (text(data.reference)) output.append(el("p", data.reference, "muted"));
        output.append(el("small", "Учебная оценка. Реальной выплаты нет."));
        send.textContent = "Для повторной оценки измените данные";
        output.scrollIntoView({ block: "nearest" });
      } catch (e) {
        if (token !== version) return;
        output.textContent = e.message;
        send.disabled = false;
        send.textContent = "Повторить отправку";
      }
    }
    return { area, reset, updateMode };
  }
  function emergencyPanel() {
    const panel = el("section"),
      policy = el("input"),
      incident = el("textarea"),
      result = el("div"),
      notice = el("p", undefined, "status"),
      spinner = el("div", "Получаем помощь…", "spinner");
    let selectedPolicy = null;
    const insured = () => selectedPolicy || product;
    const form = claimForm(policy, incident, insured, (data) => {
      if (selectedPolicy) selectedPolicy.remaining_limit = data.remaining_limit;
      balance.textContent = balanceText(data);
      selectedInfo.append(balance);
    });
    const balance = el("p");
    const selectedInfo = el("div", undefined, "selected-policy");
    function selectPolicy(item) {
      selectedPolicy = item;
      selectedInfo.replaceChildren();
      if (item) {
        selectedInfo.append(el("strong", item.product_name), el("small", policyTiming(item), item.status));
          if (Number.isFinite(item.remaining_limit)) {
            balance.textContent = balanceText(item);
            selectedInfo.append(balance);
          }
      }
      form.reset();
      reset();
    }
    const choose = button("Мои полисы", "pick-policy", policyPicker((item) => {
      policy.value = item.number;
      selectPolicy(item);
      incident.focus();
    }, () => {
      policy.focus();
      policy.select();
    }));
    const updateMode = form.updateMode;
    form.updateMode = () => {
      updateMode();
      choose.hidden = mode() !== "api";
    };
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
          product_name: insured().product_name,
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
            "Запишите, где устройство было у вас в последний раз.",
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
            "Свяжитесь со службой находок.",
            "Сообщите сервису, какая жидкость попала на устройство.",
            "Запишите время сбоя и сохраните уведомление об аварии.",
            "Запишите высоту падения и тип поверхности.",
            "Опишите, где на экране появилось повреждение.",
            "Уточните в сервисе стоимость диагностики и ремонта.",
            "Запишите, когда вы впервые заметили проблему.",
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
        );
        if (text(data.follow_up) && !unsafe.test(data.follow_up)) {
          const advice = el("div", undefined, "sos-advice");
          advice.append(el("strong", "Что уточнить в заявлении"), el("p", data.follow_up),
            button("Дополнить описание", "secondary", () => incident.focus()));
          result.append(advice);
        }
        result.append(el("h3", "Что подготовить"));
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
            : "Памятка по вашему описанию") +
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
      if (field === policy) {
        policy.placeholder = "Или введите номер";
        const line = el("div", undefined, "policy-line");
        line.append(label, choose);
        label.append(field);
        panel.append(line, selectedInfo);
        field.oninput = () => selectPolicy(null);
        continue;
      }
      label.append(field);
      if (field === incident) label.append(counter(field));
      field.oninput = () => { reset(); form.reset(); };
      panel.append(label);
    }
    panel.append(
      el(
        "p",
        "При дыме или угрозе удара током отойдите, не касайтесь техники и вызовите 112.",
        "muted",
      ),
      help,
      el("small", "Подсказки и список документов. Для решения отправьте заявление ниже.", "muted"),
      spinner,
      notice,
      result,
      form.area,
    );
    function usePolicy(number) {
      if (!policy.value || policy.dataset.issued === policy.value) {
        policy.value = number;
        policy.dataset.issued = number;
        selectPolicy(null);
      }
    }
    async function suggestPolicy() {
      if (mode() !== "api" || policy.value || incident.value) return;
      const token = generation;
      try {
        const data = await request("policies", {
          store: product.store, product_name: product.product_name, query: "", page: 1,
        });
        if (token !== generation || !panel.isConnected || panel.hidden || policy.value ||
            incident.value || mode() !== "api" || shadow.activeElement === policy) return;
        const active = data.items.filter((item) => item.current && item.status === "active" && item.remaining_limit !== 0);
        // All active matches sort first, so one match on page one means exactly one overall.
        if (active.length === 1) {
          policy.value = active[0].number;
          selectPolicy(active[0]);
        }
      } catch {
        // Manual entry remains available if the local list cannot be loaded.
      }
    }
    return { panel, reset, usePolicy, form, suggestPolicy };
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
  // Anchor the window to the launcher when opening, closing or changing products.
  let placement, detachWindow, interacting = false;
  function movableWindow(root, panel, header, launch) {
    const surface = panel.parentElement;
    const modeLabel = header.querySelector(".mode");
    const picker = modeLabel.querySelector("select");
    const gap = 8;
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
    function bounds() {
      // In quirks mode the root element can be as tall as the entire catalog.
      const viewport = document.compatMode === "BackCompat" ? document.body : document.documentElement;
      const width = Math.min(window.innerWidth, viewport?.clientWidth || window.innerWidth);
      const height = Math.min(window.innerHeight, viewport?.clientHeight || window.innerHeight);
      return { right: width - gap, bottom: height - gap };
    }
    function fit() {
      if (!placement || !root.isConnected) return;
      const { right, bottom } = bounds();
      const w = Math.max(1, right - gap);
      const h = Math.max(1, bottom - gap - launch.offsetHeight - 12);
      if (placement.width) panel.style.width = Math.min(w, placement.width) + "px";
      if (placement.height) {
        panel.style.maxHeight = h + "px";
        panel.style.height = Math.min(h, placement.height) + "px";
      }
      const x = clamp(placement.right, root.offsetWidth + gap, right);
      const y = clamp(placement.bottom, root.offsetHeight + gap, bottom);
      root.style.right = right + gap - x + "px";
      root.style.bottom = bottom + gap - y + "px";
    }
    function resetPosition() {
      placement = undefined;
      root.style.right = root.style.bottom = "";
      panel.style.width = panel.style.height = panel.style.maxHeight = "";
    }
    const hint = "Перетащите окно. Двойной щелчок вернёт исходный размер и положение.";
    header.querySelector(".brand").title = hint;
    launch.title = "Нажмите, чтобы открыть или свернуть. Потяните, чтобы переместить.";
    header.addEventListener("dblclick", (e) => {
      if (!e.target.closest("button, label, select")) resetPosition();
    });
    let drag, moved = false, frame = 0;
    function paint() {
      frame = 0;
      if (!drag || !moved) return;
      if (drag.edge) {
        fit();
        return;
      }
      // Move the existing layer. Commit layout coordinates only on release.
      const dx = placement.right - drag.rect.right;
      const dy = placement.bottom - drag.rect.bottom;
      surface.style.transform = "translate3d(" + dx + "px," + dy + "px,0)";
    }
    function finish() {
      if (!drag) return;
      cancelAnimationFrame(frame);
      frame = 0;
      drag.node.classList.remove("moving");
      drag = null;
      interacting = false;
      surface.style.transform = surface.style.willChange = "";
      modeLabel.removeAttribute("data-drag-label");
      if (moved) fit();
      schedule();
    }
    function handle(node, edge = "") {
      node.addEventListener("pointerdown", (e) => {
        if (!e.isPrimary || e.button !== 0 || drag ||
            (node === header && e.target.closest("button, label, select"))) return;
        moved = false;
        drag = { node, edge, limit: bounds(), id: e.pointerId, x: e.clientX, y: e.clientY,
          rect: root.getBoundingClientRect(), extra: root.offsetHeight - panel.offsetHeight };
        node.setPointerCapture(e.pointerId);
        interacting = true;
        if (!edge) surface.style.willChange = "transform";
      });
      node.addEventListener("pointermove", (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        if (!moved && !edge) {
          node.classList.add("moving");
          // A native select can force layout on every transform in Chromium.
          if (!panel.hidden) modeLabel.dataset.dragLabel = picker.selectedOptions[0].text;
        }
        moved = true;
        const r = drag.rect, limit = drag.limit;
        if (!edge) {
          placement = { ...placement,
            right: clamp(r.right + dx, gap + r.width, limit.right),
            bottom: clamp(r.bottom + dy, gap + r.height, limit.bottom) };
        } else {
          const minW = Math.min(340, r.width), minH = Math.min(270 + drag.extra, r.height);
          const left = edge.includes("w") ? clamp(r.left + dx, gap, r.right - minW) : r.left;
          const top = edge.includes("n") ? clamp(r.top + dy, gap, r.bottom - minH) : r.top;
          const right = edge.includes("e") ? clamp(r.right + dx, left + minW, limit.right) : r.right;
          const bottom = edge.includes("s") ? clamp(r.bottom + dy, top + minH, limit.bottom) : r.bottom;
          placement = { right, bottom, width: right - left, height: bottom - top - drag.extra };
        }
        if (!frame) frame = requestAnimationFrame(paint);
      });
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
        node.addEventListener(type, (e) => {
          if (drag?.id === e.pointerId) finish();
        });
      }
    }
    launch.addEventListener("click", (e) => {
      if (moved && e.detail) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    handle(launch);
    handle(header);
    for (const edge of ["n", "s", "e", "w", "nw", "ne", "sw", "se"]) {
      const grip = el("div", undefined, "resize " + edge);
      grip.title = "Изменить размер";
      panel.append(grip);
      handle(grip, edge);
    }
    const resize = new ResizeObserver(() => {
      if (!drag) fit();
    });
    resize.observe(root);
    function onResize() {
      if (drag) finish();
      fit();
    }
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", finish);
    fit();
    return () => {
      resize.disconnect();
      finish();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", finish);
    };
  }
  function mount() {
    host = el("div");
    host.id = "sber-future-extension-root";
    host.style.cssText =
      "position:fixed!important;z-index:2147483647!important;width:max-content!important;";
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
    if (preferredMode === "api" || preferredMode === "mock") modeSelect.value = preferredMode;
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
    const tabEmergency = button("Случилось ЧП", "tab", (event) => {
      showTab("emergency");
      if (event.isTrusted) emergency.suggestPolicy();
    });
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
    const surface = el("div", undefined, "window-surface");
    surface.append(panel, launch);
    shadow.append(surface);
    detachWindow = movableWindow(host, panel, header, launch);
    ui = {
      start,
      headline,
      builderName,
      pricing,
      life: new Set(),
      body,
      nav,
      emergency: emergency.panel,
      updateClaimMode: emergency.form.updateMode,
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
      preferredMode = modeSelect.value;
      try {
        sessionStorage.setItem(modeKey, preferredMode);
      } catch {
        // Navigation within the current document still retains the selection.
      }
      emergency.reset();
      emergency.form.reset();
      emergency.form.updateMode();
      invalidate();
    });
    showTab("lab");
  }
  function refresh() {
    if (interacting && host?.isConnected) return;
    const p = parser.extract(document, location);
    const next = p ? JSON.stringify([location.pathname, p]) : "";
    if (next === signature && (!p || host?.isConnected)) return;
    signature = next;
    detachWindow?.();
    detachWindow = undefined;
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
