import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const gteMock = vi.fn();
  const eqStatusMock = vi.fn(() => ({ gte: gteMock }));
  const eqChannelMock = vi.fn(() => ({ eq: eqStatusMock }));
  const selectMock = vi.fn(() => ({ eq: eqChannelMock }));
  const fromMock = vi.fn(() => ({ select: selectMock }));
  const getSupabaseAdminMock = vi.fn(() => ({ from: fromMock }));
    const sendInitiatedMock = vi.fn(async (_phone: string, _opts: unknown) => ({
      ok: true as const,
      idMessage: "wamid.keep",
    }));
  const getTemplateNameMock = vi.fn((key: string) => `${key}_tpl`);

  return {
    gteMock,
    eqStatusMock,
    eqChannelMock,
    selectMock,
    fromMock,
    getSupabaseAdminMock,
    sendInitiatedMock,
    getTemplateNameMock,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdmin: mocks.getSupabaseAdminMock,
}));

vi.mock("@/lib/whatsapp/outbound", () => ({
  sendMetaWhatsAppInitiatedWithLog: mocks.sendInitiatedMock,
}));

vi.mock("@/lib/whatsapp/templateConfig", async () => {
  const actual = await vi.importActual<typeof import("@/lib/whatsapp/templateConfig")>(
    "@/lib/whatsapp/templateConfig"
  );
  return {
    ...actual,
    getWhatsAppTemplateName: mocks.getTemplateNameMock,
  };
});

describe("runTemplateKeepalive", () => {
  const originalPhone = process.env.WHATSAPP_TEMPLATE_KEEPALIVE_PHONE;
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

  afterEach(() => {
    vi.clearAllMocks();
    if (originalPhone === undefined) delete process.env.WHATSAPP_TEMPLATE_KEEPALIVE_PHONE;
    else process.env.WHATSAPP_TEMPLATE_KEEPALIVE_PHONE = originalPhone;
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  });

  it("sends all eight templates to the default phone when none were sent recently", async () => {
    delete process.env.WHATSAPP_TEMPLATE_KEEPALIVE_PHONE;
    process.env.NEXT_PUBLIC_APP_URL = "https://app.example.com";
    mocks.gteMock.mockResolvedValue({ data: [], error: null });

    const { runTemplateKeepalive, DEFAULT_TEMPLATE_KEEPALIVE_PHONE } = await import("./templateKeepalive");
    const result = await runTemplateKeepalive(new Date("2026-12-22T12:00:00.000Z"));

    expect(result.ok).toBe(true);
    expect(result.phone).toBe(DEFAULT_TEMPLATE_KEEPALIVE_PHONE);
    expect(mocks.sendInitiatedMock).toHaveBeenCalledTimes(8);
    expect(mocks.sendInitiatedMock.mock.calls[0]?.[0]).toBe(DEFAULT_TEMPLATE_KEEPALIVE_PHONE);
    expect(result.results.every((r) => r.status === "sent")).toBe(true);
  });

  it("skips a template that was already kept alive within 90 days", async () => {
    mocks.gteMock.mockResolvedValue({
      data: [{ payload: { templateName: "lobby_new_question_tpl" } }],
      error: null,
    });

    const { runTemplateKeepalive } = await import("./templateKeepalive");
    const result = await runTemplateKeepalive(new Date("2026-12-22T12:00:00.000Z"));

    expect(result.results.find((r) => r.key === "lobby_new_question")?.status).toBe("skipped_recent");
    expect(mocks.sendInitiatedMock).toHaveBeenCalledTimes(7);
  });
});
