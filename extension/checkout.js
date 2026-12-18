(() => {
  "use strict";

  function openCheckout({ shadow, data, request, el, button, rub, onIssued }) {
    const dialog = el("dialog", undefined, "checkout-dialog");
    dialog.setAttribute("aria-labelledby", "checkout-title");
    const title = el("h2", "Оформление защиты");
    title.id = "checkout-title";
    const close = button("Закрыть", "secondary", () => dialog.close());
    const heading = el("div", undefined, "checkout-header");
    heading.append(title, close);
    const note = el("p", "Демо Сбер ID и SberPay. Для PDF нужен локальный сервер.", "muted");
    if (data.mode === "mock") {
      note.textContent = "В Mock запросы не отправляются. Закройте окно, выберите «Локальный API» и дождитесь пересчёта для оформления PDF.";
      dialog.append(heading, el("p", data.product_name + " · " + rub(data.policy_price)), note);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      shadow.append(dialog);
      dialog.showModal();
      return () => dialog.remove();
    }
    const demoName = "Иванов И. И. (демо)";
    const identity = button("Продолжить с демо Сбер ID", "primary", () => {
      identity.hidden = true;
      payment.hidden = false;
      pay.focus();
    });

    const payment = el("section");
    payment.hidden = true;
    const check = el("input");
    check.type = "checkbox";
    const label = el("label", undefined, "checkout-option");
    label.append(check, el("span", "Пройти 15-секундный демоосмотр и активировать полис сегодня"));
    const progress = el("progress");
    progress.hidden = true;
    const inspectionStatus = el("p", "Стандартное ожидание — 14 дней", "muted");
    const status = el("p", undefined, "checkout-status");
    status.setAttribute("role", "status");
    const checkout_id = crypto.randomUUID();
    let inspectionId = null;
    let inspected = false;
    let submitted = false;
    let timer;
    let generation = 0;
    let pdfUrl;

    const start = button("Начать демоосмотр", "secondary", async () => {
      const current = ++generation;
      start.disabled = true;
      pay.disabled = true;
      status.textContent = "";
      inspectionStatus.textContent = "Запускаем демоосмотр…";
      try {
        const ticket = await request("inspect", { checkout_id });
        if (current !== generation) return;
        if (typeof ticket?.inspection_id !== "string" || ticket.duration_seconds !== 15)
          throw Error("Сервер вернул некорректные данные осмотра.");
        inspectionId = ticket.inspection_id;
        const started = performance.now();
        progress.max = ticket.duration_seconds;
        progress.value = 0;
        progress.hidden = false;
        function tick() {
          const remaining = ticket.duration_seconds - (performance.now() - started) / 1000;
          progress.value = Math.max(0, ticket.duration_seconds - remaining);
          if (remaining > 0) {
            const step = remaining > 10 ? "Покажите экран" :
              remaining > 5 ? "Поверните устройство" : "Покажите корпус";
            inspectionStatus.textContent = step + " · " + Math.ceil(remaining) + " с";
            return;
          }
          clearInterval(timer);
          inspected = true;
          pay.disabled = false;
          start.hidden = true;
          inspectionStatus.textContent = "Демоосмотр завершён. Активация сегодня.";
        }
        tick();
        timer = setInterval(tick, 250);
      } catch (error) {
        if (current !== generation) return;
        inspectionStatus.textContent = "Демоосмотр не начался.";
        status.textContent = error.message;
        start.disabled = false;
      }
    });
    start.hidden = true;
    check.onchange = () => {
      generation++;
      clearInterval(timer);
      inspected = false;
      inspectionId = null;
      progress.hidden = true;
      start.hidden = !check.checked;
      start.disabled = false;
      pay.disabled = check.checked;
      status.textContent = "";
      inspectionStatus.textContent = check.checked
        ? "В демо камера не используется. Дождитесь завершения таймера."
        : "Стандартное ожидание — 14 дней";
    };

    const pay = button("Подтвердить демо SberPay · " + rub(data.policy_price), "primary", async () => {
      if (submitted || (check.checked && !inspected)) return;
      submitted = true;
      check.disabled = true;
      pay.disabled = true;
      status.textContent = "Готовим PDF-полис…";
      try {
        const policy = await request("issue", {
          checkout_id,
          user_name: demoName,
          product_name: data.product_name,
          product_price: data.product_price,
          policy_price: data.policy_price,
          selected_risks: data.selected_risks,
          store: data.store,
          instant_activation: check.checked && inspected,
          inspection_id: inspectionId,
        });
        if (!dialog.open) return;
        if (!/^SBER-DEMO-[A-F0-9]{12}$/.test(policy?.policy_number) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(policy?.starts) ||
            typeof policy?.pdf !== "string" || !policy.pdf.startsWith("JVBER"))
          throw Error("Сервер вернул некорректный полис.");
        const bytes = Uint8Array.from(atob(policy.pdf), char => char.charCodeAt(0));
        pdfUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        const download = el("a", "Скачать PDF-полис", "primary checkout-download");
        download.href = pdfUrl;
        download.download = policy.policy_number + ".pdf";
        const issued=el("div",undefined,"issued");
        issued.append(el("small","Демо-оплата завершена"),el("h2","Полис оформлен"),el("strong",rub(data.policy_price)));
        payment.replaceChildren(issued,
          el("p", "Полис " + policy.policy_number),
          el("p", (check.checked ? "Активировано сегодня · " : "Начало действия · ") + policy.starts),
          download,
        );
        status.textContent = "Учебный полис готов.";
        onIssued(policy.policy_number);
        download.focus();
      } catch (error) {
        if (!dialog.open) return;
        submitted = false;
        check.disabled = false;
        pay.disabled = false;
        status.textContent = error.message;
      }
    });
    payment.append(el("p", demoName), label, start, progress, inspectionStatus, pay);
    dialog.append(heading, el("p", data.product_name + " · " + rub(data.policy_price),"payment-product"), note, identity, payment, status);
    const cleanup = () => {
      generation++;
      clearInterval(timer);
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      dialog.remove();
    };
    dialog.addEventListener("close", cleanup, { once: true });
    shadow.append(dialog);
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      cleanup();
    };
  }

  globalThis.SberFutureCheckout = { openCheckout };
})();
