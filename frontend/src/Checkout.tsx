import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type Cart, type Product, products } from './catalog';
import { getOffer, money, type Offer, type Receipt } from './insurance';
import { submitOrder } from './claims';
import { Icon, ProductPhoto } from './ui';

function Protection({product,live,selected,choose}:{product:Product;live:boolean;selected:boolean;choose:(offer?:Offer)=>void}) {
  const [offer,setOffer] = useState<Offer>();
  const [error,setError] = useState('');
  const [attempt,retry] = useState(0);
  useEffect(()=>{
    let active=true;
    setError(''); setOffer(undefined);
    getOffer(product,live).then(o=>{if(active)setOffer(o)},e=>{if(active)setError(e.message)});
    return ()=>{active=false};
  },[product,live,attempt]);
  return <section className={'protection'+(selected?' included':'')}>
    <div className="offer-head">
      <div className="protectTitle"><Icon name="shield"/><h3>Защита устройства</h3></div>
      {offer && <label className="offer-choice"><input type="checkbox" checked={selected}
        aria-label={'Добавить защиту для '+product.name}
        onChange={e=>choose(e.target.checked?offer:undefined)}/>
        {selected?'Добавлена':'Добавить'} <strong>{money(offer.premium_rub)}</strong> / шт.</label>}
    </div>
    {error ? <div className="offer-error" role="alert"><div><strong>{error}</strong>
      <p>Можно продолжить покупку без защиты или выбрать локальные условия в настройках демонстрации.</p></div>
      <button onClick={()=>retry(attempt+1)}>Повторить</button></div>
      : !offer ? <p role="status">Получаем предложение…</p>
      : <><dl className="offer-facts">
        <div><dt>Покрытие</dt><dd>Падение, жидкость</dd></div>
        <div><dt>Исключения</dt><dd>Потеря, кража, износ</dd></div>
        <div><dt>Лимит</dt><dd>{money(product.price)}</dd></div>
        <div><dt>Срок</dt><dd>365 дней</dd></div>
      </dl>
      <details className="offer-terms"><summary>Условия защиты · {offer.policy_version}</summary>
        <p>{offer.sentences.join(' ')}</p><small>Отдельный демо-полис на каждое устройство. Франшиза 0 ₽.</small></details></>}
    <a className="cart-lab" href={'/lab?product='+product.id}>Смоделировать событие в Future Lab</a>
  </section>;
}

type Props={cart:Cart;controls:(id:string,name:string)=>ReactNode;remove:(id:string)=>void;completed:()=>void};
export function Checkout({cart,controls,remove,completed}:Props) {
  const [live,setLive]=useState(false);
  const [choices,setChoices]=useState<Record<string,Offer|undefined>>({});
  const [consent,agree]=useState('');
  const [receipt,setReceipt]=useState<Receipt>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const locked=useRef(false);
  const pendingOrder=useRef<{signature:string;id:string} | null>(null);
  const lines=products.filter(p=>cart[p.id]).map(product=>({product,quantity:cart[product.id],offer:choices[product.id]}));
  const signature=JSON.stringify(lines);
  const goods=lines.reduce((s,l)=>s+l.product.price*l.quantity,0);
  const fee=lines.reduce((s,l)=>s+(l.offer?.premium_rub || 0)*l.quantity,0);
  const insured=lines.some(l=>l.offer);
  async function submit(){
    if(locked.current || !lines.length || (insured && consent!==signature))return;
    locked.current=true;setBusy(true);setError('');
    try {
      if(pendingOrder.current?.signature!==signature)pendingOrder.current={signature,id:crypto.randomUUID()};
      const result=await submitOrder(lines,pendingOrder.current.id);
      setReceipt(result);completed();
    } catch {setError('Не удалось оформить демозаказ. Корзина сохранена. Повторите попытку.');locked.current=false}
    finally {setBusy(false)}
  }
  if(receipt)return <section className="panel receipt"><Icon name="shield"/><h2>Демозаказ оформлен</h2><p>Полисы доступны в страховом кабинете этого браузера.</p><p>Номер покупки · {receipt.id}</p><h3>Итого {money(receipt.total)}</h3>
    {receipt.policies.length>0 && <><h3>Демо-полисы · {receipt.policies.length}</h3><ul>{receipt.policies.map(id=><li key={id}>{id}</li>)}</ul></>}<a className="action" href="/cabinet">Открыть страховой кабинет</a></section>;
  if(!lines.length)return <section className="panel empty"><Icon name="bag"/><h2>Корзина пуста</h2><a className="action" href="/">Выбрать товары</a></section>;
  return <><details className="demo-settings"><summary>Настройки демонстрации <small>{live?'GigaChat API':'Локальные условия'}</small></summary><label className="source">Источник предложений<select value={live?'api':'demo'} onChange={e=>{setLive(e.target.value==='api');setChoices({});agree('')}}>
    <option value="demo">Демо · локальные условия</option><option value="api">GigaChat · запрос к API</option></select></label></details>
    <fieldset className="checkout" disabled={busy}><div className="lines">{lines.map(({product:p,quantity,offer})=><article key={p.id}><ProductPhoto product={p}/>
      <div><h2>{p.name}</h2><small>{money(p.price)} за шт.</small></div>{controls(p.id,p.name)}<b>{money(p.price*quantity)}</b>
      <button aria-label={'Удалить '+p.name} className="remove" onClick={()=>{remove(p.id);setChoices({...choices,[p.id]:undefined})}}><Icon name="bin"/></button>
      <Protection key={String(live)} product={p} live={live} selected={!!offer} choose={o=>{setChoices({...choices,[p.id]:o});agree('')}}/></article>)}</div>
    <aside className="panel"><h2>Ваш заказ</h2><p>Товары <b>{money(goods)}</b></p><p>Страховые взносы <b>{money(fee)}</b></p><div className="total">Итого <b>{money(goods+fee)}</b></div>
      {insured && <label className="check"><input type="checkbox" checked={consent===signature} onChange={e=>agree(e.target.checked?signature:'')}/>Я ознакомился с условиями защиты</label>}
      <p>Для доступа к новым полисам кабинет использует сессию этого браузера.</p>{error && <p role="alert">{error}</p>}
      <button className="checkoutButton" disabled={busy || (insured && consent!==signature)} onClick={submit}>{busy?'Сохраняем…':'Оформить демозаказ'}</button></aside></fieldset></>;
}
