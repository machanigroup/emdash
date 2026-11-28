import { Parser } from "htmlparser2";

const ALLOWED_ELEMENTS = new Set([
	"svg",
	"g",
	"defs",
	"symbol",
	"use",
	"title",
	"desc",
	"metadata",
	"path",
	"rect",
	"circle",
	"ellipse",
	"line",
	"polyline",
	"polygon",
	"text",
	"tspan",
	"textPath",
	"image",
	"a",
	"switch",
	"marker",
	"pattern",
	"mask",
	"clipPath",
	"linearGradient",
	"radialGradient",
	"stop",
	"filter",
	"feBlend",
	"feColorMatrix",
	"feComponentTransfer",
	"feComposite",
	"feConvolveMatrix",
	"feDiffuseLighting",
	"feDisplacementMap",
	"feDistantLight",
	"feDropShadow",
	"feFlood",
	"feFuncA",
	"feFuncB",
	"feFuncG",
	"feFuncR",
	"feGaussianBlur",
	"feImage",
	"feMerge",
	"feMergeNode",
	"feMorphology",
	"feOffset",
	"fePointLight",
	"feSpecularLighting",
	"feSpotLight",
	"feTile",
	"feTurbulence",
	"style",
	"view",
]);

const ALLOWED_ATTRIBUTE_PREFIXES = new Set(["xlink", "xml", "xmlns"]);
const LINK_ATTRIBUTES = new Set(["href", "xlink:href"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]*$/i;
const FRAGMENT_URL = /^url\(['"]?#/;
const SAFE_LINK_PROTOCOL = /^(?:https?:|mailto:)/i;
// eslint-disable-next-line no-control-regex -- browsers ignore these characters inside URLs
const IGNORED_URL_CHARS = /[\x00-\x20\x7F]+/g;
const UNSAFE_CSS =
	/@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding|url\s*\(\s*(?!['"]?#)/i;
const SVG_DECLARATION =
	/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE\s+svg[^>[]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i;

function escapeText(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeAttribute(value: string): string {
	return escapeText(value).replaceAll('"', "&quot;");
}

function isSafeLink(element: string, value: string): boolean {
	const url = value.replace(IGNORED_URL_CHARS, "");
	if (url.startsWith("#")) return true;
	if (element === "a") return SAFE_LINK_PROTOCOL.test(url);
	return (element === "image" || element === "feImage") && SAFE_DATA_IMAGE.test(value.trim());
}

function keepAttribute(element: string, name: string, value: string): boolean {
	const lower = name.toLowerCase();
	if (lower.startsWith("on")) return false;
	const colon = name.indexOf(":");
	if (colon !== -1 && !ALLOWED_ATTRIBUTE_PREFIXES.has(name.slice(0, colon))) return false;
	if (LINK_ATTRIBUTES.has(name)) return isSafeLink(element, value);
	if (lower === "style") return !UNSAFE_CSS.test(value);
	const compact = value.replace(IGNORED_URL_CHARS, "").toLowerCase();
	if (compact.includes("javascript:") || compact.includes("vbscript:")) return false;
	return !compact.includes("url(") || FRAGMENT_URL.test(compact);
}

/**
 * Rebuild an SVG document from an allow-list of elements and attributes.
 *
 * Scripts, `foreignObject`, animation elements, event-handler attributes,
 * links that aren't fragment, http(s) or mailto, external resource
 * references, comments, processing instructions and doctypes are removed.
 * A dropped element takes its children with it. Returns null when the input
 * is not an SVG document, including one whose doctype declares entities.
 */
export function sanitizeSvg(source: string): string | null {
	if (!SVG_DECLARATION.test(source)) return null;

	let output = "";
	let skipDepth = 0;
	let rootSeen = false;
	let rootClosed = false;
	const open: Array<{ name: string; kept: boolean }> = [];
	let insideStyle = false;
	let styleText = "";

	const parser = new Parser(
		{
			onopentag(name, attributes) {
				if (skipDepth > 0 || rootClosed || (!rootSeen && name !== "svg")) {
					skipDepth++;
					open.push({ name, kept: false });
					return;
				}
				if (!ALLOWED_ELEMENTS.has(name)) {
					skipDepth++;
					open.push({ name, kept: false });
					return;
				}
				rootSeen = true;
				let tag = `<${name}`;
				for (const [attribute, value] of Object.entries(attributes)) {
					if (keepAttribute(name, attribute, value)) {
						tag += ` ${attribute}="${escapeAttribute(value)}"`;
					}
				}
				output += `${tag}>`;
				open.push({ name, kept: true });
				if (name === "style") {
					insideStyle = true;
					styleText = "";
				}
			},
			ontext(text) {
				if (skipDepth > 0 || !rootSeen || rootClosed) return;
				if (insideStyle) {
					styleText += text;
					return;
				}
				output += escapeText(text);
			},
			onclosetag(name) {
				const entry = open.pop();
				if (!entry) return;
				if (!entry.kept) {
					skipDepth--;
					return;
				}
				if (name === "style") {
					insideStyle = false;
					if (!UNSAFE_CSS.test(styleText)) output += escapeText(styleText);
				}
				output += `</${name}>`;
				if (open.length === 0) rootClosed = true;
			},
		},
		{ xmlMode: true, decodeEntities: true, recognizeSelfClosing: true },
	);
	parser.write(source);
	parser.end();

	return rootSeen ? output : null;
}
