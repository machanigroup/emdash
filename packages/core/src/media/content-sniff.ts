const SNIFF_BYTES = 4100;

/** How many leading bytes {@link contentMatchesType} needs to judge a file it can't read whole. */
export const UPLOAD_SNIFF_BYTES = SNIFF_BYTES;

function hasBytes(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
	if (bytes.byteLength < offset + signature.length) return false;
	return signature.every((byte, index) => bytes[offset + index] === byte);
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
	let text = "";
	for (let index = offset; index < offset + length && index < bytes.byteLength; index++) {
		text += String.fromCharCode(bytes[index] ?? 0);
	}
	return text;
}

function hasAscii(bytes: Uint8Array, text: string, offset = 0): boolean {
	return bytes.byteLength >= offset + text.length && asciiAt(bytes, offset, text.length) === text;
}

type Family =
	| "png"
	| "jpeg"
	| "gif"
	| "webp"
	| "bmff"
	| "jxl"
	| "tiff"
	| "pdf"
	| "matroska"
	| "ogg"
	| "wav"
	| "avi"
	| "flac"
	| "zip"
	| "gzip"
	| "ole"
	| "rtf"
	| "woff"
	| "woff2"
	| "otf"
	| "id3";

const ISO_BMFF_BOXES = new Set(["ftyp", "moov", "mdat", "free", "skip", "wide", "styp"]);

/** The file family a type's contents belong to, when its signature is distinctive. */
const TYPE_FAMILIES: Readonly<Record<string, readonly Family[]>> = {
	"image/png": ["png"],
	"image/apng": ["png"],
	"image/jpeg": ["jpeg"],
	"image/gif": ["gif"],
	"image/webp": ["webp"],
	"image/avif": ["bmff"],
	"image/heic": ["bmff"],
	"image/heif": ["bmff"],
	"image/jxl": ["jxl", "bmff"],
	"image/tiff": ["tiff"],
	"application/pdf": ["pdf"],
	"video/mp4": ["bmff"],
	"video/quicktime": ["bmff"],
	"video/x-m4v": ["bmff"],
	"video/3gpp": ["bmff"],
	"audio/mp4": ["bmff"],
	"audio/x-m4a": ["bmff"],
	"audio/m4a": ["bmff"],
	"video/webm": ["matroska"],
	"audio/webm": ["matroska"],
	"video/x-matroska": ["matroska"],
	"video/ogg": ["ogg"],
	"audio/ogg": ["ogg"],
	"application/ogg": ["ogg"],
	"audio/mpeg": ["id3"],
	"audio/mp3": ["id3"],
	"audio/aac": ["id3"],
	"audio/wav": ["wav"],
	"audio/wave": ["wav"],
	"audio/x-wav": ["wav"],
	"video/x-msvideo": ["avi"],
	"audio/flac": ["flac", "id3"],
	"audio/x-flac": ["flac", "id3"],
	"application/zip": ["zip"],
	"application/x-zip-compressed": ["zip"],
	"application/epub+zip": ["zip"],
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["zip"],
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["zip"],
	"application/vnd.openxmlformats-officedocument.presentationml.presentation": ["zip"],
	"application/vnd.oasis.opendocument.text": ["zip"],
	"application/vnd.oasis.opendocument.spreadsheet": ["zip"],
	"application/vnd.oasis.opendocument.presentation": ["zip"],
	"application/gzip": ["gzip"],
	"application/x-gzip": ["gzip"],
	"application/msword": ["ole"],
	"application/vnd.ms-excel": ["ole"],
	"application/vnd.ms-powerpoint": ["ole"],
	"application/rtf": ["rtf"],
	"text/rtf": ["rtf"],
	"font/woff": ["woff"],
	"font/woff2": ["woff2"],
	"font/otf": ["otf"],
};

