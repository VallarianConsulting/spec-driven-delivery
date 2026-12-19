// Spec 009 (T-941): the two shared apps Vallarian registered on 2026-12-19. Client ids are public by design
// (PKCE and device flow, FR-930, FR-950); a team's own id still wins through connectors.*.client_id (covered in the oauth tests).
import { describe, it, expect } from "vitest";
import { LINEAR_CLIENT_ID, GITHUB_CLIENT_ID, LINEAR_LOOPBACK_PORT, LINEAR_CALLBACK_PATH } from "../src/connectors/constants.mjs";

describe("the shipped client ids are the registered ones (T-941)", () => {
  it("neither id is a placeholder", () => {
    expect(LINEAR_CLIENT_ID.startsWith("PLACEHOLDER")).toBe(false);
    expect(GITHUB_CLIENT_ID.startsWith("PLACEHOLDER")).toBe(false);
  });
  it("are Vallarian's registered apps", () => {
    expect(LINEAR_CLIENT_ID).toBe("abc4d0f94b46ff98df80b0dcb62557b6");
    expect(GITHUB_CLIENT_ID).toBe("Iv23li6fRMowYjrflxpc");
  });
  it("the loopback redirect still matches the registered one", () => {
    expect(`http://127.0.0.1:${LINEAR_LOOPBACK_PORT}${LINEAR_CALLBACK_PATH}`).toBe("http://127.0.0.1:47231/oauth/linear/callback");
  });
});
