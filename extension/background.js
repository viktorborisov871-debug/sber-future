"use strict";
const API = "http://127.0.0.1:8000";
const API_TIMEOUT_MS = 60_000;
const paths = {
  emergency: "/api/emergency/help",
  claim: "/api/emergency/claims",
  policies: "/api/policy/search",
  analyze: "/api/future-lab/analyze",
  calculate: "/api/policy/calculate",
  inspect: "/api/policy/inspection",
  issue: "/api/policy/issue",
};
function mock(action, p) {
  if (action === "emergency")
    return {
      calm_header: "Сначала позаботьтесь о безопасности",
      immediate_actions: [
        "Отойдите от повреждённой техники.",
        "Не прикасайтесь к устройству и проводам.",
        "При опасности вызовите 112 из безопасного места.",
      ],
      evidence_checklist: [
        "Фото повреждений, если это безопасно",
        "Документ о покупке",
        "Копия полиса",
      ],
      ready_claim_text:
        "Прошу рассмотреть заявление по полису " +
        p.policy_number +
        ". Устройство: " +
        p.product_name +
        ". Описание со слов заявителя: " +
        p.incident_description,
    };
  const stationary = p.user_lifestyle?.includes("stationary");
  const need_score = stationary
    ? {
        need_level: "low",
        recommendation_title: "Можно отказаться от защиты",
        reasoning:
          "В этом примере устройство редко перемещают. Сопоставьте цену полиса с возможными расходами.",
      }
    : {
        need_level: "high",
        recommendation_title: "Рассмотрите защиту",
        reasoning:
          "Демонстрационный пример для переносной техники. Сравните условия покрытия с тем, что для вас важно.",
      };
  // Integer kopecks and basis points match the server's ROUND_HALF_UP.
  const rates = { damage: 300, liquid: 250, voltage: 150 };
  const kopecks = Math.round(p.product_price * 100);
  const premium = (rate) => Math.round((kopecks * rate) / 1_000_000);
  const base_price = premium(700);
  const sber_price = premium(p.selected_risks.reduce((sum, risk) => sum + rates[risk], 0));
  if (action === "calculate")
    return { sber_price, base_price, discount_amount: base_price - sber_price };
  // This is a UI fixture, not a model response or an actual coverage decision.
  const store_price = p.store_insurance_price ?? null;
  return {
    need_score,
    verdict: "partial",
    verdict_title: "Демо: требуется проверка",
    human_explanation:
      "Это демонстрационный ответ для проверки интерфейса. Реальные условия определяются только сервером по документам.",
    rule_reference: "Демо — ссылка на реальные правила отсутствует",
    pitfalls: {
      claim_advice:
        "Укажите фактические дату, время и обстоятельства происшествия.",
      activation_terms: "Срок активации уточняется по правилам полиса.",
      franchise: "Размер франшизы уточняется по правилам полиса.",
      total_loss_and_wear:
        "Порог полной гибели и износ уточняются по правилам.",
    },
    comparison: {
      sber_price,
      store_price,
      savings: store_price === null ? null : store_price - sber_price,
      summary: "Демонстрационный тариф; не является предложением страховщика.",
    },
  };
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "SBER_FUTURE_REQUEST") return false;
  let url;
  try {
    url = new URL(sender.url);
  } catch (_) {
    return false;
  }
  if (
    url.protocol !== "https:" ||
    !/(^|\.)(ozon\.ru|dns-shop\.ru)$/.test(url.hostname)
  )
    return false;
  const { action, payload, mode } = message;
  const checkoutAction = action === "inspect" || action === "issue";
  const emergencyValid = [
    "product_name",
    "policy_number",
    "incident_description",
  ].every((key) => typeof payload?.[key] === "string" && payload[key].trim());
  if (
    !Object.hasOwn(paths, action) ||
    !payload ||
    (checkoutAction
      ? mode !== "api" || typeof payload.checkout_id !== "string"
      : action === "policies"
      ? mode !== "api" || typeof payload.product_name !== "string"
      : action === "claim"
      ? mode !== "api" || !emergencyValid || !payload.incident_date
      : action === "emergency"
      ? !emergencyValid
      : !Number.isFinite(payload.product_price) ||
        payload.product_price <= 0 ||
        !Array.isArray(payload.selected_risks) ||
        !payload.selected_risks.length ||
        payload.selected_risks.some(
          (r) => !["damage", "liquid", "voltage"].includes(r),
        ))
  ) {
    sendResponse({ ok: false, error: "Некорректный запрос" });
    return false;
  }
  (async () => {
    try {
      if (mode === "mock") {
        sendResponse({ ok: true, data: mock(action, payload), source: "mock" });
        return;
      }
      if (mode !== "api") throw new Error("Неизвестный режим");
      let response;
      const signal = AbortSignal.timeout(API_TIMEOUT_MS);
      try {
        response = await fetch(API + paths[action], {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          credentials: "omit",
          redirect: "error",
          signal,
        });
        if (!response.ok) {
          const error = await response.json().catch(() => null);
          if (action === "claim") {
            if (typeof error?.detail === "string") throw new Error(error.detail);
            throw new Error(response.status === 422
              ? "Проверьте поля заявления."
              : "Не удалось получить решение. Повторите отправку с теми же данными.");
          }
          const detail = typeof error?.detail === "string" ? " " + error.detail : "";
          throw new Error("Локальный API вернул HTTP " + response.status + "." + detail);
        }
        let data;
        if (action === "issue") {
          if (!response.headers.get("content-type")?.startsWith("application/pdf"))
            throw new Error("Сервер не вернул PDF-полис.");
          const bytes = new Uint8Array(await response.arrayBuffer());
          let binary = "";
          for (let start = 0; start < bytes.length; start += 8192)
            binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
          data = {
            pdf: btoa(binary),
            policy_number: response.headers.get("x-policy-number"),
            starts: response.headers.get("x-policy-starts"),
          };
        } else {
          data = await response.json();
          const source = response.headers.get("x-source");
          if (source && data && typeof data === "object") data.source = source;
        }
        sendResponse({ ok: true, data, source: "api" });
      } catch (error) {
        if (signal.aborted)
          throw new Error(
            "Локальный API не ответил за 60 секунд. Повторите запрос.",
          );
        if (error instanceof TypeError && !response) {
          throw new Error(
            "Локальный API недоступен. Запустите FastAPI на " +
              API +
              " и повторите запрос.",
          );
        }
        if (error instanceof SyntaxError)
          throw new Error("Локальный API вернул ответ не в формате JSON.");
        throw error;
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e.message || e) });
    }
  })();
  return true;
});
