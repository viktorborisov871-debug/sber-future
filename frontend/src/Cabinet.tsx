type Policy = {
  id: string;
  name: string;
  price: number;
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
  const now = Date.now();

  return (
    <section id="cabinet" aria-labelledby="cabinet-title">
      <div className="cabinet-heading">
        <div>
          <h2 id="cabinet-title">Страховой кабинет</h2>
          <p>Ваши демо-полисы и решения по заявлениям</p>
        </div>
        <a className="cabinet-action" href="/demo/index.html">Открыть демо-магазин</a>
      </div>
      {policies.length === 0 && (
        <article className="cabinet-empty">
          <h3>У вас пока нет полисов</h3>
          <p>Выберите вещь в демо-магазине и оформите защиту. Полис появится здесь.</p>
        </article>
      )}
      <div className="policy-list">
        {policies.slice().reverse().map((policy) => {
          const history = claims.filter((claim) => claim.id === policy.id).reverse();
          const active = policy.end >= now;
          return (
            <article key={policy.id} className="policy-card">
              <div className="policy-summary">
                <div className="policy-title">
                  <div><h3>{policy.name}</h3><span>{policy.id}</span></div>
                  <span className={active ? 'policy-status positive' : 'policy-status'}>
                    {active ? 'Действует' : 'Истёк'}
                  </span>
                </div>
                <dl className="policy-facts">
                  <div><dt>Действует до</dt><dd>{new Date(policy.end).toLocaleDateString('ru-RU')}</dd></div>
                  <div><dt>Остаток лимита</dt><dd>{formatMoney(policy.remaining)}</dd></div>
                </dl>
                {policy.price > 0 && (
                  <div className="policy-limit">
                    <progress aria-label="Остаток страхового лимита" value={policy.remaining} max={policy.price} />
                    <span>Первоначальный лимит {formatMoney(policy.price)}</span>
                  </div>
                )}
              </div>
              <div className="policy-history">
                <h4>История заявлений {history.length > 0 && <span>({history.length})</span>}</h4>
                {history.length === 0 ? <p>По этому полису пока нет заявлений.</p> : (
                  <ul>
                    {history.map((claim, index) => (
                      <li key={index}>
                        <div className="claim-heading">
                          <span>{events[claim.event] ?? claim.event}</span>
                          <span className={claim.ok ? 'policy-status positive' : 'policy-status declined'}>
                            {claim.ok ? 'Одобрено' : 'Отказано'}
                          </span>
                        </div>
                        <p className="claim-amount">Выплата <b>{formatMoney(claim.payout)}</b></p>
                        <p className="claim-reason">{claim.quote}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
