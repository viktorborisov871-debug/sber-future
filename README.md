# Sber Future

Хакатонный прототип микрострахования для покупок и студенческих сервисов. Пользователь может смоделировать событие до покупки полиса, сравнить расходы и увидеть, какое условие влияет на выплату.

| Что открыть | Что доступно |
| --- | --- |
| [Демо-прототип](frontend/public/demo/index.html) | Магазин, симулятор, загрузка фото, цифровой паспорт, демо-полис, заявление и аналитика. Данные записываются в браузере. |
| [React и FastAPI](frontend/) | Future Lab с серверным расчётом выплаты и расходов с учётом цены полиса. |
| [План разработки](docs/roadmap.md) | Приоритеты MVP, модель данных и сценарий показа жюри. |
| [ИИ-модуль](docs/ai-module.md) | Настройка GigaChat, контракты FastAPI и запуск тестов. |
| [Материалы для защиты](docs/ai-presentation.md) | Архитектура ИИ, сценарий показа и результаты проверок. |

## Локальный запуск

Для первой демонстрации скачайте `frontend/public/demo/index.html` и откройте в браузере. Для основного проекта нужны Python 3.12 и Node.js 22.12 или новее.

В первом терминале, из корня репозитория:

```bash
cd backend
python -m venv .venv
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
# macOS / Linux
# source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m uvicorn app.main:app --reload
```

В другом терминале, из корня репозитория:

```bash
cd frontend
npm ci
npm run dev
```

Future Lab доступен на http://localhost:5173, прежний прототип — на http://localhost:5173/demo/, интерактивная схема API — на http://127.0.0.1:8000/docs.

## Проверки

- В `frontend/` выполните `npm run build`.
- В `backend/` выполните `python -m pytest -q` из активированного окружения.
- GitHub Actions запускает обе проверки на коммиты и pull requests.

Используйте вымышленные данные. Все тарифы, полисы и выплаты в проекте демонстрационные.
