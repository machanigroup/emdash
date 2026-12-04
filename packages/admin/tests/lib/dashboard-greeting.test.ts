import { describe, expect, it } from "vitest";

import { greetingName, greetingPeriod } from "../../src/lib/dashboard-greeting.js";

/** A time on the browser's own clock. */
const at = (hour: number, minute = 0) => new Date(2026, 11, 4, hour, minute);

describe("greetingPeriod", () => {
	it.each([
		[0, 0, "morning"],
		[6, 30, "morning"],
		[11, 59, "morning"],
		[12, 0, "afternoon"],
		[14, 15, "afternoon"],
		[16, 59, "afternoon"],
		[17, 0, "evening"],
		[21, 0, "evening"],
		[23, 59, "evening"],
	] as const)("calls %i:%i the %s", (hour, minute, period) => {
		expect(greetingPeriod(at(hour, minute))).toBe(period);
	});

	it("reads the hour in the browser's timezone, not UTC", () => {
		// The tests run in America/New_York, where 15:30 UTC is 10:30 in the morning.
		expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/New_York");
		expect(greetingPeriod(new Date("2026-12-04T15:30:00.000Z"))).toBe("morning");
		// 21:30 UTC is 16:30 in New York: still the afternoon there.
		expect(greetingPeriod(new Date("2026-12-04T21:30:00.000Z"))).toBe("afternoon");
		expect(greetingPeriod(new Date("2026-12-04T22:00:00.000Z"))).toBe("evening");
	});
});

describe("greetingName", () => {
	it("uses the first word of the name", () => {
		expect(greetingName({ name: "  Asha   Rao " })).toBe("Asha");
	});

	it("has no name for people without one", () => {
		expect(greetingName({ name: "" })).toBeNull();
		expect(greetingName({})).toBeNull();
		expect(greetingName(undefined)).toBeNull();
	});
});
