/**
 * Layout checks for the admin's screens: nothing may scroll sideways or be cut off.
 */

/** Content widths of the admin's main column at 360, 768, 1280 and 1920px screens. */
export const MAIN_COLUMN_WIDTHS = [312, 460, 972, 1612] as const;

/** Whether an element hides what doesn't fit on purpose, with an ellipsis. */
function truncates(element: Element) {
	return getComputedStyle(element).textOverflow === "ellipsis";
}

/** Whether an ancestor of `element` below `root` truncates it with an ellipsis. */
function insideTruncation(element: Element, root: Element) {
	for (
		let parent = element.parentElement;
		parent && parent !== root;
		parent = parent.parentElement
	) {
		if (truncates(parent)) return true;
	}
	return false;
}

/** Whether `element` or an ancestor below `root` is hidden for everyone but screen readers. */
function visuallyHidden(element: Element, root: Element) {
	for (let node: Element | null = element; node && node !== root; node = node.parentElement) {
		if (getComputedStyle(node).clipPath === "inset(50%)") return true;
	}
	return false;
}

function hasOwnText(element: Element) {
	return [...element.childNodes].some(
		(node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
	);
}

function describe(element: Element) {
	const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
	const classes = String(element.getAttribute("class") ?? "")
		.split(" ")
		.slice(0, 3)
		.join(".");
	return `<${element.localName}${classes ? `.${classes}` : ""}>${text ? ` "${text}"` : ""}`;
}

/**
 * Elements in `root` that reach past its content box or past an ancestor inside it that
 * clips or scrolls them, and whether `root` or any scroll area in it scrolls sideways.
 * Text an element truncates with an ellipsis on purpose counts as fitting.
 */
export function layoutOverflow(root: Element) {
	const box = root.getBoundingClientRect();
	const style = getComputedStyle(root);
	const left = box.left + Number.parseFloat(style.paddingLeft) - 1;
	const right = box.right - Number.parseFloat(style.paddingRight) + 1;
	const outside: string[] = [];
	const clipped: string[] = [];
	const scrolling: string[] = [];
	const spilling: string[] = [];
	for (const element of [root, ...root.querySelectorAll("*")]) {
		if (element instanceof SVGElement && element.localName !== "svg") continue;
		const rect = element.getBoundingClientRect();
		if (rect.width <= 2 || rect.height <= 2) continue;
		if (visuallyHidden(element, root)) continue;
		if (insideTruncation(element, root)) continue;
		const own = getComputedStyle(element);
		if (element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0) {
			if (/auto|scroll/.test(own.overflowX)) scrolling.push(describe(element));
			else if (own.overflowX === "visible" && !truncates(element) && hasOwnText(element)) {
				spilling.push(describe(element));
			}
		}
		if (element === root) continue;
		if (rect.left < left || rect.right > right) {
			outside.push(describe(element));
			continue;
		}
		for (
			let parent = element.parentElement;
			parent && parent !== root;
			parent = parent.parentElement
		) {
			if (truncates(parent)) break;
			if (!/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowX)) continue;
			const area = parent.getBoundingClientRect();
			if (rect.left < area.left - 1 || rect.right > area.right + 1) clipped.push(describe(element));
			break;
		}
	}
	return { outside, clipped, scrolling, spilling };
}

/** The empty result `layoutOverflow` gives for a screen that fits. */
export const FITS = { outside: [], clipped: [], scrolling: [], spilling: [] };
