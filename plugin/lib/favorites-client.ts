/**
 * Shared Favorites, kept in CloudTAK's per-plugin settings storage (CloudTAK 14.7+).
 * Any signed-in user can read them; only System Administrators can write.
 *
 * Everything lives in one JSON value under SETTINGS_KEY. Settings are tied to the plugin's
 * server record, so the plugin bundle must be uploaded to the server (POST /api/plugin/bundle),
 * even when the plugin is also compiled into the web build.
 */
import { apiFetch, hostApi } from './host.ts';

export interface FavoriteIcon {
    iconset: string;
    path: string;
    name: string;
    sectionId: string | null;
    sort: number;
}

export interface FavoriteSection {
    id: string;
    name: string;
    sort: number;
}

export interface FavoritesResponse {
    sections: FavoriteSection[];
    favorites: FavoriteIcon[];
    writable: boolean;
}

export interface LayoutPayload {
    sections: { id: string; name: string }[];
    items: { iconset: string; path: string; sectionId: string }[];
}

type Layout = Pick<FavoritesResponse, 'sections' | 'favorites'>;

/** Name the plugin bundle is uploaded under (package.json cloudtakBundle.name) */
export const PLUGIN_NAME = 'quick-point-dropper';
const SETTINGS_KEY = 'favorites';

const DEFAULT_FAVORITES: FavoriteIcon[] = [
    { iconset: '__standard__', path: 'unknown', name: 'Unknown Point', sectionId: null, sort: 0 },
    { iconset: '__standard__', path: 'friendly', name: 'Friendly Point', sectionId: null, sort: 1 },
    { iconset: '__standard__', path: 'hostile', name: 'Hostile Point', sectionId: null, sort: 2 },
    { iconset: '__standard__', path: 'neutral', name: 'Neutral Point', sectionId: null, sort: 3 },
];

function asSection(raw: unknown): FavoriteSection | null {
    if (!raw || typeof raw !== 'object') return null;
    const row = raw as Record<string, unknown>;
    const id = String(row.id || '').trim();
    const name = String(row.name || '').trim();
    if (!id || !name) return null;
    return { id, name, sort: Number(row.sort) || 0 };
}

function asFavorite(raw: unknown): FavoriteIcon | null {
    if (!raw || typeof raw !== 'object') return null;
    const row = raw as Record<string, unknown>;
    const iconset = String(row.iconset || '').trim();
    const path = String(row.path || '').trim();
    if (!iconset || !path) return null;
    const sectionId = String(row.sectionId || row.section_id || '').trim();
    return {
        iconset,
        path,
        name: String(row.name || '').trim() || path,
        sectionId: sectionId || null,
        sort: Number(row.sort) || 0,
    };
}

function parseLayout(raw: unknown): Layout {
    const row = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
    const sections = Array.isArray(row.sections)
        ? row.sections.map(asSection).filter((s): s is FavoriteSection => !!s)
        : [];
    const ids = new Set(sections.map((s) => s.id));
    const favorites = Array.isArray(row.favorites)
        ? row.favorites.map(asFavorite).filter((f): f is FavoriteIcon => !!f)
        : [];
    for (const f of favorites) if (f.sectionId && !ids.has(f.sectionId)) f.sectionId = null;
    sections.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
    favorites.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
    return { sections, favorites };
}

function defaults(): Layout {
    return { sections: [], favorites: DEFAULT_FAVORITES.map((f) => ({ ...f })) };
}

/* ---------------- settings storage ---------------- */

let pluginId: Promise<string | null> | undefined;

/** The plugin's server record id: from the PluginAPI for a runtime bundle, else looked up by name */
function resolvePluginId(): Promise<string | null> {
    const scoped = hostApi()?.plugin?.id;
    if (scoped) return Promise.resolve(scoped);
    pluginId ??= (async () => {
        const q = new URLSearchParams({ filter: PLUGIN_NAME, limit: '100' });
        const res = await apiFetch(`/api/plugin?${q.toString()}`) as { items?: { id: string; name: string }[] };
        return res.items?.find((p) => p.name === PLUGIN_NAME)?.id ?? null;
    })().catch((err) => {
        pluginId = undefined;
        throw err;
    });
    return pluginId;
}

async function requirePluginId(): Promise<string> {
    const id = await resolvePluginId();
    if (!id) throw new Error(`Favorites need the ${PLUGIN_NAME} plugin bundle uploaded to the CloudTAK server (Admin → Plugins)`);
    return id;
}

function settingUrl(id: string): string {
    return `/api/plugin/${encodeURIComponent(id)}/settings/${SETTINGS_KEY}`;
}

/** The stored layout, or undefined when nothing has been saved yet */
async function readStored(id: string): Promise<Layout | undefined> {
    const res = await apiFetch(settingUrl(id), { raw: true });
    if (res.status === 404) return undefined;
    if (!res.ok) {
        let message = `Status Code: ${res.status}`;
        try {
            const json = await res.json() as { message?: string };
            if (json.message) message = json.message;
        } catch { /* not JSON */ }
        throw new Error(message);
    }
    const body = await res.json() as { value?: unknown };
    return parseLayout(body.value);
}

