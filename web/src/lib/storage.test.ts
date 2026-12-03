import { beforeEach, describe, expect, it, vi } from "vitest";

const ACTIVE_KEY = "wordleai.active.v1";
const CLIENT_KEY = "wordleai.client.v1";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("getClientId", () => {
  it("keeps one stable identifier when web storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is blocked", "SecurityError");
    });
    const { getClientId } = await import("./storage");

    const first = getClientId();
    const second = getClientId();

    expect(first).toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it("falls back to session storage and keeps it across module reloads", async () => {
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === window.localStorage) {
        throw new DOMException("localStorage is blocked", "SecurityError");
      }
      original.call(this, key, value);
    });

    const first = (await import("./storage")).getClientId();
    expect(sessionStorage.getItem(CLIENT_KEY)).toBe(first);

    vi.resetModules();
    const second = (await import("./storage")).getClientId();
    expect(second).toBe(first);
  });
});

describe("loadActive", () => {
  it("rejects legacy entries that have no session token", async () => {
    localStorage.setItem(
      ACTIVE_KEY,
      JSON.stringify({
        sessionId: "session-1",
        kind: "infinite",
        config: "en_5_normal",
        language: "en",
        dailyDate: null,
      }),
    );

    const { loadActive } = await import("./storage");
    expect(loadActive()).toBeNull();
  });

  it("restores a session token for authenticated requests", async () => {
    localStorage.setItem(
      ACTIVE_KEY,
      JSON.stringify({
        sessionId: "session-1",
        sessionToken: "signed-token",
        kind: "daily",
        config: "en_5_normal",
        language: "en",
        dailyDate: "2026-01-01",
      }),
    );

    const { loadActive } = await import("./storage");
    expect(loadActive()).toEqual({
      sessionId: "session-1",
      sessionToken: "signed-token",
      kind: "daily",
      config: "en_5_normal",
      language: "en",
      dailyDate: "2026-01-01",
    });
  });
});
