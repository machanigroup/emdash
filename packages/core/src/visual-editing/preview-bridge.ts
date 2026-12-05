/**
 * Click-to-edit preview bridge.
 *
 * A site rendered inside the admin's preview pane marks what an editor can click with
 * `data-emdash-ref` attributes, and includes the bridge script on preview renders only. The
 * bridge outlines annotated elements on hover and tells the admin which field was clicked;
 * the admin answers with the field the editor is focused on and live text while they type.
 * Live text only replaces an element that has no child elements and still shows the field's
 * previous text, so an element showing something else (a link's label, say) is left alone.
 *
 * This module has no runtime dependencies, so sites that read the database directly (and
 * don't run the EmDash runtime) can use it as well as sites that do.
 */

/** Identifies messages the bridge sends. */
export const PREVIEW_BRIDGE_SOURCE = "emdash-preview";
/** Identifies messages the admin sends to the bridge. */
export const PREVIEW_ADMIN_SOURCE = "emdash-admin";
/** Present once in every page the bridge is injected into. */
export const PREVIEW_BRIDGE_MARKER = "data-emdash-preview-bridge";

/**
 * What an annotated element shows. Field paths use the admin's field-link form: `title`,
 * `layout.<section key>`, `layout.<section key>.heading` or `layout.<key>.items.1.title`.
 */
export interface PreviewRef {
	collection: string;
	id: string;
	field?: string;
	locale?: string;
	/** A section wrapper: editors can drag it to reorder the sections of its blocks field. */
	kind?: "section";
}

/** The attribute to spread onto an element, or nothing when `enabled` is false. */
export type PreviewRefAttributes = { "data-emdash-ref": string } | Record<string, never>;

/**
 * The `data-emdash-ref` attribute for one element.
 *
 * Pass `enabled: false` (outside a valid preview) to get no attributes, so public pages carry
 * no annotations.
 *
 * @example
 * ```astro
 * <h1 {...previewRef({ collection: "pages", id, field: "title" }, isPreview)}>{title}</h1>
 * ```
 */
export function previewRef(ref: PreviewRef, enabled = true): PreviewRefAttributes {
	if (!enabled) return {};
	const value: PreviewRef = { collection: ref.collection, id: ref.id };
	if (ref.field) value.field = ref.field;
	if (ref.locale) value.locale = ref.locale;
	if (ref.kind === "section") value.kind = "section";
	return { "data-emdash-ref": JSON.stringify(value) };
}

/**
 * The attribute for a section wrapper in a blocks field: clicking it opens the section, and
 * dragging it reorders the page's sections.
 */
export function previewSectionRef(
	ref: { collection: string; id: string; locale?: string; field: string; key: string },
	enabled = true,
): PreviewRefAttributes {
	return previewRef(
		{
			collection: ref.collection,
			id: ref.id,
			locale: ref.locale,
			field: `${ref.field}.${ref.key}`,
			kind: "section",
		},
		enabled,
	);
}

export interface PreviewBridgeOptions {
	/**
	 * Origins of the admin allowed to drive the preview, such as `https://cms.example.com`.
	 * The page's own origin is always allowed, for an admin served from the site.
	 */
	adminOrigins?: readonly string[];
}

/** Normalizes origins, dropping anything that isn't an http(s) origin. */
export function normalizeAdminOrigins(origins: readonly string[] | undefined): string[] {
	const result: string[] = [];
	for (const origin of origins ?? []) {
		try {
			const url = new URL(origin);
			if (url.protocol !== "https:" && url.protocol !== "http:") continue;
			if (!result.includes(url.origin)) result.push(url.origin);
		} catch {
			continue;
		}
	}
	return result;
}

/**
 * The bridge `<script>` to include before `</body>` on preview renders only. It does nothing
 * unless the page is framed by an allowed admin origin.
 */
export function renderPreviewBridge(options: PreviewBridgeOptions = {}): string {
	const config = JSON.stringify({ origins: normalizeAdminOrigins(options.adminOrigins) }).replace(
		/</g,
		"\\x3c",
	);
	return `<script ${PREVIEW_BRIDGE_MARKER}>(${BRIDGE_SOURCE})(${config});</script>`;
}

