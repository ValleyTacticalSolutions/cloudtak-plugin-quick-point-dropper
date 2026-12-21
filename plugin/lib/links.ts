/**
 * "Drive To" and "Call" links on dropped points (issue #3).
 *
 * Links use the same shape CloudTAK's own link editor writes (relation `r-u`,
 * mime `text/html`, label in `remarks`), so they show under the point's Links
 * in CloudTAK and as URL links in ATAK/iTAK.
 */

export interface PointLink {
    uid?: string;
    relation?: string;
    mime?: string;
    url?: string;
    remarks?: string;
    [key: string]: unknown;
}

export const DRIVE_TO_LABEL = 'Drive To';
export const CALL_LABEL = 'Call';
const DRIVE_TO_PREFIX = 'https://www.google.com/maps/dir/?api=1&destination=';

export function driveToUrl(lat: number, lng: number): string {
    return `${DRIVE_TO_PREFIX}${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * `tel:` URL for a typed phone number, or '' when it has no digits.
 * A 10-digit number without a country code is taken as US/Canada (+1).
 */
export function telUrl(raw: string): string {
    const text = String(raw ?? '').trim();
    const digits = text.replace(/\D/g, '');
    if (!digits) return '';
    if (text.startsWith('+')) return `tel:+${digits}`;
    if (digits.length === 10) return `tel:+1${digits}`;
    if (digits.length === 11 && digits.startsWith('1')) return `tel:+${digits}`;
    return `tel:${digits}`;
}

/** Phone number shown in the field for an existing Call link. */
export function phoneFromLinks(links: unknown): string {
    if (!Array.isArray(links)) return '';
    const call = (links as PointLink[]).find(isCallLink);
    return call?.url ? call.url.replace(/^tel:/i, '') : '';
}

function isDriveToLink(link: PointLink): boolean {
    return typeof link?.url === 'string' && link.url.startsWith(DRIVE_TO_PREFIX)
        && link.remarks === DRIVE_TO_LABEL;
}

function isCallLink(link: PointLink): boolean {
    return typeof link?.url === 'string' && /^tel:/i.test(link.url)
        && link.remarks === CALL_LABEL;
}

/**
 * The point's links with a current Drive To link and, when a phone number is
 * given, a Call link. Other links on the point are kept as they are; an older
 * Drive To / Call link from this plugin is replaced (keeping its uid).
 */
export function pointLinks(opts: {
    id: string;
    lat: number;
    lng: number;
    phone?: string;
    existing?: unknown;
}): PointLink[] {
    const existing = Array.isArray(opts.existing) ? opts.existing as PointLink[] : [];
    const oldDrive = existing.find(isDriveToLink);
    const oldCall = existing.find(isCallLink);
    const links = existing.filter((l) => !isDriveToLink(l) && !isCallLink(l));

    links.push({
        uid: oldDrive?.uid || `${opts.id}-drive-to`,
        relation: 'r-u',
        mime: 'text/html',
        url: driveToUrl(opts.lat, opts.lng),
        remarks: DRIVE_TO_LABEL,
    });

    const tel = telUrl(opts.phone || '');
    if (tel) {
        links.push({
            uid: oldCall?.uid || `${opts.id}-call`,
            relation: 'r-u',
            mime: 'text/html',
            url: tel,
            remarks: CALL_LABEL,
        });
    }
    return links;
}
