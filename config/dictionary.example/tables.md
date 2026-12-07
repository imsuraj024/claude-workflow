# Tables

The thin data dictionary: only the tables behind the most frequent reports. The
data-fetcher reads this file first and stops when a table it needs is not
listed. Each report adds the definitions it needed, and a definition counts only
after the engineer confirms it.

A row that still holds placeholders is not an entry. Copy the row once per
table and fill every cell.

| Table | Source | Grain | Key | Meaning | Confirmed by |
|---|---|---|---|---|---|
| <<TABLE_NAME>> | <<TABLE_SOURCE>> | <<TABLE_GRAIN>> | <<TABLE_KEY>> | <<TABLE_MEANING>> | <<TABLE_CONFIRMED_BY>> |
