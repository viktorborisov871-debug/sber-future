(() => {
  "use strict";
  const parser=globalThis.SberFutureParser;
  const rub=n=>typeof n==="number"&&Number.isFinite(n)?new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:2}).format(n):"Не определено";
  let product,host,shadow,ui,signature="",timer,version=0,quoteVersion=0,busy=false;
  const risks=[["damage","Случайное повреждение"],["liquid","Попадание жидкости"],["voltage","Перепад напряжения"]];
  function el(tag,text,cls){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;}
  function button(text,cls,fn){const b=el("button",text,cls);b.type="button";b.addEventListener("click",fn);return b;}
  function selected(){return [...ui.risks.querySelectorAll("input:checked")].map(x=>x.value);}
  function mode(){return ui.mode.value;}
  function request(action,payload){return chrome.runtime.sendMessage({type:"SBER_FUTURE_REQUEST",action,payload,mode:mode()}).then(r=>{if(!r?.ok)throw new Error(r?.error||"Нет ответа от расширения");return r.data;});}
  function payload(){return {...product,selected_risks:selected()};}
  function status(text){ui.status.textContent=text;}
  function showTab(name){ui.lab.hidden=name!=="lab";ui.constructor.hidden=name!=="constructor";ui.tabLab.setAttribute("aria-selected",String(name==="lab"));ui.tabConstructor.setAttribute("aria-selected",String(name==="constructor"));}
  function row(parent,label,value){const d=el("div",undefined,"detail");d.append(el("strong",label),el("p",typeof value==="string"&&value.trim()?value:"Нет данных"));parent.append(d);}
  function render(data){
    if(!data||!["covered","not_covered","partial"].includes(data.verdict)||typeof data.human_explanation!=="string")throw new Error("Некорректный формат ответа API");
    const result=ui.result;result.replaceChildren();
    result.append(el("div",data.verdict_title||"Результат","verdict "+data.verdict),el("p",data.human_explanation));
    row(result,"Источник",data.rule_reference);
    const p=data.pitfalls||{};result.append(el("h3","Подводные камни"));
    row(result,"Как описать событие",p.claim_advice);row(result,"Начало действия",p.activation_terms);row(result,"Франшиза",p.franchise);row(result,"Полная гибель и износ",p.total_loss_and_wear);
    const c=data.comparison||{};result.append(el("h3","Сравнение стоимости"));
    row(result,"Полис Сбера",rub(c.sber_price));row(result,"Полис магазина",rub(c.store_price));
    row(result,"Разница",c.savings==null?"Сравнение недоступно":rub(c.savings));row(result,"Вывод",c.summary);
  }
  async function analyze(){
    if(busy)return;const situation=ui.input.value.trim();if(!situation){status("Опишите ситуацию.");ui.input.focus();return;}
    if(!selected().length){status("Выберите хотя бы один риск в конструкторе.");return;}
    const v=++version;busy=true;ui.analyze.disabled=true;ui.result.replaceChildren();ui.spinner.hidden=false;status(mode()==="mock"?"Подготовка демо-ответа…":"Запрос к серверу…");
    try{const data=await request("analyze",{...payload(),user_situation:situation});if(v!==version||!ui)return;render(data);status(mode()==="mock"?"Демонстрационные данные, не ответ GigaChat.":"Ответ сервера получен.");}
    catch(e){if(v===version&&ui)status("Ошибка: "+e.message);}
    finally{if(v===version&&ui){busy=false;ui.analyze.disabled=false;ui.spinner.hidden=true;}}
  }
  async function calculate(){
    const v=++quoteVersion;ui.quote.textContent="Расчёт…";ui.buy.disabled=true;ui.policyPrice=null;
    if(!selected().length){ui.quote.textContent="Выберите хотя бы один риск";return;}
    try{const data=await request("calculate",{product_price:product.product_price,selected_risks:selected()});if(v!==quoteVersion||!ui)return;if(!Number.isFinite(data?.sber_price)||data.sber_price<0)throw new Error("Нет корректной цены");ui.policyPrice=data.sber_price;ui.quote.textContent=rub(data.sber_price);ui.buy.disabled=false;}
    catch(e){if(v===quoteVersion&&ui)ui.quote.textContent="Не удалось рассчитать: "+e.message;}
  }
  function invalidate(){version++;busy=false;ui.analyze.disabled=false;ui.spinner.hidden=true;ui.result.replaceChildren();status("Параметры изменены. Проверьте ситуацию заново.");calculate();}
  function mount(){
    host=el("div");host.id="sber-future-extension-root";host.style.cssText="all:initial!important;position:fixed!important;bottom:24px!important;right:24px!important;z-index:2147483647!important;";document.documentElement.append(host);
    shadow=host.attachShadow({mode:"open"});const css=el("link");css.rel="stylesheet";css.href=chrome.runtime.getURL("widget.css");shadow.append(css);
    const launch=button("Защита техники","launch",()=>{panel.hidden=!panel.hidden;launch.setAttribute("aria-expanded",String(!panel.hidden));});launch.setAttribute("aria-expanded","false");
    const panel=el("section",undefined,"panel");panel.hidden=true;panel.setAttribute("aria-label","Sber Future — демонстрационное расширение");
    const header=el("header");header.append(el("div","Sber Future · демо","brand"),button("×","close",()=>{panel.hidden=true;launch.setAttribute("aria-expanded","false");launch.focus();}));panel.append(header);
    panel.addEventListener("keydown",e=>{if(e.key==="Escape"){panel.hidden=true;launch.setAttribute("aria-expanded","false");launch.focus();}});
    const body=el("div",undefined,"body");panel.append(body);
    const title=el("h2"),price=el("p",undefined,"price"),storePrice=el("p",undefined,"muted");body.append(title,price,storePrice);
    const label=el("label","Источник данных: ","mode");const modeSelect=el("select");for(const [v,t] of [["mock","Демо / Mock"],["api","Локальный API"]]){const o=el("option",t);o.value=v;modeSelect.append(o);}label.append(modeSelect);body.append(label);
    const tabs=el("div",undefined,"tabs");tabs.setAttribute("role","tablist");const tabLab=button("Future Lab","tab",()=>showTab("lab")),tabConstructor=button("Конструктор","tab",()=>showTab("constructor"));for(const b of [tabLab,tabConstructor])b.setAttribute("role","tab");tabs.append(tabLab,tabConstructor);body.append(tabs);
    const lab=el("section");lab.setAttribute("role","tabpanel");lab.append(el("h3","Что может случиться?"));
    const chips=el("div",undefined,"chips"),input=el("textarea");input.placeholder="Например, случайно залил ноутбук водой";input.setAttribute("aria-label","Описание страховой ситуации");input.maxLength=1000;input.rows=3;
    for(const t of ["Разбил экран","Залил жидкостью","Перепад напряжения"]){chips.append(button(t,"chip",()=>{input.value=t;input.focus();}));}
    const analyzeButton=button("Проверить ситуацию","primary",analyze),spinner=el("div","Выполняется запрос…","spinner");spinner.hidden=true;
    const result=el("div");lab.append(chips,input,analyzeButton,spinner,result);
    const constructor=el("section");constructor.setAttribute("role","tabpanel");constructor.append(el("h3","Выберите риски"));const riskBox=el("div",undefined,"risks");
    for(const [id,t] of risks){const l=el("label"),c=el("input");c.type="checkbox";c.value=id;c.checked=true;c.addEventListener("change",invalidate);l.append(c,el("span",t));riskBox.append(l);}
    const quote=el("div",undefined,"quote");
    const buy=button("Застраховать через Сбер ID","primary",()=>{
      // Integration hook for Viktor's checkout module; no credentials or real payment.
      shadow.dispatchEvent(new CustomEvent("sber-future:checkout",{bubbles:true,detail:{...payload(),policy_price:ui.policyPrice,mode:mode()}}));
      status("Демо: модуль оформления подключается Виктором. Оплата не выполнена.");
    });buy.disabled=true;constructor.append(riskBox,el("p","Стоимость полиса"),quote,buy,el("p","Учебный прототип. Реальные полисы не оформляются.","muted"));
    const st=el("p",undefined,"status");st.setAttribute("role","status");st.setAttribute("aria-live","polite");body.append(lab,constructor,st);
    shadow.append(panel,launch);ui={title,price,storePrice,mode:modeSelect,lab,constructor,tabLab,tabConstructor,risks:riskBox,input,analyze:analyzeButton,spinner,result,quote,buy,status:st,policyPrice:null};
    modeSelect.addEventListener("change",invalidate);showTab("lab");
  }
  function refresh(){
    const p=parser.extract(document,location);
    const next=p?JSON.stringify([location.pathname,p]):"";
    if(next===signature&&(!p||host?.isConnected))return;
    signature=next;version++;quoteVersion++;busy=false;
    if(!p){host?.remove();host=null;ui=null;product=null;return;}
    product=p;if(!host?.isConnected)mount();ui.title.textContent=p.product_name;ui.price.textContent=rub(p.product_price);ui.storePrice.textContent="Страховка магазина: "+rub(p.store_insurance_price);invalidate();
  }
  function schedule(){clearTimeout(timer);timer=setTimeout(refresh,250);}
  const observer=new MutationObserver(records=>{if(records.some(r=>r.target!==host&&!host?.contains(r.target)))schedule();});
  observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["content"]});
  window.addEventListener("popstate",schedule);setInterval(refresh,2000);refresh();
})();
