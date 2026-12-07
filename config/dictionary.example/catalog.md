# Catalog

Not built yet. Set data.bigquery in config/workflow.config.json, then run
`npm run catalog`. It replaces this file with every table and view in the
configured datasets, from metadata only (bq ls and bq show; no table data is
read).
