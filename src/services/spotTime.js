/**
 * UTC timestamp formatting for spot posts/notifications.
 * POTA API returns spotTime as "YYYY-MM-DDTHH:MM:SS" in UTC without a timezone suffix,
 * so such strings are parsed explicitly as UTC (important when the server TZ is MSK/UTC+3).
 */
export function parseSpotTimeUtc(input) {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? new Date() : input;
  }
  if (typeof input === 'number' && Number.isFinite(input)) {
    const d = new Date(input);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }
  const raw = String(input ?? '').trim();
  if (!raw) return new Date();

  let normalized = raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    normalized += 'T00:00:00Z';
  } else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(normalized)) {
    normalized = normalized.replace(' ', 'T') + 'Z';
  }
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export function formatSpotTimeUtc(input) {
  const d = parseSpotTimeUtc(input);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min} UTC`;
}

export function buildSpotTimeLine(input) {
  return `🕒 ${formatSpotTimeUtc(input)}`;
}
