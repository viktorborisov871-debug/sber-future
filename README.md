
# Insurance Backend

| Что открыть | Что доступно |
| --- | --- |
| [Демо-прототип](frontend/public/demo/index.html) | Магазин, симулятор, загрузка фото, цифровой паспорт, демо-полис, заявление и аналитика. Данные записываются в браузере. |
| [React и FastAPI](frontend/) | Future Lab с серверным расчётом выплаты и расходов с учётом цены полиса. |
| [План разработки](docs/roadmap.md) | Приоритеты MVP, модель данных и сценарий показа жюри. |
| [ИИ-модуль](docs/ai-module.md) | Настройка GigaChat, контракты FastAPI и запуск тестов. |
| [Материалы для защиты](docs/ai-presentation.md) | Архитектура ИИ, сценарий показа и результаты проверок. |

## Technology Stack

- Python
- FastAPI
- SQLAlchemy
- SQLite
- Pydantic

## Project Structure

- app/main.py - FastAPI application
- app/config.py - application configuration
- app/database.py - database connection
- app/models.py - database models

## Installation

Create a virtual environment:

    python -m venv .venv

Activate it on Windows:

    .venv\Scripts\activate

Используйте вымышленные данные. Все тарифы, полисы и выплаты в проекте демонстрационные.

## Рассмотрение заявлений через GigaChat

Демозаказ создаёт полисы в FastAPI. Кабинет загружает их и историю заявлений из SQLite через `GET /api/policies`. При подаче заявления через `POST /api/policies/{policy_id}/claims` сервер проверяет сессию из HttpOnly-cookie, берёт условия и остаток лимита из сохранённого полиса и сохраняет результат вместе с номером полиса.

Демокабинет привязан к браузерной сессии. Для выдачи полисов под учётной записью нужно подключить аутентификацию. Старые полисы и заявления из браузера видны в прежнем кабинете, а новые заявления по таким полисам доступны в деморежиме. По умолчанию база создаётся в `backend/policies.sqlite3`. Переменная `SBER_POLICY_DB` задаёт путь к файлу базы.

1. Добавьте `GIGACHAT_CREDENTIALS` в окружение FastAPI. Для локального запуска скопируйте `backend/.env.example` в `backend/.env` и заполните ключ там. Если системное хранилище не доверяет сертификатам провайдера, задайте `GIGACHAT_CA_BUNDLE` с адресом PEM-файла доверенного корневого сертификата Минцифры. [Документация GigaChat](https://developers.sber.ru/docs/ru/gigachat/certificates).
2. Запустите FastAPI и Vite командами выше. Vite перенаправляет `/api` в FastAPI на порт 8000.
3. Оформите демополис в корзине, откройте кабинет и выберите «GigaChat · решение ИИ» в форме заявления.

Из папки `backend` запустите `python -m pytest -q`. Для отдельной проверки провайдера задайте `RUN_GIGACHAT_LIVE=1` в окружении и запустите `python -m pytest -q tests/test_gigachat_live.py`. Для живой проверки нужны действующий ключ и доступ FastAPI к серверам GigaChat.
