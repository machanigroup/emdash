import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LoadError } from "../../../src/components/LoadError";
import { RequireDeploymentAdmin } from "../../../src/components/multisite/RequireDeploymentAdmin";
import { SiteHealthPage } from "../../../src/components/multisite/SiteHealthPage";
import { timeoutSignal } from "../../../src/lib/api/query-timeout";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({ fetchSiteHealth: vi.fn(), fetchOrganizations: vi.fn() }));
vi.mock("../../../src/lib/api/multisite-ops", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/multisite-ops")),
	fetchSiteHealth: api.fetchSiteHealth,
}));
vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	fetchOrganizations: api.fetchOrganizations,
}));

const timedOut = () => new DOMException("signal timed out", "TimeoutError");

beforeEach(() => {
	vi.clearAllMocks();
});

describe("loads that take too long give up", () => {
	it("aborts a query's request once the timeout passes", async () => {
		const signal = timeoutSignal(undefined, 20);
		await vi.waitFor(() => expect(signal.aborted).toBe(true));
		expect(signal.reason).toBeInstanceOf(DOMException);
		expect((signal.reason as DOMException).name).toBe("TimeoutError");
	});

	it("passes the timeout to the site health request and shows an error with a retry", async () => {
		api.fetchSiteHealth.mockRejectedValue(timedOut());
		const screen = await render(<SiteHealthPage />);

		const alert = screen.getByRole("alert");
		await expect.element(alert).toHaveTextContent("Failed to check site health");
		await expect.element(alert).toHaveTextContent("The server did not answer within 15 seconds.");
		expect(api.fetchSiteHealth).toHaveBeenCalledTimes(1);
		expect(api.fetchSiteHealth.mock.calls[0]![0].signal).toBeInstanceOf(AbortSignal);

		api.fetchSiteHealth.mockResolvedValue({ items: [], checkedAt: new Date().toISOString() });
		await screen.getByRole("button", { name: "Try again" }).click();
		await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
	});

	it("says it could not check access, rather than denying it, when the check times out", async () => {
		api.fetchOrganizations.mockRejectedValue(timedOut());
		const screen = await render(
			<RequireDeploymentAdmin>
				<p>Monitoring</p>
			</RequireDeploymentAdmin>,
		);

		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("Couldn't check your access to this page");
		expect(screen.getByText("Access denied").query()).toBeNull();
		expect(api.fetchOrganizations).toHaveBeenCalledTimes(1);
	});

	it("leaves out a description that only repeats the title", async () => {
		const screen = await render(
			<LoadError title="Failed to load people" error={new Error("Failed to load people")} />,
		);

		await expect.element(screen.getByRole("alert")).toHaveTextContent("Failed to load people");
		expect(screen.getByText("Failed to load people").elements()).toHaveLength(1);
	});
});
