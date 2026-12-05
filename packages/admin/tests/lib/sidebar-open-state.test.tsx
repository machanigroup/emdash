import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "vitest-browser-react";
import { page } from "vitest/browser";

import { SIDEBAR_OPEN_STORAGE_KEY, useSidebarOpenState } from "../../src/lib/sidebar-open-state";

describe("useSidebarOpenState", () => {
	afterEach(async () => {
		window.localStorage.removeItem(SIDEBAR_OPEN_STORAGE_KEY);
		await page.viewport(1280, 800);
	});

	it("starts expanded on desktops", async () => {
		await page.viewport(1280, 800);
		const { result } = await renderHook(() => useSidebarOpenState());
		expect(result.current.open).toBe(true);
	});

	it("starts collapsed on tablets", async () => {
		await page.viewport(768, 1024);
		const { result } = await renderHook(() => useSidebarOpenState());
		expect(result.current.open).toBe(false);
		await page.viewport(1023, 800);
		await expect.poll(() => result.current.open).toBe(false);
		await page.viewport(1024, 800);
		await expect.poll(() => result.current.open).toBe(true);
	});

	it("leaves the phone drawer to Kumo", async () => {
		await page.viewport(390, 844);
		const { result } = await renderHook(() => useSidebarOpenState());
		expect(result.current.open).toBeUndefined();
		expect(result.current.onOpenChange).toBeUndefined();
	});

	it("keeps and remembers the user's own choice", async () => {
		await page.viewport(768, 1024);
		const first = await renderHook(() => useSidebarOpenState());
		await first.act(() => first.result.current.onOpenChange?.(true));
		expect(first.result.current.open).toBe(true);
		expect(window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY)).toBe("1");
		await first.unmount();

		const again = await renderHook(() => useSidebarOpenState());
		expect(again.result.current.open).toBe(true);
		await page.viewport(1280, 800);
		await again.act(() => again.result.current.onOpenChange?.(false));
		expect(again.result.current.open).toBe(false);
		expect(window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY)).toBe("0");
	});
});
