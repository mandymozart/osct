import { API_URL } from "./ApiService";

/**
 * The instance's default experience (#484, `GET /api/instance`): the one the reader and the desktop landing open at an
 * address that names none – set by an admin in the editor, no built-in fallback. null = none set; a failing request
 * throws. No cookie goes with it (`credentials: "omit"`): it is public. Imported by file from the landing's entry.
 */
export const fetchDefaultExperience = async (fetchFn: typeof fetch = fetch, apiUrl: string = API_URL): Promise<string | null> => {
  const response = await fetchFn(`${apiUrl}/instance`, { cache: "no-cache", credentials: "omit", headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`${apiUrl}/instance answered ${response.status}`);
  const data = (await response.json()) as { defaultExperience?: unknown } | null;
  return typeof data?.defaultExperience === "string" && data.defaultExperience !== "" ? data.defaultExperience : null;
};
