.PHONY: backend web seed test tunnel

backend:
	cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000

web:
	cd web && npm run dev

seed:
	cd backend && .venv/bin/python -m app.seed --reset

test:
	cd backend && .venv/bin/pytest -q
	@if [ -f web/package.json ] && grep -q '"check:isolation"' web/package.json; then \
		cd web && npm run check:isolation; \
	fi

tunnel:
	cloudflared tunnel --url http://localhost:8000
