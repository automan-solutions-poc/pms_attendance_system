// Turns punch coordinates into a clickable Google Maps cell with the place name.
// Names come from the Places tab first, then Google (only if an API key is set).
const { getPlaces } = require('./sheets');

function distanceMetres(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lng2 - lng1) * rad / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Nearest listed place whose radius covers the point
function matchPlace(places, lat, lng) {
  let best = null;
  for (const p of places) {
    const d = distanceMetres(lat, lng, p.lat, p.lng);
    if (d <= p.radius && (!best || d < best.d)) best = { d, name: p.name };
  }
  return best && best.name;
}

// Punching is only allowed inside a listed place. Returns an error message, or null if allowed.
async function checkAllowed(latitude, longitude) {
  const lat = parseFloat(latitude);
  const lng = parseFloat(longitude);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return 'Location is required to punch.';
  const places = await getPlaces();
  if (!places.length) return 'Office location could not be checked. Contact your admin.';
  if (matchPlace(places, lat, lng)) return null;
  const nearest = places
    .map(p => ({ name: p.name, d: distanceMetres(lat, lng, p.lat, p.lng) }))
    .sort((a, b) => a.d - b.d)[0];
  const away = nearest.d >= 1000 ? `${(nearest.d / 1000).toFixed(1)} km` : `${Math.round(nearest.d)} m`;
  return `Not allowed here. You are ${away} from ${nearest.name}.`;
}

// Adds a place name to saved punches that only have coordinates (display only)
function nameSaved(places, text) {
  const m = /^(-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)$/.exec(text || '');
  const name = m && matchPlace(places, Number(m[1]), Number(m[2]));
  return name ? `${name} (${text})` : text;
}

async function getPlaceName(lat, lng) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(key)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const data = await res.json();
    if (data.status !== 'OK') {
      console.error('Location name lookup failed:', data.status, data.error_message || '');
      return null;
    }
    // Prefer a readable address over a plus code such as "HP5X+2F Pune"
    const best = data.results.find(r => !r.types.includes('plus_code')) || data.results[0];
    return best.formatted_address;
  } catch (err) {
    // A failed lookup must never stop someone from punching
    console.error('Location name lookup failed:', err.name);
    return null;
  }
}

// Returns { text, cell }: text is shown in the app, cell is written to the sheet.
async function resolveLocation(latitude, longitude) {
  if (latitude == null || longitude == null || latitude === '' || longitude === '') return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;

  const name = matchPlace(await getPlaces(), lat, lng) || await getPlaceName(lat, lng);
  const text = name ? `${name} (${lat}, ${lng})` : `${lat}, ${lng}`;
  const cell = `=HYPERLINK("https://www.google.com/maps?q=${lat},${lng}","${text.replace(/"/g, '""')}")`;
  return { text, cell };
}

module.exports = { resolveLocation, nameSaved, checkAllowed };
