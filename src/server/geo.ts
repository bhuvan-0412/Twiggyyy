type Point = { lat: number; lng: number };

/** Average delivery speed through city traffic, measured along a straight line. */
const RIDER_KM_PER_HOUR = 25;

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export const travelMinutes = (from: Point, to: Point) =>
  Math.max(1, Math.ceil((distanceKm(from, to) / RIDER_KM_PER_HOUR) * 60));
