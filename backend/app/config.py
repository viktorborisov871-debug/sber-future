from os import environ

DATABASE_URL = environ.get("DATABASE_URL", "sqlite:///./insurance.db")

APP_TITLE = "Insurance Backend"
APP_VERSION = "0.1.0"
