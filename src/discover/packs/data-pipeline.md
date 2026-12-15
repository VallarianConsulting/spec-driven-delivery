# Data pipeline question pack

Extra questions for data-pipeline projects, and what each is for. Select this
pack when the target repo is a data pipeline; the product owner can override.

## Questions

- **pipeline-sources**: What are the data sources, and how fresh must the data be?
  - why: sources and freshness requirements set the ingestion design
- **pipeline-schedule**: How often does it run — batch on a schedule, or streaming?
  - why: scheduling and mode determine the architecture
- **pipeline-quality**: What data-quality checks gate each stage?
  - why: quality gates prevent silent corruption downstream
- **pipeline-replay**: Can it replay or reprocess past data, and how?
  - why: replay is needed for backfills and for fixing bad data