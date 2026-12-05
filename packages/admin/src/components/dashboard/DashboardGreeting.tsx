import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import { greetingName, greetingPeriod } from "../../lib/dashboard-greeting.js";

const MINUTE_MS = 60 * 1000;

/** The current time, updated every minute, so the greeting turns over at noon and 5 pm. */
function useNow(): Date {
	const [now, setNow] = React.useState(() => new Date());
	React.useEffect(() => {
		const timer = window.setInterval(() => setNow(new Date()), MINUTE_MS);
		return () => window.clearInterval(timer);
	}, []);
	return now;
}

export function DashboardGreeting({
	user,
	context,
	attention,
}: {
	user: { name?: string | null } | null | undefined;
	/** The company and site, or the site's name. */
	context: string[];
	/** Things waiting for the user; undefined until known. */
	attention?: number;
}) {
	const { t, i18n } = useLingui();
	const now = useNow();
	const name = greetingName(user);
	const period = greetingPeriod(now);
	const greeting = name
		? period === "morning"
			? t`Good morning, ${name}`
			: period === "afternoon"
				? t`Good afternoon, ${name}`
				: t`Good evening, ${name}`
		: period === "morning"
			? t`Good morning`
			: period === "afternoon"
				? t`Good afternoon`
				: t`Good evening`;
	const today = i18n.date(now, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

	return (
		<div className="grid min-w-0 gap-1" data-testid="dashboard-greeting" data-period={period}>
			<h1 className="sr-only">{t`Dashboard`}</h1>
			<p
				dir="auto"
				data-testid="dashboard-greeting-text"
				className="text-xl leading-tight font-semibold text-balance @md:text-2xl"
			>
				{greeting}
			</p>
			<p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-kumo-subtle">
				{context.map((part, index) => (
					<span key={index} className="flex min-w-0 items-center gap-2">
						{index > 0 && <span aria-hidden="true">·</span>}
						<bdi dir="auto" className="min-w-0 truncate font-medium text-kumo-default">
							{part}
						</bdi>
					</span>
				))}
				<span className="flex items-center gap-2">
					{context.length > 0 && <span aria-hidden="true">·</span>}
					<time dateTime={now.toISOString().slice(0, 10)}>{today}</time>
				</span>
			</p>
			{attention !== undefined && (
				<p className="text-sm text-kumo-subtle" data-testid="dashboard-attention-summary">
					{attention === 0
						? t`Nothing needs your attention right now.`
						: plural(attention, {
								one: "One thing needs your attention.",
								other: "# things need your attention.",
							})}
				</p>
			)}
		</div>
	);
}
