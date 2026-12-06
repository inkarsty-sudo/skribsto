/**
 * pickFolder's two faces. Desktop keeps the native dialog (and its
 * rejections propagate so callers can toast); Android drives the in-app
 * modal through resolveFolderPick. The resolver must never leak a pending
 * promise when a second pick starts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickFolder, resolveFolderPick, useFolderPick } from "./folderPick";

const { openMock } = vi.hoisted(() => ({ openMock: vi.fn() }));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => openMock(...args),
}));
vi.mock("./tauri", () => ({ isTauri: () => true }));

const DESKTOP_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile";

function stubUA(userAgent: string): void {
  vi.stubGlobal("navigator", { userAgent });
}

beforeEach(() => {
  openMock.mockReset();
  useFolderPick.setState({ open: false, title: "" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resolveFolderPick(null); // clear any dangling resolver
});

describe("pickFolder — desktop (native dialog)", () => {
  it("returns the picked directory", async () => {
    stubUA(DESKTOP_UA);
    openMock.mockResolvedValue("/books/novel");
    await expect(pickFolder("Choose")).resolves.toBe("/books/novel");
    expect(openMock).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: "Choose",
    });
  });

  it("maps a cancelled dialog to null", async () => {
    stubUA(DESKTOP_UA);
    openMock.mockResolvedValue(null);
    await expect(pickFolder("Choose")).resolves.toBeNull();
  });

  it("lets native-dialog errors propagate for the caller's toast", async () => {
    stubUA(DESKTOP_UA);
    openMock.mockRejectedValue(new Error("nope"));
    await expect(pickFolder("Choose")).rejects.toThrow("nope");
  });
});

describe("pickFolder — mobile (in-app modal)", () => {
  it("opens the modal and resolves when the user selects", async () => {
    stubUA(ANDROID_UA);
    const pending = pickFolder("Receive");
    expect(useFolderPick.getState().open).toBe(true);
    expect(useFolderPick.getState().title).toBe("Receive");
    expect(openMock).not.toHaveBeenCalled();

    resolveFolderPick("/storage/emulated/0/Android/data/dev.skribsto.desktop/files");
    await expect(pending).resolves.toBe(
      "/storage/emulated/0/Android/data/dev.skribsto.desktop/files",
    );
    expect(useFolderPick.getState().open).toBe(false);
  });

  it("resolves null on cancel", async () => {
    stubUA(ANDROID_UA);
    const pending = pickFolder("Receive");
    resolveFolderPick(null);
    await expect(pending).resolves.toBeNull();
  });

  it("cancels a leaked promise when a second pick starts", async () => {
    stubUA(ANDROID_UA);
    const first = pickFolder("One");
    const second = pickFolder("Two");
    await expect(first).resolves.toBeNull();
    expect(useFolderPick.getState().title).toBe("Two");
    resolveFolderPick("/picked");
    await expect(second).resolves.toBe("/picked");
  });
});
