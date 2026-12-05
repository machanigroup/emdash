/**
 * The dashboard greeting's time of day and the name it uses.
 */

const WHITESPACE = /\s+/;

export type GreetingPeriod = "morning" | "afternoon" | "evening";

/** Morning before noon, afternoon from noon until 5 pm, evening from 5 pm, on the browser's clock. */
export function greetingPeriod(date: Date): GreetingPeriod {
	const hour = date.getHours();
	if (hour < 12) return "morning";
	if (hour < 17) return "afternoon";
	return "evening";
}

/** The first word of the user's name, or null when they have no name. */
export function greetingName(user: { name?: string | null } | null | undefined): string | null {
	const first = user?.name?.trim().split(WHITESPACE)[0];
	return first || null;
}
