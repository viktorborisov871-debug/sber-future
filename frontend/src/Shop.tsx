import { useState } from 'react';
import { cartKey, products, readCart } from './catalog';
import { Header, Icon, ProductPhoto } from './ui';

const money = (value: number) => value.toLocaleString('ru-RU') + ' ₽';
const categories = ['Все товары', ...new Set(products.map(p => p.category))];

export function Shop() {
  const [cart, setCart] = useState(readCart);
  const [storageError, setStorageError] = useState(false);
  const [query, search] = useState('');
  const [category, select] = useState(categories[0]);
  const basket = location.pathname.replace(/\/$/,'') === '/cart';
  const lines = products.filter(p => cart[p.id]);
  const count = Object.values(cart).reduce((a,b) => a+b, 0);
  const total = lines.reduce((sum,p) => sum + p.price * cart[p.id], 0);
  const visible = products.filter(p => (category === categories[0] || p.category === category)
    && [p.name,p.category,p.detail].join(' ').toLowerCase().includes(query.trim().toLowerCase()));

  function update(id: string, quantity: number) {
    const next = { ...cart };
    if (quantity > 0) next[id] = Math.min(quantity,99);
    else delete next[id];
    setCart(next);
    try { localStorage.setItem(cartKey, JSON.stringify(next)); setStorageError(false); }
    catch { setStorageError(true); }
  }

  function controls(id: string, name: string) {
    return <div className="quantity"><button aria-label={'Уменьшить количество ' + name} onClick={() => update(id,cart[id]-1)}>−</button>
      <span>{cart[id]}</span><button aria-label={'Увеличить количество ' + name} disabled={cart[id]>=99} onClick={() => update(id,cart[id]+1)}>+</button></div>;
  }

  return <div className="shop"><Header count={count}/>
    {storageError && <p role="alert">Браузер заблокировал сохранение корзины.</p>}
    <main>{basket ? <><a href="/">← К покупкам</a><h1>Корзина</h1>
      {lines.length ? <div className="checkout"><div className="lines">{lines.map(p => <article key={p.id}><ProductPhoto product={p}/><div><h2>{p.name}</h2><small>{money(p.price)} за шт.</small><a className="cart-lab" href={'/lab?product=' + encodeURIComponent(p.id)}>Рассчитать защиту</a></div>
        {controls(p.id,p.name)}<b>{money(p.price * cart[p.id])}</b><button className="remove" aria-label={'Удалить '+p.name} onClick={()=>update(p.id,0)}><Icon name="bin"/></button></article>)}</div>
        <aside className="panel"><h2>Ваш заказ</h2><p>Товары в корзине · {count} шт.</p><div className="total">Итого <b>{money(total)}</b></div><div className="notice"><Icon name="shield"/><div><b>Страховка покупки</b><p>Предложение защиты появится при оформлении.</p></div></div><button disabled className="checkoutButton">Оформление скоро</button></aside></div> : <section className="panel empty"><Icon name="bag"/><h2>Корзина пуста</h2><p>Добавьте устройство из каталога, чтобы увидеть стоимость заказа.</p><a className="action" href="/">Выбрать товары</a></section>}</> :
      <><section className="hero"><div><h1>Техника под защитой</h1><p>Выберите устройство и сравните расходы со страховкой в Future Lab.</p><a href="/lab">Открыть Future Lab <Icon name="next"/></a></div><div className="heroArt" aria-hidden="true"><Icon name="shield"/></div></section>
      <div className="catalogHead"><h2>Каталог <sup>{products.length}</sup></h2><input type="search" aria-label="Поиск товаров" placeholder="Поиск товаров" value={query} onChange={e=>search(e.target.value)}/></div>
      <div className="filters">{categories.map(c=><button key={c} aria-pressed={category===c} onClick={()=>select(c)}>{c}</button>)}</div>
      <section className="cards">{visible.map(p=><article key={p.id}><ProductPhoto product={p}/>
        <div className="info"><small>{p.category}</small><h3>{p.name}</h3><p>{p.detail}</p><div className="buy"><b>{money(p.price)}</b>{cart[p.id] ? controls(p.id,p.name) : <button aria-label={'Добавить '+p.name} onClick={()=>update(p.id,1)}><Icon name="plus"/> В корзину</button>}</div></div></article>)}</section>
      {!visible.length && <p role="status">Товары не найдены. <button onClick={()=>{search('');select(categories[0]);}}>Сбросить фильтры</button></p>}</>}
    </main></div>;
}
