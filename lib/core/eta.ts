/**
 * The dataset README defines ETA as prep time plus travel time but gives no speed.
 * 20 km/h over the straight line distance is our assumption for city traffic.
 */
export const AVERAGE_SPEED_KMH = 20;

export type Point = { lat: number; lng: number };

export type Eta = {
  prep_time_minutes: number;
  travel_time_minutes: number;
  estimated_delivery_minutes: number;
};

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great circle distance (haversine). */
export function distanceKm(a: Point, b: Point) {
  const h =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export const travelMinutes = (km: number) => Math.ceil((km / AVERAGE_SPEED_KMH) * 60);

/** A kitchen cooks in parallel, so the slowest dish sets the prep time. */
export function eta(prepMinutes: readonly number[], km: number): Eta {
  const prep = Math.max(0, ...prepMinutes);
  const travel = travelMinutes(km);
  return {
    prep_time_minutes: prep,
    travel_time_minutes: travel,
    estimated_delivery_minutes: prep + travel,
  };
}