/** The family whose distinctive signature the bytes start with, if any. */
function detectFamily(bytes: Uint8Array): Family | null {
	if (hasBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
	if (hasBytes(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
	if (hasAscii(bytes, "GIF87a") || hasAscii(bytes, "GIF89a")) return "gif";
	if (hasAscii(bytes, "RIFF")) {
		const form = asciiAt(bytes, 8, 4);
		if (form === "WEBP") return "webp";
		if (form === "WAVE") return "wav";
		if (form === "AVI ") return "avi";
	}
	if (ISO_BMFF_BOXES.has(asciiAt(bytes, 4, 4))) return "bmff";
	if (hasBytes(bytes, [0xff, 0x0a])) return "jxl";
	if (hasBytes(bytes, [0x49, 0x49, 0x2a, 0x00]) || hasBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a])) {
		return "tiff";
	}
	if (hasAscii(bytes, "%PDF-")) return "pdf";
	if (hasBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return "matroska";
	if (hasAscii(bytes, "OggS")) return "ogg";
	if (hasAscii(bytes, "fLaC")) return "flac";
	if (hasAscii(bytes, "ID3")) return "id3";
	if (hasBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) || hasBytes(bytes, [0x50, 0x4b, 0x05, 0x06])) {
		return "zip";
	}
	if (hasBytes(bytes, [0x1f, 0x8b, 0x08])) return "gzip";
	if (hasBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "ole";
	if (hasAscii(bytes, "{\\rtf")) return "rtf";
	if (hasAscii(bytes, "wOFF")) return "woff";
	if (hasAscii(bytes, "wOF2")) return "woff2";
	if (hasAscii(bytes, "OTTO")) return "otf";
	return null;
}

function looksExecutable(bytes: Uint8Array): boolean {
	return (
		hasAscii(bytes, "MZ") ||
		hasBytes(bytes, [0x7f, 0x45, 0x4c, 0x46]) ||
		hasBytes(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
		hasBytes(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
		hasBytes(bytes, [0xca, 0xfe, 0xba, 0xbe]) ||
		hasAscii(bytes, "#!")
	);
}

const MARKUP_PREFIXES = [
	"<!doctype",
	"<html",
	"<head",
	"<body",
	"<script",
	"<iframe",
	"<object",
	"<embed",
	"<svg",
	"<?xml",
	"<meta",
	"<!--",
];
const WHITESPACE = new Set([0x09, 0x0a, 0x0c, 0x0d, 0x20]);

/** Whether the bytes open with markup a browser could render as a page. */
function looksLikeMarkup(bytes: Uint8Array): boolean {
	let offset = hasBytes(bytes, [0xef, 0xbb, 0xbf]) ? 3 : 0;
	while (offset < bytes.byteLength && WHITESPACE.has(bytes[offset] ?? 0)) offset++;
	const head = asciiAt(bytes, offset, 16).toLowerCase();
	return MARKUP_PREFIXES.some((prefix) => head.startsWith(prefix));
}

function claimsMarkup(mime: string): boolean {
	return mime.startsWith("text/") || mime.includes("html") || mime.includes("xml");
}

/**
 * Whether a file's leading bytes are consistent with the type it claims.
 *
 * Rejects bytes that are identifiably something else: an executable, markup
 * under a type that isn't text or markup, or the signature of a different
 * file family than the claimed type's. Bytes with no recognisable signature
 * are accepted, as are empty files.
 *
 * `bytes` may be only the start of the file; {@link UPLOAD_SNIFF_BYTES} is enough.
 */
export function contentMatchesType(mime: string, bytes: Uint8Array): boolean {
	if (bytes.byteLength === 0) return true;
	if (looksExecutable(bytes)) return false;
	if (!claimsMarkup(mime) && looksLikeMarkup(bytes)) return false;
	const detected = detectFamily(bytes);
	if (!detected) return true;
	const expected = TYPE_FAMILIES[mime];
	if (expected) return expected.includes(detected);
	// A type with no distinctive signature of its own, such as text, must not
	// carry another format's.
	return false;
}
