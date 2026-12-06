import { describe, expect, it } from "vitest";

import "../../../dist/styles.css";
import {
	SETTINGS_GRID,
	SettingRow,
	SettingsFrame,
	SettingsSection,
} from "../../../src/components/settings/SettingsLayout";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../../utils/layout";
import { render } from "../../utils/render";

const longAddress = `https://${"a-very-long-subdomain-".repeat(4)}example.com`;

describe("settings sections in a grid", () => {
	it.each(
		MAIN_COLUMN_WIDTHS.flatMap((width) =>
			(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
		),
	)(
		"keep a row with a long unbroken address inside the column at %ipx (%s)",
		async (width, dir) => {
			const screen = await render(
				<div data-testid="column" dir={dir} style={{ width }}>
					<SettingsFrame
						title="General Settings"
						description="Site identity and reading preferences"
					>
						<form className="grid gap-8">
							<SettingsSection title="Site Identity">
								<SettingRow>
									<p className="truncate text-sm">{longAddress}</p>
								</SettingRow>
							</SettingsSection>
							<SettingsSection title="Reading">
								<SettingRow>
									<p className="text-sm">Posts per page</p>
								</SettingRow>
							</SettingsSection>
						</form>
					</SettingsFrame>
				</div>,
			);
			await expect.element(screen.getByText("Posts per page")).toBeVisible();
			expect(layoutOverflow(screen.getByTestId("column").element())).toEqual(FITS);
		},
	);

	it.each(MAIN_COLUMN_WIDTHS)("stretch to the whole column at %ipx", async (width) => {
		const screen = await render(
			<div data-testid="column" style={{ width }}>
				<SettingsFrame title="SEO" description="Search engines">
					<form className={SETTINGS_GRID}>
						<SettingsSection title="Search Engine Optimization">
							<SettingRow>
								<p className="text-sm">Title separator</p>
							</SettingRow>
						</SettingsSection>
						<SettingsSection title="Search Engine Verification">
							<SettingRow>
								<p className="text-sm">Google verification</p>
							</SettingRow>
						</SettingsSection>
					</form>
				</SettingsFrame>
			</div>,
		);
		const first = screen.getByText("Title separator").element().closest("section")!;
		const second = screen.getByText("Google verification").element().closest("section")!;
		const form = first.parentElement!;
		expect(form.getBoundingClientRect().width).toBe(width);
		const sideBySide = width >= 896;
		expect(first.getBoundingClientRect().top === second.getBoundingClientRect().top).toBe(
			sideBySide,
		);
		expect(layoutOverflow(screen.getByTestId("column").element())).toEqual(FITS);
	});
});