async function writeStored(id: string, layout: Layout): Promise<void> {
    await apiFetch(settingUrl(id), {
        method: 'PUT',
        body: {
            value: {
                version: 1,
                sections: layout.sections.map((s, i) => ({ id: s.id, name: s.name, sort: i })),
                favorites: layout.favorites.map((f, i) => ({
                    iconset: f.iconset,
                    path: f.path,
                    name: f.name,
                    sectionId: f.sectionId || null,
                    sort: i,
                })),
            },
        },
    });
}

/** Favorites saved by the old server-side install (`/api/qpd/*`), if that route still answers */
async function readLegacy(): Promise<Layout | undefined> {
    try {
        const res = await apiFetch('/api/qpd/favorites', { raw: true });
        if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return undefined;
        const layout = parseLayout(await res.json());
        return layout.favorites.length || layout.sections.length ? layout : undefined;
    } catch {
        return undefined;
    }
}

async function isAdmin(): Promise<boolean> {
    try {
        const profile = await apiFetch('/api/profile') as { system_admin?: boolean };
        return profile.system_admin === true;
    } catch {
        return false;
    }
}

// Writes replace the whole value, so run them one at a time on a fresh read
let writeQueue: Promise<unknown> = Promise.resolve();

function update(change: (layout: Layout) => Layout): Promise<Layout> {
    const run = async (): Promise<Layout> => {
        const id = await requirePluginId();
        const current = await readStored(id) ?? await readLegacy() ?? defaults();
        const next = change(current);
        await writeStored(id, next);
        return parseLayout({
            sections: next.sections.map((s, i) => ({ ...s, sort: i })),
            favorites: next.favorites.map((f, i) => ({ ...f, sort: i })),
        });
    };
    const result = writeQueue.then(run, run);
    writeQueue = result.catch(() => undefined);
    return result;
}

/* ---------------- public API (unchanged for callers) ---------------- */

export async function listFavorites(): Promise<FavoritesResponse> {
    const [id, admin] = await Promise.all([resolvePluginId(), isAdmin()]);

    if (!id) {
        // Bundle not on the server: show the defaults read-only rather than failing
        return { ...(await readLegacy() ?? defaults()), writable: false };
    }

    const stored = await readStored(id);
    if (stored) return { ...stored, writable: admin };

    // First run on settings storage: an admin saves the old server-side Favorites (or the
    // defaults) once, so later loads find the key and skip the legacy probe
    const initial = await readLegacy() ?? defaults();
    if (admin) {
        try {
            await writeStored(id, initial);
        } catch (err) {
            console.warn('[qpd] could not save the initial Favorites to plugin settings', err);
        }
    }
    return { ...initial, writable: admin };
}

export async function addFavorite(icon: {
    iconset: string;
    path: string;
    name: string;
    sectionId?: string | null;
}): Promise<FavoriteIcon> {
    const name = icon.name.trim() || icon.path.split('/').pop() || icon.path;
    const layout = await update((current) => {
        const sectionId = icon.sectionId && current.sections.some((s) => s.id === icon.sectionId)
            ? icon.sectionId
            : null;
        const existing = current.favorites.find((f) => f.iconset === icon.iconset && f.path === icon.path);
        if (existing) {
            existing.name = name;
            return current;
        }
        return {
            ...current,
            favorites: [...current.favorites, { iconset: icon.iconset, path: icon.path, name, sectionId, sort: 0 }],
        };
    });
    return layout.favorites.find((f) => f.iconset === icon.iconset && f.path === icon.path)
        ?? { iconset: icon.iconset, path: icon.path, name, sectionId: icon.sectionId || null, sort: 0 };
}

export async function removeFavorite(iconset: string, path: string): Promise<void> {
    await update((current) => ({
        ...current,
        favorites: current.favorites.filter((f) => !(f.iconset === iconset && f.path === path)),
    }));
}

export async function saveLayout(payload: LayoutPayload): Promise<Layout> {
    const seen = new Set<string>();
    const sections: FavoriteSection[] = [];
    for (const raw of payload.sections) {
        const id = String(raw.id || '').trim();
        const name = String(raw.name || '').trim();
        if (!id || !name) throw new Error('Each section needs an id and name');
        if (seen.has(id)) throw new Error('Duplicate section id');
        seen.add(id);
        sections.push({ id, name, sort: sections.length });
    }

    return await update((current) => {
        const byKey = new Map(current.favorites.map((f) => [`${f.iconset}\n${f.path}`, f]));
        const favorites: FavoriteIcon[] = [];
        for (const raw of payload.items) {
            const fav = byKey.get(`${raw.iconset}\n${raw.path}`);
            if (!fav) continue;
            byKey.delete(`${raw.iconset}\n${raw.path}`);
            const sectionId = String(raw.sectionId || '').trim();
            if (sectionId && !seen.has(sectionId)) throw new Error('Favorite assigned to unknown section');
            favorites.push({ ...fav, sectionId: sectionId || null, sort: favorites.length });
        }
        // Favorites the payload left out keep their place at the end
        for (const fav of byKey.values()) {
            favorites.push({ ...fav, sectionId: fav.sectionId && seen.has(fav.sectionId) ? fav.sectionId : null, sort: favorites.length });
        }
        return { sections, favorites };
    });
}
