import { describe, expect, it } from "vitest";

import { contentMatchesType } from "../../../src/media/content-sniff.js";
import { JPEG_4x4, PNG_4x4 } from "../../utils/image-fixtures.js";

const text = (value: string) => new TextEncoder().encode(value);
const PDF = text("%PDF-1.7\n%\xE2\xE3\n");
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const WINDOWS_EXECUTABLE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

describe("contentMatchesType", () => {
	it("accepts files whose signature matches the claimed type", () => {
		expect(contentMatchesType("image/png", PNG_4x4)).toBe(true);
		expect(contentMatchesType("image/jpeg", JPEG_4x4)).toBe(true);
		expect(contentMatchesType("application/pdf", PDF)).toBe(true);
		expect(
			contentMatchesType(
				"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
				ZIP,
			),
		).toBe(true);
	});

	it("rejects a file that carries another format's signature", () => {
		expect(contentMatchesType("image/jpeg", PNG_4x4)).toBe(false);
		expect(contentMatchesType("application/pdf", ZIP)).toBe(false);
		expect(contentMatchesType("text/csv", PNG_4x4)).toBe(false);
	});

	it("rejects markup disguised as a media type", () => {
		expect(contentMatchesType("image/png", text("<!DOCTYPE html><script>alert(1)</script>"))).toBe(
			false,
		);
		expect(contentMatchesType("application/pdf", text("\n  <svg onload=alert(1)>"))).toBe(false);
		expect(contentMatchesType("video/mp4", text("<html><body></body></html>"))).toBe(false);
	});

	it("lets text types hold markup", () => {
		expect(contentMatchesType("text/plain", text("<html> is a tag"))).toBe(true);
		expect(contentMatchesType("text/vtt", text("WEBVTT\n\n00:00.000 --> 00:01.000\nhi"))).toBe(
			true,
		);
	});

	it("rejects executables under any type", () => {
		expect(contentMatchesType("application/pdf", WINDOWS_EXECUTABLE)).toBe(false);
		expect(contentMatchesType("audio/mpeg", WINDOWS_EXECUTABLE)).toBe(false);
		expect(contentMatchesType("text/plain", text("#!/bin/sh\nrm -rf /"))).toBe(false);
	});

	it("accepts bytes it cannot identify, and empty files", () => {
		expect(contentMatchesType("audio/mpeg", new Uint8Array([0xff, 0xfb, 0x90, 0x44]))).toBe(true);
		expect(contentMatchesType("image/png", new Uint8Array())).toBe(true);
	});
});
