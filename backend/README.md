
# Insurance Backend

Backend for the "Insurance in One Click" hackathon project.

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

Install dependencies:

    pip install -r requirements.txt

## Run

    uvicorn app.main:app --reload

## API Documentation

After starting the application:

- http://127.0.0.1:8000/docs
- http://127.0.0.1:8000/redoc

## Database

SQLite database is created automatically
when the application starts.
