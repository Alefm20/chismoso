import { describe, expect, it, vi } from "vitest";
import type { ChatItem } from "../state/stream";

vi.mock("@/server-actions/assistant", () => ({}));
vi.mock("@/server-actions/knowledge", () => ({}));

const { latestResumeProposal } = await import("./resume-pane");

const block = (id: string, kind = "resume-preview"): ChatItem => ({
  kind: "block",
  id,
  block: { kind, data: { id, tool: "resume_version", summary: "CV", risk: "write", status: "PENDING", expiresAt: null, error: null } },
});

describe("latestResumeProposal", () => {
  it("toma la última versión de CV e ignora otros bloques e ids raros", () => {
    const a = "11111111-1111-4111-8111-111111111111";
    const b = "22222222-2222-4222-8222-222222222222";
    expect(latestResumeProposal([])).toBeNull();
    expect(latestResumeProposal([block(a), block(b), block(a, "proposal")])).toBe(b);
    expect(latestResumeProposal([block("../x")])).toBeNull();
  });
});
