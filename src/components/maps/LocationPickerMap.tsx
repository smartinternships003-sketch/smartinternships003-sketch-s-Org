import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Search,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';

export interface LatLngValue {
  lat: number;
  lng: number;
}

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

const DEFAULT_VIEW_CENTER: LatLngValue = { lat: 13.7563, lng: 100.5018 };

function isValidCoord(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function createPinIcon(color: string, label: string): L.DivIcon {
  const safeLabel = label.replace(/[<>&"']/g, '');
  const html = `
    <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
      <div style="background:${color};color:#fff;font-size:10px;font-weight:700;padding:2px 6px;border-radius:9999px;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.22);margin-bottom:2px;font-family:sans-serif;">
        ${safeLabel}
      </div>
      <svg width="28" height="36" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 3px 4px rgba(15,23,42,0.25));">
        <path d="M14 0C6.268 0 0 6.268 0 14c0 9.625 12.28 20.66 13.06 21.35a1.42 1.42 0 0 0 1.88 0C15.72 34.66 28 23.625 28 14 28 6.268 21.732 0 14 0Z" fill="${color}"/>
        <circle cx="14" cy="13.5" r="5.5" fill="#FFFFFF"/>
      </svg>
    </div>
  `;
  return L.divIcon({
    html,
    className: 'si-custom-leaflet-pin',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

interface PickerMapProps {
  mode?: 'picker';
  value: LatLngValue | null;
  onChange: (coords: LatLngValue, resolvedAddress?: string) => void;
  radiusM?: number;
  onRadiusChange?: (radiusM: number) => void;
  onConfirm?: () => void;
  confirmLabel?: string;
  confirming?: boolean;
  heightClass?: string;
  disabled?: boolean;
  pinLabel?: string;
}

interface DualMapProps {
  mode: 'dual';
  companyCoords: LatLngValue | null;
  studentCoords: LatLngValue | null;
  missionCoords?: LatLngValue | null;
  missionRadiusM?: number;
  missionLabel?: string;
  studentAccuracyM?: number | null;
  radiusM: number;
  companyLabel?: string;
  studentLabel?: string;
  heightClass?: string;
}

export type LocationPickerMapProps = PickerMapProps | DualMapProps;

export function LocationPickerMap(props: LocationPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onChangeRef = useRef<PickerMapProps['onChange'] | undefined>(
    props.mode === 'dual' ? undefined : props.onChange
  );
  onChangeRef.current = props.mode === 'dual' ? undefined : props.onChange;

  const isPicker = props.mode !== 'dual';
  const heightClass = props.heightClass ?? 'h-72';

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [locating, setLocating] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter =
      props.mode === 'dual'
        ? isValidCoord(props.companyCoords?.lat, props.companyCoords?.lng)
          ? props.companyCoords!
          : isValidCoord(props.studentCoords?.lat, props.studentCoords?.lng)
          ? props.studentCoords!
          : DEFAULT_VIEW_CENTER
        : isValidCoord(props.value?.lat, props.value?.lng)
        ? props.value!
        : DEFAULT_VIEW_CENTER;

    const initialZoom =
      props.mode === 'dual'
        ? isValidCoord(props.companyCoords?.lat, props.companyCoords?.lng) ||
          isValidCoord(props.studentCoords?.lat, props.studentCoords?.lng)
          ? 16
          : 12
        : isValidCoord(props.value?.lat, props.value?.lng)
        ? 16
        : 12;

    const map = L.map(containerRef.current, {
      center: [initialCenter.lat, initialCenter.lng],
      zoom: initialZoom,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    // Ensure proper layout inside tabs / modals
    const timer = window.setTimeout(() => map.invalidateSize(), 200);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Wire click-to-pin in picker mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isPicker) return;
    const disabled = (props as PickerMapProps).disabled;
    const handleClick = (e: L.LeafletMouseEvent) => {
      if (disabled) return;
      onChangeRef.current?.({
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      });
    };
    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [isPicker, props.mode === 'dual' ? true : props.disabled]);

  // Render overlays & pins whenever coordinates/radius change
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (props.mode === 'dual') {
      const boundsPoints: L.LatLngExpression[] = [];
      const hasCompany = isValidCoord(props.companyCoords?.lat, props.companyCoords?.lng);
      const hasStudent = isValidCoord(props.studentCoords?.lat, props.studentCoords?.lng);

      if (hasCompany) {
        const c = props.companyCoords!;
        boundsPoints.push([c.lat, c.lng]);
        L.circle([c.lat, c.lng], {
          radius: Math.max(30, props.radiusM || 100),
          color: '#DB2777',
          fillColor: '#F472B6',
          fillOpacity: 0.14,
          weight: 2,
        }).addTo(group);
        L.marker([c.lat, c.lng], {
          icon: createPinIcon('#DB2777', props.companyLabel || 'สถานประกอบการ'),
          interactive: false,
        }).addTo(group);
      }

      if (hasStudent) {
        const s = props.studentCoords!;
        boundsPoints.push([s.lat, s.lng]);
        if (props.studentAccuracyM && props.studentAccuracyM > 0) {
          L.circle([s.lat, s.lng], {
            radius: Math.min(props.studentAccuracyM, 1000),
            color: '#2563EB',
            fillColor: '#60A5FA',
            fillOpacity: 0.15,
            weight: 1,
            dashArray: '4 4',
          }).addTo(group);
        }
        L.marker([s.lat, s.lng], {
          icon: createPinIcon('#2563EB', props.studentLabel || 'ตำแหน่งของคุณ'),
          interactive: false,
        }).addTo(group);
      }

      const hasMission = isValidCoord(props.missionCoords?.lat, props.missionCoords?.lng);
      if (hasMission) {
        const m = props.missionCoords!;
        boundsPoints.push([m.lat, m.lng]);
        L.circle([m.lat, m.lng], {
          radius: Math.max(30, props.missionRadiusM || 200),
          color: '#7C3AED',
          fillColor: '#A78BFA',
          fillOpacity: 0.16,
          weight: 2,
          dashArray: '5 4',
        }).addTo(group);
        L.marker([m.lat, m.lng], {
          icon: createPinIcon('#7C3AED', props.missionLabel || 'ภารกิจนอกสถานที่'),
          interactive: false,
        }).addTo(group);
      }

      if (hasCompany && hasStudent) {
        L.polyline(
          [
            [props.companyCoords!.lat, props.companyCoords!.lng],
            [props.studentCoords!.lat, props.studentCoords!.lng],
          ],
          { color: '#64748B', weight: 2, dashArray: '6 6' }
        ).addTo(group);
      } else if (hasMission && hasStudent) {
        L.polyline(
          [
            [props.missionCoords!.lat, props.missionCoords!.lng],
            [props.studentCoords!.lat, props.studentCoords!.lng],
          ],
          { color: '#7C3AED', weight: 2, dashArray: '6 6' }
        ).addTo(group);
      }

      if (boundsPoints.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPoints), { padding: [55, 55], maxZoom: 18 });
      } else if (boundsPoints.length === 1) {
        map.setView(boundsPoints[0], 16);
      }
      return;
    }

    // Picker mode
    const pickerProps = props as PickerMapProps;
    if (isValidCoord(pickerProps.value?.lat, pickerProps.value?.lng)) {
      const v = pickerProps.value!;
      const rad = Math.max(30, pickerProps.radiusM ?? 100);
      L.circle([v.lat, v.lng], {
        radius: rad,
        color: '#DB2777',
        fillColor: '#F472B6',
        fillOpacity: 0.14,
        weight: 2,
      }).addTo(group);

      const marker = L.marker([v.lat, v.lng], {
        draggable: !pickerProps.disabled,
        icon: createPinIcon('#DB2777', pickerProps.pinLabel || 'หมุดสถานประกอบการ'),
      }).addTo(group);

      marker.on('dragend', () => {
        const ll = marker.getLatLng();
        onChangeRef.current?.({
          lat: Number(ll.lat.toFixed(6)),
          lng: Number(ll.lng.toFixed(6)),
        });
      });

      map.panTo([v.lat, v.lng], { animate: true });
    }
  }, [
    props.mode,
    props.mode === 'dual' ? props.companyCoords?.lat : props.value?.lat,
    props.mode === 'dual' ? props.companyCoords?.lng : props.value?.lng,
    props.mode === 'dual' ? props.studentCoords?.lat : undefined,
    props.mode === 'dual' ? props.studentCoords?.lng : undefined,
    props.mode === 'dual' ? props.studentAccuracyM : undefined,
    props.radiusM,
  ]);

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setMapError(null);
    setResults([]);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=th&accept-language=th&q=${encodeURIComponent(q)}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('search_failed');
      const data = (await res.json()) as NominatimResult[];
      if (!data.length) {
        setMapError('ไม่พบสถานที่ที่ค้นหา ลองพิมพ์ชื่ออาคาร ถนน หรือเขต/อำเภอเพิ่มเติม');
      }
      setResults(data);
    } catch {
      setMapError('ไม่สามารถค้นหาสถานที่ได้ชั่วคราว สามารถคลิกบนแผนที่เพื่อปักหมุดได้โดยตรง');
    } finally {
      setSearching(false);
    }
  };

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      setMapError('เบราว์เซอร์ของคุณไม่รองรับการอ่านพิกัด GPS');
      return;
    }
    setLocating(true);
    setMapError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        onChangeRef.current?.(coords);
        mapRef.current?.setView([coords.lat, coords.lng], 17);
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setMapError('กรุณาอนุญาตการเข้าถึงตำแหน่งที่ตั้ง (Location Permission) ในเบราว์เซอร์');
        } else {
          setMapError('ไม่สามารถดึงพิกัดปัจจุบันได้ กรุณาคลิกปักหมุดบนแผนที่โดยตรง');
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  if (props.mode === 'dual') {
    const hasCompany = isValidCoord(props.companyCoords?.lat, props.companyCoords?.lng);
    return (
      <div className="space-y-2">
        <div
          ref={containerRef}
          className={`w-full ${heightClass} rounded-xl border border-[#E6EAF2] overflow-hidden z-0 bg-[#F8FAFC]`}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B677D]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#DB2777]" />
              {props.companyLabel || 'สถานประกอบการ'} (รัศมี {props.radiusM} ม.)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
              {props.studentLabel || 'ตำแหน่งของคุณ'}
            </span>
          </div>
          {hasCompany && (
            <a
              href={`https://www.google.com/maps?q=${props.companyCoords!.lat},${props.companyCoords!.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#2563EB] hover:underline font-medium"
            >
              เปิดใน Google Maps <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>
    );
  }

  const pickerProps = props as PickerMapProps;
  const hasValue = isValidCoord(pickerProps.value?.lat, pickerProps.value?.lng);

  return (
    <div className="space-y-2.5">
      {!pickerProps.disabled && (
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1 flex gap-1.5">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSearch();
                  }
                }}
                placeholder="ค้นหาชื่อบริษัท อาคาร ถนน หรือที่อยู่..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-[#E6EAF2] focus:outline-none focus:ring-2 focus:ring-[#93C5FD]"
              />
            </div>
            <button
              type="button"
              onClick={handleSearch}
              disabled={searching}
              className="px-3 py-2 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {searching ? <Loader2 size={14} className="animate-spin" /> : 'ค้นหา'}
            </button>
          </div>
          <button
            type="button"
            onClick={handleUseCurrentGps}
            disabled={locating}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#FBCFE8] bg-[#FDF2F8] hover:bg-[#FCE7F3] text-[#BE185D] text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            {locating ? <Loader2 size={14} className="animate-spin" /> : <Crosshair size={14} />}
            ใช้ตำแหน่งปัจจุบัน
          </button>
        </div>
      )}

      {results.length > 0 && (
        <div className="rounded-lg border border-[#E6EAF2] bg-white divide-y divide-[#F1F5F9] max-h-40 overflow-y-auto shadow-xs">
          {results.map((r) => (
            <button
              key={r.place_id}
              type="button"
              onClick={() => {
                const coords = {
                  lat: Number(Number(r.lat).toFixed(6)),
                  lng: Number(Number(r.lon).toFixed(6)),
                };
                onChangeRef.current?.(coords, r.display_name);
                mapRef.current?.setView([coords.lat, coords.lng], 17);
                setResults([]);
              }}
              className="w-full text-left px-3 py-2 text-xs text-[#334155] hover:bg-[#EFF6FF] flex items-start gap-2 cursor-pointer"
            >
              <MapPin size={13} className="text-[#DB2777] shrink-0 mt-0.5" />
              <span className="line-clamp-2">{r.display_name}</span>
            </button>
          ))}
        </div>
      )}

      {mapError && (
        <div className="flex items-start gap-1.5 text-[11px] text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-2.5 py-2">
          <AlertCircle size={13} className="shrink-0 mt-0.5" />
          <span>{mapError}</span>
        </div>
      )}

      <div
        ref={containerRef}
        className={`w-full ${heightClass} rounded-xl border border-[#E6EAF2] overflow-hidden z-0 bg-[#F8FAFC]`}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#F8FAFC] border border-[#E6EAF2] rounded-lg px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#334155]">
          {hasValue ? (
            <span className="font-mono text-[11px] tabular-nums">
              พิกัด: <strong>{pickerProps.value!.lat.toFixed(6)}, {pickerProps.value!.lng.toFixed(6)}</strong>
            </span>
          ) : (
            <span className="text-[11px] text-[#B45309]">
              ยังไม่ได้ปักหมุด (คลิกบนแผนที่ ค้นหา หรือกดใช้ตำแหน่งปัจจุบัน)
            </span>
          )}
          {hasValue && (
            <a
              href={`https://www.google.com/maps?q=${pickerProps.value!.lat},${pickerProps.value!.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-[#2563EB] hover:underline font-medium"
            >
              เปิดใน Google Maps <ExternalLink size={11} />
            </a>
          )}
        </div>

        {pickerProps.onRadiusChange && (
          <div className="flex items-center gap-2 text-[11px]">
            <label className="text-[#5B677D] whitespace-nowrap">รัศมี (ม.):</label>
            <input
              type="number"
              min={30}
              max={5000}
              step={10}
              disabled={pickerProps.disabled}
              value={pickerProps.radiusM ?? 100}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) {
                  pickerProps.onRadiusChange?.(Math.min(5000, Math.max(30, n)));
                }
              }}
              className="w-20 px-2 py-1 rounded-md border border-[#E6EAF2] bg-white font-mono tabular-nums"
            />
          </div>
        )}
      </div>

      {pickerProps.onConfirm && !pickerProps.disabled && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!hasValue || pickerProps.confirming}
            onClick={pickerProps.onConfirm}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#DB2777] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            <CheckCircle2 size={14} />
            {pickerProps.confirming ? 'กำลังบันทึกพิกัด...' : pickerProps.confirmLabel || 'ยืนยันและบันทึกตำแหน่ง'}
          </button>
        </div>
      )}
    </div>
  );
}
