import { describe, expect, it } from "vitest";

import "../../../dist/styles.css";
import {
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
});
