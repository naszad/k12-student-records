SHELL := /bin/bash
PYTHON := .venv/bin/python
PIP := .venv/bin/pip

.PHONY: setup env db-up db-wait db-migrate seed risk eval reset verify verify-db capture-sql build dev clean

env:
	@if [ ! -f .env ]; then cp .env.example .env && echo "Created .env from .env.example"; fi

setup: env
	npm install
	@if [ ! -d .venv ]; then python3 -m venv .venv; fi
	$(PIP) install --upgrade pip
	$(PIP) install -r python/requirements.txt
	$(MAKE) db-up
	$(MAKE) db-wait
	$(MAKE) db-migrate
	$(MAKE) seed
	$(MAKE) risk

db-up: env
	docker compose up -d db

db-wait:
	@echo "Waiting for PostgreSQL 17 + pgvector to become healthy..."
	@for i in $$(seq 1 30); do \
		if docker compose exec -T db pg_isready -U k12_admin -d k12_records >/dev/null 2>&1; then \
			echo "PostgreSQL is ready."; \
			exit 0; \
		fi; \
		sleep 2; \
	done; \
	echo "Timed out waiting for PostgreSQL."; exit 1

db-migrate: env
	node scripts/setup-db.mjs

seed: env
	$(PYTHON) python/seed.py --reset --seed 333

risk: env
	$(PYTHON) python/run_risk_scoring.py

eval: env
	$(PYTHON) python/evaluate_risk_model.py

reset: env
	docker compose down -v
	$(MAKE) db-up
	$(MAKE) db-wait
	$(MAKE) db-migrate
	$(MAKE) seed
	$(MAKE) risk

verify: env
	$(PYTHON) python/verify_all.py

verify-db: env
	$(PYTHON) python/verify_all.py --skip-http

capture-sql: env
	$(PYTHON) python/capture_sql_evidence.py

build: env
	npm run build

dev: env
	npm run dev