const BRIDGE_SOURCE = `function (config) {
  if (window.parent === window || window.__emdashPreviewBridge) return;
  window.__emdashPreviewBridge = true;
  var BRIDGE = "${PREVIEW_BRIDGE_SOURCE}";
  var ADMIN = "${PREVIEW_ADMIN_SOURCE}";
  var origins = (config.origins || []).concat([location.origin]);
  var admin = null;
  var labels = { reorder: "Drag to reorder this section" };
  var hovered = null;
  var highlighted = null;
  var drag = null;

  function readRef(el) {
    try {
      var ref = JSON.parse(el.getAttribute("data-emdash-ref") || "");
      return ref && typeof ref.collection === "string" && typeof ref.id === "string" ? ref : null;
    } catch (e) {
      return null;
    }
  }
  function annotated(node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    return el && el.closest ? el.closest("[data-emdash-ref]") : null;
  }
  function post(message) {
    if (!admin) return;
    message.source = BRIDGE;
    window.parent.postMessage(message, admin);
  }
  function sameEntry(ref, entry) {
    return !entry || (ref.collection === entry.collection && ref.id === entry.id);
  }
  function parentField(field) {
    var dot = field ? field.lastIndexOf(".") : -1;
    return dot > 0 ? field.slice(0, dot) : null;
  }
  function sectionKey(field) {
    return field.slice(field.lastIndexOf(".") + 1);
  }

  var layer = document.createElement("div");
  layer.setAttribute("data-emdash-preview-layer", "");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;";
  function box(color, style) {
    var el = document.createElement("div");
    el.style.cssText = "position:fixed;display:none;box-sizing:border-box;border-radius:4px;border:2px " + style + " " + color + ";";
    layer.appendChild(el);
    return el;
  }
  var hoverBox = box("#2563eb", "solid");
  var focusBox = box("#2563eb", "dashed");
  var dropLine = box("#2563eb", "solid");
  dropLine.style.borderWidth = "2px 0 0 0";
  dropLine.style.borderRadius = "0";
  var handle = document.createElement("button");
  handle.type = "button";
  handle.setAttribute("data-emdash-reorder", "");
  handle.style.cssText = "position:fixed;display:none;pointer-events:auto;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:#2563eb;color:#fff;cursor:grab;touch-action:none;font:600 16px/28px system-ui,sans-serif;text-align:center;";
  handle.textContent = String.fromCharCode(8597);
  layer.appendChild(handle);

  function place(el, target) {
    if (!target || !target.isConnected) {
      el.style.display = "none";
      return;
    }
    var r = target.getBoundingClientRect();
    el.style.display = "block";
    el.style.top = r.top - 2 + "px";
    el.style.left = r.left - 2 + "px";
    el.style.width = r.width + 4 + "px";
    el.style.height = r.height + 4 + "px";
  }
  function sectionOf(el) {
    var section = el && el.closest ? el.closest("[data-emdash-ref]") : null;
    while (section && (readRef(section) || {}).kind !== "section") {
      section = section.parentElement ? section.parentElement.closest("[data-emdash-ref]") : null;
    }
    return section;
  }
  function placeHandle() {
    if (drag) return;
    var section = admin ? sectionOf(hovered) : null;
    if (!section) {
      if (document.activeElement !== handle) handle.style.display = "none";
      return;
    }
    var r = section.getBoundingClientRect();
    handle.style.display = "block";
    handle.style.top = Math.max(r.top + 6, 6) + "px";
    handle.style.left = r.right - 34 + "px";
    handle._section = section;
  }
  function refresh() {
    place(hoverBox, admin ? hovered : null);
    place(focusBox, highlighted);
    placeHandle();
  }

  function siblingsOf(section) {
    var ref = readRef(section);
    var group = parentField(ref.field);
    var all = document.querySelectorAll("[data-emdash-ref]");
    var list = [];
    for (var i = 0; i < all.length; i++) {
      var other = readRef(all[i]);
      if (other && other.kind === "section" && other.collection === ref.collection && other.id === ref.id && parentField(other.field) === group) list.push(all[i]);
    }
    return list;
  }
  function reorder(section, to) {
    var list = siblingsOf(section);
    var from = list.indexOf(section);
    if (from < 0 || to < 0 || to > list.length) return;
    var next = list.slice();
    next.splice(from, 1);
    next.splice(to > from ? to - 1 : to, 0, section);
    var changed = false;
    for (var i = 0; i < next.length; i++) if (next[i] !== list[i]) changed = true;
    if (!changed) return;
    var parent = list[0].parentNode;
    var shared = true;
    for (var j = 0; j < list.length; j++) if (list[j].parentNode !== parent) shared = false;
    if (shared) {
      var anchor = list[list.length - 1].nextSibling;
      for (var k = 0; k < next.length; k++) parent.insertBefore(next[k], anchor);
    }
    var ref = readRef(section);
    post({
      type: "reorder",
      collection: ref.collection,
      id: ref.id,
      field: parentField(ref.field),
      keys: next.map(function (el) { return sectionKey(readRef(el).field); })
    });
    hovered = section;
    refresh();
  }
  function dropIndex(list, y) {
    for (var i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return list.length;
  }

  handle.addEventListener("pointerdown", function (event) {
    var section = handle._section;
    if (!section) return;
    event.preventDefault();
    drag = { section: section, list: siblingsOf(section), to: -1 };
    if (handle.setPointerCapture) {
      try { handle.setPointerCapture(event.pointerId); } catch (e) {}
    }
    handle.style.cursor = "grabbing";
  });
  handle.addEventListener("pointermove", function (event) {
    if (!drag || !drag.list.length) return;
    drag.to = dropIndex(drag.list, event.clientY);
    var target = drag.list[Math.min(drag.to, drag.list.length - 1)];
    var r = target.getBoundingClientRect();
    dropLine.style.display = "block";
    dropLine.style.left = r.left + "px";
    dropLine.style.width = r.width + "px";
    dropLine.style.height = "0";
    dropLine.style.top = (drag.to >= drag.list.length ? r.bottom : r.top) - 1 + "px";
  });
  handle.addEventListener("pointerup", function () {
    if (!drag) return;
    var done = drag;
    drag = null;
    dropLine.style.display = "none";
    handle.style.cursor = "grab";
    if (done.to >= 0) reorder(done.section, done.to);
  });
  handle.addEventListener("pointercancel", function () {
    drag = null;
    dropLine.style.display = "none";
    handle.style.cursor = "grab";
  });
  handle.addEventListener("keydown", function (event) {
    var section = handle._section;
    if (!section) return;
    var list = siblingsOf(section);
    var at = list.indexOf(section);
    if (event.key === "ArrowUp" && at > 0) reorder(section, at - 1);
    else if (event.key === "ArrowDown" && at >= 0 && at < list.length - 1) reorder(section, at + 2);
    else return;
    event.preventDefault();
  });

  document.addEventListener("mouseover", function (event) {
    if (drag || layer.contains(event.target)) return;
    hovered = annotated(event.target);
    refresh();
  }, true);
  document.addEventListener("click", function (event) {
    if (!admin || layer.contains(event.target)) return;
    var el = annotated(event.target);
    if (el) {
      var ref = readRef(el);
      if (!ref) return;
      event.preventDefault();
      event.stopPropagation();
      post({ type: "select", ref: ref });
      return;
    }
    var link = event.target && event.target.closest ? event.target.closest("a[href]") : null;
    if (!link || event.defaultPrevented) return;
    var url;
    try { url = new URL(link.href, location.href); } catch (e) { return; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    if (url.origin === location.origin && url.pathname === location.pathname && url.hash) return;
    event.preventDefault();
    if (url.origin === location.origin) post({ type: "navigate", path: url.pathname + url.search + url.hash });
  }, true);
  window.addEventListener("scroll", refresh, { passive: true, capture: true });
  window.addEventListener("resize", refresh);

  function highlight(message) {
    highlighted = null;
    if (typeof message.field === "string") {
      var all = document.querySelectorAll("[data-emdash-ref]");
      for (var i = 0; i < all.length; i++) {
        var ref = readRef(all[i]);
        if (ref && ref.field === message.field && sameEntry(ref, message.entry)) {
          highlighted = all[i];
          break;
        }
      }
    }
    if (highlighted && highlighted.scrollIntoView) {
      var r = highlighted.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) highlighted.scrollIntoView({ block: "center" });
    }
    refresh();
  }
  function own(record, key) {
    return record && typeof record === "object" && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
  }
  function draft(message) {
    var all = document.querySelectorAll("[data-emdash-ref]");
    for (var i = 0; i < all.length; i++) {
      var ref = readRef(all[i]);
      if (!ref || !ref.field || !sameEntry(ref, message.entry) || all[i].children.length > 0) continue;
      var value = own(message.values, ref.field);
      var before = own(message.previous, ref.field);
      if (typeof value !== "string" || typeof before !== "string") continue;
      if ((all[i].textContent || "").trim() !== before.trim()) continue;
      all[i].textContent = value;
    }
    refresh();
  }
  function entries() {
    var seen = {};
    var list = [];
    var all = document.querySelectorAll("[data-emdash-ref]");
    for (var i = 0; i < all.length; i++) {
      var ref = readRef(all[i]);
      if (!ref) continue;
      var key = ref.collection + ":" + ref.id;
      if (seen[key]) continue;
      seen[key] = true;
      list.push({ collection: ref.collection, id: ref.id });
    }
    return list;
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent || origins.indexOf(event.origin) === -1) return;
    var message = event.data;
    if (!message || message.source !== ADMIN || typeof message.type !== "string") return;
    if (admin && event.origin !== admin) return;
    if (message.type === "init") {
      admin = event.origin;
      if (message.labels && typeof message.labels.reorder === "string") labels.reorder = message.labels.reorder;
      handle.setAttribute("aria-label", labels.reorder);
      handle.title = labels.reorder;
      if (!layer.isConnected) document.body.appendChild(layer);
      var url = new URL(location.href);
      url.searchParams.delete("_preview");
      post({ type: "ready", path: url.pathname + url.search, entries: entries() });
    } else if (message.type === "highlight") {
      highlight(message);
    } else if (message.type === "draft") {
      draft(message);
    }
  });
}`;
