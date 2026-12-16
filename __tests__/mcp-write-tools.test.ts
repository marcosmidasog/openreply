import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ updateCampaign: vi.fn(), createCampaign: vi.fn(), findFirst: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { automation: { findFirst: state.findFirst } } }));
vi.mock("@/lib/campaigns/manage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/campaigns/manage")>()),
  updateCampaign: state.updateCampaign,
  createCampaign: state.createCampaign,
}));

import { callTool } from "../lib/integrations/mcp";

const writer = { workspaceId: "ws", keyId: "key", scopes: ["campaigns:read", "campaigns:write"] };

beforeEach(() => vi.clearAllMocks());

describe("MCP write tools", () => {
  it("pauses and resumes through the shared update rules, scoped to the key's workspace", async () => {
    state.updateCampaign.mockResolvedValue({ ok: true, data: { id: "c1", name: "Guía", isActive: false } });
    await expect(callTool(writer, "pause_campaign", { id: "c1" })).resolves.toEqual({ id: "c1", name: "Guía", isActive: false });
    expect(state.updateCampaign).toHaveBeenCalledWith("ws", "c1", { isActive: false });
    state.updateCampaign.mockResolvedValue({ ok: true, data: { id: "c1", name: "Guía", isActive: true } });
    await callTool(writer, "resume_campaign", { id: "c1" });
    expect(state.updateCampaign).toHaveBeenLastCalledWith("ws", "c1", { isActive: true });
  });

  it("reports a campaign from another workspace as not found", async () => {
    state.updateCampaign.mockResolvedValue({ ok: false, status: 404, error: "Campaign not found" });
    await expect(callTool(writer, "pause_campaign", { id: "foreign" })).rejects.toMatchObject({ status: 404 });
  });

  it("validates create input with the dashboard rules before touching the database", async () => {
    await expect(callTool(writer, "create_campaign", { name: "x", dmMessage: "hola", keywords: ["guia"] }))
      .rejects.toMatchObject({ status: 400 });
    expect(state.createCampaign).not.toHaveBeenCalled();
  });

  it("passes only the requested changes when updating", async () => {
    state.updateCampaign.mockResolvedValue({ ok: true, data: { id: "c1" } });
    state.findFirst.mockResolvedValue({ id: "c1", trackedLinks: [] });
    await callTool(writer, "update_campaign", { id: "c1", changes: { dmMessage: "Nuevo texto" } });
    expect(state.updateCampaign).toHaveBeenCalledWith("ws", "c1", { dmMessage: "Nuevo texto" });
  });
});
