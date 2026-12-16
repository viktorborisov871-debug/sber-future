# Future Lab v5 · передача Михаилу, 16 декабря

Используй [v5.PROMPT](../backend/app/ai/future_lab/v5.py) и [emergency.PROMPT](../backend/app/ai/emergency.py) вместе с их схемами. Первый дополняет прежний LAB_PROMPT. GigaChat-2-Max, temperature 0.15, max_tokens 1000. Генератор чипсов и первоначальные агенты сохраняют прежние настройки.

## Подключение

Создай один ScoredLab(model) рядом с ClaimWorkflow в существующем lifespan. Для ЧП передай тот же GigaChatClient. Маршруты общего сервера остаются у Михаила.

```python
from app.ai.future_lab.v5 import AnalyzeRequest, Analysis, ScoredLab, Context
from app.ai.future_lab.schemas import LabRequest
from app.ai.emergency import emergency_help, EmergencyRequest, Help

async def analyze(lab: ScoredLab, body: AnalyzeRequest, *, risks, program, alternative,
                  premium, store_price, category, repair_rub=None) -> Analysis:
    request = LabRequest(**body.model_dump(exclude={"user_lifestyle"}),
                         selected_risks=risks, category=category, store_insurance_price=store_price)
    return await lab.run(Context(request=request, lifestyle=body.user_lifestyle,
                                 program=program, alternative=alternative,
                                 sber_price=premium, repair_rub=repair_rub))

async def help_user(model, body: EmergencyRequest) -> Help:
    return await emergency_help(model, body)
```

Для POST /api/future-lab/analyze нужны пять полей. Пример входа и [полные ответы в порядке примеров стенда](../backend/reviewed_v5.json) относятся к вымышленным условиям DEMO-A и DEMO-B, fixture-v1.

```json
{"store":"ozon","product_name":"Ноутбук ASUS","product_price":85000,"user_lifestyle":"Ношу каждый день","user_situation":"Пролью кофе"}
```

Ответ Analysis содержит need_score, verdict, verdict_title, human_explanation, rule_reference, pitfalls, comparison. Модель предлагает ScoredFinding с кодом, фрагментом, уровнем и точным пунктом. Граф проверяет их. Сервер формирует объяснения и разницу цен. Для примера ожидаются high, covered, п. 2 и 3400 ₽. Порог 20 000 ₽ — учебная эвристика. Отсутствие сведений о детях не подтверждает низкий риск. Даже low совместим с covered.

Михаилу нужно подтвердить источник выбранных рисков, цен, категории, осмотра и связи с программой. В запросе v5 этих данных нет. Без выбранных рисков запросить выбор через интерфейс. Не переносить значения fixture в общий сервер. Формат Program и Clause описан в [разделе RAG](future-lab-v4.md). До проверки источника передавать program=None, результат partial с пояснением «Нужны уточнения». Если нет цены, возвращается null. Подтверждение осмотра передаётся только сервером через inspection_confirmed в режиме demo. Не подтверждены применимость ожидания 14 дней, франшизы 0 ₽ или 20%, порога 70%, выплаты 85–90% и реальная услуга экспресс-осмотра.

Для POST /api/emergency/help пример запроса следующий.

```json
{"product_name":"Ноутбук ASUS","policy_number":"SBER-2026-8841","incident_description":"Только что пролил чай на клавиатуру"}
```

Модель получает только incident_description и возвращает Incident. Сервер добавляет три проверенные инструкции, три позиции доказательств, спокойный заголовок и черновик с дословным рассказом. Время сервера со смещением UTC используется как приблизительное время события только при явном «только что» в начале. Пользователь сверяет текст до отправки. Проверка принадлежности полиса остаётся на сервере. Не журналировать данные заявителя. Никаких обещаний возмещения. Для обоих маршрутов применять ai_http_error к GigaChatError и InvalidAgentOutput. Не подменять 502/503 кэшем.

## Репетиция

Из backend запусти одну команду для Swagger или для расширения соответственно.

```powershell
.\.venv\Scripts\python.exe -m uvicorn demo_v5:app --port 8000
.\.venv\Scripts\python.exe -m uvicorn demo_v5:widget_app --port 8000
```

В /docs первого стенда выбери Examples. Для автономного показа укажи cached_demo=true. Это параметр только локального стенда. Запись помечена в тексте и X-Source. Ключ включает тип, промпт, конфигурацию модели и полный контекст с версиями. Для ЧП доступен исключительно архивный вымышленный пример от 16 декабря 17:22 +05:00. Не подключать архив к пользовательским обращениям, оценщику или общему серверу.

Ветка расширения 0cba8a8, extension/content.js передаёт массив daily/family/stationary или пропускает поле. Второй стенд преобразует массив отдельно. Виктору, Айдару и Михаилу согласовать формат, отсутствие отметки о низких бытовых рисках и список фраз для кражи и потери. Сейчас защитный фильтр виджета заменяет часть таких советов. Калькулятор /api/policy/calculate отсутствует на стенде, отвечает 404.

## Проверки

122 локальных теста прошли, шесть прежних сетевых пропущены. Четыре прямых вызова через TestClient с настоящей моделью вернули валидные ответы. Ноутбук Ozon high и п. 2 за 3,44 с, смартфон DNS high и п. 1 за 3,20 с, монитор low и п. 1 за 1,67 с, ЧП liquid за 2,31 с. Время включает обращение к API. Это отдельные наблюдения.

В Chrome с расширением на тестовой карточке Ozon через widget_app прошёл анализ с четырьмя блоками. ЧП сначала вернул 502, точная причина не записана. После нормализации регистра и конечных знаков фрагмента повтор прошёл с тремя действиями, тремя пунктами и черновиком. Реальные страницы магазинов, основной RAG и независимый набор из 40 событий ещё не проверены.
