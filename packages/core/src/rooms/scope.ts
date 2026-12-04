import { CONTROL_PLANE_SITE_ID } from "../multisite/ids.js";
import { currentSiteId } from "../site-scope.js";
import { roomId, type EntryRef } from "./types.js";

/** The entry with the site the request runs as, unless it names a site already. */
export function siteEntry(entry: EntryRef): EntryRef {
	if (entry.site !== undefined) return entry;
	const site = currentSiteId();
	return site === undefined || site === CONTROL_PLANE_SITE_ID ? entry : { ...entry, site };
}

/** The room ID of an entry of the site the request runs as. */
export function siteRoomId(entry: EntryRef): string {
	return roomId(siteEntry(entry));
}
