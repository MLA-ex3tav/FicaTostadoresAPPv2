import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./quote-map.css";

const base = L.latLng(-38.86758273035369, -72.4395282316639);
export interface Destination { lat: number; lon: number; approximate: boolean }

interface RouteInfo {
  latlngs: L.LatLngTuple[];
  distance: number;
}

const routeCache = new Map<string, RouteInfo>();

function formatKm(meters: number): string {
  return `${(meters / 1000).toLocaleString("es-CL", { maximumFractionDigits: 1 })} km`;
}

/** Ruta por calles entre dos puntos usando OSRM (OpenStreetMap). */
async function fetchRoute(
  from: L.LatLng,
  to: L.LatLng,
  signal: AbortSignal,
): Promise<RouteInfo | null> {
  const key = `${from.lat.toFixed(6)},${from.lng.toFixed(6)};${to.lat.toFixed(6)},${to.lng.toFixed(6)}`;
  const cached = routeCache.get(key);
  if (cached) return cached;
  const coordsParam = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const url = `https://router.project-osrm.org/route/v1/driving/${coordsParam}?overview=full&geometries=geojson`;
  const response = await fetch(url, { signal });
  if (!response.ok) return null;
  const data = (await response.json()) as {
    code?: string;
    routes?: { distance?: number; geometry?: { coordinates?: [number, number][] } }[];
  };
  const route = data.routes?.[0];
  const coords = route?.geometry?.coordinates;
  if (data.code !== "Ok" || !Array.isArray(coords) || coords.length < 2) return null;
  const info: RouteInfo = {
    latlngs: coords.map(([lon, lat]) => [lat, lon] as L.LatLngTuple),
    distance: Number(route?.distance) || 0,
  };
  routeCache.set(key, info);
  return info;
}

export function mountQuoteMap(panel: HTMLElement, destination?: Destination) {
  panel.innerHTML = `
    <div class="quote-map__canvas" aria-label="Mapa de la fábrica y la dirección del cliente"></div>`;
  const canvas = panel.querySelector<HTMLElement>(".quote-map__canvas")!;
  const map = L.map(canvas, { scrollWheelZoom: true, zoomControl: false, attributionControl: false });
  L.control.zoom({ position: "topright", zoomInTitle: "Acercar", zoomOutTitle: "Alejar" }).addTo(map);
  L.control.attribution({ prefix: false }).addTo(map);
  const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  const warning = L.DomUtil.create("span", "quote-map__warning", canvas);
  warning.hidden = true;
  warning.textContent = "Mapa sin conexión";
  tiles.on("tileerror", () => { warning.hidden = false; });
  tiles.on("tileload", () => { warning.hidden = true; });

  const client = destination && L.latLng(destination.lat, destination.lon);
  const pin = (point: L.LatLng, title: string, style: string) =>
    L.marker(point, { title, alt: title, icon: L.divIcon({
      className: "quote-map__pin quote-map__pin--" + style,
      iconSize: [20, 20],
    }) }).addTo(map).bindTooltip(title, { direction: "top", offset: [0, -12] });
  pin(base, "Fábrica", "base");

  let disposed = false;
  const routeController = new AbortController();

  if (client) {
    // Línea recta punteada como respaldo mientras llega la ruta por calles.
    const line = L.polyline([base, client], {
      color: "#ff873b",
      weight: 4,
      lineCap: "round",
      dashArray: "4 9",
      interactive: false,
    }).addTo(map);
    pin(client, "Cliente", "client");
    const distanceEl = document.createElement("div");
    distanceEl.className = "quote-map__distance";
    distanceEl.setAttribute("role", "status");
    const setDistance = (label: string, value: string) => {
      const labelEl = document.createElement("span");
      labelEl.textContent = label;
      const valueEl = document.createElement("strong");
      valueEl.textContent = value;
      distanceEl.replaceChildren(labelEl, valueEl);
    };
    setDistance("En línea recta", formatKm(base.distanceTo(client)));
    const distanceControl = new L.Control({ position: "bottomleft" });
    distanceControl.onAdd = () => distanceEl;
    distanceControl.addTo(map);
    map.fitBounds(L.latLngBounds(base, client), { padding: [48, 30], maxZoom: 16, animate: false });
    void fetchRoute(base, client, routeController.signal)
      .then((route) => {
        if (disposed || !route) return;
        line.setLatLngs(route.latlngs);
        line.setStyle({ dashArray: undefined });
        if (route.distance > 0) setDistance("Distancia", formatKm(route.distance));
        map.fitBounds(line.getBounds(), { padding: [48, 30], maxZoom: 16, animate: false });
      })
      .catch(() => { /* sin ruta: queda la línea recta */ });
  } else {
    map.setView(base, 13, { animate: false });
  }

  const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
  observer.observe(canvas);
  return () => {
    disposed = true;
    routeController.abort();
    observer.disconnect();
    map.remove();
  };
}
