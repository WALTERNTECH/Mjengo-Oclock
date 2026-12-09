import { haversineKm, type Point } from "./geo.js";

// Named areas for when an address has no usable place name (a pin dropped on the map while
// the geocoder was down reads "Pinned location (-1.2848, 36.8241)"). Workers and the public
// board see the neighbourhood, never the coordinates, so we name the nearest one instead.
// Centres are approximate; that's all an area label needs.

const AREAS: [string, number, number][] = [
  ["Nairobi CBD", -1.2864, 36.8233],
  ["Westlands", -1.2676, 36.8108],
  ["Parklands", -1.261, 36.82],
  ["Ngara", -1.275, 36.827],
  ["Pangani", -1.268, 36.837],
  ["Eastleigh", -1.274, 36.85],
  ["Muthaiga", -1.247, 36.833],
  ["Gigiri", -1.234, 36.803],
  ["Runda", -1.218, 36.81],
  ["Ruaka", -1.207, 36.777],
  ["Spring Valley", -1.256, 36.79],
  ["Kileleshwa", -1.2786, 36.782],
  ["Kilimani", -1.2895, 36.7856],
  ["Lavington", -1.278, 36.768],
  ["Kangemi", -1.265, 36.745],
  ["Kawangware", -1.285, 36.75],
  ["Dagoretti", -1.3, 36.752],
  ["Hurlingham", -1.296, 36.796],
  ["Upper Hill", -1.299, 36.815],
  ["Ngong Road", -1.3, 36.78],
  ["Kibera", -1.313, 36.786],
  ["Madaraka", -1.308, 36.818],
  ["South B", -1.31, 36.84],
  ["South C", -1.32, 36.828],
  ["Industrial Area", -1.305, 36.855],
  ["Karen", -1.3197, 36.7076],
  ["Lang'ata", -1.36, 36.745],
  ["Rongai", -1.396, 36.76],
  ["Ngong", -1.353, 36.668],
  ["Kikuyu", -1.246, 36.663],
  ["Buruburu", -1.285, 36.878],
  ["Donholm", -1.296, 36.888],
  ["Umoja", -1.281, 36.9],
  ["Kayole", -1.275, 36.915],
  ["Embakasi", -1.322, 36.9],
  ["Utawala", -1.287, 36.96],
  ["Ruai", -1.27, 37.0],
  ["Syokimau", -1.366, 36.933],
  ["Mlolongo", -1.39, 36.94],
  ["Athi River", -1.456, 36.978],
  ["Kitengela", -1.475, 36.96],
  ["Kasarani", -1.2219, 36.8986],
  ["Roysambu", -1.218, 36.888],
  ["Kahawa", -1.189, 36.897],
  ["Githurai", -1.2, 36.915],
  ["Ruiru", -1.146, 36.96],
  ["Juja", -1.102, 37.014],
  ["Thika", -1.0333, 37.0693],
  ["Kiambu", -1.1714, 36.8356],
  ["Limuru", -1.1136, 36.642],
  ["Machakos", -1.5177, 37.2634],
  ["Kajiado", -1.8524, 36.7768],
  ["Murang'a", -0.721, 37.1526],
  ["Nyeri", -0.4201, 36.9476],
  ["Embu", -0.5389, 37.4575],
  ["Meru", 0.0463, 37.6559],
  ["Nanyuki", 0.0167, 37.074],
  ["Isiolo", 0.3546, 37.5822],
  ["Naivasha", -0.7172, 36.431],
  ["Nakuru", -0.3031, 36.08],
  ["Narok", -1.078, 35.8601],
  ["Kericho", -0.3677, 35.2831],
  ["Eldoret", 0.5143, 35.2698],
  ["Kitale", 1.0157, 35.0062],
  ["Kakamega", 0.2827, 34.7519],
  ["Bungoma", 0.5635, 34.5606],
  ["Kisumu", -0.0917, 34.768],
  ["Kisii", -0.6817, 34.7667],
  ["Kitui", -1.3667, 38.0167],
  ["Garissa", -0.4532, 39.6461],
  ["Voi", -3.3961, 38.5561],
  ["Mombasa", -4.0435, 39.6682],
  ["Malindi", -3.2192, 40.1169],
  ["Lodwar", 3.119, 35.5973],
];

/** The nearest named area to a point: its name when close, "near …" when further out. */
export function nearestArea(p: Point): string {
  let best = AREAS[0];
  let km = Infinity;
  for (const a of AREAS) {
    const d = haversineKm(p, { lat: a[1], lng: a[2] });
    if (d < km) {
      km = d;
      best = a;
    }
  }
  return km <= 3 ? best[0] : `near ${best[0]}`;
}
