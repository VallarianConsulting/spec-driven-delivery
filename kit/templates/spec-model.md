# Bring your own model

Answering by evidence, the ambition pass and compare-to-best need a model. With none configured the tool says "skipped: no model configured" and refuses approval; a human can always answer. The default config uses `answer_mode: human` and no model.

**Suggested default: Fable**, through the Anthropic API. Set `ANTHROPIC_API_KEY` in your environment and set `"answer_mode": "evidence"`; leave `model` out and Fable is used.

**Or paste the key in the dashboard:** on your own computer, open the dashboard's Connections page, choose OpenRouter or Anthropic and save the key. It is kept encrypted on this machine, never in `spec.config.json`, and an environment key still wins. `spec doctor` says which key is used.

**Any provider** with an OpenAI-compatible endpoint works through config:

    {
      "answer_mode": "evidence",
      "model": {
        "provider": "openai-compatible",
        "base_url": "https://your-provider.example/v1",
        "name": "your-model-name",
        "api_key_env": "SPEC_API_KEY"
      }
    }

Rules for keys:

- The config names an environment variable, never a value, and the name must start with `SPEC_` (for example `SPEC_API_KEY`). Anything else is refused, because the config file lives in your repo and a pull request can edit it.
- A key is only sent over https (or to localhost).
- A key goes only to a host you chose in your environment, not one named in the repo file: set `SPEC_BASE_URL` to the endpoint, or list trusted hosts in `SPEC_KEY_HOSTS` (comma separated).
- `SPEC_MODEL` overrides the model name.

## Screens

The spec model is told to lean towards a richer front end: it proposes a React app, never plain HTML, for a new screen, it suggests one of three levels for each (Clean, Graphical or Immersive; Graphical is the usual choice), says why, and names the level in the spec in its own words. The person picks the level, and the pick fixes the front-end stack in the plan and in every ticket of that screen.

## Notifications

`"notify": [{"type": "stdout"}, {"type": "webhook", "url": "..."}, {"type": "slack", "url": "..."}]` tells a human when a question needs them, a spec is approved, or approval is refused. None are required.
