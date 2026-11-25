import { useEffect, useRef, useState, useCallback } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { GeoPoint } from "@shared/domain/types";
import { cn } from "@/utils";

// Clean, high-resolution Google Maps-style street map (Esri World Street Map)
const STREET_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}";
const STREET_ATTR = '&copy; <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a>, NAVTEQ, TomTom';

// High-resolution Satellite Imagery (Esri World Imagery)
const SATELLITE_TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const SATELLITE_ATTR = '&copy; <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a>, Maxar, Earthstar Geographics';

// Default center: New Delhi, India
const DEFAULT_CENTER: [number, number] = [28.6139, 77.2090];
const DEFAULT_ZOOM = 5;
const PINNED_ZOOM = 15;

export type InteractiveLocationMapProps = {
  geo?: GeoPoint;
  address?: string;
  onLocationChange: (geo: GeoPoint, addressText?: string) => void;
  onClearGeo?: () => void;
  className?: string;
  autoDetectOnMount?: boolean;
  height?: string;
  hideHeader?: boolean;
  hideFooter?: boolean;
};

// Custom Google Maps-style teardrop SVG pin with pulse radar ring
function createCustomPinIcon() {
  return L.divIcon({
    className: "bg-transparent border-0",
    html: `
      <div style="position: relative; width: 34px; height: 44px; transform: translate(-17px, -44px); cursor: grab;">
        <div style="position: absolute; bottom: 0; left: 50%; transform: translate(-50%, 50%); width: 28px; height: 28px; border-radius: 9999px; background: rgba(34, 197, 94, 0.28); animation: ping 2s cubic-bezier(0, 0, 0.2, 1) infinite;"></div>
        <div style="position: absolute; bottom: -2px; left: 50%; transform: translateX(-50%); width: 10px; height: 10px; border-radius: 9999px; background: rgba(20, 91, 53, 0.55);"></div>
        <svg width="34" height="44" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.35)); transition: transform 0.15s ease;">
          <path d="M17 0C7.611 0 0 7.611 0 17C0 28.5 14.5 42.5 16.1 43.9C16.6 44.3 17.4 44.3 17.9 43.9C19.5 42.5 34 28.5 34 17C34 7.611 26.389 0 17 0Z" fill="url(#greenloopPinGrad)"/>
          <circle cx="17" cy="17" r="6.5" fill="white"/>
          <circle cx="17" cy="17" r="3.5" fill="#145b35"/>
          <defs>
            <linearGradient id="greenloopPinGrad" x1="17" y1="0" x2="17" y2="44" gradientUnits="userSpaceOnUse">
              <stop stop-color="#2a854d"/>
              <stop offset="1" stop-color="#145b35"/>
            </linearGradient>
          </defs>
        </svg>
      </div>
    `,
    iconSize: [34, 44],
    iconAnchor: [17, 44],
  });
}

