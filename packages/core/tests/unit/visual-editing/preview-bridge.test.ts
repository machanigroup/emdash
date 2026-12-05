// @vitest-environment jsdom

import { runInThisContext } from "node:vm";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	normalizeAdminOrigins,
	previewRef,
	previewSectionRef,
	renderPreviewBridge,
} from "../../../src/visual-editing/preview-bridge.js";

const ADMIN = "https://cms.example.org";

describe("previewRef", () => {
	it("annotates an element in a preview and nothing outside one", () => {
		expect(previewRef({ collection: "pages", id: "p1", field: "title", locale: "hi" })).toEqual({
			"data-emdash-ref": '{"collection":"pages","id":"p1","field":"title","locale":"hi"}',
		});
		expect(previewRef({ collection: "pages", id: "p1", field: "title" }, false)).toEqual({});
	});

	it("marks section wrappers with their blocks field and key", () => {
		expect(
			JSON.parse(
				previewSectionRef({ collection: "pages", id: "p1", field: "layout", key: "hero" })[
					"data-emdash-ref"
				] ?? "",
			),
		).toEqual({ collection: "pages", id: "p1", field: "layout.hero", kind: "section" });
	});
});

describe("normalizeAdminOrigins", () => {
	it("keeps http(s) origins only, once each", () => {
		expect(
			normalizeAdminOrigins([
				"https://cms.example.org/_emdash/admin",
				"https://cms.example.org",
				"javascript:alert(1)",
				"not a url",
			]),
		).toEqual([ADMIN]);
	});
});

interface Posted {
	source: string;
	type: string;
	[key: string]: unknown;
}

describe("preview bridge", () => {
	let parent: Window;
	let posted: Posted[];
	let listeners: [EventTarget, string, EventListenerOrEventListenerObject, unknown][];

	beforeEach(() => {
		listeners = [];
		for (const target of [window, document] as EventTarget[]) {
			const add = target.addEventListener.bind(target);
			vi.spyOn(target, "addEventListener").mockImplementation((type, listener, options) => {
				if (listener) listeners.push([target, type, listener, options]);
				add(type, listener, options);
			});
		}
		const frame = document.createElement("iframe");
		document.body.append(frame);
		parent = frame.contentWindow!;
		posted = [];
		vi.spyOn(parent, "postMessage").mockImplementation(((message: Posted, origin: string) => {
			if (origin !== ADMIN) throw new Error(`posted to ${origin}`);
			posted.push(message);
		}) as Window["postMessage"]);
		Object.defineProperty(window, "parent", { value: parent, configurable: true });
		window.history.replaceState({}, "", "/stories/launch?_preview=secret-token&lang=hi");
		document.body.innerHTML = `
			<main>
				<h1 id="title" data-emdash-ref='{"collection":"stories","id":"s1","field":"title"}'>Launch</h1>
				<div id="layout">
					<section id="hero" data-emdash-ref='{"collection":"stories","id":"s1","field":"layout.hero","kind":"section"}'>
						<h2 id="heading" data-emdash-ref='{"collection":"stories","id":"s1","field":"layout.hero.heading"}'>Hello</h2>
					</section>
					<section id="story" data-emdash-ref='{"collection":"stories","id":"s1","field":"layout.story","kind":"section"}'>
						<p id="body" data-emdash-ref='{"collection":"stories","id":"s1","field":"layout.story.body"}'><strong>Rich</strong> text</p>
					</section>
				</div>
				<a id="about" href="/about">About</a>
			</main>`;
		const script = renderPreviewBridge({ adminOrigins: [ADMIN] });
		runInThisContext(script.slice(script.indexOf(">") + 1, script.lastIndexOf("</script>")));
	});

	afterEach(() => {
		for (const [target, type, listener, options] of listeners) {
			target.removeEventListener(type, listener, options as boolean | EventListenerOptions);
		}
		delete (window as { __emdashPreviewBridge?: boolean }).__emdashPreviewBridge;
		Reflect.deleteProperty(window, "parent");
		vi.restoreAllMocks();
		document.body.innerHTML = "";
	});

	function send(data: Record<string, unknown>, origin = ADMIN, source: Window = parent) {
		window.dispatchEvent(
			new MessageEvent("message", { data: { source: "emdash-admin", ...data }, origin, source }),
		);
	}

	function click(id: string) {
		const event = new MouseEvent("click", { bubbles: true, cancelable: true });
		document.getElementById(id)!.dispatchEvent(event);
		return event;
	}

	it("stays inert until an allowed admin frames it", () => {
		send({ type: "init" }, "https://evil.example");
		send({ type: "init" }, ADMIN, window);
		const event = click("title");

		expect(event.defaultPrevented).toBe(false);
		expect(posted).toEqual([]);
		expect(document.querySelector("[data-emdash-preview-layer]")).toBeNull();
	});

	it("reports the page without its preview token, then the clicked field", () => {
		send({ type: "init" });
		expect(posted[0]).toEqual({
			source: "emdash-preview",
			type: "ready",
			path: "/stories/launch?lang=hi",
			entries: [{ collection: "stories", id: "s1" }],
		});

		const event = click("heading");
		expect(event.defaultPrevented).toBe(true);
		expect(posted[1]).toEqual({
			source: "emdash-preview",
			type: "select",
			ref: { collection: "stories", id: "s1", field: "layout.hero.heading" },
		});
	});

	it("keeps the preview on the page and asks the admin about links", () => {
		send({ type: "init" });
		const event = click("about");

		expect(event.defaultPrevented).toBe(true);
		expect(posted.at(-1)).toEqual({ source: "emdash-preview", type: "navigate", path: "/about" });
	});

	it("shows draft text in plain elements and leaves the rest to the reload", () => {
		send({ type: "init" });
		const entry = { collection: "stories", id: "s1" };
		send({
			type: "draft",
			entry,
			previous: { title: "Launch", "layout.story.body": "Rich text", "layout.hero.heading": "Hi" },
			values: { title: "Launch day", "layout.story.body": "Plain", "layout.hero.heading": "Hey" },
		});
		send({
			type: "draft",
			entry: { collection: "stories", id: "other" },
			previous: { title: "Launch day" },
			values: { title: "Other" },
		});

		expect(document.getElementById("title")!.textContent).toBe("Launch day");
		expect(document.getElementById("body")!.innerHTML).toBe("<strong>Rich</strong> text");
		expect(document.getElementById("heading")!.textContent).toBe("Hello");

		send({ type: "draft", entry, previous: { title: "Launch day" }, values: { title: "Launch!" } });
		expect(document.getElementById("title")!.textContent).toBe("Launch!");
	});

	it("reorders sections from the keyboard and reports the new order", () => {
		send({ type: "init", labels: { reorder: "Move section" } });
		document
			.getElementById("heading")!
			.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		const handle = document.querySelector<HTMLButtonElement>("[data-emdash-reorder]")!;
		expect(handle.getAttribute("aria-label")).toBe("Move section");

		handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));

		expect(Array.from(document.querySelectorAll("#layout > section"), (el) => el.id)).toEqual([
			"story",
			"hero",
		]);
		expect(posted.at(-1)).toEqual({
			source: "emdash-preview",
			type: "reorder",
			collection: "stories",
			id: "s1",
			field: "layout",
			keys: ["story", "hero"],
		});
	});
});
