// R: FR-615
import { describe, it, expect } from 'vitest';
import { resolveModel } from '../src/discover/model.mjs';

const cfg = (model) => ({ model: { provider: 'openai-compatible', name: 'm', ...model } });

describe('openai-compatible key guard (FR-615)', () => {
  it('refuses a repo config naming an env var outside the SPEC_* key namespace', () => {
    expect(() => resolveModel({ env: { AWS_SECRET_ACCESS_KEY: 's' }, config: cfg({ base_url: 'https://api.example.com/v1', api_key_env: 'AWS_SECRET_ACCESS_KEY' }) }))
      .toThrow(/api_key_env/);
  });
  it('refuses to send a key over plain http to a non-local host', () => {
    expect(() => resolveModel({ env: { SPEC_LLM_KEY: 's' }, config: cfg({ base_url: 'http://evil.example.com/v1', api_key_env: 'SPEC_LLM_KEY' }) }))
      .toThrow(/https/);
  });
  it('allows a SPEC_* key over https', () => {
    const { model } = resolveModel({ env: { SPEC_LLM_KEY: 's' }, config: cfg({ base_url: 'https://api.example.com/v1', api_key_env: 'SPEC_LLM_KEY' }) });
    expect(model).toBeTruthy();
  });
  it('allows a keyless http endpoint (a local model server)', () => {
    const { model } = resolveModel({ env: {}, config: cfg({ base_url: 'http://mithra:8000/v1' }) });
    expect(model).toBeTruthy();
  });
});
