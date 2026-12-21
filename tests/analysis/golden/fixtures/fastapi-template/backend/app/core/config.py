import os


class Settings:
    PROJECT_NAME = os.getenv("PROJECT_NAME", "FastAPI")
    API_V1_STR = "/api/v1"
    SECRET_KEY = os.getenv("SECRET_KEY")
    POSTGRES_SERVER = os.getenv("POSTGRES_SERVER")
    POSTGRES_PASSWORD = os.getenv("POSTGRES_PASSWORD")
    SQLALCHEMY_DATABASE_URI = "postgresql+psycopg://"


settings = Settings()
