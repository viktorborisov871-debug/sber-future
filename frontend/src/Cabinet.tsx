type Policy = {
  id: string;
  name: string;
  end: number;
  remaining: number;
};

type Claim = {
  id: string;
  event: string;
  payout: number;
  ok: boolean;
  quote: string;
};

function readDemoList<T>(key: string): T[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function Cabinet({ formatMoney, events }: {
  formatMoney: (amount: number) => string;
  events: Record<string, string>;
}) {
  const policies = readDemoList<Policy>('futurePolicies');
  const claims = readDemoList<Claim>('futureClaims');

  return (
    <section id="cabinet" aria-labelledby="cabinet-title">
      <h2 id="cabinet-title">Страховой кабинет</h2>
      <p>Демо-полисы и заявления, сохранённые в этом браузере.</p>
      {policies.length === 0 && <p>Полисов пока нет. <a href="/demo/">Выбрать вещь в демо-магазине</a>.</p>}
      <div className="policy-list">
        {policies.map((policy) => {
          const history = claims.filter((claim) => claim.id === policy.id);
          return (
            <article key={policy.id}>
              <h3>{policy.name}</h3>
              <p>{policy.id} · {policy.end < Date.now() ? 'Истёк' : 'Действует'} · до {new Date(policy.end).toLocaleDateString('ru-RU')}</p>
              <p>Остаток лимита <b>{formatMoney(policy.remaining)}</b></p>
              {history.length === 0 ? <p>Заявлений пока нет.</p> : (
                <details>
                  <summary>История заявлений ({history.length})</summary>
                  <ul>
                    {history.map((claim, index) => (
                      <li key={index}>
                        {events[claim.event] ?? claim.event} · {claim.ok ? formatMoney(claim.payout) : 'Отказ'}
                        <p>{claim.quote}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
