FROM python:3.10
ENV PYTHONUNBUFFERED=1
WORKDIR /app/
COPY ./pyproject.toml ./uv.lock /app/
RUN pip install uv && uv sync --frozen --no-install-project
ENV PYTHONPATH=/app
COPY ./scripts /app/scripts
COPY ./alembic.ini /app/
COPY ./app /app/app
CMD ["fastapi", "run", "--workers", "4", "app/main.py"]
