import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { SignInHandoverBanner } from "../../../src/components/settings/SignInHandoverBanner";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../../utils/layout";
import { render } from "../../utils/render";

const longHost = "partner-enquiries.regional-offices.example-company-group.com";

describe("sign-in handover banner", () => {
	it.each(
		MAIN_COLUMN_WIDTHS.flatMap((width) =>
			(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
		),
	)("keeps the Continue button inside the column at %ipx (%s)", async (width, dir) => {
		const screen = await render(
			<div data-testid="column" dir={dir} style={{ width }}>
				<SignInHandoverBanner handoverHost={longHost} pending={false} onContinue={() => {}} />
			</div>,
		);
		const button = screen.getByRole("button", { name: `Continue on ${longHost}` });
		await expect.element(button).toBeVisible();
		const column = screen.getByTestId("column").element().getBoundingClientRect();
		const box = button.element().getBoundingClientRect();
		expect(box.left).toBeGreaterThanOrEqual(column.left - 1);
		expect(box.right).toBeLessThanOrEqual(column.right + 1);
		expect(layoutOverflow(screen.getByTestId("column").element())).toEqual(FITS);
	});

	it("continues when the button is pressed", async () => {
		const onContinue = vi.fn();
		const screen = await render(
			<SignInHandoverBanner handoverHost="site.example" pending={false} onContinue={onContinue} />,
		);
		await userEvent.click(screen.getByRole("button", { name: "Continue on site.example" }));
		expect(onContinue).toHaveBeenCalledOnce();
	});
});
