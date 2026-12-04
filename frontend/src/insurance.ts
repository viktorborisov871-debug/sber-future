import type { Product } from './catalog';

export const version = 'demo-v1';
export type Offer = { sentences: string[]; premium_rub: number; policy_version: string };
export const money = (value: number) => value.toLocaleString('ru-RU') + ' ₽';
const pending = new Map<string, Promise<Offer>>();

export function getOffer(product: Product, live: boolean): Promise<Offer> {
  const key = JSON.stringify([product.id, product.price, version, live]);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = live ? fetchOffer(product) : Promise.resolve({
    premium_rub: Math.floor((product.price * 5 + 50) / 100), policy_version: version,
    sentences: ['Защита действует при случайном падении или попадании жидкости.',
      'Потеря, кража и естественный износ исключены.',
      'Выплата ограничена подтверждённым ущербом и остатком лимита устройства.'],
  });
  pending.set(key, request);
  request.catch(() => pending.delete(key));
  return request;
}

async function fetchOffer(product: Product): Promise<Offer> {
  let response: Response;
  try {
    response = await fetch('/api/ai/offers', {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({name: product.name, value_rub: product.price}), signal:AbortSignal.timeout(45000)});
  } catch { throw new Error('Нет соединения с сервисом предложений.'); }
  const errors: Record<number,string> = {404:'ИИ-модуль не подключён.',422:'Сервис отклонил параметры товара.',
    502:'Не удалось получить корректный ответ GigaChat.',503:'Сервис GigaChat временно недоступен.'};
  if (!response.ok) throw new Error(errors[response.status] || 'Ошибка сервиса предложений.');
  const data = await response.json() as Offer;
  if (data.policy_version !== version || !Number.isSafeInteger(data.premium_rub) || data.premium_rub < 0 ||
    !Array.isArray(data.sentences) || data.sentences.length !== 3 || !data.sentences.every(s=>typeof s==='string' && s.trim()))
    throw new Error('Версия условий или формат предложения не поддерживается.');
  return data;
}

export type OrderLine = {product: Product; quantity: number; offer?: Offer};
export type Receipt = {id:string; total:number; policies:string[]};
export interface OrderGateway { submit(lines:OrderLine[], id:string):Promise<Receipt> }

// Local adapter for the existing demo cabinet. No purchase endpoint is published yet.
export const demoOrders: OrderGateway = {
  async submit(lines, id) {
    return navigator.locks.request('sber-future-demo-order', async () => {
      const storageKey = 'sber-future.order.' + id;
      const previous = localStorage.getItem(storageKey);
      if (previous) return JSON.parse(previous) as Receipt;
      const existing = JSON.parse(localStorage.getItem('futurePolicies') || '[]');
      if (!Array.isArray(existing)) throw new Error('Некорректное хранилище полисов.');
      const start = Date.now();
      const policies = lines.flatMap(({product,quantity,offer}) => offer ? Array.from({length:quantity},(_,index)=>({
        id: id+'-'+product.id+'-'+(index+1), name:product.name, price:product.price, remaining:product.price,
        start, end:start+365*86400000, premium:offer.premium_rub, version:offer.policy_version, photo:'',
      })) : []);
      const total = lines.reduce((sum,l)=>sum+(l.product.price+(l.offer?.premium_rub || 0))*l.quantity,0);
      const receipt = {id,total,policies:policies.map(p=>p.id)};
      if (policies.length) localStorage.setItem('futurePolicies',JSON.stringify([...existing,...policies]));
      try { localStorage.setItem(storageKey,JSON.stringify({...receipt,lines})); }
      catch (error) {
        if (policies.length) localStorage.setItem('futurePolicies',JSON.stringify(existing));
        throw error;
      }
      return receipt;
    });
  },
};
