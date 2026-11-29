const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;
const BYTE_ORDER_MARK = "\u{FEFF}";

/**
 * One CSV field. Values a spreadsheet would run as a formula get a leading
 * apostrophe, so an exported title such as `=HYPERLINK(...)` stays text.
 */
export function csvField(value: string | number | boolean | null | undefined): string {
	if (value === null || value === undefined) return "";
	let text = String(value);
	if (typeof value === "string" && FORMULA_START.test(text)) text = `'${text}`;
	return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvRow(
	values: ReadonlyArray<string | number | boolean | null | undefined>,
): string {
	return `${values.map(csvField).join(",")}\r\n`;
}

/** A whole CSV document, with a byte-order mark so spreadsheets read it as UTF-8. */
export function toCsv(
	header: readonly string[],
	rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>,
): string {
	return `${BYTE_ORDER_MARK}${csvRow(header)}${rows.map(csvRow).join("")}`;
}
