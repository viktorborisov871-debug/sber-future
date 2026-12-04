import { version, type OrderLine, type Receipt } from './insurance';

export const policyKey = 'futurePolicies';
export const claimKey = 'futureClaims';

export type Policy = {
  id: string;
  name: string;
  price: number;
  start: number;
  end: number;
  remaining: number;
  version?: string;
  managed?: boolean;
};

type Citation = { clause_id: string; quote: string };

export type Claim = {
  id: string;
  event: string;
  payout: number | null;
  ok: boolean;
  quote?: string;
  claimId?: string;
  date?: string;
  explanation?: string;
  description?: string;
  citations?: Citation[];
  questions?: string[];
  source?: 'demo' | 'ai';
  status?: 'approved' | 'denied' | 'needs_information';
};

export type ClaimInput = {
  date: string;
  description: string;
  event: string;
  damage: number;
  source: 'demo' | 'ai';
};

export function readDemoList<T>(key: string): T[] {
  const data = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(data)) throw new Error('Не удалось прочитать данные кабинета.');
  return data;
}

function localDate(timestamp: number) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function claimDate(policy: Policy, timestamp: number) {
  return policy.managed ? new Date(timestamp).toISOString().slice(0, 10) : localDate(timestamp);
}

type CabinetData = { policies: Policy[]; claims: Claim[] };

async function fetchCabinet(): Promise<CabinetData> {
  const response = await fetch('/api/policies', { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error('Не удалось загрузить страховой кабинет.');
  const data = await response.json() as CabinetData;
  return { ...data, policies: data.policies.map(policy => ({ ...policy, managed: true })) };
}

export async function loadCabinet(): Promise<CabinetData> {
  return navigator.locks.request('sber-future-demo-order', fetchCabinet);
}

export async function submitOrder(lines: OrderLine[], id: string): Promise<Receipt> {
  return navigator.locks.request('sber-future-demo-order', async () => {
    await fetchCabinet();
    return post<Receipt>('/api/orders', {
      id,
      lines: lines.map(({ product, quantity, offer }) => ({
        product_id: product.id, quantity, insured: Boolean(offer),
      })),
    });
  });
}

async function post<T>(path: string, body: object, timeout = 10_000): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new Error('Истекло время ожидания ответа. Повторите отправку.');
    }
    throw new Error('Нет соединения с сервером. Повторите отправку.');
  }

  if (response.status === 422) throw new Error('Сервис отклонил параметры заявления. Проверьте форму.');
  const isJson = response.headers.get('content-type')?.includes('application/json');
  if (!response.ok || !isJson) {
    const body = isJson ? await response.json().catch(() => null) : null;
    const code = body?.detail?.code;
    if (body?.detail?.reason === 'request_timeout') {
      throw new Error('GigaChat не ответил вовремя. Повторите отправку или выберите демонстрационный расчёт.');
    }
    if (code === 'gigachat_not_configured' || code === 'gigachat_invalid_config') {
      throw new Error('На сервере не настроен доступ к GigaChat.');
    }
    if (code === 'gigachat_unavailable' || code === 'gigachat_error' || code === 'invalid_ai_response') {
      throw new Error('GigaChat недоступен. Повторите отправку или выберите демонстрационный расчёт.');
    }
    if (code === 'policy_not_found' || code === 'session_required') {
      throw new Error('Полис недоступен в этой сессии. Обновите кабинет.');
    }
    if (code === 'policy_limit_changed') {
      throw new Error('Остаток лимита изменился. Повторите отправку для нового расчёта.');
    }
    if (code === 'policy_version_unavailable') {
      throw new Error('Условия этой версии полиса недоступны для рассмотрения.');
    }
    throw new Error('Сервис временно недоступен. Повторите отправку.');
  }
  return response.json();
}

async function decide(policy: Policy, input: ClaimInput): Promise<Claim> {
  if (policy.version && policy.version !== version) {
    throw new Error('Условия этой версии полиса недоступны для рассмотрения.');
  }
  const terms = {
    remaining_limit: policy.remaining,
    deductible: 0,
    policy_start: localDate(policy.start),
    policy_end: localDate(policy.end),
    event_date: input.date,
  };
  if (!terms.policy_start || !terms.policy_end) {
    throw new Error('Срок действия этого полиса недоступен.');
  }

  const base = { id: policy.id, date: input.date, description: input.description, source: input.source };
  const result = await post<{ decision: string; payout: number; rule: string }>(
    '/api/simulations', { value: policy.price, damage: input.damage, event: input.event, ...terms },
  );
  const approved = result.decision === 'covered';
  const explanations: Record<string, string> = {
    covered: 'Событие покрывается. Выплата ограничена суммой ущерба и остатком лимита.',
    excluded: 'Это событие исключено из покрытия.',
    limit_exhausted: 'Лимит полиса исчерпан.',
    outside_term: 'Дата события вне срока действия полиса.',
    within_deductible: 'Ущерб в пределах франшизы.',
  };
  const clause = /^Демо-условия (\S+ \d+)\. (.+)$/.exec(result.rule);
  return {
    ...base,
    event: input.event,
    status: approved ? 'approved' : 'denied',
    payout: result.payout,
    ok: approved,
    explanation: explanations[result.decision],
    citations: policy.version === version && clause ? [{ clause_id: clause[1], quote: clause[2] }] : [],
  };
}

export async function submitClaim(selected: Policy, input: ClaimInput, claimId: string) {
  if (selected.managed) {
    const { event, ...fields } = input;
    await post<Claim>('/api/policies/' + encodeURIComponent(selected.id) + '/claims', {
      ...fields, id: claimId, event: event || undefined,
    }, input.source === 'ai' ? 45_000 : 10_000);
    return;
  }
  if (input.source !== 'demo') throw new Error('Этот полис доступен только для демонстрационного расчёта.');
  const policyId = selected.id;
  return navigator.locks.request('sber-future-demo-order', async () => {
    const claims = readDemoList<Claim>(claimKey);
    if (claims.some(claim => claim.claimId === claimId && claim.id === policyId)) return;
    const policy = readDemoList<Policy>(policyKey).find(item => item.id === policyId);
    if (!policy) throw new Error('Полис отсутствует в этом кабинете.');
    const claim = await decide(policy, input);
    const payout = claim.payout ?? 0;
    if (!Number.isSafeInteger(payout) || payout < 0 || payout > policy.remaining || payout > input.damage ||
      (payout > 0 && !claim.ok)) {
      throw new Error('Сервис вернул сумму, несовместимую с условиями полиса.');
    }

    const latestPolicies = readDemoList<Policy>(policyKey);
    const current = latestPolicies.find(item => item.id === policyId);
    if (!current || current.remaining !== policy.remaining) {
      throw new Error('Данные полиса изменились. Повторите отправку для нового расчёта.');
    }
    const latestClaims = readDemoList<Claim>(claimKey);
    const previousPolicies = localStorage.getItem(policyKey);
    if (payout) {
      localStorage.setItem(policyKey, JSON.stringify(latestPolicies.map(item => item.id === policyId
        ? { ...item, remaining: item.remaining - payout }
        : item)));
    }
    try {
      localStorage.setItem(claimKey, JSON.stringify([...latestClaims, { ...claim, claimId }]));
    } catch (error) {
      if (payout && previousPolicies !== null) localStorage.setItem(policyKey, previousPolicies);
      throw error;
    }
  });
}
