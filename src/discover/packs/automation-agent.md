# Automation agent question pack

Extra questions for automation-agent projects, and what each is for. Select this
pack when the target repo is an automation agent; the product owner can override.

## Questions

- **agent-trigger**: What triggers the agent, and how often does it run?
  - why: the trigger defines the entry point and the expected load
- **agent-idempotency**: Is it safe to run twice on the same input?
  - why: idempotency prevents duplicate side effects on retries
- **agent-failure**: What happens when a step fails — retry, alert, or stop?
  - why: failure handling is the agent's reliability contract
- **agent-observability**: How is the agent's behavior observed and audited?
  - why: observability is what makes an autonomous agent trustworthy