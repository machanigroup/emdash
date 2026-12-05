import type { AdminManifest } from "../../lib/api";
import { CompanyInsights } from "./CompanyInsights.js";
import { ContentInsights } from "./ContentInsights.js";
import { TasksCard } from "./TasksCard.js";

const ROLE_CONTRIBUTOR = 20;

/**
 * The dashboard's tasks and content insights for the current site, and on a
 * multi-site deployment the same insights for each company the person may compare.
 */
export function WorkAndInsights({ manifest, role }: { manifest: AdminManifest; role: number }) {
	if (role < ROLE_CONTRIBUTOR) return null;
	return (
		<div className="@container space-y-6" data-testid="dashboard-work-insights">
			<div className="grid grid-cols-1 items-start gap-6 @4xl:grid-cols-3">
				<div className="min-w-0 @4xl:col-span-2">
					<ContentInsights showCalendar={!manifest.admin?.hiddenNavItems?.includes("calendar")} />
				</div>
				<div className="min-w-0">
					<TasksCard />
				</div>
			</div>
			{manifest.multiSite && <CompanyInsights />}
		</div>
	);
}
