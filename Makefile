.PHONY: setup env db-up db-wait db-migrate seed risk rag-index eval reset verify verify-db capture-sql build dev

env:
	node scripts/cli.mjs env

setup:
	node scripts/cli.mjs setup

db-up:
	node scripts/cli.mjs db-up

db-wait:
	node scripts/cli.mjs db-wait

db-migrate:
	node scripts/cli.mjs db-migrate

seed:
	node scripts/cli.mjs seed

risk:
	node scripts/cli.mjs risk

rag-index:
	node scripts/cli.mjs rag-index

eval:
	node scripts/cli.mjs eval

reset:
	node scripts/cli.mjs reset

verify:
	node scripts/cli.mjs verify

verify-db:
	node scripts/cli.mjs verify-db

capture-sql:
	node scripts/cli.mjs capture-sql

build:
	node scripts/cli.mjs build

dev:
	node scripts/cli.mjs dev
