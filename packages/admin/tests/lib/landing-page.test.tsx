import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiResponseError, type ContentItem, type TranslationsResponse } from "../../src/lib/api";
import { render } from "../utils/render";

const mockFetchContent = vi.fn<(collection: string, id: string) => Promise<ContentItem>>();
const mockFetchTranslations =
	vi.fn<(collection: string, id: string) => Promise<TranslationsResponse>>();
const mockUseCurrentUser = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/api", async () => {
	const actual = await vi.importActual("../../src/lib/api");
	return {
		...actual,
		fetchContent: (collection: string, id: string) => mockFetchContent(collection, id),
		fetchTranslations: (collection: string, id: string) => mockFetchTranslations(collection, id),
	};
});

vi.mock("../../src/lib/api/current-user.js", () => ({ useCurrentUser: mockUseCurrentUser }));

const { currentContentLocale, useLandingPage } = await import("../../src/lib/landing-page");

function entry(overrides: Partial<ContentItem>): ContentItem {
	return {
		id: "home-en",
		type: "site_content",
		slug: "home",
		status: "published",
		locale: "en",
		translationGroup: "home-en",
		data: { title: "Home" },
		authorId: "someone-else",
		primaryBylineId: null,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		publishedAt: null,
		scheduledAt: null,
		liveRevisionId: null,
		draftRevisionId: null,
		...overrides,
	};
}

const englishHome = entry({});
const hindiHome = entry({ id: "home-hi", locale: "hi" });
const i18n = { defaultLocale: "en", locales: ["en", "hi"] };
const collections = { site_content: {} };

function Probe(props: { manifest: Parameters<typeof useLandingPage>[0]; routeLocale?: string }) {
	const link = useLandingPage(props.manifest, props.routeLocale);
	const text =
		link === null
			? "none"
			: link.kind === "choose"
				? "choose"
				: `${link.collection}/${link.entry.id}/${link.locale ?? "-"}`;
	return <output>{text}</output>;
}

describe("useLandingPage", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockUseCurrentUser.mockReturnValue({ data: { id: "editor", role: 40 } });
		mockFetchContent.mockImplementation(async (_collection, id) =>
			id === "home-hi" ? hindiHome : englishHome,
		);
		mockFetchTranslations.mockResolvedValue({
			translationGroup: "home-en",
			translations: [
				{ id: "home-en", locale: "en", slug: "home", status: "published", updatedAt: "" },
				{ id: "home-hi", locale: "hi", slug: "home", status: "published", updatedAt: "" },
			],
		});
	});

	it("opens the translation in the language being edited", async () => {
		const screen = await render(
			<Probe
				manifest={{ landingPage: { collection: "site_content", id: "home-en" }, collections, i18n }}
				routeLocale="hi"
			/>,
		);

		await expect.element(screen.getByText("site_content/home-hi/hi")).toBeInTheDocument();
	});

	it("opens the stored entry when it has no translation in that language", async () => {
		mockFetchTranslations.mockResolvedValue({
			translationGroup: "home-en",
			translations: [
				{ id: "home-en", locale: "en", slug: "home", status: "published", updatedAt: "" },
			],
		});

		const screen = await render(
			<Probe
				manifest={{ landingPage: { collection: "site_content", id: "home-en" }, collections, i18n }}
				routeLocale="hi"
			/>,
		);

		await expect.element(screen.getByText("site_content/home-en/en")).toBeInTheDocument();
	});

	it("shows nothing to an Author who can't edit the entry, and the entry to its own Author", async () => {
		mockUseCurrentUser.mockReturnValue({ data: { id: "author", role: 30 } });
		const manifest = { landingPage: { collection: "site_content", id: "home-en" }, collections };

		const screen = await render(<Probe manifest={manifest} />);
		await vi.waitFor(() => expect(mockFetchContent).toHaveBeenCalled());
		await expect.element(screen.getByText("none")).toBeInTheDocument();

		mockFetchContent.mockResolvedValue(entry({ authorId: "author" }));
		const own = await render(<Probe manifest={manifest} />);
		await expect.element(own.getByText("site_content/home-en/-")).toBeInTheDocument();
	});

	it("asks only Admins to choose a landing page when none is set", async () => {
		mockUseCurrentUser.mockReturnValue({ data: { id: "admin", role: 50 } });
		const screen = await render(<Probe manifest={{ collections }} />);
		await expect.element(screen.getByText("choose")).toBeInTheDocument();

		mockUseCurrentUser.mockReturnValue({ data: { id: "editor", role: 40 } });
		const editor = await render(<Probe manifest={{ collections }} />);
		await expect.element(editor.getByText("none")).toBeInTheDocument();
	});

	it("asks an Admin to choose again when the stored entry was deleted", async () => {
		mockUseCurrentUser.mockReturnValue({ data: { id: "admin", role: 50 } });
		mockFetchContent.mockRejectedValue(new ApiResponseError(404, "NOT_FOUND", "Not found"));

		const screen = await render(
			<Probe manifest={{ landingPage: { collection: "site_content", id: "gone" }, collections }} />,
		);

		await expect.element(screen.getByText("choose")).toBeInTheDocument();
	});
});

describe("currentContentLocale", () => {
	it("prefers the URL's language, then the admin's, then the site default", () => {
		expect(currentContentLocale(i18n, "hi", "en")).toBe("hi");
		expect(currentContentLocale(i18n, undefined, "hi")).toBe("hi");
		expect(currentContentLocale(i18n, "fr", "ar")).toBe("en");
		expect(currentContentLocale(undefined, "hi", "hi")).toBeUndefined();
	});
});
