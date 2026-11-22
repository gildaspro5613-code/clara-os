"""Grammar-only check. Never connects to PostgreSQL or applies migration 033.

Run with a separately installed pglast==7.24 on PYTHONPATH. This dependency is
verification tooling only and is intentionally absent from the app lockfile.
"""
from pathlib import Path
import re
from pglast import parse_sql, parse_plpgsql

source = Path("db/migrations/033_openai_reception_budget.sql").read_text()
source = re.sub(r"--[^\n]*", "", source)
statements = parse_sql(source)
assert len(statements) == 6
function = source[source.index("CREATE FUNCTION"):source.index("END $$;") + len("END $$;")]
assert len(parse_plpgsql(function)) == 1
for forbidden in ("IF NOT EXISTS", "GRANT ", "SECURITY DEFINER", "INSERT INTO ", "DROP ", "TRUNCATE TABLE "):
    assert forbidden not in source, forbidden
for barrier in ("RESET_FORBIDDEN", "UNCERTAIN_OWNER", "RECEIPT_CHANGED", "CHECKSUM", "synchronous_commit", "2100000", "900000", "3000000"):
    assert barrier in source, barrier
print("PASS: 6 SQL statements and PL/pgSQL trigger parsed; no migration executed.")