export function InteractiveLocationMap({
  geo,
  address,
  onLocationChange,
  onClearGeo,
  className = "",
  autoDetectOnMount = true,
  height = "320px",
  hideHeader = false,
  hideFooter = false,
}: InteractiveLocationMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);

  const [mapLayer, setMapLayer] = useState<"street" | "satellite">("street");
  const [isLocating, setIsLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Array<{ label: string; lat: number; lng: number }>>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [isReversing, setIsReversing] = useState(false);
  const hasAutoDetectedRef = useRef(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  // Close search dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (!searchBoxRef.current?.contains(e.target as Node)) {
        setShowSearchDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Reverse geocoding helper using Nominatim
  const reverseGeocode = useCallback(async (lat: number, lng: number): Promise<string> => {
    try {
      setIsReversing(true);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
        { headers: { Accept: "application/json" } }
      );
      if (!res.ok) throw new Error("Reverse geocoding failed");
      const data = await res.json();
      
      if (data.address) {
        const parts: string[] = [];
        if (data.address.road || data.address.pedestrian) parts.push(data.address.road || data.address.pedestrian);
        if (data.address.suburb || data.address.neighbourhood) parts.push(data.address.suburb || data.address.neighbourhood);
        if (data.address.city || data.address.town || data.address.village) parts.push(data.address.city || data.address.town || data.address.village);
        if (data.address.state) parts.push(data.address.state);
        if (parts.length >= 2) return parts.join(", ");
      }
      return data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    } catch {
      return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    } finally {
      setIsReversing(false);
    }
  }, []);

  // Search forward geocoding with debounce
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 3) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`,
          { headers: { Accept: "application/json" } }
        );
        if (!res.ok) throw new Error("Search failed");
        const data = await res.json();
        setSearchResults(
          data.map((item: { display_name: string; lat: string; lon: string }) => ({
            label: item.display_name,
            lat: Number(item.lat),
            lng: Number(item.lon),
          }))
        );
        setShowSearchDropdown(true);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Request & use current user GPS location
  const handleUseCurrentLocation = useCallback((isAutomatic = false) => {
    if (!navigator.geolocation) {
      if (!isAutomatic) setGeoError("Geolocation is not supported by your browser.");
      return;
    }

    setIsLocating(true);
    setGeoError(null);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setIsLocating(false);
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const newGeo: GeoPoint = { lat, lng };

        if (mapInstanceRef.current) {
          mapInstanceRef.current.flyTo([lat, lng], PINNED_ZOOM, {
            animate: true,
            duration: 1.4,
          });

          // Show accuracy radar
          if (accuracyCircleRef.current) {
            accuracyCircleRef.current.setLatLng([lat, lng]);
            accuracyCircleRef.current.setRadius(Math.min(pos.coords.accuracy || 80, 400));
          } else {
            accuracyCircleRef.current = L.circle([lat, lng], {
              radius: Math.min(pos.coords.accuracy || 80, 400),
              color: "#22c55e",
              fillColor: "#4ade80",
              fillOpacity: 0.18,
              weight: 1.5,
            }).addTo(mapInstanceRef.current);
          }
        }

        const resolvedAddress = await reverseGeocode(lat, lng);
        onLocationChange(newGeo, resolvedAddress);
      },
      (err) => {
        setIsLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGeoError(
            isAutomatic
              ? "Location permission not granted. Tap anywhere on the map or search to place a pin."
              : "Location permission denied. Please allow location access in your browser or select manually on the map."
          );
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGeoError("Location information unavailable. Please search or select manually.");
        } else if (err.code === err.TIMEOUT) {
          setGeoError("Location request timed out. Please try again or search.");
        } else {
          setGeoError("Unable to acquire location. Please pick a location on the map.");
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  }, [onLocationChange, reverseGeocode]);

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const initialCenter: [number, number] = geo ? [geo.lat, geo.lng] : DEFAULT_CENTER;
    const initialZoom = geo ? PINNED_ZOOM : DEFAULT_ZOOM;

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: false, // Using custom Google Maps-style controls
      scrollWheelZoom: true,
      fadeAnimation: true,
      zoomAnimation: true,
    });

    // Add Esri World Street Map tiles (Google Maps style)
    const tileLayer = L.tileLayer(STREET_TILES, {
      maxZoom: 19,
      attribution: STREET_ATTR,
    }).addTo(map);

    tileLayerRef.current = tileLayer;
    mapInstanceRef.current = map;

    // Handle map click to place/move pin
    map.on("click", async (e: L.LeafletMouseEvent) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      const clickedGeo: GeoPoint = { lat, lng };

      map.flyTo([lat, lng], Math.max(map.getZoom(), PINNED_ZOOM), {
        animate: true,
        duration: 0.8,
      });

      const newAddress = await reverseGeocode(lat, lng);
      onLocationChange(clickedGeo, newAddress);
    });

    // Auto-detect location on mount if no geo was provided
    if (autoDetectOnMount && !geo && !hasAutoDetectedRef.current) {
      hasAutoDetectedRef.current = true;
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: "geolocation" as PermissionName }).then((status) => {
          if (status.state === "granted" || status.state === "prompt") {
            handleUseCurrentLocation(true);
          }
        }).catch(() => {
          handleUseCurrentLocation(true);
        });
      } else {
        handleUseCurrentLocation(true);
      }
    }

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      markerRef.current = null;
      accuracyCircleRef.current = null;
    };
  }, []);

  // Update Tile Layer when layer switch toggles (Street vs Satellite)
  useEffect(() => {
    if (!mapInstanceRef.current || !tileLayerRef.current) return;

    mapInstanceRef.current.removeLayer(tileLayerRef.current);
    const newTiles = mapLayer === "satellite" ? SATELLITE_TILES : STREET_TILES;
    const newAttr = mapLayer === "satellite" ? SATELLITE_ATTR : STREET_ATTR;

    const layer = L.tileLayer(newTiles, {
      maxZoom: 19,
      attribution: newAttr,
    }).addTo(mapInstanceRef.current);

    tileLayerRef.current = layer;
  }, [mapLayer]);

  // Sync Marker with `geo` prop
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    if (!geo) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }
      return;
    }

    const pos: [number, number] = [geo.lat, geo.lng];

    if (markerRef.current) {
      markerRef.current.setLatLng(pos);
    } else {
      const pin = L.marker(pos, {
        icon: createCustomPinIcon(),
        draggable: true,
      }).addTo(mapInstanceRef.current);

      pin.on("dragend", async () => {
        const markerLatLng = pin.getLatLng();
        const lat = Number(markerLatLng.lat.toFixed(6));
        const lng = Number(markerLatLng.lng.toFixed(6));
        const draggedGeo: GeoPoint = { lat, lng };
        const updatedAddress = await reverseGeocode(lat, lng);
        onLocationChange(draggedGeo, updatedAddress);
      });

      markerRef.current = pin;
    }

    // Smoothly pan map to selected point
    mapInstanceRef.current.setView(pos, Math.max(mapInstanceRef.current.getZoom(), PINNED_ZOOM), {
      animate: true,
    });
  }, [geo?.lat, geo?.lng, onLocationChange, reverseGeocode]);

  // Handle manual search result selection
  const handleSelectSearchResult = (result: { label: string; lat: number; lng: number }) => {
    setShowSearchDropdown(false);
    setSearchQuery("");
    const newGeo: GeoPoint = { lat: result.lat, lng: result.lng };

    if (mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([result.lat, result.lng], PINNED_ZOOM, {
        animate: true,
        duration: 1.2,
      });
    }

    onLocationChange(newGeo, result.label);
  };

  return (
    <div className={cn("relative flex flex-col rounded-2xl border border-[#dfe5dc] bg-white shadow-sm overflow-hidden dark:border-white/10 dark:bg-[#16231a]", className)}>
      {/* Top Action Bar */}
      {!hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e7ece5] bg-[#fafbf9] px-3.5 py-2.5 dark:border-white/10 dark:bg-[#1b2b20]">
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-lg bg-[#24643d]/10 text-[#24643d] dark:bg-emerald-500/10 dark:text-emerald-400">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-4">
                <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
            </div>
            <div>
              <h4 className="font-archivo text-xs font-bold text-[#1e3024] dark:text-white">Interactive Location Map</h4>
              <p className="text-[10px] text-[#6d7b71] dark:text-gray-400">Click or drag pin to adjust</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Use Current Location Button */}
            <button
              type="button"
              onClick={() => handleUseCurrentLocation(false)}
              disabled={isLocating}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#c9d8c7] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#1b5e36] shadow-xs transition hover:bg-[#edf5ec] hover:border-[#8cb998] disabled:opacity-60 dark:border-white/15 dark:bg-[#203426] dark:text-emerald-300 dark:hover:bg-[#274030]"
              title="Detect and center on your current GPS location"
            >
              {isLocating ? (
                <svg className="size-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3.5 text-[#24643d] dark:text-emerald-400">
                  <circle cx="12" cy="12" r="7" />
                  <circle cx="12" cy="12" r="2.5" fill="currentColor" />
                  <line x1="12" y1="2" x2="12" y2="5" />
                  <line x1="12" y1="19" x2="12" y2="22" />
                  <line x1="2" y1="12" x2="5" y2="12" />
                  <line x1="19" y1="12" x2="22" y2="12" />
                </svg>
              )}
              <span>{isLocating ? "Locating…" : "Use Current Location"}</span>
            </button>

            {/* Layer switcher: Street / Satellite */}
            <div className="flex items-center rounded-lg border border-[#d5ded2] bg-white p-0.5 dark:border-white/10 dark:bg-[#1a281e]">
              <button
                type="button"
                onClick={() => setMapLayer("street")}
                className={cn(
                  "rounded px-2 py-0.5 text-[10px] font-semibold transition-colors",
                  mapLayer === "street"
                    ? "bg-[#24643d] text-white shadow-xs"
                    : "text-[#627367] hover:text-[#1e3024] dark:text-gray-400 dark:hover:text-white"
                )}
              >
                Map
              </button>
              <button
                type="button"
                onClick={() => setMapLayer("satellite")}
                className={cn(
                  "rounded px-2 py-0.5 text-[10px] font-semibold transition-colors",
                  mapLayer === "satellite"
                    ? "bg-[#24643d] text-white shadow-xs"
                    : "text-[#627367] hover:text-[#1e3024] dark:text-gray-400 dark:hover:text-white"
                )}
              >
                Satellite
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Permission / Geolocation Warning Banner */}
      {geoError && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/90 px-3 py-1.5 text-[11px] text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="shrink-0 text-amber-600">⚠️</span>
            <span className="truncate">{geoError}</span>
          </div>
          <button
            type="button"
            onClick={() => setGeoError(null)}
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Map Viewport Area with Floating Overlays */}
      <div className="relative w-full" style={{ height }}>
        {/* Floating Google Maps-Style Search Bar */}
        <div ref={searchBoxRef} className="absolute left-3 right-14 top-3 z-[1000] max-w-xs sm:max-w-sm">
          <div className="relative flex items-center rounded-xl border border-[#cad5c6]/90 bg-white/95 px-3 py-1.5 shadow-md backdrop-blur-md transition-all focus-within:border-[#388451] focus-within:ring-2 focus-within:ring-[#388451]/20 dark:border-white/15 dark:bg-[#152319]/95">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4 shrink-0 text-[#69796d] dark:text-gray-400">
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => {
                if (searchResults.length > 0) setShowSearchDropdown(true);
              }}
              placeholder="Search address, landmark or city…"
              className="ml-2 w-full bg-transparent text-xs text-[#1e3024] placeholder:text-[#88978c] outline-none dark:text-white dark:placeholder:text-gray-500"
            />
            {isSearching && (
              <svg className="size-3.5 animate-spin text-[#388451]" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            {searchQuery && !isSearching && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSearchResults([]);
                }}
                className="ml-1 text-[#87968b] hover:text-[#1e3024] dark:hover:text-white"
              >
                ✕
              </button>
            )}
          </div>

          {/* Search Dropdown Results */}
          {showSearchDropdown && searchResults.length > 0 && (
            <div className="mt-1.5 overflow-hidden rounded-xl border border-[#cad5c6] bg-white/95 shadow-xl backdrop-blur-md dark:border-white/15 dark:bg-[#152319]">
              <ul className="max-h-48 overflow-y-auto divide-y divide-[#edf1ea] dark:divide-white/5">
                {searchResults.map((res, i) => (
                  <li key={`${res.lat}-${res.lng}-${i}`}>
                    <button
                      type="button"
                      onClick={() => handleSelectSearchResult(res)}
                      className="flex w-full items-start gap-2.5 px-3 py-2 text-start text-xs text-[#223528] transition hover:bg-[#edf5ec] dark:text-gray-200 dark:hover:bg-[#203627]"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="mt-0.5 size-3.5 shrink-0 text-[#24643d] dark:text-emerald-400">
                        <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
                        <circle cx="12" cy="10" r="2.5" />
                      </svg>
                      <span className="line-clamp-2 leading-tight">{res.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Fullscreen / Expand button on top-right (matching Image 3) */}
        <button
          type="button"
          onClick={() => {
            if (mapContainerRef.current) {
              if (!document.fullscreenElement) {
                mapContainerRef.current.requestFullscreen?.();
              } else {
                document.exitFullscreen?.();
              }
            }
          }}
          title="Toggle Fullscreen"
          className="absolute right-3 top-3 z-[1000] flex size-8 items-center justify-center rounded-xl border border-[#cad5c6] bg-white/95 text-[#24643d] shadow-md backdrop-blur-md transition hover:bg-[#f1f7ef] dark:border-white/15 dark:bg-[#17251c]/95 dark:text-emerald-300"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-4">
            <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
          </svg>
        </button>

        {/* Custom Zoom & Re-Center Controls (Google Maps-Style floating bottom-right) */}
        <div className="absolute bottom-3 right-3 z-[1000] flex flex-col items-center gap-1.5">
          {/* Quick GPS Re-center FAB */}
          <button
            type="button"
            onClick={() => handleUseCurrentLocation(false)}
            title="My Current Location"
            className="flex size-8 items-center justify-center rounded-lg border border-[#cad5c6] bg-white/95 text-[#24643d] shadow-md backdrop-blur-md transition hover:bg-[#f1f7ef] hover:scale-105 active:scale-95 dark:border-white/15 dark:bg-[#17251c]/95 dark:text-emerald-300"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-4">
              <circle cx="12" cy="12" r="7" />
              <circle cx="12" cy="12" r="2.5" fill="currentColor" />
              <line x1="12" y1="2" x2="12" y2="5" />
              <line x1="12" y1="19" x2="12" y2="22" />
              <line x1="2" y1="12" x2="5" y2="12" />
              <line x1="19" y1="12" x2="22" y2="12" />
            </svg>
          </button>

          {/* Zoom In & Out Pill */}
          <div className="flex flex-col rounded-lg border border-[#cad5c6] bg-white/95 shadow-md backdrop-blur-md dark:border-white/15 dark:bg-[#17251c]/95">
            <button
              type="button"
              onClick={() => mapInstanceRef.current?.zoomIn()}
              title="Zoom In"
              className="flex size-8 items-center justify-center border-b border-[#e5ebe2] text-[#24643d] transition hover:bg-[#f1f7ef] dark:border-white/10 dark:text-gray-200 dark:hover:bg-white/5"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="size-3.5">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => mapInstanceRef.current?.zoomOut()}
              title="Zoom Out"
              className="flex size-8 items-center justify-center text-[#24643d] transition hover:bg-[#f1f7ef] dark:text-gray-200 dark:hover:bg-white/5"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="size-3.5">
                <path d="M5 12h14" />
              </svg>
            </button>
          </div>
        </div>

        {/* Leaflet DOM Node */}
        <div ref={mapContainerRef} className="h-full w-full outline-none z-0" />
      </div>

      {/* Selected Location Card Footer */}
      {!hideFooter && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5ebe2] bg-white px-3.5 py-2.5 dark:border-white/10 dark:bg-[#16231a]">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#69796e] dark:text-gray-400">
                Selected Location
              </span>
              {isReversing && (
                <span className="text-[10px] text-[#24643d] animate-pulse">Resolving address…</span>
              )}
            </div>
            <p className="truncate text-xs font-semibold text-[#1e3024] dark:text-white">
              {address || (geo ? `${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)}` : "Click map, search or use current location")}
            </p>
            {geo && (
              <p className="mt-0.5 text-[10px] text-[#718175] dark:text-gray-400">
                Coordinates: <span className="font-mono text-[#24643d] dark:text-emerald-400">{geo.lat.toFixed(5)}, {geo.lng.toFixed(5)}</span>
              </p>
            )}
          </div>

          {geo && onClearGeo && (
            <button
              type="button"
              onClick={onClearGeo}
              className="inline-flex items-center gap-1 rounded-lg border border-[#d6dfd3] bg-[#f8faf7] px-2.5 py-1 text-[11px] font-semibold text-[#487053] transition hover:bg-[#edf3ec] hover:text-[#1e3024] dark:border-white/10 dark:bg-[#1a281e] dark:text-gray-300 dark:hover:bg-[#223528]"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3">
                <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
              Remove Pin
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default InteractiveLocationMap;
