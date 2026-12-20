/* icons.js - WA Bridge's own line-icon set (24x24, drawn for this app). Ico(name[, cls]) returns inline SVG.
   Stroke-based so one colour (currentColor) themes them; every shape works on Gecko 48 (KaiOS 2.5). */
(function (g) {
"use strict";
var P = {
	camera: '<path d="M4 8h3l1.6-2.2h6.8L17 8h3v11H4z"/><circle cx="12" cy="13.3" r="3.4"/>',
	video: '<rect x="3" y="6.5" width="12.5" height="11" rx="2"/><path d="M15.5 10.5l5-3v9l-5-3z"/>',
	mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v3M9 20.5h6"/>',
	music: '<path d="M9 17.5V5.5l10-2v12"/><circle cx="6.6" cy="17.6" r="2.4"/><circle cx="16.6" cy="15.6" r="2.4"/>',
	doc: '<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6"/>',
	pin: '<path d="M9 4h6l-1 5 3 3v1.5H7V12l3-3z"/><path d="M12 13.5V20"/>',
	location: '<path d="M12 21s-6.5-6.4-6.5-11a6.5 6.5 0 0 1 13 0c0 4.6-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
	person: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.8-4 3.8-6 7.5-6s6.7 2 7.5 6"/>',
	group: '<circle cx="9" cy="9" r="3.2"/><path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5"/><circle cx="16.5" cy="8" r="2.6"/><path d="M16.5 13c2.6 0 4.3 1.4 4.8 4"/>',
	poll: '<path d="M5 20V12M10 20V6M15 20v-9M20 20V9"/>',
	mute: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l4.5 5M20.5 9.5L16 14.5"/>',
	bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
	star: '<path d="M12 3.8l2.5 5.2 5.6.7-4.1 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.7z"/>',
	clock: '<circle cx="12" cy="12" r="8"/><path class="hand" d="M12 7.5V12l3 2"/>',
	tick: '<path d="M4.5 12.5l4.2 4.2L19.5 6"/>',
	ticks: '<path d="M1.5 12.5l4.2 4.2L16.5 6M10.5 15.8l.9.9L22.2 6"/>',
	reply: '<path d="M10 6L4 12l6 6M4.5 12H14a6 6 0 0 1 6 6v1"/>',
	forward: '<path d="M14 6l6 6-6 6M19.5 12H10a6 6 0 0 0-6 6v1"/>',
	send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/>',
	clip: '<path d="M16.5 7.5l-7.8 7.8a2.4 2.4 0 0 0 3.4 3.4l8-8a4.2 4.2 0 0 0-6-6l-8.2 8.2a6 6 0 0 0 8.5 8.5L21 14"/>',
	sticker: '<path d="M5 4h14v9l-6 7H5z"/><path d="M19 13h-6v7"/>',
	trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
	edit: '<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M13.5 7l3 3"/>',
	copy: '<rect x="8" y="8" width="11" height="12" rx="1.5"/><path d="M5 15.5V5a1.5 1.5 0 0 1 1.5-1.5H15"/>',
	play: '<path d="M8 5l11 7-11 7z"/>',
	pause: '<path d="M8 5v14M16 5v14"/>',
	phone: '<path d="M7 3.5l3 4-2 2.5a12 12 0 0 0 6 6l2.5-2 4 3-1.5 3c-8.5.5-15-6-15-15z"/>',
	phoneoff: '<path d="M4 15.5c4.6-4 11.4-4 16 0l-2 2.5-3-1.5v-2.5a10 10 0 0 0-6 0v2.5l-3 1.5z"/>',
	search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>',
	archive: '<rect x="3.5" y="4.5" width="17" height="4" rx="1"/><path d="M5 8.5v11h14v-11M10 12h4"/>',
	block: '<circle cx="12" cy="12" r="8"/><path d="M6.4 6.4l11.2 11.2"/>',
	link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
	lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
	status: '<circle cx="12" cy="12" r="8" stroke-dasharray="4.2 2.1"/><circle cx="12" cy="12" r="3.5"/>',
	image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.7"/><path d="M4 17.5l5-5 3.5 3.5 2.5-2.5 5 5"/>',
	contact: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><circle cx="12" cy="10" r="2.8"/><path d="M7.5 17c.6-2.4 2.3-3.6 4.5-3.6s3.9 1.2 4.5 3.6"/>',
	like: '<path d="M7 10.5v9H4v-9zM7 10.5l4-7c1.6 0 2.5 1 2.2 2.6l-.7 3.4H19a1.7 1.7 0 0 1 1.6 2.1l-1.7 6.6a2 2 0 0 1-1.9 1.3H7"/>',
	heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
	laugh: '<circle cx="12" cy="12" r="8.5"/><path d="M8 14.2c2.2 2.6 5.8 2.6 8 0zM8.3 10l1.5-1.2M15.7 10l-1.5-1.2"/>',
	wow: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="15.3" r="1.8"/><circle cx="9" cy="9.8" r=".6"/><circle cx="15" cy="9.8" r=".6"/>',
	sad: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 16.5c2-1.8 5-1.8 7 0"/><circle cx="9" cy="10" r=".6"/><circle cx="15" cy="10" r=".6"/>',
	thanks: '<path d="M8 20l-2-7 4-8c1 0 1.6.8 1.4 1.8L11 9.5M16 20l2-7-4-8c-1 0-1.6.8-1.4 1.8L13 9.5M8 20h8"/>',
	info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.2"/>',
	back: '<path d="M15 5l-7 7 7 7"/>'
};
function Ico(name, cls) {
	return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || P.doc) + "</svg>";
}
/* the app's own mark: a rounded speech bubble with three "signal" dots (not WhatsApp's logo) */
Ico.mark = function (cls) {
	return '<svg class="mark' + (cls ? " " + cls : "") + '" viewBox="0 0 64 64" aria-hidden="true">' +
		'<path d="M32 6C17 6 6 16.3 6 29.5c0 6.4 2.6 12.1 7 16.4L10.5 58l12.3-6.2c2.9.9 6 1.4 9.2 1.4 15 0 26-10.3 26-23.7S47 6 32 6z" fill="#00a884"/>' +
		'<circle class="d1" cx="21" cy="30" r="4" fill="#fff"/><circle class="d2" cx="32" cy="30" r="4" fill="#fff"/><circle class="d3" cx="43" cy="30" r="4" fill="#fff"/></svg>';
};
g.Ico = Ico;
})(window);
