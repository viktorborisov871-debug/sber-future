import { version } from './insurance';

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

export function localDate(timestamp: number) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function requestDecision<T>(path: string, body: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(path === '/api/ai/claims' ? 45_000 : 10_000),
    });
  } catch {
    throw new Error('Сервис рассмотрения не ответил. Повторите отправку.');
  }

  if (response.status === 422) throw new Error('Сервис отклонил параметры заявления. Проверьте форму.');
  const isJson = response.headers.get('content-type')?.includes('application/json');
  if (!response.ok || !isJson) {
    if (path === '/api/ai/claims') {
      const body = isJson ? await response.json().catch(() => null) : null;
      const code = body?.detail?.code;
      if (response.status === 404 || (response.ok && !isJson)) {
        throw new Error('В текущем бэкенде нет маршрута рассмотрения GigaChat.');
      }
      if (code === 'gigachat_not_configured' || code === 'gigachat_invalid_config') {
        throw new Error('На сервере не настроен доступ к GigaChat.');
      }
      throw new Error('GigaChat недоступен. Повторите отправку или выберите демонстрационный расчёт.');
    }
    throw new Error('Сервис деморасчёта недоступен. Проверьте запуск FastAPI и повторите отправку.');
  }
  return response.json();
}

async function decide(policy: Policy, input: ClaimInput): Promise<Claim> {
  if (policy.version && policy.version !== version) {
    throw new Error('Условия этой версии полиса недоступны для рассмотрения.');
  }
  if (input.source === 'ai' && policy.version !== version) {
    throw new Error('Для рассмотрения через GigaChat требуется полис с версией условий demo-v1.');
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
  if (input.source === 'ai') {
    const result = await requestDecision<{
      policy_version: string;
      status: 'decided' | 'needs_information';
      decision: 'approved' | 'denied' | null;
      explanation: string;
      citations: Citation[];
      facts: { event: string | null };
      missing_information: string[];
      payout_rub: number | null;
    }>('/api/ai/claims', {
      name: policy.name,
      value_rub: policy.price,
      description: input.description,
      damage_rub: input.damage,
      ...terms,
    });
    if (result.policy_version !== policy.version || !Array.isArray(result.citations) ||
      !result.explanation || !Array.isArray(result.missing_information)) {
      throw new Error('Сервис вернул решение в неподдерживаемом формате.');
    }
    const waiting = result.status === 'needs_information' && result.decision === null;
    if (!waiting && (result.status !== 'decided' ||
      (result.decision !== 'approved' && result.decision !== 'denied'))) {
      throw new Error('Сервис вернул неизвестный статус заявления.');
    }
    const status = waiting ? 'needs_information' : result.decision === 'approved' ? 'approved' : 'denied';
    return {
      ...base,
      event: result.facts?.event ?? '',
      status,
      payout: status === 'denied' ? result.payout_rub ?? 0 : result.payout_rub,
      ok: status === 'approved',
      explanation: result.explanation,
      citations: result.citations,
      questions: result.missing_information,
    };
  }

  const result = await requestDecision<{ decision: string; payout: number; rule: string }>(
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

export async function submitClaim(policyId: string, input: ClaimInput, claimId: string) {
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
