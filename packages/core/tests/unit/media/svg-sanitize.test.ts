import { describe, expect, it } from "vitest";

import { sanitizeSvg } from "../../../src/media/svg-sanitize.js";

describe("sanitizeSvg", () => {
	it("keeps drawing elements and their presentation attributes", () => {
		const cleaned = sanitizeSvg(
			'<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/></svg>',
		);
		expect(cleaned).toBe(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="red"></stop></linearGradient></defs><rect width="10" height="10" fill="url(#g)"></rect></svg>',
		);
	});

	it("removes scripts, foreign content and event handlers", () => {
		const cleaned = sanitizeSvg(
			'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(3)"/></body></foreignObject><circle r="1" onclick="alert(4)" ONMOUSEOVER="alert(5)"/><set attributeName="onmouseover" to="alert(6)"/></svg>',
		);
		expect(cleaned).toBe('<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"></circle></svg>');
	});

	it("removes script links and external references but keeps fragment links", () => {
		const cleaned = sanitizeSvg(
			'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a href="java&#x09;script:alert(1)"><text>a</text></a><a xlink:href="https://example.com"><text>b</text></a><use href="#shape"/><use href="https://evil.example/sprite.svg#x"/><image href="https://tracker.example/p.png"/></svg>',
		);
		expect(cleaned).toBe(
			'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a><text>a</text></a><a xlink:href="https://example.com"><text>b</text></a><use href="#shape"></use><use></use><image></image></svg>',
		);
	});

	it("drops styles that load or run anything", () => {
		const cleaned = sanitizeSvg(
			'<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/x.css);</style><style>.a > b { fill: red }</style><rect style="fill: url(https://evil.example/)"/><rect style="fill: blue"/></svg>',
		);
		expect(cleaned).toBe(
			'<svg xmlns="http://www.w3.org/2000/svg"><style></style><style>.a &gt; b { fill: red }</style><rect></rect><rect style="fill: blue"></rect></svg>',
		);
	});

	it("does not expand entities declared in a doctype", () => {
		const cleaned = sanitizeSvg(
			'<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]><svg xmlns="http://www.w3.org/2000/svg"><text>&x;</text></svg>',
		);
		expect(cleaned).toBeNull();
	});

	it("accepts the public SVG doctype that editors export", () => {
		const cleaned = sanitizeSvg(
			'<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Adobe Illustrator -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>',
		);
		expect(cleaned).toBe('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"></path></svg>');
	});

	it("rejects documents that are not SVG", () => {
		expect(sanitizeSvg("<html><body><svg></svg></body></html>")).toBeNull();
		expect(sanitizeSvg("not an image")).toBeNull();
	});
});
